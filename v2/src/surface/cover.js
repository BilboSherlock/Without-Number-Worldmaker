/**
 * Land cover and surface objects on the unified hex grid, at any level.
 *
 * Every hex gets a class. What the ground itself decides (water, ice, bare cliffs) comes straight from the continuous
 * surface and is never overruled. The rest is solved by wave function collapse under two constraints: neighbouring hexes must
 * be ecologically compatible, and a hex leans toward what its coarser parent hex became, so a forest seen from far off is
 * still a forest close up.
 *
 * Solving is seamless and independent of the order of viewing: the lattice is cut into blocks of 16 whose rim hexes are a
 * pure function of position, and only the interiors (which never touch another block's interior) are solved.
 *
 * At the finest levels, trees, shrubs and boulders are placed at true size by a priority-based spacing constraint.
 */
import { addressOf, latticeVec, neighboursOf, tangentFrame, spacingKm, MAX_LEVEL } from '../kernel/hexgrid.js';
import { clamp } from '../kernel/math.js';
import { BIOMES, BIOME } from '../data/earth.js';
import { surfaceOf, WATER, flowing } from './field.js';
import { hashInt, unit } from '../network/geometry.js';
import { solve } from './wfc.js';
import { townAt, TOWN } from './towns.js';

export const COVER = [
  ['Deep water', '#123a66'], ['Shallow water', '#2f6f9f'], ['Beach and bank', '#d9cc9c'], ['Bare rock', '#7d756c'], ['Scree', '#968d80'], ['Snow', '#eef3f7'], ['Ice', '#d4e6f2'],
  ['Sand', '#d8bd7c'], ['Gravel plain', '#b3a283'], ['Dry scrub', '#a9a165'], ['Grassland', '#8aa650'], ['Shrubland', '#6f8f47'], ['Woodland', '#4f7d3a'], ['Forest', '#2f5f30'],
  ['Marsh', '#547360'], ['Tundra', '#9aa08a'], ['Cropland', '#c3ab55'], ['Pasture', '#9bb55f'], ['Built-up', '#a89c93'],
];
export const C = { DEEP: 0, SHALLOW: 1, BEACH: 2, ROCK: 3, SCREE: 4, SNOW: 5, ICE: 6, SAND: 7, GRAVEL: 8, SCRUB: 9, GRASS: 10, SHRUB: 11, WOOD: 12, FOREST: 13, MARSH: 14, TUNDRA: 15, CROP: 16, PASTURE: 17, URBAN: 18 };
/** The moisture sequence: a hex may only border classes at most two steps along it, so sand never meets forest. */
const CHAIN = [C.SAND, C.GRAVEL, C.SCRUB, C.GRASS, C.SHRUB, C.WOOD, C.FOREST];

export const COMPAT = (() => {
  const m = new Int32Array(COVER.length);
  const join = (a, b) => { m[a] |= 1 << b; m[b] |= 1 << a; };
  const all = (a, list) => list.forEach((b) => join(a, b));
  for (let a = 0; a < COVER.length; a++) join(a, a);
  CHAIN.forEach((a, i) => CHAIN.forEach((b, j) => { if (Math.abs(i - j) <= 2) join(a, b); }));
  const green = [C.SCRUB, C.GRASS, C.SHRUB, C.WOOD, C.FOREST];
  const every = COVER.map((_, i) => i);
  for (const a of [C.ROCK, C.SCREE, C.BEACH]) all(a, every.filter((b) => b !== C.DEEP || a === C.ROCK));
  all(C.SHALLOW, every);
  join(C.DEEP, C.ICE);
  all(C.SNOW, [C.ICE, C.TUNDRA, C.GRAVEL, C.WOOD, C.FOREST, C.SHRUB, C.GRASS]);
  all(C.ICE, [C.TUNDRA, C.GRAVEL]);
  all(C.TUNDRA, [C.GRAVEL, C.SCRUB, C.GRASS, C.SHRUB, C.WOOD, C.FOREST, C.MARSH]);
  all(C.MARSH, [...green, C.CROP, C.PASTURE, C.URBAN]);
  for (const a of [C.CROP, C.PASTURE, C.URBAN]) all(a, [...green, C.GRAVEL, C.CROP, C.PASTURE, C.URBAN, C.TUNDRA]);
  join(C.URBAN, C.SAND);
  return m;
})();

const BLOCK = 16;

export class Cover {
  constructor(W) {
    this.W = W;
    this.surface = surfaceOf(W);
    this.salt = this.surface.salt;
    /** The coarsest level cover is solved on: two finer than the simulation. */
    this.base = Math.min(W.grid.level + 2, MAX_LEVEL);
    this.blocks = new Map();
    this.relaxed = 0; this.solved = 0;
    this.tmp = {};
  }

  /** Vegetation vigour 0..1 at a point, with patchiness down to the hex size. */
  #vigour(p, cell, spacingM) {
    const S = this.surface, W = this.W, n = S.noise;
    const npp = S.value(W.npp, p), rain = S.value(W.precipAnn, p);
    let v = clamp(npp / 1300, 0, 1) * 0.7 + clamp(rain / 2000, 0, 1) * 0.3;
    if (BIOMES[W.biome[cell]]?.forest) v = Math.max(v, 0.6);
    const Rm = S.Rm;
    let lambda = 40000, amp = 0.17;
    while (lambda > spacingM * 2 && amp > 0.015) {
      v += n.noise((p[0] * Rm) / lambda + 71, (p[1] * Rm) / lambda, (p[2] * Rm) / lambda - 33) * amp;
      lambda /= 6; amp *= 0.72;
    }
    return clamp(v, 0, 1);
  }

  /**
   * What the environment alone says about a point: the likeliest class, and whether it is forced.
   * A pure function of (point, level).
   */
  environment(p, level) {
    const S = this.surface, W = this.W, spacingM = spacingKm(level, W.grid.R) * 1000, res = Math.max(1, spacingM / 3);
    const s = S.sample(p, res, this.tmp);
    const { z, water, depth } = s;
    if (water === WATER.SEA || water === WATER.LAKE) {
      const ice = water === WATER.SEA && W.seaIce && S.value(W.tempAnn, p) < -8;
      return { cls: ice ? C.ICE : depth > Math.max(25, spacingM * 0.02) ? C.DEEP : C.SHALLOW, forced: true, s };
    }
    if (flowing(water)) return { cls: C.SHALLOW, forced: true, s };
    const cell = S.warpedCell(p);
    // temperature follows the true height of the ground, not the cell's average
    const temp = S.value(W.tempAnn, p) - 0.0062 * Math.max(0, z - Math.max(0, S.value(W.elev, p))) * (W.params.pressure >= 0.05 ? 1 : 0);
    const slope = S.slope(p, Math.max(25, spacingM));
    if (W.ice?.[cell] && temp < -4) return { cls: C.ICE, forced: true, s };
    if (slope > 0.75) return { cls: C.ROCK, forced: true, s };
    if (slope > 0.45) return { cls: C.SCREE, forced: false, s };
    if (temp < -7) return { cls: C.SNOW, forced: false, s };
    if (this.wet(W) && z < 2.2 && spacingM < 2500 && S.value(W.elev, p) < 200) return { cls: C.BEACH, forced: false, s };
    const people = W.pop ? W.pop[cell] / (W.grid.area[cell] || 1) : 0;
    const patch = (lambda, o) => S.noise.noise((p[0] * S.Rm) / lambda + o, (p[1] * S.Rm) / lambda - o, (p[2] * S.Rm) / lambda);
    if (people > 150 && slope < 0.15 && patch(2200, 13) > 0.78 - clamp(people / 4000, 0, 0.5)) return { cls: C.URBAN, forced: false, s };
    const barren = W.params.pressure < 0.05 || W.params.biosphere === 'none';
    if (barren) return { cls: slope > 0.2 ? C.ROCK : patch(9000, 5) > 0.1 ? C.SAND : C.GRAVEL, forced: false, s };
    const biome = W.biome[cell];
    // floodplains are damp ground: marsh in the hollows of them
    if (slope < 0.02 && ((biome === BIOME['Wetland and swamp'] && patch(3000, 3) > -0.2) || ((s.plain || s.delta) && patch(700, 8) > (s.delta ? 0 : 0.3)))) return { cls: C.MARSH, forced: false, s };
    const use = W.landUse?.[cell];
    if ((use === 2 || use === 3) && slope < 0.14 && temp > 0 && patch(4000, 29) > -0.15 && patch(600, 41) > -0.45) return { cls: use === 2 ? C.CROP : C.PASTURE, forced: false, s };
    const v = this.#vigour(p, cell, spacingM);
    if (temp < -1) return { cls: v < 0.12 ? C.GRAVEL : C.TUNDRA, forced: false, s };
    const step = v < 0.06 ? 0 : v < 0.12 ? 1 : v < 0.2 ? 2 : v < 0.36 ? 3 : v < 0.48 ? 4 : v < 0.62 ? 5 : 6;
    return { cls: CHAIN[step], forced: false, s };
  }

  wet(W) { return W.params.hasOceans; }

  /** The weighted choices a free hex has, given what its environment prefers and what its parent became. */
  #choices(cls, parent) {
    const w = new Map([[cls, 7]]);
    const at = CHAIN.indexOf(cls);
    if (at >= 0) {
      for (const [d, k] of [[-1, 1.1], [1, 1.1], [-2, 0.15], [2, 0.15]]) if (CHAIN[at + d] !== undefined) w.set(CHAIN[at + d], k);
    } else if (cls === C.CROP || cls === C.PASTURE) { w.set(cls === C.CROP ? C.PASTURE : C.CROP, 1.2); w.set(C.GRASS, 0.8); w.set(C.WOOD, 0.4); }
    else if (cls === C.URBAN) { w.set(C.GRASS, 1); w.set(C.CROP, 0.6); w.set(C.WOOD, 0.3); }
    else if (cls === C.MARSH) { w.set(C.GRASS, 1); w.set(C.SHRUB, 0.7); w.set(C.SHALLOW, 0.25); }
    else if (cls === C.TUNDRA) { w.set(C.GRAVEL, 0.8); w.set(C.SHRUB, 0.6); w.set(C.GRASS, 0.5); }
    else if (cls === C.BEACH) { w.set(C.GRAVEL, 0.6); w.set(C.GRASS, 0.7); w.set(C.SAND, 0.6); }
    else if (cls === C.SCREE) { w.set(C.ROCK, 1.5); w.set(C.GRAVEL, 1); }
    else if (cls === C.SNOW) { w.set(C.ROCK, 0.6); w.set(C.TUNDRA, 0.8); }
    if (parent !== undefined && w.has(parent)) w.set(parent, w.get(parent) * 3);
    return w;
  }

  #block(level, face, bi, bj) {
    const key = `${level}/${face}/${bi}/${bj}`;
    let b = this.blocks.get(key);
    if (!b) {
      b = { value: new Uint8Array(BLOCK * BLOCK).fill(255), solved: false };
      this.blocks.set(key, b);
      if (this.blocks.size > 6000) this.blocks.delete(this.blocks.keys().next().value);
    }
    return b;
  }

  #rim(level, i, j) { const n = 2 ** level; return i % BLOCK === 0 || j % BLOCK === 0 || i + j >= n || i === 0 || j === 0; }

  #solveInterior(level, face, bi, bj, block) {
    const n = 2 ** level, index = new Int32Array((BLOCK + 1) * (BLOCK + 1)).fill(-1);
    const nodes = [];
    const add = (di, dj) => {
      const i = bi * BLOCK + di, j = bj * BLOCK + dj;
      if (i + j > n) return -1;
      const k = dj * (BLOCK + 1) + di;
      if (index[k] < 0) { index[k] = nodes.length; nodes.push({ i, j, di, dj }); }
      return index[k];
    };
    for (let dj = 1; dj < BLOCK; dj++) for (let di = 1; di < BLOCK; di++) { const i = bi * BLOCK + di, j = bj * BLOCK + dj; if (i + j < n) add(di, dj); }
    const free = nodes.length, nbr = [];
    for (let a = 0; a < free; a++) {
      const { di, dj } = nodes[a], list = [];
      for (const [x, y] of [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]]) { const b = add(di + x, dj + y); if (b >= 0) list.push(b); }
      nbr.push(list);
    }
    const count = nodes.length;
    for (let a = free; a < count; a++) nbr.push([]);
    for (let a = 0; a < free; a++) for (const b of nbr[a]) if (b >= free) nbr[b].push(a);
    const domain = new Int32Array(count), fallback = new Uint8Array(count), fixed = new Uint8Array(count), weights = new Array(count), hashes = new Int32Array(count);
    for (let a = 0; a < count; a++) {
      const { i, j } = nodes[a], p = latticeVec(level, face, i, j);
      hashes[a] = hashInt(hashInt(i, j), hashInt(face * 32 + level, this.salt));
      const env = this.environment(p, level);
      fallback[a] = env.cls;
      if (a >= free || env.forced) { fixed[a] = 1; domain[a] = 1 << env.cls; continue; }
      const parent = level - 2 >= this.base ? this.classAt(level - 2, p) : undefined;
      weights[a] = this.#choices(env.cls, parent);
      for (const c of weights[a].keys()) domain[a] |= 1 << c;
    }
    const result = solve({ count, nbr, domain, fallback, fixed, compat: COMPAT, weight: (a, c) => weights[a].get(c) ?? 0.01, random: (a, step) => unit(hashInt(hashes[a], step)) });
    for (let a = 0; a < free; a++) block.value[nodes[a].dj * BLOCK + nodes[a].di] = result.value[a];
    this.relaxed += result.relaxed; this.solved += free;
    block.solved = true;
  }

  /** The class of the lattice hex (level, face, i, j). */
  classOfHex(level, face, i, j) {
    const bi = Math.floor(i / BLOCK), bj = Math.floor(j / BLOCK), di = i - bi * BLOCK, dj = j - bj * BLOCK;
    const block = this.#block(level, face, bi, bj), k = dj * BLOCK + di;
    if (block.value[k] !== 255) return block.value[k];
    if (this.#rim(level, i, j)) return (block.value[k] = this.environment(latticeVec(level, face, i, j), level).cls);
    if (!block.solved) this.#solveInterior(level, face, bi, bj, block);
    return block.value[k];
  }

  /** The class of the hex of `level` containing p. */
  classAt(level, p) {
    const a = addressOf(level, p[0], p[1], p[2]);
    return this.classOfHex(level, a.face, a.i, a.j);
  }

  /** Has the hex been decided already (so it can be read without work)? */
  known(level, p) {
    const a = addressOf(level, p[0], p[1], p[2]), b = this.blocks.get(`${level}/${a.face}/${Math.floor(a.i / BLOCK)}/${Math.floor(a.j / BLOCK)}`);
    return !!b && b.value[(a.j % BLOCK) * BLOCK + (a.i % BLOCK)] !== 255;
  }

  /* ---------- objects ---------- */

  /** The level whose hexes are about a tree apart (roughly 7 m). */
  get objectLevel() { return clamp(Math.round(Math.log2(spacingKm(0, this.W.grid.R) / 0.007)), 8, MAX_LEVEL); }

  /** What one hex proposes to hold, before the spacing constraint. */
  #proposal(level, a) {
    const h = hashInt(hashInt(a.i, a.j), hashInt(a.face * 32 + level, this.salt ^ 0x77));
    const centre = latticeVec(level, a.face, a.i, a.j), cls = this.classAt(level - 3, centre);
    const spec = {
      [C.FOREST]: ['tree', 0.85, 2.4, 5], [C.WOOD]: ['tree', 0.4, 2.2, 5.5], [C.SHRUB]: ['shrub', 0.4, 0.8, 2], [C.SCRUB]: ['shrub', 0.18, 0.5, 1.4], [C.MARSH]: ['reed', 0.35, 0.5, 1.2],
      [C.GRASS]: ['tree', 0.012, 2, 4], [C.PASTURE]: ['tree', 0.008, 2.5, 5], [C.SCREE]: ['rock', 0.3, 0.6, 2.2], [C.ROCK]: ['rock', 0.25, 1, 3.5], [C.GRAVEL]: ['rock', 0.05, 0.4, 1.5], [C.TUNDRA]: ['rock', 0.04, 0.4, 1.4],
    }[cls];
    if (!spec || unit(hashInt(h, 1)) > spec[1]) return null;
    const spacingM = spacingKm(level, this.W.grid.R) * 1000, { east, north } = tangentFrame(centre);
    const p = this.surface.offset(centre, (unit(hashInt(h, 2)) - 0.5) * spacingM, (unit(hashInt(h, 3)) - 0.5) * spacingM, { east, north });
    return { p, kind: spec[0], radius: spec[2] + (spec[3] - spec[2]) * unit(hashInt(h, 4)), priority: unit(hashInt(h, 5)), shade: unit(hashInt(h, 6)) };
  }

  /**
   * The object standing in a hex of the object level, or null. Two objects never crowd: where proposals would overlap,
   * the higher priority wins, a rule each hex can settle from the two rings of hexes round it. (One ring is not enough:
   * an object may stand up to half a hex off its centre, and the largest are wider than a hex.)
   */
  objectIn(level, a, neighbours) {
    const own = this.#proposal(level, a);
    if (!own) return null;
    const Rm = this.surface.Rm;
    const crowds = (b) => {
      const other = this.#proposal(level, b);
      return !!other && other.priority > own.priority && Math.hypot(own.p[0] - other.p[0], own.p[1] - other.p[1], own.p[2] - other.p[2]) * Rm < (own.radius + other.radius) * 0.75;
    };
    if (neighbours.some(crowds)) return null;
    const near = new Set([a, ...neighbours].map((h) => `${h.face},${h.i},${h.j}`));
    for (const n of neighbours) {
      for (const b of neighboursOf(n)) {
        const key = `${b.face},${b.i},${b.j}`;
        if (near.has(key)) continue;
        near.add(key);
        if (crowds(b)) return null;
      }
    }
    const s = this.surface.sample(own.p, 4, this.tmp);
    if (s.water || s.riverDist < s.riverWidth / 2 + own.radius) return null;
    // nothing wild stands on a town's streets, roofs, yards or fields; its open and back land may keep its trees
    const built = townAt(this.surface, own.p);
    if (built && built.kind !== TOWN.PARK && built.kind !== TOWN.VERGE) return null;
    const road = this.surface.nearestLine('road', own.p, 12 + own.radius, 4);
    return road && road.d < road.seg.wa / 2 + own.radius ? null : own;
  }

  /** The objects standing on hexes of the object level, given as face, i and j of each. */
  objectsOn(level, hexes, from = 0, to = hexes.length) {
    const out = [];
    for (let k = from; k < to; k += 3) {
      const a = { level, face: hexes[k], i: hexes[k + 1], j: hexes[k + 2] }, o = this.objectIn(level, a, neighboursOf(a));
      if (o) out.push(o);
    }
    return out;
  }
}

const cache = new WeakMap();
export function coverOf(W) {
  let c = cache.get(W);
  if (!c) { c = new Cover(W); cache.set(W, c); }
  return c;
}
