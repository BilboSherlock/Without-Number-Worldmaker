/**
 * Surface map layers. Each layer turns a simulated world into one RGBA colour per cell, plus a legend. `smooth` layers are
 * blended between cells (continuous fields); the rest are categorical and read with a warped nearest-cell lookup.
 */
import { clamp, lerp } from '../kernel/math.js';
import { BIOMES, KOPPEN, SOILS, ROCKS, HOLDRIDGE_REGIONS, HOLDRIDGE_PROVINCES, PIGMENTS, BIOME } from '../data/earth.js';
import { HAZARDS } from '../world/hazards.js';
import { coverOf, COVER } from '../surface/cover.js';
import { BOUNDARY, SETTING, SETTING_NAMES } from '../world/tectonics.js';

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/* ---------- colour helpers ---------- */

export const rgb = (hex) => { const n = parseInt(hex.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const hsl = (h, s, l) => {
  h = ((h % 360) + 360) % 360 / 360; s = clamp(s, 0, 1); l = clamp(l, 0, 1);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q, f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
};

/** Piecewise-linear colour ramp from [[value, hex], ...]. */
export function ramp(stops) {
  const s = stops.map(([v, c]) => [v, typeof c === 'string' ? rgb(c) : c]);
  return (v) => {
    if (v <= s[0][0]) return s[0][1];
    for (let i = 1; i < s.length; i++) if (v <= s[i][0]) return mix(s[i - 1][1], s[i][1], (v - s[i - 1][0]) / (s[i][0] - s[i - 1][0]));
    return s.at(-1)[1];
  };
}

const HYPSO = ramp([[-8000, '#0b2447'], [-3500, '#14467a'], [-800, '#2b7ab5'], [-60, '#6fb4d8'], [0, '#bfe1b0'], [60, '#a8d08d'], [500, '#d6c58a'], [1500, '#b89564'], [3000, '#8f6f55'], [4800, '#eeeeee'], [8000, '#ffffff']]);
const TEMP = ramp([[-50, '#4b2d7f'], [-30, '#3a5fcd'], [-10, '#5fa8e8'], [0, '#bfe6f5'], [10, '#bfe08a'], [20, '#f2d05a'], [30, '#f08a3c'], [45, '#c2261e'], [70, '#600a12']]);
const PRECIP = ramp([[0, '#d9b36a'], [150, '#e9d89a'], [500, '#a8d58a'], [1000, '#4fae6e'], [2000, '#2a7fb5'], [3500, '#37409e'], [6000, '#5b1f7a']]);
const SST = ramp([[-6, '#2c4fd0'], [-2, '#68a2ee'], [0, '#c9d6e0'], [2, '#f0b66a'], [6, '#c9302c']]);
const HEAT = ramp([[0, '#10151c'], [0.25, '#3a1e6e'], [0.5, '#a3265c'], [0.75, '#e8742a'], [1, '#fff2a0']]);
const GREENS = ramp([[0, '#2a2b2e'], [0.2, '#6b6a3a'], [0.5, '#5f9a3e'], [1, '#157a3a']]);
const OCEAN_DEPTH = ramp([[-8000, '#06162e'], [-4000, '#0e3463'], [-1000, '#2569a3'], [-100, '#58a7d1'], [0, '#8fd0e6']]);
export const oceanColor = (e) => OCEAN_DEPTH(e);

/** Colour of a categorical id from a palette, with a stable pseudo-random fallback. */
const catColor = (id) => hsl(id * 137.5, 0.55, 0.52);

function fill(W, fn) {
  const N = W.grid.N, out = new Uint8ClampedArray(N * 4);
  for (let c = 0; c < N; c++) { const col = fn(c); out[c * 4] = col[0]; out[c * 4 + 1] = col[1]; out[c * 4 + 2] = col[2]; out[c * 4 + 3] = 255; }
  return out;
}
const isLand = (W, c) => !W.params.hasOceans || W.elev[c] > 0;
const monthly = (W, field, c, month) => { const N = W.grid.N; if (month >= 0 && W[field]) return W[field][month * N + c]; let s = 0; if (!W[field]) return 0; for (let m = 0; m < 12; m++) s += W[field][m * N + c]; return field === 'precipM' ? s : s / 12; };

function starClass(P) {
  const n = (P.star?.name ?? '').toLowerCase();
  return n.includes('red') ? 'red' : n.includes('orange') ? 'orange' : n.includes('white') || n.includes('blue') || n.includes('giant') ? 'white' : 'yellow';
}

/* ---------- the satellite layer: true colour from the simulations ---------- */

function satellite(W, month) {
  const P = W.params, N = W.grid.N, sc = starClass(P), pigments = PIGMENTS[sc];
  const pig = rgb(pigments[(P.seed.length + P.seed.charCodeAt(0)) % pigments.length][1]);
  const terran = [rgb('#2e7a38'), rgb('#4f9a3a')];
  return fill(W, (c) => {
    const e = W.elev[c];
    if (!isLand(W, c)) {
      let col = oceanColor(e);
      const warm = clamp((W.tempAnn[c] - 22) / 8, 0, 1) * clamp((e + 200) / 200, 0, 1);
      col = mix(col, rgb('#2bc2b8'), warm * 0.55);
      if (W.npp && W.sstAnom) col = mix(col, rgb('#2f8f6b'), clamp(W.sstAnom[c] < -2 ? 0.25 : 0, 0, 0.3));
      const ice = month >= 0 ? (W.seaIce[c] >> month) & 1 : popcount(W.seaIce[c]) >= 6;
      return ice ? mix(col, rgb('#e8f0f6'), 0.85) : col;
    }
    const biome = W.biome[c];
    if (biome === BIOME.Lake) return rgb('#3f7fb8');
    if (biome === BIOME['Salt flat']) return rgb('#ece4d2');
    if (biome === BIOME['Volcanic field']) return rgb('#3d3835');
    const rock = rgb(ROCKS[W.rock[c]].color), soil = rgb(SOILS[W.soil[c]].color);
    let ground = mix(rock, soil, 0.55);
    if (W.params.pressure < 0.05) ground = mix(rock, rgb('#6e6a64'), 0.5);
    let veg = BIOMES[biome]?.veg ?? 0;
    veg *= clamp(W.npp[c] / 700, 0.15, 1.15);
    if (month >= 0) { const t = W.tempM[month * W.grid.N + c], p = W.precipM[month * W.grid.N + c]; veg *= clamp((t + 2) / 14, 0.1, 1) * clamp(0.5 + p / 90, 0.35, 1); }
    let col = ground;
    if (veg > 0.01) {
      const tone = BIOMES[biome]?.forest ? 0.2 : 0.6;
      let leaf = mix(terran[0], terran[1], tone);
      if (W.alienMask[c]) leaf = pig;
      else if (P.biosphere === 'microbial') leaf = rgb('#9a5f45');
      col = mix(ground, leaf, clamp(veg, 0, 0.92));
      if (BIOMES[biome]?.forest) col = mix(col, [20, 60, 30], 0.25);
    }
    if (W.ice[c]) col = rgb('#f1f6fa');
    else {
      const snow = month >= 0 ? (W.snow[c] >> month) & 1 : popcount(W.snow[c]) >= 8;
      if (snow) col = mix(col, rgb('#f2f7fb'), 0.8);
    }
    if (W.params.pressure >= 0.05) col = mix(col, rgb('#9db8d6'), 0.05); // a breath of atmospheric haze
    return col;
  });
}

function popcount(v) { let n = 0; while (v) { n += v & 1; v >>= 1; } return n; }

/* ---------- layer definitions ---------- */

const rampLegend = (stops, unit, fmt) => ({ type: 'ramp', stops: stops.map(([v, c]) => [v, c]), unit, fmt });
const catLegend = (items) => ({ type: 'cat', items });

const hazardLayers = HAZARDS.map((hz) => ({
  id: `haz-${hz.key}`, name: `Hazard: ${hz.name.toLowerCase()}`, group: 'Hazards', smooth: true, ocean: 'dim', shade: 0.45,
  colors: (W) => fill(W, (c) => (isLand(W, c) || hz.key === 'tsunami' ? HEAT(W.hazard[hz.key][c]) : [20, 28, 40])),
  legend: () => rampLegend([[0, '#10151c'], [0.5, '#a3265c'], [1, '#fff2a0']], 'exposure', (v) => v.toFixed(1)),
}));

/** Colour of a belt by the square root of the million years it has been quiet. */
const BELT_AGE = ramp([[0, '#ff5a3c'], [10, '#ffb347'], [20, '#c9d36a'], [32, '#5fb0a0'], [44, '#6a7fc0']]);

export const LAYERS = [
  { id: 'satellite', name: 'Satellite (true colour)', group: 'Appearance', smooth: true, monthly: true, ocean: 'layer', shade: 0.85, colors: (W, m) => satellite(W, m),
    legend: (W) => ({ type: 'note', text: W.params.biosphere === 'immiscible' || W.params.biosphere === 'hybrid' ? `Native flora is ${PIGMENTS[starClass(W.params)][0][0]}-toned under this star; terran crops show green.` : 'Colour from bedrock, soil, vegetation, snow and ocean depth.' }) },
  { id: 'elevation', name: 'Elevation and bathymetry', group: 'Terrain', smooth: true, ocean: 'layer', shade: 1, colors: (W) => fill(W, (c) => HYPSO(W.elev[c])),
    legend: () => rampLegend([[-8000, '#0b2447'], [-800, '#2b7ab5'], [0, '#bfe1b0'], [1500, '#b89564'], [4800, '#eeeeee']], 'm', (v) => `${Math.round(v)}`) },
  { id: 'plates', name: 'Tectonic plates and boundaries', group: 'Terrain', smooth: false, ocean: 'layer', shade: 0.3,
    colors: (W) => fill(W, (c) => { const base = hsl(W.plate[c] * 47 + 20, 0.4, W.crust[c] ? 0.5 : 0.34); const k = W.boundary.kind[c], d = W.boundary.dist[c]; if (k && d < 70) return mix(base, [255, 255, 255], 0.55); return base; }),
    legend: (W) => catLegend(W.plates.slice(0, 12).map((p) => [`${p.name ?? `Plate ${p.id}`}${p.continental ? ' (continental)' : ''}`, hsl(p.id * 47 + 20, 0.4, p.continental ? 0.5 : 0.34)])) },
  { id: 'crust', name: 'Crust type and setting', group: 'Terrain', smooth: false, ocean: 'layer', shade: 0.4,
    colors: (W) => fill(W, (c) => rgb(['#14467a', '#2b7ab5', '#c9a35e', '#a8b27a', '#8a4b3c', '#d36b2e', '#b0577a', '#7a3aa8', '#071d3a', '#4a8fd0'][W.setting[c]])),
    legend: () => catLegend(SETTING_NAMES.map((n, i) => [n, rgb(['#14467a', '#2b7ab5', '#c9a35e', '#a8b27a', '#8a4b3c', '#d36b2e', '#b0577a', '#7a3aa8', '#071d3a', '#4a8fd0'][i])])) },
  { id: 'belts', name: 'Mountain belts by age', group: 'Terrain', smooth: false, ocean: 'dim', shade: 0.9,
    colors: (W) => fill(W, (c) => { const i = W.beltOf?.[c] ?? -1; return i >= 0 && W.beltDist[c] < W.belts[i].reach ? BELT_AGE(Math.sqrt(W.belts[i].quietMyr)) : rgb('#3a3f47'); }),
    legend: () => rampLegend([[0, '#ff5a3c'], [10, '#ffb347'], [20, '#c9d36a'], [32, '#5fb0a0'], [44, '#6a7fc0']], 'Myr quiet', (v) => (v ? `${Math.round((v * v) / 100) / 10}k+` : 'now')) },
  { id: 'volcanism', name: 'Volcanism and orogeny', group: 'Terrain', smooth: true, ocean: 'dim', shade: 0.6,
    colors: (W) => fill(W, (c) => { const o = W.setting[c] === SETTING.OROGEN ? 0.55 : 0; return HEAT(clamp(Math.max(W.volc[c], o + W.boundary.strength[c] * 0.2 * (W.boundary.kind[c] === BOUNDARY.COLLISION ? 1 : 0)), 0, 1)); }),
    legend: () => rampLegend([[0, '#10151c'], [0.5, '#a3265c'], [1, '#fff2a0']], 'activity', (v) => v.toFixed(1)) },
  { id: 'temperature', name: 'Temperature', group: 'Climate', smooth: true, monthly: true, ocean: 'layer', shade: 0.35, colors: (W, m) => fill(W, (c) => TEMP(monthly(W, 'tempM', c, m))),
    legend: () => rampLegend([[-50, '#4b2d7f'], [-10, '#5fa8e8'], [10, '#bfe08a'], [30, '#f08a3c'], [60, '#600a12']], '°C', (v) => `${Math.round(v)}`) },
  { id: 'precipitation', name: 'Precipitation', group: 'Climate', smooth: true, monthly: true, ocean: 'layer', shade: 0.3, colors: (W, m) => fill(W, (c) => PRECIP(m >= 0 ? monthly(W, 'precipM', c, m) * 12 : W.precipAnn[c])),
    legend: () => rampLegend([[0, '#d9b36a'], [500, '#a8d58a'], [1000, '#4fae6e'], [2000, '#2a7fb5'], [6000, '#5b1f7a']], 'mm/yr (monthly ×12)', (v) => `${Math.round(v)}`) },
  { id: 'sst', name: 'Sea-surface temperature anomaly', group: 'Climate', smooth: true, ocean: 'layer', shade: 0.3, colors: (W) => fill(W, (c) => (isLand(W, c) ? mix(rgb('#2a2d33'), SST(W.sstAnom[c] * 2), 0.4) : SST(W.sstAnom[c]))),
    legend: () => rampLegend([[-6, '#2c4fd0'], [0, '#c9d6e0'], [6, '#c9302c']], 'K', (v) => v.toFixed(0)) },
  { id: 'cyclone', name: 'Tropical cyclone exposure', group: 'Hazards', smooth: true, ocean: 'dim', shade: 0.4, colors: (W) => fill(W, (c) => HEAT(W.hazard.cyclone[c])), legend: () => rampLegend([[0, '#10151c'], [0.5, '#a3265c'], [1, '#fff2a0']], 'exposure', (v) => v.toFixed(1)) },
  { id: 'hazard', name: 'Natural hazard exposure', group: 'Hazards', smooth: true, ocean: 'dim', shade: 0.45, colors: (W) => fill(W, (c) => (isLand(W, c) ? HEAT(W.hazardTotal[c]) : [18, 26, 38])), legend: () => rampLegend([[0, '#10151c'], [0.5, '#a3265c'], [1, '#fff2a0']], 'combined exposure', (v) => v.toFixed(1)) },
  { id: 'hazard-dominant', name: 'Dominant natural hazard', group: 'Hazards', smooth: false, ocean: 'dim', shade: 0.4,
    colors: (W) => fill(W, (c) => (isLand(W, c) ? mix(rgb('#20262e'), rgb(HAZARDS[W.hazardDominant[c]].color), clamp(W.hazardTotal[c] * 1.6, 0.15, 1)) : [18, 26, 38])),
    legend: () => catLegend(HAZARDS.map((h) => [h.name, rgb(h.color)])) },
  ...hazardLayers,
  { id: 'koppen', name: 'Köppen climate', group: 'Climate', smooth: false, ocean: 'dim', shade: 0.4, colors: (W) => fill(W, (c) => (isLand(W, c) ? rgb(KOPPEN[W.koppen[c]].color) : [18, 26, 38])),
    legend: (W) => catLegend(presentIds(W, W.koppen).map((i) => [`${KOPPEN[i].code} ${KOPPEN[i].name}`, rgb(KOPPEN[i].color)])) },
  { id: 'holdridge', name: 'Holdridge life zones', group: 'Climate', smooth: false, ocean: 'dim', shade: 0.4,
    colors: (W) => fill(W, (c) => { if (!isLand(W, c)) return [18, 26, 38]; const z = W.holdridge[c], region = z >> 3, prov = z & 7; return hsl(210 - region * 38, 0.55, 0.3 + prov * 0.055); }),
    legend: () => ({ type: 'note', text: `Hue is biotemperature (${HOLDRIDGE_REGIONS.join(' → ')}); lightness is humidity (${HOLDRIDGE_PROVINCES[0]} → ${HOLDRIDGE_PROVINCES.at(-1)}).` }) },
  { id: 'cover', name: 'Land cover (solved hexes)', group: 'Life', smooth: false, ocean: 'layer', shade: 0.6,
    // from orbit, what the environment makes likeliest in each hex; closer in, every hex is solved against its neighbours
    colors: (W) => { const cover = coverOf(W), g = W.grid; return fill(W, (c) => rgb(COVER[cover.environment([g.x[c], g.y[c], g.z[c]], g.level).cls][1])); },
    legend: () => catLegend(COVER.map(([n, c]) => [n, rgb(c)]).filter((_, i) => ![0, 2, 4].includes(i))) },
  { id: 'biomes', name: 'Biomes', group: 'Life', smooth: false, ocean: 'layer', shade: 0.6, colors: (W) => fill(W, (c) => rgb(BIOMES[W.biome[c]].color)),
    legend: (W) => catLegend(presentIds(W, W.biome).map((i) => [BIOMES[i].name, rgb(BIOMES[i].color)])) },
  { id: 'npp', name: 'Net primary productivity', group: 'Life', smooth: true, ocean: 'dim', shade: 0.4, colors: (W) => fill(W, (c) => (isLand(W, c) ? GREENS(clamp(W.npp[c] / 1500, 0, 1)) : [18, 26, 38])),
    legend: () => rampLegend([[0, '#2a2b2e'], [0.5, '#5f9a3e'], [1, '#157a3a']], 'g/m²/yr (×1500)', (v) => `${Math.round(v * 1500)}`) },
  { id: 'bedrock', name: 'Bedrock geology', group: 'Earth', smooth: false, ocean: 'dim', shade: 0.6, colors: (W) => fill(W, (c) => (isLand(W, c) ? rgb(ROCKS[W.rock[c]].color) : [18, 26, 38])),
    legend: (W) => catLegend(presentIds(W, W.rock).map((i) => [ROCKS[i].name, rgb(ROCKS[i].color)])) },
  { id: 'soils', name: 'Soil orders', group: 'Earth', smooth: false, ocean: 'dim', shade: 0.5, colors: (W) => fill(W, (c) => (isLand(W, c) ? rgb(SOILS[W.soil[c]].color) : [18, 26, 38])),
    legend: (W) => catLegend(presentIds(W, W.soil).map((i) => [SOILS[i].name, rgb(SOILS[i].color)])) },
  { id: 'fertility', name: 'Soil fertility', group: 'Earth', smooth: true, ocean: 'dim', shade: 0.4, colors: (W) => fill(W, (c) => (isLand(W, c) ? GREENS(W.fertility[c]) : [18, 26, 38])),
    legend: () => rampLegend([[0, '#2a2b2e'], [0.5, '#5f9a3e'], [1, '#157a3a']], 'fertility', (v) => v.toFixed(1)) },
  { id: 'habitability', name: 'Habitability', group: 'Society', smooth: true, ocean: 'dim', shade: 0.4, colors: (W) => fill(W, (c) => (isLand(W, c) ? HEAT(clamp(W.habitability[c] * 1.5, 0, 1)) : [18, 26, 38])),
    legend: () => rampLegend([[0, '#10151c'], [0.5, '#a3265c'], [1, '#fff2a0']], 'habitability', (v) => (v / 1.5).toFixed(1)) },
  { id: 'population', name: 'Population density', group: 'Society', smooth: true, ocean: 'dim', shade: 0.35,
    colors: (W) => fill(W, (c) => { if (!isLand(W, c)) return [18, 26, 38]; const d = W.pop[c] / (W.grid.area[c] || 1); return HEAT(clamp(Math.log10(d * 1000 + 1) / 4.5, 0, 1)); }),
    legend: () => rampLegend([[0, '#10151c'], [0.5, '#a3265c'], [1, '#fff2a0']], 'people per km² (log)', (v) => `${Math.round(10 ** (v * 4.5) / 1000)}`) },
  { id: 'political', name: 'Political', group: 'Society', smooth: false, ocean: 'dim', shade: 0.5,
    colors: (W) => fill(W, (c) => { if (!isLand(W, c)) return [18, 26, 38]; const o = W.owner[c]; return o < 0 ? [58, 58, 62] : mix(parseCss(W.polities[o].color), [20, 22, 28], 0.15); }),
    legend: (W) => catLegend(W.polities.filter((p) => p.alive).sort((a, b) => b.pop - a.pop).slice(0, 12).map((p) => [`${p.name} (${p.government})`, parseCss(p.color)])) },
  { id: 'landuse', name: 'Land use', group: 'Society', smooth: false, ocean: 'dim', shade: 0.5,
    colors: (W) => fill(W, (c) => rgb(['#4b5a4a', '#e0506a', '#d9c25a', '#a7c46a', '#2f6e3b', '#9a8f80', '#1c3f6e', '#eef4f8'][W.landUse?.[c] ?? 0])),
    legend: () => catLegend([['Wild', rgb('#4b5a4a')], ['Urban', rgb('#e0506a')], ['Cropland', rgb('#d9c25a')], ['Pasture', rgb('#a7c46a')], ['Forest', rgb('#2f6e3b')], ['Barren', rgb('#9a8f80')], ['Water', rgb('#1c3f6e')], ['Ice', rgb('#eef4f8')]]) },
  { id: 'access', name: 'Travel time to starport', group: 'Society', smooth: true, ocean: 'dim', shade: 0.4,
    colors: (W) => fill(W, (c) => { if (!isLand(W, c)) return [18, 26, 38]; const t = W.transport?.access?.[c]; return Number.isFinite(t) ? HEAT(1 - clamp(Math.log10(t + 1) / 3, 0, 1)) : [30, 30, 34]; }),
    legend: () => rampLegend([[0, '#10151c'], [0.5, '#a3265c'], [1, '#fff2a0']], 'closer is brighter (hours, log)', (v) => `${Math.round(10 ** ((1 - v) * 3))}h`) },
  { id: 'cultures', name: 'Cultures', group: 'Society', smooth: false, ocean: 'dim', shade: 0.5,
    colors: (W) => fill(W, (c) => { if (!isLand(W, c)) return [18, 26, 38]; const k = W.culture[c]; return k < 0 ? [58, 58, 62] : parseCss(W.cultures[k].color); }),
    legend: (W) => catLegend(W.cultures.slice(0, 14).map((k) => [`${k.name} (${k.religionName})`, parseCss(k.color)])) },
  { id: 'radiation', name: 'Radiation', group: 'Hazards', smooth: true, ocean: 'dim', shade: 0.4, available: (W) => !!W.radiation, colors: (W) => fill(W, (c) => HEAT(W.radiation?.[c] ?? 0)),
    legend: () => rampLegend([[0, '#10151c'], [0.5, '#a3265c'], [1, '#fff2a0']], 'level', (v) => v.toFixed(1)) },
];

function presentIds(W, arr) {
  const g = W.grid, area = new Map();
  for (let c = 0; c < g.N; c++) if (isLand(W, c)) area.set(arr[c], (area.get(arr[c]) ?? 0) + g.area[c]);
  return [...area.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k]) => k);
}

function parseCss(color) {
  const m = /hsl\((\d+) (\d+)% (\d+)%\)/.exec(color);
  return m ? hsl(+m[1], +m[2] / 100, +m[3] / 100) : rgb(color);
}

export const layerById = (id) => LAYERS.find((l) => l.id === id) ?? LAYERS[0];
export const availableLayers = (W) => LAYERS.filter((l) => !l.available || l.available(W));

const cache = new WeakMap();
/** RGBA per cell for a layer and month (-1 = annual); cached per world. */
export function layerColors(W, layer, month) {
  let per = cache.get(W);
  if (!per) { per = new Map(); cache.set(W, per); }
  const key = `${layer.id}:${layer.monthly ? month : -1}`;
  if (!per.has(key)) per.set(key, layer.colors(W, layer.monthly ? month : -1));
  return per.get(key);
}

export { lerp };
