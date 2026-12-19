// index.js - entry point. Only file that assigns Bloxd callbacks.
// THE BACKROOMS CO. - Co-op Extraction Horror
import { Game } from "./game.js";

const game = new Game();

// If the sandbox ever runs low on memory, shed the biggest allocations (pending builds, cleanup record)
// and keep ticking, instead of failing every single tick.
tick = () => {
  try { game.tick(); }
  catch (e) {
    if (String(e && e.message || e).indexOf("memory") >= 0) game.shedMemory();
    else throw e;
  }
};

onPlayerJoin = (playerId) => { game.join(playerId); };
onPlayerLeave = (playerId) => { game.leave(playerId); };
doPeriodicSave = () => { game.store.flushAll(); game.round.saveLb(); };
onClose = () => { game.store.flushAll(); game.round.saveLb(); };

onPlayerChat = (playerId, chatMessage) => game.admin.chat(playerId, chatMessage);

// Interactions: pads, chests, elevator, vault door, Shop coin. Right-click is primary; left-click also works (mobile friendly).
// A targeted pad/chest wins; otherwise a held Shop coin opens the Shop.
// A scene (title room / elevator) claims the input first, then a click aimed at Dobbs, then pads, then the Shop coin.
const use = (playerId, x, y, z, target) => game.sceneInput(playerId) || game.story.interact(playerId, target) || game.interactAt(playerId, x, y, z) || game.shop.useHeld(playerId);
onPlayerAttemptAltAction = (playerId, x, y, z, block, target) => (use(playerId, x, y, z, target) ? "preventAction" : undefined);
onPlayerAltAction = (playerId, x, y, z, block, target) => { use(playerId, x, y, z, target); };
onPlayerClick = (playerId, wasAltClick, x, y, z, block, target) => { use(playerId, x, y, z, target); };

// Native shop menu
onPlayerBoughtShopItem = (playerId, categoryKey, itemKey) => { game.shop.bought(playerId, categoryKey, itemKey); };
onPlayerToggledShopMenu = (playerId, isOpen) => {
  const p = game.players.get(playerId);
  if (p && isOpen) game.shop.refresh(p, true);
};
// The Shop coin can't be thrown away
onPlayerDropItem = (playerId, x, y, z, itemName) => (itemName === "Gold Coin" ? "preventDrop" : undefined);
onPlayerAttemptOpenChest = (playerId, x, y, z) => (game.interactAt(playerId, x, y, z) ? "preventOpen" : undefined);

onPlayerPressedButton = (playerId, buttonId) => {
  const p = game.players.get(playerId);
  if (!p) return;
  if (buttonId === "scene_go") return game.sceneInput(playerId);
  if (buttonId === "skip") return game.flyby.stop(playerId);
  if (buttonId === "shop") return game.shop.open(p);
  if (buttonId === "log") return game.artifacts.open(p);
  if (buttonId === "ability") {
    game.hiding.release(p, "Your ability gave you away!");
    game.classes.press(p);
  }
};

onPlayerJump = (playerId) => {
  const p = game.players.get(playerId);
  if (p && p.loc === "facility") {
    const pos = api.getPosition(playerId);
    if (pos) p.noise = { pos, until: game.tickN + 30 };
  }
};

// Co-op: no friendly fire; god mode cancels everything.
onPlayerDamagingOtherPlayer = (attacker, damaged) => {
  const p = game.players.get(damaged);
  if (!p || p.god || game.players.has(attacker)) return "preventDamage";
};
onMobDamagingPlayer = (mob, damaged, dmg) => {
  const p = game.players.get(damaged);
  if (!p) return;
  // a monster that didn't see you get into the closet can't hurt you there
  if (p.god || game.hiding.isHiddenFrom(damaged, mob)) return "preventDamage";
  p.damaged = true;
  game.scares.fire(p); // first hit in a while: it gets in your face
};
onAttemptKillPlayer = (killed) => {
  const p = game.players.get(killed);
  return p ? game.round.downed(p) : undefined;
};
onRespawnRequest = () => game.hub.spawn;

onMobDespawned = (mobId) => { game.horrors.onMobDespawned(mobId); };
onPlayerPickedUpItem = (playerId, itemName, amount, eid) => {
  game.loot.onPickup(eid);
  const p = game.players.get(playerId);
  if (p) p.weightDirty = true;
};
onInventoryUpdated = (playerId) => {
  const p = game.players.get(playerId);
  if (p) p.weightDirty = true;
};
