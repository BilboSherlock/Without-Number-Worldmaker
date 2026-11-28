/**
 * The ground a town covers (docs/settlements.md): grown outward from its centre over the real surface until it holds the
 * town's people. Slope and marsh make growth dear, roads make it cheap, water and cliffs stop it, so a town stretches along
 * its roads and flows round its hills. It has no set shape and no limit of size.
 *
 * Held as the cells of a hexagonal lattice on the plane touching the planet at the town, in metres east (x) and south (y).
 */
import { MinHeap } from '../kernel/heap.js';
import { clamp } from '../kernel/math.js';

const ROOT3 = Math.sqrt(3);
const NEXT = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
/** The part of a town planned first, metres either side of its centre; beyond it the city goes on in districts. */
export const WINDOW = [1800, 1200];

/** Ground steeper than this is not built on. */
const STEEPEST = 0.32;

const keyOf = (q, r) => (q + 32768) * 65536 + (r + 32768);

/** The cell of a hexagonal lattice of spacing `s` holding a point. */
function cellOf(s, x, y) {
  const r = y / (s * (ROOT3 / 2)), q = x / s - r / 2;
  // round on the cube the hex lattice is a slice of
  let rq = Math.round(q), rr = Math.round(r);
  const rs = Math.round(-q - r), dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs + q + r);
  if (dq > dr && dq > ds) rq = -rr - rs; else if (dr > ds) rr = -rq - rs;
  return [rq, rr];
}

/**
 * Whether a point of the planet is on a town's ground, the town given as plain data (as the ground workers hold it).
 * @param {{centre:number[], east:number[], north:number[], cosReach:number, s:number, cells:Map<number,number>}} g
 */
export function onGround(g, p, Rm) {
  const { centre: c, east, north } = g, d = p[0] * c[0] + p[1] * c[1] + p[2] * c[2];
  if (d < g.cosReach) return false;
  const k = Rm / d;
  const [q, r] = cellOf(g.s, (p[0] * east[0] + p[1] * east[1] + p[2] * east[2]) * k, -(p[0] * north[0] + p[1] * north[1] + p[2] * north[2]) * k);
  return g.cells.has(keyOf(q, r));
}

export class Footprint {
  /** @param {number} s distance between neighbouring cell centres, metres */
  constructor(s) {
    this.s = s;
    this.cells = new Map(); // key → how far growth had to come to it
    this.box = [0, 0, 0, 0];
    this.list = []; // [q, r] in the order built
  }

  get cellArea() { return (ROOT3 / 2) * this.s * this.s; }
  get area() { return this.cells.size * this.cellArea; }

  /** The cell holding a point. */
  cell(x, y) { return cellOf(this.s, x, y); }

  point(q, r) { return [this.s * (q + r / 2), this.s * r * (ROOT3 / 2)]; }

  contains(x, y) { const [q, r] = this.cell(x, y); return this.cells.has(keyOf(q, r)); }

  /** How far growth had to come to a point: low for old ground, high for new; undefined off the footprint. */
  cost(x, y) { const [q, r] = this.cell(x, y); return this.cells.get(keyOf(q, r)); }

  /** The key of the cell built last. */
  get lastKey() { return this.list.length ? keyOf(...this.list.at(-1)) : 0; }

  add(q, r, cost) {
    this.cells.set(keyOf(q, r), cost);
    this.list.push([q, r]);
    const [x, y] = this.point(q, r), b = this.box;
    if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
  }

  /** The area within a rectangle about the town's centre, m². */
  areaWithin(halfWidth, halfHeight) {
    let n = 0;
    for (const [q, r] of this.list) { const [x, y] = this.point(q, r); if (Math.abs(x) <= halfWidth && Math.abs(y) <= halfHeight) n++; }
    return n * this.cellArea;
  }

  /**
   * The outline of the largest connected piece, as a closed ring of points (the first repeated at the end), smoothed.
   * Holes (a pond inside the town) are left to the water that made them.
   */
  outline() {
    const edges = new Map(), s = this.s, corner = (i) => { const a = (Math.PI / 180) * (60 * i - 30); return [Math.cos(a) * (s / ROOT3), Math.sin(a) * (s / ROOT3)]; };
    // the side of a hex that faces each neighbour, as the pair of its corners, going one way round
    const SIDES = [[0, 1], [3, 4], [1, 2], [4, 5], [5, 0], [2, 3]];
    const name = (x, y) => `${Math.round(x * 4)},${Math.round(y * 4)}`;
    for (const [q, r] of this.list) {
      const [x, y] = this.point(q, r);
      NEXT.forEach(([dq, dr], k) => {
        if (this.cells.has(keyOf(q + dq, r + dr))) return;
        const [a, b] = SIDES[k], pa = corner(a), pb = corner(b), from = [x + pa[0], y + pa[1]], to = [x + pb[0], y + pb[1]];
        edges.set(name(...from), { from, to: name(...to) });
      });
    }
    let best = [], bestArea = 0;
    const used = new Set();
    for (const start of edges.keys()) {
      if (used.has(start)) continue;
      const ring = [];
      for (let at = start; edges.has(at) && !used.has(at); at = edges.get(at).to) { used.add(at); ring.push(edges.get(at).from); }
      let area = 0;
      for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; area += a[0] * b[1] - b[0] * a[1]; }
      if (Math.abs(area) > bestArea) { bestArea = Math.abs(area); best = ring; }
    }
    // take the sawtooth out of the hex edges
    let ring = best;
    for (let pass = 0; pass < 2 && ring.length > 8; pass++) ring = ring.map((p, i) => { const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length]; return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4]; });
    ring = ring.filter((_, i) => i % 2 === 0);
    if (ring.length) ring.push(ring[0]);
    return ring;
  }
}

/**
 * The spacing of a footprint's cells for an area: fine for a village, coarser for a megacity, so even one of thousands of
 * square kilometres stays a few tens of thousands of cells.
 */
export const footprintSpacing = (area) => clamp(Math.sqrt(area) / 90, 10, 400);

/**
 * Grow a footprint.
 * @param {{area:number, sample:(x:number,y:number,res:number)=>{z:number, water:boolean, marsh?:boolean},
 *   roads?:number[][][], noise?:(x:number,y:number)=>number, spacing?:number}} o `area` in m²; `roads` polylines in the
 *   same metres; `noise` in [-1, 1] makes the edge ragged
 * @returns {Footprint}
 */
export function growFootprint(o) {
  const s = o.spacing ?? footprintSpacing(o.area), f = new Footprint(s), noise = o.noise ?? (() => 0);
  // cells a road runs through or beside
  const road = new Set();
  for (const line of o.roads ?? []) {
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1], [bx, by] = line[i], steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (s * 0.5)));
      if (steps > 20000) continue;
      for (let k = 0; k <= steps; k++) {
        const [q, r] = f.cell(ax + ((bx - ax) * k) / steps, ay + ((by - ay) * k) / steps);
        road.add(keyOf(q, r));
        for (const [dq, dr] of NEXT) road.add(keyOf(q + dq, r + dr));
      }
    }
  }
  const ground = new Map(); // key → sample, asked once
  const at = (q, r) => {
    const k = keyOf(q, r);
    let g = ground.get(k);
    if (!g) { const [x, y] = f.point(q, r); g = o.sample(x, y, s / 2); ground.set(k, g); }
    return g;
  };
  const want = Math.max(1, Math.round(o.area / f.cellArea));
  const best = new Map([[keyOf(0, 0), 0]]), heap = new MinHeap(512), at2 = [[0, 0, 0]]; // heap holds indices into at2
  heap.push(0, 0);
  const done = new Set();
  while (heap.length && f.cells.size < want) {
    const i = heap.pop(), [q, r, cost] = at2[i], k = keyOf(q, r);
    if (done.has(k) || cost > best.get(k)) continue;
    done.add(k);
    const here = at(q, r);
    // a road may carry growth over a river, but nothing is built on the water itself
    if (!here.water || (q === 0 && r === 0)) f.add(q, r, cost);
    for (const [dq, dr] of NEXT) {
      const nq = q + dq, nr = r + dr, nk = keyOf(nq, nr);
      if (done.has(nk)) continue;
      const g = at(nq, nr), onRoad = road.has(nk);
      if (g.water && !onRoad) continue;
      const slope = Math.abs(g.z - here.z) / s;
      if (slope > STEEPEST && !onRoad) continue;
      const [x, y] = f.point(nq, nr);
      const step = s * (1 + 9 * Math.max(0, slope - 0.03) + (g.marsh ? 1.5 : 0) + (g.water ? 5 : 0)) * (onRoad ? 0.55 : 1) * (1 + 0.45 * noise(x, y));
      // blended with the straight distance, so open country gives a rounded town and not a hexagon
      const next = cost + Math.max(s * 0.2, step);
      if (next < (best.get(nk) ?? Infinity)) { best.set(nk, next); at2.push([nq, nr, next]); heap.push(next, at2.length - 1); }
    }
  }
  return f;
}
