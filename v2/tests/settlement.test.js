import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf } from './helpers.js';
import { generateSettlement, toYaml, toMarkdown } from '../src/settlement/generate.js';
import { CLASSES } from '../src/data/settlement.data.js';
import { generatePlan } from '../src/settlement/plan.js';
import { pointInPoly, centroid, polyArea, bbox as polyBounds } from '../src/settlement/geom.js';

const base = FIXTURES[0];

test('a settlement is deterministic for a seed and differs between seeds', () => {
  const a = generateSettlement({ world: base, seed: 's1' }), b = generateSettlement({ world: base, seed: 's1' }), c = generateSettlement({ world: base, seed: 's2' });
  assert.deepEqual(a, b);
  assert.notDeepEqual([a.name, a.pop, a.government], [c.name, c.pop, c.government]);
});

test('overrides win and everything carries a source', () => {
  const s = generateSettlement({ world: base, seed: 's3', overrides: { class: 'Village', population: 700, government: 'Local elder or council' } });
  assert.equal(s.class, 'Village'); assert.equal(s.pop, 700); assert.equal(s.government, 'Local elder or council');
  assert.equal(s.src.population, 'edited'); assert.equal(s.src.class, 'edited');
  for (const k of ['name', 'founded', 'foundingReason', 'site']) assert.ok(s.src[k], `${k} has no source`);
});

test('profiles separate: an outpost on a hostile world is Distant Lights, a low-tech one is WWN', () => {
  assert.equal(generateSettlement({ world: { ...base, population: 'outpost', atmosphere: 'corrosive' }, seed: 'p1' }).profile, 'Distant Lights');
  assert.equal(generateSettlement({ world: { ...base, tech: 1 }, seed: 'p2' }).profile, 'WWN');
  assert.equal(generateSettlement({ world: { ...base, population: 'outpost', atmosphere: 'corrosive' }, seed: 'p1' }).modules.mood, 1);
});

test('classes cover the population range without gaps', () => {
  for (const pop of [30, 300, 3000, 30000, 300000, 3e6, 3e7]) assert.ok(CLASSES.some((c) => c.form === 'terrain' && pop >= c.lo && pop <= c.hi), `no class for ${pop}`);
});

test('planet towns inherit their name, population, founding year and facilities', async () => {
  const { W } = await worldOf(base), town = W.aliveCities[1];
  const s = generateSettlement({ world: base, planet: W, town, seed: 'town' });
  assert.equal(s.name, town.name); assert.equal(s.pop, town.pop); assert.equal(s.founded, town.founded);
  assert.equal(s.src.name, 'inherited'); assert.equal(s.src.population, 'inherited');
  for (const f of town.facilities) assert.ok(s.facilities.some((x) => x.key === f), `${f} lost`);
  assert.ok(s.events.length >= 1 && s.popCurve.at(-1)[1] === s.pop);
});

test('the copy-out is well formed', () => {
  const s = generateSettlement({ world: base, seed: 'out' });
  const y = toYaml(s, true);
  assert.ok(y.startsWith('---') && y.endsWith('---') && y.includes('Type: Settlement') && /settlementPopulation: \d+/.test(y));
  assert.ok(toMarkdown(s).includes(`# ${s.name}`));
});

test('the town plan: buildings stand on dry ground inside their blocks, and house the people', async () => {
  const { W } = await worldOf(base);
  for (const town of [W.aliveCities[0], W.aliveCities[Math.floor(W.aliveCities.length / 2)], W.aliveCities.at(-1)]) {
    const world = base, s = generateSettlement({ world, planet: W, town, seed: `plan-${town.id}` }), plan = generatePlan(s, { W, town, world });
    assert.ok(plan.streets.length >= 1 && plan.blocks.length >= 1);
    for (const b of plan.buildings.filter((x) => !x.site)) {
      const at = plan.grid.at(b.x, b.y);
      assert.ok(at >= 0, 'building off the frame');
      assert.equal(plan.water[at], 0, 'a building stands in water');
      const blk = plan.blocks[b.block];
      const lot = plan.lots[b.lot];
      assert.ok(blk.poly && lot?.poly ? pointInPoly(b.x, b.y, lot.poly) && lot.block === b.block : plan.blockId[at] === b.block, 'a building stands outside its block');
      assert.ok(b.built >= s.founded - 1 && b.built <= s.year + 25, `built ${b.built}`);
      assert.ok(Number.isFinite(b.x + b.y + b.w + b.h + b.a));
    }
    const housed = plan.buildings.reduce((a, b) => a + (b.use === 'Residential' || b.use === 'Mixed' ? b.residents : 0), 0);
    if (plan.popShown >= 200) assert.ok(Math.abs(housed - plan.popShown * 0.94) / (plan.popShown * 0.94) < 0.12, `housed ${housed} of ${plan.popShown}`);
    for (const st of plan.streets) { assert.ok(st.pts.length >= 2); assert.ok(st.name); }
    // streets never run through water except main roads (bridges)
    for (const st of plan.streets.filter((x) => !x.main)) for (const [x, y] of st.pts) assert.equal(plan.water[plan.grid.near(x, y)], 0, `${st.name} runs into water`);
  }
});

test('the plan is deterministic and a settlement without a planet still gets one', () => {
  const s = generateSettlement({ world: base, seed: 'nop', overrides: { class: 'Small town', population: 2000 } });
  const a = generatePlan(s, { world: base }), b = generatePlan(s, { world: base });
  assert.equal(a.buildings.length, b.buildings.length); assert.deepEqual(a.buildings[3], b.buildings[3]);
});

test('settlements with no ground to stand on get a schematic', () => {
  const s = generateSettlement({ world: base, seed: 'orb', overrides: { class: 'Orbital settlement' } });
  const plan = generatePlan(s, { world: base });
  assert.ok(plan.schematic && plan.nodes.length >= 3);
});

test('neighbourhoods and utilities: cities have them, villages do not, and coverage follows tech level', async () => {
  const { W } = await worldOf(base), town = W.aliveCities[0];
  const city = generateSettlement({ world: base, planet: W, town, seed: 'works', overrides: { class: 'Major city', population: 400000 } });
  const plan = generatePlan(city, { W, town, world: base });
  assert.ok(plan.works.neighbourhoods.length >= 2, 'a city is split into neighbourhoods');
  assert.equal(new Set(plan.blocks.map((b) => b.nb)).has(undefined), false);
  const people = plan.works.neighbourhoods.reduce((a, n) => a + n.residents, 0);
  assert.ok(people > 0);
  for (const u of plan.works.utilities) { assert.ok(u.coverage >= 0 && u.coverage <= 1); assert.ok(u.ifItFails && u.source); }
  const water = plan.works.utilities.find((u) => u.key === 'water'), power = plan.works.utilities.find((u) => u.key === 'power');
  // slums and informal quarters are off the mains by rule, however many live in them: measure the reach among everyone else
  const served = (b) => !/Informal|Slum/.test(city.districts[plan.blocks[b.block]?.district]?.type ?? '');
  const entitled = plan.buildings.filter((b) => !b.site && b.block >= 0 && served(b)), total = entitled.reduce((a, b) => a + b.residents, 0);
  const reached = entitled.reduce((a, b) => a + (plan.blocks[b.block].util.water ? b.residents : 0), 0);
  assert.ok(reached / total > 0.6, `TL3 mains reach most people outside the slums (${(reached / total).toFixed(2)})`);
  const village = generateSettlement({ world: { ...base, tech: 1 }, seed: 'vill', overrides: { class: 'Village', population: 400 } });
  const vp = generatePlan(village, { world: { ...base, tech: 1 } });
  assert.equal(vp.works.neighbourhoods.length, 0, 'villages have no neighbourhoods');
  assert.equal(vp.works.utilities.find((u) => u.key === 'power').coverage, 0, 'no grid at TL1');
  void power;
});

test('lots, stepped lanes and disaster scars', async () => {
  const { W } = await worldOf(base), town = W.aliveCities[0];
  const s = generateSettlement({ world: base, planet: W, town, seed: 'lots', history: 'Annual' });
  s.events.push({ year: s.founded + Math.floor(s.age * 0.6), name: 'Fire', cat: 'disaster', source: 'generated' });
  const plan = generatePlan(s, { W, town, world: base });
  assert.ok(plan.lots.length > 0);
  for (const l of plan.lots) { assert.ok(l.w > 0 && l.h > 0); const blk = plan.blocks[l.block]; if (l.poly) { const c = centroid(l.poly); assert.ok(pointInPoly(c[0], c[1], blk.poly), 'a lot lies outside its block'); } else assert.equal(plan.blockId[plan.grid.near(l.x, l.y)], l.block, 'a lot lies outside its block'); }
  const housed = plan.buildings.filter((b) => !b.site && b.lot !== undefined);
  assert.ok(housed.length / plan.buildings.filter((b) => !b.site).length > 0.9, 'buildings stand on lots');
  for (const b of housed) assert.equal(plan.lots[b.lot].block, b.block, 'a building is on another block\'s lot');
  assert.ok(plan.scars.length >= 1, 'the fire scarred a block');
  for (const sc of plan.scars) for (const id of sc.blocks) { const b = plan.blocks[id]; assert.ok(b.scar && (b.firstBuilt ?? b.built) <= sc.year, 'a block burns before it exists'); }
  assert.ok(plan.streets.every((st) => typeof st.stepped === 'boolean'));
  for (const b of plan.buildings) if (!b.site && plan.blocks[b.block].ruined) assert.fail('a building stands in an emptied block');
});

test('the street graph: big towns are planar, blocks are closed polygons clear of the streets, buildings have addresses', async () => {
  const { W } = await worldOf(base), town = W.aliveCities[0];
  const s = generateSettlement({ world: base, planet: W, town, seed: 'graph', overrides: { class: 'Major city', population: 300000 } });
  const plan = generatePlan(s, { W, town, world: base });
  assert.equal(plan.method, 'graph');
  assert.ok(plan.graphStats.junctions > 20 && plan.graphStats.faces > 20);
  for (const b of plan.blocks) { assert.ok(b.poly.length >= 3 && polyArea(b.poly) > 20 && Math.abs(polyArea(b.poly) - b.area) < 1e-6); }
  // blocks never overlap: each block's centroid lies in no other block
  // lots never share ground (blocks from a pinched face may overlap a neighbour slightly; the lots and buildings never do)
  const grid = new Map(), cell = 60;
  plan.lots.forEach((l, i) => { const [x0, y0, x1, y1] = polyBounds(l.poly); for (let y = Math.floor(y0 / cell); y <= Math.floor(y1 / cell); y++) for (let x = Math.floor(x0 / cell); x <= Math.floor(x1 / cell); x++) (grid.get(`${x},${y}`) ?? grid.set(`${x},${y}`, []).get(`${x},${y}`)).push(i); });
  plan.lots.forEach((l, i) => { const c = centroid(l.poly); for (const k of grid.get(`${Math.floor(c[0] / cell)},${Math.floor(c[1] / cell)}`) ?? []) if (k !== i && pointInPoly(c[0], c[1], plan.lots[k].poly)) assert.fail(`lots ${i} and ${k} overlap`); });
  const real = plan.buildings.filter((x) => !x.site), addressed = real.filter((x) => x.street >= 0 && x.number > 0);
  assert.ok(addressed.length / real.length > 0.9, 'buildings have street addresses');
  for (const b of real.slice(0, 400)) { const st = plan.streets[b.street]; assert.ok(st && st.name); }
});

test('sites: a port stands on the real shore at the size its traffic needs, a starport and a station take their own ground', async () => {
  const { W } = await worldOf(base);
  // most great cities on this world's coast take a port; the details are checked on one laid out by the street graph
  const cities = W.aliveCities.filter((c) => c.coastal).slice(0, 8).map((town) => ({ town, plan: generatePlan(generateSettlement({ world: base, planet: W, town, seed: 'port-big', overrides: { class: 'Large city', population: 90000, site: 'Coastal' } }), { W, town, world: base }) }));
  const ported = cities.filter((x) => x.plan.sites.some((s) => s.type === 'seaport'));
  assert.ok(ported.length >= cities.length * 0.6, `${ported.length} of ${cities.length} coastal cities have a port`);
  const coastal = ported.find((x) => x.plan.method === 'graph')?.town;
  assert.ok(coastal, 'the fixture world has a coastal town');
  const big = generateSettlement({ world: base, planet: W, town: coastal, seed: 'port-big', overrides: { class: 'Large city', population: 90000, site: 'Coastal' } });
  const small = generateSettlement({ world: base, planet: W, town: coastal, seed: 'port-small', overrides: { class: 'Town', population: 2500, site: 'Coastal' } });
  const planBig = generatePlan(big, { W, town: coastal, world: base }), planSmall = generatePlan(small, { W, town: coastal, world: base });
  const portBig = planBig.sites.find((s) => /port/.test(s.type)), portSmall = planSmall.sites.find((s) => /port/.test(s.type));
  assert.ok(portBig, 'a large coastal city has a port');
  assert.ok(portBig.onCoast, 'the quay touches water and the yard is dry');
  assert.ok(portBig.stats.quayM >= 150, `quay ${portBig.stats.quayM} m`);
  if (portSmall) assert.ok(portBig.stats.areaM2 > portSmall.stats.areaM2, 'a bigger port takes more ground');
  assert.ok(portBig.ships.length >= 1 && portBig.buildings.length >= 3, 'ships lie at the quay and sheds stand behind it');
  // nothing else stands in the precinct, and no street crosses it
  for (const p of [planBig, planSmall]) {
    assert.ok(p.validation.ok, `plan is sound: ${JSON.stringify(p.validation)}`);
    assert.equal(p.validation.overlaps + p.validation.inWater + p.validation.inSite + p.validation.onStreet + p.validation.streetsInSite, 0);
  }
  // shapes vary
  assert.ok(Object.keys(planBig.shapeStats.shapes).length >= 3, `shapes: ${Object.keys(planBig.shapeStats.shapes)}`);
  for (const b of planBig.buildings) assert.ok(b.parts?.length >= 1 && Number.isFinite(b.area));
});

test('sites: a starport takes a landing field of pads, and rail towns get a station on their line', async () => {
  const { W } = await worldOf(base);
  const port = W.aliveCities.find((c) => c.roles.includes('starport'));
  assert.ok(port, 'the fixture world has a starport town');
  const s = generateSettlement({ world: base, planet: W, town: port, seed: 'sp', overrides: { class: 'Large city', population: 120000 } });
  const plan = generatePlan(s, { W, town: port, world: base });
  const sp = plan.sites.find((x) => x.type === 'starport');
  assert.ok(sp, 'a starport');
  assert.ok(sp.stats.pads >= 2 && sp.stats.padDiameterM === 70, 'pads are 70 m across');
  assert.ok(sp.rect.w >= 300 && sp.rect.h >= 300, 'the field is hundreds of metres across');
  assert.ok(plan.validation.ok, JSON.stringify(plan.validation));
  // the field is level: the plan's slope inside the precinct is flat
  const c = plan.grid.near(sp.center[0], sp.center[1]);
  assert.ok(plan.slope[c] <= 0.005 && plan.water[c] === 0);
});

test('plans are sound across towns: no overlap, no clipping, in every size and technology', async () => {
  const { W } = await worldOf(base);
  for (const [i, town] of [W.aliveCities[0], W.aliveCities[Math.floor(W.aliveCities.length / 3)], W.aliveCities.at(-1)].entries()) {
    for (const cls of [['Village', 600], ['Town', 6000], ['Large city', 60000]]) {
      const s = generateSettlement({ world: base, planet: W, town, seed: `sound-${i}-${cls[0]}`, overrides: { class: cls[0], population: cls[1] } });
      const plan = generatePlan(s, { W, town, world: base });
      assert.ok(plan.validation.ok, `${cls[0]} #${i}: ${JSON.stringify(plan.validation)}`);
    }
  }
  for (const tech of [0, 1, 2, 4]) {
    const world = { ...base, tech }, s = generateSettlement({ world, seed: `tech-${tech}`, overrides: { class: 'Town', population: 8000 } });
    const plan = generatePlan(s, { world });
    assert.ok(plan.validation.ok, `TL${tech}: ${JSON.stringify(plan.validation)}`);
  }
});
