// atmosphere.js - presentation only: the look of the facility (driven by dread, never by monster proximity) and the lamps
// that die near monsters. WHEN things happen is decided by director.js.
import { CFG } from "./config.js";
import { safe, rint, clamp } from "./util.js";

const lerp = (a, b, t) => a + (b - a) * t;

export class Atmosphere {
  constructor(ctx) { this.ctx = ctx; }

  reset(p) { p.fxKey = ""; }

  /** Camera tint + fog for a dread level. Pure: exported through the instance for tests. */
  lookFor(dread, lives, hidden = false) {
    const F = CFG.FEAR, L = F.LOOK;
    const lowLife = F.INTENSITY > 0 && lives <= 1;
    const lvl = Math.round(clamp(dread / 1.25, 0, 1) * L.STEPS);
    const t = lvl / L.STEPS;
    const a = L.CALM.tint, b = L.DEEP.tint;
    const tint = hidden ? [0, 0, 0, 0.45] : [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t), lerp(a[3], b[3], t) + (lowLife ? F.LOW_LIFE.TINT_ALPHA : 0)];
    const fog = lerp(L.CALM.fog, L.DEEP.fog, t) - (lowLife ? F.LOW_LIFE.FOG_PENALTY : 0);
    return { tint, fog, key: lvl + (hidden ? "h" : "") + (lowLife ? "L" : "") };
  }

  /** Applied from the director every 10 ticks. Only touches the client when the quantised look actually changes. */
  visuals(p, dread) {
    if (p.scareUntil) return; // a jump scare owns the camera
    const look = this.lookFor(dread, this.ctx.economy.lives, !!p.hidden);
    if (p.fxKey === look.key) return;
    p.fxKey = look.key;
    safe(() => api.setClientOption(p.id, "cameraTint", look.tint));
    safe(() => api.setClientOption(p.id, "fogBlockDistanceOverride", look.fog));
  }

  /** Lamps near monsters die. A Hollow's lamps stay dead for a while, the others just flicker. */
  tick(n) {
    const c = this.ctx;
    if (c.round.state !== "active") return;
    const A = CFG.ATMOSPHERE;
    if (n % A.FLICKER_EVERY !== 0) return;
    for (const h of c.horrors.list) c.facility.flickerNear(h.pos, A.FLICKER_RADIUS, h.kind === "stalker" ? rint(50, 110) : 0);
  }
}
