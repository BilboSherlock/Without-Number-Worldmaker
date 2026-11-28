/** Towns are part of the planet's surface, and the vault's record of a world constrains it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf } from './helpers.js';
import { surfaceOf, WATER } from '../src/surface/field.js';
import { coverOf } from '../src/surface/cover.js';
import { placeTown, townAt, TOWN } from '../src/surface/towns.js';
import { townVector } from '../src/surface/siting.js';
import { addressOf, neighboursOf } from '../src/kernel/hexgrid.js';
import { generateSettlement } from '../src/settlement/generate.js';
import { generatePlan } from '../src/settlement/plan.js';
import { paramsFromWorld } from '../src/world/params.js';
import { worldFor } from './tools/worlds.mjs';

const base = FIXTURES[0];

async function placedTown(pop = 60000, cls = 'Large city') {
  const { W } = await worldOf(base), town = W.aliveCities.find((c) => c.coastal) ?? W.aliveCities[0];
  const S = generateSettlement({ world: base, planet: W, town, seed: 'one', overrides: { class: cls, population: pop } });
  const plan = generatePlan(S, { W, town, world: base }), surface = surfaceOf(W);
  return { W, town, S, plan, surface, placed: placeTown(surface, town, plan, S) };
}

test('plan metres and points of the planet convert both ways exactly', async () => {
  const { placed, plan, town, W } = await placedTown();
  for (const [x, y] of [[0, 0], [plan.width, plan.height], [plan.core.x, plan.core.y], [123.4, 567.8]]) {
    const q = placed.toPlan(placed.toVec(x, y));
    assert.ok(Math.hypot(q[0] - x, q[1] - y) < 0.01, `(${x}, ${y}) came back as (${q})`);
  }
  const c = placed.toPlan(townVector(W, town));
  assert.ok(Math.hypot(c[0] - plan.width / 2, c[1] - plan.height / 2) < 0.01, 'the town stands at the middle of its plan');
});

test('the surface knows what a placed town has built, point by point', async () => {
  const { placed, plan, surface } = await placedTown();
  let buildings = 0, streets = 0;
  for (const [i, b] of plan.buildings.entries()) {
    if (b.site || i % 17) continue;
    const wall = b.parts?.[0] ?? b, hit = townAt(surface, placed.toVec(wall.x, wall.y)); // (the middle of a courtyard block is its yard)
    assert.ok(hit && (hit.kind === TOWN.BUILDING || hit.kind === TOWN.SITE), 'a building is not found where it stands');
    buildings++;
  }
  for (const st of plan.streets.slice(0, 40)) {
    const [x, y] = st.pts[Math.floor(st.pts.length / 2)], hit = townAt(surface, placed.toVec(x, y));
    if (hit) streets += hit.kind === TOWN.STREET ? 1 : 0;
  }
  assert.ok(buildings > 20 && streets > 10, `${buildings} buildings, ${streets} streets found`);
  // a year before the town was founded shows nothing
  assert.equal(townAt(surface, placed.toVec(plan.core.x, plan.core.y), placed.town.founded - 1), null);
});

test('nothing wild grows on a town\'s streets and roofs', async () => {
  const { placed, plan, surface, W } = await placedTown();
  const cover = coverOf(W), level = cover.objectLevel;
  let looked = 0, wild = 0;
  for (let dx = -120; dx <= 120; dx += 6) {
    for (let dy = -120; dy <= 120; dy += 6) {
      const v = placed.toVec(plan.core.x + dx, plan.core.y + dy), a = addressOf(level, v[0], v[1], v[2]), o = cover.objectIn(level, a, neighboursOf(a));
      if (!o) continue;
      const hit = townAt(surface, o.p);
      looked++;
      if (hit && hit.kind !== TOWN.PARK && hit.kind !== TOWN.VERGE) wild++;
    }
  }
  assert.equal(wild, 0, `${wild} of ${looked} objects stand on built ground`);
});

test('what a town fills or dredges is what the surface then reports, and planning it again changes nothing', async () => {
  const { placed, plan, surface, W, town, S } = await placedTown(300000, 'Major city');
  let checked = 0;
  for (let at = 0; at < plan.grid.n && checked < 40; at += 7) {
    if (!plan.water[at] === !plan.naturalWater[at] || !plan.grid.inFrame(at)) continue;
    const p = placed.toVec(plan.grid.x[at], plan.grid.y[at]);
    assert.equal(surface.sample(p, 4).water !== WATER.NONE, plan.water[at] > 0, 'the surface disagrees with the earthwork');
    checked++;
  }
  const again = generatePlan(S, { W, town, world: base });
  assert.equal(again.buildings.length, plan.buildings.length, 'a town planned with itself in place comes out the same');
  assert.ok(placed.plan === plan);
});

test('the vault\'s record constrains the world and its towns', async () => {
  const record = (extra) => ({ source: 'obsidian', pop: 2e6, regions: 0, water: 'Moderate', waterPct: 60, types: [], size: 'Medium', diameterKm: 10000, factions: [], raw: {}, ...extra });
  const heights = [];
  for (const gravity of ['Low', 'Heavy']) {
    const P = paramsFromWorld({ ...base, seed: 'grav', record: record({ gravity }) });
    P.res = 5;
    const W = await worldFor(P);
    let top = 0;
    for (const e of W.elev) top = Math.max(top, e);
    heights.push(top);
  }
  assert.ok(heights[0] > heights[1] * 1.2, `highest ground: low gravity ${Math.round(heights[0])} m, heavy ${Math.round(heights[1])} m`);
  const town = (living, posture) => generateSettlement({ world: { ...base, record: record({ living, posture }) }, seed: 'living', overrides: { class: 'Town', population: 6000 } });
  assert.ok(town('Good').wealth > town('Slum').wealth + 0.4);
  assert.ok(town('Common', 'Militaristic').facilities.some((f) => f.key === 'barracks'));
});
