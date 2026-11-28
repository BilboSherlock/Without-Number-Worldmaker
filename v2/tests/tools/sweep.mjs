/**
 * Plan many towns side by side and report how sound they are: `npm run sweep`. Not part of `npm test`. The totals are
 * compared with the last run's, so what a change to the planner (or to what it reads from the planet) did is shown.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES, worldOf, allWorlds } from '../helpers.js';
import { inWorkers, isProgram } from './pool.mjs';
import { ROOT } from './modules.mjs';
import { generateSettlement } from '../../src/settlement/generate.js';
import { generatePlan } from '../../src/settlement/plan.js';

const CLASSES = [['Hamlet', 80], ['Village', 600], ['Town', 6000], ['Large city', 60000], ['Major city', 300000]];
const SITES = ['Coastal', 'River', 'Plain', 'Hill', 'Marsh', 'Valley'];

/** 148 cases: planet towns of two fixture worlds, and invented ground at every tech level. */
const cases = () => [
  ...[0, 3].flatMap((fixture) => Array.from({ length: 24 }, (_, k) => ({ fixture, k }))),
  ...[0, 1, 2, 3, 4].flatMap((tech) => Array.from({ length: 20 }, (_, k) => ({ tech, k }))),
];

/** Plan one case (run in a worker). */
export async function planCase({ fixture, tech, k }) {
  const [cls, pop] = CLASSES[k % CLASSES.length];
  let label, S, ctx;
  if (fixture !== undefined) {
    const f = FIXTURES[fixture], { W } = await worldOf(f), town = W.aliveCities[(k * 7) % W.aliveCities.length];
    label = `${f.name} ${town.name} ${cls}`;
    S = generateSettlement({ world: f, planet: W, town, seed: `sweep-${f.name}-${k}`, overrides: { class: cls, population: pop } });
    ctx = { W, town, world: f };
  } else {
    const world = { ...FIXTURES[0], tech }, site = SITES[k % SITES.length];
    label = `invented TL${tech} ${cls} ${site}`;
    S = generateSettlement({ world, seed: `sw-${tech}-${k}`, overrides: { class: cls, population: pop, site } });
    ctx = { world };
  }
  let plan;
  const began = performance.now();
  try { plan = generatePlan(S, ctx); } catch (e) { return { label, threw: e.stack.split('\n').slice(0, 2).join(' ') }; }
  const ms = performance.now() - began;
  if (plan.schematic) return { label, schematic: true };
  const v = plan.validation, housed = plan.buildings.reduce((a, b) => a + (b.use === 'Residential' || b.use === 'Mixed' ? b.residents : 0), 0);
  return {
    label, ms, ok: v.ok, examples: v.examples.slice(0, 2),
    counts: {
      onStreet: v.onStreet, inWater: v.inWater, streetsInSite: v.streetsInSite, overlaps: v.overlaps, inSite: v.inSite,
      graph: +(plan.method === 'graph'), buildings: plan.buildings.length, streets: plan.streets.length, blocks: plan.blocks.length, sites: plan.sites.length,
      ports: plan.sites.filter((x) => /port$/.test(x.type) && x.type !== 'starport' && x.type !== 'airport').length, stations: plan.sites.filter((x) => x.type === 'rail').length,
      empty: +!plan.buildings.length, noMain: +!plan.streets.some((x) => x.main),
      housedOff: +(plan.popShown >= 200 && Math.abs(housed - plan.popShown * 0.94) / (plan.popShown * 0.94) > 0.12),
      wetStreets: plan.streets.filter((st) => !st.main && st.pts.some(([x, y]) => plan.water[plan.grid.near(x, y)])).length,
    },
  };
}

if (isProgram(import.meta)) {
  const began = Date.now();
  await allWorlds();
  const results = await inWorkers(import.meta.url, 'planCase', cases());
  const T = { n: 0, unsound: 0, threw: 0, ms: 0 }, bad = [], slow = [];
  for (const r of results) {
    if (r.threw) { T.threw++; bad.push(`${r.label}: ${r.threw}`); continue; }
    if (r.schematic) continue;
    T.n++; T.ms += r.ms; slow.push([r.ms, r.label]);
    if (!r.ok) { T.unsound++; bad.push(`${r.label}: ${r.examples.join('; ')}`); }
    for (const [key, v] of Object.entries(r.counts)) T[key] = (T[key] ?? 0) + v;
  }
  T.ms = Math.round(T.ms / T.n);
  const file = join(ROOT, 'tests/.cache/sweep.json'), last = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  mkdirSync(join(ROOT, 'tests/.cache'), { recursive: true });
  writeFileSync(file, JSON.stringify(T));
  console.log(Object.entries(T).map(([key, v]) => `${key} ${v}${last && last[key] !== undefined && last[key] !== v && key !== 'ms' ? ` (was ${last[key]})` : ''}`).join(', '));
  console.log(bad.slice(0, 12).join('\n') || 'every plan is sound');
  slow.sort((a, b) => b[0] - a[0]);
  console.log(`mean ${T.ms} ms a plan${last ? ` (was ${last.ms})` : ''}; slowest ${slow.slice(0, 3).map(([ms, l]) => `${(ms / 1000).toFixed(1)} s ${l}`).join(', ')}; ${((Date.now() - began) / 1000).toFixed(0)} s in all`);
  process.exit(T.unsound || T.threw ? 1 : 0);
}
