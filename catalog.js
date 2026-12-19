// catalog.js - read-only lookups over the artifact / rarity / milestone / title config. No state, no api calls.
import { CFG } from "./config.js";

export const RARITIES = CFG.RARITIES;
export const ARTS = CFG.ARTIFACTS;
export const MILESTONES = CFG.MILESTONES.slice().sort((a, b) => a.day - b.day);

export const ART_BY_ID = new Map(ARTS.map((a) => [a.id, a]));
export const ART_BY_N = new Map(ARTS.map((a) => [a.n, a]));
export const RARITY_BY_ID = new Map(RARITIES.map((r, i) => [r.id, Object.assign({ rank: i }, r)]));
export const MS_BY_DAY = new Map(MILESTONES.map((m) => [m.day, m]));

export const rarityOf = (art) => RARITY_BY_ID.get(art.rarity);
export const rankOf = (art) => (RARITY_BY_ID.get(art.rarity) || { rank: -1 }).rank;

/** Every title and nametag colour that exists, with what unlocks it. */
export const TITLES = [
  ...MILESTONES.map((m) => ({ id: m.title.id, name: m.title.name, color: m.title.color, how: "Day " + m.day + " milestone", ms: m.day })),
  ...RARITIES.map((r) => ({ id: r.setTitle.id, name: r.setTitle.name, color: r.setTitle.color, how: r.name + " set complete", set: r.id })),
];
export const TAGS = MILESTONES.map((m) => ({ id: m.tag.id, name: m.tag.name, color: m.tag.color, how: "Day " + m.day + " milestone", ms: m.day }));
export const titleById = (id) => TITLES.find((t) => t.id === id) || null;
export const tagById = (id) => TAGS.find((t) => t.id === id) || null;

export const titleUnlocked = (d, t) => (t.ms ? d.ms.includes(t.ms) : d.sets.includes(t.set));
export const unlockedTitles = (d) => TITLES.filter((t) => titleUnlocked(d, t));
export const unlockedTags = (d) => TAGS.filter((t) => d.ms.includes(t.ms));

/** Artifact ids a player has logged that still exist in the catalogue. */
export const foundIds = (d) => d.artifacts.filter((id) => ART_BY_ID.has(id));
export const foundCount = (d) => foundIds(d).length;
export const hasArt = (d, art) => d.artifacts.includes(art.id);

/** Can this player log the artifact? Base artifacts always; milestone sets only after that milestone. */
export const artUnlockedFor = (d, art) => art.set === 0 || d.ms.includes(art.set);

export function setProgress(d, rarityId) {
  const all = ARTS.filter((a) => a.rarity === rarityId);
  return { have: all.filter((a) => hasArt(d, a)).length, total: all.length };
}

/** First milestone the player hasn't reached, or null. Progress is measured in best day survived. */
export const nextMilestone = (d) => MILESTONES.find((m) => !d.ms.includes(m.day) && d.highestDaySurvived < m.day) || null;

/** The rarer of two artifact ids (ties keep `a`). Empty string means none. */
export function rarerId(a, b) {
  const x = ART_BY_ID.get(a), y = ART_BY_ID.get(b);
  if (!x) return y ? b : "";
  if (!y) return a;
  return rankOf(y) > rankOf(x) ? b : a;
}
