import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HexSphereGrid, addressOf, addressVec, neighboursOf, parentOf, childrenOf, cornersOf, formatAddress, parseAddress, llToVec } from '../src/kernel/hexgrid.js';
import { Rng } from '../src/kernel/rng.js';

const g = new HexSphereGrid(4, 6371);
const same = (a, b) => a.face === b.face && a.i === b.i && a.j === b.j && a.level === b.level;

test('the grid is a closed sphere of hexagons and twelve pentagons', () => {
  assert.equal(g.N, 10 * 4 ** 4 + 2);
  let five = 0;
  for (let c = 0; c < g.N; c++) {
    const ring = g.neighbours(c);
    if (ring.length === 5) five++; else assert.equal(ring.length, 6);
    for (const j of ring) assert.ok(g.neighbours(j).includes(c), 'neighbourhood is symmetric');
  }
  assert.equal(five, 12);
  assert.ok(Math.abs(g.totalArea / (4 * Math.PI * 6371 ** 2) - 1) < 1e-5, `area ${g.totalArea}`);
  let min = Infinity, max = 0;
  for (let c = 0; c < g.N; c++) if (g.neighbours(c).length === 6) { min = Math.min(min, g.area[c]); max = Math.max(max, g.area[c]); }
  assert.ok(max / min < 2.1, `hexagon areas vary by ${max / min}`);
});

test('every cell centre maps back to its own cell and address', () => {
  for (let c = 0; c < g.N; c += 7) {
    assert.equal(g.cellAt(g.x[c], g.y[c], g.z[c]), c);
    const a = g.addressOfCell(c), v = addressVec(a);
    assert.ok(same(addressOf(4, v[0], v[1], v[2]), a));
    assert.ok(same(parseAddress(formatAddress(a)), a));
    assert.deepEqual(neighboursOf(a).map((b) => g.cellOfAddress(b)).sort((x, y) => x - y), g.neighbours(c).sort((x, y) => x - y));
  }
});

test('addresses nest across levels, down to about a metre', () => {
  const r = new Rng('hex');
  for (let k = 0; k < 300; k++) {
    const level = r.int(1, 22), v = r.unitVec(), a = addressOf(level, v[0], v[1], v[2]);
    const centre = addressVec(a);
    assert.ok(same(addressOf(level, centre[0], centre[1], centre[2]), a), formatAddress(a));
    assert.ok(childrenOf(parentOf(a)).some((c) => same(c, a)), 'a cell is among its parent\'s children');
    // a centre persists at every finer level
    const fine = addressOf(level + 1, centre[0], centre[1], centre[2]);
    assert.ok(same(parentOf(fine), a));
    assert.ok([5, 6].includes(cornersOf(a).length));
  }
});

test('the interpolation stencil is exact at centres and its weights sum to one', () => {
  const r = new Rng('stencil'), field = Float32Array.from({ length: g.N }, (_, c) => g.y[c]);
  for (let k = 0; k < 500; k++) {
    const v = r.unitVec(), s = g.stencil(v[0], v[1], v[2]);
    assert.ok(Math.abs(s.w[0] + s.w[1] + s.w[2] - 1) < 1e-9 && s.w.every((w) => w >= -1e-9) && s.c.every((c) => c >= 0));
  }
  assert.ok(Math.abs(g.sample(field, 0.7, -2.1) - llToVec(0.7, -2.1)[1]) < 0.01);
});
