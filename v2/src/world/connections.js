/**
 * How a world's towns come to be joined, over its history.
 *
 * The network grows with the towns, a step every twenty years or so: a new town is joined to its nearest neighbour by land,
 * separate networks on one landmass reach each other, a direct road is built where traffic is heavy and the way round is long,
 * and ports trade by sea. What a town can reach in turn shapes it: well-joined towns hold more people, and daughter towns
 * prefer to stand by a road. Every link records the year it was built.
 */
import { repairYears } from './events.js';
import { pace, daysFactor } from '../ways/standards.js';
import { clamp } from '../kernel/math.js';
import { MinHeap } from '../kernel/heap.js';
import { effortBetween } from './advantage.js';

/**
 * The cheapest way over a graph of links between towns from one of them to all others.
 * @param {{to:number, link:object, cost:number}[][]} next the links leaving each town
 * @returns {{dist: Float64Array, via: {from:number, link:object}[]}} the cost to each, and the link by which it is reached
 */
export function cheapest(next, start) {
  const dist = new Float64Array(next.length).fill(Infinity), via = new Array(next.length), heap = new MinHeap(64);
  dist[start] = 0; heap.push(0, start);
  while (heap.length) {
    const u = heap.pop();
    if (heap.lastKey > dist[u]) continue;
    for (const { to, link, cost } of next[u]) {
      const d = dist[u] + cost;
      if (d < dist[to]) { dist[to] = d; via[to] = { from: u, link }; heap.push(d, to); }
    }
  }
  return { dist, via };
}

/** A link longer than this, as the crow flies, is left to sea and air. */
const MAX_LAND_KM = 1700;
/** A direct road is worth building only if it cuts the journey by this factor. */
const WORTH = 1.6;
/** How far ships of each age trade, km, by tech level 0 to 4. */
const SEA_RANGE = [500, 1500, 4000, 9000, 20000];
/** The effort of a kilometre over each class of way, relative to a track: how long it takes in this age against a track. */
const easeAt = (tech) => ['track', 'track', 'road', 'railway', 'maglev'].map((mode) => (daysFactor(mode, tech) / pace(mode, tech)) / (daysFactor('track', tech) / pace('track', tech)));
/** A kilometre by sea costs this share of a kilometre by track. */
const SEA_EASE = 0.3;
/** The distance, in effort km, over which trade with a place halves and halves again, on foot; faster travel carries it farther. */
const REACH = 200;
const reachAt = (tech) => REACH * Math.sqrt((pace('track', tech) / daysFactor('track', tech)) / (pace('track', 1) / daysFactor('track', 1)));

export class Connections {
  /**
   * @param {object} W world with land, water and rivers
   * @param {object} P parameters
   */
  constructor(W, P) {
    this.W = W; this.P = P; this.g = W.grid;
    const land = (c) => !(P.hasOceans && W.elev[c] <= 0);
    this.mass = this.g.components(land).label;
    /** @type {{a:number, b:number, mode:'road'|'sea', built:number, cls:number, km:number, effort:number, traffic:number}[]} */
    this.links = [];
    this.keys = new Set();
    this.efforts = new Map();
    this.access = new Map();
    this.cities = [];
    this.lost = new Map(); // town → the share of its reach that damage has taken until the next look
  }

  #key(a, b, mode) { return `${mode[0]}${Math.min(a, b)}:${Math.max(a, b)}`; }

  has(a, b, mode = 'road') { return this.keys.has(this.#key(a, b, mode)); }

  /** The effort of building and walking the way overland between two towns. */
  effort(a, b) {
    const key = a.id < b.id ? a.id * 65536 + b.id : b.id * 65536 + a.id;
    let e = this.efforts.get(key);
    if (e === undefined) this.efforts.set(key, (e = Math.max(1, effortBetween(this.W, a.cell, b.cell, false))));
    return e;
  }

  #link(a, b, mode, year) {
    const key = this.#key(a.id, b.id, mode);
    if (this.keys.has(key)) return null;
    this.keys.add(key);
    const km = this.g.gc(a.cell, b.cell);
    const link = { a: a.id, b: b.id, mode, built: Math.round(Math.max(year, a.founded, b.founded)), cls: 1, km, effort: mode === 'sea' ? km * SEA_EASE : this.effort(a, b), traffic: 0 };
    this.links.push(link);
    return link;
  }

  /** Forget every way to a place that is abandoned. */
  prune(alive) {
    const live = new Set(alive.map((c) => c.id));
    this.links = this.links.filter((l) => live.has(l.a) && live.has(l.b));
    this.keys = new Set(this.links.map((l) => this.#key(l.a, l.b, l.mode)));
  }

  /** Neighbour lists over the ways built so far: town index → [{to, link, cost}]. */
  #graph(towns) {
    const ease = easeAt(this.tech ?? 0);
    const at = new Map(towns.map((c, i) => [c.id, i])), next = towns.map(() => []);
    for (const link of this.links) {
      const i = at.get(link.a), j = at.get(link.b);
      if (i === undefined || j === undefined) continue;
      const cost = link.effort * (link.mode === 'sea' ? 1 : ease[link.cls]);
      next[i].push({ to: j, link, cost }); next[j].push({ to: i, link, cost });
    }
    return next;
  }

  /** Which towns are joined by land to which: a label for each. */
  #joined(towns) {
    const parent = towns.map((_, i) => i), at = new Map(towns.map((c, i) => [c.id, i]));
    const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
    for (const l of this.links) {
      const i = at.get(l.a), j = at.get(l.b);
      if (l.mode === 'road' && i !== undefined && j !== undefined) parent[find(i)] = find(j);
    }
    return towns.map((_, i) => find(i));
  }

  /**
   * Build what this age builds, and work out afresh what each town can reach.
   * @param {number} year
   * @param {object[]} towns the towns standing now
   * @param {number} tech tech level now
   * @param {(text: string, town: object) => void} [note] told of the works worth recording
   */
  update(year, towns, tech, note) {
    this.cities = towns; this.tech = tech;
    const mass = (c) => this.mass[c.cell];
    const degree = new Map();
    for (const l of this.links) if (l.mode === 'road') { degree.set(l.a, (degree.get(l.a) ?? 0) + 1); degree.set(l.b, (degree.get(l.b) ?? 0) + 1); }
    const count = (l) => { degree.set(l.a, (degree.get(l.a) ?? 0) + 1); degree.set(l.b, (degree.get(l.b) ?? 0) + 1); };

    // a town with no road is joined to the nearest on its landmass, older towns first
    for (const town of towns.slice().sort((a, b) => a.founded - b.founded)) {
      if (degree.get(town.id)) continue;
      let best = null, bd = Infinity;
      for (const other of towns) {
        if (other === town || mass(other) !== mass(town) || this.g.gc(town.cell, other.cell) > MAX_LAND_KM) continue;
        // a town already on the network is the better end to reach for
        const d = this.effort(town, other) * (degree.get(other.id) ? 1 : 1.3);
        if (d < bd) { bd = d; best = other; }
      }
      if (best) { const l = this.#link(town, best, 'road', year); if (l) count(l); }
    }

    // networks on one landmass reach each other: the cheapest gap on each is closed
    const label = this.#joined(towns), gaps = new Map();
    for (let i = 0; i < towns.length; i++) {
      for (let j = i + 1; j < towns.length; j++) {
        if (label[i] === label[j] || mass(towns[i]) !== mass(towns[j]) || this.g.gc(towns[i].cell, towns[j].cell) > MAX_LAND_KM) continue;
        const d = this.effort(towns[i], towns[j]), m = mass(towns[i]), g = gaps.get(m);
        if (!g || d < g.d) gaps.set(m, { a: towns[i], b: towns[j], d });
      }
    }
    for (const { a, b } of gaps.values()) {
      const l = this.#link(a, b, 'road', year);
      if (l) { count(l); note?.(`A road now joins ${a.name} and ${b.name}, linking two parts of the country.`, a.total > b.total ? a : b); }
    }

    // ports trade by sea with their nearest neighbour and with the greatest port in reach. Ships go where trade is now, so
    // the routes are chosen afresh each age; one that carries on keeps the year it opened
    const ports = towns.filter((c) => c.coastal), range = SEA_RANGE[clamp(Math.floor(tech), 0, 4)];
    if (this.P.hasOceans) {
      const opened = new Map(this.links.filter((l) => l.mode === 'sea').map((l) => [this.#key(l.a, l.b, 'sea'), l.built]));
      this.links = this.links.filter((l) => l.mode !== 'sea');
      for (const key of opened.keys()) this.keys.delete(key);
      for (const port of ports) {
        let near = null, great = null, nd = Infinity, gp = 0;
        for (const other of ports) {
          const d = other === port ? Infinity : this.g.gc(port.cell, other.cell);
          if (d > range) continue;
          if (d < nd) { nd = d; near = other; }
          if (other.total > gp) { gp = other.total; great = other; }
        }
        for (const other of [near, great]) {
          if (!other) continue;
          const link = this.#link(port, other, 'sea', year);
          if (link) link.built = opened.get(this.#key(port.id, other.id, 'sea')) ?? link.built;
        }
      }
    }

    this.#assess(towns, tech);

    // a direct road where the demand is heavy and the way round is dear
    const next = this.#graph(towns), wanted = [];
    for (let i = 0; i < towns.length; i++) {
      for (let j = i + 1; j < towns.length; j++) {
        const a = towns[i], b = towns[j];
        if (mass(a) !== mass(b) || this.has(a.id, b.id) || (degree.get(a.id) ?? 0) >= 4 || (degree.get(b.id) ?? 0) >= 4) continue;
        const km = this.g.gc(a.cell, b.cell);
        if (km > 900) continue;
        wanted.push({ a, b, i, j, demand: (a.total * b.total) / (km * km + 2500) });
      }
    }
    wanted.sort((x, y) => y.demand - x.demand);
    const carried = this.links.filter((l) => l.mode === 'road').map((l) => l.traffic).sort((a, b) => a - b), usual = carried[carried.length >> 1] ?? 0;
    let budget = Math.ceil(towns.length / 25), looked = 0;
    for (const w of wanted) {
      if (budget <= 0 || looked++ > 60 || w.demand < usual * 0.5) break;
      const around = cheapest(next, w.i).dist[w.j];
      if (around < this.effort(w.a, w.b) * WORTH) continue;
      const l = this.#link(w.a, w.b, 'road', year);
      if (l) { count(l); budget--; note?.(`A direct road is opened between ${w.a.name} and ${w.b.name}.`, w.a.total > w.b.total ? w.a : w.b); }
    }
    this.#assess(towns, tech);
  }

  /** Traffic on every way, its class by that traffic, and every town's reach of other people. */
  #assess(towns, tech) {
    const next = this.#graph(towns), raw = [], halves = reachAt(tech);
    for (const l of this.links) l.traffic = 0;
    for (let i = 0; i < towns.length; i++) {
      const { dist, via } = cheapest(next, i);
      let reach = 0;
      for (let j = 0; j < towns.length; j++) {
        if (j === i || !Number.isFinite(dist[j])) continue;
        const pull = towns[j].total / (1 + dist[j] / halves) ** 2;
        reach += pull;
        if (j > i) for (let x = j; via[x]; x = via[x].from) via[x].link.traffic += towns[i].total * pull;
      }
      raw.push(reach);
    }
    const sorted = raw.slice().sort((a, b) => a - b), median = sorted[sorted.length >> 1] || 1;
    this.access.clear();
    towns.forEach((c, i) => this.access.set(c.id, raw[i] / median));
    // classes by traffic, bounded by what the age can build; a way once built better stays so
    const load = this.links.filter((l) => l.mode === 'road').map((l) => l.traffic).sort((a, b) => a - b), q = (f) => load[Math.floor(load.length * f)] ?? 0;
    for (const l of this.links) {
      if (l.mode !== 'road') continue;
      let cls = 1;
      if (tech >= 1 && l.traffic >= q(0.3)) cls = 2;
      if (tech >= 2 && l.traffic >= q(0.75)) cls = 3;
      if (tech >= 4 && l.traffic >= q(0.92)) cls = 4;
      l.cls = Math.max(l.cls, cls);
    }
  }

  /** How many people a town can hold for its place in the network, as a factor on what its land allows. */
  factor(id) {
    const a = this.access.get(id);
    return (a === undefined ? 1 : clamp(0.55 + 0.45 * Math.sqrt(a), 0.65, 1.6)) * (1 - (this.lost.get(id) ?? 0));
  }

  /**
   * War or disaster has struck a town: its ways are broken until repaired, and for as much of the coming `years` as that
   * takes it can hold fewer people. A town with no road has none to lose.
   */
  disrupt(id, severity, tech, years) {
    if (!this.links.some((l) => l.mode === 'road' && (l.a === id || l.b === id))) return;
    const share = Math.min(1, repairYears(tech, severity) / years);
    this.lost.set(id, Math.min(0.4, (this.lost.get(id) ?? 0) + 0.3 * severity * share));
  }

  /** What was broken has now been counted. */
  repaired() { this.lost.clear(); }

  /** How close a cell is to a road already built, 1 on it to 0 at 120 km or more. */
  roadside(cell, towns) {
    const g = this.g, x = g.x[cell], y = g.y[cell], z = g.z[cell], at = new Map(towns.map((c) => [c.id, c.cell]));
    let best = Infinity;
    for (const l of this.links) {
      if (l.mode !== 'road') continue;
      const a = at.get(l.a), b = at.get(l.b);
      if (a === undefined || b === undefined) continue;
      const dx = g.x[b] - g.x[a], dy = g.y[b] - g.y[a], dz = g.z[b] - g.z[a];
      const t = clamp(((x - g.x[a]) * dx + (y - g.y[a]) * dy + (z - g.z[a]) * dz) / (dx * dx + dy * dy + dz * dz || 1), 0, 1);
      best = Math.min(best, Math.hypot(x - g.x[a] - dx * t, y - g.y[a] - dy * t, z - g.z[a] - dz * t));
    }
    return clamp(1 - (best * g.R) / 120, 0, 1);
  }
}
