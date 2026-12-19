// facility.js - randomized Backrooms-style facility: DFS maze + loop edges, weighted room types,
// hiding closets and flickering lamps, all built via the FIFO queue.
import { CFG } from "./config.js";
import { GenJob, PackedRecord } from "./queue.js";
import { rint, pick, shuffle, safe, vdist, secs, clamp } from "./util.js";
import { rollScrap, keycardAttrs, scanInventory, clearSlot } from "./scrap.js";
import { createLabel, deleteMesh } from "./labels.js";

const DI = [1, 0, -1, 0]; // E S W N
const DJ = [0, 1, 0, -1];
const key = (x, y, z) => x + "," + y + "," + z;
const QUADS = [[-1, -1], [1, -1], [-1, 1], [1, 1]];

/** Pick a key from {name: weight}, skipping zero weights and types that hit their cap. */
function weighted(table, counts) {
  const open = Object.keys(table).filter((k) => table[k] > 0 && (counts[k] || 0) < (CFG.ROOM_MAX[k] ?? Infinity));
  let r = Math.random() * open.reduce((a, k) => a + table[k], 0);
  for (const k of open) { r -= table[k]; if (r <= 0) return k; }
  return open[open.length - 1] || "hall";
}

export class Facility {
  constructor(ctx) {
    this.ctx = ctx;
    this.F = CFG.FAC;
    this.N = this.F.grid;
    this.size = this.F.grid * this.F.pitch + 1;
    this.cells = [];
    this.ready = false;
    this.generating = false;
    this.firstBuild = true;
    this.placed = new PackedRecord();
    this.chests = new Map();
    this.labels = [];
    this.flicker = [];      // rooms whose lamps stutter on their own
    this.lamps = [];        // every lamp [x,y,z], so monsters can disturb them
    this.litBusy = new Set();
    this.build = 0;         // bumps on rebuild/cleanup so late flicker tasks can't place stray lamps
    this.spots = new Set(); // "x,z" of closet hiding cells
    this.spawnQueue = [];
    this.vaultDoor = null;
    this.vaultCell = null;
    this.keycards = 0;
    this.ikeys = new Set(); // interaction keys owned by this facility build
  }
  bind(k, fn) { this.ikeys.add(k); this.ctx.interact.set(k, fn); }
  unbind(k) { this.ikeys.delete(k); this.ctx.interact.delete(k); }

  // ---------- geometry ----------
  x0(i) { return this.F.ox + i * this.F.pitch + 1; }
  z0(j) { return this.F.oz + j * this.F.pitch + 1; }
  cx(i) { return this.x0(i) + (this.F.room >> 1); }
  cz(j) { return this.z0(j) + (this.F.room >> 1); }
  cell(i, j) { return this.cells[j * this.N + i]; }
  get floorY() { return this.F.oy; }
  inside(x, z) {
    return x >= this.F.ox && x <= this.F.ox + this.size - 1 && z >= this.F.oz && z <= this.F.oz + this.size - 1;
  }
  cellAt(x, z) {
    if (!this.inside(x, z)) return null;
    const i = Math.min(this.N - 1, Math.floor((x - this.F.ox) / this.F.pitch));
    const j = Math.min(this.N - 1, Math.floor((z - this.F.oz) / this.F.pitch));
    return this.cell(i, j);
  }
  center(c, y = this.F.oy + 1) { return [this.cx(c.i) + 0.5, y, this.cz(c.j) + 0.5]; }
  spawnPos() {
    return [this.cx(0) + 0.5 + rint(-3, 3), this.F.oy + 1, this.cz(0) + 0.5 + rint(-3, 3)];
  }

  // ---------- layout: randomized DFS + extra loops ----------
  makeLayout() {
    const N = this.N;
    this.cells = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) this.cells.push({ i, j, links: [false, false, false, false], type: "hall", deg: 0 });
    const seen = new Set([0]);
    const stack = [this.cell(0, 0)];
    const link = (a, d) => { const b = this.cell(a.i + DI[d], a.j + DJ[d]); a.links[d] = true; b.links[(d + 2) % 4] = true; return b; };
    while (stack.length) {
      const c = stack[stack.length - 1];
      const opts = shuffle([0, 1, 2, 3]).filter((d) => {
        const ni = c.i + DI[d], nj = c.j + DJ[d];
        return ni >= 0 && nj >= 0 && ni < N && nj < N && !seen.has(nj * N + ni);
      });
      if (!opts.length) { stack.pop(); continue; }
      const nb = link(c, opts[0]);
      seen.add(nb.j * N + nb.i);
      stack.push(nb);
    }
    // extra connections => loops, so no player can be trapped in a single dead-end chain
    let tries = 0, added = 0;
    while (added < this.F.loops && tries++ < 200) {
      const c = pick(this.cells), d = rint(0, 3);
      const ni = c.i + DI[d], nj = c.j + DJ[d];
      if (ni < 0 || nj < 0 || ni >= N || nj >= N || c.links[d]) continue;
      link(c, d); added++;
    }
    for (const c of this.cells) c.deg = c.links.filter(Boolean).length;

    // room types
    const start = this.cell(0, 0);
    start.type = "start";
    const far = this.cells.filter((c) => c !== start && c.i + c.j >= N - 1);
    const vaultPool = far.filter((c) => c.deg <= 2);
    const vault = pick(vaultPool.length ? vaultPool : far);
    vault.type = "vault";
    this.vaultCell = vault;
    const counts = {};
    for (const c of this.cells) {
      if (c === start || c === vault) continue;
      c.type = weighted(c.deg === 1 ? CFG.DEADEND_WEIGHTS : CFG.ROOM_WEIGHTS, counts);
      counts[c.type] = (counts[c.type] || 0) + 1;
    }
    // closets: roll per room type, then top up so there are always enough
    const rooms = shuffle(this.cells.filter((c) => c !== start && c !== vault));
    const addCloset = (c) => { c.closet = pick(QUADS); };
    for (const c of rooms) if (Math.random() < (CFG.CLOSET_CHANCE[c.type] || 0)) addCloset(c);
    let have = rooms.filter((c) => c.closet).length;
    for (const c of rooms) {
      if (have >= CFG.MIN_CLOSETS) break;
      if (!c.closet) { addCloset(c); have++; }
    }
  }

  // ---------- block generation (generator => consumed by the FIFO queue) ----------
  wallBlock(a, b) {
    const t = (c) => (c ? c.type : "edge");
    if (t(a) === "edge" || t(b) === "edge") return "Gray Concrete";
    if (a.type === "flooded" || b.type === "flooded") return "Gray Concrete";
    if (a.type === "start" || b.type === "start") return "Light Gray Concrete";
    return "Yellow Wool";
  }
  floorBlock(c) {
    return ({ start: "Smooth Stone", office: "Gray Wool", vault: "Light Gray Concrete", shaft: "Black Concrete", highloot: "Red Wool" })[c.type] || "Brown Wool";
  }

  *blocks() {
    const F = this.F, N = this.N, P = F.pitch, y0 = F.oy, H = F.wallH, S = this.size, ox = F.ox, oz = F.oz;
    if (this.firstBuild) { // first build after boot: wipe the whole volume once (world may not be void)
      for (let y = y0 - 1; y <= y0 + H + 1; y++) for (let x = ox; x < ox + S; x++) for (let z = oz; z < oz + S; z++) yield [x, y, z, "Air"];
      this.firstBuild = false;
    }
    // lamp plan (maintenance shafts place their own on a lowered ceiling)
    const lamps = new Set();
    const addLamp = (x, z, group) => {
      lamps.add(x + "," + z);
      this.lamps.push([x, y0 + H + 1, z]);
      if (group) group.lamps.push([x, y0 + H + 1, z]);
    };
    for (const c of this.cells) {
      const cx = this.cx(c.i), cz = this.cz(c.j);
      if (c.type === "start") for (const [a, b] of QUADS) addLamp(cx + a * 2, cz + b * 2);
      else if (c.type === "flicker") { const r = { lamps: [] }; this.flicker.push(r); for (const [a, b] of QUADS) addLamp(cx + a * 2, cz + b * 2, r); }
      else if (c.type === "hall" && Math.random() < CFG.LAMP_CHANCE.hall) addLamp(cx, cz);
      else if (c.type === "office" && Math.random() < CFG.LAMP_CHANCE.office) addLamp(cx, cz);
      else if (c.type === "flooded" && Math.random() < CFG.LAMP_CHANCE.flooded) addLamp(cx, cz);
      else if (c.type === "highloot" || c.type === "vault") addLamp(cx, cz);
    }
    // floor + ceiling
    for (let x = ox; x < ox + S; x++) {
      for (let z = oz; z < oz + S; z++) {
        const rx = x - ox, rz = z - oz;
        const onWall = rx % P === 0 || rz % P === 0;
        const c = onWall ? null : this.cell(Math.floor(rx / P), Math.floor(rz / P));
        if (c && c.type === "flooded") { yield [x, y0 - 1, z, "Black Concrete"]; yield [x, y0, z, "Water"]; }
        else yield [x, y0, z, c ? this.floorBlock(c) : "Brown Wool"];
        const lamp = lamps.has(x + "," + z);
        yield [x, y0 + H + 1, z, lamp ? "Dim Lamp On" : "Light Gray Wool"];
      }
    }
    // walls with 3-wide, 3-tall doorways where cells are linked
    for (let rx = 0; rx < S; rx++) {
      for (let rz = 0; rz < S; rz++) {
        const vx = rx % P === 0, vz = rz % P === 0;
        if (!vx && !vz) continue;
        let a = null, b = null, door = false;
        if (vx && !vz) { // wall between (i-1,j) and (i,j)
          const i = rx / P, j = Math.floor(rz / P);
          a = i > 0 ? this.cell(i - 1, j) : null; b = i < N ? this.cell(i, j) : null;
          door = a && b && a.links[0] && Math.abs(rz - (j * P + 1 + (F.room >> 1))) <= 1;
        } else if (vz && !vx) { // wall between (i,j-1) and (i,j)
          const j = rz / P, i = Math.floor(rx / P);
          a = j > 0 ? this.cell(i, j - 1) : null; b = j < N ? this.cell(i, j) : null;
          door = a && b && a.links[1] && Math.abs(rx - (i * P + 1 + (F.room >> 1))) <= 1;
        }
        const block = this.wallBlock(a, b);
        for (let y = y0 + 1; y <= y0 + H; y++) {
          if (door && y <= y0 + 3) continue;
          yield [ox + rx, y, oz + rz, block];
        }
      }
    }
    // room dressing
    for (const c of this.cells) yield* this.dress(c);
  }

  *dress(c) {
    const y0 = this.F.oy, H = this.F.wallH, cx = this.cx(c.i), cz = this.cz(c.j);
    c.blocked = new Set(); // "dx,dz" offsets loot must avoid
    const self = this;
    /** Solid column at room offset (dx,dz), from floor+from to floor+to. */
    function* column(dx, dz, block, to = 1, from = 1) {
      if (from <= 1) c.blocked.add(dx + "," + dz);
      for (let y = from; y <= to; y++) yield [cx + dx, y0 + y, cz + dz, block];
    }
    const chestAt = (dx, dz, vault) => {
      const x = cx + dx, z = cz + dz, k = key(x, y0 + 1, z);
      c.blocked.add(dx + "," + dz);
      self.chests.set(k, { x, y: y0 + 1, z, mimic: Math.random() < self.mimicChance([x, 0, z], vault), opened: false, vault: !!vault });
      self.bind(k, (p) => self.openChest(p, k));
      return [x, y0 + 1, z, "Loot Chest"];
    };
    // quadrants still free after the closet takes one
    const free = shuffle(QUADS.filter((q) => !c.closet || q[0] !== c.closet[0] || q[1] !== c.closet[1]));

    if (c.closet) { // wooden booth against the wall: open front, crouch in the middle to hide
      const [sx, sz] = c.closet;
      for (const n of [2, 4]) yield* column(sx * 4, sz * n, "Pine Wood Planks", 3);
      yield [cx + sx * 4, y0 + 3, cz + sz * 3, "Pine Wood Planks"];
      if (c.type !== "flooded") yield [cx + sx * 4, y0, cz + sz * 3, "Black Wool"];
      c.blocked.add(sx * 4 + "," + sz * 3);
      this.spots.add((cx + sx * 4) + "," + (cz + sz * 3));
    }

    if (c.type === "hall" || c.type === "flicker") {
      for (const [sx, sz] of free) {
        if (Math.random() < 0.55) for (let dx = 2; dx <= 3; dx++) for (let dz = 2; dz <= 3; dz++) yield* column(sx * dx, sz * dz, "Yellow Wool", H);
        if (Math.random() < (c.type === "flicker" ? 0.35 : 0.2)) yield chestAt(sx * 4, sz * 4);
      }
    } else if (c.type === "office") {
      const [a, b, d] = free;
      for (const dx of [2, 3]) yield* column(a[0] * dx, a[1] * 2, "Maple Wood Planks");
      for (const dz of [2, 3]) yield* column(b[0] * 4, b[1] * dz, "Bookshelf", 2);
      for (const dx of [2, 3]) yield* column(d[0] * dx, d[1] * 3, "Maple Wood Planks");
      if (Math.random() < 0.8) yield chestAt(a[0] * 4, a[1] * 4);
      if (Math.random() < 0.35) yield [cx + b[0] * 4, y0 + 3, cz + b[1] * 4, "Cobweb"];
    } else if (c.type === "flooded") {
      // solid corners squeeze the room into a waist-deep, cross-shaped hallway
      for (const [sx, sz] of free.slice(1)) for (let dx = 2; dx <= 4; dx++) for (let dz = 2; dz <= 4; dz++) yield* column(sx * dx, sz * dz, "Gray Concrete", H);
      const [sx, sz] = free[0]; // a server rack in the one open corner
      yield* column(sx * 3, sz * 3, "Black Concrete", 2);
      yield [cx + sx * 3, y0 + 3, cz + sz * 3, "Red Concrete"];
    } else if (c.type === "shaft") {
      // low ceiling, pipe columns, one lamp set into it
      const lampHere = Math.random() < 0.5;
      for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) {
        const lamp = lampHere && dx === 0 && dz === 0;
        if (lamp) this.lamps.push([cx, y0 + H, cz]);
        yield [cx + dx, y0 + H, cz + dz, lamp ? "Dim Lamp On" : "Gray Concrete"];
      }
      for (const [sx, sz] of free) {
        yield* column(sx * 2, sz * 2, "Block of Iron", H - 1);
        if (Math.random() < 0.5) yield* column(sx * 4, sz * 2, "Block of Iron", H - 1);
        if (Math.random() < 0.3) yield [cx + sx * 4, y0 + H - 1, cz + sz * 4, "Cobweb"];
      }
      if (Math.random() < 0.3) yield chestAt(free[0][0] * 4, free[0][1] * 4);
    } else if (c.type === "highloot") {
      const [a, b, d] = free;
      yield chestAt(a[0] * 4, a[1] * 4);
      yield chestAt(b[0] * 4, b[1] * 4);
      for (const [dx, dz, h] of [[2, 2, 2], [3, 2, 1], [2, 3, 1]]) yield* column(d[0] * dx, d[1] * dz, "Crate", h);
      for (const [sx, sz] of [a, b]) yield* column(sx * 2, sz * 2, "Crate", 1);
    } else if (c.type === "vault") {
      for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
        const edge = Math.abs(dx) === 2 || Math.abs(dz) === 2;
        if (!edge) { yield [cx + dx, y0, cz + dz, "Block of Gold"]; continue; }
        if (dx === 0 && dz === 2) continue; // lock panel below
        yield* column(dx, dz, "Block of Iron", H);
      }
      this.vaultDoor = [[cx, y0 + 1, cz + 2], [cx, y0 + 2, cz + 2]];
      yield [cx, y0 + 1, cz + 2, "Red Concrete"]; yield [cx, y0 + 2, cz + 2, "Red Concrete"];
      yield [cx, y0 + 3, cz + 2, "Block of Iron"]; yield [cx, y0 + 4, cz + 2, "Block of Iron"];
      for (const dx of [-1, 0, 1]) yield chestAt(dx, -1, true);
      for (const y of [1, 2]) this.bind(key(cx, y0 + y, cz + 2), (p) => this.tryVault(p));
    } else if (c.type === "start") {
      yield [cx, y0 + 1, cz, "Block of Diamond"]; yield [cx, y0 + 2, cz, "Block of Diamond"];
      for (const y of [1, 2]) this.bind(key(cx, y0 + y, cz), (p) => this.ctx.round.extract(p));
    }
  }

  /** Mimics follow the day table and never sit inside the safe zone. */
  mimicChance(pos, vault) {
    if (this.ctx.horrors.inSafe(pos)) return 0;
    const day = CFG.DAYS[Math.min(this.ctx.economy.day, CFG.DAYS.length) - 1];
    return vault && day.mimic ? Math.max(day.mimic, CFG.MIMIC_CHANCE_VAULT) : day.mimic;
  }

  /** True when a position is inside a closet hiding cell. */
  spotAt(pos) {
    const y0 = this.F.oy;
    return this.ready && pos[1] > y0 - 0.5 && pos[1] < y0 + 2.5 && this.spots.has(Math.floor(pos[0]) + "," + Math.floor(pos[2]));
  }

  // ---------- lights ----------
  /** Blink a set of lamps off and back on, through the build queue. */
  blink(lamps, ticks = 0) {
    const fresh = lamps.filter((l) => !this.litBusy.has(l));
    if (!fresh.length) return;
    const build = this.build;
    for (const l of fresh) this.litBusy.add(l);
    this.ctx.queue.setMany(fresh.map(([x, y, z]) => [x, y, z, "Dim Lamp Off"]));
    this.ctx.sched.after(ticks || rint(3, 14), () => {
      if (build !== this.build) return;
      this.ctx.queue.setMany(fresh.map(([x, y, z]) => [x, y, z, "Dim Lamp On"]));
      for (const l of fresh) this.litBusy.delete(l);
    });
  }
  flickerNear(pos, r, hold = 0) {
    if (!this.ready || this.ctx.queue.jobs.length > 6) return;
    const near = this.lamps.filter((l) => Math.hypot(l[0] - pos[0], l[2] - pos[2]) <= r && Math.random() < 0.6);
    this.blink(near, hold);
  }

  // ---------- lifecycle ----------
  resetLights() {
    this.build++;
    this.flicker = [];
    this.lamps = [];
    this.litBusy.clear();
  }

  generate() {
    this.ready = false;
    this.generating = true;
    this.chests.clear();
    this.resetLights();
    this.spots = new Set();
    this.vaultDoor = null;
    this.keycards = 0;
    this.placed = new PackedRecord();
    this.makeLayout();
    const job = new GenJob(this.blocks(), {
      record: this.placed, label: "facility",
      onDone: () => this.finishBuild(),
    });
    this.ctx.queue.push(job);
  }

  finishBuild() {
    this.generating = false;
    // labels (mesh nametags)
    this.labels.push(createLabel([this.cx(0) + 0.5, this.F.oy + 4.2, this.cz(0) + 0.5], "EXTRACT \u2014 right-click the elevator", [80, 255, 160]));
    if (this.vaultDoor) this.labels.push(createLabel([this.vaultDoor[0][0] + 0.5, this.F.oy + 3.6, this.vaultDoor[0][2] + 0.5], "LOCKED VAULT (needs keycard)", [255, 60, 60]));
    this.ready = true;
    this.planLoot();
  }

  cleanup() {
    this.ready = false;
    this.resetLights();
    this.spots = new Set();
    const rec = this.placed;
    this.placed = new PackedRecord();
    for (const l of this.labels) deleteMesh(l);
    this.labels = [];
    for (const k of Array.from(this.ikeys)) this.unbind(k);
    this.chests.clear();
    this.spawnQueue = [];
    if (rec.length) this.ctx.queue.push(new GenJob(rec.drainToAir(), { label: "cleanup" }));
  }

  // ---------- loot ----------
  planLoot() {
    const players = this.ctx.activeCount();
    const total = clamp(Math.round(CFG.LOOT_BASE + players * CFG.LOOT_PER_PLAYER), CFG.LOOT_BASE, CFG.LOOT_MAX);
    const rooms = this.cells.filter((c) => c.type !== "start" && c.type !== "vault");
    const bag = [];
    for (const r of rooms) for (let k = 0; k < Math.round((CFG.ROOM_LOOT[r.type] || 1) * 2); k++) bag.push(r);
    const y0 = this.F.oy;
    for (let n = 0; n < total; n++) {
      const room = pick(bag);
      const rareOdds = CFG.ROOM_RARE[room.type] ?? 0.28;
      const tier = Math.random() < rareOdds ? "rare" : "common";
      this.spawnQueue.push(() => this.dropIn(room, tier));
    }
    for (let n = 0; n < 2; n++) this.spawnQueue.push(() => this.dropIn(this.vaultCell, "vault", true)); // artifacts inside the vault
    const kroom = pick(rooms.filter((r) => r.type === "office").concat(rooms));
    this.spawnQueue.push(() => { const p = this.floorPoint(kroom); this.ctx.loot.spawn(p[0], p[1], p[2], "Compass", keycardAttrs()); this.keycards++; });
  }

  floorPoint(room, inVault = false) {
    const y = this.F.oy + (room.type === "flooded" ? 0.5 : 1.25);
    const cx = this.cx(room.i) + 0.5, cz = this.cz(room.j) + 0.5;
    if (inVault) return [cx + rint(-1, 1) * 0.5, y, cz + rint(0, 1) * 0.5];
    for (let t = 0; t < 20; t++) {
      const dx = rint(-4, 4), dz = rint(-4, 4);
      if (room.blocked && room.blocked.has(dx + "," + dz)) continue;
      return [cx + dx, y, cz + dz];
    }
    return [cx, y, cz];
  }
  dropIn(room, tier, inVault = false) {
    const p = this.floorPoint(room, inVault);
    const s = rollScrap(tier);
    this.ctx.loot.spawn(p[0], p[1], p[2], s.item, s.attrs);
  }

  // ---------- interactions ----------
  openChest(p, k) {
    const ch = this.chests.get(k);
    if (!ch || ch.opened) return;
    ch.opened = true;
    this.ctx.queue.setMany([[ch.x, ch.y, ch.z, "Air"]]);
    this.unbind(k);
    if (!ch.mimic && Math.random() < CFG.SCARE.CHEST_CHANCE) this.ctx.scares.fire(p);
    if (ch.mimic) return this.ctx.horrors.triggerMimic([ch.x + 0.5, ch.y, ch.z + 0.5], p);
    const s = rollScrap(ch.vault ? "vault" : "rare");
    this.ctx.loot.spawn(ch.x + 0.5, ch.y + 0.5, ch.z + 0.5, s.item, s.attrs);
    this.ctx.msg(p.id, "The chest holds something heavy.", "#ddddaa");
    safe(() => api.playSound(p.id, "wood1", 0.8, 0.8));
  }
  tryVault(p) {
    if (!this.vaultDoor) return;
    const keys = scanInventory(p.id).filter((i) => i.kind === "key");
    if (!keys.length) return this.ctx.msg(p.id, "The vault is locked. Find the " + CFG.KEYCARD_NAME + " somewhere in the facility.", "#ff8888");
    clearSlot(p.id, keys[0].slot);
    this.ctx.queue.setMany(this.vaultDoor.map(([x, y, z]) => [x, y, z, "Air"]));
    for (const [x, y, z] of this.vaultDoor) this.unbind(key(x, y, z));
    this.ctx.broadcast("A vault has been unlocked by " + p.name + "!", "#ffd700");
    safe(() => api.playSound(p.id, "metalDoorKnock", 1, 0.7));
  }

  // ---------- per-tick ----------
  tick(n) {
    // metered loot/mob spawning (not setBlock, but still spread over ticks)
    for (let k = 0; k < CFG.LOOT_SPAWNS_PER_TICK && this.spawnQueue.length; k++) safe(this.spawnQueue.shift());
    // flicker-room lights
    if (this.ready && n % 20 === 0 && this.ctx.round.state === "active" && this.ctx.queue.jobs.length < 6) {
      for (const r of this.flicker) if (Math.random() < 0.3) this.blink(r.lamps);
    }
  }
  randomCell(minFromStart = 2) {
    const pool = this.cells.filter((c) => c.i + c.j >= minFromStart && c.type !== "start" && c.type !== "vault");
    return pick(pool.length ? pool : this.cells);
  }
}
