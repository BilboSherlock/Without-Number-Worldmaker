/**
 * What a world trades before any month has passed: its Suns of Gold trade class and tags, and (when no planet simulation
 * exists) a survey estimate of output and demand by cargo type, tons per month, built from the SWN profile and the
 * vault's own record of the world.
 */
import { clamp } from '../kernel/math.js';
import { byKey, POPULATION } from '../data/swn.js';
import { TRADE_TYPES, TRADE_CLASSES, TRADE_TAGS } from '../data/trade.js';

export function populationOf(w) {
  if (w.record?.pop >= 0 && w.record.pop !== null) return w.record.pop;
  if (w.simPop >= 0) return w.simPop;
  const p = byKey(POPULATION, w.population);
  return p.max > 0 ? Math.round(Math.sqrt(Math.max(1, p.min) * p.max)) : 0;
}

export function techOf(w) {
  const m = /TL(\d)/.exec(w.record?.raw?.TL ?? '');
  return m ? +m[1] + (/\+/.test(w.record.raw.TL) ? 0.5 : 0) : +w.tech;
}

/** The trade class of a world: the vault's, or one derived from its tags, population and tech level. */
export function classOf(w) {
  if (TRADE_CLASSES[w.record?.tradeClass]) return w.record.tradeClass;
  const tags = w.tags ?? [], has = (...t) => t.some((x) => tags.includes(x)), tl = +w.tech;
  if (w.population === 'alien' || has('Primitive Aliens', 'Alien Ruins') && tl <= 1) return 'Alien';
  if (has('Tyranny', 'Police State', 'Cybercommunists')) return 'Tyrannical';
  if (has('Warlords', 'Cheap Life', 'Feral World', 'Civil War', 'Badlands World') && tl <= 3) return 'Savage';
  if (has('Pleasure World', 'Immortals', 'Post-Scarcity', 'Utopia')) return 'Decadent';
  if (tl <= 1) return 'Primitive';
  if (has('Trade Hub', 'Exchange Consulate', 'Cultural Power') && tl >= 3) return 'Cosmopolitan';
  if (has('Heavy Industry', 'Major Spaceyard', 'Megacorps', 'Robots') || (tl >= 4 && ['hundreds', 'billions'].includes(w.population))) return 'Industrial';
  if (tl >= 3 && ['millions', 'hundreds', 'billions'].includes(w.population) && has('Local Tech', 'Urbanized Surface')) return 'Cosmopolitan';
  return 'Agricultural';
}

const TAG_MAP = [
  ['Doomed World', 'Dying'], ['Civil War', 'Fractious'], ['Cold War', 'Fractious'], ['Warlords', 'Disorganized'], ['Anarchists', 'Disorganized'], ['Theocracy', 'Theocratic'],
  ['Tyranny', 'Tyrannical'], ['Police State', 'Panopticon'], ['Megacorps', 'Megacorps'], ['Trade Hub', 'Thriving'], ['Xenophobes', 'Xenophobic'], ['Sealed Menace', 'Closed'],
  ['Quarantined World', 'Closed'], ['Secret Masters', 'Secret'], ['Oceanic World', 'Vendor'], ['Heavy Mining', 'Thriving'], ['Restrictive Laws', 'Restricted'],
  ['Pretech Cultists', 'Restricted'], ['Gold Rush', 'Thriving'], ['Primitive Aliens', 'Alien'], ['Feral World', 'Primitive'], ['Out of Contact', 'Opened'], ['Hostile Space', 'Military'],
  ['Pilgrimage Site', 'Theocratic'], ['Badlands World', 'Scarcity'], ['Rigid Culture', 'Communist'], ['Freak Weather', 'Scarcity'], ['Pleasure World', 'Sophisticated'],
];
const RANDOM_TAGS = ['Laissez Faire', 'Thriving', 'Megacorps', 'Kleptocratic', 'Sophisticated', 'Tribute', 'Usurped', 'Military'];

export function tradeTagsOf(w, rng) {
  if (w.record?.tradeTags?.length) {
    const known = w.record.tradeTags.filter((t) => TRADE_TAGS[t]);
    if (known.length) return known;
  }
  const out = [];
  for (const [tag, trade] of TAG_MAP) if ((w.tags ?? []).includes(tag) && !out.includes(trade)) out.push(trade);
  if (!out.length) out.push(rng.pick(RANDOM_TAGS));
  return out.slice(0, 2);
}

/** Survey estimate of output and demand by cargo type, tons per month. */
export function surveyEstimate(w, rng) {
  const pop = populationOf(w), TL = Math.floor(techOf(w)), tags = w.tags ?? [], has = (t) => tags.includes(t);
  const e = w.record ?? {}, types = e.types ?? [];
  const resMul = { Negligible: 0.2, Poor: 0.5, Average: 1, Rich: 1.8, 'Ultra-Rich': 3 }[e.resources] ?? (has('Heavy Mining') ? 2 : 1);
  const bioF = { miscible: 1, hybrid: 0.75, remnant: 0.6, immiscible: 0.25, microbial: 0.12, none: 0.05, engineered: 1.2 }[w.biosphere] ?? 0.8;
  let tempF = { frozen: 0.15, varcold: 0.6, cold: 0.5, temperate: 1, warm: 0.9, varwarm: 0.75, burning: 0.02 }[w.temperature] ?? 0.7;
  const airOK = /breathable|thick/.test(w.atmosphere);
  if (types.includes('Arid')) tempF *= 0.5;
  const tlF = [0.05, 0.12, 0.3, 0.6, 1, 1.6][clamp(TL, 0, 5)];
  const agri = bioF * tempF * (airOK ? 1 : 0.15) * (types.includes('Arboreal') ? 1.2 : 1) * (types.includes('Barren') ? 0.3 : 1), sealed = !airOK || has('Sealed Habitat');
  const out = Object.fromEntries(TRADE_TYPES.map((t) => [t, 0])), dem = Object.fromEntries(TRADE_TYPES.map((t) => [t, 0]));
  const k = pop / 12, cls = classOf(w);
  out.Agricultural = k * 0.4 * agri * (cls === 'Agricultural' ? 2.5 : 1);
  out.Livestock = k * 0.02 * agri;
  out.Mineral = k * 0.03 * resMul * (0.3 + tlF) * (types.includes('Metallic') ? 1.6 : 1) * (types.includes('Volcanic') ? 1.3 : 1);
  out.Rare = k * 0.002 * resMul * (0.3 + tlF);
  const ind = k * 0.004 * tlF * (cls === 'Industrial' ? 2 : 1);
  out['Low Tech'] = ind * (TL <= 2 ? 0.6 : 0.15) + k * 0.0005; out.Tool = ind * 0.25; out.Consumer = ind * 0.3; out.Vehicle = ind * 0.06;
  if (TL >= 4) { out.Postech = ind * 0.3; out.Medical = ind * 0.05; out.Survival = ind * 0.05 + (sealed ? ind * 0.1 : 0); }
  if (TL >= 4 && bioF > 0.1) out.Biotech = ind * 0.06 * bioF;
  if (TL >= 5) out.Pretech = ind * 0.04;
  out.Astronautic = has('Major Spaceyard') ? ind * 0.15 : TL >= 4 ? ind * 0.02 : 0;
  out.Military = ind * 0.04 * (has('Warlords') || has('Civil War') || /War/.test(e.posture ?? '') ? 2.5 : 1);
  out.Cultural = k * 0.00008; out.Luxury = k * 0.00002 * (has('Pleasure World') ? 4 : 1) + out.Rare * 0.05;
  if (has('Alien Ruins') || has('Pretech Cultists') || has('Tomb World') || has('Forbidden Tech')) out.Pretech += 120;
  if (has('Alien Ruins') || has('Primitive Aliens') || w.population === 'alien') out.Alien = 60;
  if (has('Theocracy') || has('Pilgrimage Site')) out.Religious = k * 0.00005;
  const rich = [0.2, 0.35, 0.6, 0.85, 1, 1.3][clamp(TL, 0, 5)] * ({ Slum: 0.5, Poor: 0.75, Common: 1, Good: 1.3, Rich: 1.7 }[e.living] ?? 1);
  dem.Agricultural = k * 0.35 * Math.max(0.05, 1.05 - agri) + k * 0.02; dem.Livestock = k * 0.004 * rich; dem.Mineral = ind * 2.5 + k * 0.002; dem.Rare = ind * 0.25;
  dem['Low Tech'] = k * 0.003; dem.Tool = k * 0.002 * (TL <= 3 ? 1.6 : 1); dem.Consumer = k * 0.003 * rich; dem.Postech = k * 0.0015 * (TL < 4 ? 2 : 1);
  dem.Medical = k * 0.0008 * (TL < 4 ? 2 : 1) * (bioF < 0.5 ? 1.5 : 1); dem.Biotech = k * 0.0004 * rich; dem.Luxury = k * 0.0006 * rich * rich; dem.Cultural = k * 0.0003 * rich;
  dem.Survival = k * 0.001 * (sealed ? 6 : 0.3); dem.Military = k * 0.0004 * (has('Warlords') || has('Civil War') ? 3 : 1); dem.Astronautic = k * 0.0002 * (TL >= 4 ? 1 : 0.3);
  dem.Pretech = k * 0.0001 * rich; dem.Vehicle = k * 0.0005 * rich; dem.Religious = k * 0.0001;
  for (const t of TRADE_TYPES) { out[t] = Math.round(out[t] * (0.75 + 0.5 * rng.next())); dem[t] = Math.round(dem[t] * (0.8 + 0.4 * rng.next())); }
  return { output: out, demand: dem, source: 'survey' };
}

/** What backs a world's currency, in the spirit of the Suns of Gold backing table, chosen from its traits. */
export function currencyBacking(w, rng) {
  const tags = w.tags ?? [], has = (t) => tags.includes(t), e = w.record ?? {};
  if (has('Warlords') || has('Civil War')) return 'munitions';
  if (/thin|inert|corrosive|invasive|corrinv/.test(w.atmosphere)) return 'oxygen allotments';
  if (w.temperature === 'frozen' || w.temperature === 'cold') return 'combustibles';
  if ((e.types ?? []).includes('Arid') || e.water === 'None' || e.water === 'Minimal' || has('Desert World')) return 'water rights';
  if (w.biosphere === 'immiscible') return 'dietary supplements for native food';
  if (w.biosphere === 'none' || w.biosphere === 'microbial') return 'foodstuffs';
  if (has('Plague Cult') || (has('Restrictive Laws') && rng.chance(0.3))) return 'medicine';
  if (+w.tech >= 4) return rng.pick(['power credits', 'fiat backed by the planetary government', 'corporate scrip']);
  if (e.resources === 'Poor' || e.resources === 'Negligible') return 'iron';
  return rng.pick(['gold and precious metals', 'salt', 'fiat backed by the planetary government']);
}
