# Design bible — backrooms-co monster visual redesign

> Extracted from `MONSTER_REDESIGN.md` §4 (approved Step 1). This is the source of truth for
> `monster-design.js` and `horrors_look.js`: part specs, palettes, animation schemas,
> escalation tiers, calm look, silhouette acceptance. Change the code to match this file,
> not the other way around. Regenerate `preview/monsters.html` (`node tools/gen-preview.mjs`)
> after any design-data edit.

## 4. Design bible

> Full version lives here in this file (it becomes the standalone design-bible deliverable). All numbers,
> colours and timings referenced below will exist only in `config.js` (`CFG.HORROR_LOOK`) and a pure-data
> `monster-design.js` — no magic numbers in logic.

### 4.0 Shared systems (all four monsters)

**Visual state machine** (read-only derived from existing AI fields — never feeds back into AI):

| visual state | derived from (existing) |
|---|---|
| `idle` / `patrol` | no `targetId`, no `lock`, not `frozen` |
| `chase` | `targetId` set, or hound `lock`/`burstUntil` |
| `frozen` | `frozen === true` (stalker watched / closet linger / grace) |
| `stun` | `stunUntil > n` |
| `windup` | distance to target < `attackRadius × 1.6` (read-only proximity) |
| `spawn` | `n - born < 40` |
| `feed` | set by a hook on `director.onTeammateLost` (visual-only field `feedUntil`) |
| `warp` / `reveal` | watcher `glitch()` / mimic `triggerMimic()` moments |
| escalation tier | `day`, `economy.lives`, hunting, max facility dread (§4.5) |

**Motion language ("wrong movement"):**

- **Stop-motion limbs**: limb poses quantised to 3–5 discrete frames, snapped with `pre`/`post`
  discontinuity keyframes (attachments) or bucketed rotation offsets (followers, 15° buckets). The body
  translates smoothly; the limbs *don't* — the gait never matches the speed.
- **Head lag / snap**: head node keyframes lag the body by ~0.4 s, then snap to catch up; while frozen,
  the head snaps in one frame to a wrong angle.
- **Wrong pauses**: occasional 1.5–3 s hold where limbs freeze mid-stride while the body keeps sliding
  (escalation lengthens these). REDUCED_EFFECTS: longer, gentler holds, no snaps (cross-fade poses instead).
- **Idle wall-stare**: rare — watcher/escalated monsters are seen facing a wall, then turn *slowly*
  (3–4 s) to track. Implemented as head/body keyframe sweeps + `setEntityRotation` lerp — AI untouched.
- All flicker/opacity changes ≥ 1.2 s apart, irregular, never synchronised across parts; zero strobe.
  `FEAR.REDUCED_EFFECTS` → no snaps/glitches, steady poses, opacity changes only on state change.
  `FEAR.INTENSITY <= 0` → calm look (§4.6). Master switch `CFG.HORROR_LOOK.ENABLED = false` → exact v9 look.

**Palette principles** (muted, wet, rotten): flesh `[86,72,64]` / wet `[64,58,56]` / raw `[110,62,56]`;
bone `[168,160,140]`; charcoal `[24,24,26]`; fluid `[58,16,16]`; plaster `[198,196,188]`; dead ember
`[120,40,24]`. Teeth matte `[150,142,118]`, **never emissive**. Detail via `texture` block names
(`Obsidian`, `Black Wool`, `Black Concrete`, `Dark Red Brick` — all already used/valid) instead of flat
bright colours.

**Reveal rules (all monsters):** at 30+ blocks only silhouette + optional dim tell; at 15 blocks the
silhouette must be recognisable (§4.7 test); at 5 blocks or inside a lit cone, texture/teeth/face read.
Distance = `hideDist` tiers (static). Light = optional per-player `canSee` gate (server cone+LOS, state
change only, `LIGHT_GATE` config, default on at low cost). Glow budget: ≤ 1 emissive part per monster,
`hideDist ≤ 14`, dim values only — **nothing glowing at 40 blocks, ever**.

**Sound pairing** (palette only; all through `director.cap/vol`, rate 0.5–4):

| moment | sound |
|---|---|
| Hollow steps (existing) | `step_stone1..4`, stops when watched (existing AI) |
| Hollow unfreeze (existing) / windup creak | `zapAccent1` / `stone1` once |
| Hound sniff/burst (existing) | `horrorMaleDrone`, `horrorFright` |
| Hound wet breath (new) | `waterBubble1`, vol ≤ 0.3, irregular rate 0.7–1.1 |
| Watcher whisper / warp (existing) | `zapAccent1` / `zapAccent2` |
| Watcher escalation chime (new, rare) | `ominousBellHit` vol ≤ 0.35 |
| Mimic trigger / lid / snap (new lid+snap) | `horrorFright` (existing), `doorOpen-bloxd1`, `doorClose` |
| Taken / feed moment | `horrorAccent1` vol ≤ 0.4 at the spot |
| Closet knock (existing) | `metalDoorKnock` |

---

### 4.1 The Hollow (stalker) — *heard, rarely seen; freezes when watched*

**Fear:** it is only ever seen in pieces — a hand at a doorway, a height that isn't a person's — and the
one thing you can do (look at it) makes it *wronger*, not safer.

**Silhouette** (recognisable at 15 blocks, front or side): a 3.3-block vertical line too thin for its
height; shoulders narrower than a person's head; arms that pass the knees and drag past the feet; a small
skull sunk between the shoulders, permanently tilted, jaw hanging below the chin line; legs like wire
with the knees touching. Asymmetry always: one shoulder lower, one arm longer.

```
  HOLLOW — side, ~3.3 blk           front, 15-block read
        .----.                           ____
      ( ·    · )   <- skull tilt       | o  o |   <- sunken eyes, no glow
       \  __ /     <- jaw hangs        |  __  |
        ||| |)        <- low shoulder   | |  | |
        |||  |                          [| |  |]   <- arms outside the torso line
        |||  |__                        | |  | |
        ||| /                          | |  | |___ <- hand drags past foot
       _/|_/                           |_/_|_/
      feet, hands past them            thin base, no visible feet
```

**Proportions:** height 3.3 (vs player 1.8), torso width 0.3, arms 2.6 (longer than legs), skull 0.42 ×
0.6, head tilt fixed 25–35°, one arm +8 % longer. Hitbox note: body width ≤ 0.9; reaching hands stay
within `attackRadius` 2.2.

**Materials/colours:** limbs `Black Concrete`-textured boxes (wet charcoal), torso `Obsidian` texture
(damp sheen), skull matte grey-brown `[96,86,76]`, maw fluid `[58,16,16]` inside, teeth matte bone.
Ribs: two thin pale bars (part of the silhouette — visible as a gap pattern at 15 blocks).

**Glow:** eyes = dull cataract `[110,104,96]` emissive at **hideDist 10** (readable only ≤ 10 blocks).
Escalation tier ≥ 3: one eye becomes dead ember `[120,40,24]` (deliberate tell, hideDist 14).

**Animation set:**
- *idle/patrol*: stop-motion shuffle (4-frame leg cycle at a fixed slow rate while the mob moves at any
  speed); every 6–12 s a full-body 2 s wrong-pause (limbs hold mid-step, body slides); slow head sweep.
- *chase*: same 4-frame cycle **faster than the legs actually move** (gait/speed mismatch), torso leans
  6°, arms pinned back then swing late (0.3 s lag).
- *frozen* (watched): **snap** in one frame to a mid-stride contortion — head twisted 70° away from the
  step direction, arms up at wrong angles (schema first keyframe with `pre` discontinuity, `loop: "hold-on-last-frame"`).
  It should read as *it stopped being mid-motion*. Unfreeze: previous schema + existing `zapAccent1`.
- *windup*: jaw keyframe opens maw wider, ribs flare (scale 1.04) for ≤ 0.8 s (position-derived only).
- *stun*: existing glint burst + slow head-loll keyframe (2 s, gentle under REDUCED).
- *spawn*: opacity 0 → 0.04-mob / parts step in from +0.3 scattered offsets over ~1.5 s (coarse dither steps).
- *feed* (seen taking someone): head drops, shoulders hunch, drips (`square_particle`, fluid colour,
  gravity down) for 3 s — visual field only.
- *despawn/evict*: evict stays instant (gameplay teleport); nothing else despawns mid-shift (monsters
  don't die) — cleanup paths in §5.

**Reveal:** 30 blocks → vertical line + dragging hand only (silhouette parts). 15 → ribs, tilt, jaw gap.
5/lit → texture, maw, cataract eyes. Lamps already die near it (`atmosphere.tick`) — pair with the
"lamp patch dying" as its environmental tell.

**Escalation:** day ≥ 8 → torso stretched ×1.06 (`scalePlayerMeshNodes` or keyframe scale),+1 rib;
lives = 1 → wrong-pauses doubled in length, head tilt +10°; hunting you → arms swing on a 2-frame cycle
(cruder = worse), windup audible (`stone1`); dread high (max facility dread ≥ 0.7) → tier +1. Tier caps
at 4: extra forearm segment (one arm becomes 3-jointed), second dim eye.

**Tell & counterplay:** tell = footsteps that stop when you look + lamps dying (existing design, now
*visible* in the snap-pose). Counterplay unchanged: watch it to freeze it; it can't move while watched.

**Particles:** ambient `pixel_puff_6` dust falling from where it stands (existing, retinted grey);
footstep-settling dust on each audible step; breath mist only at tier ≥ 2 (`bubble`, cold grey, ≤ 4/tick).

---

### 4.2 Flesh Hound (hound) — *it hears you*

**Fear:** a body built for closing distance that you hear before you see; wrong-jointed, always wet.

**Silhouette** (15 blocks): a low loping curve — shoulder hump 1.6, head carried *below* the shoulder at
arm's length, spine bumps breaking the back line, split jaw hanging open even when closed, legs bent the
wrong way (double-jointed: knee breaks backward visibly), tail stub. Long, not tall: 2.6 × 1.6.

```
  FLEND HOUND — side, ~2.6 x 1.6 blk
        __
    .-/ o o \-.        <- 4 eyes uneven, head low & forward
   ( \______/ )  <- split jaw hangs open at rest
    \ |  \| /
   __\|   \|__ <- spine bumps on the back
  / /  hump   \ \ <- shoulder higher than head
  ‾‾ ‾\ ‾\ ‾‾
    \__|  |__/   <- backward-kneed legs
```

**Proportions:** head sits 0.4 below shoulder line, jaw permanently dislocated 15°, spine = 5–6 bump
segments, legs 0.95 with reverse knee, 4 eyes: two high, two low and unequal spacing.

**Materials/colours:** raw desaturated flesh `[110,62,56]` over charcoal `[40,34,32]`, wet via `texture`
(`Dark Red Brick` on the torso reads as exposed muscle without saturation), bone spine `[168,160,140]`,
teeth matte. No emissive at rest.

**Glow:** none by default. Escalation tier ≥ 3: one eye dead ember `[120,40,24]`, hideDist 12.

**Animation set:**
- *idle/patrol*: 3-frame bound cycle at fixed rate (never matches patrol speed 2.6 — too fast a gait for
  a slow walk = uncanny); head sweeps the ground in arcs (sniffing) with snaps at arc ends.
- *chase*: cycle rate pinned while speed goes 11 → same 3 frames, torso drops 0.2, jaw keyframe opens
  wider; occasional single 0.2 s freeze mid-bound (stop-motion hitch) — irregular, not rhythmic.
- *windup* (within 1.6 × attackRadius): body coils — hindquarters rise, head drops further, jaw max open —
  ≤ 0.6 s (position-derived only; the strike itself is unchanged AI).
- *stun*: existing glints + legs splay keyframe (hold).
- *spawn*: parts slide in from scattered offsets, jaw "unlocks" (rotates open over 0.8 s).
- *feed*: existing drip particles retinted fluid `[58,16,16]`.

**Reveal:** 30 → hump-and-low-head line with spine bumps. 15 → jaw gap, backward knees, eye cluster.
5/lit → wet texture, teeth, uneven eyes. Primary presence cue stays *sound* (existing drones/sniff) —
particles: blood drips (`square_particle`) falling under it while moving (existing, retinted), dust on
landings.

**Escalation:** day ≥ 8 → spine bumps +1 and longer; lives = 1 → jaw locked wide open (can't close =
worse); hunting → bound cycle 3 frames → 2 frames (cruder), sniff audio more often; tier 4: ribs flare
visible from the side (2 extra pale bars), one dim ember eye.

**Tell & counterplay:** tell = the sniff cue (existing `horrorMaleDrone` + `horrorFright` burst when it
locks your scent; now also a *visual coil* before it commits). Counterplay unchanged: noise discipline,
drop weight, break LOS.

---

### 4.3 Static Watcher (watcher) — *don't look at it*

**Fear:** the only one that is worse when seen; a wire with a face that is only a face when it's close.

**Silhouette** (15 blocks): an exclamation-mark — 3.5-tall wire thinner than anything else in the game
(torso 0.16, arms 0.07), a pale slab head that is too wide for the wire and sits at a 10° list, arms
passing the knees with no hands, tapering to the floor with no feet. Front-on at 15: the pale slab is the
*only* thing that reads.

```
  STATIC WATCHER — front, ~3.5 blk        side
        ________                          ___
       |  -  -  |  <- pale slab, dim    (|   |)  <- slab depth 0.1
       |   __   |  <- grin dark line      | |   <- wire torso
       |  |  |  |  <- corners, not teeth  | |
        \  ||  /                          | |
         | || |   <- arms pass the knees  | |
         | || |                          | |
         | || |                          | |
          \|/    <- taper, no feet        | |
```

**Proportions:** 3.5 tall, head 0.5 × 0.72 slab (depth 0.1), arms 3.1 (pass knees by 0.5), legs merge
into one taper. Head list 8–12°, never level.

**Materials/colours:** wire `Black Wool`/`Black Concrete` texture (light-absorbing), face plaster
`[198,196,188]` matte with `texture` grain, eye slots void `[10,10,10]`, grin `[66,20,20]` (dark, not
glowing — a red glow at range would *invite* the stare we're punishing).

**Glow:** the face carries a **dim** emissive `[42,42,40]` at **hideDist 14** — at 15–30 blocks it's a
pale patch floating in the dark (the lure); the grin/eyes only resolve ≤ 8–10 blocks or in light. This is
the one deliberate semi-glow in the game and it exists to make "don't look" a *choice*.

**Animation set:**
- *idle*: near-total stillness — the horror is that it never moves — broken every 8–15 s by a slow
  3 s head-turn to face the nearest player (visual only: `setEntityRotation` lerp + head keyframe),
  then back to the wall. Facing a wall = default pose.
- *tracked/stared*: while any player's stare accumulates (`h.stare`), the head eases toward that player
  (0.6 s ease, gentle) — you feel it *aligning* with you before the whisper fires (whisper timing
  unchanged at `WHISPER_AT`).
- *twitch*: existing ±0.12 repositions become **quantised 0.12 jumps every 4–9 ticks** (stop-motion
  jitter, not smooth), parts follow via sync; REDUCED: one small settle per second max, no jumps.
- *warp* (`glitch()`): 0.4 s opacity step-down (0.6 → 0.25 → 0, ≥ 0.15 s per step), teleport (existing),
  step-up over 0.5 s. REDUCED: instant. Never simultaneous with a shake (shake already suppressed).
- *stun*: N/A (never stunned in current rules — keep the state handler anyway for `stunFx` callers).
- *spawn*: face first (opacity steps), wire parts follow.

**Reveal:** 30 → pale slab + wire line. 15 → slab shape, head list, arms past knees. 5/lit → grin,
slots, texture. Orbiting shards (existing 4) shrink to hideDist 20 and darken (they were free marquee
glow before).

**Escalation:** day ≥ 8 → head +8 % wider, wire +0.1 taller; lives = 1 → face turns to players twice as
often; staring player's stare → whisper unchanged, but face alignment starts earlier (visual only);
tier 4: the slab *cracks* — face splits into two offset halves (second thin pale box, +1 part), grin
doubles. Dread high → twitch cadence tightens 3–9 → 3–6 ticks.

**Tell & counterplay:** tell = whispers (existing) + the face orienting toward you (new, readable).
Counterplay unchanged: look away before `stareTicks`; being marked loud (hounds) unchanged.

---

### 4.4 Mimic (mimic) — *lies; it is a chest until it isn't*

**Fear:** the only honest-looking object in the facility is the trap; the reveal is a body that was
folded inside a box.

**Dormant silhouette:** a Loot Chest, and *nothing else* — no limbs, no eyes, no glow (limbs are attached
only on trigger; see §4.4 mechanics). Chest body stays the `Loot Chest` block attachment (identical to
real chests — chest-ness is gameplay, untouched).

**Reveal silhouette** (instant, 15 blocks): lid snapped vertical-back, a mouth where the lid was — two
teeth rows on the *inside* of the lid and chest lip, tongue lolling forward; two wool arm-stalks unfold
from the sides (long, 1.8, held high like a crab), four stub legs splay the chest off the floor. Reads
as "chest with spider legs and a mouth" — instantly not a chest, instantly attackable-read.

```
  MIMIC — dormant        reveal (side)         reveal (front)
   +--------+            | \__                 +--------+
   |________| <-lid      |  || <-lid back      |  o  o  | <-eyes under lid rim
                         |======| <-teeth row   | ====== | <-teeth
                         /||    ||\            / ||  || \
                        / ||    || \          /  ||  ||  \
                       '  ''    ''  '        '   ''   ''  '
```

**Proportions:** chest 1.15 × 0.7 (unchanged); revealed: lid at 100°, teeth rows 0.6/0.5 wide, arms
1.8 raised at 45°, legs 0.5 stubs.

**Materials/colours:** chest unchanged; interior fluid `[58,16,16]`, teeth matte bone, arms `Black Wool`
texture (cloth-wrong), legs `Dark Red Brick` (existing), eyes dead ember `[120,40,24]` **only after
trigger**, hideDist 14.

**Animation set:**
- *dormant*: absolutely static — not one part exists (fixes the limb tell).
- *reveal* (`triggerMimic`): parts are created pre-folded (lid closed, arms folded flat, opacity 0),
  then: 0 → 0.25 → 0.55 opacity steps (≥ 0.15 s apart), lid rotates 0 → 100° over 0.5 s
  (`setEntityRotation`), arms unfold over 0.6 s (offset keyframes), teeth appear at 0.4 s — total ≤ 1.2 s,
  no strobe. Existing `horrorFright` + soul burst stay (timing unchanged).
- *chase*: gait = 3-frame leg cycle at fixed rate vs runSpeed 8.5 (mismatch again), lid bounces ±8°
  behind the run (pursued by its own mouth), arms piston.
- *windup* (within 1.6 × attackRadius): lid slams shut then reopens wider (0.4 s — the bite telegraph),
  `doorClose` once (palette).
- *stun*: glints + lid clamps shut, arms fold (hold).
- *feed*: existing soul particles retinted fluid.
- *despawn* (90 s burn-out, existing): parts delete with the mob (§5 cleanup) — no fade (it just stops
  being there; the burn-out is existing behaviour).

**Reveal:** dormant = indistinguishable (gameplay). Revealed: 30 → legs+lid profile; 15 → mouth, arms;
5/lit → teeth, tongue, eyes. Light gate irrelevant to chest-ness (block texture is unlit-distinct).

**Escalation:** day ≥ 8 → teeth rows +1 each; lives = 1 → reveal starts at 0.2 opacity floor (faster
read, fairness); hunting → lid bounce amplitude up; tier 4: second tongue + eyes ×4 (2 extra parts).

**Tell & counterplay:** tell = it opens (existing trigger), now with windup if you're close. Counterplay
unchanged: real chests don't open.

---

### 4.5 Escalation model (shared)

```
tier = clamp( (day >= 8) + (day >= 15) + (day >= 20)      // 0..3
            + (lives == 1 ? 1 : 0)
            + (this monster is hunting you ? 1 : 0)
            + (max facility dread >= 0.7 ? 1 : 0), 0, 5 )
```

- Inputs are the director's existing inputs (day, lives, dread) + existing AI state — nothing new
  measured, nothing fed back into AI. `FEAR.INTENSITY` scales which tiers are reachable (tier
  contributions multiplied by `clamp(INTENSITY,0,1)` for the dread/hunt parts; INTENSITY 0 → tier 0
  always, i.e. calm look).
- Tier drives: colour shift (one step darker/redder along the palette), +≤3 parts (priority 3), scale
  stretch (`scalePlayerMeshNodes` ×1.00→1.06→1.12 on `TorsoNode`, visual only), idle behaviour (pause
  length, head-sweep frequency), glow step (the one ember eye), twitch cadence.
- Per-shift, not per-tick: tiers recompute on spawn + when `day`/`lives` change + hunt start/end.

### 4.6 Calm look & switches

- `CFG.HORROR_LOOK.ENABLED = false` → exact v9: current parts, colours, `hideDist 40`, jitter motion,
  no rotations, no tiers. Implementation: the visual module returns the legacy spec untouched (and the
  test asserts v9 part counts/colours).
- `FEAR.INTENSITY <= 0` → calm look (tier 0, no snaps/glitches/wall-stares, gentle poses) but monsters
  keep their current simple bodies — matches the existing "director off, monsters play by their own rules".
- `FEAR.REDUCED_EFFECTS` → no discontinuities, no twitch jumps, no opacity steps closer than 1.2 s,
  no warp fade (instant), longer holds, all volumes through `director.cap`.

### 4.7 Silhouette acceptance (the 15-block test)

For each monster, in the dark at 15 blocks, side and front: a player must name the *wrong thing* about it
(height/low head/wire/chest-legs) without seeing a face. The offline preview (§6) renders this view
(black-on-dark at scale) so it can be judged before playtesting; the playtest checklist repeats it at
5/15/30 in flashlight and lamp light.

### 4.8 Optional elites (visual-only, no new AI) — your call

1. **"The Veiled" (elite Hollow)** — rare (config chance on day ≥ 12): skull replaced by a narrow pale
  slit face, +1 arm pair (4 arms, two dangling), veil texture over the head. Same stalker AI. +3 parts.
2. **"The Raw" (elite Hound)** — spine fully exposed (extra vertebrae + 2 rib bars), jaw locked open,
  one dim ember eye. Same hound AI. +3 parts.

Both are spawn-time flags reading config only — zero behaviour change, zero balance change. Recommend
shipping them behind `CFG.HORROR_LOOK.ELITES` so they can be turned off independently.

---

