import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf } from './helpers.js';
import { HexRaster } from '../src/settlement/hexraster.js';
import { addressOf, formatAddress } from '../src/kernel/hexgrid.js';
import { surfaceOf } from '../src/surface/field.js';
import { townVector } from '../src/surface/siting.js';
import { generateSettlement } from '../src/settlement/generate.js';
import { generatePlan } from '../src/settlement/plan.js';
import { Rng } from '../src/kernel/rng.js';

function check(grid) {
  const r = new Rng('raster');
  for (let c = 0; c < grid.n; c += 53) {
    if (grid.inFrame(c)) assert.equal(grid.at(grid.x[c], grid.y[c]), c, 'a centre maps to its own hex');
    for (let k = 0; k < 6; k++) { const j = grid.nbr[c * 6 + k]; if (j >= 0) assert.equal(grid.nbr[j * 6 + ((k + 3) % 6)], c, 'neighbourhood is symmetric'); }
  }
  for (let t = 0; t < 2000; t++) {
    const x = r.next() * grid.width, y = r.next() * grid.height, c = grid.at(x, y);
    assert.ok(c >= 0, 'every point of the frame has a hex');
    assert.ok(Math.hypot(grid.x[c] - x, grid.y[c] - y) < grid.d * 0.85, 'and it is the one the point is in');
  }
}

test('invented ground gets a regular hex lattice with the wanted cell size', () => {
  const grid = HexRaster.flat(1500, 1000, 5);
  check(grid);
  assert.ok(Math.abs(grid.cs - 5) < 0.01 && Math.abs(grid.minD - grid.d) < 1e-6);
  assert.equal(grid.address(0), null);
  let n = 0;
  grid.within(750, 500, 50, () => { n++; });
  assert.ok(Math.abs(n - (Math.PI * 50 ** 2) / 25) / n < 0.1, `${n} hexes in a 50 m circle`);
});

test('a town on a planet is laid out on the planet\'s own hexes', async () => {
  const { W } = await worldOf(FIXTURES[0]), S = surfaceOf(W);
  for (const town of [W.aliveCities[0], W.aliveCities[3], W.aliveCities.at(-1)]) {
    const s = generateSettlement({ world: FIXTURES[0], planet: W, town, seed: 'hexes', overrides: { class: 'Town', population: 3000 } });
    const plan = generatePlan(s, { W, town, world: FIXTURES[0] }), grid = plan.grid, centre = townVector(W, town);
    check(grid);
    assert.equal(plan.water.length, grid.n);
    assert.equal(plan.street.length, grid.n);
    let n = 0, same = 0;
    for (let c = 0; c < grid.n; c += 211) {
      if (!grid.inFrame(c)) continue;
      const p = S.offset(centre, grid.x[c] - plan.width / 2, plan.height / 2 - grid.y[c]);
      n++;
      if (grid.label(c) === formatAddress(addressOf(grid.planet.level, p[0], p[1], p[2]))) same++;
    }
    assert.ok(n > 100 && same === n, `${same} of ${n} raster hexes are the planet's`);
  }
});
