/**
 * Geology: bedrock from tectonic setting, soils from climate, parent rock and relief, and ore and energy deposits placed
 * by the setting that makes them (porphyry copper at arcs, banded iron and diamonds in cratons, coal and oil in basins,
 * bauxite on tropical laterite, brines and evaporites in arid basins, geothermal fields over volcanism...).
 */
import { clamp, smoothstep } from '../kernel/math.js';
import { SETTING, BOUNDARY } from './tectonics.js';
import { SOILS, DEPOSITS } from '../data/earth.js';

const slopeOf = (g, elev, c) => {
  let mx = 0;
  for (let k = 0; k < 6; k++) { const j = g.nbr[c * 6 + k]; if (j >= 0) mx = Math.max(mx, Math.abs(elev[c] - elev[j]) / g.nd[c * 6 + k]); }
  return mx; // metres per km
};

export function runGeology(W, P, rng, noise) {
  const g = W.grid, N = g.N, elev = W.elev;
  const rock = new Uint8Array(N), soil = new Uint8Array(N), fertility = new Float32Array(N), slope = new Float32Array(N);
  const n3 = (c, f, o) => noise.fbm(g.x[c] * f + o, g.y[c] * f, g.z[c] * f, 3);
  const dry = (c) => W.precipAnn[c] < 280;
  for (let c = 0; c < N; c++) {
    slope[c] = slopeOf(g, elev, c) / 1000; // m/m
    const st = W.setting[c], s = W.boundary.strength[c], r = n3(c, 3.2, 41), r2 = n3(c, 7, 77);
    let id;
    switch (st) {
      case SETTING.CRATON: id = r > 0.42 ? 1 : r2 > 0.3 ? 5 : 0; break;
      case SETTING.PLATFORM:
        id = r > 0.25 ? 6 : r > -0.15 ? 5 : 7;
        if (dry(c) && r2 > 0.1) id = 8;
        break;
      case SETTING.OROGEN: id = s > 0.5 && r > 0 ? 2 : r2 > 0.35 ? 10 : r > -0.25 ? 9 : (r2 > 0 ? 6 : 5); break;
      case SETTING.ARC: id = W.volc[c] > 0.3 ? 3 : (r > 0 ? 2 : 3); break;
      case SETTING.RIFT: id = r > 0 ? 4 : 7; break;
      case SETTING.HOTSPOT: id = 4; break;
      case SETTING.SHELF: id = r > 0 ? 6 : 7; break;
      default: id = elev[c] < 0 ? 4 : 5;
    }
    // sedimentary basins and floodplains
    if (elev[c] > 0 && (W.sediment[c] > 120 || (slope[c] < 0.0008 && W.discharge?.[c] > 400))) id = W.discharge?.[c] > 400 && slope[c] < 0.0012 ? 11 : id === 8 ? 8 : (r > 0 ? 7 : 5);
    rock[c] = id;
  }
  W.rock = rock; W.slope = slope;

  // soils
  const wetness = new Float32Array(N);
  for (let c = 0; c < N; c++) {
    const flat = smoothstep(0.004, 0.0005, slope[c]);
    wetness[c] = clamp((W.precipAnn[c] / 1200) * flat * (1 + Math.min(2, (W.discharge?.[c] ?? 0) / 2000)), 0, 3);
  }
  for (let c = 0; c < N; c++) {
    if (elev[c] <= 0 && P.hasOceans) { soil[c] = 0; continue; }
    const T = W.tempAnn[c], Pp = W.precipAnn[c], rk = rock[c], sl = slope[c], Tmin = W.tempM ? Math.min(...[0, 3, 6, 9].map((m) => W.tempM[m * N + c])) : T - 10;
    let id;
    if (W.ice?.[c]) id = 0;
    else if (T < -2 || (Tmin < -12 && T < 1)) id = 1;
    else if (wetness[c] > 1.5 && T < 20 && Pp > 600) id = 2;
    else if (W.volc[c] > 0.35 && (rk === 3 || rk === 4)) id = 4;
    else if (sl > 0.07) id = 12;
    else if (elev[c] > 3600) id = 11;
    else if (Pp < 250) id = (rk === 5 && sl < 0.004 && Pp > 100) ? 12 : 7;
    else if (T > 20 && Pp > 1800) id = 5;
    else if (Pp > 600 && Pp < 1600 && T > 14 && (rk === 4 || rk === 7)) id = 6;
    else if (T < 8 && Pp > 450 && (rk === 0 || rk === 2 || rk === 5)) id = 3;
    else if (Pp >= 250 && Pp < 800 && T > 2 && T < 20) id = 9;
    else if (T > 16 && Pp >= 900) id = 8;
    else if (T > 4 && Pp >= 700) id = 10;
    else id = 11;
    soil[c] = id;
    let f = SOILS[id].fert;
    f *= 1 - smoothstep(0.02, 0.08, sl);
    if (rk === 11) f = Math.min(1, f * 1.3 + 0.15);
    if (W.volc[c] > 0.3 && W.volc[c] < 0.8) f = Math.min(1, f + 0.12);
    fertility[c] = clamp(f, 0, 1);
  }
  W.soil = soil; W.fertility = fertility; W.wetness = wetness;
  placeDeposits(W, P, rng, noise);
}

function placeDeposits(W, P, rng, noise) {
  const g = W.grid, N = g.N, elev = W.elev, out = [];
  const landCells = [];
  for (let c = 0; c < N; c++) if (elev[c] > 0 || !P.hasOceans) landCells.push(c);
  const landArea = landCells.reduce((a, c) => a + g.area[c], 0);
  const scaleCount = clamp(landArea / 1.4e8, 0.25, 3) * P.resourceMul * (P.heavyMining ? 1.8 : 1) * (P.goldRush ? 1.2 : 1);
  const tropical = (c) => W.tempAnn[c] > 20 && W.precipAnn[c] > 1400;
  const score = {
    iron: (c, st, rk) => (st === SETTING.CRATON ? 1 : 0.1) * (rk === 0 || rk === 1 ? 1 : 0.3),
    copper: (c, st, rk) => (st === SETTING.ARC || st === SETTING.OROGEN ? 1 : 0.05) * (rk === 2 || rk === 3 ? 1 : 0.4),
    tin: (c, st, rk) => (rk === 2 ? 1 : 0.05) * (st === SETTING.OROGEN || st === SETTING.CRATON ? 1 : 0.3),
    nickel: (c, st, rk) => (rk === 1 || rk === 10 ? 1 : 0.05),
    gold: (c, st, rk) => (rk === 1 ? 1 : rk === 9 || rk === 2 ? 0.7 : 0.03) * (st === SETTING.OROGEN ? 1.3 : 1),
    gems: (c, st, rk) => (st === SETTING.OROGEN && (rk === 9 || rk === 2) ? 1 : 0.04),
    diamond: (c, st) => (st === SETTING.CRATON ? 0.6 + (W.volc[c] > 0.1 ? 0.4 : 0) : 0.01),
    coal: (c, st, rk) => (rk === 5 || rk === 7 ? 1 : 0.05) * (W.wetness[c] > 0.7 ? 1.2 : 0.4) * (elev[c] < 800 ? 1 : 0.3),
    oil: (c, st, rk) => (rk === 7 || rk === 6 || rk === 5 ? 1 : 0.04) * (W.sediment[c] > 60 || st === SETTING.SHELF || elev[c] < 400 ? 1 : 0.35),
    bauxite: (c) => (tropical(c) ? 1 : 0.03) * (elev[c] < 1200 ? 1 : 0.3),
    uranium: (c, st, rk) => (rk === 2 || rk === 5 || rk === 0 ? 0.6 : 0.05) * (dryish(c) ? 1.4 : 1),
    salt: (c, st, rk) => (rk === 8 ? 1.2 : W.lakes?.some?.((l) => l.cells[0] === c) ? 1 : 0.03),
    lithium: (c, st) => (dryish(c) && elev[c] > 800 && st !== SETTING.CRATON ? 1 : 0.02),
    sulfur: (c) => (W.volc[c] > 0.4 ? 1 : 0.02),
    rareearth: (c, st) => (st === SETTING.RIFT ? 1 : st === SETTING.CRATON && W.volc[c] > 0.05 ? 0.4 : 0.02),
    geothermal: (c) => (W.volc[c] > 0.5 ? 1 : W.volc[c] > 0.25 ? 0.4 : 0.01),
  };
  function dryish(c) { return W.precipAnn[c] < 400; }
  for (const d of DEPOSITS) {
    const f = score[d.id];
    if (!f) continue;
    const n = Math.max(d.abundance ? 1 : 0, Math.round(d.abundance * scaleCount));
    const cand = [];
    for (const c of landCells) {
      if (W.ice?.[c]) continue;
      const v = f(c, W.setting[c], W.rock[c]) * (0.6 + 0.4 * (noise.noise(g.x[c] * 5 + d.value, g.y[c] * 5, g.z[c] * 5) * 0.5 + 0.5));
      if (v > 0.35) cand.push([v, c]);
    }
    cand.sort((a, b) => b[0] - a[0]);
    const picked = [], minSep = 650;
    for (const [v, c] of cand.slice(0, 4000)) {
      if (picked.length >= n) break;
      if (picked.some((p) => g.gc(p.cell, c) < minSep)) continue;
      picked.push({ type: d.id, name: d.name, cell: c, richness: clamp(0.35 + 0.65 * v * (0.7 + 0.5 * rng.next()), 0.1, 1) * Math.min(1.3, P.resourceMul) });
    }
    out.push(...picked);
  }
  if (!P.hasOceans || P.temperature === 'frozen') { // dry or frozen worlds: ice and ground ice are the strategic resource
    const cand = landCells.filter((c) => W.tempAnn[c] < -5).sort(() => rng.next() - 0.5).slice(0, 6);
    for (const c of cand) out.push({ type: 'ice', name: 'Water ice', cell: c, richness: 0.8 });
  }
  W.deposits = out;
}

export { BOUNDARY };
