/** Ways are built to design standards: grades, curves, junctions, and one connected network in a town. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf } from './helpers.js';
import { standard, RURAL, WAYS, MIN_JUNCTION } from '../src/ways/standards.js';
import { profile, steepest, roundCorners, stations, earthworks, metresBetween } from '../src/ways/alignment.js';
import { surfaceOf, WATER } from '../src/surface/field.js';
import { generateSettlement } from '../src/settlement/generate.js';
import { generatePlan } from '../src/settlement/plan.js';
import { buildStreetGraph } from '../src/settlement/graph.js';

const base = FIXTURES[0];

test('every kind of way has a standard at every tech level', () => {
  for (const kind of Object.keys(WAYS)) {
    for (let tl = 0; tl <= 4; tl++) {
      const s = standard(kind, tl);
      assert.ok(s.width > 1 && s.maxGrade > 0 && s.maxGrade < 0.3, `${kind} at TL${tl}: ${JSON.stringify(s)}`);
    }
  }
  assert.ok(standard('railway', 3).maxGrade < standard('road', 3).maxGrade, 'a train climbs less than a cart');
});

test('a profile keeps its grade, follows gentle ground and clears what it must', () => {
  const at = Array.from({ length: 200 }, (_, i) => i * 100);
  const hills = at.map((x) => 300 * Math.sin(x / 1500) + 40 * Math.sin(x / 300));
  for (const grade of [0.025, 0.09]) {
    const { z, steep } = profile(at, hills, at.map(() => null), grade);
    assert.ok(!steep && steepest(at, z) <= grade + 1e-4, `${(steepest(at, z) * 100).toFixed(2)}% at ${grade * 100}%`);
  }
  const gentle = at.map((x) => x * 0.01), same = profile(at, gentle, at.map(() => null), 0.05).z;
  assert.ok(gentle.every((h, i) => Math.abs(h - same[i]) < 0.01), 'ground already within grade is followed exactly');
  const floor = at.map((_, i) => (i > 90 && i < 100 ? 25 : null)), flat = at.map(() => 0), raised = profile(at, flat, floor, 0.05).z;
  assert.ok(raised[95] >= 25 - 1e-3 && steepest(at, raised) <= 0.05 + 1e-4 && raised[0] === 0 && raised[199] === 0);
  const works = earthworks(at, profile(at, hills, at.map(() => null), 0.025).z, hills, 10, 10);
  assert.ok(works.some((w) => w.type === 'tunnel' || w.type === 'cutting') && works.some((w) => w.type === 'viaduct' || w.type === 'embankment'));
});

test('corners are rounded without moving the ends', () => {
  const Rm = 6371000, at = (e, n) => { const v = [1, n / Rm, e / Rm], l = Math.hypot(...v); return v.map((x) => x / l); };
  const line = [at(0, 0), at(2000, 0), at(2000, 2000)], round = roundCorners(line, Rm, 300);
  assert.deepEqual(round[0], line[0]); assert.deepEqual(round.at(-1), line.at(-1));
  const { pts } = stations(round, Rm, 30);
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1], u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
    const turn = Math.acos(Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v))));
    assert.ok(turn < 0.2, `a corner of ${((turn * 180) / Math.PI).toFixed(0)} degrees remains`);
  }
  assert.ok(metresBetween(round[0], round.at(-1), Rm) > 2000);
});

test('every road of a planet is built within its kind\'s grade', async () => {
  const { W } = await worldOf(base), tl = W.techNow;
  assert.ok(W.network.roads.length > 10);
  for (const e of W.network.roads) {
    assert.equal(e.z.length, e.points.length / 3);
    assert.equal(e.width, standard(RURAL[e.cls], tl).width);
    if (!e.steep) assert.ok(e.grade <= standard(RURAL[e.cls], tl).maxGrade * 1.02, `${RURAL[e.cls]} at ${(e.grade * 100).toFixed(1)}%`);
  }
});

test('close in, the ground carries the road: its formation is level with the profile', async () => {
  const { W } = await worldOf(base), S = surfaceOf(W), tmp = {};
  let checked = 0;
  for (const seg of S.roads) {
    if (checked >= 30) break;
    if (seg.over !== 'cutting' && seg.over !== 'embankment') continue;
    const m = [0, 1, 2].map((k) => (seg.a[k] + seg.b[k]) / 2), l = Math.hypot(...m), p = m.map((x) => x / l);
    const s = S.sample(p, 4, tmp);
    if (s.water !== WATER.NONE || !s.road) continue;
    assert.ok(Math.abs(s.z - (s.road.za + s.road.zb) / 2) < Math.abs(s.road.zb - s.road.za) + 1.5, `ground ${s.z.toFixed(1)}, road ${s.road.za.toFixed(1)}`);
    checked++;
  }
  assert.ok(checked > 5, `${checked} formations checked`);
});

test('a town\'s streets meet cleanly and make one network', async () => {
  const { W } = await worldOf(base);
  let junctions = 0, acute = 0, total = 0, stray = 0;
  for (const [i, pop] of [600, 6000, 60000].entries()) {
    const town = W.aliveCities[i * 3 + 1], s = generateSettlement({ world: base, planet: W, town, seed: `ways-${i}`, overrides: { population: pop, class: ['Village', 'Town', 'Large city'][i] } });
    const plan = generatePlan(s, { W, town, world: base });
    const g = buildStreetGraph(plan.streets.map((st) => ({ ...st, pts: st.pts.map((p) => [...p]) })), { tolerance: Math.max(plan.cs * 1.8, 5), bucket: Math.max(25, plan.cs * 4) });
    const parent = g.nodes.map((_, k) => k), find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
    for (const e of g.edges) parent[find(e.a)] = find(e.b);
    const size = new Map();
    for (const e of g.edges) { const r = find(e.a), len = Math.hypot(g.nodes[e.a].x - g.nodes[e.b].x, g.nodes[e.a].y - g.nodes[e.b].y); size.set(r, (size.get(r) ?? 0) + len); total += len; }
    stray += [...size.values()].reduce((a, b) => a + b, 0) - Math.max(...size.values());
    g.nodes.forEach((n, k) => {
      if (n.edges.length < 3) return;
      junctions++;
      const angles = n.edges.map((ei) => { const e = g.edges[ei], o = g.nodes[e.a === k ? e.b : e.a]; return Math.atan2(o.y - n.y, o.x - n.x); }).sort((a, b) => a - b);
      if (angles.some((a, q) => ((((angles[(q + 1) % angles.length] - a) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) < MIN_JUNCTION * 0.8)) acute++;
    });
  }
  assert.ok(junctions > 50 && acute / junctions < 0.13, `${acute} of ${junctions} junctions are slivers`);
  assert.ok(stray / total < 0.02, `${(100 * stray / total).toFixed(1)}% of street length is cut off`);
});
