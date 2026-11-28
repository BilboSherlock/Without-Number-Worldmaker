/**
 * One graph of every way, from maglev to lane.
 *
 * The planet's roads are its edges and junctions. A town that has been planned is spliced in: its streets become edges, and
 * the stretches of planet road crossing it are replaced by its main streets, which are the same line broken where streets meet
 * it. A great city's quarters, as far as they have been planned, are part of its streets. A town not yet planned is crossed on the planet road, so planning it later refines the graph without moving anything:
 * a journey through is the same length either way, and a journey into it gains the last streets to the door.
 *
 * Pure: no DOM. Build it with `waysOf(W)`, which keeps one per world and rebuilds it when the set of planned towns changes.
 */
import { buildStreetGraph } from '../settlement/graph.js';
import { pointOf } from '../network/geometry.js';
import { surfaceOf } from '../surface/field.js';
import { townPosition } from '../surface/siting.js';
import { llToVec } from '../kernel/hexgrid.js';
import { MinHeap } from '../kernel/heap.js';
import { RURAL, WAYS, pace, daysFactor } from './standards.js';
import { roadDamage } from './damage.js';
import { chord3, norm3, mixDir } from '../kernel/math.js';
import { nearestOnSegment } from '../settlement/geom.js';

/** The way of travelling over each class of way: 0 a town street, 1 track, 2 road, 3 railway, 4 maglev. */
const MODE = ['street', 'track', 'road', 'railway', 'maglev'];
const FORD_HOURS = 0.5;
/** Metres of climb that add an hour to a journey on foot or by cart (Naismith's rule). */
const CLIMB = 600;
/** How near a cut or an end of a road two distances are taken to be the same place, metres. */
const SAME = 0.5;


/** The metres travelled to each station of a stored road. */
function runOf(road, Rm) {
  const n = road.points.length / 3, run = new Float64Array(n);
  for (let i = 1; i < n; i++) run[i] = run[i - 1] + chord3(pointOf(road, i - 1), pointOf(road, i)) * Rm;
  return run;
}

/** The stretch of a stored road from `s` to `t` metres along it: its points, heights and crossings. */
function stretch(road, run, s, t) {
  const n = run.length, total = run[n - 1], pts = [], z = [];
  const put = (d) => {
    let i = 0, hi = n - 1;
    while (i + 1 < hi) { const m = (i + hi) >> 1; if (run[m] <= d) i = m; else hi = m; }
    const j = Math.min(n - 1, i + 1), k = run[j] > run[i] ? Math.min(1, Math.max(0, (d - run[i]) / (run[j] - run[i]))) : 0;
    pts.push(k <= 0 ? pointOf(road, i) : k >= 1 ? pointOf(road, j) : mixDir(pointOf(road, i), pointOf(road, j), k));
    z.push(road.z ? road.z[i] + (road.z[j] - road.z[i]) * k : 0);
  };
  put(s);
  for (let i = 0; i < n; i++) if (run[i] > s + SAME && run[i] < t - SAME) { pts.push(pointOf(road, i)); z.push(road.z ? road.z[i] : 0); }
  put(t);
  const marks = [];
  let ferried = 0;
  for (const q of road.structures) {
    const mid = (q.from + Math.min(total, q.to)) / 2;
    if (mid >= s && (mid < t || t >= total - SAME)) marks.push({ type: q.type, at: mid - s });
    if (q.type === 'ferry') ferried += Math.max(0, Math.min(t, q.to) - Math.max(s, q.from));
  }
  return { pts, z, marks, ferried };
}

const climbOf = (z) => {
  let up = 0, down = 0;
  for (let i = 1; i < z.length; i++) { const d = z[i] - z[i - 1]; if (d > 0) up += d; else down -= d; }
  return [up, down];
};

/**
 * Hours under way along an edge each way (`hours`, `back`), and how many hours pass for each of them (`daily`): nights are
 * halted on the road and not on the rails.
 * @param {string} mode how it is travelled: a key of the standards' PACE, or 'foot'
 */
function timed(edge, tech, mode, z) {
  const walking = mode === 'foot' || (tech < 2 && edge.cls <= 2), speed = mode === 'foot' ? pace('road', 0) : pace(mode, tech);
  const [up, down] = climbOf(z), forded = tech < 2 || mode === 'foot' ? edge.marks.filter((m) => m.type === 'ford').length * FORD_HOURS : 0;
  const flat = (edge.length - edge.ferried) / 1000 / speed + edge.ferried / 1000 / pace('sea', tech) + forded;
  edge.hours = flat + (walking ? up / CLIMB : 0);
  edge.back = flat + (walking ? down / CLIMB : 0);
  edge.daily = mode === 'foot' ? 1 : daysFactor(mode, tech);
  return edge;
}

/** Where a point falls along a polyline of plan points: the metres to the foot of the perpendicular. */
function along(pts, x, y) {
  let best = Infinity, at = 0, run = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]), foot = nearestOnSegment(x, y, a, b);
    if (foot.d < best) { best = foot.d; at = run + len * foot.t; }
    run += len;
  }
  return at;
}

const lengthOf = (pts) => pts.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

/** How far apart two ends of streets may be, across the seam between a city's parts, to be joined, metres. */
const SEAM = 300;

/** A town's streets: its centre's, and those of each quarter planned so far, moved into the town plan's frame. */
function wholeTown(plan) {
  const streets = plan.streets.filter((st) => !st.rail);
  let id = plan.streets.reduce((n, st) => Math.max(n, st.id), 0) + 1;
  for (const quarter of plan.quarters?.values() ?? []) {
    const [ox, oy] = quarter.offset;
    // (a quarter's stretch of a planet road is drawn from it, but the centre's own stretch is the one tied to the road)
    for (const st of quarter.plan.streets) if (!st.rail) streets.push({ ...st, id: id++, link: undefined, quarter, pts: st.pts.map(([x, y]) => [x + ox, y + oy]) });
  }
  return streets;
}

/** The height of the ground under a plan point, by the part of the town the street there belongs to. */
function groundUnder(plan, st, n) {
  const own = st.quarter?.plan ?? plan, [ox, oy] = st.quarter?.offset ?? [0, 0];
  return own.datum + own.elev[own.grid.near(n.x - ox, n.y - oy)];
}

/**
 * Quarters are planned one at a time, so a street of one may stop a little short of its neighbour's or of the centre's.
 * Each piece cut off from the rest is joined to it where the two come nearest.
 */
function joinSeams(g, streets) {
  const parent = g.nodes.map((_, i) => i), find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  for (const e of g.edges) parent[find(e.a)] = find(e.b);
  const length = new Map();
  for (const e of g.edges) { const r = find(e.a); length.set(r, (length.get(r) ?? 0) + Math.hypot(g.nodes[e.b].x - g.nodes[e.a].x, g.nodes[e.b].y - g.nodes[e.a].y)); }
  const main = [...length].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (main === undefined) return;
  const streetAt = new Map();
  for (const e of g.edges) for (const n of [e.a, e.b]) streetAt.set(n, e.street);
  const key = (x, y) => y * 100003 + x, cell = (n) => [Math.floor(n.x / SEAM), Math.floor(n.y / SEAM)];
  for (let pass = 0; pass < 4; pass++) {
    const home = find(main), near = new Map(), best = new Map();
    for (const i of streetAt.keys()) if (find(i) === home) { const [x, y] = cell(g.nodes[i]), k = key(x, y); (near.get(k) ?? near.set(k, []).get(k)).push(i); }
    for (const i of streetAt.keys()) {
      const root = find(i);
      if (root === home) continue;
      const n = g.nodes[i], [x, y] = cell(n);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          for (const j of near.get(key(x + dx, y + dy)) ?? []) {
            const d = Math.hypot(g.nodes[j].x - n.x, g.nodes[j].y - n.y);
            if (d <= SEAM && d < (best.get(root)?.d ?? Infinity)) best.set(root, { d, i, j });
          }
        }
      }
    }
    if (!best.size) return;
    for (const { i, j } of best.values()) {
      // the join belongs to a quarter's street where there is one, never to a stretch of planet road
      const own = streets.get(streetAt.get(i))?.link ? streetAt.get(j) : streetAt.get(i);
      if (streets.get(own)?.link) continue;
      g.edges.push({ a: i, b: j, street: own, cls: 1 });
      parent[find(i)] = find(j);
    }
  }
}

/**
 * A town's streets as a graph, with the mains that are planet roads broken exactly at the distances in `cuts`.
 * @returns {{nodes: {x:number,y:number}[], edges: object[], streets: object[]}}
 */
function townStreets(plan, cuts) {
  const streets = wholeTown(plan).map((st) => {
    const pts = st.pts.map((p) => [...p]), link = st.link;
    if (link) {
      const length = lengthOf(st.pts), scale = (link.to - link.from) / (length || 1);
      for (const d of cuts.get(link.road) ?? []) {
        if (d <= link.from + SAME || d >= link.to - SAME) continue;
        const want = (d - link.from) / scale;
        let run = 0;
        for (let i = 1; i < pts.length; i++) {
          const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
          if (run + len >= want) {
            const t = len ? (want - run) / len : 0;
            if (t > 1e-6 && t < 1 - 1e-6) pts.splice(i, 0, [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
            break;
          }
          run += len;
        }
      }
    }
    return { ...st, pts };
  });
  const wet = (x, y) => x >= 0 && y >= 0 && x < plan.width && y < plan.height && plan.water[plan.grid.near(x, y)] > 0;
  const g = buildStreetGraph(streets, { tolerance: Math.max(plan.cs * 1.8, 5), bucket: Math.max(25, plan.cs * 4), wet });
  const byId = new Map(streets.map((st) => [st.id, st]));
  if (plan.quarters?.size) joinSeams(g, byId);
  return { nodes: g.nodes, edges: g.edges, streets: byId };
}

export class WayGraph {
  /** @param {object} W a world with a stored network @param {Map} [towns] planned towns by id (`surface.towns`) */
  constructor(W, towns = new Map()) {
    this.W = W;
    const tech = (this.tech = W.techNow ?? W.params.tech);
    const Rm = (this.Rm = W.grid.R * 1000), roads = W.network?.roads ?? [], roadNodes = W.network?.roadNodes ?? [];
    const runs = roads.map((r) => runOf(r, Rm));
    // the distances at which towns' main streets begin and end on each planet road
    const cuts = new Map(), covered = new Map();
    for (const placed of towns.values()) {
      for (const st of placed.plan.streets) {
        if (!st.link || st.rail || !roads[st.link.road]) continue;
        const { road, from, to } = st.link, total = runs[road].at(-1);
        const list = cuts.get(road) ?? cuts.set(road, []).get(road);
        for (const d of [from, to]) if (d > SAME && d < total - SAME && !list.some((x) => Math.abs(x - d) <= SAME)) list.push(d);
        (covered.get(road) ?? covered.set(road, []).get(road)).push([from, to]);
      }
    }
    for (const list of cuts.values()) list.sort((a, b) => a - b);

    // nodes are named, and two names for one place are joined
    const keys = new Map(), parent = [], where = [];
    const key = (name, p) => {
      let i = keys.get(name);
      if (i === undefined) { i = parent.length; keys.set(name, i); parent.push(i); where.push(p); }
      return i;
    };
    const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
    // a town's railways meet at its station, a node of the network set back from the middle (network/roads.js): the rails end
    // on its platform, which is reached on foot from the road there, so no street runs straight on to the line
    const platforms = new Map(); // station node → its town
    const endKey = (road, node) => {
      const town = roadNodes[node].station;
      if (town === undefined || roads[road].cls < 3) return key(`n:${node}`, roadNodes[node].p);
      platforms.set(node, town);
      return key(`platform:${node}`, roadNodes[node].p);
    };
    const roadKey = (road, d) => {
      const total = runs[road].at(-1);
      if (d <= SAME) return endKey(road, roads[road].a);
      if (d >= total - SAME) return endKey(road, roads[road].b);
      const k = (cuts.get(road) ?? []).findIndex((x) => Math.abs(x - d) <= SAME);
      return k < 0 ? null : key(`c:${road}:${k}`, stretch(roads[road], runs[road], d, d).pts[0]);
    };

    const edges = [];
    const broken = new Map(); // road → its breaks over the whole history
    for (const d of roadDamage(W)) (broken.get(d.road) ?? broken.set(d.road, []).get(d.road)).push(d);
    const planetEdge = (road, s, t, a, b, more = {}) => {
      const r = roads[road], part = stretch(r, runs[road], s, t), shut = (broken.get(road) ?? []).filter((d) => d.at >= s && (d.at < t || t >= runs[road].at(-1) - SAME));
      return timed({ a, b, length: t - s, cls: r.cls, name: WAYS[RURAL[r.cls]].name, built: r.built, pts: part.pts, marks: part.marks, ferried: part.ferried, shut, road, town: null, street: null, ...more }, tech, MODE[r.cls], part.z);
    };

    // the planet's roads, less what planned towns stand for
    roads.forEach((r, i) => {
      const total = runs[i].at(-1), marks = [0, ...(cuts.get(i) ?? []), total];
      for (let k = 1; k < marks.length; k++) {
        const s = marks[k - 1], t = marks[k];
        if (covered.get(i)?.some(([from, to]) => from <= s + SAME && to >= t - SAME)) continue;
        edges.push(planetEdge(i, s, t, roadKey(i, s), roadKey(i, t)));
      }
    });

    // each planned town's streets
    this.townNodes = new Map();
    for (const [id, placed] of towns) {
      const plan = placed.plan, g = townStreets(plan, cuts);
      if (!g.edges.length) continue;
      const nodes = g.nodes.map((n, k) => key(`t:${id}:${k}`, placed.toVec(n.x, n.y)));
      for (const e of g.edges) {
        const st = g.streets.get(e.street), a = g.nodes[e.a], b = g.nodes[e.b], link = st.link && roads[st.link.road] ? st.link : null;
        if (link) {
          // a main that is a planet road: the very stretch of that road between these two junctions
          const length = lengthOf(st.pts), scale = (link.to - link.from) / (length || 1);
          let u = link.from + along(st.pts, a.x, a.y) * scale, v = link.from + along(st.pts, b.x, b.y) * scale, from = e.a, to = e.b;
          if (u > v) { [u, v] = [v, u]; [from, to] = [to, from]; }
          for (const [node, d] of [[from, u], [to, v]]) {
            const shared = roadKey(link.road, d);
            if (shared !== null) parent[find(nodes[node])] = find(shared);
          }
          if (v - u > SAME) edges.push(planetEdge(link.road, u, v, nodes[from], nodes[to], { name: st.name, town: id, street: st.id }));
          else parent[find(nodes[from])] = find(nodes[to]); // too short to be an edge: its two ends are one place
          continue;
        }
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        edges.push(timed({ a: nodes[e.a], b: nodes[e.b], length: len, cls: 0, name: st.name, built: st.built, pts: [placed.toVec(a.x, a.y), placed.toVec(b.x, b.y)], marks: [], ferried: 0, road: null, town: id, street: st.id }, tech, 'street', [groundUnder(plan, st, a), groundUnder(plan, st, b)]));
      }
    }

    for (const [node, town] of platforms) {
      const door = keys.get(`n:${node}`), platform = keys.get(`platform:${node}`);
      if (door === undefined) continue;
      const name = towns.get(town)?.plan.sites?.find((q) => q.type === 'rail')?.name ?? `${W.cities[town].name} station`;
      edges.push(timed({ a: door, b: platform, length: 40, cls: 0, name, built: 0, pts: [where[door], where[platform]], marks: [], ferried: 0, road: null, town, street: null }, tech, 'foot', [0, 0]));
    }

    // number the places
    const dense = new Map();
    this.nodes = [];
    const idOf = (i) => {
      const root = find(i);
      let n = dense.get(root);
      if (n === undefined) { n = this.nodes.length; dense.set(root, n); this.nodes.push({ p: where[root], edges: [] }); }
      return n;
    };
    this.edges = edges.filter((e) => e.a !== null && e.b !== null);
    this.edges.forEach((e, i) => {
      e.a = idOf(e.a); e.b = idOf(e.b);
      this.nodes[e.a].edges.push(i); this.nodes[e.b].edges.push(i);
      if (e.town !== null) { const set = this.townNodes.get(e.town) ?? this.townNodes.set(e.town, new Set()).get(e.town); set.add(i); }
    });
    this.cityNodes = new Map();
    roadNodes.forEach((n, i) => { const k = keys.get(`n:${i}`); if (n.city >= 0 && k !== undefined) this.cityNodes.set(n.city, idOf(k)); });
    this.towns = towns;
  }

  /**
   * The nearest way a traveller can step onto from a point: not a railway or guideway (boarded at towns), not a ferry.
   * @returns {{edge:number, at:number, p:number[], off:number}|null} `at` is the fraction along the edge
   */
  nearest(p, year = Infinity, only = null) {
    let best = null, bd = Infinity;
    for (const i of only ?? this.edges.keys()) {
      const e = this.edges[i];
      if (e.cls >= 3 || !this.open(e, year) || e.ferried > e.length / 2) continue;
      let run = 0;
      for (let k = 1; k < e.pts.length; k++) {
        const a = e.pts[k - 1], b = e.pts[k], dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l2 = dx * dx + dy * dy + dz * dz;
        const t = l2 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy + (p[2] - a[2]) * dz) / l2)) : 0;
        const d = Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t, p[2] - a[2] - dz * t);
        if (d < bd) { bd = d; best = { edge: i, run: run + Math.sqrt(l2) * t * this.Rm, foot: [a[0] + dx * t, a[1] + dy * t, a[2] + dz * t] }; }
        run += Math.sqrt(l2) * this.Rm;
      }
    }
    if (!best) return null;
    const e = this.edges[best.edge];
    let total = 0;
    for (let k = 1; k < e.pts.length; k++) total += chord3(e.pts[k - 1], e.pts[k]) * this.Rm;
    return { edge: best.edge, at: total ? best.run / total : 0, p: norm3(best.foot), from: p, off: bd * this.Rm };
  }

  /** Where a journey starts or ends: `{town: id}` or `{point: unit vector}`. */
  #place(place, year) {
    if (place.town !== undefined) {
      const placed = this.towns.get(place.town), own = this.townNodes.get(place.town);
      if (placed && own) return this.nearest(placed.toVec(placed.plan.core.x, placed.plan.core.y), year, own);
      const node = this.cityNodes.get(place.town);
      if (node !== undefined) return { node };
      const town = this.W.cities[place.town];
      return town ? this.nearest(llToVec(...townPosition(this.W, town)), year) : null;
    }
    return this.nearest(place.point, year);
  }

  /** Is an edge there and unbroken in a year (the world's present if none is given)? */
  open(e, year = Infinity) {
    const now = year === Infinity ? this.W.endYear ?? Infinity : year;
    return e.built <= now && !e.shut?.some((d) => d.from <= now && now < d.until);
  }

  /**
   * The quickest journey between two places. Ways broken by war or disaster and not yet repaired are closed; where that
   * lengthens the journey or stops it, `detour` says what is in the way.
   * @returns {{points:number[][], metres:number, km:number, hours:number, days:number, crossings:{bridge:number,ford:number,ferry:number}, legs:{name:string, metres:number, town:number|null}[], detour:object[]}|null}
   */
  route(from, to, { year = Infinity } = {}) {
    const way = this.#search(from, to, year, false), now = year === Infinity ? this.W.endYear ?? Infinity : year;
    if (!this.edges.some((e) => e.shut?.some((d) => d.from <= now && now < d.until))) return way && { ...way, detour: [] };
    // what the way would be with nothing broken, to say what stands in it
    const whole = this.#search(from, to, year, true);
    if (!way) return null;
    const longer = whole && whole.days < way.days - 1e-4;
    return { ...way, detour: longer ? whole.broken : [] };
  }

  /** The breaks that stand in the way where there is no journey to be had; empty if there would be none even unbroken. */
  inTheWay(from, to, { year = Infinity } = {}) {
    return this.#search(from, to, year, true)?.broken ?? [];
  }

  #search(from, to, year, ignoreDamage) {
    const A = this.#place(from, year), B = this.#place(to, year);
    if (!A || !B) return null;
    const now = year === Infinity ? this.W.endYear ?? Infinity : year;
    const open = (i) => (ignoreDamage ? this.edges[i].built <= now : this.open(this.edges[i], year));
    // the ways on to the graph and off it, each with its cost
    const ends = (X, leaving) => {
      if (X.node !== undefined) return [{ node: X.node, hours: 0, piece: null }];
      const e = this.edges[X.edge], walk = X.off / 1000 / pace('offroad', 0), d = e.daily;
      return leaving
        ? [{ node: e.a, hours: walk + e.back * d * X.at, piece: [X.edge, X.at, 0] }, { node: e.b, hours: walk + e.hours * d * (1 - X.at), piece: [X.edge, X.at, 1] }]
        : [{ node: e.a, hours: walk + e.hours * d * X.at, piece: [X.edge, 0, X.at] }, { node: e.b, hours: walk + e.back * d * (1 - X.at), piece: [X.edge, 1, X.at] }];
    };
    const best = new Float64Array(this.nodes.length).fill(Infinity), came = new Array(this.nodes.length), heap = new MinHeap(256);
    for (const s of ends(A, true)) if (s.hours < best[s.node]) { best[s.node] = s.hours; came[s.node] = { piece: s.piece, from: -1 }; heap.push(s.hours, s.node); }
    const goals = ends(B, false);
    let total = Infinity, last = null;
    if (A.edge !== undefined && A.edge === B.edge) { // both on one way: straight along it
      const e = this.edges[A.edge];
      total = (A.off + B.off) / 1000 / pace('offroad', 0) + (B.at >= A.at ? e.hours : e.back) * e.daily * Math.abs(B.at - A.at);
      last = { node: -1, piece: [A.edge, A.at, B.at] };
    }
    while (heap.length) {
      const n = heap.pop(), d = heap.lastKey;
      if (d >= total) break;
      if (d > best[n]) continue;
      for (const g of goals) if (g.node === n && d + g.hours < total) { total = d + g.hours; last = { node: n, piece: g.piece }; }
      for (const i of this.nodes[n].edges) {
        if (!open(i)) continue;
        const e = this.edges[i], forward = e.a === n, next = forward ? e.b : e.a, h = d + (forward ? e.hours : e.back) * e.daily;
        if (h < best[next]) { best[next] = h; came[next] = { from: n, piece: [i, forward ? 0 : 1, forward ? 1 : 0] }; heap.push(h, next); }
      }
    }
    if (!last) return null;
    const pieces = [];
    if (last.piece) pieces.push(last.piece);
    for (let n = last.node; n >= 0;) { const c = came[n]; if (c.piece) pieces.push(c.piece); n = c.from; }
    pieces.reverse();
    const way = this.#assemble(A, B, pieces, total);
    if (way && ignoreDamage) way.broken = pieces.flatMap(([i]) => (this.edges[i].shut ?? []).filter((d) => d.from <= now && now < d.until));
    return way;
  }

  #assemble(A, B, pieces, elapsed) {
    const points = [], legs = [], crossings = { bridge: 0, ford: 0, ferry: 0 };
    let metres = 0, hours = (A.off ?? 0) / 1000 / pace('offroad', 0) + (B.off ?? 0) / 1000 / pace('offroad', 0);
    const put = (p) => { const last = points.at(-1); if (!last || chord3(last, p) * this.Rm > 0.01) points.push(p); };
    const walked = (X) => { if (X.off > 1) metres += X.off; };
    if (A.from) { if (A.off > 1) put(norm3(A.from)); walked(A); }
    for (const [i, u, v] of pieces) {
      const e = this.edges[i], run = [0];
      for (let k = 1; k < e.pts.length; k++) run.push(run[k - 1] + chord3(e.pts[k - 1], e.pts[k]) * this.Rm);
      const total = run.at(-1), s = Math.min(u, v) * total, t = Math.max(u, v) * total, part = [];
      const at = (d) => {
        let k = 1;
        while (k < run.length - 1 && run[k] < d) k++;
        return mixDir(e.pts[k - 1], e.pts[k], run[k] > run[k - 1] ? (d - run[k - 1]) / (run[k] - run[k - 1]) : 0);
      };
      part.push(u <= 0 || u >= 1 ? e.pts[u <= 0 ? 0 : e.pts.length - 1] : at(s));
      if (u > v) part[0] = u >= 1 ? e.pts.at(-1) : at(t);
      const inner = e.pts.filter((_, k) => run[k] > s + 0.01 && run[k] < t - 0.01);
      if (u > v) inner.reverse();
      part.push(...inner, v <= 0 || v >= 1 ? e.pts[v <= 0 ? 0 : e.pts.length - 1] : at(v * total));
      part.forEach(put);
      const length = e.length * Math.abs(v - u);
      metres += length;
      hours += (v >= u ? e.hours : e.back) * Math.abs(v - u);
      for (const m of e.marks) if (m.at >= Math.min(u, v) * e.length && m.at <= Math.max(u, v) * e.length) crossings[m.type]++;
      const leg = legs.at(-1);
      if (leg && leg.name === e.name && leg.town === e.town) leg.metres += length;
      else if (length > 0.5) legs.push({ name: e.name, metres: length, town: e.town });
    }
    if (B.from) { if (B.off > 1) put(norm3(B.from)); walked(B); }
    if (!points.length) return null;
    if (points.length === 1) points.push(points[0]);
    // `hours` are those under way; `days` count the nights too
    return { points, metres, km: Math.round(metres / 1000), hours, days: elapsed / 24, crossings, legs };
  }
}

const cache = new WeakMap();

/** The way graph of a world as it stands: its roads and the streets of every town and quarter planned so far. */
export function waysOf(W) {
  const surface = surfaceOf(W);
  const version = `${surface.townVersion}|${[...surface.towns.values()].map((t) => t.plan.quarterVersion ?? 0).join()}`;
  let had = cache.get(W);
  if (!had || had.version !== version || had.network !== W.network) {
    had = { graph: new WayGraph(W, surface.towns), version, network: W.network };
    cache.set(W, had);
  }
  return had.graph;
}
