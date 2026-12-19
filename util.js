// util.js - tick-based helpers. No timers, no browser/Node globals.
export const TPS = 20;
export const secs = (s) => Math.round(s * TPS);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const rint = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
export const rfloat = (a, b) => a + Math.random() * (b - a);
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

/** Run fn; return fallback if it throws or returns undefined/null. Keeps the tick loop alive. */
export function safe(fn, fallback = null) {
  try {
    const r = fn();
    return r === undefined || r === null ? fallback : r;
  } catch (e) {
    return fallback;
  }
}

// ---- vectors (plain [x,y,z] arrays) ----
export const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const vscale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const vlen = (a) => Math.sqrt(vdot(a, a));
export const vdist = (a, b) => vlen(vsub(a, b));
export const vdist2 = (a, b) => { const d = vsub(a, b); return vdot(d, d); };
export function vnorm(a) {
  const l = vlen(a);
  return l < 1e-6 ? [0, 0, 0] : [a[0] / l, a[1] / l, a[2] / l];
}
export const hdist = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);

/** Replace {key} placeholders. Unknown keys stay as written. */
export const fmt = (s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));

export const money = (n) => "$" + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** 32-bit FNV-1a -> base36. Used for export-code checksums (tamper deterrent, not cryptography). */
export function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** Tick scheduler: after(n, fn) runs fn n ticks from now. Replaces setTimeout. */
export class Scheduler {
  constructor() { this.now = 0; this.map = new Map(); }
  after(ticks, fn) {
    const t = this.now + Math.max(1, Math.floor(ticks));
    const list = this.map.get(t);
    if (list) list.push(fn); else this.map.set(t, [fn]);
  }
  run(tick) {
    this.now = tick;
    const list = this.map.get(tick);
    if (!list) return;
    this.map.delete(tick);
    for (const fn of list) safe(fn);
  }
  clear() { this.map.clear(); }
}

/** Blocks a ray can pass through for line-of-sight tests. */
const CLEAR = new Set(["Air", "Water", "Dim Lamp On", "Dim Lamp Off"]);

/** Sampled line-of-sight test using api.getBlock (no dependency on raycast result shape). */
export function losClear(a, b, spacing = 1.25) {
  const d = vsub(b, a);
  const len = vlen(d);
  if (len < 1.5) return true;
  const steps = Math.min(64, Math.ceil(len / spacing));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const name = api.getBlock(
      Math.floor(a[0] + d[0] * t), Math.floor(a[1] + d[1] * t), Math.floor(a[2] + d[2] * t)
    );
    if (!CLEAR.has(name)) return false;
  }
  return true;
}

/** Marks a name as unusable if the mesh/mob call fails; wraps entity validity. */
export const isValid = (eid) => eid != null && safe(() => api.checkValid(eid), false);
