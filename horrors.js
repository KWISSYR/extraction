// horrors.js - four code-built horror entities: base mob (near-invisible) + BloxdBlock node attachments
// + follower mesh entities, driven by throttled tick AI. All entity calls are defensively wrapped.
import { CFG } from "./config.js";
import { safe, rint, rfloat, pick, vsub, vdot, vnorm, vlen, vdist, hdist, losClear, isValid, secs, clamp } from "./util.js";
import { deleteMesh } from "./labels.js";
import { HorrorLook } from "./horrors_look.js";

const COS = (deg) => Math.cos((deg * Math.PI) / 180);
const BASE_MOB = { stalker: "Zombie", hound: "Wolf", watcher: "Zombie", mimic: "Zombie" };

export class HorrorManager {
  constructor(ctx) {
    this.ctx = ctx;
    this.list = [];
    this.byMob = new Map();
    this.look = new HorrorLook(ctx, this); // visual redesign layer (CFG.HORROR_LOOK.ENABLED)
  }

  // ---------- spawn / despawn ----------
  spawn(kind, x, y, z) {
    const mobId = safe(() => api.attemptSpawnMob(BASE_MOB[kind], x, y, z, { name: "", playSoundOnSpawn: false }), null);
    if (!mobId) return null;
    const h = {
      kind, mobId, pos: [x, y, z], fwd: [0, 1], parts: [], phase: rint(0, 4), stunUntil: 0, frozen: false,
      born: this.ctx.tickN, nextBlink: 0, nextWarp: 0, stare: new Map(), whisp: new Map(), nextStep: 0, graceUntil: 0, nextPassby: 0, lock: null, burstUntil: 0,
      biteUntil: 0, nextPatrol: 0, wp: null, orbit: [], nextSound: 0, nextTwitch: 0,
      nextReloc: this.ctx.tickN + secs(30), nextRetarget: 0,
      targetId: null, hunt: null, search: null,
      visOverride: null, tierOverride: null, preview: false, revealed: false, // look layer / admin preview
    };
    this.configure(h);
    this.list.push(h);
    this.byMob.set(mobId, h);
    return h;
  }

  configure(h) {
    const id = h.mobId, S = (k, v) => safe(() => api.setMobSetting(id, k, v));
    const look = !!CFG.HORROR_LOOK.ENABLED; // master switch: off = the exact v9 parts below
    S("maxHealth", 9999); S("initialHealth", 9999);
    S("onDeathItemDrops", []);
    safe(() => api.setTargetedPlayerSettingForEveryone(id, "opacity", CFG.BASE_OPACITY, true));
    safe(() => api.setTargetedPlayerSettingForEveryone(id, "canAttack", false, true));
    if (h.kind === "stalker") {
      S("attackDamage", CFG.STALKER.damage); S("attackInterval", 1200); S("attackRadius", 2.2);
      S("baseRunningSpeed", CFG.STALKER.runSpeed); S("baseWalkingSpeed", 4);
      if (!look) this.attachStalker(h);
    } else if (h.kind === "hound") {
      S("attackDamage", CFG.HOUND.damage); S("attackInterval", 900); S("attackRadius", 2.4);
      S("baseWalkingSpeed", CFG.HOUND.patrolSpeed); S("baseRunningSpeed", CFG.HOUND.burstSpeed);
      if (!look) this.followHound(h);
    } else if (h.kind === "watcher") {
      S("attackDamage", 0); S("baseWalkingSpeed", 0); S("baseRunningSpeed", 0);
      safe(() => api.setMobAiState(id, "disabled", null, { hold: true }));
      if (!look) this.attachWatcher(h);
    } else if (h.kind === "mimic") {
      S("attackDamage", CFG.MIMIC.damage); S("attackInterval", 700); S("attackRadius", 2.2);
      S("baseRunningSpeed", CFG.MIMIC.runSpeed); S("baseWalkingSpeed", 5);
      if (!look) this.attachMimic(h);
    }
    if (look) this.look.attach(h); // the redesign owns this monster's parts from here on
  }

  attach(h, node, type, opts, off, rot) {
    safe(() => api.updateEntityNodeMeshAttachment(h.mobId, node, type, opts, off || [0, 0, 0], rot || [0, 0, 0]));
  }
  follower(h, type, opts, off) {
    const eid = safe(() => api.attemptCreateMeshEntity(type, opts), null);
    if (eid) h.parts.push({ eid, off });
    return eid;
  }

  // ---- visuals ----
  // Box followers: off = [right, up, forward]. Emissive parts glow in the dark. twitch = random jitter.
  box(h, w, ht, d, rgb, off, glow = false, twitch = 0) {
    const eid = this.follower(h, "Box", { width: w, height: ht, depth: d, diffuseColor: rgb, emissiveColor: glow ? rgb : [0, 0, 0], hideDist: 40 }, off);
    if (eid) h.parts[h.parts.length - 1].twitch = twitch;
  }
  limb(h, node, block, size, off, rot) { this.attach(h, node, "BloxdBlock", { blockName: block, size }, off, rot); }
  /** A row of uneven teeth at height y, `f` blocks forward. */
  teeth(h, count, spread, y, f, len) {
    for (let k = 0; k < count; k++) {
      const x = -spread / 2 + (spread * k) / (count - 1);
      this.box(h, 0.05, len * (k % 2 ? 0.6 : 1), 0.05, [235, 225, 170], [x, y, f], true);
    }
  }

  // The Hollow: starved, too tall, arms to the floor, a jaw that hangs open
  attachStalker(h) {
    this.limb(h, "TorsoNode", "Obsidian", [0.35, 1.7, 0.2], [0, 0.3, 0]);
    this.limb(h, "ArmLeftMesh", "Black Concrete", [0.1, 2.5, 0.1], [0, -1.0, 0], [0.15, 0, 0.3]);
    this.limb(h, "ArmRightMesh", "Black Concrete", [0.1, 2.5, 0.1], [0, -1.0, 0], [-0.25, 0, -0.3]);
    this.limb(h, "LegLeftMesh", "Obsidian", [0.12, 1.8, 0.12], [0, -0.7, 0]);
    this.limb(h, "LegRightMesh", "Obsidian", [0.12, 1.8, 0.12], [0, -0.7, 0]);
    this.box(h, 0.46, 0.62, 0.46, [190, 180, 165], [0, 2.55, 0], false, 0.07); // skull
    for (const x of [-0.13, 0.13]) this.box(h, 0.09, 0.13, 0.05, [255, 0, 0], [x, 2.66, 0.38], true, 0.02);
    this.box(h, 0.3, 0.52, 0.08, [20, 0, 0], [0, 2.14, 0.33]);                 // hanging maw
    this.teeth(h, 4, 0.24, 2.36, 0.4, 0.14);
    this.teeth(h, 3, 0.2, 1.93, 0.4, 0.12);
    for (const y of [1.25, 1.45]) this.box(h, 0.5, 0.05, 0.05, [200, 190, 165], [0, y, 0.24]); // ribs
  }

  // Flesh Hound: skinless, spined, four eyes, split jaw
  followHound(h) {
    const RED = [120, 8, 8], RAW = [190, 40, 35], BONE = [225, 215, 185];
    this.box(h, 0.8, 0.55, 0.8, RED, [0, 0.95, -0.3], false, 0.06);
    this.box(h, 0.9, 0.7, 0.7, RAW, [0, 1.05, 0.35], false, 0.06);
    this.box(h, 0.55, 0.45, 0.55, RED, [0, 1.0, 1.0], false, 0.12);
    for (const [x, y] of [[-0.18, 1.14], [0.18, 1.14], [-0.08, 1.02], [0.08, 1.02]]) this.box(h, 0.07, 0.07, 0.05, [255, 190, 0], [x, y, 1.45], true);
    this.teeth(h, 5, 0.4, 0.82, 1.42, 0.18);
    this.box(h, 0.4, 0.12, 0.4, [70, 0, 0], [0, 0.45, 1.15], false, 0.1);     // dropped jaw
    this.teeth(h, 4, 0.34, 0.56, 1.4, 0.13);
    for (const f of [-0.5, -0.15, 0.2, 0.55]) this.box(h, 0.1, 0.45, 0.1, BONE, [0, 1.55, f], false, 0.04); // spine
    for (const x of [-0.55, 0.55]) for (const f of [-0.55, 0.6]) this.box(h, 0.14, 0.95, 0.14, RED, [x, 0.48, f], false, 0.1);
  }

  // Static Watcher: four blocks of thin black with a white, grinning face
  attachWatcher(h) {
    this.limb(h, "TorsoNode", "Black Wool", [0.3, 2.8, 0.2], [0, 0.8, 0]);
    this.limb(h, "ArmLeftMesh", "Black Concrete", [0.08, 3.2, 0.08], [0, -1.3, 0], [0.05, 0, 0.12]);
    this.limb(h, "ArmRightMesh", "Black Concrete", [0.08, 3.2, 0.08], [0, -1.3, 0], [-0.05, 0, -0.12]);
    this.limb(h, "LegLeftMesh", "Obsidian", [0.12, 2.2, 0.12], [0, -1.0, 0]);
    this.limb(h, "LegRightMesh", "Obsidian", [0.12, 2.2, 0.12], [0, -1.0, 0]);
    this.box(h, 0.52, 0.85, 0.52, [235, 235, 230], [0, 3.45, 0], true, 0.05);
    for (const x of [-0.14, 0.14]) this.box(h, 0.14, 0.2, 0.05, [0, 0, 0], [x, 3.62, 0.42], false, 0.03);
    this.box(h, 0.42, 0.09, 0.05, [200, 0, 0], [0, 3.22, 0.42], true);       // grin
    for (const x of [-0.24, 0.24]) this.box(h, 0.07, 0.14, 0.05, [200, 0, 0], [x, 3.3, 0.41], true);
    for (let k = 0; k < 4; k++) { // four orbiting bedrock shards
      const eid = safe(() => api.attemptCreateMeshEntity("BloxdBlock", { blockName: "Bedrock", size: 0.3 }), null);
      if (eid) h.orbit.push(eid);
    }
  }

  // Mimic: a chest that's mostly mouth
  attachMimic(h) {
    this.limb(h, "TorsoNode", "Loot Chest", [1.15, 0.7, 1.15], [0, -0.1, 0]);
    this.limb(h, "ArmLeftMesh", "Black Wool", [0.12, 1.8, 0.12], [0, -0.7, 0], [0, 0, 0.5]);
    this.limb(h, "ArmRightMesh", "Black Wool", [0.12, 1.8, 0.12], [0, -0.7, 0], [0, 0, -0.5]);
    this.limb(h, "LegLeftMesh", "Dark Red Brick", [0.2, 0.9, 0.2], [0, -0.3, 0]);
    this.limb(h, "LegRightMesh", "Dark Red Brick", [0.2, 0.9, 0.2], [0, -0.3, 0]);
    this.box(h, 0.9, 0.2, 0.9, [110, 70, 30], [0, 2.0, -0.1], false, 0.14);   // snapping lid
    this.teeth(h, 6, 0.8, 1.77, 0.62, 0.3);
    this.teeth(h, 5, 0.7, 1.36, 0.66, 0.24);
    this.box(h, 0.22, 0.08, 0.7, [190, 20, 50], [0, 1.25, 0.8], false, 0.12); // tongue
    for (const x of [-0.25, 0.25]) this.box(h, 0.11, 0.11, 0.05, [255, 230, 0], [x, 2.15, 0.45], true, 0.05);
  }

  remove(h) {
    this.look.detach(h); // look parts first, while the mob entity still exists
    for (const p of h.parts) deleteMesh(p.eid);
    for (const e of h.orbit) deleteMesh(e);
    h.parts = []; h.orbit = [];
    this.byMob.delete(h.mobId);
    const i = this.list.indexOf(h);
    if (i >= 0) this.list.splice(i, 1);
    safe(() => api.despawnMob(h.mobId));
  }
  despawnAll() { for (const h of this.list.slice()) this.remove(h); this.look.detachAll(); }
  onMobDespawned(mobId) {
    const h = this.byMob.get(mobId);
    if (!h) return;
    this.look.detach(h);
    for (const p of h.parts) deleteMesh(p.eid);
    for (const e of h.orbit) deleteMesh(e);
    this.byMob.delete(mobId);
    const i = this.list.indexOf(h);
    if (i >= 0) this.list.splice(i, 1);
  }

  // ---------- round population ----------
  populate() {
    const extraPlayers = this.ctx.activeCount(), day = this.ctx.economy.day, fac = this.ctx.facility;
    const counts = this.countsFor(day, extraPlayers);
    let total = 0;
    for (const kind of Object.keys(counts)) {
      for (let k = 0; k < counts[kind]; k++) {
        const p = fac.center(this.monsterCell());
        if (this.spawn(kind, p[0], p[1], p[2])) total++;
      }
    }
    this.ctx.broadcast("Day " + day + ": the facility is awake.", "#ff8888");
  }

  /** How many of each monster for this day and lobby size. */
  countsFor(day, players) {
    const row = CFG.DAYS[Math.min(day, CFG.DAYS.length) - 1];
    const counts = { stalker: row.stalker, hound: row.hound, watcher: row.watcher };
    const kinds = ["stalker", "hound", "watcher"];
    const extra = Math.floor(Math.max(0, day - CFG.DAYS.length) / CFG.EXTRA_EVERY);
    for (let k = 0; k < extra; k++) counts[kinds[k % 3]]++;
    // big lobbies still get more, as before (watchers only once they've been introduced)
    counts.stalker += counts.stalker ? Math.floor(players / 25) : 0;
    counts.hound += Math.floor(players / 30);
    counts.watcher += counts.watcher ? Math.floor(players / 40) : 0;
    for (const k of kinds) counts[k] = Math.min(counts[k], CFG.MONSTER_CAP[k]);
    return counts;
  }

  // ---------- the safe zone around the elevator ----------
  inSafe(pos) {
    const fac = this.ctx.facility;
    const e = [fac.cx(0) + 0.5, 0, fac.cz(0) + 0.5];
    return hdist(pos, e) < CFG.SAFE_RADIUS;
  }
  /** A random room outside the safe zone (the farthest room if the radius leaves none). */
  monsterCell() {
    const fac = this.ctx.facility;
    const open = fac.cells.filter((c) => c.type !== "vault" && !this.inSafe(fac.center(c)));
    return open.length ? pick(open) : fac.cell(fac.N - 1, fac.N - 1);
  }
  /** Send a monster that strayed into the safe zone back out, with its memory wiped. */
  evict(h) {
    const p = this.ctx.facility.center(this.monsterCell());
    safe(() => api.setPosition(h.mobId, p[0], p[1], p[2]));
    safe(() => api.setMobAiState(h.mobId, "idle", null));
    Object.assign(h, { pos: p, targetId: null, hunt: null, search: null, lock: null, wp: null, frozen: false, burstUntil: 0, biteUntil: 0 });
  }

  triggerMimic(pos, p) {
    const h = this.spawn("mimic", pos[0], pos[1], pos[2]);
    for (const q of this.ctx.players.values()) {
      const qp = safe(() => api.getPosition(q.id), null);
      if (qp && vdist(qp, pos) < 45) {
        safe(() => api.playSound(q.id, "horrorFright", this.ctx.director.cap(1), 0.9, { playerIdOrPos: pos, maxHearDist: 45 }));
        this.ctx.director.shake(q.id, 0.6, 700);
      }
    }
    safe(() => api.playParticleEffect({
      texture: "soul_0", pos1: [pos[0] - 0.4, pos[1], pos[2] - 0.4], pos2: [pos[0] + 0.4, pos[1] + 1.2, pos[2] + 0.4],
      dir1: [-4, 0, -4], dir2: [4, 5, 4], minLifeTime: 0.5, maxLifeTime: 1.4, minEmitPower: 3, maxEmitPower: 7,
      minSize: 0.3, maxSize: 0.7, gravity: [0, -2, 0], manualEmitCount: 70, blendMode: 1,
      hideDist: 24,
      velocityGradients: [{ timeFraction: 0, factor: 1, factor2: 1 }],
      colorGradients: [{ timeFraction: 0, minColor: [10, 0, 10, 1], maxColor: [90, 0, 30, 1] }],
    }));
    if (h) { this.chase(h, p ? p.id : null, true); if (CFG.HORROR_LOOK.ENABLED) this.look.reveal(h); }
    if (p) this.ctx.msg(p.id, "IT WAS A MIMIC!", "#ff3333");
  }

  /** director.onTeammateLost hook: visual-only "it took someone" pose + drips on nearby monsters. */
  feedAt(pos) { if (CFG.HORROR_LOOK.ENABLED) this.look.feedAt(pos); }

  /** Admin preview: state/tier overrides applied immediately (see !monster / !parts). */
  adminPreview(state, tier, only = null) {
    if (!CFG.HORROR_LOOK.ENABLED) return [];
    if (state === "clear") { this.look.clearPreview(); return []; }
    return this.look.preview(state, tier, only);
  }

  // ---------- queries ----------
  nearest(pos, maxD) {
    let best = null, bd = maxD;
    for (const h of this.list) {
      const d = vdist(pos, h.pos);
      if (d < bd) { bd = d; best = h; }
    }
    return best ? { h: best, d: bd } : null;
  }
  stunAround(pos, r, ticks) {
    let n = 0;
    const now = this.ctx.tickN;
    for (const h of this.list) {
      if (vdist(pos, h.pos) > r) continue;
      h.stunUntil = now + ticks; n++;
      this.freeze(h, true);
    }
    return n;
  }

  // ---------- AI helpers ----------
  freeze(h, hard = false) {
    if (h.frozen && !hard) return;
    h.frozen = true;
    safe(() => api.setMobAiState(h.mobId, "disabled", null, { hold: true }));
    safe(() => api.setVelocity(h.mobId, 0, 0, 0));
  }
  chase(h, pid, hold = true) {
    h.frozen = false;
    h.targetId = pid;
    if (pid) safe(() => api.setMobAiState(h.mobId, "chasing", { targetId: pid }, { hold }));
  }
  // Does `view` have the horror inside a cone (half-angle deg) with clear line of sight?
  watchedBy(v, hpos, deg, range) {
    const eye = [hpos[0], hpos[1] + 1.4, hpos[2]];
    const to = vsub(eye, v.cam);
    const d = vlen(to);
    if (d > range || d < 0.5) return d <= 0.5;
    if (vdot(vnorm(to), v.dir) < COS(deg)) return false;
    return losClear(v.cam, eye);
  }
  /** Nearest player this monster is allowed to know about (hidden players are skipped). */
  nearestView(pos, h) {
    let best = null, bd = 1e9;
    for (const v of this.ctx.views.values()) {
      if (h && this.ctx.hiding.isHiddenFrom(v.id, h.mobId)) continue;
      const d = vdist(pos, v.pos);
      if (d < bd) { bd = d; best = v; }
    }
    return best ? { v: best, d: bd } : null;
  }

  // ---------- aggro: hunt / lose / search / patrol ----------
  /** This monster watched the player get into a closet. */
  hunt(h, pid) {
    if (h.kind === "watcher") return;
    h.hunt = pid;
    h.search = null;
    this.chase(h, pid, true);
  }
  /** The player hid unseen: if this monster was after them, it starts searching where they vanished. */
  loseTrack(h, pid, pos, n) {
    if (h.kind === "watcher") { h.stare.delete(pid); return; }
    if (h.targetId !== pid && !(h.lock && h.lock.pid === pid)) return;
    h.targetId = null; h.lock = null; h.hunt = null; h.wp = null; h.frozen = false;
    h.search = { pos: pos.slice(), until: n + CFG.HIDE.SEARCH_TICKS, next: 0, pid, closet: pos.slice(), stage: 0, visitAt: n + rint(CFG.FEAR.HIDE.APPROACH[0], CFG.FEAR.HIDE.APPROACH[1]), lingerEnd: 0, mid: 0, knock2: false };
    this.wander(h, n); // stop the chase on this tick, not the next AI update
  }
  /** Search around the last known spot, test the closet it vanished into, then fall back to patrol. */
  wander(h, n) {
    const S = h.search;
    if (S && S.closet && this.visitCloset(h, S, n)) return; // walking to / lingering at a closet
    if (h.frozen || h.targetId) { h.wp = null; if (h.search) h.search.next = 0; } // re-issue movement
    h.frozen = false;
    h.targetId = null;
    if (h.search && n >= h.search.until) { h.search = null; h.wp = null; }
    let dest = null;
    if (h.search) {
      if (n < h.search.next) return;
      h.search.next = n + 40;
      const sp = h.search.pos;
      dest = [sp[0] + rfloat(-5, 5), sp[1], sp[2] + rfloat(-5, 5)];
      h.wp = null;
    } else {
      if (this.passby(h, n)) return;
      if (h.wp && n < h.nextPatrol && hdist(h.pos, h.wp) >= 2.5) return;
      h.wp = this.pickPatrol(h);
      h.nextPatrol = n + 220;
      dest = h.wp;
    }
    safe(() => api.setMobAiState(h.mobId, "walkingToPosition", { pos: dest }, { hold: true }));
  }
  /** Where an idle monster goes next: the elevator during the finale, toward the most stressed player under pressure, else anywhere. */
  pickPatrol(h) {
    const d = this.ctx.director, f = this.ctx.facility;
    if (d.finale() && h.kind !== "watcher") {
      const e = f.center(f.cells.find((c) => c.type === "start") || f.cells[0]);
      return [e[0] + rfloat(-6, 6), e[1], e[2] + rfloat(-6, 6)];
    }
    return d.patrolCell(h) || f.center(this.monsterCell());
  }
  /** A monster patrolling close to a closet with someone hiding in it may stop to test it. True if it started a visit. */
  passby(h, n) {
    const H = CFG.FEAR.HIDE;
    if (!H.VISIT || !this.ctx.director.enabled() || h.kind === "watcher" || n < h.nextPassby) return false;
    for (const p of this.ctx.players.values()) {
      if (!p.hidden || p.hidden.seen.has(h.mobId)) continue;
      const v = this.ctx.views.get(p.id);
      if (!v || hdist(h.pos, v.pos) > H.PASSBY) continue;
      h.nextPassby = n + 200;
      if (Math.random() >= H.PASSBY_CHANCE) return false;
      h.search = { pos: v.pos.slice(), until: n + 240, next: 0, pid: p.id, closet: v.pos.slice(), stage: 1, visitAt: n, lingerEnd: 0, mid: 0, knock2: false };
      return this.visitCloset(h, h.search, n);
    }
    return false;
  }
  /**
   * The closet visit: approach, linger beside it (knocking, then silence), then roll whether it opens the door.
   * Not found: it leaves. Found: the door swings open, it hesitates for HIDE.GRACE ticks, then hunts you (one hit, never a kill).
   * Returns true while this monster's movement is being handled here.
   */
  visitCloset(h, S, n) {
    const H = CFG.FEAR.HIDE, c = this.ctx;
    if (!H.VISIT || !c.director.enabled()) return false;
    const q = c.players.get(S.pid);
    if (!q || !q.hidden || q.hidden.seen.has(h.mobId)) { S.closet = null; return false; } // they left, or it already knows: ordinary search
    if (S.stage === 0) { if (n < S.visitAt) return false; S.stage = 1; }
    if (S.stage === 1) {
      if (hdist(h.pos, S.closet) > 2.6) {
        S.until = Math.max(S.until, n + 240); // keep searching while it walks over
        if (n >= S.next) { S.next = n + 20; h.frozen = false; safe(() => api.setMobAiState(h.mobId, "walkingToPosition", { pos: S.closet }, { hold: true })); }
        return true;
      }
      S.stage = 2;
      const linger = rint(H.LINGER[0], H.LINGER[1]);
      S.lingerEnd = n + linger; S.mid = n + Math.floor(linger / 2); S.until = S.lingerEnd + 80;
      this.freeze(h, true);
      c.director.playAt(q, "metalDoorKnock", 0.8, 0.55, h.pos, 20); // the tell: it stopped right outside
    }
    if (S.stage === 2) {
      if (!S.knock2 && n >= S.mid) { S.knock2 = true; c.director.playAt(q, "metalDoorKnock", 0.6, 0.5, h.pos, 20); }
      if (n < S.lingerEnd) return true;
      S.closet = null;
      if (Math.random() < c.director.findChance(q)) { this.discover(h, q, n); return true; }
      S.until = n + 40; // not found: it gives up and wanders off
      h.frozen = false;
    }
    return false;
  }
  discover(h, q, n) {
    const d = this.ctx.director;
    q.hidden.seen.add(h.mobId); // from now on it may target them
    h.search = null; h.hunt = q.id; h.wp = null;
    this.freeze(h, true);
    h.graceUntil = n + CFG.FEAR.HIDE.GRACE; // it hesitates as the door swings open: a moment to run
    d.play(q.id, "doorOpen-bloxd1", d.cap(0.9), 0.65, { pos: h.pos, range: 20 });
    d.shake(q.id, 0.5, 500);
  }
  /** While searching, only a close, visible player pulls the monster back into a chase. */
  canReacquire(h, t) {
    return !h.search || (t.d < CFG.HIDE.REACQUIRE && this.ctx.hiding.canSee(h, t.v.pos));
  }
  clearBehind(pos, dir, back) {
    const d = vnorm([dir[0], 0, dir[2]]);
    for (const b of [back, back * 0.7, back * 1.3, back * 0.4]) {
      const x = pos[0] - d[0] * b, z = pos[2] - d[2] * b, y = Math.floor(pos[1]);
      if (safe(() => api.getBlock(Math.floor(x), y, Math.floor(z)), "") === "Air" && safe(() => api.getBlock(Math.floor(x), y + 1, Math.floor(z)), "") === "Air") return [x, pos[1], z];
    }
    return null;
  }

  // ---------- main loop ----------
  update(n) {
    this.look.update(); // straggler detach + preview stats, even before the guards below
    if (!this.list.length || this.ctx.round.state === "deploying") return; // nothing wakes until the players are actually deployed
    for (const h of this.list.slice()) {
      if (!isValid(h.mobId)) { this.onMobDespawned(h.mobId); continue; }
      const pos = safe(() => api.getPosition(h.mobId), null);
      if (!pos) continue;
      const mv = [pos[0] - h.pos[0], pos[2] - h.pos[2]];
      if (Math.hypot(mv[0], mv[1]) > 0.08) { const l = Math.hypot(mv[0], mv[1]); h.fwd = [mv[0] / l, mv[1] / l]; }
      h.pos = pos;
      if (CFG.HORROR_LOOK.ENABLED) this.look.tick(h, n); // visual state machine (read-only off AI fields)
      if (!h.free && h.kind !== "watcher" && this.ctx.director.finale()) { h.free = true; h.wp = null; h.nextPatrol = 0; } // evacuation finale: nowhere is safe, and it re-targets at once
      if (!h.free && this.inSafe(pos)) { this.evict(h); this.syncParts(h, n); continue; }

      if (n % CFG.FOLLOW_EVERY === 0) this.syncParts(h, n);

      if (h.stunUntil > n) { if (n % 8 === 0) this.stunFx(h); continue; }
      if (h.graceUntil) { if (h.graceUntil > n) continue; h.graceUntil = 0; if (h.hunt) this.chase(h, h.hunt, true); }
      if (h.stunUntil && h.stunUntil <= n) { h.stunUntil = 0; h.frozen = false; h.lock = null; h.wp = null; safe(() => api.setMobAiState(h.mobId, "idle", null)); }

      if ((n + h.phase) % CFG.LOS_EVERY === 0) {
        if (h.hunt) { // drop the hunt once the player leaves the closet (or the round)
          const q = this.ctx.players.get(h.hunt);
          if (!q || !q.hidden || !q.hidden.seen.has(h.mobId)) h.hunt = null;
        }
        if (h.hunt && h.kind !== "stalker") this.chase(h, h.hunt, true);
        else if (h.kind === "stalker") this.aiStalker(h, n);
        else if (h.kind === "hound") this.aiHound(h, n);
        else if (h.kind === "watcher") this.aiWatcher(h, n);
        else if (h.kind === "mimic") this.aiMimic(h, n);
      }
      if (this.byMob.has(h.mobId) && (n + h.phase) % CFG.PARTICLE_EVERY === 0) this.fx(h, n);
    }
  }

  syncParts(h, n) {
    if (CFG.HORROR_LOOK.ENABLED) return; // look layer owns part sync (h.parts/h.orbit stay empty)
    const p = h.pos, f = h.fwd, r = [-f[1], f[0]];
    for (const part of h.parts) {
      const o = part.off, t = part.twitch || 0;
      const j = () => (t && Math.random() < 0.4 ? rfloat(-t, t) : 0);
      safe(() => api.setPosition(part.eid, p[0] + r[0] * o[0] + f[0] * o[2] + j(), p[1] + o[1] + j(), p[2] + r[1] * o[0] + f[1] * o[2] + j()));
    }
    if (h.orbit.length) { // bedrock shards orbit via sin/cos
      const t = (n - h.born) * 0.12;
      for (let k = 0; k < h.orbit.length; k++) {
        const a = t + (k * Math.PI) / 2;
        safe(() => api.setPosition(h.orbit[k], p[0] + Math.cos(a) * 1.7, p[1] + 1.6 + Math.sin(t * 1.7 + k) * 0.5, p[2] + Math.sin(a) * 1.7));
      }
    }
  }

  stunFx(h) {
    if (CFG.HORROR_LOOK.ENABLED) return; // look layer runs its own stun burst
    const p = h.pos;
    safe(() => api.playParticleEffect({
      texture: "glint", pos1: [p[0] - 0.4, p[1] + 0.5, p[2] - 0.4], pos2: [p[0] + 0.4, p[1] + 2, p[2] + 0.4],
      dir1: [-1, 0, -1], dir2: [1, 2, 1], minLifeTime: 0.3, maxLifeTime: 0.7, minEmitPower: 1, maxEmitPower: 2,
      minSize: 0.2, maxSize: 0.4, gravity: [0, 0, 0], manualEmitCount: 8, blendMode: 2, hideDist: 20,
      velocityGradients: [{ timeFraction: 0, factor: 1, factor2: 1 }],
      colorGradients: [{ timeFraction: 0, minColor: [255, 255, 255, 1], maxColor: [255, 255, 160, 1] }],
    }));
  }

  fx(h, n) {
    if (CFG.HORROR_LOOK.ENABLED) return; // look layer runs its own palette particles
    const p = h.pos;
    const base = { pos1: [p[0] - 0.4, p[1] + 0.2, p[2] - 0.4], pos2: [p[0] + 0.4, p[1] + 2, p[2] + 0.4], velocityGradients: [{ timeFraction: 0, factor: 1, factor2: 1 }] };
    if (h.kind === "stalker") {
      safe(() => api.playParticleEffect({ ...base, texture: "pixel_puff_6", dir1: [-0.4, 0.6, -0.4], dir2: [0.4, 1.4, 0.4], minLifeTime: 0.8, maxLifeTime: 1.6, minEmitPower: 0.5, maxEmitPower: 1.2, minSize: 0.35, maxSize: 0.8, gravity: [0, 0.6, 0], manualEmitCount: 6, blendMode: 1, hideDist: 24, colorGradients: [{ timeFraction: 0, minColor: [15, 15, 15, 0.9], maxColor: [45, 45, 45, 0.8] }] }));
    } else if (h.kind === "hound") {
      safe(() => api.playParticleEffect({ ...base, pos1: [p[0] - 0.3, p[1] + 0.3, p[2] - 0.3], pos2: [p[0] + 0.3, p[1] + 0.9, p[2] + 0.3], texture: "square_particle", dir1: [-0.2, -1, -0.2], dir2: [0.2, -0.4, 0.2], minLifeTime: 0.5, maxLifeTime: 1, minEmitPower: 0.2, maxEmitPower: 0.8, minSize: 0.08, maxSize: 0.16, gravity: [0, -9, 0], manualEmitCount: 5, blendMode: 1, hideDist: 24, colorGradients: [{ timeFraction: 0, minColor: [150, 0, 0, 1], maxColor: [220, 10, 10, 1] }] }));
      if (n >= h.nextSound) { h.nextSound = n + rint(50, 90); this.soundNear(h, "horrorMaleDrone", 0.3, 0.55, 22); }
    } else if (h.kind === "watcher") {
      safe(() => api.playParticleEffect({ ...base, texture: "glint", dir1: [-1, -1, -1], dir2: [1, 2, 1], minLifeTime: 0.6, maxLifeTime: 1.4, minEmitPower: 1, maxEmitPower: 2.5, minSize: 0.2, maxSize: 0.5, gravity: [0, 0, 0], manualEmitCount: 8, blendMode: 2, hideDist: 22, colorGradients: [{ timeFraction: 0, minColor: [140, 40, 255, 1], maxColor: [210, 90, 255, 1] }] }));
    } else if (h.kind === "mimic") {
      safe(() => api.playParticleEffect({ ...base, texture: "soul_0", dir1: [-0.5, 0, -0.5], dir2: [0.5, 1, 0.5], minLifeTime: 0.5, maxLifeTime: 1, minEmitPower: 0.5, maxEmitPower: 1.5, minSize: 0.2, maxSize: 0.4, gravity: [0, 0, 0], manualEmitCount: 4, blendMode: 1, hideDist: 24, colorGradients: [{ timeFraction: 0, minColor: [20, 0, 20, 1], maxColor: [100, 0, 40, 1] }] }));
    }
  }

  soundNear(h, name, vol, rate, range) {
    for (const v of this.ctx.views.values()) {
      if (vdist(v.pos, h.pos) <= range) safe(() => api.playSound(v.id, name, this.ctx.director.cap(vol), rate, { playerIdOrPos: h.pos, maxHearDist: range + 4 }));
    }
  }

  // ---------- 1) Wireframe Stalker: Weeping Angel ----------
  aiStalker(h, n) {
    let watched = false;
    for (const v of this.ctx.views.values()) {
      if (vdist(v.pos, h.pos) < 70 && this.watchedBy(v, h.pos, CFG.STALKER.cone, 70)) { watched = true; break; }
    }
    if (watched) { this.freeze(h); return; }
    const hunted = h.hunt ? this.ctx.views.get(h.hunt) : null;
    const t = hunted ? { v: hunted, d: vdist(h.pos, hunted.pos) } : this.nearestView(h.pos, h);
    if (!t || !this.canReacquire(h, t)) return this.wander(h, n);
    h.search = null;
    if (h.frozen) { h.frozen = false; this.soundNear(h, "zapAccent1", 0.5, 0.7, 30); }
    if (h.targetId !== t.v.id) this.ctx.director.onHunt(h, t.v.id);
    this.chase(h, t.v.id, true);
    if (n >= h.nextStep) { // heavy dragging steps while unobserved; the moment anyone looks, it freezes and they stop
      h.nextStep = n + rint(CFG.FEAR.STALKER_STEP[0], CFG.FEAR.STALKER_STEP[1]);
      this.soundNear(h, "step_stone" + rint(1, 4), 0.55, 0.55, 30);
    }
    if (t.d > 7 && n >= h.nextBlink) { // static-burst lunge toward the nearest unobserved player
      h.nextBlink = n + CFG.STALKER.blinkEvery;
      const dir = vnorm(vsub(t.v.pos, h.pos));
      const step = Math.min(CFG.STALKER.blinkMax, t.d - 4);
      const np = [h.pos[0] + dir[0] * step, h.pos[1], h.pos[2] + dir[2] * step];
      const ok = safe(() => api.getBlock(Math.floor(np[0]), Math.floor(np[1]), Math.floor(np[2])), "") === "Air" && safe(() => api.getBlock(Math.floor(np[0]), Math.floor(np[1]) + 1, Math.floor(np[2])), "") === "Air";
      if (ok) {
        safe(() => api.setPosition(h.mobId, np[0], np[1], np[2]));
        h.pos = np;
        this.soundNear(h, "zapAccent2", 0.7, 0.6 + Math.random() * 0.8, 30);
      }
    }
  }

  // ---------- 2) Flesh Hound: sound-triggered hunter ----------
  aiHound(h, n) {
    const hear = CFG.HOUND.hearRadius;
    if (n >= h.burstUntil) {
      for (const p of this.ctx.players.values()) { // noise: sprint / jump / ability, within 18 blocks
        if (!p.noise || p.noise.until < n || !p.noise.pos || !p.alive || p.loc !== "facility") continue;
        const reach = hear * (p.noise.boost || 1) * (1 + (p.weight || 0) * CFG.FEAR.WEIGHT_NOISE); // heavy loot is loud; so is being stared out
        if (vdist(p.noise.pos, h.pos) > reach || this.ctx.hiding.isHiddenFrom(p.id, h.mobId)) continue;
        h.search = null;
        h.lock = { pos: p.noise.pos.slice(), pid: p.id };
        h.burstUntil = n + CFG.HOUND.burstTicks;
        h.biteUntil = 0;
        safe(() => api.setMobAiState(h.mobId, "runningToPosition", { pos: h.lock.pos }, { hold: true }));
        this.soundNear(h, "horrorMaleDrone", 0.5, 0.95, 26); // the sniff: it has your scent
        this.soundNear(h, "horrorFright", 0.35, 0.5, 26);
        this.ctx.director.onHunt(h, p.id);
        break;
      }
    }
    if (h.lock) {
      const near = this.nearestView(h.pos, h);
      if (near && near.d < 6 && !h.biteUntil) { h.biteUntil = n + 100; this.chase(h, near.v.id, true); }
      if (n >= h.burstUntil && n >= h.biteUntil) { h.lock = null; h.wp = null; h.targetId = null; h.nextPatrol = 0; }
      return;
    }
    this.wander(h, n); // slow patrol between rooms (or search)
  }

  // ---------- 3) Static Watcher: stare = glitch + warp ----------
  aiWatcher(h, n) {
    const W = CFG.WATCHER, step = CFG.LOS_EVERY;
    if (n >= h.nextTwitch) { // twitching silhouette
      h.nextTwitch = n + rint(3, 9);
      const p = h.pos;
      safe(() => api.setPosition(h.mobId, p[0] + rfloat(-0.12, 0.12), p[1], p[2] + rfloat(-0.12, 0.12)));
    }
    let victim = null;
    for (const v of this.ctx.views.values()) {
      if (this.ctx.hiding.isHiddenFrom(v.id, h.mobId)) { h.stare.delete(v.id); continue; }
      const d = vdist(v.pos, h.pos);
      let s = h.stare.get(v.id) || 0;
      if (d < W.range && this.watchedBy(v, h.pos, W.cone, W.range)) {
        s += step;
        if (s >= W.stareTicks * CFG.FEAR.WATCHER.WHISPER_AT && !h.whisp.has(v.id)) { h.whisp.set(v.id, 1); this.ctx.director.whisper(v.id); } // the warning: whispers, nothing on screen
        if (s >= W.stareTicks) victim = victim || v;
      } else { s = Math.max(0, s - 1); if (s === 0) h.whisp.delete(v.id); }
      h.stare.set(v.id, s);
    }
    if (victim && n >= h.nextWarp) this.glitch(h, victim, n);
    else if (!victim && n >= h.nextReloc) { // idle relocation every ~30s so it can't be camped
      h.nextReloc = n + secs(30); const c = this.monsterCell(), p = this.ctx.facility.center(c);
      safe(() => api.setPosition(h.mobId, p[0], p[1], p[2]));
    }
  }
  glitch(h, victim, n) {
    const id = victim.id;
    const hit = this.ctx.players.get(id);
    if (hit) hit.fxLock = n + Math.ceil(CFG.WATCHER.effectMs / 50);
    const d = this.ctx.director;
    d.blind(id, CFG.WATCHER.effectMs);
    d.nausea(id, CFG.WATCHER.effectMs + 1500); // nausea-style distortion
    d.shake(id, 0.9, 2500);
    d.play(id, "zapAccent2", d.cap(1), 0.5);
    // The cost of looking: you are now loud. Hounds within ~1.8x their hearing range come for the spot you stood on.
    if (hit) hit.noise = { pos: victim.pos.slice(), until: n + CFG.FEAR.WATCHER.NOISE_TICKS, boost: CFG.FEAR.WATCHER.NOISE_BOOST };
    h.stare.clear();
    h.nextWarp = n + CFG.WATCHER.warpCooldown;
    h.nextReloc = n + secs(30);
    // warp behind the most isolated player
    let best = null, bestIso = -1;
    const vs = Array.from(this.ctx.views.values()).filter((v) => !this.ctx.hiding.isHiddenFrom(v.id, h.mobId));
    for (const v of vs) {
      let iso = 1e9;
      for (const w of vs) if (w !== v) iso = Math.min(iso, vdist(v.pos, w.pos));
      iso = iso === 1e9 ? 100 : iso;
      iso += Math.random() * 6; // random among the loneliest
      if (iso > bestIso) { bestIso = iso; best = v; }
    }
    if (!best) return;
    const to = this.clearBehind(best.pos, best.dir, 3);
    if (to) {
      safe(() => api.setPosition(h.mobId, to[0], to[1], to[2]));
      h.pos = to;
    }
  }

  // ---------- 4) Mimic: fast melee rusher ----------
  aiMimic(h, n) {
    if (n < h.nextRetarget) return;
    h.nextRetarget = n + 8;
    const t = this.nearestView(h.pos, h);
    if (t && this.canReacquire(h, t)) { h.search = null; this.chase(h, t.v.id, true); }
    else this.wander(h, n);
    if (n - h.born > secs(90)) this.remove(h); // rushers burn out so they can't snowball
  }
}
