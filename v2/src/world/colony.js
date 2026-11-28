/**
 * The planetfall colony, built as Stars Without Number's Distant Lights builds an outpost (docs/settlements.md): a patron
 * and a reason, a product, a mood, a rule and a layout; a landing chosen for the reason; the facilities its people need,
 * with the staff, power and workspace to run them; and, while it leans on its patron, the things that happen to outposts.
 */
import { clamp } from '../kernel/math.js';
import { BIOMES, KOPPEN } from '../data/earth.js';
import { MOODS } from '../data/settlement.data.js';
import { REASONS, PATRONS, PRODUCTS, SERVING, RULES, LAYOUTS, HEIGHTS, TROUBLES, OUTPOST_EVENTS, WORKS, COSTS, FINDS } from '../data/outpost.js';

/** Who founded the colony, why, and what sort of place it is. The world's tags lean the dice; nothing else is forced. */
export function foundingBrief(rng, W, P, depCells) {
  const tags = P.tags ?? [], has = (t) => tags.includes(t), living = P.biosphere !== 'none' && P.breathable;
  const lean = {
    mine: (depCells.size > 8 ? 1.8 : 1) * (has('Heavy Mining') ? 4 : 1), prison: has('Prison Planet') ? 15 : 0.7, faith: has('Pilgrimage Site') || has('Theocracy') ? 6 : 0.8,
    resort: living ? 0.8 : 0.1, dig: has('Tomb World') || has('Abandoned Colony') || (W.ruins?.length ?? 0) > 0 ? 3 : 0.7, garrison: P.war > 0 ? 2 : 1,
    pirate: has('Pirates') ? 8 : 0.4, crash: 0.5, refuge: living ? 1.2 : 0.7, depot: 1.2,
  };
  const reason = rng.weighted(REASONS, (r) => lean[r.id] ?? 1);
  const kind = rng.pick(reason.patrons), serving = clamp(rng.int(1, 4), 1, 4) - 1;
  const rule = reason.id === 'pirate' ? 'kleptocracy' : reason.id === 'faith' ? 'theocracy' : rng.weighted(RULES, (r) => (r.id === 'viceregency' ? 4 : r.id === 'bureaucracy' ? 1.5
    : r.id === 'kleptocracy' ? 0.2 : r.id === 'anarchy' && reason.id !== 'crash' ? 0.4 : 1)).id;
  return {
    reason, patronKind: kind, patronWord: rng.pick(PATRONS[kind].names), product: rng.pick(reason.product), serving, mood: rng.pick(MOODS).n, rule,
    layout: reason.id === 'garrison' && rng.chance(0.5) ? LAYOUTS[3] : rng.pick(LAYOUTS), height: rng.pick(HEIGHTS), trouble: rng.pick(TROUBLES),
  };
}

/** How strongly a cell suits what the patron came for. */
function suits(W, P, c, site, ore) {
  const g = W.grid, coast = P.hasOceans && g.neighbours(c).some((j) => W.elev[j] <= 0), river = (W.riverOrder?.[c] ?? 0) > 0;
  const mild = clamp(1 - Math.abs(W.tempAnn[c] - 16) / 30, 0.1, 1), calm = 1 - clamp(W.hazardTotal?.[c] ?? 0, 0, 1);
  const rough = () => clamp(g.neighbours(c).reduce((m, j) => Math.max(m, Math.abs(W.elev[j] - W.elev[c])), 0) / 800, 0, 1);
  switch (site) {
    case 'resource': return 0.2 + 2.5 * Math.min(1, ore);
    case 'port': return coast ? 2 : river ? 1.2 : 0.4;
    case 'defence': return 0.4 + 1.4 * rough() + (coast ? 0.2 : 0);
    case 'feature': return 0.4 + rough() + Math.min(1, ore) * 0.5;
    case 'any': return 1;
    default: return 0.3 + mild + calm; // shelter
  }
}

const oreAt = (W, c) => (W.deposits ?? []).reduce((s, d) => { const km = d.richness > 0.35 ? W.grid.gc(d.cell, c) : Infinity; return km < 250 ? s + d.richness * (1 - km / 250) : s; }, 0);

/**
 * Where the first ship sets down: ground fit to live on, flat enough for a landing field, and best for the reason.
 * @param {number[]} cands candidate cells, best first
 * @param {Float32Array} score their worth to live on
 */
export function chooseLanding(W, P, cands, score, brief, rng) {
  const pool = cands.slice(0, 160).map((c) => ({ c, w: score[c] ** 1.5 * suits(W, P, c, brief.reason.site, oreAt(W, c)) ** 2 * (W.slope[c] < 0.01 ? 1 : W.slope[c] < 0.025 ? 0.35 : 0.05) }))
    .sort((a, b) => b.w - a.w).slice(0, 12);
  return pool.length && pool[0].w > 0 ? rng.weighted(pool, 'w').c : cands[0];
}

/**
 * The facilities an outpost of `people` runs on, and its books: everyone housed and fed, medicine and communications, a
 * port to its traffic, the works its product needs, and the power and workspace to run them all.
 * @param {{reason:string, product:string, breathable:boolean, openFields:boolean, hazard:number, find:number}} o `find` indexes FINDS
 */
export function outpostWorks(people, o) {
  const count = new Map(), add = (key, n = 1) => { if (n > 0) count.set(key, (count.get(key) ?? 0) + n); };
  const total = (field) => [...count].reduce((a, [key, n]) => a + WORKS[key][field] * n, 0);
  const crowded = o.reason === 'prison' || o.reason === 'garrison';
  const home = crowded ? 'habBarracks' : o.breathable ? 'residences' : 'habBasic';
  add(home, Math.ceil(people / WORKS[home][1]));
  // fields in the open where the air and soil allow, gardens under cover elsewhere
  let hungry = people;
  if (o.openFields) { add('roboticFarm', Math.floor(hungry / 500)); hungry %= 500; }
  add('hydroponic', Math.floor(hungry / 100)); hungry %= 100;
  if (hungry > 30) add('hydroponic'); else add('microGreenhouse', Math.ceil(hungry / 10));
  if (people > 600) add('hospital', Math.ceil(people / 3000)); else add('clinic');
  add('commCenter');
  const port = people < 500 || o.reason === 'pirate' ? 'portMinimal' : people < 5000 ? 'portBasic' : 'portAdvanced';
  add(port);
  // a quarter of the people at the site's own work, as far as one works can take them
  const workers = Math.round(people * 0.25);
  let diggers = 0;
  if (o.reason === 'mine' || o.product === 'goods' || o.product === 'salvage') { diggers = Math.max(1, workers); if (diggers > 25) add('extractionMajor', Math.ceil(diggers / 250)); else add('extractionMinor'); }
  if (o.product === 'manufactures') { if (workers > 10) add('processorMajor', Math.ceil(workers / 100)); else add('processorMinor'); }
  if (o.reason === 'garrison' || o.reason === 'pirate' || o.reason === 'prison' || o.hazard > 0.4) add('armoury', Math.max(1, Math.ceil(people / 1000)));
  // power for everything, and room for everything: each plant takes room, and each room takes power
  for (let pass = 0; pass < 24; pass++) {
    const short = -total(4);
    if (short > 0) add('utilityComplex', Math.ceil(short / WORKS.utilityComplex[4]));
    const need = -total(3);
    if (need > 0) { add('fusionLarge', Math.floor(need / 20)); const rest = -total(3); if (rest > 8) add('fusionLarge'); else if (rest > 0) add('fusionSmall'); }
    if (total(3) >= 0 && total(4) >= 0) break;
  }
  const facilities = [...count].map(([key, n]) => ({ key, name: WORKS[key][0], count: n }));
  const staff = [...count].reduce((a, [key, n]) => a + (key.startsWith('extraction') ? 0 : WORKS[key][2] * n), 0) + diggers;
  const build = total(5), food = [...count].reduce((a, [key, n]) => a + (WORKS[key][6] ?? 0) * n, 0);
  return {
    facilities, port: WORKS[port][0],
    budget: {
      people, housing: total(1), fed: food, staff, powerSupply: [...count].reduce((a, [k, n]) => a + Math.max(0, WORKS[k][3]) * n, 0), powerUse: [...count].reduce((a, [k, n]) => a - Math.min(0, WORKS[k][3]) * n, 0),
      workspace: total(4), built: build, upkeepPerYear: Math.round(build * COSTS.upkeep), payrollPerMonth: Math.round(staff * COSTS.pay * 30),
      cargoTonsPerMonth: Math.round(((people * COSTS.supplies + Math.max(0, people - food) * COSTS.food) * 30) / COSTS.cargoCreditsPerTon * 10) / 10,
      earnsPerMonth: Math.round(diggers * (FINDS[o.find]?.[1] ?? 10) * 30), find: diggers ? FINDS[o.find]?.[0] ?? 'common' : null,
    },
  };
}

/** A place of this many people is no longer an outpost, whatever fields lie round it: a town's country and trade feed it. */
const OUTGROWN = 20000;

export class Colony {
  /** @param {{town:object, year:number, people:number, brief:object, patron:string}} o */
  constructor(o) {
    this.town = o.town; this.start = o.year; this.founders = Math.round(o.people);
    this.brief = o.brief; this.patron = o.patron;
    this.events = [];
    this.selfSufficient = null;
  }

  /** The people the patron's shipments can carry beyond what the land does, fading as the patron's attention does. */
  support(year) {
    if (this.selfSufficient !== null) return 0;
    const attention = [50, 80, 95, 130][this.brief.serving]; // a patron getting nothing from it soon looks away
    return Math.max(300, this.founders * 1.5) * Math.exp(-Math.max(0, year - this.start) / attention);
  }

  /**
   * One step of the colony's dependent years.
   * @param {number} own what its own farmland can feed
   * @param {(year:number, type:string, text:string) => void} say
   */
  step(year, dt, own, rng, say) {
    if (this.selfSufficient !== null || !this.town.alive) return;
    // a generation at least on the patron's shipments, until its own land feeds it with something to spare or it has grown
    // into a town that lives as other towns do
    const grown = this.town.total >= OUTGROWN;
    if (year - this.start >= 25 && (grown || own >= this.town.total * 1.2)) {
      this.selfSufficient = Math.round(year);
      say(year, 'colony', grown ? `${this.town.name} has outgrown its beginnings: it lives by its own country and trade, not by its patron’s shipments.` : `${this.town.name} can feed and supply itself: the patron’s shipments are no longer what keeps it alive.`);
      return;
    }
    if (!rng.chance([0.1, 0.08, 0.06, 0.05][this.brief.serving] * dt)) return;
    const e = rng.pick(OUTPOST_EVENTS), loss = e.loss[0] + rng.next() * (e.loss[1] - e.loss[0]);
    this.town.total *= 1 - loss;
    const when = Math.round(year - rng.next() * dt);
    this.events.push({ year: when, kind: e.kind, text: e.text(this.town.name) });
    say(when, 'colony', e.text(this.town.name));
  }

  /** What is known of the colony at the end of the history. */
  record(W, P, tech, cultures) {
    const c = this.town.cell, b = this.brief, cul = cultures[this.town.culture];
    const richness = Math.max(0, ...(W.deposits ?? []).filter((d) => W.grid.gc(d.cell, c) < 250).map((d) => d.richness));
    const o = {
      reason: b.reason.id, product: b.product, breathable: P.breathable, hazard: W.hazardTotal?.[c] ?? 0, find: richness > 0.8 ? 3 : richness > 0.6 ? 2 : richness > 0.4 ? 1 : 0,
      openFields: P.breathable && P.biosphere !== 'none' && W.tempAnn[c] > 0 && W.tempAnn[c] < 32 && (W.fertility?.[c] ?? 0) > 0.15,
    };
    const dependent = this.selfSufficient === null && this.town.alive;
    return {
      town: this.town.id,
      patron: this.patron, patronKind: PATRONS[b.patronKind].label,
      purpose: b.reason.label, purposeId: b.reason.id, product: PRODUCTS[b.product], serving: SERVING[b.serving],
      mood: b.mood, rule: b.rule, ruleLabel: RULES.find((r) => r.id === b.rule).label, layout: b.layout, height: b.height, trouble: b.trouble,
      location: { biome: BIOMES[W.biome[c]]?.name ?? '', elevationM: Math.round(W.elev[c]), climate: W.koppen ? KOPPEN[W.koppen[c]]?.name ?? '' : '' },
      size: { founders: this.founders, today: this.town.alive ? this.town.pop : 0 },
      population: this.town.alive ? Math.round(this.town.total) : 0,
      culture: cul?.name ?? '',
      technology: { landing: 4, today: Math.round(tech * 10) / 10 },
      economy: { selfSufficient: this.selfSufficient, dependsOnPatron: dependent },
      security: b.reason.id === 'garrison' || b.reason.id === 'prison' ? 'a garrison' : P.war > 0 || b.reason.id === 'pirate' ? 'an armed militia' : 'a watch',
      environment: { atmosphere: P.atmosphere, temperature: P.temperature, biosphere: P.biosphere, meanC: Math.round(W.tempAnn[c]), rainMm: Math.round(W.precipAnn[c]) },
      founded: Math.round(this.start),
      // the outpost as it was set down, and, while it is still one, as it stands
      landing: outpostWorks(this.founders, o),
      works: dependent ? outpostWorks(Math.round(this.town.total), o) : null,
      events: this.events,
    };
  }
}
