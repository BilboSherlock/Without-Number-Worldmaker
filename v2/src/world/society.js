/**
 * Society and economy of a simulated world: land use fed by the people on it, output and demand by Suns of Gold cargo type,
 * GDP, polity strength and diplomacy, religions, and the SWN factions the world's powers amount to.
 */
import { clamp, smoothstep } from '../kernel/math.js';
import { TRADE_TYPES } from '../data/trade.js';
import { BIOME } from '../data/earth.js';
import { genFaction } from '../data/swn.js';
import { density } from './history.js';

export const LAND_USE = ['Wild', 'Urban', 'Cropland', 'Pasture', 'Forest', 'Barren', 'Water', 'Ice'];
const FARM_YIELD = [30, 70, 200, 450, 750, 1000]; // people fed per km² of full cropland at fertility 1, by tech level
const GDP_PER_CAP = [400, 900, 3500, 12000, 30000, 60000];

const GRASS = [BIOME['Temperate grassland'], BIOME['Tropical savanna'], BIOME['Semi-arid shrubland'], BIOME['Cold desert and steppe'], BIOME['Mediterranean woodland']];

export function runSociety(W, P, rng) {
  const g = W.grid, N = g.N, tl = W.techNow ?? P.tech;
  const crop = new Float32Array(N), pasture = new Float32Array(N), urban = new Float32Array(N), use = new Uint8Array(N);
  let cropKm2 = 0, pastureKm2 = 0, forestKm2 = 0, urbanKm2 = 0;
  const farm = FARM_YIELD[clamp(Math.round(tl), 0, 5)];
  for (let c = 0; c < N; c++) {
    const landCell = !P.hasOceans || W.elev[c] > 0;
    if (!landCell) { use[c] = 6; continue; }
    if (W.ice?.[c]) { use[c] = 7; continue; }
    const area = g.area[c], people = W.pop[c];
    const cityHere = W.cityOf[c] >= 0 && W.cities[W.cityOf[c]]?.cell === c ? W.cities[W.cityOf[c]] : null;
    const rural = cityHere ? Math.max(0, people - cityHere.pop) : people;
    const fertile = W.fertility[c] * (W.biome[c] === BIOME['Wetland and swamp'] ? 0.5 : 1);
    if (cityHere) urban[c] = clamp(cityHere.pop / (area * 8000 * (0.4 + tl * 0.25)), 0.01, 0.9);
    const capacity = Math.max(1e-6, farm * (0.1 + fertile));
    crop[c] = clamp(rural / (area * capacity), 0, 0.75) * (P.breathable || P.domes ? 1 : 0.6);
    if (GRASS.includes(W.biome[c]) && rural > 0) pasture[c] = clamp(0.2 * (1 - crop[c]) * clamp(W.npp[c] / 600, 0, 1) * clamp(rural / (area * 3), 0, 1.6), 0, 0.4);
    cropKm2 += crop[c] * area; pastureKm2 += pasture[c] * area; urbanKm2 += urban[c] * area;
    const isForest = W.biome[c] >= 5 && W.biome[c] <= 8 || W.biome[c] === 15 || W.biome[c] === 16 || W.biome[c] === 18;
    if (isForest) forestKm2 += area * (1 - crop[c] - pasture[c]);
    use[c] = urban[c] > 0.3 ? 1 : crop[c] > 0.18 ? 2 : pasture[c] > 0.08 ? 3 : isForest ? 4 : W.biome[c] === BIOME['Barren rock'] || W.biome[c] === BIOME['Hot desert'] ? 5 : 0;
    if (W.biome[c] === BIOME.Lake) use[c] = 6;
  }
  W.landUse = use; W.crop = crop; W.pastureFrac = pasture; W.urbanFrac = urban;

  /* output and demand by cargo type, tons per month */
  const pop = W.totalPop, k = pop / 12;
  const out = Object.fromEntries(TRADE_TYPES.map((t) => [t, 0])), dem = Object.fromEntries(TRADE_TYPES.map((t) => [t, 0]));
  const urbanPop = W.cities.reduce((s, c) => s + (c.alive ? c.pop : 0), 0);
  const tlF = [0.05, 0.12, 0.3, 0.6, 1, 1.6][clamp(Math.floor(tl), 0, 5)];
  const richness = (types) => (W.deposits ?? []).filter((d) => types.includes(d.type)).reduce((s, d) => s + d.richness, 0);
  const ind = (urbanPop / 12) * 0.006 * tlF * (P.fx?.heavyIndustry ? 2 : 1);
  const sealed = !P.breathable;
  const fishing = W.cities.filter((c) => c.alive && c.coastal).reduce((s, c) => s + c.total, 0) * 0.0006;
  out.Agricultural = (cropKm2 * farm * fertAvg(W, crop) * 0.55) / 12 * 0.9 + fishing + forestKm2 * 0.4 / 12;
  out.Livestock = (pastureKm2 * 9 * (tl <= 2 ? 1.4 : 1)) / 12;
  out.Mineral = (richness(['iron', 'copper', 'tin', 'coal', 'oil', 'bauxite', 'salt', 'sulfur', 'geothermal']) * 0.7 + 0.2) * k * 0.025 * (0.3 + tlF) * P.resourceMul;
  out.Rare = (richness(['gold', 'gems', 'diamond', 'nickel', 'uranium', 'lithium', 'rareearth']) * 0.5 + 0.05) * k * 0.0018 * (0.3 + tlF) * P.resourceMul;
  out['Low Tech'] = ind * (tl <= 2 ? 0.6 : 0.15) + k * 0.0005;
  out.Tool = ind * 0.25; out.Consumer = ind * 0.3; out.Vehicle = ind * 0.06;
  if (tl >= 4) { out.Postech = ind * 0.3; out.Medical = ind * 0.05; out.Survival = ind * 0.05 + (sealed ? ind * 0.1 : 0); }
  if (tl >= 4 && P.biosphere !== 'none') out.Biotech = ind * 0.06;
  if (tl >= 5) out.Pretech = ind * 0.04;
  const yard = P.tags?.includes('Major Spaceyard');
  out.Astronautic = yard ? ind * 0.15 : tl >= 4 ? ind * 0.02 : 0;
  out.Military = ind * 0.04 * (P.war > 0 ? 2.5 : 1);
  out.Cultural = k * 0.00008; out.Luxury = k * 0.00002 * (P.tags?.includes('Pleasure World') ? 4 : 1) + out.Rare * 0.05;
  if ((W.ruins ?? []).some((r) => r.kind === 'mandate') || P.tags?.some((t) => ['Pretech Cultists', 'Forbidden Tech', 'Tomb World'].includes(t))) out.Pretech += 60 + (W.ruins?.length ?? 0) * 12;
  if (P.alienRuins > 0 || P.tags?.includes('Primitive Aliens') || P.population === 'alien') out.Alien = 40 + (W.ruins ?? []).filter((r) => r.kind === 'alien').length * 18;
  if (P.tags?.some((t) => t === 'Theocracy' || t === 'Pilgrimage Site')) out.Religious = k * 0.00005;
  const rich = [0.2, 0.35, 0.6, 0.85, 1, 1.3][clamp(Math.floor(tl), 0, 5)];
  const agri = clamp(out.Agricultural / Math.max(1, k * 0.35), 0, 1.6);
  dem.Agricultural = k * 0.35 * Math.max(0.1, 1.05 - agri * 0.6) + k * 0.02; dem.Livestock = k * 0.004 * rich; dem.Mineral = ind * 2.5 + k * 0.002; dem.Rare = ind * 0.25;
  dem['Low Tech'] = k * 0.003; dem.Tool = k * 0.002 * (tl <= 3 ? 1.6 : 1); dem.Consumer = k * 0.003 * rich; dem.Postech = k * 0.0015 * (tl < 4 ? 2 : 1);
  dem.Medical = k * 0.0008 * (tl < 4 ? 2 : 1) * (P.biosphere === 'none' ? 1.5 : 1); dem.Biotech = k * 0.0004 * rich; dem.Luxury = k * 0.0006 * rich * rich; dem.Cultural = k * 0.0003 * rich;
  dem.Survival = k * 0.001 * (sealed ? 6 : 0.3); dem.Military = k * 0.0004 * (P.war > 0 ? 3 : 1); dem.Astronautic = k * 0.0002 * (tl >= 4 ? 1 : 0.3);
  dem.Pretech = k * 0.0001 * rich; dem.Vehicle = k * 0.0005 * rich; dem.Religious = k * 0.0001;
  for (const t of TRADE_TYPES) { out[t] = Math.round(out[t] * (0.9 + 0.2 * rng.next())); dem[t] = Math.round(dem[t] * (0.9 + 0.2 * rng.next())); }

  /* GDP */
  const stab = W.polities.filter((p) => p.alive).reduce((s, p) => s + p.stability * p.pop, 0) / Math.max(1, W.polities.filter((p) => p.alive).reduce((s, p) => s + p.pop, 0));
  const perCap = GDP_PER_CAP[clamp(Math.round(tl), 0, 5)] * (0.6 + 0.4 * (urbanPop / Math.max(1, pop))) * (0.8 + 0.4 * (Number.isFinite(stab) ? stab : 0.6));
  const gdp = pop * perCap;
  W.economy = { output: out, demand: dem, gdp, gdpPerCap: perCap, integration: 1, source: 'simulation', landUse: { cropKm2, pastureKm2, forestKm2, urbanKm2 }, tradeTypes: TRADE_TYPES };

  /* polities: strength, diplomacy, religion */
  const live = W.polities.filter((p) => p.alive);
  for (const p of live) {
    p.gdp = (p.pop ?? 0) * perCap;
    p.military = clamp((p.pop / Math.max(1, pop)) * 1.2 + (P.war > 0 ? 0.25 : 0) + ((p.like ?? p.government) === 'Military junta' ? 0.3 : 0) + rng.next() * 0.1, 0.02, 1);
    p.area = 0;
  }
  for (let c = 0; c < N; c++) { const o = W.owner[c]; if (o >= 0 && W.polities[o]) W.polities[o].area += g.area[c]; }
  W.diplomacy = diplomacy(W, live, rng);
  W.religions = religions(W);
  W.factions = deriveFactions(W, P, rng);
}

function fertAvg(W, crop) {
  let s = 0, a = 0;
  for (let c = 0; c < W.grid.N; c++) if (crop[c] > 0.01) { s += W.fertility[c] * crop[c]; a += crop[c]; }
  return a ? 0.3 + 0.9 * (s / a) : 0.5;
}

/** Relations between living polities: rivalry from past wars and closeness, kinship from shared culture or religion. */
function diplomacy(W, live, rng) {
  const g = W.grid, rel = [];
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const a = live[i], b = live[j];
    const ca = W.cities[a.capital], cb = W.cities[b.capital];
    if (!ca || !cb) continue;
    const dist = g.gc(ca.cell, cb.cell);
    const wars = W.wars.filter((w) => (w.a === a.id && w.b === b.id) || (w.a === b.id && w.b === a.id));
    const ongoing = wars.some((w) => w.end === null);
    const kin = (W.cultures[a.culture].religionName === W.cultures[b.culture].religionName ? 0.3 : 0) + (a.culture === b.culture ? 0.25 : 0) + (a.parent === b.id || b.parent === a.id ? 0.2 : 0);
    const score = clamp(0.1 + kin - 0.18 * wars.length - (ongoing ? 0.7 : 0) + (rng.next() - 0.5) * 0.2 - (dist < 1200 ? 0.05 : 0), -1, 1);
    rel.push({ a: a.id, b: b.id, score, label: ongoing ? 'at war' : score < -0.25 ? 'hostile' : score < 0.05 ? 'wary' : score < 0.4 ? 'cordial' : 'allied', wars: wars.length, distance: Math.round(dist) });
  }
  return rel;
}

function religions(W) {
  const byName = new Map();
  for (const c of W.cities) {
    if (!c.alive) continue;
    const cul = W.cultures[c.culture], r = byName.get(cul.religionName) ?? { name: cul.religionName, type: cul.religion.type, gods: cul.religion.gods, adherents: 0, cultures: new Set() };
    r.adherents += c.total; r.cultures.add(cul.name); byName.set(cul.religionName, r);
  }
  return [...byName.values()].map((r) => ({ ...r, cultures: [...r.cultures] })).sort((a, b) => b.adherents - a.adherents);
}

const FACTION_TAG_BY_GOV = {
  Theocracy: 'Theocratic', 'Military junta': 'Warlike', 'Corporate oligarchy': 'Plutocratic', Technocracy: 'Technical Expertise', 'Merchant republic': 'Plutocratic',
  'Hereditary monarchy': 'Deep Rooted', 'Feudal confederation': 'Deep Rooted', 'Tribal confederacy': 'Savage', 'Anarchic commune': 'Secretive', 'One-party state': 'Planetary Government',
  'Parliamentary republic': 'Planetary Government', 'Colonial administration': 'Colonists',
};

/** SWN factions the world's powers amount to: the largest polities, the dominant faith, and the colonists' patron. */
function deriveFactions(W, P, rng) {
  const live = W.polities.filter((p) => p.alive).sort((a, b) => b.pop - a.pop).slice(0, 6);
  const out = [];
  live.forEach((p, i) => {
    const F = genFaction(rng.fork(`faction${p.id}`), p.name, { size: i === 0 ? 'great' : i < 3 ? 'major' : 'minor', tag: FACTION_TAG_BY_GOV[p.like ?? p.government] ?? 'Planetary Government', homeworld: W.cities[p.capital]?.name });
    F.kind = 'polity'; F.polity = p.id;
    out.push(F);
  });
  const rel = W.religions?.[0];
  if (rel && P.population !== 'failed') {
    const F = genFaction(rng.fork('faith'), rel.name, { size: 'minor', tag: 'Fanatical', homeworld: W.cities.find((c) => c.alive)?.name });
    F.kind = 'religion'; out.push(F);
  }
  if (W.patron) {
    const F = genFaction(rng.fork('patron'), W.patron.name, { size: 'minor', tag: 'Colonists', homeworld: W.cities[0]?.name });
    F.kind = 'patron'; out.push(F);
  }
  return out;
}

export { density, smoothstep };
