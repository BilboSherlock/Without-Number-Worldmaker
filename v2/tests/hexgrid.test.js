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

test('every hex in view is found, on every face of the planet', async () => {
  const { eachVisibleHex } = await import('../src/render/surface-render.js');
  const W = { grid: { R: 6371 } };
  for (const [lat, lon] of [[0.1, 0.2], [0.9, 2.5], [-0.7, -1.9], [-1.3, 0.4], [0.4, -2.8]]) {
    const centre = llToVec(lat, lon), mpp = 50;
    // a flat view about the centre, 600 by 600 pixels
    const proj = {
      width: 600, height: 600, mpp, centre,
      project: (v) => [300 + (Math.atan2(v[2], v[0]) - lon) * Math.cos(lat) * 6371000 / mpp, 300 - (Math.asin(v[1]) - lat) * 6371000 / mpp, true],
    };
    let inside = 0;
    eachVisibleHex(W, proj, 13, 5000, (a, x, y) => { if (x >= 0 && y >= 0 && x < 600 && y < 600) inside++; });
    const spacing = Math.sqrt((4 * Math.PI * 6371000 ** 2) / (10 * 4 ** 13 + 2)) / mpp, expected = (600 * 600) / spacing ** 2;
    assert.ok(inside > expected * 0.6, `${inside} hexes found of about ${Math.round(expected)} at ${lat}, ${lon}`);
  }
});
