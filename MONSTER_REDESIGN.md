# Monster redesign — Step 1: read & plan (no code yet)

Status: **awaiting approval.** This document is the Step 1 deliverable: diagnosis, verified API surface,
entity budget, design bible, performance plan, preview plan, and the test plan. Nothing in the game
code has been changed.

How this was verified:

- Read in full: `horrors.js`, `scares.js`, `hiding.js`, `director.js`, `atmosphere.js`, `config.js`,
  `game.js`, `round.js` (lifecycle parts), `admin.js`, `labels.js`, `mock-api.js`, `run.js` (all 145
  tests), `mutations.js`, plus `facility.js`/`hub.js`/`scenes.js`/`story.js`/`flyby.js` for entity usage.
- Read the official docs at `github.com/Bloxdy/code-api` (pinned copy fetched this session):
  `API_REFERENCE.md`, `MESH_ENTITY_DOCS.md`, `ENTITY_SETTINGS.md`, `CLIENT_OPTIONS.md`, `CALLBACKS.md`,
  `MOB_SETTINGS.md`, `PARTICLES.md`, `SKINS_AND_POSES.md`, `SOUNDS_AND_MUSIC.md`, `README.md` (type
  glossary incl. `AnimationSchema`), `CHANGELOG.md`.
- Ran the existing test suite headless (see "Repo findings" for the layout problem): **88/88 pass**,
  **10/10 mutations caught**. Baseline is green before any change.
- Measured live entity counts by running the real game against the mock at day 1 / 12 / 20 with 1 and
  4 players (numbers in §3).

---

## 0. Repo findings you should know first

1. **The test harness does not run as checked in.** The README and `package.json` say `node test/run.js`,
   but the upload is flat: `run.js`, `mock-api.js`, `mutations.js` and `store_v6.js` sit in the repo root,
   and the doc fixtures (`api_methods.txt`, `client_opts.txt`, `entity_set.txt`, `ITEM_NAMES.txt`,
   `BLOCK_NAMES.txt`) sit at root instead of `test/docs/`. The files themselves import `../config.js`,
   `./docs/…`, `./legacy/store_v6.js` — i.e. they were written for this layout:

   ```
   repo/
     *.js                  (game files — unchanged)
     test/run.js
     test/mock-api.js
     test/mutations.js
     test/docs/{api_methods,client_opts,entity_set,ITEM_NAMES,BLOCK_NAMES}.txt
     test/legacy/store_v6.js
   ```

   `node run.js` from root crashes (`Cannot find module '/home/user/config.js'`). I reconstructed the
   intended layout in a temp copy (no repo changes) and it passes 88/88 and 10/10. **First implementation
   step (pending your approval): move those files into the layout above** — pure moves, no code edits,
   so `node test/run.js` and `node test/mutations.js` work as documented.
2. **Local doc lists are current.** `api_methods.txt` is missing only membership/product methods
   (irrelevant); `client_opts.txt` is missing only `airKeepsSurfaceVelocity`; `entity_set.txt` matches
   `ENTITY_SETTINGS.md` exactly. Everything this redesign needs is already in the local lists, so the
   "no undocumented api members" test will cover the new code with no fixture changes.
3. `store_v6.js` at root is a **test fixture** (it imports `../../config.js`); no game file references it.

---

## 1. Diagnosis — why each monster fails visually

### What you wrote: confirmed

| Claim | Verdict | Evidence |
|---|---|---|
| Boxes never rotate; diagonal view = flat stack | **Confirmed** | The only positioning call is `setPosition` (horrors.js `syncParts`). `setEntityRotation`/`setEntityHeading` appear nowhere in the project. Offsets are yaw-rotated around the mob in `syncParts`, but each box keeps world-axis orientation. |
| Nothing animates; they glide | **Confirmed for followers** | No `animateEntity` anywhere. Followers move smoothly with the mob every `FOLLOW_EVERY = 2` ticks. |
| Saturated cartoony palette, glowing parts at 40 blocks | **Confirmed** | Eyes `[255,0,0]`, hound eyes `[255,190,0]`, mimic eyes `[255,230,0]`, teeth `[235,225,170]` — teeth are *emissive* (`glow=true` in `teeth()`), and every glowing follower is created with `hideDist: 40`. |
| One static look; no day / lives / hunting / light response | **Confirmed** | Monster visuals read no config beyond `CFG.BASE_OPACITY`; `horrors.js` never touches `economy.day`, `economy.lives`, dread, or light state. |
| No visual build-up for attack / chase / stun / "taken" | **Confirmed, with one nuance** | Stun has a small glint burst (`stunFx`); death fires the scare face (`round.downed` → `scares.fire`). The *monster* itself has no windup, no chase posture, no feed moment. |
| Silhouettes read as Minecraft mobs | **Confirmed** | Bodies are `BloxdBlock` limbs on Zombie/Wolf skeletons (`BASE_MOB`), plus axis-aligned boxes. |

### Corrections and additions

1. **Part counts are bigger than "a handful", and uneven.** Measured (followers = `attemptCreateMeshEntity`,
   attachments = `updateEntityNodeMeshAttachment` on mob nodes):

   | monster | follower boxes | orbit BloxdBlocks | node attachments | notes |
   |---|---|---|---|---|
   | stalker | 13 | 0 | 5 | skull, 2 eyes, maw, 7 teeth, 2 ribs |
   | hound | **25** | 0 | **0** | the whole hound is followers — it glides completely |
   | watcher | 6 | 4 | 5 | head, eyes, grin + 4 orbiting bedrock shards |
   | mimic | 15 | 0 | 5 | lid, 11 teeth, tongue, 2 eyes |

2. **Attached limbs already animate — wrongly.** Node attachments ride the base mob's skeleton, so the
   Zombie's built-in walk swings the torso/arms/legs while the follower skull/teeth glide. That
   internal mismatch (limbs stepping, head floating) is part of why it reads wrong, not just "everything glides".
3. **There *is* motion — it's noise, not animation.** Random position jitter (40 % chance per part per
   sync, ±`twitch`), watcher mob re-positioned ±0.12 every 3–9 ticks, orbiting shards on a sin/cos.
   None of it is gait, head turns, or state-driven.
4. **An existing budget bug, not just style.** At day 12/20 the lobby holds **150–166 Box entities**
   (measured, §3). The documented cap is *nearest 100 of one mesh kind per player* — so at high day,
   Box parts can already be culled mid-monster depending on distance (the ordering of hideDist vs the
   100-cap is undocumented — see §8). The redesign must *reduce* Box counts and tier them by hideDist,
   not merely restyle.
5. **The Mimic gives itself away.** Its dark wool arms and brick legs are attached while dormant —
   a "chest" with limbs sticking out of it. Dormant state must show chest only.
6. **The Hollow's freeze is invisible.** `freeze()` stops it correctly (gameplay intact), but nothing
   changes visually — no snap, no pose change, so the player gets no readable "it noticed you looked" moment.
7. **Glow is worse than eyes.** 7 (stalker) + 9 (hound) + 11 (mimic) emissive teeth at hideDist 40 —
   grins floating in the dark at 40 blocks.
8. **Hitbox vs body (must document, not change):** `attackRadius` is 2.2 / 2.4 / 2.2 (stalker/hound/mimic);
   the actual hitbox is the base Zombie/Wolf body (~0.6 × 1.9). Visual bodies today reach 3.45 blocks
   tall (watcher head). New visuals keep width ≤ ~1.2 and reaching limbs ≤ ~2.4 so a swing never visibly
   hits air or passes through a torso. No damage/range values change.

---

## 2. What the documented API actually lets us do

Every item below cites the exact doc entry. ✅ = documented and usable; ⚠ = documented but semantics
need one playtest check; ❌ = not supported (closest alternative given).

### 2.1 Rotation and transforms

| Capability | Doc entry | Notes |
|---|---|---|
| ✅ Rotate any server-auth entity | `API_REFERENCE.md` → **`setEntityRotation`**: "Set the rotation for a server-auth entity. A mob or player-shaped entity turns its head first; set the lockHeadToBody entity setting to turn its whole body." | This is the fix for "boxes never rotate". Mesh entities are server-created/position-synced; round-trip check with `getEntityRotation` in the preview command (§6). **Units (deg vs rad) are not documented** — first playtest verifies. |
| ✅ Read rotation | `API_REFERENCE.md` → **`getEntityRotation`** → `[number, number, number]` | |
| ✅ Heading shorthand | `API_REFERENCE.md` → **`setEntityHeading`** / **`getEntityHeading`** | Single-number yaw; units undocumented. |
| ✅ Whole-body turning | `ENTITY_SETTINGS.md` → **`lockHeadToBody`** ("Whether the entity turns as one piece, so api.setEntityRotation sets where its whole body faces… Works on mobs, players and Person mesh entities"); `CHANGELOG.md` 26 Oct 2026 | Set on the mob so attached limbs face where we aim. Visual only — AI turning is untouched. |
| ⚠ `autoRotate` | `MESH_ENTITY_DOCS.md` / `README.md` → `CommonMeshEntityOpts.autoRotate?: boolean` | Field documented, **semantics not described**. Will audition in playtest; not relied on in the design (we set rotations explicitly). |
| ⚠ `meshOffset` | same `CommonMeshEntityOpts` | Mesh-local offset; we currently pass offsets to `setPosition` instead — keep that (proven) and use `meshOffset` only if auditioned. |
| ❌ Smooth movement/lerp | — | Only `setPosition` (`API_REFERENCE.md` → **`setPosition`**, accepts `x, y, z` or `[x,y,z]`). Movement wrongness is done by our own quantised poses, never by fighting the mob's position. |

### 2.2 Animation

| Capability | Doc entry | Notes |
|---|---|---|
| ✅ Keyframe animation | `API_REFERENCE.md` → **`animateEntity`** ("Keyframes can rotate, move and scale each part; a scale multiplies the part's own… Scale keyframe values are clamped to between -16 and 16") + full types in `README.md` → *ANIMATION SCHEMA TYPES*: `AnimationSchema { animationDurationMs, loop, nodeAnimations }`, `KeyframeSchema { timeFraction, rotation?, position?, scale? }`, rotations in **radians**, `LerpPointSchema` with **`pre`/`post` points for discontinuities** (→ stop-motion snaps, the Hollow's "snapped into pose"), `loop: boolean \| "hold-on-last-frame"`. | Call once per visual state; engine advances time. Loop for gaits, one-shot for attacks. |
| ✅ Built-in clips by name | `API_REFERENCE.md` → `animateEntity`: pass a clip name (`"animation.quadruped.head_wave"` / `"head_wave"`) — "adds onto the entity's automatic animation… An entity without animation, or a name no clip has… plays nothing" | **Failure is safe (plays nothing)**. Exact clip names for Zombie/Wolf are undocumented → audition via `!monster` (§6). |
| ✅ Node names | `README.md` `NodeSkeletonAnimationSchema = Record<NodeName, …>` — `NodeName` itself is never enumerated; the only documented node list is `MESH_ENTITY_DOCS.md` → **`EntityNamedNode`**: `TorsoNode \| HeadMesh \| ArmRightMesh \| ArmLeftMesh \| LegLeftMesh \| LegRightMesh` | Design uses exactly these six; anything else risks a silent no-op. |
| ❌ Animate follower boxes | — | Follower `Box` entities have no skeleton. Their motion = our `setPosition`/`setEntityRotation` math in `syncParts` (already the pattern). |
| ✅ Mob node attachments animate with the mob | `MESH_ENTITY_DOCS.md` → **Node Mesh Attachment** (`updateEntityNodeMeshAttachment(eId, node, type, opts, offset, rotation)`, `EntityNamedNode`, `opts`, `offset`, `rotation`, detach with `type: null`) | Core mass rides bones → inherits `animateEntity` keyframes *and* the engine walk (deliberate: we layer stop-motion on top). **Rotation units at attach time undocumented** (current code already passes values — keep convention). **Multiple attachments per node: undocumented — design assumes one per node (6 max).** |
| ⚠ Interplay schema vs built-in walk | `animateEntity` doc mentions clips layering; schema-vs-walk behaviour is not spelled out | Audition item (§8); either additive or override is acceptable visually. |

### 2.3 Mesh entity options (`MeshEntityOpts`)

From `MESH_ENTITY_DOCS.md` → *Mesh Types* and `README.md` → `MeshEntityOpts` / `CommonMeshEntityOpts`:

- ✅ **Box**: `width/height/depth`, `diffuseColor`, `emissiveColor`, `backFaceCulling` (default true),
  `texture` ("Can be a blockname. Wraps every one block"), `faceUV`, `animateTexture` (animated blocks
  e.g. Lava/Red Portal cycle frames), plus common `hideDist`, `meshOffset`, `autoRotate`, `lineToEId`.
  → **Texture is the big win for "wet/rotted" detail**: a `Box` with an `Obsidian`/`Black Wool`/etc.
  block texture reads as material without becoming a cube. `backFaceCulling: false` for thin mouth
  interiors seen from inside. `lineToEId` ("EntityId to connect to using a line") can tie jaw halves
  with a strand — free, no extra entity.
- ✅ **BloxdBlock**: `blockName`, `size: number | [number, number, number]` (3-value supported — already
  used), `enchantmentTier` (node-attached sheen only).
- ✅ **Person**: `size`, `textures?: Partial<Cosmetics>`, `pose?: PlayerPose`. Poses from
  `SKINS_AND_POSES.md` → *Poses (7 poses)*: `standing, sitting, zombie, gliding, driving, sleeping, riding`;
  skin parts/skins enumerated there (46 heads, 56 bodies, …). A `Person` mesh = **one entity** that is
  humanoid-shaped, poseable, `lockHeadToBody`-able (CHANGELOG) — candidate core body for the Hollow/Watcher
  (audition; fallback is the current attachment rig).
- ✅ **ParticleEmitter**: `ParticleSystemOpts` + `height/width/depth`, `emitRate`, `emitterShape: "box"|"ring"`,
  `dir1/dir2`, `followTargetMeshOffset`, `hideDist`. Continuous emitters as entities (count toward 400 —
  §3). Default plan: **not used**; keep `playParticleEffect` bursts (no entity) behind `PARTICLE_EVERY`.
- ✅ **Update / delete**: `MESH_ENTITY_DOCS.md` → **`updateMeshEntity(eId, type, opts)`** (change colour,
  hideDist, texture on tier change — merge-vs-replace semantics ⚠ audition), **`deleteMeshEntity(eId)`**.
- ✅ **Creation + limits**: `attemptCreateMeshEntity(type, opts, name, physicsOptions, initiatorId)` —
  returns `null` at the limit: *"400 without physics (audio entities count too), 100 with physics"* and
  *"each player sees only the nearest 100 mesh entities of one kind (the mesh type, or the block name for
  a BloxdBlock)"* (`MESH_ENTITY_DOCS.md` → *Limits*). Current code already tolerates `null`.

### 2.4 Scale

| Capability | Doc entry | Notes |
|---|---|---|
| ✅ Visual node scaling on lifeforms | `API_REFERENCE.md` → **`scalePlayerMeshNodes`**: "Model node scaling is applied to lifeforms; for mesh entities, this setting affects nametag placement and interaction reach, not the model's nodes. State from prior calls is lost — pass all scales at once"; `ENTITY_SETTINGS.md` → **`meshScaling`** (`EntityMeshScalingMap`, keys = the six nodes) | Stretched proportions (escalation) on the mob's own model **without touching physics**. Whether node-attached meshes inherit the scale ⚠ audition. |
| ✅ Whole-mesh scale | `MESH_ENTITY_DOCS.md` → `PersonOpts.size` | For Person-based bodies. |
| ✅ Keyframe scale | `animateEntity` (`scale` clamped −16..16) | Breathing/swell pulses; gentle, slow. |
| ❌ **`setLifeformScale` for our monsters** | `API_REFERENCE.md` → **`setLifeformScale`**: "Set the **visual + physical** scale" | Physical = hitbox change = gameplay change → **not used** on monsters (constraint: hitboxes unchanged). Closest alternative: `scalePlayerMeshNodes` (visual only). |

### 2.5 Per-player visibility / opacity

- ✅ `ENTITY_SETTINGS.md` → **`opacity`** ("Fractional values will use **dithering**; 0 hides the entity
  but not its name tag"), **`canSee`** ("Whether the entity can be seen by the relevant player").
  Setters: `setTargetedPlayerSettingForEveryone`, `setOtherEntitySetting(pid, eid, …)`,
  `setOtherEntitySettings`, `setEveryoneSettingForPlayer` (all in `ENTITY_SETTINGS.md`), helpers
  `setPlayerOpacity` / `setPlayerOpacityForOnePlayer` (`API_REFERENCE.md`).
- ✅ Per-player reveal: server knows each player's `getPlayerFacingInfo` + torch range (we set
  `heldLightRangeOverride` in `round.js`) → cone+LOS check server-side → flip `canSee` **only on state
  change** (hysteresis) for detail parts. Distance reveal is cheaper and static: per-part `hideDist`.
- ⚠ Dithering means opacity fades are screen-door steps, not smooth alpha — fade in coarse gentle steps
  (and instantly under REDUCED_EFFECTS).

### 2.6 Particles

- ✅ `API_REFERENCE.md` → **`playParticleEffect(opts, clientPredictedBy?)`** with `TempParticleSystemOpts`
  (`README.md` — note `hideDist` is **required** in the type; current calls omit it — will add) and
  `PARTICLES.md` for the legal `texture` list (15 names: `arrow, bubble, critical_hit, drift, effect_5,
  fishingFishSilhouette, generic_2, glint, heart, pixel_puff_6, scary_face, snowflake, soul_0,
  square_particle, z-particle`) and `presetId` list. Blend modes in `ParticleSystemBlendMode`.
- ⚠ `API_REFERENCE.md` → **`updateMeshParticleSystems(updates: MeshParticleSystemUpdates)`** — the type
  `MeshParticleSystemUpdates` is **referenced but never defined anywhere in the docs** → **not used**
  (undocumented shape). Closest alternative: recreate/retarget emitters, or bursts via `playParticleEffect`.
- Emission is one-shot (`manualEmitCount`) — no strobing by construction; rates stay low and irregular.

### 2.7 Mobs, sounds, callbacks

- ✅ `attemptSpawnMob` / `despawnMob` / `setMobAiState` (+ `{hold:true}`) / `setMobSetting` — `API_REFERENCE.md`,
  `MOB_SETTINGS.md` (*Mob AI* states table, settings list). Unchanged by this redesign.
- ✅ `playSound(pid, name, volume, rate, posSettings)` — `API_REFERENCE.md`: volume **0-1**, rate **0.5-4**.
  Names restricted to `CFG.FEAR.PALETTE`; all 17 palette names verified present in the official
  `SOUNDS_AND_MUSIC.md` this session.
- ✅ Cleanup hooks: `CALLBACKS.md` → **`onMobDespawned`** ("killed, despawned by the world, or removed by
  code") and **`onEntityDeleted`** — already wired (`onMobDespawned` → `horrors.onMobDespawned`).

### 2.8 Not supported (closest alternative)

| Want | Status | Alternative |
|---|---|---|
| Custom imported models / Blockbench meshes | ❌ | 5 mesh types only; wrongness comes from proportions, joints, rotation, texture and motion. (`BlockbenchAnimationSchema` exists for *animation*, not models.) |
| True alpha transparency | ❌ | `opacity` dithers; use coarse steps, or reveal by `canSee`/`hideDist` instead of fades. |
| Shadows / light emitted by emissive parts | ❌ | Emissive = self-lit colour only; lamps dying is already done via `facility.flickerNear`/`blink` (blocks). |
| Rotating followers "for free" | ⚠ | `autoRotate` semantics undocumented → explicit `setEntityRotation` per part (quantised, delta-gated). |
| Smooth path movement | ❌ | `setPosition` only; wrongness via quantised limb poses over smooth translation (which is the intended effect anyway). |
| Per-player distance reveal cheaply | ❌ | Static `hideDist` per part; per-player `canSee` only for light-gating on state changes. |

---

## 3. Entity budget (measured)

Caps (from `MESH_ENTITY_DOCS.md` → *Limits*): **400** live mesh+audio entities lobby-wide; **nearest 100
of one kind per player** (kind = mesh type, or block name for BloxdBlock).

### 3.1 Fixed overhead (measured with the mock)

| Where | Entities | Lifetime |
|---|---|---|
| Hub labels (pads + 3 signs) | 8 Box | permanent |
| Story NPC (10 boxes + 1 label) | 11 Box | while Dobbs built |
| Facility labels (EXTRACT, VAULT) | 1–2 Box | per shift |
| Director scratch messages | 3–6 Box | per shift |
| Scare face | 11 Box **per player** (max 1 per player at a time) | ~1 s bursts |
| Title scene | 2 Box + 1 audio | title only (never during play) |
| Lift scene | 1 audio | lift only |
| Flyby tutorial | 5 | only while a tour runs |

In-facility fixed competitors during play ≈ **5–8 Box** (facility labels + scratches); hub/story labels
are ~80 blocks away (hideDist 30–45 → culled from view; they still exist in the 400 total).

### 3.2 Monsters (measured, current code)

| Scenario | monsters | follower Box | orbit (Bedrock) | attachments* | lobby Box total |
|---|---|---|---|---|---|
| day 1, 1 p | 1 hound | 25 | 0 | 0 | **52** |
| day 1, 4 p | 1 hound | 25 | 0 | 0 | 49 |
| day 12, 1 p | 3 stalker + 3 hound + 2 watcher | 134 | 8 | 25 | **150** |
| day 12, 4 p | same | 134 | 8 | 25 | 151 |
| day 20, 1 p | 4 stalker + 3 hound + 2 watcher (caps) | 147 | 8 | 30 | **164** |
| day 20, 4 p | same | 147 | 8 | 30 | 166 |

\* node attachments are `updateEntityNodeMeshAttachment` calls, not `attemptCreateMeshEntity` — whether
they count against the 400/100 caps is **not stated in the docs** (§8). Design is budgeted to the
conservative assumption that they **do** count.

Monster counts do **not** scale with players below 25 players (`countsFor` only adds at players ≥ 25);
day 20 = 9 monsters regardless of lobby size (caps 4/3/2). Mimics add ≤ 1 at a time (90 s burn-out).

### 3.3 Totals vs caps, today

- Global: worst measured ≈ 166 Box + 0 audio ≈ **177 of 400** with a scare burst ≈ 221 — fits, but the
  redesign's extra states must not blow it.
- Per-player kind cap: **150–166 Box already exceeds 100 at day 12/20** → today's far monsters can lose
  parts to the nearest-100 rule. This is the binding constraint.

### 3.4 Design targets (what we build to)

Per monster, with `hideDist` tiers doing distance LOD for free:

| tier | parts | hideDist | purpose |
|---|---|---|---|
| attachments (mob nodes) | ≤ 6 | 40 | core mass on bones (if they count toward 100: budgeted) |
| silhouette followers | ≤ 3 | 40 | head/limb breaks that must read at 15–30 blocks |
| detail followers | ≤ 4 | 12–14 | teeth, face, texture — only readable close/lit |
| tell / emissive | ≤ 1 | ≤ 14 | the one deliberate glow, if any |
| pooled decals | 2 shared | 8 | footprint/drag marks (repositioned, not spawned) |

- **Visible-beyond-14-blocks budget per monster: ≤ 9 counted parts** (6 attach + 3 silhouette).
- Worst case day 20, all 9 monsters inside 40 blocks of one player, conservative counting:
  8 in-facility fixed + 9 × 9 = **89 ≤ 100** ✓.
- Global worst case: 9 × (6+3+4+1) = 126 + 8 fixed + 44 scare burst ≈ **178 + hub/story 21 + audio ≤ 2 ≈ 201 ≤ 400** ✓,
  with ~180 headroom for escalation extras (+≤3/monster) and preview spawns.
- **Documented fallback:** parts carry a priority (0 silhouette → 3 escalation detail); creation walks
  priority order; a `null` from `attemptCreateMeshEntity` drops the lowest-priority part only (already
  tolerated). If live mesh entities exceed `CFG.HORROR_LOOK.BUDGET_SOFT` (320), new spawns start one
  detail tier down. `!parts` shows degradation.

---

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

## 5. Performance plan

Sandbox limits: instruction/memory bounded; the mock and tests must stay fast; entity caps are hard.

**Per-tick call budget (design):**

| call | when | worst case (day 20) |
|---|---|---|
| `setPosition` | every sync tick, **delta-gated** (skip if moved < 0.01 and rotation unchanged) | ≤ 9 monsters × ≤ 14 parts ÷ cadence |
| `setEntityRotation` | only when a part's quantised bucket (15°) changes | ≈ 0 when still, ≤ parts when turning |
| `animateEntity` | **visual-state change only** (compared on the existing LOS tick) | ≤ a few per minute per monster |
| `updateMeshEntity` | tier change only (day/lives/hunt transitions) | ≤ a few per shift per monster |
| `setOtherEntitySetting` (light gate) | lit-state change only, 2-tick hysteresis, config-gated | ~0 idle |
| `playParticleEffect` | existing `PARTICLE_EVERY` (10), **skipped when no player within 26 blocks** | ≤ 1 burst / 10 ticks / near monster |

**Stagger & LOD:**
- Sync cadence by distance to nearest player: ≤ 16 → `FOLLOW_EVERY` (2, unchanged), ≤ 32 → 4, else → 8.
  Offset by `h.phase` so monsters never sync on the same tick (phase exists already, unused for this).
- Detail parts (`hideDist ≤ 14`) also skip sync entirely beyond 20 blocks (invisible anyway).
- Prebuilt artifacts: animation schemas, pose tables and palette ramps are **built once per
  (kind, state, tier)** and cached on the horror object — no per-tick allocation; part records hold only
  `eid, off, rot, pri, lod, glow` (≈ 6 numbers × ≤ 14).
- Shared data: one pure-data `monster-design.js` (no `api`, no `safe`) consumed by the game module *and*
  the offline preview generator — one source of truth for offsets, colours, states.

**Cleanup matrix (no leaks):**

| path | action |
|---|---|
| `remove(h)` | delete all follower eids (existing), detach node attachments with `type: null` (documented), delete pooled decals, clear caches → `despawnMob` (existing) |
| `onMobDespawned` | same as remove minus `despawnMob` (existing pattern) |
| `despawnAll` → round end (`round.js`) / `shedMemory` → round end | existing call chain; extended cleanup rides it |
| player leave | per-player `canSee`/`opacity` settings die with the player (engine-side); test asserts no orphan settings or eids |
| evict | parts kept, repositioned (existing) — no allocation |
| death | monsters never die (`maxHealth 9999`); `onEntityDeleted` remains the safety net |
| mock budget | mock returns `null` at 400 → exercises the graceful-degradation path in tests |

**Memory:** no history arrays beyond last-position per part; no closures per tick; schemas cached;
`h.vis` is a small fixed-shape object; everything zeroed in `remove`.

---

## 6. Preview plan (judge designs before & during playtesting)

**1. Owner commands (admin.js, owner-only, no gameplay effect):**
- `!monster <kind> [state] [tier] [dist]` — e.g. `!monster stalker frozen 3 15`. Spawns `dist` blocks
  ahead (default 6, like `!spawnboss`), applies the visual state override + escalation tier for
  inspection, optionally freezes the AI (`freeze(h, true)` — existing function) so pose can be studied.
  Preview monsters are tagged `h.preview` (excluded from director pressure/cue logic — spawn-only, like
  today's `free` flag).
- `!monster clear` — removes all preview-tagged monsters.
- `!parts` — readout: live mesh+audio count vs 400 (by type), per-monster part counts (attachments /
  followers / decals) vs design target, Box entities within 40 blocks of *each* player vs the 100-kind
  cap, missing-part counters (budget degradation), current tier inputs (day, lives, dread, hunting).
- `!spawnboss` stays exactly as-is (backwards compatible; `!monster` supersedes it).

**2. Offline single-file HTML preview (practical, no server):**
- `tools/gen-preview.mjs` (Node, runs anywhere) imports `monster-design.js` and writes
  `preview/monsters.html` — one self-contained file, open in a browser.
- Renders per monster × state × tier: **orthographic side / front / top** views drawn from the actual
  part list (offsets, sizes, rotations — same data the game uses), a **15-block silhouette test**
  (parts as flat black shapes on near-black, scaled), palette swatches, hideDist rings (5/15/30),
  and a part table (priority, kind, glow, hideDist, count).
- Regenerate after any design-data edit; it is the pre-play gate for §4.7.

**3. In-play judging:** the playtest checklist (final deliverable) covers each monster at 5/15/30 blocks,
flashlight cone vs lamp light, silhouette naming, things popping early, late-day lobby performance, and
the first config knobs to turn (listed per symptom: "too much" → `INTENSITY`, glow hideDist, twitch
cadence; "too little" → tier thresholds, detail hideDist, pause lengths).

---

## 7. Test plan (extends `test/mock-api.js`, `test/run.js`, `test/mutations.js`)

**Mock extensions:**
- Track every mesh/audio entity with creation seq + **owner via call-stack inspection** (which project
  file created it — horrors vs labels vs scares vs scenes; no production code changes), live count vs
  the documented **400 cap (return `null` when exceeded)**, and per-kind live counts.
- Geometric **nearest-100-of-a-kind check** per player (mock knows positions + `hideDist`) → violation
  when a part that should be visible falls outside a player's nearest 100 of its kind.
- Record `setEntityRotation` / `setEntityHeading` / `animateEntity` / `updateMeshEntity` /
  `updateEntityNodeMeshAttachment` calls (args validated).
- Validate mesh opts per type against documented keys/ranges: Box keys ⊆ documented set, sizes > 0,
  colours 3-number arrays, `texture` ∈ block names, `animateTexture` ⇒ texture present; BloxdBlock
  `blockName` valid, `size` number>0 or 3-array; Person `pose` ∈ 7 documented poses, textures ∈ skins
  list; ParticleEmitter required fields + `texture` ∈ `PARTICLES.md` list.
- Validate `playParticleEffect`: required `TempParticleSystemOpts` fields (incl. `hideDist`), texture or
  presetId from `PARTICLES.md`, colours `[r,g,b,a]`, `manualEmitCount` > 0.
- Validate `animateEntity`: known node names (six), `timeFraction` ∈ [0,1], scale components clamped
  −16..16, `animationDurationMs` > 0; or a string ≤ 128 chars.
- `setPosition` on an unknown entity → violation (catches use-after-delete leaks).

**New tests:**
1. Part counts per monster and lobby totals at day 1/12/20 × 1/4 players stay under 400 global and
   under 100-per-kind within 40 blocks of any player (with escalation extras on).
2. Parts follow their monster: after movement, each part ≈ `pos + yaw(offset)`; forward parts land in
   front; rotation calls match `h.fwd` within tolerance; parts removed on remove / despawn / death-path /
   round end / player leave — **no leaks across many shifts** (extend the existing leak test).
3. Escalation: tier function outputs for day/lives/hunting/dread; `updateMeshEntity`/`animateEntity`
   fire on tier change and not every tick.
4. Reduced-effects + INTENSITY 0 → calm look (no snap keyframes, no twitch jumps, opacity never steps
   twice within 1.2 s, tier 0).
5. Master switch off → v9 look (legacy part counts/colours/`hideDist`, zero new call types).
6. Visual states change without changing AI: same scenario with look on/off → identical `setMobAiState`
   call log, identical mob positions/hit events; visuals differ.
7. Existing horror/director tests **unchanged and passing** (Hollow freeze, Watcher stare/warp, Hound
   hearing, Mimic, finale, pressure, reduced-effects variants…).
8. Full 4-minute shift × 1/2/4 players clean (existing test + budget/violation assertions).
9. No undocumented `api.*` members (existing scan picks up new files automatically).
10. Sound discipline: every new `playSound` in palette, volume 0-1, rate 0.5-4 (existing scan + mock).

**New mutation checks** (add to the existing 10):
- Break `remove()` part cleanup → leak test red.
- Disable the budget/priority gate (parts over cap) → budget test red.
- Ignore `REDUCED_EFFECTS` in the visual layer → reduced-effects test red.
- Remove the stalker's freeze-on-watch → existing Hollow test red (proves the rule is pinned).

---

## 8. Open verification items (need one playtest session with `!monster` / `!parts`)

These are documented-but-ambiguous or undocumented-semantics points; each has a safe fallback already
designed in:

1. `setEntityRotation` on a `Box` mesh entity works + units (deg/rad). Fallback: quantise both and probe.
2. Do node attachments count toward the 400 / nearest-100 caps? (Design already budgets "yes".)
3. `autoRotate` semantics (not relied upon).
4. `animateEntity` schema vs built-in mob walk (additive vs override) + which clip names Zombie/Wolf have
   (failure plays nothing — safe).
5. Multiple attachments per node (design assumes 1/node).
6. Whether `scalePlayerMeshNodes` scaling carries attached meshes.
7. `updateMeshEntity` partial-opts merge vs full replace.
8. hideDist-vs-nearest-100 culling order (design survives either).
9. Attaching to `Person` meshes + Person `animateEntity` (only if we audition the Person-body option).

---

## 9. Planned config surface (all tunables; no numbers in logic)

```js
CFG.HORROR_LOOK = {
  ENABLED: true,            // false => exact v9 look
  LOD: { NEAR: 16, MID: 32, SYNC: [2, 4, 8], DETAIL_DIST: 14, PARTICLE_RANGE: 26 },
  BUDGET: { MAX_PER_MONSTER: 14, SOFT_TOTAL: 320, DETAIL_TIER_DOWN_AT: 320 },
  LIGHT_GATE: true,         // per-player canSee reveal by flashlight cone
  DECALS: true,             // pooled footprint/drag boxes
  ESCALATION: { DAY: [8, 15, 20], LIVES: 1, HUNT: 1, DREAD: 0.7, INTENSITY_MIN: 0.01 },
  ELITES: { ENABLED: false, VEILED_CHANCE: 0.15, RAW_CHANCE: 0.15, MIN_DAY: 12 },
  PALETTE: { /* the §4.0 colours */ },
  per-monster: { /* proportions, poses, hideDist tiers, timings, glow */ },
}
```

Plus `monster-design.js` (pure data: part lists per monster/state/tier, pose keyframes, palette ramps)
and a new `horrors_look.js` (visual layer, ctx-injected, `safe()` around every api call, no globals).
`horrors.js` keeps the AI byte-for-byte where tests pin it; the visual layer only *reads* AI state.

**Module split:** `horrors.js` (AI, unchanged behaviour) + `horrors_look.js` (states, poses, sync,
reveal, escalation) + `monster-design.js` (data) + `tools/gen-preview.mjs` (offline preview). Keeps
`horrors.js` from bloating and gives tests a pure-data seam.

---

## 10. What will *not* change (pinned by tests)

Damage, speeds, `attackRadius`, AI state machines and their call order, LOS/stare/watch maths
(`watchedBy`, `stareTicks`, cone/range), hiding rules, director/dread/balance, mimic chest-ness,
stalker freeze-on-watch, hound noise reaction, sound palette discipline, rounds/shop/classes/artifacts/
lives/milestones/scenes/story/camera/leaderboard/admin. Hitbox note (§1.8) documented in the bible.
