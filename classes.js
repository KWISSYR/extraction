// classes.js - 5 classes, active abilities, permanent upgrades, stat application, shop actions.
import { CFG } from "./config.js";
import { UPGRADE_IDS, CLASS_IDS } from "./store.js";
import { safe, secs, money, vnorm, vdist, clamp, isValid } from "./util.js";

export const CLASSES = {
  scout:    { name: "Scout",    price: 0,     icon: "Compass",      cd: CFG.FEAR.RADAR.CD, ability: "Motion Radar",
              desc: "+10% speed. Motion Radar (" + CFG.FEAR.RADAR.CD + "s): a vague warning about nearby movement + the exact scrap left within 30 blocks. It can be wrong." },
  hauler:   { name: "Hauler",   price: 1200,  icon: "Iron Chestplate", cd: 0, ability: null,
              desc: "+20% personal cash on deposits and 40% less scrap weight slowdown. (Passive)" },
  medic:    { name: "Medic",    price: 3500,  icon: "Medkit",       cd: 16, ability: "Adrenaline Syringe",
              desc: "Adrenaline Syringe (16s): heals a nearby teammate (or you) + 4s speed burst." },
  engineer: { name: "Engineer", price: 7500,  icon: "Block of Iron", cd: 22, ability: "Reinforced Barricade",
              desc: "Reinforced Barricade (22s): iron/obsidian wall for 8s." },
  exorcist: { name: "Exorcist", price: 15000, icon: "Moonstone",    cd: 28, ability: "Banishing Flare",
              desc: "Banishing Flare (28s): freezes every monster within 10 blocks for 4s." },
};

export const UPGRADES = {
  boots:   { name: "Stamina Boots",       costs: [500, 1250, 3000, 7000, 15000],   desc: "+4% movement speed per tier" },
  suit:    { name: "Reinforced Suit",     costs: [750, 1800, 4200, 9500, 20000],   desc: "+10 max HP per tier" },
  scanner: { name: "Scanner Calibration", costs: [1000, 2500, 6000, 12000, 25000], desc: "+6% scrap appraisal per tier" },
};

export class Classes {
  constructor(ctx) { this.ctx = ctx; }

  // ---------- stats ----------
  speedFor(p) {
    const t = p.data.tiers;
    let s = 1 + 0.04 * t.boots;
    if (p.data.cls === "scout") s *= 1.1;
    const penalty = clamp(p.weight * CFG.WEIGHT_SPEED_PENALTY * (p.data.cls === "hauler" ? 0.6 : 1), 0, CFG.WEIGHT_PENALTY_CAP);
    s *= 1 - penalty;
    if (p.god) s *= CFG.GOD_SPEED;
    return s;
  }
  maxHpFor(p) { return CFG.BASE_MAX_HP + 10 * p.data.tiers.suit; }

  applySpeed(p) { safe(() => api.setClientOption(p.id, "speedMultiplier", this.speedFor(p))); }

  applyStats(p, healFull = false) {
    const hp = this.maxHpFor(p);
    safe(() => api.setClientOption(p.id, "speedMultiplier", this.speedFor(p)));
    safe(() => api.setClientOption(p.id, "maxHealth", hp));
    safe(() => api.setClientOption(p.id, "initialHealth", hp));
    if (healFull) safe(() => api.setHealth(p.id, hp, undefined, true));
    const c = CLASSES[p.data.cls];
    const buttons = c.ability ? [{ id: "ability", icon: c.icon, keycode: "KeyQ", description: c.ability + " (Q)" }] : [];
    if (p.loc === "hub") {
      buttons.push({ id: "shop", icon: "Gold Coin", keycode: "KeyG", description: "Shop (G)" });
      buttons.push({ id: "log", icon: "Book", keycode: "KeyL", description: "Artifact Log (L)" });
    }
    safe(() => api.setClientOption(p.id, "customButtons", buttons));
  }

  // ---------- shop actions (Shop menu / chat) ----------
  chooseClass(p, id) {
    const c = CLASSES[id];
    if (!c) return;
    const d = p.data;
    if (!d.unlocked.includes(id)) {
      if (!this.ctx.economy.spend(p, c.price)) return this.ctx.msg(p.id, c.name + " costs " + money(c.price) + " (you have " + money(d.cash) + "). " + c.desc, "#ffcc66");
      d.unlocked.push(id);
      this.ctx.msg(p.id, "Unlocked " + c.name + "!", "#7CFC00");
    }
    d.cls = id;
    this.ctx.store.markDirty(p.id);
    this.ctx.msg(p.id, "Class: " + c.name + " \u2014 " + c.desc, "#aaddff");
    if (p.loc === "hub") this.applyStats(p, true);
  }

  buyUpgrade(p, id) {
    const u = UPGRADES[id];
    if (!u) return;
    const t = p.data.tiers[id];
    if (t >= u.costs.length) return this.ctx.msg(p.id, u.name + " is maxed out.", "#ffcc66");
    const cost = u.costs[t];
    if (!this.ctx.economy.spend(p, cost)) return this.ctx.msg(p.id, u.name + " tier " + (t + 1) + " costs " + money(cost) + " \u2014 you have " + money(p.data.cash) + ". (" + u.desc + ")", "#ffcc66");
    p.data.tiers[id] = t + 1;
    this.ctx.store.markDirty(p.id);
    this.ctx.msg(p.id, u.name + " \u2192 tier " + (t + 1) + "/5. " + u.desc, "#7CFC00");
    this.applyStats(p, p.loc === "hub");
  }

  // ---------- abilities ----------
  press(p) {
    const c = CLASSES[p.data.cls];
    if (!c.ability) return this.ctx.msg(p.id, c.name + " has a passive only.", "#cccccc");
    if (p.loc !== "facility" || !p.alive) return this.ctx.msg(p.id, "Abilities only work inside the facility.", "#cccccc");
    const now = this.ctx.tickN;
    const ready = p.cd[p.data.cls] || 0;
    if (now < ready) return this.ctx.msg(p.id, c.ability + " ready in " + Math.ceil((ready - now) / 20) + "s", "#cccccc");
    p.cd[p.data.cls] = now + secs(c.cd);
    p.noise = { pos: safe(() => api.getPosition(p.id), null), until: now + 40 }; // abilities are loud
    ({ scout: () => this.radar(p), medic: () => this.syringe(p), engineer: () => this.barricade(p), exorcist: () => this.flare(p) })[p.data.cls]();
  }

  radar(p) {
    const pos = api.getPosition(p.id);
    const near = this.ctx.horrors.nearest(pos, CFG.FEAR.RADAR.FAR);
    const scrap = this.ctx.loot.countNear(pos, 30);
    p.scans++;
    const R = CFG.FEAR.RADAR;
    let mon;
    if (!R.VAGUE) mon = near ? Math.round(near.d) + " blocks" : "none within 30";
    else if (near) mon = near.d < R.NEAR ? "VERY CLOSE" : near.d < R.MID ? "close" : "far off"; // a bucket, never a number
    else mon = Math.random() < R.FAKE_CHANCE ? "something, far off" : "quiet"; // and occasionally a blip with nothing behind it
    api.sendFlyingMiddleMessage(p.id, ["RADAR  \u00b7  movement: " + mon + "  \u00b7  scrap: " + scrap], 100, 3500);
    this.ctx.msg(p.id, "Motion Radar \u2014 movement: " + mon + " | scrap within 30 blocks: " + scrap, "#66ffcc");
    safe(() => api.playSound(p.id, "zapAccent1", 0.5, 1.4));
    safe(() => api.playParticleEffect({
      texture: "glint", pos1: [pos[0] - 1, pos[1] + 0.2, pos[2] - 1], pos2: [pos[0] + 1, pos[1] + 1.8, pos[2] + 1],
      dir1: [-3, 0, -3], dir2: [3, 1, 3], minLifeTime: 0.3, maxLifeTime: 0.8, minEmitPower: 3, maxEmitPower: 6,
      minSize: 0.2, maxSize: 0.4, gravity: [0, 0, 0], manualEmitCount: 40, blendMode: 2, hideDist: 24,
      velocityGradients: [{ timeFraction: 0, factor: 1, factor2: 1 }],
      colorGradients: [{ timeFraction: 0, minColor: [60, 255, 200, 1], maxColor: [120, 255, 255, 1] }],
    }));
  }

  syringe(p) {
    const pos = api.getPosition(p.id);
    let target = null, best = 2;
    for (const q of this.ctx.players.values()) {
      if (q.id === p.id || q.loc !== "facility" || !q.alive) continue;
      const qp = safe(() => api.getPosition(q.id), null);
      if (!qp || vdist(qp, pos) > 7) continue;
      const frac = safe(() => api.getHealth(q.id), 100) / this.maxHpFor(q);
      if (frac < 0.999 && frac < best) { best = frac; target = q; }
    }
    const who = target || p;
    safe(() => api.applyHealthChange(who.id, 45));
    safe(() => api.applyEffect(who.id, "Speed", 4000, { inbuiltLevel: 1 }));
    if (who !== p) { safe(() => api.applyEffect(p.id, "Speed", 4000, { inbuiltLevel: 1 })); p.healed++; this.ctx.msg(who.id, p.name + " stabbed you with an Adrenaline Syringe!", "#ff99cc"); }
    this.ctx.msg(p.id, who === p ? "Syringe used on yourself." : "Syringe used on " + who.name + ".", "#ff99cc");
    const wp = safe(() => api.getPosition(who.id), pos);
    safe(() => api.playParticleEffect({ presetId: "instantHealthInner", pos1: [wp[0] - 0.5, wp[1], wp[2] - 0.5], pos2: [wp[0] + 0.5, wp[1] + 2, wp[2] + 0.5] }));
  }

  barricade(p) {
    const pos = api.getPosition(p.id);
    const f = api.getPlayerFacingInfo(p.id).dir;
    const h = vnorm([f[0], 0, f[2]]);
    if (h[0] === 0 && h[2] === 0) return;
    const cx = pos[0] + h[0] * 3, cz = pos[2] + h[2] * 3, y0 = Math.floor(pos[1]);
    const placed = [], queue = [];
    for (let w = -2; w <= 2; w++) {
      for (let hh = 0; hh < 3; hh++) {
        const x = Math.floor(cx + -h[2] * w), z = Math.floor(cz + h[0] * w), y = y0 + hh;
        const key = x + "," + y + "," + z;
        if (placed.some((q) => q.key === key)) continue;
        if (safe(() => api.getBlock(x, y, z), "") !== "Air") continue;
        const block = (w + hh) % 2 === 0 ? "Block of Iron" : "Obsidian";
        placed.push({ key, x, y, z, block });
        queue.push([x, y, z, block]);
      }
    }
    this.ctx.queue.setMany(queue);
    p.barricades++;
    this.ctx.msg(p.id, "Barricade deployed \u2014 lasts 8 seconds.", "#cccccc");
    safe(() => api.playSound(p.id, "stone1", 0.9, 0.7));
    // Despawn on the tick scheduler, through the same build queue; only remove what's still ours.
    this.ctx.sched.after(secs(8), () => {
      const rm = placed.filter((q) => api.getBlock(q.x, q.y, q.z) === q.block).map((q) => [q.x, q.y, q.z, "Air"]);
      this.ctx.queue.setMany(rm);
    });
  }

  flare(p) {
    const pos = api.getPosition(p.id);
    const n = this.ctx.horrors.stunAround(pos, 10, secs(4));
    p.stuns += n;
    this.ctx.msg(p.id, n ? "Banishing Flare froze " + n + " monster(s)!" : "Flare fired \u2014 nothing in range.", "#ffffaa");
    safe(() => api.playSound(p.id, "ominousBellHit", 0.8, 1.5, { playerIdOrPos: pos, maxHearDist: 30 }));
    safe(() => api.playParticleEffect({
      texture: "glint", pos1: [pos[0] - 0.5, pos[1] + 0.5, pos[2] - 0.5], pos2: [pos[0] + 0.5, pos[1] + 1.5, pos[2] + 0.5],
      dir1: [-9, -1, -9], dir2: [9, 6, 9], minLifeTime: 0.4, maxLifeTime: 1.1, minEmitPower: 6, maxEmitPower: 12,
      minSize: 0.5, maxSize: 1.1, gravity: [0, 0, 0], manualEmitCount: 120, blendMode: 2, hideDist: 26,
      velocityGradients: [{ timeFraction: 0, factor: 1, factor2: 1 }],
      colorGradients: [{ timeFraction: 0, minColor: [255, 255, 255, 1], maxColor: [255, 255, 170, 1] }],
    }));
  }
}
