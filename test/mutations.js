// test/mutations.js - proves the tests can fail: breaks one key rule at a time in a temp copy and expects `node test/run.js` to go red.
// Run: node test/mutations.js   (takes about a minute)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const root = path.resolve(new URL("..", import.meta.url).pathname);
const MUTATIONS = [
  { name: "a story beat fires only once (seen is no longer recorded)", file: "story.js", from: "s.seen.push(beat.id);", to: "/* mutated */" },
  { name: "camera is dropped when a player leaves mid-scene", file: "scenes.js", from: "    this.ctx.camera.drop(pid);\n  }", to: "  }" },
  { name: "camera is restored when a scene throws", file: "scenes.js", from: 'c.camera.release(p.id, "error", "hub");', to: "/* mutated */" },
  { name: "loading gate: deployment waits for loot placement", file: "scenes.js", from: "c.facility.spawnQueue.length === 0 && ", to: "" },
  { name: "loading gate: minimum duration is enforced", file: "scenes.js", from: "const minOk = !players.length || (elapsed >= secs(L.MIN_SECS) && players.every((s) => n >= s.minUntil));", to: "const minOk = true;" },
  { name: "shift timer starts only after deployment", file: "round.js", from: "this.state = \"deploying\";\n    this.t = 0;", to: "this.state = \"deploying\";\n    this.t = CFG.ROUND_TICKS;" },
  { name: "monsters stay frozen while deploying", file: "horrors.js", from: ' || this.ctx.round.state === "deploying") return;', to: ") return;" },
  { name: "hard timeout releases a stuck camera", file: "camera.js", from: "if (n - L.since <= limit) continue;", to: "continue;" },
  { name: "imports never reduce story progress", file: "store.js", from: "lost: Math.max(keep.story.lost, clean.story.lost)", to: "lost: clean.story.lost" },
  { name: "reduced-effects mode stops the lamp flicker", file: "scenes.js", from: "    if (!reduced) {\n      if (fx.lampOn && n >= fx.nextAt)", to: "    if (true) {\n      if (fx.lampOn && n >= fx.nextAt)" },
  // ---- monster visual redesign (horrors_look) ----
  { name: "look cleanup: remove() detaches the look parts", file: "horrors.js", from: "this.look.detach(h); // look parts first, while the mob entity still exists", to: "/* mutated */" },
  { name: "look budget: each part is only created once per reconcile", file: "horrors_look.js", from: "      if (!spec.node && st.entN >= HL().BUDGET.MAX_PER_MONSTER) continue;\n      this.createPart(h, st, spec, tier, elite);", to: "      if (!spec.node && st.entN >= HL().BUDGET.MAX_PER_MONSTER) continue;\n      this.createPart(h, st, spec, tier, elite);\n      this.createPart(h, st, spec, tier, elite);" },
  { name: "reduced-effects/calm never snaps: the chase hitch stays off", file: "monster-design.js", from: "const noSnap = reduced || calm;", to: "const noSnap = false;" },
  { name: "frozen when watched: the AI freeze drives the frozen visual state", file: "horrors_look.js", from: "if (h.frozen) return \"frozen\";", to: "if (false) return \"frozen\";" },
];

let bad = 0;
for (const m of MUTATIONS) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bz-mut-"));
  fs.cpSync(root, tmp, { recursive: true });
  const f = path.join(tmp, m.file);
  const src = fs.readFileSync(f, "utf8");
  if (!src.includes(m.from)) { console.log("  SKIP (pattern not found) " + m.name); bad++; continue; }
  fs.writeFileSync(f, src.replace(m.from, m.to));
  const r = spawnSync("node", ["test/run.js"], { cwd: tmp, encoding: "utf8" });
  const failed = (r.stdout.match(/FAIL (.*)/g) || []).length;
  const caught = r.status !== 0;
  console.log((caught ? "  caught  " : "  MISSED  ") + m.name + (caught ? "  (" + failed + " test(s) went red)" : ""));
  if (!caught) bad++;
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(bad ? "\n" + bad + " mutation(s) not caught" : "\nall " + MUTATIONS.length + " mutations were caught");
process.exit(bad ? 1 : 0);
