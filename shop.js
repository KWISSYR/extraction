// shop.js - the only place to buy/equip classes and upgrades. Uses Bloxd's native shop menu.
// Prices and ownership stay in classes.js / economy.js; this file only draws and dispatches.
import { safe, money } from "./util.js";
import { CLASSES, UPGRADES } from "./classes.js";
import { CLASS_IDS, UPGRADE_IDS } from "./store.js";
import { foundCount } from "./catalog.js";

const TOKEN = "Gold Coin";
const TOKEN_ATTRS = {
  customDisplayName: "Company Shop",
  customDescription: "Click or right-click while holding to open the Shop.",
  customAttributes: { shop: true },
};
const UPGRADE_ICONS = { boots: "Iron Boots", suit: "Iron Chestplate", scanner: "Name Tag" };

export class Shop {
  constructor(ctx) { this.ctx = ctx; this.registered = false; }

  /** Create the global tiles once; per-player state is layered on with updateShopItemForPlayer. */
  register() {
    if (this.registered) return;
    this.registered = true;
    CLASS_IDS.forEach((id, i) => safe(() => api.createShopItem("classes", id,
      { image: CLASSES[id].icon, customTitle: CLASSES[id].name, description: CLASSES[id].desc, sortPriority: 100 - i })));
    UPGRADE_IDS.forEach((id, i) => safe(() => api.createShopItem("upgrades", id,
      { image: UPGRADE_ICONS[id], customTitle: UPGRADES[id].name, description: UPGRADES[id].desc, sortPriority: 100 - i })));
  }

  // ---------- hotbar token ----------
  slotOfToken(pid) {
    for (let i = 0; i < 46; i++) {
      const it = safe(() => api.getItemSlot(pid, i), null);
      if (it && it.attributes && it.attributes.customAttributes && it.attributes.customAttributes.shop) return i;
    }
    return -1;
  }
  giveToken(p) {
    if (this.slotOfToken(p.id) >= 0) return;
    for (let i = 9; i >= 0; i--) { // last free hotbar slot
      const it = safe(() => api.getItemSlot(p.id, i), null);
      if (!it || it.name === "Air") {
        safe(() => api.setItemSlot(p.id, i, TOKEN, 1, TOKEN_ATTRS));
        return;
      }
    }
  }
  takeToken(p) {
    const i = this.slotOfToken(p.id);
    if (i >= 0) safe(() => api.setItemSlot(p.id, i, "Air", 0));
  }

  /** Called from click / alt-action. True if the player was holding the token. */
  useHeld(pid) {
    const p = this.ctx.players.get(pid);
    if (!p) return false;
    const held = safe(() => api.getHeldItem(pid), null);
    if (!held || held.name !== TOKEN) return false;
    if (this.ctx.tickN - p.lastShop >= 8) { p.lastShop = this.ctx.tickN; this.open(p); }
    return true;
  }

  open(p) {
    if (p.loc !== "hub") return this.ctx.msg(p.id, "The Shop is only open in the Safe Zone.", "#ff8888");
    this.register();
    this.refresh(p, true);
    safe(() => api.openShop(p.id, false, "classes"));
  }

  /** Redraw this player's tiles, but only if something they display has changed. */
  refresh(p, force = false) {
    this.register();
    const d = p.data;
    const sig = [d.cash, d.cls, d.unlocked.join(), UPGRADE_IDS.map((u) => d.tiers[u]).join(), p.loc, foundCount(d), d.ms.length, d.sets.length].join("|");
    if (!force && sig === p.shopSig) return;
    p.shopSig = sig;
    const inHub = p.loc === "hub";
    this.ctx.artifacts.drawLog(p); // Log tab: found entries revealed, the rest "???"

    safe(() => api.configureShopCategoryForPlayer(p.id, "classes", { customTitle: "Classes - " + money(d.cash), sortPriority: 2 }));
    safe(() => api.configureShopCategoryForPlayer(p.id, "upgrades", { customTitle: "Upgrades - " + money(d.cash), sortPriority: 1 }));

    for (const id of CLASS_IDS) {
      const c = CLASSES[id];
      const owned = d.unlocked.includes(id), equipped = d.cls === id, affordable = this.ctx.economy.canAfford(p, c.price);
      safe(() => api.updateShopItemForPlayer(p.id, "classes", id, {
        isSelected: equipped,
        canBuy: inHub && !equipped && (owned || affordable),
        buyButtonText: equipped ? "Equipped" : owned ? "Equip" : affordable ? "Buy " + money(c.price) : "Need " + money(c.price),
        description: (equipped ? "[EQUIPPED] " : owned ? "[OWNED] " : "[" + money(c.price) + "] ") + c.desc,
      }));
    }
    for (const id of UPGRADE_IDS) {
      const u = UPGRADES[id], t = d.tiers[id], maxed = t >= u.costs.length;
      const cost = maxed ? 0 : u.costs[t], affordable = !maxed && this.ctx.economy.canAfford(p, cost);
      safe(() => api.updateShopItemForPlayer(p.id, "upgrades", id, {
        customTitle: u.name + " " + t + "/" + u.costs.length,
        canBuy: inHub && affordable,
        buyButtonText: maxed ? "Maxed" : affordable ? "Buy " + money(cost) : "Need " + money(cost),
        description: "Owned tier " + t + "/" + u.costs.length + ". " + u.desc,
      }));
    }
  }

  /** onPlayerBoughtShopItem. Re-checks everything server side. */
  bought(pid, category, item) {
    const p = this.ctx.players.get(pid);
    if (!p || (category !== "classes" && category !== "upgrades")) return;
    if (p.loc !== "hub") return this.ctx.msg(pid, "The Shop is only open in the Safe Zone.", "#ff8888");
    if (category === "classes") this.ctx.classes.chooseClass(p, item);
    else this.ctx.classes.buyUpgrade(p, item);
    this.refresh(p, true);
  }
}
