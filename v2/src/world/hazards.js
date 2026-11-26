/**
 * Natural hazards: eight exposure fields in 0..1, and the rolls that turn them into dated disasters during a settlement's
 * history. Earthquakes follow plate boundaries and their closing speed; eruptions follow live volcanism; tsunamis spread across
 * open water from subduction zones; floods follow discharge on flat ground; cyclones come from warm tropical seas; drought,
 * wildfire and landslide come from rainfall seasonality, fuel and slope.
 */
import { clamp, gauss, smoothstep, DEG } from '../kernel/math.js';
import { BOUNDARY } from './tectonics.js';
import { BIOME } from '../data/earth.js';

export const HAZARDS = [
  { key: 'quake', name: 'Earthquake', color: '#c0392b', weight: 1.0 },
  { key: 'volcano', name: 'Volcanic eruption', color: '#e67e22', weight: 0.9 },
  { key: 'tsunami', name: 'Tsunami', color: '#2e86c1', weight: 0.8 },
  { key: 'flood', name: 'River flood', color: '#3498db', weight: 0.85 },
  { key: 'cyclone', name: 'Tropical cyclone', color: '#8e44ad', weight: 0.8 },
  { key: 'drought', name: 'Drought', color: '#d4ac0d', weight: 0.6 },
  { key: 'wildfire', name: 'Wildfire', color: '#e74c3c', weight: 0.6 },
  { key: 'landslide', name: 'Landslide', color: '#7f6a55', weight: 0.55 },
];

export function runHazards(W, P) {
  const g = W.grid, N = g.N, elev = W.elev;
  const land = (c) => !P.hasOceans || elev[c] > 0;
  const f = Object.fromEntries(HAZARDS.map((h) => [h.key, new Float32Array(N)]));
  const kindWeight = { [BOUNDARY.COLLISION]: 1, [BOUNDARY.ARC]: 1, [BOUNDARY.ISLAND_ARC]: 0.9, [BOUNDARY.TRENCH]: 1, [BOUNDARY.TRANSFORM]: 0.8, [BOUNDARY.RIFT]: 0.6, [BOUNDARY.RIDGE]: 0.3 };
  const seismic = P.seismic ? 1.8 : 1;
  for (let c = 0; c < N; c++) {
    const k = W.boundary.kind[c], d = W.boundary.dist[c], s = W.boundary.strength[c];
    const q = k ? (0.35 + 0.65 * s) * (kindWeight[k] ?? 0.3) * gauss(d, k === BOUNDARY.TRANSFORM ? 220 : 380) : 0;
    f.quake[c] = clamp((q + 0.04) * seismic, 0, 1);
    f.volcano[c] = clamp(W.volc[c] * (P.volcanic ? 1.4 : 1) * (P.seismic ? 1.3 : 1), 0, 1);
    const flat = smoothstep(0.006, 0.0006, W.slope[c]);
    const lq = Math.log10((W.discharge?.[c] ?? 0) + 1);
    f.flood[c] = land(c) ? clamp(smoothstep(1.5, 4.2, lq) * (0.35 + 0.65 * flat) + (elev[c] < 25 ? 0.15 : 0), 0, 1) : 0;
    // drought: dry-season severity and year-to-year seasonality of rainfall
    let sum = 0, sq = 0, dryMonths = 0;
    for (let m = 0; m < 12; m++) { const p = W.precipM[m * N + c]; sum += p; sq += p * p; if (p < 30 && W.tempM[m * N + c] > 8) dryMonths++; }
    const mean = sum / 12, cv = mean > 0 ? Math.sqrt(Math.max(0, sq / 12 - mean * mean)) / mean : 0;
    const arid = clamp(1 - W.precipAnn[c] / 900, 0, 1);
    f.drought[c] = land(c) ? clamp(0.5 * smoothstep(0.4, 1.6, cv) + 0.5 * arid * (W.precipAnn[c] > 60 ? 1 : 0.4), 0, 1) : 0;
    const fuel = clamp(W.npp[c] / 900, 0, 1), fireBiome = [BIOME['Tropical savanna'], BIOME['Mediterranean woodland'], BIOME['Temperate grassland'], BIOME['Boreal forest (taiga)'], BIOME['Temperate conifer forest'], BIOME['Semi-arid shrubland']].includes(W.biome[c]);
    f.wildfire[c] = land(c) ? clamp(smoothstep(1, 6, dryMonths) * fuel * (fireBiome ? 1 : 0.45), 0, 1) : 0;
    f.landslide[c] = land(c) ? clamp(smoothstep(0.03, 0.13, W.slope[c]) * clamp(W.precipAnn[c] / 1400, 0.2, 1) * (0.5 + f.quake[c]), 0, 1) : 0;
  }
  // tsunamis: waves leave subduction zones and decay with distance across open water, flooding only low coasts
  const sources = [];
  for (let c = 0; c < N; c++) if (W.boundary.edgeKind[c] === BOUNDARY.TRENCH && W.boundary.strength[c] > 0.2 && !land(c)) sources.push(c);
  if (sources.length && P.hasOceans) {
    const run = g.distance(sources, { max: 9000, cost: (a, b, km) => (!land(b) ? km : elev[b] < 35 ? km * 3 : Infinity) });
    for (let c = 0; c < N; c++) {
      if (!land(c) || elev[c] >= 35 || !isFinite(run.dist[c])) continue;
      f.tsunami[c] = clamp(Math.exp(-run.dist[c] / 4500) * 1.3 * (1 - elev[c] / 45), 0, 1);
    }
  }
  // cyclones: warm seas poleward of the equatorial calm, tracking inland with decay
  if (P.hasOceans && P.pressure > 0.3) {
    const gen = [];
    for (let c = 0; c < N; c++) {
      const lat = Math.abs(g.lat[c]) / DEG;
      if (!land(c) && lat > 6 && lat < 24 && W.tempAnn[c] > 25) gen.push(c);
    }
    if (gen.length) {
      const run = g.distance(gen, { max: 3200, cost: (a, b, km) => (land(b) ? km * 4 : km) });
      for (let c = 0; c < N; c++) {
        const d = run.dist[c], lat = Math.abs(g.lat[c]) / DEG;
        if (!isFinite(d) || lat > 40) continue;
        f.cyclone[c] = clamp(Math.exp(-d / 1100) * 0.95 * (P.freakWeather ? 1.5 : 1), 0, 1) * (land(c) ? 1 : 0.8);
      }
    }
  }
  const total = new Float32Array(N), dominant = new Uint8Array(N);
  for (let c = 0; c < N; c++) {
    let keep = 1, best = 0, bv = -1;
    HAZARDS.forEach((h, i) => { const v = f[h.key][c] * h.weight; keep *= 1 - v * 0.85; if (v > bv) { bv = v; best = i; } });
    total[c] = 1 - keep; dominant[c] = best;
  }
  W.hazard = f; W.hazardTotal = total; W.hazardDominant = dominant;
}

/**
 * Roll the disasters a settlement suffers over `years` years from its hazard exposure.
 * @returns {{kind: string, severity: number, key: string}[]}
 */
export function rollDisasters(W, P, rng, cell, years) {
  const out = [];
  const base = { quake: 0.0045, volcano: 0.0012, tsunami: 0.0016, flood: 0.012, cyclone: 0.01, drought: 0.008, wildfire: 0.006, landslide: 0.004 };
  for (const h of HAZARDS) {
    const e = W.hazard[h.key][cell];
    if (e < 0.05) continue;
    const p = 1 - Math.exp(-base[h.key] * years * (e ** 1.5) * 6);
    if (rng.chance(p)) out.push({ key: h.key, kind: h.name, severity: clamp(0.1 + 0.9 * rng.next() ** 1.6 * (0.5 + e), 0.05, 1) });
  }
  return out;
}
