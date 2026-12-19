// story.js - Dobbs, the lobby storyteller. A figure in the Safe Zone the player walks up to and clicks.
//
// Representation: one near-invisible, harmless base mob (so the engine has something to aim at and a name to show) with the
// `interactable` entity setting, wearing a handful of static Box parts. Parts never move, so there is no per-tick follow cost.
// Click detection: onPlayerAltAction / onPlayerClick report targetEId; index.js passes it to interact().
// Delivery: the documented `dialogue` client option (line + speakerName + voice), one line at a time, 4 lines at most.
//
// Saved per player in data.story: { seen:[beat ids], titled:0|1, lost:n, resets:n }. Each beat is told once and then lives in the
// journal (!journal). All text is in content.js; beats' unlock conditions are data (`needs`) there too.
import { CFG } from "./config.js";
import { CONTENT } from "./content.js";
import { safe, hdist, clamp, fmt, pick, isValid } from "./util.js";
import { createLabel, deleteMesh } from "./labels.js";
import { ARTS, foundCount } from "./catalog.js";

const BEATS = CONTENT.beats;

export class Story {
  constructor(ctx) {
    this.ctx = ctx;
    this.mob = null;
    this.parts = [];
    this.label = null;
    this.built = false;
    this.nextTry = 0;
    this.conv = new Map();    // pid -> conversation in progress
    this.clicks = new Map();  // pid -> tick of the last accepted click
    this.lastChatter = new Map();
    this.hinted = new Map();  // pid -> beat id they were last told about
  }

  // ------------------------------------------------------------------ the figure
  npcPos() { const h = CFG.HUB, N = CFG.STORY.NPC; return [h.cx + 0.5 + N.dx, h.y + 1, h.cz + 0.5 + N.dz]; }

  init(n) {
    if (this.built || !CFG.STORY.ENABLED || !this.ctx.hub.ready || n < this.nextTry) return;
    this.build();
  }

  build() {
    const c = this.ctx, [x, y, z] = this.npcPos();
    const mob = safe(() => api.attemptSpawnMob("Zombie", x, y, z, { name: CONTENT.npc.name, playSoundOnSpawn: false }), null);
    if (!mob) { this.nextTry = c.tickN + 200; return; }
    this.mob = mob;
    const S = (k, v) => safe(() => api.setMobSetting(mob, k, v));
    S("maxHealth", 9999); S("initialHealth", 9999); S("onDeathItemDrops", []);
    S("attackDamage", 0); S("baseWalkingSpeed", 0); S("baseRunningSpeed", 0);
    safe(() => api.setMobAiState(mob, "disabled", null, { hold: true }));
    const E = (k, v) => safe(() => api.setTargetedPlayerSettingForEveryone(mob, k, v, true));
    E("opacity", CFG.BASE_OPACITY); E("canAttack", false); E("interactable", true); E("interactionPrompt", CONTENT.npc.prompt);
    // the body: a tired man in a yellowed shirt, facing the middle of the Safe Zone (-x)
    const part = (dx, dy, dz, w, h, d, rgb) => {
      const eid = safe(() => api.attemptCreateMeshEntity("Box", { width: w, height: h, depth: d, diffuseColor: rgb, emissiveColor: [0, 0, 0], hideDist: 30 }), null);
      if (!eid) return;
      safe(() => api.setPosition(eid, x + dx, y + dy, z + dz));
      this.parts.push(eid);
    };
    const SHIRT = [96, 88, 52], TROUSER = [38, 36, 44], SKIN = [205, 188, 160];
    part(0, 0.45, -0.12, 0.2, 0.9, 0.18, TROUSER); part(0, 0.45, 0.12, 0.2, 0.9, 0.18, TROUSER);
    part(0, 1.25, 0, 0.3, 0.7, 0.56, SHIRT);
    part(0, 1.2, -0.38, 0.16, 0.7, 0.14, SHIRT); part(0, 1.2, 0.38, 0.16, 0.7, 0.14, SHIRT);
    part(-0.06, 1.85, 0, 0.3, 0.32, 0.3, SKIN);
    part(-0.17, 1.3, 0, 0.02, 0.4, 0.06, [200, 40, 40]);   // lanyard
    part(-0.18, 1.12, 0, 0.02, 0.1, 0.08, [240, 240, 240]); // badge
    for (const dz of [-0.07, 0.07]) part(-0.22, 1.88, dz, 0.02, 0.04, 0.04, [20, 20, 20]);
    this.label = createLabel([x, y + 2.6, z], CONTENT.npc.label, [217, 201, 160]);
    this.built = true;
    for (const p of c.players.values()) this.refreshPrompt(p);
  }

  teardown() {
    for (const eid of this.parts) deleteMesh(eid);
    this.parts = [];
    deleteMesh(this.label); this.label = null;
    if (this.mob) safe(() => api.despawnMob(this.mob));
    this.mob = null;
    this.built = false;
  }

  tick(n) {
    this.init(n);
    for (const cv of Array.from(this.conv.values())) this.stepConv(cv, n);
    if (this.built && n % 100 === 0 && !isValid(this.mob)) { this.teardown(); this.nextTry = n; } // someone despawned him: rebuild
  }

  // ------------------------------------------------------------------ unlock rules
  vars(p) {
    const d = p.data, e = this.ctx.economy;
    return { name: p.name, day: e.day, quota: "$" + e.quota, lives: e.lives, max: CFG.LIVES.MAX, found: foundCount(d), total: ARTS.length, best: d.highestDaySurvived };
  }
  needsMet(p, nd) {
    const d = p.data, s = d.story, e = this.ctx.economy;
    if (!nd) return true;
    if (nd.escapes != null && d.escapes < nd.escapes) return false;
    if (nd.found != null && foundCount(d) < nd.found) return false;
    if (nd.foundAll && foundCount(d) < ARTS.length) return false;
    if (nd.lost != null && s.lost < nd.lost) return false;
    if (nd.resets != null && s.resets < nd.resets) return false;
    if (nd.ms != null && !d.ms.includes(nd.ms)) return false;
    if (nd.set != null && !d.sets.includes(nd.set)) return false;
    if (nd.lives != null && e.lives > nd.lives) return false;
    if (nd.day != null && e.day < nd.day) return false;
    return true;
  }
  /** The first beat (in content order) whose conditions hold and that this player has not heard. */
  pending(p) { const seen = p.data.story.seen; return BEATS.find((b) => !seen.includes(b.id) && this.needsMet(p, b.needs)) || null; }

  refreshPrompt(p) {
    if (!this.mob) return;
    safe(() => api.setOtherEntitySetting(p.id, this.mob, "interactionPrompt", this.pending(p) ? CONTENT.npc.promptNews : CONTENT.npc.prompt));
  }
  /** Tell a player once per new beat that Dobbs has news. */
  hint(p) {
    if (!CFG.STORY.HINT || !this.mob) return;
    const b = this.pending(p);
    this.refreshPrompt(p);
    if (b && this.hinted.get(p.id) !== b.id) { this.hinted.set(p.id, b.id); this.ctx.msg(p.id, CONTENT.npc.hint, CFG.STORY.COLOR); }
  }

  /** The shift is over. `res` is Economy.settle's result; only players who were deployed witnessed it. */
  onShiftEnd(p, res) {
    const s = p.data.story;
    if (res.lifeLost) s.lost = Math.min(9999, s.lost + 1);
    if (res.reset) s.resets = Math.min(9999, s.resets + 1);
    if (res.lifeLost || res.reset) this.ctx.store.markDirty(p.id);
  }

  // ------------------------------------------------------------------ talking
  /** From onPlayerAltAction / onPlayerClick. True = the input was aimed at Dobbs and is consumed. */
  interact(pid, targetEId) {
    if (!this.built || !targetEId || targetEId !== this.mob) return false;
    const c = this.ctx, p = c.players.get(pid);
    if (!p) return true;
    if (c.tickN - (this.clicks.get(pid) ?? -1e9) < CFG.STORY.CLICK_COOLDOWN) return true;
    this.clicks.set(pid, c.tickN);
    if (p.loc !== "hub" || this.conv.has(pid)) return true;
    this.talk(p);
    return true;
  }

  talk(p) {
    const c = this.ctx, S = CFG.STORY, s = p.data.story;
    const pos = safe(() => api.getPosition(p.id), null), npc = this.npcPos();
    if (!pos || hdist(pos, npc) > S.NPC.RANGE) return c.msg(p.id, CONTENT.npc.tooFar, "#cccccc");
    const vars = this.vars(p);
    let lines, beat = this.pending(p);
    if (beat) {
      lines = beat.lines;
      s.seen.push(beat.id); // told exactly once, saved at once
      c.store.markDirty(p.id);
      c.store.save(p.id);
    } else {
      const pool = CONTENT.chatter.filter((ch) => this.needsMet(p, ch.needs));
      let ch = pick(pool);
      if (pool.length > 1 && ch === this.lastChatter.get(p.id)) ch = pick(pool.filter((x) => x !== ch));
      this.lastChatter.set(p.id, ch);
      lines = ch ? ch.lines : [CONTENT.npc.busy];
    }
    lines = lines.slice(0, S.MAX_LINES).map((l) => fmt(l, vars));
    const cv = { p, lines, i: 0, nextAt: c.tickN, endAt: 0, beat: !!beat };
    this.conv.set(p.id, cv);
    this.stepConv(cv, c.tickN);
    this.refreshPrompt(p);
  }

  ticksFor(line) { const L = CFG.STORY.LINE_TICKS; return clamp(Math.round(L.MIN + line.length * L.PER_CHAR - 60), L.MIN, L.MAX); }

  stepConv(cv, n) {
    const c = this.ctx, S = CFG.STORY, p = cv.p;
    const pos = c.players.get(p.id) === p ? safe(() => api.getPosition(p.id), null) : null;
    if (!pos || p.loc !== "hub" || hdist(pos, this.npcPos()) > S.NPC.LEAVE_RANGE) return this.endConv(cv); // left, walked off, or was taken away
    if (cv.i < cv.lines.length) {
      if (n < cv.nextAt) return;
      const line = cv.lines[cv.i++];
      c.dialogue(p, line, CONTENT.npc.name, S.VOICE);
      if (S.ECHO_CHAT) c.msg(p.id, CONTENT.npc.name + ": " + line, S.COLOR);
      cv.nextAt = n + this.ticksFor(line);
      if (cv.i >= cv.lines.length) cv.endAt = cv.nextAt + S.END_LINGER;
    } else if (n >= cv.endAt) {
      if (cv.beat) c.msg(p.id, CONTENT.npc.reread, "#aaaaaa");
      this.endConv(cv);
    }
  }
  endConv(cv) {
    if (this.conv.get(cv.p.id) !== cv) return;
    this.conv.delete(cv.p.id);
    this.ctx.hideDialogue(cv.p);
  }

  /** The player left, or was taken to a scene: stop their conversation without touching the (possibly gone) player. */
  onLeave(pid) { this.conv.delete(pid); this.clicks.delete(pid); this.lastChatter.delete(pid); this.hinted.delete(pid); }

  // ------------------------------------------------------------------ the journal
  journal(p) {
    const c = this.ctx, seen = p.data.story.seen, vars = this.vars(p);
    const told = BEATS.filter((b) => seen.includes(b.id));
    if (!told.length) return c.msg(p.id, CONTENT.npc.journalEmpty, "#cccccc");
    c.msg(p.id, fmt(CONTENT.npc.journalHeader, { n: told.length, of: BEATS.length }), "#ffd700");
    for (const b of told) c.msg(p.id, "\u2022 " + b.title + ": " + b.lines.map((l) => fmt(l, vars)).join(" "), CFG.STORY.COLOR);
    c.msg(p.id, CONTENT.npc.journalFooter, "#aaaaaa");
  }
}
