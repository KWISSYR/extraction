// camera.js - the one place that locks a player's camera and controls, and the one place that gives them back.
//
// How the lock works (all documented client options, CLIENT_OPTIONS.md):
//   gameCamera {mode:"fixed"|"path", position, lookAt, fov, letterbox, hideHud, transition}  the real camera lock: the view stands at
//        `position` and looks at `lookAt`. With no `playerLook` the player cannot turn it at all.
//   speedMultiplier 0, jumpAmount 0, canCrouch false     the body cannot walk off, jump or crouch
//   useInventory / showBasicMovementControls / hideCoordinates / RightInfoText / dialogue / middle text   the HUD is stripped by hand
//   canSee false (entity setting, for everyone)           the locked body is invisible to others
//
// Failsafes. A lock is released (camera back to "default", every option restored) when:
//   - the scene ends normally, is skipped, or errors (callers use release() in a finally-style path),
//   - the player leaves (drop()),
//   - CFG.CAMERA.HARD_TIMEOUT_SECS passes (tick()), whatever state the scene is in,
//   - the player types !unstick (Scenes.unstick),
//   - hub.tick() finds a player in the Safe Zone who still holds a lock (Camera.sweep).
import { CFG } from "./config.js";
import { safe, secs } from "./util.js";

const DEFAULTS = { jumpAmount: 8, gravityMultiplier: 1 }; // documented defaults, used if the saved value cannot be read

export class CameraLock {
  constructor(ctx) { this.ctx = ctx; this.locks = new Map(); }

  has(pid) { return this.locks.has(pid); }
  ownerOf(pid) { const L = this.locks.get(pid); return L ? L.owner : null; }
  get size() { return this.locks.size; }

  set(pid, key, value) { return safe(() => api.setClientOption(pid, key, value)); }

  /** Build a gameCamera value. `transition` is added when a fade is wanted. */
  cameraValue(spec, fade) {
    const cam = { mode: spec.mode || "fixed" };
    if (spec.position) cam.position = spec.position;
    if (spec.lookAt) cam.lookAt = spec.lookAt;
    if (spec.lookDirection) cam.lookDirection = spec.lookDirection;
    if (spec.keyframes) cam.keyframes = spec.keyframes;
    if (cam.mode !== "path") cam.fov = spec.fov || CFG.CAMERA.FOV; // path cameras take fov per keyframe
    if (spec.letterbox) cam.letterbox = true;
    if (CFG.CAMERA.HIDE_HUD || spec.hideHud) cam.hideHud = true;
    if (fade && CFG.CAMERA.FADE) cam.transition = { outMs: CFG.CAMERA.FADE.outMs, holdMs: CFG.CAMERA.FADE.holdMs, inMs: CFG.CAMERA.FADE.inMs };
    return cam;
  }

  /**
   * Lock (or re-aim an existing lock).
   * spec: { owner, mode, position, lookAt, lookDirection, keyframes, fov, letterbox, float, onForce, fade }
   * float: also zero gravity (the fly-by tutorial hovers the body mid-air).
   */
  lock(p, spec) {
    const c = this.ctx, id = p.id;
    let L = this.locks.get(id);
    const first = !L;
    if (first) {
      const get = (k) => safe(() => api.getClientOption(id, k), null);
      L = { p, owner: spec.owner, since: c.tickN, onForce: null, float: false, saved: { jumpAmount: get("jumpAmount"), gravityMultiplier: get("gravityMultiplier") } };
      this.locks.set(id, L);
      this.set(id, "speedMultiplier", 0);
      this.set(id, "jumpAmount", 0);
      this.set(id, "canCrouch", false);
      this.set(id, "canPickUpItems", false);
      this.set(id, "useInventory", false);
      this.set(id, "showBasicMovementControls", false);
      this.set(id, "hideCoordinates", true);
      this.set(id, "canUseZoomKey", false);
      this.set(id, "RightInfoText", "");
      this.set(id, "dialogue", null);
      this.set(id, "middleTextUpper", "");
      this.set(id, "middleTextTop", "");
      this.set(id, "forcedCameraDirection", null);
      safe(() => api.setTargetedPlayerSettingForEveryone(id, "canSee", false, true));
    }
    L.owner = spec.owner || L.owner;
    L.onForce = spec.onForce || L.onForce;
    if (spec.float && !L.float) { L.float = true; this.set(id, "gravityMultiplier", 0); }
    this.set(id, "gameCamera", this.cameraValue(spec, first ? spec.fade !== false : !!spec.fade));
    return L;
  }

  /** Aim the lock somewhere else without touching anything else (used by the tutorial's shot changes). */
  aim(p, spec) {
    if (!this.locks.has(p.id)) return;
    this.set(p.id, "gameCamera", this.cameraValue(spec, !!spec.fade));
  }

  /**
   * Give everything back. Safe to call twice, safe if the player is already gone. `loc` is where the player is now
   * (decides which buttons come back); the caller moves them afterwards.
   */
  release(pid, why = "done", loc = "hub") {
    const L = this.locks.get(pid);
    if (!L) return false;
    this.locks.delete(pid);
    const c = this.ctx, p = L.p;
    const fade = CFG.CAMERA.FADE ? { outMs: CFG.CAMERA.FADE.outMs, holdMs: CFG.CAMERA.FADE.holdMs, inMs: CFG.CAMERA.FADE.inMs } : undefined;
    this.set(pid, "gameCamera", fade ? { mode: "default", transition: fade } : { mode: "default" });
    this.set(pid, "forcedCameraDirection", null);
    this.set(pid, "jumpAmount", L.saved.jumpAmount ?? DEFAULTS.jumpAmount);
    this.set(pid, "gravityMultiplier", L.saved.gravityMultiplier ?? DEFAULTS.gravityMultiplier);
    this.set(pid, "canCrouch", true);
    this.set(pid, "canPickUpItems", true);
    this.set(pid, "useInventory", true);
    this.set(pid, "showBasicMovementControls", true);
    this.set(pid, "hideCoordinates", false);
    this.set(pid, "canUseZoomKey", true);
    this.set(pid, "dialogue", null);
    this.set(pid, "middleTextUpper", "");
    this.set(pid, "middleTextTop", "");
    this.set(pid, "middleTextLower", "");
    safe(() => api.setCameraZoom(pid, 0));
    safe(() => api.setTargetedPlayerSettingForEveryone(pid, "canSee", true, true));
    if (p) {
      p.uiText = "";
      p.loc = loc;
      safe(() => c.round.hubLook(p)); // lighting, tint and fog back to the Safe Zone look
      safe(() => c.classes.applyStats(p, false)); // speed + buttons
    }
    return true;
  }

  /** The player left: forget the lock (nothing to restore for someone who is gone). */
  drop(pid) { this.locks.delete(pid); }

  /** Hard timeout: whatever a scene is doing, a lock never outlives CFG.CAMERA.HARD_TIMEOUT_SECS. */
  tick(n) {
    if (!this.locks.size || n % 20 !== 0) return;
    const limit = secs(CFG.CAMERA.HARD_TIMEOUT_SECS);
    for (const [pid, L] of Array.from(this.locks)) {
      if (n - L.since <= limit) continue;
      try { if (L.onForce) L.onForce(L.p, "timeout"); } catch (e) { /* fall through to the release below */ }
      this.release(pid, "timeout"); // no-op if onForce already released it
      const p = this.ctx.players.get(pid);
      if (p && p.loc !== "hub" && p.loc !== "facility") this.ctx.round.toHub(p);
    }
  }

  /** A player standing in the Safe Zone must never hold a lock (called from the hub tick). */
  sweep(p) {
    if (p.loc === "hub" && this.locks.has(p.id)) this.release(p.id, "sweep");
  }
}
