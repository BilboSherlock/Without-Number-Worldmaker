/** Where towns stand, and which of them get a port. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf } from './helpers.js';
import { siteAdvantage } from '../src/world/advantage.js';
import { portDims, siteNeeds, townRiverWidth } from '../src/settlement/sites.js';
import { navigableWidth } from '../src/network/geometry.js';

const base = FIXTURES[0];

test('a port grows with the people it serves', () => {
  for (const tl of [1, 2, 3, 4]) {
    const area = (pop) => { const { L, D } = portDims(tl, pop, false); return L * D; };
    assert.ok(area(2000) <= area(20000) && area(20000) <= area(200000) && area(200000) <= area(2000000), `TL${tl}`);
    assert.ok(area(2000000) > area(2000) * 5, `TL${tl}: a great port is much larger than a village's`);
  }
});

test('a river carries a port only where the vessels of the age fit it', () => {
  let narrow = 0, wide = 0;
  for (const tech of [1, 2, 3, 4]) for (const pop of [600, 6000, 60000, 900000]) {
    const s = { form: 'terrain', site: 'River', pop, tier: 3, facilities: [] }, ctx = { world: { ...base, tech } };
    const fits = townRiverWidth(s, ctx) >= navigableWidth(tech), port = siteNeeds(s, ctx, tech).some((n) => n.type === 'port');
    assert.equal(port, fits, `TL${tech}, ${pop} people, river ${townRiverWidth(s, ctx)} m`);
    fits ? wide++ : narrow++;
  }
  assert.ok(narrow > 0 && wide > 0);
});

test('towns stand where the land gives them something', async () => {
  const { W, P } = await worldOf(base), g = W.grid, { score } = siteAdvantage(W, P);
  let land = 0, n = 0;
  for (let c = 0; c < g.N; c++) if (W.habitability[c] > 0.06) { land += score[c]; n++; }
  const towns = W.aliveCities.reduce((s, c) => s + score[c.cell], 0) / W.aliveCities.length;
  assert.ok(towns > land / n + 0.2, `towns average ${towns.toFixed(2)}, habitable land ${(land / n).toFixed(2)}`);
  // and the largest towns hold the better sites
  const top = W.aliveCities.slice(0, 10).reduce((s, c) => s + score[c.cell], 0) / 10;
  assert.ok(top >= towns - 0.05, `the ten largest average ${top.toFixed(2)}, all towns ${towns.toFixed(2)}`);
});
