/**
 * Climate classification and biomes: Köppen–Geiger from the monthly temperature and precipitation, Holdridge life zones from
 * biotemperature and potential evapotranspiration ratio, Miami-model net primary productivity, and a biome per cell. The SWN
 * biosphere then modifies the result: no life leaves regolith, microbial worlds get mats, remnant worlds are degraded,
 * immiscible and hybrid worlds carry alien flora (recorded as a mask for the satellite palette) and engineered ones thrive.
 */
import { clamp, smoothstep } from '../kernel/math.js';
import { koppenIndex, BIOME } from '../data/earth.js';
import { LAKE } from './hydrology.js';
import { SETTING } from './tectonics.js';

/** Köppen–Geiger from twelve monthly means. `north` picks which half-year counts as summer. */
export function koppenOf(T, Pm, north) {
  let tAnn = 0, pAnn = 0, tMax = -99, tMin = 99, pMin = 1e9, warmMonths = 0;
  for (let m = 0; m < 12; m++) { tAnn += T[m] / 12; pAnn += Pm[m]; tMax = Math.max(tMax, T[m]); tMin = Math.min(tMin, T[m]); pMin = Math.min(pMin, Pm[m]); if (T[m] >= 10) warmMonths++; }
  const summer = north ? [3, 4, 5, 6, 7, 8] : [9, 10, 11, 0, 1, 2], winter = north ? [9, 10, 11, 0, 1, 2] : [3, 4, 5, 6, 7, 8];
  const sp = summer.map((m) => Pm[m]), wp = winter.map((m) => Pm[m]);
  const psMin = Math.min(...sp), psMax = Math.max(...sp), pwMin = Math.min(...wp), pwMax = Math.max(...wp);
  const sSum = sp.reduce((a, b) => a + b, 0), wSum = wp.reduce((a, b) => a + b, 0);
  const pth = wSum >= 0.7 * pAnn ? 2 * tAnn : sSum >= 0.7 * pAnn ? 2 * tAnn + 28 : 2 * tAnn + 14;
  let code;
  if (pAnn < 10 * Math.max(pth, 0)) code = `B${pAnn < 5 * Math.max(pth, 0) ? 'W' : 'S'}${tAnn >= 18 ? 'h' : 'k'}`;
  else if (tMax < 10) code = tMax < 0 ? 'EF' : 'ET';
  else if (tMin >= 18) code = pMin >= 60 ? 'Af' : pAnn >= 25 * (100 - pMin) ? 'Am' : 'Aw';
  else {
    const first = tMin > -3 ? 'C' : 'D';
    const second = psMin < 40 && psMin < pwMax / 3 ? 's' : pwMin < psMax / 10 ? 'w' : 'f';
    let third;
    if (tMax >= 22) third = 'a';
    else if (warmMonths >= 4) third = 'b';
    else if (first === 'D' && tMin < -38) third = 'd';
    else third = 'c';
    if (first === 'C' && third === 'd') third = 'c';
    code = first + second + third;
  }
  return { code, tAnn, pAnn, tMax, tMin };
}

const KOPPEN_TO_BIOME = {
  Af: BIOME['Tropical rainforest'], Am: BIOME['Tropical seasonal forest'], Aw: BIOME['Tropical savanna'], BWh: BIOME['Hot desert'], BWk: BIOME['Cold desert and steppe'],
  BSh: BIOME['Semi-arid shrubland'], BSk: BIOME['Temperate grassland'], Csa: BIOME['Mediterranean woodland'], Csb: BIOME['Mediterranean woodland'], Csc: BIOME['Temperate conifer forest'],
  Cwa: BIOME['Temperate broadleaf forest'], Cwb: BIOME['Montane forest'], Cwc: BIOME['Montane forest'], Cfa: BIOME['Temperate broadleaf forest'], Cfb: BIOME['Temperate broadleaf forest'],
  Cfc: BIOME['Temperate conifer forest'], Dsa: BIOME['Temperate grassland'], Dsb: BIOME['Temperate conifer forest'], Dsc: BIOME['Boreal forest (taiga)'], Dsd: BIOME['Boreal forest (taiga)'],
  Dwa: BIOME['Temperate broadleaf forest'], Dwb: BIOME['Temperate conifer forest'], Dwc: BIOME['Boreal forest (taiga)'], Dwd: BIOME['Boreal forest (taiga)'],
  Dfa: BIOME['Temperate broadleaf forest'], Dfb: BIOME['Temperate conifer forest'], Dfc: BIOME['Boreal forest (taiga)'], Dfd: BIOME['Boreal forest (taiga)'], ET: BIOME.Tundra, EF: BIOME['Polar desert'],
};

/** Holdridge life zone index (region × 8 + humidity province) from biotemperature and annual rainfall. */
export function holdridgeOf(T, pAnn) {
  let bio = 0;
  for (let m = 0; m < 12; m++) bio += clamp(T[m], 0, 30) / 12;
  const region = bio < 1.5 ? 0 : bio < 3 ? 1 : bio < 6 ? 2 : bio < 12 ? 3 : bio < 18 ? 4 : bio < 24 ? 5 : 6;
  const per = bio > 0 ? (58.93 * bio) / Math.max(pAnn, 1) : 0;
  const prov = per > 32 ? 0 : per > 16 ? 1 : per > 8 ? 2 : per > 4 ? 3 : per > 2 ? 4 : per > 1 ? 5 : per > 0.5 ? 6 : 7;
  return region * 8 + prov;
}

/** Miami-model net primary productivity, g dry matter per m² per year. */
export const miamiNPP = (T, P) => Math.min(3000 / (1 + Math.exp(1.315 - 0.119 * T)), 3000 * (1 - Math.exp(-0.000664 * P)));

export function runBiomes(W, P, noise) {
  const g = W.grid, N = g.N, elev = W.elev;
  const koppen = new Uint8Array(N), holdridge = new Uint8Array(N), biome = new Uint8Array(N), npp = new Float32Array(N), alien = new Uint8Array(N);
  const T = new Float32Array(12), Pm = new Float32Array(12);
  const airless = P.pressure < 0.05;
  for (let c = 0; c < N; c++) {
    for (let m = 0; m < 12; m++) { T[m] = W.tempM[m * N + c]; Pm[m] = W.precipM[m * N + c]; }
    const k = koppenOf(T, Pm, g.lat[c] >= 0);
    koppen[c] = koppenIndex(k.code);
    holdridge[c] = holdridgeOf(T, k.pAnn);
    // growing-season weighted productivity: months above freezing carry the year
    let growth = 0;
    for (let m = 0; m < 12; m++) growth += miamiNPP(T[m], Pm[m] * 12) / 12;
    npp[c] = (W.ice?.[c] ? 0 : growth) * (airless ? 0 : 1);
    const isOcean = P.hasOceans && elev[c] <= 0;
    if (isOcean) { biome[c] = BIOME['Open ocean']; npp[c] = 0; continue; }
    let b = KOPPEN_TO_BIOME[k.code];
    const sl = W.slope[c];
    if (k.code === 'ET' && elev[c] > 2200 && Math.abs(g.lat[c]) < 1.0) b = BIOME['Alpine tundra'];
    if (elev[c] > 4300 && k.tMax < 12) b = elev[c] > 5200 ? BIOME['Barren rock'] : BIOME['Alpine tundra'];
    if (sl > 0.12 && npp[c] < 500 && b !== BIOME['Open ocean']) b = BIOME['Barren rock'];
    // forests thin out to woodland-grass on the dry margin
    if ((b === BIOME['Temperate broadleaf forest'] || b === BIOME['Temperate conifer forest']) && k.pAnn < 480) b = BIOME['Temperate grassland'];
    if (b === BIOME['Temperate broadleaf forest'] && k.pAnn > 1900 && k.tAnn < 15 && k.tAnn > 6) b = BIOME['Temperate rainforest'];
    // wet flats and lake margins become swamp
    if (W.wetness[c] > 1.4 && k.tAnn > 2 && k.pAnn > 700 && sl < 0.0008 && elev[c] < 400) b = BIOME['Wetland and swamp'];
    if (W.ice?.[c]) b = BIOME['Ice sheet'];
    biome[c] = b;
  }
  // lakes, salt flats and young lava
  for (const L of W.lakes ?? []) {
    for (const c of L.wetCells) biome[c] = L.type === LAKE.FLAT ? BIOME['Salt flat'] : BIOME.Lake;
    if (L.type === LAKE.SALT) for (const c of L.cells) if (!L.wetCells.includes(c)) biome[c] = BIOME['Salt flat'];
    if (L.type === LAKE.FLAT) for (const c of L.cells) biome[c] = BIOME['Salt flat'];
  }
  for (let c = 0; c < N; c++) if (biome[c] !== BIOME['Open ocean'] && W.volc[c] > 0.85 && W.setting[c] !== SETTING.SHELF && !W.ice?.[c]) biome[c] = BIOME['Volcanic field'];

  applyBiosphere(W, P, noise, biome, npp, alien, airless);
  W.koppen = koppen; W.holdridge = holdridge; W.biome = biome; W.npp = npp; W.alienMask = alien;
}

function applyBiosphere(W, P, noise, biome, npp, alien, airless) {
  const g = W.grid, N = g.N, ocean = BIOME['Open ocean'], bio = P.biosphere;
  const livable = (c) => biome[c] !== ocean && biome[c] !== BIOME.Lake && biome[c] !== BIOME['Ice sheet'] && biome[c] !== BIOME['Salt flat'];
  for (let c = 0; c < N; c++) {
    if (!livable(c)) continue;
    const dead = airless || bio === 'none';
    if (dead) { biome[c] = BIOME['Barren rock']; npp[c] = 0; continue; }
    const n = noise.fbm(g.x[c] * 3.1 + 5, g.y[c] * 3.1, g.z[c] * 3.1, 3);
    switch (bio) {
      case 'microbial':
        if (W.precipAnn[c] > 80) { biome[c] = BIOME['Microbial mats']; npp[c] *= 0.05; alien[c] = 1; } else { biome[c] = BIOME['Barren rock']; npp[c] = 0; }
        break;
      case 'remnant':
        npp[c] *= 0.35;
        if (n > 0.1) { biome[c] = BIOME['Barren rock']; npp[c] *= 0.3; }
        else if ([5, 6, 7, 8, 15, 16, 18].includes(biome[c])) biome[c] = BIOME['Semi-arid shrubland'];
        alien[c] = 1;
        break;
      case 'immiscible': npp[c] *= 0.85; alien[c] = 1; break;
      case 'hybrid': if (n > -0.05) { alien[c] = 1; npp[c] *= 0.9; } break;
      case 'engineered': npp[c] = Math.min(3000, npp[c] * 1.25 + 120); break;
      default: break;
    }
    if (P.barren) npp[c] *= 0.3;
  }
}
