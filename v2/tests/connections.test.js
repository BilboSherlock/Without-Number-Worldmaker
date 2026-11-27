/** Towns, roads and trade grow together over a world's history, and each leaves its mark on the others. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf } from './helpers.js';
import { Connections } from '../src/world/connections.js';
import { generateSettlement } from '../src/settlement/generate.js';

const base = FIXTURES[0];

test('every way is dated within the history, after both its ends were founded', async () => {
  const { W } = await worldOf(base);
  assert.ok(W.links.length > 10);
  for (const l of W.links) {
    const a = W.cities[l.a], b = W.cities[l.b];
    assert.ok(a.alive && b.alive, 'a way leads to an abandoned place');
    assert.ok(l.built >= Math.max(a.founded, b.founded) - 1 && l.built <= W.endYear, `${a.name}–${b.name} built ${l.built}, founded ${a.founded} and ${b.founded}`);
  }
  for (const e of W.network.roads) assert.ok(e.built >= W.founded && e.built <= W.endYear, `a road line built ${e.built}`);
});

test('the network was not there at the start: it grew with the towns', async () => {
  const { W } = await worldOf(base), middle = (W.founded + W.endYear) / 2;
  const early = W.links.filter((l) => l.mode === 'road' && l.built <= middle).length, all = W.links.filter((l) => l.mode === 'road').length;
  assert.ok(early > 0 && early < all, `${early} of ${all} roads stood at mid-history`);
});

test('every town with a neighbour by land has a road', async () => {
  const { W } = await worldOf(base), net = new Connections(W, W.params);
  const joined = new Set(W.links.filter((l) => l.mode === 'road').flatMap((l) => [l.a, l.b]));
  for (const town of W.aliveCities) {
    const neighbour = W.aliveCities.some((o) => o !== town && net.mass[o.cell] === net.mass[town.cell] && W.grid.gc(o.cell, town.cell) < 1700);
    if (neighbour) assert.ok(joined.has(town.id), `${town.name} has a neighbour and no road`);
  }
});

test('a well placed town can hold more than a remote one, and land beside a road is known', async () => {
  const { W } = await worldOf(base), net = new Connections(W, W.params);
  net.update(W.endYear, W.aliveCities, 3);
  const ranked = W.aliveCities.slice().sort((a, b) => net.access.get(a.id) - net.access.get(b.id));
  assert.ok(net.factor(ranked.at(-1).id) > net.factor(ranked[0].id) + 0.2);
  const road = net.links.find((l) => l.mode === 'road');
  assert.equal(net.roadside(W.cities[road.a].cell, W.aliveCities), 1);
});

test('a town\'s own history follows the planet\'s', async () => {
  const { W } = await worldOf(base), town = W.aliveCities.find((c) => c.curve?.length > 3);
  const S = generateSettlement({ world: base, planet: W, town, seed: 'curve' });
  assert.equal(S.popCurve.at(-1)[1], S.pop);
  assert.ok(S.popCurve.length >= town.curve.filter(([y]) => y > S.founded).length);
  for (let i = 1; i < S.popCurve.length; i++) assert.ok(S.popCurve[i][0] > S.popCurve[i - 1][0], 'years run forward');
});
