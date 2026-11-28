/** Buildings (docs/buildings.md): plots front streets, people are housed, the country shapes the building, types are what they say. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES } from './helpers.js';
import { generateSettlement } from '../src/settlement/generate.js';
import { generatePlan } from '../src/settlement/plan.js';
import { Fabric, WALLS } from '../src/settlement/fabric.js';
import { households, establishments } from '../src/settlement/programme.js';
import { floorPlans } from '../src/settlement/rooms.js';
import { nearestOnSegment } from '../src/settlement/geom.js';
import { KERB } from '../src/settlement/parcels.js';
import { Rng } from '../src/kernel/rng.js';

const base = FIXTURES[0];
const town = (tech, cls, population, site = 'Plain', seed = 'b') => {
  const world = { ...base, tech }, S = generateSettlement({ world, seed: `${seed}-${tech}-${cls}`, overrides: { class: cls, population, site } });
  return { S, plan: generatePlan(S, { world }), world };
};
const own = (plan) => plan.buildings.filter((b) => !b.site);

test('every plot fronts a street', () => {
  for (const [tech, cls, pop] of [[1, 'Village', 600], [2, 'Market town', 6000], [3, 'Small town', 4000]]) {
    const { plan } = town(tech, cls, pop);
    assert.ok(plan.lots.length > 20, `${plan.lots.length} plots`);
    for (const lot of plan.lots) {
      const x = (lot.poly[0][0] + lot.poly[1][0]) / 2, y = (lot.poly[0][1] + lot.poly[1][1]) / 2; // the middle of its front
      let best = Infinity;
      for (const s of plan.streets) for (let i = 1; i < s.pts.length; i++) best = Math.min(best, nearestOnSegment(x, y, s.pts[i - 1], s.pts[i]).d - s.width / 2);
      assert.ok(best <= KERB + 3, `a plot whose front is ${best.toFixed(1)} m from any street`);
    }
  }
});

test('every household has a home, and no house is a barracks by accident', () => {
  for (const [tech, cls, pop] of [[0, 'Hamlet', 80], [1, 'Village', 700], [2, 'Market town', 8000], [3, 'Market town', 9000], [2, 'City', 60000]]) {
    const { plan } = town(tech, cls, pop);
    assert.equal(plan.homes.unhoused, 0, `${cls}: ${plan.homes.unhoused} households without a home`);
    assert.ok(plan.homes.crowded <= plan.homes.households * 0.1, `${cls}: ${plan.homes.crowded} of ${plan.homes.households} households doubled up`);
    const lived = own(plan).filter((b) => b.households);
    assert.equal(lived.reduce((a, b) => a + b.households, 0), plan.homes.households, `${cls}: households in buildings`);
    // a house for one household holds one household's people
    for (const b of lived) assert.ok(b.residents <= b.households * plan.homes.size + 2, `${cls}: ${b.residents} people in a ${b.shape} of ${b.households} households`);
    const military = own(plan).filter((b) => b.use === 'Military').length, religious = own(plan).filter((b) => b.use === 'Religious').length;
    assert.ok(military <= Math.max(3, own(plan).length * 0.04), `${cls}: ${military} military buildings of ${own(plan).length}`);
    assert.ok(religious <= Math.max(3, own(plan).length * 0.05), `${cls}: ${religious} religious buildings of ${own(plan).length}`);
  }
});

test('the programme grows with the town and follows its industries', () => {
  const at = (pop, industries = []) => establishments({ facilities: [], industries, class: 'Town' }, 2, { pop, coast: false, river: true }, new Rng('p'));
  const count = (list, type) => list.filter((x) => x.type === type).length;
  const small = at(600), large = at(12000);
  assert.ok(count(large, 'shop') > count(small, 'shop') * 8 && count(large, 'temple') > count(small, 'temple'));
  assert.ok(count(at(3000, ['Timber and forestry']), 'sawmill') >= 1 && count(at(3000, ['Fishing and aquaculture']), 'fishery') >= 1);
  assert.equal(count(at(3000), 'sawmill'), 0);
  const homes = households({ people: [{ group: 'Elites', share: 0.5 }, { group: 'Workers', share: 0.5 }], industries: [], pop: 5000 }, 2, 5000, base);
  assert.ok(homes.byRank.elite <= homes.count * 0.05, 'the leading families are few');
  assert.equal(Object.values(homes.byRank).reduce((a, b) => a + b, 0), homes.count);
});

test('a town builds with what its country gives', () => {
  const fabricOf = (siteDetail, site, tech = 1) => new Fabric({ siteDetail, site, wealth: 0.5, facilities: [] }, { world: { ...base, tech } }, tech, new Rng('f'));
  const shares = (fabric) => { const rng = new Rng('w'), n = {}; for (let i = 0; i < 400; i++) { const w = fabric.wall(2, 1, rng); n[w] = (n[w] ?? 0) + 1; } return (k) => (n[k] ?? 0) / 400; };
  const desert = fabricOf({ annualTempC: 27, rainfallMm: 90, hazards: [] }, 'Desert'), woods = fabricOf({ annualTempC: 4, rainfallMm: 900, hazards: [] }, 'Forest');
  assert.ok(shares(desert)('adobe') > 0.35, 'mud brick in the desert');
  assert.ok(shares(woods)('timber') + shares(woods)('log') > 0.5, 'timber in the woods');
  assert.equal(shares(desert)('log'), 0);
  const rng = new Rng('r');
  assert.equal(desert.roofShape(1, rng), 'flat');
  assert.equal(woods.roofShape(1, rng), 'gable');
  const shaking = fabricOf({ annualTempC: 12, rainfallMm: 700, hazards: ['Earthquakes'] }, 'Hill', 2);
  assert.ok(shaking.maxStoreys < fabricOf({ annualTempC: 12, rainfallMm: 700, hazards: [] }, 'Hill', 2).maxStoreys, 'lower where the earth shakes');
  for (let i = 0; i < 60; i++) { const k = woods.wall(2, 4, rng); assert.ok(WALLS[k].storeys >= 4 || k === 'brick', `${k} carrying four storeys`); }
});

test('buildings say what they are, and their rooms fill them', () => {
  const { plan } = town(2, 'Market town', 8000);
  const list = own(plan);
  for (const b of list) {
    assert.ok(b.type && b.shape && b.mat && b.roof && b.condition, `a building without its particulars: ${b.shape}`);
    assert.ok(b.parts.every((p) => p.storeys >= 1 && p.role), 'a part without a role');
    assert.ok(b.floor >= b.area * 0.5, 'floor area');
  }
  assert.ok(new Set(list.map((b) => b.type)).size >= 15, 'a market town has many kinds of building');
  for (const b of list.filter((x, i) => i % 29 === 0)) {
    const rooms = floorPlans(b);
    for (const storey of rooms.storeys) {
      const area = storey.rooms.reduce((a, r) => a + r.w * r.h, 0);
      assert.ok(storey.rooms.length >= 1 && Math.abs(area - rooms.w * rooms.h) < 1e-6, `${b.shape}: rooms cover ${area} of ${rooms.w * rooms.h}`);
    }
  }
  // doors are numbered once each along a street
  const seen = new Set();
  for (const b of list.filter((x) => x.street >= 0)) { const k = `${b.street}:${b.number}`; assert.ok(!seen.has(k), `two doors numbered ${k}`); seen.add(k); }
});
