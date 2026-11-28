/**
 * Why a town would stand in one place and not the next: what a site gives beyond being fit to live in. Trade comes where
 * waters meet and where a ship can shelter, industry where ore and fuel are within carting reach, food from the country round.
 */
import { clamp } from '../kernel/math.js';
import { riverWidth, navigableWidth } from '../network/geometry.js';

/** How far a deposit draws settlement toward it, in level-7 hexes (about 55 km each on an Earth-sized world). */
const ORE_REACH = 4;

/**
 * @returns {{score: Float32Array, why: (c: number) => string[]}} `score` is the extra worth of each cell, 0 for a place with
 * nothing special about it; `why` names what a cell has.
 */
export function siteAdvantage(W, P) {
  const g = W.grid, N = g.N, wet = P.hasOceans;
  const sea = (c) => wet && W.elev[c] <= 0;
  const river = (c) => (W.riverOrder?.[c] ?? 0) > 0;
  const deep = navigableWidth(W.params.tech);

  // ore and fuel within reach: each deposit's worth, fading with the distance it must be carried
  const ore = new Float32Array(N), reach = ORE_REACH * 2 ** Math.max(0, g.level - 7);
  for (const d of W.deposits ?? []) {
    const seen = new Set([d.cell]);
    let ring = [d.cell];
    for (let hop = 0; hop <= reach && ring.length; hop++) {
      const next = [];
      for (const c of ring) {
        ore[c] += d.richness * (1 - hop / (reach + 1));
        for (const j of g.neighbours(c)) if (!seen.has(j) && !sea(j)) { seen.add(j); next.push(j); }
      }
      ring = next;
    }
  }

  const features = (c) => {
    const out = [];
    if (sea(c)) return out;
    const around = g.neighbours(c), water = around.filter(sea).length;
    // a coast with water on a few sides is a bay or an estuary; a headland with water all round gives no shelter
    if (water >= 1 && water <= 3) out.push(['a sheltered harbour', 0.3]);
    else if (water > 3) out.push(['a coast', 0.12]);
    if (river(c)) {
      const width = riverWidth(W.discharge[c]), donors = around.filter((j) => river(j) && W.flowTo[j] === c).length;
      if (water) out.push(['a river mouth', 0.45]);
      if (donors >= 2) out.push(['a meeting of rivers', 0.3]);
      if (width >= deep) out.push(['a navigable river', 0.25]);
      else out.push(['fresh water', 0.15]);
      // the lowest place a big river can still be bridged or forded commands the road across it
      if (width < 140 && W.discharge[c] > (W.riverThreshold ?? 0) * 2) out.push(['a crossing place', 0.1]);
    } else if (around.some((j) => W.lake?.[j] >= 0 && W.lakeDepth[j] > 0)) out.push(['a lake shore', 0.2]);
    const land = around.filter((j) => !sea(j));
    const fertile = land.reduce((s, j) => s + (W.fertility?.[j] ?? 0), W.fertility?.[c] ?? 0) / (land.length + 1);
    if (fertile > 0.35) out.push(['rich farmland', 0.3 * clamp((fertile - 0.35) / 0.4, 0, 1)]);
    if (ore[c] > 0.3) out.push(['ore and fuel nearby', clamp(ore[c] * 0.18, 0, 0.4)]);
    return out;
  };

  const score = new Float32Array(N);
  for (let c = 0; c < N; c++) {
    if (sea(c)) continue;
    let s = 0;
    for (const [, v] of features(c)) s += v;
    // steep and high ground is dear to build on and to reach
    s -= clamp((W.slope[c] - 0.01) * 12, 0, 0.5) + clamp((W.elev[c] - 2000) / 4000, 0, 0.4);
    score[c] = s;
  }
  return { score, why: (c) => features(c).sort((a, b) => b[1] - a[1]).map(([name]) => name) };
}

/**
 * How hard it is to get from one cell to another: the distance, stretched by the slopes to be climbed on the way, and by any
 * sea to be crossed unless both ends are on the coast and ships can make the journey.
 */
export function effortBetween(W, a, b, bothCoastal) {
  const g = W.grid, km = g.gc(a, b), steps = Math.max(2, Math.min(24, Math.ceil(km / 50)));
  let slope = 0, water = 0, n = 0;
  for (let s = 1; s < steps; s++) {
    const t = s / steps;
    const c = g.cellOfVec([g.x[a] + (g.x[b] - g.x[a]) * t, g.y[a] + (g.y[b] - g.y[a]) * t, g.z[a] + (g.z[b] - g.z[a]) * t]);
    if (W.params.hasOceans && W.elev[c] <= 0) water++;
    else slope += W.slope[c];
    n++;
  }
  const wetShare = n ? water / n : 0, dryMean = n - water ? slope / (n - water) : 0;
  return km * (1 + 14 * Math.min(0.2, dryMean) + (bothCoastal ? -0.2 : 3) * wetShare);
}
