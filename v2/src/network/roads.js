/**
 * The road network. Which towns connect, and at what class, is decided by the transport stage on the simulation grid; this
 * module decides where each road actually runs, on the true ground, and stores it.
 *
 *  1. Every road is routed on hexes of up to level 11, inside a corridor round its coarse path, and again
 *     on much finer hexes near each town. Later roads get a discount for following earlier ones, so they merge.
 *  2. The hexes used form a graph. Chains between towns and junctions become edges, straightened and smoothed once, so roads
 *     that share a way share one line.
 *  3. A railway does not run into the middle of a town: every line a town has ends at one station set back from it, lines
 *     coming from different sides meeting there, and a road takes people the rest of the way.
 *  4. Wherever an edge is over water, a bridge, ford or ferry is recorded, by technology and width.
 *
 * The stored line is the road: nothing adds detail to it later.
 */
import { addressOf, addressVec, neighboursOf, levelForKm, spacingKm, tangentFrame } from '../kernel/hexgrid.js';
import { MinHeap } from '../kernel/heap.js';
import { WATER, flowing } from '../surface/field.js';
import { clamp, mixDir } from '../kernel/math.js';
import { standard, RURAL } from '../ways/standards.js';
import { roundCorners, stations, profile, earthworks, steepest, metresBetween } from '../ways/alignment.js';
import { townVector } from '../surface/siting.js';

/** How far from a town the road is routed on the finest hexes, metres. */
const APPROACH = 9000;
const WATER_COST = 25, REUSE = 0.5;
/** The widest stream a road passes over in a culvert, metres. */
const CULVERT = 7;
/**
 * How strongly a search leans toward its goal. It must stay close to the reuse discount: a search that leans much harder never
 * looks aside for the road already there, and neighbouring roads run side by side instead of merging.
 */
const PULL = 0.62;
/** The grade at which a road costs twice as much per metre as on the flat; railways tolerate far less. */
const GRADE = 0.06, RAIL_GRADE = 0.03;
/** A link needing a longer sea crossing than this is not built, metres. */
const MAX_FERRY = 60000;


/** One level of fine hexes: what the ground is like at each, found once. */
class Terrain {
  constructor(surface, level) {
    this.S = surface; this.level = level;
    this.spacing = spacingKm(level, surface.grid.R) * 1000;
    this.cache = new Map();
    this.list = [];
    this.searches = 0;
    this.used = new Set(); // links already carrying a road
  }

  node(a) {
    const id = a.face * 2 ** 44 + a.i * 2 ** 22 + a.j;
    let n = this.cache.get(id);
    if (!n) {
      const S = this.S, v = addressVec(a), z = S.ground(v, this.spacing / 2);
      const water = S.wet && z <= 0 ? 1 : S.lakeAt(v, z) ? 1 : 0;
      const river = !water && !!S.nearestLine('river', v, this.spacing * 0.55, Math.max(20, this.spacing / 8));
      n = { id, k: this.list.length, a, v, z, water, river, nbrs: null, seen: 0, g: 0, prev: null };
      this.list.push(n);
      this.cache.set(id, n);
    }
    return n;
  }

  neighbours(n) { return (n.nbrs ??= neighboursOf(n.a).map((a) => this.node(a))); }

  at(v) { return this.node(addressOf(this.level, v[0], v[1], v[2])); }

  link(a, b) { return a.k < b.k ? a.k * 4194304 + b.k : b.k * 4194304 + a.k; }

  /**
   * A* from one hex to another over the hexes `allowed` admits.
   * @returns {object[]|null} the nodes, start first
   */
  route(start, goal, allowed, grade = GRADE) {
    const Rm = this.S.Rm, search = ++this.searches, heap = new MinHeap(256);
    start.seen = search; start.g = 0; start.prev = null;
    heap.push(0, start.k);
    let steps = 0;
    while (heap.length && steps++ < 150000) {
      const n = this.list[heap.pop()], d = n.g;
      if (heap.lastKey > d + metresBetween(n.v, goal.v, Rm) * PULL + 1) continue; // an older, costlier entry
      if (n === goal) {
        const path = [];
        for (let x = n; x; x = x.prev) path.push(x);
        return path.reverse();
      }
      for (const j of this.neighbours(n)) {
        if (j !== goal && !allowed(j)) continue;
        const len = metresBetween(n.v, j.v, Rm), slope = Math.abs(j.z - n.z) / len;
        let cost = len * (1 + Math.min(24, (slope / grade) ** 2));
        if (j.water) cost *= WATER_COST;
        if (j.river && !n.river) cost += this.spacing * 2.5; // better to cross a river once
        if (this.used.has(this.link(n, j))) cost *= REUSE;
        const next = d + cost;
        if (j.seen === search && next >= j.g) continue;
        j.seen = search; j.g = next; j.prev = n;
        heap.push(next + metresBetween(j.v, goal.v, Rm) * PULL, j.k);
      }
    }
    return null;
  }
}

/** The longest unbroken stretch of water along a way, metres. */
function longestWet(nodes, Rm) {
  let worst = 0, run = 0;
  for (let i = 1; i < nodes.length; i++) {
    run = nodes[i].water ? run + metresBetween(nodes[i - 1].v, nodes[i].v, Rm) : 0;
    worst = Math.max(worst, run);
  }
  return worst;
}

/**
 * The waypoints of one road: town, hexes, town. Each waypoint is {key, v, level}. Null when there is no reasonable way: the
 * search fails, or the way would need a sea crossing no road traffic would justify.
 */
function waypoints(S, far, near, road, townV) {
  const g = S.grid, corridor = new Set();
  for (const c of road.path) { corridor.add(c); for (const j of g.neighbours(c)) corridor.add(j); }
  const from = townV(road.a), to = townV(road.b), grade = road.cls >= 3 ? RAIL_GRADE : GRADE;
  const inCorridor = (n) => corridor.has(g.cellAt(n.v[0], n.v[1], n.v[2]));
  const coarse = far.route(far.at(from), far.at(to), inCorridor, grade);
  if (!coarse || longestWet(coarse, S.Rm) > MAX_FERRY) return null;
  const use = (terrain, nodes) => { for (let i = 1; i < nodes.length; i++) terrain.used.add(terrain.link(nodes[i - 1], nodes[i])); };

  // near each town the way is found again on the finest hexes, out to where the coarse way leaves the approach
  const approach = (town, nodes) => {
    let k = nodes.findIndex((n) => metresBetween(n.v, town, S.Rm) > APPROACH);
    if (k < 0) k = nodes.length - 1;
    const exit = near.at(nodes[k].v), start = near.at(town), reach = metresBetween(town, nodes[k].v, S.Rm) * 1.35 + 1500;
    const path = near.route(start, exit, (n) => metresBetween(n.v, town, S.Rm) < reach, grade);
    return path && { path, k };
  };
  const key = (t, n) => `${t.level}:${n.id}`;
  const A = approach(from, coarse), B = approach(to, coarse.slice().reverse());
  if (!A || !B) return null;
  const lastCoarse = coarse.length - 1 - B.k;
  const out = [{ key: `town:${road.a}`, v: from, town: road.a }];
  if (A.k >= lastCoarse) { // the towns are close enough for one fine search between them
    const direct = near.route(near.at(from), near.at(to), (n) => metresBetween(n.v, from, S.Rm) + metresBetween(n.v, to, S.Rm) < metresBetween(from, to, S.Rm) * 1.5 + 3000, grade);
    if (!direct) return null;
    use(near, direct);
    for (const n of direct.slice(1, -1)) out.push({ key: key(near, n), v: n.v, level: near });
  } else {
    use(near, A.path); use(near, B.path);
    for (const n of A.path.slice(1)) out.push({ key: key(near, n), v: n.v, level: near });
    for (const n of coarse.slice(A.k + 1, lastCoarse)) out.push({ key: key(far, n), v: n.v, level: far });
    for (const n of B.path.slice(1).reverse()) out.push({ key: key(near, n), v: n.v, level: near });
  }
  use(far, coarse);
  out.push({ key: `town:${road.b}`, v: to, town: road.b });
  return out;
}

/** Drop the zigzag of a hex path: jump ahead while the straight line is dry and no steeper than the way found. */
function straighten(S, pts) {
  if (pts.length < 3) return pts.map((p) => p.v);
  const height = pts.map((p) => S.ground(p.v, 60));
  const out = [pts[0].v];
  for (let i = 0; i < pts.length - 1;) {
    let j = i + 1, steep = Math.abs(height[j] - height[i]) / Math.max(1, metresBetween(pts[i].v, pts[j].v, S.Rm));
    while (j + 1 < pts.length && j - i < 6) {
      steep = Math.max(steep, Math.abs(height[j + 1] - height[j]) / Math.max(1, metresBetween(pts[j].v, pts[j + 1].v, S.Rm)));
      const len = metresBetween(pts[i].v, pts[j + 1].v, S.Rm), steps = Math.max(2, Math.min(40, Math.ceil(len / 150)));
      let clear = true, last = height[i];
      for (let s = 1; s <= steps && clear; s++) {
        const v = mixDir(pts[i].v, pts[j + 1].v, s / steps), z = S.ground(v, 60);
        clear = !(S.wet && z <= 0) && Math.abs(z - last) / (len / steps) <= steep * 1.2 + 0.03;
        last = z;
      }
      if (!clear) break;
      j++;
    }
    out.push(pts[j].v);
    i = j;
  }
  return out;
}

/** How far from the middle of a town its station stands, metres: a good walk, further for a greater town. */
export const stationSetback = (people) => clamp(0.55 * Math.sqrt(people / 0.015 / Math.PI), 300, 1800);

/** The point `m` metres along a line from its start, and the index of the first of its points past it. */
function alongLine(line, m, Rm) {
  let run = 0;
  for (let i = 1; i < line.length; i++) {
    const len = metresBetween(line[i - 1], line[i], Rm);
    if (run + len >= m && len > 0) return { v: mixDir(line[i - 1], line[i], (m - run) / len), next: i, length: run + len };
    run += len;
  }
  return { v: line.at(-1), next: line.length, length: run };
}

/** The way round a town from one point to another at their distance from its middle, never cutting across it. */
function roundTown(centre, from, to, Rm) {
  const { east, north } = tangentFrame(centre);
  const polar = (v) => { const x = (v[0] - centre[0]) * east[0] + (v[1] - centre[1]) * east[1] + (v[2] - centre[2]) * east[2], y = (v[0] - centre[0]) * north[0] + (v[1] - centre[1]) * north[1] + (v[2] - centre[2]) * north[2]; return [Math.hypot(x, y), Math.atan2(y, x)]; };
  const [r0, a0] = polar(from), [r1, a1] = polar(to);
  let turn = a1 - a0;
  turn = Math.atan2(Math.sin(turn), Math.cos(turn));
  const n = Math.max(1, Math.ceil(Math.abs(turn) * Math.max(r0, r1) * Rm / 150)), out = [];
  for (let k = 1; k < n; k++) {
    const t = k / n, r = r0 + (r1 - r0) * t, a = a0 + turn * t, x = Math.cos(a) * r, y = Math.sin(a) * r;
    const v = [0, 1, 2].map((i) => centre[i] + east[i] * x + north[i] * y), l = Math.hypot(...v);
    out.push(v.map((c) => c / l));
  }
  return [...out, to];
}

/**
 * End every railway at its town's station. A town's greatest, longest line says where the station is, a setback from the
 * middle along it, and keeps its last stretch as the road in; its other lines come round to meet it there.
 * @param {{a:string, b:string, cls:number, built:number, line:number[][]}[]} chains
 * @param {Map<string, object>} points chain ends by key, `town` on a town's own
 */
function endAtStations(W, S, chains, points) {
  const Rm = S.Rm, ends = new Map(); // town → [{chain, end}]
  for (const chain of chains) {
    if (chain.cls < 3) continue;
    for (const end of ['a', 'b']) {
      const town = points.get(chain[end]).town;
      if (town !== undefined) (ends.get(town) ?? ends.set(town, []).get(town)).push({ chain, end });
    }
  }
  const roads = [];
  for (const [town, lines] of ends) {
    const lengthOf = (chain) => chain.line.reduce((s, v, i) => s + (i ? metresBetween(chain.line[i - 1], v, Rm) : 0), 0);
    lines.sort((p, q) => q.chain.cls - p.chain.cls || lengthOf(q.chain) - lengthOf(p.chain));
    const centre = townVector(W, W.cities[town]);
    let setback = stationSetback(W.cities[town].pop), station = null;
    const key = `station:${town}`;
    for (const { chain, end } of lines) {
      // measured from this town's end
      const line = end === 'a' ? chain.line.slice() : chain.line.slice().reverse(), total = lengthOf(chain);
      const back = Math.min(setback, total * 0.35), cut = alongLine(line, back, Rm);
      let rest = [cut.v, ...line.slice(cut.next)];
      if (!station) {
        station = cut.v; setback = back;
        points.set(key, { v: station, station: town });
        // the road in, along the ground the line was routed over
        roads.push({ a: key, b: chain[end], cls: 2, built: chain.built, line: [station, ...line.slice(0, cut.next).reverse()], station: true });
      } else rest = [...roundTown(centre, cut.v, station, Rm).reverse(), ...rest.slice(1)];
      chain.line = end === 'a' ? rest : rest.reverse();
      chain[end] = key;
    }
  }
  return roads;
}

/** Stations along a finished road, metres apart: what its profile and earthworks are worked out on. */
const STATION = 120;

/**
 * The road's profile: fitted to the true ground at the grade of its kind, raised over bridges to clear the water, laid at
 * water level where it fords or ferries.
 */
function level(S, line, at, structures, std) {
  const ground = [], floor = [], afloat = [], tmp = {};
  for (let i = 0; i < line.length; i++) {
    const s = S.natural(line[i], 12, tmp), span = structures.find((q) => at[i] >= q.from && at[i] <= q.to);
    const water = s.water ? s.level : null;
    // under a bridge the profile is not asked to reach the bed
    ground.push(water ?? s.z);
    floor.push(span?.type === 'bridge' && water !== null ? water + (flowing(s.water) ? 2 + s.flowWidth * 0.02 : 6) : null);
    afloat.push(!!span);
  }
  const { z, steep } = profile(at, ground, floor, std.maxGrade);
  return { z, steep, works: earthworks(at, z, ground, std.cut, std.fill, (i) => afloat[i]), grade: steepest(at, z) };
}

/** Wet stretches of an edge, metres from its start, and what carries the road over each. */
function structuresOf(S, pts, tl) {
  const out = [], tmp = {};
  let run = 0, next = 0, open = null;
  const close = () => {
    if (!open) return;
    const length = open.to - open.from + 50;
    let type;
    if (open.river) type = tl >= 2 ? 'bridge' : open.width < 140 ? 'ford' : 'ferry';
    else type = (tl >= 3 && length < 900) || (tl >= 2 && length < 200) ? 'bridge' : length < 80 ? 'ford' : 'ferry';
    out.push({ from: Math.max(0, open.from - 25), to: open.to + 25, type });
    open = null;
  };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], len = metresBetween(a, b, S.Rm);
    // water is only looked for closely where the piece comes near some: low ground, a lake or a river
    const probes = Math.max(1, Math.ceil(len / 300));
    let near = false;
    for (let s = 0; s <= probes && !near; s++) {
      const v = mixDir(a, b, s / probes), z = S.ground(v, 150);
      near = (S.wet && z < 160) || S.lakeAt(v, z - 60) || S.waterNear(v, 600, CULVERT);
    }
    while (next <= run + len) {
      if (near) {
        const v = mixDir(a, b, len ? (next - run) / len : 0), s = S.natural(v, 8, tmp);
        if (s.water && !(s.water === WATER.STREAM && s.flowWidth < CULVERT)) {
          open ??= { from: next, to: next, river: false, width: 0 };
          open.to = next;
          if (flowing(s.water)) { open.river = true; open.width = Math.max(open.width, s.flowWidth); }
        } else close();
      } else close();
      next += 50;
    }
    run += len;
  }
  close();
  return { structures: out, length: run };
}

/**
 * @param {object} W a world with sited towns and the transport stage's coarse roads (`W.transport.roads`)
 * @param {import('../surface/field.js').Surface} S
 * @returns {{nodes: object[], edges: object[], refused: object[]}} `refused` lists the links the ground does not allow
 */
export function buildRoads(W, S) {
  const g = W.grid, tl = W.techNow ?? W.params.tech;
  const far = new Terrain(S, Math.min(g.level + 4, 11)), near = new Terrain(S, levelForKm(0.2, g.R));
  const townV = (id) => townVector(W, W.cities[id]);

  // route in order of importance, so lesser roads join greater ones
  const roads = (W.transport?.roads ?? []).slice().sort((a, b) => b.cls - a.cls || b.traffic - a.traffic);
  const points = new Map(), links = new Map(); // key → point; key → neighbour key → {cls, built}
  const join = (u, v, cls, built) => {
    const m = links.get(u) ?? links.set(u, new Map()).get(u), had = m.get(v);
    m.set(v, { cls: Math.max(had?.cls ?? 0, cls), built: Math.min(had?.built ?? Infinity, built) });
  };
  const refused = [];
  for (const road of roads) {
    const way = waypoints(S, far, near, road, townV);
    if (!way) { refused.push(road); continue; }
    for (let i = 0; i < way.length; i++) {
      points.set(way[i].key, way[i]);
      if (i && way[i].key !== way[i - 1].key) { join(way[i - 1].key, way[i].key, road.cls, road.built ?? 0); join(way[i].key, way[i - 1].key, road.cls, road.built ?? 0); }
    }
  }

  // chains between towns, junctions and changes of class or age are the edges
  const isNode = (k) => {
    const m = links.get(k);
    if (points.get(k).town !== undefined || m.size !== 2) return true;
    const [a, b] = m.values();
    return a.cls !== b.cls || a.built !== b.built;
  };
  const done = new Set(), chains = [];
  const pair = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  for (const start of links.keys()) {
    if (!isNode(start)) continue;
    for (const [first, { cls, built }] of links.get(start)) {
      if (done.has(pair(start, first))) continue;
      const chain = [start, first];
      done.add(pair(start, first));
      while (!isNode(chain.at(-1))) {
        const here = chain.at(-1), step = [...links.get(here).keys()].find((k) => k !== chain.at(-2));
        done.add(pair(here, step));
        chain.push(step);
      }
      const std = standard(RURAL[clamp(cls, 1, 4)], tl);
      chains.push({ a: chain[0], b: chain.at(-1), cls, built, line: roundCorners(straighten(S, chain.map((k) => points.get(k))), S.Rm, std.minRadius) });
    }
  }
  chains.push(...endAtStations(W, S, chains, points));

  const nodes = [], nodeId = new Map(), edges = [];
  const node = (k) => {
    let id = nodeId.get(k);
    if (id === undefined) { id = nodes.length; nodeId.set(k, id); const p = points.get(k); nodes.push({ p: p.v, city: p.town ?? -1, ...(p.station !== undefined ? { station: p.station } : {}) }); }
    return id;
  };
  for (const { a, b, cls, built, line: raw, station } of chains) {
    const std = standard(RURAL[clamp(cls, 1, 4)], tl);
    const { pts: line, at } = stations(raw, S.Rm, STATION);
    const flat = new Float64Array(line.length * 3);
    line.forEach((v, i) => flat.set(v, i * 3));
    const { structures, length } = structuresOf(S, line, tl);
    const { z, steep, works, grade } = level(S, line, at, structures, std);
    edges.push({ kind: cls >= 3 ? 'rail' : 'road', cls: clamp(cls, 1, 4), built, a: node(a), b: node(b), points: flat, z, works, grade, steep, width: std.width, structures, length, ...(station ? { station: true } : {}) });
  }
  return { nodes, edges, refused };
}
