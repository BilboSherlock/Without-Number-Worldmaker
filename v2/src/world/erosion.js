/**
 * Landscape evolution.
 *
 * Depressions are routed with a priority flood (every cell gets a receiver and a drainage order), then an implicit
 * stream-power law (Braun & Willett) incises channels: h' = (h + F·h_receiver) / (1 + F), F = K·A^m·dt / L. Eroded
 * material is carried downstream and dropped where slopes flatten, building alluvial plains, basins and deltas. Thermal
 * talus relaxation trims impossible slopes, and cold uplands are scoured by ice. When coupled to the climate, drainage
 * area is weighted by rainfall so wet mountains carve harder than dry ones.
 */
import { MinHeap } from '../kernel/heap.js';
import { clamp } from '../kernel/math.js';

const EPS = 1e-3;

/**
 * Priority-flood routing. Seeds are `sinks` (ocean cells, or the lowest cells on a dry world).
 * @returns {{fill: Float32Array, order: Int32Array, recv: Int32Array, link: Float32Array}}
 *   `order` lists cells downstream-first; `recv` is the receiver (or -1 at a sink); `link` is the km to the receiver.
 */
export function priorityFlood(g, elev, isSink) {
  const N = g.N, fill = new Float32Array(N).fill(Infinity), recv = new Int32Array(N).fill(-1), order = new Int32Array(N), link = new Float32Array(N);
  const closed = new Uint8Array(N), heap = new MinHeap(Math.max(1024, N >> 3));
  let n = 0;
  for (let c = 0; c < N; c++) if (isSink(c)) { fill[c] = elev[c]; closed[c] = 1; heap.push(elev[c], c); }
  if (heap.length === 0) { // no sink at all: the single lowest cell
    let low = 0;
    for (let c = 1; c < N; c++) if (elev[c] < elev[low]) low = c;
    fill[low] = elev[low]; closed[low] = 1; heap.push(elev[low], low);
  }
  while (heap.length) {
    const c = heap.pop(), fc = fill[c];
    order[n++] = c;
    for (let k = 0; k < 6; k++) {
      const j = g.nbr[c * 6 + k];
      if (j < 0 || closed[j]) continue;
      closed[j] = 1;
      const f = elev[j] > fc + EPS ? elev[j] : fc + EPS;
      fill[j] = f; recv[j] = c; link[j] = g.nd[c * 6 + k];
      heap.push(f, j);
    }
  }
  return { fill, order, recv, link };
}

/** Drainage area (km², or any per-cell weight accumulated downstream) over a routing. */
export function accumulate(g, route, weight) {
  const { order, recv } = route, acc = new Float32Array(g.N);
  for (let c = 0; c < g.N; c++) acc[c] = weight ? weight[c] : g.area[c];
  for (let i = g.N - 1; i >= 0; i--) { const c = order[i], r = recv[c]; if (r >= 0) acc[r] += acc[c]; }
  return acc;
}

/** The sink test used everywhere: the sea on a wet world, the lowest basins on a dry one. */
export function sinkTest(W, P) {
  if (P.hasOceans) return (c) => W.elev[c] <= 0;
  const cut = W.grid.quantile(W.elev, 0.06);
  return (c) => W.elev[c] <= cut;
}

/**
 * @param {object} W
 * @param {object} P erosionIters, erosionStrength, glacial
 */
export function runErosion(W, P) {
  const g = W.grid, N = g.N, h = W.elev;
  const sediment = W.sediment ?? new Float32Array(N);
  const iters = Math.max(0, P.erosionIters | 0);
  if (!iters) { W.sediment = sediment; return; }
  const isSink = sinkTest(W, P);
  const K = 0.0042 * P.erosionStrength, m = 0.5;
  const cold = W.tempAnn; // present once the climate has run (coupled pass)
  const hard = W.hard; // rock resistance 0..1 from tectonics: hard rock holds ridges up, soft rock opens into basins
  let route = null;
  for (let it = 0; it < iters; it++) {
    if (!route || it % 3 === 0) route = priorityFlood(g, h, isSink); // the routing is stable for a few steps
    const { order, recv, link } = route;
    // rain-weighted drainage area: wet cells contribute more, ice-covered uplands scour harder
    const weight = new Float32Array(N);
    for (let c = 0; c < N; c++) {
      let w = g.area[c];
      if (W.precipAnn) w *= clamp(W.precipAnn[c] / 900, 0.1, 3);
      if (cold && cold[c] < -4 && h[c] > 0) w *= 2.5;
      weight[c] = w;
    }
    const A = accumulate(g, route, weight);
    const eroded = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const c = order[i], r = recv[c];
      if (r < 0 || h[c] <= 0) continue;
      if (h[c] <= h[r]) continue; // a lake bed or a flat: nothing to cut
      const F = (K * (hard ? 1.7 - 1.4 * hard[c] : 1) * A[c] ** m) / Math.max(link[c], 1);
      const hn = (h[c] + F * h[r]) / (1 + F);
      eroded[c] = (h[c] - hn) * g.area[c];
      h[c] = hn;
    }
    // sediment moves downstream and settles where the slope eases or the sea is reached
    const flux = new Float32Array(N);
    for (let i = N - 1; i >= 0; i--) {
      const c = order[i], r = recv[c];
      const total = flux[c] + eroded[c];
      if (total <= 0) continue;
      if (r < 0) { if (h[c] > 0) h[c] += total / g.area[c]; sediment[c] += total / g.area[c]; continue; }
      const slope = (h[c] - h[r]) / Math.max(link[c], 1);
      let drop = 0;
      if (h[r] <= 0 && h[c] > -400) drop = total * 0.7; // deltas and shelves
      else if (slope < 0.0015) drop = total * 0.5 * (1 - Math.max(0, slope) / 0.0015);
      if (drop > 0) { const d = drop / g.area[c]; h[c] += d; sediment[c] += d; }
      flux[r] += total - drop;
    }
    // thermal talus: spikes steeper than rock can stand slump onto their neighbours
    talus(g, h, 0.085, 2);
  }
  // glacial planing of cold lowlands rounds the relief and leaves the broad U-shaped valleys
  if (P.glacial !== false && cold) {
    const smooth = g.blur(h, 2, 2);
    for (let c = 0; c < N; c++) if (cold[c] < -6 && h[c] > 0) h[c] += (smooth[c] - h[c]) * clamp((-cold[c] - 6) / 18, 0, 0.35);
  }
  W.sediment = sediment;
}

/** Jacobi relaxation: material moves from a cell to lower neighbours when the slope between them exceeds the talus slope. */
export function talus(g, h, maxSlope, passes) {
  const N = g.N, dh = new Float32Array(N);
  for (let p = 0; p < passes; p++) {
    dh.fill(0);
    for (let c = 0; c < N; c++) {
      if (h[c] <= 0) continue;
      for (let k = 0; k < 6; k++) {
        const j = g.nbr[c * 6 + k];
        if (j < 0 || h[j] <= 0) continue;
        const limit = maxSlope * g.nd[c * 6 + k], diff = h[c] - h[j];
        if (diff > limit) { const move = (diff - limit) * 0.12; dh[c] -= move; dh[j] += move; }
      }
    }
    for (let c = 0; c < N; c++) h[c] += dh[c];
  }
}
