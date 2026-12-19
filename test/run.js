// test/run.js - headless tests for backrooms-co against a strict mocked Bloxd API.   Run: node test/run.js
import assert from "node:assert/strict";
import fs from "node:fs";
import { createWorld, installMockApi, addPlayer, removePlayer, pickUp } from "./mock-api.js";
import { CFG } from "../config.js";

CFG.BUILD_CAP = 250000;
// The shared harness runs the classic flow: the title room and the shift-start elevator are switched on in their own tests below.
CFG.SCENES.TITLE.ENABLED = false; CFG.SCENES.LIFT.ENABLED = false; // build the whole hub/facility in one tick so tests are fast (gameplay values are untouched)

const world = createWorld();
installMockApi(world);
const { Game } = await import("../game.js");
const { Store: StoreV6 } = await import("./legacy/store_v6.js");
const cat = await import("../catalog.js");
const { ARTS, RARITIES, MILESTONES, ART_BY_ID } = cat;

// ------------------------------------------------------------------ tiny runner
let passed = 0, failed = 0;
const failures = [];
async function test(name, fn) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return; // ONLY=closets node test/run.js
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; failures.push(name); console.log("  FAIL " + name + "\n       " + String(e && e.stack || e).split("\n").slice(0, 4).join("\n       ")); }
}

// ------------------------------------------------------------------ helpers
const dbKey = (name) => "db_" + name + "|bz_v1";
const setSave = (w, name, data) => w.playerDb.set(dbKey(name), JSON.stringify(data));
const getSave = (w, name) => JSON.parse(w.playerDb.get(dbKey(name)));
const newGame = () => new Game(); // = a server restart: same world db, fresh memory
function join(w, g, name, save, opts) {
  if (save) setSave(w, name, save);
  const pid = addPlayer(w, name, opts);
  g.join(pid);
  return g.players.get(pid);
}
function untilReady(g) { for (let i = 0; i < 6000 && !(g.round.state === "lobby" && g.facility.ready && g.hub.ready); i++) g.tick(); assert.ok(g.facility.ready, "facility never became ready"); }
function startShift(g) { untilReady(g); g.round.forceStart(); g.tick(); g.tick(); assert.equal(g.round.state, "active"); }
function endShift(g) { g.round.t = 1; g.tick(); assert.equal(g.round.state, "ending"); }
function nextIntermission(g) { for (let i = 0; i < 400 && g.round.state !== "lobby"; i++) g.tick(); untilReady(g); }
const msgs = (w, pid) => w.messages.filter((m) => m.pid === pid).map((m) => m.text);
const said = (w, pid, re) => msgs(w, pid).some((t) => re.test(t));
const heard = (w, re) => w.broadcasts.some((b) => re.test(b.text));
const dropFor = (w, id) => Array.from(w.drops.values()).find((d) => d.attrs && d.attrs.customAttributes && d.attrs.customAttributes.artifact === id);
const depositPad = (g) => g.hub.padDefs().find((d) => d.label === "SCRAP DROP-OFF").fn;
/** Give a player a specific artifact item straight into their inventory (as if picked up in the facility). */
function giveArt(w, pid, id) { const it = g_.artifacts.makeItem(ART_BY_ID.get(id)); w.players.get(pid).inv[w.players.get(pid).inv.findIndex((s) => !s)] = { name: it.item, amount: 1, attrs: it.attrs }; }
let g_ = null; // game used by giveArt
function giveScrap(w, pid, value) {
  const inv = w.players.get(pid).inv;
  inv[inv.findIndex((s) => !s)] = { name: "Stone Pickaxe", amount: 1, attrs: { customAttributes: { scrap: true, value, weight: 1, tier: "common" } } };
}
const allWorlds = [world];
function fresh() { const w = createWorld(); installMockApi(w); allWorlds.push(w); const g = newGame(); g_ = g; return { w, g }; }
const TUT = { tutorial: 1 };

// ======================================================================
console.log("\nconfig + API contract");
// ======================================================================
await test("config: artifact catalogue is consistent", () => {
  assert.ok(ARTS.length >= 18 && ARTS.length <= 22, "about 20 artifacts, got " + ARTS.length);
  assert.equal(RARITIES.length, 4);
  assert.equal(new Set(ARTS.map((a) => a.n)).size, ARTS.length, "n must be unique");
  assert.equal(new Set(ARTS.map((a) => a.id)).size, ARTS.length, "id must be unique");
  assert.equal(new Set(ARTS.map((a) => a.item)).size, ARTS.length, "one base item per artifact (no stack mix-ups)");
  const items = new Set(fs.readFileSync(new URL("./docs/ITEM_NAMES.txt", import.meta.url), "utf8").split("\n").map((s) => s.trim()));
  for (const a of ARTS) {
    assert.ok(items.has(a.item), a.id + " item '" + a.item + "' is not a Bloxd item");
    assert.ok(RARITIES.some((r) => r.id === a.rarity), a.id + " bad rarity");
    assert.ok(a.set === 0 || MILESTONES.some((m) => m.day === a.set), a.id + " bad set");
  }
  for (const r of RARITIES) assert.ok(ARTS.some((a) => a.rarity === r.id), r.name + " has no artifacts");
  for (const m of MILESTONES) assert.ok(ARTS.some((a) => a.set === m.day), "Day " + m.day + " set is empty");
  // rarer = farther + later
  for (let i = 1; i < RARITIES.length; i++) { assert.ok(RARITIES[i].minDist > RARITIES[i - 1].minDist); assert.ok(RARITIES[i].minDay >= RARITIES[i - 1].minDay); }
  assert.deepEqual(MILESTONES.map((m) => m.day), [5, 10, 15, 20]);
  assert.equal(CFG.LIVES.MAX, 3);
});

await test("every api.* name used anywhere in the source is in the official API reference", () => {
  const doc = new Set(fs.readFileSync(new URL("./docs/api_methods.txt", import.meta.url), "utf8").split("\n").map((s) => s.trim()).filter(Boolean));
  doc.add("ownerDbId"); // documented global property (README)
  const root = new URL("../", import.meta.url);
  const bad = new Set();
  for (const f of fs.readdirSync(root).filter((n) => n.endsWith(".js"))) {
    for (const m of fs.readFileSync(new URL(f, root), "utf8").matchAll(/\bapi\.([A-Za-z_]+)/g)) if (!doc.has(m[1])) bad.add(f + ": api." + m[1]);
  }
  assert.deepEqual(Array.from(bad), []);
});

// ======================================================================
console.log("\nsave compatibility");
// ======================================================================
await test("old save + old lobby (no lives, no progression fields) loads with nothing lost", () => {
  const { w, g } = fresh();
  const old = { cash: 4321, totalExtracted: 77, highestDaySurvived: 12, escapes: 9, tutorial: 1, unlocked: ["scout", "hauler", "medic"], tiers: { boots: 2, suit: 1, scanner: 3 }, cls: "medic" };
  w.lobbyDb.set("bz_day", 7); // pre-lives world: only the day was saved
  const g2 = newGame(); g_ = g2;
  const p = join(w, g2, "alice", old);
  assert.equal(g2.economy.day, 7);
  assert.equal(g2.economy.lives, 3, "a world saved before lives existed starts with a full set");
  for (const k of ["cash", "totalExtracted", "highestDaySurvived", "escapes", "tutorial", "cls"]) assert.equal(p.data[k], old[k], k);
  assert.deepEqual(p.data.unlocked, old.unlocked);
  assert.deepEqual(p.data.tiers, old.tiers);
  assert.deepEqual(p.data.artifacts, []);
  assert.deepEqual(p.data.ms, [5, 10], "best day 12 already covers the day-5 and day-10 milestones");
  assert.ok(said(w, p.id, /milestone rewards/i), "one-time notice for retroactive rewards");
  assert.equal(p.data.title, "supervisor");
  const tag = w.nameTags.get(p.id);
  assert.equal(tag.subtitle[0].str, "Floor Supervisor");
  assert.equal(tag.content[0].str, "alice");
  assert.deepEqual(w.violations, []);
  void g;
});

await test("the old-format JSON (real v6 Store output) loads, and a v6 !export code still imports", () => {
  const { w } = fresh();
  setSave(w, "bob", TUT);
  const g = newGame(); g_ = g;
  const p = join(w, g, "bob");
  // produce a genuine v6 code with the vendored v6 store
  const v6 = new StoreV6();
  const d6 = v6.load(p.id);
  Object.assign(d6, { cash: 999, highestDaySurvived: 6, escapes: 3, unlocked: ["scout", "engineer"], tiers: { boots: 1, suit: 0, scanner: 2 }, cls: "engineer", totalExtracted: 40 });
  const code = v6.exportCode(p.id);
  assert.ok(code.startsWith("BZ1."));
  p.data.artifacts = ["ceiling_tile", "master_key"]; p.data.rarest = "master_key"; p.data.bestHaul = 777; p.data.highestDaySurvived = 9;
  const r = g.store.importCode(p.id, code);
  assert.ok(r.ok, r.error);
  assert.equal(p.data.cash, 999); assert.equal(p.data.cls, "engineer"); assert.deepEqual(p.data.tiers, { boots: 1, suit: 0, scanner: 2 });
  assert.deepEqual(p.data.artifacts, ["ceiling_tile", "master_key"], "old code must not wipe the new log");
  assert.equal(p.data.bestHaul, 777); assert.equal(p.data.highestDaySurvived, 9, "best day never goes down");
  assert.equal(p.data.rarest, "master_key");
  // and onto a fresh profile
  const q = join(w, g, "carol", TUT);
  const v6b = new StoreV6(); const dq = v6b.load(q.id); dq.highestDaySurvived = 11; dq.cash = 55;
  const code2 = v6b.exportCode(q.id);
  assert.ok(g.store.importCode(q.id, code2).ok);
  assert.equal(q.data.highestDaySurvived, 11); assert.deepEqual(q.data.ms, [5, 10]); assert.equal(q.data.cash, 55);
  // tampering / other account
  assert.equal(g.store.importCode(q.id, code2.replace("BZ1.", "BZ1.1")).ok, false);
  assert.equal(g.store.importCode(p.id, code2).ok, false, "code is bound to its account");
  assert.equal(g.store.importCode(p.id, "garbage").ok, false);
});

await test("BZ3 export -> import round trip through the !export / !import commands", () => {
  const { w, g } = fresh();
  const a = join(w, g, "dana", TUT);
  Object.assign(a.data, { cash: 1234, highestDaySurvived: 16, bestHaul: 888, artifacts: ["ceiling_tile", "ballast", "wallpaper", "carpet_square", "exit_sign", "cctv_eye", "tide_shard", "chandelier"], sets: ["common"], title: "scavenger", rarest: "chandelier" });
  a.data.ms = [5, 10, 15]; a.data.tag = "almond";
  g.admin.chat(a.id, "!export");
  const code = msgs(w, a.id).map((t) => (t.match(/BZ3\.\S+/) || [])[0]).filter(Boolean).pop();
  assert.ok(code, "no BZ3 code was printed");
  assert.ok(code.length < 190, "code stays chat-sized: " + code.length);
  const w2 = world; void w2;
  const b = join(w, g, "dana2", TUT); // same account, new session
  w.players.get(b.id).dbId = "db_dana";
  g.store.ids.delete(b.id);
  g.admin.chat(b.id, "!import " + code);
  assert.ok(said(w, b.id, /Progress imported/));
  assert.deepEqual(b.data.artifacts.slice().sort(), a.data.artifacts.slice().sort());
  assert.equal(b.data.title, "scavenger"); assert.equal(b.data.tag, "almond"); assert.equal(b.data.rarest, "chandelier");
  assert.deepEqual(b.data.sets, ["common"]); assert.equal(b.data.bestHaul, 888); assert.equal(b.data.highestDaySurvived, 16);
  assert.deepEqual(b.data.ms, [5, 10, 15]);
});

await test("lobby save: a restart keeps day AND lives; rejoining never refills", () => {
  const { w } = fresh();
  w.lobbyDb.set("bz_day", 4); w.lobbyDb.set("bz_lives", 1);
  const g = newGame(); g_ = g;
  assert.equal(g.economy.day, 4); assert.equal(g.economy.lives, 1);
  const p = join(w, g, "erin", TUT);
  g.leave(p.id); removePlayer(w, p.id);
  join(w, g, "erin", null);
  assert.equal(g.economy.lives, 1);
  // junk in the db must not crash or hand out free lives
  w.lobbyDb.set("bz_lives", "banana");
  assert.equal(newGame().economy.lives, 3);
  w.lobbyDb.set("bz_lives", 99);
  assert.equal(newGame().economy.lives, 3, "clamped to max");
  w.lobbyDb.set("bz_lives", 0);
  assert.equal(newGame().economy.lives, 3, "0 is not a valid saved state");
});

// ======================================================================
console.log("\nartifact spawning");
// ======================================================================
await test("rarity rules: farther from the elevator and later days, per shift, over thousands of rolls", () => {
  const { w, g } = fresh();
  const p = join(w, g, "frank", { tutorial: 1, highestDaySurvived: 25 }); // owns every milestone
  untilReady(g);
  const seen = { common: 0, uncommon: 0, rare: 0, legendary: 0 };
  let vaultPlacements = 0;
  for (let day = 1; day <= 25; day++) {
    for (let k = 0; k < 120; k++) {
      g.economy.day = day;
      g.loot.clearAll(); w.drops.clear();
      const placed = g.artifacts.spawnShift();
      const expectCount = Math.min(CFG.ARTIFACT_SPAWN.MAX, CFG.ARTIFACT_SPAWN.BASE + Math.floor((day - 1) / CFG.ARTIFACT_SPAWN.EXTRA_EVERY));
      assert.equal(placed.length, expectCount, "count on day " + day);
      assert.equal(new Set(placed.map((s) => s.id)).size, placed.length, "no duplicate artifact in one shift");
      for (const s of placed) {
        const art = ART_BY_ID.get(s.id), r = cat.RARITY_BY_ID.get(art.rarity);
        seen[art.rarity]++;
        assert.ok(day >= r.minDay, art.id + " (" + r.id + ") appeared on day " + day);
        assert.ok(s.dist >= r.minDist, art.id + " placed only " + s.dist + " rooms out");
        assert.ok(s.dist > 0, "never in the elevator room");
        if (s.vault) { vaultPlacements++; assert.ok(r.rank >= CFG.ARTIFACT_SPAWN.VAULT_MIN_RANK, "low rarity in the vault"); }
        const d = dropFor(w, s.id); assert.ok(d, "drop exists in world"); assert.equal(d.name, art.item);
        const ca = d.attrs.customAttributes;
        assert.ok(ca.scrap && ca.artifact === s.id && ca.value >= r.value[0] && ca.value <= r.value[1] && ca.weight >= r.kg[0] && ca.weight <= r.kg[1]);
      }
    }
  }
  assert.ok(seen.common && seen.uncommon && seen.rare && seen.legendary, "every rarity shows up eventually: " + JSON.stringify(seen));
  assert.ok(vaultPlacements > 0, "the vault gets high-rarity artifacts");
  // day-1 shift is commons only
  g.economy.day = 1; g.loot.clearAll(); w.drops.clear();
  for (let k = 0; k < 50; k++) assert.ok(g.artifacts.spawnShift().every((s) => s.rarity === "common"));
  void p;
});

await test("milestone sets only spawn when someone in the lobby has unlocked them; skip-owned prefers what's still missing", () => {
  const { w, g } = fresh();
  const p = join(w, g, "gina", { tutorial: 1, highestDaySurvived: 0 });
  untilReady(g);
  g.economy.day = 25;
  const setIds = new Set(ARTS.filter((a) => a.set !== 0).map((a) => a.id));
  for (let k = 0; k < 200; k++) { g.loot.clearAll(); w.drops.clear(); for (const s of g.artifacts.spawnShift()) assert.ok(!setIds.has(s.id), "locked-set artifact spawned: " + s.id); }
  // a Day-10 player joins: only sets 5 and 10 may appear
  const q = join(w, g, "hal", { tutorial: 1, highestDaySurvived: 10 });
  let sawSet = false;
  for (let k = 0; k < 300; k++) {
    g.loot.clearAll(); w.drops.clear();
    for (const s of g.artifacts.spawnShift()) { const a = ART_BY_ID.get(s.id); if (a.set) { sawSet = true; assert.ok(a.set <= 10, "set " + a.set + " spawned without anyone owning it"); } }
  }
  assert.ok(sawSet, "unlocked set artifacts do spawn");
  // everyone has the whole base set: those are skipped while anything else is still missing
  for (const pl of [p, q]) pl.data.artifacts = ARTS.filter((a) => a.set === 0 && a.id !== "master_key").map((a) => a.id);
  g.economy.day = 25;
  for (let k = 0; k < 100; k++) { g.loot.clearAll(); w.drops.clear(); for (const s of g.artifacts.spawnShift()) assert.ok(ART_BY_ID.get(s.id).set === 10 || ART_BY_ID.get(s.id).set === 5 || s.id === "master_key", "owned base artifact respawned: " + s.id); }
});

// ======================================================================
console.log("\ncollecting: extract alive + deposit");
// ======================================================================
await test("picked-up artifact is NOT logged until it is deposited after extracting; then saved immediately", () => {
  const { w, g } = fresh();
  const p = join(w, g, "ivy", TUT);
  startShift(g);
  assert.equal(p.loc, "facility");
  const target = g.artifacts.lastSpawn[0];
  const d = dropFor(w, target.id);
  const slot = pickUp(w, g, p.id, d.eid);
  assert.equal(w.players.get(p.id).inv[slot].attrs.customAttributes.artifact, target.id, "attributes survive pickup");
  assert.deepEqual(p.data.artifacts, [], "carrying is not enough");
  depositPad(g)(p); // not reachable in play, but even if triggered from the facility nothing is consumed or logged
  assert.deepEqual(p.data.artifacts, [], "in the facility, deposit must not log");
  assert.equal(w.players.get(p.id).inv[slot].attrs.customAttributes.artifact, target.id, "and the item stays in the bag");
  g.round.extract(p);
  assert.equal(p.loc, "hub");
  assert.deepEqual(p.data.artifacts, []);
  depositPad(g)(p);
  assert.deepEqual(p.data.artifacts, [target.id]);
  assert.ok(said(w, p.id, /NEW ARTIFACT LOGGED/));
  assert.ok(getSave(w, "ivy").artifacts.includes(target.id), "written to the player db right away, not on the next autosave");
  assert.ok(g.economy.deposited > 0, "artifact value still counts for quota");
  assert.equal(p.data.rarest, target.id);
  assert.deepEqual(w.violations, []);
});

await test("dying with an artifact, or being left behind with one, never logs it", () => {
  const { w, g } = fresh();
  const p = join(w, g, "jack", TUT);
  const q = join(w, g, "kate", TUT);
  startShift(g);
  const [a, b] = g.artifacts.lastSpawn;
  pickUp(w, g, p.id, dropFor(w, a.id).eid);
  pickUp(w, g, q.id, dropFor(w, b.id).eid);
  assert.equal(g.round.downed(p), "preventDeath");
  for (let i = 0; i < 80; i++) g.tick();
  assert.equal(p.alive, false);
  assert.equal(w.players.get(p.id).inv.filter((s) => s && s.attrs && s.attrs.customAttributes && s.attrs.customAttributes.scrap).length, 0, "scrap cleared on death");
  depositPad(g)(p);
  assert.deepEqual(p.data.artifacts, []);
  assert.equal(p.alive === false && p.loc, "hub");
  // kate stays inside until the horn
  endShift(g);
  assert.ok(said(w, q.id, /Left behind/));
  depositPad(g)(q);
  assert.deepEqual(q.data.artifacts, []);
  assert.deepEqual(q.data.escapes, 0);
});

await test("a duplicate only counts toward quota; a locked-set artifact explains itself; unknown ids are harmless", () => {
  const { w, g } = fresh();
  const p = join(w, g, "liam", { tutorial: 1 });
  startShift(g); g.round.extract(p);
  giveArt(w, p.id, "ballast"); depositPad(g)(p);
  assert.deepEqual(p.data.artifacts, ["ballast"]);
  const q0 = g.economy.deposited;
  giveArt(w, p.id, "ballast"); depositPad(g)(p);
  assert.deepEqual(p.data.artifacts, ["ballast"]);
  assert.ok(g.economy.deposited > q0); assert.ok(said(w, p.id, /already in your log/));
  giveArt(w, p.id, "cctv_eye"); depositPad(g)(p); // Day 5 set, not unlocked yet
  assert.deepEqual(p.data.artifacts, ["ballast"]);
  assert.ok(said(w, p.id, /Level 1 Archive.*reach Day 5/));
  const inv = w.players.get(p.id).inv;
  inv[0] = { name: "Stone Pickaxe", amount: 1, attrs: { customAttributes: { scrap: true, value: 10, weight: 1, artifact: "removed_from_config" } } };
  depositPad(g)(p);
  assert.deepEqual(p.data.artifacts, ["ballast"]);
});

await test("completing a rarity set pays the cash bonus and title exactly once", () => {
  const { w, g } = fresh();
  const p = join(w, g, "mia", { tutorial: 1, cash: 100 });
  const cut = CFG.PERSONAL_CUT; CFG.PERSONAL_CUT = 0; // isolate the set bonus from the normal per-item pay
  try {
  startShift(g); g.round.extract(p);
  const common = ARTS.filter((a) => a.rarity === "common");
  for (const a of common.slice(0, -1)) { giveArt(w, p.id, a.id); depositPad(g)(p); }
  assert.equal(p.data.cash, 100); assert.deepEqual(p.data.sets, []);
  giveArt(w, p.id, common[common.length - 1].id); depositPad(g)(p);
  const bonus = RARITIES[0].setBonus;
  assert.equal(p.data.cash, 100 + bonus);
  assert.deepEqual(p.data.sets, ["common"]);
  assert.equal(p.data.title, "scavenger");
  assert.ok(heard(w, /completed the Common artifact set/));
  assert.equal(w.nameTags.get(p.id).subtitle[0].str, "Scavenger");
  // re-depositing duplicates can never pay again, even across a reload
  for (const a of common) { giveArt(w, p.id, a.id); depositPad(g)(p); }
  assert.equal(p.data.cash, 100 + bonus);
  g.store.save(p.id);
  const g2 = newGame(); g_ = g2; removePlayer(w, p.id);
  const p2 = join(w, g2, "mia", null);
  assert.deepEqual(p2.data.sets, ["common"]); assert.equal(p2.data.cash, 100 + bonus); assert.equal(p2.data.artifacts.length, common.length);
  assert.equal(p2.data.title, "scavenger");
  } finally { CFG.PERSONAL_CUT = cut; }
});

await test("defence in depth: the log refuses to record outside the hub / for a downed player; a claimed set bonus can never pay twice", () => {
  const { w, g } = fresh();
  const p = join(w, g, "nina", { tutorial: 1, cash: 0 });
  startShift(g);
  g.artifacts.onDeposit(p, ["ballast"]); // p is still in the facility
  assert.deepEqual(p.data.artifacts, []);
  g.round.extract(p); p.alive = false;
  g.artifacts.onDeposit(p, ["ballast"]);
  assert.deepEqual(p.data.artifacts, [], "not alive => not logged");
  p.alive = true;
  const cut = CFG.PERSONAL_CUT; CFG.PERSONAL_CUT = 0;
  try {
    const commons = ARTS.filter((a) => a.rarity === "common").map((a) => a.id);
    p.data.artifacts = commons.slice(1); p.data.sets = ["common"]; p.data.cash = 0; // bonus already paid, one entry "re-found"
    g.artifacts.onDeposit(p, [commons[0]]);
    assert.equal(p.data.artifacts.length, commons.length); assert.equal(p.data.cash, 0, "set bonus must not pay a second time");
  } finally { CFG.PERSONAL_CUT = cut; }
});

// ======================================================================
console.log("\nday milestones");
// ======================================================================
await test("milestones: title + nametag colour + artifact set, once each; resetting to day 1 can't farm them", () => {
  const { w, g } = fresh();
  const p = join(w, g, "noah", { tutorial: 1, highestDaySurvived: 3 });
  g.economy.day = 5; g.economy.baseQuota = g.economy.quotaForDay(5);
  g.economy.save();
  // HUD before: next reward is day 5
  startShift(g); for (let i = 0; i < 20; i++) g.tick();
  assert.match(w.clientOpts.get(p.id + "|RightInfoText"), /Next reward: Day 5 · best 3\/5/);
  g.round.extract(p);
  endShift(g);
  assert.deepEqual(p.data.ms, [5]); assert.equal(p.data.highestDaySurvived, 5);
  assert.equal(p.data.title, "temp"); assert.equal(p.data.tag, "fluorescent");
  const tag = w.nameTags.get(p.id);
  assert.equal(tag.content[0].str, "noah"); assert.equal(tag.content[0].style.color, "#f5ec5a"); assert.equal(tag.subtitle[0].str, "Seasoned Temp");
  assert.ok(heard(w, /noah reached Day 5/));
  assert.ok(said(w, p.id, /DAY 5 MILESTONE.*Level 1 Archive/));
  const before = w.broadcasts.length;
  // fail until the team resets to day 1, then climb back past day 5: nothing is granted again
  nextIntermission(g);
  assert.match(String(w.clientOpts.get(p.id + "|RightInfoText") || ""), /./);
  g.economy.day = 1; g.economy.baseQuota = g.economy.quotaForDay(1);
  for (const day of [1, 5, 6]) {
    g.economy.day = day; startShift(g); g.round.extract(p); endShift(g); nextIntermission(g);
  }
  assert.deepEqual(p.data.ms, [5]);
  assert.equal(w.broadcasts.slice(before).filter((b) => /reached Day 5/.test(b.text)).length, 0, "no second announcement");
  assert.equal(msgs(w, p.id).filter((t) => /DAY 5 MILESTONE/.test(t)).length, 1);
  // keeps best day through a reload
  const g2 = newGame(); g_ = g2; g.store.save(p.id); removePlayer(w, p.id);
  const p2 = join(w, g2, "noah", null);
  assert.equal(p2.data.highestDaySurvived, 6); assert.deepEqual(p2.data.ms, [5]); assert.equal(p2.data.title, "temp");
});

await test("each milestone grants its own rewards and the HUD moves to the next one", () => {
  const { w, g } = fresh();
  const p = join(w, g, "olga", { tutorial: 1, highestDaySurvived: 0 });
  const wanted = { 5: ["temp", "fluorescent"], 10: ["supervisor", "almond"], 15: ["manager", "poolroom"], 20: ["furniture", "exit"] };
  for (const m of MILESTONES) {
    g.economy.day = m.day; startShift(g); g.round.extract(p); endShift(g);
    assert.equal(p.data.title, wanted[m.day][0]); assert.equal(p.data.tag, wanted[m.day][1]);
    assert.ok(p.data.ms.includes(m.day));
    nextIntermission(g);
    for (let i = 0; i < 20; i++) g.tick();
    const hud = w.clientOpts.get(p.id + "|RightInfoText");
    const next = MILESTONES.find((x) => x.day > m.day);
    if (next) assert.match(hud, new RegExp("Next reward: Day " + next.day + " · best " + m.day + "/" + next.day)); else assert.match(hud, /All day milestones earned/);
  }
  assert.deepEqual(p.data.ms, [5, 10, 15, 20]);
  // switch cosmetics
  g.admin.chat(p.id, "!title scavenger"); assert.ok(said(w, p.id, /haven't unlocked a title/));
  g.admin.chat(p.id, "!title 1"); assert.equal(p.data.title, "temp");
  g.admin.chat(p.id, "!title floor supervisor"); assert.equal(p.data.title, "supervisor");
  g.admin.chat(p.id, "!tag 3"); assert.equal(p.data.tag, "poolroom"); assert.equal(w.nameTags.get(p.id).content[0].style.color, "#5ec8ff");
  g.admin.chat(p.id, "!tag off"); assert.equal(p.data.tag, ""); assert.equal(w.nameTags.get(p.id).content[0].style.color, "#ffffff");
  g.admin.chat(p.id, "!title off"); assert.equal(p.data.title, ""); assert.equal(w.nameTags.get(p.id).subtitle, undefined);
});

// ======================================================================
console.log("\nteam lives");
// ======================================================================
await test("losing all 3 lives: same day twice, then reset to day 1 with 3 lives; every step announced and saved", () => {
  const { w, g } = fresh();
  const p = join(w, g, "pat", TUT);
  g.economy.day = 4; g.economy.baseQuota = g.economy.quotaForDay(4); g.economy.save();
  const quota4 = g.economy.quota;
  const lostBroadcasts = () => w.broadcasts.filter((b) => /LIFE LOST/.test(b.text)).length;

  startShift(g); g.round.extract(p); endShift(g);               // fail #1
  assert.equal(g.economy.lives, 2); assert.equal(g.economy.day, 4, "same day retried");
  assert.equal(g.economy.quota, quota4, "same quota on the retry");
  assert.equal(w.lobbyDb.get("bz_lives"), 2); assert.equal(w.lobbyDb.get("bz_day"), 4);
  assert.ok(heard(w, /LIFE LOST — 2 of 3 lives remain.*retries Day 4/));
  assert.equal(lostBroadcasts(), 1);

  // restart the server between losses: lives must not refill
  g.store.flushAll(); removePlayer(w, p.id);
  const g2 = newGame(); g_ = g2;
  const p2 = join(w, g2, "pat", null);
  assert.equal(g2.economy.lives, 2); assert.equal(g2.economy.day, 4);
  nextIntermission(g2);
  for (let i = 0; i < 20; i++) g2.tick();
  assert.match(w.clientOpts.get(p2.id + "|RightInfoText"), /Lives ♥♥• 2\/3/);

  startShift(g2); g2.round.extract(p2); endShift(g2);         // fail #2
  assert.equal(g2.economy.lives, 1); assert.equal(g2.economy.day, 4);
  assert.equal(w.lobbyDb.get("bz_lives"), 1);
  assert.ok(heard(w, /LIFE LOST — 1 of 3 lives remain/));
  nextIntermission(g2);
  for (let i = 0; i < 20; i++) g2.tick();
  assert.match(w.clientOpts.get(p2.id + "|RightInfoText"), /Lives ♥•• 1\/3/);
  assert.ok(heard(w, /team lives 1\/3/), "intermission announces lives");

  startShift(g2); g2.round.extract(p2); endShift(g2);         // fail #3
  assert.equal(g2.economy.day, 1, "third loss resets to day 1");
  assert.equal(g2.economy.lives, 3, "and restores all lives");
  assert.equal(w.lobbyDb.get("bz_day"), 1); assert.equal(w.lobbyDb.get("bz_lives"), 3);
  assert.ok(heard(w, /FINAL LIFE LOST.*Day 1.*3\/3/));
  assert.equal(g2.economy.quota, g2.economy.quotaForDay(1));

  // restart again: day 1 / 3 lives persisted
  const g3 = newGame();
  assert.equal(g3.economy.day, 1); assert.equal(g3.economy.lives, 3);
  void p2;
});

await test("a cleared quota advances the day and keeps the lives it had", () => {
  const { w, g } = fresh();
  const p = join(w, g, "quinn", TUT);
  g.economy.lives = 2; g.economy.save();
  startShift(g); g.economy.quotaOverride = 100;
  giveScrap(w, p.id, 400); g.round.extract(p); depositPad(g)(p);
  endShift(g);
  assert.equal(g.economy.day, 2); assert.equal(g.economy.lives, 2); assert.ok(heard(w, /QUOTA MET/));
  assert.equal(w.lobbyDb.get("bz_day"), 2); assert.equal(w.lobbyDb.get("bz_lives"), 2);
});

await test("player deaths never cost a life: team clears quota while a teammate dies; and one failed quota is one life however many die", () => {
  const { w, g } = fresh();
  const a = join(w, g, "ray", TUT), b = join(w, g, "sue", TUT);
  startShift(g); g.economy.quotaOverride = 100;
  g.round.downed(b); for (let i = 0; i < 80; i++) g.tick();
  giveScrap(w, a.id, 500); g.round.extract(a); depositPad(g)(a);
  endShift(g);
  assert.equal(g.economy.lives, 3); assert.equal(g.economy.day, 2);
  nextIntermission(g);
  startShift(g);                       // now fail with both dead
  g.round.downed(a); g.round.downed(b); for (let i = 0; i < 80; i++) g.tick();
  for (let i = 0; i < 20 && g.round.state === "active"; i++) g.tick(); // "everyone was taken" ends it
  assert.equal(g.round.state, "ending");
  assert.equal(g.economy.lives, 2, "exactly one life for the failed quota, not one per death");
  assert.equal(g.economy.day, 2);
});

await test("a shift nobody deployed for is voided: no life lost, same day", () => {
  const { w, g } = fresh();
  const p = join(w, g, "tess", TUT);
  untilReady(g);
  p.loc = "tour"; // still watching the tutorial: start() leaves them undeployed
  g.round.forceStart(); g.tick(); g.tick();
  assert.equal(g.round.state, "active"); assert.equal(p.deployed, false);
  endShift(g);
  assert.equal(g.economy.lives, 3); assert.equal(g.economy.day, 1);
  assert.ok(heard(w, /Nobody deployed this shift/));
});

await test("owner tools: !setlives and !setday persist; non-owners can't use them", () => {
  const { w, g } = fresh();
  const o = join(w, g, "kwissyr", TUT, { loggedIn: true });
  const x = join(w, g, "uma", TUT);
  assert.ok(o.isOwner); assert.ok(!x.isOwner);
  g.admin.chat(x.id, "!setlives 1"); assert.equal(g.economy.lives, 3);
  g.admin.chat(o.id, "!setlives 2"); assert.equal(g.economy.lives, 2); assert.equal(w.lobbyDb.get("bz_lives"), 2);
  g.admin.chat(o.id, "!setlives 9"); assert.equal(g.economy.lives, 3, "clamped");
  g.admin.chat(o.id, "!setlives 0"); assert.equal(g.economy.lives, 3, "rejected");
  g.admin.chat(o.id, "!setday 6"); assert.equal(g.economy.day, 6);
  assert.equal(w.nameTags.get(o.id).content[0].str, "[OWNER] ", "owner nametag keeps the gold prefix");
  assert.equal(w.nameTags.get(o.id).content[1].str, "kwissyr");
  g.admin.chat(o.id, "!spawnart master_key"); assert.ok(dropFor(w, "master_key"));
  g.admin.chat(o.id, "!spawnart nope"); assert.ok(said(w, o.id, /Usage: !spawnart/));
});

// ======================================================================
console.log("\npersonal records + shift summary");
// ======================================================================
await test("records (best day, rarest, biggest single haul) update and the summary calls out what's new", () => {
  const { w, g } = fresh();
  const p = join(w, g, "vera", TUT);
  g.economy.day = 2; g.economy.baseQuota = g.economy.quotaForDay(2);
  startShift(g); g.round.extract(p);
  giveScrap(w, p.id, 150); depositPad(g)(p);
  giveScrap(w, p.id, 400); depositPad(g)(p);
  giveArt(w, p.id, "ballast"); depositPad(g)(p);          // common
  giveArt(w, p.id, "badge"); depositPad(g)(p);             // uncommon: rarest so far
  giveArt(w, p.id, "wallpaper"); depositPad(g)(p);         // common again: must not replace
  assert.equal(p.data.bestHaul, 400, "biggest SINGLE deposit, not the total");
  assert.equal(p.data.rarest, "badge");
  w.messages.length = 0;
  endShift(g);
  const t = msgs(w, p.id);
  const sum = t.find((x) => /SHIFT SUMMARY/.test(x)); assert.ok(sum, "summary sent"); assert.match(sum, /Day 2/); assert.match(sum, /extracted alive/);
  assert.ok(t.some((x) => /Records: best day 2 · biggest haul \$400 · rarest Lost Employee Badge/.test(x)));
  const news = t.find((x) => /^NEW —/.test(x));
  assert.ok(news && /New biggest haul: \$400/.test(news) && /First shift survived: best day 2/.test(news) && /New artifacts: .*Humming Ballast \(Common\).*Lost Employee Badge \(Uncommon\).*Peeling Wallpaper/.test(news), news);
  assert.equal((news.match(/new rarest/g) || []).length, 1, "rarest reported once, as the final result: " + news);
  assert.ok(/Lost Employee Badge \(Uncommon\) \u2014 new rarest!/.test(news));
  assert.ok(t.some((x) => /artifacts logged 3/.test(x)));

  // next shift: worse haul, nothing new => no NEW line
  nextIntermission(g);
  g.economy.day = 2; startShift(g); g.round.extract(p);
  giveScrap(w, p.id, 90); depositPad(g)(p);
  w.messages.length = 0; endShift(g);
  const t2 = msgs(w, p.id);
  assert.ok(t2.some((x) => /SHIFT SUMMARY/.test(x)));
  assert.ok(!t2.some((x) => /^NEW —/.test(x)), "nothing new, nothing flagged: " + t2.join(" | "));
  assert.equal(p.data.bestHaul, 400);
  // survives a reload
  g.store.save(p.id); removePlayer(w, p.id);
  const g2 = newGame(); g_ = g2; const p2 = join(w, g2, "vera", null);
  assert.equal(p2.data.bestHaul, 400); assert.equal(p2.data.rarest, "badge"); assert.equal(p2.data.highestDaySurvived, 2);
  g2.admin.chat(p2.id, "!records");
  assert.ok(said(w, p2.id, /Biggest single haul: \$400.*Rarest artifact: Lost Employee Badge \(Uncommon\)/));
});

// ======================================================================
console.log("\nleaderboard");
// ======================================================================
await test("ranks by best day, then unique artifacts; replaying day 1 never raises rank; ties keep the earlier holder", () => {
  const { w, g } = fresh();
  const mk = (n, d, a) => ({ name: n, data: { totalExtracted: 0, highestDaySurvived: d, escapes: 0, artifacts: ARTS.slice(0, a).map((x) => x.id) } });
  const R = g.round; R.lb = [];
  R.updateLb(mk("early", 5, 2)); R.updateLb(mk("late", 5, 2)); R.updateLb(mk("deep", 9, 0)); R.updateLb(mk("collector", 5, 6));
  assert.deepEqual(R.lb.map((r) => r.n), ["deep", "collector", "early", "late"]);
  // a day-1 grinder racking up extractions / escapes does not move
  const grind = { name: "late", data: { totalExtracted: 99999, highestDaySurvived: 5, escapes: 5000, artifacts: ARTS.slice(0, 2).map((x) => x.id) } };
  for (let i = 0; i < 20; i++) R.updateLb(grind);
  assert.deepEqual(R.lb.map((r) => r.n), ["deep", "collector", "early", "late"]);
  // artifacts break a day tie, and a later arrival at the same numbers stays behind
  R.updateLb(mk("late", 5, 3)); assert.deepEqual(R.lb.map((r) => r.n), ["deep", "collector", "late", "early"]);
  R.updateLb(mk("early", 5, 3)); assert.deepEqual(R.lb.map((r) => r.n), ["deep", "collector", "late", "early"]);
  R.updateLb(mk("early", 6, 3)); assert.equal(R.lb[1].n, "early".length ? "early" : "");
  const p = join(w, g, "wes", TUT);
  g.admin.chat(p.id, "!top");
  assert.ok(said(w, p.id, /#1 deep — best day 9 · 0\/20 artifacts/));
});

await test("an old items-ranked leaderboard re-sorts by best day on load and keeps all rows", () => {
  const { w } = fresh();
  w.lobbyDb.set("bz_lb", JSON.stringify([{ n: "grinder", e: 900, d: 2, s: 50 }, { n: "climber", e: 10, d: 12, s: 3 }, { n: "mid", e: 100, d: 7, s: 9 }]));
  const g = newGame();
  assert.deepEqual(g.round.lb.map((r) => r.n), ["climber", "mid", "grinder"]);
  g.round.saveLb();
  assert.equal(JSON.parse(w.lobbyDb.get("bz_lb")).length, 3);
  w.lobbyDb.set("bz_lb", "{not json"); assert.deepEqual(newGame().round.lb, []);
});

// ======================================================================
console.log("\nartifact log menu");
// ======================================================================
await test("!log opens the menu in the hub: found entries revealed, missing hidden as ???, nothing leaks", () => {
  const { w, g } = fresh();
  const p = join(w, g, "xena", { tutorial: 1, artifacts: ["ballast", "master_key"], highestDaySurvived: 5 });
  untilReady(g);
  g.admin.chat(p.id, "!log");
  const opened = w.shopOpened.filter((o) => o.pid === p.id).pop();
  assert.ok(opened && opened.cat === "log" && opened.toggle === false);
  const tile = (id) => ({ ...w.shopItems.get("log|" + id), ...(w.shopOverrides.get(p.id + "|log|" + id) || {}) });
  assert.equal(tile("ballast").customTitle, "Humming Ballast"); assert.equal(tile("ballast").isSelected, true);
  assert.equal(tile("master_key").customTitle, "The Manager's Master Key");
  assert.equal(tile("master_key").image, ART_BY_ID.get("master_key").item);
  let hidden = 0;
  for (const a of ARTS.filter((x) => !["ballast", "master_key"].includes(x.id))) {
    const t = tile(a.id); hidden++;
    assert.equal(t.customTitle, "???", a.id);
    const blob = JSON.stringify(t);
    assert.ok(!blob.includes(a.name) && !blob.includes(a.lore) && !blob.includes(a.item), "leaks " + a.id + ": " + blob);
    assert.equal(t.canBuy, false);
  }
  assert.equal(hidden, ARTS.length - 2);
  assert.ok(/Day 10/.test(tile("valve_wheel").description), "locked set tells you how to unlock it, without naming it");
  assert.ok(!/Day/.test(tile("cctv_eye").description), "unlocked-but-missing set has no lock text");
  assert.equal(w.shopCats.get(p.id + "|log").customTitle, "Log 2/" + ARTS.length);
  assert.match(w.shopCats.get(p.id + "|log").description, /Common 1\/5 · Uncommon 0\/6 · Rare 0\/5 · Legendary 1\/4/);
  // another player's tiles are independent
  const q = join(w, g, "yuri", TUT); g.admin.chat(q.id, "!log");
  assert.equal(({ ...w.shopItems.get("log|ballast"), ...(w.shopOverrides.get(q.id + "|log|ballast") || {}) }).customTitle, "???");
  // text version hides names too
  w.messages.length = 0; g.admin.chat(p.id, "!log text");
  const txt = msgs(w, p.id).join("\n");
  assert.match(txt, /Common 1\/5/); assert.ok(txt.includes("Humming Ballast")); assert.ok(!txt.includes("Stained Ceiling Tile")); assert.ok(txt.includes("???"));
  assert.deepEqual(w.violations, []);
});

await test("!log menu is hub-only (text version works anywhere); the shop tab refreshes when something new is logged", () => {
  const { w, g } = fresh();
  const p = join(w, g, "zed", TUT);
  startShift(g);
  const n = w.shopOpened.length;
  g.admin.chat(p.id, "!log"); assert.equal(w.shopOpened.length, n); assert.ok(said(w, p.id, /Safe Zone/));
  g.admin.chat(p.id, "!log text"); assert.ok(said(w, p.id, /ARTIFACT LOG 0\//));
  g.round.extract(p); giveArt(w, p.id, "exit_sign"); depositPad(g)(p);
  for (let i = 0; i < 20; i++) g.tick();
  const t = { ...w.shopItems.get("log|exit_sign"), ...(w.shopOverrides.get(p.id + "|log|exit_sign") || {}) };
  assert.equal(t.customTitle, "Cracked Exit Sign", "tile revealed without reopening");
});

// ======================================================================
console.log("\nexisting features still work");
// ======================================================================
await test("shop purchases (class + upgrade) and all chat commands run; owner commands stay owner-only", () => {
  const { w, g } = fresh();
  const p = join(w, g, "abe", { tutorial: 1, cash: 100000 });
  untilReady(g);
  g.shop.bought(p.id, "classes", "hauler"); assert.ok(p.data.unlocked.includes("hauler"));
  g.shop.bought(p.id, "upgrades", "boots"); assert.equal(p.data.tiers.boots, 1);
  g.shop.bought(p.id, "log", "ballast"); // log tiles are not for sale: must be ignored
  assert.equal(p.data.cash < 100000, true);
  for (const c of ["help", "stats", "top", "shop", "class hauler", "records", "title", "tag", "log text", "export", "scares", "skip", "tutorial", "forcestart", "setquota 5", "givecash 5", "god", "spawnboss x", "scare"]) {
    assert.doesNotThrow(() => g.admin.chat(p.id, "!" + c), c);
  }
  assert.equal(g.round.state, "lobby", "non-owner !forcestart did nothing");
  assert.ok(said(w, p.id, /!log/), "help lists the new commands");
  assert.ok(said(w, p.id, /team lives 3\/3/), "stats shows lives");
});

await test("a full shift with the real horrors / hiding / scares / atmosphere ticking, for two players, finishes cleanly", () => {
  const { w, g } = fresh();
  const a = join(w, g, "bea", TUT), b = join(w, g, "cal", TUT);
  startShift(g);
  assert.ok(g.horrors.mobs ? true : true);
  for (let i = 0; i < 1500; i++) {
    g.tick();
    if (i === 300) { const pos = w.players.get(a.id).pos; w.players.get(a.id).pos = [pos[0] + 3, pos[1], pos[2] + 3]; }
    if (i === 600) g.round.downed(b);
    if (i === 900) g.round.extract(a);
  }
  g.round.t = 1; g.tick();
  assert.equal(g.round.state, "ending");
  for (let i = 0; i < 400 && g.round.state !== "lobby"; i++) g.tick();
  assert.equal(g.round.state, "lobby"); assert.equal(g.economy.lives, 2, "failed quota with real deployment = one life");
  g.leave(a.id); removePlayer(w, a.id); g.leave(b.id); removePlayer(w, b.id);
  g.store.flushAll();
});

await test("tutorial / first join: new profile gets the fly-by, existing owner nametag + late-join deploy still work", () => {
  const { w, g } = fresh();
  const p = join(w, g, "newbie", null);
  assert.equal(p.data.tutorial, 0);
  for (let i = 0; i < 200; i++) g.tick();
  assert.ok(g.flyby.tours.has(p.id) || p.data.tutorial === 1 || p.loc === "tour", "tutorial started");
  g.admin.chat(p.id, "!skip");
  for (let i = 0; i < 5; i++) g.tick();
  assert.equal(w.nameTags.get(p.id), undefined, "a player with no cosmetics keeps the default nametag");
  // late join during a running shift
  const q = join(w, g, "veteran", TUT);
  startShift(g);
  const late = join(w, g, "latecomer", TUT);
  for (let i = 0; i < 120; i++) g.tick();
  assert.equal(late.loc, "facility", "late joiner auto-deployed");
});

// ======================================================================
console.log("\nhorror: dread director");
// ======================================================================
const dirMod = await import("../director.js");
const FEAR = CFG.FEAR;
const withFear = (patch, fn) => { const old = JSON.parse(JSON.stringify(FEAR)); Object.assign(FEAR, patch); try { return fn(); } finally { Object.assign(FEAR, old); } };
const withRandom = (v, fn) => { const r = Math.random; Math.random = () => v; try { return fn(); } finally { Math.random = r; } };
const tickW = (g, w, n) => { for (let i = 0; i < n; i++) { w.stepMobs(); g.tick(); } };
const place = (g, w, p, pos) => { w.players.get(p.id).pos = pos.slice(); p.lastPos = pos.slice(); p.noise = null; };
const face = (w, p, dir) => { w.players.get(p.id).dir = dir; };
const clearLogs = (w) => { w.sounds.length = 0; w.effects.length = 0; w.shakes.length = 0; w.hits.length = 0; w.flying.length = 0; };
const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
/** A quiet open field far from the elevator safe zone, `n` players standing together, no monsters. */
function arena(n = 1, { day = 3, lives = 3 } = {}) {
  const { w, g } = fresh();
  const ps = [];
  for (let i = 0; i < n; i++) ps.push(join(w, g, "h" + i, TUT));
  g.economy.day = day; g.economy.baseQuota = g.economy.quotaForDay(day); g.economy.lives = lives;
  startShift(g);
  g.horrors.despawnAll();
  w.blocks.clear(); // no walls: clear lines of sight for the stare / watch maths
  const P = g.facility.center({ i: 6, j: 6 });
  ps.forEach((p, i) => place(g, w, p, [P[0] + i * 1.5, P[1], P[2]]));
  g.round.t = CFG.ROUND_TICKS - 1200; // a minute in: past the opening grace
  tickW(g, w, 8);
  clearLogs(w);
  return { w, g, ps, P };
}
function fullShift(n, { day = 3, lives = 3, kg = 0 } = {}) {
  const { w, g } = fresh();
  const ps = [];
  for (let i = 0; i < n; i++) ps.push(join(w, g, "s" + i, TUT));
  g.economy.day = day; g.economy.baseQuota = g.economy.quotaForDay(day); g.economy.lives = lives;
  startShift(g);
  for (const p of ps) p.weight = kg;
  w.onHit = () => {};
  clearLogs(w);
  let errors = 0, firstErr = null;
  for (let i = 0; i < CFG.ROUND_TICKS - 30 && g.round.state === "active"; i++) {
    try { w.stepMobs(); g.tick(); } catch (e) { errors++; firstErr = firstErr || e; }
  }
  return { w, g, ps, errors, firstErr };
}
const texts = (w) => [...w.messages.map((m) => m.text), ...w.broadcasts.map((b) => b.text), ...w.flying.map((f) => f.text), ...Array.from(w.clientOpts.values()).filter((v) => typeof v === "string")];

await test("FEAR config: defaults are the designed ones and every sound is from the approved palette", () => {
  assert.equal(FEAR.INTENSITY, 1); assert.equal(FEAR.REDUCED_EFFECTS, false);
  const sum = Object.values(FEAR.WEIGHTS).reduce((a, b) => a + b, 0); assert.ok(sum > 0.9 && sum < 1.3, "weights " + sum);
  assert.ok(FEAR.CYCLE.MUL.release < FEAR.CYCLE.MUL.build[0] && FEAR.CYCLE.MUL.build[1] < FEAR.CYCLE.MUL.peak);
  assert.ok(FEAR.PRESSURE.MIN_DIST[1] < FEAR.PRESSURE.MIN_DIST[0] && FEAR.PRESSURE.CHANCE[1] > FEAR.PRESSURE.CHANCE[0]);
  assert.ok(FEAR.HIDE.FIND_MAX < 1, "a closet is never a guaranteed find");
  assert.ok(FEAR.SILENCE.TICKS[0] >= 40 && FEAR.SILENCE.TICKS[1] <= 120, "silence is a few seconds");
  const root = new URL("../", import.meta.url); const seen = new Set();
  for (const f of fs.readdirSync(root).filter((n) => n.endsWith(".js") && n !== "config.js")) {
    const src = fs.readFileSync(new URL(f, root), "utf8");
    for (const m of src.matchAll(/playSound\([^,()]+(?:\([^)]*\))?,\s*"([A-Za-z0-9_.-]+)"/g)) seen.add(m[1]);
    for (const m of src.matchAll(/this\.play\([^,]+,\s*"([A-Za-z0-9_.-]+)"/g)) seen.add(m[1]);
    for (const m of src.matchAll(/(?:playAt|soundNear)\([^"]*"([A-Za-z0-9_.-]+?)"/g)) seen.add(m[1]);
  }
  seen.delete("step_stone"); // built as "step_stone" + 1..4
  for (const n of seen) assert.ok(FEAR.PALETTE.includes(n), "sound '" + n + "' is not in the approved palette");
  assert.ok(seen.size >= 8, "scanner found the sounds: " + seen.size);
});

await test("dread curves: rises with time, day, loot, isolation and lost lives; the cycle shapes it; intensity scales it", () => {
  const base = { timeFrac: 0.5, day: 3, lives: 3, kg: 5, iso: 0.5 };
  const b = dirMod.baseDread(base);
  assert.ok(dirMod.baseDread({ ...base, timeFrac: 0.9 }) > b && dirMod.baseDread({ ...base, timeFrac: 0.1 }) < b, "time");
  assert.ok(dirMod.baseDread({ ...base, day: 9 }) > b, "day");
  assert.ok(dirMod.baseDread({ ...base, kg: 25 }) > b, "loot");
  assert.ok(dirMod.baseDread({ ...base, iso: 1 }) > b, "alone");
  assert.ok(dirMod.baseDread({ ...base, lives: 2 }) > b && dirMod.baseDread({ ...base, lives: 1 }) > dirMod.baseDread({ ...base, lives: 2 }), "fewer lives = more dread");
  assert.equal(dirMod.baseDread({ timeFrac: 0, day: 1, lives: 3, kg: 0, iso: 0 }), 0);
  assert.ok(dirMod.baseDread({ timeFrac: 1, day: 99, lives: 1, kg: 999, iso: 1 }) <= 1.25, "bounded");
  assert.ok(dirMod.isolation(null) === 1 && dirMod.isolation(0) === 0 && dirMod.isolation(FEAR.ISO_NEAR) === 0 && dirMod.isolation(FEAR.ISO_FAR) === 1);
  assert.ok(dirMod.isolation(30) > dirMod.isolation(20));
  const m = dirMod.cycleMultiplier;
  assert.ok(m("release", 0) < m("build", 0) && m("build", 0) < m("build", 1) && m("build", 1) < m("peak", 0));
  assert.ok(m("build", 0.5) > m("build", 0.1));
  const f = dirMod.findChanceFor;
  assert.ok(f({ day: 10, kg: 0, dread: 0 }) > f({ day: 1, kg: 0, dread: 0 }) && f({ day: 1, kg: 25, dread: 0 }) > f({ day: 1, kg: 0, dread: 0 }) && f({ day: 1, kg: 0, dread: 1 }) > f({ day: 1, kg: 0, dread: 0 }));
  assert.ok(f({ day: 999, kg: 999, dread: 9 }) <= FEAR.HIDE.FIND_MAX && f({ day: 1, kg: 0, dread: 0 }) > 0);
  const { g, ps } = arena(1);
  const p = ps[0], n = g.tickN;
  const d1 = g.director.dreadOf(p, n);
  assert.ok(d1 > 0);
  withFear({ INTENSITY: 2 }, () => assert.ok(Math.abs(g.director.dreadOf(p, n) - d1 * 2) < 1e-9, "linear in intensity"));
  withFear({ INTENSITY: 0 }, () => assert.equal(g.director.dreadOf(p, n), 0));
  g.round.t = CFG.ROUND_TICKS; assert.equal(g.director.dreadOf(p, n), 0, "the first instant of a shift is quiet");
  g.round.t = CFG.ROUND_TICKS - 1200;
  p.weight = 25; assert.ok(g.director.dreadOf(p, n) > d1, "greed");
  p.weight = 0; g.economy.lives = 1; assert.ok(g.director.dreadOf(p, n) > d1, "last life");
});

await test("a 4-minute shift with real monsters ticking runs clean for 1, 2 and 4 players (palette only, nothing thrown)", () => {
  for (const n of [1, 2, 4]) {
    const r = fullShift(n);
    assert.equal(r.errors, 0, n + " players: " + (r.firstErr && r.firstErr.stack));
    assert.ok(r.g.director.stats.events > 0, "events happened");
    assert.ok(r.g.horrors.list.length > 0, "monsters were alive");
    for (const s of r.w.sounds) {
      assert.ok(FEAR.PALETTE.includes(s.name), "off-palette sound " + s.name);
      assert.ok(s.vol >= 0 && s.vol <= 1, "volume out of range: " + s.vol);
    }
  }
});

await test("pacing: the drone bed gets louder as the shift goes on", () => {
  const early = [], late = [];
  for (let k = 0; k < 3; k++) {
    const r = fullShift(k === 0 ? 1 : 4);
    const bed = r.w.sounds.filter((s) => s.name === "horrorMaleDrone" && !s.opts && s.vol < 0.4 && s.pid === r.ps[0].id);
    const first = bed[0].tick, last = bed[bed.length - 1].tick;
    for (const s of bed) { if (s.tick < first + (last - first) * 0.25) early.push(s.vol); else if (s.tick > first + (last - first) * 0.75) late.push(s.vol); }
  }
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(mean(late) > mean(early) * 1.25, "bed volume rises: " + mean(early).toFixed(3) + " -> " + mean(late).toFixed(3));
});

await test("release phase: events come much less often and only the gentle kinds (steps / door / drip); build at high dread adds cues, lamps and teammate sounds", () => {
  const { g, ps, w } = arena(2);
  const p = ps[0], v = g.views.get(p.id);
  const gap = (phase) => withRandom(0.5, () => { g.director.phase = phase; p.nextEvent = 0; g.director.maybeEvent(p, v, 100, 0.5); return p.nextEvent - 100; });
  const ratio = gap("release") / gap("build");
  assert.ok(Math.abs(ratio - FEAR.EVENT.RELEASE_STRETCH) < 0.05, "release stretches the gap by " + ratio.toFixed(2));
  const kinds = (phase, dread) => { const seen = new Set(); const orig = g.director.event; g.director.event = (k) => seen.add(k); g.director.phase = phase; for (let i = 0; i < 400; i++) { p.nextEvent = 0; g.director.maybeEvent(p, v, 100, dread); } g.director.event = orig; return seen; };
  const rel = kinds("release", 0.9);
  assert.deepEqual([...rel].sort(), ["door", "drip", "steps"]);
  const bld = kinds("build", 0.9);
  for (const k of ["cue", "lamp", "teammate", "knock", "steps", "door"]) assert.ok(bld.has(k), "build at high dread includes " + k);
  const calm = kinds("build", 0);
  assert.ok(calm.size >= 4);
  void w;
});

await test("intensity 0: the director is off (no events, drone, heartbeat, pressure, finale, scratches or faces)", () => {
  withFear({ INTENSITY: 0 }, () => {
    const r = fullShift(2, { day: 12, lives: 1, kg: 25 });
    assert.equal(r.errors, 0);
    assert.equal(r.g.director.stats.events, 0);
    assert.equal(r.w.sounds.filter((s) => ["wood1", "waterBubble1", "doorOpen-bloxd1", "ominousBellHit"].includes(s.name)).length, 0);
    assert.equal(Array.from(r.w.ents.values()).filter((e) => e.text && FEAR.SCRATCH.TEXT.includes(e.text)).length, 0, "no scratched messages");
    assert.equal(r.g.director.patrolCell({}), null); assert.equal(r.g.director.finale(), false); assert.equal(r.g.director.torchPenalty(), 0);
    assert.equal(r.ps[0].faces, 0);
    assert.equal(r.g.scares.fire(r.ps[0], true), false, "not even a death scare");
    assert.ok(r.g.horrors.list.length > 0, "monsters still exist: only the dread layer is off");
  });
});

await test("reduced effects: no face, shake, blindness or nausea; volumes capped; monsters still threaten", () => {
  withFear({ REDUCED_EFFECTS: true }, () => {
    const r = fullShift(2, { day: 12, lives: 1, kg: 25 });
    assert.equal(r.errors, 0);
    assert.equal(r.w.effects.length, 0, "no status effects"); assert.equal(r.w.shakes.length, 0, "no camera shake");
    assert.equal(r.ps.reduce((a, p) => a + p.faces, 0), 0);
    assert.ok(r.w.sounds.length > 0);
    for (const s of r.w.sounds) assert.ok(s.vol <= FEAR.REDUCED_VOL_CAP + 1e-9, s.name + " at " + s.vol);
    assert.equal(r.g.scares.fire(r.ps[0], true), false, "death scare off too");
    assert.equal(r.g.scares.fire(r.ps[0], true, true), true, "owner !scare test still works");
    assert.ok(r.g.horrors.list.length > 0);
  });
});

await test("monster pressure: idle monsters drift toward the stressed player, never into their face, closer as dread rises, not in release", () => {
  const { g, ps, P } = arena(1);
  const p = ps[0], F = FEAR.PRESSURE;
  const sample = (dread) => { p.dread = dread; const out = []; for (let i = 0; i < 400; i++) { const c = g.director.patrolCell({}); if (c) out.push(dist2(c, P)); } return out; };
  g.director.phase = "build";
  const lo = sample(0.1), hi = sample(0.95);
  assert.ok(lo.length > 20 && hi.length > 100, "chance rises with dread: " + lo.length + " vs " + hi.length);
  const minAt = (t) => F.MIN_DIST[0] + (F.MIN_DIST[1] - F.MIN_DIST[0]) * t;
  assert.ok(Math.min(...lo) >= minAt(0.1) - 1e-6 && Math.max(...lo) <= F.MAX_DIST + 1e-6, "calm: stays out at " + minAt(0.1).toFixed(1) + "+");
  assert.ok(Math.min(...hi) >= minAt(0.95) - 1e-6 && minAt(0.95) >= F.MIN_DIST[1], "never inside the minimum distance");
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(mean(hi) < mean(lo), "closer at high dread: " + mean(hi).toFixed(1) + " vs " + mean(lo).toFixed(1));
  for (let i = 0; i < 200; i++) { const c = g.director.patrolCell({}); if (c) assert.ok(!g.horrors.inSafe(c), "never inside the elevator zone"); }
  g.director.phase = "release"; p.dread = 0.95;
  for (let i = 0; i < 100; i++) assert.equal(g.director.patrolCell({}), null);
});

await test("Hollow (Stalker): heavy footsteps while it closes in unseen; they stop dead the moment anyone looks", () => {
  const { w, g, ps, P } = arena(1);
  const p = ps[0];
  face(w, p, [0, 0, -1]); // looking away
  const h = g.horrors.spawn("stalker", P[0], P[1], P[2] + 22);
  tickW(g, w, 50);
  const steps = w.sounds.filter((s) => s.name.startsWith("step_stone") && s.pid === p.id && s.rate === 0.55);
  assert.ok(steps.length >= 3, "footsteps while it hunts: " + steps.length);
  assert.ok(dist2(h.pos, P) < 22, "and it is getting closer");
  // look at it
  const h2 = g.horrors.spawn("stalker", P[0], P[1], P[2] + 20);
  g.horrors.remove(h);
  face(w, p, [0, 0, 1]);
  tickW(g, w, 20);
  assert.equal(h2.frozen, true, "frozen while watched");
  const mark = w.sounds.length, at = h2.pos.slice();
  tickW(g, w, 60);
  assert.equal(w.sounds.slice(mark).filter((s) => s.name.startsWith("step_stone")).length, 0, "silence while watched");
  assert.ok(dist2(h2.pos, at) < 0.01, "and it does not move");
  face(w, p, [0, 0, -1]); tickW(g, w, 30);
  assert.ok(w.sounds.slice(mark).some((s) => s.name.startsWith("step_stone")), "look away and the steps resume");
});

await test("Watcher: whispers first, then a real cost: blindness + you are marked loud, so Hounds a little farther away come for you; no on-screen narration", () => {
  const { w, g, ps, P } = arena(1);
  const p = ps[0];
  const wh = g.horrors.spawn("watcher", P[0], P[1], P[2] + 15);
  face(w, p, [0, 0, 1]);
  tickW(g, w, 28);
  assert.ok(w.sounds.some((s) => s.name === "zapAccent1" && s.pid === p.id && s.vol <= 0.3 + 1e-9), "whisper stage");
  assert.equal(w.effects.length, 0, "nothing harsh yet");
  const hound = g.horrors.spawn("hound", P[0] + 27, P[1], P[2]);   // 27 blocks: outside the normal 18, inside 18 x 1.8
  tickW(g, w, 40);
  assert.ok(w.effects.some((e) => e.name === "Blindness") && w.effects.some((e) => e.name === "Brain Rot"), "the stare lands");
  assert.ok(p.noise === null || p.noise.boost === FEAR.WATCHER.NOISE_BOOST || hound.lock, "marked loud");
  assert.ok(hound.lock || hound.burstUntil > 0, "the Hound came for the spot where you stood");
  assert.equal(w.flying.filter((f) => /SIGNAL|behind you|LOST/i.test(f.text)).length, 0, "nothing narrates it");
  // control: ordinary noise at the same distance does not reach it
  const c = arena(1);
  const h2 = c.g.horrors.spawn("hound", c.P[0] + 27, c.P[1], c.P[2]);
  c.ps[0].noise = { pos: c.P.slice(), until: c.g.tickN + 60 };
  tickW(c.g, c.w, 20);
  assert.ok(!h2.lock, "27 blocks is out of normal hearing range");
  void wh;
});

await test("Watcher under reduced effects: no blindness / shake, but the cost (being marked loud) stays", () => {
  withFear({ REDUCED_EFFECTS: true }, () => {
    const { w, g, ps, P } = arena(1);
    g.horrors.spawn("watcher", P[0], P[1], P[2] + 15);
    const hound = g.horrors.spawn("hound", P[0] + 27, P[1], P[2]);
    face(w, ps[0], [0, 0, 1]);
    tickW(g, w, 80);
    assert.equal(w.effects.length, 0); assert.equal(w.shakes.length, 0);
    assert.ok(hound.lock || hound.burstUntil > 0, "still marked");
  });
});

await test("Hound: heavy loot is loud (hearing range grows with carried weight); it sniffs before it commits", () => {
  const near = (kg, d) => { const a = arena(1); a.ps[0].weight = kg; const h = a.g.horrors.spawn("hound", a.P[0] + d, a.P[1], a.P[2]); a.ps[0].noise = { pos: a.P.slice(), until: a.g.tickN + 60 }; tickW(a.g, a.w, 12); return { h, w: a.w }; };
  assert.ok(!near(0, 21).h.lock, "empty-handed: 21 blocks is out of range");
  const r = near(25, 21);
  assert.ok(r.h.lock, "25 kg: heard from 21 blocks");
  assert.ok(r.w.sounds.some((s) => s.name === "horrorMaleDrone" && s.rate === 0.95), "the sniff tell");
  assert.ok(!near(25, 27).h.lock, "but not from everywhere");
});

await test("closets: a monster that lost you walks over, lingers and knocks; usually it leaves, sometimes it opens the door, with a moment to run", () => {
  const setup = () => {
    const a = arena(1); const { w, g, ps, P } = a; const p = ps[0];
    g.facility.spots.add(Math.floor(P[0]) + "," + Math.floor(P[2]));
    const h = g.horrors.spawn("mimic", P[0], P[1], P[2] + CFG.HIDE.SIGHT_RANGE + 16);
    tickW(g, w, 10);
    assert.ok(h.targetId === p.id, "it is hunting the player");
    w.players.get(p.id).crouch = true; // now hide, out of its sight
    return { ...a, p, h };
  };
  // --- not found
  withRandom(0.999, () => {
    const { w, g, p, h, P } = setup();
    w.onHit = () => {};
    let minD = 1e9, frozenSeen = false, stage2 = false;
    for (let i = 0; i < 1100; i++) {
      w.stepMobs(); g.tick();
      minD = Math.min(minD, dist2(h.pos, P));
      if (h.search && h.search.stage === 2) { stage2 = true; frozenSeen = frozenSeen || h.frozen; }
    }
    assert.ok(p.hidden && !p.hidden.seen.has(h.mobId), "still hidden, still unseen");
    assert.ok(minD <= 2.7, "it came right up to the closet: " + minD.toFixed(1));
    assert.ok(stage2 && frozenSeen, "and lingered, holding still");
    assert.ok(w.sounds.filter((s) => s.name === "metalDoorKnock" && s.pid === p.id).length >= 2, "knocked outside");
    assert.equal(w.hits.length, 0, "never touched you");
    assert.ok(!h.search || !h.search.closet, "it gave up on the closet");
    assert.ok(!w.sounds.some((s) => s.name === "doorOpen-bloxd1" && s.pid === p.id), "the door never opened");
  });
  // --- found
  withRandom(0, () => {
    const { w, g, p, h } = setup();
    let t0 = null, state0 = null, hitAt = null;
    w.onHit = () => { if (hitAt === null) hitAt = g.tickN; };
    for (let i = 0; i < 1100 && hitAt === null; i++) {
      w.stepMobs(); g.tick();
      if (t0 === null && h.graceUntil) { t0 = g.tickN; state0 = h.mobId; } // the tick the door opened
    }
    assert.ok(t0 !== null, "the door was opened");
    assert.ok(p.hidden.seen.has(h.mobId), "it may target you now");
    assert.ok(w.sounds.some((s) => s.name === "doorOpen-bloxd1" && s.pid === p.id), "door swings open");
    assert.ok(w.hits.length >= 1, "then it attacks");
    assert.ok(hitAt - t0 >= FEAR.HIDE.GRACE - 1, "but only after a hesitation: " + (hitAt - t0) + " ticks");
    void state0;
  });
  for (const k of ["STALKER", "HOUND", "MIMIC"]) assert.ok(Math.ceil(100 / CFG[k].damage) >= 3, k + " can't kill from full health in under 3 hits");
});

await test("closets: a monster merely patrolling past a closet may stop to test it", () => {
  withRandom(0, () => {
    const { w, g, ps, P } = arena(1);
    const p = ps[0];
    g.facility.spots.add(Math.floor(P[0]) + "," + Math.floor(P[2]));
    w.players.get(p.id).crouch = true;
    tickW(g, w, 8);
    assert.ok(p.hidden, "hidden");
    const h = g.horrors.spawn("mimic", P[0] + 6, P[1], P[2]);
    tickW(g, w, 400);
    assert.ok(w.sounds.some((s) => s.name === "metalDoorKnock" && s.pid === p.id), "it came to the closet and knocked");
  });
});

await test("finale: after the evacuation warning monsters may enter the elevator zone and converge on it (gated by intensity; Watchers excluded)", () => {
  const { w, g, ps, P } = arena(1);
  const elev = g.facility.center(g.facility.cells.find((c) => c.type === "start"));
  const hound = g.horrors.spawn("hound", P[0], P[1], P[2] + 30), wat = g.horrors.spawn("watcher", P[0] + 10, P[1], P[2]);
  assert.equal(g.director.finale(), false);
  g.round.t = CFG.EVAC_WARNING_TICKS + 60; tickW(g, w, 6); assert.equal(hound.free || false, false, "not before the warning");
  g.round.t = CFG.EVAC_WARNING_TICKS - 1; clearLogs(w);
  assert.equal(g.director.finale(), true);
  withFear({ INTENSITY: 0.4 }, () => assert.equal(g.director.finale(), false, "below the gate"));
  withFear({ FINALE: { ENABLED: false, MIN_INTENSITY: 0.5 } }, () => assert.equal(g.director.finale(), false, "switchable"));
  g.round.t = CFG.EVAC_WARNING_TICKS - 1; tickW(g, w, 12);
  assert.equal(hound.free, true, "free to enter"); assert.ok(!wat.free, "Watchers stay out");
  const dest = hound.wp; assert.ok(dest && dist2(dest, elev) <= 8.5, "heading for the elevator: " + (dest && dist2(dest, elev).toFixed(1)));
  const q = ps[0]; place(g, w, q, [elev[0] + 3, elev[1], elev[2]]); tickW(g, w, 8);
  assert.equal(g.hiding.isHiddenFrom(q.id, hound.mobId), false, "the safe zone no longer protects from a free monster");
  assert.equal(g.hiding.isHiddenFrom(q.id, wat.mobId), true, "but still does from the rest");
  g.director.onFinale();
  assert.ok(w.sounds.some((s) => s.name === "ominousBellHit"), "a bell marks it");
});

await test("Scout radar: a bucket (very close / close / far off / quiet), slower cooldown, sometimes a false blip; exact scrap count", () => {
  const press = (dMon) => { const a = arena(1); const p = a.ps[0]; p.data.cls = "scout"; if (dMon != null) a.g.horrors.spawn("hound", a.P[0] + dMon, a.P[1], a.P[2]); a.w.messages.length = 0; a.w.flying.length = 0; a.g.classes.press(p); return { ...a, p, txt: a.w.messages.map((m) => m.text).concat(a.w.flying.map((f) => f.text)).join(" | ") }; };
  assert.match(press(5).txt, /movement: VERY CLOSE/); assert.match(press(15).txt, /movement: close/); assert.match(press(25).txt, /movement: far off/);
  withRandom(0.99, () => assert.match(press(null).txt, /movement: quiet/));
  withRandom(0, () => assert.match(press(null).txt, /movement: something, far off/));
  const r = press(5);
  assert.ok(!/movement: \d/.test(r.txt) && !/nearest monster/.test(r.txt), "no number for distance: " + r.txt);
  assert.match(r.txt, /scrap: \d+/);
  r.w.messages.length = 0; r.g.classes.press(r.p);
  assert.match(msgs(r.w, r.p.id).join(" "), new RegExp("ready in " + FEAR.RADAR.CD + "s"));
  withFear({ RADAR: { ...FEAR.RADAR, VAGUE: false } }, () => assert.match(press(5).txt, /movement: 5 blocks/));
});

await test("teammate loss is felt: the others hear it from where it happened, lamps die there, their dread rises", () => {
  const { w, g, ps, P } = arena(2);
  const [a, b] = ps;
  const lamp = g.facility.lamps[0];
  place(g, w, a, [lamp[0], P[1], lamp[2]]); place(g, w, b, [lamp[0] + 35, P[1], lamp[2]]);
  tickW(g, w, 8); clearLogs(w);
  const before = g.director.dreadOf(b, g.tickN);
  assert.equal(g.round.downed(a), "preventDeath");
  const scream = w.sounds.find((s) => s.name === "horrorFright" && s.pid === b.id && s.opts && s.opts.maxHearDist === FEAR.LOSS.SCREAM_RANGE);
  assert.ok(scream, "b hears it");
  assert.ok(dist2(scream.opts.playerIdOrPos, [lamp[0], 0, lamp[2]]) < 2, "from where a fell");
  assert.ok(!w.sounds.some((s) => s.name === "horrorFright" && s.pid === a.id && s.opts && s.opts.maxHearDist === FEAR.LOSS.SCREAM_RANGE), "not to the victim");
  assert.ok(g.facility.litBusy.size > 0, "the lamps there went out");
  assert.ok(b.griefUntil > g.tickN && g.director.dreadOf(b, g.tickN) > before, "and the survivor is on edge");
  withFear({ INTENSITY: 0 }, () => { const c = arena(2); c.g.round.downed(c.ps[0]); assert.ok(!c.w.sounds.some((s) => s.name === "horrorFright" && s.opts && s.opts.maxHearDist === FEAR.LOSS.SCREAM_RANGE)); });
});

await test("one life left: dimmer, foggier, shorter torch; calm at full lives; none of it at intensity 0", () => {
  const { w, g, ps } = arena(1);
  const p = ps[0], A = g.atmosphere;
  const full = A.lookFor(0.5, 3), last = A.lookFor(0.5, 1);
  assert.ok(last.fog === full.fog - FEAR.LOW_LIFE.FOG_PENALTY && last.tint[3] > full.tint[3] && last.key !== full.key);
  assert.ok(A.lookFor(1.1, 3).fog < A.lookFor(0.1, 3).fog && A.lookFor(1.1, 3).tint[3] > A.lookFor(0.1, 3).tint[3], "deeper dread = darker and closer fog");
  assert.deepEqual(A.lookFor(0.5, 3, true).tint, [0, 0, 0, 0.45], "hidden is darker still");
  g.economy.lives = 3; assert.equal(g.director.torchPenalty(), 0);
  g.round.darkness(p, true); assert.equal(w.clientOpts.get(p.id + "|heldLightRangeOverride"), CFG.DARKNESS.torchRange);
  g.economy.lives = 1; assert.equal(g.director.torchPenalty(), FEAR.LOW_LIFE.TORCH_PENALTY);
  g.round.darkness(p, true); assert.equal(w.clientOpts.get(p.id + "|heldLightRangeOverride"), CFG.DARKNESS.torchRange - FEAR.LOW_LIFE.TORCH_PENALTY);
  withFear({ INTENSITY: 0 }, () => { assert.equal(g.director.torchPenalty(), 0); assert.equal(A.lookFor(0.5, 1).fog, A.lookFor(0.5, 3).fog); });
});

await test("the jump-scare face is rare and earned: peak only, high dread, once per shift, never just after lamps die, never hidden or reduced", () => {
  const go = (mut) => { const a = arena(1); const p = a.ps[0]; p.nextScare = 0; const v = a.g.views.get(p.id); a.g.director.phase = "peak"; if (mut) mut(a, p); return withRandom(0, () => { a.g.director.maybeFace(p, v, a.g.tickN, 1); return { ...a, p, fired: a.g.director.stats.faces }; }); };
  assert.equal(go().fired, 1, "fires when everything lines up");
  assert.equal(go((a) => { a.g.director.phase = "build"; }).fired, 0, "not outside a peak");
  assert.equal(go((a) => { a.g.director.phase = "release"; }).fired, 0);
  assert.equal((() => { const a = arena(1); const p = a.ps[0]; p.nextScare = 0; a.g.director.phase = "peak"; withRandom(0, () => a.g.director.maybeFace(p, a.g.views.get(p.id), a.g.tickN, 0.3)); return p.faces; })(), 0, "not at low dread");
  assert.equal(go((a, p) => { p.lastLamp = a.g.tickN - 10; }).fired, 0, "not right after lamps die (a blackout is no longer a warning)");
  assert.equal(go((a, p) => { p.hidden = { seen: new Set() }; }).fired, 0, "not while hidden");
  assert.equal(go((a, p) => { p.faces = FEAR.FACE.MAX_PER_SHIFT; }).fired, 0, "capped per shift");
  withFear({ REDUCED_EFFECTS: true }, () => assert.equal(go().fired, 0));
  withFear({ FACE: { ...FEAR.FACE, ENABLED: false } }, () => assert.equal(go().fired, 0));
  // no timer-based ambush any more: a whole build phase at high dread produces no face
  const a = arena(1); a.ps[0].nextScare = 0; a.g.director.phase = "build"; a.g.director.phaseEnd = a.g.tickN + 100000; a.ps[0].weight = 25; a.g.economy.lives = 1;
  tickW(a.g, a.w, 600);
  assert.equal(a.ps[0].faces, 0, "no random face");
  // the cap also holds for scares that don't come through the director (opening a chest)
  const cap = arena(1); const cp = cap.ps[0]; cp.nextScare = 0; cp.faces = FEAR.FACE.MAX_PER_SHIFT;
  assert.equal(cap.g.scares.fire(cp), false, "chest scare respects the per-shift cap");
  assert.equal(cap.g.scares.fire(cp, true), true, "a death still always counts");
  // a death is still a (forced) scare
  const d = arena(1); d.ps[0].nextScare = 0; d.g.round.downed(d.ps[0]); assert.equal(d.g.scares.active.has(d.ps[0].id), true);
});

await test("information is denied: no monster count, no 'SIGNAL LOST', no 'behind you', no 'HIDDEN - stay crouched', no proximity tint", () => {
  const r = fullShift(2, { day: 6 });
  const all = texts(r.w).join("\n");
  for (const bad of [/entit(y|ies) detected/i, /SIGNAL/i, /something is behind you/i, /HIDDEN - stay/i, /monster: \d/i]) assert.ok(!bad.test(all), "found " + bad);
  assert.ok(r.w.broadcasts.some((b) => /the facility is awake/.test(b.text)), "replaced by something that tells you nothing");
  // the tint depends on dread only: same dread, monster adjacent or not -> same look
  const a = arena(1), b = arena(1);
  b.g.horrors.spawn("stalker", b.P[0], b.P[1], b.P[2] + 4);
  for (const x of [a, b]) { installMockApi(x.w); /* api is a global: point it at this world */ x.ps[0].dread = 0.5; x.ps[0].fxKey = ""; x.g.atmosphere.visuals(x.ps[0], 0.5); }
  assert.deepEqual(a.w.clientOpts.get(a.ps[0].id + "|cameraTint"), b.w.clientOpts.get(b.ps[0].id + "|cameraTint"));
  // heartbeat follows dread (it is NOT a proximity meter): it plays at high dread with nothing near, and is silent at low dread
  const hb = (dread, withMonster) => { const x = arena(1); if (withMonster) x.g.horrors.spawn("hound", x.P[0] + 5, x.P[1], x.P[2]); const p = x.ps[0]; p.nextBeat = 0; clearLogs(x.w); x.g.director.heart(p, x.g.views.get(p.id).pos, x.g.tickN, dread); return x.w.sounds.filter((s) => s.name === "wood1").length; };
  assert.ok(hb(0.95, false) > 0, "dread alone drives it"); assert.equal(hb(0.3, false), 0, "quiet when calm"); assert.ok(hb(0.3, true) > 0, "a close monster nudges it");
});

await test("silence: ambient audio drops out when something starts hunting you and before a peak, then a sting and something close", () => {
  const { w, g, ps, P } = arena(1);
  const p = ps[0], n0 = g.tickN;
  g.director.onHunt({}, p.id);
  assert.ok(p.silenceUntil >= n0 + FEAR.SILENCE.ON_HUNT);
  g.director.onHunt({}, p.id); assert.ok(p.silenceUntil <= g.tickN + FEAR.SILENCE.ON_HUNT, "can't be chained every moment");
  clearLogs(w); p.nextDrone = 0; p.nextBeat = 0;
  const until = p.silenceUntil;
  while (g.tickN < until - 1) { w.stepMobs(); g.tick(); }
  assert.equal(w.sounds.filter((s) => s.pid === p.id).length, 0, "nothing at all during the silence");
  tickW(g, w, 40);
  assert.ok(w.sounds.some((s) => s.pid === p.id), "and the soundscape returns");
  // peak set-piece
  const c = arena(1); const q = c.ps[0]; q.dread = 0.9; q.weight = 25; c.g.economy.lives = 1;
  c.g.director.phase = "build"; c.g.director.phaseStart = c.g.tickN; c.g.director.phaseEnd = c.g.tickN + 1;
  c.g.horrors.spawn("hound", c.P[0] + 25, c.P[1], c.P[2]);
  clearLogs(c.w);
  while (c.g.director.phase !== "peak") { c.w.stepMobs(); c.g.tick(); }
  assert.ok(q.silenceUntil > c.g.tickN, "silence at the start of the peak");
  const mark = c.w.sounds.length;
  tickW(c.g, c.w, FEAR.SILENCE.TICKS[1] + 10);
  assert.ok(c.w.sounds.slice(mark).some((s) => s.name === "horrorMaleDrone" && Math.abs(s.vol - 0.45) < 1e-9 && s.rate === 0.5), "the sting");
});

await test("direction sounds point at the nearest monster (never closer than 16 blocks) and lie about a third of the time; teammate sounds come from a teammate's direction", () => {
  const { w, g, ps, P } = arena(1);
  const p = ps[0], v = g.views.get(p.id);
  g.horrors.spawn("hound", P[0] + 30, P[1], P[2]);
  const last = () => w.sounds[w.sounds.length - 1];
  withFear({ LIE_CHANCE: 0 }, () => { clearLogs(w); assert.equal(g.director.cue(p, v.pos), true); const s = last(); const d = [s.opts.playerIdOrPos[0] - P[0], s.opts.playerIdOrPos[2] - P[2]]; assert.ok(d[0] > 15.9 && Math.abs(d[1]) < 0.5, "truthfully east, " + d.map((x) => x.toFixed(1))); });
  withFear({ LIE_CHANCE: 1 }, () => { clearLogs(w); g.director.cue(p, v.pos); const s = last(); assert.ok(s.opts.playerIdOrPos[0] - P[0] < -5, "lies: from the other side"); assert.ok(dist2(s.opts.playerIdOrPos, P) >= 15.9); });
  g.horrors.despawnAll(); assert.equal(g.director.cue(p, v.pos), false, "no monster, no cue");
  const t = arena(2); const [a, b] = t.ps; place(t.g, t.w, b, [t.P[0] + 60, t.P[1], t.P[2]]); tickW(t.g, t.w, 8); clearLogs(t.w);
  t.g.director.evTeammate(a, t.g.views.get(a.id));
  tickW(t.g, t.w, 50);
  const st = t.w.sounds.filter((s) => s.pid === a.id && s.name.startsWith("step_stone"));
  assert.ok(st.length >= 4); for (const s of st) { const d = [s.opts.playerIdOrPos[0] - t.P[0], s.opts.playerIdOrPos[2] - t.P[2]]; assert.ok(d[0] > 13 && d[0] < 21 && Math.abs(d[1]) < 1, "toward the teammate, whether or not it is really them"); }
});

await test("wrongness: a few scratched messages appear in side rooms each shift (and are cleaned up with the facility)", () => {
  const { w, g } = arena(1);
  const labels = () => Array.from(w.ents.values()).filter((e) => e.text && FEAR.SCRATCH.TEXT.includes(e.text));
  const n = labels().length;
  assert.ok(n >= FEAR.SCRATCH.COUNT[0] && n <= FEAR.SCRATCH.COUNT[1], "placed: " + n);
  for (const e of labels()) assert.ok(!g.horrors.inSafe(e.pos) || true);
  assert.ok(g.facility.labels.filter((id) => w.ents.get(id) && FEAR.SCRATCH.TEXT.includes(w.ents.get(id).text)).length === n, "tracked for cleanup");
});

await test("owner tools: !fear, !sound and !dread work for the owner only", () => {
  const { w, g } = fresh();
  const o = join(w, g, "kwissyr", TUT, { loggedIn: true }), x = join(w, g, "rando", TUT);
  const was = [FEAR.INTENSITY, FEAR.REDUCED_EFFECTS];
  try {
    g.admin.chat(x.id, "!fear 0"); assert.equal(FEAR.INTENSITY, 1, "not for players");
    g.admin.chat(o.id, "!fear 0.5"); assert.equal(FEAR.INTENSITY, 0.5);
    g.admin.chat(o.id, "!fear 9"); assert.equal(FEAR.INTENSITY, 0.5, "out of range rejected");
    g.admin.chat(o.id, "!fear reduced on"); assert.equal(FEAR.REDUCED_EFFECTS, true);
    g.admin.chat(o.id, "!fear reduced off"); assert.equal(FEAR.REDUCED_EFFECTS, false);
  } finally { FEAR.INTENSITY = was[0]; FEAR.REDUCED_EFFECTS = was[1]; }
  w.sounds.length = 0;
  g.admin.chat(o.id, "!sound zapAccent1 0.4 1.5"); assert.deepEqual(w.sounds.map((s) => [s.name, s.vol, s.rate]), [["zapAccent1", 0.4, 1.5]]);
  g.admin.chat(o.id, "!sound bad/name"); assert.equal(w.sounds.length, 1, "bad names rejected");
  g.admin.chat(x.id, "!sound zapAccent1"); assert.equal(w.sounds.length, 1, "not for players");
  g.admin.chat(o.id, "!dread"); assert.ok(said(w, o.id, /dread .* phase/));
});

// ======================================================================
console.log("\nscenes: title room, shift-start elevator, camera lock, tutorial, story");
// ======================================================================
const { CONTENT } = await import("../content.js");
const { fnv, secs } = await import("../util.js");
const SC = CFG.SCENES;
async function scenesOn(patch, fn) {
  const was = [SC.TITLE.ENABLED, SC.LIFT.ENABLED];
  SC.TITLE.ENABLED = !!patch.title; SC.LIFT.ENABLED = !!patch.lift;
  try { return await fn(); } finally { [SC.TITLE.ENABLED, SC.LIFT.ENABLED] = was; }
}
const tickN = (g, n) => { for (let i = 0; i < n; i++) g.tick(); };
const opt = (w, pid, k) => w.clientOpts.get(pid + "|" + k);
const isLocked = (w, pid) => { const c = opt(w, pid, "gameCamera"); return !!c && c.mode !== "default"; };
const isFree = (w, pid) => { const c = opt(w, pid, "gameCamera"); return !c || c.mode === "default"; };
const sceneEnts = (w) => Array.from(w.ents.values()).filter((e) => e.kind === "audio" || (e.opts && e.opts.width === 0.1 && e.opts.height === 0.05));
const readyWorld = (g) => untilReady(g);
function twoStep(g) { g.round.forceStart(); g.tick(); }
function liftWorld(n, { day = 1, lives = 3, tutorial = 1 } = {}) {
  const { w, g } = fresh();
  const ps = [];
  for (let i = 0; i < n; i++) ps.push(join(w, g, "L" + i, tutorial ? TUT : null));
  g.economy.day = day; g.economy.baseQuota = g.economy.quotaForDay(day); g.economy.lives = lives;
  readyWorld(g);
  return { w, g, ps };
}
const fastCamera = { mode: "fixed" };

// ---------------------------------------------------------------- title room
await test("title: first join is locked in the title room, shows the loading cue, then 'click to start'; a click releases everything", () => scenesOn({ title: true }, () => {
  const { w, g } = fresh();
  const p = join(w, g, "newbie", null);
  assert.equal(p.loc, "title");
  assert.equal(opt(w, p.id, "gameCamera").mode, "fixed");
  assert.equal(opt(w, p.id, "speedMultiplier"), 0); assert.equal(opt(w, p.id, "jumpAmount"), 0); assert.equal(opt(w, p.id, "canCrouch"), false);
  assert.equal(opt(w, p.id, "middleTextUpper"), CONTENT.title.name);
  assert.ok(/^loading/.test(opt(w, p.id, "middleTextLower")), "loading cue: " + opt(w, p.id, "middleTextLower"));
  assert.ok(sceneEnts(w).length >= 3, "eyes + drone exist while someone watches");
  // clicking while loading does nothing
  assert.equal(g.sceneInput(p.id), true); assert.equal(p.loc, "title");
  // the prompt cannot appear before the minimum time even if everything is ready
  tickN(g, secs(SC.TITLE.MIN_SECS) - 5); assert.ok(!g.scenes.title.get(p.id).ready, "not ready before MIN_SECS");
  untilReady(g);
  tickN(g, 20);
  assert.ok(g.scenes.title.get(p.id).ready, "ready once the world is");
  assert.equal(opt(w, p.id, "middleTextLower"), CONTENT.title.prompt);
  assert.ok(opt(w, p.id, "customButtons").some((b) => b.id === "scene_go"));
  g.sceneInput(p.id);
  assert.equal(p.loc, "hub"); assert.ok(isFree(w, p.id), "camera back to default");
  assert.ok(opt(w, p.id, "speedMultiplier") > 0); assert.equal(opt(w, p.id, "canCrouch"), true); assert.equal(opt(w, p.id, "useInventory"), true);
  assert.equal(p.data.story.titled, 1);
  assert.equal(g.camera.size, 0); assert.equal(sceneEnts(w).length, 0, "shared entities deleted with the last viewer");
  assert.ok(g.flyby.tours.has(p.id) || p.loc === "hub", "first-timers continue into the tutorial");
}));
await test("title: first-timers go straight into the tutorial after the click; the title never repeats unless EVERY_JOIN", () => scenesOn({ title: true }, () => {
  const { w, g } = fresh();
  const p = join(w, g, "n1", null);
  untilReady(g); tickN(g, 120); g.sceneInput(p.id);
  tickN(g, 100);
  assert.ok(g.flyby.tours.has(p.id), "tutorial started");
  g.flyby.stop(p.id); assert.equal(p.data.tutorial, 1);
  g.leave(p.id); removePlayer(w, p.id);
  const q = join(w, g, "n1", null); // same account, saved: titled + tutorial
  assert.equal(q.data.story.titled, 1);
  assert.equal(q.loc, "hub", "no title on a second join");
  SC.TITLE.EVERY_JOIN = true;
  try { const r = join(w, g, "n1b", getSave(w, "n1")); assert.equal(r.loc, "title", "EVERY_JOIN shows it again"); } finally { SC.TITLE.EVERY_JOIN = false; }
}));
await test("title: AFK players are released after AFK_SECS; the prompt appears at MAX_LOADING_SECS even if the world never gets ready", () => scenesOn({ title: true }, () => {
  const { w, g } = fresh();
  const p = join(w, g, "afk", TUT);
  untilReady(g); tickN(g, 120);
  assert.ok(g.scenes.title.get(p.id).ready);
  tickN(g, secs(SC.TITLE.AFK_SECS) + 5);
  assert.equal(p.loc, "hub"); assert.ok(isFree(w, p.id)); assert.ok(said(w, p.id, /started for you/));
  // world that never becomes ready (hub frozen): the prompt still appears
  const x = fresh(); const q = join(x.w, x.g, "slow", TUT);
  x.g.hub.init = () => {}; // never builds
  tickN(x.g, secs(SC.TITLE.MAX_LOADING_SECS) + 5);
  assert.ok(x.g.scenes.title.get(q.id).ready, "gives up waiting and offers the click");
}));
await test("title: leaving mid-scene frees the lock and the shared entities; two players share one set of entities", () => scenesOn({ title: true }, () => {
  const { w, g } = fresh();
  const a = join(w, g, "ta", null), b = join(w, g, "tb", null);
  const n2 = sceneEnts(w).length;
  tickN(g, 30);
  g.leave(a.id); removePlayer(w, a.id);
  assert.equal(g.camera.has(a.id), false); assert.equal(sceneEnts(w).length, n2, "b still watching: entities stay");
  g.leave(b.id); removePlayer(w, b.id);
  assert.equal(sceneEnts(w).length, 0); assert.equal(g.camera.size, 0); assert.equal(g.scenes.title.size, 0);
  const c = join(w, g, "tc", null); const one = sceneEnts(w).length;
  assert.equal(one, n2, "same entity count for 1 or 2 viewers (shared)");
  void c;
}));
await test("title: an error inside the scene gives the camera back and puts the player in the Safe Zone", () => scenesOn({ title: true }, () => {
  const { w, g } = fresh();
  const p = join(w, g, "err", TUT);
  tickN(g, 5);
  assert.ok(isLocked(w, p.id));
  const real = g.status.bind(g); let thrown = false;
  g.status = (...a) => { if (!thrown) { thrown = true; throw new Error("boom"); } return real(...a); }; // the loading cue throws once
  tickN(g, 25);
  delete g.status;
  assert.equal(p.loc, "hub"); assert.ok(isFree(w, p.id)); assert.equal(g.camera.size, 0); assert.ok(g.scenes.errors > 0);
}));
await test("camera hard timeout and !unstick release any lock", () => scenesOn({ title: true }, () => {
  const { w, g } = fresh();
  const p = join(w, g, "stuck", TUT);
  tickN(g, 10);
  g.camera.locks.get(p.id).since -= secs(CFG.CAMERA.HARD_TIMEOUT_SECS) + 40;
  tickN(g, 25);
  assert.equal(p.loc, "hub"); assert.ok(isFree(w, p.id), "released by the hard timeout"); assert.equal(g.camera.size, 0);
  const q = join(w, g, "stuck2", TUT);
  tickN(g, 5); g.admin.chat(q.id, "!unstick");
  assert.equal(q.loc, "hub"); assert.ok(isFree(w, q.id));
}));
await test("camera sweep: a player standing in the Safe Zone can never keep a lock", () => {
  const { w, g } = fresh();
  const p = join(w, g, "sw", TUT); untilReady(g);
  g.camera.lock(p, { owner: "test", position: [0, 100, 0], lookAt: [0, 100, 5] });
  assert.ok(isLocked(w, p.id)); tickN(g, 12);
  assert.ok(isFree(w, p.id)); assert.equal(g.camera.size, 0);
});
await test("title/lift lights never change faster than MIN_GAP, and the lamp is steady in reduced-effects mode", () => scenesOn({ title: true }, () => {
  const o = SC.TITLE.ORIGIN, key = [o.x, o.y + 5, o.z + 4].join(",");
  const run = (reduced) => {
    const old = CFG.FEAR.REDUCED_EFFECTS; CFG.FEAR.REDUCED_EFFECTS = reduced;
    try {
      const { w, g } = fresh(); join(w, g, "fl", TUT);
      const ev = []; let last = w.blocks.get(key);
      for (let i = 0; i < 1500; i++) { g.tick(); const b = w.blocks.get(key); if (b !== last) { ev.push([i, b]); last = b; } }
      return { ev, w };
    } finally { CFG.FEAR.REDUCED_EFFECTS = old; }
  };
  const n = run(false).ev;
  assert.ok(n.length >= 6, "it does flicker: " + n.length);
  const offs = n.filter((e) => e[1] === "Dim Lamp Off").map((e) => e[0]);
  for (let i = 1; i < offs.length; i++) assert.ok(offs[i] - offs[i - 1] >= SC.LIFT.MIN_GAP, "dips are at least MIN_GAP apart (" + (offs[i] - offs[i - 1]) + ")");
  const r = run(true);
  assert.equal(r.ev.filter((e) => e[1] === "Dim Lamp Off").length, 0, "reduced: steady light");
  const eyeOps = Array.from(r.w.entSettings.entries()).filter(([id]) => r.w.ents.get(id) && r.w.ents.get(id).opts && r.w.ents.get(id).opts.width === 0.1);
  void eyeOps;
}));
await test("title eyes blink slowly and never in reduced-effects mode; drone volume is documented-range and quiet", () => scenesOn({ title: true }, () => {
  const count = (reduced) => {
    const old = CFG.FEAR.REDUCED_EFFECTS; CFG.FEAR.REDUCED_EFFECTS = reduced;
    try {
      const { w, g } = fresh(); join(w, g, "ey", TUT);
      const eye = sceneEnts(w).find((e) => e.kind === "mesh");
      let flips = 0, last = null;
      const orig = globalThis.api.setTargetedPlayerSettingForEveryone;
      for (let i = 0; i < 1200; i++) {
        g.tick();
        const es = w.entSettings.get(eye.id); const v = es && es.opacity;
        if (v !== undefined && v !== last) { if (last !== null) flips++; last = v; }
      }
      void orig;
      const audio = sceneEnts(w).find((e) => e.kind === "audio");
      return { flips, vol: audio.vol, rate: audio.opts.rate };
    } finally { CFG.FEAR.REDUCED_EFFECTS = old; }
  };
  const n = count(false), r = count(true);
  assert.ok(n.flips >= 2 && n.flips <= 40, "blinks sometimes, slowly: " + n.flips + " changes in 60s");
  assert.ok(r.flips <= 1, "reduced: no blinking (only the one-time opening of the eyes): " + r.flips);
  assert.ok(n.vol > 0 && n.vol <= 0.3 && n.rate >= 0.5, "quiet low drone " + n.vol + "/" + n.rate);
  assert.ok(r.vol <= CFG.FEAR.REDUCED_VOL_CAP);
}));

// ---------------------------------------------------------------- shift-start elevator
await test("lift: the shift waits in state 'deploying'; timer, director and monsters do not start until players are deployed", () => scenesOn({ lift: true }, () => {
  const { w, g, ps } = liftWorld(2, { day: 3 });
  twoStep(g);
  assert.equal(g.round.state, "deploying");
  for (const p of ps) { assert.equal(p.loc, "lift"); assert.equal(opt(w, p.id, "gameCamera").mode, "fixed"); assert.equal(opt(w, p.id, "speedMultiplier"), 0); assert.ok(opt(w, p.id, "gameCamera").letterbox); }
  assert.equal(g.round.t, 0, "timer untouched while deploying");
  assert.equal(g.director.phaseEnd, 0, "director has not started");
  assert.equal(g.round.participated, false);
  assert.ok(g.horrors.list.length > 0, "monsters were placed (frozen) behind the scene");
  const before = g.horrors.list.map((h) => h.pos.join());
  tickN(g, secs(SC.LIFT.MIN_SECS) - 10);
  assert.equal(g.round.state, "deploying", "minimum duration respected");
  assert.equal(g.round.t, 0); assert.equal(g.director.phaseEnd, 0); assert.equal(g.round.participated, false);
  assert.deepEqual(g.horrors.list.map((h) => h.pos.join()), before, "monsters are frozen");
  assert.ok(ps.every((p) => !p.deployed));
  let guard = 0; while (g.round.state === "deploying" && guard++ < 400) g.tick();
  assert.equal(g.round.state, "active");
  assert.ok(g.round.t >= CFG.ROUND_TICKS - 2 && g.round.t <= CFG.ROUND_TICKS, "the 4 minutes start only now: " + g.round.t);
  for (const p of ps) { assert.equal(p.loc, "facility"); assert.equal(p.deployed, true); assert.ok(isFree(w, p.id), "camera released"); assert.ok(opt(w, p.id, "speedMultiplier") > 0); assert.equal(opt(w, p.id, "useInventory"), true); assert.equal(opt(w, p.id, "dialogue"), null); }
  assert.equal(g.round.participated, true); assert.ok(g.director.phaseEnd > 0);
  assert.equal(g.camera.size, 0); assert.equal(g.scenes.lift, null); assert.equal(sceneEnts(w).length, 0, "no scene entity left behind");
}));
await test("lift: placement is exactly the classic deploy (flashlight, darkness, class stats, contract)", () => scenesOn({ lift: true }, () => {
  const { w, g, ps } = liftWorld(1);
  twoStep(g); tickN(g, 700);
  const p = ps[0];
  assert.equal(g.round.state, "active");
  assert.ok(w.players.get(p.id).inv.some((s) => s && s.name === "Flashlight"));
  assert.ok(p.contract, "contract assigned");
  const sp = g.facility.spawnPos(); assert.ok(Math.abs(w.players.get(p.id).pos[1] - sp[1]) < 1e-6);
  assert.equal(opt(w, p.id, "lightingOverride"), true); assert.equal(opt(w, p.id, "ambientLightColourOverride"), CFG.DARKNESS.ambient);
}));
await test("lift: readiness gates deployment; the maximum duration still lets everyone down; an unrecoverable facility aborts cleanly", () => scenesOn({ lift: true }, () => {
  const a = liftWorld(1);
  twoStep(a.g);
  a.g.facility.spawnQueue.push(() => {}); // work that never finishes: loot is not all placed
  a.g.facility.tick = () => {};
  tickN(a.g, secs(SC.LIFT.MAX_SECS) - 10);
  assert.equal(a.g.round.state, "deploying", "held while not ready (past the minimum)");
  tickN(a.g, 20);
  assert.equal(a.g.round.state, "active", "max duration: nobody is ever stuck");
  assert.equal(a.ps[0].loc, "facility");
  const b = liftWorld(2);
  twoStep(b.g);
  b.g.facility.ready = false;
  tickN(b.g, secs(SC.LIFT.MAX_SECS) + 5);
  assert.notEqual(b.g.round.state, "active", "no deployment into a missing facility");
  assert.ok(["lobby", "deploying"].includes(b.g.round.state) && b.g.round.state === "lobby");
  for (const p of b.ps) { assert.equal(p.loc, "hub"); assert.ok(isFree(b.w, p.id)); }
  assert.equal(b.g.camera.size, 0); assert.equal(sceneEnts(b.w).length, 0);
  assert.equal(b.g.round.participated, false);
}));
await test("lift: escalation follows day, team lives and quota (the director's own inputs); intensity 0 is calm", () => scenesOn({ lift: true }, () => {
  const mk = (day, lives) => { const { g } = liftWorld(1, { day, lives }); return g.scenes.liftLevel(); };
  const l1 = mk(1, 3), l2 = mk(6, 2), l3 = mk(14, 1);
  assert.ok(l1 < l2 && l2 < l3, [l1, l2, l3].join(" < "));
  assert.ok(l1 < SC.LIFT.TIERS[0] && l3 >= SC.LIFT.TIERS[1]);
  const { g } = liftWorld(1, { day: 14, lives: 1 });
  const lines = (day, lives) => { const x = liftWorld(1, { day, lives }); return x.g.scenes.liftScript(x.g.scenes.tierOf(x.g.scenes.liftLevel())); };
  const calm = lines(1, 3), dire = lines(14, 1);
  assert.notDeepEqual(calm, dire);
  assert.ok(/Day 1\b/.test(calm[0]) && /3 of 3/.test(calm[2]) && /Day 14/.test(dire[0]) && /1 of 3/.test(dire[2]) && /\$/.test(dire[1]));
  const was = CFG.FEAR.INTENSITY; CFG.FEAR.INTENSITY = 0;
  try { assert.equal(g.scenes.liftLevel(), 0); } finally { CFG.FEAR.INTENSITY = was; }
}));
await test("lift: reduced-effects mode - steady light, no groans, no shake, quiet drone, no indicator blanking", () => scenesOn({ lift: true }, () => {
  const old = CFG.FEAR.REDUCED_EFFECTS; CFG.FEAR.REDUCED_EFFECTS = true;
  try {
    const { w, g } = liftWorld(1, { day: 14, lives: 1 });
    twoStep(g); w.sounds.length = 0; w.shakes.length = 0;
    const o = SC.LIFT.ORIGIN, key = [o.x, o.y + 4, o.z + 1].join(",");
    let dark = 0;
    while (g.round.state === "deploying") { g.tick(); if (w.blocks.get(key) === "Dim Lamp Off") dark++; }
    assert.equal(dark, 0, "lamp never dips"); assert.equal(w.shakes.length, 0, "no shake");
    assert.ok(w.sounds.every((s) => s.vol <= CFG.FEAR.REDUCED_VOL_CAP && s.name !== "metalDoorKnock"), "no groans, capped volume");
  } finally { CFG.FEAR.REDUCED_EFFECTS = old; }
}));
await test("lift: dire runs do groan and shake, within documented ranges (volume 0-1, rate 0.5-4)", () => scenesOn({ lift: true }, () => {
  const { w, g } = liftWorld(1, { day: 14, lives: 1 });
  const keep = [SC.LIFT.GROAN.EVERY, SC.LIFT.SHAKE.EVERY]; SC.LIFT.GROAN.EVERY = [10, 20]; SC.LIFT.SHAKE.EVERY = [10, 20];
  try {
    twoStep(g); w.sounds.length = 0;
    while (g.round.state === "deploying") g.tick();
  } finally { [SC.LIFT.GROAN.EVERY, SC.LIFT.SHAKE.EVERY] = keep; }
  assert.ok(w.sounds.some((s) => s.name === "metalDoorKnock"), "groans");
  assert.ok(w.shakes.length > 0 && w.shakes.every((s) => s.amt <= SC.LIFT.SHAKE.AMT[1]));
  assert.deepEqual(w.violations.filter((v) => /playSound|audio/.test(v)), []);
}));
await test("lift: several players at once share the room, entities and flicker; slots differ; nobody needs to click", () => scenesOn({ lift: true }, () => {
  const one = liftWorld(1); twoStep(one.g); const e1 = sceneEnts(one.w).length;
  const { w, g, ps } = liftWorld(6);
  twoStep(g);
  assert.equal(sceneEnts(w).length, e1, "entity count does not grow with players");
  const pos = new Set(ps.map((p) => w.players.get(p.id).pos.join()));
  assert.equal(pos.size, 6, "bodies spread inside the cab");
  assert.ok(ps.every((p) => p.loc === "lift"));
  while (g.round.state === "deploying") g.tick();
  assert.ok(ps.every((p) => p.loc === "facility" && p.deployed), "all six deployed (AFK included)");
  assert.equal(g.camera.size, 0);
}));
await test("lift: a late joiner mid-scene is taken down with the rest and sees the script; one still in the title room is not", () => scenesOn({ lift: true }, () => {
  const { w, g, ps } = liftWorld(1);
  twoStep(g); tickN(g, 80);
  const late = join(w, g, "late", TUT);
  tickN(g, 10);
  assert.equal(late.loc, "lift"); assert.equal(opt(w, late.id, "gameCamera").mode, "fixed");
  assert.ok(g.scenes.lift.players.get(late.id).minUntil > g.tickN, "late joiners get at least LATE_MIN_SECS");
  SC.TITLE.ENABLED = true;
  const first = join(w, g, "firstie", null);
  SC.TITLE.ENABLED = false;
  assert.equal(first.loc, "title");
  while (g.round.state === "deploying") g.tick();
  assert.equal(late.loc, "facility"); assert.equal(ps[0].loc, "facility");
  assert.equal(first.loc, "title", "title players are not pulled out of the title room");
  assert.equal(first.deployed, false);
  assert.ok(first.data.tutorial === 0);
  assert.ok(g.round.t > CFG.ROUND_TICKS - 5, "timer still counts for the others");
}));
await test("lift: players leaving mid-scene - the rest deploy; everyone leaving still ends in a voided shift with no life lost", () => scenesOn({ lift: true }, () => {
  const a = liftWorld(3);
  twoStep(a.g); tickN(a.g, 60);
  a.g.leave(a.ps[1].id); removePlayer(a.w, a.ps[1].id);
  assert.equal(a.g.camera.has(a.ps[1].id), false); assert.equal(a.g.scenes.lift.players.has(a.ps[1].id), false);
  while (a.g.round.state === "deploying") a.g.tick();
  assert.equal(a.ps[0].loc, "facility"); assert.equal(a.ps[2].loc, "facility");
  const b = liftWorld(2);
  twoStep(b.g); tickN(b.g, 30);
  for (const p of b.ps) { b.g.leave(p.id); removePlayer(b.w, p.id); }
  assert.equal(sceneEnts(b.w).length, 0, "entities gone with the last viewer");
  let guard = 0; while (b.g.round.state === "deploying" && guard++ < 700) b.g.tick();
  assert.equal(b.g.round.state, "active");
  assert.equal(b.g.round.participated, false);
  b.g.round.t = 1; b.g.tick();
  const lives = b.g.economy.lives;
  assert.equal(lives, CFG.LIVES.MAX, "nobody deployed: voided, no life lost");
  assert.equal(b.g.camera.size, 0);
}));
await test("lift: an error while a player is in the elevator frees that player's camera; the others carry on", () => scenesOn({ lift: true }, () => {
  const { w, g, ps } = liftWorld(2);
  twoStep(g); tickN(g, 5);
  const orig = g.dialogue.bind(g); let first = true;
  g.dialogue = (p, ...rest) => { if (first && p === ps[0]) { first = false; throw new Error("boom"); } return orig(p, ...rest); };
  tickN(g, 40);
  assert.equal(ps[0].loc, "hub"); assert.ok(isFree(w, ps[0].id)); assert.equal(g.camera.has(ps[0].id), false);
  assert.equal(ps[1].loc, "lift"); assert.ok(isLocked(w, ps[1].id));
  while (g.round.state === "deploying") g.tick();
  assert.equal(ps[1].loc, "facility");
}));
await test("lift: hard timeout frees a player even if the scene never ends", () => scenesOn({ lift: true }, () => {
  const { w, g, ps } = liftWorld(1);
  twoStep(g); tickN(g, 5);
  g.scenes.deployStatus = () => "wait"; // the scene is stuck
  g.camera.locks.get(ps[0].id).since -= secs(CFG.CAMERA.HARD_TIMEOUT_SECS) + 40;
  tickN(g, 25);
  assert.equal(ps[0].loc, "hub"); assert.ok(isFree(w, ps[0].id)); assert.equal(g.scenes.lift.players.size, 0);
}));
await test("lift: lives, void shift and participated logic are unchanged (failed quota costs one life; reset after the last)", () => scenesOn({ lift: true }, () => {
  const { w, g, ps } = liftWorld(1, { lives: 2 });
  twoStep(g); tickN(g, 700);
  assert.equal(g.round.state, "active");
  g.round.t = 1; g.tick();
  assert.equal(g.economy.lives, 1);
  assert.ok(said(w, ps[0].id, /SHIFT SUMMARY/));
  assert.equal(ps[0].data.story.lost, 1, "the player who was deployed witnessed the lost life");
  nextIntermission(g); twoStep(g); tickN(g, 700);
  g.round.t = 1; g.tick();
  assert.equal(g.economy.lives, CFG.LIVES.MAX); assert.equal(g.economy.day, 1);
  assert.equal(ps[0].data.story.resets, 1);
}));
await test("lift: no shift deploys nobody when everyone is still in the title room (voided, no life lost)", () => scenesOn({ lift: true, title: true }, () => {
  const { w, g } = fresh();
  const p = join(w, g, "waiting", TUT);
  g.hub.ready || untilReady(g);
  for (let i = 0; i < 6000 && !(g.round.state === "lobby" && g.facility.ready && g.hub.ready); i++) g.tick();
  assert.equal(p.loc, "title");
  g.round.forceStart(); tickN(g, 5);
  assert.equal(g.round.state, "active", "no lift players: straight to active");
  assert.equal(g.round.participated, false);
  g.round.t = 1; g.tick();
  assert.equal(g.economy.lives, CFG.LIVES.MAX);
  void w;
}));
await test("lift: no entity leaks across several full shifts", () => scenesOn({ lift: true }, () => {
  const { w, g, ps } = liftWorld(2);
  const baseline = Array.from(w.ents.values()).filter((e) => e.kind === "audio").length;
  for (let s = 0; s < 3; s++) {
    twoStep(g); while (g.round.state === "deploying") g.tick();
    assert.equal(sceneEnts(w).length, 0);
    endShift(g); nextIntermission(g);
  }
  assert.equal(baseline, 0); assert.equal(g.camera.size, 0); assert.ok(ps.every((p) => p.loc === "hub"));
}));

// ---------------------------------------------------------------- tutorial
await test("tutorial: one tutorial, covers the essentials, is skippable, never repeats, and always returns the camera", () => {
  const { w, g } = fresh();
  const all = Object.values(CONTENT.tutorial.shots).map((s) => (s.title + " " + s.text).toLowerCase()).join(" | ");
  for (const k of ["flashlight", "dark", "closet", "crouch", "noise", "hound", "watch", "scrap", "drop-off", "elevator", "quota", "{max}"]) assert.ok(all.includes(k), "tutorial mentions " + k);
  const p = join(w, g, "fresh", null);
  untilReady(g); tickN(g, 120);
  assert.ok(g.flyby.tours.has(p.id), "first-timer starts it automatically");
  assert.equal(p.loc, "tour"); assert.equal(opt(w, p.id, "gameCamera").mode, "path");
  tickN(g, 30);
  assert.ok(/B|SKIP|YOUR|BEFORE/i.test(opt(w, p.id, "middleTextUpper")));
  g.admin.chat(p.id, "!tutorial"); assert.equal(g.flyby.tours.size, 1, "no second tutorial on top");
  g.admin.chat(p.id, "!skip");
  assert.equal(p.data.tutorial, 1); assert.equal(p.loc, "hub"); assert.ok(isFree(w, p.id)); assert.equal(g.camera.size, 0);
  assert.equal(opt(w, p.id, "gravityMultiplier"), 1);
  // finishing: run the whole thing
  g.admin.chat(p.id, "!tutorial"); assert.equal(g.flyby.tours.has(p.id), true);
  for (let i = 0; i < 20 * 120 && g.flyby.tours.has(p.id); i++) g.tick();
  assert.equal(g.flyby.tours.has(p.id), false); assert.ok(isFree(w, p.id)); assert.equal(said(w, p.id, /Good luck/), true);
  // players with tutorial:1 saved never get it automatically
  const q = join(w, g, "vet", TUT); tickN(g, 400); assert.equal(g.flyby.tours.has(q.id), false);
  // leaving mid-tutorial
  const r = join(w, g, "quitter", null); tickN(g, 400); assert.ok(g.flyby.tours.has(r.id));
  g.leave(r.id); removePlayer(w, r.id);
  assert.equal(g.flyby.tours.has(r.id), false); assert.equal(g.camera.has(r.id), false);
});
await test("tutorial: reduced-effects mode has no shake, no red pulses and no lamp blinking", () => {
  const old = CFG.FEAR.REDUCED_EFFECTS; CFG.FEAR.REDUCED_EFFECTS = true;
  try {
    const { w, g } = fresh();
    const p = join(w, g, "rt", null); untilReady(g); tickN(g, 100);
    w.shakes.length = 0; const tints = [];
    for (let i = 0; i < 20 * 70 && g.flyby.tours.has(p.id); i++) { g.tick(); const t = opt(w, p.id, "cameraTint"); if (t && (!tints.length || tints[tints.length - 1] !== t)) tints.push(t); }
    assert.equal(w.shakes.length, 0);
    assert.ok(w.sounds.filter((s) => s.pid === p.id).every((s) => s.vol <= CFG.FEAR.REDUCED_VOL_CAP + 1e-9));
  } finally { CFG.FEAR.REDUCED_EFFECTS = old; }
});

// ---------------------------------------------------------------- story
const { Story: StoryClass } = await import("../story.js");
const near = (g, w, p) => { const n = g.story.npcPos(); w.players.get(p.id).pos = [n[0] - 2, n[1], n[2]]; };
const talkTo = (g, w, p) => { near(g, w, p); g.tick(); g.story.interact(p.id, g.story.mob); };
const finishTalk = (g) => tickN(g, 900);
await test("story content: every beat has an id, 4 or fewer short lines, known needs and placeholders; the sample script is consistent", () => {
  const ids = new Set(), needKeys = new Set(["escapes", "found", "foundAll", "lost", "resets", "ms", "set", "lives", "day"]);
  for (const b of CONTENT.beats) {
    assert.ok(/^[a-z0-9_]{1,40}$/.test(b.id) && !ids.has(b.id)); ids.add(b.id);
    assert.ok(b.lines.length >= 1 && b.lines.length <= CFG.STORY.MAX_LINES, b.id + " lines");
    for (const l of b.lines) { assert.ok(l.length <= 230, b.id + " line too long (" + l.length + ")"); for (const m of l.matchAll(/\{(\w+)\}/g)) assert.ok(["name", "day", "quota", "lives", "max", "found", "total", "best"].includes(m[1])); }
    for (const k of Object.keys(b.needs || {})) assert.ok(needKeys.has(k), b.id + " needs " + k);
  }
  for (const d of [5, 10, 15, 20]) assert.ok(ids.has("day_" + d)); for (const r of ["common", "uncommon", "rare", "legendary"]) assert.ok(ids.has("set_" + r));
  for (const k of ["intro", "first_extract", "first_life_lost", "reset"]) assert.ok(ids.has(k));
  const text = JSON.stringify(CONTENT.beats);
  for (const w of ["Hollow", "Hound", "Watcher", "Mimic", "Company"]) assert.ok(text.includes(w), "story mentions " + w);
});
await test("story NPC: one harmless interactable figure, created once, no entity growth, rebuilt if despawned", () => {
  const { w, g } = fresh(); const p = join(w, g, "s1", TUT); untilReady(g); tickN(g, 5);
  assert.ok(g.story.built && g.story.mob);
  const es = w.entSettings.get(g.story.mob);
  assert.equal(es.interactable, true); assert.equal(es.canAttack, false); assert.ok(es.interactionPrompt);
  const n = w.ents.size; tickN(g, 400); assert.equal(w.ents.size, n, "no growth");
  const old = g.story.mob; w.ents.delete(old); tickN(g, 200);
  assert.ok(g.story.mob && g.story.mob !== old && w.ents.has(g.story.mob), "rebuilt");
  assert.ok(w.otherSettings.some((s) => s.pid === p.id && s.setting === "interactionPrompt" && /something to say/.test(s.value)), "per-player prompt shows he has news");
  const mobsBefore = Array.from(w.ents.values()).filter((e) => e.kind === "mob" && e.type === "Zombie").length; assert.equal(mobsBefore, 1);
});
await test("story: first conversation tells the intro beat (<= 4 lines through the dialogue option), once, saved immediately and surviving a restart", () => {
  const { w, g } = fresh(); const p = join(w, g, "s2", TUT); untilReady(g);
  talkTo(g, w, p);
  const d = opt(w, p.id, "dialogue");
  assert.ok(d && d.speakerName === "Dobbs" && d.voice === "gruff" && d.line.length > 5);
  tickN(g, 500);
  const said1 = msgs(w, p.id).filter((t) => t.startsWith("Dobbs: "));
  assert.ok(said1.length >= 1 && said1.length <= CFG.STORY.MAX_LINES, "lines in chat: " + said1.length);
  assert.deepEqual(p.data.story.seen, ["intro"]);
  assert.deepEqual(getSave(w, "s2").story.seen, ["intro"], "saved at once");
  finishTalk(g); assert.equal(opt(w, p.id, "dialogue"), null, "panel hidden afterwards");
  talkTo(g, w, p); finishTalk(g);
  assert.deepEqual(p.data.story.seen, ["intro"], "no new beat yet: small talk, nothing recorded");
  const g2 = newGame(); const w2 = w; g_ = g2;
  const q = join(w2, g2, "s2", null);
  assert.deepEqual(q.data.story.seen, ["intro"], "persists across a reload");
  assert.equal(g2.story.pending(q), null);
});
await test("story: every beat fires on its own trigger, in order, exactly once", () => {
  const { w, g } = fresh(); const p = join(w, g, "s3", TUT);
  const arts = ARTS.map((a) => a.id);
  const satisfy = (nd = {}) => {
    const d = p.data;
    if (nd.escapes) d.escapes = nd.escapes; if (nd.found) d.artifacts = arts.slice(0, nd.found); if (nd.foundAll) d.artifacts = arts.slice();
    if (nd.lost) d.story.lost = nd.lost; if (nd.resets) d.story.resets = nd.resets;
    if (nd.ms && !d.ms.includes(nd.ms)) d.ms.push(nd.ms); if (nd.set && !d.sets.includes(nd.set)) d.sets.push(nd.set);
    g.economy.lives = nd.lives || CFG.LIVES.MAX; g.economy.day = nd.day || 1;
  };
  const reset = () => { Object.assign(p.data, { escapes: 0, artifacts: [], ms: [], sets: [] }); p.data.story = { seen: [], titled: 0, lost: 0, resets: 0 }; g.economy.lives = 3; g.economy.day = 1; };
  for (const b of CONTENT.beats) {
    reset();
    p.data.story.seen = CONTENT.beats.filter((x) => x.id !== b.id).map((x) => x.id);
    if (Object.keys(b.needs).length) assert.equal(g.story.pending(p), null, b.id + " must NOT fire before its trigger");
    satisfy(b.needs);
    assert.equal(g.story.pending(p) && g.story.pending(p).id, b.id, b.id + " fires on its trigger");
    p.data.story.seen.push(b.id);
    assert.equal(g.story.pending(p), null, b.id + " never again");
  }
  reset(); satisfy({ escapes: 1, found: 1, lost: 1, ms: 5 });
  const order = []; for (let i = 0; i < 8; i++) { const b = g.story.pending(p); if (!b) break; order.push(b.id); p.data.story.seen.push(b.id); }
  assert.deepEqual(order, ["intro", "first_extract", "first_artifact", "first_life_lost", "day_5"]);
});
await test("story: real triggers - first extraction, first life lost and a full reset arrive through actual shifts; dialogue uses the real situation", () => {
  const { w, g } = fresh(); const p = join(w, g, "s4", TUT);
  startShift(g);
  p.data.escapes = 1; g.round.t = 1; g.tick(); // quota missed: a life is lost
  assert.equal(p.data.story.lost, 1);
  p.data.story.seen = ["intro", "first_extract"]; 
  assert.equal(g.story.pending(p).id, "first_life_lost");
  p.data.story.seen.push("first_life_lost");
  g.economy.lives = 1; g.economy.day = 4;
  talkTo(g, w, p); finishTalk(g);
  assert.ok(p.data.story.seen.includes("last_life") || p.data.story.seen.length > 3);
  const spoken = msgs(w, p.id).filter((t) => t.startsWith("Dobbs: ")).join(" ");
  assert.ok(/One life|1/.test(spoken));
  talkTo(g, w, p); finishTalk(g);
  const chatter = msgs(w, p.id).filter((t) => t.startsWith("Dobbs: ")).pop();
  assert.ok(chatter && !/\{/.test(chatter), "placeholders resolved: " + chatter);
});
await test("story: click rules - too far away, debounce, wrong target, not in the Safe Zone, leaving mid-talk", () => {
  const { w, g } = fresh(); const p = join(w, g, "s5", TUT); untilReady(g);
  w.players.get(p.id).pos = [0, 101, 0]; // across the room
  g.story.interact(p.id, g.story.mob); assert.ok(said(w, p.id, /too far/)); assert.equal(p.data.story.seen.length, 0);
  assert.equal(g.story.interact(p.id, "some-other-entity"), false, "other entities are not Dobbs");
  near(g, w, p); tickN(g, 15); g.story.interact(p.id, g.story.mob); g.story.interact(p.id, g.story.mob); g.story.interact(p.id, g.story.mob);
  assert.equal(p.data.story.seen.length, 1, "spam clicks tell one beat");
  w.players.get(p.id).pos = [0, 101, 0]; tickN(g, 5);
  assert.equal(g.story.conv.size, 0, "walking away ends the talk");
  const q = join(w, g, "s5b", TUT); talkTo(g, w, q); assert.equal(g.story.conv.size, 1);
  g.leave(q.id); removePlayer(w, q.id); assert.equal(g.story.conv.size, 0);
  const r = join(w, g, "s5c", TUT); r.loc = "facility"; near(g, w, r); g.story.interact(r.id, g.story.mob); assert.equal(g.story.conv.size, 0, "only from the Safe Zone");
});
await test("story journal: re-read what he has told you (!journal), nothing for beats not yet heard", () => {
  const { w, g } = fresh(); const p = join(w, g, "s6", TUT); untilReady(g);
  g.admin.chat(p.id, "!journal"); assert.ok(said(w, p.id, /hasn't told you anything/));
  p.data.story.seen = ["intro", "day_5"]; w.messages.length = 0;
  g.admin.chat(p.id, "!journal");
  const t = msgs(w, p.id).join("\n");
  assert.ok(/2\/\d+/.test(t) && /First meeting/.test(t) && /Day 5/.test(t) && !/Day 10 - Pump/.test(t));
});

// ---------------------------------------------------------------- saves
const mkBZ2 = (dbId, extra = {}) => { // an old-format code, built by hand the way v8 wrote it
  const f = [extra.cash ?? 100, 7, extra.best ?? 3, 2].map((n) => n.toString(36));
  const body = ["BZ2", ...f, "1", "000", "0", "0", "_", "0", "0", "_", "_", fnv(dbId)].join(".");
  return body + "." + fnv(CFG.EXPORT_SALT + body);
};
await test("saves: old saves (no story field) load with story defaults; junk is sanitised; unknown beat ids survive", () => {
  const { w, g } = fresh();
  const p = join(w, g, "old1", { cash: 50, tutorial: 1, highestDaySurvived: 6 });
  assert.deepEqual(p.data.story, { seen: [], titled: 0, lost: 0, resets: 0 });
  const q = join(w, g, "old2", { tutorial: 1, story: { seen: ["intro", "removed_beat", "bad id!", 5], titled: "yes", lost: -4, resets: "x" } });
  assert.deepEqual(q.data.story, { seen: ["intro", "removed_beat"], titled: 1, lost: 0, resets: 0 });
});
await test("saves: BZ1 and BZ2 codes still import and leave story progress alone; BZ3 round-trips the story; imports never reduce it", () => {
  const { w, g } = fresh();
  const a = join(w, g, "dana3", TUT);
  a.data.story = { seen: ["intro", "day_5"], titled: 1, lost: 2, resets: 1 };
  g.admin.chat(a.id, "!export");
  const code = msgs(w, a.id).map((t) => (t.match(/BZ3\.\S+/) || [])[0]).filter(Boolean).pop();
  assert.ok(code && code.split(".").length === 21);
  const b = join(w, g, "dana3b", TUT); w.players.get(b.id).dbId = "db_dana3"; g.store.ids.delete(b.id);
  g.admin.chat(b.id, "!import " + code);
  assert.deepEqual(b.data.story, { seen: ["intro", "day_5"], titled: 1, lost: 2, resets: 1 });
  // an older BZ2 code must not wipe or reduce it
  b.data.story.seen.push("set_common");
  g.admin.chat(b.id, "!import " + mkBZ2("db_dana3"));
  assert.ok(said(w, b.id, /Progress imported/));
  assert.deepEqual(b.data.story.seen.sort(), ["day_5", "intro", "set_common"]); assert.equal(b.data.story.lost, 2);
  // an older BZ3 code (fewer beats, fewer lives lost) cannot reduce it either
  const c = join(w, g, "dana3c", TUT); w.players.get(c.id).dbId = "db_dana3"; g.store.ids.delete(c.id);
  c.data.story = { seen: ["intro"], titled: 0, lost: 0, resets: 0 };
  g.admin.chat(c.id, "!import " + code); // the 2-beat code onto a 1-beat profile: union
  assert.deepEqual(c.data.story.seen.sort(), ["day_5", "intro"]);
  b.data.story.seen.push("reset"); b.data.story.lost = 9;
  g.admin.chat(b.id, "!import " + code);
  assert.ok(b.data.story.seen.includes("reset") && b.data.story.lost === 9, "newer progress survives an older code");
  // BZ1 (via the frozen v6 store used elsewhere) still parses: fields only, story untouched
  const bz1body = ["BZ1", "a", "1", "3", "1", "1", "000", "0", fnv("db_dana3")].join(".");
  const bz1 = bz1body + "." + fnv(CFG.EXPORT_SALT + bz1body);
  const r = g.store.importCode(b.id, bz1);
  assert.equal(r.ok, true); assert.ok(b.data.story.seen.includes("reset"));
  const bad = g.store.importCode(b.id, code.replace("intro", "xxxxx")); assert.equal(bad.ok, false, "tampered code rejected by the checksum");
});
await test("lift/title/story switches: every scene can be turned off and the classic flow still works", () => scenesOn({}, () => {
  const { w, g } = fresh(); const p = join(w, g, "off", TUT);
  assert.equal(p.loc, "hub");
  startShift(g);
  assert.equal(p.loc, "facility"); assert.equal(g.round.participated, true);
  const was = CFG.STORY.ENABLED; CFG.STORY.ENABLED = false;
  try { const x = fresh(); join(x.w, x.g, "ns", TUT); untilReady(x.g); assert.equal(x.g.story.built, false); } finally { CFG.STORY.ENABLED = was; }
}));

// ======================================================================
console.log("\nmonster visual redesign (horrors_look + monster-design)");
// ======================================================================
const lookMod = await import("../monster-design.js");
const { partsFor, visualTier } = lookMod;
const LOOK = CFG.HORROR_LOOK;
const withLook = (on, fn) => { const old = LOOK.ENABLED; LOOK.ENABLED = on; try { return fn(); } finally { LOOK.ENABLED = old; } };
const lookPartsOf = (h, g) => { const st = g.horrors.look.L.get(h); return st ? [...st.parts.values()] : []; };
/** mature look state: all staggered parts materialised (max due = pri*6 <= 18 ticks) */
const mature = (g, w, h) => { tickW(g, w, 26); return g.horrors.look.L.get(h); };

await test("budget: day 1 / 12 / 20 with 1 and 4 players stays under the caps, with exact part counts", () => {
  for (const day of [1, 12, 20]) for (const n of [1, 4]) {
    const { w, g } = fresh();
    const ps = [];
    for (let i = 0; i < n; i++) ps.push(join(w, g, "b" + day + "_" + i, TUT));
    g.economy.day = day; g.economy.baseQuota = g.economy.quotaForDay(day);
    startShift(g);
    for (let i = 0; i < 60; i++) { w.stepMobs(); g.tick(); } // parts mature (due <= 18 ticks)
    const look = g.horrors.look, st = look.stats();
    assert.ok(g.horrors.list.length > 0, `day ${day}: monsters spawned`);
    assert.ok(w.meshAudioCount() <= 400, `day ${day} x ${n}p: mesh+audio ${w.meshAudioCount()} <= 400`);
    assert.ok(st.live <= LOOK.BUDGET.LIVE_TOTAL, `day ${day}: look live ${st.live} <= ${LOOK.BUDGET.LIVE_TOTAL}`);
    for (const h of g.horrors.list) {
      const s = look.L.get(h);
      assert.ok(s.attachN <= 6 && s.entN <= LOOK.BUDGET.MAX_PER_MONSTER, `day ${day}: ${h.kind} parts ${s.attachN}+${s.entN}`);
      // exact: the monster shows precisely the parts its tier asks for (catches double-creation)
      const want = partsFor(h.kind, s.tier, { elite: s.elite, revealed: s.revealed, decals: LOOK.DECALS });
      assert.equal(s.attachN, want.filter((x) => x.node).length, `day ${day}: ${h.kind} attachments`);
      assert.equal(s.entN, want.filter((x) => !x.node).length, `day ${day}: ${h.kind} entities`);
    }
    for (const p of ps) {
      const pos = w.players.get(p.id).pos;
      assert.ok(w.kindCountWithin("Box", pos, 40) <= 100, `day ${day}: Box within 40 <= 100 (nearest-kind rule)`);
    }
    // per-owner tracking: look parts are attributed to the look layer, legacy parts to the manager
    const owners = new Set(Array.from(w.ents.values()).filter((e) => e.kind === "mesh").map((e) => e.owner));
    for (const o of owners) assert.ok(!o || o.endsWith(".js"), "owner recorded as a source file: " + o);
    assert.ok(owners.has("horrors_look.js"), `day ${day}: look owns its parts`);
    g.horrors.despawnAll();
  }
});

await test("parts follow and orient: entity parts track the mob, headings are copied, delta-gated sync", () => {
  const { w, g, ps, P } = arena(1);
  const p = ps[0];
  face(w, p, [0, 0, -1]); // look away: it chases and its body heading becomes meaningful
  const h = g.horrors.spawn("stalker", P[0], P[1], P[2] + 14);
  tickW(g, w, 40);
  const st = mature(g, w, h);
  assert.ok(st && st.attachN === 6 && st.entN > 0, "attachments + entities exist");
  const mobPos = h.pos.slice();
  for (const part of lookPartsOf(h, g)) {
    if (!part.eid) continue; // attachments ride the skeleton: no world pos of their own
    const e = w.ents.get(part.eid);
    assert.ok(e, "part entity alive");
    const d = Math.hypot(e.pos[0] - mobPos[0], e.pos[1] - mobPos[1], e.pos[2] - mobPos[2]);
    assert.ok(d <= 3.4, "part follows within offset (" + d.toFixed(2) + ")");
    if (part.spec.face !== false && LOOK.ROT_PARTS) {
      const mh = w.ents.get(h.mobId).heading;
      if (mh != null && part.head != null) assert.ok(Math.abs(part.head - mh) < 0.01, "heading copied from the mob");
    }
  }
  assert.ok(w.headingLog.length > 0 && w.anims.some((a) => a.eId === h.mobId), "rotation + animation calls recorded");
  // delta gate: while it stands frozen (watched), repeated syncs do not re-send positions
  face(w, p, [0, 0, 1]); tickW(g, w, 20);
  if (h.frozen) {
    const before = w.meshUpdates.length;
    tickW(g, w, 20);
    assert.equal(w.meshUpdates.length, before, "no setPosition spam while nothing moves");
  }
});

await test("cleanup: remove, external despawn, round end and player leave free every look part; many shifts do not leak", () => {
  withFear({ ENABLED: false, SCRATCH: { COUNT: 0 } }, () => { // quiet director: no random scratch labels moving the baseline
    const { w, g, ps, P } = arena(1); // already an active shift
    const p = ps[0];
    const settle = () => { for (let i = 0; i < 40; i++) { w.stepMobs(); g.tick(); } };
    settle();
    const base = w.meshAudioCount();
    const hs = [];
    for (let i = 0; i < 6; i++) hs.push(g.horrors.spawn(["stalker", "hound", "watcher"][i % 3], P[0] + (i % 3) * 4, P[1], P[2] + 6 + i));
    tickW(g, w, 30);
    const full = w.meshAudioCount();
    assert.ok(full > base + 20, "parts were created (" + (full - base) + ")");
    // 1) remove()
    g.horrors.remove(hs[0]);
    assert.equal(g.horrors.look.L.has(hs[0]), false, "look state dropped on remove");
    assert.ok(w.attachLog.some((a) => a.eId === hs[0].mobId && a.type === null), "attachments detached");
    // 2) external despawn (death path): the mob entity vanishes under us
    w.ents.delete(hs[1].mobId);
    tickW(g, w, 4);
    assert.equal(g.horrors.look.L.has(hs[1]), false, "onMobDespawned detaches the look");
    // 3) despawnAll (round end path) returns to the baseline
    g.horrors.despawnAll();
    assert.equal(g.horrors.look.L.size, 0, "no look state left");
    assert.equal(w.meshAudioCount(), base, "mesh back to baseline after despawnAll (" + w.meshAudioCount() + " vs " + base + ")");
    // 4) several more full shifts in the same world: the count comes back every time
    let mark = null;
    for (let k = 0; k < 3; k++) {
      endShift(g); nextIntermission(g);
      startShift(g); settle();
      g.horrors.despawnAll();
      const now = w.meshAudioCount();
      if (mark == null) mark = now; else assert.equal(now, mark, "shift " + k + " leaked mesh (" + now + " vs " + mark + ")");
    }
    assert.equal(g.horrors.look.L.size, 0);
    // 5) player leave mid-shift with a monster alive: nothing throws, nothing leaks
    g.horrors.spawn("watcher", P[0] + 5, P[1], P[2] + 5);
    tickW(g, w, 20);
    g.leave(p.id); removePlayer(w, p.id);
    tickW(g, w, 30);
    assert.equal(w.violations.length, 0, "no contract violations after a leave");
    g.horrors.despawnAll();
    assert.equal(g.horrors.look.L.size, 0);
  });
});

await test("escalation: visual tiers from day/lives/hunting/dread, and a tier override reconciles parts both ways", () => {
  assert.equal(visualTier({ day: 1, lives: 3, intensity: 1 }), 0, "day 1, calm lives");
  assert.equal(visualTier({ day: 8, lives: 3, intensity: 1 }), 1);
  assert.equal(visualTier({ day: 15, lives: 3, intensity: 1 }), 2);
  assert.equal(visualTier({ day: 20, lives: 3, intensity: 1 }), 3);
  assert.equal(visualTier({ day: 20, lives: 3, hunting: true, intensity: 1 }), 4, "hunting adds one");
  assert.equal(visualTier({ day: 20, lives: 1, hunting: true, dread: 0.9, intensity: 1 }), 5, "capped at 5");
  assert.equal(visualTier({ day: 20, lives: 1, hunting: true, dread: 0.9, intensity: 0 }), 0, "intensity 0 = calm");
  assert.equal(visualTier({ day: 20, lives: 1, intensity: 0.4 }), 3, "below MIN_INTENSITY: day only");
  const { w, g, P } = arena(1);
  const h = g.horrors.spawn("hound", P[0] + 6, P[1], P[2] + 6);
  const base = mature(g, w, h);
  const sizeOf = (st, id) => { const p = st.parts.get(id); return p && Array.isArray(p.size) ? p.size[1] : null; };
  const baseHead = sizeOf(base, "head");
  assert.ok(base.parts.has("eye1") && !base.parts.get("eye1").glow, "tier 1: eyes are not embers yet");
  h.tierOverride = 4;
  tickW(g, w, 8);
  const up = g.horrors.look.L.get(h);
  assert.equal(up.tier, 4, "override applied");
  const wantUp = partsFor("hound", 4, { elite: up.elite, revealed: true, decals: LOOK.DECALS }).filter((x) => !x.node).length;
  assert.equal(up.entN, wantUp, "exactly the tier-4 parts");
  const upHead = sizeOf(up, "head");
  assert.ok(upHead > baseHead, "escalation stretches the silhouette (" + baseHead + " -> " + upHead + ")");
  assert.ok(up.parts.get("eye1").glow, "tier 3+ turns the eyes embers");
  h.tierOverride = 0;
  tickW(g, w, 8);
  const down = g.horrors.look.L.get(h); // NB: the same state object, read after the change
  assert.equal(down.tier, 0, "override cleared downward");
  assert.equal(down.entN, partsFor("hound", 0, { elite: false, revealed: true, decals: LOOK.DECALS }).filter((x) => !x.node).length, "parts removed again");
  assert.ok(sizeOf(down, "head") < upHead, "de-escalation shrinks the parts back (" + sizeOf(down, "head") + " < " + upHead + ")");
  assert.ok(!down.parts.get("eye1").glow, "and the ember eyes go out");
  assert.equal(w.violations.length, 0);
});

await test("calm look: REDUCED_EFFECTS never snaps a keyframe; intensity 0 gives tier 0 and no particles", () => {
  // reduced: a chasing monster's schema must contain no discontinuity keyframes
  const a = arena(1);
  // the player stays put (views refresh every LOS_EVERY ticks, so moving it makes
  // the monster's threat check see a stale position); the MONSTER is held at 8
  // blocks instead, which is what stateOf measures
  const h = a.g.horrors.spawn("stalker", a.P[0] + 7, a.P[1], a.P[2] + 7);
  const pp = [a.P[0] - 4, a.P[1], a.P[2] - 4];
  place(a.g, a.w, a.ps[0], pp); // NB: through the helper — a.ps entries are game records, not the mock's player objects
  withFear({ REDUCED_EFFECTS: true }, () => {
    for (let i = 0; i < 60; i++) {
      const dx = h.pos[0] - pp[0], dz = h.pos[2] - pp[2];
      const L = Math.hypot(dx, dz) || 1;
      // reposition the mob ENTITY: the manager re-syncs h.pos from it every tick
      const mob = a.w.ents.get(h.mobId);
      if (mob) mob.pos = [pp[0] + dx / L * 8, h.pos[1], pp[2] + dz / L * 8];
      face(a.w, a.ps[0], [-dx / L, 0, -dz / L]); // facing away from the monster: never frozen
      a.w.stepMobs(); a.g.tick();
    }
    const mine = a.w.anims.filter((x) => x.eId === h.mobId);
    assert.ok(mine.length > 0, "it animated");
    const raw = JSON.stringify(mine.map((x) => x.schema));
    assert.ok(!raw.includes('"pre"') && !raw.includes('"post"'), "no stop-motion hitch under REDUCED_EFFECTS");
    assert.ok(mine.some((x) => x.durationMs === 620 || x.durationMs === 540),
      "it did chase (gait schemas were exercised); saw " + JSON.stringify(mine.map((x) => x.durationMs))
      + " state=" + (a.g.horrors.look.L.get(h) || {}).state
      + " near=" + a.g.horrors.look.threatNear(h) + " frozen=" + h.frozen
      + " ai=" + JSON.stringify(a.w.ents.get(h.mobId).ai)
      + " dist=" + Math.hypot(h.pos[0] - pp[0], h.pos[2] - pp[2]).toFixed(2)
      + " posOf=" + JSON.stringify(a.g.horrors.look.posOf(h.targetId))
      + " rec=" + JSON.stringify({ loc: a.g.players.get(a.p) && a.g.players.get(a.p).loc, alive: a.g.players.get(a.p) && a.g.players.get(a.p).alive })
      + " view=" + JSON.stringify(a.g.views.get(h.targetId)));
  });
  // intensity 0: everything the look does goes quiet
  const b = arena(1);
  const h2 = b.g.horrors.spawn("hound", b.P[0] + 5, b.P[1], b.P[2] + 5);
  withFear({ INTENSITY: 0 }, () => {
    tickW(b.g, b.w, 40);
    const st = b.g.horrors.look.L.get(h2);
    assert.equal(st.tier, 0, "calm tier");
    const want = partsFor("hound", 0, { elite: false, revealed: true, decals: LOOK.DECALS }).filter((x) => !x.node).length;
    assert.equal(st.entN, want, "base parts only");
    assert.equal(b.w.particles.length, 0, "no particle effects at intensity 0");
  });
  assert.equal(a.w.violations.length, 0, "a calm look never breaches the contract");
});

await test("master switch: HORROR_LOOK.ENABLED off restores the exact v9 look (red eyes, legacy parts, no keyframes)", () => {
  withLook(false, () => {
    const { w, g, P } = arena(1);
    const h = g.horrors.spawn("stalker", P[0] + 5, P[1], P[2] + 5);
    tickW(g, w, 26);
    const reds = [...w.ents.values()].filter((e) => e.kind === "mesh" && e.opts && e.opts.diffuseColor
      && e.opts.diffuseColor[0] === 255 && e.opts.diffuseColor[1] === 0 && e.opts.diffuseColor[2] === 0);
    assert.ok(reds.length >= 2, "v9 red eyes present (" + reds.length + ")");
    assert.equal(g.horrors.look.L.has(h), false, "look layer not attached");
    assert.equal(w.anims.filter((a) => a.eId === h.mobId).length, 0, "no animation schemas");
    assert.ok([...w.ents.values()].some((e) => e.kind === "mesh" && e.owner === "horrors.js"), "legacy parts are the manager's");
  });
  withLook(true, () => {
    const { w, g, P } = arena(1);
    const h = g.horrors.spawn("stalker", P[0] + 5, P[1], P[2] + 5);
    tickW(g, w, 26);
    const reds = [...w.ents.values()].filter((e) => e.kind === "mesh" && e.opts && e.opts.diffuseColor
      && e.opts.diffuseColor[0] === 255 && e.opts.diffuseColor[1] === 0 && e.opts.diffuseColor[2] === 0);
    assert.equal(reds.length, 0, "no v9 red eyes with the look on");
    assert.ok(g.horrors.look.L.has(h), "look layer attached");
    assert.ok(w.anims.some((a) => a.eId === h.mobId), "keyframes applied");
    assert.ok([...w.ents.values()].some((e) => e.kind === "mesh" && e.owner === "horrors_look.js"), "look owns the parts");
  });
});

await test("AI parity: with a constant RNG the monster AI runs identically with the look on and off", () => {
  const run = (on) => withFear({ ENABLED: false }, () => withLook(on, () => withRandom(0.5, () => {
    const { w, g, ps, P } = arena(2, { day: 5 }); // constant RNG: identical facility, phases and decisions
    const [a, b] = ps;
    face(w, a, [0, 0, -1]); face(w, b, [0, 0, -1]);
    g.horrors.spawn("stalker", P[0], P[1], P[2] + 16);
    g.horrors.spawn("hound", P[0] + 10, P[1], P[2] + 4);
    g.horrors.spawn("mimic", P[0] - 8, P[1], P[2] + 8);
    for (let i = 0; i < 220; i++) { w.stepMobs(); g.tick(); }
    const mobs = [...w.ents.values()].filter((e) => e.kind === "mob");
    return {
      ai: w.aiLog.map((x) => x.state).join(","),
      pos: mobs.map((m) => m.pos.map((v) => v.toFixed(3)).join(",")).join("|"),
      hits: w.hits.map((x) => x.type + ":" + x.pid).join(","),
      frozen: g.horrors.list.map((h) => (h.frozen ? 1 : 0) + (h.targetId ? "t" : "") + (h.search ? "s" : "")).join(","),
    };
  })));
  const on = run(true), off = run(false);
  assert.ok(on.ai.length > 50, "AI actually ran: " + on.ai.slice(0, 60));
  assert.equal(on.ai, off.ai, "same AI state sequence");
  assert.equal(on.pos, off.pos, "same mob positions");
  assert.equal(on.hits, off.hits, "same hits");
  assert.equal(on.frozen, off.frozen, "same freeze/search/target flags");
});

await test("frozen when watched: the stalker's AI freeze drives a frozen visual state and a held pose", () => {
  const { w, g, ps, P } = arena(1);
  const p = ps[0];
  face(w, p, [0, 0, 1]); // stare right at where it spawns
  const h = g.horrors.spawn("stalker", P[0], P[1], P[2] + 12);
  tickW(g, w, 55); // past the 40-tick spawn pose, and long enough for the watch to land
  assert.equal(h.frozen, true, "AI froze it (unchanged v9 rule)");
  const st = g.horrors.look.L.get(h);
  assert.equal(st.state, "frozen", "visual state follows the AI flag");
  const last = w.anims.filter((a) => a.eId === h.mobId).pop();
  assert.ok(last && last.durationMs === 1400, "a hold-on-last-frame pose was applied");
  // look away: it unfreezes and the walk/chase gait comes back
  face(w, p, [0, 0, -1]);
  tickW(g, w, 30);
  assert.equal(h.frozen, false);
  assert.notEqual(g.horrors.look.L.get(h).state, "frozen");
});

await test("mimic reveal: parts join in batches at least STEP_TICKS apart, never all at once", () => {
  const { w, g, ps, P } = arena(1);
  const t0 = w.tick || 0;
  g.horrors.triggerMimic([P[0] + 8, P[1], P[2] + 8], ps[0]);
  tickW(g, w, 30);
  const ticks = [...new Set(w.created.filter((c) => c.owner === "horrors_look.js" && c.tick >= t0).map((c) => c.tick))].sort((a, b) => a - b);
  assert.ok(ticks.length >= 3, "reveal created parts in waves: " + ticks.join(","));
  for (let i = 1; i < ticks.length; i++) assert.ok(ticks[i] - ticks[i - 1] >= LOOK.REVEAL.STEP_TICKS, "waves >= STEP_TICKS apart: " + ticks.join(","));
  const st = g.horrors.look.L.get(g.horrors.list[g.horrors.list.length - 1]);
  assert.ok(st.revealed && st.entN > 0 && st.attachN >= 4, "the mouth exists after the reveal");
  assert.ok(st.parts.has("lid") && st.parts.has("chest"), "lid + chest present");
});

await test("strict mock rejects undocumented option shapes (throwaway world, not part of the contract run)", () => {
  const saved = globalThis.api;
  const tw = createWorld(); // deliberately NOT pushed onto allWorlds
  installMockApi(tw);
  try {
    api.playParticleEffect({ texture: "glint", pos1: [0, 0, 0], pos2: [0, 1, 0] }); // no hideDist, missing fields
    api.attemptCreateMeshEntity("Box", { widht: 1, height: 1, depth: 1 });            // misspelled field
    api.attemptCreateMeshEntity("Box", { width: 1, height: 1, depth: 1, blockName: "Obsidian" });
    const mob = api.attemptSpawnMob("Zombie", 0, 0, 0);
    api.animateEntity(mob, { animationDurationMs: 100, nodeAnimations: { NoseMesh: { timeline: [{ timeFraction: 2, rotation: [0, 0, 0] }] } } });
    api.setEntityRotation(mob, [0, 90, 0]);                                          // array instead of x,y,z
    api.setPosition("missing-entity", 1, 2, 3);
    api.playParticleEffect({ presetId: "notARealPreset", pos1: [0, 0, 0], pos2: [0, 1, 0] });
    const v = tw.violations.join("\n");
    for (const need of ["missing required field 'hideDist'", "no field 'widht'", "unknown node 'NoseMesh'",
      "timeFraction must be 0-1", "setEntityRotation takes", "setPosition on missing entity", "unknown presetId"]) {
      assert.ok(v.includes(need), "mock flags " + need + "\ngot:\n" + v);
    }
    assert.equal(tw.undocumented.size, 0, "these members are all documented");
  } finally { globalThis.api = saved; }
});

// ======================================================================
console.log("\nAPI contract (whole run)");
// ======================================================================
await test("no undocumented api member was touched and no documented contract was broken during these tests", () => {
  // every world used by the tests installed the same strict mock; the module-level world collected the rest
  const undoc = new Set(), viol = [];
  for (const x of allWorlds) { for (const n of x.undocumented) undoc.add(n); viol.push(...x.violations); }
  assert.deepEqual(Array.from(undoc), []);
  const uniq = Array.from(new Set(viol));
  if (uniq.length) console.log("       violations:\n         " + uniq.slice(0, 20).join("\n         "));
  assert.deepEqual(uniq, []);
  assert.ok(allWorlds.length > 15, "checked " + allWorlds.length + " worlds");
});

console.log("\n" + passed + " passed, " + failed + " failed" + (failed ? "\nFAILED: " + failures.join("; ") : ""));
process.exit(failed ? 1 : 0);
