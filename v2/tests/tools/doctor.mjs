/**
 * Look for things that are wrong or do not agree with each other: `npm run doctor -- [names] [--vault [path]] [--towns N]`.
 *
 * Without --vault the fixture worlds; with it, every world of your vault (read, never written). Each world is asked what
 * its own validator found; then its telling towns (planetfall, starport, seats, largest, smallest, a coastal one) are
 * generated and planned, and each plan is checked against the town it is meant to be. Only faults are printed; the slowest
 * plans are listed after them (their times are taken side by side, so are higher than the app's).
 */
import { availableParallelism } from 'node:os';
import { FIXTURES, paramsOf } from '../helpers.js';
import { worldFor, worldsFor } from './worlds.mjs';
import { vaultWorlds } from './vault.mjs';
import { inWorkers, isProgram } from './pool.mjs';
import { generateSettlement } from '../../src/settlement/generate.js';
import { generatePlan } from '../../src/settlement/plan.js';
import { surfaceOf, WATER } from '../../src/surface/field.js';
import { townVector } from '../../src/surface/siting.js';
import { tangentFrame } from '../../src/kernel/hexgrid.js';
import { settlementFaults } from '../../src/world/validate.js';

/** The towns of a world worth looking at, each with why. */
export function tellingTowns(W, n = 8) {
  const alive = W.aliveCities ?? [], picked = new Map();
  const add = (c, why) => { if (c?.alive && !picked.has(c.id) && picked.size < n) picked.set(c.id, why); };
  const byPop = [...alive].sort((a, b) => b.total - a.total);
  add(W.cities[0], 'planetfall');
  add(W.cities[W.starport], 'starport');
  for (const p of W.polities.filter((x) => x.alive).sort((a, b) => b.pop - a.pop).slice(0, 2)) add(W.cities[p.capital], 'seat');
  add(byPop[0], 'largest');
  add(byPop.at(-1), 'smallest');
  add(byPop.find((c) => c.coastal), 'coastal');
  add(byPop[Math.floor(byPop.length / 2)], 'middling');
  for (const c of byPop) add(c, 'large');
  return [...picked];
}

/** How near a railway comes to the middle of its town, metres. */
function railToCentre(plan) {
  let best = Infinity;
  for (const st of plan.streets) {
    if (!st.rail) continue;
    for (let i = 1; i < st.pts.length; i++) {
      const [ax, ay] = st.pts[i - 1], dx = st.pts[i][0] - ax, dy = st.pts[i][1] - ay;
      const t = Math.max(0, Math.min(1, ((plan.core.x - ax) * dx + (plan.core.y - ay) * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(plan.core.x - ax - dx * t, plan.core.y - ay - dy * t));
    }
  }
  return best;
}

/** The longest stretch of a street over water of a kind (1 sea or lake, 2 river), metres. */
function overWater(plan, st, kind) {
  let most = 0, run = 0;
  for (let i = 1; i < st.pts.length; i++) {
    const [ax, ay] = st.pts[i - 1], [bx, by] = st.pts[i], len = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(len / plan.cs));
    for (let k = 1; k <= n; k++) {
      const at = plan.grid.at(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n);
      run = at >= 0 && plan.water[at] === kind ? run + len / n : 0;
      if (run > most) most = run;
    }
  }
  return most;
}

/** What is wrong with one town's plan, in words. */
/** (A quarter of a city is checked the same way, with no footprint of its own to look at.) */
export function planFaults(W, town, S, plan) {
  const faults = [];
  if (plan.schematic) return faults;
  const v = plan.validation;
  if (!v.ok) faults.push(`the plan breaks its own rules: ${v.examples.slice(0, 2).join('; ')}`);
  if (!plan.buildings.some((b) => !b.site) && S.pop > 20) faults.push('no buildings');
  const homes = plan.homes;
  if (homes && homes.unhoused > homes.households * 0.02) faults.push(`${homes.unhoused} of ${homes.households} households have no home`);
  const housed = plan.buildings.reduce((a, b) => a + (b.residents || 0), 0);
  if (plan.popShown >= 200 && Math.abs(housed - plan.popShown * 0.94) > plan.popShown * 0.12) faults.push(`${housed} people housed where ${Math.round(plan.popShown * 0.94)} should be`);
  const near = railToCentre(plan);
  if (town.id >= 0 && near < Math.min(150, plan.R * 0.25)) faults.push(`a railway runs ${Math.round(near)} m from the middle of town`);
  if (town.id === W.starport && !plan.sites.some((s) => s.type === 'starport')) faults.push('the world’s starport town has no starport on its plan');
  // the ground the town covers must be dry where nature put it
  const f = plan.footprint;
  let wet = 0, looked = 0;
  const surface = f && surfaceOf(W), centre = f && townVector(W, town), frame = f && tangentFrame(centre), tmp = {};
  for (let i = 0; f && i < f.list.length; i += Math.max(1, Math.floor(f.list.length / 200))) {
    const [x, y] = f.point(...f.list[i]), s = surface.natural(surface.offset(centre, x, -y, frame), Math.max(2, f.s / 2), tmp);
    looked++;
    if (s.water && s.water !== WATER.STREAM) wet++;
  }
  if (wet > looked * 0.02) faults.push(`${Math.round((wet / looked) * 100)}% of its ground is under water`);
  // only the planet's roads may cross open water, on their bridges: a street the town laid must not
  // (a town may bridge a river of a few hundred metres; the sea is another matter)
  const drowned = plan.streets.filter((st) => !st.link && (overWater(plan, st, 1) > 120 || overWater(plan, st, 2) > 400));
  if (drowned.length) faults.push(`${drowned.length} street(s) run out over water, e.g. ${drowned[0].name}`);
  return faults;
}

/** One world's report (run in a worker). */
export async function examine({ name, P, towns }) {
  const W = await worldFor(P), faults = [];
  for (const e of W.errors ?? []) faults.push(`a stage failed: ${e.stage ?? ''} ${e.message ?? e}`);
  for (const issue of W.validation?.issues ?? []) faults.push(issue);
  for (const fault of settlementFaults(W)) if (!faults.includes(fault)) faults.push(fault);
  let planned = 0;
  const times = [];
  for (const [id, why] of tellingTowns(W, towns)) {
    const town = W.cities[id], who = `${town.name} (${why}, ${town.pop.toLocaleString('en')})`;
    try {
      const S = generateSettlement({ world: P, planet: W, town, seed: `${P.seed}:${town.name}`, overrides: {} });
      const t = performance.now(), plan = generatePlan(S, { W, town, world: P });
      planned++;
      times.push([performance.now() - t, `${name} ${who}`]);
      for (const fault of planFaults(W, town, S, plan)) faults.push(`${who}: ${fault}`);
    } catch (e) { faults.push(`${who}: ${e.stack.split('\n').slice(0, 3).join(' | ')}`); }
  }
  return { name, towns: W.aliveCities?.length ?? 0, people: W.totalPop, planned, faults, times };
}

if (isProgram(import.meta)) {
  const args = process.argv.slice(2);
  const take = (flag, needs) => { const i = args.indexOf(flag); if (i < 0) return undefined; const next = args[i + 1]; const has = needs && next && !next.startsWith('--'); args.splice(i, has ? 2 : 1); return has ? next : ''; };
  const vault = take('--vault', true), towns = Number(take('--towns', true) || 8);
  let worlds = vault === undefined ? FIXTURES.map((f) => ({ name: f.name, P: paramsOf(f) })) : vaultWorlds(vault);
  if (args.length) worlds = worlds.filter((w) => args.some((a) => w.name.toLowerCase() === a.toLowerCase()));
  if (!worlds.length) { console.log('no such world'); process.exit(1); }
  const began = Date.now();
  await worldsFor(worlds.map((w) => w.P), { load: false });
  // each lane holds a whole world, so not too many at once
  const reports = await inWorkers(import.meta.url, 'examine', worlds.map((w) => ({ ...w, towns })), Math.min(6, Math.max(1, availableParallelism() - 2)));
  let count = 0;
  for (const r of reports) {
    console.log(`${r.name.padEnd(12)} ${String(r.towns).padStart(3)} towns ${r.people.toLocaleString('en').padStart(14)} people, ${r.planned} planned: ${r.faults.length ? `${r.faults.length} fault(s)` : 'sound'}`);
    for (const fault of r.faults) console.log(`    ${fault}`);
    count += r.faults.length;
  }
  const slowest = reports.flatMap((r) => r.times).sort((a, b) => b[0] - a[0]).slice(0, 3);
  console.log(`slowest plans: ${slowest.map(([ms, who]) => `${(ms / 1000).toFixed(1)} s ${who}`).join('; ')}`);
  console.log(`${reports.length} worlds, ${count} fault(s), ${((Date.now() - began) / 1000).toFixed(0)} s`);
  process.exit(count ? 1 : 0);
}
