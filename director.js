// director.js - the dread director. Decides WHEN things happen; atmosphere.js / horrors.js / hiding.js decide HOW.
//
// Per player it computes a dread value from time, day, team lives left, carried loot and isolation, shaped by a team-wide
// build -> peak -> release cycle. Dread drives the drone bed, heartbeat, ambient events (some of which lie), monster pressure,
// the rare face scare and the evacuation finale. FEAR.INTENSITY scales all of it; FEAR.REDUCED_EFFECTS removes the harsh parts.
import { CFG } from "./config.js";
import { safe, rint, rfloat, pick, hdist, clamp } from "./util.js";
import { createLabel } from "./labels.js";

const lerp = (a, b, t) => a + (b - a) * t;
const rr = (r) => rint(r[0], r[1]);

// ---------------------------------------------------------------- pure curves (exported for tests)
/** 0 = a teammate right next to you, 1 = completely alone. `nearest` is the distance to the closest other player (null = none). */
export function isolation(nearest) {
  const F = CFG.FEAR;
  if (nearest == null) return 1;
  return clamp((nearest - F.ISO_NEAR) / (F.ISO_FAR - F.ISO_NEAR), 0, 1);
}
/** Multiplier for the current phase of the cycle. progress is 0..1 through the phase. */
export function cycleMultiplier(phase, progress) {
  const M = CFG.FEAR.CYCLE.MUL;
  return phase === "build" ? lerp(M.build[0], M.build[1], clamp(progress, 0, 1)) : phase === "peak" ? M.peak : M.release;
}
/** Unscaled dread from the five inputs. timeFrac is 0..1 of the shift after the opening grace. */
export function baseDread({ timeFrac, day, lives, kg, iso }) {
  const F = CFG.FEAR, W = F.WEIGHTS, max = CFG.LIVES.MAX;
  const t = Math.pow(clamp(timeFrac, 0, 1), 1.4); // slow at first, steep at the end
  const d = clamp((day - 1) / F.DAY_CAP, 0, 1);
  const l = max > 1 ? clamp((max - lives) / (max - 1), 0, 1) : 0;
  const loot = clamp(kg / F.LOOT_REF_KG, 0, 1);
  return W.TIME * t + W.DAY * d + W.LIVES * l + W.LOOT * loot + W.ALONE * iso;
}
/** Chance a monster testing a closet opens it. Rises with day, carried weight and dread; always capped. */
export function findChanceFor({ day, kg, dread }) {
  const H = CFG.FEAR.HIDE;
  return clamp(H.FIND_BASE + H.FIND_DAY * (day - 1) + H.FIND_WEIGHT * kg + H.FIND_DREAD * clamp(dread, 0, 1.2), 0, H.FIND_MAX);
}

export class Director {
  constructor(ctx) {
    this.ctx = ctx;
    this.phase = "build";
    this.phaseStart = 0;
    this.phaseEnd = 0;
    this.cycles = 0;
    this.stats = this.newStats(); // for tests / !dread
  }
  newStats() { return { events: 0, faces: 0, byPhase: { build: 0, peak: 0, release: 0 }, ticks: { build: 0, peak: 0, release: 0 }, byMinute: [0, 0, 0, 0, 0, 0] }; }

  // ---------------------------------------------------------------- switches
  enabled() { return CFG.FEAR.INTENSITY > 0; }
  reduced() { return !!CFG.FEAR.REDUCED_EFFECTS; }
  /** Cap a volume for reduced-effects mode (monster sounds use this). */
  cap(v) { return Math.min(v, this.reduced() ? CFG.FEAR.REDUCED_VOL_CAP : 1); }
  /** Volume for director-layer sounds: scaled by intensity, then capped. */
  vol(v) { return this.cap(v * clamp(CFG.FEAR.INTENSITY, 0, 1.2)); }
  torchPenalty() { return this.enabled() && this.ctx.economy.lives <= 1 ? CFG.FEAR.LOW_LIFE.TORCH_PENALTY : 0; }
  finale() {
    const F = CFG.FEAR.FINALE, r = this.ctx.round;
    return F.ENABLED && CFG.FEAR.INTENSITY >= F.MIN_INTENSITY && r.state === "active" && r.t <= CFG.EVAC_WARNING_TICKS;
  }

  // ---------------------------------------------------------------- effect wrappers (all harsh effects go through these)
  play(pid, name, vol, rate, pos3d) {
    if (!CFG.FEAR.PALETTE.includes(name)) return;
    const opts = pos3d ? { playerIdOrPos: pos3d.pos, maxHearDist: pos3d.range || 32, refDistance: 6 } : undefined;
    // playSound documents volume 0-1 and rate 0.5-4: stay inside both
    safe(() => api.playSound(pid, name, clamp(vol, 0, 1), clamp(rate, 0.5, 4), opts));
  }
  shake(pid, amt, ms) { if (this.reduced()) return; safe(() => api.shakePlayerCamera(pid, amt, ms)); }
  blind(pid, ms) { if (this.reduced()) return; safe(() => api.applyEffect(pid, "Blindness", ms, { inbuiltLevel: 1 })); }
  nausea(pid, ms) { if (this.reduced()) return; safe(() => api.applyEffect(pid, "Brain Rot", ms, { inbuiltLevel: 1 })); }
  whisper(pid) { this.shake(pid, 0.12, 400); this.play(pid, "zapAccent1", this.cap(0.3), 0.5); }

  // ---------------------------------------------------------------- cycle
  onShiftStart() {
    const n = this.ctx.tickN;
    this.phase = "build";
    this.phaseStart = n;
    this.phaseEnd = n + rr(CFG.FEAR.CYCLE.BUILD) + CFG.FEAR.START_GRACE;
    this.cycles = 0;
    this.stats = this.newStats();
    this.placeScratch();
  }
  progress(n) { return (n - this.phaseStart) / Math.max(1, this.phaseEnd - this.phaseStart); }
  updatePhase(n) {
    if (n < this.phaseEnd) return;
    const C = CFG.FEAR.CYCLE;
    if (this.phase === "build") { this.phase = "peak"; this.phaseEnd = n + rr(C.PEAK); this.setPiece(n); }
    else if (this.phase === "peak") { this.phase = "release"; this.phaseEnd = n + rr(C.RELEASE); }
    else { this.phase = "build"; this.phaseEnd = n + rr(C.BUILD); this.cycles++; }
    this.phaseStart = n;
  }

  // ---------------------------------------------------------------- dread
  facilityPlayers() {
    const out = [];
    for (const p of this.ctx.players.values()) if (p.loc === "facility" && p.alive && this.ctx.views.has(p.id)) out.push(p);
    return out;
  }
  nearestOther(p) {
    const me = this.ctx.views.get(p.id);
    if (!me) return null;
    let best = null;
    for (const q of this.ctx.players.values()) {
      if (q === p || q.loc !== "facility" || !q.alive) continue;
      const v = this.ctx.views.get(q.id);
      if (!v) continue;
      const d = hdist(me.pos, v.pos);
      if (best === null || d < best) best = d;
    }
    return best;
  }
  dreadOf(p, n) {
    const F = CFG.FEAR, c = this.ctx;
    if (F.INTENSITY <= 0) return 0;
    const elapsed = CFG.ROUND_TICKS - c.round.t;
    const timeFrac = clamp((elapsed - F.START_GRACE) / (CFG.ROUND_TICKS - F.START_GRACE), 0, 1);
    let base = baseDread({ timeFrac, day: c.economy.day, lives: c.economy.lives, kg: p.weight || 0, iso: isolation(this.nearestOther(p)) });
    if (p.griefUntil > n) base += F.LOSS.GRIEF_BONUS;
    const ramp = clamp(elapsed / F.START_GRACE, 0, 1); // the opening seconds stay quiet
    return base * cycleMultiplier(this.phase, this.progress(n)) * F.INTENSITY * ramp;
  }

  // ---------------------------------------------------------------- main loop (every 10 ticks)
  tick(n) {
    const c = this.ctx;
    if (c.round.state !== "active" || n % 10 !== 0) return;
    if (!this.phaseEnd) this.onShiftStart();
    this.updatePhase(n);
    this.stats.ticks[this.phase] += 10;
    const on = this.enabled();
    for (const p of c.players.values()) {
      if (p.loc !== "facility" || !p.alive) continue;
      const v = c.views.get(p.id);
      if (!v) continue;
      const dread = this.dreadOf(p, n);
      p.dread = dread;
      c.atmosphere.visuals(p, dread);
      if (!on || n < p.silenceUntil) continue; // silence: the whole soundscape holds its breath
      if (!p.nextEvent) p.nextEvent = n + CFG.FEAR.EVENT.SLOW;
      this.bed(p, n, dread);
      this.heart(p, v.pos, n, dread);
      this.maybeEvent(p, v, n, dread);
      this.maybeFace(p, v, n, dread);
    }
  }

  /** Run fn after `ticks`, only if the shift is still running and the player is still in it. */
  later(ticks, p, fn) {
    this.ctx.sched.after(ticks, () => {
      if (this.ctx.round.state !== "active" || p.loc !== "facility" || !p.alive) return;
      fn();
    });
  }
  ring(pos, minD, maxD, ang = Math.random() * Math.PI * 2) {
    const d = rfloat(minD, maxD);
    return [pos[0] + Math.cos(ang) * d, pos[1], pos[2] + Math.sin(ang) * d];
  }
  playAt(p, name, vol, rate, where, range = 32) { this.play(p.id, name, this.vol(vol), rate, { pos: where, range }); }

  // ---------------------------------------------------------------- the constant layers
  bed(p, n, dread) {
    const D = CFG.FEAR.DRONE;
    if (n < p.nextDrone) return;
    p.nextDrone = n + D.EVERY;
    const t = clamp(dread, 0, 1);
    this.play(p.id, "horrorMaleDrone", this.vol(lerp(D.VOL[0], D.VOL[1], t)), lerp(D.RATE[0], D.RATE[1], t));
  }
  heart(p, pos, n, dread) {
    const H = CFG.FEAR.HEART;
    const near = this.ctx.horrors.nearest(pos, H.NEAR);
    const hb = dread * 0.6 + (near ? H.NEAR_BOOST : 0); // mostly dread, only nudged by proximity: not a reliable monster gauge
    if (hb < H.MIN_DREAD || n < p.nextBeat) return;
    p.nextBeat = n + Math.round(lerp(H.EVERY[0], H.EVERY[1], clamp(hb, 0, 1)));
    const v = this.vol(0.55);
    this.play(p.id, "wood1", v, 0.5);
    this.later(6, p, () => this.play(p.id, "wood1", v * 0.8, 0.5));
  }

  // ---------------------------------------------------------------- ambient events
  maybeEvent(p, v, n, dread) {
    if (n < p.nextEvent) return;
    const E = CFG.FEAR.EVENT;
    const release = this.phase === "release";
    p.nextEvent = n + Math.round(lerp(E.SLOW, E.FAST, clamp(dread, 0, 1)) * (release ? E.RELEASE_STRETCH : 1) * rfloat(0.7, 1.3));
    const others = this.nearestOther(p) != null;
    const table = release
      ? [["door", 3], ["drip", 3], ["steps", 1]]
      : [["steps", 3], ["door", 2], ["knock", 2], ["drip", 1], ["cue", 2 + 3 * dread], ["lamp", p.hidden ? 0 : 1 + 2 * dread], ["teammate", others ? 1 + dread : 0]];
    let roll = Math.random() * table.reduce((a, r) => a + r[1], 0), kind = table[0][0];
    for (const r of table) { roll -= r[1]; if (roll <= 0) { kind = r[0]; break; } }
    this.stats.events++;
    this.stats.byPhase[this.phase]++;
    this.stats.byMinute[Math.min(5, Math.floor((CFG.ROUND_TICKS - this.ctx.round.t) / 1200))]++;
    this.event(kind, p, v, n, dread);
  }
  event(kind, p, v, n, dread) {
    const pos = v.pos;
    if (kind === "steps") return this.evSteps(p, this.ring(pos, 16, 26));
    if (kind === "door") return this.playAt(p, "doorOpen-bloxd1", 0.7, 0.6, this.ring(pos, 14, 24));
    if (kind === "drip") return this.playAt(p, "waterBubble1", 0.6, rfloat(0.6, 1.0), this.ring(pos, 10, 22));
    if (kind === "knock") return this.playAt(p, "metalDoorKnock", 0.55, 0.55, this.ring(pos, 14, 26));
    if (kind === "cue") { if (!this.cue(p, pos)) this.evSteps(p, this.ring(pos, 16, 26)); return; }
    if (kind === "lamp") return this.evLamp(p, v, n);
    if (kind === "teammate") return this.evTeammate(p, v);
  }
  /** Footsteps that come closer, then simply stop. */
  evSteps(p, where) {
    for (let i = 0; i < 5; i++) this.later(i * 8, p, () => this.playAt(p, "step_stone" + rint(1, 4), 0.6, 0.7, where, 30));
  }
  /** The light behind you dies. */
  evLamp(p, v, n) {
    const c = this.ctx, f = c.facility;
    if (!f.ready || c.queue.jobs.length > 6) return;
    const pos = v.pos, dir = v.dir || [0, 0, 1], dl = Math.hypot(dir[0], dir[2]) || 1;
    const behind = f.lamps.filter((l) => {
      const dx = l[0] - pos[0], dz = l[2] - pos[2], d = Math.hypot(dx, dz);
      return d >= 8 && d <= 20 && (dx * dir[0] + dz * dir[2]) / (d * dl) < -0.3;
    });
    if (!behind.length) return;
    const k = rint(0, Math.max(0, behind.length - 3));
    f.blink(behind.slice(k, k + 3), rint(100, 200));
    p.lastLamp = n;
  }
  /** Teammate-sounding footsteps and a door from the direction of a teammate, whether or not one is really there. */
  evTeammate(p, v) {
    const me = v.pos;
    let best = null, bd = Infinity;
    for (const q of this.ctx.players.values()) {
      if (q === p || q.loc !== "facility" || !q.alive) continue;
      const qv = this.ctx.views.get(q.id);
      if (!qv) continue;
      const d = hdist(me, qv.pos);
      if (d < bd) { bd = d; best = qv; }
    }
    if (!best) return this.evSteps(p, this.ring(me, 16, 26));
    const ang = Math.atan2(best.pos[2] - me[2], best.pos[0] - me[0]);
    const where = this.ring(me, 14, 20, ang);
    this.evSteps(p, where);
    if (Math.random() < 0.5) this.later(44, p, () => this.playAt(p, "doorOpen-bloxd1", 0.6, 0.7, where));
  }
  /**
   * A sound that points at the nearest monster. It never comes from closer than 16 blocks, and LIE_CHANCE of the time it
   * comes from the opposite side. Returns false if no monster is within 45 blocks.
   */
  cue(p, pos, forceTruth = false) {
    const near = this.ctx.horrors.nearest(pos, 45);
    if (!near) return false;
    const h = near.h;
    let ang = Math.atan2(h.pos[2] - pos[2], h.pos[0] - pos[0]);
    if (!forceTruth && Math.random() < CFG.FEAR.LIE_CHANCE) ang += Math.PI + rfloat(-0.7, 0.7);
    const where = this.ring(pos, clamp(near.d * 0.6, 16, 30), clamp(near.d * 0.6, 16, 30), ang);
    if (h.kind === "stalker") this.evSteps(p, where);
    else if (h.kind === "hound") this.playAt(p, "horrorMaleDrone", 0.4, 0.5, where, 36);
    else if (h.kind === "watcher") this.playAt(p, "zapAccent1", 0.3, 0.5, where, 36);
    else this.evSteps(p, where); // a Mimic walks like a teammate
    return true;
  }
  maybeFace(p, v, n, dread) {
    const F = CFG.FEAR.FACE;
    if (!F.ENABLED || this.reduced() || this.phase !== "peak" || dread < F.MIN_DREAD || p.faces >= F.MAX_PER_SHIFT) return;
    if (p.hidden || n - p.lastLamp < F.AFTER_LAMP || this.ctx.horrors.inSafe(v.pos) || Math.random() >= F.CHANCE) return;
    if (this.ctx.scares.fire(p)) this.stats.faces++;
  }

  // ---------------------------------------------------------------- peak set-piece: silence, then something close
  setPiece(n) {
    const F = CFG.FEAR;
    if (!this.enabled()) return;
    for (const p of this.facilityPlayers()) {
      if ((p.dread || 0) < 0.45) continue;
      const ticks = rr(F.SILENCE.TICKS);
      p.silenceUntil = n + ticks;
      this.later(ticks + 4, p, () => {
        const v = this.ctx.views.get(p.id);
        if (!v) return;
        if (!this.reduced()) this.play(p.id, "horrorMaleDrone", this.vol(0.45), 0.5); // the sting after the silence
        if (!this.cue(p, v.pos, true)) this.evSteps(p, this.ring(v.pos, 14, 20));
      });
    }
  }
  /** A monster started hunting this player: the soundscape drops out for a moment (not repeatable more than every 12s). */
  onHunt(h, pid) {
    if (!this.enabled()) return;
    const p = this.ctx.players.get(pid), n = this.ctx.tickN;
    if (!p || n < p.nextHuntSilence) return;
    p.nextHuntSilence = n + 240;
    p.silenceUntil = Math.max(p.silenceUntil || 0, n + CFG.FEAR.SILENCE.ON_HUNT);
  }

  // ---------------------------------------------------------------- monster pressure
  pressureTarget() {
    let best = null, score = -1;
    for (const p of this.facilityPlayers()) {
      const s = (p.dread || 0) + (p.weight || 0) / 100 + Math.random() * 0.15;
      if (s > score) { score = s; best = p; }
    }
    return best;
  }
  /** A patrol destination for an idle monster: out of sight of the most stressed player, closing in as dread rises. null = pick normally. */
  patrolCell(h) {
    const c = this.ctx, P = CFG.FEAR.PRESSURE;
    if (!this.enabled() || this.phase === "release" || !c.facility.ready) return null;
    const target = this.pressureTarget();
    if (!target) return null;
    const v = c.views.get(target.id);
    const t = clamp(target.dread || 0, 0, 1);
    if (!v || Math.random() > lerp(P.CHANCE[0], P.CHANCE[1], t)) return null;
    const minD = lerp(P.MIN_DIST[0], P.MIN_DIST[1], t);
    const cands = [];
    for (const cell of c.facility.cells) {
      if (cell.type === "start" || cell.type === "vault") continue;
      const ctr = c.facility.center(cell);
      const d = hdist(ctr, v.pos);
      if (d >= minD && d <= P.MAX_DIST && !c.horrors.inSafe(ctr)) cands.push(ctr);
    }
    return cands.length ? pick(cands) : null;
  }
  onFinale() {
    if (!this.finale()) return;
    for (const p of this.facilityPlayers()) this.play(p.id, "ominousBellHit", this.vol(0.6), 0.5);
  }

  // ---------------------------------------------------------------- losing a teammate
  onTeammateLost(p) {
    const c = this.ctx, F = CFG.FEAR.LOSS, n = c.tickN;
    if (!this.enabled()) return;
    const pos = safe(() => api.getPosition(p.id), null);
    if (!pos) return;
    for (const q of this.facilityPlayers()) {
      if (q === p) continue;
      q.griefUntil = n + F.GRIEF_TICKS;
      this.play(q.id, "horrorFright", this.vol(0.55), 0.55, { pos, range: F.SCREAM_RANGE });
    }
    const f = c.facility;
    if (f.ready) f.blink(f.lamps.filter((l) => Math.hypot(l[0] - pos[0], l[2] - pos[2]) <= F.LAMP_RADIUS), F.LAMP_HOLD);
    if (c.horrors) c.horrors.feedAt(pos); // visual-only: nearby monsters take the "it took someone" pose
  }

  // ---------------------------------------------------------------- closets
  findChance(q) { return findChanceFor({ day: this.ctx.economy.day, kg: q.weight || 0, dread: q.dread || 0 }); }

  // ---------------------------------------------------------------- wrongness: scratched messages in side rooms
  placeScratch() {
    const c = this.ctx, S = CFG.FEAR.SCRATCH, f = c.facility;
    if (!this.enabled() || !f.ready || !f.cells.length) return;
    const rooms = f.cells.filter((cell) => cell.type !== "start" && cell.type !== "vault" && !c.horrors.inSafe(f.center(cell)));
    for (let i = 0, n = rr(S.COUNT); i < n && rooms.length; i++) {
      const cell = rooms.splice(rint(0, rooms.length - 1), 1)[0];
      const at = f.floorPoint(cell);
      const eid = createLabel([at[0], at[1] + 1.2, at[2]], pick(S.TEXT), S.COLOR);
      if (eid) f.labels.push(eid); // removed with the rest of the facility labels
    }
  }
}
