// scenes.js - the two locked-camera scenes: the TITLE room (first join, doubles as the loading screen) and the SHIFT-START elevator
// (every player, while the facility is made ready). Both are tiny shared rooms far from everything else.
//
// Cost model: the room, its lamp flicker, the eyes and the drone are SHARED (one set no matter how many players watch);
// the only per-player work is a text update every second or so. Shared entities are created when the first player enters and
// deleted when the last one leaves. All blocks go through the BuildQueue.
//
// Safety model: every player in a scene holds a CameraLock (camera.js). It is released when the scene ends, is skipped, errors,
// the player leaves, the player types !unstick, or CFG.CAMERA.HARD_TIMEOUT_SECS passes. Per-player scene code runs inside try/catch.
import { CFG } from "./config.js";
import { CONTENT } from "./content.js";
import { GenJob } from "./queue.js";
import { safe, secs, rint, clamp, fmt } from "./util.js";
import { baseDread } from "./director.js";

const lerp = (a, b, t) => a + (b - a) * t;
const rr = (r) => rint(r[0], r[1]);
const LAMP_ON = "Dim Lamp On", LAMP_OFF = "Dim Lamp Off";

// ------------------------------------------------------------------ the two rooms
const TITLE = { hx: 5, z0: -1, z1: 11, h: 5, lamp: [0, 5, 4], marker: [0, 1, -1], markerBlock: "Black Concrete",
  cam: [-2.5, 2.2, 0.8], look: [3.2, 1.7, 9.3], body: [0.5, 1.1, 2.5], eyes: [3.45, 1.8, 9.6] };
const LIFT = { hx: 2, z0: -1, z1: 3, h: 4, lamp: [0, 4, 1], marker: [0, 1, -1], markerBlock: "Black Wool",
  cam: [0.5, 2.5, 0.15], look: [0.5, 2.0, 3.5], body: [0.5, 1.05, 0.6] };

function* titleBlocks(o) {
  const R = TITLE;
  for (let dx = -R.hx; dx <= R.hx; dx++) for (let dz = R.z0; dz <= R.z1; dz++) for (let h = 0; h <= R.h; h++) {
    const edge = Math.abs(dx) === R.hx || dz === R.z0 || dz === R.z1;
    yield [o.x + dx, o.y + h, o.z + dz, h === 0 ? "Brown Wool" : h === R.h ? "Gray Concrete" : edge ? "Yellow Wool" : "Air"];
  }
  yield [o.x + R.lamp[0], o.y + R.lamp[1], o.z + R.lamp[2], LAMP_ON];
  yield [o.x + 4, o.y + 4, o.z + 10, "Cobweb"];
  yield [o.x - 4, o.y + 1, o.z + 9, "Pine Wood Planks"]; // a stool nobody sits on
  yield [o.x + R.marker[0], o.y + R.marker[1], o.z + R.marker[2], R.markerBlock];
}
function* liftBlocks(o) {
  const R = LIFT;
  for (let dx = -R.hx; dx <= R.hx; dx++) for (let dz = R.z0; dz <= R.z1; dz++) for (let h = 0; h <= R.h; h++) {
    const edge = Math.abs(dx) === R.hx || dz === R.z0 || dz === R.z1;
    let b = h === 0 ? "Black Concrete" : h === R.h ? "Gray Concrete" : edge ? "Gray Concrete" : "Air";
    if (dz === R.z1 && Math.abs(dx) <= 1 && h >= 1 && h <= 3) b = dx === 0 ? "Black Wool" : "Block of Iron"; // the doors
    yield [o.x + dx, o.y + h, o.z + dz, b];
  }
  yield [o.x + R.lamp[0], o.y + R.lamp[1], o.z + R.lamp[2], LAMP_ON];
  yield [o.x + R.marker[0], o.y + R.marker[1], o.z + R.marker[2], R.markerBlock];
}

const newFx = () => ({ users: new Set(), lampAt: null, lampOn: true, nextAt: 0, offUntil: 0, drone: null, droneMode: "loop", nextPulse: 0, eyes: [], eyesAt: 0, blinkNext: 0, blinkUntil: 0, shiftNext: 0, nextGroan: 0, nextShake: 0 });

export class Scenes {
  constructor(ctx) {
    this.ctx = ctx;
    this.title = new Map();   // pid -> title scene state
    this.lift = null;         // shift-start scene state while one is running
    this.rooms = { title: { built: false, building: false }, lift: { built: false, building: false } };
    this.fx = { title: newFx(), lift: newFx() };
    this.errors = 0;
  }

  get reduced() { return this.ctx.director.reduced(); }
  origin(kind) { return CFG.SCENES[kind === "title" ? "TITLE" : "LIFT"].ORIGIN; }
  abs(kind, rel) { const o = this.origin(kind); return [o.x + rel[0], o.y + rel[1], o.z + rel[2]]; }
  def(kind) { return kind === "title" ? TITLE : LIFT; }
  /** Sound through the director: palette-checked, volume clamped 0-1, rate clamped 0.5-4, capped in reduced-effects mode. */
  sfx(pid, name, vol, rate) { const d = this.ctx.director; d.play(pid, name, d.cap(vol), rate); }
  set(pid, key, value) { safe(() => api.setClientOption(pid, key, value)); }

  // ================================================================== rooms
  ensureRoom(kind) {
    const room = this.rooms[kind];
    if (room.built || room.building) return;
    const o = this.origin(kind), R = this.def(kind);
    const m = this.abs(kind, R.marker);
    if (safe(() => api.getBlock(m[0], m[1], m[2]), "") === R.markerBlock) { room.built = true; return; }
    room.building = true;
    const gen = kind === "title" ? titleBlocks(o) : liftBlocks(o);
    this.ctx.queue.now(new GenJob(gen, { label: kind + "-room", onDone: () => { room.built = true; room.building = false; } }));
  }

  // ================================================================== shared effects (refcounted)
  acquire(kind, pid) {
    const fx = this.fx[kind], first = fx.users.size === 0;
    fx.users.add(pid);
    if (first) this.createFx(kind);
  }
  releaseFx(kind, pid) {
    const fx = this.fx[kind];
    if (!fx.users.delete(pid)) return;
    if (!fx.users.size) this.destroyFx(kind);
  }
  createFx(kind) {
    const c = this.ctx, n = c.tickN, fx = this.fx[kind] = Object.assign(newFx(), { users: this.fx[kind].users });
    const cfg = CFG.SCENES[kind === "title" ? "TITLE" : "LIFT"], R = this.def(kind);
    fx.lampAt = this.abs(kind, R.lamp);
    fx.nextAt = n + rr(cfg.FLICKER.GAP);
    if (kind === "title") {
      const E = cfg.EYES, base = this.abs("title", R.eyes);
      for (const dx of [-0.19, 0.19]) {
        const eid = safe(() => api.attemptCreateMeshEntity("Box", { width: 0.1, height: 0.05, depth: 0.05, diffuseColor: [245, 245, 235], emissiveColor: [245, 245, 235], hideDist: 40 }), null);
        if (!eid) continue;
        safe(() => api.setPosition(eid, base[0] + dx, base[1], base[2]));
        safe(() => api.setTargetedPlayerSettingForEveryone(eid, "opacity", 0, true)); // they open a moment after the scene starts
        fx.eyes.push({ eid, base: [base[0] + dx, base[1], base[2]] });
      }
      fx.eyesAt = n + 70;
      fx.blinkNext = n + rr(E.BLINK_GAP);
      fx.shiftNext = n + rr(this.reduced ? E.REDUCED_SHIFT_GAP : E.SHIFT_GAP);
    } else {
      fx.nextGroan = n + rr(cfg.GROAN.EVERY);
      fx.nextShake = n + rr(cfg.SHAKE.EVERY);
    }
    // drone: a looping audio entity shared by everyone in the room (falls back to a periodic playSound if the budget is gone)
    const D = cfg.DRONE, o = this.abs(kind, [0, 2, kind === "title" ? 5 : 1]);
    const vol = this.droneVolume(kind);
    fx.droneMode = D.MODE === "pulse" ? "pulse" : "loop";
    if (fx.droneMode === "loop") {
      fx.drone = safe(() => api.attemptCreateAudioEntity(o[0], o[1], o[2], "horrorMaleDrone", vol, { refDistance: 8, maxHearDist: 24, rate: clamp(D.RATE, 0.5, 4) }), null);
      if (!fx.drone) fx.droneMode = "pulse";
    }
    fx.nextPulse = n;
  }
  droneVolume(kind) {
    const D = CFG.SCENES[kind === "title" ? "TITLE" : "LIFT"].DRONE;
    if (this.reduced) return clamp(D.REDUCED_VOL, 0, 1);
    const v = kind === "title" ? D.VOL : lerp(D.VOL[0], D.VOL[1], this.lift ? this.lift.level : 0);
    return clamp(v, 0, 1);
  }
  destroyFx(kind) {
    const fx = this.fx[kind];
    for (const e of fx.eyes) safe(() => api.deleteMeshEntity(e.eid));
    fx.eyes = [];
    if (fx.drone) safe(() => api.deleteAudioEntity(fx.drone));
    fx.drone = null;
    if (!fx.lampOn && fx.lampAt) this.lamp(kind, true); // never leave the lamp dark behind us
    fx.lampOn = true;
  }
  lamp(kind, on) {
    const fx = this.fx[kind];
    if (fx.lampAt) this.ctx.queue.setMany([[fx.lampAt[0], fx.lampAt[1], fx.lampAt[2], on ? LAMP_ON : LAMP_OFF]]);
  }

  tickFx(kind, n) {
    const fx = this.fx[kind];
    if (!fx.users.size) return;
    const cfg = CFG.SCENES[kind === "title" ? "TITLE" : "LIFT"], F = cfg.FLICKER, minGap = CFG.SCENES.LIFT.MIN_GAP, reduced = this.reduced;
    const scale = kind === "lift" && this.lift ? lerp(1, F.FAST, this.lift.level) : 1;
    // lamp: slow and irregular, never faster than one change per MIN_GAP ticks; steady in reduced-effects mode
    if (!reduced) {
      if (fx.lampOn && n >= fx.nextAt) { this.lamp(kind, false); fx.lampOn = false; fx.offUntil = n + rr(F.OFF); }
      else if (!fx.lampOn && n >= fx.offUntil) { this.lamp(kind, true); fx.lampOn = true; fx.nextAt = n + Math.max(minGap, Math.round(rr(F.GAP) * scale)); }
    } else if (!fx.lampOn) { this.lamp(kind, true); fx.lampOn = true; }

    if (kind === "title") this.tickEyes(fx, cfg.EYES, n);
    else this.tickLiftFx(fx, cfg, n);

    if (fx.droneMode === "pulse" && n >= fx.nextPulse) {
      fx.nextPulse = n + cfg.DRONE.EVERY || n + 100;
      const v = this.droneVolume(kind);
      for (const pid of fx.users) this.sfx(pid, "horrorMaleDrone", v, cfg.DRONE.RATE);
    }
  }
  tickEyes(fx, E, n) {
    if (!fx.eyes.length) return;
    const setOp = (v) => { for (const e of fx.eyes) safe(() => api.setTargetedPlayerSettingForEveryone(e.eid, "opacity", v, true)); };
    if (fx.eyesAt && n >= fx.eyesAt) { fx.eyesAt = 0; setOp(1); }
    if (fx.eyesAt) return;
    if (!this.reduced) { // no blinking at all in reduced-effects mode
      if (!fx.blinkUntil && n >= fx.blinkNext) { setOp(0); fx.blinkUntil = n + rr(E.BLINK_TICKS); }
      else if (fx.blinkUntil && n >= fx.blinkUntil) { setOp(1); fx.blinkUntil = 0; fx.blinkNext = n + rr(E.BLINK_GAP); }
    } else if (fx.blinkUntil) { setOp(1); fx.blinkUntil = 0; }
    if (n >= fx.shiftNext) { // the eyes drift a little, as if they had turned to follow you
      fx.shiftNext = n + rr(this.reduced ? E.REDUCED_SHIFT_GAP : E.SHIFT_GAP);
      const k = (Math.random() * 2 - 1) * E.SHIFT * (this.reduced ? 0.5 : 1);
      for (const e of fx.eyes) safe(() => api.setPosition(e.eid, e.base[0] + k, e.base[1] + k * 0.25, e.base[2]));
    }
  }
  tickLiftFx(fx, cfg, n) {
    if (this.reduced || !this.lift) return; // no groans, no shake in reduced-effects mode
    const lv = this.lift.level;
    if (n >= fx.nextGroan) {
      fx.nextGroan = n + rr(cfg.GROAN.EVERY);
      const v = lerp(cfg.GROAN.VOL[0], cfg.GROAN.VOL[1], lv), rate = lerp(cfg.GROAN.RATE[1], cfg.GROAN.RATE[0], lv);
      for (const pid of fx.users) this.sfx(pid, "metalDoorKnock", v, rate);
    }
    if (n >= fx.nextShake) {
      fx.nextShake = n + rr(cfg.SHAKE.EVERY);
      for (const pid of fx.users) this.ctx.director.shake(pid, lerp(cfg.SHAKE.AMT[0], cfg.SHAKE.AMT[1], lv), cfg.SHAKE.MS);
    }
  }

  // ================================================================== lighting for a scene
  look(p, tint, ambient, fog) {
    const id = p.id;
    this.set(id, "lightingOverride", true);
    this.set(id, "ambientLightColourOverride", ambient);
    this.set(id, "skyLightColourOverride", "#000000");
    this.set(id, "fogColourOverride", "#000000");
    this.set(id, "fogBlockDistanceOverride", fog);
    this.set(id, "cameraTint", tint);
  }

  // ================================================================== TITLE
  wantsTitle(p) {
    const T = CFG.SCENES.TITLE;
    return !!T.ENABLED && (T.EVERY_JOIN || !p.data.story.titled);
  }

  startTitle(p) {
    const c = this.ctx, R = TITLE;
    if (this.title.has(p.id)) return;
    p.loc = "title";
    p.autoDeployAt = 0;
    c.shop.takeToken(p);
    this.title.set(p.id, { p, t: 0, ready: false, readyAt: 0, since: c.tickN, shown: "", lastNag: -1e9 });
    const body = this.abs("title", R.body);
    safe(() => api.setPosition(p.id, body[0], body[1], body[2]));
    safe(() => api.setVelocity(p.id, 0, 0, 0));
    c.camera.lock(p, { owner: "title", position: this.abs("title", R.cam), lookAt: this.abs("title", R.look), onForce: (pp) => this.endTitle(pp, "timeout") });
    this.look(p, [0, 0, 0, 1], "#0c0c10", 16); // fully dark until the room exists
    this.set(p.id, "customButtons", []);
    this.set(p.id, "middleTextUpper", CONTENT.title.name);
    c.status(p, CONTENT.title.loading);
    this.ensureRoom("title");
    this.acquire("title", p.id);
  }

  tickTitle(n) {
    const c = this.ctx, T = CFG.SCENES.TITLE;
    for (const st of Array.from(this.title.values())) {
      const p = st.p;
      try {
        if (c.players.get(p.id) !== p) { this.onLeave(p.id); continue; }
        st.t++;
        if (!st.ready) {
          const worldReady = this.rooms.title.built && c.hub.ready && c.facility.ready;
          const waited = st.t >= secs(T.MIN_SECS);
          if ((worldReady && waited) || st.t >= secs(T.MAX_LOADING_SECS)) this.titleReady(st, n);
          else if (n % T.DOTS_EVERY === 0) c.status(p, CONTENT.title.loading + ".".repeat((Math.floor(n / T.DOTS_EVERY) % 3) + 1));
        } else if (n - st.readyAt >= secs(T.AFK_SECS)) {
          this.endTitle(p, "afk"); // nobody clicked: never leave a player parked on the title screen
        }
      } catch (e) { this.errors++; this.fail(p, e); }
    }
  }

  titleReady(st, n) {
    const c = this.ctx, p = st.p;
    st.ready = true; st.readyAt = n;
    this.look(p, [0.1, 0.07, 0.0, 0.12], "#0c0c10", 16);
    this.set(p.id, "customButtons", [{ id: "scene_go", icon: "Compass", keycode: "Space", description: "Start (Space)" }]);
    c.status(p, CONTENT.title.prompt);
  }

  /** Any click, alt-click, tap or the Start button. */
  titleClick(p) {
    const st = this.title.get(p.id), c = this.ctx;
    if (!st) return false;
    if (!st.ready) {
      if (c.tickN - st.lastNag > 60) { st.lastNag = c.tickN; c.msg(p.id, CONTENT.title.stillLoading, "#aaaaaa"); }
      return true;
    }
    this.endTitle(p, "click");
    return true;
  }

  endTitle(p, why) {
    const c = this.ctx;
    if (!this.title.delete(p.id)) return;
    this.releaseFx("title", p.id);
    c.camera.release(p.id, why, "hub");
    p.data.story.titled = 1;
    c.store.markDirty(p.id);
    if (why === "afk" || why === "timeout") c.msg(p.id, CONTENT.title.autoStart, "#aaaaaa");
    c.round.toHub(p);
    c.afterTitle(p);
  }

  // ================================================================== SHIFT-START ELEVATOR
  /** True when a shift-start scene should run: switch on and someone standing in the Safe Zone to take down. */
  shouldRunLift() {
    if (!CFG.SCENES.LIFT.ENABLED) return false;
    for (const p of this.ctx.players.values()) if (p.loc === "hub" && p.alive) return true;
    return false;
  }

  /** Escalation 0..1 from the director's own inputs: day, team lives, the size of the quota (as carried weight). Intensity 0 = calm. */
  liftLevel() {
    const c = this.ctx, F = CFG.FEAR, L = CFG.SCENES.LIFT;
    if (F.INTENSITY <= 0) return 0;
    const kg = clamp(c.economy.quota / L.QUOTA_REF, 0, 1) * F.LOOT_REF_KG;
    const d = baseDread({ timeFrac: 0, day: c.economy.day, lives: c.economy.lives, kg, iso: 0 });
    return clamp((d / L.DREAD_FULL) * clamp(F.INTENSITY, 0, 1.2), 0, 1);
  }
  tierOf(level) { const T = CFG.SCENES.LIFT.TIERS; return level >= T[1] ? 2 : level >= T[0] ? 1 : 0; }

  /** The announcer's script for this shift, fully resolved. */
  liftScript(tier) {
    const e = this.ctx.economy;
    const vars = { day: e.day, quota: "$" + e.quota, lives: e.lives, max: CFG.LIVES.MAX };
    const out = [];
    for (const l of CONTENT.lift.lines) {
      let text;
      if (l.byLives) {
        const keys = Object.keys(l.byLives).map(Number).sort((a, b) => a - b);
        const k = keys.filter((x) => x <= e.lives).pop() ?? keys[0];
        text = l.byLives[k];
      } else text = l.text[Math.min(tier, l.text.length - 1)];
      out.push(fmt(text, vars));
    }
    return out;
  }

  beginLift() {
    const c = this.ctx, n = c.tickN, level = this.liftLevel(), tier = this.tierOf(level);
    this.lift = { start: n, level, tier, script: this.liftScript(tier), players: new Map(), populated: true, banned: new Set() };
    this.ensureRoom("lift");
    for (const p of c.players.values()) if (p.loc === "hub" && p.alive) this.joinLift(p, false);
  }

  joinLift(p, late) {
    const c = this.ctx, g = this.lift, L = CFG.SCENES.LIFT, R = LIFT, n = c.tickN;
    if (!g || g.players.has(p.id)) return;
    p.loc = "lift";
    p.autoDeployAt = 0;
    c.shop.takeToken(p);
    const slot = g.players.size % 9;
    const body = this.abs("lift", [R.body[0] + (slot % 3 - 1) * 0.6, R.body[1], R.body[2] + Math.floor(slot / 3) * 0.6]);
    safe(() => api.setPosition(p.id, body[0], body[1], body[2]));
    safe(() => api.setVelocity(p.id, 0, 0, 0));
    const st = {
      p, t0: n, late: !!late, minUntil: n + secs(late ? L.LATE_MIN_SECS : L.MIN_SECS),
      idx: late ? this.currentLine() : 0, nextLine: n + secs(0.6), floor: 0, nextFloor: n, upper: null, nextBlank: n + rint(100, 260), blankUntil: 0,
    };
    g.players.set(p.id, st);
    c.camera.lock(p, { owner: "lift", position: this.abs("lift", R.cam), lookAt: this.abs("lift", R.look), fov: 80, letterbox: true, onForce: (pp) => { if (this.leaveLift(pp, "timeout")) this.lift.banned.add(pp.id); } });
    const t = g.level, LK = L.LOOK;
    this.look(p, [0, 1, 2, 3].map((i) => lerp(LK.CALM.tint[i], LK.DEEP.tint[i], t)), t >= 0.5 ? LK.DEEP.ambient : LK.CALM.ambient, Math.round(lerp(LK.CALM.fog, LK.DEEP.fog, t)));
    this.set(p.id, "customButtons", []);
    c.status(p, CONTENT.lift.deploying);
    this.acquire("lift", p.id);
  }
  /** Index of the announcer line the earliest player is on, so a late joiner picks up where the room is. */
  currentLine() {
    let best = 0;
    for (const st of this.lift.players.values()) best = Math.max(best, st.idx);
    return Math.min(best, Math.max(0, this.lift.script.length - 1));
  }

  tickLift(n) {
    const c = this.ctx, g = this.lift, L = CFG.SCENES.LIFT;
    if (!g) return;
    // anyone who arrives in the Safe Zone while the scene runs (late join, finished the title or tutorial) is taken down with the rest
    if (n % 5 === 0) for (const p of c.players.values()) if (p.loc === "hub" && p.alive && !g.players.has(p.id) && !g.banned.has(p.id)) this.joinLift(p, true);
    const ready = this.liftReady();
    const floors = CONTENT.lift.floors[Math.min(g.tier, CONTENT.lift.floors.length - 1)];
    for (const st of Array.from(g.players.values())) {
      const p = st.p;
      try {
        if (c.players.get(p.id) !== p) { this.onLeave(p.id); continue; }
        if (n >= st.nextLine && st.idx < g.script.length) {
          c.dialogue(p, g.script[st.idx], CONTENT.lift.speaker, CFG.STORY.COMPANY_VOICE);
          st.idx++;
          st.nextLine = n + secs(L.LINE_SECS);
        }
        // floor indicator: counts down past floors that do not exist; blanks now and then when it is going wrong
        if (n >= st.nextFloor) {
          st.floor++;
          st.nextFloor = n + Math.round(rr(L.FLOOR_STEP) * (1 + g.level * 0.5));
          this.setUpper(st, "\u25bc " + floors[st.floor % floors.length]);
        }
        if (!this.reduced && g.tier >= 1) {
          if (!st.blankUntil && n >= st.nextBlank) { st.blankUntil = n + L.BLANK_TICKS; this.setUpper(st, ""); }
          else if (st.blankUntil && n >= st.blankUntil) { st.blankUntil = 0; st.nextBlank = n + rint(100, 260); this.setUpper(st, "\u25bc " + floors[st.floor % floors.length]); }
        }
        if (n % 20 === 0) {
          const dots = ".".repeat((Math.floor(n / 20) % 3) + 1);
          c.status(p, CONTENT.lift.deploying + (ready && st.idx >= g.script.length ? "" : dots));
        }
      } catch (e) { this.errors++; this.fail(p, e); }
    }
  }
  setUpper(st, text) { if (st.upper === text) return; st.upper = text; this.set(st.p.id, "middleTextUpper", text); }

  /** Everything the shift needs is in place: facility built, loot and monsters populated, build queue drained. */
  liftReady() {
    const c = this.ctx, g = this.lift;
    return !!g && g.populated && c.facility.ready && c.facility.spawnQueue.length === 0 && c.queue.jobs.length === 0 && this.rooms.lift.built;
  }

  /** "wait" | "go" | "abort". Min duration and readiness gate the start; the max duration guarantees nobody is stuck. */
  deployStatus() {
    const c = this.ctx, g = this.lift, L = CFG.SCENES.LIFT, n = c.tickN;
    if (!g) return "go";
    const elapsed = n - g.start, players = Array.from(g.players.values());
    const minOk = !players.length || (elapsed >= secs(L.MIN_SECS) && players.every((s) => n >= s.minUntil));
    if (this.liftReady() && minOk) return "go";
    if (elapsed >= secs(L.MAX_SECS)) return c.facility.ready ? "go" : "abort";
    return "wait";
  }

  /** Hand every scene player back (camera, controls, lighting restored, standing in the Safe Zone) so the shift can deploy them. */
  finishLift() {
    const g = this.lift, out = [];
    if (!g) return out;
    for (const st of Array.from(g.players.values())) { if (this.leaveLift(st.p, "deploy")) out.push(st.p); }
    this.lift = null;
    this.destroyFx("lift");
    this.fx.lift.users.clear();
    return out;
  }
  /** Failed deployment (facility vanished): everyone back to the Safe Zone. The round retries the intermission. */
  abortLift() {
    const g = this.lift;
    if (!g) return;
    for (const st of Array.from(g.players.values())) { this.leaveLift(st.p, "abort"); this.ctx.round.toHub(st.p); }
    this.lift = null;
    this.destroyFx("lift");
    this.fx.lift.users.clear();
  }
  leaveLift(p, why) {
    const g = this.lift;
    if (!g || !g.players.delete(p.id)) return false;
    this.releaseFx("lift", p.id);
    this.ctx.camera.release(p.id, why, "hub");
    return true;
  }

  // ================================================================== input, leaving, failure, tick
  /** Called for every click / alt action / tap / the Start button. True = the input belonged to a scene and is consumed. */
  input(pid) {
    if (this.title.has(pid)) return this.titleClick(this.title.get(pid).p);
    if (this.lift && this.lift.players.has(pid)) return true; // nothing to click in the elevator; just swallow it
    return false;
  }

  /** The player left the game: forget them everywhere. Entities are deleted when the last viewer goes. */
  onLeave(pid) {
    if (this.title.delete(pid)) this.releaseFx("title", pid);
    if (this.lift && this.lift.players.delete(pid)) this.releaseFx("lift", pid);
    this.ctx.camera.drop(pid);
  }

  /** A scene threw: give the player their camera and controls back and put them in the Safe Zone. */
  fail(p, err) {
    const c = this.ctx;
    this.title.delete(p.id) && this.releaseFx("title", p.id);
    if (this.lift && this.lift.players.delete(p.id)) { this.releaseFx("lift", p.id); this.lift.banned.add(p.id); } // not scooped back in
    c.camera.release(p.id, "error", "hub");
    try { c.round.toHub(p); } catch (e2) { this.errors++; } // a second failure must not escape the tick loop
  }

  /** !unstick: a player who feels stuck in any scene gets everything back. */
  unstick(p) {
    const c = this.ctx;
    if (p.loc === "facility") return c.msg(p.id, "You're in the facility. Nothing is holding your camera.", "#cccccc");
    if (this.title.has(p.id)) return this.endTitle(p, "unstick");
    if (this.lift && this.lift.players.has(p.id)) { this.leaveLift(p, "unstick"); this.lift.banned.add(p.id); return c.round.toHub(p); }
    if (c.flyby.tours.has(p.id)) return c.flyby.stop(p.id);
    if (c.camera.has(p.id)) { c.camera.release(p.id, "unstick", "hub"); return c.round.toHub(p); }
    c.msg(p.id, "Nothing is holding you.", "#cccccc");
  }

  tick(n) {
    this.tickTitle(n);
    if (this.lift) this.tickLift(n);
    this.tickFx("title", n);
    this.tickFx("lift", n);
    this.ctx.camera.tick(n);
  }
}
