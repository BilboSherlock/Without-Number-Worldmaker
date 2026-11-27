/**
 * Judge the ground close up: `node tests/tools/patches.mjs <folder> [params.json]`. Squares of country about 19 km across
 * are sampled from the surface at 60 m, each written as a shaded picture, and measured: how much of it would stand in water
 * if rain filled every hollow. Not part of `npm test`.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import { join } from 'node:path';
import { FIXTURES } from '../helpers.js';
import { generateWorld } from '../../src/world/pipeline.js';
import { paramsFromWorld } from '../../src/world/params.js';
import { surfaceOf } from '../../src/surface/field.js';
import { tangentFrame } from '../../src/kernel/hexgrid.js';

const N = 320, STEP = 60, SCALE = 2;

function png(rgb, width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), head = Buffer.alloc(4), tail = Buffer.alloc(4);
    head.writeUInt32BE(data.length); tail.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([head, body, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) rgb.copy(rows, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** Sample a square round p: heights and water. */
export function patch(S, p, n = N, step = STEP) {
  const frame = tangentFrame(p), z = new Float64Array(n * n), water = new Uint8Array(n * n), tmp = {};
  const t = performance.now();
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const s = S.natural(S.offset(p, (x - n / 2) * step, (n / 2 - y) * step, frame), step / 2, tmp);
      z[y * n + x] = s.water ? s.level : s.z;
      water[y * n + x] = s.water;
    }
  }
  return { n, step, z, water, ms: performance.now() - t };
}

/**
 * How much of a square would stand in water: its hollows are filled until every point can spill off the square or into
 * water, and the land under more than a metre of that is counted, with how deep it lies on average. Real country holds
 * little: a metre or two here and there.
 */
export function ponding({ n, z, water }) {
  const fill = new Float64Array(n * n).fill(Infinity), done = new Uint8Array(n * n), heap = [];
  const push = (k, i) => { heap.push([k, i]); let c = heap.length - 1; while (c) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; } };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let c = 0; ;) { let m = c; for (const k of [2 * c + 1, 2 * c + 2]) if (k < heap.length && heap[k][0] < heap[m][0]) m = k; if (m === c) break; [heap[m], heap[c]] = [heap[c], heap[m]]; c = m; }
    }
    return top;
  };
  for (let i = 0; i < n * n; i++) {
    const x = i % n, y = (i / n) | 0;
    if (water[i] || x === 0 || y === 0 || x === n - 1 || y === n - 1) { fill[i] = z[i]; done[i] = 1; push(z[i], i); }
  }
  while (heap.length) {
    const [level, i] = pop(), x = i % n, y = (i / n) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const a = x + dx, b = y + dy, j = b * n + a;
      if (a < 0 || b < 0 || a >= n || b >= n || done[j]) continue;
      done[j] = 1; fill[j] = Math.max(z[j], level); push(fill[j], j);
    }
  }
  let land = 0, under = 0, depth = 0;
  for (let i = 0; i < n * n; i++) {
    if (water[i]) continue;
    land++;
    if (fill[i] - z[i] > 1) { under++; depth += fill[i] - z[i]; }
  }
  return { share: land ? under / land : 0, depth: under ? depth / under : 0 };
}

export function picture({ n, z, water }, step) {
  const rgb = Buffer.alloc(n * SCALE * n * SCALE * 3);
  let low = Infinity, high = -Infinity;
  for (let i = 0; i < n * n; i++) { low = Math.min(low, z[i]); high = Math.max(high, z[i]); }
  for (let y = 0; y < n * SCALE; y++) {
    for (let x = 0; x < n * SCALE; x++) {
      const cx = Math.floor(x / SCALE), cy = Math.floor(y / SCALE), i = cy * n + cx;
      const gx = (z[cy * n + Math.min(n - 1, cx + 1)] - z[cy * n + Math.max(0, cx - 1)]) / (2 * step), gy = (z[Math.min(n - 1, cy + 1) * n + cx] - z[Math.max(0, cy - 1) * n + cx]) / (2 * step);
      const t = (z[i] - low) / Math.max(1, high - low), shade = Math.max(0.35, Math.min(1.5, 1 + (gx + gy) * 2.2));
      const colour = water[i] ? [60, 120, 185] : [110 + 110 * t, 140 + 70 * t, 90 + 100 * t].map((c) => c * shade);
      colour.forEach((c, k) => { rgb[(y * n * SCALE + x) * 3 + k] = Math.max(0, Math.min(255, c)); });
    }
  }
  return { file: png(rgb, n * SCALE, n * SCALE), relief: high - low };
}

/** Squares of country from gentle to mountainous, the same ones every run. */
export function sites(W) {
  const S = surfaceOf(W), g = W.grid;
  const land = [];
  for (let c = 0; c < g.N; c++) if (W.elev[c] > 60 && !(W.lake?.[c] >= 0) && !W.ice?.[c]) land.push(c);
  land.sort((a, b) => S.relief[a] - S.relief[b] || a - b);
  const at = (share) => land[Math.floor((land.length - 1) * share)];
  const river = land.filter((c) => W.riverOrder[c] > 0);
  return [['gentle', at(0.25)], ['rolling', at(0.6)], ['hills', at(0.85)], ['mountains', at(0.98)], ['river', river[Math.floor(river.length / 2)] ?? at(0.5)]]
    .map(([name, c]) => ({ name, cell: c, p: [g.x[c], g.y[c], g.z[c]] }));
}

if (process.argv[1]?.endsWith('patches.mjs')) {
  const [folder = 'patches', file] = process.argv.slice(2);
  mkdirSync(folder, { recursive: true });
  const P = file ? JSON.parse(readFileSync(file)) : paramsFromWorld(FIXTURES[0]);
  const W = await generateWorld(structuredClone(P), () => {});
  const S = surfaceOf(W), rows = {};
  for (const site of sites(W)) {
    const grid = patch(S, site.p), { share, depth } = ponding(grid), drawn = picture(grid, grid.step);
    writeFileSync(join(folder, `${site.name}.png`), drawn.file);
    rows[site.name] = { 'ponded %': +(share * 100).toFixed(1), 'pond depth m': +depth.toFixed(1), 'relief m': Math.round(drawn.relief), 'µs per point': +((grid.ms * 1000) / (grid.n * grid.n)).toFixed(1) };
  }
  console.table(rows);
}
