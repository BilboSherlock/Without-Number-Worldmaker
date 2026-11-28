/**
 * What each town can hold (docs/settlements.md): the farmland of the land blocks within its reach, shared with every other
 * town that reaches them by nearness and size, plus its share of the work that is not farming. A town always shares in its
 * own ground, so a neighbour can take part of its country but never all of it.
 */
import { HexSphereGrid } from '../kernel/hexgrid.js';
import { MinHeap } from '../kernel/heap.js';
import { clamp } from '../kernel/math.js';

/** How far over the ground farm country serves a town, km (the distance at which its pull falls to about a third). */
const REACH = [35, 55, 90, 180, 300];
/** The share of a people that does not farm, by tech level. */
const OFF_THE_LAND = [0.08, 0.12, 0.22, 0.5, 0.65];
const at = (table, tech) => { const i = Math.floor(clamp(tech, 0, 4)), f = clamp(tech, 0, 4) - i; return table[i] + (table[Math.min(4, i + 1)] - table[i]) * f; };
export const offTheLand = (tech) => at(OFF_THE_LAND, tech);

export class Catchments {
  /** @param {object} W world with habitability @param {object} P parameters */
  constructor(W, P) {
    const g = W.grid;
    this.blocks = new HexSphereGrid(Math.min(7, g.level), g.R);
    const B = this.blocks, n = B.N;
    /** Habitable land of each block, km² weighted by habitability. */
    this.land = new Float64Array(n);
    this.dry = new Float32Array(n);
    const slope = new Float32Array(n), count = new Float32Array(n);
    for (let c = 0; c < g.N; c++) {
      const b = B.cellAt(g.x[c], g.y[c], g.z[c]);
      this.land[b] += W.habitability[c] * g.area[c];
      count[b]++;
      if (!(P.hasOceans && W.elev[c] <= 0)) { this.dry[b]++; slope[b] += W.slope[c]; }
    }
    /** What a km across a block costs a cart: slope tells, water stops. */
    this.cost = new Float32Array(n);
    for (let b = 0; b < n; b++) {
      const share = count[b] ? this.dry[b] / count[b] : 0;
      this.cost[b] = share < 0.2 ? Infinity : 1 + 14 * Math.min(0.2, this.dry[b] ? slope[b] / this.dry[b] : 0) + (1 - share);
    }
    this.reached = new Map(); // town → {b: Int32Array, d: Float32Array} blocks within reach and their effort in km
    this.pull = new Float64Array(n);
    this.g = g;
  }

  /** The blocks a town can draw on, with the effort of reaching each: found once, when it is founded. */
  #reach(town) {
    let found = this.reached.get(town.id);
    if (found) return found;
    const B = this.blocks, g = this.g, start = B.cellAt(g.x[town.cell], g.y[town.cell], g.z[town.cell]), limit = REACH[4] * 3;
    const best = new Map([[start, 0]]), heap = new MinHeap(256), b = [], d = [];
    heap.push(0, start);
    while (heap.length) {
      const u = heap.pop(), du = heap.lastKey;
      if (du > best.get(u)) continue;
      b.push(u); d.push(du);
      for (let k = 0; k < 6; k++) {
        const j = B.nbr[u * 6 + k];
        if (j < 0 || !Number.isFinite(this.cost[j])) continue;
        const next = du + B.nd[u * 6 + k] * this.cost[j];
        if (next <= limit && next < (best.get(j) ?? Infinity)) { best.set(j, next); heap.push(next, j); }
      }
    }
    found = { b: Int32Array.from(b), d: Float32Array.from(d) };
    this.reached.set(town.id, found);
    return found;
  }

  forget(town) { this.reached.delete(town.id); }

  /**
   * The farmland each town draws on, in habitable km².
   * @param {object[]} towns those standing
   * @param {number} tech
   * @returns {Float64Array} by position in `towns`
   */
  shares(towns, tech) {
    const reach = at(REACH, tech), pull = this.pull, out = new Float64Array(towns.length);
    const weights = towns.map((t) => {
      const { b, d } = this.#reach(t), size = Math.sqrt(Math.max(100, t.total)), w = new Float64Array(b.length);
      for (let k = 0; k < b.length; k++) {
        if (d[k] > reach * 3) continue;
        w[k] = size * Math.exp(-d[k] / reach);
        pull[b[k]] += w[k];
      }
      return w;
    });
    for (let i = 0; i < towns.length; i++) {
      const { b } = this.#reach(towns[i]), w = weights[i];
      let sum = 0;
      for (let k = 0; k < b.length; k++) if (w[k] > 0) sum += this.land[b[k]] * (w[k] / pull[b[k]]);
      out[i] = sum;
    }
    for (const t of towns) for (const k of this.#reach(t).b) pull[k] = 0;
    return out;
  }
}

/**
 * What a town offers those who do not farm, relative to an ordinary market town of its size.
 * @param {object} town
 * @param {{capital:boolean, starport:boolean, coastal:boolean, roads:number, river:boolean, ore:number}} has
 */
export function offer(town, has) {
  return 1 + (has.capital ? 1 : 0) + (has.starport ? 1.5 : 0) + (has.coastal ? 0.9 : 0) + clamp(has.roads - 2, 0, 3) * 0.45 + (has.river ? 0.4 : 0) + Math.min(1, has.ore) * 0.7;
}
