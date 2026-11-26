/**
 * Transport: the route network over land, water, air and orbit.
 *
 * Roads follow least-cost paths over the terrain (slope, rivers, swamp, forest, desert, ice) between settlements chosen by a
 * gravity model; the traffic each stretch carries decides its class (track, road, railway, maglev, bounded by tech level).
 * Ships link ports over water, helped or hindered by the prevailing wind; air and shuttle links join the great cities.
 * Travel time to the starport yields the access field and the share of the population the starport can reach, which the
 * economy pays for. Paces follow Worlds Without Number travel (about 30–40 km a day on foot) and SWN vehicle limits.
 */
import { MinHeap } from '../kernel/heap.js';
import { clamp, smoothstep } from '../kernel/math.js';
import { BIOME } from '../data/earth.js';
import { buildRoads } from '../network/roads.js';
import { surfaceOf } from '../surface/field.js';

export const ROAD_CLASSES = ['none', 'track', 'road', 'railway', 'maglev'];
/** Effective speeds in km/h, rests included. */
export const SPEEDS = { offroad: 1.6, mountain: 0.8, track: 2.6, road: 4.2, railway: 55, maglev: 160, sea: 8.5, river: 6, air: 480, shuttle: 1800 };

/** Least-cost path with early exit. cost(from, to, km) may return Infinity. Returns {path, cost} or null. */
export function shortestPath(g, from, to, cost, maxCost = Infinity) {
  if (from === to) return { path: [from], cost: 0 };
  const dist = new Map([[from, 0]]), prev = new Map();
  const heap = new MinHeap(256);
  heap.push(0, from);
  while (heap.length) {
    const c = heap.pop(), d = heap.lastKey;
    if (d > (dist.get(c) ?? Infinity)) continue;
    if (c === to) {
      const path = [];
      for (let x = to; x !== undefined; x = prev.get(x)) path.push(x);
      return { path: path.reverse(), cost: d };
    }
    for (let k = 0; k < 6; k++) {
      const j = g.nbr[c * 6 + k];
      if (j < 0) continue;
      const w = cost(c, j, g.nd[c * 6 + k]);
      if (!Number.isFinite(w)) continue;
      const nd = d + w;
      if (nd > maxCost || nd >= (dist.get(j) ?? Infinity)) continue;
      dist.set(j, nd); prev.set(j, c); heap.push(nd, j);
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

export function runTransport(W, P, rng) {
  const g = W.grid, N = g.N, tl = W.techNow ?? P.tech;
  const cities = W.aliveCities ?? [];
  const diff = terrainDifficulty(W, P);
  const landCost = (a, b, km) => { const m = (diff[a] + diff[b]) / 2; return Number.isFinite(m) ? km * m : Infinity; };

  const T = { tl, roads: [], seaLanes: [], air: [], ports: [], roadClass: new Uint8Array(N), traffic: new Float32Array(N), access: null, reach: 0 };
  W.transport = T;
  if (cities.length < 1) { T.access = new Float32Array(N).fill(Infinity); return; }

  /* roads: a minimum spanning tree of the gravity graph, plus the strongest extra links */
  const pairs = [];
  for (let i = 0; i < cities.length; i++) for (let j = i + 1; j < cities.length; j++) {
    const d = g.gc(cities[i].cell, cities[j].cell);
    if (d > 1700) continue;
    pairs.push({ i, j, d, grav: (cities[i].total * cities[j].total) / (d * d + 2500) });
  }
  pairs.sort((a, b) => b.grav - a.grav);
  const parent = cities.map((_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const chosen = [], degree = new Array(cities.length).fill(0);
  const tried = new Set();
  const route = (p) => {
    const a = cities[p.i], b = cities[p.j];
    const r = shortestPath(g, a.cell, b.cell, landCost, p.d * 6);
    if (!r) return null;
    return { a: a.id, b: b.id, ai: p.i, bi: p.j, path: r.path, km: p.d, cost: r.cost, grav: p.grav };
  };
  for (const p of pairs) { // Kruskal over reachable pairs
    if (find(p.i) === find(p.j)) continue;
    const key = `${p.i}-${p.j}`; if (tried.has(key)) continue; tried.add(key);
    const r = route(p);
    if (!r) continue;
    parent[find(p.i)] = find(p.j); chosen.push(r); degree[p.i]++; degree[p.j]++;
  }
  const extra = Math.round(cities.length * 0.5);
  let added = 0;
  for (const p of pairs) {
    if (added >= extra) break;
    if (chosen.some((r) => r.ai === p.i && r.bi === p.j) || p.d > 900) continue;
    if (degree[p.i] >= 4 || degree[p.j] >= 4) continue;
    const r = route(p);
    if (!r || r.cost > r.km * 3.2) continue;
    chosen.push(r); degree[p.i]++; degree[p.j]++; added++;
  }
  // traffic: every pair's gravity flow is carried along the network path between them (approximated per edge by endpoint masses)
  const maxGrav = Math.max(1e-9, ...chosen.map((r) => r.grav));
  const flow = new Float32Array(chosen.length);
  chosen.forEach((r, k) => { flow[k] = r.grav; });
  const sorted = [...flow].sort((a, b) => a - b), q = (f) => sorted[Math.floor(sorted.length * f)] ?? 0;
  chosen.forEach((r, k) => {
    const rel = flow[k] / maxGrav;
    let cls = 1;
    if (tl >= 1 && flow[k] >= q(0.3)) cls = 2;
    if (tl >= 2 && flow[k] >= q(0.72)) cls = 3;
    if (tl >= 4 && flow[k] >= q(0.9)) cls = 4;
    if (tl >= 3.5 && cls === 3 && rel > 0.2) cls = 4;
    r.cls = cls; r.traffic = flow[k];
    for (const c of r.path) { T.roadClass[c] = Math.max(T.roadClass[c], cls); T.traffic[c] += flow[k]; }
  });
  T.roads = chosen.map((r) => ({ a: r.a, b: r.b, path: r.path, km: Math.round(r.km), cls: r.cls, traffic: r.traffic }));

  // where each of those roads really runs, on the true ground
  const surface = surfaceOf(W), built = buildRoads(W, surface);
  W.network.roads = built.edges; W.network.roadNodes = built.nodes;
  surface.resetRoads();

  /* ports and sea lanes */
  const riverPort = (c) => W.riverOrder?.[c.cell] >= 3 || (g.neighbours(c.cell).some((j) => j >= 0 && W.riverOrder?.[j] >= 4));
  const portCities = cities.filter((c) => c.coastal || (riverPort(c) && tl >= 1));
  portCities.sort((a, b) => b.total - a.total);
  T.ports = portCities.map((c, i) => ({ city: c.id, name: c.name, rank: i < Math.max(2, portCities.length * 0.2) ? 'Major port' : 'Minor port', kind: c.coastal ? 'sea' : 'river', pop: c.total }));
  for (const c of cities) {
    const port = T.ports.find((p) => p.city === c.id);
    if (port?.rank === 'Major port' && !c.roles.includes('major port')) c.roles.push('major port');
  }
  const seaCost = (a, b, km) => {
    const wa = P.hasOceans && W.elev[a] <= 0, wb = P.hasOceans && W.elev[b] <= 0;
    if (!wb && !(b >= 0 && cities.some((c) => c.cell === b))) return Infinity;
    if (!wa && !cities.some((c) => c.cell === a)) return Infinity;
    const dx = g.x[b] - g.x[a], dy = g.y[b] - g.y[a], dz = g.z[b] - g.z[a];
    const lam = g.lon[a], ph = g.lat[a];
    const east = dx * -Math.sin(lam) + dz * Math.cos(lam), north = dx * -Math.sin(ph) * Math.cos(lam) + dy * Math.cos(ph) + dz * -Math.sin(ph) * Math.sin(lam);
    const hl = Math.hypot(east, north) || 1, wind = (east / hl) * (W.windU?.[a] ?? 0) + (north / hl) * (W.windV?.[a] ?? 0);
    const seasonal = W.seaIce?.[b] ? 1 + 0.5 * (countBits(W.seaIce[b]) / 12) : 1;
    return km * 0.22 * (1 - 0.35 * clamp(wind, -1, 1)) * seasonal;
  };
  if (P.hasOceans && tl >= 0.5) {
    const sea = portCities.filter((c) => c.coastal);
    const lanes = [];
    for (let i = 0; i < sea.length; i++) for (let j = i + 1; j < sea.length; j++) {
      const d = g.gc(sea[i].cell, sea[j].cell);
      if (d > 7000 || d < 120) continue;
      lanes.push({ i, j, d, grav: (sea[i].total * sea[j].total) / (d * d + 2500) });
    }
    lanes.sort((a, b) => b.grav - a.grav);
    const par = sea.map((_, i) => i), f2 = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
    const picked = [];
    const attempt = (p) => {
      const r = shortestPath(g, sea[p.i].cell, sea[p.j].cell, seaCost, p.d * 0.22 * 3);
      return r ? { a: sea[p.i].id, b: sea[p.j].id, path: r.path, km: Math.round(p.d) } : null;
    };
    let tries = 0;
    for (const p of lanes) {
      if (tries++ > 400) break;
      if (f2(p.i) === f2(p.j)) continue;
      const r = attempt(p);
      if (r) { par[f2(p.i)] = f2(p.j); picked.push(r); }
    }
    for (const p of lanes.slice(0, Math.max(3, sea.length >> 1))) {
      if (picked.some((r) => (r.a === sea[p.i].id && r.b === sea[p.j].id))) continue;
      const r = attempt(p);
      if (r) picked.push(r);
    }
    T.seaLanes = picked;
  }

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
    if (wa || wb) return (wa && wb) || cities.some((c) => c.cell === a || c.cell === b) ? km / SPEEDS.sea : Infinity;
    const cls = Math.min(T.roadClass[a], T.roadClass[b]);
    if (cls >= 4) return km / SPEEDS.maglev;
    if (cls === 3) return km / SPEEDS.railway;
    if (cls === 2) return km / SPEEDS.road;
    if (cls === 1) return km / SPEEDS.track;
    const m = (diff[a] + diff[b]) / 2;
    return Number.isFinite(m) ? km / (W.slope[b] > 0.06 ? SPEEDS.mountain : SPEEDS.offroad) * Math.max(1, m / 2) : Infinity;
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
 * @param {'land'|'sea'|'any'} mode
 */
export function planRoute(W, P, fromCell, toCell, mode = 'any', rng) {
  const g = W.grid, T = W.transport;
  const diff = terrainDifficulty(W, P);
  const water = (c) => P.hasOceans && W.elev[c] <= 0;
  const cost = (a, b, km) => {
    const wa = water(a), wb = water(b);
    if (mode === 'land' && (wa || wb)) return Infinity;
    if (mode === 'sea' && !(wa && wb)) return Infinity;
    if (wa || wb) return km / SPEEDS.sea * (wa && wb ? 1 : 1.5);
    const cls = Math.min(T?.roadClass?.[a] ?? 0, T?.roadClass?.[b] ?? 0);
    const speed = cls >= 4 ? SPEEDS.maglev : cls === 3 ? SPEEDS.railway : cls === 2 ? SPEEDS.road : cls === 1 ? SPEEDS.track : W.slope[b] > 0.06 ? SPEEDS.mountain : SPEEDS.offroad;
    const m = (diff[a] + diff[b]) / 2;
    return Number.isFinite(m) ? km / speed * (cls ? 1 : Math.max(1, m / 2)) : Infinity;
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

export { smoothstep };
