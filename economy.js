// economy.js - team quota, deposits, personal cuts, contracts.
import { CFG } from "./config.js";
import { pick, rint, money, safe } from "./util.js";
import { scanInventory, clearSlot } from "./scrap.js";

export const CONTRACTS = [
  { id: "hv", classes: null, text: "Extract 3 High-Value Items", goal: 3, done: (p) => p.hiValueItems >= 3, prog: (p) => p.hiValueItems + "/3" },
  { id: "clean", classes: null, text: "Survive without taking damage", goal: 1, done: (p) => !p.damaged, prog: (p) => (p.damaged ? "failed" : "so far so good") },
  { id: "bank", classes: null, text: "Deposit $250 of scrap", goal: 250, done: (p) => p.roundDeposited >= 250, prog: (p) => money(p.roundDeposited) + "/$250" },
  { id: "heal", classes: ["medic"], text: "Heal a teammate", goal: 1, done: (p) => p.healed >= 1, prog: (p) => p.healed + "/1" },
  { id: "banish", classes: ["exorcist"], text: "Stun 3 monsters with Banishing Flare", goal: 3, done: (p) => p.stuns >= 3, prog: (p) => p.stuns + "/3" },
  { id: "scan", classes: ["scout"], text: "Use the Motion Radar 3 times", goal: 3, done: (p) => p.scans >= 3, prog: (p) => p.scans + "/3" },
  { id: "wall", classes: ["engineer"], text: "Deploy 2 Reinforced Barricades", goal: 2, done: (p) => p.barricades >= 2, prog: (p) => p.barricades + "/2" },
  { id: "haul", classes: ["hauler"], text: "Deposit $400 of scrap", goal: 400, done: (p) => p.roundDeposited >= 400, prog: (p) => money(p.roundDeposited) + "/$400" },
];

export class Economy {
  constructor(ctx) {
    this.ctx = ctx;
    this.day = 1;
    this.lives = CFG.LIVES.MAX;
    this.baseQuota = CFG.QUOTA_TABLE[0];
    this.deposited = 0;
    this.load();
  }
  /** Day and lives are lobby-wide and saved together, so a rejoin or restart never refills them. */
  load() {
    const d = safe(() => api.getLobbyDbValue("bz_day"), null);
    if (d && Number(d) >= 1) this.day = Math.floor(Number(d));
    // Saves from before lives existed have no bz_lives: they start with a full set.
    const l = Number(safe(() => api.getLobbyDbValue("bz_lives"), null));
    this.lives = Number.isFinite(l) && l >= 1 ? Math.min(CFG.LIVES.MAX, Math.floor(l)) : CFG.LIVES.MAX;
    this.baseQuota = this.quotaForDay(this.day);
  }
  save() {
    safe(() => api.setLobbyDbValue("bz_day", this.day));
    safe(() => api.setLobbyDbValue("bz_lives", this.lives));
  }

  quotaForDay(day) {
    let q = CFG.QUOTA_TABLE[Math.min(day, CFG.QUOTA_TABLE.length) - 1];
    for (let d = CFG.QUOTA_TABLE.length + 1; d <= day; d++) q = Math.floor(q * CFG.QUOTA_GROWTH);
    return q;
  }
  get quota() {
    if (this.quotaOverride) return this.quotaOverride;
    let q = this.baseQuota;
    if (CFG.QUOTA_PER_PLAYER) q *= Math.max(1, Math.ceil(this.ctx.activeCount() / CFG.QUOTA_PLAYERS_PER_UNIT));
    return q;
  }
  newRound() { this.deposited = 0; this.quotaOverride = 0; }

  /**
   * Round finished. Quota met => next day. Quota missed => the team loses 1 life and retries the same day;
   * losing the last life resets to day 1 and restores every life. Player deaths never cost a life.
   * `participated` = at least one player deployed this shift; an empty shift is voided (no life lost).
   */
  settle(participated = true) {
    const out = { ok: this.deposited >= this.quota, dayBefore: this.day, lifeLost: false, reset: false, voided: false };
    if (out.ok) {
      this.day++;
    } else if (!participated) {
      out.voided = true;
    } else {
      out.lifeLost = true;
      this.lives--;
      if (this.lives <= 0) { out.reset = true; this.day = 1; this.lives = CFG.LIVES.MAX; }
    }
    out.dayAfter = this.day;
    out.lives = this.lives;
    this.baseQuota = this.quotaForDay(this.day);
    this.save();
    return out;
  }

  assignContract(p) {
    const pool = CONTRACTS.filter((c) => !c.classes || c.classes.includes(p.data.cls));
    p.contract = pick(pool);
    p.contractReward = rint(CFG.CONTRACT_MIN, CFG.CONTRACT_MAX);
    p.contractDone = false;
  }

  // ---------- spending (used by the Shop and !class / !buy) ----------
  canAfford(p, cost) { return p.data.cash >= cost; }
  /** Deduct personal cash. Returns false (and changes nothing) if they can't pay. */
  spend(p, cost) {
    if (!this.canAfford(p, cost)) return false;
    p.data.cash -= cost;
    this.ctx.store.markDirty(p.id);
    return true;
  }

  scannerMult(p) { return 1 + 0.06 * p.data.tiers.scanner; }
  cutMult(p) { return p.data.cls === "hauler" ? 1.2 : 1; }

  /** Scrap Drop-Off: 100% of appraised value to team quota, 35% (x1.2 hauler) personal cash. */
  deposit(p) {
    if (this.ctx.round.state !== "active") return this.ctx.msg(p.id, "The Drop-Off is closed between shifts.", "#ff8888");
    if (p.loc !== "hub") return; // the pad is on the ship; only someone who has extracted can reach it, and scrap stays in the bag until then
    const items = scanInventory(p.id).filter((i) => i.kind === "scrap");
    if (!items.length) return this.ctx.msg(p.id, "You aren't carrying any scrap.", "#cccccc");
    let team = 0, personal = 0;
    const artIds = [];
    for (const it of items) {
      const eff = Math.round(it.value * this.scannerMult(p));
      team += eff;
      personal += Math.round(eff * CFG.PERSONAL_CUT * this.cutMult(p));
      if (eff >= CFG.HIGH_VALUE_MIN) p.hiValueItems++;
      if (it.art) artIds.push(it.art);
      clearSlot(p.id, it.slot);
    }
    this.deposited += team;
    p.roundDeposited += team;
    p.roundCash += personal;
    p.roundItems += items.length;
    p.data.cash += personal;
    p.data.totalExtracted += items.length;
    this.ctx.store.markDirty(p.id);
    p.weightDirty = true;
    this.ctx.msg(p.id, "Deposited " + items.length + " item(s): +" + money(team) + " to quota, +" + money(personal) + " to you.", "#7CFC00");
    this.ctx.broadcastQuota();
    safe(() => api.playSound(p.id, "pickUp", 0.8, 0.8));
    // Progression: only stacks that actually reached the Drop-Off count, and only a player standing in the hub can deposit,
    // i.e. one who extracted alive. Records first, then the artifact log.
    this.ctx.progress.onDeposit(p, team);
    this.ctx.artifacts.onDeposit(p, artIds);
  }
}
