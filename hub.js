// hub.js - self-building Safe Zone (Ship/Bunker) at Y=100: elevator departure bay, info pads, first-time tutorial.
// Classes and upgrades are NOT sold here: see shop.js.
import { CFG } from "./config.js";
import { GenJob } from "./queue.js";
import { safe, secs, rint } from "./util.js";
import { createLabel } from "./labels.js";

const key = (x, y, z) => x + "," + y + "," + z;
const BUILD_KEY = "bz_hub_v2"; // bumped so worlds with the old pad hub are cleared and rebuilt
const BAY = { halfW: 4, z0: -13, z1: -8, strip: -7 }; // departure bay, relative to hub centre

export class Hub {
  constructor(ctx) {
    this.ctx = ctx;
    this.H = CFG.HUB;
    this.ready = false;
    this.phase = "wait"; // wait -> building -> ready
    this.stations = [];
    this.stripColor = "";
  }
  get spawn() { return [this.H.cx + 0.5, this.H.y + 1.1, this.H.cz + 0.5]; }

  /** Pad definitions: [x, z, block, label, rgb, handler] relative to hub centre. */
  padDefs() {
    const c = this.ctx, d = [];
    d.push({ x: -6, z: 12, block: "Black Wool", label: "DAILY CONTRACTS", rgb: [255, 160, 60], fn: (p) => c.round.showContract(p) });
    d.push({ x: 6, z: 12, block: "Red Concrete", label: "OVERTIME VOTE (+60s)", rgb: [255, 80, 80], fn: (p) => c.round.voteOvertime(p) });
    d.push({ x: 0, z: 12, block: "Block of Gold", label: "LEADERBOARDS", rgb: [255, 215, 0], fn: (p) => c.round.showLeaderboard(p) });
    for (const z of [-1, 0, 1]) d.push({ x: -12, z, block: "Block of Gold", label: z === 0 ? "SCRAP DROP-OFF" : null, rgb: [120, 255, 120], fn: (p) => c.economy.deposit(p) });
    d.push({ x: 0, z: -12, block: "Lime Wool", label: "DEPLOY (shift running)", rgb: [120, 200, 255], fn: (p) => c.round.deployLate(p, true) });
    return d;
  }

  *blocks() {
    const { cx, cz, y, half, height } = this.H;
    // clear the interior first so pads from an older hub build disappear
    for (let x = cx - half + 1; x < cx + half; x++)
      for (let z = cz - half + 1; z < cz + half; z++)
        for (let h = 1; h < height; h++) yield [x, y + h, z, "Air"];

    for (let x = cx - half; x <= cx + half; x++) {
      for (let z = cz - half; z <= cz + half; z++) {
        const rx = x - cx, rz = z - cz;
        let floor = (x + z) % 2 === 0 ? "Gray Concrete" : "Black Concrete";
        if (Math.abs(rx) <= BAY.halfW && rz >= BAY.z0 && rz <= BAY.z1) {
          const border = Math.abs(rx) === BAY.halfW || rz === BAY.z1;
          floor = border ? ((x + z) % 2 === 0 ? "Yellow Wool" : "Black Wool") : "Smooth Stone";
        } else if (Math.abs(rx) <= 1 && rz < BAY.strip && rz >= -half) floor = "Smooth Stone";
        else if (Math.abs(rx) <= 1 && rz > BAY.strip && rz < 0) floor = "Stone Bricks"; // walkway to the elevator
        if (Math.abs(rx) <= BAY.halfW && rz === BAY.strip) floor = "Red Concrete";
        yield [x, y, z, floor];
        const lamp = (rx % 9 === 0 && rz % 9 === 0) || (Math.abs(rx) === 3 && rz === -10);
        yield [x, y + height, z, lamp ? "Dim Lamp On" : "Gray Concrete"];
        const edge = Math.abs(rx) === half || Math.abs(rz) === half;
        if (!edge) continue;
        for (let h = 1; h < height; h++) {
          const door = rz === -half && Math.abs(rx) <= 2 && h <= 4;
          yield [x, y + h, z, door ? (rx === 0 ? "Black Concrete" : "Block of Iron") : (h === 4 ? "Black Concrete" : "Stone Bricks")];
        }
      }
    }
    // elevator frame
    for (const dx of [-BAY.halfW - 1, BAY.halfW + 1]) for (const dz of [BAY.z0, BAY.strip]) {
      for (let h = 1; h < height; h++) yield [cx + dx, y + h, cz + dz, "Block of Iron"];
    }
    for (let dx = -BAY.halfW; dx <= BAY.halfW; dx++) yield [cx + dx, y + height - 1, cz + BAY.strip, "Block of Iron"];
    // grime in the corners
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) yield [cx + sx * (half - 1), y + height - 1, cz + sz * (half - 1), "Cobweb"];
    for (const p of this.padDefs()) yield [cx + p.x, y + 1, cz + p.z, p.block];
  }

  init() { // called every tick until ready; waits for chunks like the official examples do
    if (this.phase === "ready" || this.phase === "building") return;
    const { cx, cz, y } = this.H;
    if (safe(() => api.getBlock(cx, y, cz), "Unloaded") === "Unloaded") return;
    const built = safe(() => api.getLobbyDbValue(BUILD_KEY), 0) && safe(() => api.getBlock(cx, y + 1, cz - 12), "Air") !== "Air";
    if (built) return this.finish();
    this.phase = "building";
    this.ctx.queue.push(new GenJob(this.blocks(), { label: "hub", onDone: () => { safe(() => api.setLobbyDbValue(BUILD_KEY, 1)); this.finish(); } }));
  }
  finish() {
    const { cx, cz, y } = this.H;
    for (const p of this.padDefs()) {
      this.ctx.interact.set(key(cx + p.x, y + 1, cz + p.z), p.fn);
      if (p.label) this.stations.push(createLabel([cx + p.x + 0.5, y + 2.6, cz + p.z + 0.5], p.label, p.rgb));
    }
    this.stations.push(createLabel([cx + 0.5, y + 4.4, cz + BAY.strip + 0.5], "\u25bc ELEVATOR - BOARD HERE \u25bc", [255, 200, 40]));
    this.stations.push(createLabel([cx + 0.5, y + 3.6, cz + 4.5], "SHOP: hold the coin and click  \u00b7  !shop", [120, 220, 255]));
    this.stations.push(createLabel([cx + 0.5, y + 2.9, cz + 4.5], "Scrap. Hide. Get out.  (!tutorial)", [255, 90, 90]));
    this.phase = "ready";
    this.ready = true;
    // anyone who joined while we were building
    for (const p of this.ctx.players.values()) if (p.loc === "hub") safe(() => api.setPosition(p.id, ...this.spawn));
  }

  // ---------- departure bay ----------
  inBay(pos) {
    const { cx, cz, y } = this.H;
    const rx = pos[0] - (cx + 0.5), rz = pos[2] - cz;
    return Math.abs(rx) <= BAY.halfW + 0.5 && rz >= BAY.z0 && rz < BAY.z1 + 1 && pos[1] >= y && pos[1] < y + 4;
  }

  /** Live boarding status, status-strip colour and countdown effects. */
  tick(n) {
    if (!this.ready || n % 10 !== 0) return;
    const c = this.ctx, r = c.round;
    const here = [], aboard = new Set();
    for (const p of c.players.values()) {
      c.camera.sweep(p); // a player in the Safe Zone never holds a camera lock
      if (p.loc !== "hub") continue;
      here.push(p);
      const pos = safe(() => api.getPosition(p.id), null);
      if (pos && this.inBay(pos)) aboard.add(p.id);
    }
    const lobby = r.state === "lobby";
    const all = here.length > 0 && aboard.size === here.length;
    if (lobby && all && CFG.ALL_ABOARD_SECS > 0 && r.t > secs(CFG.ALL_ABOARD_SECS)) {
      r.t = secs(CFG.ALL_ABOARD_SECS);
      c.broadcast("Everyone is aboard - departing early.", "#7CFC00");
    }
    const left = Math.ceil(r.t / 20);
    const count = aboard.size + "/" + here.length + " aboard";
    for (const p of here) {
      const inside = aboard.has(p.id);
      let text;
      if (lobby && !c.facility.ready && left === 0) text = "ELEVATOR HELD - facility still generating";
      else if (lobby) text = (inside ? "YOU ARE ABOARD" : "Head to the elevator") + " \u00b7 departs in " + left + "s \u00b7 " + count;
      else if (r.state === "deploying") text = "Elevator descending\u2026";
      else if (r.state === "active") text = !p.alive ? "You were taken - wait for the next shift" : inside ? "Click the green block to DEPLOY" : "Shift in progress - elevator bay to deploy";
      else text = "Elevator returning\u2026";
      c.status(p, text);
    }
    const color = lobby ? "Lime Concrete" : "Red Concrete";
    if (color !== this.stripColor) {
      this.stripColor = color;
      const { cx, cz, y } = this.H, list = [];
      for (let dx = -BAY.halfW; dx <= BAY.halfW; dx++) list.push([cx + dx, y, cz + BAY.strip, color]);
      c.queue.setMany(list);
    }
    if (lobby && left > 0 && left <= 5 && n % 20 === 0) {
      for (const p of here) safe(() => api.playSound(p.id, "metalDoorKnock", 0.5, 1.4 - left * 0.1));
      this.blinkBay();
    } else if (n % 100 === 0 && Math.random() < 0.3) {
      this.blinkBay(); // idle stutter
      const s = ["horrorMaleDrone", "metalDoorKnock", "doorClose"][rint(0, 2)];
      for (const p of here) safe(() => api.playSound(p.id, s, 0.2, 0.5));
    }
  }

  blinkBay() {
    const { cx, cz, y, height } = this.H;
    const at = (name) => [-3, 3].map((dx) => [cx + dx, y + height, cz - 10, name]);
    this.ctx.queue.setMany(at("Dim Lamp Off"));
    this.ctx.sched.after(5, () => this.ctx.queue.setMany(at("Dim Lamp On")));
  }

  // ---------- tutorial (see flyby.js) ----------
  tutorial(p) { this.ctx.flyby.start(p); }
}
