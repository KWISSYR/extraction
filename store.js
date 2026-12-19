// store.js - persistent per-player progression with in-memory fallback + !export/!import codes.
//
// Save compatibility rules (do not break these):
//  - The db key (CFG.DB_KEY) never changes. New fields are added to the same JSON; anything missing loads as a default.
//  - sanitize() accepts every older shape. Old saves keep cash, classes, tiers, best day, escapes, tutorial flag.
//  - "BZ1" and "BZ2" backup codes still import. "BZ3" (adds the story state) is what !export writes now.
import { CFG } from "./config.js";
import { safe, clamp, fnv } from "./util.js";
import {
  ART_BY_ID, ART_BY_N, MS_BY_DAY, MILESTONES, RARITIES, titleById, tagById, titleUnlocked, rarerId, foundIds,
} from "./catalog.js";

export const CLASS_IDS = ["scout", "hauler", "medic", "engineer", "exorcist"];
export const UPGRADE_IDS = ["boots", "suit", "scanner"];

export const defaultData = () => ({
  v: 2,
  cash: 0, totalExtracted: 0, highestDaySurvived: 0, escapes: 0, tutorial: 0,
  unlocked: ["scout"], tiers: { boots: 0, suit: 0, scanner: 0 }, cls: "scout",
  // ---- progression (v2) ----
  artifacts: [],   // ids of artifacts logged (extracted alive + deposited)
  ms: [],          // milestone days already earned
  sets: [],        // rarity ids whose set bonus was already paid
  title: "", tag: "", // equipped title / nametag colour ids ("" = none)
  bestHaul: 0,     // biggest single deposit (appraised value)
  rarest: "",      // id of the rarest artifact logged
  // ---- story (v3) ----
  story: { seen: [], titled: 0, lost: 0, resets: 0 }, // beats told (ids), title scene shown, lives lost / resets witnessed
});

const uniq = (arr) => Array.from(new Set(arr));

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

  // ---- progression. Unknown artifact ids are kept (a removed config entry must not erase a player's log);
  //      they just don't count. ----
  const ids = [];
  if (Array.isArray(raw.artifacts)) for (const a of raw.artifacts.slice(0, 500)) if (typeof a === "string" && /^[a-z0-9_]{1,40}$/.test(a)) ids.push(a);
  d.artifacts = uniq(ids);

  const ms = [];
  if (Array.isArray(raw.ms)) for (const n of raw.ms) if (MS_BY_DAY.has(Number(n))) ms.push(Number(n));
  // Old saves have no milestone list: anything their best day already covers counts as earned.
  for (const m of MILESTONES) if (d.highestDaySurvived >= m.day) ms.push(m.day);
  d.ms = uniq(ms).sort((a, b) => a - b);

  const sets = new Set(Array.isArray(raw.sets) ? raw.sets : []);
  d.sets = RARITIES.map((r) => r.id).filter((id) => sets.has(id));

  d.bestHaul = num(raw.bestHaul, 1e9);
  d.rarest = ART_BY_ID.has(raw.rarest) && d.artifacts.includes(raw.rarest) ? raw.rarest : foundIds(d).reduce(rarerId, "");

  const t = titleById(raw.title);
  // story: unknown beat ids are kept (a removed beat must not erase progress); counters are clamped
  const st = raw.story && typeof raw.story === "object" ? raw.story : {};
  const seen = [];
  if (Array.isArray(st.seen)) for (const b of st.seen.slice(0, 200)) if (typeof b === "string" && /^[a-z0-9_]{1,40}$/.test(b)) seen.push(b);
  d.story = { seen: uniq(seen).slice(0, 100), titled: st.titled ? 1 : 0, lost: num(st.lost, 9999), resets: num(st.resets, 9999) };

  d.title = t && titleUnlocked(d, t) ? t.id : "";
  const g = tagById(raw.tag);
  d.tag = g && d.ms.includes(g.ms) ? g.id : "";
  return d;
}

// ---- artifact bitmask: bit (n-1) of 24-bit chunks, base36, joined with "-" so any number of artifacts fits ----
function packArts(d) {
  const chunks = [];
  for (const id of d.artifacts) {
    const a = ART_BY_ID.get(id);
    if (!a) continue;
    const k = Math.floor((a.n - 1) / 24), bit = (a.n - 1) % 24;
    chunks[k] = (chunks[k] || 0) | (1 << bit);
  }
  if (!chunks.length) return "0";
  return Array.from(chunks, (c) => (c || 0).toString(36)).join("-");
}
function unpackArts(str) {
  const out = [];
  const chunks = String(str).split("-");
  if (chunks.length > 64) return null;
  for (let k = 0; k < chunks.length; k++) {
    const c = parseInt(chunks[k], 36);
    if (!Number.isFinite(c) || c < 0 || c >= 1 << 24) return null;
    for (let bit = 0; bit < 24; bit++) if (c & (1 << bit)) { const a = ART_BY_N.get(k * 24 + bit + 1); if (a) out.push(a.id); }
  }
  return out;
}
const packList = (arr) => (arr.length ? arr.join("-") : "_");
const unpackList = (s) => (s === "_" ? [] : String(s).split("-"));

export class Store {
  constructor() {
    this.mem = new Map();          // dbId -> data (session fallback if db calls are unavailable)
    this.data = new Map();         // playerId -> data (live)
    this.ids = new Map();          // playerId -> dbId, cached so saving on leave never depends on a late lookup
    this.legacyGrants = new Map(); // playerId -> milestone days granted retroactively from an old save (for a one-time message)
    this.dirty = new Set();
    this.dbWorks = true;
  }
  dbId(pid) {
    if (this.ids.has(pid)) return this.ids.get(pid);
    const id = safe(() => api.getPlayerDbId(pid), null);
    if (id) { this.ids.set(pid, id); return id; }
    return "pid:" + pid;
  }

  load(pid) {
    const id = this.dbId(pid);
    let d = null, legacy = false;
    const raw = safe(() => api.getPlayerDbValue(pid, CFG.DB_KEY), null);
    if (raw) {
      d = safe(() => {
        const j = JSON.parse(raw);
        legacy = !!j && typeof j === "object" && !Array.isArray(j.ms);
        return sanitize(j);
      }, null);
    }
    if (!d && this.mem.has(id)) d = sanitize(this.mem.get(id));
    if (!d) d = defaultData();
    if (legacy && d.ms.length) this.legacyGrants.set(pid, d.ms.slice());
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
  forget(pid) {
    this.save(pid);
    this.data.delete(pid);
    this.ids.delete(pid);
    this.legacyGrants.delete(pid);
    this.dirty.delete(pid);
  }

  // ---- backup codes ----
  // BZ1 (original, still importable, 10 fields):
  //   BZ1.<cash>.<extracted>.<bestDay>.<escapes>.<classMask>.<tiers>.<cls>.<idHash>.<chk>
  // BZ2 (still importable, 17 fields): same first 8 fields, then
  //   <artifactMask>.<milestoneDays>.<setBonuses>.<bestHaul>.<rarestN>.<title>.<tag>.<idHash>.<chk>
  // BZ3 (written now, 21 fields): BZ2's fields up to <tag>, then
  //   <storySeen>.<livesLost>.<resets>.<titled>.<idHash>.<chk>
  exportCode(pid) {
    const d = this.get(pid);
    const mask = CLASS_IDS.reduce((m, c, i) => m | (d.unlocked.includes(c) ? 1 << i : 0), 0);
    const tiers = UPGRADE_IDS.map((u) => d.tiers[u]).join("");
    const rar = ART_BY_ID.get(d.rarest);
    const body = ["BZ3", d.cash.toString(36), d.totalExtracted.toString(36), d.highestDaySurvived.toString(36),
      d.escapes.toString(36), mask.toString(36), tiers, CLASS_IDS.indexOf(d.cls),
      packArts(d), packList(d.ms), packList(d.sets), d.bestHaul.toString(36), (rar ? rar.n : 0).toString(36),
      d.title || "_", d.tag || "_",
      packList(d.story.seen), d.story.lost.toString(36), d.story.resets.toString(36), d.story.titled, fnv(this.dbId(pid))].join(".");
    return body + "." + fnv(CFG.EXPORT_SALT + body);
  }

  /** Returns {ok, error?}. Codes are bound to the account that exported them (owner may override). */
  importCode(pid, code, allowAnyAccount = false) {
    try { return this._import(pid, code, allowAnyAccount); }
    catch (e) { return { ok: false, error: "That code could not be read." }; }
  }
  _import(pid, code, allowAnyAccount) {
    const parts = String(code || "").trim().split(".");
    const ver = parts[0];
    const want = ver === "BZ1" ? 10 : ver === "BZ2" ? 17 : ver === "BZ3" ? 21 : 0;
    if (!want || parts.length !== want) return { ok: false, error: "Not a valid backup code." };
    const chk = parts.pop();
    if (fnv(CFG.EXPORT_SALT + parts.join(".")) !== chk) return { ok: false, error: "Checksum failed \u2014 code was altered or mistyped." };
    const idAt = ver === "BZ1" ? 8 : ver === "BZ2" ? 15 : 19;
    if (!allowAnyAccount && parts[idAt] !== fnv(this.dbId(pid))) return { ok: false, error: "That code belongs to a different account." };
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
    if (ver === "BZ2" || ver === "BZ3") {
      const arts = unpackArts(parts[8]);
      const haul = p36(parts[11]), rn = p36(parts[12]);
      if (!arts || !Number.isFinite(haul) || !Number.isFinite(rn)) return { ok: false, error: "Corrupt artifact data." };
      raw.artifacts = arts;
      raw.ms = unpackList(parts[9]).map(Number);
      raw.sets = unpackList(parts[10]);
      raw.bestHaul = haul;
      const r = ART_BY_N.get(rn);
      raw.rarest = r ? r.id : "";
      raw.title = parts[13] === "_" ? "" : parts[13];
      raw.tag = parts[14] === "_" ? "" : parts[14];
    }
    if (ver === "BZ3") {
      const lost = p36(parts[16]), resets = p36(parts[17]);
      if (!Number.isFinite(lost) || !Number.isFinite(resets)) return { ok: false, error: "Corrupt story data." };
      raw.story = { seen: unpackList(parts[15]), lost, resets, titled: +parts[18] ? 1 : 0 };
    }
    this._merge(this.get(pid), raw);
    this.markDirty(pid);
    return { ok: true };
  }

  /**
   * Apply an import onto the live profile (mutated in place so other modules keep their reference).
   * Economy fields (cash, classes, tiers, extracted, escapes) are restored from the code like before.
   * Progression is never reduced: artifacts / milestones / set bonuses are unioned, records take the max.
   * That keeps an old BZ1 code from wiping a newer log, and keeps a set bonus from being claimed twice.
   */
  _merge(live, raw) {
    const clean = sanitize(raw);
    const keep = { ...live, artifacts: live.artifacts.slice(), ms: live.ms.slice(), sets: live.sets.slice(), story: { ...live.story, seen: live.story.seen.slice() } };
    const tutorial = live.tutorial; // not part of any backup code
    Object.assign(live, clean);
    live.tutorial = tutorial;
    live.artifacts = uniq(keep.artifacts.concat(clean.artifacts));
    live.ms = uniq(keep.ms.concat(clean.ms));
    live.sets = uniq(keep.sets.concat(clean.sets));
    live.highestDaySurvived = Math.max(keep.highestDaySurvived, clean.highestDaySurvived);
    live.bestHaul = Math.max(keep.bestHaul, clean.bestHaul);
    live.rarest = rarerId(keep.rarest, clean.rarest);
    // story progress is never reduced: beats are unioned, counters and the title flag take the max (BZ1/BZ2 codes carry none)
    live.story = {
      seen: uniq(keep.story.seen.concat(clean.story.seen)), titled: Math.max(keep.story.titled, clean.story.titled),
      lost: Math.max(keep.story.lost, clean.story.lost), resets: Math.max(keep.story.resets, clean.story.resets),
    };
    live.title = clean.title || keep.title;
    live.tag = clean.tag || keep.tag;
    Object.assign(live, sanitize(live)); // final normalise: derived milestones, valid title/tag, clamps
  }
}
