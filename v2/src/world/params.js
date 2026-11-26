/**
 * World parameters: how an SWN write-up (and, optionally, the vault's own record of the world) becomes the physical
 * quantities the simulation runs on. Everything the user can tune in the world form lives here.
 */
import { clamp } from '../kernel/math.js';
import { rng as makeRng } from '../kernel/rng.js';
import { byKey, tagByName, ATMOSPHERE, TEMPERATURE } from '../data/swn.js';
import { SIZE_RADIUS_KM, WATER_LAND_FRACTION, RESOURCE_MULTIPLIER } from '../sector/rows.js';

export const PRESENT_YEAR = 3200;

/** Simulation grid levels of the unified hex grid (cell spacing is for an Earth-sized world). */
export const RESOLUTIONS = [
  { level: 5, label: 'H05 · 10k hexes · 220 km (sketch)' },
  { level: 6, label: 'H06 · 41k hexes · 110 km (draft)' },
  { level: 7, label: 'H07 · 164k hexes · 55 km (full detail)' },
  { level: 8, label: 'H08 · 655k hexes · 28 km (ultra)' },
];

/** The grid level a stored resolution means; widths of the old latitude–longitude lattice are translated. */
export function gridLevel(res) {
  if (res >= 4 && res <= 9) return Math.round(res);
  if (res >= 1024) return 8;
  if (res >= 512) return 7;
  return res >= 32 ? 6 : 7;
}

export function defaultParams() {
  return {
    seed: 'world', name: 'Unnamed', res: 7, radius: 6371, plates: 14, plateSpeed: 1, landFrac: 0.3, tilt: 23.4, dayLength: 24,
    eccentricity: 0.017, erosionIters: 10, erosionStrength: 1, riverDensity: 1, coupled: true, year: PRESENT_YEAR, historyYears: 300,
    atmosphere: 'breathable', temperature: 'temperate', biosphere: 'miscible', population: 'millions', tech: 3, tags: [], wwnTags: [],
    tidalLock: false, star: null, record: null,
    // derived by `applyWorldRules`
    pressure: 1, breathable: true, baseTemp: 0, hasOceans: true, landWater: 1, precipMul: 1,
  };
}

/** Merge the physical effects of a set of world tags (numbers take the maximum, strings the first). */
export function mergeTagEffects(tagNames) {
  const fx = {};
  for (const n of tagNames) {
    const t = tagByName(n);
    if (!t) continue;
    for (const [k, v] of Object.entries(t.fx)) {
      if (typeof v === 'number') fx[k] = Math.max(fx[k] ?? -Infinity, v);
      else fx[k] ??= v;
    }
  }
  return fx;
}

/** Years since planetfall: from the vault's record when given, else about three centuries, later for hostile or small worlds. */
export function planetfallYears(P) {
  const now = P.year || PRESENT_YEAR, pf = P.record?.planetfall;
  if (pf > 0 && pf < now) return clamp(Math.round(now - pf), 30, 800);
  const r = makeRng(`planetfall:${P.seed}`), pop = P.population;
  const base = pop === 'outpost' || pop === 'failed' ? 170 : pop === 'small' ? 250 : 300;
  const harsh = (P.atmosphere !== 'breathable' ? 25 : 0) + (P.temperature === 'burning' || P.temperature === 'frozen' ? 20 : 0);
  return clamp(Math.round((base - harsh + 30 * r.normal()) / 5) * 5, 60, 420);
}

/**
 * Derived settings that follow from the SWN choices and tags. Idempotent: call it again whenever the form changes.
 * @param {ReturnType<typeof defaultParams>} P
 */
export function applyWorldRules(P) {
  P.res = gridLevel(P.res);
  const atm = byKey(ATMOSPHERE, P.atmosphere), tmp = byKey(TEMPERATURE, P.temperature);
  const fx = mergeTagEffects([...P.tags]);
  P.fx = fx;
  P.pressure = atm.pressure;
  P.breathable = atm.breathable;
  P.baseTemp = tmp.base + (P.pressure > 2 ? 6 : 0);
  P.tiltEff = Math.min(80, P.tilt * tmp.tiltMul);
  const thin = P.atmosphere === 'thin';
  P.hasOceans = !(thin || P.temperature === 'burning');
  P.landWater = P.hasOceans ? 1 : thin ? 0 : 0.15;
  P.craters = thin;
  P.domes = !P.breathable || !!fx.domes;
  P.precipMul = fx.precipMul ?? 1;
  if (fx.freakWeather) P.precipMul *= 1.5;
  if (fx.night) P.baseTemp -= 22;
  P.platesEff = fx.freakGeology ? Math.round(P.plates * 1.4) : P.plates;
  P.plateSpeedEff = fx.seismic ? Math.max(P.plateSpeed, 1.6) : P.plateSpeed;
  if (fx.landFrac !== undefined && !P.record) P.landFracTag = fx.landFrac;
  Object.assign(P, {
    freakGeology: !!fx.freakGeology, freakWeather: !!fx.freakWeather, heavyMining: !!fx.heavyMining, goldRush: !!fx.goldRush, seismic: !!fx.seismic,
    radioactive: !!fx.radioactive, badlands: !!fx.badlands || !!fx.terraformFail, hostileBio: !!fx.hostileBio, flying: !!fx.flying, seaCities: !!fx.seaCities,
    urban: !!fx.urban, tomb: !!fx.tomb, doom: !!fx.doom, decline: !!fx.decline, war: fx.war ?? 0, ruins: fx.ruins ?? 0, alienRuins: fx.alienRuins ?? 0,
    night: !!fx.night, government: fx.gov ?? null, resourceMul: 1, volcanic: false, barren: false, popTarget: undefined, regionTarget: 0,
  });
  P.domes ||= !!fx.domes;
  P.exotic = ['Sole Supplier', 'Local Specialty', 'Gold Rush'].some((t) => P.tags.includes(t)) || P.tech >= 5;
  if (P.record) applyRecord(P);
  return P;
}

/** Physical consequences of the vault's own record of the world, applied after the SWN rules. */
function applyRecord(P) {
  const e = P.record;
  if (P.atmosphere !== 'thin' && P.atmosphere !== 'thick') {
    const dm = /^thin$/i.test(e.atmoLabel ?? '') ? 0.5 : { Thin: 0.55, Medium: 1, Dense: 1.7 }[e.atmoDensity];
    if (dm) { P.pressure *= dm; P.baseTemp += (dm - 1) * 4; }
  }
  if (e.toxic) P.breathable = false;
  P.domes ||= !P.breathable || P.temperature === 'burning' || (P.temperature === 'frozen' && e.water === 'None');
  if (e.water === 'None' || e.waterPct === 0) { P.hasOceans = false; P.landWater = P.atmosphere === 'thin' ? 0 : 0.08; }
  else if (P.atmosphere !== 'thin' && P.temperature !== 'burning') P.hasOceans = true;
  const T = e.types ?? [];
  P.volcanic = T.includes('Volcanic');
  if (P.volcanic) P.plateSpeedEff = Math.max(P.plateSpeedEff, 1.4);
  if (T.includes('Arid')) P.precipMul *= 0.45;
  if (T.includes('Arboreal')) P.precipMul *= 1.3;
  if (T.includes('Frozen')) P.baseTemp -= 6;
  P.barren = T.includes('Barren');
  P.resourceMul = (RESOURCE_MULTIPLIER[e.resources] ?? 1) * (T.includes('Metallic') ? 1.5 : 1);
  if (T.includes('Metallic')) P.heavyMining = true;
  if (e.government) P.government = e.government;
  if (e.pop >= 0 && e.pop !== null) P.popTarget = e.pop;
  P.regionTarget = e.regions || 0;
  if (e.bio === 'Hostile') P.hostileBio = true;
}

/** Slider defaults implied by the record (run once when a world is loaded). */
function recordDefaults(P) {
  const e = P.record;
  const rs = SIZE_RADIUS_KM[e.size], rd = e.diameterKm > 0 ? e.diameterKm / 2 : 0;
  P.radius = Math.round(rd && (!rs || (rd > rs / 2.5 && rd < rs * 2.5)) ? rd : rs || P.radius);
  let lf = e.waterPct !== null && e.waterPct !== undefined ? 1 - e.waterPct / 100 : WATER_LAND_FRACTION[e.water];
  if ((e.types ?? []).includes('Oceanic')) lf = Math.min(lf ?? 0.05, 0.06);
  if (lf !== undefined) { P.landFrac = clamp(lf, 0.02, 1); P.landFracTag = P.landFrac; }
  if (e.isMoon) P.dayLength = 40 + makeRng(`moon${P.name}`).next() * 300;
  if ((e.types ?? []).includes('Volcanic')) P.plates = Math.max(P.plates, 16);
}

/**
 * Parameters for an SWN world: the random physical choices the SWN profile leaves open are drawn from the world's seed.
 * @param {object} world a sector world ({name, seed, atmosphere, ..., record?})
 */
export function paramsFromWorld(world) {
  const P = defaultParams(), r = makeRng(`params:${world.seed}`);
  Object.assign(P, {
    seed: world.seed, name: world.name, atmosphere: world.atmosphere, temperature: world.temperature, biosphere: world.biosphere,
    population: world.population, tech: world.tech, tags: [...(world.tags ?? [])], tidalLock: !!world.tidalLock, star: world.star ?? null, record: world.record ?? null,
  });
  P.plates = r.int(9, 20);
  P.landFrac = clamp(0.18 + r.next() * 0.3, 0.05, 0.6);
  P.tilt = clamp(Math.abs(r.normal() * 12 + 22), 0, 60);
  P.dayLength = clamp(10 + Math.abs(r.normal()) * 18, 8, 80);
  P.radius = Math.round(4200 + r.next() * 4000);
  if (P.record) recordDefaults(P);
  P.historyYears = planetfallYears(P);
  return applyWorldRules(P);
}

/** Population range of the world's SWN class, for calibrating the simulated total. */
export function populationTarget(P, popTable, rng) {
  if (P.popTarget >= 0) return P.popTarget;
  const row = byKey(popTable, P.population);
  if (row.max <= 0) return 0;
  return Math.round(Math.exp(Math.log(Math.max(1, row.min)) + rng.next() * (Math.log(row.max) - Math.log(Math.max(1, row.min)))));
}
