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
import { Rng } from '../kernel/rng.js';
import { hashInt, unit, saltOf, cellNode, riverWidth, pointOf } from '../network/geometry.js';
import { tangentFrame, addressOf, neighboursOf } from '../kernel/hexgrid.js';
import { clamp, lerp, smoothstep } from '../kernel/math.js';

export const WATER = { NONE: 0, SEA: 1, LAKE: 2, RIVER: 3 };
/** How far a line may stray from its chord, as a share of the chord's length (all subdivisions together). */
const REACH = 0.45;

export { hashInt, unit };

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
    this.salt = saltOf(W.params.seed);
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
    // the towns placed on this ground (surface/towns.js): they change what the surface says is there
    this.towns = new Map();
    this.townVersion = 0;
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

  /** The lake covering p, if ground of height z there is under one. */
  lakeAt(p, z) {
    const W = this.W;
    if (!W.lake) return null;
    const s = this.stencil(p);
    let weight = 0, surface = 0;
    for (let k = 0; k < 3; k++) {
      const c = s.c[k];
      if (W.lake[c] >= 0 && W.lakeDepth[c] > 0) { weight += s.w[k]; surface = Math.max(surface, W.elev[c] + W.lakeDepth[c]); }
    }
    return weight > 0.3 && z < surface + (weight - 0.65) * 40 ? { surface, weight } : null;
  }

  /* ---------- rivers and roads ---------- */

  /** The point a river passes through in a cell. */
  riverNode(c) { return cellNode(this.grid, c, this.salt); }

  riverWidth(c) { return riverWidth(this.W.discharge[c]); }

  #index(segments) {
    const g = this.grid, map = new Map();
    for (const s of segments) {
      const near = new Set();
      for (const c of s.cells) { near.add(c); for (const j of g.neighbours(c)) near.add(j); }
      for (const c of near) { const list = map.get(c); if (list) list.push(s); else map.set(c, [s]); }
    }
    return map;
  }

  /** Every river of the network as hops, upstream to downstream. */
  get rivers() {
    if (!this.riverList) {
      const out = [];
      for (const edge of this.W.network?.rivers ?? []) {
        for (let i = 0; i + 1 < edge.cells.length; i++) {
          const c = edge.cells[i], r = edge.cells[i + 1], wa = riverWidth(edge.flow[i]);
          out.push({ a: pointOf(edge, i), b: pointOf(edge, i + 1), za: edge.z[i], zb: edge.z[i + 1], wa, wb: Math.max(wa, riverWidth(edge.flow[i + 1])), order: edge.order[i], key: hashInt(c, this.salt ^ 0x2f1), wander: 0.17, cells: [c, r] });
        }
      }
      this.riverList = out;
    }
    return this.riverList;
  }

  /** Every straight piece of the road network. */
  get roads() {
    if (!this.roadList) {
      const out = [];
      for (const edge of this.W.network?.roads ?? []) {
        let run = 0;
        for (let i = 0; i * 3 + 5 < edge.points.length; i++) {
          const a = pointOf(edge, i), b = pointOf(edge, i + 1), len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * this.Rm, mid = run + len / 2;
          const on = (list) => list?.find((q) => mid >= q.from && mid <= q.to);
          const span = on(edge.structures), work = on(edge.works);
          out.push({ a, b, cls: edge.cls, wa: edge.width, wb: edge.width, za: edge.z?.[i], zb: edge.z?.[i + 1], wander: 0, ferry: span?.type === 'ferry', over: span?.type ?? work?.type ?? null, depth: work?.depth ?? 0, length: len, edge });
          run += len;
        }
      }
      this.roadList = out;
    }
    return this.roadList;
  }

  /** Forget the road lines: the network has changed. */
  resetRoads() { this.roadList = null; this.roadIndex = null; }

  /** Road pieces bucketed by small hexes, so a query looks only at what is near. */
  #roadBuckets() {
    const level = this.grid.level + 4, step = this.grid.step / 16 / 2, map = new Map();
    const key = (a) => a.face * 2 ** 44 + a.i * 2 ** 22 + a.j;
    const around = new Map();
    for (const seg of this.roads) {
      const dx = seg.b[0] - seg.a[0], dy = seg.b[1] - seg.a[1], dz = seg.b[2] - seg.a[2], n = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) / step));
      const mine = new Set();
      for (let s = 0; s <= n; s++) {
        const t = s / n, a = addressOf(level, seg.a[0] + dx * t, seg.a[1] + dy * t, seg.a[2] + dz * t), k = key(a);
        let ring = around.get(k);
        if (!ring) { ring = [k, ...neighboursOf(a).map(key)]; around.set(k, ring); }
        for (const q of ring) mine.add(q);
      }
      for (const q of mine) { const list = map.get(q); if (list) list.push(seg); else map.set(q, [seg]); }
    }
    return { level, map, key };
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
    const best = { d: within / this.Rm, t: 0, seg: null };
    if (kind === 'river') {
      const list = (this.riverIndex ??= this.#index(this.rivers)).get(this.grid.cellAt(p[0], p[1], p[2]));
      if (!list) return null;
      for (const seg of list) this.#nearest(p, seg, seg.a, seg.b, 0, 1, seg.key, this.#finest(seg, res), best);
    } else {
      const index = (this.roadIndex ??= this.#roadBuckets());
      const list = index.map.get(index.key(addressOf(index.level, p[0], p[1], p[2])));
      if (!list) return null;
      for (const seg of list) {
        const d = chordDist(p, seg.a, seg.b, this.hit);
        if (d < best.d) { best.d = d; best.t = this.hit.t; best.seg = seg; }
      }
    }
    if (!best.seg) return null;
    best.d *= this.Rm;
    return best;
  }

  /** The points of one hop at a given precision, for drawing: `emit(point)` runs from its start to its end. */
  trace(seg, res, emit) {
    if (!seg.wander) { emit(seg.a); emit(seg.b); return; } // stored lines are drawn as they are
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
   * What is at a point, with the earthworks of any town placed there.
   * @param {number[]} p unit vector
   * @param {number} res smallest feature wanted, metres
   */
  sample(p, res = 10, out = {}) {
    this.natural(p, res, out);
    for (const placed of this.towns.values()) {
      const q = placed.toPlan(p), work = q && placed.earthwork(q[0], q[1]);
      if (!work) continue;
      out.z = work.z;
      if (work.wet) { out.water = work.wet === 2 ? WATER.RIVER : WATER.SEA; out.level = placed.plan.datum; out.depth = Math.max(0, out.level - work.z); } else { out.water = WATER.NONE; out.level = 0; out.depth = 0; }
      break;
    }
    // close enough to see them, the roads' earthworks are part of the ground
    out.road = null; out.deck = null;
    if (res <= 30 && out.water === WATER.NONE) this.#carry(p, res, out);
    return out;
  }

  /**
   * A road's formation at a point: level across its width at the height of its profile, with sides at one in two down to the
   * natural ground. A viaduct or bridge carries its deck over the ground, and a tunnel passes under it.
   */
  #carry(p, res, out) {
    for (const placed of this.towns.values()) {
      const q = placed.toPlan(p);
      if (q && placed.at(q[0], q[1])) return; // within a town the road is a street, laid on the town's own ground
    }
    const hit = this.nearestLine('road', p, 60, res);
    if (!hit || hit.seg.za === undefined || hit.seg.ferry) return;
    const { seg, t, d } = hit, half = seg.wa / 2 + 0.5, z = lerp(seg.za, seg.zb, t);
    if (seg.over === 'tunnel') return;
    if (seg.over === 'viaduct' || seg.over === 'bridge') { if (d <= half) { out.deck = z; out.road = seg; } return; }
    const side = Math.max(0, d - half) * 0.5;
    out.z = clamp(out.z, z - side, z + side);
    if (d <= half) out.road = seg;
  }

  /**
   * What nature put at a point, before anything was built: what a town is planned on.
   * @param {number[]} p unit vector
   * @param {number} res smallest feature wanted, metres
   * @returns {{z:number, water:number, depth:number, level:number, riverDist:number, riverWidth:number}}
   */
  natural(p, res = 10, out = {}) {
    const W = this.W;
    let z = this.ground(p, res);
    let water = WATER.NONE, level = 0;
    if (this.wet && z <= 0) { water = WATER.SEA; level = 0; }
    out.riverDist = Infinity; out.riverWidth = 0;
    const lake = water ? null : this.lakeAt(p, z);
    if (lake) { water = WATER.LAKE; level = lake.surface; z = Math.min(z, lake.surface - 0.5 - (lake.weight - 0.3) * 6); }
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
