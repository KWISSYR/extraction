// hiding.js - crouch inside a closet to hide. Monsters that saw you get in keep hunting; the rest lose you.
import { CFG } from "./config.js";
import { safe, losClear, vsub, vlen, secs } from "./util.js";

export class Hiding {
  constructor(ctx) { this.ctx = ctx; }

  /** True when monsters may not target `pid`: in the elevator safe zone, or in a closet unwitnessed. */
  isHiddenFrom(pid, mobId) {
    const p = this.ctx.players.get(pid);
    const h = this.ctx.horrors.byMob.get(mobId), v = this.ctx.views.get(pid);
    if (v && !(h && h.free) && this.ctx.horrors.inSafe(v.pos)) return true;
    return !!(p && p.hidden && !p.hidden.seen.has(mobId));
  }

  /** Can monster `h` see a player standing/crouching at `pos`? Range + not-behind-it + clear line. */
  canSee(h, pos) {
    if (h.kind === "watcher" || h.stunUntil > this.ctx.tickN) return false;
    const eye = [h.pos[0], h.pos[1] + 1.4, h.pos[2]];
    const head = [pos[0], pos[1] + 0.9, pos[2]];
    const to = vsub(head, eye);
    const d = vlen(to);
    if (d > CFG.HIDE.SIGHT_RANGE) return false;
    if (d > CFG.HIDE.TOUCH_RANGE) {
      const flat = Math.hypot(to[0], to[2]) || 1;
      const facing = (to[0] * h.fwd[0] + to[2] * h.fwd[1]) / flat;
      if (facing < Math.cos((CFG.HIDE.SIGHT_HALF_ANGLE * Math.PI) / 180)) return false;
    }
    return losClear(eye, head, 0.5);
  }

  hide(p, pos, n) {
    const seen = new Set();
    for (const h of this.ctx.horrors.list) {
      const recently = n - (p.seenBy.get(h.mobId) || -1e9) <= CFG.HIDE.MEMORY_TICKS;
      if (recently || this.canSee(h, pos)) seen.add(h.mobId);
    }
    p.hidden = { seen };
    p.noise = null;
    for (const h of this.ctx.horrors.list) {
      if (seen.has(h.mobId)) this.ctx.horrors.hunt(h, p.id);
      else this.ctx.horrors.loseTrack(h, p.id, pos, n);
    }
    // Only the fair warning is shown. Whether you got away with it is for you to wonder about (the darker tint is the only feedback).
    this.ctx.status(p, seen.size ? "IT SAW YOU GET IN" : "");
    safe(() => api.playSound(p.id, "doorClose", this.ctx.director.cap(0.6), seen.size ? 0.6 : 0.9));
  }

  release(p, message = "") {
    if (!p.hidden) return;
    p.hidden = null;
    p.seenBy.clear();
    this.ctx.status(p, message);
  }

  tick(n) {
    if (n % CFG.LOS_EVERY !== 0) return;
    const c = this.ctx;
    for (const p of c.players.values()) {
      if (p.loc !== "facility" || !p.alive || c.round.state !== "active") { this.release(p); continue; }
      const pos = safe(() => api.getPosition(p.id), null);
      if (!pos) continue;
      if (!c.facility.spotAt(pos)) {
        this.release(p);
        if (p.inSpot) { p.inSpot = false; p.seenBy.clear(); c.status(p, ""); }
        continue;
      }
      p.inSpot = true;
      const crouching = safe(() => api.isPlayerCrouching(p.id), false);
      if (p.hidden) { if (!crouching) this.release(p); continue; }
      if (crouching) { this.hide(p, pos, n); continue; }
      // Standing in a closet: remember who is watching, so "they saw you go in" still counts.
      for (const h of c.horrors.list) if (this.canSee(h, pos)) p.seenBy.set(h.mobId, n);
      c.status(p, "Crouch to hide");
    }
  }
}
