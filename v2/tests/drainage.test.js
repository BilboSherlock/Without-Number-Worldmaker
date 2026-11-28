/** The ground is grown from its drainage: no hollows, the same whatever asks, and rivers in the valleys, only falling. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf } from './helpers.js';
import { surfaceOf, WATER } from '../src/surface/field.js';
import { Drainage, Warp } from '../src/surface/drainage.js';
import { addressOf, canonical, neighboursOf, tangentFrame } from '../src/kernel/hexgrid.js';
import { townVector } from '../src/surface/siting.js';

const base = FIXTURES[0];

/** Dry land cells of the simulation well away from lakes, spread over the world. */
function places(W, n) {
  const g = W.grid, out = [];
  for (let c = 0; c < g.N && out.length < n; c += 37) {
    if (W.elev[c] > 80 && !(W.lake?.[c] >= 0) && g.neighbours(c).every((j) => W.elev[j] > 0 && !(W.lake?.[j] >= 0))) out.push(c);
  }
  return out;
}

test('every point of the grown ground has somewhere lower to send its water', async () => {
  const { W } = await worldOf(base), S = surfaceOf(W), D = S.drainage, g = W.grid;
  let checked = 0;
  for (const cell of places(W, 4)) {
    for (const level of [D.base + 2, D.base + 6, D.top]) {
      const at = addressOf(level, g.x[cell], g.y[cell], g.z[cell]);
      for (let di = -8; di <= 8; di += 2) for (let dj = -8; dj <= 8; dj += 2) {
        if (at.i + di < 1 || at.j + dj < 1 || at.i + di + at.j + dj >= 2 ** level) continue;
        const a = canonical(level, at.face, at.i + di, at.j + dj), point = D.point(level, a);
        if (point.z <= 0) continue;
        const lowest = Math.min(...neighboursOf(a).map((n) => D.point(level, n).z));
        assert.ok(lowest < point.z, `a hollow at level ${level}: ${point.z} among nothing lower than ${lowest}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 300, `${checked} points checked`);
});

test('the ground is the same whatever order it is asked in, and a finer level keeps the points of a coarser', async () => {
  const { W } = await worldOf(base), S = surfaceOf(W), a = new Drainage(W, S.relief), b = new Drainage(W, S.relief);
  const cell = places(W, 1)[0], p = [W.grid.x[cell], W.grid.y[cell], W.grid.z[cell]], frame = tangentFrame(p);
  const spots = Array.from({ length: 60 }, (_, k) => S.offset(p, Math.cos(k) * k * 90, Math.sin(k * 1.7) * k * 90, frame));
  const level = a.base + 7;
  const first = spots.map((q) => a.height(q, level)), second = spots.slice().reverse().map((q) => b.height(q, level)).reverse();
  assert.deepEqual(first, second);
  const coarse = addressOf(a.base + 3, ...p), fine = { face: coarse.face, i: coarse.i * 4, j: coarse.j * 4 };
  assert.equal(a.point(a.base + 5, fine).z, a.point(a.base + 3, coarse).z);
});

test('the bend that hides the lattice can be undone', async () => {
  const { W } = await worldOf(base), warp = new Warp(W), Rm = W.grid.R * 1000;
  for (let k = 0; k < 300; k++) {
    const a = k * 0.71, b = k * 0.13, p = [Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b)];
    const back = warp.from(warp.to(p, [0, 0, 0]));
    assert.ok(Math.hypot(back[0] - p[0], back[1] - p[1], back[2] - p[2]) * Rm < W.grid.spacing * 0.5, 'a point does not come back to itself'); // half a metre in a thousand of the simulation's spacing
  }
});

test('a river runs wet along its line and its water only falls', async () => {
  const { W } = await worldOf(base), S = surfaceOf(W), tmp = {};
  const hops = S.rivers.filter((s) => s.za - s.zb > 5 && s.za > 100 && s.cells.every((c) => !(W.lake?.[c] >= 0))).slice(0, 12);
  assert.ok(hops.length > 3);
  let wet = 0, asked = 0;
  for (const seg of hops) {
    const line = [];
    S.trace(seg, (S.spacingM / 64), (p) => line.push(p));
    let last = Infinity;
    for (const p of line.slice(1, -1)) {
      const s = S.natural(p, 8, tmp);
      asked++;
      if (s.water !== WATER.NONE) wet++; // past its mouth the line is in the sea
      if (s.water !== WATER.RIVER) continue;
      assert.ok(s.level <= last + 0.5, `the water rises from ${last} to ${s.level}`);
      last = s.level;
    }
  }
  assert.ok(wet / asked > 0.9, `${wet} of ${asked} points along rivers are in water`);
});

test('towns stand where their own cell ground is', async () => {
  const { W } = await worldOf(base), S = surfaceOf(W), g = W.grid;
  for (const town of W.aliveCities.slice(0, 20)) {
    const here = townVector(W, town), own = S.cellPoint(town.cell);
    assert.ok(Math.hypot(here[0] - own[0], here[1] - own[1], here[2] - own[2]) * g.R < g.spacing * 1.3, town.name);
  }
});
