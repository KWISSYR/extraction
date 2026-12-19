// monster-design.js - PURE DATA for the monster visual redesign. No api, no safe(), no ctx, no globals.
// Consumed by horrors_look.js (the game) and tools/gen-preview.mjs (the offline silhouette preview).
// Every proportion, colour, pose and particle recipe the monsters use lives here; switches live in
// CFG.HORROR_LOOK. Angles: schema rotations are radians (animateEntity contract); attachment `rot`
// follows the project's legacy attach convention (small radians); follower `tilt` is DEGREES and is
// converted to CFG.HORROR_LOOK.ROT_UNIT at the call site.
import { CFG } from "./config.js";

// ---------------------------------------------------------------- palette (muted, wet, rotten)
export const PAL = {
  flesh: [86, 72, 64], wet: [64, 58, 56], raw: [110, 62, 56], bone: [168, 160, 140],
  charcoal: [24, 24, 26], fluid: [58, 16, 16], plaster: [198, 196, 188], ember: [120, 40, 24],
  cataract: [110, 104, 96], void: [10, 10, 10], grinDark: [66, 20, 20], cloth: [30, 30, 32],
  tooth: [150, 142, 118], chestLid: [110, 70, 30], decal: [30, 26, 24], skull: [96, 86, 76],
  maw: [46, 14, 14], jaw: [84, 44, 40], eyePale: [140, 130, 110],
};

// Approximate rest positions of the base mobs' named nodes (feet at y=0). Offline-preview only:
// the real offsets ride the engine skeleton. Zombie-ish for stalker/watcher/mimic, Wolf-ish for hound.
export const NODE_POS = {
  stalker: { TorsoNode: [0, 1.1, 0], HeadMesh: [0, 1.75, 0], ArmRightMesh: [0.3, 1.45, 0], ArmLeftMesh: [-0.3, 1.45, 0], LegLeftMesh: [-0.12, 0.95, 0], LegRightMesh: [0.12, 0.95, 0] },
  hound: { TorsoNode: [0, 0.75, 0], HeadMesh: [0, 0.85, 0.45], ArmRightMesh: [0.18, 0.5, 0.35], ArmLeftMesh: [-0.18, 0.5, 0.35], LegLeftMesh: [-0.18, 0.5, -0.35], LegRightMesh: [0.18, 0.5, -0.35] },
  watcher: { TorsoNode: [0, 1.1, 0], HeadMesh: [0, 1.75, 0], ArmRightMesh: [0.3, 1.45, 0], ArmLeftMesh: [-0.3, 1.45, 0], LegLeftMesh: [-0.12, 0.95, 0], LegRightMesh: [0.12, 0.95, 0] },
  mimic: { TorsoNode: [0, 1.1, 0], HeadMesh: [0, 1.75, 0], ArmRightMesh: [0.3, 1.45, 0], ArmLeftMesh: [-0.3, 1.45, 0], LegLeftMesh: [-0.12, 0.95, 0], LegRightMesh: [0.12, 0.95, 0] },
};

// Visual windup proximity (blocks) - presentation only; matches each monster's gameplay attackRadius.
export const WINDUP_RANGE = { stalker: 2.2, hound: 2.4, watcher: 99, mimic: 2.2 };

// ---------------------------------------------------------------- parts
// spec: id, type "box"|"block", node? (attachment), off [right,up,forward], rot? (attach, radians),
// size [w,h,d], block?, color?, emissive?, texture?, tilt? [xDeg,zDeg], grow? (h *= 1+grow*tier),
// lod "far"|"near"|"decal", hide (hideDist), pri (0 core -> 3 extras; creation/degradation order),
// glowAt? {tier,color,emissive}, glowElite?, orbit? {r,y,speed}, elite?, after? ("reveal"), tierMin?
const stalkerParts = [
  // --- attachments (mob nodes; ride the skeleton + animateEntity keyframes) ---
  { id: "torso", type: "block", node: "TorsoNode", block: "Obsidian", size: [0.34, 1.8, 0.24], off: [0, 0.42, 0], grow: 0.03, lod: "far", hide: 40, pri: 0 },
  { id: "skull", type: "box", node: "HeadMesh", size: [0.4, 0.54, 0.42], color: PAL.skull, off: [0, 0.95, 0.03], rot: [0, 0, 0.42], grow: 0.02, lod: "far", hide: 40, pri: 0 },
  { id: "armL", type: "block", node: "ArmLeftMesh", block: "Black Concrete", size: [0.09, 2.4, 0.09], off: [0, -1, 0], rot: [0.14, 0, 0.12], lod: "far", hide: 40, pri: 0 },
  { id: "armR", type: "block", node: "ArmRightMesh", block: "Black Concrete", size: [0.09, 2.55, 0.09], off: [0, -1.08, 0], rot: [-0.2, 0, -0.16], lod: "far", hide: 40, pri: 0 },
  { id: "legL", type: "block", node: "LegLeftMesh", block: "Obsidian", size: [0.11, 1.6, 0.11], off: [0, -0.66, 0], rot: [0.05, 0, 0.06], lod: "far", hide: 40, pri: 0 },
  { id: "legR", type: "block", node: "LegRightMesh", block: "Obsidian", size: [0.11, 1.6, 0.11], off: [0, -0.66, 0], rot: [-0.05, 0, -0.06], lod: "far", hide: 40, pri: 0 },
  // --- silhouette followers (visible far) ---
  { id: "maw", type: "box", size: [0.3, 0.5, 0.09], color: PAL.maw, off: [0, 2.12, 0.3], tilt: [12, 0], lod: "far", hide: 40, pri: 1 },
  { id: "ribU", type: "box", size: [0.46, 0.05, 0.05], color: PAL.bone, off: [0, 1.5, 0.2], tilt: [6, 0], lod: "far", hide: 40, pri: 1 },
  { id: "ribL", type: "box", size: [0.44, 0.05, 0.05], color: PAL.bone, off: [0, 1.3, 0.2], tilt: [6, 0], lod: "far", hide: 40, pri: 1 },
  // --- detail (close range / lit only) ---
  { id: "teethU", type: "box", size: [0.26, 0.08, 0.06], color: PAL.tooth, off: [0, 2.36, 0.33], lod: "near", hide: 13, pri: 2 },
  { id: "teethD", type: "box", size: [0.2, 0.07, 0.06], color: PAL.tooth, off: [0, 1.94, 0.33], lod: "near", hide: 13, pri: 2 },
  { id: "eyeL", type: "box", size: [0.08, 0.09, 0.05], color: PAL.cataract, emissive: [64, 60, 54], off: [-0.12, 2.6, 0.3], lod: "near", hide: 12, pri: 2, glowAt: { tier: 3, color: PAL.ember, emissive: [110, 36, 20] } },
  { id: "eyeR", type: "box", size: [0.08, 0.09, 0.05], color: PAL.cataract, emissive: [64, 60, 54], off: [0.12, 2.6, 0.3], lod: "near", hide: 12, pri: 2, glowAt: { tier: 3, color: PAL.ember, emissive: [110, 36, 20] } },
  // --- pooled drag marks ---
  { id: "decalA", type: "box", size: [0.24, 0.02, 0.4], color: PAL.decal, off: [0, 0.05, 0], lod: "decal", hide: 8, pri: 3 },
  { id: "decalB", type: "box", size: [0.24, 0.02, 0.4], color: PAL.decal, off: [0, 0.05, 0], lod: "decal", hide: 8, pri: 3 },
  // --- elite ("the Veiled"): +3 ---
  { id: "veil", type: "box", size: [0.34, 0.42, 0.06], color: PAL.plaster, off: [0, 2.7, 0.25], tilt: [8, 0], lod: "near", hide: 13, pri: 3, elite: true },
  { id: "armX1", type: "box", size: [0.08, 2.1, 0.08], color: PAL.cloth, off: [-0.24, 1.55, 0], tilt: [4, 3], lod: "far", hide: 30, pri: 3, elite: true },
  { id: "armX2", type: "box", size: [0.08, 2.25, 0.08], color: PAL.cloth, off: [0.26, 1.5, -0.05], tilt: [-5, -3], lod: "far", hide: 30, pri: 3, elite: true },
];

const houndParts = [
  { id: "torso", type: "block", node: "TorsoNode", block: "Dark Red Brick", size: [0.6, 0.5, 1.3], off: [0, 0.25, 0], grow: 0.02, lod: "far", hide: 40, pri: 0 },
  { id: "head", type: "box", node: "HeadMesh", size: [0.42, 0.36, 0.62], color: PAL.raw, off: [0, 0.05, 0.45], rot: [0.08, 0, 0], grow: 0.02, lod: "far", hide: 40, pri: 0 },
  { id: "legFL", type: "block", node: "ArmLeftMesh", block: "Black Concrete", size: [0.1, 0.8, 0.1], off: [0, -0.3, 0], rot: [0.28, 0, 0.04], lod: "far", hide: 40, pri: 0 },
  { id: "legFR", type: "block", node: "ArmRightMesh", block: "Black Concrete", size: [0.1, 0.8, 0.1], off: [0, -0.3, 0], rot: [0.28, 0, -0.04], lod: "far", hide: 40, pri: 0 },
  { id: "legHL", type: "block", node: "LegLeftMesh", block: "Black Concrete", size: [0.1, 0.8, 0.1], off: [0, -0.3, 0], rot: [-0.32, 0, 0.04], lod: "far", hide: 40, pri: 0 },
  { id: "legHR", type: "block", node: "LegRightMesh", block: "Black Concrete", size: [0.1, 0.8, 0.1], off: [0, -0.3, 0], rot: [-0.32, 0, -0.04], lod: "far", hide: 40, pri: 0 },
  { id: "spineU", type: "box", size: [0.1, 0.42, 0.1], color: PAL.bone, off: [0, 1.42, -0.15], tilt: [8, 0], lod: "far", hide: 40, pri: 1 },
  { id: "spineL", type: "box", size: [0.1, 0.36, 0.1], color: PAL.bone, off: [0, 1.36, 0.25], tilt: [-6, 0], lod: "far", hide: 40, pri: 1 },
  { id: "jaw", type: "box", size: [0.3, 0.1, 0.5], color: PAL.jaw, off: [0, 0.7, 1.05], tilt: [18, 0], lod: "far", hide: 40, pri: 1 },
  { id: "eye1", type: "box", size: [0.07, 0.07, 0.05], color: PAL.eyePale, emissive: [40, 36, 30], off: [-0.14, 1.06, 1.38], lod: "near", hide: 12, pri: 2, glowAt: { tier: 3, color: PAL.ember, emissive: [110, 36, 20] }, glowElite: true },
  { id: "eye2", type: "box", size: [0.07, 0.07, 0.05], color: PAL.eyePale, emissive: [40, 36, 30], off: [0.14, 1.07, 1.38], lod: "near", hide: 12, pri: 2, glowAt: { tier: 3, color: PAL.ember, emissive: [110, 36, 20] } },
  { id: "eye3", type: "box", size: [0.06, 0.06, 0.05], color: PAL.eyePale, emissive: [40, 36, 30], off: [-0.055, 0.93, 1.42], lod: "near", hide: 12, pri: 2 },
  { id: "eye4", type: "box", size: [0.06, 0.06, 0.05], color: PAL.eyePale, emissive: [40, 36, 30], off: [0.06, 0.95, 1.42], lod: "near", hide: 12, pri: 2 },
  { id: "teethU", type: "box", size: [0.36, 0.07, 0.07], color: PAL.tooth, off: [0, 0.84, 1.36], tilt: [10, 0], lod: "near", hide: 13, pri: 2 },
  { id: "decalA", type: "box", size: [0.2, 0.02, 0.3], color: PAL.decal, off: [0, 0.05, 0], lod: "decal", hide: 8, pri: 3 },
  { id: "decalB", type: "box", size: [0.2, 0.02, 0.3], color: PAL.decal, off: [0, 0.05, 0], lod: "decal", hide: 8, pri: 3 },
  // --- elite ("the Raw"): exposed ribs ---
  { id: "rib1", type: "box", size: [0.06, 0.3, 0.32], color: PAL.bone, off: [-0.3, 1.02, 0.1], tilt: [0, 8], lod: "far", hide: 30, pri: 3, elite: true },
  { id: "rib2", type: "box", size: [0.06, 0.3, 0.32], color: PAL.bone, off: [0.3, 1.0, 0.05], tilt: [0, -8], lod: "far", hide: 30, pri: 3, elite: true },
];

const watcherParts = [
  { id: "torso", type: "block", node: "TorsoNode", block: "Black Wool", size: [0.28, 2.7, 0.2], off: [0, 0.85, 0], grow: 0.025, lod: "far", hide: 40, pri: 0 },
  { id: "slab", type: "box", node: "HeadMesh", size: [0.5, 0.7, 0.12], color: PAL.plaster, emissive: [40, 40, 38], off: [0, 1.62, 0.06], rot: [0, 0, 0.16], grow: 0.03, lod: "far", hide: 14, pri: 0 },
  { id: "armL", type: "block", node: "ArmLeftMesh", block: "Black Concrete", size: [0.07, 3.1, 0.07], off: [0, -1.3, 0], rot: [0.04, 0, 0.1], lod: "far", hide: 40, pri: 0 },
  { id: "armR", type: "block", node: "ArmRightMesh", block: "Black Concrete", size: [0.07, 3.1, 0.07], off: [0, -1.3, 0], rot: [-0.04, 0, -0.1], lod: "far", hide: 40, pri: 0 },
  { id: "legL", type: "block", node: "LegLeftMesh", block: "Obsidian", size: [0.1, 2.1, 0.1], off: [0, -0.95, 0], lod: "far", hide: 40, pri: 0 },
  { id: "legR", type: "block", node: "LegRightMesh", block: "Obsidian", size: [0.1, 2.1, 0.1], off: [0, -0.95, 0], lod: "far", hide: 40, pri: 0 },
  { id: "slotL", type: "box", size: [0.13, 0.18, 0.05], color: PAL.void, off: [-0.12, 3.48, 0.14], lod: "near", hide: 11, pri: 2 },
  { id: "slotR", type: "box", size: [0.12, 0.16, 0.05], color: PAL.void, off: [0.12, 3.51, 0.14], lod: "near", hide: 11, pri: 2 },
  { id: "grin", type: "box", size: [0.36, 0.06, 0.05], color: PAL.grinDark, off: [0, 3.28, 0.14], lod: "near", hide: 11, pri: 2 },
  { id: "cornL", type: "box", size: [0.05, 0.1, 0.05], color: PAL.grinDark, off: [-0.18, 3.34, 0.14], lod: "near", hide: 11, pri: 2 },
  { id: "cornR", type: "box", size: [0.05, 0.1, 0.05], color: PAL.grinDark, off: [0.18, 3.36, 0.14], lod: "near", hide: 11, pri: 2 },
  { id: "orbit1", type: "block", block: "Bedrock", size: 0.24, off: [1.5, 1.7, 0], lod: "far", hide: CFG.HORROR_LOOK.LOD.ORBIT_HIDE, pri: 1, orbit: { r: 1.5, y: 1.7, speed: 0.12, phase: 0 } },
  { id: "orbit2", type: "block", block: "Bedrock", size: 0.24, off: [-1.5, 1.7, 0], lod: "far", hide: CFG.HORROR_LOOK.LOD.ORBIT_HIDE, pri: 1, orbit: { r: 1.5, y: 1.7, speed: 0.12, phase: Math.PI / 2 } },
  { id: "orbit3", type: "block", block: "Bedrock", size: 0.24, off: [1.5, 1.9, 0], lod: "far", hide: CFG.HORROR_LOOK.LOD.ORBIT_HIDE, pri: 1, orbit: { r: 1.5, y: 1.7, speed: 0.12, phase: Math.PI } },
  { id: "orbit4", type: "block", block: "Bedrock", size: 0.24, off: [-1.5, 1.9, 0], lod: "far", hide: CFG.HORROR_LOOK.LOD.ORBIT_HIDE, pri: 1, orbit: { r: 1.5, y: 1.7, speed: 0.12, phase: (3 * Math.PI) / 2 } },
  // --- elite: the cracked face ---
  { id: "crack", type: "box", size: [0.2, 0.5, 0.06], color: PAL.plaster, off: [0.1, 3.42, 0.15], tilt: [-14, 0], lod: "near", hide: 12, pri: 3, elite: true },
];

const mimicParts = [
  // dormant: the chest alone (limbs + face exist only after the reveal)
  { id: "chest", type: "block", node: "TorsoNode", block: "Loot Chest", size: [1.15, 0.7, 1.15], off: [0, -0.55, 0], lod: "far", hide: 40, pri: 0 },
  { id: "lid", type: "box", size: [0.92, 0.16, 0.92], color: PAL.chestLid, off: [0, 1.4, -0.05], lod: "far", hide: 40, pri: 1, after: "reveal" },
  { id: "teethU", type: "box", size: [0.8, 0.1, 0.1], color: PAL.tooth, off: [0, 1.28, 0.5], lod: "near", hide: 13, pri: 2, after: "reveal" },
  { id: "teethD", type: "box", size: [0.7, 0.09, 0.1], color: PAL.tooth, off: [0, 1.0, 0.54], lod: "near", hide: 13, pri: 2, after: "reveal" },
  { id: "tongue", type: "box", size: [0.18, 0.06, 0.6], color: PAL.fluid, off: [0, 0.96, 0.55], tilt: [25, 0], lod: "near", hide: 13, pri: 2, after: "reveal" },
  { id: "eyeL", type: "box", size: [0.1, 0.1, 0.05], color: PAL.ember, emissive: [70, 26, 14], off: [-0.24, 1.44, 0.42], lod: "near", hide: 12, pri: 2, after: "reveal" },
  { id: "eyeR", type: "box", size: [0.1, 0.1, 0.05], color: PAL.ember, emissive: [70, 26, 14], off: [0.24, 1.45, 0.42], lod: "near", hide: 12, pri: 2, after: "reveal" },
  { id: "armL", type: "block", node: "ArmLeftMesh", block: "Black Wool", size: [0.1, 1.7, 0.1], off: [0, -0.65, 0], rot: [0, 0, 0.55], lod: "far", hide: 40, pri: 0, after: "reveal" },
  { id: "armR", type: "block", node: "ArmRightMesh", block: "Black Wool", size: [0.1, 1.7, 0.1], off: [0, -0.65, 0], rot: [0, 0, -0.55], lod: "far", hide: 40, pri: 0, after: "reveal" },
  { id: "legL", type: "block", node: "LegLeftMesh", block: "Dark Red Brick", size: [0.18, 0.85, 0.18], off: [0, -0.35, 0], lod: "far", hide: 40, pri: 0, after: "reveal" },
  { id: "legR", type: "block", node: "LegRightMesh", block: "Dark Red Brick", size: [0.18, 0.85, 0.18], off: [0, -0.35, 0], lod: "far", hide: 40, pri: 0, after: "reveal" },
  { id: "decalA", type: "box", size: [0.2, 0.02, 0.3], color: PAL.decal, off: [0, 0.05, 0], lod: "decal", hide: 8, pri: 3, after: "reveal" },
  { id: "decalB", type: "box", size: [0.2, 0.02, 0.3], color: PAL.decal, off: [0, 0.05, 0], lod: "decal", hide: 8, pri: 3, after: "reveal" },
  { id: "fang", type: "box", size: [0.5, 0.12, 0.08], color: PAL.tooth, off: [0, 1.16, 0.53], lod: "near", hide: 13, pri: 3, elite: true, after: "reveal" },
  { id: "eyeL2", type: "box", size: [0.07, 0.07, 0.05], color: PAL.ember, emissive: [70, 26, 14], off: [-0.34, 1.5, 0.4], lod: "near", hide: 12, pri: 3, elite: true, after: "reveal" },
  { id: "eyeR2", type: "box", size: [0.07, 0.07, 0.05], color: PAL.ember, emissive: [70, 26, 14], off: [0.34, 1.51, 0.4], lod: "near", hide: 12, pri: 3, elite: true, after: "reveal" },
];

const BASE = { stalker: stalkerParts, hound: houndParts, watcher: watcherParts, mimic: mimicParts };

/** Deterministic 0..1 hash - the ONLY randomness the look layer may use (AI-parity safe). */
export const noise = (a, b = 0) => {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * The parts a monster of `kind` should have at escalation `tier`.
 * opts: { elite, revealed (mimic), decals }. Order = creation order (core first).
 */
export function partsFor(kind, tier, opts = {}) {
  const { elite = false, revealed = kind !== "mimic", decals = true } = opts;
  const out = [];
  for (const s of BASE[kind] || []) {
    if (s.after && !revealed) continue;
    if (s.elite && !elite) continue;
    if (s.tierMin != null && tier < s.tierMin) continue;
    if (s.lod === "decal" && !decals) continue;
    out.push(s);
  }
  return out;
}
export const partSpec = (kind, id) => (BASE[kind] || []).find((s) => s.id === id) || null;
export const basePartCount = (kind) => (BASE[kind] || []).length;

/** Escalation tier from the director's existing inputs. INTENSITY <= 0 => 0 (calm look). */
export function visualTier({ day = 1, lives = 3, dread = 0, hunting = false, intensity = 1 }) {
  const F = CFG.HORROR_LOOK.ESCALATION;
  if (intensity <= 0) return 0;
  let t = 0;
  if (day >= F.DAY[0]) t++;
  if (day >= F.DAY[1]) t++;
  if (day >= F.DAY[2]) t++;
  if (intensity >= F.MIN_INTENSITY) {
    if (lives <= F.LIVES) t++;
    if (hunting) t += F.HUNT;
    if (dread >= F.DREAD) t++;
  }
  return Math.max(0, Math.min(5, t));
}

// ---------------------------------------------------------------- animation schemas (animateEntity)
// Rotations in radians (README ANIMATION SCHEMA TYPES). Holds use loop "hold-on-last-frame";
// gaits loop. noSnap (reduced-effects / calm) removes the discontinuity keyframes.
const GAITS = {
  stalker: { walkMs: 1300, walkSwing: 0.38, chaseMs: 620, chaseSwing: 0.72, lean: 0.1, headSweep: 0.3, armOut: 0.1 },
  hound: { walkMs: 950, walkSwing: 0.5, chaseMs: 540, chaseSwing: 0.78, lean: 0.14, headSweep: 0, armOut: 0.05 },
  watcher: { walkMs: 1700, walkSwing: 0.28, chaseMs: 1000, chaseSwing: 0.4, lean: 0.03, headSweep: 0.12, armOut: 0.06 },
  mimic: { walkMs: 820, walkSwing: 0.45, chaseMs: 560, chaseSwing: 0.62, lean: 0.12, headSweep: 0, armOut: 0.15 },
};

const POSES = {
  frozen: {
    stalker: { HeadMesh: [0.1, 1.15, 0.35], ArmLeftMesh: [1.0, 0, 0.55], ArmRightMesh: [1.25, 0, -0.4], LegLeftMesh: [0.35, 0, 0], LegRightMesh: [-0.25, 0, 0], TorsoNode: [0.05, 0.3, 0.08] },
    hound: { HeadMesh: [0.15, 0.9, 0.2], ArmLeftMesh: [0.3, 0, 0.1], ArmRightMesh: [0.28, 0, -0.1], LegLeftMesh: [-0.2, 0, 0], LegRightMesh: [0.18, 0, 0], TorsoNode: [0.1, 0.15, 0] },
    watcher: { HeadMesh: [0, 0.5, 0.12], ArmLeftMesh: [0.12, 0, 0.3], ArmRightMesh: [0.1, 0, -0.3], TorsoNode: [0, 0.08, 0.04] },
    mimic: { TorsoNode: [0.12, 0.2, 0.06], ArmLeftMesh: [0.5, 0, 0.8], ArmRightMesh: [0.5, 0, -0.8], LegLeftMesh: [0.3, 0, 0.2], LegRightMesh: [-0.2, 0, -0.2] },
  },
  windup: {
    stalker: { HeadMesh: [-0.18, 0, 0], TorsoNode: [0.16, 0.2, 0], ArmLeftMesh: [-0.4, 0, 0.3], ArmRightMesh: [-0.45, 0, -0.3] },
    hound: { HeadMesh: [0.3, 0, 0], TorsoNode: [0.24, -0.1, 0], ArmLeftMesh: [-0.35, 0, 0.1], ArmRightMesh: [-0.35, 0, -0.1], LegLeftMesh: [-0.4, 0, 0], LegRightMesh: [-0.38, 0, 0] },
    watcher: { HeadMesh: [0.2, 0, 0], TorsoNode: [0.08, 0, 0] },
    mimic: { TorsoNode: [0.1, 0, 0], ArmLeftMesh: [-0.3, 0, 0.5], ArmRightMesh: [-0.3, 0, -0.5] },
  },
  feed: {
    stalker: { HeadMesh: [-0.55, 0, 0.15], TorsoNode: [0.22, 0, 0], ArmLeftMesh: [-0.5, 0, 0.2], ArmRightMesh: [-0.5, 0, -0.2] },
    hound: { HeadMesh: [0.5, 0, 0], TorsoNode: [0.18, 0, 0] },
    watcher: { HeadMesh: [-0.3, 0, 0.1], TorsoNode: [0.15, 0, 0] },
    mimic: { TorsoNode: [0.2, 0, 0], ArmLeftMesh: [-0.2, 0, 0.6], ArmRightMesh: [-0.2, 0, -0.6] },
  },
  spawn: {
    stalker: { ArmLeftMesh: [0.3, 0, 0.75], ArmRightMesh: [0.3, 0, -0.75], HeadMesh: [0, 0, 0.2] },
    hound: { ArmLeftMesh: [0.2, 0, 0.4], ArmRightMesh: [0.2, 0, -0.4], HeadMesh: [0.1, 0, 0] },
    watcher: { ArmLeftMesh: [0.1, 0, 0.5], ArmRightMesh: [0.1, 0, -0.5] },
    mimic: { ArmLeftMesh: [0, 0, 0.9], ArmRightMesh: [0, 0, -0.9] },
  },
  pause: {
    stalker: { LegLeftMesh: [0.35, 0, 0], LegRightMesh: [-0.3, 0, 0], ArmLeftMesh: [-0.3, 0, 0.12], ArmRightMesh: [0.3, 0, -0.12], HeadMesh: [0, 0.2, 0.06] },
    hound: { LegLeftMesh: [0.3, 0, 0], LegRightMesh: [-0.25, 0, 0], HeadMesh: [0.35, 0, 0.1], TorsoNode: [0.1, 0, 0] },
    watcher: { ArmLeftMesh: [0.05, 0, 0.14], ArmRightMesh: [0.05, 0, -0.14], HeadMesh: [0, 0.14, 0.05] },
    mimic: { LegLeftMesh: [0.28, 0, 0], LegRightMesh: [-0.24, 0, 0], ArmLeftMesh: [0.2, 0, 0.55], ArmRightMesh: [0.2, 0, -0.55] },
  },
};

const SCHEMA_CACHE = new Map();
const holdSchema = (pose) => ({
  animationDurationMs: 1400,
  loop: "hold-on-last-frame",
  nodeAnimations: Object.fromEntries(Object.entries(pose).map(([node, rot]) => [node, { timeline: [{ timeFraction: 0, rotation: rot }] }])),
});

function gaitSchema(kind, chase, amp, noSnap) {
  const G = GAITS[kind];
  const sw = (chase ? G.chaseSwing : G.walkSwing) * amp;
  const lean = (chase ? G.lean * 1.6 : G.lean) * amp;
  const out = G.armOut;
  const arm = (sign) => {
    const a = sw * 0.8 * sign;
    const tl = [
      { timeFraction: 0, rotation: [-a, 0, out * sign] },
      { timeFraction: 0.55, rotation: [a, 0, out * sign] },
      { timeFraction: 1, rotation: [-a, 0, out * sign] },
    ];
    if (chase && !noSnap) {
      // one stop-motion hitch mid-stride: a discontinuity the engine snaps through
      tl.splice(2, 0, { timeFraction: 0.62, rotation: { pre: [a * 0.7, 0, out * sign], post: [-a * 1.1, 0, out * sign] } });
    }
    return tl;
  };
  const headYaw = G.headSweep * amp;
  const nodes = {
    LegLeftMesh: { timeline: [{ timeFraction: 0, rotation: [sw, 0, 0] }, { timeFraction: 0.5, rotation: [-sw, 0, 0] }, { timeFraction: 1, rotation: [sw, 0, 0] }] },
    LegRightMesh: { timeline: [{ timeFraction: 0, rotation: [-sw, 0, 0] }, { timeFraction: 0.5, rotation: [sw, 0, 0] }, { timeFraction: 1, rotation: [-sw, 0, 0] }] },
    ArmLeftMesh: { timeline: arm(-1) },
    ArmRightMesh: { timeline: arm(1) },
    TorsoNode: { timeline: [{ timeFraction: 0, rotation: [lean, 0, 0] }, { timeFraction: 0.5, rotation: [lean * 1.3, 0, 0] }, { timeFraction: 1, rotation: [lean, 0, 0] }] },
  };
  if (kind === "hound") {
    nodes.HeadMesh = { timeline: [{ timeFraction: 0, rotation: [0.28 * amp, 0, 0] }, { timeFraction: 0.4, rotation: [-0.08 * amp, 0, 0.1 * amp] }, { timeFraction: 0.75, rotation: [0.22 * amp, 0, -0.08 * amp] }, { timeFraction: 1, rotation: [0.28 * amp, 0, 0] }] };
  } else if (headYaw > 0) {
    nodes.HeadMesh = { timeline: [{ timeFraction: 0, rotation: [0, headYaw, 0] }, { timeFraction: 0.5, rotation: [0, -headYaw, 0] }, { timeFraction: 1, rotation: [0, headYaw, 0] }] };
  }
  return { animationDurationMs: chase ? G.chaseMs : G.walkMs, loop: true, nodeAnimations: nodes };
}

function idleSchema(kind, amp, noSnap) {
  const G = GAITS[kind];
  const s = G.headSweep * amp;
  const nodes = {
    ArmLeftMesh: { timeline: [{ timeFraction: 0, rotation: [0, 0, G.armOut] }, { timeFraction: 0.5, rotation: [0.04 * amp, 0, G.armOut + 0.03] }, { timeFraction: 1, rotation: [0, 0, G.armOut] }] },
    ArmRightMesh: { timeline: [{ timeFraction: 0, rotation: [0, 0, -G.armOut] }, { timeFraction: 0.5, rotation: [0.04 * amp, 0, -G.armOut - 0.03] }, { timeFraction: 1, rotation: [0, 0, -G.armOut] }] },
  };
  if (kind === "hound") {
    nodes.HeadMesh = { timeline: [{ timeFraction: 0, rotation: [0.15 * amp, 0.3 * amp, 0] }, { timeFraction: 0.55, rotation: [0.2 * amp, -0.3 * amp, 0] }, { timeFraction: 1, rotation: [0.15 * amp, 0.3 * amp, 0] }] };
  } else {
    nodes.HeadMesh = { timeline: [{ timeFraction: 0, rotation: [0, 0, 0] }, { timeFraction: 0.45, rotation: [0, s, 0.04] }, { timeFraction: 0.75, rotation: [0, -s * 0.5, -0.02] }, { timeFraction: 1, rotation: [0, 0, 0] }] };
  }
  if (noSnap) nodes.TorsoNode = { timeline: [{ timeFraction: 0, rotation: [0.01 * amp, 0, 0] }, { timeFraction: 1, rotation: [0.01 * amp, 0, 0] }] };
  return { animationDurationMs: 4200, loop: true, nodeAnimations: nodes };
}

function stunSchema(kind, amp) {
  const G = GAITS[kind];
  return {
    animationDurationMs: 2600,
    loop: true,
    nodeAnimations: {
      HeadMesh: { timeline: [{ timeFraction: 0, rotation: [0, 0, 0.12 * amp] }, { timeFraction: 0.33, rotation: [0.05, 0.1, -0.1 * amp] }, { timeFraction: 0.66, rotation: [-0.03, -0.08, 0.14 * amp] }, { timeFraction: 1, rotation: [0, 0, 0.12 * amp] }] },
      ArmLeftMesh: { timeline: [{ timeFraction: 0, rotation: [0.15 * amp, 0, G.armOut] }, { timeFraction: 0.5, rotation: [0.22 * amp, 0, G.armOut + 0.05] }, { timeFraction: 1, rotation: [0.15 * amp, 0, G.armOut] }] },
      ArmRightMesh: { timeline: [{ timeFraction: 0, rotation: [0.15 * amp, 0, -G.armOut] }, { timeFraction: 0.5, rotation: [0.22 * amp, 0, -G.armOut - 0.05] }, { timeFraction: 1, rotation: [0.15 * amp, 0, -G.armOut] }] },
    },
  };
}

/**
 * animateEntity schema for (kind, state). Cached (keyed incl. quantised headYaw). `reduced`/`calm`
 * soften amplitudes and remove discontinuity keyframes (photosensitivity: calm and reduced modes
 * never snap). `headYaw` (radians) is the Watcher's face-track turn, quantised by the caller.
 */
export function buildSchema(kind, state, { reduced = false, calm = false, headYaw = 0 } = {}) {
  const noSnap = reduced || calm;
  const amp = reduced || calm ? 0.7 : 1;
  const hy = Math.round((headYaw || 0) / 0.13) * 0.13;
  const key = kind + "|" + state + "|" + (noSnap ? 1 : 0) + "|" + (amp < 1 ? 1 : 0) + "|" + hy.toFixed(2);
  const hit = SCHEMA_CACHE.get(key);
  if (hit) return hit;
  let schema;
  if (state === "walk" || state === "chase") schema = gaitSchema(kind, state === "chase", amp, noSnap);
  else if (state === "idle") schema = idleSchema(kind, amp, noSnap);
  else if (state === "stun") schema = stunSchema(kind, amp);
  else if (POSES[state]) schema = holdSchema(scalePose(POSES[state][kind] || POSES[state].stalker, amp));
  else schema = idleSchema(kind, amp, noSnap);
  if (hy !== 0 && schema.nodeAnimations.HeadMesh) {
    const tl = schema.nodeAnimations.HeadMesh.timeline;
    schema.nodeAnimations.HeadMesh = {
      timeline: tl.map((e) => (Array.isArray(e.rotation)
        ? { timeFraction: e.timeFraction, rotation: [e.rotation[0], e.rotation[1] + hy, e.rotation[2]] }
        : e)),
    };
  }
  SCHEMA_CACHE.set(key, schema);
  return schema;
}
function scalePose(pose, amp) {
  if (amp === 1) return pose;
  return Object.fromEntries(Object.entries(pose).map(([n, r]) => [n, r.map((v) => v * amp)]));
}

// ---------------------------------------------------------------- follower yaw
// setEntityRotation units/zero-axis are not documented; the look layer probes the engine's own
// heading (getEntityHeading of a moving mob) against these candidates and uses the unique match.
export const YAW_FORMULAS = {
  A: (d) => Math.atan2(d[0], d[1]),   // 0 = +Z, positive toward +X (base radians)
  B: (d) => Math.atan2(-d[0], -d[1]), // flipped
  C: (d) => Math.atan2(d[1], d[0]),   // 0 = +X
  D: (d) => Math.atan2(-d[1], d[0]),  // 0 = -X
};
export const toUnit = (rad, unit) => (unit === "deg" ? (rad * 180) / Math.PI : rad);

// ---------------------------------------------------------------- particle recipes (playParticleEffect)
// Every recipe already carries the documented required hideDist. Counts/positions are filled in by
// horrors_look.effect; colours, shapes and ranges live here.
export const FX = {
  stalkerDust: { texture: "pixel_puff_6", count: 6, size: [0.3, 0.75], power: [0.4, 1.1], grav: [0, 0.5, 0], life: [0.8, 1.6], blend: 1, hide: 24, c0: [18, 18, 18, 0.85], c1: [46, 46, 46, 0.7], box: [0.5, 2.2, 0.5] },
  stalkerBreath: { texture: "bubble", count: 4, size: [0.1, 0.26], power: [0.3, 0.8], grav: [0, 0.4, 0], life: [0.7, 1.4], blend: 1, hide: 18, c0: [130, 140, 150, 0.35], c1: [90, 100, 110, 0.15], box: [0.3, 0.3, 0.3] },
  houndDrip: { texture: "square_particle", count: 5, size: [0.07, 0.15], power: [0.2, 0.7], grav: [0, -9, 0], life: [0.5, 1.0], blend: 1, hide: 20, c0: [58, 16, 16, 1], c1: [96, 26, 24, 1], box: [0.35, 0.8, 0.9] },
  houndBreath: { texture: "bubble", count: 3, size: [0.08, 0.2], power: [0.3, 0.8], grav: [0, 0.3, 0], life: [0.6, 1.2], blend: 1, hide: 18, c0: [110, 84, 78, 0.3], c1: [70, 54, 50, 0.12], box: [0.3, 0.25, 0.5] },
  watcherStatic: { texture: "glint", count: 3, size: [0.05, 0.13], power: [0.4, 1.0], grav: [0, 0, 0], life: [0.5, 1.1], blend: 2, hide: 18, c0: [130, 130, 140, 0.7], c1: [60, 60, 70, 0.3], box: [0.5, 2.6, 0.5] },
  mimicWisp: { texture: "soul_0", count: 4, size: [0.16, 0.36], power: [0.4, 1.2], grav: [0, 0, 0], life: [0.5, 1.0], blend: 1, hide: 22, c0: [16, 0, 16, 1], c1: [64, 0, 28, 1], box: [0.6, 1.2, 0.6] },
  feedDrip: { texture: "square_particle", count: 7, size: [0.07, 0.17], power: [0.3, 1.0], grav: [0, -9, 0], life: [0.5, 1.1], blend: 1, hide: 22, c0: [58, 16, 16, 1], c1: [100, 28, 26, 1], box: [0.7, 1.6, 0.7] },
  stunGlint: { texture: "glint", count: 6, size: [0.15, 0.35], power: [1, 2], grav: [0, 0, 0], life: [0.3, 0.7], blend: 2, hide: 20, c0: [220, 220, 210, 1], c1: [200, 200, 160, 1], box: [0.5, 1.6, 0.5] },
};
