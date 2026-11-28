/**
 * Ground workers shared by every view: they paint bands of rows and find what stands on hexes. Each holds the part of
 * the world the ground is made from; work not yet started is dropped when the view that wanted it moves on.
 */

/** The fields of a world the surface and its painter read. Nothing else is copied to the workers. */
const FIELDS = ['params', 'elev', 'filled', 'flowTo', 'lake', 'lakeDepth', 'crust', 'discharge', 'runoff', 'riverOrder', 'riverThreshold', 'volc', 'windU', 'windV', 'biome', 'precipAnn', 'slope', 'tempAnn', 'seaIce', 'ice', 'pop', 'npp', 'landUse'];

/** What a worker needs of a world, as plain data. */
export function groundWorld(W) {
  const out = { grid: W.grid.share(), network: { rivers: [], roads: W.network?.roads ?? [], roadNodes: W.network?.roadNodes ?? [] } };
  for (const k of FIELDS) if (W[k] !== undefined) out[k] = W[k];
  return out;
}

class Pool {
  constructor(size) {
    this.workers = [];
    this.queue = [];
    this.jobs = new Map(); // ticket → {reply, left, done}
    this.ticket = 0;
    this.broken = false;
    for (let i = 0; i < size; i++) {
      const w = new Worker(new URL('./ground-worker.js', import.meta.url), { type: 'module' });
      const slot = { w, busy: false, world: null, bases: new Set(), cleared: -1 };
      w.onmessage = (e) => this.#answer(slot, e.data);
      w.onerror = (e) => this.#fail(e.message);
      this.workers.push(slot);
    }
  }

  /** A worker that cannot run ends the pool: the page does the work itself from then on. */
  #fail(why) {
    if (this.broken) return;
    console.warn('worldmaker: no ground workers', why ?? '');
    this.broken = true;
    for (const { w } of this.workers) w.terminate();
    for (const job of this.jobs.values()) job.done(false);
    this.jobs.clear(); this.queue = [];
  }

  #answer(slot, m) {
    slot.busy = false;
    if (m.error) { this.#fail(m.error); return; }
    const job = this.jobs.get(m.ticket);
    if (job) {
      job.reply(m);
      if (--job.left === 0) { this.jobs.delete(m.ticket); job.done(true); }
    }
    this.#feed();
  }

  #feed() {
    for (const slot of this.workers) {
      if (slot.busy || !this.queue.length) continue;
      const { world, base, cleared, message } = this.queue.shift();
      try {
        if (slot.world !== world) {
          slot.w.postMessage({ type: 'world', world: groundWorld(world) });
          slot.world = world; slot.bases.clear(); slot.cleared = -1;
        }
        if (base && !slot.bases.has(base.key)) { slot.w.postMessage({ type: 'base', key: base.key, colors: base.colors }); slot.bases.add(base.key); }
        // the towns' ground is sent once, and again only when it changes
        if (cleared && slot.cleared !== cleared.version) { slot.w.postMessage({ type: 'cleared', towns: cleared.towns }); slot.cleared = cleared.version; }
        slot.busy = true;
        slot.w.postMessage(message);
      } catch (e) { // a world that cannot be copied
        this.#fail(e);
        return;
      }
    }
  }

  /**
   * Queue messages about one world; `reply` hears each answer.
   * @returns {{cancel: () => void, finished: Promise<boolean>}} `finished` is false if cancelled or the workers failed
   */
  #submit(world, messages, reply, base = null, cleared = null) {
    const ticket = ++this.ticket;
    let done;
    const finished = new Promise((resolve) => { done = resolve; });
    if (messages.length) this.jobs.set(ticket, { reply, left: messages.length, done });
    else done(true);
    for (const message of messages) this.queue.push({ world, base, cleared, message: { ...message, ticket } });
    this.#feed();
    const cancel = () => {
      const job = this.jobs.get(ticket);
      if (!job) return;
      this.jobs.delete(ticket);
      this.queue = this.queue.filter((t) => t.message.ticket !== ticket);
      job.done(false);
    };
    return { cancel, finished };
  }

  /**
   * Paint one pass of a view.
   * @param {object} W the world
   * @param {object} job see ground-paint.js
   * @param {{key:string, colors:Uint8ClampedArray}} base
   * @param {(band: {y0:number, px, z, water}) => void} onBand
   */
  paint(W, job, base, onBand) {
    const rows = Math.max(6, Math.ceil(job.h / (this.workers.length * 4))), messages = [], { cleared, ...rest } = job;
    for (let y0 = 0; y0 < job.h; y0 += rows) messages.push({ type: 'rows', job: rest, base: base.key, y0, y1: Math.min(job.h, y0 + rows) });
    return this.#submit(W, messages, onBand, base, cleared);
  }

  /**
   * Find what stands on hexes of the object level, towns aside.
   * @param {Int32Array} hexes face, i and j of each hex
   * @param {(found: object[], part: number) => void} onPart hears the parts in any order; they are numbered from 0
   */
  find(W, level, hexes, onPart) {
    const per = Math.max(256, Math.ceil(hexes.length / 3 / (this.workers.length * 4))) * 3, messages = [];
    for (let a = 0; a < hexes.length; a += per) messages.push({ type: 'objects', level, part: messages.length, hexes: hexes.slice(a, a + per) });
    return this.#submit(W, messages, (m) => onPart(m.found, m.part));
  }
}

let pool;
/** The shared pool, or null where there are no workers to be had. */
export function groundPool() {
  if (pool === undefined) {
    pool = null;
    const cores = globalThis.navigator?.hardwareConcurrency ?? 1;
    if (typeof Worker !== 'undefined' && cores > 1) {
      try { pool = new Pool(Math.min(4, cores - 1)); } catch (e) { console.warn('worldmaker: no ground workers', e); }
    }
  }
  return pool?.broken ? null : pool;
}
