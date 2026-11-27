/** Naming the geography (continents, seas, ranges, rivers, lakes, plates, terrain regions), Perilous sites and summary statistics. */
import { clamp } from '../kernel/math.js';
import { BIOME } from '../data/earth.js';
import { ADJ, NOUN, DISCOVERY, DANGER, IMPRESSION, SENSE, SIGHT, QUESTION } from '../data/perilous.data.js';
import { Language } from '../kernel/lang.js';

export function nameFeatures(W, P, rng) {
  const g = W.grid, N = g.N;
  const lang = W.cultures?.[0]?.lang ?? new Language(rng);
  const L = (kind) => lang.place(kind);
  const features = [];
  const total = g.totalArea;
  const per = 4 ** Math.max(0, g.level - 7); // sizes below are counted in level-7 cells, whatever the mesh
  const land = (c) => !P.hasOceans || W.elev[c] > 0;
  const centreOf = (cells) => {
    let sx = 0, sy = 0, sz = 0;
    for (const c of cells) { sx += g.x[c]; sy += g.y[c]; sz += g.z[c]; }
    const l = Math.hypot(sx, sy, sz) || 1;
    return g.cellOfVec([sx / l, sy / l, sz / l]);
  };
  if (P.hasOceans) {
    const lands = g.components(land).regions.sort((a, b) => b.area - a.area);
    lands.forEach((r, n) => {
      const frac = r.area / total;
      if (frac < 0.0015 && n > 6) return;
      const type = frac > 0.03 ? 'Continent' : frac > 0.004 ? 'Island' : 'Isle';
      const base = L('coast').replace(/\s.*/, '');
      features.push({ type, name: type === 'Continent' ? base : type === 'Island' ? `${base} Island` : `Isle of ${base}`, cell: centreOf(r.cells), area: r.area });
    });
    const seas = g.components((c) => !land(c)).regions.sort((a, b) => b.area - a.area);
    seas.slice(0, 6).forEach((r) => {
      const frac = r.area / total;
      if (frac < 0.002) return;
      const n = L('coast').replace(/\s.*/, '');
      features.push({ type: frac > 0.08 ? 'Ocean' : 'Sea', name: frac > 0.08 ? `${n} Ocean` : `${n} Sea`, cell: centreOf(r.cells), area: r.area });
    });
  }
  const mtn = g.components((c) => W.elev[c] > 1800).regions.sort((a, b) => b.area - a.area).slice(0, 10);
  for (const r of mtn) {
    if (r.cells.length < 3 * per) continue;
    let peak = r.cells[0];
    for (const c of r.cells) if (W.elev[c] > W.elev[peak]) peak = c;
    features.push({ type: 'Mountains', name: `${lang.name()} ${rng.pick(['Mountains', 'Range', 'Spine', 'Heights', 'Teeth', 'Crags'])}`, cell: peak, area: r.area, maxH: W.elev[peak], peakName: `Mount ${lang.name()}` });
  }
  for (const b of (W.basins ?? []).slice(0, 8)) {
    let best = b.outlet, q = 0;
    for (let k = 0; k < 6; k++) { const j = g.nbr[b.outlet * 6 + k]; if (j >= 0 && land(j) && W.discharge[j] > q) { q = W.discharge[j]; best = j; } }
    if (W.discharge[best] < 30) continue;
    features.push({ type: 'River', name: `${lang.name()} River`, cell: best, area: b.area, q: Math.max(W.discharge[best], b.discharge) });
  }
  for (const lk of [...(W.lakes ?? [])].sort((a, b) => b.area - a.area).slice(0, 6)) {
    features.push({ type: lk.type === 'open' ? 'Lake' : lk.type === 'salt lake' ? 'Salt lake' : 'Salt flat', name: `Lake ${lang.name()}`, cell: lk.centre, area: lk.area });
  }
  // terrain regions read off the biomes: great forests, deserts, plains
  const regionKinds = [
    ['Forest', [BIOME['Boreal forest (taiga)'], BIOME['Temperate conifer forest'], BIOME['Temperate broadleaf forest'], BIOME['Temperate rainforest'], BIOME['Tropical rainforest'], BIOME['Tropical seasonal forest']], ['Forest', 'Weald', 'Wood']],
    ['Desert', [BIOME['Hot desert'], BIOME['Cold desert and steppe']], ['Desert', 'Waste', 'Sands']],
    ['Plain', [BIOME['Temperate grassland'], BIOME['Tropical savanna']], ['Plains', 'Steppe', 'Downs']],
    ['Tundra', [BIOME.Tundra, BIOME['Polar desert']], ['Tundra', 'Barrens']],
    ['Swamp', [BIOME['Wetland and swamp']], ['Fen', 'Marsh', 'Mire']],
  ];
  for (const [type, ids, words] of regionKinds) {
    const comps = g.components((c) => ids.includes(W.biome[c])).regions.filter((r) => r.cells.length > 8 * per).sort((a, b) => b.area - a.area).slice(0, 4);
    for (const r of comps) features.push({ type, name: `${lang.name()} ${rng.pick(words)}`, cell: centreOf(r.cells), area: r.area });
  }
  W.plates.forEach((p) => { p.name = `${lang.name()} Plate`; });
  // the works of the planet's past, where they still stand on land
  const works = { 'flood basalt': ['Plateau', ['Traps', 'Steps', 'Plateau']], rift: ['Rift', ['Rift', 'Scar', 'Graben']], 'table mountain': ['Table mountain', ['Table', 'Mesa', 'Tepui']], spire: ['Spire', ['Spire', 'Needle', 'Tower']], pit: ['Pit', ['Pit', 'Maw', 'Hollow']] };
  for (const f of W.landforms ?? []) {
    if (P.hasOceans && W.elev[f.cell] <= 0) continue;
    const [type, words] = works[f.kind];
    features.push({ type, name: `${lang.name()} ${rng.pick(words)}`, cell: f.cell, area: Math.PI * f.radius ** 2 });
  }
  W.features = features;
}

/** Perilous-style sites on the planet, biased by environment, plus a first impression and three hook questions. */
export function perilousSites(W, P, rng, count = 10) {
  const g = W.grid, sites = [], land = [];
  for (let c = 0; c < g.N; c++) if (W.elev[c] > 0 || !P.hasOceans) land.push(c);
  if (!land.length) for (let c = 0; c < g.N; c++) land.push(c);
  const placeName = () => `The ${rng.pick(ADJ)} ${rng.pick(NOUN)}`;
  for (let tries = 0; sites.length < count && tries < count * 30; tries++) {
    const c = rng.pick(land);
    if (sites.some((s) => g.gc(s.cell, c) < 800)) continue;
    const danger = rng.chance(0.5);
    let cat, text;
    if (danger) {
      cat = W.volc[c] > 0.4 || W.elev[c] > 2500 ? 'Hazard' : P.biosphere === 'none' ? rng.pick(['Hazard', 'Entity']) : rng.pick(['Hazard', 'Creature', 'Creature', 'Entity']);
      if (P.radioactive && rng.chance(0.3)) cat = 'Hazard';
      text = rng.pick(DANGER[cat]);
    } else {
      cat = rng.pick(['Anomaly', 'Landmark', 'Salvage']);
      if ((P.ruins > 0 || P.alienRuins > 0) && rng.chance(0.4)) cat = 'Salvage';
      text = rng.pick(DISCOVERY[cat]);
    }
    sites.push({ cell: c, name: placeName(), kind: danger ? 'danger' : 'discovery', cat, text, threat: danger ? rng.pick(['low', 'moderate', 'moderate', 'high', 'deadly']) : null });
  }
  const impression = rng.pick(IMPRESSION).replace('{sense}', rng.pick(SENSE)).replace('{sight}', rng.pick(SIGHT));
  const questions = rng.sample(QUESTION, 3).map((q) => q.replace('{site}', sites.length ? rng.pick(sites).name : 'the ruins'));
  W.perilousSites = sites;
  W.perilous = { impression, questions };
}

export function worldStats(W, P) {
  const g = W.grid, N = g.N;
  let land = 0, tA = 0, ta = 0, pA = 0, maxH = -1e9, minH = 1e9, iceA = 0, forest = 0;
  const share = {};
  for (let c = 0; c < N; c++) {
    const a = g.area[c], isLand = W.elev[c] > 0 || !P.hasOceans;
    ta += a; tA += W.tempAnn[c] * a;
    if (isLand) {
      land += a; pA += W.precipAnn[c] * a;
      if (W.biome[c] >= 5 && W.biome[c] <= 8 || W.biome[c] === 15 || W.biome[c] === 16 || W.biome[c] === 18) forest += a;
      share[W.biome[c]] = (share[W.biome[c]] ?? 0) + a;
    }
    if (W.ice[c]) iceA += a;
    maxH = Math.max(maxH, W.elev[c]); minH = Math.min(minH, W.elev[c]);
  }
  W.stats = {
    landFrac: land / ta, meanTemp: tA / ta, landPrecip: land ? pA / land : 0, maxH, minH, iceFrac: iceA / ta, forestFrac: land ? forest / land : 0, area: ta,
    biomeShare: Object.entries(share).map(([b, a]) => ({ b: +b, f: a / land })).sort((x, y) => y.f - x.f),
    gravity: +(P.radius / 6371).toFixed(2), landArea: land,
  };
  void clamp;
}
