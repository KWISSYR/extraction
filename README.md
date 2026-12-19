# THE BACKROOMS CO. — Bloxd.io Co-op Extraction Horror

## Install
1. Open your world → **F8** (World Code editor).
2. Create one file per `.js` here (same names). `index.js` is the entry file and the only one that assigns callbacks.
3. Save. The Safe Zone (Y=100) builds itself on first tick; the facility (Y=20, directly under the hub, x/z -50..50) builds during each 30 s intermission.
4. Optional: if your world's terrain overlaps x/z 300–400, change `CFG.FAC.ox/oz` in `config.js`.

## Files
| file | job |
|---|---|
| index.js | callbacks only (+ chunk force-load hook) |
| game.js | DI container, player lifecycle, per-tick orchestration, interaction dispatch |
| queue.js | FIFO build queue, hard cap 180 `setBlock`/tick, waits on unloaded chunks |
| facility.js | DFS + loop-edge maze, weighted room types, closets, lights, loot/chests/vault/keycard |
| shop.js | native Shop menu for classes and upgrades, hotbar coin |
| hiding.js | closet hiding and witness checks |
| flyby.js | first-time camera fly-by tutorial over a mini mock facility (no monsters) |
| scares.js | jump scares and blackouts |
| atmosphere.js | proximity tint/fog/blindness, ambient audio, lamp stutter |
| horrors.js | Stalker, Flesh Hound, Static Watcher, Mimic (AI + spawn/despawn; visual layer hooks) |
| horrors_look.js | visual redesign layer: per-monster part follow/orient, gated reveal, poses, escalation tier |
| monster-design.js | pure data for the redesign: palette, part specs, tiers, animation schemas, particle recipes |
| round.js / economy.js | round state machine, quota, **team lives**, payouts, contracts, leaderboard (best day, then artifacts) |
| classes.js | 5 classes, abilities (Q), 3×5-tier upgrades |
| store.js | persistence (player db + memory fallback), `!export`/`!import` (BZ2 written, BZ1 still read) |
| catalog.js | read-only lookups over the artifact / rarity / milestone / title config |
| artifacts.js | artifact spawning, collection log, rarity-set bonuses, the `!log` menu |
| director.js | the dread director: per-player dread, build/peak/release cycle, ambient events, monster pressure, finale |
| atmosphere.js | look of the facility (tint + fog from dread) and lamps dying near monsters |
| progress.js | day milestones, titles + nametag colours, personal records, end-of-shift summary |
| hub.js | Safe Zone, elevator bay, boarding status |
| content.js | ALL scene, tutorial and story text (edit freely, no logic) |
| camera.js | the one camera/controls lock (documented `gameCamera` "fixed"/"path") with every failsafe |
| scenes.js | title room (loading screen) + shift-start elevator; shared lamp/eyes/drone effects |
| story.js | Dobbs, the lobby storyteller: interactable NPC, beats, `!journal` |
| flyby.js | THE tutorial (camera flight over the ship and a mock facility), now on the camera lock |
| admin.js / scrap.js / labels.js / util.js / state.js / config.js | support |

## Controls
Artifact log: **L**, the Log button, or `!log` (Safe Zone; `!log text` works anywhere). `!records`, `!title`, `!tag`.
Shop: click while holding the Company Shop coin, press **G**, or type `!shop` (Safe Zone only).
Hide: crouch inside a wooden closet. **Q** = class ability (breaks cover).
Right-click (or left-click) pads/chests/elevator. Chat: `!help !shop !tutorial !class !buy !stats !top !export !import`.
Tutorial: plays on a player’s first visit; replay with `!tutorial`, skip with **X** or `!skip`.
Jump scares: `!scares off` / `!scares on` per player; `SCARE` and `DARKNESS` in config.js.
Owner (`kwissyr`): `!setday <n> !scare !forcestart !spawnboss <stalker|hound|watcher|mimic> !monster <kind> [state] [tier] [dist] (visual preview; `!monster clear`) !parts (entity/part budget readout) !givecash <n> !setquota <n> !god`.

## Tuning (config.js)
`DAYS`, `SAFE_RADIUS`, `ROOM_WEIGHTS`, `DEADEND_WEIGHTS`, `ROOM_MAX`, `CLOSET_CHANCE`, `HIDE`, `ATMOSPHERE`, `ALL_ABOARD_SECS`, `BUILD_CAP`, `BASE_OPACITY`, `QUOTA_PER_PLAYER` (scale quota with lobby size), `LOOT_*`, per-horror stats.

## Monster visual redesign (`CFG.HORROR_LOOK`, `FEAR.INTENSITY`, `FEAR.REDUCED_EFFECTS`)
The four monsters have a presentation-only redesign (silhouettes, staggered reveal, poses, escalation by
day/lives/hunting/dread, calm look): no gameplay change — damage, speeds, AI, LOS/stare/hiding and the
director are untouched and pinned by tests. `CFG.HORROR_LOOK.ENABLED = false` restores the exact v9 look;
`FEAR.INTENSITY = 0` gives the calm tier-0 look; `FEAR.REDUCED_EFFECTS` removes snap keyframes and
sudden brightness. Design source of truth: `DESIGN_BIBLE.md` (all numbers in `config.js` /
`monster-design.js`). Pre-play gate: `node tools/gen-preview.mjs` → `preview/monsters.html`
(side/front/top, 15-block silhouette test, hideDist rings, part table). Playtest: `PLAYTEST_CHECKLIST.md`
(5/15/30-block reads, flashlight/lamp, early pop-out, late-day budget, first knobs to tune).

## Long-term progression
**Artifacts.** 20 named artifacts in 4 rarities (`CFG.ARTIFACTS`, `CFG.RARITIES`). Each shift places a few at shift start; rarer ones only
in rooms farther from the elevator and only from their minimum day. An artifact is a scrap item, so it counts toward quota, but it only enters a
player's log when that player **extracts alive and deposits it** (dying or being left behind loses it). The log (`!log`) shows found entries and
hides missing ones as `???`. Logging every artifact of a rarity pays that rarity's `setBonus` once and unlocks its title.

**Day milestones** (5/10/15/20, `CFG.MILESTONES`): the first time a player extracts alive on that day or later they get a title, a nametag colour and
a new artifact set (those artifacts only spawn when someone in the lobby has the set). Earned milestones are saved, and best day never decreases,
so resetting to day 1 can't earn them twice. HUD shows the next reward and best-day progress.

**Team lives** (`CFG.LIVES.MAX`, default 3): each failed quota costs one life and the team retries the same day; losing the last life resets to
day 1 with full lives. Player deaths never cost a life. A shift in which nobody deployed is voided. Lives are saved next to the day (`bz_lives`).

**Records and leaderboard.** Best day, rarest artifact and biggest single deposit are tracked per player and summarised at the end of each shift
(new ones flagged). `!top` ranks by best day, then unique artifacts; ties keep whoever got there first.

## Horror: the dread director (`CFG.FEAR`)
Dread is per player, built from shift time, day, team lives left, carried loot weight and isolation, then shaped by a team-wide build -> peak -> release
cycle. It drives a drone bed, heartbeat, ambient events (some lie: sounds from the wrong side, teammate footsteps with no teammate), idle monsters drifting
toward the most stressed player, a short silence before a peak, and the rare face scare. Monsters: the Hollow (stalker) is heard, not seen, and its
footsteps stop when you look at it; the Watcher marks you as loud (Hounds come); Hounds hear you farther away the more you carry; Mimics lie.
Closets: a monster that lost you, or passes by, walks to the closet, lingers and knocks, and may open it (you get a moment to run). The radar gives a
bucket, not a number. After the 20s evacuation warning monsters may enter the elevator zone. At 1 team life the facility is dimmer and the torch shorter.

Dials, all in `CFG.FEAR`: `INTENSITY` (0 = director off, 1 = designed, up to 2), `REDUCED_EFFECTS` (no face, shake, blindness, loud stings; volume capped),
and per-system numbers. Owner commands: `!fear <0-2>`, `!fear reduced on|off`, `!dread`, `!sound <name> [vol] [rate]` (audition sounds), `!scare`.
Sounds are limited to `FEAR.PALETTE` (names already used by this project; the docs list none) and `playSound` rate is documented as 0.5-4.

## Save compatibility
Player data keeps the same db key (`bz_v1`); new fields load as defaults and old saves derive milestones from their best day. `!export` now writes
`BZ3` codes; `BZ1`/`BZ2` codes still import. Imports never reduce progression (artifacts/milestones/set bonuses are unioned, records take the max).

## Tests
`node test/run.js` (Node 18+, 98 tests) runs the game headless against a strict mock of the Bloxd API (`test/mock-api.js`) that flags any undocumented
`api.*` member, wrong db value types, unknown client options / entity settings, invalid shop fields and item names. The mock also tracks mesh/audio
entities per owner, rotation/animation/attachment calls, and enforces the documented option names and value ranges — so the redesign's budget caps
(day 1/12/20 × 1/4 players), part follow/orientation/cleanup (remove, external despawn, round end, player leave, multi-shift leak loop), escalation,
reduced-effects calm look, master-switch v9 restore and look-on/AI-identical parity are all asserted. `node test/mutations.js` breaks 14 key rules
one at a time (10 original + look cleanup, look budget double-create, reduced-effects snap, frozen-when-watched) and checks the suite goes red.
`package.json` exists only for this; Bloxd ignores it. Paste only the root `*.js` files into the World Code editor (not `test/`, `tools/`).

## Scenes, tutorial and story (config: `CAMERA`, `SCENES`, `STORY`, `TUTORIAL`; text: content.js)
**Title room** (`SCENES.TITLE`): first join (or every join with `EVERY_JOIN`). Locked camera on a dim room: a flickering lamp, white eyes in a dark corner, a low drone,
"EXTRACTION". It is the loading screen: "click to start" only appears when the room, the Safe Zone and the facility exist (and `MIN_SECS` passed); at `MAX_LOADING_SECS`
it appears anyway; `AFK_SECS` after that the player is released on their own. Any click, tap, right-click, E, or the Space "Start" button starts.
**Shift-start elevator** (`SCENES.LIFT`): when the countdown ends, everyone in the Safe Zone rides a cramped service elevator while the facility is readied. The round sits in a
new state `deploying`: loot and monsters are placed (monsters frozen), but the 4-minute timer, the director and the monster AI do not start until `Round.activate()`
has put the players in the facility with the unchanged `deploy()`. Gate: facility built, loot placed, build queue drained, `MIN_SECS` passed; `MAX_SECS` always releases
(if the facility is gone the round retries the intermission instead). Escalation uses the director's inputs (day, team lives, quota size as carried weight): the
announcer ("THE COMPANY") moves through three tiers, the light and groans get worse. Late joiners join the scene; players still in the title room or tutorial are not pulled out
(they deploy late afterwards); a shift with nobody deployed is still voided.
**Camera lock** (`camera.js`): `gameCamera {mode:"fixed"}` + speed/jump 0 + HUD stripped by hand + body hidden. Released on finish, skip, error, leave, `!unstick`, a Safe-Zone
sweep, and a hard `CAMERA.HARD_TIMEOUT_SECS`.
**Tutorial**: one tutorial (flyby.js). Skippable (X / !skip), saved as `tutorial: 1` (existing saves untouched), never repeats.
**Dobbs** (`story.js`): click him in the Safe Zone (right-click / E / tap). One beat per conversation, 4 lines max, each beat once, saved in `data.story`; `!journal` re-reads them.
Reduced effects (`FEAR.REDUCED_EFFECTS`): steady light, no flicker, no blinking eyes, no shake, no groans, quiet drone, silent dialogue text.
Commands: `!journal` (`!story`), `!unstick`. Backup codes: `BZ3` is written (adds story state); `BZ1`/`BZ2` still import; imports never reduce story progress.
Tests: `node test/run.js` (98) and `node test/mutations.js` (breaks 14 key rules one at a time and checks the tests go red).
