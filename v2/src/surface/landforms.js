/**
 * Landforms that stand on top of the drained ground, each from the world's own records: volcanoes where the rock says
 * there is volcanism, dune fields in sand deserts, lined up with the wind. (The shapes water makes are water.js; the
 * great ones, belts, plateaus and basins, are raised in the simulation itself.)
 */
import { clamp, smoothstep } from '../kernel/math.js';
import { BIOME } from '../data/earth.js';
import { hashInt, unit } from '../network/geometry.js';
import { tangentFrame } from '../kernel/hexgrid.js';

/** Volcanism above this, at a local peak of it, makes a volcano. */
const VOLCANIC = 0.55;

/**
 * The volcanoes of a world: a cone with a crater at each local height of volcanism on land, no two close together. Each
 * stands on a divide, half way to a neighbouring cell its water does not run to or from, so that no course crosses it.
 * @param {(q: number[]) => number[]} fromLattice the point of the planet that falls on a point of the lattice
 * @returns {{cell:number, at:number[], radius:number, height:number, crater:number}[]} metres
 */
export function volcanoes(W, fromLattice) {
  const g = W.grid, out = [];
  if (!W.volc) return out;
  const peaks = [];
  for (let c = 0; c < g.N; c++) {
    const v = W.volc[c];
    if (v < VOLCANIC || (W.params.hasOceans && W.elev[c] <= 0) || (W.lake?.[c] >= 0 && W.lakeDepth[c] > 0)) continue;
    if (g.neighbours(c).every((j) => W.volc[j] < v || (W.volc[j] === v && j > c))) peaks.push(c);
  }
  peaks.sort((a, b) => W.volc[b] - W.volc[a] || a - b);
  for (const c of peaks) {
    if (out.length >= 300) break;
    if (out.some((o) => g.gc(o.cell, c) < 60)) continue;
    const u = unit(hashInt(c, 0x7a1)), u2 = unit(hashInt(c, 0x7a2));
    const height = (350 + 1900 * clamp((W.volc[c] - VOLCANIC) / (1 - VOLCANIC), 0, 1)) * (0.6 + 0.8 * u);
    const dry = g.neighbours(c).filter((j) => W.flowTo?.[c] !== j && W.flowTo?.[j] !== c && (!W.params.hasOceans || W.elev[j] > 0));
    if (!dry.length) continue;
    const j = dry[hashInt(c, 0x7a3) % dry.length], x = g.x[c] + g.x[j], y = g.y[c] + g.y[j], z = g.z[c] + g.z[j], l = Math.hypot(x, y, z);
    // no wider than leaves the courses of both cells clear of it
    const radius = Math.min(height * (3.2 + 2.2 * u2), g.spacing * 230);
    out.push({ cell: c, at: fromLattice([x / l, y / l, z / l]), radius, height: Math.min(height, radius / 2.6), crater: Math.min(height, radius / 2.6) * (0.22 + 0.2 * u) });
  }
  return out;
}

/**
 * The ground of a volcano at a point `d` metres from its centre, given the ground without it: a cone steepening upward,
 * furrowed by gullies that run down its sides, with a crater at the top.
 */
export function volcanoHeight(v, p, d, z, noise) {
  if (d >= v.radius) return z;
  // furrows depend on the bearing from the summit, so they run downhill
  const ax = p[0] - v.at[0], ay = p[1] - v.at[1], az = p[2] - v.at[2], l = Math.hypot(ax, ay, az) || 1;
  const out = d / v.radius, gully = noise.fbm((ax / l) * 4 + v.cell + out * 1.7, (ay / l) * 4 - out, (az / l) * 4 + out * 2.3, 3);
  const k = 1 - out, cone = v.height * k ** 1.6 * (1 + 0.07 * gully * smoothstep(0, 0.35, k) * smoothstep(1, 0.6, k));
  if (d >= v.crater) return z + cone;
  const rim = v.height * (1 - v.crater / v.radius) ** 1.6, floor = rim - v.crater * 0.45;
  return z + floor + (rim - floor) * smoothstep(0.35, 1, d / v.crater);
}

/** Spacing and height of dune crests, metres, and the rain above which sand does not blow. */
const DUNE_WAVE = 420, DUNE_HEIGHT = 11, DUNE_RAIN = 220;
export const DUNES_FROM = DUNE_WAVE / 5; // coarser than this, a dune cannot be seen

/** Is this cell sand desert that blows into dunes? */
export const duneCountry = (W, c) => W.biome[c] === BIOME['Hot desert'] && W.precipAnn[c] < DUNE_RAIN && W.slope[c] < 0.02;

/** The direction the wind blows at each sand cell, as a unit vector of the planet; found once. */
const winds = new WeakMap();
function windAt(W, c) {
  let map = winds.get(W);
  if (!map) winds.set(W, (map = new Map()));
  let w = map.get(c);
  if (!w) {
    const g = W.grid, { east, north } = tangentFrame([g.x[c], g.y[c], g.z[c]]), u = W.windU?.[c] ?? 1, v = W.windV?.[c] ?? 0, l = Math.hypot(u, v) || 1;
    map.set(c, (w = [0, 1, 2].map((k) => (east[k] * u + north[k] * v) / l)));
  }
  return w;
}

/**
 * The rise or fall dunes add at a point, metres: crests across the wind, long on the windward side and steep in the lee,
 * in a field that comes and goes. The rows of the cells round the point are blended, so that they turn without a seam.
 * @param {{c:ArrayLike<number>, w:ArrayLike<number>}} stencil the simulation cells round the point
 * @param {number} strength how much of a sand field the point is, 0 to 1
 */
export function duneHeight(W, stencil, p, Rm, noise, strength) {
  if (strength <= 0) return 0;
  const field = smoothstep(-0.25, 0.35, noise.noise((p[0] * Rm) / 7000 + 17, (p[1] * Rm) / 7000, (p[2] * Rm) / 7000));
  if (field <= 0) return 0;
  const wander = noise.noise((p[0] * Rm) / 2600, (p[1] * Rm) / 2600, (p[2] * Rm) / 2600) * 0.55, g = W.grid;
  let height = 0, total = 0;
  for (let k = 0; k < 3; k++) {
    const c = stencil.c[k], weight = stencil.w[k] ** 3;
    if (weight < 1e-3) continue;
    const w = windAt(W, c), along = ((p[0] - g.x[c]) * w[0] + (p[1] - g.y[c]) * w[1] + (p[2] - g.z[c]) * w[2]) * Rm;
    const phase = along / DUNE_WAVE + wander, s = phase - Math.floor(phase);
    height += weight * ((s < 0.76 ? smoothstep(0, 0.76, s) : 1 - (s - 0.76) / 0.24) - 0.4);
    total += weight;
  }
  return total > 0 ? DUNE_HEIGHT * (height / total) * field * strength : 0;
}
