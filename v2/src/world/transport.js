/**
 * Transport: the route network over land, water, air and orbit.
 *
 * Roads follow least-cost paths over the terrain (slope, rivers, swamp, forest, desert, ice) between settlements chosen by a
 * gravity model; the traffic each stretch carries decides its class (track, road, railway, maglev, bounded by tech level).
 * Ships link ports over water, helped or hindered by the prevailing wind; air and shuttle links join the great cities.
 * Travel time to the starport yields the access field and the share of the population the starport can reach, which the
 * economy pays for. How fast people travel, by tech level, is set in ways/standards.js.
 */
import { measureTrade } from './commerce.js';
import { pace, daysFactor } from '../ways/standards.js';
import { MinHeap } from '../kernel/heap.js';
import { clamp } from '../kernel/math.js';
import { BIOME } from '../data/earth.js';
import { buildRoads } from '../network/roads.js';
import { riverWidth, navigableWidth } from '../network/geometry.js';
import { surfaceOf } from '../surface/field.js';
import { cheapest } from './connections.js';

/** The hours that pass over a kilometre by one way of travelling, nights and halts included. */
const hoursPerKm = (mode, tl) => daysFactor(mode, tl) / pace(mode, tl);
const CLASS_MODE = [null, 'track', 'road', 'railway', 'maglev'];

/** Working arrays for searches, kept per grid: a search touches few of a grid's cells, so they are stamped, not cleared. */
const workspaces = new WeakMap();
function workspace(g) {
  let w = workspaces.get(g);
  if (!w) { w = { dist: new Float64Array(g.N), prev: new Int32Array(g.N), seen: new Uint32Array(g.N), search: 0 }; workspaces.set(g, w); }
  return w;
}

/**
 * Least-cost path with early exit. cost(from, to, km) may return Infinity. `atLeast` is a lower bound on the cost of a
 * kilometre: above zero it steers the search toward the goal without changing which way is cheapest.
 * @returns {{path: number[], cost: number}|null}
 */
export function shortestPath(g, from, to, cost, maxCost = Infinity, atLeast = 0) {
  if (from === to) return { path: [from], cost: 0 };
  const w = workspace(g), { dist, prev, seen } = w, search = ++w.search;
  const x = g.x[to], y = g.y[to], z = g.z[to];
  const ahead = atLeast ? (c) => atLeast * g.R * Math.hypot(g.x[c] - x, g.y[c] - y, g.z[c] - z) : () => 0;
  const heap = new MinHeap(256);
  seen[from] = search; dist[from] = 0; prev[from] = -1;
  heap.push(ahead(from), from);
  while (heap.length) {
    const c = heap.pop(), d = dist[c];
    if (heap.lastKey > d + ahead(c) + 1e-6) continue; // an older, costlier entry
    if (c === to) {
      const path = [];
      for (let k = to; k >= 0; k = prev[k]) path.push(k);
      return { path: path.reverse(), cost: d };
    }
    for (let k = 0; k < 6; k++) {
      const j = g.nbr[c * 6 + k];
      if (j < 0) continue;
      const step = cost(c, j, g.nd[c * 6 + k]);
      if (!Number.isFinite(step)) continue;
      const nd = d + step;
      if (nd > maxCost || (seen[j] === search && nd >= dist[j])) continue;
      seen[j] = search; dist[j] = nd; prev[j] = c;
      heap.push(nd + ahead(j), j);
    }
  }
  return null;
}

/** Terrain difficulty multiplier per cell for overland movement (1 = open easy ground). */
function terrainDifficulty(W, P) {
  const N = W.grid.N, d = new Float32Array(N);
  const riverQ = (W.riverThreshold ?? 1e9) * 4;
  for (let c = 0; c < N; c++) {
    if (P.hasOceans && W.elev[c] <= 0) { d[c] = Infinity; continue; }
    if (W.lake?.[c] >= 0 && W.lakeDepth[c] > 0) { d[c] = Infinity; continue; }
    let m = 1 + 14 * Math.min(0.2, W.slope[c]);
    const b = W.biome[c];
    if (b === BIOME['Wetland and swamp']) m *= 2.6;
    else if (b === BIOME['Tropical rainforest']) m *= 1.6;
    else if (W.biome[c] >= 5 && W.biome[c] <= 8) m *= 1.25;
    else if (b === BIOME['Hot desert']) m *= 1.4;
    if (W.ice?.[c]) m *= 6;
    if (W.sites?.length) { /* WWN movement modifiers are applied in the loop below */ }
    if ((W.discharge?.[c] ?? 0) > riverQ) m *= 1.8; // a river to be forded or bridged
    d[c] = m;
  }
  for (const s of W.sites ?? []) {
    if (s.fx?.move) {
      for (let k = 0; k < 6; k++) { const j = W.grid.nbr[s.cell * 6 + k]; if (j >= 0) d[j] /= s.fx.move; }
      d[s.cell] /= s.fx.move;
    }
  }
  return d;
}

/** Following a road already chosen costs this share of building anew. */
const SHARED = 0.5;

/**
 * The roads history built (connections.js), traced over the terrain in the order they were built, so a later road follows
 * an earlier one where it can. A road the ground does not allow is left out. Today's demand is then sent along the cheapest
 * ways, which gives the traffic each one carries.
 */
function traceLinks(g, W, cities, landCost) {
  const at = new Map(cities.map((c, i) => [c.id, i]));
  const mass = g.components((c) => Number.isFinite(landCost(c, c, 1))).label;
  const shared = new Set(), key = (a, b) => (a < b ? a * g.N + b : b * g.N + a);
  const cost = (a, b, km) => landCost(a, b, km) * (shared.has(key(a, b)) ? SHARED : 1);
  const along = (path, f) => { let sum = 0; for (let k = 1; k < path.length; k++) sum += f(path[k - 1], path[k], g.gc(path[k - 1], path[k])); return sum; };
  const links = [], next = cities.map(() => []);
  for (const way of (W.links ?? []).filter((l) => l.mode === 'road').sort((x, y) => x.built - y.built)) {
    const i = at.get(way.a), j = at.get(way.b);
    if (i === undefined || j === undefined) continue;
    const a = cities[i].cell, b = cities[j].cell;
    if (mass && mass[a] >= 0 && mass[b] >= 0 && mass[a] !== mass[b]) continue;
    const d = g.gc(a, b), r = shortestPath(g, a, b, cost, d * 5, SHARED);
    if (!r) continue;
    const link = { a: way.a, b: way.b, path: r.path, km: d, built: way.built, effort: Math.max(1, along(r.path, landCost)), traffic: 0 };
    for (let k = 1; k < r.path.length; k++) shared.add(key(r.path[k - 1], r.path[k]));
    links.push(link);
    next[i].push({ to: j, link, cost: link.effort }); next[j].push({ to: i, link, cost: link.effort });
  }
  const own = cities.map(() => 0), through = cities.map(() => 0);
  for (let i = 0; i < cities.length; i++) {
    const { via } = cheapest(next, i);
    for (let j = i + 1; j < cities.length; j++) {
      const load = (cities[i].total * cities[j].total) / (g.gc(cities[i].cell, cities[j].cell) ** 2 + 2500);
      for (let x = j; via[x]; x = via[x].from) { via[x].link.traffic += load; if (via[x].from !== i) through[via[x].from] += load; }
      if (via[j]) { own[i] += load; own[j] += load; } // the trade between the two themselves
    }
  }
  return { links, own, through };
}

/** Class by the traffic carried: the expensive ways go only where the load justifies them. */
function classify(tl, links) {
  const traffic = links.map((l) => l.traffic).sort((a, b) => a - b), q = (f) => traffic[Math.floor(traffic.length * f)] ?? 0;
  for (const r of links) {
    let cls = 1;
    if (tl >= 1 && r.traffic >= q(0.3)) cls = 2;
    if (tl >= 2 && r.traffic >= q(0.75)) cls = 3;
    if (tl >= 4 && r.traffic >= q(0.92)) cls = 4;
    r.cls = cls;
  }
}

export function runTransport(W, P, rng) {
  const g = W.grid, N = g.N, tl = W.techNow ?? P.tech;
  const cities = W.aliveCities ?? [];
  const diff = terrainDifficulty(W, P);
  const landCost = (a, b, km) => { const m = (diff[a] + diff[b]) / 2; return Number.isFinite(m) ? km * m : Infinity; };

  const T = { tl, roads: [], seaLanes: [], air: [], ports: [], roadClass: new Uint8Array(N), traffic: new Float32Array(N), access: null, reach: 0 };
  W.transport = T;
  if (cities.length < 1) { T.access = new Float32Array(N).fill(Infinity); return; }

  const { links, own, through } = traceLinks(g, W, cities, landCost);
  classify(tl, links);
  T.roads = links.map((r) => ({ a: r.a, b: r.b, path: r.path, km: Math.round(r.km), cls: r.cls, traffic: r.traffic, built: r.built }));

  // where each of those roads really runs, on the true ground; a link the ground does not allow is not built
  const surface = surfaceOf(W), built = buildRoads(W, surface);
  W.network.roads = built.edges; W.network.roadNodes = built.nodes;
  surface.resetRoads();
  T.roads = T.roads.filter((r) => !built.refused.some((x) => x.a === r.a && x.b === r.b));
  for (const r of T.roads) for (const c of r.path) { T.roadClass[c] = Math.max(T.roadClass[c], r.cls); T.traffic[c] += r.traffic; }

  /* ports and sea lanes */
  // a river town is a port only where its river is wide enough for the vessels of the age
  const riverPort = (c) => W.riverOrder?.[c.cell] > 0 && riverWidth(W.discharge[c.cell]) >= navigableWidth(tl);
  const portCities = cities.filter((c) => c.coastal || (riverPort(c) && tl >= 1));
  portCities.sort((a, b) => b.total - a.total);
  T.ports = portCities.map((c, i) => ({ city: c.id, name: c.name, rank: i < Math.max(2, portCities.length * 0.2) ? 'Major port' : 'Minor port', kind: c.coastal ? 'sea' : 'river', pop: c.total }));
  for (const c of cities) {
    const port = T.ports.find((p) => p.city === c.id);
    if (port?.rank === 'Major port' && !c.roles.includes('major port')) c.roles.push('major port');
  }
  const townCells = new Set(cities.map((c) => c.cell));
  const sinLon = new Float64Array(N), cosLon = new Float64Array(N), sinLat = new Float64Array(N), cosLat = new Float64Array(N);
  for (let c = 0; c < N; c++) { sinLon[c] = Math.sin(g.lon[c]); cosLon[c] = Math.cos(g.lon[c]); sinLat[c] = Math.sin(g.lat[c]); cosLat[c] = Math.cos(g.lat[c]); }
  const seaCost = (a, b, km) => {
    const wa = P.hasOceans && W.elev[a] <= 0, wb = P.hasOceans && W.elev[b] <= 0;
    if (!wb && !townCells.has(b)) return Infinity;
    if (!wa && !townCells.has(a)) return Infinity;
    const dx = g.x[b] - g.x[a], dy = g.y[b] - g.y[a], dz = g.z[b] - g.z[a];
    const east = dz * cosLon[a] - dx * sinLon[a], north = dy * cosLat[a] - sinLat[a] * (dx * cosLon[a] + dz * sinLon[a]);
    const hl = Math.sqrt(east * east + north * north) || 1, wind = (east / hl) * (W.windU?.[a] ?? 0) + (north / hl) * (W.windV?.[a] ?? 0);
    const seasonal = W.seaIce?.[b] ? 1 + 0.5 * (countBits(W.seaIce[b]) / 12) : 1;
    return km * 0.22 * (1 - 0.35 * clamp(wind, -1, 1)) * seasonal;
  };
  if (P.hasOceans && tl >= 0.5) {
    // which bodies of water each port opens on: ports that share none are never searched for
    const water = g.components((c) => W.elev[c] <= 0).label;
    const waters = (c) => new Set([c.cell, ...g.neighbours(c.cell)].map((j) => water[j]).filter((k) => k >= 0));
    const byId = new Map(cities.map((c) => [c.id, c]));
    const ways = (W.links ?? []).filter((l) => l.mode === 'sea' && byId.has(l.a) && byId.has(l.b)).sort((x, y) => x.built - y.built);
    for (const way of ways) {
      if (T.seaLanes.length >= 90) break;
      const a = byId.get(way.a), b = byId.get(way.b), d = g.gc(a.cell, b.cell), mine = waters(b);
      if (![...waters(a)].some((k) => mine.has(k))) continue;
      // steered a little harder than the strict bound: a following wind could save some of this, rarely much
      const r = shortestPath(g, a.cell, b.cell, seaCost, d * 0.22 * 3, 0.2);
      if (r) T.seaLanes.push({ a: a.id, b: b.id, path: r.path, km: Math.round(d), built: way.built });
    }
  }

  /* what each town trades, by land and by water */
  const sea = cities.map(() => 0), place = new Map(cities.map((c, i) => [c.id, i]));
  for (const lane of T.seaLanes) {
    const i = place.get(lane.a), j = place.get(lane.b), load = (cities[i].total * cities[j].total) / (lane.km ** 2 + 2500);
    sea[i] += load; sea[j] += load;
  }
  // goods go by water inland too: towns on one stream deep enough for the age's boats trade down it and back
  const onRiver = new Map(cities.filter((c) => W.riverOrder?.[c.cell] > 0 && riverWidth(W.discharge[c.cell]) >= navigableWidth(tl)).map((c) => [c.cell, c]));
  for (const from of onRiver.values()) {
    for (let cell = from.cell, km = 0, step = 0; step < 400 && km < 1500; step++) {
      const next = W.flowTo[cell];
      if (next < 0 || next === cell || (P.hasOceans && W.elev[next] <= 0)) break;
      km += g.gc(cell, next); cell = next;
      const to = onRiver.get(cell);
      if (to) { const load = (from.total * to.total) / (km ** 2 + 2500); sea[place.get(from.id)] += load; sea[place.get(to.id)] += load; }
    }
  }
  measureTrade(cities, { own, through, sea });

  /* air and shuttle links */
  const big = cities.filter((c) => c.pop > 30000 || c.rank < 6).slice(0, 40);
  if (tl >= 3) {
    const seen = new Set();
    big.forEach((a, i) => {
      // each great city is joined to its three nearest peers, and the very largest to one another
      const near = big.filter((b) => b !== a).map((b) => ({ b, d: g.gc(a.cell, b.cell) })).sort((x, y) => x.d - y.d).slice(0, 3);
      for (const { b, d } of near) {
        const key = a.id < b.id ? `${a.id}-${b.id}` : `${b.id}-${a.id}`;
        if (d > 350 && !seen.has(key)) { seen.add(key); T.air.push({ a: a.id, b: b.id, km: Math.round(d), mode: 'air' }); }
      }
      if (i < 5) for (const b of big.slice(i + 1, 5)) {
        const key = `${a.id}-${b.id}`;
        if (!seen.has(key)) { seen.add(key); T.air.push({ a: a.id, b: b.id, km: Math.round(g.gc(a.cell, b.cell)), mode: 'air' }); }
      }
    });
  }
  const port0 = cities.find((c) => c.roles.includes('starport')) ?? cities[0];
  T.starport = port0.id;
  if (tl >= 4) for (const c of big.slice(0, 12)) if (c.id !== port0.id) T.air.push({ a: port0.id, b: c.id, km: Math.round(g.gc(port0.cell, c.cell)), mode: 'shuttle' });

  /* access: hours from the starport over every available mode */
  const hours = (a, b, km) => {
    const wa = P.hasOceans && W.elev[a] <= 0, wb = P.hasOceans && W.elev[b] <= 0;
    if (wa || wb) return (wa && wb) || cities.some((c) => c.cell === a || c.cell === b) ? km * hoursPerKm('sea', tl) : Infinity;
    const cls = Math.min(T.roadClass[a], T.roadClass[b]);
    if (cls) return km * hoursPerKm(CLASS_MODE[cls], tl);
    const m = (diff[a] + diff[b]) / 2;
    return Number.isFinite(m) ? km * hoursPerKm(W.slope[b] > 0.06 ? 'mountain' : 'offroad', tl) * Math.max(1, m / 2) : Infinity;
  };
  T.hours = hours;
  const acc = g.distance([port0.cell], { cost: hours, max: 24 * 40 });
  T.access = acc.dist;
  let near = 0, tot = 0;
  for (let c = 0; c < N; c++) { const p = W.pop[c]; if (p > 0) { tot += p; if (acc.dist[c] <= 72) near += p; } }
  T.reach = tot ? near / tot : 0;
  for (const c of cities) {
    const rails = g.neighbours(c.cell).filter((j) => j >= 0 && T.roadClass[j] >= 3).length;
    const ways = g.neighbours(c.cell).filter((j) => j >= 0 && T.roadClass[j] >= 2).length;
    if (ways >= 4 && !c.roles.includes('crossroads')) c.roles.push('crossroads');
    if (tl >= 2 && T.roadClass[c.cell] >= 3) c.roles.push(rails === 1 ? (tl >= 4 ? 'trunk terminus' : 'railhead') : rails >= 3 ? (tl >= 4 ? 'trunk junction' : 'rail junction') : 'rail town');
    c.access = acc.dist[c.cell];
  }
  // the economy pays for how well the hinterland reaches its markets
  if (W.economy) {
    const integ = clamp(0.88 + 0.2 * T.reach, 0.85, 1.08);
    W.economy.integration = T.reach; W.economy.gdp *= integ; W.economy.gdpPerCap *= integ;
  }
}

const countBits = (v) => { let n = 0; while (v) { n += v & 1; v >>= 1; } return n; };

/**
 * Plan a journey between two cells over land and water: hours, distance and the encounters a party can expect.
 * @param {'land'|'sea'|'any'|'country'} mode `country` takes no account of roads: for when the road is cut
 */
export function planRoute(W, P, fromCell, toCell, mode = 'any', rng) {
  const g = W.grid, T = W.transport;
  const diff = terrainDifficulty(W, P), tl = T?.tl ?? W.techNow ?? P.tech;
  const water = (c) => P.hasOceans && W.elev[c] <= 0;
  const cost = (a, b, km) => {
    const wa = water(a), wb = water(b);
    if (mode === 'land' && (wa || wb)) return Infinity;
    if (mode === 'sea' && !(wa && wb)) return Infinity;
    if (wa || wb) return km * hoursPerKm('sea', tl) * (wa && wb ? 1 : 1.5);
    const cls = mode === 'country' ? 0 : Math.min(T?.roadClass?.[a] ?? 0, T?.roadClass?.[b] ?? 0);
    const m = (diff[a] + diff[b]) / 2;
    return Number.isFinite(m) ? km * hoursPerKm(CLASS_MODE[cls] ?? (W.slope[b] > 0.06 ? 'mountain' : 'offroad'), tl) * (cls ? 1 : Math.max(1, m / 2)) : Infinity;
  };
  const r = shortestPath(g, fromCell, toCell, cost);
  if (!r) return null;
  let km = 0;
  for (let i = 1; i < r.path.length; i++) km += g.gc(r.path[i - 1], r.path[i]);
  const days = r.cost / 24;
  // encounter odds per day by terrain, scaled by how wild the land is (WWN-style: roughly one encounter chance a day away from roads)
  const wild = r.path.reduce((s, c) => s + (T?.roadClass?.[c] ? 0.25 : 1) * (1 - Math.min(1, W.habitability[c] * 1.5) * 0.5), 0) / r.path.length;
  return { path: r.path, hours: r.cost, days, km: Math.round(km), encounterChancePerDay: clamp(0.12 + 0.28 * wild, 0.05, 0.5), expectedEncounters: +(days * (0.12 + 0.28 * wild)).toFixed(1) };
}
