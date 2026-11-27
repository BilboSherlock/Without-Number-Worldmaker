/**
 * The part of the road network that crosses a town's frame, in plan metres (x east, y south). The frame is the tangent plane
 * at the town, on which the stored great-circle pieces are straight lines, so what the planner receives is the planet's road
 * exactly, not a likeness of it.
 */
import { tangentFrame, llToVec } from '../kernel/hexgrid.js';
import { pointOf } from './geometry.js';

const townVec = (W, town) => (Number.isFinite(town.lat) ? llToVec(town.lat, town.lon) : [W.grid.x[town.cell], W.grid.y[town.cell], W.grid.z[town.cell]]);
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

/** The name of the nearest town reached from a road node without passing back through this one. */
function destination(W, from, townId, avoidEdge) {
  const net = W.network, queue = [from], seen = new Set([from]);
  for (let q = 0; q < queue.length && q < 400; q++) {
    const city = net.roadNodes[queue[q]].city;
    if (city >= 0 && city !== townId) return W.cities[city]?.name ?? null;
    for (const e of net.roads) {
      if (e === avoidEdge && queue[q] === from && q === 0) continue;
      const next = e.a === queue[q] ? e.b : e.b === queue[q] ? e.a : -1;
      if (next >= 0 && !seen.has(next) && net.roadNodes[next].city !== townId) { seen.add(next); queue.push(next); }
    }
  }
  return null;
}

/** Cut a segment to the rectangle (Liang–Barsky). Returns the parameter range inside, or null. */
function clipSegment(p, q, x0, y0, x1, y1) {
  let t0 = 0, t1 = 1;
  for (const [d, a, lo, hi] of [[q[0] - p[0], p[0], x0, x1], [q[1] - p[1], p[1], y0, y1]]) {
    if (Math.abs(d) < 1e-12) { if (a < lo || a > hi) return null; continue; }
    let u = (lo - a) / d, v = (hi - a) / d;
    if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u); t1 = Math.min(t1, v);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

/**
 * Roads inside the frame, ferry crossings left out (a ferry is not a street).
 * Each piece says which stretch of which stored road it is (`link`), so a town's main street and the planet's road are one thing.
 * @returns {{pts:number[][], cls:number, label:string, link:{road:number, from:number, to:number}}[]}
 */
export function clipRoads(W, town, width, height) {
  const net = W.network;
  if (!net?.roads?.length) return [];
  const Rm = W.grid.R * 1000, c = townVec(W, town), { east, north } = tangentFrame(c);
  const reach = Math.cos(Math.min(1, (Math.hypot(width, height) + 20000) / Rm));
  const plan = (v) => {
    const d = v[0] * c[0] + v[1] * c[1] + v[2] * c[2];
    return [width / 2 + ((v[0] * east[0] + v[1] * east[1] + v[2] * east[2]) / d) * Rm, height / 2 - ((v[0] * north[0] + v[1] * north[1] + v[2] * north[2]) / d) * Rm];
  };
  const out = [];
  for (const [index, edge] of net.roads.entries()) {
    const n = edge.points.length / 3, ferries = edge.structures.filter((q) => q.type === 'ferry');
    let run = 0, piece = null, opened = 0, closed = 0;
    const flush = () => {
      if (piece && piece.length > 1) {
        // name the road for where it leads: onward from whichever end of the edge is farther from this town
        const end = dist(net.roadNodes[edge.a].p, c) > dist(net.roadNodes[edge.b].p, c) ? edge.a : edge.b;
        out.push({ pts: piece, cls: edge.cls, end, edge, link: { road: index, from: opened, to: closed } });
      }
      piece = null;
    };
    for (let i = 0; i + 1 < n; i++) {
      const a = pointOf(edge, i), b = pointOf(edge, i + 1), len = dist(a, b) * Rm, from = run;
      run += len;
      if (a[0] * c[0] + a[1] * c[1] + a[2] * c[2] < reach && b[0] * c[0] + b[1] * c[1] + b[2] * c[2] < reach) { flush(); continue; }
      const p = plan(a), q = plan(b), inside = clipSegment(p, q, 1, 1, width - 1, height - 1);
      if (!inside) { flush(); continue; }
      // take out the stretches a ferry covers
      let spans = [inside];
      for (const f of ferries) {
        const lo = (f.from - from) / (len || 1), hi = (f.to - from) / (len || 1);
        spans = spans.flatMap(([u, v]) => (hi <= u || lo >= v ? [[u, v]] : [[u, lo], [hi, v]].filter(([x, y]) => y - x > 1e-9)));
      }
      if (!spans.length) { flush(); continue; }
      for (const [u, v] of spans) {
        const start = [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u], stop = [p[0] + (q[0] - p[0]) * v, p[1] + (q[1] - p[1]) * v];
        if (!piece || Math.hypot(piece.at(-1)[0] - start[0], piece.at(-1)[1] - start[1]) > 0.5) { flush(); piece = [start]; opened = from + len * u; }
        piece.push(stop);
        closed = from + len * v;
        if (v < 1 - 1e-9) flush();
      }
    }
    flush();
  }
  const names = new Map();
  for (const road of out) {
    if (!names.has(road.end)) names.set(road.end, destination(W, road.end, town.id, road.edge));
    road.label = names.get(road.end) ? `to ${names.get(road.end)}` : '';
    delete road.end; delete road.edge;
  }
  // the greatest first, and of those the longest
  const length = (r) => r.pts.reduce((s, p, i) => s + (i ? Math.hypot(p[0] - r.pts[i - 1][0], p[1] - r.pts[i - 1][1]) : 0), 0);
  return out.filter((r) => length(r) > 20).sort((a, b) => b.cls - a.cls || length(b) - length(a));
}

/** The heading (unit vector, x east, y south) of a railway where it leaves a town, or null. */
export function railHeadingAt(W, town) {
  const net = W?.network;
  if (!net?.roads?.length || !town) return null;
  const c = townVec(W, town), { east, north } = tangentFrame(c);
  for (const edge of net.roads) {
    if (edge.cls < 3) continue;
    const atA = net.roadNodes[edge.a].city === town.id, atB = net.roadNodes[edge.b].city === town.id;
    if (!atA && !atB) continue;
    const n = edge.points.length / 3, v = pointOf(edge, atA ? Math.min(1, n - 1) : Math.max(0, n - 2));
    const d = [v[0] - c[0], v[1] - c[1], v[2] - c[2]];
    const x = d[0] * east[0] + d[1] * east[1] + d[2] * east[2], y = -(d[0] * north[0] + d[1] * north[1] + d[2] * north[2]), l = Math.hypot(x, y);
    if (l > 0) return [x / l, y / l];
  }
  return null;
}
