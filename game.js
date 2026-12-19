// game.js - the dependency-injection container. Modules receive `ctx` (this) and reach siblings through it.
import { CFG } from "./config.js";
import { BuildQueue, PackedRecord } from "./queue.js";
import { Scheduler, safe, vdist, vsub, hdist, secs } from "./util.js";
import { Store } from "./store.js";
import { PState } from "./state.js";
import { Loot, scanInventory } from "./scrap.js";
import { Economy } from "./economy.js";
import { Classes } from "./classes.js";
import { Facility } from "./facility.js";
import { HorrorManager } from "./horrors.js";
import { Hub } from "./hub.js";
import { Round } from "./round.js";
import { Scares } from "./scares.js";
import { Flyby } from "./flyby.js";
import { Shop } from "./shop.js";
import { Hiding } from "./hiding.js";
import { Atmosphere } from "./atmosphere.js";
import { Admin } from "./admin.js";
import { Artifacts } from "./artifacts.js";
import { Director } from "./director.js";
import { Progress } from "./progress.js";
import { foundCount } from "./catalog.js";
import { CameraLock } from "./camera.js";
import { Scenes } from "./scenes.js";
import { Story } from "./story.js";

export class Game {
  constructor(loadHook) {
    this.tickN = 0;
    this.players = new Map();
    this.views = new Map();
    this.interact = new Map();
    this.sched = new Scheduler();
    this.queue = new BuildQueue(CFG.BUILD_CAP, loadHook);
    this.store = new Store();
    this.loot = new Loot();
    this.classes = new Classes(this);
    this.economy = new Economy(this);
    this.facility = new Facility(this);
    this.horrors = new HorrorManager(this);
    this.hub = new Hub(this);
    this.round = new Round(this);
    this.admin = new Admin(this);
    this.shop = new Shop(this);
    this.flyby = new Flyby(this);
    this.scares = new Scares(this);
    this.hiding = new Hiding(this);
    this.atmosphere = new Atmosphere(this);
    this.director = new Director(this);
    this.artifacts = new Artifacts(this);
    this.progress = new Progress(this);
    this.camera = new CameraLock(this);
    this.scenes = new Scenes(this);
    this.story = new Story(this);
  }

  // ---------- messaging ----------
  msg(pid, text, color) { if (pid) safe(() => api.sendMessage(pid, text, color ? { color } : undefined)); }
  broadcast(text, color) { safe(() => api.broadcastMessage(text, color ? { color } : undefined)); }
  broadcastRaw(styled) { safe(() => api.broadcastMessage(styled)); }
  broadcastQuota() { /* HUD already shows live quota each second */ }
  /** Small centre-screen status line; only sends when the text changes. */
  status(p, text) {
    if (p.uiText === text) return;
    p.uiText = text;
    safe(() => api.setClientOption(p.id, "middleTextLower", text));
  }
  /** One line in the dialogue panel (documented `dialogue` client option). Reduced-effects mode drops the voice blips. */
  dialogue(p, line, speaker, voice) {
    const opt = { line, speakerName: speaker };
    if (voice && !this.director.reduced()) opt.voice = voice;
    safe(() => api.setClientOption(p.id, "dialogue", opt));
  }
  hideDialogue(p) { safe(() => api.setClientOption(p.id, "dialogue", null)); }
  /** Any click / alt action / tap / the Start button: a scene may claim it. */
  sceneInput(pid) { return this.scenes.input(pid); }
  activeCount() { return Math.max(1, this.players.size); }

  // ---------- player lifecycle ----------
  join(pid) {
    const name = safe(() => api.getEntityName(pid), "player");
    const data = this.store.load(pid);
    const p = new PState(pid, name, data);
    p.isOwner = this.admin.detectOwner(pid, name);
    p.joinTick = this.tickN;
    this.players.set(pid, p);
    safe(() => api.setClientOption(pid, "canChange", false));
    safe(() => api.setClientOption(pid, "autoRespawn", false));
    safe(() => api.setClientOption(pid, "showKillfeed", false));
    if (p.isOwner) this.broadcast("[OWNER] " + name + " has joined.", CFG.OWNER_GOLD);
    this.progress.onJoin(p); // nametag (owner prefix, title, colour) + one-time message for old saves
    this.classes.applyStats(p, true);
    this.msg(pid, "Welcome to THE BACKROOMS CO. Collect scrap, hide from the entities, spend your pay in the Shop. Type !help.", "#ffd966");
    if (this.hub.ready) {
      const s = this.hub.spawn; safe(() => api.setPosition(pid, s[0], s[1], s[2]));
    }
    safe(() => api.setClientOption(pid, "middleTextLower", ""));
    this.shop.giveToken(p);
    this.round.hubLook(p);
    if (this.scenes.wantsTitle(p)) this.scenes.startTitle(p); // the title room doubles as the loading screen; afterTitle() continues
    else this.afterTitle(p);
    this.story.hint(p);
  }

  /** After the title room (or straight away when it is off): first-timers get the tutorial, returning players join a running shift. */
  afterTitle(p) {
    const pid = p.id;
    if (this.players.get(pid) !== p) return;
    if (!p.data.tutorial) return this.startTutorialSoon(p);
    if (this.round.state === "active" && this.round.t > CFG.LATE_JOIN_CUTOFF) {
      this.economy.assignContract(p);
      p.autoDeployAt = this.tickN + secs(5);
      this.msg(pid, "A shift is running \u2014 deploying you in 5 seconds\u2026", "#7CFC00");
    }
    this.story.hint(p);
  }
  leave(pid) {
    if (this.flyby.tours.delete(pid)) safe(() => api.setTargetedPlayerSettingForEveryone(pid, "canSee", true, true));
    this.scenes.onLeave(pid);  // title / elevator state, shared entities when the last viewer goes, the camera lock
    this.story.onLeave(pid);
    this.scares.stop(pid);
    const lp = this.players.get(pid);
    if (lp && (lp.data.highestDaySurvived > 0 || foundCount(lp.data) > 0)) this.round.updateLb(lp); // keep the board current if they leave mid-shift
    this.store.forget(pid);
    this.players.delete(pid);
    this.views.delete(pid);
    this.round.votes.delete(pid);
  }

  /** First-timers get the fly-by as soon as the ship is built and they're standing on it. */
  startTutorialSoon(p) {
    this.sched.after(secs(3), () => {
      if (this.players.get(p.id) !== p || p.data.tutorial) return;
      if (p.loc === "tour") return;
      if (!this.hub.ready || p.loc !== "hub") return this.startTutorialSoon(p);
      this.flyby.start(p);
    });
  }

  // ---------- interaction dispatch (alt-action, click, chest-open all land here) ----------
  interactAt(pid, x, y, z) {
    if (x === undefined || x === null) return false;
    const fn = this.interact.get(x + "," + y + "," + z);
    if (!fn) return false;
    const p = this.players.get(pid);
    if (!p || this.tickN - p.lastUse < 8) return true;
    p.lastUse = this.tickN;
    safe(() => fn(p));
    return true;
  }

  // ---------- per-tick ----------
  tick() {
    const n = ++this.tickN;
    this.sched.run(n);
    this.queue.step();
    this.hub.init();
    this.round.tick(n);
    this.hub.tick(n);
    if (n % CFG.LOS_EVERY === 0) this.refreshViews(n);
    this.hiding.tick(n); // before the monsters think, so a fresh hide takes effect this tick
    this.horrors.update(n);
    this.director.tick(n);
    this.atmosphere.tick(n);
    this.scares.tick(n);
    this.flyby.tick();
    this.scenes.tick(n);
    this.story.tick(n);
    this.facility.tick(n);
    this.processWeights();
    if (n % 1200 === 0) this.store.flushDirty();
  }

  /** Emergency valve: drop queued builds and the cleanup record so the tick loop can recover. */
  shedMemory() {
    this.scares.stopAll();
    this.queue.jobs.length = 0;
    this.sched.clear();
    this.facility.placed = new PackedRecord();
    this.facility.spawnQueue = [];
    this.facility.resetLights();
    this.facility.spots = new Set();
    this.loot.clearAll();
    this.facility.ready = false;
    this.facility.generating = false;
    this.broadcast("The facility is unstable \u2014 rebuilding next shift.", "#ff8888");
    if (this.round.state === "active") this.round.t = Math.min(this.round.t, 20);
  }

  refreshViews(n) {
    const dt = CFG.LOS_EVERY / 20;
    for (const p of this.players.values()) {
      if (p.loc !== "facility" || !p.alive) { this.views.delete(p.id); continue; }
      const pos = safe(() => api.getPosition(p.id), null);
      if (!pos) continue;
      const f = safe(() => api.getPlayerFacingInfo(p.id), null);
      if (!f) continue;
      this.views.set(p.id, { id: p.id, pos, cam: f.camPos, dir: f.dir });
      if (p.lastPos) {
        p.speed = hdist(pos, p.lastPos) / dt;
        const mult = this.classes.speedFor(p);
        if (p.speed > CFG.SPRINT_SPEED * mult && !safe(() => api.isPlayerCrouching(p.id), false)) p.noise = { pos, until: n + 30 };
      }
      p.lastPos = pos;
    }
  }

  processWeights() {
    let budget = 4;
    for (const p of this.players.values()) {
      if (!p.weightDirty) continue;
      if (budget-- <= 0) break;
      p.weightDirty = false;
      const w = scanInventory(p.id).reduce((a, i) => a + i.weight, 0);
      if (w !== p.weight) { p.weight = w; this.classes.applySpeed(p); }
    }
  }
}
