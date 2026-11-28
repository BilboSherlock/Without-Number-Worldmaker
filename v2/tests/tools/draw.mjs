/**
 * Draw town plans to PNG, so streets, plots, buildings and ways can be judged by eye without opening the app.
 *
 *   npm run draw -- <world> [town ...] [--vault [path]] [--span metres] [--px pixels] [--out folder] [--city]
 *
 * A town is a name, "planetfall", "starport" or "largest"; with none, the world's telling towns are drawn. `--city` draws a
 * great city's quarters about its centre as well. Each picture's path is printed with what the doctor finds wrong.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES, paramsOf } from '../helpers.js';
import { worldFor } from './worlds.mjs';
import { vaultWorlds } from './vault.mjs';
import { tellingTowns, planFaults } from './doctor.mjs';
import { png } from './png.mjs';
import { ROOT } from './modules.mjs';
import { generateSettlement } from '../../src/settlement/generate.js';
import { generatePlan } from '../../src/settlement/plan.js';
import { corners } from '../../src/settlement/buildings.js';
import { quartersIn, planQuarter } from '../../src/settlement/quarters.js';

const USE = { Residential: [201, 165, 106], Commercial: [224, 121, 74], Industrial: [138, 143, 153], Civic: [106, 165, 217], Religious: [197, 138, 224], Military: [217, 83, 79], Transport: [79, 179, 160], Utility: [152, 160, 168], Mixed: [214, 180, 122], Workshop: [185, 138, 90], Warehouse: [165, 138, 106] };

/** A plan (and any further parts of its city, in the same frame) as pixels. */
export function drawPlan(plan, { span, px = 1400, centre, parts = [] } = {}) {
  const wide = span ?? Math.min(plan.width, Math.max(240, plan.R * 2.6));
  const k = px / wide, rgb = Buffer.alloc(px * px * 3);
  const c = centre ?? [plan.core.x, plan.core.y], x0 = c[0] - wide / 2, y0 = c[1] - wide / 2;
  const set = (x, y, col, a = 1) => { if (x < 0 || y < 0 || x >= px || y >= px) return; const o = (y * px + x) * 3; for (let i = 0; i < 3; i++) rgb[o + i] = rgb[o + i] * (1 - a) + col[i] * a; };
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const at = plan.grid.at(x0 + x / k, y0 + y / k);
      set(x, y, at < 0 ? [150, 160, 118] : plan.water[at] ? [84, 132, 180] : plan.marsh[at] ? [110, 140, 110] : plan.parcels?.parcel[at] >= 0 ? [178, 170, 96] : [160, 172, 126]);
    }
  }
  let ox = 0, oy = 0; // where the plan being drawn lies in the first one's frame
  const P = ([x, y]) => [(x + ox - x0) * k, (y + oy - y0) * k];
  const fill = (poly, col, a = 1) => {
    const pts = poly.map(P), ys = pts.map((p) => p[1]);
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(px - 1, Math.ceil(Math.max(...ys))); y++) {
      const xs = [];
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i], [xj, yj] = pts[j];
        if (yi > y + 0.5 !== yj > y + 0.5) xs.push(xi + ((y + 0.5 - yi) * (xj - xi)) / (yj - yi));
      }
      xs.sort((p, q) => p - q);
      for (let n = 0; n + 1 < xs.length; n += 2) for (let x = Math.max(0, Math.round(xs[n])); x < Math.min(px, Math.round(xs[n + 1])); x++) set(x, y, col, a);
    }
  };
  const line = (a, b, col, width, alpha = 1) => {
    const w = Math.max(width, 1 / k), dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = (-dy / l) * w / 2, ny = (dx / l) * w / 2;
    fill([[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]], col, alpha);
  };
  const way = (st) => {
    for (let i = 1; i < st.pts.length; i++) {
      line(st.pts[i - 1], st.pts[i], st.rail ? [96, 84, 76] : st.cls >= 3 ? [232, 217, 176] : [206, 198, 176], st.width);
      if (st.rail) line(st.pts[i - 1], st.pts[i], [235, 235, 235], st.width * 0.2);
    }
  };
  const draw = (p) => {
    for (const s of p.sites ?? []) if (s.poly) fill(s.poly, [128, 132, 136]);
    for (const st of p.streets) if (!st.rail) way(st);
    for (const s of p.sites ?? []) for (const l of s.lines ?? []) if (l.kind === 'track') for (let i = 1; i < l.pts.length; i++) line(l.pts[i - 1], l.pts[i], [70, 60, 52], l.width);
    if (k > 0.8) for (const l of p.lots ?? []) for (let i = 0; i < l.poly.length; i++) line(l.poly[i], l.poly[(i + 1) % l.poly.length], [90, 90, 70], 1 / k, 0.7);
    for (const b of p.buildings) {
      for (const q of b.parts ?? [b]) {
        const poly = q.round ? Array.from({ length: 20 }, (_, i) => { const t = (i / 20) * Math.PI * 2, u = (Math.cos(t) * q.w) / 2, v = (Math.sin(t) * q.h) / 2; return [q.x + u * Math.cos(q.a) - v * Math.sin(q.a), q.y + u * Math.sin(q.a) + v * Math.cos(q.a)]; }) : corners(q);
        fill(poly, (USE[b.use] ?? [190, 190, 190]).map((v) => v * 0.82));
        if (k > 0.8) for (let i = 0; i < poly.length; i++) line(poly[i], poly[(i + 1) % poly.length], [50, 35, 25], 1 / k, 0.9);
      }
    }
    for (const st of p.streets) if (st.rail) way(st);
  };
  for (const part of parts) { [ox, oy] = part.offset; draw(part.plan); }
  [ox, oy] = [0, 0];
  draw(plan);
  // the middle of town, and a scale bar of a round length
  const bar = 10 ** Math.floor(Math.log10(wide / 3));
  line([plan.core.x - 6 / k, plan.core.y], [plan.core.x + 6 / k, plan.core.y], [220, 40, 40], 2 / k);
  line([plan.core.x, plan.core.y - 6 / k], [plan.core.x, plan.core.y + 6 / k], [220, 40, 40], 2 / k);
  line([x0 + 16 / k, y0 + (px - 18) / k], [x0 + 16 / k + bar, y0 + (px - 18) / k], [0, 0, 0], 5 / k);
  return { image: png(rgb, px, px), span: wide, bar };
}

const args = process.argv.slice(2);
const take = (flag) => { const i = args.indexOf(flag); if (i < 0) return undefined; const next = args[i + 1]; const has = next && !next.startsWith('--'); args.splice(i, has ? 2 : 1); return has ? next : ''; };
const city = take('--city') !== undefined, vault = take('--vault'), span = Number(take('--span') || 0) || undefined, px = Number(take('--px') || 1400), out = take('--out') || join(ROOT, 'tests/.cache/draw');
const [worldName, ...names] = args;
const worlds = vault === undefined ? FIXTURES.map((f) => ({ name: f.name, P: paramsOf(f) })) : vaultWorlds(vault);
const world = worlds.find((w) => w.name.toLowerCase() === String(worldName).toLowerCase());
if (!world) { console.log(`which world? ${worlds.map((w) => w.name).join(', ')}`); process.exit(1); }
const W = await worldFor(world.P);
const named = (name) => (name === 'planetfall' ? W.cities[0] : name === 'starport' ? W.cities[W.starport] : name === 'largest' ? [...W.aliveCities].sort((a, b) => b.total - a.total)[0]
  : W.aliveCities.find((c) => c.name.toLowerCase() === name.toLowerCase()));
const towns = names.length ? names.map((n) => named(n) ?? (console.log(`no town "${n}"`), null)).filter(Boolean) : tellingTowns(W).map(([id]) => W.cities[id]);
mkdirSync(out, { recursive: true });
for (const town of towns) {
  const S = generateSettlement({ world: world.P, planet: W, town, seed: `${world.P.seed}:${town.name}`, overrides: {} });
  const began = performance.now(), plan = generatePlan(S, { W, town, world: world.P }), ms = performance.now() - began;
  const ctx = { W, town, world: world.P }, wide = span ?? (city && plan.cropped ? 5600 : undefined), parts = [];
  if (city && plan.cropped) {
    const half = wide / 2, from = performance.now();
    for (const [a, b] of quartersIn(plan, plan.core.x - half, plan.core.y - half, plan.core.x + half, plan.core.y + half)) {
      const q = planQuarter(S, ctx, plan, a, b);
      parts.push(q);
      for (const fault of planFaults(W, { id: -1 }, q.S, { ...q.plan, footprint: null })) console.log(`  quarter ${a},${b} fault: ${fault}`);
    }
    console.log(`  ${parts.length} quarters in ${Math.round(performance.now() - from)} ms`);
  }
  const { image, span: shown, bar } = drawPlan(plan, { span: wide, px, parts });
  const file = join(out, `${world.name}-${town.name.replaceAll(' ', '_')}.png`);
  writeFileSync(file, image);
  const faults = planFaults(W, town, S, plan);

  console.log(`${town.name}: ${town.pop.toLocaleString('en')} people, ${plan.buildings.length} buildings, ${Math.round(ms)} ms; ${Math.round(shown)} m across (bar ${bar} m)\n  ${file}${faults.map((f) => `\n  fault: ${f}`).join('')}`);
}
