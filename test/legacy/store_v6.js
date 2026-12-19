// store.js - persistent per-player progression with in-memory fallback + !export/!import codes.
import { CFG } from "../../config.js";
import { safe, clamp, fnv } from "../../util.js";

export const CLASS_IDS = ["scout", "hauler", "medic", "engineer", "exorcist"];
export const UPGRADE_IDS = ["boots", "suit", "scanner"];

export const defaultData = () => ({
  cash: 0, totalExtracted: 0, highestDaySurvived: 0, escapes: 0, tutorial: 0,
  unlocked: ["scout"], tiers: { boots: 0, suit: 0, scanner: 0 }, cls: "scout",
});

/** Validate + clamp anything coming from the db or an import code. Never trust it. */
export function sanitize(raw) {
  const d = defaultData();
  if (!raw || typeof raw !== "object") return d;
  const num = (v, max) => clamp(Math.floor(Number(v) || 0), 0, max);
  d.cash = num(raw.cash, CFG.MAX_CASH);
  d.totalExtracted = num(raw.totalExtracted, 1e9);
  d.highestDaySurvived = num(raw.highestDaySurvived, 1e5);
  d.escapes = num(raw.escapes, 1e7);
  const unlocked = new Set(["scout"]);
  if (Array.isArray(raw.unlocked)) for (const c of raw.unlocked) if (CLASS_IDS.includes(c)) unlocked.add(c);
  d.unlocked = CLASS_IDS.filter((c) => unlocked.has(c));
  for (const u of UPGRADE_IDS) d.tiers[u] = num(raw.tiers && raw.tiers[u], 5);
  d.tutorial = raw.tutorial ? 1 : 0;
  d.cls = d.unlocked.includes(raw.cls) ? raw.cls : "scout";
  return d;
}

export class Store {
  constructor() {
    this.mem = new Map();   // dbId -> data (session fallback if db calls are unavailable)
    this.data = new Map();  // playerId -> data (live)
    this.dirty = new Set();
    this.dbWorks = true;
  }
  dbId(pid) { return safe(() => api.getPlayerDbId(pid), "pid:" + pid); }

  load(pid) {
    const id = this.dbId(pid);
    let d = null;
    const raw = safe(() => api.getPlayerDbValue(pid, CFG.DB_KEY), null);
    if (raw) d = safe(() => sanitize(JSON.parse(raw)), null);
    if (!d && this.mem.has(id)) d = sanitize(this.mem.get(id));
    if (!d) d = defaultData();
    this.data.set(pid, d);
    this.mem.set(id, d);
    return d;
  }
  get(pid) { return this.data.get(pid) || this.load(pid); }
  markDirty(pid) { this.dirty.add(pid); }

  save(pid) {
    const d = this.data.get(pid);
    if (!d) return;
    this.mem.set(this.dbId(pid), d); // always keep the in-memory fallback fresh
    try { api.setPlayerDbValue(pid, CFG.DB_KEY, JSON.stringify(d)); }
    catch (e) { this.dbWorks = false; }
    this.dirty.delete(pid);
  }
  flushDirty() { for (const pid of Array.from(this.dirty)) this.save(pid); }
  flushAll() { for (const pid of this.data.keys()) this.save(pid); }
  forget(pid) { this.save(pid); this.data.delete(pid); }

  // ---- backup codes:  BZ1.<cash>.<extracted>.<bestDay>.<escapes>.<classMask>.<tiers>.<cls>.<idHash>.<chk> ----
  exportCode(pid) {
    const d = this.get(pid);
    const mask = CLASS_IDS.reduce((m, c, i) => m | (d.unlocked.includes(c) ? 1 << i : 0), 0);
    const tiers = UPGRADE_IDS.map((u) => d.tiers[u]).join("");
    const body = ["BZ1", d.cash.toString(36), d.totalExtracted.toString(36), d.highestDaySurvived.toString(36),
      d.escapes.toString(36), mask.toString(36), tiers, CLASS_IDS.indexOf(d.cls), fnv(this.dbId(pid))].join(".");
    return body + "." + fnv(CFG.EXPORT_SALT + body);
  }
  /** Returns {ok, error?}. Codes are bound to the account that exported them (owner may override). */
  importCode(pid, code, allowAnyAccount = false) {
    const parts = String(code || "").trim().split(".");
    if (parts.length !== 10 || parts[0] !== "BZ1") return { ok: false, error: "Not a valid backup code." };
    const chk = parts.pop();
    if (fnv(CFG.EXPORT_SALT + parts.join(".")) !== chk) return { ok: false, error: "Checksum failed \u2014 code was altered or mistyped." };
    if (!allowAnyAccount && parts[8] !== fnv(this.dbId(pid))) return { ok: false, error: "That code belongs to a different account." };
    const p36 = (s) => parseInt(s, 36);
    const mask = p36(parts[5]);
    const tiers = String(parts[6]);
    if (tiers.length !== 3) return { ok: false, error: "Corrupt tier data." };
    const raw = {
      cash: p36(parts[1]), totalExtracted: p36(parts[2]), highestDaySurvived: p36(parts[3]), escapes: p36(parts[4]),
      unlocked: CLASS_IDS.filter((c, i) => mask & (1 << i)),
      tiers: { boots: +tiers[0], suit: +tiers[1], scanner: +tiers[2] },
      cls: CLASS_IDS[+parts[7]] || "scout",
    };
    if ([raw.cash, raw.totalExtracted, raw.highestDaySurvived, raw.escapes].some((n) => !Number.isFinite(n))) return { ok: false, error: "Corrupt numbers." };
    const clean = sanitize(raw);
    const live = this.get(pid);
    clean.tutorial = live.tutorial; // not part of the backup code
    Object.assign(live, clean); // mutate in place so other modules keep their reference
    this.markDirty(pid);
    return { ok: true };
  }
}
