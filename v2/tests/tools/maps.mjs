/**
 * Draw worlds as pictures to judge terrain by eye: `node tests/tools/maps.mjs <folder> [params.json ...]`. Each world is
 * written as an equirectangular PNG, coloured by height and shaded from the north-west. Without parameter files it draws
 * two of the test worlds. Not part of `npm test`.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import { join, basename } from 'node:path';
import { FIXTURES } from '../helpers.js';
import { generateWorld } from '../../src/world/pipeline.js';
import { paramsFromWorld } from '../../src/world/params.js';
import { llToVec } from '../../src/kernel/hexgrid.js';

const WIDTH = 1440, HEIGHT = 720;
const STOPS = [[-6000, 11, 36, 71], [-1500, 30, 84, 140], [-1, 120, 180, 205], [0, 120, 158, 96], [300, 150, 176, 106], [900, 196, 184, 122], [1800, 168, 132, 92], [3200, 130, 112, 100], [4800, 238, 238, 238]];

function colour(h) {
  let i = 1;
  while (i < STOPS.length - 1 && h > STOPS[i][0]) i++;
  const a = STOPS[i - 1], b = STOPS[i], t = Math.min(1, Math.max(0, (h - a[0]) / (b[0] - a[0])));
  return [1, 2, 3].map((k) => a[k] + (b[k] - a[k]) * t);
}

function png(rgb) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), head = Buffer.alloc(4), tail = Buffer.alloc(4);
    head.writeUInt32BE(data.length); tail.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([head, body, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0); header.writeUInt32BE(HEIGHT, 4); header[8] = 8; header[9] = 2;
  const rows = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT);
  for (let y = 0; y < HEIGHT; y++) rgb.copy(rows, y * (WIDTH * 3 + 1) + 1, y * WIDTH * 3, (y + 1) * WIDTH * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** The world's own heights, interpolated between its cells: what the simulation holds, with no added detail. */
function draw(W) {
  const g = W.grid, height = new Float32Array(WIDTH * HEIGHT), st = { c: [0, 0, 0], w: [0, 0, 0] };
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const v = llToVec((0.5 - (y + 0.5) / HEIGHT) * Math.PI, ((x + 0.5) / WIDTH - 0.5) * 2 * Math.PI);
      g.stencil(v[0], v[1], v[2], st);
      height[y * WIDTH + x] = W.elev[st.c[0]] * st.w[0] + W.elev[st.c[1]] * st.w[1] + W.elev[st.c[2]] * st.w[2];
    }
  }
  const rgb = Buffer.alloc(WIDTH * HEIGHT * 3);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = y * WIDTH + x, h = height[i];
      const dx = height[y * WIDTH + ((x + 1) % WIDTH)] - height[y * WIDTH + ((x + WIDTH - 1) % WIDTH)];
      const dy = height[Math.min(HEIGHT - 1, y + 1) * WIDTH + x] - height[Math.max(0, y - 1) * WIDTH + x];
      const shade = Math.min(1.35, Math.max(0.6, 1 + (dx + dy) * (h > 0 ? 0.00045 : 0.00008)));
      colour(h).forEach((c, k) => { rgb[i * 3 + k] = Math.min(255, c * shade); });
    }
  }
  return png(rgb);
}

const [out = 'maps', ...files] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const worlds = files.length
  ? files.map((f) => [basename(f, '.json'), JSON.parse(readFileSync(f))])
  : [FIXTURES[0], FIXTURES[3]].map((f) => [f.name, paramsFromWorld(f)]);
for (const [name, P] of worlds) {
  const W = await generateWorld(structuredClone(P), () => {});
  writeFileSync(join(out, `${name}.png`), draw(W));
  console.log(`${name}: ${W.grid.N} cells, ${(W.timings.total / 1000).toFixed(1)} s`);
}
