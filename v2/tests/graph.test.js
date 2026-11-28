/** One graph of every way: planet roads and town streets joined, and journeys from door to door over it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf } from './helpers.js';
import { generateSettlement } from '../src/settlement/generate.js';
import { generatePlan } from '../src/settlement/plan.js';
import { surfaceOf } from '../src/surface/field.js';
import { placeTown } from '../src/surface/towns.js';
import { townVector } from '../src/surface/siting.js';
import { waysOf, WayGraph } from '../src/ways/graph.js';
import { roadRoute } from '../src/network/query.js';
import { cityQuarters, planQuarter, planWayTo } from '../src/settlement/quarters.js';

const base = FIXTURES[0];
const gap = (a, b, Rm) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * Rm;

/** Plan a town and put it on the ground. */
function plan(W, id) {
  const town = W.cities[id], S = generateSettlement({ world: base, planet: W, town, seed: `graph-${id}`, overrides: {} });
  const made = generatePlan(S, { W, town, world: base });
  return placeTown(surfaceOf(W), town, made, S);
}

/** The two towns at the ends of one road, the shortest between towns there is. */
function pair(W) {
  const net = W.network;
  return net.roads.map((e) => ({ a: net.roadNodes[e.a].city, b: net.roadNodes[e.b].city, length: e.length })).filter((e) => e.a >= 0 && e.b >= 0).sort((p, q) => p.length - q.length)[0];
}

test('planning towns adds their streets to the graph without moving the way through', async () => {
  const { W } = await worldOf(base), Rm = W.grid.R * 1000, { a, b } = pair(W);
  const before = new WayGraph(W).route({ town: a }, { town: b });
  assert.ok(before && before.metres > 0);
  const from = plan(W, a), to = plan(W, b);
  assert.ok(from.plan.streets.some((s) => s.link), 'the planet road is a main street, and says which');
  const graph = waysOf(W), after = graph.route({ town: a }, { town: b });
  assert.ok(Math.abs(after.metres - before.metres) < 0.1 * before.metres, `${Math.round(before.metres)} m before, ${Math.round(after.metres)} m after`);
  assert.ok(after.legs.some((l) => l.town === a) && after.legs.some((l) => l.town === b), 'the journey runs through both towns\' streets');
  for (let i = 1; i < after.points.length; i++) assert.ok(gap(after.points[i - 1], after.points[i], Rm) < 600, 'it does not jump');
  assert.equal(waysOf(W), graph, 'the graph is kept until the planned towns change');
});

test('every street of a planned town is on the one network, and a journey runs from door to door', async () => {
  const { W } = await worldOf(base), Rm = W.grid.R * 1000, { a, b } = pair(W);
  const from = plan(W, a), to = plan(W, b), graph = waysOf(W);
  // reach everything from one street of the first town
  const start = graph.edges[[...graph.townNodes.get(a)][0]].a, seen = new Set([start]), queue = [start];
  for (let q = 0; q < queue.length; q++) for (const i of graph.nodes[queue[q]].edges) {
    const e = graph.edges[i], next = e.a === queue[q] ? e.b : e.a;
    if (!seen.has(next)) { seen.add(next); queue.push(next); }
  }
  for (const id of [a, b]) {
    let all = 0, on = 0;
    for (const i of graph.townNodes.get(id)) { const e = graph.edges[i]; all += e.length; if (seen.has(e.a)) on += e.length; }
    assert.ok(on / all > 0.98, `${W.cities[id].name}: ${((100 * on) / all).toFixed(1)}% of its streets reach the network`);
  }
  const door = (placed) => { const house = placed.plan.buildings.find((x) => !x.site) ?? placed.plan.buildings[0]; return placed.toVec(house.x, house.y); };
  const p = door(from), q = door(to), way = graph.route({ point: p }, { point: q });
  assert.ok(way && way.hours > 0);
  assert.ok(gap(way.points[0], p, Rm) < 1 && gap(way.points.at(-1), q, Rm) < 1, 'it starts and ends at the doors');
  const next = from.plan.buildings.filter((x) => !x.site)[1], near = graph.route({ point: p }, { point: from.toVec(next.x, next.y) });
  assert.ok(near && near.metres < 2 * (from.plan.width + from.plan.height), 'a journey within a town stays there');
});

test('a way is not there before it is built', async () => {
  const { W } = await worldOf(base), { a, b } = pair(W);
  plan(W, a);
  const graph = waysOf(W), first = Math.min(...graph.edges.map((e) => e.built));
  assert.equal(graph.route({ town: a }, { town: b }, { year: first - 1 }), null);
  assert.ok(graph.route({ town: a }, { town: b }));
});

test('without planned towns a journey between towns is the planet road itself', async () => {
  const { W } = await worldOf(FIXTURES[3]), Rm = W.grid.R * 1000, { a, b } = pair(W);
  const r = roadRoute(W, a, b);
  assert.ok(r && r.hours > 0 && r.km >= 0);
  assert.ok(gap(r.points[0], townVector(W, W.cities[a]), Rm) < 1 && gap(r.points.at(-1), townVector(W, W.cities[b]), Rm) < 1);
});

test('a railway keeps its own right of way through a town, and is boarded at the station', async () => {
  const { W } = await worldOf(base), net = W.network;
  // the towns a railway runs into: each has one station, set back from its middle, that all its lines reach
  const served = [...new Set(net.roads.filter((e) => e.cls >= 3).flatMap((e) => [net.roadNodes[e.a].station, net.roadNodes[e.b].station]))].filter((c) => c !== undefined);
  assert.ok(served.length > 0);
  const Rm = W.grid.R * 1000;
  for (const id of served) {
    assert.equal(net.roadNodes.filter((n) => n.station === id).length, 1, `${W.cities[id].name} has more than one station`);
    const centre = townVector(W, W.cities[id]);
    for (const e of net.roads.filter((r) => r.cls >= 3)) {
      for (let i = 0; i < e.points.length; i += 3) assert.ok(gap([e.points[i], e.points[i + 1], e.points[i + 2]], centre, Rm) > 80, `a railway runs into the middle of ${W.cities[id].name}`);
    }
    assert.ok(net.roads.some((r) => r.station && (net.roadNodes[r.a].station === id || net.roadNodes[r.b].station === id)), `no road from the station into ${W.cities[id].name}`);
  }
  let crossings = 0;
  for (const id of served.slice(0, 3)) {
    const placed = plan(W, id), made = placed.plan, rails = made.streets.filter((s) => s.rail);
    assert.ok(rails.length > 0 && made.validation.ok, `${W.cities[id].name}: ${made.validation.examples[0] ?? 'no line'}`);
    const off = (x, y, st) => Math.min(...st.pts.slice(1).map((p, i) => { const a = st.pts[i], dx = p[0] - a[0], dy = p[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t); }));
    for (const b of made.buildings) if (!b.site) for (const r of rails) assert.ok(off(b.x, b.y, r) >= r.width / 2, 'nothing is built on the line');
    for (const st of made.streets) if (!st.rail) for (const r of rails) {
      const sides = st.pts.map(([x, y]) => off(x, y, r));
      if (Math.min(...sides) < r.width) crossings++;
    }
  }
  assert.ok(crossings > 0, 'streets reach and cross the line');
  const graph = waysOf(W);
  for (const n of graph.nodes) {
    const here = n.edges.map((i) => graph.edges[i]);
    assert.ok(!(here.some((e) => e.cls >= 3 && e.town === null) && here.some((e) => e.cls === 0 && e.street !== null)), 'no street leads straight on to the line');
  }
});

test('a great city’s quarters are on the network: a journey from a house in one runs by their streets to the centre', async () => {
  const { W } = await worldOf(base), id = W.aliveCities[0].id, town = W.cities[id];
  const S = generateSettlement({ world: base, planet: W, town, seed: 'quarters-route', overrides: { class: 'Major city', population: 600000 } });
  const ctx = { W, town, world: base }, made = generatePlan(S, ctx), placed = placeTown(surfaceOf(W), town, made, S);
  const before = waysOf(W);
  // the fullest quarter, however far out, and the quarters on the way to it
  const cells = cityQuarters(made), [a, b] = [...cells.keys()].sort((p, q) => cells.get(q) - cells.get(p))[0].split(',').map(Number);
  const q = planQuarter(S, ctx, made, a, b), house = q.plan.buildings.find((x) => x.number && x.street >= 0);
  const x = house.x + q.offset[0], y = house.y + q.offset[1];
  assert.ok(placed.covers(x, y));
  planWayTo(S, ctx, made, x, y);
  assert.ok(made.quarters.size > 1, 'only the one quarter was planned');
  const graph = waysOf(W);
  assert.notEqual(graph, before, 'the graph is built again when quarters are made');
  const door = placed.toVec(x, y);
  const way = graph.route({ point: door }, { town: id });
  assert.ok(way && way.metres > 300, 'no way from the quarter to the centre');
  assert.ok(graph.nearest(door, Infinity).off < 80, 'the house is far from any way');
  const names = new Set(q.plan.streets.map((s) => s.name));
  assert.ok(way.legs.some((l) => l.town === id && names.has(l.name)), `the way takes none of its streets: ${way.legs.map((l) => l.name).join(', ')}`);
});
