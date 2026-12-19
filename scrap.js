// scrap.js - scrap catalog, item-drop spawning and inventory scanning.
import { CFG } from "./config.js";
import { rint, pick, safe } from "./util.js";

// Non-stackable tools only, so each piece keeps its own value/weight attributes.
// (No armour: players would equip it and get free defence.)
const CATALOG = {
  common: [
    ["Stone Pickaxe", "Rusty Wrench"], ["Stone Axe", "Bent Cleaver"], ["Stone Sword", "Snapped Rebar"],
    ["Iron Axe", "Corroded Cutter"],
  ],
  rare: [
    ["Iron Pickaxe", "Surveyor's Pick"], ["Gold Pickaxe", "Gilded Probe"], ["Gold Axe", "Brass Hatchet"],
    ["Iron Sword", "Containment Rod"],
  ],
  vault: [
    ["Diamond Pickaxe", "Prototype Drill"], ["Moonstone Pickaxe", "Moonstone Core Drill"],
    ["Diamond Sword", "Archive Blade"], ["Gold Sword", "Executive Saber"],
  ],
};
const TIER_LABEL = { common: "Common", rare: "Rare", vault: "Vault-grade" }; // "artifact" is reserved for the collectibles in artifacts.js

export function rollScrap(tier) {
  const t = CFG.SCRAP[tier];
  const [item, name] = pick(CATALOG[tier]);
  const value = rint(t.min, t.max);
  const weight = rint(t.wMin, t.wMax);
  return {
    item,
    attrs: {
      customDisplayName: name + " ($" + value + ")",
      customDescription: TIER_LABEL[tier] + " scrap \u00b7 " + weight + " kg \u00b7 deposit at the Drop-Off",
      customAttributes: { scrap: true, value, weight, tier },
    },
  };
}

export function keycardAttrs() {
  return {
    customDisplayName: CFG.KEYCARD_NAME,
    customDescription: "Opens the facility vault. Consumed on use.",
    customAttributes: { key: true, weight: 0 },
  };
}

/** Registry of live scrap drops so the radar can count them and cleanup can delete them. */
export class Loot {
  constructor() { this.drops = new Map(); } // eid -> [x,y,z]
  spawn(x, y, z, itemName, attrs) {
    const eid = safe(() => api.createItemDrop(x, y, z, itemName, 1, false, attrs, 3600000), null);
    if (eid) this.drops.set(eid, [x, y, z]);
    return eid;
  }
  onPickup(eid) { this.drops.delete(eid); }
  countNear(pos, r) {
    let n = 0;
    const r2 = r * r;
    for (const p of this.drops.values()) {
      const dx = p[0] - pos[0], dy = p[1] - pos[1], dz = p[2] - pos[2];
      if (dx * dx + dy * dy + dz * dz <= r2) n++;
    }
    return n;
  }
  clearAll() {
    for (const eid of this.drops.keys()) safe(() => api.deleteItemDrop(eid));
    this.drops.clear();
  }
}

const INV_SLOTS = 46;

/** Every scrap/key stack in a player's inventory. */
export function scanInventory(pid) {
  const out = [];
  for (let i = 0; i < INV_SLOTS; i++) {
    const it = safe(() => api.getItemSlot(pid, i), null);
    if (!it || !it.attributes) continue;
    const ca = it.attributes.customAttributes;
    if (!ca) continue;
    if (ca.scrap) out.push({ slot: i, kind: "scrap", value: ca.value | 0, weight: ca.weight | 0, tier: ca.tier, art: typeof ca.artifact === "string" ? ca.artifact : null });
    else if (ca.key) out.push({ slot: i, kind: "key", value: 0, weight: 0 });
  }
  return out;
}
export const clearSlot = (pid, slot) => safe(() => api.setItemSlot(pid, slot, "Air", 0), null);
