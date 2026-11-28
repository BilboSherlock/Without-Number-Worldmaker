/**
 * What a town has to build. People first: the households the population makes up, in ranks from the settlement's own
 * social groups. Then what serves them, counted from the population by technology, the works of each industry and a
 * building for each of its facilities.
 */
import { clamp } from '../kernel/math.js';

/** Mean people to a household, by tech level. */
export const HOUSEHOLD = [5.2, 4.8, 4.4, 2.8, 2.3];

/** Which rank each of the settlement's social groups falls in. */
const RANK_OF = [
  [/elite|old famil|founding|executive/i, 'elite'], [/merchant|official|professional|specialist|employee/i, 'middle'], [/craft|later settler|contractor|staff/i, 'craft'],
  [/migrant|poor|servant|dependent house|informal|unregistered/i, 'poor'], [/labour|worker|dependant/i, 'labour'], [/clergy|religious/i, 'clergy'],
  [/farm/i, 'farm'], [/transient|visitor|trader/i, 'transient'], [/security|soldier|military/i, 'military'],
];
export const RANK_WEALTH = { elite: 4, middle: 3, craft: 2, clergy: 2, farm: 1.5, labour: 1, military: 1.5, poor: 0 };

/**
 * The households of a town by rank.
 * @param {object} S the settlement
 * @param {number} people to be housed
 */
export function households(S, tl, people, world) {
  const share = {};
  for (const g of S.people ?? []) {
    const rank = RANK_OF.find(([rx]) => rx.test(g.group))?.[1] ?? 'labour';
    share[rank] = (share[rank] ?? 0) + g.share;
  }
  const transient = share.transient ?? 0;
  delete share.transient;
  // the few are few: a town cannot be a quarter manor houses
  const total = () => Object.values(share).reduce((a, b) => a + b, 0) || 1;
  const cap = (rank, most) => { const t = total(); if ((share[rank] ?? 0) > most * t) { const over = share[rank] - most * t; share[rank] -= over; share.labour = (share.labour ?? 0) + over; } };
  cap('elite', 0.03); cap('clergy', 0.04);
  const farming = S.industries?.some((i) => /farm|herd/i.test(i));
  // a village that lives by farming is mostly farming families, whatever else it calls them
  if (farming && S.pop < 2500) share.farm = Math.max(share.farm ?? 0, total() * (S.pop < 400 ? 1.2 : 0.7));
  if (!farming || S.pop > 40000) { share.labour = (share.labour ?? 0) + (share.farm ?? 0); delete share.farm; }
  // a posture the vault calls militaristic keeps soldiers in its towns
  if (/^(Militaristic|Dangerous)$/i.test(world?.record?.posture ?? '') && S.pop > 600) share.military = Math.max(share.military ?? 0, total() * 0.025);
  cap('military', S.class === 'Military installation' ? 0.8 : 0.03);
  if (!Object.keys(share).length) share.labour = 1;
  const count = Math.max(1, Math.round(people / HOUSEHOLD[tl])), t = total(), out = {};
  let given = 0;
  const ranks = Object.keys(share).sort((a, b) => share[b] - share[a]);
  for (const rank of ranks) { out[rank] = Math.floor((share[rank] / t) * count); given += out[rank]; }
  out[ranks[0]] += count - given;
  return { count, byRank: out, size: people / count, transient };
}

/** People to one of each, by tech level 0 to 4; null where the age has none. */
const RATIOS = {
  well: [180, 220, 260, null, null], shrine: [250, 900, 2500, 8000, 12000], temple: [1500, 1100, 2200, 4500, 9000],
  bakery: [null, 500, 700, 3000, 5000], butcher: [null, 700, 900, 3500, 6000], shop: [500, 220, 120, 220, 300],
  smithy: [350, 450, 900, null, null], carpenter: [700, 700, 1400, null, null], weaver: [400, 450, 1100, 5000, null],
  potter: [700, 2500, null, null, null], brewery: [null, 1800, 6000, 40000, 80000], tavern: [600, 300, 280, 700, 800],
  restaurant: [null, 2500, 1500, 600, 500], inn: [null, 1600, 2000, 5000, 6000], workshop: [600, 700, 700, 1500, 2500],
  garage: [null, null, null, 1200, 2500], supermarket: [null, null, null, 6000, 8000], stables: [null, 2500, 3000, null, null],
  tannery: [1200, 3500, 12000, null, null], granary: [600, 2500, 8000, 40000, 80000], school: [null, 3500, 2500, 2800, 3500],
  clinic: [900, 3500, 4000, 3500, 4000], hospital: [null, 30000, 30000, 35000, 45000], bathhouse: [null, 3500, 6000, null, null],
  guildhall: [null, 5000, 9000, null, null], watch: [1000, 2000, 5000, 9000, 12000], fire: [null, null, 20000, 20000, 25000],
  office: [null, 6000, 2500, 900, 600], theatre: [null, 30000, 25000, 30000, 30000], warehouse: [null, 2500, 2500, 3000, 3500],
};
/** People to a square metre of built ground, by tech level, for places of 100, 1,000, 10,000, 100,000 and a million. */
const DENSITY = [
  [0.002, 0.0035, 0.007, 0.01, 0.012],
  [0.0025, 0.005, 0.01, 0.014, 0.017],
  [0.0025, 0.005, 0.01, 0.016, 0.022],
  [0.0015, 0.0025, 0.0045, 0.008, 0.012],
  [0.002, 0.0035, 0.008, 0.018, 0.028],
];

/** How closely the people of a town of `pop` stand: villages are open, cities crowded, and the motor age spreads out. */
export function builtDensity(tl, pop) {
  const row = DENSITY[clamp(Math.floor(tl), 0, 4)], x = clamp(Math.log10(Math.max(1, pop)) - 2, 0, 4), i = Math.min(3, Math.floor(x));
  return row[i] + (row[i + 1] - row[i]) * (x - i);
}

/** The least town each needs before it has even one. */
const THRESHOLD = {
  well: 20, shrine: 40, temple: 220, bakery: 220, butcher: 300, shop: 160, smithy: 80, carpenter: 200, weaver: 150, potter: 300, brewery: 600,
  tavern: 90, restaurant: 1200, inn: 350, workshop: 90, garage: 250, supermarket: 2500, stables: 700, tannery: 800, granary: 120, school: 500, clinic: 120,
  hospital: 12000, bathhouse: 1500, guildhall: 2500, watch: 600, fire: 8000, office: 2000, theatre: 12000, warehouse: 900,
};

/** The works an industry needs: [type, people of the town per one of them]. */
const WORKS = {
  'Mineral extraction': [['mine', 8000], ['warehouse', 6000]], 'Ore processing': [['smelter', 9000]], 'Specialist extraction': [['mine', 12000], ['lab', 40000]],
  'Grain farming': [['granary', 1500], ['mill', 1200]], Herding: [['pens', 600], ['slaughter', 5000]], 'Subsistence farming': [['granary', 800]],
  'Food processing': [['foodworks', 4000]], 'Fishing and aquaculture': [['fishery', 900], ['boatyard', 4000]], 'Timber and forestry': [['sawmill', 2500]],
  'Port services': [['warehouse', 1500], ['customs', 40000]], 'Shipbuilding and repair': [['boatyard', 5000]], Warehousing: [['warehouse', 1800]], 'Wholesale trade': [['warehouse', 2500]],
  'Tolls and customs': [['customs', 20000]], 'Carting and haulage': [['stables', 2500]], 'Informal trade': [['shop', 600]], Hospitality: [['inn', 1500], ['tavern', 900]],
  Entertainment: [['theatre', 20000], ['tavern', 1500]], 'Heavy manufacturing': [['factory', 5000], ['warehouse', 8000]], 'Light manufacturing': [['factory', 6000], ['workshop', 1500]],
  Fabrication: [['factory', 12000], ['workshop', 3000]], Salvage: [['scrapyard', 5000]], 'Garrison supply': [['barracks', 8000], ['armoury', 20000]], 'Arms and repair': [['armoury', 8000], ['workshop', 2000]],
  'Research and analysis': [['lab', 20000]], 'Temple economy': [['monastery', 20000], ['shrine', 700]], 'Crafts and relics': [['workshop', 900]], Administration: [['office', 5000]],
  'Professional services': [['office', 4000]], 'Data services': [['datacentre', 25000], ['office', 6000]], 'Corporate headquarters': [['office', 8000]], 'Biotech production': [['lab', 15000], ['factory', 20000]],
  'Black market': [['warehouse', 20000]],
};

/** The building each facility is. */
const FACILITY_TYPE = {
  water: ['well', 'well', 'waterworks', 'waterworks', 'waterworks'], power: [null, 'watermill', 'power', 'power', 'power'], clinic: 'clinic', hospital: 'hospital', lab: 'lab', mine: 'mine', refinery: 'smelter',
  factory: 'factory', fabber: 'factory', workshop: 'workshop', scrapyard: 'scrapyard', sawmill: 'sawmill', warehouse: 'warehouse', depot: 'stables', admin: 'hall', court: 'court', office: 'office',
  school: 'school', temple: 'temple', blackmarket: 'warehouse', inn: 'inn', venue: 'theatre', barracks: 'barracks', armoury: 'armoury', watch: 'watch', comms: 'mast', datacentre: 'datacentre',
  sanitation: [null, null, 'sanitation', 'sanitation', 'sanitation'], lifesupport: 'lifesupport', emergency: 'fire', customs: 'customs', shipyard: 'boatyard', corphq: 'office', fuel: 'fuel', ruinsite: 'ruin',
  granary: 'granary', pens: 'pens', foodplant: 'foodworks', farms: null, market: 'markethall', docks: null, port: null, pad: null, housing: null, walls: null,
};

/** Types whose size does not let a town hold many, however large. */
// the fields, herds and woods round a town do not grow with it, nor does its need of some works
const MOST = { mine: 3, smelter: 4, monastery: 2, ruin: 1, mast: 3, power: 3, theatre: 8, hall: 1, court: 3, hospital: 12, datacentre: 4, customs: 3, pens: 8, granary: 24, slaughter: 6, sawmill: 8, windmill: 6, watermill: 6, fishery: 30, boatyard: 10, tannery: 8, foodworks: 24 };

/**
 * What a facility amounts to in a small place: a hamlet's waterworks is a well, its offices are nobody's, and its clerk
 * and healer work from houses. `under` is the population below which the smaller form (or nothing, null) serves.
 */
const MODEST = {
  power: [{ under: 300, as: null }], sanitation: [{ under: 900, as: null }], waterworks: [{ under: 900, as: 'well' }], hall: [{ under: 400, as: 'clinic' }],
  court: [{ under: 1500, as: null }], office: [{ under: 900, as: null }], datacentre: [{ under: 2000, as: null }], lab: [{ under: 600, as: 'clinic' }],
  hospital: [{ under: 3000, as: 'clinic' }], school: [{ under: 150, as: null }], warehouse: [{ under: 200, as: 'granary' }], barracks: [{ under: 300, as: 'watch' }],
  mast: [{ under: 60, as: null }], fire: [{ under: 2000, as: null }], theatre: [{ under: 3000, as: null }], factory: [{ under: 500, as: 'workshop' }], stables: [{ under: 200, as: null }],
};
const modest = (type, pop) => { const m = MODEST[type]?.find((x) => pop < x.under); return m ? m.as : type; };

/**
 * Every building other than a home that the town must have.
 * @param {object} S
 * @param {{pop:number, trade?:object, coast:boolean, river:boolean, harbour:boolean}} c `pop` is the population actually
 *   drawn; `harbour` is true where a port site already takes the quay works
 * @returns {{type:string, facility?:string, name?:string, why:string}[]} in the order they claim their plots
 */
export function establishments(S, tl, c, rng) {
  const out = [], have = new Map(), pop = c.pop;
  const add = (type, why, more) => { out.push({ type, why, ...more }); have.set(type, (have.get(type) ?? 0) + 1); };
  const water = c.coast || c.river;
  const fits = (type) => !(['fishery', 'boatyard'].includes(type) && !water) && !(type === 'watermill' && !c.river) && !(type === 'mine' && tl < 0);
  /** `n` of a type, whole numbers and a chance of one more for the rest. */
  const count = (x) => Math.floor(x) + (rng.next() < x % 1 ? 1 : 0);
  // 1. what the settlement is said to have, each under its own name
  for (const f of S.facilities ?? []) {
    let type = FACILITY_TYPE[f.key];
    if (Array.isArray(type)) type = type[tl];
    if (!type || type === 'markethall') continue;
    // a hamlet of the early ages has its woodpiles and no more
    if (f.key === 'power' && tl <= 1 && c.pop < 300) continue;
    if (!fits(type)) type = type === 'watermill' ? 'windmill' : null;
    if (type) type = modest(type, c.pop);
    if (!type) continue;
    add(type, f.purpose ?? 'a facility of the town', { facility: f.key, name: f.name });
  }
  // 2. the works its living needs
  for (const industry of S.industries ?? []) {
    for (let [type, per] of WORKS[industry] ?? []) {
      if (type === 'mill') type = tl >= 3 ? 'foodworks' : c.river ? 'watermill' : 'windmill';
      if (!fits(type)) continue;
      type = modest(type, c.pop);
      if (!type) continue;
      const n = Math.min(MOST[type] ?? 60, Math.max(1, count(pop / per)));
      for (let i = have.get(type) ?? 0; i < n; i++) add(type, industry.toLowerCase());
    }
  }
  // 3. what any people of this age and number keep
  const busy = clamp(1 + (c.trade?.passing ?? 0) + Math.max(0, (c.trade?.index ?? 1) - 1) * 0.3, 0.8, 2.2);
  for (const [type, ratios] of Object.entries(RATIOS)) {
    const per = ratios[tl];
    if (!per || pop < THRESHOLD[type]) continue;
    const trading = ['shop', 'inn', 'tavern', 'restaurant', 'warehouse', 'stables'].includes(type) ? busy : 1;
    if (type === 'warehouse' && !c.harbour && busy < 1.2) continue;
    const n = Math.min(MOST[type] ?? 4000, Math.max(1, count((pop * trading) / per)));
    for (let i = have.get(type) ?? 0; i < n; i++) add(type, 'serving the townspeople');
  }
  if (pop >= 400 && !have.has('hall')) add('hall', 'the seat of local rule');
  if (S.class === 'Military installation') for (let i = have.get('barracks') ?? 0; i < Math.max(2, Math.round(pop / 250)); i++) add('barracks', 'its garrison');
  if (tl <= 2 && S.facilities?.some((f) => f.key === 'barracks' || f.key === 'armoury') && pop >= 1500) add('keep', 'the stronghold of the place');
  return out;
}
