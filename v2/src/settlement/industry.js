/**
 * What a planet town lives by. An industry is followed only where there is something for it to work on (a deposit in reach,
 * farmland, forest, water, goods coming through, a seat of government); the world's trade class and trade tags, from the
 * vault where it has them, decide which of the possible trades are favoured. Every industry carries its reason.
 */
import { resourcesOf } from '../world/commerce.js';
import { INDUSTRIES, WORLD_TAG_FX } from '../data/settlement.data.js';
import { Rng } from '../kernel/rng.js';
import { clamp } from '../kernel/math.js';
import { classOf } from '../economy/profile.js';

/** How each trade class leans, by industry theme. */
const CLASS_LEAN = {
  Agricultural: { farming: 2.5, industry: 0.6, corporate: 0.5 },
  Industrial: { industry: 2.5, extraction: 1.8, farming: 0.6 },
  Primitive: { farming: 2, religion: 1.5, industry: 0.6, corporate: 0, research: 0.3 },
  Savage: { military: 2, crime: 2, extraction: 1.3, service: 0.6, research: 0.3, admin: 0.6 },
  Tyrannical: { military: 2, admin: 1.8, extraction: 1.5, crime: 0.7 },
  Decadent: { service: 3, extraction: 0.7, industry: 0.7 },
  Cosmopolitan: { trade: 1.8, service: 1.8, research: 1.8, admin: 1.3, corporate: 1.5 },
  Alien: { religion: 1.5, extraction: 1.3 },
};
/** How the vault's trade tags lean further. */
const TAG_LEAN = {
  Megacorps: { corporate: 3 }, Military: { military: 2.5 }, Theocratic: { religion: 3 }, Thriving: { trade: 1.8, service: 1.3 }, Scarcity: { crime: 2, extraction: 1.3, farming: 0.7 },
  Kleptocratic: { crime: 2.5 }, Sophisticated: { research: 2, service: 1.5 }, Closed: { trade: 0.4 }, Opened: { trade: 1.5 }, Vendor: { trade: 2 }, Restricted: { crime: 1.6, corporate: 0.6 },
};

const away = (d) => `${d.name.toLowerCase()} ${d.km < 5 ? 'on its doorstep' : `${d.km} km away`}`;

/**
 * The basis of one industry for one town: `[weight, reason]`, or null where there is nothing for it to work on.
 */
function basis(name, c) {
  const { r, trade, pop, tl, roles, sealed } = c;
  const near = (type) => r.deposits.find((d) => d.near && (!type || d.trade === type));
  const some = (type) => r.deposits.find((d) => !type || d.trade === type);
  const busy = trade.index >= 1 || trade.passing >= 0.3, goods = trade.passing >= 0.3 ? 'goods passing through' : 'much trade';
  const seat = roles.includes('capital') || roles.includes('seat of rule');
  const green = sealed ? 0 : r.fertility;
  // the fields, woods and waters round a town feed a village's whole living and little of a great city's
  const rural = Math.min(1, Math.sqrt(5000 / pop)), works = 1 + Math.max(0, Math.log10(pop / 5000));
  let d;
  switch (name) {
    // before specialist methods, gold and gems are dug like anything else
    case 'Mineral extraction': return (d = near('Mineral') ?? (tl < 3 ? near('Rare') : undefined)) ? [1 + 3 * d.richness, away(d)] : null;
    case 'Specialist extraction': return (d = near('Rare')) ? [1 + 3 * d.richness, away(d)] : null;
    case 'Ore processing': return (d = some('Mineral') ?? some('Rare')) ? [0.6 + 1.5 * d.richness, away(d)] : null;
    case 'Grain farming': return green >= 0.25 ? [6 * green * rural, 'fertile country round it'] : null;
    case 'Subsistence farming': return green >= 0.1 && pop < 20000 ? [2 * green * rural, 'soil that will feed a household'] : null;
    case 'Herding': return !sealed && r.grass >= 0.2 ? [3 * r.grass * rural, 'grassland round it'] : null;
    case 'Food processing': return green >= 0.25 || r.water === 'sea' ? [1, green >= 0.25 ? 'crops from the country round' : 'the catch'] : sealed && pop >= 2000 ? [0.8, 'food grown under cover'] : null;
    case 'Fishing and aquaculture': return r.water && !sealed ? [(r.water === 'sea' ? 2.2 : 1.2) * rural, `the ${r.water}`] : null;
    case 'Timber and forestry': return !sealed && r.forest >= 0.25 ? [3 * r.forest * rural, 'forest round it'] : null;
    case 'Port services': return r.harbour ? [0.8 + Math.min(3, trade.harbour), 'ships calling'] : null;
    case 'Shipbuilding and repair': return r.harbour && pop >= 1000 ? [0.4 + Math.min(1.5, trade.harbour * 0.5) + r.forest, 'ships calling'] : null;
    case 'Wholesale trade': return busy ? [0.6 + Math.min(3, trade.index), goods] : null;
    case 'Warehousing': return busy || r.harbour ? [0.3 + Math.min(2, trade.index * 0.7), busy ? goods : 'cargo to be stored'] : null;
    case 'Tolls and customs': return trade.passing >= 0.3 || (r.harbour && trade.sea > 0.3) ? [0.4 + 2 * trade.passing, trade.passing >= 0.3 ? 'goods passing through' : 'cargo landed'] : null;
    case 'Carting and haulage': return trade.passing >= 0.15 || trade.index >= 1 ? [0.4 + 2 * trade.passing, 'roads that meet here'] : null;
    case 'Informal trade': return pop >= 100 ? [0.3, 'a market for what people have'] : null;
    case 'Hospitality': return busy || roles.includes('pilgrimage centre') ? [0.5 + trade.passing, roles.includes('pilgrimage centre') ? 'pilgrims' : 'travellers'] : null;
    case 'Entertainment': return pop >= 20000 ? [0.5, 'a great town’s custom'] : null;
    case 'Heavy manufacturing': return pop >= 5000 && ((d = some('Mineral')) || trade.index >= 2) ? [(1 + (d ? 1.5 * d.richness : 0.5)) * works, d ? away(d) : 'materials brought in by trade'] : null;
    case 'Light manufacturing': return pop >= 2000 && (trade.index >= 0.8 || some() || green >= 0.25) ? [works, some() ? away(some()) : trade.index >= 0.8 ? 'materials brought in by trade' : 'raw produce from the country round'] : null;
    case 'Fabrication': return pop >= 5000 && tl >= 4 ? [0.8, 'a market that wants parts made'] : null;
    case 'Salvage': return c.ruins ? [1.5, 'ruins within reach'] : tl <= 2 && pop >= 1000 ? [0.2, 'what a town throws away'] : null;
    case 'Garrison supply': return roles.includes('fortress') || seat || c.war ? [roles.includes('fortress') ? 2 : 0.8, roles.includes('fortress') ? 'a frontier to hold' : seat ? 'the seat of government' : 'a world at war'] : null;
    case 'Arms and repair': return roles.includes('fortress') || c.war ? [1, c.war ? 'a world at war' : 'a frontier to hold'] : null;
    case 'Administration': return seat || pop >= 20000 ? [seat ? 3 : 0.6, seat ? 'the seat of government' : 'a great town to run'] : null;
    case 'Professional services': return pop >= 5000 ? [0.6, 'townspeople to serve'] : null;
    case 'Research and analysis': return roles.includes('university') || pop >= 50000 ? [roles.includes('university') ? 1.8 : 0.5, roles.includes('university') ? 'its university' : 'a great town’s schools'] : null;
    case 'Temple economy': return roles.includes('pilgrimage centre') ? [3, 'pilgrims'] : pop >= 300 ? [0.3, 'its congregation'] : null;
    case 'Crafts and relics': return pop >= 300 ? [roles.includes('pilgrimage centre') ? 1.5 : 0.3, roles.includes('pilgrimage centre') ? 'pilgrims' : 'its craftspeople'] : null;
    case 'Data services': return pop >= 50000 ? [0.8, 'a great town’s traffic in records'] : null;
    case 'Corporate headquarters': return pop >= 50000 ? [0.6 + (seat ? 0.6 : 0), seat ? 'the seat of government' : 'its size'] : null;
    case 'Biotech production': return pop >= 5000 && c.living ? [0.6 + green, 'living stock to work from'] : null;
    case 'Black market': return trade.index >= 1 || pop >= 10000 ? [0.25, trade.index >= 1 ? 'goods to be had on the side' : 'a crowd to hide in'] : null;
    default: return null;
  }
}

/**
 * The industries of a planet town, the chief one first.
 * @param {{W:object, town:object, world:object, tl:number, pop:number, count:number, sealed:boolean, favoured:Set<string>, rng:object, pool:object[]}} o
 *   `pool` are the industries the tech level allows; `favoured` those its founding and the world's tags call for
 * @returns {(object & {why:string})[]}
 */
export function planetIndustries({ W, town, world, tl, pop, count, sealed, favoured, rng, pool }) {
  const ruins = (W.ruins ?? []).some((x) => W.grid.gc(x.cell, town.cell) < 150);
  const c = { r: resourcesOf(W, town), trade: town.trade ?? { index: 0, passing: 0, sea: 0, harbour: 0 }, pop, tl, roles: town.roles ?? [], sealed, ruins, war: (W.params.war ?? 0) > 0, living: W.params.biosphere !== 'none' };
  const leans = [CLASS_LEAN[classOf(world)] ?? {}, ...(world.record?.tradeTags ?? []).map((t) => TAG_LEAN[t] ?? {})];
  const possible = [];
  for (const industry of pool) {
    const found = basis(industry.n, c);
    if (!found) continue;
    const lean = leans.reduce((a, x) => a * (x[industry.theme] ?? 1), 1);
    const weight = found[0] * lean * (favoured.has(industry.n) ? 2.5 : 1);
    if (weight > 0) possible.push({ ...industry, why: found[1], weight });
  }
  // the chief living is the strongest thing the ground gives or the trade brings; the rest are drawn by weight
  possible.sort((a, b) => b.weight - a.weight);
  // (a town known for its mines lives by them first)
  const mined = (town.roles ?? []).includes('mining town') ? possible.find((i) => i.n === 'Mineral extraction' || i.n === 'Specialist extraction') : null;
  const chief = mined ?? possible[0];
  const out = chief ? [chief] : [];
  // then the strongest of the rest, with enough chance in it that like towns are not copies of each other
  const rest = possible.filter((i) => i !== chief).map((i) => ({ i, score: i.weight * (0.6 + 0.8 * rng.next()) })).sort((a, b) => b.score - a.score);
  out.push(...rest.slice(0, Math.max(0, count - out.length)).map((x) => x.i));
  return out.map(({ weight, ...i }) => i);
}

/**
 * What a planet town lives by: one answer for the town's own page and for the world's economy. It follows the town's
 * country and roads, the world's tags and trade class, and the town's roles.
 * @param {object} [world] the world's profile, whose trade class and tags favour some trades; the simulated one by default
 */
export function townIndustries(W, town, world = W.params) {
  const P = W.params, tl = Math.floor(+(W.techNow ?? P.tech) || 0);
  const favoured = new Set();
  for (const t of P.tags ?? []) WORLD_TAG_FX[t]?.ind?.forEach((i) => favoured.add(i));
  if (town.coastal) favoured.add('Fishing and aquaculture');
  for (const [role, industry] of [['mining town', 'Mineral extraction'], ['farming centre', 'Grain farming'], ['major port', 'Port services']]) if (town.roles?.includes(role)) favoured.add(industry);
  const pool = INDUSTRIES.filter((i) => tl >= i.tl[0] && tl <= i.tl[1] + 0.5);
  const count = clamp(2 + Math.floor(Math.log10(Math.max(1000, town.total) / 1000)), 2, 5);
  return planetIndustries({ W, town, world, tl, pop: town.total, count, sealed: !P.breathable, favoured, rng: new Rng(`${P.seed}:industry:${town.id}`), pool });
}

/** Move a share of one mix of quantities toward another's shape, keeping its total. */
function reshape(base, shape, weight = 0.5) {
  const total = Object.values(base).reduce((a, b) => a + b, 0), other = Object.values(shape).reduce((a, b) => a + b, 0);
  if (!total || !other) return;
  for (const k of Object.keys(base)) base[k] = Math.round(total * ((1 - weight) * (base[k] / total) + weight * ((shape[k] ?? 0) / other)));
}

/**
 * Settle what every town lives by, and let the sum of it shape what the world as a whole makes and wants: the sector
 * market reads the world's output and demand, so it trades what the towns actually do.
 */
export function runIndustry(W) {
  const out = {}, inp = {};
  for (const town of W.aliveCities ?? []) {
    const list = townIndustries(W, town);
    for (const industry of list) {
      for (const [k, v] of Object.entries(industry.out)) out[k] = (out[k] ?? 0) + (v * town.total) / list.length;
      for (const [k, v] of Object.entries(industry.inp)) inp[k] = (inp[k] ?? 0) + (v * town.total) / list.length;
    }
  }
  if (W.economy) { reshape(W.economy.output, out); reshape(W.economy.demand, inp); }
}
