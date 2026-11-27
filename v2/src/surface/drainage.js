/**
 * Ground grown from its drainage, down to metres.
 *
 * The simulation says, for each of its cells, how high it is and which neighbour its water goes to. Each finer level of the
 * hex lattice adds a point in the middle of every edge:
 *
 *  - on an edge that water runs along, the point lies between the two heights, so the channel only falls;
 *  - on any other edge it is raised or roughened into hillside and ridge, always above the lower end, which it drains to.
 *    Its starting height leans on the two points across the edge as well as the two ends (the edge rule of Loop
 *    subdivision), so that the edges of coarser levels do not stand out as creases.
 *
 * So every point of every level has somewhere lower to send its water: valleys branch into smaller valleys all the way down,
 * ridges lie between them, and there are no hollows except where the simulation holds a lake. A point's height depends only
 * on the two it was set between, so it is the same whatever asks for it, in any order, and a coarser question gives the same
 * ground with less in it (Kelley, Malin and Nielson, 1988, did this for a single basin).
 *
 * The lattice is read through a smooth seeded bend (`Warp`), so that channels wind and no direction of the lattice shows.
 * Rivers are drawn along the same lines through the same bend.
 */
import { Noise } from '../kernel/noise.js';
import { Rng } from '../kernel/rng.js';
import { FACES, VERTICES, FACE_INV, faceOf, canonical, addressOf, spacingKm } from '../kernel/hexgrid.js';
import { hashInt, unit, saltOf } from '../network/geometry.js';
import { clamp } from '../kernel/math.js';

/* ---------- the bend ---------- */

/**
 * Bends of finer and finer wavelength, applied one after another. Each wavelength is this share of the one before, and
 * each pushes at most about this share of its wavelength: small enough that no one bend turns the ground over, so the whole
 * never does, yet together enough to hide the lattice at every scale down to a field.
 */
const OCTAVES = 8, FINER = 0.47, PUSH = 0.1;
/** How closely a bend is undone: radians (about 10 cm on an Earth-sized world), in at most this many tries. */
const CLOSE = 2e-8, TRIES = 32;

export class Warp {
  /** @param {object} W a world with its grid and seed */
  constructor(W) {
    this.noise = new Noise(new Rng(`${W.params.seed}:warp`));
    this.step = W.grid.step; // radians between simulation cells
    this.tmp = [0, 0, 0];
    this.last = [NaN, NaN, NaN]; this.lastTo = [0, 0, 0]; this.lastCount = 0;
    // the furthest each bend can matter, metres
    this.reach = Array.from({ length: OCTAVES }, (_, o) => this.step * 1.1 * FINER ** o * PUSH * W.grid.R * 1000);
  }

  /** The push of one bend at a point. */
  #push(o, p, out) {
    const n = this.noise, wave = this.step * 1.1 * FINER ** o, f = 1 / wave, a = wave * PUSH, x = p[0] * f, y = p[1] * f, z = p[2] * f;
    out[0] = a * n.noise(x + o * 7.1, y, z);
    out[1] = a * n.noise(x, y + o * 5.3 + 31.4, z);
    out[2] = a * n.noise(x, y, z + o * 3.7 + 62.8);
    return out;
  }

  /**
   * Where a point of the planet falls on the lattice. Asked for features of `res` metres, bends too fine to move anything
   * by half of that are left out.
   */
  to(p, out = [0, 0, 0], res = 0) {
    const w = this.tmp, last = this.last, known = this.lastTo;
    let x = p[0], y = p[1], z = p[2], count = OCTAVES;
    while (count > 2 && this.reach[count - 1] < res / 2) count--;
    // the answer last given serves if it was at least as fine
    if (x === last[0] && y === last[1] && z === last[2] && this.lastCount >= count) { out[0] = known[0]; out[1] = known[1]; out[2] = known[2]; return out; }
    last[0] = x; last[1] = y; last[2] = z; this.lastCount = count;
    out[0] = x; out[1] = y; out[2] = z;
    for (let o = 0; o < count; o++) {
      this.#push(o, out, w);
      x = out[0] + w[0]; y = out[1] + w[1]; z = out[2] + w[2];
      const l = Math.sqrt(x * x + y * y + z * z);
      out[0] = x / l; out[1] = y / l; out[2] = z / l;
    }
    known[0] = out[0]; known[1] = out[1]; known[2] = out[2];
    return out;
  }

  /** The point of the planet that falls on a point of the lattice: the bends undone, the finest first. */
  from(q, res = 0) {
    const w = this.tmp;
    let at = [q[0], q[1], q[2]], count = OCTAVES;
    while (count > 2 && this.reach[count - 1] < res / 2) count--;
    for (let o = count - 1; o >= 0; o--) {
      let p = at;
      for (let k = 0; k < TRIES; k++) {
        this.#push(o, p, w);
        // where this guess lands, and the guess moved back by what it misses by
        const lx = p[0] + w[0], ly = p[1] + w[1], lz = p[2] + w[2], m = Math.sqrt(lx * lx + ly * ly + lz * lz);
        const x = p[0] + at[0] - lx / m, y = p[1] + at[1] - ly / m, z = p[2] + at[2] - lz / m, l = Math.sqrt(x * x + y * y + z * z), next = [x / l, y / l, z / l];
        const moved = Math.abs(next[0] - p[0]) + Math.abs(next[1] - p[1]) + Math.abs(next[2] - p[2]);
        p = next;
        if (moved < CLOSE) break;
      }
      at = p;
    }
    return at;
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
const KEEP = 400000;

const id = (a) => a.face * 2 ** 40 + a.i * 2 ** 20 + a.j;
/** Where a point is remembered within its level: small enough, down to level 14, to be looked up quickly. */
const slot = (level, face, i, j) => (level <= 14 ? (face * 32768 + i) * 32768 + j : face * 2 ** 40 + i * 2 ** 20 + j);
/** The six directions of the lattice, in order round a point. */
const STEPS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];

export class Drainage {
  /**
   * @param {object} W a simulated world
   * @param {Float32Array} relief how far the ground of each cell can differ from its neighbours, metres
   */
  constructor(W, relief) {
    const g = W.grid;
    this.W = W; this.g = g; this.relief = relief;
    this.base = g.level;
    this.salt = saltOf(W.params.seed);
    this.top = Math.max(this.base, Math.min(20, Math.floor(Math.log2((spacingKm(0, g.R) * 1000) / FINEST))));
    this.spacing0 = spacingKm(this.base, g.R) * 1000;
    this.levels = Array.from({ length: this.top + 1 }, () => new Map());
    this.kept = 0;
  }

  /** The level that resolves features of `res` metres. */
  levelFor(res) { return clamp(Math.floor(Math.log2((spacingKm(0, this.g.R) * 1000) / Math.max(res, FINEST))), this.base, this.top); }

  /** The unit vector of a lattice point. */
  #vec(level, a) {
    const n = 2 ** level, [va, vb, vc] = FACES[a.face], A = VERTICES[va], B = VERTICES[vb], C = VERTICES[vc], k = n - a.i - a.j;
    const x = A[0] * k + B[0] * a.i + C[0] * a.j, y = A[1] * k + B[1] * a.i + C[1] * a.j, z = A[2] * k + B[2] * a.i + C[2] * a.j, l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  }

  /** A cell of the simulation: the ground the finer levels grow from. */
  #root(a) {
    const g = this.g, W = this.W, n = g.n, c = g.atlas[a.face * (n + 1) * (n + 1) + a.j * (n + 1) + a.i];
    const sea = W.params.hasOceans && W.elev[c] <= 0, lake = !sea && W.lake?.[c] >= 0 && W.lakeDepth[c] > 0;
    // hollows the water filled without making a lake are filled; a lake keeps its bed
    const z = sea || lake ? W.elev[c] : W.filled?.[c] ?? W.elev[c];
    const r = !sea && W.flowTo?.[c] >= 0 ? W.flowTo[c] : -1;
    return { face: a.face, i: a.i, j: a.j, z, rough: this.relief[c], down: r < 0 ? null : { face: g.face[r], i: g.ci[r], j: g.cj[r] } };
  }

  /** The point half way between two neighbouring points of `level - 1`, as an address of `level`. */
  #between(level, a, b) {
    if (a.face === b.face) return canonical(level, a.face, a.i + b.i, a.j + b.j);
    const p = this.#vec(level - 1, a), q = this.#vec(level - 1, b);
    return addressOf(level, p[0] + q[0], p[1] + q[1], p[2] + q[2]);
  }

  /**
   * The starting height of a point set on the edge from (i, j) toward (di, dj): three parts each end to one part each of
   * the two points that make triangles with the edge. At the edge of an icosahedron face, where those are on another face,
   * it is the mean of the ends.
   */
  #smoothed(level, face, i, j, di, dj, p, q) {
    const k = STEPS.findIndex(([x, y]) => x === di && y === dj), n = 2 ** level;
    let across = 0;
    for (const turn of [1, 5]) {
      const [x, y] = STEPS[(k + turn) % 6], a = i + x, b = j + y;
      if (a < 0 || b < 0 || a + b > n) return (p.z + q.z) / 2;
      across += this.#at(level, face, a, b).z;
    }
    return (3 * (p.z + q.z) + across) / 8;
  }

  /** The point at any address of a level: most are away from the face edges and already canonical, so nothing is made. */
  #at(level, face, i, j) {
    if (i > 0 && j > 0 && i + j < 1 << level) return this.levels[level].get(slot(level, face, i, j)) ?? this.point(level, { face, i, j });
    return this.point(level, canonical(level, face, i, j));
  }

  /** The point at a canonical address of a level: its height, how rough the ground is there, and where its water goes. */
  point(level, a) {
    const map = this.levels[level], key = slot(level, a.face, a.i, a.j);
    let v = map.get(key);
    if (v) return v;
    if (level === this.base) v = this.#root(a);
    else {
      const { face, i, j } = a, oddI = i & 1, oddJ = j & 1;
      if (!oddI && !oddJ) { // a point of the level above: the same height, its water going half as far
        const p = this.#at(level - 1, face, i / 2, j / 2);
        v = { face, i, j, z: p.z, rough: p.rough, down: p.down ? this.#between(level, p, p.down) : null };
      } else {
        // the two it is set between, along the lattice direction its parity says
        const di = oddI ? 1 : 0, dj = oddJ ? 1 : 0, flip = oddI && oddJ ? -1 : 1;
        const p = this.#at(level - 1, face, (i - di * flip) / 2, (j - dj) / 2);
        const q = this.#at(level - 1, face, (i + di * flip) / 2, (j + dj) / 2);
        const along = (x, y) => !!x.down && id(x.down) === id(y); // every address kept is the canonical one
        const h = hashInt(hashInt(face * 2 ** 21 + i, j), this.salt + level), u = unit(h), u2 = unit(hashInt(h, 97));
        const rough = (p.rough + q.rough) / 2 * (0.75 + 0.5 * u2);
        const child = (x) => ({ face: x.face, i: x.i * 2, j: x.j * 2 });
        const pq = along(p, q), qp = !pq && along(q, p);
        let z, down;
        if (pq || qp) { // water runs along this edge: the channel stays between its ends
          const hi = pq ? p : q, lo = pq ? q : p;
          z = lo.z + (hi.z - lo.z) * (0.18 + 0.64 * u);
          down = child(lo);
        } else {
          const lo = p.z <= q.z ? p : q, drowned = p.z <= 0 && q.z <= 0 && this.W.params.hasOceans;
          const mean = drowned ? (p.z + q.z) / 2 : this.#smoothed(level - 1, face, (i - di * flip) / 2, (j - dj) / 2, di * flip, dj, p, q);
          // how much a new point can stand out falls with the spacing, a little faster than in proportion
          const amp = rough * Math.pow(2, -(level - 1 - this.base) * 0.86);
          if (drowned) { z = mean + amp * (u - 0.5) * 0.6; down = null; }
          else {
            const shore = this.W.params.hasOceans && lo.z <= 0;
            z = shore ? mean + amp * (u - 0.5) * 0.5 : Math.max(mean + amp * (u * 0.95 - 0.2), lo.z + amp * 0.03 + 0.02);
            down = child(lo);
          }
        }
        v = { face, i, j, z, rough: (p.rough + q.rough) / 2, down };
      }
    }
    if (++this.kept > KEEP) { for (const m of this.levels) m.clear(); this.kept = 0; }
    this.levels[level].set(key, v);
    return v;
  }

  /** The height of the ground at a point of the lattice (already bent), as `level` resolves it. */
  height(q, level) {
    const f = faceOf(q[0], q[1], q[2]), n = 2 ** level, o = f * 9, M = FACE_INV;
    const a = M[o] * q[0] + M[o + 1] * q[1] + M[o + 2] * q[2], b = M[o + 3] * q[0] + M[o + 4] * q[1] + M[o + 5] * q[2], c = M[o + 6] * q[0] + M[o + 7] * q[1] + M[o + 8] * q[2];
    const s = n / (a + b + c), u = clamp(b * s, 0, n), w = clamp(c * s, 0, n - u);
    const i = Math.min(Math.floor(u), n - 1), j = Math.max(0, Math.min(Math.floor(w), n - 1 - i));
    const fu = u - i, fw = w - j, z = (di, dj) => this.#at(level, f, i + di, j + dj).z;
    if (fu + fw <= 1 || i + j >= n - 1) {
      const w1 = clamp(fu, 0, 1), w2 = clamp(fw, 0, 1 - w1);
      return z(0, 0) * (1 - w1 - w2) + z(1, 0) * w1 + z(0, 1) * w2;
    }
    return z(1, 1) * (fu + fw - 1) + z(0, 1) * (1 - fu) + z(1, 0) * (1 - fw);
  }
}
