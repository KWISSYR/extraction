// flyby.js - THE tutorial: a camera flight over the ship and a mini mock facility. Deliberately shows no monsters.
// There is only this one tutorial: the title room hands first-timers to it, !tutorial replays it, X / !skip leaves it.
// It runs on the shared CameraLock (camera.js), so the camera and controls are always given back (finish, skip, leave, timeout).
// Text is in content.js (CONTENT.tutorial); the shot geometry is here.
import { CFG } from "./config.js";
import { CONTENT } from "./content.js";
import { GenJob } from "./queue.js";
import { safe, secs, fmt } from "./util.js";
import { createLabel } from "./labels.js";

const LEN = 40, HALF = 5, H = 5; // mini set: corridor along +z

export class Flyby {
  constructor(ctx) { this.ctx = ctx; this.tours = new Map(); this.decorated = false; }

  /** Shots: the eye flies from -> to while looking at `look`. Coordinates are absolute. `dark` dims the screen, `dread` is the finale. */
  shots() {
    const { x, y, z } = CFG.FLYBY, hub = CFG.HUB;
    const S = (a, b, c) => [x + 0.5 + a, y + b, z + c];
    const U = (a, b, c) => [hub.cx + 0.5 + a, hub.y + b, hub.cz + c];
    return [
      { id: "intro", secs: 4, from: S(0, 3, 2), to: S(0, 3, 4), look: S(0, 2, 30) },
      { id: "job", secs: 5, from: U(10, 5, 10), to: U(-8, 5, 10), look: U(0, 2, 0) },
      { id: "down", secs: 5, from: U(0, 5, 4), to: U(0, 3, -5), look: U(0, 2, -13) },
      { id: "dark", secs: 5, from: S(0, 3, 6), to: S(0, 3, 9), look: S(0, 2, 22), dark: true },
      { id: "scrap", secs: 6, from: S(1, 4, 6), to: S(-1, 3, 10), look: S(0, 1, 14) },
      { id: "hide", secs: 7, from: S(3, 3, 15), to: S(1, 2.5, 20), look: S(-4, 2, 22) },
      { id: "noise", secs: 5, from: S(0, 3, 12), to: S(0, 3, 18), look: S(0, 2, 30), dark: true },
      { id: "stare", secs: 5, from: S(0, 3, 18), to: S(0, 3, 22), look: S(0, 3.2, 40), dark: true },
      { id: "back", secs: 6, from: S(-2, 4, 24), to: S(0, 3, 28), look: S(0, 2, 33) },
      { id: "cash", secs: 6, from: U(-3, 5, 5), to: U(-8, 3, 1), look: U(-12, 1, 0) },
      { id: "aware", secs: 8, from: S(0, 3, 28), to: S(0, 2.5, 35), look: S(0, 2.5, 40), dread: true },
    ];
  }

  // ---------- the mini facility ----------
  *blocks() {
    const { x, y, z } = CFG.FLYBY;
    const wood = (dx, dz) => dx <= -3 && (dz === 21 || dz === 23); // closet side walls
    for (let dz = 0; dz <= LEN; dz++) for (let dx = -HALF; dx <= HALF; dx++) {
      const edge = Math.abs(dx) === HALF || dz === 0 || dz === LEN;
      const lamp = dx === 0 && dz % 7 === 3;
      yield [x + dx, y, z + dz, "Brown Wool"];
      yield [x + dx, y + H + 1, z + dz, lamp ? "Dim Lamp On" : "Gray Concrete"];
      for (let h = 1; h <= H; h++) {
        let block = edge ? (dz === LEN ? "Black Concrete" : "Yellow Wool") : "Air";
        if (!edge && ((wood(dx, dz) && h <= 3) || (dx <= -3 && dz === 22 && h === 3))) block = "Pine Wood Planks";
        if (dx === 0 && dz === 33 && h <= 2) block = "Block of Diamond";
        yield [x + dx, y + h, z + dz, block];
      }
    }
  }

  build() {
    const { x, y, z } = CFG.FLYBY;
    if (safe(() => api.getBlock(x, y + 1, z + 33), "") !== "Block of Diamond") {
      this.ctx.queue.now(new GenJob(this.blocks(), { label: "tour" })); // jumps the queue
    }
    if (this.decorated) return;
    this.decorated = true;
    const mid = x + 0.5;
    for (const [dx, dz] of [[-1, 13], [1, 14], [0, 15]]) { // fake scrap: display only, can't be picked up
      const eid = safe(() => api.attemptCreateMeshEntity("BloxdBlock", { blockName: "Block of Gold", size: 0.4 }), null);
      if (eid) safe(() => api.setPosition(eid, mid + dx, y + 1.2, z + dz));
    }
    createLabel([mid, y + 2.4, z + 14], "SCRAP", [255, 215, 0]);
    createLabel([mid - 4, y + 4.3, z + 22.5], "HIDE HERE (crouch)", [120, 255, 120]);
    createLabel([mid, y + 3.6, z + 33.5], "ELEVATOR HOME", [120, 200, 255]);
    createLabel([mid, y + 3.2, z + 39], "BE AWARE", [255, 30, 30]);
  }

  // ---------- playback ----------
  start(p) {
    const c = this.ctx;
    if (this.tours.has(p.id)) return;
    if (p.loc !== "hub" || !c.hub.ready) return c.msg(p.id, "The tutorial plays from the Safe Zone: type !tutorial there.", "#cccccc");
    const tour = { p, i: -1, t: 0, shots: this.shots() };
    this.tours.set(p.id, tour);
    p.loc = "tour";
    p.autoDeployAt = 0;
    c.shop.takeToken(p);
    c.status(p, "");
    const first = tour.shots[0];
    safe(() => api.setPosition(p.id, first.from[0], first.from[1] - 1.5, first.from[2])); // move there first so the chunks load
    c.camera.lock(p, { owner: "tour", mode: "path", keyframes: this.frames(first), float: true, onForce: () => this.stop(p.id) });
    c.camera.set(p.id, "customButtons", [{ id: "skip", icon: "Compass", keycode: "KeyX", description: "Skip tutorial (X)" }]);
    c.camera.set(p.id, "lightingOverride", true); c.camera.set(p.id, "ambientLightColourOverride", "#34343c"); c.camera.set(p.id, "skyLightColourOverride", "#000000");
    c.camera.set(p.id, "fogColourOverride", "#000000"); c.camera.set(p.id, "fogBlockDistanceOverride", 30);
    this.build();
    c.msg(p.id, CONTENT.tutorial.skipHint, "#cccccc");
  }

  frames(s) {
    return [{ timeMs: 0, position: s.from, lookAt: s.look }, { timeMs: s.secs * 1000, position: s.to, lookAt: s.look }];
  }

  /** A new shot: hover the body near the eye (so its chunks are loaded), start the path, show the caption. */
  shot(tour) {
    const s = tour.shots[tour.i], c = this.ctx, id = tour.p.id, red = c.director.reduced();
    safe(() => api.setPosition(id, s.from[0], s.from[1] - 1.5, s.from[2]));
    safe(() => api.setVelocity(id, 0, 0, 0));
    c.camera.aim(tour.p, { mode: "path", keyframes: this.frames(s) });
    const text = CONTENT.tutorial.shots[s.id];
    c.camera.set(id, "middleTextUpper", text.title);
    c.status(tour.p, fmt(text.text, { max: CFG.LIVES.MAX }));
    c.camera.set(id, "cameraTint", s.dread ? [0.25, 0, 0, 0.35] : s.dark ? [0, 0, 0, 0.4] : null);
    c.camera.set(id, "fogBlockDistanceOverride", s.dark || s.dread ? 14 : 30);
    c.director.play(id, s.dread ? "horrorAccent1" : "wood1", c.director.cap(s.dread ? 1 : 0.5), s.dread ? 0.6 : 1.4);
  }

  /** The finale: slow red pulses, dying lamps, a heartbeat. Slow (one change every FINALE_PULSE_TICKS); steady in reduced-effects mode. */
  dread(tour) {
    const c = this.ctx, id = tour.p.id, t = tour.t, P = CFG.TUTORIAL.FINALE_PULSE_TICKS;
    if (c.director.reduced()) return;
    if (t % P === 0) {
      const dark = (t / P) % 2 === 1;
      c.camera.set(id, "cameraTint", dark ? [0, 0, 0, 0.75] : [0.35, 0, 0, 0.35]);
      const { x, y, z } = CFG.FLYBY;
      c.queue.now(new GenJob([24, 31, 38].map((dz) => [x, y + H + 1, z + dz, dark ? "Dim Lamp Off" : "Dim Lamp On"]).values()));
    }
    if (t % 60 === 0) {
      c.director.play(id, "horrorMaleDrone", c.director.cap(0.8), 0.5);
      c.director.shake(id, 0.35, 500);
    }
  }

  tick() {
    for (const [pid, tour] of Array.from(this.tours)) {
      try {
        if (tour.i < 0 || tour.t >= secs(tour.shots[tour.i].secs)) {
          tour.i++; tour.t = 0;
          if (tour.i >= tour.shots.length) { this.stop(pid); continue; }
          this.shot(tour);
        }
        if (tour.t % 20 === 10) safe(() => api.setVelocity(pid, 0, 0, 0));
        if (tour.shots[tour.i].dread) this.dread(tour);
        tour.t++;
      } catch (e) { this.stop(pid); } // a broken tour must never keep the camera
    }
  }

  /** Finish or skip: give the camera and controls back. */
  stop(pid) {
    const tour = this.tours.get(pid);
    if (!tour) return;
    this.tours.delete(pid);
    const c = this.ctx, p = tour.p;
    c.camera.release(pid, "tour", "hub");
    p.data.tutorial = 1;
    c.store.markDirty(pid);
    if (c.players.get(pid) === p) {
      c.round.toHub(p); // position, lighting, speed, buttons, shop coin
      c.msg(pid, CONTENT.tutorial.done, "#7CFC00");
      c.story.hint(p);
    }
  }
}
