/** Mountain belts: recorded with a cause and an age, and raised accordingly. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf } from './helpers.js';
import { BELT, SIDE, beltProfile } from '../src/world/belt-profiles.js';
import { wearOf } from '../src/world/belts.js';

const area = (type, g) => { let s = 0; for (let d = -2000; d < 2000; d += 2) s += beltProfile(type, SIDE.UPPER, d, 300, 0, g); return s * 2; };

test('a worn range is lower and wider, not just shorter', () => {
  const peak = (g) => beltProfile(BELT.URAL, SIDE.UPPER, 0, 300, 0, g), side = (g) => beltProfile(BELT.URAL, SIDE.UPPER, 130, 300, 0, g);
  const worn = wearOf(600);
  assert.ok(peak(worn.g) < peak(0) * 0.95 && side(worn.g) / peak(worn.g) > side(0) / peak(0), 'the crest falls and the flanks spread');
  assert.ok(wearOf(0).height > wearOf(100).height && wearOf(100).height > wearOf(1000).height);
  assert.ok(wearOf(1500).height > 0.2, 'the oldest ranges still stand as hills');
  assert.ok(area(BELT.URAL, worn.g) > 0);
});

test('a world records where its mountains came from', async () => {
  const { W } = await worldOf(FIXTURES[0]);
  const present = W.belts.filter((b) => b.present), past = W.belts.filter((b) => !b.present);
  assert.ok(present.length && past.length, `${present.length} rising, ${past.length} old`);
  assert.ok(past.every((b) => b.quietMyr >= 40) && present.every((b) => b.quietMyr < 40));
  assert.ok(Math.max(...past.map((b) => b.quietMyr)) > 400, 'some are ancient');
  assert.ok(W.belts.every((b) => b.reach > 0 && b.relief > 0 && b.type > 0));
  let marked = 0;
  for (let c = 0; c < W.grid.N; c++) {
    if (W.beltOf[c] < 0) continue;
    marked++;
    assert.ok(W.beltOf[c] < W.belts.length && W.beltDist[c] >= 0);
  }
  assert.ok(marked > W.grid.N * 0.02, `${marked} cells shaped by a belt`);
});

test('ground by an old belt inland stands above the ground far from any belt', async () => {
  const { W } = await worldOf(FIXTURES[0]), g = W.grid;
  let near = 0, nn = 0, far = 0, nf = 0;
  for (let c = 0; c < g.N; c++) {
    if (W.elev[c] <= 0 || !W.crust[c]) continue;
    const i = W.beltOf[c];
    if (i >= 0 && !W.belts[i].present && W.beltDist[c] < 80) { near += W.elev[c]; nn++; } else if (i < 0) { far += W.elev[c]; nf++; }
  }
  assert.ok(nn > 20 && nf > 20, `${nn} cells by an old belt, ${nf} away from any`);
  assert.ok(near / nn > far / nf + 100, `old belts ${Math.round(near / nn)} m, elsewhere ${Math.round(far / nf)} m`);
});
