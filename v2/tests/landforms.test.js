/** The planet's older past, rock hardness, and climate carried from a coarser grid. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf } from './helpers.js';
import { HexSphereGrid } from '../src/kernel/hexgrid.js';
import { paramsFromWorld, applyWorldRules } from '../src/world/params.js';
import { generateWorld } from '../src/world/pipeline.js';
import { runClimateFor } from '../src/world/climate-coarse.js';
import { lapseRate } from '../src/world/climate.js';
import { runErosion } from '../src/world/erosion.js';

test('a world records the works of its past, and its rocks differ in hardness', async () => {
  const { W } = await worldOf(FIXTURES[0]);
  assert.ok(Array.isArray(W.landforms));
  let lo = 1, hi = 0;
  for (const h of W.hard) { assert.ok(h >= 0 && h <= 1); lo = Math.min(lo, h); hi = Math.max(hi, h); }
  assert.ok(hi - lo > 0.4, `hardness runs from ${lo} to ${hi}`);
});

test('freak geology raises table mountains and spires', async () => {
  const P = paramsFromWorld({ ...FIXTURES[0], seed: 'fx-freak', tags: ['Freak Geology'] });
  P.res = 6;
  const W = await generateWorld(P, () => {});
  const kinds = new Set(W.landforms.map((f) => f.kind));
  assert.ok(kinds.has('table mountain') && kinds.has('spire'), [...kinds].join());
});

test('water cuts soft rock faster than hard', () => {
  const g = new HexSphereGrid(4, 6371);
  const cut = (hardness) => {
    const elev = Float32Array.from({ length: g.N }, (_, c) => (g.y[c] > -0.2 ? 200 + 3000 * Math.max(0, g.y[c]) : -500));
    const before = elev.slice(), W = { grid: g, elev, hard: new Float32Array(g.N).fill(hardness) };
    runErosion(W, { erosionIters: 4, erosionStrength: 1, hasOceans: true, glacial: false });
    let lost = 0;
    for (let c = 0; c < g.N; c++) if (before[c] > 0) lost += Math.max(0, before[c] - elev[c]);
    return lost;
  };
  assert.ok(cut(0) > cut(1) * 1.2, `soft ${cut(0).toFixed(0)}, hard ${cut(1).toFixed(0)}`);
});

test('climate carried from a coarser grid still cools the heights the coarse grid cannot see', () => {
  const g = new HexSphereGrid(7, 6371);
  const P = applyWorldRules(paramsFromWorld(FIXTURES[0]));
  const flat = Float32Array.from({ length: g.N }, (_, c) => (g.x[c] > 0 ? 100 : -3000));
  const peak = g.cellOf(0.3, 0.1), spiked = flat.slice();
  spiked[peak] = 4100; // one cell, far smaller than a climate cell
  const A = { grid: g, elev: flat }, B = { grid: g, elev: spiked };
  runClimateFor(A, P, { quick: true });
  runClimateFor(B, P, { quick: true });
  const cooled = A.tempAnn[peak] - B.tempAnn[peak], expected = lapseRate(P) * 4;
  assert.ok(Math.abs(cooled - expected) < expected * 0.35, `cooled ${cooled.toFixed(1)}, lapse says ${expected.toFixed(1)}`);
});
