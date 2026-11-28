import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSector } from '../src/sector/generate.js';
import { SectorEconomy } from '../src/economy/market.js';
import { salesChart, expectedMultiplier, rollSpec, GOODS, TRADE_TYPES } from '../src/data/trade.js';
import { Rng } from '../src/kernel/rng.js';

const sector = generateSector('econ-test');

test('the 3d6 sales chart is monotone and the expectation rises with the modifier', () => {
  let prev = 0;
  for (let r = 3; r <= 19; r++) { const v = salesChart(r); assert.ok(v >= prev); prev = v; }
  assert.equal(salesChart(2), 0.1); assert.equal(salesChart(19), 3);
  for (let m = -5; m < 5; m++) assert.ok(expectedMultiplier(m + 1) > expectedMultiplier(m));
  assert.ok(Math.abs(expectedMultiplier(0) - 1) < 0.15);
});

test('dice specs roll in range', () => {
  const r = new Rng('dice');
  for (let i = 0; i < 200; i++) { const v = rollSpec(r, '1d6+1'); assert.ok(v >= 2 && v <= 7); }
  assert.equal(rollSpec(r, '3'), 3);
});

test('the goods table is sane', () => {
  assert.equal(GOODS.length, 53);
  for (const g of GOODS) assert.ok(g.price > 0 && g.types.length > 0 && g.types.every((t) => TRADE_TYPES.includes(t)));
});

test('a year of trading keeps every number finite and every stock non-negative', () => {
  const E = new SectorEconomy(sector);
  assert.equal(E.worlds.length, sector.systems.reduce((a, s) => a + s.worlds.length, 0));
  E.advance(12);
  for (const w of E.worlds) {
    for (const t of TRADE_TYPES) { assert.ok(Number.isFinite(w.stock[t]) && w.stock[t] >= 0, `${w.name} ${t}`); assert.ok(Number.isFinite(E.modOf(w, t))); }
    assert.ok(w.currency.rate >= 0.3 && w.currency.rate <= 3);
  }
  for (const h of E.houses) assert.ok(Number.isFinite(h.cash) && Number.isFinite(h.profit));
  assert.ok(E.ships.some((s) => s.legs > 0), 'ships complete voyages');
  assert.ok(E.laneTraffic() > 0);
});

test('the economy is deterministic', () => {
  const a = new SectorEconomy(sector), b = new SectorEconomy(sector);
  a.advance(8); b.advance(8);
  assert.deepEqual(a.houses.map((h) => Math.round(h.cash)), b.houses.map((h) => Math.round(h.cash)));
  assert.equal(a.news.length, b.news.length);
});

test('scarcity raises prices and glut lowers them', () => {
  const E = new SectorEconomy(sector), w = E.worlds.find((x) => x.pop > 0), t = 'Agricultural';
  const base = E.modOf(w, t);
  w.stock[t] = 0; w.demand[t] = 100; w.supply[t] = 1;
  const scarce = E.modOf(w, t);
  w.stock[t] = w.demand[t] * 20; w.demand[t] = 1; w.supply[t] = 100;
  const glut = E.modOf(w, t);
  assert.ok(scarce > base && glut < base);
});

test('the trade desk reports the dice and applies Friction', () => {
  const E = new SectorEconomy(sector), w = E.worlds[0];
  const r = E.tradeDesk(w.id, w.table[0], { tons: 10, rng: new Rng('desk') });
  assert.equal(r.dice.length, 3); assert.equal(r.dice.reduce((a, b) => a + b, 0), r.roll);
  assert.ok(r.net <= r.gross && r.net >= r.gross * 0.6);
});

test('a simulated world replaces the survey estimate', () => {
  const E = new SectorEconomy(sector), w = E.worlds.find((x) => x.pop > 0);
  const out = Object.fromEntries(TRADE_TYPES.map((t) => [t, 123])), dem = Object.fromEntries(TRADE_TYPES.map((t) => [t, 7]));
  E.setSimulated(w.id, { output: out, demand: dem, gdp: 1e9, integration: 0.5 });
  assert.equal(w.profile.source, 'simulation'); assert.equal(w.base.supply.Mineral, 123);
});
