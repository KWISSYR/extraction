// admin.js - owner detection/tag/chat + chat commands (owner and player).
import { CFG } from "./config.js";
import { safe, money, vnorm, vadd, vscale } from "./util.js";
import { CLASSES, UPGRADES } from "./classes.js";

const GOLD = CFG.OWNER_GOLD;

export class Admin {
  constructor(ctx) { this.ctx = ctx; }

  detectOwner(pid, name) {
    const byDb = safe(() => api.ownerDbId, null) && safe(() => api.getPlayerDbId(pid), null) === api.ownerDbId;
    const loggedIn = !CFG.OWNER_REQUIRES_LOGIN || safe(() => api.playerIsLoggedIn(pid), false);
    return !!(byDb || (name === CFG.OWNER_NAME && loggedIn));
  }

  /** Gold bold [OWNER] nametag (entity setting nameTagInfo; client options have no nametag-prefix field). */
  applyOwnerTag(p) { this.ctx.progress.applyNameTag(p); } // owner prefix + any title / colour live in progress.js

  /** onPlayerChat handler. Return value follows the Bloxd callback contract (false = suppress). */
  chat(pid, msg) {
    const p = this.ctx.players.get(pid);
    if (!p) return;
    const text = String(msg || "").trim();
    if (text.startsWith("!")) { this.command(p, text); return false; }
    if (p.isOwner) { // gold + bold owner chat
      this.ctx.broadcastRaw([{ str: "[OWNER] " + p.name + ": " + text, style: { color: GOLD, fontWeight: "bold" } }]);
      return false;
    }
  }

  command(p, text) {
    const [cmd, ...args] = text.slice(1).split(/\s+/);
    const c = this.ctx;
    const owner = {
      forcestart: () => { c.round.forceStart(); c.broadcast("Owner forced the shift to start.", GOLD); },
      spawnboss: () => this.spawnBoss(p, (args[0] || "").toLowerCase()),
      givecash: () => {
        const n = Math.floor(Number(args[0]));
        if (!Number.isFinite(n)) return c.msg(p.id, "Usage: !givecash <amount>", "#ff8888");
        p.data.cash = Math.max(0, Math.min(CFG.MAX_CASH, p.data.cash + n));
        c.store.markDirty(p.id);
        c.msg(p.id, "Cash balance: " + money(p.data.cash), GOLD);
      },
      setquota: () => {
        const n = Math.floor(Number(args[0]));
        if (!Number.isFinite(n) || n < 0) return c.msg(p.id, "Usage: !setquota <amount>", "#ff8888");
        c.economy.quotaOverride = n;
        c.broadcast("Owner set this shift's quota to " + money(n), GOLD);
      },
      setday: () => {
        const n = Math.floor(Number(args[0]));
        if (!(n >= 1)) return c.msg(p.id, "Usage: !setday <1+>", "#ff8888");
        c.economy.day = n;
        c.economy.baseQuota = c.economy.quotaForDay(n);
        c.economy.save();
        c.broadcast("Owner set the day to " + n + " (monsters change next shift).", GOLD);
      },
      setlives: () => {
        const n = Math.floor(Number(args[0]));
        if (!(n >= 1)) return c.msg(p.id, "Usage: !setlives <1-" + CFG.LIVES.MAX + ">", "#ff8888");
        c.economy.lives = Math.min(CFG.LIVES.MAX, n);
        c.economy.save();
        c.broadcast("Owner set team lives to " + c.economy.lives + "/" + CFG.LIVES.MAX + ".", GOLD);
      },
      spawnart: () => {
        const pos = safe(() => api.getPosition(p.id), null);
        if (!pos) return;
        const art = c.artifacts.spawnAt((args[0] || "random").toLowerCase(), [pos[0] + 1.5, pos[1] + 0.5, pos[2]]);
        c.msg(p.id, art ? "Dropped " + art.name + " next to you." : "Usage: !spawnart <artifact id|random> (see config.js ARTIFACTS)", art ? GOLD : "#ff8888");
      },
      scare: () => { c.scares.fire(p, true, true); },
      monster: () => { // !monster <stalker|hound|watcher|mimic|clear> [state|auto] [tier 0-5] [dist]
        const kind = (args[0] || "").toLowerCase();
        if (kind === "clear") {
          for (const h of c.horrors.list.slice()) if (h.preview) c.horrors.remove(h);
          c.horrors.adminPreview("clear");
          return c.msg(p.id, "Preview monsters cleared, overrides reset.", GOLD);
        }
        const STATES = ["auto", "idle", "walk", "chase", "windup", "frozen", "stun", "feed", "spawn", "pause"];
        const state = (args[1] || "auto").toLowerCase();
        const tier = args[2] != null ? Math.floor(Number(args[2])) : null;
        const dist = args[3] != null ? Number(args[3]) : 4;
        if (!["stalker", "hound", "watcher", "mimic"].includes(kind) || !STATES.includes(state)
          || (args[2] != null && !(tier >= 0 && tier <= 5)) || !(dist >= 2 && dist <= 30)) {
          return c.msg(p.id, "Usage: !monster <stalker|hound|watcher|mimic|clear> [state|auto] [tier 0-5] [dist]", "#ff8888");
        }
        const pos = safe(() => api.getPosition(p.id), null);
        if (!pos) return;
        const f = safe(() => api.getPlayerFacingInfo(p.id).dir, [0, 0, 1]);
        const d = vnorm([f[0], 0, f[2]]);
        const at = vadd(pos, vscale(d[0] || d[2] ? d : [0, 0, 1], dist));
        const h = c.horrors.spawn(kind, at[0], at[1], at[2]);
        if (!h) return c.msg(p.id, "Spawn failed (area protected or mob cap reached).", "#ff8888");
        h.free = true; // owner test spawns ignore the safe zone
        h.preview = true;
        if (kind === "mimic" && state !== "auto" && state !== "idle") c.horrors.look.reveal(h);
        const r = c.horrors.adminPreview(state === "auto" ? null : state, tier, h);
        const got = r && r[0];
        c.msg(p.id, "Spawned " + kind + (got ? " \u00b7 state " + got.state + " \u00b7 tier " + got.tier + " \u00b7 " + got.attach + " att + " + got.ent + " parts" : ""), GOLD);
      },
      parts: () => { // budget / part census for the redesign (see MONSTER_REDESIGN.md)
        const s = c.horrors.look.stats();
        if (!CFG.HORROR_LOOK.ENABLED) return c.msg(p.id, "Horror look is OFF (v9 parts).", GOLD);
        c.msg(p.id, "parts \u00b7 monsters " + s.monsters + " \u00b7 attachments " + s.attach + " \u00b7 entities " + s.ent
          + " (" + s.box + " Box, " + s.gated + " gated) \u00b7 live " + s.live + "/400 \u00b7 tiers [" + s.tiers.join(",") + "]"
          + " \u00b7 fixed~" + CFG.HORROR_LOOK.BUDGET.BOX_FIXED_EST + " \u00b7 degrade over " + CFG.HORROR_LOOK.BUDGET.LIVE_TOTAL, GOLD);
      },
      sound: () => { // audition any sound name in-game: !sound <name> [volume 0-1] [rate 0.5-2]
        const name = args[0] || "";
        if (!/^[A-Za-z0-9_.-]{1,40}$/.test(name)) return c.msg(p.id, "Usage: !sound <name> [volume] [rate]. Known names: " + CFG.FEAR.PALETTE.join(", "), "#ff8888");
        const vol = Math.max(0, Math.min(1, Number(args[1]) || 0.6)), rate = Math.max(0.2, Math.min(4, Number(args[2]) || 1));
        safe(() => api.playSound(p.id, name, vol, rate));
        c.msg(p.id, "Played " + name + " (volume " + vol + ", rate " + rate + ").", GOLD);
      },
      fear: () => { // !fear <0-2> | !fear reduced <on|off>   (lasts until the world restarts)
        if ((args[0] || "").toLowerCase() === "reduced") { CFG.FEAR.REDUCED_EFFECTS = (args[1] || "on").toLowerCase() !== "off"; return c.msg(p.id, "Reduced effects " + (CFG.FEAR.REDUCED_EFFECTS ? "ON" : "OFF") + ".", GOLD); }
        const v = Number(args[0]);
        if (!(v >= 0 && v <= 2)) return c.msg(p.id, "Usage: !fear <0-2> | !fear reduced <on|off>. Now " + CFG.FEAR.INTENSITY + (CFG.FEAR.REDUCED_EFFECTS ? " (reduced effects)" : "") + ".", "#ff8888");
        CFG.FEAR.INTENSITY = v;
        c.msg(p.id, "Fear intensity " + v + ".", GOLD);
      },
      dread: () => c.msg(p.id, "dread " + (p.dread || 0).toFixed(2) + " \u00b7 phase " + c.director.phase + " \u00b7 cycle " + c.director.cycles + " \u00b7 events " + c.director.stats.events + " \u00b7 faces " + c.director.stats.faces + " \u00b7 lives " + c.economy.lives, GOLD),
      god: () => {
        p.god = !p.god;
        c.classes.applySpeed(p);
        if (p.god) safe(() => api.applyEffect(p.id, "Speed", 3600000, { inbuiltLevel: 1 }));
        else safe(() => api.removeEffect(p.id, "Speed"));
        c.msg(p.id, "God mode " + (p.god ? "ON (invulnerable + speed)" : "OFF"), GOLD);
      },
    };
    if (owner[cmd]) {
      if (!p.isOwner) return c.msg(p.id, "That command is owner-only.", "#ff8888");
      return owner[cmd]();
    }
    const pub = {
      help: () => c.msg(p.id, "Commands: !shop \u00b7 !tutorial \u00b7 !journal \u00b7 !unstick \u00b7 !scares <on|off> \u00b7 !class <scout|hauler|medic|engineer|exorcist> \u00b7 !buy <boots|suit|scanner> \u00b7 !stats \u00b7 !top \u00b7 !log [text] \u00b7 !records \u00b7 !title \u00b7 !tag \u00b7 !export \u00b7 !import <code>. Press Q for your class ability, L for the artifact log.", "#aaddff"),
      shop: () => c.shop.open(p),
      scares: () => {
        p.noScares = (args[0] || "").toLowerCase() === "off";
        c.msg(p.id, "Jump scares " + (p.noScares ? "OFF" : "ON") + " for you.", "#aaddff");
      },
      tutorial: () => c.hub.tutorial(p),
      journal: () => c.story.journal(p),
      story: () => c.story.journal(p),
      unstick: () => c.scenes.unstick(p),
      skip: () => c.flyby.stop(p.id),
      class: () => c.classes.chooseClass(p, (args[0] || "").toLowerCase()),
      buy: () => c.classes.buyUpgrade(p, (args[0] || "").toLowerCase()),
      stats: () => {
        const d = p.data;
        c.msg(p.id, "Cash " + money(d.cash) + " \u00b7 extracted " + d.totalExtracted + " items \u00b7 best day " + d.highestDaySurvived + " \u00b7 escapes " + d.escapes + " \u00b7 class " + d.cls
          + " \u00b7 boots " + d.tiers.boots + "/5 suit " + d.tiers.suit + "/5 scanner " + d.tiers.scanner + "/5 \u00b7 unlocked: " + d.unlocked.join(", ")
          + " \u00b7 team lives " + c.economy.lives + "/" + CFG.LIVES.MAX + " \u00b7 !records for your bests", "#aaddff");
      },
      top: () => c.round.showLeaderboard(p),
      log: () => ((args[0] || "").toLowerCase() === "text" ? c.artifacts.showText(p) : c.artifacts.open(p)),
      records: () => c.progress.showRecords(p),
      title: () => c.progress.cmdTitle(p, args.join(" ").toLowerCase()),
      tag: () => c.progress.cmdTag(p, args.join(" ").toLowerCase()),
      export: () => { c.msg(p.id, "Your backup code (keep it private):", "#aaddff"); c.msg(p.id, c.store.exportCode(p.id), "#ffffff"); },
      import: () => {
        if (p.loc !== "hub") return c.msg(p.id, "Import only works in the Safe Zone.", "#ff8888");
        const r = c.store.importCode(p.id, args[0], p.isOwner);
        if (!r.ok) return c.msg(p.id, r.error, "#ff8888");
        c.classes.applyStats(p, true);
        c.progress.afterImport(p);
        c.msg(p.id, "Progress imported (artifact log, records and milestones are never reduced).", "#7CFC00");
      },
    };
    if (pub[cmd]) return pub[cmd]();
    c.msg(p.id, "Unknown command. Try !help", "#cccccc");
  }

  spawnBoss(p, kind) {
    const c = this.ctx;
    if (!["stalker", "hound", "watcher", "mimic"].includes(kind)) return c.msg(p.id, "Usage: !spawnboss <stalker|hound|watcher|mimic>", "#ff8888");
    const pos = safe(() => api.getPosition(p.id), null);
    const f = safe(() => api.getPlayerFacingInfo(p.id).dir, [0, 0, 1]);
    if (!pos) return;
    const d = vnorm([f[0], 0, f[2]]);
    const at = vadd(pos, vscale(d[0] || d[2] ? d : [0, 0, 1], 4));
    if (kind === "mimic") return c.horrors.triggerMimic(at, p);
    const h = c.horrors.spawn(kind, at[0], at[1], at[2]);
    if (h) h.free = true; // owner test spawns ignore the safe zone
    c.msg(p.id, h ? "Spawned " + kind + " 4 blocks ahead." : "Spawn failed (area protected or mob cap reached).", h ? GOLD : "#ff8888");
  }
}
