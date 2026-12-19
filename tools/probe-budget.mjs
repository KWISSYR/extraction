// tools/probe-budget.mjs - headless load probe: mesh/entity census at day 1/12/20 for 1 and 4 players.
// Run: node tools/probe-budget.mjs
import { createWorld, installMockApi, addPlayer } from "../test/mock-api.js";
import { CFG } from "../config.js";

CFG.BUILD_CAP = 250000;
CFG.SCENES.TITLE.ENABLED = false; CFG.SCENES.LIFT.ENABLED = false;
const TUT = { tutorial: 1 };

async function probe(day, n) {
  const w = createWorld(); installMockApi(w);
  const { Game } = await import("../game.js");
  const g = new Game();
  const ps = [];
  for (let i = 0; i < n; i++) {
    const pid = addPlayer(w, "s" + i, {});
    w.playerDb.set("db_s" + i + "|bz_v1", JSON.stringify({ tutorial: 1 })); // skip the fly-by
    g.join(pid); ps.push(g.players.get(pid));
  }
  g.economy.day = day; g.economy.baseQuota = g.economy.quotaForDay(day);
  for (let k = 0; k < 6000 && !(g.round.state === "lobby" && g.facility.ready && g.hub.ready); k++) g.tick();
  g.round.forceStart(); g.tick(); g.tick();
  for (let i = 0; i < 60; i++) { w.stepMobs(); g.tick(); }
  const look = g.horrors.look;
  const st = look.stats();
  let box40 = 0;
  for (const p of ps) box40 = Math.max(box40, w.kindCountWithin("Box", w.players.get(p.id).pos, 40));
  const owners = {};
  for (const e of w.ents.values()) if (e.kind === "mesh") owners[e.owner || "?"] = (owners[e.owner || "?"] || 0) + 1;
  console.log(`day ${day} x ${n}p: monsters ${st.monsters} | mesh+audio ${w.meshAudioCount()} | look live ${st.live} (att ${st.attach}, ent ${st.ent}, box ${st.box}) | Box-within-40 ${box40} | tiers [${st.tiers}]`);
  console.log("   owners:", JSON.stringify(owners), "| violations:", w.violations.length, "| undocumented:", Array.from(w.undocumented).join(",") || "none");
  if (w.violations.length) console.log("   VIOL:", w.violations.slice(0, 5));
}

for (const day of [1, 12, 20]) for (const n of [1, 4]) await probe(day, n);
