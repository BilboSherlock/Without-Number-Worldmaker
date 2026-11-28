/**
 * Plots cut along street fronts. Every plot has a frontage on a street and runs back from it; it is refused where it would
 * cross another street or a plot already cut, run into water or a precinct, or stand on ground too steep to build.
 */

/** The verge between a street's edge and the front of its plots, metres. */
export const KERB = 0.7;
/** Frontage is handed out in stretches of about this length, metres. */
const RUN = 60;

/** How far past a street's edge the index can still answer, metres. */
const REACH = 3;

/** Every street piece near a point: each is listed in every bucket it can be felt from, so a query reads one. */
export class StreetIndex {
  /** @param {{a:number[], b:number[], width:number, street:number, cls:number, rail?:boolean}[]} segments */
  constructor(segments, bucket = 24) {
    this.segments = segments; this.bucket = bucket; this.grid = new Map();
    for (const e of segments) {
      const m = e.width / 2 + REACH;
      const x0 = Math.floor((Math.min(e.a[0], e.b[0]) - m) / bucket), x1 = Math.floor((Math.max(e.a[0], e.b[0]) + m) / bucket);
      const y0 = Math.floor((Math.min(e.a[1], e.b[1]) - m) / bucket), y1 = Math.floor((Math.max(e.a[1], e.b[1]) + m) / bucket);
      const dx = e.b[0] - e.a[0], dy = e.b[1] - e.a[1], l2 = dx * dx + dy * dy, far = (m + bucket * 0.71) ** 2;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          // a slanting piece does not touch every bucket of its box
          const px = (x + 0.5) * bucket - e.a[0], py = (y + 0.5) * bucket - e.a[1], t = l2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / l2)) : 0;
          if ((px - dx * t) ** 2 + (py - dy * t) ** 2 > far) continue;
          const k = y * 100003 + x, list = this.grid.get(k);
          if (list) list.push(e); else this.grid.set(k, [e]);
        }
      }
    }
  }

  static fromStreets(streets) {
    const out = [];
    for (const s of streets) { if (s.virtual) continue; for (let i = 1; i < s.pts.length; i++) out.push({ a: s.pts[i - 1], b: s.pts[i], width: s.width, street: s.id, cls: s.cls, rail: !!s.rail }); }
    return new StreetIndex(out);
  }

  /** Is a street within `gap` of its own edge from the point? `gap` must not pass the index's reach. */
  #within(x, y, gap, rails) {
    const list = this.grid.get(Math.floor(y / this.bucket) * 100003 + Math.floor(x / this.bucket));
    if (!list) return false;
    for (const e of list) {
      if (!rails && e.rail) continue;
      const ax = e.a[0], ay = e.a[1], dx = e.b[0] - ax, dy = e.b[1] - ay, l2 = dx * dx + dy * dy;
      let t = l2 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = x - ax - dx * t, ey = y - ay - dy * t, r = e.width / 2 + gap;
      if (ex * ex + ey * ey < r * r) return true;
    }
    return false;
  }

  /** Is a point at least half a street's width plus `gap` from every street near it? */
  clear(x, y, gap = 0.25) { return !this.#within(x, y, gap, true); }

  /** Does a street (not a railway) pass within `gap` of its own edge from the point? */
  fronted(x, y, gap) { return this.#within(x, y, gap, false); }
}

/* ---------- frontages ---------- */

/** The line `off` metres to one side of a polyline, mitred at its corners. */
function offset(pts, off, side) {
  const normals = [];
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1], l = Math.hypot(dx, dy) || 1;
    normals.push([(-dy / l) * side, (dx / l) * side]);
  }
  return pts.map((p, i) => {
    const a = normals[Math.max(0, i - 1)], b = normals[Math.min(normals.length - 1, i)];
    let x = a[0] + b[0], y = a[1] + b[1];
    const l = Math.hypot(x, y);
    if (l < 1e-6) { x = a[0]; y = a[1]; } else { x /= l; y /= l; }
    const stretch = off / Math.max(0.5, x * a[0] + y * a[1]);
    return [p[0] + x * stretch, p[1] + y * stretch];
  });
}

/**
 * Both sides of every street that can be built along, in stretches.
 * @returns {{street:object, side:number, pts:number[][], at:number[], from:number, to:number, mid:number[]}[]}
 */
export function frontages(streets) {
  const out = [];
  for (const street of streets) {
    if (street.virtual || street.rail || street.cls < 1 || street.pts.length < 2) continue;
    // drop doubled points, which have no direction
    const line = street.pts.filter((p, i, all) => i === 0 || Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) > 0.3);
    if (line.length < 2) continue;
    for (const side of [1, -1]) {
      const pts = offset(line, street.width / 2 + KERB, side), at = [0];
      for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      const length = at.at(-1);
      if (length < 4) continue;
      const n = Math.max(1, Math.round(length / RUN)), side0 = { street, side, pts, at };
      for (let k = 0; k < n; k++) {
        const from = (length * k) / n, to = (length * (k + 1)) / n;
        out.push({ ...side0, from, to, mid: pointAt(side0, (from + to) / 2), line: side0 });
      }
    }
  }
  return out;
}

/** The point `s` metres along a frontage. */
export function pointAt(run, s) {
  const { pts, at } = run;
  let i = 1;
  while (i < at.length - 1 && at[i] < s) i++;
  const t = at[i] > at[i - 1] ? Math.min(1, Math.max(0, (s - at[i - 1]) / (at[i] - at[i - 1]))) : 0;
  return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
}

/* ---------- plots ---------- */

const BUCKET = 48;

/** Do two convex polygons share ground (touching along an edge does not count)? */
export function convexOverlap(a, b, slack = 0.08) {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length], nx = q[1] - p[1], ny = p[0] - q[0], l = Math.hypot(nx, ny);
      if (l < 1e-9) continue;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const [x, y] of a) { const d = (x * nx + y * ny) / l; if (d < a0) a0 = d; if (d > a1) a1 = d; }
      for (const [x, y] of b) { const d = (x * nx + y * ny) / l; if (d < b0) b0 = d; if (d > b1) b1 = d; }
      if (a1 <= b0 + slack || b1 <= a0 + slack) return false;
    }
  }
  return true;
}

const boxOf = (poly) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of poly) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
};

/** The ground of one town as it is parcelled out. */
export class Parcels {
  /**
   * @param {{index:StreetIndex, free:(x:number,y:number)=>boolean, step:number}} o `free` says a point can be built on
   *   (dry, in the frame, outside every precinct, not too steep); `step` is how finely it need be asked, metres
   */
  constructor(o) {
    this.index = o.index; this.free = o.free;
    this.step = Math.min(4, Math.max(1.5, o.step));
    this.grid = new Map();
    this.used = new Map(); // street side → the stretches of its front already built on
  }

  /** Where along a frontage a plot overlapping [s, s + width] ends, or null if that front is free. */
  takenTo(run, s, width) {
    for (const [a, b] of this.used.get(run.line) ?? []) if (a < s + width - 0.05 && b > s + 0.05) return b;
    return null;
  }

  /** Where a plot overlapping [s, s + width] begins, walking the other way, or null. */
  takenFrom(run, s, width) {
    let from = null;
    for (const [a, b] of this.used.get(run.line) ?? []) if (a < s + width - 0.05 && b > s + 0.05) from = from === null ? a : Math.min(from, a);
    return from;
  }

  #cells(poly) {
    const [x0, y0, x1, y1] = boxOf(poly), out = [];
    for (let y = Math.floor(y0 / BUCKET); y <= Math.floor(y1 / BUCKET); y++) for (let x = Math.floor(x0 / BUCKET); x <= Math.floor(x1 / BUCKET); x++) out.push(y * 100003 + x);
    return out;
  }

  #taken(poly) {
    const box = boxOf(poly);
    for (const k of this.#cells(poly)) {
      // plots are many and small: their boxes settle most pairs without the full test
      for (const other of this.grid.get(k) ?? []) if (other.box[0] < box[2] && other.box[2] > box[0] && other.box[1] < box[3] && other.box[3] > box[1] && convexOverlap(poly, other.poly)) return true;
    }
    return false;
  }

  /** Is there open ground a little way in from the front at `s` metres along a frontage? If not, no plot starts there. */
  openAt(run, s) {
    const a = pointAt(run, s), b = pointAt(run, Math.min(run.at.at(-1), s + 1)), dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    return this.#open(a[0] - (dy / l) * run.side * 2, a[1] + (dx / l) * run.side * 2);
  }

  #open(x, y) { return this.free(x, y) && this.index.clear(x, y, 0.2); }

  /**
   * A plot `width` wide at `s` metres along a frontage, as deep as the ground allows between `least` and `depth` metres.
   * @returns {{poly:number[][], origin:number[], u:number[], n:number[], W:number, D:number}|null} `u` runs along the
   *   front and `n` into the plot
   */
  cut(run, s, width, depth, least) {
    if (s < 0 || s + width > run.at.at(-1) + 0.01 || this.takenTo(run, s, width) !== null) return null;
    const a = pointAt(run, s), c = pointAt(run, s + width), dx = c[0] - a[0], dy = c[1] - a[1], W = Math.hypot(dx, dy);
    // the street bends too sharply for one front: it is too short a chord, or stands too far off the way
    const bow = pointAt(run, s + width / 2);
    if (W < width * 0.85 || Math.hypot(bow[0] - (a[0] + c[0]) / 2, bow[1] - (a[1] + c[1]) / 2) > 2.5) return null;
    const u = [dx / W, dy / W], n = [-u[1] * run.side, u[0] * run.side];
    const at = (x, y) => [a[0] + u[0] * x + n[0] * y, a[1] + u[1] * x + n[1] * y];
    const across = Math.max(1, Math.ceil((W - 0.2) / this.step));
    // walk back from the front, a row at a time, until something stands in the way
    let D = 0;
    for (let v = 0.15; ; v = Math.min(depth, v + this.step)) {
      let ok = true;
      for (let k = 0; k <= across && ok; k++) { const p = at(0.1 + ((W - 0.2) * k) / across, v); ok = this.#open(p[0], p[1]); }
      if (!ok) break;
      D = v;
      if (v >= depth) break;
    }
    if (D < least) return null;
    for (let tries = 0; tries < 5; tries++) {
      const poly = [at(0, 0), at(W, 0), at(W, D), at(0, D)];
      if (!this.#taken(poly)) return { poly, origin: a, u, n, W, D, run, s, width };
      if (D <= least) return null;
      D = Math.max(least, D * 0.75);
    }
    return null;
  }

  add(plot) {
    const item = { poly: plot.poly, box: boxOf(plot.poly) };
    for (const k of this.#cells(plot.poly)) { const list = this.grid.get(k); if (list) list.push(item); else this.grid.set(k, [item]); }
    const spans = this.used.get(plot.run.line);
    if (spans) spans.push([plot.s, plot.s + plot.width]); else this.used.set(plot.run.line, [[plot.s, plot.s + plot.width]]);
  }
}

/** A point of a plot's own frame (u along the front, v inward) in plan metres. */
export const inPlot = (plot, u, v) => [plot.origin[0] + plot.u[0] * u + plot.n[0] * v, plot.origin[1] + plot.u[1] * u + plot.n[1] * v];
