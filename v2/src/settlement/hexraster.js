/**
 * The town plan's working raster: hexes laid over the plan frame (metres, x east, y south).
 *
 * On a simulated planet these are the planet's own hexes. The plan frame is the tangent plane at the town, and the map from
 * that plane to a face's lattice coordinates is a projective transform, exact in both directions, so every raster cell is a
 * real hex with a planet address and nothing is resampled between the town and the planet. A settlement with no planet gets
 * a plain regular hex lattice of the same kind.
 *
 * Cells are numbered 0..n-1; per-cell fields are typed arrays of length n. Cells whose centres fall just outside the frame
 * are included, so every point inside the frame has a cell.
 */
import { FACE_INV, faceOf, canonical, addressOf, latticeVec, tangentFrame, formatAddress, MAX_LEVEL } from '../kernel/hexgrid.js';
import { clamp } from '../kernel/math.js';

/** The six lattice steps, in order round a cell. */
export const STEPS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
const CORNERS = [[2 / 3, -1 / 3], [1 / 3, 1 / 3], [-1 / 3, 2 / 3], [-2 / 3, 1 / 3], [-1 / 3, -1 / 3], [1 / 3, -2 / 3]];
/** Centre spacing of a regular hex whose area is that of a square of side 1. */
const SPACING_PER_SIDE = Math.sqrt(2 / Math.sqrt(3));

function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  return [A / det, (c * h - b * i) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, (c * d - a * f) / det, C / det, (b * g - a * h) / det, (a * e - b * d) / det];
}

export class HexRaster {
  /**
   * @param {number[]} H  3×3 (row major): (x, y, 1) → (u·w, v·w, w), lattice coordinates u, v
   * @param {number} width  frame width, metres
   * @param {number} height
   * @param {{level:number, face:number}|null} planet
   */
  constructor(H, width, height, planet = null) {
    this.H = H; this.Hi = invert3(H); this.width = width; this.height = height; this.planet = planet;
    // the local geometry, measured at the middle of the frame
    const [u0, v0] = this.lattice(width / 2, height / 2);
    const at = (u, v) => this.point(u, v);
    const o = at(u0, v0), U = at(u0 + 1, v0), V = at(u0, v0 + 1);
    const ux = U[0] - o[0], uy = U[1] - o[1], vx = V[0] - o[0], vy = V[1] - o[1];
    const lengths = STEPS.map(([di, dj]) => Math.hypot(ux * di + vx * dj, uy * di + vy * dj));
    /** Mean and least distance between neighbouring centres, metres; cell area; side of the square of equal area. */
    this.d = lengths.reduce((a, b) => a + b, 0) / 6;
    this.minD = Math.min(...lengths);
    this.area = Math.abs(ux * vy - uy * vx);
    this.cs = Math.sqrt(this.area);

    const m = this.d * 1.2;
    const box = [[-m, -m], [width + m, -m], [width + m, height + m], [-m, height + m]].map(([x, y]) => this.lattice(x, y));
    const i0 = Math.floor(Math.min(...box.map((p) => p[0]))) - 1, i1 = Math.ceil(Math.max(...box.map((p) => p[0]))) + 1;
    const j0 = Math.floor(Math.min(...box.map((p) => p[1]))) - 1, j1 = Math.ceil(Math.max(...box.map((p) => p[1]))) + 1;
    this.i0 = i0; this.j0 = j0; this.cols = i1 - i0 + 1; this.rows = j1 - j0 + 1;
    this.index = new Int32Array(this.cols * this.rows).fill(-1);
    const qi = [], qj = [], xs = [], ys = [];
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const [x, y] = this.point(i, j);
        if (x < -m || y < -m || x > width + m || y > height + m) continue;
        this.index[(j - j0) * this.cols + (i - i0)] = xs.length;
        qi.push(i); qj.push(j); xs.push(x); ys.push(y);
      }
    }
    const n = xs.length;
    this.n = n;
    this.qi = Int32Array.from(qi); this.qj = Int32Array.from(qj);
    this.x = Float64Array.from(xs); this.y = Float64Array.from(ys);
    this.nbr = new Int32Array(n * 6);
    for (let c = 0; c < n; c++) for (let k = 0; k < 6; k++) this.nbr[c * 6 + k] = this.cell(qi[c] + STEPS[k][0], qj[c] + STEPS[k][1]);
  }

  /** A regular hex lattice for ground that is on no planet. `side` is the side of a square of the wanted cell area. */
  static flat(width, height, side) {
    const d = side * SPACING_PER_SIDE, rowH = (d * Math.sqrt(3)) / 2;
    // v = (y - h/2) / rowH,  u = (x - w/2) / d - v / 2
    return new HexRaster([1 / d, -0.5 / rowH, -width / 2 / d + (0.5 * height) / 2 / rowH, 0, 1 / rowH, -height / 2 / rowH, 0, 0, 1], width, height);
  }

  /**
   * The planet's hexes round a point.
   * @param {number[]} centre unit vector of the middle of the frame
   * @param {number} radiusM planet radius, metres
   */
  static onPlanet(width, height, side, centre, radiusM) {
    const face = faceOf(centre[0], centre[1], centre[2]), { east, north } = tangentFrame(centre), o = face * 9;
    // direction = centre + east·(x − w/2)/R + north·(h/2 − y)/R, so the face weights are affine in (x, y)
    const kx = east.map((e) => e / radiusM), ky = north.map((v) => -v / radiusM);
    const k0 = [0, 1, 2].map((a) => centre[a] - (east[a] * width) / 2 / radiusM + (north[a] * height) / 2 / radiusM);
    const row = (r) => [kx, ky, k0].map((k) => FACE_INV[o + r * 3] * k[0] + FACE_INV[o + r * 3 + 1] * k[1] + FACE_INV[o + r * 3 + 2] * k[2]);
    const a = row(0), b = row(1), c = row(2), den = [a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]];
    const at = (level) => new HexMap([...b.map((v) => v * 2 ** level), ...c.map((v) => v * 2 ** level), ...den]);
    // the level whose spacing at this spot is nearest the one wanted
    const unitMap = at(0), [u, v] = unitMap.lattice(width / 2, height / 2), p = unitMap.point(u, v), q = unitMap.point(u + 1e-6, v);
    const unitSpacing = Math.hypot(q[0] - p[0], q[1] - p[1]) / 1e-6;
    const level = clamp(Math.round(Math.log2(unitSpacing / (side * SPACING_PER_SIDE))), 0, MAX_LEVEL);
    return new HexRaster(at(level).H, width, height, { level, face });
  }

  /** The raster `levels` coarser over the same ground: on a planet, exactly the ancestor hexes' lattice. */
  coarsen(levels = 2) {
    const k = 2 ** -levels, H = this.H.slice();
    for (let a = 0; a < 6; a++) H[a] *= k;
    return new HexRaster(H, this.width, this.height, this.planet ? { level: this.planet.level - levels, face: this.planet.face } : null);
  }

  /* ---------- the map ---------- */

  lattice(x, y) {
    const H = this.H, w = H[6] * x + H[7] * y + H[8];
    return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
  }

  point(u, v) {
    const H = this.Hi, w = H[6] * u + H[7] * v + H[8];
    return [(H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w];
  }

  /** Cell at lattice coordinates, or -1. */
  cell(i, j) {
    const a = i - this.i0, b = j - this.j0;
    return a < 0 || b < 0 || a >= this.cols || b >= this.rows ? -1 : this.index[b * this.cols + a];
  }

  #round(x, y) {
    const H = this.H, w = H[6] * x + H[7] * y + H[8];
    const u = (H[0] * x + H[1] * y + H[2]) / w, v = (H[3] * x + H[4] * y + H[5]) / w, s = -u - v;
    let ru = Math.round(u), rv = Math.round(v);
    const rs = Math.round(s), du = Math.abs(ru - u), dv = Math.abs(rv - v), ds = Math.abs(rs - s);
    if (du > dv && du > ds) ru = -rv - rs; else if (dv > ds) rv = -ru - rs;
    return [ru, rv];
  }

  /** The cell holding a point of the frame, or -1 outside the frame. */
  at(x, y) {
    if (!(x >= 0 && y >= 0 && x < this.width && y < this.height)) return -1;
    const [i, j] = this.#round(x, y);
    return this.cell(i, j);
  }

  /** The cell holding the point of the frame nearest to (x, y). */
  near(x, y) {
    const [i, j] = this.#round(clamp(x, 0, this.width - 1e-3), clamp(y, 0, this.height - 1e-3));
    return this.cell(i, j);
  }

  /** Is the cell's own centre inside the frame? */
  inFrame(c) { return this.x[c] >= 0 && this.y[c] >= 0 && this.x[c] < this.width && this.y[c] < this.height; }

  /** Has the cell all six neighbours, with its centre inside the frame? */
  interior(c) {
    if (!this.inFrame(c)) return false;
    for (let k = 0; k < 6; k++) if (this.nbr[c * 6 + k] < 0) return false;
    return true;
  }

  /** Does `test` hold for a neighbour of c? */
  touches(c, test) {
    for (let k = 0; k < 6; k++) { const j = this.nbr[c * 6 + k]; if (j >= 0 && test(j)) return true; }
    return false;
  }

  /** Visit the cells whose centres lie within `r` metres of (x, y) until `visit` returns true; returns whether it did. */
  within(x, y, r, visit) {
    const [ci, cj] = this.#round(x, y), k = Math.ceil(r / (this.minD * 0.866)) + 1, r2 = r * r;
    for (let di = -k; di <= k; di++) {
      for (let dj = Math.max(-k, -di - k), end = Math.min(k, -di + k); dj <= end; dj++) {
        const c = this.cell(ci + di, cj + dj);
        if (c < 0) continue;
        const dx = this.x[c] - x, dy = this.y[c] - y;
        if (dx * dx + dy * dy <= r2 && visit(c) === true) return true;
      }
    }
    return false;
  }

  /** Visit the cells whose centres lie in a rectangle of the plan. */
  box(x0, y0, x1, y1, visit) {
    const p = [this.lattice(x0, y0), this.lattice(x1, y0), this.lattice(x1, y1), this.lattice(x0, y1)];
    const i0 = Math.floor(Math.min(...p.map((q) => q[0]))), i1 = Math.ceil(Math.max(...p.map((q) => q[0])));
    const j0 = Math.floor(Math.min(...p.map((q) => q[1]))), j1 = Math.ceil(Math.max(...p.map((q) => q[1])));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const c = this.cell(i, j);
        if (c >= 0 && this.x[c] >= x0 && this.x[c] <= x1 && this.y[c] >= y0 && this.y[c] <= y1) visit(c);
      }
    }
  }

  /** Three cell centres round a point and their weights, for smooth drawing. Missing cells fall back to the nearest. */
  stencil(x, y, out) {
    const [u, v] = this.lattice(x, y), i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
    if (fu + fv <= 1) {
      out.c[0] = this.cell(i, j); out.c[1] = this.cell(i + 1, j); out.c[2] = this.cell(i, j + 1);
      out.w[0] = 1 - fu - fv; out.w[1] = fu; out.w[2] = fv;
    } else {
      out.c[0] = this.cell(i + 1, j + 1); out.c[1] = this.cell(i, j + 1); out.c[2] = this.cell(i + 1, j);
      out.w[0] = fu + fv - 1; out.w[1] = 1 - fu; out.w[2] = 1 - fv;
    }
    for (let k = 0; k < 3; k++) if (out.c[k] < 0) out.c[k] = this.near(x, y);
    return out;
  }

  /** The outline of a cell, plan metres. */
  corners(c) { return CORNERS.map(([di, dj]) => this.point(this.qi[c] + di, this.qj[c] + dj)); }

  /** Steps from the nearest cell passing `source`, with which cell that was. */
  distanceField(source, limit = Infinity) {
    const { n, nbr } = this, dist = new Int32Array(n).fill(-1), from = new Int32Array(n).fill(-1), queue = [];
    for (let c = 0; c < n; c++) if (source(c)) { dist[c] = 0; from[c] = c; queue.push(c); }
    for (let q = 0; q < queue.length; q++) {
      const c = queue[q];
      if (dist[c] >= limit) continue;
      for (let k = 0; k < 6; k++) {
        const j = nbr[c * 6 + k];
        if (j >= 0 && dist[j] < 0) { dist[j] = dist[c] + 1; from[j] = from[c]; queue.push(j); }
      }
    }
    return { dist, from };
  }

  /** The planet address of a cell, or null on invented ground. */
  address(c) {
    if (!this.planet) return null;
    const { level, face } = this.planet, i = this.qi[c], j = this.qj[c], n = 2 ** level;
    if (i >= 0 && j >= 0 && i + j <= n) return canonical(level, face, i, j);
    const v = latticeVec(level, face, i, j); // past the face's edge: the neighbouring face's hex there
    return addressOf(level, v[0], v[1], v[2]);
  }

  label(c) { const a = this.address(c); return a ? formatAddress(a) : ''; }
}

/** Just the projective map, used while choosing a level. */
class HexMap {
  constructor(H) { this.H = H; this.Hi = invert3(H); }
}
HexMap.prototype.lattice = HexRaster.prototype.lattice;
HexMap.prototype.point = HexRaster.prototype.point;
