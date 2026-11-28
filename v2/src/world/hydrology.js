/**
 * Hydrology.
 *
 * Runoff comes from a Budyko water balance of rainfall against potential evapotranspiration. Depressions fill into lakes;
 * each lake is open (it spills) or endorheic (evaporation balances inflow, leaving a salt lake or a dry salt flat) from
 * its own water budget. Discharge accumulates down the flow routing (cut off at endorheic sinks), rivers are the cells
 * carrying enough water and are given Strahler orders, drainage basins are labelled by where they end, and ice sheets,
 * sea ice and seasonal snow follow from the monthly temperatures.
 */
import { clamp } from '../kernel/math.js';
import { priorityFlood, sinkTest } from './erosion.js';
import { pet } from './climate.js';
import { buildRivers } from '../network/rivers.js';

const MM_KM2_TO_M3S = 3.169e-5;

export const LAKE = { OPEN: 'open', SALT: 'salt lake', FLAT: 'salt flat' };

export function runHydrology(W, P) {
  const g = W.grid, N = g.N, elev = W.elev;
  const land = (c) => !P.hasOceans || elev[c] > 0;
  const nMonths = W.tempM ? 12 : 4;

  // water balance
  const petAnn = new Float32Array(N), runoff = new Float32Array(N);
  for (let c = 0; c < N; c++) {
    let p = 0;
    if (W.tempM) for (let m = 0; m < 12; m++) p += pet(W.tempM[m * N + c]);
    else p = pet(W.tempAnn[c]) * 12;
    petAnn[c] = p;
    const rain = W.precipAnn[c];
    const e = rain > 0 && p > 0 ? (rain * p) / Math.sqrt(rain * rain + p * p) : 0; // Fu/Turc-style evapotranspiration
    runoff[c] = land(c) ? Math.max(0, rain - e) : 0;
  }
  void nMonths;

  const route = priorityFlood(g, elev, sinkTest(W, P));
  const { fill, order, recv } = route;

  // lakes: connected cells the flood had to raise
  const inLake = (c) => land(c) && fill[c] - elev[c] > 4;
  const comps = g.components(inLake);
  const flux0 = new Float32Array(N);
  for (let c = 0; c < N; c++) flux0[c] = runoff[c] * g.area[c];
  for (let i = N - 1; i >= 0; i--) { const c = order[i], r = recv[c]; if (r >= 0) flux0[r] += flux0[c]; }
  const lake = new Int16Array(N).fill(-1), lakeDepth = new Float32Array(N), lakes = [];
  for (const reg of comps.regions) {
    if (reg.cells.length < 1 || reg.area < 0.00002 * g.totalArea && reg.cells.length < 2) continue;
    // the outlet: the lake cell whose receiver lies outside the lake
    let outlet = reg.cells[0], inflow = 0;
    const set = new Set(reg.cells);
    for (const c of reg.cells) { if (!set.has(recv[c]) && flux0[c] >= flux0[outlet]) outlet = c; inflow = Math.max(inflow, flux0[c]); }
    let petMean = 0, pMean = 0;
    for (const c of reg.cells) { petMean += petAnn[c]; pMean += W.precipAnn[c]; }
    petMean /= reg.cells.length; pMean /= reg.cells.length;
    // endorheic if evaporation off the full lake outstrips what flows in: equilibrium area A = Q / (PET - P)
    const deficit = petMean * 0.9 - pMean;
    let frac = 1;
    if (deficit > 0) frac = clamp(inflow / (deficit * reg.area), 0, 1);
    const id = lakes.length;
    const cells = reg.cells.slice().sort((a, b) => elev[a] - elev[b]);
    const kind = frac >= 0.999 ? LAKE.OPEN : frac < 0.04 ? LAKE.FLAT : LAKE.SALT;
    const wet = kind === LAKE.OPEN ? cells : cells.slice(0, Math.max(1, Math.round(cells.length * frac)));
    for (const c of cells) lake[c] = id;
    let maxDepth = 0;
    for (const c of wet) { lakeDepth[c] = fill[c] - elev[c]; maxDepth = Math.max(maxDepth, lakeDepth[c]); }
    lakes.push({ id, type: kind, cells, wetCells: wet, area: reg.area * (kind === LAKE.OPEN ? 1 : frac), outlet, inflow, maxDepth, level: fill[cells[0]], endorheic: kind !== LAKE.OPEN, centre: cells[Math.floor(cells.length / 2)] });
  }
  W.lakes = lakes; W.lake = lake; W.lakeDepth = lakeDepth;

  // discharge, with endorheic outlets cut off
  const flux = new Float32Array(N);
  for (let c = 0; c < N; c++) flux[c] = runoff[c] * g.area[c];
  for (let i = N - 1; i >= 0; i--) {
    const c = order[i], r = recv[c];
    if (r < 0) continue;
    const L = lake[c] >= 0 ? lakes[lake[c]] : null;
    if (L && L.endorheic && lake[r] !== lake[c]) continue;
    flux[r] += flux[c];
  }
  const discharge = new Float32Array(N);
  for (let c = 0; c < N; c++) discharge[c] = land(c) ? flux[c] * MM_KM2_TO_M3S : 0;

  // rivers and Strahler orders
  // a river is a cell carrying more than the 93rd percentile of land discharge (scaled by the density setting), never under
  // 8 m³/s. A share, not a fixed flow, so that small and dry worlds still have their rivers. A river is a line, so on a finer
  // mesh it covers a smaller share of the cells: half for each level above 7, which keeps the total length of rivers alike
  const landQ = [];
  for (let c = 0; c < N; c++) if (land(c) && lake[c] < 0) landQ.push(discharge[c]);
  landQ.sort((a, b) => a - b);
  const share = clamp((0.07 * (P.riverDensity ?? 1)) / 2 ** Math.max(0, g.level - 7), 0.005, 0.4);
  const threshold = Math.max(8, landQ.length ? landQ[Math.floor(landQ.length * (1 - share))] : 8);
  const isRiver = new Uint8Array(N);
  for (let c = 0; c < N; c++) if (discharge[c] >= threshold && lake[c] < 0 && land(c)) isRiver[c] = 1;
  const rOrder = new Uint8Array(N), maxChild = new Uint8Array(N), maxCount = new Uint8Array(N);
  for (let i = N - 1; i >= 0; i--) {
    const c = order[i];
    if (!isRiver[c]) continue;
    const o = maxChild[c] === 0 ? 1 : maxCount[c] >= 2 ? maxChild[c] + 1 : maxChild[c];
    rOrder[c] = o;
    const r = recv[c];
    if (r >= 0 && isRiver[r]) {
      if (o > maxChild[r]) { maxChild[r] = o; maxCount[r] = 1; } else if (o === maxChild[r]) maxCount[r]++;
    }
  }

  // basins: every cell belongs to the basin of the sink (or endorheic lake) it finally reaches
  const basin = new Int32Array(N).fill(-1), basins = [];
  for (let i = 0; i < N; i++) { // downstream-first: receivers are labelled before their donors
    const c = order[i], r = recv[c];
    if (!land(c)) continue;
    const L = lake[c] >= 0 ? lakes[lake[c]] : null;
    const ends = r < 0 || !land(r) || (L && L.endorheic && lake[r] !== lake[c]); // reaches the sea, or ends in a closed lake
    if (ends) { basin[c] = basins.length; basins.push({ id: basins.length, outlet: c, area: 0, discharge: 0, endorheic: r >= 0 && land(r) }); }
    else basin[c] = basin[r];
  }
  for (let c = 0; c < N; c++) {
    const b = basins[basin[c]];
    if (b) { b.area += g.area[c]; b.discharge = Math.max(b.discharge, discharge[c]); }
  }
  W.basins = basins.filter((b) => b.area > 0).sort((a, b) => b.area - a.area);

  // ice and snow
  const ice = new Uint8Array(N), seaIce = new Uint16Array(N), snow = new Uint16Array(N);
  for (let c = 0; c < N; c++) {
    if (W.tempM) {
      for (let m = 0; m < 12; m++) {
        const t = W.tempM[m * N + c];
        if (land(c)) { if (t < -1) snow[c] |= 1 << m; } else if (t < -1.8) seaIce[c] |= 1 << m;
      }
    }
    if (land(c) && (W.tempAnn[c] < -9 || (W.tempAnn[c] < -4 && elev[c] > 3500))) ice[c] = 1;
  }
  Object.assign(W, { petAnn, runoff, discharge, riverOrder: rOrder, flowTo: recv, flowOrder: order, filled: fill, basin, ice, seaIce, snow, riverThreshold: threshold });
  W.network = { rivers: buildRivers(W), roads: [], roadNodes: [] };
}
