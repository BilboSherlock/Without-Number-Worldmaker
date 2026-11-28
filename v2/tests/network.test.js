/**
 * What must be true of the one river-and-road network (docs/network-design.md). A test marked `todo` states something the
 * code does not yet do.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf, digest, RES } from './helpers.js';
import * as params from '../src/world/params.js';
import { worldsFor } from './tools/worlds.mjs';
import { surfaceOf } from '../src/surface/field.js';
import { townVector } from '../src/surface/siting.js';
import { roadRoute } from '../src/network/query.js';
import { tangentFrame } from '../src/kernel/hexgrid.js';
import { WATER } from '../src/surface/field.js';
import { generateSettlement } from '../src/settlement/generate.js';
import { generatePlan } from '../src/settlement/plan.js';

const base = FIXTURES[0];
/** Points every `step` metres along an edge's stored polyline, with the distance travelled. */
function* walk(edge, Rm, step) {
  let run = 0, next = 0;
  const P = edge.points;
  for (let i = 3; i < P.length; i += 3) {
    const a = [P[i - 3], P[i - 2], P[i - 1]], b = [P[i], P[i + 1], P[i + 2]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * Rm;
    while (next <= run + len) {
      const t = len ? (next - run) / len : 0, v = [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t), l = Math.hypot(...v);
      yield [v.map((x) => x / l), next];
      next += step;
    }
    run += len;
  }
}

test('a road entering a town frame is the town\'s main street there, within a metre', async () => {
  const { W } = await worldOf(base), S = surfaceOf(W);
  let checked = 0;
  for (const town of W.aliveCities.slice(0, 10)) {
    const s = generateSettlement({ world: base, planet: W, town, seed: 'contract', overrides: { class: 'Town', population: 6000 } });
    const plan = generatePlan(s, { W, town, world: base }), c = townVector(W, town), f = tangentFrame(c);
    const mains = plan.streets.filter((x) => x.main);
    const gap = (x, y) => {
      let best = Infinity;
      for (const m of mains) for (let i = 1; i < m.pts.length; i++) {
        const [ax, ay] = m.pts[i - 1], [bx, by] = m.pts[i], dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
        best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
      }
      return best;
    };
    // only a road with a stored point near the frame can cross it
    const near = Math.cos((Math.hypot(plan.width, plan.height) + 4000) / S.Rm);
    const close = (e) => { for (let i = 0; i < e.points.length; i += 3) if (e.points[i] * c[0] + e.points[i + 1] * c[1] + e.points[i + 2] * c[2] > near) return true; return false; };
    for (const edge of W.network.roads.filter(close)) {
      for (const [v, along] of walk(edge, S.Rm, 25)) {
        const d = v[0] * c[0] + v[1] * c[1] + v[2] * c[2];
        if (d < near) continue;
        const x = plan.width / 2 + ((v[0] * f.east[0] + v[1] * f.east[1] + v[2] * f.east[2]) / d) * S.Rm;
        const y = plan.height / 2 - ((v[0] * f.north[0] + v[1] * f.north[1] + v[2] * f.north[2]) / d) * S.Rm;
        if (x < 30 || y < 30 || x > plan.width - 30 || y > plan.height - 30) continue;
        if (edge.structures.some((q) => q.type === 'ferry' && along >= q.from - 30 && along <= q.to + 30)) continue;
        checked++;
        assert.ok(gap(x, y) < 1, `${town.name}: the planet road is ${gap(x, y).toFixed(1)} m from every main street`);
      }
    }
  }
  assert.ok(checked > 100, `${checked} road points checked`);
});

test('no road is in water except on a bridge, ford or ferry', async () => {
  const { W } = await worldOf(base), S = surfaceOf(W), tmp = {};
  assert.ok(W.network.roads.length > 10);
  let wet = 0, bad = 0;
  for (const edge of W.network.roads) {
    for (const [v, along] of walk(edge, S.Rm, 100)) {
      const s = S.sample(v, 8, tmp);
      if (!s.water || (s.water === WATER.STREAM && s.flowWidth < 7)) continue; // a narrow stream runs under in a culvert
      wet++;
      if (!edge.structures.some((q) => along >= q.from - 60 && along <= q.to + 60)) bad++;
    }
  }
  assert.equal(bad, 0, `${bad} of ${wet} wet road points have no structure`);
});

test('river water never rises downstream', async () => {
  const { W } = await worldOf(base);
  assert.ok(W.network.rivers.length > 10);
  for (const edge of W.network.rivers) {
    for (let i = 1; i < edge.z.length; i++) assert.ok(edge.z[i] <= edge.z[i - 1] + 1e-3, 'a river runs uphill');
  }
});

test('a coarser drawing of a line uses a subset of the finer drawing\'s points', async () => {
  const { W } = await worldOf(base), S = surfaceOf(W);
  for (const list of [S.rivers, S.roads]) {
    for (const seg of list.slice(0, 40)) {
      const fine = new Set(), coarse = [];
      S.trace(seg, 20, (v) => fine.add(v.join()));
      S.trace(seg, 2000, (v) => coarse.push(v.join()));
      assert.ok(coarse.every((v) => fine.has(v)), 'a coarse point is missing from the fine line');
    }
  }
});

test('the network is the same every time it is built', async () => {
  const P = params.paramsFromWorld(base);
  P.res = RES;
  const b = (await worldOf(base)).W, [a] = await worldsFor([P], { fresh: true });
  const sig = (W) => digest(...[...W.network.rivers, ...W.network.roads].map((e) => e.points), JSON.stringify(W.network.roads.map((e) => [e.cls, e.structures])));
  assert.equal(sig(a), sig(b));
});

test('a road route follows the network from town to town', async () => {
  const { W } = await worldOf(base), road = W.transport.roads[0];
  const r = roadRoute(W, road.a, road.b);
  assert.ok(r && r.km > 0 && r.hours > 0 && r.points.length > 1);
  const from = townVector(W, W.cities[road.a]), to = townVector(W, W.cities[road.b]), far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * W.grid.R * 1000;
  assert.ok(far(r.points[0], from) < 1 && far(r.points.at(-1), to) < 1, 'it starts and ends at the towns');
  for (let i = 1; i < r.points.length; i++) assert.ok(far(r.points[i - 1], r.points[i]) < 60000, 'it does not jump');
});

test('a seed gives one world: every world is simulated at the same level', () => {
  assert.equal(params.paramsFromWorld(base).res, params.SIM_LEVEL);
  assert.equal(params.RESOLUTIONS, undefined, 'there is no resolution to choose');
});
