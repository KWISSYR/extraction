// progress.js - per-player long-term progression: day milestones, titles + nametag colours, personal records,
// and the end-of-shift summary. (Artifacts live in artifacts.js, team lives in economy.js.)
import { CFG } from "./config.js";
import { money, safe } from "./util.js";
import {
  ARTS, ART_BY_ID, MILESTONES, MS_BY_DAY, rarityOf, foundCount, titleById, tagById, unlockedTitles, unlockedTags, nextMilestone,
} from "./catalog.js";

const GOLD = CFG.OWNER_GOLD;
const bySetDay = (day) => ARTS.filter((a) => a.set === day);

export class Progress {
  constructor(ctx) { this.ctx = ctx; }

  // ------------------------------------------------------------------ join
  onJoin(p) {
    const c = this.ctx;
    // Old saves: anything their best day already covered was granted silently by the store. Say so once, and
    // equip the best reward so the player sees it.
    const legacy = c.store.legacyGrants.get(p.id);
    if (legacy && legacy.length) {
      c.store.legacyGrants.delete(p.id);
      const d = p.data, top = MS_BY_DAY.get(legacy[legacy.length - 1]);
      if (!d.title) d.title = top.title.id;
      if (!d.tag) d.tag = top.tag.id;
      c.store.markDirty(p.id);
      c.msg(p.id, "Your Day " + d.highestDaySurvived + " record unlocked milestone rewards: " + legacy.map((m) => "Day " + m).join(", ")
        + ". Title \"" + titleById(d.title).name + "\" equipped \u2014 see !title, !tag and !log.", "#ffd700");
    }
    this.applyNameTag(p);
  }

  // ------------------------------------------------------------------ milestones
  /**
   * A shift ended with this player extracted alive on `day`. Updates the best-day record and grants any milestone
   * not yet earned. The earned list is saved on the player, and the best day never goes down, so resetting the
   * team to day 1 can't earn a reward a second time.
   */
  onSurvive(p, day) {
    const d = p.data;
    if (day > d.highestDaySurvived) {
      p.news.push(d.highestDaySurvived ? "New best day: " + day + " (was " + d.highestDaySurvived + ")" : "First shift survived: best day " + day);
      d.highestDaySurvived = day;
    }
    for (const m of MILESTONES) if (d.highestDaySurvived >= m.day && !d.ms.includes(m.day)) this.grant(p, m);
    this.ctx.store.markDirty(p.id);
  }

  grant(p, m) {
    const c = this.ctx, d = p.data, set = bySetDay(m.day);
    d.ms.push(m.day);
    d.ms.sort((a, b) => a - b);
    d.title = m.title.id;
    d.tag = m.tag.id;
    p.news.push("Day " + m.day + " milestone: title \"" + m.title.name + "\", " + m.tag.name + " nametag, " + m.setName + " artifacts");
    c.msg(p.id, "\u2605 DAY " + m.day + " MILESTONE \u2014 title \"" + m.title.name + "\", nametag colour " + m.tag.name + ", and the " + m.setName
      + " artifact set (" + set.length + " new: they can now appear for you). Equipped \u2014 see !title / !tag / !log.", m.title.color);
    c.broadcast(p.name + " reached Day " + m.day + " and earned the title \"" + m.title.name + "\"!", m.title.color);
    this.applyNameTag(p);
    c.store.save(p.id);
  }

  /** HUD line: the next milestone and best-day progress toward it. */
  hudLine(p) {
    const m = nextMilestone(p.data);
    if (!m) return "All day milestones earned";
    return "Next reward: Day " + m.day + " \u00b7 best " + p.data.highestDaySurvived + "/" + m.day;
  }

  // ------------------------------------------------------------------ records
  /** Called from Economy.deposit with the appraised value of that single deposit (one trip = one haul). */
  onDeposit(p, team) {
    const d = p.data;
    if (team > p.roundBestHaul) p.roundBestHaul = team;
    if (team > d.bestHaul) {
      if (p.haulPrev === null) p.haulPrev = d.bestHaul; // remember the record as it stood before this shift
      d.bestHaul = team;
      this.ctx.store.markDirty(p.id);
    }
  }

  showRecords(p) {
    const d = p.data, c = this.ctx, r = ART_BY_ID.get(d.rarest);
    c.msg(p.id, "\u2014 PERSONAL RECORDS \u2014", "#ffd700");
    c.msg(p.id, "Best day survived: " + d.highestDaySurvived + " \u00b7 Biggest single haul: " + money(d.bestHaul)
      + " \u00b7 Rarest artifact: " + (r ? r.name + " (" + rarityOf(r).name + ")" : "none yet") + " \u00b7 Log: " + foundCount(d) + "/" + ARTS.length, "#ffe9a0");
    c.msg(p.id, "Milestones: " + (MILESTONES.map((m) => "Day " + m.day + (d.ms.includes(m.day) ? " \u2713" : "")).join(" \u00b7 ")) + " \u00b7 " + this.hudLine(p), "#ffe9a0");
  }

  // ------------------------------------------------------------------ end-of-shift summary
  /** Short recap for a player who took part in the shift. Anything new is called out. */
  summary(p, info) {
    const c = this.ctx, d = p.data, r = ART_BY_ID.get(d.rarest);
    const news = p.news.slice();
    if (p.newArts.length) {
      // the artifact that became the new rarest is flagged in place rather than listed twice
      const rarestLabel = r ? r.name + " (" + rarityOf(r).name + ")" : "";
      const flagged = p.rarestPrev !== null && d.rarest !== p.rarestPrev;
      news.unshift("New artifact" + (p.newArts.length > 1 ? "s" : "") + ": " + p.newArts.map((n) => (flagged && n === rarestLabel ? n + " \u2014 new rarest!" : n)).join(", "));
    }
    if (p.haulPrev !== null) news.unshift("New biggest haul: " + money(d.bestHaul) + (p.haulPrev ? " (was " + money(p.haulPrev) + ")" : ""));
    c.msg(p.id, "\u2014 SHIFT SUMMARY \u00b7 Day " + info.day + " \u00b7 " + (info.survived ? "extracted alive" : "did not make it out") + " \u2014", "#ffd700");
    c.msg(p.id, "Deposited " + money(p.roundDeposited) + " (your cut " + money(p.roundCash) + (p.roundBonus ? " + " + money(p.roundBonus) + " set bonus" : "") + ")"
      + " \u00b7 best haul this shift " + money(p.roundBestHaul) + " \u00b7 artifacts logged " + p.roundArts, "#ffe9a0");
    c.msg(p.id, "Records: best day " + d.highestDaySurvived + " \u00b7 biggest haul " + money(d.bestHaul) + " \u00b7 rarest " + (r ? r.name : "none yet")
      + " \u00b7 log " + foundCount(d) + "/" + ARTS.length, "#ffe9a0");
    if (news.length) c.msg(p.id, "NEW \u2014 " + news.join("  |  "), "#7CFC00");
  }

  // ------------------------------------------------------------------ nametag, titles
  /** Nametag: coloured name + title as the subtitle. Owner keeps the gold [OWNER] prefix. Players with no cosmetics are left alone. */
  applyNameTag(p) {
    const d = p.data, T = titleById(d.title), G = tagById(d.tag);
    if (!p.isOwner && !T && !G && !p.tagApplied) return;
    const content = [];
    if (p.isOwner) content.push({ str: "[OWNER] ", style: { color: GOLD, fontWeight: "bold" } });
    content.push({ str: p.name, style: { color: G ? G.color : "#ffffff" } });
    const info = { content };
    if (T) info.subtitle = [{ str: T.name, style: { color: T.color } }];
    p.tagApplied = true;
    safe(() => api.setTargetedPlayerSettingForEveryone(p.id, "nameTagInfo", info, true));
  }

  /** !title [number|name|off] */
  cmdTitle(p, arg) {
    const c = this.ctx, d = p.data, list = unlockedTitles(d);
    if (!arg) {
      if (!list.length) return c.msg(p.id, "No titles yet. Titles come from day milestones (" + MILESTONES.map((m) => m.day).join("/") + ") and completing artifact rarity sets (!log).", "#cccccc");
      c.msg(p.id, "Titles (use !title <number|off>):", "#aaddff");
      list.forEach((t, i) => c.msg(p.id, (i + 1) + ". " + t.name + " \u2014 " + t.how + (d.title === t.id ? "  [equipped]" : ""), t.color));
      return;
    }
    if (arg === "off" || arg === "none") { d.title = ""; c.store.markDirty(p.id); this.applyNameTag(p); return c.msg(p.id, "Title removed.", "#aaddff"); }
    const t = this.pickFrom(list, arg);
    if (!t) return c.msg(p.id, "You haven't unlocked a title matching \"" + arg + "\". Type !title to list yours.", "#ff8888");
    d.title = t.id;
    c.store.markDirty(p.id);
    this.applyNameTag(p);
    c.msg(p.id, "Title equipped: " + t.name, t.color);
  }

  /** !tag [number|name|off] */
  cmdTag(p, arg) {
    const c = this.ctx, d = p.data, list = unlockedTags(d);
    if (!arg) {
      if (!list.length) return c.msg(p.id, "No nametag colours yet \u2014 earn one at the Day " + MILESTONES[0].day + " milestone.", "#cccccc");
      c.msg(p.id, "Nametag colours (use !tag <number|off>):", "#aaddff");
      list.forEach((t, i) => c.msg(p.id, (i + 1) + ". " + t.name + " \u2014 " + t.how + (d.tag === t.id ? "  [equipped]" : ""), t.color));
      return;
    }
    if (arg === "off" || arg === "none") { d.tag = ""; c.store.markDirty(p.id); this.applyNameTag(p); return c.msg(p.id, "Nametag colour removed.", "#aaddff"); }
    const t = this.pickFrom(list, arg);
    if (!t) return c.msg(p.id, "You haven't unlocked a colour matching \"" + arg + "\". Type !tag to list yours.", "#ff8888");
    d.tag = t.id;
    c.store.markDirty(p.id);
    this.applyNameTag(p);
    c.msg(p.id, "Nametag colour equipped: " + t.name, t.color);
  }

  pickFrom(list, arg) {
    const n = Number(arg);
    if (Number.isInteger(n) && n >= 1 && n <= list.length) return list[n - 1];
    const q = String(arg).toLowerCase();
    return list.find((t) => t.id === q) || list.find((t) => t.name.toLowerCase().indexOf(q) >= 0) || null;
  }

  /** After !import: redraw cosmetics and tell the player. */
  afterImport(p) { this.applyNameTag(p); }
}
