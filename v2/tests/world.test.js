import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FIXTURES, worldOf, allWorlds, paramsOf, digest, RES } from './helpers.js';
import { worldsFor } from './tools/worlds.mjs';
import { fingerprint, explain } from './tools/golden.mjs';
import { paramsFromWorld } from '../src/world/params.js';
import { planRoute } from '../src/world/transport.js';

const GOLDEN = fileURLToPath(new URL('./golden.json', import.meta.url));

test('golden: every fixture world reproduces exactly', async () => {
  // made anew, side by side: a golden world is never taken from the cache
  const worlds = await allWorlds({ fresh: true }), now = Object.fromEntries(FIXTURES.map((f, i) => [f.name, fingerprint(worlds[i])]));
  if (process.env.GOLDEN_UPDATE || !existsSync(GOLDEN)) { writeFileSync(GOLDEN, `${JSON.stringify(now, null, 1)}\n`); return; }
  const moved = explain(JSON.parse(readFileSync(GOLDEN, 'utf8')), now);
  assert.equal(moved.length, 0, ['worlds changed; if that is deliberate, run: npm run golden', ...moved].join('\n'));
});

test('determinism: the same parameters give the same world', async () => {
  // the cached world against one made now, in another thread
  const P = paramsOf(FIXTURES[0]), first = (await worldOf(FIXTURES[0])).W, [again] = await worldsFor([P], { fresh: true });
  assert.deepEqual(explain({ w: fingerprint(first) }, { w: fingerprint(again) }), []);
});

test('a different seed gives a different world', async () => {
  const P = paramsFromWorld({ ...FIXTURES[0], seed: 'other' });
  P.res = RES;
  const [W] = await worldsFor([P]);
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
