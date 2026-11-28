/**
 * The settlement generator: founding, power, economy, people, problems and history of one settlement, from the world it
 * stands on. Every value has a source (session edit, note, inherited, derived, generated) recorded in `S.src`, and every
 * section draws from its own random stream, so regenerating one section leaves the others alone.
 *
 * Profiles: SWN planetary settlement, Distant Lights frontier outpost, WWN regional community, CWN urban city, or a hybrid of
 * modules. Population bands, capacities and coefficients are application estimates, not Without Number rules.
 */
import { RULES, REASONS } from '../data/outpost.js';
import { townIndustries } from './industry.js';
import { touches, harmOf } from '../world/events.js';
import { Rng } from '../kernel/rng.js';
import { Language } from '../kernel/lang.js';
import { clamp, lerp } from '../kernel/math.js';
import * as D from '../data/settlement.data.js';
import { byKey, TAGS, ATMOSPHERE } from '../data/swn.js';
import { WWN } from '../world/wwn.js';

const CLASSES = D.CLASSES;
export { D as TABLES };

/* ---------- themes: how a tag pushes the rest of the generator ---------- */

const THEME_RX = [
  ['crime', /crim|thie|bandit|raider|lawless|corrupt|smuggl|gang|racket|black|pirat|outlaw/],
  ['power', /rul|lord|council|court|heir|inherit|succession|leader|legitima|throne|faction|dueling|contested/],
  ['religion', /faith|priest|theocra|temple|pilgrim|holy|sacred|cult|relig|prophet/],
  ['decline', /decay|fallen|faded|broken|penury|plague|dying|ruin|sinking|doom|despair|neglect|failing|poverty|squat/],
  ['growth', /boom|innovation|new industry|prosper|hub|rush|ambitio|expan|excited/],
  ['war', /war|fortif|martial|rebel|garrison|military|siege|battle|conquer/],
  ['outsiders', /foreign|enclave|xeno|alien|demihuman|neighbo|stranger|immigra|nationalis/],
  ['environment', /terrain|toxic|curse|weather|seismic|radioact|desert|ocean|ice|flood|hostile/],
  ['culture', /cultur|academy|art|caste|custom|tradition|decadent|hedon/],
  ['tech', /tech|infrastructure|working|machine|innovation|data|implant|augment|pretech|robot/],
  ['corporate', /corporat|company|megacorp|scrip|surveillance|transit/],
  ['secrets', /secret|hidden|treacher|enemy within|mask|conspir/],
  ['labour', /work|labou|guild|union|drudg|slave|indentur/],
];
export const themesOf = (name, gloss = '') => { const s = `${name} ${gloss}`.toLowerCase(); return THEME_RX.filter(([, rx]) => rx.test(s)).map(([t]) => t); };
const FANTASY_RX = /magic|sorcer|wizard|demihuman|devil|curse|monstrous|inhuman|blight|working|outsider/i;

const weightOf = (w, code) => w?.[code] ?? 0;
const pickWeighted = (r, items, wf) => {
  const pool = items.map((it) => ({ it, w: Math.max(0, wf(it)) })).filter((x) => x.w > 0);
  return pool.length ? r.weighted(pool).it : r.pick(items);
};
const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
const lc = (s) => String(s).replace(/^./, (c) => c.toLowerCase());
const ucfirst = (s) => String(s).replace(/^./, (c) => c.toUpperCase());

export const classByName = (n) => CLASSES.find((c) => c.n.toLowerCase() === String(n).toLowerCase()) ?? CLASSES.find((c) => c.n.toLowerCase().startsWith(String(n).toLowerCase())) ?? null;
export const classForPop = (pop) => CLASSES.filter((c) => c.form === 'terrain' && pop >= c.lo && pop <= c.hi).sort((a, b) => Math.abs(Math.log(pop / Math.sqrt(a.lo * a.hi))) - Math.abs(Math.log(pop / Math.sqrt(b.lo * b.hi))))[0] ?? CLASSES[0];
export const scaleOf = (pop) => D.SCALES.reduce((s, [name, min]) => (pop >= min ? name : s), 'Tiny');

/**
 * @typedef {object} SettlementInput
 * @property {object} world sector world ({name, tags, tech, atmosphere, population, temperature, biosphere, record?})
 * @property {object} [planet] simulated planet W, when available
 * @property {object} [town] the planet's own settlement this one stands for
 * @property {string} [seed]
 * @property {string} [profile] 'SWN' | 'Distant Lights' | 'WWN' | 'CWN' | 'Hybrid'
 * @property {object} [overrides] user or note values keyed by property (class, pop, government, mood, site, founded, ...)
 * @property {string[]} [locked] properties never regenerated
 * @property {object} [modules] module switches for the Hybrid profile
 * @property {string} [history] 'None' | 'Timeline' | 'Decadal' | 'Five Years' | 'Annual' | '' (automatic)
 */

/** Generate one settlement. Deterministic for the same input. */
export function generateSettlement(input) {
  const { world, planet: W, town } = input;
  const o = input.overrides ?? {}, locked = new Set(input.locked ?? []);
  const seed = input.seed ?? `${world.name}:${town?.name ?? 'new'}`;
  const S = { seed, src: {}, checks: [], world: world.name, planetSimulated: !!W };
  const R = (label) => new Rng(`${seed}:${label}`);
  const set = (key, value, source) => { S[key] = value; S.src[key] = source; return value; };
  const take = (key, gen, derived) => {
    if (o[key] !== undefined && o[key] !== '') return set(key, o[key], o.__source?.[key] ?? 'edited');
    if (town && derived !== undefined) return set(key, derived, 'inherited');
    return set(key, gen(), 'generated');
  };
  const tags = [...(world.tags ?? [])];
  const tl = Math.floor(+world.tech || 0);
  const year = W?.endYear ?? world.record?.year ?? 3200;
  const lang = langFor(W, town, seed);
  const atm = byKey(ATMOSPHERE, world.atmosphere);
  const sealed = !atm.breathable || tags.includes('Bubble Cities');

  /* ----- profile ----- */
  const rp = R('profile');
  // the planetfall colony of this world, if this town is it
  const colony = W?.colony && town && W.colony.town === town.id ? W.colony : null;
  if (colony) S.colony = colony;
  const outpost = colony && (colony.economy.dependsOnPatron || town.pop < 5000); // still an outpost, not yet a town like others
  const autoProfile = () => {
    if (outpost) return 'Distant Lights';
    if (['failed', 'outpost'].includes(world.population) || (sealed && (town?.pop ?? 1e5) < 20000)) return 'Distant Lights';
    if (tl <= 1) return 'WWN';
    if (tl >= 4 && (town?.pop ?? 0) > 150000) return 'CWN';
    return 'SWN';
  };
  const profKey = take('profile', () => (input.profile && D.PROFILES[input.profile] ? input.profile : autoProfile()));
  const profile = D.PROFILES[profKey] ?? D.PROFILES.SWN, code = profile.code;
  const mod = { ...profile.modules, ...(profKey === 'Hybrid' ? input.modules ?? {} : {}) };
  S.modules = mod;

  /* ----- class and population ----- */
  const rc = R('class');
  let cls;
  if (o.class) { cls = classByName(o.class) ?? classForPop(+o.pop || 1000); S.src.class = 'edited'; }
  else if (town) { cls = classForPop(town.pop); S.src.class = 'inherited'; }
  else {
    const worldPop = +(world.record?.pop ?? Infinity);
    const options = CLASSES.filter((c) => tl >= c.tl[0] && tl <= c.tl[1] && c.lo < worldPop * 0.6 && (sealed || (c.form !== 'ring' && c.form !== 'tunnel' && c.form !== 'platform' && c.form !== 'tower') || c.form === 'tower') && (c.form === 'terrain' || tags.includes('Flying Cities') || tags.includes('Seagoing Cities') || tl >= 3));
    cls = pickWeighted(rc, options.length ? options : CLASSES.filter((c) => c.form === 'terrain'), (c) => weightOf(c.w, code));
    S.src.class = 'generated';
  }
  set('class', cls.n, S.src.class);
  S.tier = cls.tier; S.form = cls.form;
  const popGen = () => Math.round(Math.exp(lerp(Math.log(cls.lo), Math.log(cls.hi), clamp(0.5 + rc.normal() * 0.22, 0.02, 0.98))));
  take('population', popGen, town?.pop);
  S.pop = Math.max(1, Math.round(+S.population));
  S.scale = scaleOf(S.pop);

  /* ----- identity ----- */
  const ri = R('identity');
  take('name', () => lang.place('town'), town?.name);
  const founded = take('founded', () => Math.round(year - clamp(Math.round(40 + ri.next() * 260 * clamp(S.pop / 20000, 0.3, 1.4)), 12, W ? W.historyYears : 400)), town?.founded);
  S.founded = Math.round(+founded);
  S.year = year; S.age = Math.max(0, year - S.founded);
  S.src.age = 'derived';
  S.culture = town ? W?.cultures?.[town.culture]?.name ?? '' : '';

  /* ----- site ----- */
  const rs = R('site');
  const siteFromPlanet = () => {
    if (!W || !town) return null;
    const g = W.grid, c = town.cell;
    if (W.setting && W.elev[c] > 2200) return 'Mountain';
    if (town.coastal) return W.discharge?.[c] > (W.riverThreshold ?? 1e9) ? 'River' : 'Coastal';
    if (W.discharge?.[c] > (W.riverThreshold ?? 1e9)) return 'River';
    if (W.biome[c] === 17) return 'Marsh';
    if ([12, 11, 13].includes(W.biome[c])) return 'Desert';
    if ([5, 6, 7, 8, 15, 16, 18].includes(W.biome[c])) return 'Forest';
    if (W.slope[c] > 0.03 || W.elev[c] > 900) return 'Hill';
    void g;
    return 'Plain';
  };
  const hasTag = (t) => tags.includes(t);
  take('site', () => {
    if (cls.form === 'ring') return 'Orbital';
    if (cls.form === 'tunnel') return rs.pick(['Asteroid', 'Underground', 'Cave']);
    if (cls.form === 'platform') return 'Ocean';
    if (hasTag('Oceanic World')) return rs.pick(['Island', 'Coastal', 'Ocean']);
    if (hasTag('Desert World')) return 'Desert';
    return rs.pick(['Coastal', 'River', 'Plain', 'Plain', 'Hill', 'Valley', 'Forest', 'Mountain', 'Plateau']);
  }, siteFromPlanet());
  const site = S.site;
  const cell = town?.cell;
  S.siteDetail = W && town ? {
    elevation: Math.round(W.elev[cell]), climate: W.koppen ? koppenName(W, cell) : '', annualTempC: +W.tempAnn[cell].toFixed(1), rainfallMm: Math.round(W.precipAnn[cell]),
    soil: W.soil ? W.fertility[cell].toFixed(2) : '', hazards: topHazards(W, cell), biome: W.biome[cell],
  } : null;

  /* ----- founding ----- */
  const rf = R('founding');
  const themes = new Set();
  for (const t of tags) { const fx = D.WORLD_TAG_FX[t]; if (fx) fx.th?.forEach((x) => themes.add(x)); }
  const siteFactors = { Coastal: { coast: 2, route: 1 }, River: { water: 2, route: 1.3 }, Hill: { defence: 2 }, Mountain: { defence: 2, resource: 1.5 }, Desert: { resource: 1 }, Marsh: { food: 0.5 }, Plain: { food: 2, route: 1 }, Valley: { shelter: 2, food: 1.5 }, Forest: { resource: 1 } }[site] ?? {};
  // the planetfall town was founded for what its patron sent it to do
  const founding = take('foundingReason', () => pickWeighted(rf, D.FOUNDING, (f) => {
    let w = weightOf(f.w, code);
    for (const [k, v] of Object.entries(f.site)) w *= 1 + (siteFactors[k] ? 0.4 * siteFactors[k] * v : 0);
    for (const t of tags) if (D.WORLD_TAG_FX[t]?.found?.includes(f.n)) w *= 3;
    if (sealed && f.n === 'Agriculture or food production') w *= 0.3;
    if (town?.roles?.includes('mining town') && f.n === 'Resource extraction') w *= 6;
    if (town?.roles?.includes('major port') && f.n === 'Port or transport hub') w *= 6;
    if (town?.roles?.includes('capital') && f.n === 'Political administration') w *= 6;
    if (town?.roles?.includes('pilgrimage centre') && f.n === 'Pilgrimage') w *= 8;
    return w;
  }).n, colony ? REASONS.find((r) => r.id === colony.purposeId)?.founding : undefined);
  const F = D.FOUNDING.find((f) => f.n === founding) ?? D.FOUNDING[0];
  const resourceName = (W && town ? (W.deposits.filter((d) => W.grid.gc(d.cell, town.cell) < 400).sort((a, b) => b.richness - a.richness)[0]?.name?.toLowerCase()) : null) ?? rf.pick(['ore', 'rare metals', 'fuel', 'timber', 'salt', 'water ice', 'minerals']);
  S.purpose = fill(F.purpose, { resource: resourceName, feature: rf.pick(['the old ruin', 'the strange geology', 'the local life', 'an anomaly in the ice']), threat: rf.pick(['raiders', 'a hostile state', 'the plague', 'the patron’s enemies']), ruin: 'the ruins', facility: 'the old depot' });
  S.src.purpose = 'derived';
  take('origin', () => rf.pick(F.origin), colony ? 'Colonial' : undefined);
  S.patron = W?.patron?.name ?? '';

  /* ----- government and power ----- */
  const rg = R('government');
  const polity = W && town && town.polity >= 0 ? W.polities[town.polity] : null;
  const govt = take('government', () => pickWeighted(rg, D.GOVERNMENTS, (g) => {
    let w = weightOf(g.w, code);
    for (const t of tags) { const gv = D.WORLD_TAG_FX[t]?.gov; if (gv && g.n.toLowerCase().includes(gv.toLowerCase().split(' ')[0])) w *= 4; }
    if (hasTag('Theocracy') && /Religious/.test(g.n)) w *= 6;
    if (hasTag('Megacorps') && /Corporate/.test(g.n)) w *= 6;
    if (hasTag('Warlords') && /Military|Clan/.test(g.n)) w *= 4;
    return w;
  }).n, outpost ? RULES.find((r) => r.id === colony.rule).town : polity ? govFromPolity(polity.like ?? polity.government) : undefined); // an outpost keeps its own rule
  const G = D.GOVERNMENTS.find((g) => g.n === govt) ?? D.GOVERNMENTS[0];
  set('leaderTitle', rg.pick(G.titles), 'derived');
  S.legitimacy = rg.pick(D.LEGITIMACY); S.enforcement = G.enforce;
  S.src.legitimacy = 'generated';
  if (polity) S.polity = { name: polity.name, government: polity.government, id: polity.id };

  /* ----- mood and status ----- */
  const rm = R('mood');
  if (outpost) take('mood', () => colony.mood);
  else if (mod.mood) take('mood', () => rm.pick(D.MOODS).n); else S.mood = '';
  take('status', () => rm.pick(['Active', 'Active', 'Active', 'Growing', 'Stable', 'Stable', 'Declining']), town ? (town.alive === false ? 'Abandoned' : 'Active') : undefined);

  /* ----- economy ----- */
  const re = R('economy');
  const indPool = D.INDUSTRIES.filter((i) => tl >= i.tl[0] && tl <= i.tl[1] + 0.5);
  const wanted = new Set(F.ind);
  for (const t of tags) D.WORLD_TAG_FX[t]?.ind?.forEach((i) => wanted.add(i));
  if (S.site === 'Coastal' || S.site === 'Island') wanted.add('Fishing and aquaculture');
  if (town?.roles?.includes('mining town')) wanted.add('Mineral extraction');
  if (town?.roles?.includes('farming centre')) wanted.add('Grain farming');
  if (town?.roles?.includes('major port')) wanted.add('Port services');
  let industries;
  if (W && town) {
    // on a planet a town lives by what the world says it does (settlement/industry.js), the same the sector market counts
    industries = townIndustries(W, town, world);
    S.industryWhy = Object.fromEntries(industries.map((i) => [i.n, i.why]));
  } else {
    industries = [...wanted].map((n) => D.INDUSTRIES.find((i) => i.n === n)).filter((i) => i && tl >= i.tl[0]);
    while (industries.length < clamp(1 + S.tier, 2, 5) && industries.length < indPool.length) {
      const pick = pickWeighted(re, indPool.filter((i) => !industries.includes(i)), (i) => (i.theme === 'trade' || i.theme === 'service' ? 1.4 : 1) * (sealed && i.theme === 'farming' ? 0.2 : 1));
      industries.push(pick);
    }
    industries = industries.slice(0, 6);
  }
  S.industries = industries.map((i) => i.n);
  S.src.industries = o.industries ? 'edited' : 'generated';
  const out = {}, inp = {};
  for (const i of industries) { for (const [k, v] of Object.entries(i.out)) out[k] = (out[k] ?? 0) + v; for (const [k, v] of Object.entries(i.inp)) inp[k] = (inp[k] ?? 0) + v; }
  S.exports = Object.entries(out).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => k);
  S.imports = Object.entries(inp).filter(([k]) => (out[k] ?? 0) < (inp[k] ?? 0)).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => k);
  if (sealed && !S.imports.includes('Survival')) S.imports.push('Survival');
  if (!S.imports.includes('Agricultural') && industries.every((i) => i.theme !== 'farming') && !sealed) S.imports.push('Agricultural');
  S.src.exports = S.src.imports = 'derived';
  // the vault's living standard for the world sets what its towns can afford; without one, technology does
  const living = { Slum: 0.18, Poor: 0.34, Common: 0.55, Good: 0.76 }[world.record?.living];
  S.wealth = clamp((living ?? 0.35 + 0.1 * tl) + 0.08 * (industries.some((i) => i.theme === 'trade') ? 1 : 0) + (re.next() - 0.5) * (living === undefined ? 0.3 : 0.14), 0.05, 0.95);
  S.src.wealth = living === undefined ? 'generated' : 'inherited';
  S.dependence = clamp((profKey === 'Distant Lights' ? 0.55 : 0.15) + (sealed ? 0.2 : 0) + (re.next() - 0.5) * 0.2, 0, 1);

  /* ----- facilities ----- */
  const rfac = R('facilities');
  const facKeys = new Set(['housing', 'water', 'power']);
  for (const i of industries) i.fac.forEach((f) => facKeys.add(f));
  for (const f of town?.facilities ?? []) facKeys.add(f === 'temple' ? 'temple' : f);
  if (S.tier >= 1) ['admin', 'clinic', 'comms', 'sanitation', 'market'].forEach((f) => facKeys.add(f));
  if (S.tier >= 2) ['temple', 'school', 'watch', 'depot'].forEach((f) => facKeys.add(f));
  if (S.tier >= 3) ['hospital', 'barracks', 'court', 'emergency', 'inn', 'warehouse'].forEach((f) => facKeys.add(f));
  // a world the vault calls militaristic or dangerous keeps soldiers and watch in its towns
  const armed = /^(Militaristic|Dangerous)$/i.test(world.record?.posture ?? '');
  if (armed && S.tier >= 1) ['watch', 'barracks'].forEach((f) => facKeys.add(f));
  if (sealed) facKeys.add('lifesupport');
  if (site === 'Coastal' || site === 'Island') facKeys.add('docks');
  if (tags.some((t) => D.WORLD_TAG_FX[t]?.fac)) tags.forEach((t) => { const f = D.WORLD_TAG_FX[t]?.fac; if (f) facKeys.add(f); });
  if (S.pop < 150) ['market', 'temple', 'school', 'hospital', 'court', 'barracks', 'emergency', 'warehouse', 'depot', 'watch'].forEach((f) => facKeys.delete(f));
  // an outpost has the facilities its works list, whatever its size
  if (outpost) {
    const kinds = { residences: 'housing', habBasic: 'housing', habBarracks: 'barracks', microGreenhouse: 'farms', hydroponic: 'farms', roboticFarm: 'farms', commCenter: 'comms', clinic: 'clinic',
      hospital: 'hospital', extractionMinor: 'mine', extractionMajor: 'mine', processorMinor: 'factory', processorMajor: 'factory', armoury: 'armoury', fusionSmall: 'power', fusionLarge: 'power' };
    facKeys.add('housing'); facKeys.add('water'); facKeys.add('warehouse');
    for (const f of (colony.works ?? colony.landing).facilities) if (kinds[f.key]) facKeys.add(kinds[f.key]);
    ({ faith: ['temple'], depot: ['depot', 'fuel'], dig: ['lab'], blacksite: ['lab', 'watch'], garrison: ['barracks', 'watch'], prison: ['watch'], resort: ['inn'] }[colony.purposeId] ?? []).forEach((f) => facKeys.add(f));
  }
  S.facilities = [...facKeys].filter((k) => D.FACILITIES[k]).map((key) => {
    const [category, , purpose, critical] = D.FACILITIES[key];
    const age = rfac.next();
    return { key, name: D.facName ? D.facName(key, tl) : facName(key, tl), category, purpose, critical, condition: D.CONDITIONS[clamp(Math.round(age * 3 + (1 - S.wealth) * 2), 0, 5)], access: rfac.pick(D.ACCESS.slice(0, 3)), capacity: D.CAPACITY[clamp(S.tier, 0, 4)] };
  });
  // a note may require or forbid features, by key or by name
  const matches = (f, list) => list.some((x) => { const q = String(x).toLowerCase(); return f.key === q || f.name.toLowerCase().includes(q); });
  if (o.excludedFeatures?.length) S.facilities = S.facilities.filter((f) => !matches(f, o.excludedFeatures));
  for (const req of o.requiredFeatures ?? []) {
    const q = String(req).toLowerCase(), key = Object.keys(D.FACILITIES).find((k) => k === q || facName(k, tl).toLowerCase().includes(q));
    if (key && !S.facilities.some((f) => f.key === key)) {
      const [category, , purpose, critical] = D.FACILITIES[key];
      S.facilities.push({ key, name: facName(key, tl), category, purpose, critical, condition: 'Serviceable', access: 'Public', capacity: D.CAPACITY[clamp(S.tier, 0, 4)] });
    }
  }
  S.src.facilities = o.facilities ? 'edited' : town?.facilities?.length ? 'inherited' : 'generated';
  S.critical = [...new Set(S.facilities.map((f) => f.critical).filter(Boolean))];
  S.infrastructure = { transport: (D.TRANSPORT[clamp(tl, 0, 4)] ?? D.TRANSPORT[3]).slice(0, 3), power: D.POWER[clamp(tl, 0, 5)] ?? D.POWER[3], water: D.WATER[tl >= 4 ? 'high' : tl >= 2 ? 'mid' : 'low'] };

  /* ----- districts ----- */
  const rd = R('districts');
  const nDistricts = S.tier === 0 ? 1 : clamp(2 + S.tier * 2 + rd.int(0, 2), 2, 14);
  const wantedDistricts = ['Historic core', 'Residential', 'Market'];
  const trade = W && town ? town.trade : null, entrepot = !!trade && (trade.index >= 1.5 || trade.passing >= 0.4);
  if (entrepot && S.tier >= 1) wantedDistricts.push('Warehouse and logistics');
  if (industries.some((i) => i.theme === 'industry' || i.theme === 'extraction')) wantedDistricts.push('Industrial');
  if (facKeys.has('docks') || facKeys.has('port')) wantedDistricts.push('Port or waterfront');
  if (facKeys.has('admin')) wantedDistricts.push('Administrative');
  if (facKeys.has('barracks')) wantedDistricts.push('Military');
  if (facKeys.has('temple')) wantedDistricts.push('Religious');
  if (facKeys.has('lab')) wantedDistricts.push('Academic or research');
  if (mod.corporate) wantedDistricts.push('Corporate');
  const districtTypes = [...new Set(wantedDistricts)];
  while (districtTypes.length < nDistricts) districtTypes.push(pickWeighted(rd, D.DISTRICTS.map((d) => d.n), (n) => (districtTypes.includes(n) ? 0.2 : 1)));
  // the more goods come through, the more of the town is given to selling and storing them
  const traffic = trade ? 1 + Math.min(1.5, trade.passing * 1.5 + Math.max(0, trade.index - 1) * 0.25) : 1;
  const shares = districtTypes.slice(0, nDistricts).map((n) => (n === 'Residential' ? 2.5 : n === 'Informal settlement' || n === 'Slum or neglected district' ? 1.6 : n === 'Historic core' ? 1.4 : n === 'Market' || n === 'Warehouse and logistics' ? traffic : 1) * (0.6 + rd.next()));
  const totalShare = shares.reduce((a, b) => a + b, 0);
  const usedNames = new Set();
  S.districts = districtTypes.slice(0, nDistricts).map((type, i) => {
    const words = D.DISTRICT_WORDS[type] ?? [type];
    let name = rd.pick(words);
    if (usedNames.has(name)) name = `${lang.name()} ${name.replace(/^the /i, '')}`;
    usedNames.add(name);
    const info = D.DISTRICTS.find((d) => d.n === type);
    return { id: i, type, name: ucfirst(name), use: info?.use ?? 'Mixed', near: info?.near ?? 'any', share: shares[i] / totalShare, pop: Math.round(S.pop * shares[i] / totalShare * (type === 'Agricultural' ? 0.5 : 1)), wealth: clamp(S.wealth + (type === 'Slum or neglected district' || type === 'Informal settlement' ? -0.3 : type === 'Corporate' || type === 'Administrative' ? 0.2 : 0) + (rd.next() - 0.5) * 0.25, 0.03, 0.98), controlledBy: '' };
  });
  S.src.districts = o.districts ? 'edited' : 'generated';

  /* ----- people, power, NPCs ----- */
  const rp2 = R('people');
  const socialKey = cls.tier === 0 ? 'camp' : /outpost|camp|station|installation|extraction/i.test(cls.n) ? 'outpost' : S.pop < 2500 ? 'rural' : mod.corporate ? 'corporate' : S.pop < 30000 ? 'town' : 'city';
  const groups = D.SOCIAL[socialKey] ?? D.SOCIAL.town;
  const gShares = groups.map(() => 0.3 + rp2.next());
  const gt = gShares.reduce((a, b) => a + b, 0);
  S.people = groups.map((n, i) => ({ group: n, share: gShares[i] / gt, number: Math.round(S.pop * gShares[i] / gt) }));
  const sectorFactions = (world.record?.factions ?? []).filter((f) => /^Factions\//.test(f.path)).map((f) => f.name);
  const rpow = R('power');
  const localFactions = [];
  const nFac = clamp(1 + S.tier + rpow.int(0, 2), 2, 6);
  const FACTION_WORDS = ['Guild', 'Brotherhood', 'League', 'Company', 'Syndicate', 'Council', 'Circle', 'Watch', 'Union', 'House'];
  for (let i = 0; i < nFac; i++) {
    const t = rpow.pick(['Merchants', 'Workers', 'Founders’ families', 'Clergy', 'Guard', 'Smugglers', 'Technicians', 'Newcomers', 'Farmers', 'Dissidents']);
    localFactions.push({ name: `The ${lang.name()} ${rpow.pick(FACTION_WORDS)}`, kind: t, influence: clamp(Math.round(1 + rpow.next() * 4), 1, 5), wants: rpow.pick(['more say in the council', 'the old ways restored', 'the patron’s attention', 'control of the market', 'revenge for an old wrong', 'to be left alone', 'access to the stores']) });
  }
  S.factions = localFactions.sort((a, b) => b.influence - a.influence);
  S.externalFactions = sectorFactions.length ? sectorFactions : (W?.factions ?? []).slice(0, 3).map((f) => f.name);
  S.src.factions = 'generated';
  const rn = R('npcs');
  const roles = D.NPC_ROLES.slice(0, clamp(5 + S.tier * 2, 5, 12));
  S.npcs = roles.map((role, i) => ({
    name: `${lang.name()} ${lang.name()}`, role: role === 'Formal leader' ? S.leaderTitle : role, motive: rn.pick(D.MOTIVES), concern: rn.pick(D.CONCERNS), attitude: rn.pick(D.ATTITUDES),
    resource: fill(rn.pick(D.RESOURCES), { facility: S.facilities[rn.int(0, S.facilities.length - 1)]?.name?.toLowerCase() ?? 'depot', group: S.people[0]?.group?.toLowerCase() ?? 'the people' }), faction: i < localFactions.length ? localFactions[i].name : '',
  }));
  S.src.npcs = 'generated';

  /* ----- tags (themes) ----- */
  const rt = R('tags');
  S.tags = [];
  const communityPool = (WWN.community ?? []).filter((t) => !(tl >= 3 && FANTASY_RX.test(`${t.name} ${t.summary}`)));
  if (mod.community && communityPool.length) for (const t of rt.sample(communityPool, clamp(1 + S.tier, 1, 3))) S.tags.push({ kind: 'community', name: t.name, summary: t.summary });
  if (town?.communityTag) S.tags.unshift({ kind: 'community', ...town.communityTag });
  if (mod.court && (WWN.court ?? []).length) for (const t of rt.sample(WWN.court, 2)) S.tags.push({ kind: 'court', name: t.name, summary: t.summary });
  if (mod.corporate) for (const t of rt.sample(D.URBAN_TAGS, 2)) S.tags.push({ kind: 'urban', name: t.n, summary: t.g });
  for (const t of tags) { const info = TAGS.find((x) => x.n === t); if (info) S.tags.push({ kind: 'world', name: t, summary: info.d }); }
  for (const t of S.tags) themesOf(t.name, t.summary).forEach((x) => themes.add(x));
  if (S.mood) { const m = D.MOODS.find((x) => x.n === S.mood); if (m) themes.add(m.theme); }
  S.themes = [...themes];

  /* ----- problems, rumours, secrets ----- */
  const rpb = R('problems');
  const vars = {
    industry: lc(S.industries[0] ?? 'trade'), import: lc(S.imports[0] ?? 'supplies'), facility: lc(S.facilities.find((f) => f.critical)?.name ?? 'the works'), faction: S.factions[0]?.name ?? 'a faction',
    patron: S.patron || (S.externalFactions[0] ?? 'the patron'), district: S.districts[1]?.name ?? S.districts[0]?.name ?? 'the old quarter', resource: resourceName, group: lc(S.people[0]?.group ?? 'the settlers'),
    neighbour: town && W ? neighbourName(W, town) : lang.place('town'), hazard: S.siteDetail?.hazards?.[0]?.toLowerCase() ?? 'the weather', critical: S.critical[0] ?? 'water', actual: S.npcs[1]?.name ?? 'the real power', export: lc(S.exports[0] ?? 'goods'), npc: S.npcs[2]?.name ?? 'someone', npc2: S.npcs[3]?.name ?? 'another', event: 'the last disaster',
  };
  const themeOfProblem = (p) => D.PROBLEM_THEME[p.cat] ?? [];
  S.problems = rpb.sample(D.PROBLEMS, D.PROBLEMS.length).map((p) => ({ p, w: 1 + themeOfProblem(p).filter((t) => themes.has(t)).length * 2 + (D.WORLD_TAG_FX && tags.some((t) => D.WORLD_TAG_FX[t]?.prob === p.cat) ? 2 : 0) })).sort((a, b) => b.w + rpb.next() - a.w - rpb.next()).slice(0, clamp(2 + S.tier, 3, 6)).map(({ p }) => ({
    category: p.cat, text: fill(p.t, vars), cause: p.cause, stakeholders: p.stake, consequence: fill(p.cons, vars), resolutions: p.res.map((x) => fill(x, vars)),
  }));
  S.rumours = rpb.sample(D.RUMOURS, 5).map((x) => fill(x, vars));
  S.secrets = rpb.sample(D.SECRETS, 3).map((x) => fill(x, vars));
  S.opportunities = rpb.sample(D.OPPORTUNITIES, 4).map((x) => fill(x, vars));
  S.things = rpb.sample(D.THINGS, 3).map((x) => fill(x, vars));
  S.src.problems = 'generated';

  /* ----- history ----- */
  history(S, input, R('history'), { year, themes, town, W, tl, sealed, lang });
  if (!S.status || S.src.status === 'generated') {
    S.status = S.trend === 'Growing' ? 'Growing' : S.trend === 'Declining' ? 'Declining' : S.status;
  }
  if (o.events?.length) { S.events = o.events.slice().sort((a, b) => a.year - b.year); S.src.events = 'note'; }
  if (o.leader && S.npcs[0]) { S.npcs[0].name = o.leader; S.src.npcs = 'note'; }
  S.planSeed = input.planSeed || S.seed;
  checks(S, world, W, town);
  S.locked = [...locked];
  return S;
}

/* ---------- parts ---------- */

function langFor(W, town, seed) {
  const spec = town && W?.cultures?.[town.culture]?.langSpec;
  if (spec) return Language.fromSpec(spec).drift(new Rng(`${seed}:lang`), 0.05);
  return new Language(new Rng(`${seed}:lang`));
}

const govFromPolity = (g) => ({
  'Colonial administration': 'Colonial governor', 'Hereditary monarchy': 'Aristocratic or hereditary ruler', 'Feudal confederation': 'Aristocratic or hereditary ruler', 'Tribal confederacy': 'Clan or tribal leadership',
  Theocracy: 'Religious authority', 'Merchant republic': 'Merchant council', 'Parliamentary republic': 'Popular assembly', 'Military junta': 'Military commander', Technocracy: 'Technocracy',
  'Corporate oligarchy': 'Corporate management', 'One-party state': 'Government-appointed administrator', 'Anarchic commune': 'Collective or communal administration',
}[g]);

function facName(key, tl) { const f = D.FACILITIES[key]; return f ? f[1][tl >= 4 ? 2 : tl >= 3 ? 1 : 0] : key; }

function koppenName(W, cell) { return W.koppen[cell]; }

function topHazards(W, cell) {
  if (!W.hazard) return [];
  return Object.entries(W.hazard).map(([k, f]) => [k, f[cell]]).filter(([, v]) => v > 0.25).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => ({ quake: 'Earthquakes', volcano: 'Volcanic activity', tsunami: 'Tsunami', flood: 'River floods', cyclone: 'Cyclones', drought: 'Drought', wildfire: 'Wildfire', landslide: 'Landslides' }[k]));
}

function neighbourName(W, town) {
  const g = W.grid, near = (W.aliveCities ?? []).filter((c) => c.id !== town.id).sort((a, b) => g.gc(a.cell, town.cell) - g.gc(b.cell, town.cell))[0];
  return near ? near.name : 'the next valley';
}

/** The settlement's story: a stepped simulation of its population under the events table, or just the planet's own record. */
function history(S, input, r, ctx) {
  const { year, W, town, themes } = ctx;
  const mode = input.history || 'Decadal';
  const step = D.SIM_INTERVALS[mode] ?? 10;
  const events = [], curve = [];
  S.historyMode = mode;
  const age = S.age;
  const state = { pop: Math.max(20, S.pop * (age > 80 ? 0.06 : 0.25)), prosperity: 0.5, stability: 0.65, infra: 0.4, security: 0.4, connectivity: 0.4, dependence: S.dependence, growth: 0.012 };
  // a planet town's wars and disasters are the world's own, and only those
  const onPlanet = !!(town && W);
  const planetEvents = onPlanet ? (W.history ?? []).filter((e) => e.type !== 'founding' && touches(e, town.id)) : [];
  const kindOf = { road: 'economic', disaster: 'disaster', plague: 'disaster', war: 'conflict', secession: 'political', merger: 'political', independence: 'political', conquest: 'conflict', culture: 'social', doom: 'disaster', colony: 'social', politics: 'political' };
  for (const e of planetEvents) events.push({ year: e.year, name: e.text, cat: kindOf[e.type] ?? 'social', source: 'planet', cause: e.hazard ?? '', harm: harmOf(e), severity: e.severity ?? null });
  if (mode === 'None' || age < 3) { S.events = events; S.popCurve = [[S.founded, Math.round(state.pop)], [year, S.pop]]; S.trend = 'Stable'; S.src.events = 'generated'; return; }
  const ev = D.EVENTS.filter((e) => !(onPlanet && (e.cat === 'disaster' || e.cat === 'conflict')) && !(e.need === 'extraction' && !S.industries.some((i) => /ex|mine|ore/i.test(i))) && !(e.need === 'corporate' && !themes.has('corporate')) && !(e.need === 'seismic' && !themes.has('environment')));
  const timelineOnly = mode === 'Timeline';
  const stepYears = timelineOnly ? Math.max(5, Math.round(age / 14)) : step;
  const target = S.pop;
  events.push({ year: S.founded, name: `Founded: ${S.purpose.toLowerCase()}`, cat: 'founding', source: 'generated' });
  for (let y = S.founded + stepYears; y <= year; y += stepYears) {
    // each interval: growth toward a target curve, then maybe an event
    const t = (y - S.founded) / Math.max(1, age);
    const goal = lerp(state.pop, target * (0.2 + 0.8 * t ** 1.3) + 20, 0.25);
    state.pop = Math.max(10, lerp(state.pop, goal, 0.5) * (1 + state.growth * stepYears * (state.prosperity - 0.3) * 0.2));
    state.prosperity = clamp(state.prosperity + (r.next() - 0.5) * 0.06, 0.1, 0.95);
    const p = clamp(0.07 * stepYears, 0.05, 0.7);
    if (r.chance(p)) {
      const e = pickWeighted(r, ev, (x) => x.w * (themes.has('war') && x.cat === 'conflict' ? 2 : 1) * (themes.has('decline') && x.cat === 'disaster' ? 1.6 : 1));
      for (const [k, v] of Object.entries(e.fx)) { if (k === 'popJump') state.pop *= 1 + v; else if (k === 'growth') state.growth += v; else state[k] = clamp((state[k] ?? 0.5) + v, 0, 1); }
      events.push({ year: Math.round(y), name: e.n, cat: e.cat, trace: e.trace, source: 'generated' });
    }
    curve.push([Math.round(y), Math.round(state.pop)]);
  }
  // scale the curve so it ends at the settlement's population, and keep it monotone enough to read
  const last = curve.at(-1)?.[1] || 1, k = S.pop / last;
  S.popCurve = [[S.founded, Math.max(5, Math.round(curve[0]?.[1] * k * 0.4 || 10))], ...curve.map(([y, v]) => [y, Math.max(5, Math.round(v * k))])];
  // a town of a simulated planet grew as the planet's history says it did
  if (town?.curve?.length > 1) {
    const now = town.curve.at(-1)[1] || 1, share = S.pop / now;
    S.popCurve = [[S.founded, Math.max(5, Math.round(town.curve[0][1] * share * 0.4))], ...town.curve.filter(([y]) => y > S.founded).map(([y, v]) => [y, Math.max(5, Math.round(v * share))])];
  }
  const prior = S.popCurve.at(-3)?.[1] ?? S.pop;
  S.trend = S.pop > prior * 1.04 ? 'Growing' : S.pop < prior * 0.96 ? 'Declining' : 'Stable';
  S.events = events.sort((a, b) => a.year - b.year);
  // named phases of its life
  const nPhases = clamp(Math.round(age / 60) + 1, 2, 6);
  S.phases = Array.from({ length: nPhases }, (_, i) => ({ from: Math.round(S.founded + (age * i) / nPhases), phase: i === 0 ? 'Founding' : i === nPhases - 1 ? (S.trend === 'Declining' ? 'Decline' : 'Consolidation') : r.pick(D.PHASES.slice(1, 8)) }));
  S.src.events = town ? 'inherited' : 'generated';
}

/** Warnings for values that cannot all be true. */
function checks(S, world, W, town) {
  const warn = (text) => S.checks.push({ level: 'warning', text });
  const info = (text) => S.checks.push({ level: 'info', text });
  const rec = world.record?.pop;
  if (rec > 0 && S.pop > rec) warn(`The settlement (${S.pop.toLocaleString('en')}) is larger than its whole world (${rec.toLocaleString('en')}).`);
  if (!W) info('The planet has not been simulated in this session: the map has no real ground until it is.');
  if (S.tier >= 3 && !S.facilities.some((f) => f.key === 'hospital')) warn('A city with no hospital.');
  if (S.pop < 150 && S.facilities.some((f) => f.key === 'temple')) warn('A temple in a settlement too small to support one.');
  if (S.form !== 'terrain' && S.site === 'Plain') warn(`A ${S.class.toLowerCase()} cannot stand on a plain.`);
  const tlNow = Math.floor(+world.tech || 0);
  if (tlNow <= 1 && S.facilities.some((f) => ['datacentre', 'fabber', 'lab'].includes(f.key))) warn('A high-technology facility at a low tech level.');
  if (town && !W) warn('This settlement belongs to a planet that has not been simulated.');
  if (S.age > 400) info('This settlement is older than most of the sector.');
}

/* ---------- export ---------- */

const PROPS = ['name', 'profile', 'class', 'population', 'status', 'mood', 'government', 'site', 'founded', 'foundingReason', 'origin'];

export function toYaml(S, withSources = false) {
  const lines = ['---', 'Type: Settlement', `settlementPlanet: "[[${S.world}]]"`, `settlementSeed: ${S.seed}`];
  const q = (v) => (typeof v === 'number' ? v : /[:#\[\]{}"']|^\s|\s$/.test(String(v)) ? JSON.stringify(String(v)) : v);
  const key = { name: 'Name', population: 'settlementPopulation', foundingReason: 'settlementFoundingReason' };
  for (const p of PROPS) {
    if (S[p] === undefined || S[p] === '') continue;
    const k = key[p] ?? `settlement${ucfirst(p)}`;
    lines.push(`${k}: ${q(S[p])}${withSources ? `  # ${S.src[p] ?? 'generated'}` : ''}`);
  }
  if (S.pop) lines.push(`settlementCurrentYear: ${S.year}`);
  if (S.events?.length) { lines.push('settlementHistoricalEvents:'); for (const e of S.events.slice(0, 40)) lines.push(`  - ${JSON.stringify(`${e.year}: ${e.name}`)}`); }
  if (S.locked?.length) lines.push(`settlementLockedProperties: [${S.locked.join(', ')}]`);
  lines.push('---');
  return lines.join('\n');
}

export function toMarkdown(S) {
  const L = [`# ${S.name}`, '', `*${S.class} on ${S.world} — ${S.pop.toLocaleString('en')} people, founded ${S.founded}${S.status ? `, ${S.status.toLowerCase()}` : ''}.*`, ''];
  L.push(`**Profile:** ${D.PROFILES[S.profile]?.label ?? S.profile}  `, `**Government:** ${S.government} (${S.leaderTitle}), legitimacy ${S.legitimacy.toLowerCase()}  `, `**Site:** ${S.site}  `, `**Why it exists:** ${S.purpose}  `);
  if (S.mood) L.push(`**Mood:** ${S.mood}  `);
  L.push('', '## Economy', `Industries: ${S.industries.join(', ')}.`, `Exports: ${S.exports.join(', ') || '—'}. Imports: ${S.imports.join(', ') || '—'}.`, '', '## Districts');
  for (const d of S.districts) L.push(`- **${d.name}** (${d.type}) — about ${d.pop.toLocaleString('en')} people`);
  L.push('', '## People and power');
  for (const p of S.people) L.push(`- ${p.group}: ${Math.round(p.share * 100)}%`);
  for (const f of S.factions) L.push(`- *${f.name}* (${f.kind}, influence ${f.influence}) wants ${f.wants}`);
  L.push('', '## Notable people');
  for (const n of S.npcs) L.push(`- **${n.name}**, ${n.role.toLowerCase()} — motive: ${n.motive}; worried about ${n.concern}; ${n.attitude}.`);
  L.push('', '## Problems');
  for (const p of S.problems) L.push(`- (${p.category}) ${p.text}. Likely cause: ${p.cause}.`);
  L.push('', '## Rumours');
  for (const x of S.rumours) L.push(`- ${ucfirst(x)}.`);
  L.push('', '## History');
  for (const e of S.events ?? []) L.push(`- ${e.year}: ${e.name}`);
  return L.join('\n');
}
