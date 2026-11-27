/**
 * The continuous surface: what is at any point of a world, at any precision, in true metres.
 *
 * The simulation holds one value per hex of its level; this module turns those into ground that is not quantised to them,
 * in layers, each reading only the ones before it:
 *
 *   1. ground    heights grown from the drainage down to the precision asked for (drainage.js);
 *   2. landforms volcanoes and dune fields standing on it (landforms.js);
 *   3. water     the sea where the ground lies below zero, deltas built into it, lakes filled to their level, and the
 *                rivers, streams and brooks with the channels, floodplains and valley sides they make (water.js);
 *   4. works     what people have done: town earthworks and road formations.
 *
 * Everything is read through one smooth warp, which hides the lattice, so a thing is in the same place whether the ground,
 * the climate or the map asks for it. A coarser question gives the same answer with less in it. Roads are stored lines.
 *
 * Pure and deterministic: used by the map renderer, the town planner and the workers alike.
 */
import { Noise } from '../kernel/noise.js';
import { Rng } from '../kernel/rng.js';
import { hashInt, unit, saltOf, riverWidth, channelWidth, pointOf } from '../network/geometry.js';
import { Drainage, warpOf } from './drainage.js';
import { Courses, centreOf, courseDistance, shapeByCourse, deltaHeight, STREAM_FLOW, BROOK_FLOW, VALLEY_REACH, reachOf } from './water.js';
import { volcanoes, volcanoHeight, duneCountry, duneHeight, DUNES_FROM } from './landforms.js';
import { tangentFrame, addressOf, neighboursOf, vecToLl } from '../kernel/hexgrid.js';
import { clamp, lerp, smoothstep } from '../kernel/math.js';

export const WATER = { NONE: 0, SEA: 1, LAKE: 2, RIVER: 3, STREAM: 4 };
/** Is a point in running water? */
export const flowing = (water) => water === WATER.RIVER || water === WATER.STREAM;

export { hashInt, unit };

/**
 * Courses read the warp without its finest bends, which would crumple a channel wider than they are; their floodplains
 * take up the difference from the ground's own valley floor.
 */
const COURSE_RES = 450;
/** Brooks and their little plains are looked for only when the question is at least this fine, metres. */
const BROOKS_FROM = 40;
/** The most the warp squeezes a distance: lattice metres to a metre of ground. */
const SQUEEZE = 4;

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
    this.q = [0, 0, 0]; this.sq = [0, 0, 0]; this.cq = [0, 0, 0]; this.wq = [0, 0, 0];
    this.st = { c: [0, 0, 0], w: [0, 0, 0] };
    this.brook = { d: Infinity, q: 0, z: 0 };
    this.found = { river: { t: 0, d: 0, seg: null }, shape: { t: 0, d: 0, seg: null } };
    this.hit = { t: 0 };
    this.courseSet = null; this.deltaIndex = null; this.volcanoIndex = null; this.roadIndex = null;
    // the towns placed on this ground (surface/towns.js): they change what the surface says is there
    this.towns = new Map();
    this.townVersion = 0;
    /** Where towns are that are held elsewhere, as {p, cos}: set by a ground worker, which holds none itself. */
    this.cleared = null;
  }

  /* ---------- where the simulation's cells are ---------- */

  /** The simulation cell whose ground a point of the planet is on. */
  cellOf(p) { const q = this.warp.to(p, this.cq, 600); return this.grid.cellAt(q[0], q[1], q[2]); }

  /** The point of the planet a simulation cell's own ground is at. */
  cellPoint(c) { const g = this.grid; return this.warp.from([g.x[c], g.y[c], g.z[c]]); }

  /** The same as [lat, lon]: where a map marks what the simulation records of a cell. */
  cellLatLon(c) { return vecToLl(...this.cellPoint(c)); }

  /** Barycentric stencil of simulation cells round p (a shared object: read it before the next call). */
  stencil(p) { const q = this.warp.to(p, this.sq, 600); return this.grid.stencil(q[0], q[1], q[2], this.st); } // what it carries is smooth

  /** Interpolated per-cell field at p. */
  value(field, p, offset = 0) {
    const s = this.stencil(p);
    return field[offset + s.c[0]] * s.w[0] + field[offset + s.c[1]] * s.w[1] + field[offset + s.c[2]] * s.w[2];
  }

  /** The nearest simulation cell, with its edges roughened so categorical fields do not show hexagons. */
  warpedCell(p) {
    const q = this.warp.to(p, this.cq, 600), n = this.noise, f = 1 / this.grid.step, a = this.grid.step * 0.3;
    const x = q[0] + a * n.fbm(q[0] * f + 3.7, q[1] * f, q[2] * f, 3), y = q[1] + a * n.fbm(q[0] * f, q[1] * f + 9.2, q[2] * f, 3), z = q[2] + a * n.fbm(q[0] * f, q[1] * f, q[2] * f + 5.1, 3);
    const l = Math.hypot(x, y, z);
    return this.grid.cellAt(x / l, y / l, z / l);
  }

  /* ---------- ground and landforms ---------- */

  /** Things listed under each simulation cell they can be found from. */
  #byCell(items, cellsOf) {
    const g = this.grid, map = new Map();
    for (const item of items) {
      const near = new Set();
      for (const c of cellsOf(item)) { near.add(c); for (const j of g.neighbours(c)) near.add(j); }
      for (const c of near) { const list = map.get(c); if (list) list.push(item); else map.set(c, [item]); }
    }
    return map;
  }

  /** The volcanoes of the world. */
  get volcanoes() {
    this.volcanoList ??= volcanoes(this.W, (q) => this.warp.from(q));
    return this.volcanoList;
  }

  /** The volcano a point stands on, and how far from its centre, metres; or null. `q` is the point on the lattice. */
  volcanoAt(p, q) {
    const index = (this.volcanoIndex ??= this.#byCell(this.volcanoes, (v) => [v.cell]));
    if (!index.size) return null;
    for (const v of index.get(this.grid.cellAt(q[0], q[1], q[2])) ?? []) {
      const d = Math.hypot(p[0] - v.at[0], p[1] - v.at[1], p[2] - v.at[2]) * this.Rm;
      if (d < v.radius) return { v, d };
    }
    return null;
  }

  /** How much of a dune field this point is, 0 to 1: sand cells shade into the country round them. */
  #sand(p) {
    const s = this.stencil(p), W = this.W;
    let k = 0;
    for (let i = 0; i < 3; i++) if (duneCountry(W, s.c[i])) k += s.w[i];
    return smoothstep(0.35, 0.85, k);
  }

  /**
   * Height of the bare ground and what stands on it, metres, before water shapes it.
   * @param {number[]} p unit vector
   * @param {number} res smallest feature wanted, metres
   * @param {{d:number,q:number,z:number}} [brook] filled with the nearest brook (see Drainage.height)
   */
  ground(p, res = 10, brook = null) {
    const q = this.warp.to(p, this.q, res);
    let z = this.drainage.height(q, this.drainage.levelFor(res), brook);
    const on = this.volcanoAt(p, q);
    if (on) {
      z = volcanoHeight(on.v, p, on.d, z, this.noise);
      if (brook) brook.q = 0; // fresh lava and ash hold no brooks
    }
    if (res < DUNES_FROM && this.W.biome && z > 2) {
      const strength = this.#sand(p);
      if (strength > 0) z += duneHeight(this.W, this.st, p, this.Rm, this.noise, strength);
    }
    return z;
  }

  /* ---------- water ---------- */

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

  riverWidth(c) { return riverWidth(this.W.discharge[c]); }

  get courses() { return (this.courseSet ??= new Courses(this.W, this.Rm)); }

  /** Every river as hops, upstream to downstream. */
  get rivers() { return this.courses.rivers; }

  /** The delta a lattice point lies on, and the height of its land there; or null. */
  deltaAt(q) {
    const index = (this.deltaIndex ??= this.#byCell(this.courses.deltas, (d) => [d.cell, ...d.arms.flatMap((a) => a.cells)]));
    if (!index.size) return null;
    for (const delta of index.get(this.grid.cellAt(q[0], q[1], q[2])) ?? []) {
      const z = deltaHeight(delta, q, this.Rm, this.noise);
      if (z !== null) return { delta, z };
    }
    return null;
  }

  /**
   * The courses that matter at a lattice point: the nearest river, and the course whose floodplain the point is deepest
   * into or nearest to. A hop split into a delta ends at its apex.
   */
  #courses(q) {
    const list = this.courses.near(this.grid.cellAt(q[0], q[1], q[2])), { river, shape } = this.found;
    river.seg = null; shape.seg = null;
    let nearest = Infinity, deepest = Infinity;
    for (const seg of list) {
      const d = courseDistance(seg, q, this.Rm, this.hit);
      if (d > VALLEY_REACH || (seg.until !== undefined && this.hit.t > seg.until)) continue;
      if (seg.river && d < nearest) { nearest = d; river.seg = seg; river.d = d; river.t = this.hit.t; }
      const into = d - seg.plain;
      if (into < deepest) { deepest = into; shape.seg = seg; shape.d = d; shape.t = this.hit.t; }
    }
    return this.found;
  }

  /**
   * How far a point really is from a course it is near: the warp squeezes and stretches the lattice, so the gap measured
   * there is taken back through the warp's slope at the point.
   */
  #trueDistance(p, q, seg, t, rough) {
    // measured truly wherever the course could shape the ground: past this, no squeeze of the warp brings it within reach
    if (rough > Math.max(600, (seg.wa + seg.wb) * 1.5, reachOf(seg) * SQUEEZE)) return rough;
    const foot = centreOf(seg, t, this.Rm), qx = q[0], qy = q[1], qz = q[2];
    const gx = qx - foot[0], gy = qy - foot[1], gz = qz - foot[2], step = 4, frame = tangentFrame(p);
    const e = this.warp.to(this.offset(p, step, 0, frame), [0, 0, 0], COURSE_RES), n = this.warp.to(this.offset(p, 0, step, frame), [0, 0, 0], COURSE_RES);
    // how the lattice moves for a metre east and a metre north
    const ax = (e[0] - qx) / step, ay = (e[1] - qy) / step, az = (e[2] - qz) / step, bx = (n[0] - qx) / step, by = (n[1] - qy) / step, bz = (n[2] - qz) / step;
    const aa = ax * ax + ay * ay + az * az, ab = ax * bx + ay * by + az * bz, bb = bx * bx + by * by + bz * bz;
    const ag = ax * gx + ay * gy + az * gz, bg = bx * gx + by * gy + bz * gz, det = aa * bb - ab * ab;
    if (!(det > 0)) return rough;
    return Math.hypot((ag * bb - bg * ab) / det, (bg * aa - ag * ab) / det);
  }

  /** The water level of a course at a share of one of its hops: the height of the channel the ground has there. */
  #levelAt(seg, t) {
    const x = lerp(seg.a[0], seg.b[0], t), y = lerp(seg.a[1], seg.b[1], t), z = lerp(seg.a[2], seg.b[2], t), l = Math.hypot(x, y, z);
    const D = this.drainage, height = D.height([x / l, y / l, z / l], Math.min(D.top, D.base + 6));
    return clamp(height, Math.min(seg.za, seg.zb), Math.max(seg.za, seg.zb));
  }

  /** The points of one hop at a given precision, for drawing: `emit(point)` runs from its start to its end. */
  trace(seg, res, emit) {
    if (!seg.bent) { emit(seg.a); emit(seg.b); return; } // stored lines are drawn as they are
    const end = seg.until ?? 1, finest = seg.swing ? Math.max(12, seg.wave / 12) : 60;
    // halvings, so a coarser drawing uses a subset of a finer drawing's points
    const halvings = clamp(Math.ceil(Math.log2((seg.length * end) / Math.max(res, finest))), 0, 11), n = 2 ** halvings;
    // undoing the warp is the costly part, and the map draws the same hops frame after frame: each is remembered
    const drawn = (seg.drawn ??= []);
    let points = drawn[halvings];
    if (!points) {
      points = [];
      for (let k = 0; k <= n; k++) points.push(this.warp.from(centreOf(seg, (k / n) * end, this.Rm), COURSE_RES));
      drawn[halvings] = points;
    }
    for (const p of points) emit(p);
  }

  /* ---------- roads ---------- */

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

  /** Does water at least `width` metres wide, river or stream, run within `within` metres? */
  waterNear(p, within, width) {
    const q = this.warp.to(p, this.q, COURSE_RES), { shape, river } = this.#courses(q);
    return [river, shape].some((f) => f.seg && f.d < within && f.seg.wb >= width);
  }

  /**
   * The nearest river or road within `within` metres.
   * @returns {{d:number, seg:object, t:number}|null} distance in metres to the centre line
   */
  nearestLine(kind, p, within, res = 0) {
    if (kind === 'river') {
      const q = this.warp.to(p, this.q, COURSE_RES), { river } = this.#courses(q);
      if (!river.seg) return null;
      const d = this.#trueDistance(p, q, river.seg, river.t, river.d);
      return d < within ? { d, seg: river.seg, t: river.t } : null;
    }
    const best = { d: within / this.Rm, t: 0, seg: null };
    const index = (this.roadIndex ??= this.#roadBuckets());
    for (const seg of index.map.get(index.key(addressOf(index.level, p[0], p[1], p[2]))) ?? []) {
      const d = chordDist(p, seg.a, seg.b, this.hit);
      if (d < best.d) { best.d = d; best.t = this.hit.t; best.seg = seg; }
    }
    if (!best.seg) return null;
    best.d *= this.Rm;
    return best;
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
    if (this.cleared?.some((c) => p[0] * c.p[0] + p[1] * c.p[1] + p[2] * c.p[2] > c.cos)) return;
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
   * @returns {{z:number, water:number, depth:number, level:number, riverDist:number, riverWidth:number, flowWidth:number,
   *   plain:boolean, delta:boolean}} `riverDist` and `riverWidth` are of the nearest river; `flowWidth` of the running
   *   water the point is in; `plain` marks a floodplain
   */
  natural(p, res = 10, out = {}) {
    const brook = res < BROOKS_FROM ? this.brook : null;
    let z = this.ground(p, res, brook);
    let water = WATER.NONE, level = 0;
    out.riverDist = Infinity; out.riverWidth = 0; out.flowWidth = 0; out.plain = false; out.delta = false;
    const q = this.warp.to(p, this.q, res);
    // a great river builds land out into the sea
    const fan = this.wet && z < 2.5 ? this.deltaAt(q) : null;
    if (fan) { z = Math.max(z, fan.z); out.delta = true; }
    if (this.wet && z <= 0) water = WATER.SEA;
    const lake = water ? null : this.lakeAt(p, z);
    if (lake) { water = WATER.LAKE; level = lake.surface; z = Math.min(z, lake.surface - 0.5 - (lake.weight - 0.3) * 6); }
    if (!water) {
      const c = this.warp.to(p, this.wq, COURSE_RES), { river, shape } = this.#courses(c);
      if (river.seg) {
        out.riverDist = this.#trueDistance(p, c, river.seg, river.t, river.d);
        out.riverWidth = lerp(river.seg.wa, river.seg.wb, river.t);
      }
      if (shape.seg) {
        const { seg, t } = shape, d = seg === river.seg ? out.riverDist : this.#trueDistance(p, c, seg, t, shape.d);
        if (d < reachOf(seg)) {
          const surface = this.#levelAt(seg, t), shaped = shapeByCourse({ seg, t, d }, surface, z);
          // a stream narrower than the question is asked at is a valley with no water to be seen
          if (shaped.wet && (seg.river || shaped.width >= res * 0.7)) { water = seg.river ? WATER.RIVER : WATER.STREAM; level = surface; out.flowWidth = shaped.width; }
          // the shaping dies away before the farthest it is looked for, so no edge is left there
          z = lerp(shaped.z, z, smoothstep(VALLEY_REACH * 0.75, VALLEY_REACH, shape.d)); out.plain = shaped.plain;
        }
      }
      // a brook narrower than the question is asked at would show only as a line of pocks, and is left out
      if (!water && brook && brook.q >= STREAM_FLOW && channelWidth(brook.q) >= res * 0.5) {
        const width = channelWidth(Math.min(brook.q, BROOK_FLOW)), half = width / 2, plain = width * 5;
        if (brook.d <= half && width >= res * 0.7) { water = WATER.STREAM; level = brook.z + 0.15; z = brook.z - clamp(width * 0.08, 0.15, 1.5); out.flowWidth = width; }
        else if (brook.d < plain) { z = Math.min(z, lerp(brook.z + 0.25, z, smoothstep(half, plain, brook.d))); out.plain ||= brook.d < width * 2; }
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

  /**
   * What the land is at a point, in words: the one answer the inspector, and anything else that asks, gives.
   * @returns {string}
   */
  landform(p) {
    const s = this.natural(p, 8, {}), W = this.W;
    if (s.water === WATER.SEA) return 'sea floor';
    if (s.water === WATER.LAKE) return 'lake';
    if (s.water === WATER.RIVER) return 'river channel';
    if (s.water === WATER.STREAM) return 'stream';
    const q = this.warp.to(p, this.q, 8), on = this.volcanoAt(p, q);
    if (on) return on.d < on.v.crater ? 'volcanic crater' : 'slopes of a volcano';
    if (s.delta) return 'river delta';
    if (s.plain) return 'floodplain';
    if (this.#sand(p) > 0.5) return 'dune field';
    const slope = this.slope(p, 40), frame = tangentFrame(p);
    let around = 0, sea = false;
    for (let k = 0; k < 8; k++) {
      const spot = this.offset(p, Math.cos((k * Math.PI) / 4) * 250, Math.sin((k * Math.PI) / 4) * 250, frame), z = this.ground(spot, 30);
      around += z / 8; sea ||= this.wet && z <= 0;
    }
    if (sea && s.z < 4) return 'shore';
    if (sea && slope > 0.4) return 'sea cliff';
    if (slope > 0.7) return 'crag';
    const stands = s.z - this.ground(p, 30), high = s.z - around;
    if (high > 9 + stands) return s.z > 1500 ? 'mountain ridge' : 'ridge';
    if (high < -9) return 'valley floor';
    if (slope > 0.15) return 'hillside';
    return s.z > 1800 && W.slope[this.cellOf(p)] < 0.02 ? 'high plateau' : slope > 0.04 ? 'rolling ground' : 'plain';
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
