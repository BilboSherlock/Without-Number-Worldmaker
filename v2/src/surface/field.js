/**
 * The continuous surface: what is at any point of a world, at any precision, in true metres.
 *
 * The simulation holds one value per hex of its level; this module turns those into ground that is not quantised to them.
 * Heights are grown from the simulation's drainage down to the precision asked for (surface/drainage.js): valleys branching
 * into smaller valleys, with a coarser question giving the same ground with less in it. Rivers run along the bottoms of those
 * valleys, bent by the same smooth warp as the ground, so the same bend is seen from orbit and from the bank; roads are
 * stored lines. Constraints are enforced here and therefore hold at every scale: river water surfaces only fall downstream,
 * channels are contained by their banks, lakes fill exactly to their level, and the sea is where the ground lies below zero.
 *
 * Pure and deterministic: used by the map renderer, the town planner and the worker alike.
 */
import { Noise } from '../kernel/noise.js';
import { Rng } from '../kernel/rng.js';
import { hashInt, unit, saltOf, riverWidth, pointOf } from '../network/geometry.js';
import { Drainage, warpOf } from './drainage.js';
import { tangentFrame, addressOf, neighboursOf } from '../kernel/hexgrid.js';
import { clamp, lerp, smoothstep } from '../kernel/math.js';

export const WATER = { NONE: 0, SEA: 1, LAKE: 2, RIVER: 3 };

export { hashInt, unit };

/** Distance from p to the chord a–b on the unit sphere (chord units), and the position along it. */
function chordDist(p, a, b, out) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], px = p[0] - a[0], py = p[1] - a[1], pz = p[2] - a[2];
  const l2 = dx * dx + dy * dy + dz * dz, t = l2 > 0 ? clamp((px * dx + py * dy + pz * dz) / l2, 0, 1) : 0;
  const ex = px - dx * t, ey = py - dy * t, ez = pz - dz * t;
  out.t = t;
  return Math.sqrt(ex * ex + ey * ey + ez * ez);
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
    this.warp = warpOf(W);
    this.drainage = new Drainage(W, this.relief);
    this.q = [0, 0, 0]; this.sq = [0, 0, 0];
    this.st = { c: [0, 0, 0], w: [0, 0, 0] };
    this.riverIndex = null; this.roadIndex = null;
    this.hit = { t: 0 };
    // the towns placed on this ground (surface/towns.js): they change what the surface says is there
    this.towns = new Map();
    this.townVersion = 0;
  }

  /* ---------- interpolation ---------- */

  /**
   * Barycentric stencil of simulation cells round p (a shared object: read it before the next call). Taken on the lattice,
   * through the same bend as the ground, so that climate, lakes and land cover stay where the land they describe is.
   */
  stencil(p) { const q = this.warp.to(p, this.sq, 600); return this.grid.stencil(q[0], q[1], q[2], this.st); } // what it carries is smooth

  /** The point of the planet a simulation cell's own ground is at. */
  cellPoint(c) { const g = this.grid; return this.warp.from([g.x[c], g.y[c], g.z[c]]); }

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
    return this.drainage.height(this.warp.to(p, this.q, res), this.drainage.levelFor(res));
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
  riverNode(c) { return this.cellPoint(c); }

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
      const g = this.grid, centre = (c) => [g.x[c], g.y[c], g.z[c]];
      for (const edge of this.W.network?.rivers ?? []) {
        for (let i = 0; i + 1 < edge.cells.length; i++) {
          const c = edge.cells[i], r = edge.cells[i + 1], wa = riverWidth(edge.flow[i]);
          // `a` and `b` are on the lattice, before the bend
          out.push({ a: centre(c), b: centre(r), za: edge.z[i], zb: edge.z[i + 1], wa, wb: Math.max(wa, riverWidth(edge.flow[i + 1])), order: edge.order[i], bent: true, cells: [c, r] });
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
          out.push({ a, b, cls: edge.cls, wa: edge.width, wb: edge.width, za: edge.z?.[i], zb: edge.z?.[i + 1], ferry: span?.type === 'ferry', over: span?.type ?? work?.type ?? null, depth: work?.depth ?? 0, length: len, edge });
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

  /**
   * The nearest river or road within `within` metres.
   * @returns {{d:number, seg:object, t:number}|null} distance in metres to the centre line
   */
  nearestLine(kind, p, within, res = 0) {
    const best = { d: within / this.Rm, t: 0, seg: null };
    let list, at = p;
    if (kind === 'river') {
      // a river is a straight hop of the lattice: ask where the point falls on the lattice, and measure there
      at = this.warp.to(p, this.q, res);
      list = (this.riverIndex ??= this.#index(this.rivers)).get(this.grid.cellAt(at[0], at[1], at[2]));
    } else {
      const index = (this.roadIndex ??= this.#roadBuckets());
      list = index.map.get(index.key(addressOf(index.level, p[0], p[1], p[2])));
    }
    if (!list) return null;
    for (const seg of list) {
      const d = chordDist(at, seg.a, seg.b, this.hit);
      if (d < best.d) { best.d = d; best.t = this.hit.t; best.seg = seg; }
    }
    if (!best.seg) return null;
    best.d *= this.Rm;
    // measured truly only where it decides something: in or near the water
    if (kind === 'river' && best.d < Math.max(600, lerp(best.seg.wa, best.seg.wb, best.t) * 2)) best.d = this.#trueDistance(p, at, best, res);
    return best;
  }

  /**
   * How far a point really is from a river it is near: the bend squeezes and stretches the lattice, so the gap measured
   * there is taken back through the bend's slope at the point.
   */
  #trueDistance(p, q, hit, res) {
    const { seg, t } = hit, fx = lerp(seg.a[0], seg.b[0], t), fy = lerp(seg.a[1], seg.b[1], t), fz = lerp(seg.a[2], seg.b[2], t), l = Math.hypot(fx, fy, fz);
    const gx = q[0] - fx / l, gy = q[1] - fy / l, gz = q[2] - fz / l, step = 4, frame = tangentFrame(p), qx = q[0], qy = q[1], qz = q[2];
    const e = this.warp.to(this.offset(p, step, 0, frame), [0, 0, 0], res), n = this.warp.to(this.offset(p, 0, step, frame), [0, 0, 0], res);
    // how the lattice moves for a metre east and a metre north
    const ax = (e[0] - qx) / step, ay = (e[1] - qy) / step, az = (e[2] - qz) / step, bx = (n[0] - qx) / step, by = (n[1] - qy) / step, bz = (n[2] - qz) / step;
    const aa = ax * ax + ay * ay + az * az, ab = ax * bx + ay * by + az * bz, bb = bx * bx + by * by + bz * bz;
    const ag = ax * gx + ay * gy + az * gz, bg = bx * gx + by * gy + bz * gz, det = aa * bb - ab * ab;
    if (!(det > 0)) return hit.d;
    return Math.hypot((ag * bb - bg * ab) / det, (bg * aa - ag * ab) / det);
  }

  /** The points of one hop at a given precision, for drawing: `emit(point)` runs from its start to its end. */
  trace(seg, res, emit) {
    if (!seg.bent) { emit(seg.a); emit(seg.b); return; } // stored lines are drawn as they are
    const length = Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1], seg.b[2] - seg.a[2]) * this.Rm;
    // halvings, so a coarser drawing uses a subset of a finer drawing's points
    const halvings = clamp(Math.ceil(Math.log2(length / Math.max(res, 60))), 0, 11), n = 2 ** halvings;
    // undoing the bend is the costly part, and the map draws the same hops frame after frame: each is remembered
    const drawn = (seg.drawn ??= []);
    let points = drawn[halvings];
    if (!points) {
      points = [];
      for (let k = 0; k <= n; k++) {
        const x = lerp(seg.a[0], seg.b[0], k / n), y = lerp(seg.a[1], seg.b[1], k / n), z = lerp(seg.a[2], seg.b[2], k / n), l = Math.hypot(x, y, z);
        points.push(this.warp.from([x / l, y / l, z / l]));
      }
      drawn[halvings] = points;
    }
    for (const p of points) emit(p);
  }

  /** The water level of a river at a share of one of its hops: the height of the channel the ground has there. */
  #waterAt(seg, t) {
    const x = lerp(seg.a[0], seg.b[0], t), y = lerp(seg.a[1], seg.b[1], t), z = lerp(seg.a[2], seg.b[2], t), l = Math.hypot(x, y, z);
    const D = this.drainage, level = Math.min(D.top, D.base + 6);
    return clamp(D.height([x / l, y / l, z / l], level), Math.min(seg.za, seg.zb), Math.max(seg.za, seg.zb));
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
        const { seg, t, d } = hit, width = lerp(seg.wa, seg.wb, t), half = width / 2, surface = this.#waterAt(seg, t), valley = clamp(width * 7, 220, 2200);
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
