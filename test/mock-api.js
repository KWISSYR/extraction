// test/mock-api.js - a mocked Bloxd World Code API for running the game headless in Node.
//
// It is deliberately strict about the documented contract (github.com/Bloxdy/code-api):
//  - touching an api member that is not in API_REFERENCE.md is recorded in world.undocumented and behaves as undefined
//    (calling it throws TypeError, like the real sandbox would);
//  - db values must be string | number, keys must be strings;
//  - setClientOption keys must exist in CLIENT_OPTIONS.md, entity settings in ENTITY_SETTINGS.md;
//  - shop tile / category fields must be fields of ShopItem / ShopCategoryConfig; tile images must be valid item names;
//  - dropped / given items must be valid item names;
//  - mesh entities: type must be a MeshType, opts must be fields of the documented opts type with sane ranges,
//    and creation respects the documented 400 mesh+audio cap (returns null past it);
//  - updateEntityNodeMeshAttachment: one of the 6 named nodes, MeshType or null to detach, documented opts;
//  - animateEntity: AnimationSchema shape (README ANIMATION SCHEMA TYPES) - named nodes, timeFraction 0-1,
//    rotations as points / {pre,post} discontinuities, scale clamped -16..16;
//  - playParticleEffect: presetId from PARTICLES.md, or the full TempParticleSystemOpts (README) incl. required
//    hideDist and a texture from the PARTICLES.md texture list;
//  - setEntityRotation takes (id, x, y, z) numbers; setPosition on a missing entity is a violation.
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
// MESH_ENTITY_DOCS.md / README MeshEntityOpts
const MESH_TYPES = new Set(["Box", "BloxdBlock", "Person", "Leaderboard", "ParticleEmitter"]);
const NODES = new Set(["TorsoNode", "HeadMesh", "ArmRightMesh", "ArmLeftMesh", "LegLeftMesh", "LegRightMesh"]);
const COMMON_KEYS = new Set(["hideDist", "meshOffset", "autoRotate", "lineToEId"]);
const BOX_KEYS = new Set([...COMMON_KEYS, "width", "height", "depth", "diffuseColor", "emissiveColor", "backFaceCulling", "texture", "faceUV", "animateTexture"]);
const BLOCK_KEYS = new Set([...COMMON_KEYS, "blockName", "size", "enchantmentTier"]);
// PARTICLES.md
const PARTICLE_TEXTURES = new Set(["arrow", "bubble", "critical_hit", "drift", "effect_5", "fishingFishSilhouette", "generic_2", "glint", "heart",
  "pixel_puff_6", "scary_face", "snowflake", "soul_0", "square_particle"]);
const PARTICLE_PRESETS = new Set(["brainRot", "stomp", "fertiliser", "bonemeal", "mobTameSuccess", "mobTameFailure", "mobCatch", "spawnCaughtMob",
  "mobFeedDefault", "mobFeedSuperliked", "mobFeedLike", "mobFeedNeutral", "mobFeedDisliked", "mobDeath", "mobDeathSoul", "boardShopSuccess",
  "mobSpawnerBlockFail", "mobSpawnerBlockPassive", "mobSpawnerBlockNeutral", "mobSpawnerBlockHostile", "mobSpawnOrb", "aura",
  "yellowFirecrackerSmall", "yellowFirecrackerLarge", "whiteFirecrackerSmall", "whiteFirecrackerLarge", "redFirecrackerSmall", "redFirecrackerLarge",
  "purpleFirecrackerSmall", "purpleFirecrackerLarge", "pinkFirecrackerSmall", "pinkFirecrackerLarge", "orangeFirecrackerSmall", "orangeFirecrackerLarge",
  "magentaFirecrackerSmall", "magentaFirecrackerLarge", "limeFirecrackerSmall", "limeFirecrackerLarge", "lightGrayFirecrackerSmall", "lightGrayFirecrackerLarge",
  "lightBlueFirecrackerSmall", "lightBlueFirecrackerLarge", "greenFirecrackerSmall", "greenFirecrackerLarge", "grayFirecrackerSmall", "grayFirecrackerLarge",
  "cyanFirecrackerSmall", "cyanFirecrackerLarge", "brownFirecrackerSmall", "brownFirecrackerLarge", "blueFirecrackerSmall", "blueFirecrackerLarge",
  "blackFirecrackerSmall", "blackFirecrackerLarge", "defaultFirecrackerSmall", "defaultFirecrackerLarge", "mango", "speedInner", "speedOuter",
  "damageReductionInner", "damageReductionOuter", "damageInner", "damageOuter", "invisibleInner", "invisibleOuter", "jumpBoostInner", "jumpBoostOuter",
  "knockbackInner", "knockbackOuter", "poisonedInner", "poisonedOuter", "slownessInner", "slownessOuter", "weaknessInner", "weaknessOuter",
  "cleansedInner", "cleansedOuter", "instantDamageInner", "instantDamageOuter", "healthRegenInner", "healthRegenOuter", "healingPulseInner",
  "healingPulseOuter", "instantHealthInner", "instantHealthOuter", "hasteInner", "hasteOuter", "shieldInner", "shieldOuter", "doubleJumpInner",
  "doubleJumpOuter", "heatResistanceInner", "heatResistanceOuter", "thiefInner", "thiefOuter", "xRayVisionInner", "xRayVisionOuter",
  "miningYieldInner", "miningYieldOuter", "brainRotInner", "brainRotOuter", "auraInner", "auraOuter", "wallClimbingInner", "wallClimbingOuter",
  "airWalkInner", "airWalkOuter", "pickpocketerInner", "pickpocketerOuter", "lifestealInner", "lifestealOuter", "bouncinessInner", "bouncinessOuter",
  "blindnessInner", "blindnessOuter", "poopyInner", "poopyOuter", "glowingInner", "glowingOuter", "nightVisionInner", "nightVisionOuter"]);

export const isItemName = (n) => ITEMS.has(n);

/** First non-mock frame basename: which game module created this entity (budget attribution). */
function ownerOf() {
  const lines = (new Error().stack || "").split("\n");
  for (const line of lines) {
    const m = line.match(/([A-Za-z0-9_.-]+\.js):\d+:\d+/);
    if (m && m[1] !== "mock-api.js") return m[1];
  }
  return "?";
}
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isVec = (v, n) => Array.isArray(v) && v.length === n && v.every(isNum);
const isRgb = (v) => isVec(v, 3) || isVec(v, 4);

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
    // redesign observability: rotations, headings, attachments, animation schemas, ai transitions, particles
    rotLog: [], headingLog: [], attachLog: [], anims: [], aiLog: [], particles: [], meshUpdates: [], created: [],
    stepMobs() { stepMobs(this); },
    /** live mesh + audio entities (documented hard cap: 400) */
    meshAudioCount() { let n = 0; for (const e of this.ents.values()) if (e.kind === "mesh" || e.kind === "audio") n++; return n; },
    /** live mesh entities of one mesh type within r blocks of pos (nearest-100-per-kind accounting) */
    kindCountWithin(type, pos, r) {
      let n = 0;
      for (const e of this.ents.values()) {
        if (e.kind !== "mesh" || e.type !== type) continue;
        if (Math.hypot(e.pos[0] - pos[0], e.pos[1] - pos[1], e.pos[2] - pos[2]) <= r) n++;
      }
      return n;
    },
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
    if (d > 1.2) {
      const k = Math.min(sp, d - 1.2) / d;
      e.pos = [e.pos[0] + dx * k, e.pos[1], e.pos[2] + dz * k];
      e.heading = Math.atan2(dx, dz) * 180 / Math.PI; // mock convention: degrees (what the look layer's probe detects)
    }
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

function checkMeshOpts(type, opts, bad, where) {
  if (!opts || typeof opts !== "object") return bad(where + ": opts must be an object for " + type);
  const keys = type === "Box" ? BOX_KEYS : type === "BloxdBlock" ? BLOCK_KEYS : COMMON_KEYS;
  for (const k of Object.keys(opts)) if (!keys.has(k)) bad(where + ": " + type + " opts have no field '" + k + "'");
  if (opts.hideDist !== undefined && (!isNum(opts.hideDist) || opts.hideDist < 0)) bad(where + ": hideDist must be a number >= 0");
  if (type === "Box") {
    for (const k of ["width", "height", "depth"]) if (!isNum(opts[k]) || opts[k] <= 0) bad(where + ": Box " + k + " must be a number > 0");
    if (opts.diffuseColor !== undefined && !isRgb(opts.diffuseColor)) bad(where + ": diffuseColor must be [r,g,b]");
    if (opts.emissiveColor !== undefined && !isRgb(opts.emissiveColor)) bad(where + ": emissiveColor must be [r,g,b]");
  } else if (type === "BloxdBlock") {
    if (typeof opts.blockName !== "string" || !BLOCKS.has(opts.blockName)) bad(where + ": unknown blockName '" + opts.blockName + "'");
    const s = opts.size;
    if (!(isNum(s) && s > 0) && !(isVec(s, 3) && s.every((v) => v > 0))) bad(where + ": size must be a number > 0 or [w,h,d]");
  }
}

function checkLerpPoint(p, bad, where) {
  if (isVec(p, 3)) return;
  if (p && typeof p === "object" && p.point !== undefined) return checkLerpPoint(p.point, bad, where);
  if (p && typeof p === "object" && p.pre !== undefined && p.post !== undefined) {
    if (!isVec(p.pre, 3)) bad(where + ": pre must be [x,y,z]");
    if (!isVec(p.post, 3)) bad(where + ": post must be [x,y,z]");
    if (p.lerpMode !== undefined && !["linear", "catmull-rom-spline"].includes(p.lerpMode)) bad(where + ": unknown lerpMode");
    return;
  }
  bad(where + ": rotation/position must be [x,y,z], {point} or {pre,post}");
}
function checkAnimSchema(s, bad, where) {
  if (!s || typeof s !== "object") return bad(where + ": schema must be an object");
  if (!isNum(s.animationDurationMs) || s.animationDurationMs <= 0) bad(where + ": animationDurationMs must be a number > 0");
  if (s.loop !== undefined && typeof s.loop !== "boolean" && s.loop !== "hold-on-last-frame") bad(where + ": loop must be boolean or 'hold-on-last-frame'");
  if (s.nodeAnimations !== undefined) {
    if (!s.nodeAnimations || typeof s.nodeAnimations !== "object") return bad(where + ": nodeAnimations must be an object");
    for (const [node, na] of Object.entries(s.nodeAnimations)) {
      if (!NODES.has(node)) bad(where + ": unknown node '" + node + "'");
      if (!na || !Array.isArray(na.timeline)) { bad(where + ": " + node + " needs a timeline array"); continue; }
      for (const kf of na.timeline) {
        if (!kf || !isNum(kf.timeFraction) || kf.timeFraction < 0 || kf.timeFraction > 1) bad(where + ": " + node + " keyframe timeFraction must be 0-1");
        if (kf.rotation !== undefined) checkLerpPoint(kf.rotation, bad, where + " " + node);
        if (kf.position !== undefined) checkLerpPoint(kf.position, bad, where + " " + node);
        if (kf.scale !== undefined) {
          const sc = isVec(kf.scale, 3) ? kf.scale : (kf.scale && kf.scale.point) || null;
          if (!sc || sc.some((v) => v < -16 || v > 16)) bad(where + ": " + node + " scale must be within -16..16");
        }
      }
    }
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
    setOtherEntitySetting: (pid, other, setting, value) => {
      if (!ENTITY_SETTINGS.has(setting)) bad("unknown entity setting '" + setting + "'");
      w.otherSettings.push({ pid, other, setting, value, tick: w.tick || 0 });
    },
    attemptCreateAudioEntity: (x, y, z, name, vol, opts) => {
      if (typeof vol !== "number" || vol < 0 || vol > 1) bad("audio entity volume must be 0-1, got " + vol);
      if (opts && opts.rate !== undefined && (opts.rate < 0.5 || opts.rate > 4)) bad("audio entity rate must be 0.5-4");
      if (w.meshAudioCount() >= 400) return null; // documented cap (audio entities count too)
      const id = "audio" + w.nextId++; w.ents.set(id, { id, kind: "audio", pos: [x, y, z], name, vol, opts, owner: ownerOf() }); return id;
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
    setPosition: (id, x, y, z) => {
      const p = w.players.get(id) || w.ents.get(id);
      if (!p) { bad("setPosition on missing entity " + id); return; }
      if (!isNum(x) || !isNum(y) || !isNum(z)) { bad("setPosition coordinates must be numbers"); return; }
      p.pos = [x, y, z];
      if (p.kind === "mesh") w.meshUpdates && w.meshUpdates.push && w.meshUpdates.push({ id, tick: w.tick || 0 });
    },
    getPlayerFacingInfo: (pid) => { const p = pl(pid); return { camPos: [p.pos[0], p.pos[1] + 1.6, p.pos[2]], dir: (p.dir || [0, 0, 1]).slice(), angleDir: null, moveHeading: 0 }; },
    playSound: (pid, name, vol, rate, opts) => {
      if (typeof vol !== "number" || vol < 0 || vol > 1) bad("playSound volume must be 0-1, got " + vol + " (" + name + ")");
      if (typeof rate !== "number" || rate < 0.5 || rate > 4) bad("playSound rate must be 0.5-4, got " + rate + " (" + name + ")");
      w.sounds.push({ pid, name, vol, rate, opts, tick: w.tick || 0 }); },
    applyEffect: (pid, name, ms, opts) => { w.effects.push({ pid, name, ms }); },
    shakePlayerCamera: (pid, amt, ms) => { w.shakes.push({ pid, amt, ms }); },
    sendFlyingMiddleMessage: (pid, text) => { w.flying.push({ pid, text: JSON.stringify(text) }); },
    setMobAiState: (id, state, args, opts) => {
      const e = w.ents.get(id);
      if (!e) { bad("setMobAiState on missing mob " + id); return; }
      e.ai = { state, args };
      w.aiLog.push({ id, state, tick: w.tick || 0 });
    },
    getMobAiState: (id) => {
      const e = w.ents.get(id);
      if (!e || e.kind !== "mob") { bad("getMobAiState on missing mob " + id); return { state: "idle", params: null }; }
      return { state: e.ai ? e.ai.state : "idle", params: e.ai ? e.ai.args : null };
    },
    despawnMob: (id) => { w.ents.delete(id); },
    deleteMeshEntity: (id) => { w.ents.delete(id); },
    isPlayerCrouching: (pid) => !!pl(pid).crouch,
    checkValid: (id) => w.players.has(id) || w.ents.has(id),
    getHealth: () => 100,
    attemptSpawnMob: (type, x, y, z) => { const id = "mob" + w.nextId++; w.ents.set(id, { id, kind: "mob", type, pos: [x, y, z], ai: null, atts: new Map(), owner: ownerOf() }); return id; },
    attemptCreateMeshEntity: (type, opts, name) => {
      if (!MESH_TYPES.has(type)) { bad("attemptCreateMeshEntity unknown MeshType '" + type + "'"); return null; }
      checkMeshOpts(type, opts, bad, "attemptCreateMeshEntity");
      if (w.meshAudioCount() >= 400) return null; // documented cap (400 mesh entities incl. audio)
      const id = "mesh" + w.nextId++;
      const owner = ownerOf();
      w.ents.set(id, { id, kind: "mesh", type, pos: [0, 0, 0], text: name, opts, owner });
      w.created.push({ id, type, owner, tick: w.tick || 0 });
      return id;
    },
    // ---- redesign surface (all documented) ----
    updateEntityNodeMeshAttachment: (eId, node, type, opts, off, rot) => {
      const e = w.players.get(eId) || w.ents.get(eId);
      if (!e) { bad("updateEntityNodeMeshAttachment on missing entity " + eId); return; }
      if (!NODES.has(node)) { bad("updateEntityNodeMeshAttachment unknown node '" + node + "'"); return; }
      if (type !== null && type !== undefined && !MESH_TYPES.has(type)) { bad("attachment unknown MeshType '" + type + "'"); return; }
      if (!e.atts) e.atts = new Map();
      if (type === null || type === undefined) { e.atts.delete(node); }
      else {
        checkMeshOpts(type, opts, bad, "attachment");
        if (off !== undefined && off !== null && !isVec(off, 3)) bad("attachment offset must be [x,y,z]");
        if (rot !== undefined && rot !== null && !isVec(rot, 3)) bad("attachment rotation must be [x,y,z]");
        e.atts.set(node, { type, opts, off: off || [0, 0, 0], rot: rot || [0, 0, 0] });
      }
      w.attachLog.push({ eId, node, type, tick: w.tick || 0 });
    },
    animateEntity: (eId, schema, opts) => {
      const e = w.players.get(eId) || w.ents.get(eId);
      if (!e) { bad("animateEntity on missing entity " + eId); return; }
      checkAnimSchema(schema, bad, "animateEntity");
      e.anim = schema;
      w.anims.push({ eId, nodes: schema && schema.nodeAnimations ? Object.keys(schema.nodeAnimations) : [], durationMs: schema && schema.animationDurationMs, schema, tick: w.tick || 0 });
    },
    setEntityRotation: (eId, x, y, z) => {
      const e = w.players.get(eId) || w.ents.get(eId);
      if (!e) { bad("setEntityRotation on missing entity " + eId); return; }
      if (!isNum(x) || !isNum(y) || !isNum(z)) { bad("setEntityRotation takes (entityId, xRotation, yRotation, zRotation) as numbers"); return; }
      e.rot = [x, y, z];
      w.rotLog.push({ eId, rot: [x, y, z], tick: w.tick || 0 });
    },
    getEntityRotation: (eId) => { const e = w.players.get(eId) || w.ents.get(eId); return e && e.rot ? e.rot.slice() : (e ? [0, 0, 0] : null); },
    setEntityHeading: (eId, h) => {
      const e = w.players.get(eId) || w.ents.get(eId);
      if (!e) { bad("setEntityHeading on missing entity " + eId); return; }
      if (!isNum(h)) { bad("setEntityHeading heading must be a number"); return; }
      e.heading = h;
      w.headingLog.push({ eId, h, tick: w.tick || 0 });
    },
    getEntityHeading: (eId) => { const e = w.players.get(eId) || w.ents.get(eId); return e ? (e.heading ?? null) : null; },
    playParticleEffect: (opts) => {
      if (!opts || typeof opts !== "object") { bad("playParticleEffect opts must be an object"); return; }
      if (opts.presetId !== undefined) {
        if (!PARTICLE_PRESETS.has(opts.presetId)) bad("playParticleEffect unknown presetId '" + opts.presetId + "'");
        if (!isVec(opts.pos1, 3) || !isVec(opts.pos2, 3)) bad("preset playParticleEffect needs pos1 and pos2");
        w.particles.push({ presetId: opts.presetId, tick: w.tick || 0 });
        return;
      }
      // TempParticleSystemOpts (README): every field documented, hideDist required, texture from PARTICLES.md
      for (const k of ["texture", "minLifeTime", "maxLifeTime", "minEmitPower", "maxEmitPower", "minSize", "maxSize",
        "gravity", "velocityGradients", "colorGradients", "blendMode", "dir1", "dir2", "pos1", "pos2", "manualEmitCount", "hideDist"]) {
        if (opts[k] === undefined) bad("playParticleEffect missing required field '" + k + "'");
      }
      if (opts.texture !== undefined && !PARTICLE_TEXTURES.has(opts.texture)) bad("playParticleEffect unknown texture '" + opts.texture + "'");
      if (opts.hideDist !== undefined && (!isNum(opts.hideDist) || opts.hideDist < 0)) bad("playParticleEffect hideDist must be a number >= 0");
      for (const k of ["minLifeTime", "maxLifeTime", "minEmitPower", "maxEmitPower", "minSize", "maxSize", "manualEmitCount"]) {
        if (opts[k] !== undefined && !isNum(opts[k])) bad("playParticleEffect " + k + " must be a number");
      }
      if (isNum(opts.minLifeTime) && isNum(opts.maxLifeTime) && opts.minLifeTime > opts.maxLifeTime) bad("playParticleEffect minLifeTime > maxLifeTime");
      if (isNum(opts.minSize) && isNum(opts.maxSize) && opts.minSize > opts.maxSize) bad("playParticleEffect minSize > maxSize");
      for (const k of ["gravity", "dir1", "dir2", "pos1", "pos2"]) if (opts[k] !== undefined && !isVec(opts[k], 3)) bad("playParticleEffect " + k + " must be [x,y,z]");
      if (opts.blendMode !== undefined && ![0, 1, 2].includes(opts.blendMode)) bad("playParticleEffect blendMode must be 0, 1 or 2");
      if (opts.colorGradients !== undefined && (!Array.isArray(opts.colorGradients) || opts.colorGradients.some((g) => !g || g.timeFraction === undefined || !isRgb(g.minColor)))) {
        bad("playParticleEffect colorGradients need timeFraction + minColor [r,g,b,a]");
      }
      w.particles.push({ texture: opts.texture, tick: w.tick || 0 });
    },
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
