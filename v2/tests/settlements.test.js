/** The rules of docs/settlements.md: what towns can hold, the planetfall colony, the ground a town covers and its far tiles. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf } from './helpers.js';
import { settlementFaults } from '../src/world/validate.js';
import { outpostWorks } from '../src/world/colony.js';
import { generateSettlement } from '../src/settlement/generate.js';
import { generatePlan } from '../src/settlement/plan.js';
import { cityQuarters, planQuarter } from '../src/settlement/quarters.js';
import { growFootprint } from '../src/surface/footprint.js';

test('no town is left too small to live, hollow seats do not happen, and the people are all somewhere', async () => {
  for (const f of FIXTURES) assert.deepEqual(settlementFaults((await worldOf(f)).W), [], f.name);
});

test('the planetfall colony is an outpost with a patron, a purpose and a generation of dependence', async () => {
  const { W } = await worldOf(FIXTURES[0]), c = W.colony;
  for (const key of ['patron', 'patronKind', 'purpose', 'product', 'serving', 'mood', 'rule', 'layout', 'trouble', 'location', 'size', 'population', 'culture', 'technology', 'economy', 'security', 'environment', 'landing']) assert.ok(c[key], `no ${key}`);
  assert.equal(c.town, W.cities[0].id);
  if (c.economy.selfSufficient !== null) assert.ok(c.economy.selfSufficient >= c.founded + 25, `self-sufficient after ${c.economy.selfSufficient - c.founded} years`);
});

test('an outpost of any size houses and feeds its people and has the power and room to run what it builds', () => {
  for (const people of [8, 60, 450, 700, 3000, 12000]) {
    for (const reason of ['mine', 'prison', 'pirate', 'depot']) {
      for (const openFields of [true, false]) {
        const { budget: b, facilities, port } = outpostWorks(people, { reason, product: 'manufactures', breathable: openFields, openFields, hazard: 0.5, find: 2 }), what = `${reason} of ${people}`;
        assert.ok(b.housing >= people, `${what}: ${b.housing} places`);
        assert.ok(b.fed >= people, `${what}: feeds ${b.fed}`);
        assert.ok(b.powerSupply >= b.powerUse, `${what}: ${b.powerSupply} power for ${b.powerUse}`);
        assert.ok(b.workspace >= 0, `${what}: workspace ${b.workspace}`);
        assert.ok(facilities.some((f) => f.name === port), `${what}: no starport`);
        assert.equal(port === 'Starport, Minimal', people < 500 || reason === 'pirate', `${what}: ${port}`);
      }
    }
  }
});

/** A plain with a river across it and a steep hill beside it. */
const country = (x, y) => ({ z: Math.max(0, 140 - Math.hypot(x + 600, y + 200) * 0.6), water: Math.abs(y - 350 - 40 * Math.sin(x / 300)) < 40, marsh: false });

test('a town covers the ground its people need: dry, in one piece, shaped by the land, the same every time', () => {
  const area = 2e6, road = [[[0, 0], [4000, -200]]];
  const f = growFootprint({ area, sample: country, roads: road });
  assert.ok(Math.abs(f.area - area) / area < 0.02, `${f.area} m²`);
  for (const [q, r] of f.list) assert.ok(!country(...f.point(q, r)).water, 'built on water');
  // every cell touches one built before it, or lies just over the water from one
  const seen = new Set();
  let strays = 0;
  for (const [q, r] of f.list) {
    if (seen.size && ![[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]].some(([a, b]) => seen.has(`${q + a},${r + b}`))) strays++;
    seen.add(`${q},${r}`);
  }
  assert.ok(strays <= 4, `${strays} cells out on their own`);
  const [x0, , x1] = f.box;
  assert.ok(x1 > -x0 * 1.2, `it does not stretch along its road (${Math.round(x0)} to ${Math.round(x1)})`);
  assert.ok(!f.contains(-600, -200), 'the hill is built over');
  assert.deepEqual(growFootprint({ area, sample: country, roads: road }).list, f.list);
});

test('a footprint has no limit of size', () => {
  const area = 4e9, t = performance.now(), f = growFootprint({ area, sample: () => ({ z: 0, water: false }) });
  assert.ok(Math.abs(f.area - area) / area < 0.02);
  assert.ok(performance.now() - t < 5000, 'too slow for a megacity');
});

test('a great city goes on past its centre in quarters planned as the centre is, the same every time', async () => {
  const f = FIXTURES[0], { W } = await worldOf(f), town = W.aliveCities[0];
  const S = generateSettlement({ world: f, planet: W, town, seed: 'mega', overrides: { class: 'Major city', population: 600000 } });
  const ctx = { W, town, world: f }, plan = generatePlan(S, ctx);
  assert.ok(plan.cropped && plan.popShown < S.pop);
  const quarters = [...cityQuarters(plan).keys()].map((k) => k.split(',').map(Number));
  assert.ok(quarters.length > 20, `${quarters.length} quarters`);
  const cells = [...cityQuarters(plan).values()].reduce((a, n) => a + n, 0), share = (cells * plan.footprint.cellArea) / plan.footprint.area;
  assert.ok(Math.abs(share - (1 - plan.popShown / S.pop)) < 0.1, 'the quarters do not hold the rest of the city');
  // the largest few, which are whole ones
  const big = quarters.sort((a, b) => cityQuarters(plan).get(b.join()) - cityQuarters(plan).get(a.join())).slice(0, 5);
  let residents = 0, expected = 0, unsound = [];
  for (const [a, b] of big) {
    const q = planQuarter(S, ctx, plan, a, b), own = q.plan;
    expected += q.people;
    assert.ok(own.method === 'graph' && own.streets.length > 8 && own.buildings.length > 50, `quarter ${a},${b}: ${own.method}, ${own.streets.length} streets, ${own.buildings.length} buildings`);
    if (!own.validation.ok) unsound.push(`${a},${b}: ${own.validation.examples[0]}`);
    for (const x of own.buildings) {
      residents += x.residents;
      const px = x.x + q.offset[0] - plan.width / 2, py = x.y + q.offset[1] - plan.height / 2;
      assert.ok(Math.abs(px) > 1790 || Math.abs(py) > 1190, 'a quarter builds over the centre');
    }
    const again = planQuarter(S, ctx, { ...plan, quarters: new Map(), middles: undefined, quarterCells: undefined }, a, b);
    assert.deepEqual(again.plan.buildings.map((x) => [x.x, x.y]), own.buildings.map((x) => [x.x, x.y]), 'a quarter differs when made again');
  }
  assert.deepEqual(unsound, []);
  assert.ok(residents > expected * 0.75, `${residents} housed of ${expected}`);
  // and the smallest, which are slivers of ground at the city's edges: their people too have homes
  for (const [a, b] of quarters.slice(-5)) {
    const { homes } = planQuarter(S, ctx, plan, a, b).plan;
    assert.ok(homes.unhoused <= homes.households * 0.02, `quarter ${a},${b}: ${homes.unhoused} of ${homes.households} households have no home`);
  }
});
