// artifacts.js - collectible artifacts: spawning, the collection log, rarity-set bonuses and the !log menu.
//
// An artifact is a normal scrap item (so weight, appraisal and quota all work as before) with an extra
// customAttributes.artifact id. It enters a player's log ONLY when they deposit it at the Scrap Drop-Off,
// which only works from the hub, i.e. after extracting alive. Dying or being left behind loses it.
import { CFG } from "./config.js";
import { rint, pick, money, clamp, safe } from "./util.js";
import {
  ARTS, ART_BY_ID, RARITIES, RARITY_BY_ID, MS_BY_DAY, rarityOf, rankOf, hasArt, artUnlockedFor, foundCount, setProgress,
} from "./catalog.js";

const CAT = "log"; // shop category key
const MISSING_IMAGE = "Black Concrete"; // tile image used while an entry is still hidden

export class Artifacts {
  constructor(ctx) {
    this.ctx = ctx;
    this.registered = false;
    this.lastSpawn = []; // [{id, rarity, dist, room}] of the current shift, for debugging / tests
  }

  // ------------------------------------------------------------------ item
  makeItem(art) {
    const r = rarityOf(art);
    const value = rint(r.value[0], r.value[1]);
    const weight = rint(r.kg[0], r.kg[1]);
    return {
      item: art.item,
      attrs: {
        customDisplayName: "[" + r.name.toUpperCase() + "] " + art.name + " ($" + value + ")",
        customDescription: r.name + " artifact \u00b7 " + weight + " kg \u00b7 extract alive and deposit it to log it",
        customAttributes: { scrap: true, value, weight, tier: "artifact", artifact: art.id },
      },
    };
  }

  // ------------------------------------------------------------------ spawning
  /** Earliest team day an artifact can appear. */
  minDayOf(art) { return Math.max(rarityOf(art).minDay, art.minDay || 0); }

  /**
   * Called once when a shift starts. Places this day's artifacts: rarer ones only in rooms far from the elevator and
   * only from their minimum day. Milestone-set artifacts only appear if someone in the lobby has unlocked that set.
   * Returns the placement list.
   */
  spawnShift() {
    const c = this.ctx, fac = c.facility, S = CFG.ARTIFACT_SPAWN, day = c.economy.day;
    this.lastSpawn = [];
    if (!fac.cells || !fac.cells.length) return this.lastSpawn;
    const players = Array.from(c.players.values());
    // |i|+|j| distance from the elevator room (0,0); the start room itself never holds loot
    const rooms = fac.cells.filter((cell) => cell.type !== "start").map((cell) => ({ cell, dist: cell.i + cell.j, vault: cell === fac.vaultCell }));

    const roomsFor = (art) => {
      const r = RARITY_BY_ID.get(art.rarity);
      return rooms.filter((x) => x.dist >= r.minDist && (!x.vault || r.rank >= S.VAULT_MIN_RANK));
    };
    let pool = ARTS.filter((a) => this.minDayOf(a) <= day
      && (a.set === 0 || players.some((p) => p.data.ms.includes(a.set)))
      && roomsFor(a).length > 0);
    if (S.SKIP_OWNED) {
      const wanted = pool.filter((a) => players.some((p) => artUnlockedFor(p.data, a) && !hasArt(p.data, a)));
      if (wanted.length) pool = wanted; // everything else is already logged by everyone present: only fall back if nothing is left
    }

    const count = clamp(S.BASE + Math.floor((day - 1) / S.EXTRA_EVERY), 0, S.MAX);
    for (let n = 0; n < count && pool.length; n++) {
      // rarity first (weights grow with the day), then an artifact of it, then a room far enough away
      const byRarity = RARITIES.map((r) => ({ r, list: pool.filter((a) => a.rarity === r.id) })).filter((x) => x.list.length);
      const weights = byRarity.map((x) => x.r.weight * (1 + x.r.growth * Math.max(0, day - x.r.minDay)));
      let roll = Math.random() * weights.reduce((a, b) => a + b, 0), chosen = byRarity[byRarity.length - 1];
      for (let i = 0; i < byRarity.length; i++) { roll -= weights[i]; if (roll <= 0) { chosen = byRarity[i]; break; } }
      const art = pick(chosen.list);
      pool = pool.filter((a) => a !== art); // one copy of each artifact per shift

      const cand = roomsFor(art);
      const rw = cand.map((x) => (x.vault ? S.VAULT_WEIGHT : 1));
      let rr = Math.random() * rw.reduce((a, b) => a + b, 0), room = cand[cand.length - 1];
      for (let i = 0; i < cand.length; i++) { rr -= rw[i]; if (rr <= 0) { room = cand[i]; break; } }

      const at = fac.floorPoint(room.cell, room.vault);
      const it = this.makeItem(art);
      c.loot.spawn(at[0], at[1], at[2], it.item, it.attrs);
      this.lastSpawn.push({ id: art.id, rarity: art.rarity, dist: room.dist, vault: room.vault, pos: at });
    }
    return this.lastSpawn;
  }

  /** Owner test helper: drop a specific artifact (or a random one) at a position. */
  spawnAt(id, pos) {
    const art = id === "random" ? pick(ARTS) : ART_BY_ID.get(id);
    if (!art) return null;
    const it = this.makeItem(art);
    this.ctx.loot.spawn(pos[0], pos[1], pos[2], it.item, it.attrs);
    return art;
  }

  // ------------------------------------------------------------------ collecting
  /** From Economy.deposit: ids of artifact stacks that were just handed in. */
  onDeposit(p, ids) {
    if (!ids.length) return;
    if (p.loc !== "hub" || !p.alive) return; // extracted alive is the whole rule
    let logged = false;
    for (const id of ids) {
      const art = ART_BY_ID.get(id);
      if (!art) continue; // unknown id (removed from config): it was still appraised as scrap
      if (!artUnlockedFor(p.data, art)) {
        const ms = MS_BY_DAY.get(art.set);
        this.ctx.msg(p.id, art.name + " belongs to the " + (ms ? ms.setName : "Day " + art.set) + " set \u2014 reach Day " + art.set + " to start logging it. It still counted toward quota.", "#ffcc66");
      } else if (hasArt(p.data, art)) {
        this.ctx.msg(p.id, art.name + " is already in your log \u2014 counted toward quota only.", "#aaaaaa");
      } else {
        this.collect(p, art);
        logged = true;
      }
    }
    if (logged) this.ctx.store.save(p.id); // a logged artifact is worth an immediate write
  }

  collect(p, art) {
    const c = this.ctx, d = p.data, r = rarityOf(art);
    d.artifacts.push(art.id);
    p.roundArts++;
    // rarest artifact record: strictly rarer replaces; same rarity keeps the earlier find
    p.newArts.push(art.name + " (" + r.name + ")");
    const cur = ART_BY_ID.get(d.rarest);
    if (!cur || rankOf(art) > rankOf(cur)) {
      if (p.rarestPrev === null) p.rarestPrev = d.rarest; // remembered once per shift; the summary reports the final change
      d.rarest = art.id;
    }
    c.store.markDirty(p.id);
    c.msg(p.id, "\u2605 NEW ARTIFACT LOGGED \u2014 " + art.name + " [" + r.name + "] \u00b7 " + foundCount(d) + "/" + ARTS.length + " found. \"" + art.lore + "\"", r.color);
    safe(() => api.playSound(p.id, "ominousBellHit", 0.7, 1.3 + r.rank * 0.1));
    if (r.rank >= 2) c.broadcast(p.name + " logged the " + r.name + " artifact: " + art.name + "!", r.color);
    this.checkSet(p, r);
  }

  /** Completing every artifact of a rarity pays a one-time cash bonus and unlocks that rarity's title. */
  checkSet(p, r) {
    const d = p.data, prog = setProgress(d, r.id);
    if (prog.have < prog.total || d.sets.includes(r.id)) return;
    d.sets.push(r.id);
    d.cash = clamp(d.cash + r.setBonus, 0, CFG.MAX_CASH);
    p.roundBonus += r.setBonus;
    d.title = r.setTitle.id; // newest title is equipped; !title switches
    p.news.push(r.name + " set complete: +" + money(r.setBonus) + " and the title \"" + r.setTitle.name + "\"");
    this.ctx.msg(p.id, "\u2605\u2605 " + r.name.toUpperCase() + " SET COMPLETE \u2014 bonus " + money(r.setBonus) + " and title \"" + r.setTitle.name + "\" (equipped; !title to change).", r.color);
    this.ctx.broadcast(p.name + " completed the " + r.name + " artifact set and earned the title \"" + r.setTitle.name + "\"!", r.color);
    this.ctx.store.markDirty(p.id);
    this.ctx.progress.applyNameTag(p);
  }

  // ------------------------------------------------------------------ log menu
  /** Create the global tiles once; they start hidden ("???") and are revealed per player. */
  register() {
    if (this.registered) return;
    this.registered = true;
    ARTS.forEach((a, i) => {
      safe(() => api.createShopItem(CAT, a.id, {
        image: MISSING_IMAGE, customTitle: "???", description: "Not found yet.", canBuy: false, buyButtonText: "Not found",
        sortPriority: 1000 - (rankOf(a) * 100 + i),
      }));
    });
  }

  setsLine(d) {
    return RARITIES.map((r) => { const s = setProgress(d, r.id); return r.name + " " + s.have + "/" + s.total + (d.sets.includes(r.id) ? " \u2713" : ""); }).join(" \u00b7 ");
  }

  /** Redraw this player's tiles. Found entries show their real name; missing ones stay "???". */
  drawLog(p) {
    this.register();
    const d = p.data;
    safe(() => api.configureShopCategoryForPlayer(p.id, CAT, {
      customTitle: "Log " + foundCount(d) + "/" + ARTS.length, sortPriority: 0, description: this.setsLine(d),
    }));
    for (const a of ARTS) {
      const r = rarityOf(a);
      if (hasArt(d, a)) {
        safe(() => api.updateShopItemForPlayer(p.id, CAT, a.id, {
          image: a.item, customTitle: a.name, isSelected: true, canBuy: false, buyButtonText: "Logged",
          description: r.name + " artifact \u00b7 \"" + a.lore + "\"" + (a.set ? " \u00b7 " + (MS_BY_DAY.get(a.set) || {}).setName + " set" : ""),
        }));
      } else {
        const locked = !artUnlockedFor(d, a);
        safe(() => api.updateShopItemForPlayer(p.id, CAT, a.id, {
          image: MISSING_IMAGE, customTitle: "???", isSelected: false, canBuy: false, buyButtonText: locked ? "Locked" : "Not found",
          description: locked
            ? r.name + " \u00b7 locked \u2014 reach Day " + a.set + " (best day survived) to start finding this set."
            : r.name + " \u00b7 not found yet \u2014 extract alive and deposit it at the Drop-Off.",
        }));
      }
    }
  }

  /** !log / L key / Log button */
  open(p) {
    if (p.loc !== "hub") return this.ctx.msg(p.id, "Open your artifact log in the Safe Zone (or use !log text anywhere).", "#ff8888");
    this.ctx.shop.register();
    this.ctx.shop.refresh(p, true); // also redraws the log tiles
    safe(() => api.openShop(p.id, false, CAT));
  }

  /** Text version of the log, for chat (works anywhere). Missing entries are hidden as ???. */
  showText(p) {
    const d = p.data, c = this.ctx;
    c.msg(p.id, "\u2014 ARTIFACT LOG " + foundCount(d) + "/" + ARTS.length + " \u2014", "#ffd700");
    for (const r of RARITIES) {
      const all = ARTS.filter((a) => a.rarity === r.id);
      const s = setProgress(d, r.id);
      const names = all.map((a) => (hasArt(d, a) ? a.name : "???")).join(", ");
      c.msg(p.id, r.name + " " + s.have + "/" + s.total + (d.sets.includes(r.id) ? " \u2713 set bonus claimed" : " \u00b7 set bonus " + money(r.setBonus)) + ": " + names, r.color);
    }
  }
}
