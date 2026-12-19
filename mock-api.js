// test/mock-api.js - a mocked Bloxd World Code API for running the game headless in Node.
//
// It is deliberately strict about the documented contract (github.com/Bloxdy/code-api):
//  - touching an api member that is not in API_REFERENCE.md is recorded in world.undocumented and behaves as undefined
//    (calling it throws TypeError, like the real sandbox would);
//  - db values must be string | number, keys must be strings;
//  - setClientOption keys must exist in CLIENT_OPTIONS.md, entity settings in ENTITY_SETTINGS.md;
//  - shop tile / category fields must be fields of ShopItem / ShopCategoryConfig; tile images must be valid item names;
//  - dropped / given items must be valid item names.
// Every breach lands in world.violations. Persistence (player + lobby db) lives in the world object, so a test can
// "restart the server" by constructing a new Game against the same world.
import fs from "node:fs";

const read = (f) => fs.readFileSync(new URL("./docs/" + f, import.meta.url), "utf8").split("\n").map((s) => s.trim()).filter(Boolean);
const DOC_METHODS = new Set(read("api_methods.txt"));
const CLIENT_OPTS = new Set(read("client_opts.txt"));
const ENTITY_SETTINGS = new Set(read("entity_set.txt"));
const ITEMS = new Set(read("ITEM_NAMES.txt"));
const BLOCKS = new Set(read("BLOCK_NAMES.txt").filter((l) => !l.startsWith("#")).map((l) => l.replace(/\s*\[.*$/, "")));
const SHOP_ITEM_KEYS = new Set(["image", "cost", "currency", "amount", "imageColour", "canBuy", "isSelected", "buyButtonText", "customTitle", "description",
  "onBoughtMessage", "redDot", "forceRemoveRedDot", "badge", "userInput", "enchant", "sell", "sortPriority", "hidden", "ifHyperRankUnsold", "ifHyperRankSold"]);
const SHOP_CAT_KEYS = new Set(["autoSelectCategory", "customTitle", "redDot", "forceRemoveRedDot", "sortPriority", "description", "smp", "loadout", "bedwars"]);
const DOC_PROPS = new Set(["ownerDbId"]);
// CLIENT_OPTIONS.md: gameCamera (CameraSettings) and dialogue shapes
const CAM_MODES = new Set(["default", "fixed", "follow", "path", "frame"]);
const CAM_KEYS = new Set(["mode", "position", "lookAt", "lookDirection", "fov", "playerLook", "playerFacing", "transition", "letterbox", "hideHud", "blendInMs",
  "keyframes", "loop", "target", "offset", "offsetSpace", "avoidTerrain", "anchor", "targets", "viewElevation", "viewHeading", "padding", "closestDistance", "furthestDistance"]);
const DIALOGUE_KEYS = new Set(["line", "speakerName", "voice", "animateIn"]);
const VOICES = new Set(["soft", "regular", "dark", "high-pitched", "gruff", "lively", "posh", "mechanical"]);

export const isItemName = (n) => ITEMS.has(n);

export function createWorld() {
  return {
    players: new Map(), accounts: new Map(),
    blocks: new Map(), drops: new Map(), nextId: 1,
    playerDb: new Map(), lobbyDb: new Map(),
    messages: [], broadcasts: [], clientOpts: new Map(), nameTags: new Map(),
    shopItems: new Map(), shopCats: new Map(), shopOverrides: new Map(), shopOpened: [],
    used: new Set(), undocumented: new Set(), violations: [], dbMaxLen: 0,
    ownerDbId: null,
    // entities other than players: mobs (with a tiny movement simulation) and mesh entities (labels, scare faces, monster parts)
    ents: new Map(), entSettings: new Map(), otherSettings: [], camLog: [], sounds: [], effects: [], shakes: [], flying: [], hits: [], onHit: null,
    stepMobs() { stepMobs(this); },
  };
}

const MOB_SPEED = 0.2; // blocks per tick (4 blocks/s) for walking; chasing / running are faster
function stepMobs(w) {
  for (const e of w.ents.values()) {
    if (e.kind !== "mob" || !e.ai) continue;
    const { state, args } = e.ai;
    let to = null, sp = MOB_SPEED;
    if (state === "chasing") { const t = w.players.get(args && args.targetId); if (t) { to = t.pos; sp = 0.3; } }
    else if (state === "walkingToPosition") { to = args && args.pos; sp = 0.13; }
    else if (state === "runningToPosition") { to = args && args.pos; sp = 0.4; }
    if (!to) continue;
    const dx = to[0] - e.pos[0], dz = to[2] - e.pos[2], d = Math.hypot(dx, dz);
    if (d > 1.2) { const k = Math.min(sp, d - 1.2) / d; e.pos = [e.pos[0] + dx * k, e.pos[1], e.pos[2] + dz * k]; }
    if (state === "chasing" && d < 2.4 && w.onHit && (w.tick || 0) >= (e.nextHit || 0)) {
      e.nextHit = (w.tick || 0) + 20;
      w.hits.push({ mob: e.id, pid: args.targetId, type: e.type, tick: w.tick || 0 });
      w.onHit(e.id, args.targetId);
    }
  }
  w.tick = (w.tick || 0) + 1;
}

function checkCamera(v, bad) {
  if (!v || typeof v !== "object") return bad("gameCamera must be an object");
  for (const k of Object.keys(v)) if (!CAM_KEYS.has(k)) bad("gameCamera has no field '" + k + "'");
  if (!CAM_MODES.has(v.mode)) bad("gameCamera mode '" + v.mode + "' is not documented");
  if (v.mode === "fixed" && !v.position) bad("fixed camera needs a position");
  if (v.mode === "fixed" && !v.lookAt && !v.lookDirection) bad("fixed camera needs lookAt or lookDirection");
  if (v.mode === "path" && (!Array.isArray(v.keyframes) || !v.keyframes.length || v.keyframes.some((k) => typeof k.timeMs !== "number" || !k.position))) bad("path camera needs keyframes with timeMs and position");
  if (v.transition) {
    const t = v.transition;
    for (const k of ["outMs", "inMs"]) if (t[k] !== undefined && (t[k] < 200 || t[k] > 5000)) bad("transition." + k + " must be 200-5000 ms, got " + t[k]);
    if (t.holdMs !== undefined && (t.holdMs < 0 || t.holdMs > 5000)) bad("transition.holdMs must be 0-5000");
  }
}

export function installMockApi(w) {
  const bad = (msg) => w.violations.push(msg);
  const pl = (pid) => { const p = w.players.get(pid); if (!p) throw new Error("no such player " + pid); return p; };
  const dbKey = (pid, key) => pl(pid).dbId + "|" + key;
  const checkDb = (key, value) => {
    if (typeof key !== "string") bad("db key not a string: " + key);
    if (typeof value !== "string" && typeof value !== "number") bad("db value must be string|number, got " + typeof value + " for " + key);
    if (typeof value === "string") w.dbMaxLen = Math.max(w.dbMaxLen, value.length);
  };
  const checkItem = (n, where) => { if (!ITEMS.has(n)) bad("invalid item name '" + n + "' in " + where); };
  // shop tile images are item or block names (blocks are holdable items in Bloxd; the existing shop already uses "Block of Iron")
  const checkImage = (n, where) => { if (!ITEMS.has(n) && !BLOCKS.has(n)) bad("invalid image '" + n + "' in " + where); };

  const impl = {
    // ---- identity ----
    getPlayerDbId: (pid) => pl(pid).dbId,
    getEntityName: (pid) => pl(pid).name,
    playerIsLoggedIn: (pid) => pl(pid).loggedIn,
    getPlayerIds: () => Array.from(w.players.keys()),
    // ---- persistent db ----
    getPlayerDbValue: (pid, key) => { const v = w.playerDb.get(dbKey(pid, key)); return v === undefined ? null : v; },
    setPlayerDbValue: (pid, key, value) => { checkDb(key, value); w.playerDb.set(dbKey(pid, key), value); },
    getLobbyDbValue: (key) => { const v = w.lobbyDb.get(key); return v === undefined ? null : v; },
    setLobbyDbValue: (key, value) => { checkDb(key, value); w.lobbyDb.set(key, value); },
    // ---- chat / ui ----
    sendMessage: (pid, text, opts) => { w.messages.push({ pid, text: typeof text === "string" ? text : JSON.stringify(text), opts }); },
    broadcastMessage: (text, opts) => { w.broadcasts.push({ text: typeof text === "string" ? text : JSON.stringify(text), opts }); },
    setClientOption: (pid, key, value) => {
      if (!CLIENT_OPTS.has(key)) bad("unknown client option '" + key + "'");
      if (key === "gameCamera") checkCamera(value, bad);
      if (key === "dialogue" && value !== null) {
        if (typeof value !== "object") bad("dialogue must be an object or null");
        else {
          for (const k of Object.keys(value)) if (!DIALOGUE_KEYS.has(k)) bad("dialogue has no field '" + k + "'");
          if (typeof value.line !== "string") bad("dialogue.line must be a string");
          if (value.voice !== undefined && !VOICES.has(value.voice)) bad("unknown dialogue voice '" + value.voice + "'");
        }
      }
      if (key === "gameCamera") w.camLog.push({ pid, value, tick: w.tick || 0 });
      w.clientOpts.set(pid + "|" + key, value);
    },
    getClientOption: (pid, key) => w.clientOpts.get(pid + "|" + key),
    setTargetedPlayerSettingForEveryone: (pid, setting, value, includeNew) => {
      if (!ENTITY_SETTINGS.has(setting)) bad("unknown entity setting '" + setting + "'");
      if (typeof includeNew !== "boolean") bad("includeNewJoiners must be boolean");
      if (setting === "nameTagInfo") w.nameTags.set(pid, value);
      const es = w.entSettings.get(pid) || {}; es[setting] = value; w.entSettings.set(pid, es);
    },
    setOtherEntitySetting: (pid, other, setting, value) => { if (!ENTITY_SETTINGS.has(setting)) bad("unknown entity setting '" + setting + "'"); w.otherSettings.push({ pid, other, setting, value }); },
    attemptCreateAudioEntity: (x, y, z, name, vol, opts) => {
      if (typeof vol !== "number" || vol < 0 || vol > 1) bad("audio entity volume must be 0-1, got " + vol);
      if (opts && opts.rate !== undefined && (opts.rate < 0.5 || opts.rate > 4)) bad("audio entity rate must be 0.5-4");
      const id = "audio" + w.nextId++; w.ents.set(id, { id, kind: "audio", pos: [x, y, z], name, vol, opts }); return id;
    },
    deleteAudioEntity: (id) => { w.ents.delete(id); },
    updateAudioEntity: (id, o) => { const e = w.ents.get(id); if (e) Object.assign(e, o); },
    setVelocity: (id, x, y, z) => { const p = w.players.get(id); if (p) p.vel = [x, y, z]; },
    // ---- shop ----
    createShopItem: (cat, key, item) => {
      for (const k of Object.keys(item)) if (!SHOP_ITEM_KEYS.has(k)) bad("ShopItem has no field '" + k + "'");
      checkImage(item.image, "createShopItem image");
      w.shopItems.set(cat + "|" + key, { ...item });
      for (const k of Array.from(w.shopOverrides.keys())) if (k.endsWith("|" + cat + "|" + key)) w.shopOverrides.delete(k);
    },
    updateShopItemForPlayer: (pid, cat, key, patch) => {
      for (const k of Object.keys(patch)) if (!SHOP_ITEM_KEYS.has(k)) bad("ShopItem has no field '" + k + "'");
      if (patch.image !== undefined) checkImage(patch.image, "updateShopItemForPlayer image");
      if (!w.shopItems.has(cat + "|" + key)) bad("updateShopItemForPlayer on a tile that was never created: " + cat + "/" + key);
      const k = pid + "|" + cat + "|" + key;
      w.shopOverrides.set(k, { ...(w.shopOverrides.get(k) || {}), ...patch });
    },
    configureShopCategoryForPlayer: (pid, cat, cfg) => {
      for (const k of Object.keys(cfg)) if (!SHOP_CAT_KEYS.has(k)) bad("ShopCategoryConfig has no field '" + k + "'");
      w.shopCats.set(pid + "|" + cat, { ...(w.shopCats.get(pid + "|" + cat) || {}), ...cfg });
    },
    openShop: (pid, toggle, cat) => { w.shopOpened.push({ pid, toggle, cat }); },
    // ---- items ----
    createItemDrop: (x, y, z, name, amount, isLarge, attrs, life) => {
      checkItem(name, "createItemDrop");
      if (typeof amount !== "number") bad("createItemDrop amount");
      const eid = "drop" + w.nextId++;
      w.drops.set(eid, { eid, pos: [x, y, z], name, amount, attrs });
      return eid;
    },
    deleteItemDrop: (eid) => { w.drops.delete(eid); },
    getItemSlot: (pid, i) => { const s = pl(pid).inv[i]; return s ? { name: s.name, amount: s.amount, attributes: s.attrs || {} } : null; },
    setItemSlot: (pid, i, name, amount, attrs) => {
      if (name === "Air") { pl(pid).inv[i] = null; return; }
      checkItem(name, "setItemSlot"); pl(pid).inv[i] = { name, amount, attrs };
    },
    giveItem: (pid, name, amount, attrs) => {
      checkItem(name, "giveItem");
      const inv = pl(pid).inv; const i = inv.findIndex((s) => !s);
      if (i < 0) return 0; inv[i] = { name, amount: amount || 1, attrs }; return amount || 1;
    },
    clearInventory: (pid) => { pl(pid).inv.fill(null); },
    getInventoryItemAmount: (pid, name) => pl(pid).inv.filter((s) => s && s.name === name).reduce((a, s) => a + s.amount, 0),
    getHeldItem: () => null,
    // ---- world / entities ----
    getBlock: (x, y, z) => w.blocks.get(x + "," + y + "," + z) || "Air",
    setBlock: (x, y, z, name) => { if (typeof name !== "string") bad("setBlock name"); w.blocks.set(x + "," + y + "," + z, name); },
    getPosition: (id) => { const p = w.players.get(id) || w.ents.get(id); return p ? p.pos.slice() : null; },
    setPosition: (id, x, y, z) => { const p = w.players.get(id) || w.ents.get(id); if (p) p.pos = [x, y, z]; },
    getPlayerFacingInfo: (pid) => { const p = pl(pid); return { camPos: [p.pos[0], p.pos[1] + 1.6, p.pos[2]], dir: (p.dir || [0, 0, 1]).slice() }; },
    playSound: (pid, name, vol, rate, opts) => {
      if (typeof vol !== "number" || vol < 0 || vol > 1) bad("playSound volume must be 0-1, got " + vol + " (" + name + ")");
      if (typeof rate !== "number" || rate < 0.5 || rate > 4) bad("playSound rate must be 0.5-4, got " + rate + " (" + name + ")");
      w.sounds.push({ pid, name, vol, rate, opts, tick: w.tick || 0 }); },
    applyEffect: (pid, name, ms, opts) => { w.effects.push({ pid, name, ms }); },
    shakePlayerCamera: (pid, amt, ms) => { w.shakes.push({ pid, amt, ms }); },
    sendFlyingMiddleMessage: (pid, text) => { w.flying.push({ pid, text: JSON.stringify(text) }); },
    setMobAiState: (id, state, args, opts) => { const e = w.ents.get(id); if (e) e.ai = { state, args }; },
    despawnMob: (id) => { w.ents.delete(id); },
    deleteMeshEntity: (id) => { w.ents.delete(id); },
    isPlayerCrouching: (pid) => !!pl(pid).crouch,
    checkValid: (id) => w.players.has(id) || w.ents.has(id),
    getHealth: () => 100,
    attemptSpawnMob: (type, x, y, z) => { const id = "mob" + w.nextId++; w.ents.set(id, { id, kind: "mob", type, pos: [x, y, z], ai: null }); return id; },
    attemptCreateMeshEntity: (type, opts, text) => { const id = "mesh" + w.nextId++; w.ents.set(id, { id, kind: "mesh", type, pos: [0, 0, 0], text, opts }); return id; },
  };

  const api = new Proxy({}, {
    get(_, name) {
      if (typeof name !== "string") return undefined;
      w.used.add(name);
      if (DOC_PROPS.has(name)) return w[name];
      if (!DOC_METHODS.has(name)) { w.undocumented.add(name); return undefined; }
      if (impl[name]) return impl[name];
      return () => undefined; // documented but irrelevant to these tests: harmless no-op
    },
  });
  globalThis.api = api;
  return api;
}

/** Register a player the way the platform would, then fire the game's join callback. */
export function addPlayer(w, name, { account = name, loggedIn = false } = {}) {
  const id = "p" + w.nextId++;
  w.players.set(id, { id, name, dbId: "db_" + account, loggedIn, pos: [0, 100, 0], inv: new Array(46).fill(null) });
  return id;
}
export function removePlayer(w, id) { w.players.delete(id); }

/** Simulate the engine's pickup of a dropped item (keeps attributes, fires onPlayerPickedUpItem). */
export function pickUp(w, game, pid, eid) {
  const d = w.drops.get(eid);
  if (!d) throw new Error("no drop " + eid);
  const inv = w.players.get(pid).inv, i = inv.findIndex((s) => !s);
  inv[i] = { name: d.name, amount: d.amount, attrs: d.attrs };
  w.drops.delete(eid);
  game.loot.onPickup(eid);
  const p = game.players.get(pid); if (p) p.weightDirty = true;
  return i;
}
