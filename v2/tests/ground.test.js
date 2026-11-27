/** The ground as drawn: a worker, holding only the copy it is sent, paints it exactly as the page would; no steps beside water. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf } from './helpers.js';
import { surfaceOf } from '../src/surface/field.js';
import { centreOf } from '../src/surface/water.js';
import { HexSphereGrid, spacingKm, tangentFrame } from '../src/kernel/hexgrid.js';
import { paintRows } from '../src/render/ground-paint.js';
import { groundWorld } from '../src/render/ground-pool.js';
import { layerById, layerColors } from '../src/render/layers.js';

test('a worker paints the same ground as the page, near and far', async () => {
  const { W } = await worldOf(FIXTURES[0]), S = surfaceOf(W), g = W.grid;
  const copy = structuredClone(groundWorld(W));
  copy.grid = HexSphereGrid.restore(copy.grid);
  const base = layerColors(W, layerById('satellite'), -1);
  const river = S.rivers.reduce((a, r) => (r.order > a.order ? r : a));
  const centre = S.cellPoint(river.cells[0]);
  for (const mpp of [2, 60, 1500]) {
    const level = g.level + 4;
    const job = { view: { kind: 'local', width: 96, height: 64, centre, mpp, Rm: S.Rm }, step: 4, mx: 0, my: 0, w: 24, h: 16, res: mpp * 4, layerId: 'satellite', level, classed: mpp < 100, hexRad: spacingKm(level, g.R) / g.R, cell: mpp * 4, exag: 2 };
    const here = paintRows(S, job, base, 0, job.h), there = paintRows(surfaceOf(copy), job, base, 0, job.h);
    assert.deepEqual(there.px, here.px, `colours differ at ${mpp} m per pixel`);
    assert.deepEqual(there.z, here.z, `heights differ at ${mpp} m per pixel`);
    assert.deepEqual(there.water, here.water, `water differs at ${mpp} m per pixel`);
    // and band by band, in any order, it is the same picture
    const bottom = paintRows(surfaceOf(copy), job, base, 8, 16);
    assert.deepEqual(bottom.z, here.z.slice(8 * job.w), `a band painted alone differs at ${mpp} m per pixel`);
  }
});

test('a course shapes its valley without leaving steps in the ground', async () => {
  const { W } = await worldOf(FIXTURES[0]), S = surfaceOf(W), g = W.grid;
  const hops = [];
  for (let c = 0; c < g.N; c += 3) hops.push(...S.courses.from(c));
  // steep courses, where the water's height and the ground beside it differ most
  const steep = hops.filter((h) => h.fall > 0.02 && h.za > 100).slice(0, 40);
  assert.ok(steep.length >= 10, `${steep.length} steep courses`);
  const worst = { step: 0 };
  for (const h of steep) for (const t of [0.2, 0.5, 0.8]) {
    const foot = S.warp.from(centreOf(h, t, S.Rm), 450), frame = tangentFrame(foot);
    const along = [h.b[0] - h.a[0], h.b[1] - h.a[1], h.b[2] - h.a[2]];
    const e = along[0] * frame.east[0] + along[1] * frame.east[1] + along[2] * frame.east[2], n = along[0] * frame.north[0] + along[1] * frame.north[1] + along[2] * frame.north[2], l = Math.hypot(e, n);
    let before = null;
    for (let m = -600; m <= 600; m += 4) {
      const p = S.offset(foot, (-n / l) * m, (e / l) * m, frame), s = S.natural(p, 8, {});
      // what the course has done to the ground there
      const change = s.water ? null : s.z - S.ground(p, 8);
      if (change !== null && before !== null && Math.abs(change - before) > worst.step) Object.assign(worst, { step: Math.abs(change - before), m, t, fall: h.fall });
      before = change;
    }
  }
  assert.ok(worst.step < 12, `a step of ${worst.step.toFixed(1)} m in 4 m, ${worst.m} m from a course falling ${worst.fall?.toFixed(3)}`);
});
