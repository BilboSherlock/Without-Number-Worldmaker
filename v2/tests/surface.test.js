import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf } from './helpers.js';
import { surfaceOf, WATER } from '../src/surface/field.js';
import { Cover, COMPAT } from '../src/surface/cover.js';
import { townVector } from '../src/surface/siting.js';
import { generateSettlement } from '../src/settlement/generate.js';
import { generatePlan } from '../src/settlement/plan.js';
import { addressOf, latticeVec, neighboursOf, levelForKm, tangentFrame } from '../src/kernel/hexgrid.js';
import { solve } from '../src/surface/wfc.js';

const base = FIXTURES[0];

test('the solver honours adjacency and keeps fixed nodes', () => {
  // a chain 0–1–2–3 where only classes one step apart may touch, with the ends pinned to 0 and 3
  const compat = Int32Array.from([0b0011, 0b0111, 0b1110, 0b1100]), fixed = Uint8Array.from([1, 0, 0, 1]);
  const domain = Int32Array.from([1, 0b1111, 0b1111, 0b1000]), fallback = Uint8Array.from([0, 0, 0, 3]);
  for (let run = 0; run < 50; run++) {
    const r = solve({ count: 4, nbr: [[1], [0, 2], [1, 3], [2]], domain: domain.slice(), compat, fixed, fallback, weight: () => 1, random: (a, s) => ((run * 97 + a * 31 + s * 7) % 101) / 101 });
    assert.equal(r.relaxed, 0);
    for (let i = 1; i < 4; i++) assert.ok(compat[r.value[i - 1]] & (1 << r.value[i]), `${[...r.value]}`);
    assert.equal(r.value[0], 0); assert.equal(r.value[3], 3);
  }
});

test('rivers only fall, towns stand on dry ground in or beside their hex, and coastal towns reach the sea', async () => {
  const { W } = await worldOf(base), S = surfaceOf(W), g = W.grid;
  for (const seg of S.rivers) assert.ok(seg.zb <= seg.za + 1e-6, 'a river runs uphill');
  let coastal = 0, onShore = 0;
  for (const town of W.aliveCities) {
    const p = townVector(W, town), s = S.sample(p, 8);
    assert.equal(s.water, WATER.NONE, `${town.name} stands in water`);
    assert.ok(Math.acos(Math.min(1, p[0] * g.x[town.cell] + p[1] * g.y[town.cell] + p[2] * g.z[town.cell])) * g.R < g.spacing * 1.3, `${town.name} strayed from its hex`);
    if (!town.coastal) continue;
    coastal++;
    const frame = tangentFrame(p);
    search: for (let r = 250; r <= 1500; r += 125) for (let a = 0; a < 6.28; a += 0.2) if (S.sample(S.offset(p, Math.cos(a) * r, Math.sin(a) * r, frame), 8).water === WATER.SEA) { onShore++; break search; }
  }
  assert.ok(coastal > 0 && onShore / coastal > 0.8, `${onShore} of ${coastal} coastal towns are on the shore`);
});

test('land cover is the same whatever order it is asked for, and neighbours obey the constraints', async () => {
  const { W } = await worldOf(base), a = new Cover(W), b = new Cover(W);
  let checked = 0, broken = 0;
  for (const town of W.aliveCities.slice(0, 4)) {
    for (const km of [4, 0.25, 0.015]) {
      const level = levelForKm(km, W.grid.R), p = townVector(W, town), centre = addressOf(level, p[0], p[1], p[2]);
      const hexes = [];
      for (let di = -18; di <= 18; di += 1) for (let dj = -18; dj <= 18; dj += 3) if (centre.i + di > 0 && centre.j + dj > 0 && centre.i + di + centre.j + dj < 2 ** level) hexes.push({ level, face: centre.face, i: centre.i + di, j: centre.j + dj });
      const first = hexes.map((h) => a.classOfHex(h.level, h.face, h.i, h.j));
      const second = hexes.slice().reverse().map((h) => b.classOfHex(h.level, h.face, h.i, h.j)).reverse();
      assert.deepEqual(first, second, `level ${level}: the viewing order changed the ground`);
      for (const [k, h] of hexes.entries()) {
        for (const n of neighboursOf(h)) {
          checked++;
          if (!(COMPAT[first[k]] & (1 << a.classOfHex(n.level, n.face, n.i, n.j)))) broken++;
        }
      }
      const v = latticeVec(level, centre.face, centre.i, centre.j);
      assert.equal(a.classAt(level, v), a.classOfHex(level, centre.face, centre.i, centre.j));
    }
  }
  assert.ok(checked > 5000 && broken / checked < 0.01, `${broken} of ${checked} neighbouring pairs break a constraint`);
});

test('a town plan stands on the planet\'s own ground, metre for metre', async () => {
  const { W } = await worldOf(base), S = surfaceOf(W), town = W.aliveCities.find((c) => c.coastal);
  const s = generateSettlement({ world: base, planet: W, town, seed: 'ground', overrides: { class: 'Town', population: 3000 } });
  const plan = generatePlan(s, { W, town, world: base }), centre = townVector(W, town), frame = tangentFrame(centre);
  let n = 0, agree = 0;
  for (let i = 0; i < plan.grid.n; i += 97) {
    if (plan.reserved[i] || !plan.grid.inFrame(i)) continue; // harbours dredge and reclaim
    const p = S.offset(centre, plan.grid.x[i] - plan.width / 2, plan.height / 2 - plan.grid.y[i], frame);
    n++;
    if (!!S.sample(p, Math.max(2, plan.cs / 2)).water === !!plan.water[i]) agree++;
  }
  assert.ok(agree / n > 0.995, `water agrees at ${agree} of ${n} points`);
});

test('objects never stand in water or crowd one another', async () => {
  const { W } = await worldOf(base), cover = new Cover(W), S = cover.surface, level = cover.objectLevel;
  const placed = [];
  for (const town of W.aliveCities.slice(0, 12)) {
    const p = S.offset(townVector(W, town), 900, 900), centre = addressOf(level, p[0], p[1], p[2]);
    for (let di = -9; di <= 9; di++) for (let dj = -9; dj <= 9; dj++) {
      const a = { level, face: centre.face, i: centre.i + di, j: centre.j + dj };
      if (a.i < 1 || a.j < 1 || a.i + a.j >= 2 ** level) continue;
      const o = cover.objectIn(level, a, neighboursOf(a));
      if (o) placed.push(o);
    }
    if (placed.length > 200) break;
  }
  assert.ok(placed.length > 20, `${placed.length} objects`);
  for (const [i, a] of placed.entries()) {
    assert.equal(S.sample(a.p, 4).water, WATER.NONE);
    for (const b of placed.slice(i + 1)) assert.ok(Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]) * S.Rm >= (a.radius + b.radius) * 0.74, 'two objects crowd');
  }
});
