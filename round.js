// round.js - lobby -> active -> ending state machine, deployment, extraction, payouts, HUD.
import { CFG } from "./config.js";
import { safe, secs, money, clamp, vdist, hdist, vsub, rint } from "./util.js";
import { scanInventory, clearSlot } from "./scrap.js";
import { CONTRACTS } from "./economy.js";
import { ARTS, foundCount } from "./catalog.js";

export class Round {
  constructor(ctx) {
    this.ctx = ctx;
    this.state = "lobby";
    this.t = CFG.LOBBY_TICKS;
    this.forced = false;
    this.votes = new Set();
    this.overtimeUsed = false;
    this.participated = false; // someone deployed this shift (an empty shift is voided: no life lost)
    this.startedBuild = false;
    this.populated = false; // loot and monsters were placed while the shift-start scene ran
    this.lb = this.loadLb();
  }

  // ---------- lifecycle ----------
  beginIntermission() {
    const c = this.ctx;
    this.state = "lobby";
    this.t = CFG.LOBBY_TICKS;
    this.forced = false;
    this.votes.clear();
    this.overtimeUsed = false;
    this.participated = false;
    this.populated = false;
    c.horrors.despawnAll();
    c.loot.clearAll();
    c.facility.cleanup();
    c.economy.newRound();
    for (const p of c.players.values()) { p.resetRound(); this.toHub(p); }
    c.facility.generate();
    c.broadcast("Next shift in " + CFG.LOBBY_TICKS / 20 + "s \u2014 Day " + c.economy.day + ", quota " + money(c.economy.quota) + ", team lives " + c.economy.lives + "/" + CFG.LIVES.MAX + ". Open the Shop (!shop) to gear up, or check your artifact log (!log).", "#ffd966");
  }

  forceStart() { this.forced = true; if (this.state === "lobby") this.t = 0; }

  tick(n) {
    const c = this.ctx;
    if (this.state === "lobby") {
      if (!c.hub.ready) return;
      if (!this.startedBuild) { this.startedBuild = true; this.beginIntermission(); return; }
      if (this.t > 0) this.t--;
      if (this.t % 20 === 0 && this.t > 0 && this.t <= 100) c.broadcast("Shift starts in " + this.t / 20 + "\u2026", "#ffd966");
      if (this.t === 0) {
        if (!c.facility.ready) { if (n % 80 === 0) c.broadcast("The facility is still generating\u2026", "#aaaaaa"); return; }
        if (c.players.size === 0) return;
        this.start();
      }
    } else if (this.state === "active") {
      this.t--;
      if (this.t === CFG.EVAC_WARNING_TICKS) {
        c.broadcast("\u26a0 20 SECONDS \u2014 get to the elevator or you'll be left behind!", "#ff6666");
        c.director.onFinale();
      }
      if (this.t <= 0) this.end();
      else if (n % 10 === 0 && this.allDead()) {
        c.broadcast("\u2620 Everyone was taken \u2014 the shift is over.", "#ff4444");
        this.end();
      }
    } else if (this.state === "deploying") {
      // the shift timer, director and monsters do not run: this state only waits for the scene to say the players can go down
      const r = c.scenes.deployStatus();
      if (r === "go") this.activate();
      else if (r === "abort") this.abortDeploy();
    } else if (this.state === "ending") {
      if (--this.t <= 0) this.beginIntermission();
    }
    for (const p of c.players.values()) {
      if (p.autoDeployAt && n >= p.autoDeployAt) { p.autoDeployAt = 0; this.deployLate(p, false); }
    }
    if (n % 20 === 0) this.hud();
  }

  /** True when at least one player took part this shift and nobody is left alive to continue it. */
  allDead() {
    let anyDeployed = false;
    for (const p of this.ctx.players.values()) {
      if (p.alive) return false;      // someone can still extract / (re)deploy
      if (p.deployed) anyDeployed = true;
    }
    return anyDeployed;
  }

  /** The countdown ended and the facility is built. With the shift-start scene on, players are taken down first. */
  start() {
    if (this.ctx.scenes.shouldRunLift()) return this.beginDeploy();
    this.activate();
  }

  /** State "deploying": place loot and monsters (frozen) while the elevator scene plays. No timer, no director yet. */
  beginDeploy() {
    const c = this.ctx;
    this.state = "deploying";
    this.t = 0;
    c.horrors.populate();
    c.artifacts.spawnShift();
    this.populated = true;
    c.scenes.beginLift();
  }

  /** The shift really begins HERE: players are placed in the facility, then the timer starts counting. */
  activate() {
    const c = this.ctx;
    c.scenes.finishLift(); // camera, controls and lighting back for everyone who was in the elevator
    this.state = "active";
    this.t = CFG.ROUND_TICKS;
    if (!this.populated) { c.horrors.populate(); c.artifacts.spawnShift(); }
    this.populated = false;
    c.director.onShiftStart();
    c.broadcast("SHIFT START \u2014 Day " + c.economy.day + ". Quota: " + money(c.economy.quota) + ". 4 minutes. Good luck.", "#7CFC00");
    for (const p of c.players.values()) {
      if (p.loc === "tour" || p.loc === "title") continue; // still watching the tutorial / title; they can deploy afterwards
      c.economy.assignContract(p); this.showContract(p); this.deploy(p);
    }
  }

  /** The elevator could not be readied (the facility vanished): back to the intermission, nobody loses anything. */
  abortDeploy() {
    const c = this.ctx;
    c.scenes.abortLift();
    c.broadcast("The elevator jammed \u2014 the facility is being rebuilt. Standby.", "#ff8888");
    this.beginIntermission();
  }

  end() {
    const c = this.ctx, eco = c.economy;
    const dayNow = eco.day, quota = eco.quota, got = eco.deposited;
    const ok = got >= quota;
    this.state = "ending";
    this.t = CFG.ENDING_TICKS;
    let survivors = 0, left = 0;
    const recap = [];
    for (const p of c.players.values()) {
      if (!p.deployed) continue;
      const survived = p.alive && p.loc === "hub";
      recap.push([p, survived]);
      if (survived) {
        survivors++;
        const bonus = Math.round(p.roundCash * CFG.SURVIVAL_BONUS);
        let extra = 0;
        if (p.contract && p.contract.done(p)) extra = p.contractReward;
        p.data.cash += bonus + extra;
        p.data.escapes++;
        c.progress.onSurvive(p, dayNow); // best-day record + milestones (earned once, ever)
        c.msg(p.id, "EXTRACTED ALIVE \u2014 survival bonus " + money(bonus) + (extra ? " \u00b7 contract complete +" + money(extra) : p.contract ? " \u00b7 contract failed (" + p.contract.text + ")" : ""), "#7CFC00");
      } else {
        left++;
        if (p.loc === "facility") c.msg(p.id, "The shift ended with you still inside. Left behind \u2014 scrap lost, no bonus.", "#ff6666");
        else c.msg(p.id, "You didn't make it out this shift \u2014 no survival bonus.", "#ff8888");
      }
      c.store.markDirty(p.id);
      this.updateLb(p);
    }
    for (const p of c.players.values()) {
      if (p.loc === "facility") this.toHub(p);
      safe(() => api.clearInventory(p.id)); p.weight = 0;
      c.shop.giveToken(p); // the wipe above removed it
    }
    const res = eco.settle(this.participated);
    this.saveLb();
    c.store.flushDirty();
    c.horrors.despawnAll();
    const tally = survivors + " extracted, " + left + " lost.";
    if (res.ok) {
      c.broadcast("QUOTA MET " + money(got) + "/" + money(quota) + "! Day " + dayNow + " cleared. Next quota: " + money(eco.quota) + ". " + tally, "#7CFC00");
    } else if (res.voided) {
      c.broadcast("Nobody deployed this shift \u2014 it doesn't count. No life lost; Day " + eco.day + " again. Lives " + eco.lives + "/" + CFG.LIVES.MAX + ".", "#ffd966");
    } else if (res.reset) {
      c.broadcast("QUOTA FAILED " + money(got) + "/" + money(quota) + ". " + tally, "#ff5555");
      c.broadcast("\u2665 FINAL LIFE LOST \u2014 the Company resets you to Day 1. Lives restored to " + eco.lives + "/" + CFG.LIVES.MAX + ".", "#ff3333");
    } else {
      c.broadcast("QUOTA FAILED " + money(got) + "/" + money(quota) + ". " + tally, "#ff5555");
      c.broadcast("\u2665 LIFE LOST \u2014 " + eco.lives + " of " + CFG.LIVES.MAX + " lives remain. The team retries Day " + eco.day + " (quota " + money(eco.quota) + ").", "#ff3333");
    }
    for (const [p, survived] of recap) { c.story.onShiftEnd(p, res); c.progress.summary(p, { day: dayNow, survived }); c.story.hint(p); }
  }

  // ---------- movement between zones ----------
  toHub(p) {
    const c = this.ctx;
    if (p.loc === "title" || p.loc === "lift") return; // a scene owns them; it brings them back itself (camera.release sets loc first)
    if (c.flyby.tours.has(p.id)) return c.flyby.stop(p.id); // stop() calls back here
    p.loc = "hub";
    p.noise = null;
    c.views.delete(p.id);
    c.scares.stop(p.id);
    c.hiding.release(p);
    c.atmosphere.reset(p);
    c.status(p, "");
    const s = c.hub.spawn;
    safe(() => api.setPosition(p.id, s[0] + rint(-3, 3), s[1], s[2] + rint(-3, 3)));
    this.hubLook(p);
    c.classes.applyStats(p, true);
    c.shop.giveToken(p);
  }

  darkness(p, on) {
    const D = CFG.DARKNESS;
    const set = (k, v) => safe(() => api.setClientOption(p.id, k, on ? v : null));
    set("lightingOverride", true);
    set("ambientLightColourOverride", D.ambient);
    set("skyLightColourOverride", D.sky);
    set("visionMinLightColour", D.minVision);
    set("heldLightRangeOverride", D.torchRange - this.ctx.director.torchPenalty()); // at 1 life the torch reaches less far
    set("heldLightConeAngleOverride", D.torchAngle);
  }

  hubLook(p) {
    this.darkness(p, false);
    safe(() => api.setClientOption(p.id, "cameraTint", CFG.HUB_LOOK.tint));
    safe(() => api.setClientOption(p.id, "fogColourOverride", CFG.HUB_LOOK.fogColour));
    safe(() => api.setClientOption(p.id, "fogBlockDistanceOverride", CFG.HUB_LOOK.fog));
  }

  deploy(p) {
    const c = this.ctx;
    if (this.state !== "active" || !p.alive) return;
    p.loc = "facility";
    p.deployed = true;
    this.participated = true;
    c.shop.takeToken(p); // frees the slot for scrap
    c.atmosphere.reset(p);
    c.status(p, "");
    const sp = c.facility.spawnPos();
    safe(() => api.setPosition(p.id, sp[0], sp[1], sp[2]));
    c.classes.applyStats(p, true);
    if (!safe(() => api.getInventoryItemAmount(p.id, "Flashlight"), 0)) safe(() => api.giveItem(p.id, "Flashlight", 1));
    safe(() => api.setClientOption(p.id, "cameraTint", [0.18, 0.14, 0.0, 0.12]));
    safe(() => api.setClientOption(p.id, "fogColourOverride", CFG.DARKNESS.fogColour));
    this.darkness(p, true);
    safe(() => api.setClientOption(p.id, "fogBlockDistanceOverride", 26));
    c.msg(p.id, "Deployed. Q = class ability. Crouch in a wooden closet to hide. Right-click the diamond elevator to extract; deposit at the Drop-Off.", "#aaddff");
  }

  deployLate(p, manual) {
    const c = this.ctx;
    if (this.state !== "active") return manual && c.msg(p.id, "No shift in progress \u2014 next one starts soon.", "#cccccc");
    if (p.loc === "facility" || p.loc === "tour" || p.loc === "title" || p.loc === "lift") return;
    if (!p.alive) return c.msg(p.id, "You were taken this shift. Re-deploy next shift.", "#ff8888");
    if (this.t < CFG.LATE_JOIN_CUTOFF) return c.msg(p.id, "Too late to deploy this shift.", "#cccccc");
    if (!p.contract) c.economy.assignContract(p);
    this.deploy(p);
  }

  extract(p) {
    if (this.state !== "active" || p.loc !== "facility" || !p.alive) return;
    this.ctx.round.toHub(p);
    this.ctx.msg(p.id, "Extracted! Deposit scrap at the Drop-Off. You can re-deploy from the elevator bay.", "#7CFC00");
    safe(() => api.playSound(p.id, "metalDoorKnock", 0.8, 1.2));
  }

  /** Player was about to die. Returns "preventDeath" always: death = left behind, not a respawn loop. */
  downed(p) {
    const c = this.ctx;
    if (p.god) return "preventDeath";
    let delay = 2;
    if (p.loc === "facility" && this.state === "active" && p.alive) {
      if (c.scares.fire(p, true)) delay = CFG.SCARE.TICKS + 2; // let the death scare play out
      for (const it of scanInventory(p.id)) clearSlot(p.id, it.slot);
      p.alive = false; p.weight = 0;
      c.msg(p.id, "You were taken. Your scrap is lost \u2014 you're back on the ship until next shift.", "#ff4444");
      c.director.onTeammateLost(p); // the others hear it, lamps die where they fell
      c.broadcast(p.name + " was taken by the facility.", "#aa4444");
    }
    c.sched.after(delay, () => { this.toHub(p); });
    return "preventDeath";
  }

  // ---------- hub features ----------
  showContract(p) {
    if (!p.contract) return this.ctx.msg(p.id, "Contracts are issued when a shift starts.", "#cccccc");
    this.ctx.msg(p.id, "CONTRACT: " + p.contract.text + " \u2014 reward " + money(p.contractReward) + " if you extract alive. Progress: " + p.contract.prog(p), "#ffa040");
  }
  voteOvertime(p) {
    if (this.state !== "active") return this.ctx.msg(p.id, "Overtime can only be voted during a shift.", "#cccccc");
    if (this.overtimeUsed) return this.ctx.msg(p.id, "Overtime was already used this shift.", "#cccccc");
    if (this.votes.has(p.id)) this.votes.delete(p.id); else this.votes.add(p.id);
    const need = Math.ceil(this.ctx.players.size / 2);
    this.ctx.broadcast("Overtime vote: " + this.votes.size + "/" + need, "#ff9966");
    if (this.votes.size >= need) {
      this.overtimeUsed = true;
      this.t += CFG.OVERTIME_TICKS;
      this.ctx.broadcast("OVERTIME APPROVED: +60 seconds!", "#ff6666");
    }
  }
  showLeaderboard(p) {
    const rows = this.lb.slice(0, CFG.LB.SHOW);
    this.ctx.msg(p.id, "\u2014 TOP SCAVENGERS \u00b7 ranked by best day, then artifacts found \u2014", "#ffd700");
    rows.forEach((r, i) => this.ctx.msg(p.id, "#" + (i + 1) + " " + r.n + " \u2014 best day " + (r.d | 0) + " \u00b7 " + (r.a | 0) + "/" + ARTS.length + " artifacts", "#ffe9a0"));
    if (!rows.length) this.ctx.msg(p.id, "No entries yet \u2014 finish a shift!", "#cccccc");
  }
  /** Best day desc, then unique artifacts desc. Ties keep the order they already had, so whoever got there first stays ahead,
   *  and replaying day 1 (items, escapes) can never move anyone up. The index tiebreak makes it stable on any engine. */
  rank(rows) {
    return rows.map((r, i) => [r, i])
      .sort((x, y) => ((y[0].d | 0) - (x[0].d | 0)) || ((y[0].a | 0) - (x[0].a | 0)) || (x[1] - y[1]))
      .map((x) => x[0]).slice(0, CFG.LB.SIZE);
  }
  loadLb() {
    let rows = [];
    try { rows = JSON.parse(api.getLobbyDbValue("bz_lb") || "[]"); } catch (e) { rows = []; }
    if (!Array.isArray(rows)) rows = [];
    return this.rank(rows.filter((r) => r && typeof r.n === "string")); // re-ranks boards saved under the old items-based order
  }
  updateLb(p) {
    const row = { n: p.name, e: p.data.totalExtracted, d: p.data.highestDaySurvived, a: foundCount(p.data), s: p.data.escapes };
    const i = this.lb.findIndex((r) => r.n === p.name);
    if (i >= 0) this.lb[i] = row; else this.lb.push(row);
    this.lb = this.rank(this.lb);
  }
  saveLb() { safe(() => api.setLobbyDbValue("bz_lb", JSON.stringify(this.lb))); }

  // ---------- HUD ----------
  hud() {
    const c = this.ctx, e = c.economy;
    const time = this.state === "active" ? Math.ceil(this.t / 20) : this.state === "lobby" ? Math.ceil(this.t / 20) : 0;
    const mm = Math.floor(time / 60) + ":" + String(time % 60).padStart(2, "0");
    const head = this.state === "active" ? "SHIFT " + mm : this.state === "deploying" ? "DEPLOYING" : this.state === "lobby" ? "NEXT SHIFT " + mm : "SHIFT OVER";
    const lives = "Lives " + "\u2665".repeat(e.lives) + "\u2022".repeat(Math.max(0, CFG.LIVES.MAX - e.lives)) + " " + e.lives + "/" + CFG.LIVES.MAX;
    for (const p of c.players.values()) {
      if (p.loc === "title" || p.loc === "lift" || p.loc === "tour") continue; // the scene owns their screen
      c.shop.refresh(p); // no-op unless cash / class / tiers changed
      safe(() => api.setClientOption(p.id, "RightInfoText",
        head + "\nDay " + e.day + " \u00b7 Quota " + money(e.deposited) + " / " + money(e.quota)
        + "\n" + lives
        + "\nCash " + money(p.data.cash) + " \u00b7 " + p.data.cls.toUpperCase() + " \u00b7 Log " + foundCount(p.data) + "/" + ARTS.length
        + "\n" + c.progress.hudLine(p)));
    }
  }
}
