/**
 * The water courses of the surface: every river and stream of the simulation's drainage, with the shape water gives the
 * ground along it.
 *
 * Every land cell that passes water on is one hop of a course, a river where the network says so and a stream where the
 * water is less; the brooks begun below the simulation's level come with the ground itself (drainage.js). A course:
 *
 *  - winds where it falls gently, in bends about eleven widths long, as rivers on soft ground do;
 *  - lies in a floodplain, wide where the fall is slight and narrow where it is steep, which opens into the hillsides;
 *  - splits into a delta where a great river meets the sea with little fall, and builds low land there.
 *
 * Courses are straight on the lattice and bent with it, so their meanders are added there too.
 */
import { clamp, lerp, smoothstep } from '../kernel/math.js';
import { hashInt, unit, riverWidth, channelWidth } from '../network/geometry.js';

/** The least water that makes a stream rather than a damp hollow, m³/s. */
export const STREAM_FLOW = 0.04;
/** The most a brook carries: anything greater is a course of the simulation. Under 6 m wide, so a road culverts it. */
export const BROOK_FLOW = 2;
/** The fall, metres a metre, above which a course runs straight, and below which it winds fully. */
const STRAIGHT = 0.002, WINDING = 0.0004;
/** Bends are about this many widths long. */
const BEND = 11;
/** The farthest a course shapes the ground about it, metres on the lattice. */
export const VALLEY_REACH = 5200;

/** The widest the sides of a narrow-floored valley spread, metres. */
const SIDES = 700;

/** How far from its centre line a hop's floodplain and valley sides can reach, metres. */
export const reachOf = (seg) => seg.plain + Math.max(seg.plain * 1.2, SIDES);

const unitize = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };

/** One hop of a course, from a lattice point to a lattice point. `za`, `zb` are the water heights at its ends. */
function hop(a, b, za, zb, wa, wb, river, key, Rm) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * Rm, fall = length > 0 ? Math.max(0, za - zb) / length : 0;
  const width = (wa + wb) / 2, winding = width >= 6 ? smoothstep(STRAIGHT, WINDING, fall) : 0;
  const wave = width * BEND, swing = winding * Math.min(width * 1.2, wave * 0.1);
  // across the course, a unit step to one side along the ground
  const m = unitize(a[0] + b[0], a[1] + b[1], a[2] + b[2]), d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const side = unitize(m[1] * d[2] - m[2] * d[1], m[2] * d[0] - m[0] * d[2], m[0] * d[1] - m[1] * d[0]);
  // a floodplain is wide where the water has little fall to spend, and holds all the bends
  const spread = lerp(1.5, 12, smoothstep(0.006, 0.0003, fall)), plain = Math.max(Math.min(width * spread, 3500), swing * 1.4 + width);
  return { a, b, za, zb, wa, wb, river, length, fall, wave, swing, phase: unit(hashInt(key, 5)) * Math.PI * 2, side, plain, bent: true, order: 0, cells: null };
}

/** How far a winding course stands to the side of its hop, metres, `s` metres along, and how fast that changes. */
function swingAt(seg, s) {
  if (!seg.swing) return [0, 0];
  // the bends die away at the ends, so that hops meet
  const taper = Math.min(1, s / seg.wave, (seg.length - s) / seg.wave), k = (Math.PI * 2) / seg.wave;
  return [seg.swing * taper * Math.sin(k * s + seg.phase), seg.swing * taper * k * Math.cos(k * s + seg.phase)];
}

/** The lattice point of a course's centre line at share `t` of a hop. */
export function centreOf(seg, t, Rm) {
  const [off] = swingAt(seg, t * seg.length), k = off / Rm;
  return unitize(lerp(seg.a[0], seg.b[0], t) + seg.side[0] * k, lerp(seg.a[1], seg.b[1], t) + seg.side[1] * k, lerp(seg.a[2], seg.b[2], t) + seg.side[2] * k);
}

/** How far a lattice point is from a hop's winding centre line, metres, and the share along the hop. */
export function courseDistance(seg, p, Rm, out) {
  const { a, b } = seg, dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], px = p[0] - a[0], py = p[1] - a[1], pz = p[2] - a[2];
  const l2 = dx * dx + dy * dy + dz * dz, t = l2 > 0 ? clamp((px * dx + py * dy + pz * dz) / l2, 0, 1) : 0;
  const ex = px - dx * t, ey = py - dy * t, ez = pz - dz * t;
  out.t = t;
  if (!seg.swing || t <= 0 || t >= 1) return Math.sqrt(ex * ex + ey * ey + ez * ez) * Rm;
  const across = (ex * seg.side[0] + ey * seg.side[1] + ez * seg.side[2]) * Rm, [off, slope] = swingAt(seg, t * seg.length);
  return Math.abs(across - off) / Math.sqrt(1 + slope * slope);
}

/**
 * The courses of a world. A hop is made when something first asks about the ground near it, so that a world, or a worker
 * drawing one corner of it, pays only for what it looks at.
 */
export class Courses {
  /** @param {object} W @param {number} Rm radius in metres */
  constructor(W, Rm) {
    this.W = W; this.Rm = Rm;
    this.made = new Map(); // cell → the hops that leave it
    this.around = new Map(); // cell → the hops that can be found from it
  }

  #hop(c) {
    const W = this.W, g = W.grid, wet = W.params.hasOceans, r = W.flowTo?.[c] ?? -1, q = W.discharge?.[c] ?? 0;
    if (r < 0 || q < STREAM_FLOW || (wet && W.elev[c] <= 0)) return null;
    const river = W.riverOrder[c] > 0, mouth = wet && W.elev[r] <= 0;
    const za = Math.max(W.filled[c], 0.3), zb = mouth ? 0 : Math.min(za, Math.max(W.filled[r], 0.3));
    const width = river ? riverWidth : channelWidth;
    const wa = width(q), wb = Math.max(wa, width(mouth || !(W.discharge[r] > 0) ? q : W.discharge[r]));
    const seg = hop([g.x[c], g.y[c], g.z[c]], [g.x[r], g.y[r], g.z[r]], za, zb, wa, wb, river, c, this.Rm);
    seg.cells = [c, r]; seg.order = W.riverOrder[c];
    return seg;
  }

  /** The hop that leaves a cell, with the arms of its delta where it has one. */
  from(c) {
    let out = this.made.get(c);
    if (out) return out;
    const stem = this.#hop(c);
    out = stem ? [stem] : [];
    const delta = stem && this.#delta(stem);
    if (delta) out.push(...delta.arms);
    this.made.set(c, out);
    return out;
  }

  /** A great river with little fall left drops its load where it meets the sea, and splits across it. */
  #delta(seg) {
    const W = this.W, g = W.grid, [c, r] = seg.cells;
    if (!seg.river || !(W.params.hasOceans && W.elev[r] <= 0) || W.discharge[c] < (W.riverThreshold ?? Infinity) * 3 || seg.fall >= 0.0012) return null;
    const Rm = this.Rm, reach = clamp(seg.wa * 28, 2500, 14000), from = Math.max(0, 1 - (reach * 0.8) / seg.length), apex = centreOf(seg, from, Rm);
    const level = lerp(seg.za, seg.zb, from), along = unitize(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1], seg.b[2] - seg.a[2]);
    const arms = [-0.62, 0.05, 0.58].map((angle, k) => {
      const a = angle + (unit(hashInt(c, k + 31)) - 0.5) * 0.25, len = (reach * (0.85 + 0.3 * unit(hashInt(c, k + 47)))) / Rm;
      const end = unitize(apex[0] + (along[0] * Math.cos(a) + seg.side[0] * Math.sin(a)) * len, apex[1] + (along[1] * Math.cos(a) + seg.side[1] * Math.sin(a)) * len, apex[2] + (along[2] * Math.cos(a) + seg.side[2] * Math.sin(a)) * len);
      const arm = hop(apex, end, level, 0, seg.wa * 0.5, seg.wa * 0.62, true, c * 3 + k, Rm);
      arm.cells = [c, g.cellAt(end[0], end[1], end[2])]; arm.order = seg.order;
      return arm;
    });
    seg.until = from; // past its apex the river is its arms
    return { apex, along, reach, cell: c, arms };
  }

  /** The hops with an end within a cell of `cell`: those that can shape the ground there. */
  near(cell) {
    let list = this.around.get(cell);
    if (list) return list;
    const g = this.W.grid, close = new Set([cell, ...g.neighbours(cell)]), from = new Set(close);
    for (const c of close) for (const j of g.neighbours(c)) from.add(j);
    list = [];
    for (const c of from) for (const seg of this.from(c)) if (close.has(seg.cells[0]) || close.has(seg.cells[1])) list.push(seg);
    this.around.set(cell, list);
    return list;
  }

  /** Every river, as hops from upstream to downstream, delta arms among them. */
  get rivers() {
    if (!this.riverList) {
      const out = [];
      for (let c = 0; c < this.W.grid.N; c++) if (this.W.riverOrder[c] > 0) out.push(...this.from(c));
      this.riverList = out;
    }
    return this.riverList;
  }

  /** The deltas of the great rivers: {apex, along, reach, cell, arms}. */
  get deltas() {
    if (!this.deltaList) {
      const W = this.W, out = [], great = (W.riverThreshold ?? Infinity) * 3;
      for (let c = 0; c < W.grid.N; c++) {
        if (!(W.riverOrder[c] > 0) || W.discharge[c] < great || !(W.flowTo[c] >= 0) || W.elev[W.flowTo[c]] > 0) continue;
        const stem = this.#hop(c), delta = stem && this.#delta(stem);
        if (delta) out.push(delta);
      }
      this.deltaList = out;
    }
    return this.deltaList;
  }
}

/**
 * The height of delta land at a lattice point, or null where there is no delta: a fan opening seaward from the apex,
 * low, level and a little ragged at its front.
 */
export function deltaHeight(delta, p, Rm, noise) {
  const { apex, along, reach } = delta, x = p[0] - apex[0], y = p[1] - apex[1], z = p[2] - apex[2], d = Math.hypot(x, y, z) * Rm;
  const front = reach * (0.86 + 0.22 * noise.noise(p[0] * 900, p[1] * 900, p[2] * 900));
  if (d > front || (d > 300 && ((x * along[0] + y * along[1] + z * along[2]) * Rm) / d < 0.5)) return null;
  return lerp(2.4, 0.5, d / reach);
}

/**
 * The ground as a course shapes it, given the ground without it.
 * @param {{seg:object, t:number, d:number}} hit the course and how far from its centre line the point is, metres
 * @param {number} level the water's height there
 * @param {number} z the ground without the course
 * @returns {{z:number, wet:boolean, plain:boolean, width:number}} `wet` in the channel, `plain` on the floodplain
 */
export function shapeByCourse({ seg, t, d }, level, z) {
  const width = lerp(seg.wa, seg.wb, t), half = width / 2;
  if (d <= half) return { z: level - clamp(width * 0.03, 0.4, 14) * (1 - (d / half) ** 2) - 0.2, wet: true, plain: false, width };
  const plain = Math.max(seg.plain, half + 4);
  // the floodplain: nearly level, a little above the water, rising very slowly away from it
  const flat = level + 0.5 + (Math.min(d, plain) - half) * 0.0015;
  if (d < plain) return { z: flat, wet: false, plain: true, width };
  // and the valley side, from the edge of the plain up into the ground the hills would have had: the deeper the
  // valley, the farther its sides spread
  const side = Math.max(plain * 1.2, clamp(Math.abs(z - flat) * 2.5, 220, SIDES));
  if (d >= plain + side) return { z, wet: false, plain: false, width };
  // ground that would flood is held up beside the plain only, and let down again by the outer edge, so no step is left
  const w = smoothstep(plain, plain + side, d), held = Math.max(z, lerp(level + 0.6, z, w));
  return { z: lerp(flat, held, w), wet: false, plain: false, width };
}
