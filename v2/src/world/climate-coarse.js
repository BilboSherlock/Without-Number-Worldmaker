/**
 * Climate varies smoothly over hundreds of kilometres and is by far the costliest stage, so it is worked out on a coarser
 * grid than the terrain and carried back to it. What the coarse grid cannot see is put back from the fine heights: ground
 * higher than its surroundings is colder by the lapse rate.
 */
import { HexSphereGrid } from '../kernel/hexgrid.js';
import { runClimate, lapseRate } from './climate.js';

/** The finest level climate is computed on. */
export const CLIMATE_LEVEL = 6;

/**
 * As `runClimate`, for a world of any level.
 * @param {object} W world (needs elev, grid)
 * @param {object} P parameters
 * @param {{quick?: boolean}} [opts]
 */
export function runClimateFor(W, P, opts = {}) {
  const g = W.grid;
  if (g.level <= CLIMATE_LEVEL) return runClimate(W, P, opts);
  const coarse = new HexSphereGrid(CLIMATE_LEVEL, g.R), M = coarse.N, N = g.N;

  // The coarse ground stands for the fine ground it covers: where much of that is land, the land's mean height (an average
  // with the sea beside it would drown islands and lower coastal ranges, and they would lose their rain), else the mean.
  const sum = new Float64Array(M), area = new Float64Array(M), high = new Float64Array(M), dry = new Float64Array(M);
  for (let c = 0; c < N; c++) {
    const k = coarse.cellAt(g.x[c], g.y[c], g.z[c]);
    sum[k] += W.elev[c] * g.area[c]; area[k] += g.area[c];
    if (W.elev[c] > 0) { high[k] += W.elev[c] * g.area[c]; dry[k] += g.area[c]; }
  }
  const elev = new Float32Array(M);
  for (let k = 0; k < M; k++) elev[k] = dry[k] > 0.35 * area[k] ? high[k] / dry[k] : area[k] ? sum[k] / area[k] : 0;
  const C = { grid: coarse, elev };
  runClimate(C, P, opts);

  // carry each field back: every fine cell from the three coarse cells round it
  const from = new Int32Array(N * 3), weight = new Float32Array(N * 3), st = { c: [0, 0, 0], w: [0, 0, 0] };
  for (let c = 0; c < N; c++) {
    coarse.stencil(g.x[c], g.y[c], g.z[c], st);
    for (let k = 0; k < 3; k++) { from[c * 3 + k] = st.c[k]; weight[c * 3 + k] = st.w[k]; }
  }
  const spread = (field, months = 1) => {
    const out = new Float32Array(N * months);
    for (let m = 0; m < months; m++) {
      const to = m * N, at = m * M;
      for (let c = 0; c < N; c++) {
        const o = c * 3;
        out[to + c] = field[at + from[o]] * weight[o] + field[at + from[o + 1]] * weight[o + 1] + field[at + from[o + 2]] * weight[o + 2];
      }
    }
    return out;
  };

  // height the coarse grid did not see, in degrees
  const wet = P.hasOceans, lapse = lapseRate(P), seen = spread(elev.map((h) => Math.max(0, h)));
  const cooling = new Float32Array(N), isLand = new Uint8Array(N), oceanCells = [];
  for (let c = 0; c < N; c++) {
    isLand[c] = !wet || W.elev[c] > 0 ? 1 : 0;
    if (isLand[c]) cooling[c] = (lapse * (Math.max(0, W.elev[c]) - seen[c])) / 1000;
    else oceanCells.push(c);
  }
  const monthly = (field) => {
    const out = spread(field, 12);
    for (let m = 0; m < 12; m++) for (let c = 0; c < N; c++) out[m * N + c] -= cooling[c];
    return out;
  };

  W.tempAnn = spread(C.tempAnn);
  for (let c = 0; c < N; c++) W.tempAnn[c] -= cooling[c];
  W.sstAnom = spread(C.sstAnom);
  if (C.tempM) W.tempM = monthly(C.tempM);
  W.precipAnn = spread(C.precipAnn);
  W.precipM = C.precipM ? spread(C.precipM, 12) : null;
  W.windU = spread(C.windU); W.windV = spread(C.windV);
  W.itcz = C.itcz; W.hadleyDeg = C.hadleyDeg;
  // coasts are as fine as the terrain, so these come from it
  W.isLandClimate = isLand;
  W.oceanDist = oceanCells.length ? g.distance(oceanCells, { max: 3500 }).dist : new Float32Array(N).fill(Infinity);
}
