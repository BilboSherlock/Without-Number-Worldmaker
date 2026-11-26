import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FIXTURES, worldOf, digest, RES } from './helpers.js';
import { paramsFromWorld } from '../src/world/params.js';
import { generateWorld } from '../src/world/pipeline.js';
import { planRoute } from '../src/world/transport.js';

const GOLDEN = fileURLToPath(new URL('./golden.json', import.meta.url));

/** What a world's behaviour boils down to: if any of this moves, a stage changed. */
function fingerprint(W) {
  return {
    elev: digest(W.elev), temp: digest(W.tempAnn), precip: digest(W.precipAnn), biome: digest(W.biome), discharge: digest(W.discharge),
    pop: digest(W.pop), owner: digest(W.owner), cities: digest(W.cities.map((c) => [c.name, c.cell, Math.round(c.total), c.founded])), history: digest(W.history),
    totalPop: W.totalPop,
  };
}

test('golden: every fixture world reproduces exactly', async () => {
  const now = {};
  for (const f of FIXTURES) now[f.name] = fingerprint((await worldOf(f)).W);
  if (process.env.GOLDEN_UPDATE || !existsSync(GOLDEN)) { writeFileSync(GOLDEN, `${JSON.stringify(now, null, 2)}\n`); return; }
  const then = JSON.parse(readFileSync(GOLDEN, 'utf8'));
  for (const f of FIXTURES) {
    const moved = Object.keys(now[f.name]).filter((k) => now[f.name][k] !== then[f.name]?.[k]);
    assert.deepEqual(moved, [], `${f.name}: fields changed (${moved.join(', ')}). If this is deliberate, run with GOLDEN_UPDATE=1`);
  }
});

test('determinism: the same parameters give the same world', async () => {
  const f = FIXTURES[0], P = paramsFromWorld(f);
  P.res = RES;
  const a = await generateWorld(structuredClone(P), () => {}), b = await generateWorld(structuredClone(P), () => {});
  assert.deepEqual(fingerprint(a), fingerprint(b));
});

test('a different seed gives a different world', async () => {
  const P = paramsFromWorld({ ...FIXTURES[0], seed: 'other' });
  P.res = RES;
  const W = await generateWorld(P, () => {});
  assert.notEqual(digest(W.elev), digest((await worldOf(FIXTURES[0])).W.elev));
});

for (const f of FIXTURES) {
  test(`invariants: ${f.name}`, async () => {
    const { P, W } = await worldOf(f), g = W.grid;
    assert.deepEqual(W.errors, [], 'no stage may fail');
    assert.ok(W.validation.ok, `validation: ${W.validation.issues.join('; ')}`);
    for (const field of ['elev', 'tempAnn', 'precipAnn', 'discharge', 'fertility', 'npp', 'habitability', 'pop']) {
      assert.ok(W[field].every(Number.isFinite), `${field} has non-finite values`);
    }
    assert.ok(W.tempM.every(Number.isFinite) && W.precipM.every(Number.isFinite));
    if (P.hasOceans) assert.ok(Math.abs(W.stats.landFrac - (P.landFracTag ?? P.landFrac)) < 0.08, `land fraction ${W.stats.landFrac}`);
    // people
    if (f.population === 'failed' || f.tags.includes('Tomb World')) assert.equal(W.totalPop, 0, 'a dead world has nobody');
    else assert.ok(Math.abs(W.totalPop - W.targetPop) / W.targetPop < 0.03, `population ${W.totalPop} vs target ${W.targetPop}`);
    let sum = 0;
    for (let c = 0; c < g.N; c++) sum += W.pop[c];
    if (W.totalPop > 0) assert.ok(Math.abs(sum - W.totalPop) / W.totalPop < 0.08, `population raster ${sum} vs total ${W.totalPop}`);
    // settlements stand on land, in order, with real founders and living polities
    for (const c of W.aliveCities) {
      if (P.hasOceans) assert.ok(W.elev[c.cell] > 0, `${c.name} stands in the sea`);
      assert.ok(c.founded >= W.founded - 1 && c.founded <= W.endYear, `${c.name} founded ${c.founded}`);
      assert.ok(c.pop > 0 && c.pop <= Math.max(1, c.total));
    }
    for (const p of W.polities.filter((x) => x.alive)) assert.ok(W.cities[p.capital]?.alive, `${p.name} capital is dead`);
    for (const e of W.history) assert.ok(e.year >= W.founded - 1 && e.year <= W.endYear + 1, `event year ${e.year}`);
    // rivers run downhill on the filled surface
    for (let c = 0; c < g.N; c++) if (W.riverOrder[c]) { const r = W.flowTo[c]; assert.ok(r < 0 || W.filled[r] <= W.filled[c] + 1e-3, 'a river runs uphill'); }
  });
}

test('roads are contiguous and join real settlements', async () => {
  const { W } = await worldOf(FIXTURES[0]), g = W.grid;
  for (const r of W.transport.roads) {
    assert.ok(W.cities[r.a].alive && W.cities[r.b].alive);
    for (let i = 1; i < r.path.length; i++) assert.ok(g.neighbours(r.path[i - 1]).includes(r.path[i]), 'a road jumps');
  }
});

test('route planner finds a route between two towns', async () => {
  const { P, W } = await worldOf(FIXTURES[0]);
  const [a, b] = W.aliveCities;
  const r = planRoute(W, P, a.cell, b.cell, 'any');
  assert.ok(r && r.km > 0 && r.hours > 0 && r.path[0] === a.cell && r.path.at(-1) === b.cell);
});

test('SWN tags change the physics they claim to', async () => {
  const dry = paramsFromWorld({ ...FIXTURES[0], seed: 'tag-dry', tags: ['Desert World'] }), ocean = paramsFromWorld({ ...FIXTURES[0], seed: 'tag-sea', tags: ['Oceanic World'] });
  assert.ok(dry.precipMul < 0.5 && ocean.landFracTag < 0.1);
});
