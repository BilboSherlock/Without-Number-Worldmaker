import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { paramsFromWorld } from '../src/world/params.js';
import { worldFor, worldsFor } from './tools/worlds.mjs';
import { generateSector } from '../src/sector/generate.js';
import { SectorEconomy } from '../src/economy/market.js';

const base = { seed: 'g1', name: 'g', atmosphere: 'breathable', temperature: 'temperate', biosphere: 'miscible', population: 'millions', tech: 4, tags: [] };
const record = (extra) => ({ pop: 20e6, regions: 0, types: [], water: '', waterPct: null, ...extra });

const paramsAt6 = (world) => { const P = paramsFromWorld(world); P.res = 6; return P; };
const GOVERNED = [['Police State', 'Police state'], ['Tyranny', 'Autocracy'], ['Hivemind', 'Hivemind'], ['Unbraked AI', 'AI custodianship']];
const GOVERNMENT = 'Syndacalist Federation';
const NEEDED = [...GOVERNED.map(([tag]) => ({ ...base, tags: [tag] })), { ...base, record: record({ government: GOVERNMENT }) }, { ...base, tags: ['Civil War'], record: record({ government: GOVERNMENT }) }, { ...base, record: record({ regions: 12 }) }];

// the worlds this file needs, made side by side the first time
before(() => worldsFor(NEEDED.map(paramsAt6)));

async function build(world) {
  const P = paramsAt6(world);
  const W = await worldFor(P);
  assert.deepEqual(W.errors, []);
  assert.ok(W.validation.ok, W.validation.issues.join('; '));
  return W;
}
const rulers = (W) => W.polities.filter((p) => p.alive).sort((a, b) => b.pop - a.pop);

test('a government tag names the leading power', async () => {
  for (const [tag, government] of GOVERNED) {
    const W = await build({ ...base, tags: [tag] });
    assert.equal(rulers(W)[0].government, government, tag);
  }
});

test("the vault's government is the one regime, unless the tags divide the world", async () => {
  const W = await build({ ...base, record: record({ government: 'Syndacalist Federation' }) });
  assert.deepEqual(rulers(W).map((p) => p.government), ['Syndacalist Federation']);
  assert.ok(W.aliveCities.every((c) => c.polity === rulers(W)[0].id));
  const split = await build({ ...base, tags: ['Civil War'], record: record({ government: 'Syndacalist Federation' }) });
  assert.ok(rulers(split).length > 1);
  assert.equal(rulers(split).filter((p) => p.government === 'Syndacalist Federation').length, 1);
});

test('the region count marks that many regional centres', async () => {
  const W = await build({ ...base, record: record({ regions: 12 }) });
  assert.equal(W.aliveCities.filter((c) => c.roles.includes('regional centre')).length, 12);
});

test('a reloaded sector keeps its economy; only changed worlds start afresh', () => {
  const sector = generateSector('carry'), old = new SectorEconomy(sector);
  old.advance(14);
  const worlds = sector.systems.flatMap((s) => s.worlds), [changed, same] = worlds;
  const kept = old.byId.get(same.id), stale = old.byId.get(changed.id), cash = old.houses[0].cash;
  changed.tech = changed.tech === 4 ? 2 : 4;
  const next = new SectorEconomy(sector);
  next.carryOver(old);
  assert.equal(next.month, 14); assert.equal(next.year, 3201);
  assert.equal(next.byId.get(same.id), kept);
  assert.notEqual(next.byId.get(changed.id), stale);
  assert.equal(next.houses[0].cash, cash);
  for (const list of next.byHex.values()) for (const w of list) assert.equal(next.byId.get(w.id), w);

  // a system disappears: ships bound for it come home
  const gone = next.ships.find((s) => s.at || s.to), hex = gone.to ?? gone.at;
  const cut = { ...sector, systems: sector.systems.filter((s) => s.hex !== hex), lanes: sector.lanes.filter((l) => l.a !== hex && l.b !== hex) };
  const last = new SectorEconomy(cut);
  last.carryOver(next);
  last.advance(3);
  assert.ok(last.ships.every((s) => s.at !== hex && s.to !== hex));
  assert.ok(Number.isFinite(last.gdp()) && last.houses.every((h) => Number.isFinite(h.cash)));
});
