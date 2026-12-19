// horrors_look.js - the monster visual redesign's runtime layer (MONSTER_REDESIGN.md).
// Owns every presentation concern: attachment lifecycle, the read-only visual state machine,
// follower orientation (heading copy + rotation-unit probe), LOD sync cadence, the per-player
// light gate, particles, the feeding look, and the admin preview. It NEVER calls AI/LOS/director/
// hiding APIs and never mutates gameplay numbers - it only reads aiState/frozen/stunUntil/distances.
// Structure follows project rules: ctx injection, safe() around every api call, no globals.
//
// Architecture: core skeleton parts are NODE ATTACHMENTS (they ride animateEntity keyframes and
// cost no entity); detail/silhouette extras are MESH ENTITIES (synced on a staggered cadence, and
// the gated detail ones take per-player canSee). The base mob keeps v9's near-invisible opacity.
import { CFG } from "./config.js";
import { clamp, vdist, losClear, safe } from "./util.js";
import {
  partsFor, visualTier, buildSchema, noise, toUnit, FX, WINDUP_RANGE,
} from "./monster-design.js";

const HL = () => CFG.HORROR_LOOK;
const KINDS = ["stalker", "hound", "watcher", "mimic"];

export class HorrorLook {
  constructor(ctx, mgr) {
    this.ctx = ctx;
    this.mgr = mgr;
    this.L = new Map();          // mob handle -> visual state
    this.rotUnit = null;         // "deg" | "rad", probed once (only for ROT_ADJUST)
    this.probed = false;
    this.live = 0;               // mesh entities this layer owns
    this.previewRun = false;
    this.previewStats = null;
    this.elites = 0;
  }
  enabled() { return !!CFG.HORROR_LOOK.ENABLED; }
  now() { return this.ctx.tickN; }

  // ------------------------------------------------------------------ lifecycle
  attach(h) {
    if (!this.enabled() || !h || this.L.has(h)) return;
    if (!KINDS.includes(h.kind)) return;
    const n = this.now();
    const st = {
      e: h.mobId, kind: h.kind, born: h.born, tier: -1, elite: false,
      revealed: h.kind !== "mimic", revealAt: 0, revealStep: -1, rise: null,
      parts: new Map(),           // spec.id -> { eid|null, node|null, spec, size, ... }
      attachN: 0, entN: 0,
      state: "", animAt: -1e9,
      nextSync: h.born + ((noise(h.mobId % 97, 3) * 4) | 0),
      nextFx: h.born + ((noise(h.mobId % 89, 5) * 60) | 0),
      nextGate: h.born + ((noise(h.mobId % 83, 7) * 2) | 0),
      nextParts: h.born + 6, // staggered entity materialisation re-checks (due() ages parts in)
      pauseNext: h.born + this.pauseGap(h, 1), pauseUntil: 0,
      gate: new Map(),            // pid -> visible
      trail: [], nextTrail: 0,
      headYaw: 0, headBucket: 0, faceAt: 0,
      lidTilt: 0, lidAt: 0,
      feedUntil: 0, stunPrev: false, nextBreath: 0,
      tierNow: this.tierOf(h),
    };
    this.L.set(h, st);
    this.probeRotUnit();
    this.applyTier(h, st, st.tierNow, false);
    this.applyState(h, st, "spawn");
    // quiet birth cue, palette-only, deterministic rate (no Math.random in any look path)
    this.mgr.soundNear(h, "horrorMaleDrone", 0.28, 0.7 + noise(h.mobId % 71, 11) * 0.4, 24);
  }
  detach(h) {
    const st = this.L.get(h);
    if (!st) return;
    for (const p of st.parts.values()) this.destroyPart(h, st, p);
    st.parts.clear();
    this.L.delete(h);
  }
  detachAll() { for (const h of [...this.L.keys()]) this.detach(h); }

  tierOf(h) {
    if (h.tierOverride != null) return clamp(h.tierOverride | 0, 0, 5);
    const c = this.ctx;
    let dread = 0, hunting = false;
    for (const p of c.players.values()) {
      if ((p.dread || 0) > dread) dread = p.dread || 0;
      if ((p.silenceUntil || 0) > c.tickN) hunting = true;
    }
    return visualTier({
      day: c.economy ? c.economy.day : 1,
      lives: c.economy ? c.economy.lives : 3,
      dread, hunting, intensity: CFG.FEAR.INTENSITY,
    });
  }

  // ------------------------------------------------------------------ parts
  sizeFor(spec, tier) {
    if (!spec.grow || !Array.isArray(spec.size)) return spec.size;
    return [spec.size[0], +(spec.size[1] * (1 + spec.grow * tier)).toFixed(3), spec.size[2]];
  }
  /** Entity parts materialise over the first ticks (pri * 6) - a stepped birth, no opacity API needed. */
  due(st, spec) {
    if (spec.node) return true;
    return this.now() - st.born >= spec.pri * 6;
  }
  applyTier(h, st, tier, sync = true) {
    tier = clamp(tier | 0, 0, 5);
    const elite = this.isElite(h, st, tier);
    const want = partsFor(st.kind, tier, { elite, revealed: st.revealed, decals: HL().DECALS });
    const over = this.live >= HL().BUDGET.LIVE_TOTAL;
    for (const spec of want) {
      const have = st.parts.get(spec.id);
      if (have) {
        const size = this.sizeFor(spec, tier);
        const glow = this.glowNow(spec, tier, elite);
        const sizeChanged = Array.isArray(size) && Array.isArray(have.size) && (size[0] !== have.size[0] || size[1] !== have.size[1] || size[2] !== have.size[2]);
        if ((spec.glowAt && glow !== have.glow) || sizeChanged) this.recreate(h, st, spec, tier, elite);
        continue;
      }
      if (!this.due(st, spec)) continue;
      if (over && spec.pri >= 2) continue;                  // degradation: detail drops first
      if (spec.node && st.attachN >= 6) continue;           // one attachment per named node, hard cap
      if (!spec.node && st.entN >= HL().BUDGET.MAX_PER_MONSTER) continue;
      this.createPart(h, st, spec, tier, elite);
    }
    for (const [id, p] of [...st.parts]) {
      if (!want.some((s) => s.id === id)) { this.destroyPart(h, st, p); st.parts.delete(id); }
    }
    st.tier = tier; st.elite = elite;
    if (sync) this.applyState(h, st, this.stateOf(h, st, tier));
  }
  isElite(h, st, tier) {
    const E = HL().ELITES;
    if (!E.ENABLED || tier < 5) return false;
    if (this.elites >= E.MAX) return false;
    if (st.kind === "stalker" && noise(h.mobId % 61, 17) >= E.VEILED_CHANCE) return false;
    if (st.kind === "hound" && noise(h.mobId % 59, 19) >= E.RAW_CHANCE) return false;
    return true;
  }
  glowNow(spec, tier, elite) {
    if (!spec.glowAt) return null;
    if (tier >= spec.glowAt.tier || (spec.glowElite && elite)) return spec.glowAt.color;
    return null;
  }
  recreate(h, st, spec, tier, elite) {
    const p = st.parts.get(spec.id);
    if (p) { this.destroyPart(h, st, p); st.parts.delete(spec.id); }
    this.createPart(h, st, spec, tier, elite);
  }

  createPart(h, st, spec, tier, elite) {
    const size = this.sizeFor(spec, tier);
    const glow = this.glowNow(spec, tier, elite);
    const type = spec.type === "block" ? "BloxdBlock" : "Box";
    const opts = spec.type === "block"
      ? { blockName: spec.block, size, hideDist: spec.hide }
      : { width: size[0], height: size[1], depth: size[2], diffuseColor: spec.color || [128, 128, 128], emissiveColor: glow || spec.emissive || [0, 0, 0], hideDist: spec.hide };
    if (spec.node) {
      // node attachment: rides the skeleton (animateEntity keyframes drive it), costs no entity
      const ok = safe(() => { api.updateEntityNodeMeshAttachment(h.mobId, spec.node, type, opts, spec.off, spec.rot || [0, 0, 0]); return true; }, false);
      if (!ok) return;
      st.parts.set(spec.id, { eid: null, node: spec.node, spec, size, off: spec.off.slice(), glow });
      st.attachN++;
      return;
    }
    const eid = safe(() => api.attemptCreateMeshEntity(type, opts), null);
    if (!eid) return;
    this.live++;
    st.parts.set(spec.id, { eid, node: null, spec, size, off: spec.off.slice(), glow, pos: null, head: null, vis: null });
    st.entN++;
    const at = this.placeOf(h, st, spec, this.now());
    safe(() => api.setPosition(eid, at[0], at[1], at[2]));
  }
  destroyPart(h, st, p) {
    if (p.eid) {
      safe(() => api.deleteMeshEntity(p.eid));
      this.live--;
      if (st.entN > 0) st.entN--;
    } else if (p.node) {
      // attachments die with their host mob: only detach while the mob still exists
      if (safe(() => api.checkValid(h.mobId), false)) safe(() => api.updateEntityNodeMeshAttachment(h.mobId, p.node, null));
      if (st.attachN > 0) st.attachN--;
    }
  }

  // ------------------------------------------------------------------ placement of entity parts
  placeOf(h, st, spec, n) {
    const p = h.pos, f = h.fwd;
    if (spec.orbit) {
      const t = (n - st.born) * spec.orbit.speed;
      const a = t + (spec.orbit.phase || 0);
      return [p[0] + Math.cos(a) * spec.orbit.r, p[1] + spec.orbit.y + Math.sin(t * 1.7 + (spec.orbit.phase || 0)) * 0.4, p[2] + Math.sin(a) * spec.orbit.r];
    }
    if (spec.lod === "decal") {
      const buf = st.trail;
      const back = 1 + (spec.decalI || 0) * 2;
      const src = buf.length ? buf[Math.max(0, buf.length - 1 - back)] : p;
      return [src[0] + (spec.off[0] || 0), src[1] + spec.off[1], src[2] + (spec.off[2] || 0)];
    }
    // mob-space offset -> world, using the manager's own forward vector (radians by construction)
    const o = spec.off;
    const yaw = Math.atan2(f[0], f[1]);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const x = o[0] * c + o[2] * s;
    const z = -o[0] * s + o[2] * c;
    let y = o[1];
    if (spec.id === "lid" && st.rise) {
      const prog = clamp((this.now() - st.rise) / HL().REVEAL.RISE_TICKS, 0, 1);
      y = o[1] - (1 - prog) * HL().REVEAL.LID_RISE; // the lid climbs as the chest opens
    }
    return [p[0] + x, p[1] + y, p[2] + z];
  }

  // ------------------------------------------------------------------ rotation-unit probe (once, only for ROT_ADJUST)
  probeRotUnit() {
    if (this.probed) return;
    if (HL().ROT_UNIT !== "auto") {
      this.rotUnit = HL().ROT_UNIT === "deg" ? "deg" : "rad";
      this.probed = true;
      return;
    }
    const eid = safe(() => api.attemptCreateMeshEntity("Box", { width: 1, height: 1, depth: 1, hideDist: 4 }), null);
    if (!eid) { this.rotUnit = "deg"; this.probed = true; return; }
    safe(() => api.setPosition(eid, 5000, 5000, 5000)); // far out of sight: it lives for one call
    safe(() => api.setEntityRotation(eid, 0, 90, 0));
    const got = safe(() => api.getEntityRotation(eid), null);
    safe(() => api.deleteMeshEntity(eid));
    this.rotUnit = got && Math.abs(got[1]) > 45 ? "deg" : "rad";
    this.probed = true;
  }

  // ------------------------------------------------------------------ per-tick
  update() {
    if (!this.enabled()) { if (this.L.size) this.detachAll(); return; }
    for (const h of [...this.L.keys()]) if (!this.mgr.list.includes(h)) this.detach(h);
    if (this.previewRun) this.previewStats = this.stats();
  }

  tick(h, n) {
    const st = this.L.get(h);
    if (!st) return this.attach(h);
    const tier = this.tierOf(h);
    if (tier !== st.tier || n >= st.nextParts) { // tier change, or a staggered part came due
      st.nextParts = n + 6;
      this.applyTier(h, st, tier, false);
    }
    this.revealTick(h, st, tier);
    this.stateTick(h, st, tier);
    if (n >= st.nextSync) { st.nextSync = n + this.syncGap(h); this.sync(h, st, n); }
    this.gates(h, st, n);
    if (n >= st.nextFx) { st.nextFx = n + this.fxGap(st); this.fxTick(h, st, n); }
  }

  syncGap(h) {
    const d = this.nearestPlayerD(h);
    const base = d < 16 ? 2 : d < 32 ? 4 : 8; // LOD cadence [2, 4, 8] by nearest player
    return base + ((noise(h.mobId % 53, 2) * base) | 0); // phase-staggered per monster
  }
  /** World position of a player: the view's cached pos first, else a live query. */
  posOf(pid) {
    const v = this.ctx.views.get(pid);
    if (v && v.pos) return v.pos;
    if (!this.ctx.players.has(pid)) return null;
    return safe(() => api.getPosition(pid), null);
  }
  nearestPlayerD(h) {
    let best = 1e9;
    for (const v of this.ctx.views.values()) {
      if (!v.pos || !h.pos) continue;
      const d = vdist(v.pos, h.pos); if (d < best) best = d;
    }
    if (best < 1e9) return best;
    for (const p of this.ctx.players.values()) {
      const pos = this.posOf(p.id);
      if (!pos || !h.pos) continue;
      const d = vdist(pos, h.pos); if (d < best) best = d;
    }
    return best;
  }

  sync(h, st, n) {
    const near = this.nearestPlayerD(h);
    for (const p of st.parts.values()) {
      if (!p.eid) continue;
      const spec = p.spec;
      if (spec.lod === "near" && near > HL().LOD.DETAIL_SKIP + 4) continue; // gated detail: nobody close
      if (spec.lod === "far" && near > spec.hide + 4) continue;            // past its hideDist
      if (spec.lod === "decal" && !HL().DECALS) continue;
      const at = this.placeOf(h, st, spec, n);
      if (!p.pos || Math.abs(at[0] - p.pos[0]) + Math.abs(at[1] - p.pos[1]) + Math.abs(at[2] - p.pos[2]) > 0.03) {
        safe(() => api.setPosition(p.eid, at[0], at[1], at[2]));
        p.pos = at;
      }
      // facing: copy the engine's own heading number for the host mob (no unit maths), nudged by ROT_ADJUST
      if (spec.face !== false && HL().ROT_PARTS) {
        const mh = safe(() => api.getEntityHeading(h.mobId), null);
        if (mh != null) {
          const adj = HL().ROT_ADJUST ? toUnit((HL().ROT_ADJUST * Math.PI) / 180, this.rotUnit || "deg") : 0;
          const want = mh + adj;
          if (p.head == null || Math.abs(want - p.head) > (this.rotUnit === "deg" ? 15 : 0.26)) {
            safe(() => api.setEntityHeading(p.eid, want));
            p.head = want;
          }
        }
      }
    }
    if (HL().DECALS && n >= st.nextTrail) { // pooled drag marks behind it
      st.nextTrail = n + 8;
      st.trail.push(h.pos.slice());
      if (st.trail.length > 8) st.trail.shift();
    }
    if (st.kind === "mimic" && st.revealed && st.rise && n >= st.lidAt) {
      st.lidAt = n + 3;
      const open = st.state === "chase" || st.state === "windup" ? HL().REVEAL.LID_SHUT : HL().REVEAL.LID_OPEN;
      st.lidTilt += (open - st.lidTilt) * 0.18; // slow breathing tilt, never a snap
      const lid = st.parts.get("lid");
      if (lid && lid.eid) {
        const unit = toUnit(st.lidTilt, this.rotUnit || "deg");
        safe(() => api.setEntityRotation(lid.eid, unit, 0, 0));
        lid.head = null;
      }
    }
    if (HL().FACE_TRACK && st.kind === "watcher" && n >= st.faceAt) {
      st.faceAt = n + 8;
      this.faceTrack(h, st);
    }
  }

  // ------------------------------------------------------------------ visual state machine (read-only)
  stateOf(h, st, tier) {
    if (h.visOverride) return h.visOverride;
    const n = this.now();
    if (n - st.born < 40) return "spawn";
    if (h.stunUntil > n) return "stun";
    if (h.frozen) return "frozen";
    if (st.feedUntil > n) return "feed";
    // read-only look at the engine's AI state (documented getMobAiState; never written here)
    const ai = safe(() => api.getMobAiState(h.mobId), null);
    const aiState = ai && ai.state ? ai.state : "idle";
    const near = this.threatNear(h);
    if (aiState === "chasing" || aiState === "runningToPosition") return near ? "windup" : "chase";
    if (aiState === "walkingToPosition") return "walk";
    if (h.kind === "watcher" && this.staringVictim(h)) return "windup";
    if (st.pauseUntil > n) return "pause";
    if (aiState === "idle" || aiState === "disabled") {
      if (n >= st.pauseNext) { // the wrong mid-stride pause (config PAUSE)
        const mul = tier >= 3 ? HL().PAUSE.TIER_MUL : 1;
        st.pauseUntil = n + Math.round((HL().PAUSE.LEN[0] + noise(h.mobId % 47, 9) * (HL().PAUSE.LEN[1] - HL().PAUSE.LEN[0])) * mul);
        st.pauseNext = st.pauseUntil + this.pauseGap(h, mul);
        return "pause";
      }
      return "idle";
    }
    return "idle";
  }
  pauseGap(h, mul) {
    return Math.round((HL().PAUSE.EVERY[0] + noise(h.mobId % 43, 13) * (HL().PAUSE.EVERY[1] - HL().PAUSE.EVERY[0])) * (mul || 1));
  }
  threatNear(h) {
    const range = WINDUP_RANGE[h.kind] || 99;
    let pos = null;
    if (h.lock && h.lock.pos) pos = h.lock.pos;
    else if (h.targetId) pos = this.posOf(h.targetId);
    else if (h.hunt) pos = this.posOf(h.hunt);
    return !!pos && vdist(pos, h.pos) <= range;
  }
  staringVictim(h) {
    for (const [pid, s] of h.stare) if (s > 0) { const pos = this.posOf(pid); if (pos) return { id: pid, pos }; }
    return null;
  }

  stateTick(h, st, tier) {
    const state = this.stateOf(h, st, tier);
    this.applyState(h, st, state);
    const stunned = h.stunUntil > this.now();
    if (stunned && !st.stunPrev) this.effect(FX.stunGlint, h.pos);
    st.stunPrev = stunned;
  }
  applyState(h, st, state) {
    if (st.state === state) return;
    st.state = state;
    const calm = CFG.FEAR.INTENSITY <= 0;
    const reduced = !!CFG.FEAR.REDUCED_EFFECTS;
    const headYaw = st.kind === "watcher" ? st.headBucket * 0.13 : 0; // quantised: schema cache stays small
    const schema = buildSchema(st.kind, state, { reduced, calm, headYaw });
    safe(() => api.animateEntity(h.mobId, schema, false));
  }
  faceTrack(h, st) {
    const v = this.staringVictim(h);
    if (!v) st.headYaw += (0 - st.headYaw) * 0.2;
    else {
      const dx = v.pos[0] - h.pos[0], dz = v.pos[2] - h.pos[2];
      let d = Math.atan2(dx, dz) - Math.atan2(h.fwd[0], h.fwd[1]);
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      st.headYaw = clamp(st.headYaw + clamp(d, -0.05, 0.05), -1.2, 1.2); // slow, never a snap
    }
    const bucket = Math.round(st.headYaw / 0.13);
    if (bucket !== st.headBucket) { st.headBucket = bucket; st.state = ""; } // re-apply with new yaw
  }

  // ------------------------------------------------------------------ mimic reveal
  reveal(h) {
    const st = this.L.get(h);
    if (!st || st.revealed) return;
    st.revealed = true;
    st.revealAt = this.now();
    st.revealStep = 0;
    st.rise = null;
  }
  revealTick(h, st, tier) {
    if (st.kind !== "mimic" || !st.revealed || st.revealStep < 0) return;
    const n = this.now();
    const want = clamp(Math.floor((n - st.revealAt) / HL().REVEAL.STEP_TICKS), 0, 3);
    if (want > st.revealStep) {
      st.revealStep = want;
      // stepped appearance: parts join in batches >= STEP_TICKS apart (no fast flashing)
      const w = partsFor(st.kind, tier, { elite: st.elite, revealed: true, decals: HL().DECALS });
      for (const spec of w) {
        if (st.parts.has(spec.id)) continue;
        const step = spec.node ? 1 : spec.pri <= 1 ? 1 : spec.pri === 2 ? 2 : 3;
        if (step > st.revealStep || !this.due(st, spec)) continue;
        if (spec.node && st.attachN >= 6) continue;
        if (!spec.node && (st.entN >= HL().BUDGET.MAX_PER_MONSTER || (this.live >= HL().BUDGET.LIVE_TOTAL && spec.pri >= 2))) continue;
        this.createPart(h, st, spec, tier, st.elite);
      }
      if (st.revealStep >= 2 && !st.rise) st.rise = n;
    }
    if (st.rise && n - st.rise <= HL().REVEAL.RISE_TICKS && n % 2 === 0) {
      // the chest climbs out of the carcass: retaches at 2-tick gaps (no interpolation API needed)
      const chest = st.parts.get("chest");
      if (chest && chest.node) {
        const prog = clamp((n - st.rise) / HL().REVEAL.RISE_TICKS, 0, 1);
        const y = -0.55 + prog * 0.45;
        safe(() => api.updateEntityNodeMeshAttachment(h.mobId, "TorsoNode", "BloxdBlock",
          { blockName: "Loot Chest", size: chest.size, hideDist: chest.spec.hide }, [0, y, 0], [0, 0, 0]));
        chest.off = [0, y, 0];
      }
    }
  }

  // ------------------------------------------------------------------ light gate (per player, hysteresis)
  gates(h, st, n) {
    if (!HL().LIGHT_GATE) return;
    if (n < st.nextGate) return;
    st.nextGate = n + 2;
    for (const p of this.ctx.players.values()) {
      const prev = st.gate.get(p.id);
      const seen = this.gateFor(h, p);
      if (prev === seen) continue;
      st.gate.set(p.id, seen);
      for (const part of st.parts.values()) {
        if (!part.eid) continue;
        const lod = part.spec.lod;
        if (lod !== "near" && lod !== "decal") continue; // the silhouette stays: partial glimpse
        safe(() => api.setOtherEntitySetting(p.id, part.eid, "canSee", seen));
        part.vis = seen;
      }
    }
  }
  gateFor(h, p) {
    const C = HL();
    const ppos = this.posOf(p.id);
    if (!ppos) return true;
    const d = vdist(ppos, h.pos);
    if (d <= C.GATE_FORCE) return true;                    // close enough to read anyway
    if (this.lampLitNear(h, C.GATE_LAMP)) return true;     // a lit lamp counts as light
    const v = this.ctx.views.get(p.id);                    // the flashlight: the view's own cone + LOS
    if (v && v.cam && v.dir && d <= 36) {
      const eye = [h.pos[0], h.pos[1] + 1.2, h.pos[2]];
      const to = [eye[0] - v.cam[0], eye[1] - v.cam[1], eye[2] - v.cam[2]];
      const len = Math.hypot(to[0], to[1], to[2]) || 1;
      const cos = (to[0] * v.dir[0] + to[1] * v.dir[1] + to[2] * v.dir[2]) / len;
      if (cos >= Math.cos((C.GATE_CONE * Math.PI) / 180) && losClear(v.cam, eye)) return true;
    }
    return false;
  }
  lampLitNear(h, r) {
    const fac = this.ctx.facility;
    if (!fac || !fac.ready) return false;
    for (const lamp of fac.lamps || []) {
      if (fac.litBusy && fac.litBusy.has(lamp)) continue; // blinked off right now
      if (Math.hypot(lamp[0] - h.pos[0], lamp[2] - h.pos[2]) <= r) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ particles & sound (palette only)
  fxGap(st) {
    const base = { stalker: 46, hound: 26, watcher: 58, mimic: 34 }[st.kind] || 40;
    const reduced = CFG.FEAR.REDUCED_EFFECTS ? 1.7 : 1;
    return Math.round(base * reduced * (0.8 + noise(st.e % 37, 5) * 0.5));
  }
  fxTick(h, st, n) {
    if (CFG.FEAR.INTENSITY <= 0) return; // calm look: no particle life at all
    if (this.nearestPlayerD(h) > HL().LOD.PARTICLE_RANGE) return;
    let recipe = null;
    if (st.state === "stun") recipe = FX.stunGlint;
    else if (st.state === "feed") recipe = FX.feedDrip;
    else if (st.kind === "stalker") recipe = CFG.FEAR.INTENSITY >= 0.7 && st.tier >= 2 ? FX.stalkerBreath : FX.stalkerDust;
    else if (st.kind === "hound") recipe = FX.houndDrip;
    else if (st.kind === "watcher") recipe = FX.watcherStatic;
    else if (st.kind === "mimic") recipe = st.revealed ? FX.mimicWisp : null;
    if (recipe) this.effect(recipe, h.pos);
    if (st.kind === "hound" && n >= st.nextBreath) {
      st.nextBreath = n + Math.round(70 + noise(st.e % 41, 3) * 50);
      this.mgr.soundNear(h, "waterBubble1", 0.3, 0.7 + noise(n, 7) * 0.4, 20);
    }
  }
  /** One particle burst from a design recipe. Every recipe carries its documented hideDist. */
  effect(recipe, pos, mul = 1) {
    const c = recipe.box;
    const j = (a) => (noise(pos[0] * 13 + pos[2] * 7 + a, pos[1]) - 0.5) * 0.3;
    safe(() => api.playParticleEffect({
      texture: recipe.texture,
      pos1: [pos[0] - c[0] / 2 + j(1), pos[1] + 0.2, pos[2] - c[2] / 2 + j(2)],
      pos2: [pos[0] + c[0] / 2 + j(3), pos[1] + c[1], pos[2] + c[2] / 2 + j(4)],
      dir1: [-recipe.power[0], recipe.grav[1] >= 0 ? recipe.power[0] : -recipe.power[1], -recipe.power[0]],
      dir2: [recipe.power[0], recipe.power[1], recipe.power[0]],
      minLifeTime: recipe.life[0], maxLifeTime: recipe.life[1],
      minEmitPower: recipe.power[0], maxEmitPower: recipe.power[1],
      minSize: recipe.size[0], maxSize: recipe.size[1],
      gravity: recipe.grav, manualEmitCount: Math.max(1, Math.round(recipe.count * mul)),
      blendMode: recipe.blend, hideDist: recipe.hide,
      velocityGradients: [{ timeFraction: 0, factor: 1, factor2: 1 }],
      colorGradients: [{ timeFraction: 0, minColor: recipe.c0, maxColor: recipe.c1 }],
    }));
  }
  /** director.onTeammateLost hook: the nearest monsters take the "it took someone" pose. */
  feedAt(pos) {
    if (!this.enabled() || CFG.FEAR.INTENSITY <= 0) return;
    const F = HL().FEED;
    for (const h of this.mgr.list) {
      if (vdist(h.pos, pos) > F.RANGE) continue;
      const st = this.L.get(h);
      if (st) st.feedUntil = this.now() + F.TICKS;
      this.effect(FX.feedDrip, h.pos, 2);
      this.mgr.soundNear(h, "horrorAccent1", 0.35, 0.9 + noise(h.mobId, 5) * 0.2, 26);
    }
  }

  // ------------------------------------------------------------------ admin preview
  /** Pin visual state/tier on one monster (only) or all of them; applied immediately. */
  preview(state, tier, only = null) {
    const out = [];
    for (const h of this.mgr.list) {
      if (only && h !== only) continue;
      const st = this.L.get(h);
      if (!st) continue;
      h.visOverride = state || null;
      if (tier != null) h.tierOverride = clamp(tier | 0, 0, 5);
      const t = this.tierOf(h);
      this.applyTier(h, st, t, false);
      st.state = "";
      this.applyState(h, st, state || this.stateOf(h, st, t));
      out.push({ kind: h.kind, tier: t, state: st.state, attach: st.attachN, ent: st.entN });
    }
    this.previewRun = true;
    this.previewStats = this.stats();
    return out;
  }
  clearPreview() {
    this.previewRun = false;
    this.previewStats = null;
    for (const h of this.mgr.list) {
      h.visOverride = null;
      h.tierOverride = null;
      const st = this.L.get(h);
      if (!st) continue;
      const t = this.tierOf(h);
      this.applyTier(h, st, t, false);
      st.state = "";
      this.applyState(h, st, this.stateOf(h, st, t));
    }
  }
  stats() {
    let attach = 0, ent = 0, box = 0, gated = 0;
    const tiers = [0, 0, 0, 0, 0, 0];
    for (const st of this.L.values()) {
      attach += st.attachN; ent += st.entN;
      tiers[clamp(st.tier, 0, 5)]++;
      for (const p of st.parts.values()) {
        if (p.spec.type !== "block" && !p.node) box++;
        if (p.eid && p.vis === false) gated++;
      }
    }
    return { monsters: this.L.size, attach, ent, box, gated, live: this.live, tiers };
  }
}
