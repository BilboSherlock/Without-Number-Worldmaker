/** What a town lives by comes from its country and its roads, and damage to them costs it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf } from './helpers.js';
import { generateSettlement } from '../src/settlement/generate.js';
import { portDims } from '../src/settlement/sites.js';
import { resourcesOf } from '../src/world/commerce.js';
import { Connections } from '../src/world/connections.js';

const make = (world, W, town, k) => generateSettlement({ world, planet: W, town, seed: `trade-${k}`, overrides: {} });

test('every town records the trade it sees, measured against the usual town', async () => {
  const { W } = await worldOf(FIXTURES[0]);
  for (const t of W.aliveCities) {
    const x = t.trade;
    assert.ok(x && x.index >= 0 && x.passing >= 0 && x.passing <= 1 && x.sea >= 0 && x.sea <= 1 && x.harbour >= 0, `${t.name}: ${JSON.stringify(x)}`);
  }
  const busy = W.aliveCities.map((t) => t.trade.index).filter((v) => v > 0).sort((a, b) => a - b);
  assert.ok(Math.abs(busy[busy.length >> 1] - 1) < 0.01, 'the usual town is 1');
});

test('an industry is followed only where there is something for it to work on, and says what', async () => {
  for (const f of [FIXTURES[0], FIXTURES[3], FIXTURES[4]]) {
    const { W } = await worldOf(f);
    for (const [k, town] of W.aliveCities.slice(0, 30).entries()) {
      const S = make(f, W, town, k), r = resourcesOf(W, town), label = (n) => `${town.name}: ${n}`;
      assert.ok(S.industries.length > 0, label('lives by nothing'));
      for (const name of S.industries) {
        assert.ok(S.industryWhy[name], label(`${name} gives no reason`));
        if (/Mineral extraction|Specialist extraction/.test(name)) assert.ok(r.deposits.some((d) => d.near), label(`${name} with no deposit to dig`));
        if (name === 'Ore processing') assert.ok(r.deposits.length, label('ore with none in reach'));
        if (name === 'Timber and forestry') assert.ok(r.forest >= 0.25, label('timber with no forest'));
        if (name === 'Herding') assert.ok(r.grass >= 0.2, label('herds with no grass'));
        if (name === 'Grain farming') assert.ok(r.fertility >= 0.25, label('grain on poor ground'));
        if (name === 'Fishing and aquaculture') assert.ok(r.water, label('fishing with no water'));
        if (name === 'Port services') assert.ok(r.harbour, label('a port with no harbour'));
      }
    }
  }
});

test("the world's trade class decides which of the possible trades a town favours", async () => {
  const { W } = await worldOf(FIXTURES[0]), towns = W.aliveCities.slice(0, 40);
  const works = (tradeClass) => towns.filter((t, k) => /manufacturing|Fabrication/.test(make({ ...FIXTURES[0], record: { tradeClass } }, W, t, k).industries.join())).length;
  assert.ok(works('Industrial') > works('Primitive'), `${works('Industrial')} against ${works('Primitive')}`);
});

test('a harbour is longer where more cargo comes through it', () => {
  assert.ok(portDims(3, 40000, false, 9).L > portDims(3, 40000, false, 1).L);
  assert.ok(portDims(3, 40000, false, 1).L >= portDims(3, 40000, false, 0).L);
});

test('war or disaster costs a town part of its reach until its ways are repaired', async () => {
  const { W } = await worldOf(FIXTURES[0]), network = new Connections(W, W.params);
  network.links = [{ a: 1, b: 2, mode: 'road', cls: 1 }];
  network.disrupt(1, 0.8, 0, 5);
  assert.ok(network.factor(1) < 0.8 && network.factor(2) === 1);
  network.disrupt(3, 0.8, 0, 5);
  assert.equal(network.factor(3), 1, 'a town with no road has none to lose');
  network.repaired();
  assert.equal(network.factor(1), 1);
  network.disrupt(1, 0.8, 4, 5);
  assert.ok(network.factor(1) > 0.9, 'a later age repairs sooner and loses less');
});
