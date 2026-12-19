// scares.js - jump scares: a face slams into the victim's view (only they see it), plus scream, shake and blackout.
import { CFG } from "./config.js";
import { safe, vnorm } from "./util.js";
import { deleteMesh } from "./labels.js";

const PALE = [215, 205, 190], VOID = [5, 0, 0], BLOOD = [255, 0, 0], TOOTH = [240, 230, 180], HIDE_ = [30, 4, 4];
// [right, up, towards-viewer], [width, height], colour
const FACE = [
  [[0, 0, 0], [0.62, 0.9], PALE],
  [[-0.16, 0.14, 0.06], [0.2, 0.24], VOID], [[0.16, 0.14, 0.06], [0.2, 0.24], VOID],
  [[-0.15, 0.13, 0.12], [0.05, 0.05], BLOOD], [[0.17, 0.16, 0.12], [0.05, 0.05], BLOOD],
  [[0, -0.22, 0.06], [0.42, 0.34], HIDE_],
  [[-0.14, -0.08, 0.12], [0.06, 0.13], TOOTH], [[0, -0.07, 0.12], [0.06, 0.09], TOOTH], [[0.13, -0.09, 0.12], [0.06, 0.14], TOOTH],
  [[-0.08, -0.36, 0.12], [0.06, 0.11], TOOTH], [[0.08, -0.35, 0.12], [0.06, 0.13], TOOTH],
];

export class Scares {
  constructor(ctx) { this.ctx = ctx; this.active = new Map(); } // pid -> {parts, until}

  /**
   * Returns true if it fired. `force` skips the cooldown and per-shift cap (deaths); `test` also skips the effect switches (owner !scare).
   * No face at all when FEAR.REDUCED_EFFECTS is on or FEAR.INTENSITY is 0. Otherwise at most FEAR.FACE.MAX_PER_SHIFT per player per shift
   * (a death always counts as earned). The director decides when; nothing fires on a timer any more.
   */
  fire(p, force = false, test = false) {
    const S = CFG.SCARE, F = CFG.FEAR, n = this.ctx.tickN;
    if (!S.ENABLED || p.noScares || this.active.has(p.id)) return false;
    if (!test && (F.REDUCED_EFFECTS || F.INTENSITY <= 0)) return false;
    if (!force && (n < p.nextScare || p.faces >= F.FACE.MAX_PER_SHIFT)) return false;
    p.nextScare = n + S.COOLDOWN;
    p.faces++;
    const parts = [];
    for (const [off, [w, h], rgb] of FACE) {
      const eid = safe(() => api.attemptCreateMeshEntity("Box", { width: w, height: h, depth: 0.05, diffuseColor: rgb, emissiveColor: rgb }), null);
      if (!eid) continue;
      safe(() => api.setTargetedPlayerSettingForEveryone(eid, "canSee", false, true));
      safe(() => api.setOtherEntitySetting(p.id, eid, "canSee", true));
      parts.push({ eid, off });
    }
    const a = { parts, until: n + S.TICKS, start: n };
    this.active.set(p.id, a);
    p.scareUntil = a.until;
    this.place(p.id, a, n);
    safe(() => api.playSound(p.id, "horrorFright", 1, 1.25));
    safe(() => api.playSound(p.id, "horrorAccent1", 1, 0.8));
    safe(() => api.playSound(p.id, "zapAccent2", 0.8, 0.5));
    safe(() => api.shakePlayerCamera(p.id, 1, S.TICKS * 50));
    safe(() => api.setClientOption(p.id, "cameraTint", [0.5, 0, 0, 0.3]));
    return true;
  }

  place(pid, a, n) {
    const f = safe(() => api.getPlayerFacingInfo(pid), null);
    if (!f) return;
    const d = vnorm(f.dir), r = vnorm([-d[2], 0, d[0]]);
    const dist = Math.max(0.55, 1.1 - (n - a.start) * 0.12); // lunges at you
    const j = () => (Math.random() - 0.5) * 0.05;
    for (const { eid, off } of a.parts) {
      safe(() => api.setPosition(eid,
        f.camPos[0] + d[0] * (dist - off[2]) + r[0] * off[0] + j(),
        f.camPos[1] + d[1] * (dist - off[2]) + off[1] + j(),
        f.camPos[2] + d[2] * (dist - off[2]) + r[2] * off[0] + j()));
    }
  }

  stop(pid) {
    const a = this.active.get(pid);
    if (!a) return;
    for (const { eid } of a.parts) deleteMesh(eid);
    this.active.delete(pid);
    const p = this.ctx.players.get(pid);
    if (!p) return;
    p.scareUntil = 0;
    p.fxKey = ""; // atmosphere re-applies the facility tint
    if (p.loc === "hub") this.ctx.round.hubLook(p);
  }

  stopAll() { for (const pid of Array.from(this.active.keys())) this.stop(pid); }

  /** Lights out around a player for a few seconds. */
  blackout(pos) {
    const f = this.ctx.facility;
    f.blink(f.lamps.filter((l) => Math.hypot(l[0] - pos[0], l[2] - pos[2]) <= 16), CFG.SCARE.BLACKOUT_TICKS);
    f.flickerNear(pos, 24);
  }

  tick(n) {
    for (const [pid, a] of this.active) {
      if (n >= a.until || !this.ctx.players.has(pid)) this.stop(pid);
      else this.place(pid, a, n);
    }
  }
}
