/**
 * Ground grown from its drainage, down to metres.
 *
 * The simulation says, for each of its cells, how high it is, which neighbour its water goes to and how much water that
 * is. Each finer level of the hex lattice adds a point in the middle of every edge:
 *
 *  - on an edge that water runs along, the point lies between the two heights, so the channel only falls, and carries the
 *    same water on;
 *  - on any other edge it is raised or roughened into hillside and ridge, always above the lower end, which it drains to,
 *    carrying the water of its own small catchment. Its starting height leans on the two points across the edge as well as
 *    the two ends (the edge rule of Loop subdivision), so that the edges of coarser levels do not stand out as creases.
 *
 * So every point of every level has somewhere lower to send its water: valleys branch into smaller valleys all the way
 * down, ridges lie between them, there are no hollows except where the simulation holds a lake, and every channel, from a
 * great river to a brook, knows how much water it carries. A point depends only on the points it was set between, so it is
 * the same whatever asks for it, in any order, and a coarser question gives the same ground with less in it (Kelley, Malin
 * and Nielson, 1988, did this for a single basin).
 *
 * The lattice is read through a smooth seeded bend (`Warp`), so that channels wind and no direction of the lattice shows.
 * Rivers are drawn along the same lines through the same bend.
 */
import { Noise } from '../kernel/noise.js';
import { Rng } from '../kernel/rng.js';
import { FACES, VERTICES, FACE_INV, faceOf, canonical, addressOf, spacingKm } from '../kernel/hexgrid.js';
import { hashInt, unit, saltOf } from '../network/geometry.js';
import { clamp } from '../kernel/math.js';
import { PointMap } from '../kernel/pointmap.js';

/* ---------- the bend ---------- */

/**
 * Bends of finer and finer wavelength, applied one after another. Each wavelength is this share of the one before, and
 * each pushes at most about this share of its wavelength: small enough that no one bend turns the ground over, so the whole
 * never does, yet together enough to hide the lattice at every scale down to a field.
 */
const OCTAVES = 8, FINER = 0.47, PUSH = 0.085;
/** How closely a bend is undone: radians (about 10 cm on an Earth-sized world), in at most this many tries. */
const CLOSE = 2e-8, TRIES = 32;

export class Warp {
  /** @param {object} W a world with its grid and seed */
  constructor(W) {
    this.noise = new Noise(new Rng(`${W.params.seed}:warp`));
    this.step = W.grid.step; // radians between simulation cells
    this.tmp = [0, 0, 0];
    // the last point asked and its answer, for each number of bends: three coordinates in, three out
    this.memo = new Float64Array((OCTAVES + 1) * 6).fill(NaN);
    this.wave = Array.from({ length: OCTAVES }, (_, o) => this.step * 1.1 * FINER ** o);
    // the furthest each bend can matter, metres
    this.reach = this.wave.map((w) => w * PUSH * W.grid.R * 1000);
  }

  /** The push of one bend at a point. */
  #push(o, p, out) {
    const wave = this.wave[o], f = 1 / wave, a = wave * PUSH;
    this.noise.noise3(p[0] * f + o * 7.1, p[1] * f + o * 5.3, p[2] * f + o * 3.7, out);
    out[0] *= a; out[1] *= a; out[2] *= a;
    return out;
  }

  /** How many bends can move anything by as much as half of `res` metres. */
  #count(res) {
    let count = OCTAVES;
    while (count > 2 && this.reach[count - 1] < res / 2) count--;
    return count;
  }

  /**
   * Where a point of the planet falls on the lattice. Asked for features of `res` metres, bends too fine to move anything
   * by half of that are left out.
   */
  to(p, out = [0, 0, 0], res = 0) {
    const w = this.tmp, memo = this.memo, count = this.#count(res), at = count * 6;
    let x = p[0], y = p[1], z = p[2];
    // the same point asked twice in a row (ground, then lake, then colour) is bent once
    if (x === memo[at] && y === memo[at + 1] && z === memo[at + 2]) { out[0] = memo[at + 3]; out[1] = memo[at + 4]; out[2] = memo[at + 5]; return out; }
    memo[at] = x; memo[at + 1] = y; memo[at + 2] = z;
    out[0] = x; out[1] = y; out[2] = z;
    for (let o = 0; o < count; o++) {
      this.#push(o, out, w);
      x = out[0] + w[0]; y = out[1] + w[1]; z = out[2] + w[2];
      const l = Math.sqrt(x * x + y * y + z * z);
      out[0] = x / l; out[1] = y / l; out[2] = z / l;
    }
    memo[at + 3] = out[0]; memo[at + 4] = out[1]; memo[at + 5] = out[2];
    return out;
  }

  /** The point of the planet that falls on a point of the lattice: the bends undone, the finest first. */
  from(q, res = 0) {
    const w = this.tmp, p = [q[0], q[1], q[2]];
    for (let o = this.#count(res) - 1; o >= 0; o--) {
      const ax = p[0], ay = p[1], az = p[2];
      for (let k = 0; k < TRIES; k++) {
        this.#push(o, p, w);
        // where this guess lands, and the guess moved back by what it misses by
        const lx = p[0] + w[0], ly = p[1] + w[1], lz = p[2] + w[2], m = Math.sqrt(lx * lx + ly * ly + lz * lz);
        const x = p[0] + ax - lx / m, y = p[1] + ay - ly / m, z = p[2] + az - lz / m, l = Math.sqrt(x * x + y * y + z * z);
        const moved = Math.abs(x / l - p[0]) + Math.abs(y / l - p[1]) + Math.abs(z / l - p[2]);
        p[0] = x / l; p[1] = y / l; p[2] = z / l;
        if (moved < CLOSE) break;
      }
    }
    return p;
  }
}

const warps = new WeakMap();
export function warpOf(W) {
  let w = warps.get(W);
  if (!w) { w = new Warp(W); warps.set(W, w); }
  return w;
}

/* ---------- the ground ---------- */

/** The finest level is the last whose points are at least this far apart, metres. */
const FINEST = 12;
/** Points remembered before the memory is cleared; they are cheap to make again. */
const KEEP = 600000;
/** Cubic metres a second from a millimetre of runoff a year off a square metre. */
const FLOW = 1e-3 / 3.156e7;
/** The six directions of the lattice, in order round a point. */
const STEPS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];

/** The first half of a point's key: its level, face and first lattice coordinate. The second half is j. */
const head = (level, face, i) => (level << 26) | (face << 21) | i;

/** The points made so far, in typed arrays: far quicker to make and to throw away than an object apiece. */
class Points {
  constructor(capacity) {
    this.n = 0;
    this.grow(capacity);
  }

  grow(capacity) {
    const next = (Type, old) => { const a = new Type(capacity); if (old) a.set(old); return a; };
    this.z = next(Float64Array, this.z); // height, metres
    this.rough = next(Float32Array, this.rough); // how far ground set from here can stand out, metres
    this.wet = next(Float32Array, this.wet); // runoff, mm a year
    this.q = next(Float32Array, this.q); // water leaving toward `down`, m³/s
    this.fine = next(Uint8Array, this.fine); // that water's channel began below the simulation's level
    this.face = next(Uint8Array, this.face); this.i = next(Int32Array, this.i); this.j = next(Int32Array, this.j);
    // where its water goes, as an address of the same level; df is 255 where it goes nowhere
    this.df = next(Uint8Array, this.df); this.di = next(Int32Array, this.di); this.dj = next(Int32Array, this.dj);
    this.capacity = capacity;
  }

  add() {
    if (this.n === this.capacity) this.grow(this.capacity * 2);
    return this.n++;
  }
}

export class Drainage {
  /**
   * @param {object} W a simulated world
   * @param {Float32Array} relief how far the ground of each cell can differ from its neighbours, metres
   */
  constructor(W, relief) {
    const g = W.grid;
    this.W = W; this.g = g; this.relief = relief;
    this.sea = W.params.hasOceans;
    this.base = g.level;
    this.salt = saltOf(W.params.seed);
    this.top = Math.max(this.base, Math.min(20, Math.floor(Math.log2((spacingKm(0, g.R) * 1000) / FINEST))));
    this.spacing0 = spacingKm(0, g.R) * 1000;
    this.map = new PointMap();
    this.points = new Points(4096);
  }

  /** The level that resolves features of `res` metres. */
  levelFor(res) { return clamp(Math.floor(Math.log2(this.spacing0 / Math.max(res, FINEST))), this.base, this.top); }

  /** Forget the points made, once there are very many: only ever between questions, never in the middle of one. */
  #tidy() {
    if (this.points.n < KEEP) return;
    this.map.clear();
    this.points.n = 0;
  }

  /** The unit vector of a lattice point. */
  #vec(level, face, i, j) {
    const n = 2 ** level, [va, vb, vc] = FACES[face], A = VERTICES[va], B = VERTICES[vb], C = VERTICES[vc], k = n - i - j;
    const x = A[0] * k + B[0] * i + C[0] * j, y = A[1] * k + B[1] * i + C[1] * j, z = A[2] * k + B[2] * i + C[2] * j, l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  }

  /** Send point `n`'s water to a canonical address of its level. */
  #drain(n, face, i, j) {
    const P = this.points;
    P.df[n] = face; P.di[n] = i; P.dj[n] = j;
  }

  /** Does point `a`'s water go to point `b` (of the same level)? */
  #runs(a, b) {
    const P = this.points;
    return P.df[a] === P.face[b] && P.di[a] === P.i[b] && P.dj[a] === P.j[b];
  }

  /** A new point of a level at a canonical address, not yet draining anywhere. */
  #new(level, face, i, j) {
    const P = this.points, n = P.add();
    P.face[n] = face; P.i[n] = i; P.j[n] = j; P.df[n] = 255; P.q[n] = 0; P.fine[n] = 0;
    this.map.add(head(level, face, i), j, n);
    return n;
  }

  /** A cell of the simulation: the ground the finer levels grow from. */
  #root(face, i, j) {
    const g = this.g, W = this.W, side = g.n + 1, c = g.atlas[face * side * side + j * side + i];
    const sea = this.sea && W.elev[c] <= 0, lake = !sea && W.lake?.[c] >= 0 && W.lakeDepth[c] > 0;
    const n = this.#new(this.base, face, i, j), P = this.points;
    // hollows the water filled without making a lake are filled; a lake keeps its bed
    P.z[n] = sea || lake ? W.elev[c] : W.filled?.[c] ?? W.elev[c];
    P.rough[n] = this.relief[c];
    P.wet[n] = W.runoff?.[c] ?? 0;
    const r = !sea && W.flowTo?.[c] >= 0 ? W.flowTo[c] : -1;
    if (r >= 0) { this.#drain(n, g.face[r], g.ci[r], g.cj[r]); this.points.q[n] = W.discharge?.[c] ?? 0; }
    return n;
  }

  /** The point at any address of a level: most are away from the face edges and already canonical. */
  #at(level, face, i, j) {
    if (!(i > 0 && j > 0 && i + j < 1 << level)) ({ face, i, j } = canonical(level, face, i, j));
    const n = this.map.get(head(level, face, i), j);
    return n >= 0 ? n : this.#make(level, face, i, j);
  }

  /** The point half way between two neighbouring points of `level - 1`, as a canonical address of `level`. */
  #between(level, af, ai, aj, bf, bi, bj) {
    if (af === bf) return canonical(level, af, ai + bi, aj + bj);
    const p = this.#vec(level - 1, af, ai, aj), q = this.#vec(level - 1, bf, bi, bj);
    return addressOf(level, p[0] + q[0], p[1] + q[1], p[2] + q[2]);
  }

  /** Make the point at a canonical address of a level. (The point arrays can grow in any call that makes a point.) */
  #make(level, face, i, j) {
    if (level === this.base) return this.#root(face, i, j);
    const oddI = i & 1, oddJ = j & 1, up = level - 1;
    if (!oddI && !oddJ) { // a point of the level above: the same height and water, going half as far
      const a = this.#at(up, face, i / 2, j / 2), n = this.#new(level, face, i, j), P = this.points;
      P.z[n] = P.z[a]; P.rough[n] = P.rough[a]; P.wet[n] = P.wet[a]; P.q[n] = P.q[a]; P.fine[n] = P.fine[a];
      if (P.df[a] !== 255) {
        const d = this.#between(level, P.face[a], P.i[a], P.j[a], P.df[a], P.di[a], P.dj[a]);
        this.#drain(n, d.face, d.i, d.j);
      }
      return n;
    }
    // the two it is set between, along the lattice direction its parity says
    const di = oddI ? 1 : 0, dj = oddJ ? 1 : 0, flip = oddI && oddJ ? -1 : 1;
    const pi = (i - di * flip) / 2, pj = (j - dj) / 2, a = this.#at(up, face, pi, pj), b = this.#at(up, face, pi + di * flip, pj + dj);
    const h = hashInt(hashInt(face * 2 ** 21 + i, j), this.salt + level), u = unit(h), u2 = unit(hashInt(h, 97));
    let P = this.points;
    const rough = (P.rough[a] + P.rough[b]) / 2, wet = (P.wet[a] + P.wet[b]) / 2;
    const ab = this.#runs(a, b), ba = !ab && this.#runs(b, a);
    if (ab || ba) { // water runs along this edge: the channel stays between its ends
      const lower = ab ? b : a, higher = ab ? a : b, n = this.#new(level, face, i, j);
      P = this.points;
      P.z[n] = P.z[lower] + (P.z[higher] - P.z[lower]) * (0.18 + 0.64 * u);
      P.rough[n] = rough; P.wet[n] = wet; P.q[n] = P.q[higher]; P.fine[n] = P.fine[higher];
      this.#drain(n, P.face[lower], P.i[lower] * 2, P.j[lower] * 2);
      return n;
    }
    const lower = P.z[a] <= P.z[b] ? a : b, drowned = this.sea && P.z[a] <= 0 && P.z[b] <= 0;
    const mean = drowned ? (P.z[a] + P.z[b]) / 2 : this.#smoothed(up, face, pi, pj, di * flip, dj, a, b);
    const n = this.#new(level, face, i, j);
    P = this.points;
    // how much a new point can stand out falls with the spacing, a little faster than in proportion
    const amp = rough * (0.75 + 0.5 * u2) * Math.pow(2, -(up - this.base) * 0.86);
    P.rough[n] = rough; P.wet[n] = wet;
    if (drowned) { P.z[n] = mean + amp * (u - 0.5) * 0.6; return n; }
    // a shore point may fall either side of the water; elsewhere it stands above the lower end, which it drains to
    P.z[n] = this.sea && P.z[lower] <= 0 ? mean + amp * (u - 0.5) * 0.5 : Math.max(mean + amp * (u * 0.95 - 0.2), P.z[lower] + amp * 0.03 + 0.02);
    this.#drain(n, P.face[lower], P.i[lower] * 2, P.j[lower] * 2);
    // its own catchment is about the ground of one point of its level
    const spacing = this.spacing0 / 2 ** level;
    P.q[n] = wet * FLOW * spacing * spacing * 0.9; P.fine[n] = 1;
    return n;
  }

  /**
   * The starting height of a point set on the edge from (i, j) toward (di, dj): three parts each end to one part each of
   * the two points that make triangles with the edge. At the edge of an icosahedron face, where those are on another face,
   * it is the mean of the ends.
   */
  #smoothed(level, face, i, j, di, dj, a, b) {
    const k = di === 1 ? (dj === 0 ? 0 : 5) : di === 0 ? 1 : 2, n = 2 ** level;
    let across = 0;
    for (const turn of [1, 5]) {
      const s = STEPS[(k + turn) % 6], x = i + s[0], y = j + s[1];
      if (x < 0 || y < 0 || x + y > n) return (this.points.z[a] + this.points.z[b]) / 2;
      const c = this.#at(level, face, x, y);
      across += this.points.z[c];
    }
    return (3 * (this.points.z[a] + this.points.z[b]) + across) / 8;
  }

  /** The point at a canonical address of a level: its height, its water and where that goes. */
  point(level, a) {
    this.#tidy();
    const n = this.#at(level, a.face, a.i, a.j), P = this.points;
    return { face: P.face[n], i: P.i[n], j: P.j[n], z: P.z[n], q: P.q[n], fine: !!P.fine[n], down: P.df[n] === 255 ? null : { face: P.df[n], i: P.di[n], j: P.dj[n] } };
  }

  /**
   * The ground at a point of the lattice (already bent), as `level` resolves it. With `brook`, also the nearest channel
   * begun below the simulation's level along a side of the triangle the point is in.
   * @param {{d:number, q:number, z:number}} [brook] filled with the distance to it (metres, Infinity for none), the water
   *   it carries (m³/s) and the height of its bed there
   * @returns {number} height, metres
   */
  height(point, level, brook = null) {
    this.#tidy();
    const f = faceOf(point[0], point[1], point[2]), n = 2 ** level, o = f * 9, M = FACE_INV;
    const a = M[o] * point[0] + M[o + 1] * point[1] + M[o + 2] * point[2], b = M[o + 3] * point[0] + M[o + 4] * point[1] + M[o + 5] * point[2], c = M[o + 6] * point[0] + M[o + 7] * point[1] + M[o + 8] * point[2];
    const s = n / (a + b + c), u = clamp(b * s, 0, n), w = clamp(c * s, 0, n - u);
    const i = Math.min(Math.floor(u), n - 1), j = Math.max(0, Math.min(Math.floor(w), n - 1 - i));
    const fu = u - i, fw = w - j;
    let x, y, v, wx, wy, wv;
    if (fu + fw <= 1 || i + j >= n - 1) {
      x = this.#at(level, f, i, j); y = this.#at(level, f, i + 1, j); v = this.#at(level, f, i, j + 1);
      wy = clamp(fu, 0, 1); wv = clamp(fw, 0, 1 - wy); wx = 1 - wy - wv;
    } else {
      x = this.#at(level, f, i + 1, j + 1); y = this.#at(level, f, i, j + 1); v = this.#at(level, f, i + 1, j);
      wx = fu + fw - 1; wy = 1 - fu; wv = 1 - fw;
    }
    const P = this.points, height = P.z[x] * wx + P.z[y] * wy + P.z[v] * wv;
    if (brook) {
      brook.d = Infinity; brook.q = 0; brook.z = 0;
      // the distance to the side opposite a corner is that corner's weight times the triangle's height
      const tall = (this.spacing0 / n) * 0.866;
      this.#side(brook, y, v, wy, wv, wx * tall);
      this.#side(brook, v, x, wv, wx, wy * tall);
      this.#side(brook, x, y, wx, wy, wv * tall);
    }
    return height;
  }

  /** Note the side from point `a` to point `b` if a brook runs along it and it is the nearest yet. */
  #side(brook, a, b, wa, wb, d) {
    if (d >= brook.d) return;
    const P = this.points, up = this.#runs(a, b) ? a : this.#runs(b, a) ? b : -1;
    if (up < 0 || !P.fine[up]) return;
    brook.d = d; brook.q = P.q[up];
    brook.z = wa + wb > 0 ? (P.z[a] * wa + P.z[b] * wb) / (wa + wb) : P.z[a];
  }
}
