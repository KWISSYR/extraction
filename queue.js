// queue.js - FIFO build queue. EVERY api.setBlock in the game goes through here,
// capped per tick so the QuickJS sandbox never hits instruction limits.
import { safe } from "./util.js";

/**
 * Compact record of placed block coordinates (x,y,z triples) for later cleanup.
 * Uses fixed Int32Array pages (4 bytes/value, no array doubling) instead of a plain JS array
 * of numbers, which is what ran the sandbox out of memory on large facility builds.
 */
const PAGE = 3 * 4096; // multiple of 3 so a triple never straddles two pages
export class PackedRecord {
  constructor() { this.pages = []; this.fill = 0; this.count = 0; }
  push(x, y, z) {
    let pg = this.pages[this.pages.length - 1];
    if (!pg || this.fill >= PAGE) { pg = new Int32Array(PAGE); this.pages.push(pg); this.fill = 0; }
    pg[this.fill++] = x; pg[this.fill++] = y; pg[this.fill++] = z;
    this.count++;
  }
  get length() { return this.count; }
  /** Yields [x,y,z,"Air"] for every recorded block, freeing each page as soon as it is consumed. */
  *drainToAir() {
    const last = this.pages.length - 1;
    for (let i = 0; i <= last; i++) {
      const pg = this.pages[i];
      const len = i === last ? this.fill : PAGE;
      for (let n = 0; n < len; n += 3) yield [pg[n], pg[n + 1], pg[n + 2], "Air"];
      this.pages[i] = null; // release memory progressively
    }
    this.pages = []; this.fill = 0; this.count = 0;
  }
}

/** A job pulls placements from a generator: yields [x, y, z, blockName]. */
export class GenJob {
  constructor(gen, opts = {}) {
    this.gen = gen;
    this.record = opts.record || null; // PackedRecord collecting x,y,z of placed blocks (for cleanup)
    this.onDone = opts.onDone || null;
    this.label = opts.label || "job";
    this.done = false;
    this.held = null;       // placement waiting on an unloaded chunk
    this.loaded = new Set(); // chunk keys known to be loaded
    this.lx = null; this.ly = null; this.lz = null; // last chunk checked (skips per-block string building)
    this.waitTicks = 0;
    this.total = 0;
  }
  /** Place up to `budget` blocks; return how many setBlock calls were made. */
  run(budget, queue) {
    let used = 0;
    while (used < budget) {
      let p = this.held;
      this.held = null;
      if (!p) {
        const n = this.gen.next();
        if (n.done) { this.done = true; break; }
        p = n.value;
      }
      const cx = p[0] >> 4, cy = p[1] >> 4, cz = p[2] >> 4;
      if (cx !== this.lx || cy !== this.ly || cz !== this.lz) {
        const key = cx + "," + cy + "," + cz;
        if (!this.loaded.has(key)) {
          // Wait briefly for the chunk to load (like the official examples); after ~3s place anyway
          // so a chunk that never reports "loaded" can't stall the build forever.
          if (safe(() => api.getBlock(p[0], p[1], p[2]), "Unloaded") === "Unloaded" && this.waitTicks < 60) {
            this.held = p;
            this.waitTicks++;
            break; // stall this job; the queue will rotate to the next one
          }
          this.loaded.add(key);
          this.waitTicks = 0;
        }
        this.lx = cx; this.ly = cy; this.lz = cz;
      }
      api.setBlock(p[0], p[1], p[2], p[3]);
      if (this.record && p[3] !== "Air") this.record.push(p[0], p[1], p[2]); // Air needs no cleanup
      used++;
      this.total++;
    }
    return used;
  }
}

export class BuildQueue {
  constructor(cap, loadHook) {
    this.cap = cap;
    this.jobs = [];
    this.loadHook = loadHook || null; // optional chunk force-loader
    this.placedThisTick = 0;
    this.maxObserved = 0;
  }
  /** Put a small job at the front of the queue. */
  now(job) { this.jobs.unshift(job); return job; }
  get busy() { return this.jobs.length > 0; }
  push(job) { this.jobs.push(job); return job; }
  /** Convenience: queue a short list of [x,y,z,block] placements. */
  setMany(list, onDone) {
    return this.push(new GenJob((function* () { for (const p of list) yield p; })(), { onDone, label: "list" }));
  }

  /** Called once per tick. Strict FIFO; a job stalled on an unloaded chunk rotates to the back. */
  step() {
    let budget = this.cap;
    let stalled = 0;
    this.placedThisTick = 0;
    while (budget > 0 && this.jobs.length) {
      const job = this.jobs[0];
      const used = job.run(budget, this);
      budget -= used;
      this.placedThisTick += used;
      if (job.done) {
        this.jobs.shift();
        if (job.onDone) safe(job.onDone);
        stalled = 0;
        continue;
      }
      if (used === 0) {
        this.jobs.push(this.jobs.shift());
        if (++stalled >= this.jobs.length) break; // everything is waiting on chunks
      } else {
        break; // budget exhausted mid-job
      }
    }
    if (this.placedThisTick > this.maxObserved) this.maxObserved = this.placedThisTick;
  }
}
