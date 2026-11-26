/**
 * Plan many towns and report how sound they are: `node tests/tools/sweep.mjs`. Not part of `npm test` (it takes a minute).
 * Compare the totals before and after any change to the planner or to what it reads from the planet.
 */
import { FIXTURES, worldOf } from '../helpers.js';
import { generateSettlement } from '../../src/settlement/generate.js';
import { generatePlan } from '../../src/settlement/plan.js';

const classes = [['Hamlet', 80], ['Village', 600], ['Town', 6000], ['Large city', 60000], ['Major city', 300000]];
const T = { n: 0, unsound: 0, threw: 0, graph: 0, buildings: 0, streets: 0, blocks: 0, ms: 0, empty: 0, noMain: 0, sites: 0, ports: 0, stations: 0, housedOff: 0, onStreet: 0, inWater: 0, streetsInSite: 0, overlaps: 0, inSite: 0, wetStreets: 0 };
const bad = [];

function one(label, s, ctx) {
  let plan;
  const t = performance.now();
  try { plan = generatePlan(s, ctx); } catch (e) { T.threw++; bad.push(`${label}: ${e.stack.split('\n').slice(0, 2).join(' ')}`); return; }
  T.ms += performance.now() - t;
  if (plan.schematic) return;
  T.n++;
  const v = plan.validation;
  if (!v.ok) { T.unsound++; bad.push(`${label}: ${v.examples.slice(0, 2).join('; ')}`); }
  for (const k of ['onStreet', 'inWater', 'streetsInSite', 'overlaps', 'inSite']) T[k] += v[k];
  if (plan.method === 'graph') T.graph++;
  T.buildings += plan.buildings.length; T.streets += plan.streets.length; T.blocks += plan.blocks.length; T.sites += plan.sites.length;
  T.ports += plan.sites.filter((x) => /port$/.test(x.type) && x.type !== 'starport' && x.type !== 'airport').length;
  T.stations += plan.sites.filter((x) => x.type === 'rail').length;
  if (!plan.buildings.length) T.empty++;
  if (!plan.streets.some((x) => x.main)) T.noMain++;
  const housed = plan.buildings.reduce((a, b) => a + (b.use === 'Residential' || b.use === 'Mixed' ? b.residents : 0), 0);
  if (plan.popShown >= 200 && Math.abs(housed - plan.popShown * 0.94) / (plan.popShown * 0.94) > 0.12) T.housedOff++;
  for (const st of plan.streets) if (!st.main && st.pts.some(([x, y]) => plan.water[plan.grid.near(x, y)])) T.wetStreets++;
}

for (const f of [FIXTURES[0], FIXTURES[3]]) {
  const { W } = await worldOf(f), towns = W.aliveCities;
  for (let k = 0; k < 24; k++) {
    const town = towns[(k * 7) % towns.length], [cls, pop] = classes[k % classes.length];
    one(`${f.name} ${town.name} ${cls}`, generateSettlement({ world: f, planet: W, town, seed: `sweep-${f.name}-${k}`, overrides: { class: cls, population: pop } }), { W, town, world: f });
  }
}
for (const tech of [0, 1, 2, 3, 4]) for (let k = 0; k < 20; k++) {
  const world = { ...FIXTURES[0], tech }, [cls, pop] = classes[k % classes.length];
  const site = ['Coastal', 'River', 'Plain', 'Hill', 'Marsh', 'Valley'][k % 6];
  one(`invented TL${tech} ${cls} ${site}`, generateSettlement({ world, seed: `sw-${tech}-${k}`, overrides: { class: cls, population: pop, site } }), { world });
}
T.ms = Math.round(T.ms / T.n);
console.log(JSON.stringify(T));
console.log(bad.slice(0, 12).join('\n'));
