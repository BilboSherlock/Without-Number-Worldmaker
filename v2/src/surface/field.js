/**
 * The continuous surface: what is at any point of a world, at any precision, in true metres.
 *
 * The simulation holds one value per hex of its level; this module turns those into ground that is not quantised to them.
 * Heights are the interpolated simulation plus fractal relief down to the precision asked for (a coarser question omits the
 * finer octaves, so every scale agrees). Rivers and roads are vector lines: each hop of the simulated network is subdivided
 * by seeded midpoint displacement, so the same bend is seen from orbit and from the bank. Constraints are enforced here and
 * therefore hold at every scale: river water surfaces only fall downstream, channels are contained by their banks, lakes fill
 * exactly to their level, and the sea is where the ground lies below zero.
 *
 * Pure and deterministic: used by the map renderer, the town planner and the worker alike.
 */
import { Noise } from '../kernel/noise.js';
import { Rng, hash32 } from '../kernel/rng.js';
import { llToVec, tangentFrame } from '../kernel/hexgrid.js';
import { clamp, lerp, smoothstep } from '../kernel/math.js';

export const WATER = { NONE: 0, SEA: 1, LAKE: 2, RIVER: 3 };
const ROAD_WIDTH = [0, 3, 8, 10, 16];
/** How far a line may stray from its chord, as a share of the chord's length (all subdivisions together). */
const REACH = 0.45;

const hashInt = (a, b) => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 13;
  return h >>> 0;
};
export const unit = (h) => h / 4294967296;
export { hashInt };

/** Distance from p to the chord a–b on the unit sphere (chord units), and the position along it. */
function chordDist(p, a, b, out) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], px = p[0] - a[0], py = p[1] - a[1], pz = p[2] - a[2];
  const l2 = dx * dx + dy * dy + dz * dz, t = l2 > 0 ? clamp((px * dx + py * dy + pz * dz) / l2, 0, 1) : 0;
  const ex = px - dx * t, ey = py - dy * t, ez = pz - dz * t;
  out.t = t;
  return Math.sqrt(ex * ex + ey * ey + ez * ez);
}

/** The displaced midpoint of a hop: perpendicular to the chord, along the ground. */
function midpoint(a, b, key, wander) {
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, mz = (a[2] + b[2]) / 2;
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  // m × d is tangent to the sphere and at right angles to the chord, with the chord's length
  const sx = my * dz - mz * dy, sy = mz * dx - mx * dz, sz = mx * dy - my * dx;
  const k = (unit(hashInt(key, 11)) - 0.5) * 2 * wander;
  const x = mx + sx * k, y = my + sy * k, z = mz + sz * k, l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

export class Surface {
  /** @param {object} W a simulated world */
  constructor(W) {
    this.W = W;
    const g = W.grid, N = g.N;
    this.grid = g;
    this.Rm = g.R * 1000;
    this.wet = W.params.hasOceans;
    this.noise = new Noise(new Rng(`${W.params.seed}:surface`));
    this.salt = hash32(`${W.params.seed}:surface`) | 0;
    this.spacingM = g.spacing * 1000;
    // local relief of every cell: how far the ground differs across one hop
    this.relief = new Float32Array(N);
    for (let c = 0; c < N; c++) {
      let m = 0;
      for (let k = 0; k < 6; k++) { const j = g.nbr[c * 6 + k]; if (j >= 0) m = Math.max(m, Math.abs(W.elev[c] - W.elev[j])); }
      this.relief[c] = clamp(0.28 * Math.min(m, 3000) + (W.crust?.[c] ? 45 : 25), 20, 900);
    }
    this.st = { c: [0, 0, 0], w: [0, 0, 0] };
    this.riverIndex = null; this.roadIndex = null;
    this.hit = { t: 0 };
  }

  /* ---------- interpolation ---------- */

  /** Barycentric stencil of simulation cells round p (a shared object: read it before the next call). */
  stencil(p) { return this.grid.stencil(p[0], p[1], p[2], this.st); }

  /** Interpolated per-cell field at p. */
  value(field, p, offset = 0) {
    const s = this.stencil(p);
    return field[offset + s.c[0]] * s.w[0] + field[offset + s.c[1]] * s.w[1] + field[offset + s.c[2]] * s.w[2];
  }

  /** The nearest simulation cell, with its edges roughened so categorical fields do not show hexagons. */
  warpedCell(p) {
    const n = this.noise, f = 1 / this.grid.step, a = this.grid.step * 0.42;
    const x = p[0] + a * n.fbm(p[0] * f + 3.7, p[1] * f, p[2] * f, 4), y = p[1] + a * n.fbm(p[0] * f, p[1] * f + 9.2, p[2] * f, 4), z = p[2] + a * n.fbm(p[0] * f, p[1] * f, p[2] * f + 5.1, 4);
    const l = Math.hypot(x, y, z);
    return this.grid.cellAt(x / l, y / l, z / l);
  }

  /* ---------- ground ---------- */

  /**
   * Height of the bare ground, metres, before rivers cut it.
   * @param {number[]} p unit vector
   * @param {number} res smallest feature wanted, metres
   */
  ground(p, res = 10) {
    const s = this.stencil(p), W = this.W, n = this.noise;
    const c0 = s.c[0], c1 = s.c[1], c2 = s.c[2];
    // smoothed barycentric weights: no creases along the simulation's lattice
    let a = s.w[0] * s.w[0] * (3 - 2 * s.w[0]), b = s.w[1] * s.w[1] * (3 - 2 * s.w[1]), c = s.w[2] * s.w[2] * (3 - 2 * s.w[2]);
    const sum = a + b + c;
    a /= sum; b /= sum; c /= sum;
    let h = W.elev[c0] * a + W.elev[c1] * b + W.elev[c2] * c;
    const rough = this.relief[c0] * a + this.relief[c1] * b + this.relief[c2] * c;
    // fractal relief: wavelengths from one simulation hop down to the precision asked for
    let lambda = this.spacingM, amp = 1, o = 0;
    const px = p[0] * this.Rm, py = p[1] * this.Rm, pz = p[2] * this.Rm;
    const shore = this.wet ? 0.45 + 0.55 * smoothstep(0, rough * 1.4, Math.abs(h)) : 1;
    while (lambda > res * 2 && o < 24) {
      const v = n.noise(px / lambda + o * 17.31, py / lambda - o * 5.73, pz / lambda + o * 11.17);
      // broad octaves are ridged in rough country, which gives crests and valleys rather than lumps
      const ridged = o < 5 && rough > 200 ? (1 - Math.abs(v)) * 2 - 1.25 : v;
      h += ridged * rough * amp * 0.62 * (o < 3 ? shore : 1);
      lambda *= 0.5; amp *= 0.54; o++;
    }
    return h;
  }

  /* ---------- rivers and roads ---------- */

  /** The point a river passes through in a cell: off-centre, so valleys never run in straight lattice lines. */
  riverNode(c) {
    const g = this.grid, p = [g.x[c], g.y[c], g.z[c]];
    const { east, north } = tangentFrame(p), a = unit(hashInt(c, this.salt)) * Math.PI * 2, r = g.step * 0.27 * unit(hashInt(c, this.salt ^ 0x51ed));
    const e = Math.cos(a) * r, n = Math.sin(a) * r;
    const x = p[0] + east[0] * e + north[0] * n, y = p[1] + east[1] * e + north[1] * n, z = p[2] + east[2] * e + north[2] * n, l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  }

  riverWidth(c) { return clamp(4.2 * Math.sqrt(this.W.discharge[c]), 4, 2500); }

  #index(segments) {
    const g = this.grid, map = new Map();
    for (const s of segments) {
      const near = new Set();
      for (const c of s.cells) { near.add(c); for (const j of g.neighbours(c)) near.add(j); }
      for (const c of near) { const list = map.get(c); if (list) list.push(s); else map.set(c, [s]); }
    }
    return map;
  }

  /** Every river hop of the world, upstream to downstream. */
  get rivers() {
    if (!this.riverList) {
      const W = this.W, out = [];
      if (W.riverOrder) {
        for (let c = 0; c < this.grid.N; c++) {
          if (!W.riverOrder[c]) continue;
          const r = W.flowTo[c];
          if (r < 0) continue;
          // the water surface comes from the flood-filled terrain, which only ever falls downstream
          const za = Math.max(W.filled[c], 0.3), zb = Math.max(Math.min(W.filled[r], W.filled[c]), this.wet && W.elev[r] <= 0 ? 0 : 0.2);
          const wa = this.riverWidth(c);
          out.push({ a: this.riverNode(c), b: this.riverNode(r), za, zb: Math.min(za, zb), wa, wb: W.riverOrder[r] ? Math.max(wa, this.riverWidth(r)) : wa, order: W.riverOrder[c], key: hashInt(c, this.salt ^ 0x2f1), wander: 0.17, cells: [c, r] });
        }
      }
      this.riverList = out;
    }
    return this.riverList;
  }

  /** Where a road passes through a cell: the town there, or an off-centre point. */
  roadNode(c) {
    if (!this.townAt) this.townAt = new Map((this.W.cities ?? []).filter((t) => t.alive && Number.isFinite(t.lat)).map((t) => [t.cell, t]));
    const t = this.townAt.get(c);
    return t ? llToVec(t.lat, t.lon) : this.riverNode(c);
  }

  /** Every road hop of the world, with the best class that uses it. */
  get roads() {
    if (!this.roadList) {
      const best = new Map();
      for (const road of this.W.transport?.roads ?? []) {
        for (let i = 1; i < road.path.length; i++) {
          const u = road.path[i - 1], v = road.path[i], lo = Math.min(u, v), hi = Math.max(u, v), key = lo * 1048576 + hi;
          const s = best.get(key);
          if (!s) best.set(key, { lo, hi, cls: road.cls }); else s.cls = Math.max(s.cls, road.cls);
        }
      }
      this.roadList = [...best.values()].map(({ lo, hi, cls }) => ({ a: this.roadNode(lo), b: this.roadNode(hi), cls, wa: ROAD_WIDTH[cls], wb: ROAD_WIDTH[cls], key: hashInt(lo, hi ^ this.salt), wander: cls >= 3 ? 0.04 : 0.11, cells: [lo, hi] }));
    }
    return this.roadList;
  }

  /** The shortest piece a line is divided into: bends tighter than a few widths do not occur. */
  #finest(seg, res) { return Math.max(res, seg.wa * 5, 8) / this.Rm; }

  #nearest(p, seg, a, b, t0, t1, key, minLen, best) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const d = chordDist(p, a, b, this.hit);
    if (len <= minLen) {
      if (d < best.d) { best.d = d; best.t = t0 + (t1 - t0) * this.hit.t; best.seg = seg; }
      return;
    }
    if (d - REACH * len > best.d) return;
    const m = midpoint(a, b, key, seg.wander), tm = (t0 + t1) / 2;
    this.#nearest(p, seg, a, m, t0, tm, hashInt(key, 1), minLen, best);
    this.#nearest(p, seg, m, b, tm, t1, hashInt(key, 2), minLen, best);
  }

  /**
   * The nearest river or road within `within` metres.
   * @returns {{d:number, seg:object, t:number}|null} distance in metres to the centre line
   */
  nearestLine(kind, p, within, res = 10) {
    const index = kind === 'river' ? (this.riverIndex ??= this.#index(this.rivers)) : (this.roadIndex ??= this.#index(this.roads));
    const list = index.get(this.grid.cellAt(p[0], p[1], p[2]));
    if (!list) return null;
    const best = { d: within / this.Rm, t: 0, seg: null };
    for (const seg of list) this.#nearest(p, seg, seg.a, seg.b, 0, 1, seg.key, this.#finest(seg, res), best);
    if (!best.seg) return null;
    best.d *= this.Rm;
    return best;
  }

  /** The points of one hop at a given precision, for drawing: `emit(point)` runs from its start to its end. */
  trace(seg, res, emit) {
    const minLen = this.#finest(seg, res);
    const walk = (a, b, key, depth) => {
      if (depth > 22 || Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) <= minLen) { emit(b); return; }
      const m = midpoint(a, b, key, seg.wander);
      walk(a, m, hashInt(key, 1), depth + 1); walk(m, b, hashInt(key, 2), depth + 1);
    };
    emit(seg.a);
    walk(seg.a, seg.b, seg.key, 0);
  }

  /* ---------- the answer ---------- */

  /**
   * What is at a point.
   * @param {number[]} p unit vector
   * @param {number} res smallest feature wanted, metres
   * @returns {{z:number, water:number, depth:number, level:number, riverDist:number, riverWidth:number}}
   */
  sample(p, res = 10, out = {}) {
    const W = this.W;
    let z = this.ground(p, res);
    let water = WATER.NONE, level = 0;
    if (this.wet && z <= 0) { water = WATER.SEA; level = 0; }
    out.riverDist = Infinity; out.riverWidth = 0;
    if (!water && W.lake) {
      const s = this.stencil(p);
      let weight = 0, surface = 0;
      for (let k = 0; k < 3; k++) {
        const c = s.c[k];
        if (W.lake[c] >= 0 && W.lakeDepth[c] > 0) { weight += s.w[k]; surface = Math.max(surface, W.elev[c] + W.lakeDepth[c]); }
      }
      if (weight > 0.3 && z < surface + (weight - 0.65) * 40) { water = WATER.LAKE; level = surface; z = Math.min(z, surface - 0.5 - (weight - 0.3) * 6); }
    }
    if (!water) {
      const hit = this.nearestLine('river', p, 1600 + 600, res);
      if (hit) {
        const { seg, t, d } = hit, width = lerp(seg.wa, seg.wb, t), half = width / 2, surface = lerp(seg.za, seg.zb, t), valley = clamp(width * 7, 220, 2200);
        out.riverDist = d; out.riverWidth = width;
        if (d <= half) {
          water = WATER.RIVER; level = surface;
          z = surface - clamp(width * 0.03, 0.4, 14) * (1 - (d / half) ** 2) - 0.2;
        } else if (d < valley) { // the banks stand above the water and open into the surrounding ground
          const k = smoothstep(half, valley, d);
          z = lerp(surface + 0.4 + (d - half) * 0.004, Math.max(z, surface + 0.4), k);
        }
      }
    }
    out.z = z; out.water = water; out.level = level; out.depth = water ? Math.max(0, level - z) : 0;
    return out;
  }

  /** Rise over run across `step` metres (uphill gradient magnitude). */
  slope(p, step = 60) {
    const { east, north } = tangentFrame(p), a = step / this.Rm, res = Math.max(2, step / 3);
    const at = (e, n) => {
      const x = p[0] + east[0] * e + north[0] * n, y = p[1] + east[1] * e + north[1] * n, z = p[2] + east[2] * e + north[2] * n, l = Math.hypot(x, y, z);
      return this.ground([x / l, y / l, z / l], res);
    };
    const h = at(0, 0);
    return Math.hypot(at(a, 0) - h, at(0, a) - h) / step;
  }

  /** The unit vector `east` and `north` metres from p. */
  offset(p, eastM, northM, frame = tangentFrame(p)) {
    const e = eastM / this.Rm, n = northM / this.Rm;
    const x = p[0] + frame.east[0] * e + frame.north[0] * n, y = p[1] + frame.east[1] * e + frame.north[1] * n, z = p[2] + frame.east[2] * e + frame.north[2] * n, l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  }
}

const cache = new WeakMap();
/** The surface of a world (one per world object). */
export function surfaceOf(W) {
  let s = cache.get(W);
  if (!s) { s = new Surface(W); cache.set(W, s); }
  return s;
}
