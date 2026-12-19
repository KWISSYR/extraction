# Playtest checklist — monster visual redesign (v9 look → redesign)

One session, ~40 minutes, two players minimum for the co-op reads. Everything here is
**visual/presentation only**: if gameplay feels different (damage, speeds, AI, LOS, hiding,
director, mimic chest-ness), that is a **bug — stop and report it**. Numbers live in
`config.js` (`CFG.FEAR`, `CFG.HORROR_LOOK`) and `monster-design.js`; this checklist tells you
what to look for and which knob to turn first.

**Tools you will use in session**
- `!monster <kind> [state] [tier] [dist]` — owner-only, spawns a preview monster ahead of you
  with a forced visual state/tier (e.g. `!monster stalker frozen 3 15`). No AI pressure.
- `!monster clear` — remove all preview monsters.
- `!parts` — live mesh+audio count vs the 400 cap, per-monster part counts, Box entities within
  40 blocks vs the 100-per-kind cap, and the current tier inputs (day/lives/dread/hunting).
- `node tools/gen-preview.mjs` → open `preview/monsters.html` — the offline silhouette gate
  (side/front/top, 15-block black-on-black, hideDist rings). Judge proportions there first.

---

## 0. Before you start (2 min)

- [ ] `CFG.FEAR.ENABLED = true`, `CFG.HORROR_LOOK.ENABLED = true`, `CFG.FEAR.INTENSITY = 1`,
      `CFG.FEAR.REDUCED_EFFECTS = false`.
- [ ] Open `preview/monsters.html`; for each of the four monsters confirm you can name the
      *wrong thing* from the 15-block panel alone (see §4.7 of `DESIGN_BIBLE.md`). If not,
      fix proportions offline — do not spend session time on it.
- [ ] Note the current day: escalation tiers start at day 8 (`CFG.HORROR_LOOK.ESCALATION.DAY`).

## 1. The distance reads — every monster, flashlight and lamp light

For each monster (`!monster <kind> idle 0 5`, then 15, then 30), in a **dark** corridor:

- [ ] **5 blocks, flashlight on** — you should see *detail*: teeth/slots/eyes, texture of the
      maw or lid, individual ribs. Nothing should pop in suddenly while you stand still.
- [ ] **5 blocks, lamp light** (no flashlight) — the emissive tells must read without the
      flashlight: Hollow eye glint (tier ≥ 3), Watcher slab glow, Hound ember eyes, Mimic ember
      eyes after reveal. Lamp-lit detail is allowed to be dimmer than flashlight-lit.
- [ ] **15 blocks, flashlight** — silhouette only: you can name the *wrong thing* but not a
      face. Wrong things: Hollow = too tall / dragging arms / low skull; Hound = four-legged
      wrongness, spine bumps, jaw ahead of the body; Watcher = wire-thin tower with a pale
      slab head and orbiting specks; Mimic = chest with legs (revealed) or plain chest
      (dormant).
- [ ] **15 blocks, no light** — you should still catch the far parts (torso, limbs, maw/rib
      silhouette). If the monster is invisible at 15 with no light, the far `hide` values are
      wrong (should be 40 in `monster-design.js`).
- [ ] **30 blocks, flashlight off** — only the far silhouette + Watcher slab should exist.
      Near parts (hide ≤ 14) and decals (hide 8) must NOT be visible. If you see teeth or
      decals at 30, the LOD gate is broken.
- [ ] Walk **toward** the monster slowly: parts may appear as you close in, but never all at
      once as a flash, and never *disappear* while you approach (except behind geometry).

## 2. Partial-glimpse discipline (the "early pop-out" check)

- [ ] Spawn (`!monster <kind> spawn 0 8`): parts arrive **staggered**, not as one instant
      full body. Watch the birth: core first (torso/limbs), then silhouette followers, then
      detail.
- [ ] Move in and out of flashlight cone repeatedly near a monster: the near parts fade
      per-player (only for the player the light is on) — your co-op partner must be able to
      stand in the dark and *not* see what you see. Two players, opposite sides: compare.
- [ ] Mimic: dormant reads as **a loot chest** at 5/15/30 — no eyes, no teeth, no limbs.
      Trigger it (`!monster mimic windup 3 6` or walk into it): the reveal is a **stepped
      batch** over ~3 ticks per batch, lid first, not one frame.
- [ ] No strobing anywhere: flicker is slow and irregular. Watch the Watcher slab for 15 s —
      brightness changes must be gentle and rare, never a rapid flash.

## 3. Per-monster behaviour reads (visual only — AI must feel identical)

- [ ] **Hollow**: freezes when you stare at it (v9 rule, unchanged) — the frozen *visual*
      state holds for its hold duration and the pose is the twisted freeze pose, not the idle
      sway. Look away → it resumes with the same timing as v9.
- [ ] **Hound**: reacts to noise as before (drop something / run) — visuals must not change
      *when* it charges, only how the charge looks (chase gait, lean, head low).
- [ ] **Watcher**: the stare cone matches the visuals — if it is warping toward you, the
      slab face is turned at you (headYaw tracks); orbiting specks circle at ~1.5 blocks.
      Looking at it still triggers the same warp/stare rules as v9.
- [ ] **Mimic**: reads as a chest until triggered (§2 above). After the reveal its chase
      silhouette has limbs and a lid — but it must still be the same speed/range as v9.
- [ ] Elite variants (day ≥ 12, `CFG.HORROR_LOOK.ELITES.ENABLED`): Hollow "Veiled" (pale slit
      face + extra arms), Hound "Raw" (exposed ribs). Same AI as their base monster.

## 4. Escalation (day / lives / hunting / intensity)

- [ ] Day 1 vs day 8 vs day 15 vs day 20 (`!parts` shows the tier): tiers visibly grow —
      bigger/glowing parts, more silhouette, ember eyes from tier 3, pause twitches longer.
- [ ] Lose a life (lives ≤ 1) or trigger a hunt: the tier bumps up without a scene cut.
- [ ] Set `CFG.FEAR.INTENSITY = 0` in config, reload: **calm look** — tier 0 base parts only,
      no particles, no glow ramps, softer amplitudes. Gameplay unchanged.
- [ ] Set `CFG.FEAR.REDUCED_EFFECTS = true`: no stop-motion hitch keyframes, no jitter/twitch
      bursts, no sudden brightness. Gaits still walk/chase, just smoother. (Photosensitivity
      gate — must be strictly calmer than default.)
- [ ] Set `CFG.HORROR_LOOK.ENABLED = false`, reload: **exact v9 look** — red eyes, legacy
      parts, no new animations, `!parts` shows no `horrors_look.js` owners. Flip back on: the
      redesign returns.

## 5. Late-day lobby / performance

- [ ] Day 12–20, 4 players in the facility: run `!parts` — mesh+audio total must stay under
      **400**, Box entities within 40 blocks of any player under **100**, and the readout must
      show no missing-part/budget-degradation counters climbing.
- [ ] Late-day lobby (post-shift, hub): `!parts` again after a round end — counts return to
      the baseline (no look parts left; monsters' parts freed with them). Run 3 shifts back to
      back: counts must not creep up.
- [ ] Frame feel in a 4-player day-20 firefight with 6+ monsters on screen: no hitching from
      part churn. If it hitches, note which monster/state was on screen and report — do not
      raise caps.
- [ ] Contract test is green in CI: `node test/run.js` (98 tests) and
      `node test/mutations.js` (14 mutations) before shipping any tuning change.

## 6. First config values to tune (in this order, one at a time)

| Symptom | First knob | Second knob | Last resort |
|---|---|---|---|
| Too much / overwhelming / noisy | `CFG.FEAR.INTENSITY` down (0.5–0.7) | `CFG.HORROR_LOOK.PARTICLE_RANGE` / glow `hide` values down in `monster-design.js` | twitch cadence: `CFG.HORROR_LOOK.PAUSE` lengths |
| Too little / bland / invisible | escalation thresholds: `CFG.HORROR_LOOK.ESCALATION.DAY` earlier (e.g. [6,12,18]) | detail `hide` values up (13 → 18) in `monster-design.js` | `PAUSE.LEN` up for longer wrong pauses |
| Detail appears too early (pops) | lower the offending part's `hide` in `monster-design.js` (near parts: 11–14) | `CFG.HORROR_LOOK.LOD.DETAIL_DIST` down | turn `LIGHT_GATE` off only to A/B the read |
| Silhouette unrecognisable | fix proportions in `preview/monsters.html` first (`size`/`off` in `monster-design.js`) | `grow` per tier | — |
| Glow too strong / eye searing | glow `emissive` numbers down in `glowAt` (monster-design.js) | glow `hide` down | `INTENSITY` down |
| Calm mode still too busy | `REDUCED_EFFECTS` paths: `PAUSE.TIER_MUL`, `amp` floors in `buildSchema` | `PARTICLE_RANGE` | — |
| Parts missing at high day | `!parts` degradation counters → lower `BUDGET.MAX_PER_MONSTER` extras (pri 3 first) | `BUDGET.SOFT_TOTAL` | — |

Rule: **one knob per session build**, re-run `node test/run.js` after every config edit
(budget and calm-look tests read the same numbers).

## 7. Sign-off

- [ ] All §1–§4 checks noted with pass/fail per monster (a short list is fine).
- [ ] §5 performance numbers pasted from `!parts` (day 1, day 12, day 20 × 1 and 4 players).
- [ ] Any gameplay deviation filed as a bug (these are the only blockers).
- [ ] Tuning changes committed with the test suite green.
