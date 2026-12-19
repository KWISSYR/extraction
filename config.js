// config.js - every tunable number lives here. No logic.
export const CFG = {
  // ---- Owner ----
  OWNER_NAME: "kwissyr",
  OWNER_REQUIRES_LOGIN: true, // name match only counts for a signed-in account (guests can't spoof it)
  OWNER_GOLD: "#FFD700",

  // ---- Performance ----
  BUILD_CAP: 180,          // max api.setBlock calls per tick (spec: 150-200)
  LOOT_SPAWNS_PER_TICK: 6, // item-drop creations per tick during loot placement
  LOS_EVERY: 4,            // ticks between line-of-sight / view refreshes
  PARTICLE_EVERY: 10,      // ticks between particle trails
  FOLLOW_EVERY: 2,         // ticks between mesh-part follow updates

  // ---- Hub (Safe Zone) - floor at y=100 ----
  HUB: { cx: 0, cz: 0, y: 100, half: 14, height: 7 },

  // ---- Facility - floor at y=20 ----
  FAC: { ox: -50, oz: -50, oy: 20, grid: 10, pitch: 10, room: 9, wallH: 4, loops: 25 }, // size = grid * pitch + 1

  // ---- Round loop ----
  LOBBY_TICKS: 30 * 20,     // the bigger facility needs longer to clear and rebuild
  ROUND_TICKS: 4 * 60 * 20,
  ENDING_TICKS: 8 * 20,
  OVERTIME_TICKS: 60 * 20,
  LATE_JOIN_CUTOFF: 40 * 20,   // late joiners auto-deploy until this many ticks remain
  EVAC_WARNING_TICKS: 20 * 20, // "get to the elevator" warning

  // ---- Economy ----
  QUOTA_TABLE: [300, 650, 1200],
  QUOTA_GROWTH: 1.75,
  QUOTA_PER_PLAYER: false, // true => multiply quota by ceil(players / QUOTA_PLAYERS_PER_UNIT)
  QUOTA_PLAYERS_PER_UNIT: 8,
  PERSONAL_CUT: 0.35,
  SURVIVAL_BONUS: 0.5,
  CONTRACT_MIN: 150,
  CONTRACT_MAX: 300,
  HIGH_VALUE_MIN: 60,
  MAX_CASH: 50_000_000,

  // ---- Team lives (whole lobby, saved with the day) ----
  // Each failed quota costs 1 life and the team retries the same day. Losing the last life resets to day 1
  // and restores all lives. A shift in which nobody deployed is voided (no life lost).
  LIVES: { MAX: 3 },

  // ---- Loot ----
  LOOT_BASE: 55,
  LOOT_PER_PLAYER: 0.6,
  LOOT_MAX: 130,
  KEYCARD_NAME: "Vault Keycard",
  MIMIC_CHANCE: 0.25,      // normal chests
  MIMIC_CHANCE_VAULT: 0.34,
  SCRAP: {
    common: { min: 15, max: 45, wMin: 1, wMax: 4 },
    rare: { min: 60, max: 120, wMin: 3, wMax: 7 },
    vault: { min: 150, max: 250, wMin: 5, wMax: 10 },
  },
  WEIGHT_SPEED_PENALTY: 0.012, // speed lost per kg
  WEIGHT_PENALTY_CAP: 0.35,

  // ---- Player ----
  BASE_MAX_HP: 100,
  GOD_SPEED: 1.5,
  SPRINT_SPEED: 5.5,       // blocks/s above which (x speedMultiplier) a player counts as "sprinting"

  // ---- Horrors ----
  // Base mobs are made translucent so the BloxdBlock attachments read as the body.
  // If your client hides attachments together with the base mob, raise this to 0.15-0.3.
  BASE_OPACITY: 0.04,
  STALKER: { cone: 45, damage: 28, blinkEvery: 14, blinkMax: 6, runSpeed: 9 },
  HOUND: { hearRadius: 18, damage: 16, patrolSpeed: 2.6, burstSpeed: 11, burstTicks: 80 },
  WATCHER: { cone: 20, stareTicks: 50, range: 32, warpCooldown: 160, effectMs: 4500 },
  MIMIC: { damage: 22, runSpeed: 8.5 },

  // ======================================================================
  // ---- Monster visual redesign (horrors_look.js + monster-design.js) ----
  // Presentation only: nothing here feeds back into AI, damage, ranges or the director.
  // ENABLED:false restores the exact v9 look (legacy parts, no rotation, no keyframes).
  // Colours, proportions, part lists and animation poses live in monster-design.js.
  // ======================================================================
  HORROR_LOOK: {
    ENABLED: true,
    ROT_UNIT: "auto",        // "auto" = probe the engine's rotation units once (only used to apply ROT_ADJUST); "deg"/"rad" forces it
    ROT_ADJUST: 0,           // extra DEGREES of heading on every synced part if they face the wrong way in playtest
    ROT_PARTS: true,         // false = v9 axis-aligned follower boxes (no heading copy at all)
    FACE_TRACK: true,        // the Watcher slowly turns to face whoever is staring at it (visual only)
    LIGHT_GATE: true,        // detail parts (teeth/face) are hidden per player unless lit: flashlight cone, a lit lamp, or GATE_FORCE blocks
    GATE_FORCE: 6,           // blocks at which detail is readable without any light
    GATE_LAMP: 9,            // horizontal blocks from a lit lamp that count as light
    GATE_CONE: 38,           // half-angle of the flashlight cone (matches DARKNESS.torchAngle)
    DECALS: true,            // pooled footprint / drag-mark boxes (2 per monster, repositioned, hideDist 8)
    LOD: { DETAIL_SKIP: 20, PARTICLE_RANGE: 26, ORBIT_HIDE: 20 }, // DETAIL_SKIP: stop syncing gated detail past this; PARTICLE_RANGE: fx range; ORBIT_HIDE: shard hideDist
    BUDGET: { MAX_PER_MONSTER: 20, LIVE_TOTAL: 340, BOX_FIXED_EST: 27 }, // LIVE_TOTAL: past this, new detail (pri >= 2) is not created; BOX_FIXED_EST: fixed labels for the !parts stress line
    ESCALATION: { DAY: [8, 15, 20], LIVES: 1, HUNT: 1, DREAD: 0.7, MIN_INTENSITY: 0.5 }, // day always counts; lives/hunt/dread only at INTENSITY >= MIN_INTENSITY; INTENSITY <= 0 => tier 0 (calm)
    PAUSE: { EVERY: [120, 260], LEN: [30, 60], TIER_MUL: 2 },          // wrong mid-stride pauses while idle (ticks); longer at escalation tier >= 3
    REVEAL: { STEP_TICKS: 3, RISE_TICKS: 10, LID_RISE: 0.45, LID_OPEN: 0.3, LID_SHUT: 0.06 }, // Mimic unfold: part batches >= STEP_TICKS apart, chest rises over RISE_TICKS, lid tilt drifts between LID_SHUT and LID_OPEN
    FEED: { TICKS: 60, RANGE: 32 },                                      // "it took someone" pose + drips (visual only, set from director.onTeammateLost)
    ELITES: { ENABLED: false, MIN_DAY: 12, MAX: 2, VEILED_CHANCE: 0.15, RAW_CHANCE: 0.15 }, // visual-only reskins; no new AI
  },

  // ---- Map generation ----
  // Relative weights for rooms with 2+ exits. A weight of 0 disables that type here.
  ROOM_WEIGHTS: { hall: 30, office: 0, flooded: 16, flicker: 18, shaft: 16, highloot: 6 },
  DEADEND_WEIGHTS: { hall: 10, office: 60, flooded: 0, flicker: 10, shaft: 0, highloot: 20 },
  ROOM_MAX: { highloot: 8, flooded: 20, shaft: 20 },                // hard cap per facility
  ROOM_LOOT: { hall: 1.4, office: 3, flooded: 2, flicker: 2, shaft: 2, highloot: 6 }, // loot spawn weight
  ROOM_RARE: { hall: 0.28, office: 0.45, flooded: 0.5, flicker: 0.28, shaft: 0.4, highloot: 0.75 },
  CLOSET_CHANCE: { hall: 0.45, office: 0.9, flooded: 0.6, flicker: 0.4, shaft: 0.8, highloot: 0.4 },
  MIN_CLOSETS: 38,

  // ---- Hiding ----
  HIDE: {
    SIGHT_RANGE: 24,
    SIGHT_HALF_ANGLE: 110, // degrees either side of where the monster is heading
    TOUCH_RANGE: 3,        // this close, facing doesn't matter
    MEMORY_TICKS: 30,      // seen standing in the closet this recently still counts
    SEARCH_TICKS: 10 * 20, // how long a monster searches after losing you
    REACQUIRE: 14,         // a searching monster only re-aggros on players this close and visible
  },

  // ---- Atmosphere ----
  ATMOSPHERE: {
    NEAR: 9, FAR: 20,
    LEVELS: [ // calm, uneasy, danger
      { tint: [0.18, 0.14, 0.0, 0.12], fog: 18 },
      { tint: [0.12, 0.05, 0.0, 0.2], fog: 14 },
      { tint: [0.22, 0.0, 0.0, 0.28], fog: 10 },
    ],
    PULSE_MS: 700,
    PULSE_COOLDOWN: 7 * 20,
    AMBIENT_MIN: 7 * 20,
    AMBIENT_MAX: 16 * 20,
    FLICKER_EVERY: 30,
    FLICKER_RADIUS: 9,
  },

  // ---- Difficulty by day ----
  // One row per day. Days past the last row use it, plus one extra monster every EXTRA_EVERY days.
  DAYS: [
    { stalker: 0, hound: 1, watcher: 0, mimic: 0 },    // day 1: one hound, no mimics
    { stalker: 1, hound: 1, watcher: 0, mimic: 0.1 },
    { stalker: 1, hound: 1, watcher: 1, mimic: 0.15 },
    { stalker: 2, hound: 1, watcher: 1, mimic: 0.2 },
    { stalker: 2, hound: 2, watcher: 1, mimic: 0.25 },
  ],
  EXTRA_EVERY: 2,
  MONSTER_CAP: { stalker: 4, hound: 3, watcher: 2 },
  SAFE_RADIUS: 25, // no monsters this close to the elevator (the facility is 101 x 101)

  // ---- Darkness (facility only) ----
  DARKNESS: { ambient: "#07070a", sky: "#000000", minVision: "#060606", fogColour: "#000000", torchRange: 14, torchAngle: 38 },
  LAMP_CHANCE: { hall: 0.3, office: 0.3, flooded: 0.25 },

  // ---- Jump scares ----
  SCARE: {
    ENABLED: true,
    TICKS: 16,                // how long the face stays (20 = 1s)
    COOLDOWN: 50 * 20,        // per player, so it keeps its punch
    RANDOM_CHANCE: 0.05,      // (no longer used: faces are scheduled by the director, see FEAR.FACE)
    CHEST_CHANCE: 0.15,
    BLACKOUT_TICKS: 4 * 20,
  },

  // ======================================================================
  // ---- FEAR: the dread director ----
  // Dread is built from time, day, lives left, carried loot and isolation, then shaped by a build -> peak -> release cycle.
  // Everything the director does (events, drone, heartbeat, monster pressure, finale, face scare) scales with INTENSITY.
  // ======================================================================
  FEAR: {
    INTENSITY: 1.0,         // master dial. 0 = director off (monsters still play by their own rules). 1 = designed. up to 2 = harsher
    REDUCED_EFFECTS: false, // true: no jump-scare face, no camera shake, no blindness/nausea, no loud stings; volume capped
    REDUCED_VOL_CAP: 0.4,
    START_GRACE: 25 * 20,   // calm opening of every shift (dread ramps in)
    WEIGHTS: { TIME: 0.45, DAY: 0.2, LIVES: 0.15, LOOT: 0.15, ALONE: 0.15 }, // add up to ~1.1
    DAY_CAP: 12,            // dread from the day number maxes out here
    LOOT_REF_KG: 25,        // carried weight that counts as "maximum greed"
    ISO_NEAR: 12, ISO_FAR: 50, // nearest teammate closer than ISO_NEAR = not alone, farther than ISO_FAR (or none) = fully alone
    CYCLE: { // ticks. Each cycle: tension builds, peaks for a moment, then releases before the next one is worse
      BUILD: [45 * 20, 70 * 20], PEAK: [10 * 20, 16 * 20], RELEASE: [18 * 20, 28 * 20],
      MUL: { build: [0.55, 1.0], peak: 1.15, release: 0.3 }, // dread multiplier per phase (build ramps between the two)
    },
    EVENT: { SLOW: 18 * 20, FAST: 5 * 20, RELEASE_STRETCH: 2.5 }, // ticks between ambient events at dread 0 / dread 1; release phase stretches them
    DRONE: { EVERY: 5 * 20, VOL: [0.06, 0.32], RATE: [0.5, 0.65] }, // the constant low bed, louder as dread rises (playSound rate is documented as 0.5-4)
    HEART: { MIN_DREAD: 0.35, EVERY: [52, 16], NEAR: 10, NEAR_BOOST: 0.4 }, // heartbeat: driven by dread, nudged up by a monster within NEAR
    LIE_CHANCE: 0.3,        // chance a "direction" sound comes from the wrong side
    SILENCE: { TICKS: [50, 90], ON_HUNT: 40 }, // ambient audio cuts out before a peak set-piece / when something starts hunting you
    PRESSURE: {             // idle monsters drift toward the most stressed player, closer as dread rises, never into their face
      MIN_DIST: [42, 18], MAX_DIST: 55, CHANCE: [0.2, 0.9], // [at dread 0, at dread 1]
    },
    STALKER_STEP: [9, 14],  // ticks between its footsteps while it is hunting. They stop dead when you look at it.
    WEIGHT_NOISE: 0.012,    // hearing radius of Hounds grows by this fraction per kg you carry
    WATCHER: { WHISPER_AT: 0.4, NOISE_BOOST: 1.8, NOISE_TICKS: 60 }, // being stared-out marks you as loud (calls Hounds)
    HIDE: {                 // closets: a monster that lost you (or passes by) comes and tests the closet
      VISIT: true, APPROACH: [80, 140], LINGER: [60, 160], GRACE: 20,
      PASSBY: 8, PASSBY_CHANCE: 0.5,
      FIND_BASE: 0.12, FIND_DAY: 0.012, FIND_WEIGHT: 0.006, FIND_DREAD: 0.2, FIND_MAX: 0.6,
    },
    FACE: { ENABLED: true, MIN_DREAD: 0.7, MAX_PER_SHIFT: 1, CHANCE: 0.35, AFTER_LAMP: 5 * 20 }, // the jump-scare face: rare, earned, at a peak
    RADAR: { VAGUE: true, CD: 30, NEAR: 10, MID: 20, FAR: 30, FAKE_CHANCE: 0.1 }, // Scout radar: a bucket, not a number; sometimes a false blip
    LOSS: { SCREAM_RANGE: 70, LAMP_RADIUS: 18, LAMP_HOLD: 12 * 20, GRIEF_TICKS: 20 * 20, GRIEF_BONUS: 0.25 }, // when a teammate is taken
    LOW_LIFE: { FOG_PENALTY: 3, TORCH_PENALTY: 2, TINT_ALPHA: 0.05 }, // at 1 team life left
    FINALE: { ENABLED: true, MIN_INTENSITY: 0.5 }, // after the evac warning monsters may enter the elevator zone
    LOOK: { CALM: { tint: [0.18, 0.14, 0.0, 0.12], fog: 18 }, DEEP: { tint: [0.12, 0.03, 0.0, 0.26], fog: 11 }, STEPS: 5 },
    SCRATCH: { COUNT: [3, 6], COLOR: [150, 30, 30], TEXT: ["IT HEARS YOU", "DON'T LOOK BACK", "WE WERE ALL HERE", "STAY IN THE LIGHT", "THE EXIT MOVES", "SOMEONE IS STILL IN HERE"] },
    // Only sounds already used by this project (the official docs list no sound names). Audition others with the owner command !sound.
    PALETTE: ["wood1", "step_stone1", "step_stone2", "step_stone3", "step_stone4", "doorOpen-bloxd1", "waterBubble1", "metalDoorKnock",
      "horrorMaleDrone", "horrorFright", "horrorAccent1", "zapAccent1", "zapAccent2", "doorClose", "ominousBellHit", "stone1", "pickUp"],
  },

  // ---- Fly-by tutorial: where the mini set is built (keep clear of the hub and facility) ----
  FLYBY: { x: 200, y: 60, z: 0 },

  // ---- Lobby ----
  ALL_ABOARD_SECS: 5, // everyone in the elevator bay cuts the countdown to this; 0 disables

  HUB_LOOK: { tint: [0.02, 0.05, 0.1, 0.12], fogColour: "#020203", fog: 34 },

  // ======================================================================
  // ---- Long-term progression ----
  // ======================================================================

  // ---- Artifact rarities (order = rank, lowest first) ----
  // minDay  : earliest team day the rarity can appear.
  // minDist : minimum room distance from the elevator, in rooms (|i|+|j| on the 10x10 grid, max 18).
  // weight  : spawn weight; growth adds that fraction of weight per day past minDay.
  // value/kg: appraisal range (counts toward quota like scrap) and carry weight.
  // setBonus: one-off cash for logging every artifact of this rarity; setTitle is unlocked with it.
  RARITIES: [
    { id: "common", name: "Common", color: "#c8c8c8", minDay: 1, minDist: 3, weight: 60, growth: 0, value: [40, 80], kg: [1, 3],
      setBonus: 1500, setTitle: { id: "scavenger", name: "Scavenger", color: "#c8c8c8" } },
    { id: "uncommon", name: "Uncommon", color: "#7CFC00", minDay: 2, minDist: 6, weight: 28, growth: 0.04, value: [90, 150], kg: [2, 4],
      setBonus: 4000, setTitle: { id: "curator", name: "Curator", color: "#7CFC00" } },
    { id: "rare", name: "Rare", color: "#4aa8ff", minDay: 4, minDist: 9, weight: 12, growth: 0.06, value: [180, 300], kg: [3, 6],
      setBonus: 9000, setTitle: { id: "archivist", name: "Archivist", color: "#4aa8ff" } },
    { id: "legendary", name: "Legendary", color: "#ffb020", minDay: 7, minDist: 13, weight: 4, growth: 0.08, value: [400, 650], kg: [4, 8],
      setBonus: 20000, setTitle: { id: "keeper", name: "Keeper of Halls", color: "#ffb020" } },
  ],

  // ---- Where and how many artifacts appear each shift ----
  ARTIFACT_SPAWN: {
    BASE: 4,            // artifacts placed on day 1
    EXTRA_EVERY: 3,     // +1 artifact every this many days
    MAX: 9,
    VAULT_WEIGHT: 3,    // room-pick weight of the locked vault (only for rarities at/above VAULT_MIN_RANK); other rooms weigh 1
    VAULT_MIN_RANK: 2,  // 0 common, 1 uncommon, 2 rare, 3 legendary
    SKIP_OWNED: true,   // don't spawn artifacts every present player has already logged (unless nothing else is left)
  },

  // ---- Artifact catalogue ----
  // n      : permanent number, used by !export codes. NEVER renumber or reuse one; add new artifacts with the next free n.
  // set    : 0 = always available, otherwise the milestone day that unlocks it for a player (see MILESTONES).
  // item   : Bloxd item used for the drop and the Log tile. Non-consumable materials only (players can eat/place/equip others).
  // minDay : optional, raises the rarity's minDay for this one artifact.
  ARTIFACTS: [
    // base set
    { n: 1,  id: "ceiling_tile",  name: "Stained Ceiling Tile",     rarity: "common",    set: 0,  item: "Cotton",        lore: "Water-stained in a pattern that looks almost like a map." },
    { n: 2,  id: "ballast",       name: "Humming Ballast",          rarity: "common",    set: 0,  item: "Iron Fragment", lore: "Still warm. Nothing is plugged into it." },
    { n: 3,  id: "wallpaper",     name: "Peeling Wallpaper",        rarity: "common",    set: 0,  item: "Leather",       lore: "The yellow underneath is a different yellow." },
    { n: 4,  id: "carpet_square", name: "Damp Carpet Square",       rarity: "common",    set: 0,  item: "Fur",           lore: "Damp. It has never been near water." },
    { n: 5,  id: "exit_sign",     name: "Cracked Exit Sign",        rarity: "common",    set: 0,  item: "Stick",         lore: "The arrow points at a wall." },
    { n: 6,  id: "almond_flask",  name: "Almond Water Flask",       rarity: "uncommon",  set: 0,  item: "Empty Bottle",  lore: "Sweet. Please do not drink it." },
    { n: 7,  id: "badge",         name: "Lost Employee Badge",      rarity: "uncommon",  set: 0,  item: "Name Tag",      lore: "Your photo. Someone else's name." },
    { n: 8,  id: "security_tape", name: "Melted Security Tape",     rarity: "uncommon",  set: 0,  item: "Coal",          lore: "Eleven hours of an empty hallway. Something walks through at 6:02." },
    { n: 9,  id: "paint_chip",    name: "Mono-Yellow Paint Chip",   rarity: "uncommon",  set: 0,  item: "Gold Fragment", lore: "Sample 0001. The colour is wrong in a way you can't name." },
    { n: 12, id: "floor_plan",    name: "Warped Floor Plan",        rarity: "rare",      set: 0,  item: "Chunk Map",     lore: "It shows more rooms every time you unfold it." },
    { n: 13, id: "respirator",    name: "Hollow Respirator",        rarity: "rare",      set: 0,  item: "Brood Sac",     lore: "Fogs from the inside." },
    { n: 17, id: "master_key",    name: "The Manager's Master Key", rarity: "legendary", set: 0,  item: "Gold Bar",      lore: "It opens every door. Nobody wants to know what that includes." },
    // Day 5 set
    { n: 10, id: "cassette",      name: "Static-Choked Cassette",   rarity: "uncommon",  set: 5,  item: "Flywheel",      lore: "Side A is a voice counting rooms. Side B is you." },
    { n: 14, id: "cctv_eye",      name: "Unblinking CCTV Eye",      rarity: "rare",      set: 5,  item: "Golem Eye",     lore: "The red light follows you around the room." },
    // Day 10 set
    { n: 11, id: "valve_wheel",   name: "Rusted Valve Wheel",       rarity: "uncommon",  set: 10, item: "Molten Cog",    lore: "Turns freely. Something below groans every time." },
    { n: 15, id: "wristwatch",    name: "Drowned Wristwatch",       rarity: "rare",      set: 10, item: "Siege Core",    lore: "Runs backwards. Dripping, though you found it dry." },
    // Day 15 set
    { n: 16, id: "tide_shard",  name: "Tide-Locked Frost Shard",  rarity: "rare",      set: 15, item: "Frost Shard",   lore: "Points at the lowest floor. Always." },
    { n: 18, id: "chandelier",    name: "Chandelier Shard",         rarity: "legendary", set: 15, item: "Diamond",       lore: "From a ballroom that has no ceiling and no floor." },
    // Day 20 set
    { n: 19, id: "facility_heart", name: "Heart of the Facility",   rarity: "legendary", set: 20, item: "Moonstone",     lore: "It beats in time with the lights." },
    { n: 20, id: "false_exit",    name: "The Exit That Wasn't",     rarity: "legendary", set: 20, item: "Lunite",        lore: "A door-shaped hole. It looks like the way out. It isn't." },
  ],

  // ---- Day milestones (per player, each earned once, based on best day survived) ----
  // Reaching one gives that player a title, a nametag colour and unlocks artifact set `day` (see ARTIFACTS.set).
  MILESTONES: [
    { day: 5,  setName: "Level 1 Archive", title: { id: "temp",       name: "Seasoned Temp",        color: "#f0e68c" }, tag: { id: "fluorescent", name: "Fluorescent Yellow", color: "#f5ec5a" } },
    { day: 10, setName: "Pump Station",    title: { id: "supervisor", name: "Floor Supervisor",     color: "#9be3a0" }, tag: { id: "almond",      name: "Almond Green",       color: "#8fe39a" } },
    { day: 15, setName: "Grand Hotel",     title: { id: "manager",    name: "Regional Manager",     color: "#7ec8ff" }, tag: { id: "poolroom",    name: "Poolroom Blue",      color: "#5ec8ff" } },
    { day: 20, setName: "Beyond the Walls", title: { id: "furniture", name: "Part of the Furniture", color: "#ff7b7b" }, tag: { id: "exit",        name: "Exit Sign Red",      color: "#ff5c5c" } },
  ],

  // ---- Leaderboard: ranked by best day, then unique artifacts. Ties keep whoever got there first. ----
  LB: { SIZE: 25, SHOW: 10 },

  // ======================================================================
  // ---- Scenes: title room, shift-start elevator, camera lock, tutorial, lobby storyteller ----
  // All text lives in content.js. Every scene honours FEAR.REDUCED_EFFECTS (steady dim light, no flicker, no shake, no blinking
  // eyes, no groans, quiet drone) and none of them ever changes the light more than about once per 1.2 seconds.
  // Switch a scene off with its ENABLED flag. Nothing else in the game depends on them.
  // ======================================================================
  CAMERA: {
    HARD_TIMEOUT_SECS: 240, // a camera lock is force-released after this long no matter what (nobody is ever stuck)
    HIDE_HUD: false,        // gameCamera hideHud. Off by default so the on-screen title text is certainly visible (playtest item)
    FADE: { outMs: 300, holdMs: 0, inMs: 500 }, // colour fade when a lock starts / ends (documented range 200-5000 ms). null = hard cut
    FOV: 70,
  },
  SCENES: {
    TITLE: {
      ENABLED: true,
      EVERY_JOIN: false,          // false = first join only (saved per player), true = every join
      ORIGIN: { x: 260, y: 60, z: 0 }, // floor level of the little room; keep it clear of the hub, facility and tutorial set
      MIN_SECS: 4,                // shown at least this long before "click to start" can appear
      MAX_LOADING_SECS: 60,       // after this the prompt appears even if the world is still building
      AFK_SECS: 90,               // nobody clicked: released into the Safe Zone anyway
      DOTS_EVERY: 20,             // ticks per loading-dot step
      FLICKER: { GAP: [50, 150], OFF: [4, 10] }, // ticks between lamp dips, and how long a dip lasts (slow, irregular)
      EYES: { BLINK_GAP: [90, 260], BLINK_TICKS: [3, 6], SHIFT_GAP: [160, 480], SHIFT: 0.12, REDUCED_SHIFT_GAP: [400, 800] },
      DRONE: { MODE: "loop", VOL: 0.14, RATE: 0.5, REDUCED_VOL: 0.08, EVERY: 100 }, // loop = looping audio entity, pulse = playSound every EVERY ticks
    },
    LIFT: {
      ENABLED: true,
      ORIGIN: { x: 320, y: 60, z: 0 },
      MIN_SECS: 8,                // the scene never lasts less than this once it has players
      MAX_SECS: 24,               // ...and never longer than this: at the cap the shift starts anyway (or is retried if the facility is gone)
      LATE_MIN_SECS: 4,           // a player who joins the scene late still sees at least this much
      LINE_SECS: 2.6,             // seconds per announcer line
      FLOOR_STEP: [26, 40],       // ticks between floor-indicator changes
      BLANK_TICKS: 5,             // the indicator blanks this long now and then (uneasy and dire tiers)
      FLICKER: { GAP: [60, 140], OFF: [4, 12], FAST: 0.45 }, // gap shrinks to GAP * FAST at full escalation
      MIN_GAP: 24,                // hard floor between light changes: never faster than one per 1.2 s
      GROAN: { EVERY: [90, 220], VOL: [0.15, 0.35], RATE: [0.5, 0.7] },
      SHAKE: { EVERY: [100, 260], AMT: [0.03, 0.09], MS: 400 },
      DRONE: { VOL: [0.1, 0.3], RATE: 0.5, REDUCED_VOL: 0.08 },
      DREAD_FULL: 0.6,            // director baseDread value that counts as full escalation
      QUOTA_REF: 2500,            // team quota that counts as the heaviest load for escalation
      TIERS: [0.34, 0.67],        // escalation levels where the announcer moves to the uneasy / dire lines
      LOOK: { CALM: { tint: [0.14, 0.1, 0.0, 0.1], fog: 12, ambient: "#1a1a1f" }, DEEP: { tint: [0.2, 0.03, 0.0, 0.26], fog: 7, ambient: "#0b0b0f" } },
    },
  },
  STORY: {
    ENABLED: true,
    NPC: { dx: 10, dz: 1, RANGE: 4.5, LEAVE_RANGE: 9 }, // offset from the hub centre; click range; walking this far away ends the talk
    MAX_LINES: 4,
    LINE_TICKS: { MIN: 70, MAX: 150, PER_CHAR: 2.2 }, // how long each line stays up
    END_LINGER: 40,
    CLICK_COOLDOWN: 10,         // ticks between accepted clicks per player
    VOICE: "gruff",             // dialogue voice preset (omitted in reduced-effects mode: silent text)
    ECHO_CHAT: true,            // also print each line in chat (so it can be re-read and never gets lost)
    COLOR: "#d9c9a0",
    HINT: true,                 // tell a player when Dobbs has a new beat for them
    COMPANY_VOICE: "mechanical",
  },
  TUTORIAL: {
    FINALE_PULSE_TICKS: 20,     // the "be aware" red pulse changes every this many ticks (steady in reduced-effects mode)
    SHOT_FADE: false,
  },

  // ---- Persistence ----
  DB_KEY: "bz_v1",
  EXPORT_SALT: "kw-bz-2026-d6c1",
};
