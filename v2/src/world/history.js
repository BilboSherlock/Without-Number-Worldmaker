/**
 * History: habitability, colonisation, cultures, polities, wars, plagues and ruins.
 *
 * Every world was settled from outside by one landing (alien worlds excepted: their civilisation rose on its own). Planetfall
 * founds a first colony; its survey opens other charter colonies over the following decades, nearer and better sites first;
 * after that daughter colonies fill the land. Each settlement grows toward what it can hold (catchment.js: the farmland within
 * reach, shared with its neighbours, and the work it offers) with offworld immigration early on; people leave a town that has
 * more than it can hold, a little each year, for towns with room. Planetfall is run as an outpost (colony.js) and titles follow
 * the people (docs/settlements.md). Roads and sea routes grow with the towns
 * (connections.js), and a town's place in that network changes what it can hold. Cultures drift apart with distance and time,
 * polities form, secede, merge and fight, and disasters from the hazard fields, plagues and collapse leave ruins.
 */
import { workReach } from './commerce.js';
import { harmOf } from './events.js';
import { clamp, gauss, smoothstep, lerp } from '../kernel/math.js';

/** Fewer people than this cannot carry a settlement on. */
export const MIN_VIABLE = 25;
/** The share of a town's farm people who live in it rather than out on the land, by tech level. */
const VILLAGE = [0.3, 0.3, 0.35, 0.28, 0.2];
import { Language } from '../kernel/lang.js';
import { GOVERNMENTS, governmentForm, DIVIDED_TAGS, RELIGIONS, WAR_CAUSES, COLLAPSE_CAUSES, FACILITY_RULES } from '../data/civ.js';
import { rollDisasters } from './hazards.js';
import { BIOME } from '../data/earth.js';
import { POPULATION } from '../data/swn.js';
import { populationTarget } from './params.js';
import { siteAdvantage, effortBetween } from './advantage.js';
import { Connections } from './connections.js';
import { Catchments, offer, offTheLand } from './catchment.js';
import { Colony, chooseLanding, foundingBrief } from './colony.js';

const DENSITY = [3, 14, 55, 140, 260, 420]; // people per km² at habitability 1, by tech level
export const density = (tl) => { const i = Math.floor(clamp(tl, 0, 5)), f = tl - i; return lerp(DENSITY[i], DENSITY[Math.min(5, i + 1)], clamp(f, 0, 1)); };

/* ---------- habitability ---------- */

/** Habitability 0..1 per cell: climate comfort, water, food, relief and hazard; sealed worlds only allow engineered sites. */
export function computeHabitability(W, P, noise) {
  const g = W.grid, N = g.N, hab = new Float32Array(N), elev = W.elev;
  if (P.radioactive) {
    W.radiation = new Float32Array(N);
    for (let c = 0; c < N; c++) W.radiation[c] = clamp(noise.fbm(g.x[c] * 3 + 70, g.y[c] * 3, g.z[c] * 3, 4) * 1.2 + 0.4, 0, 1);
  }
  const lakeNear = new Uint8Array(N);
  for (const L of W.lakes ?? []) for (const c of L.wetCells) { lakeNear[c] = 1; for (let k = 0; k < 6; k++) { const j = g.nbr[c * 6 + k]; if (j >= 0) lakeNear[j] = 1; } }
  const riverQ = W.riverThreshold ?? Infinity;
  // people settle where it is least bad: on a frozen or burning world comfort is measured against the best the world offers
  const landT = [];
  for (let c = 0; c < N; c += 3) if (!(P.hasOceans && elev[c] <= 0)) landT.push(W.tempAnn[c]);
  landT.sort((a, b) => a - b);
  const p10 = landT[Math.floor(landT.length * 0.1)] ?? 16, p90 = landT[Math.floor(landT.length * 0.9)] ?? 16;
  const Tref = clamp(16, p10, p90), adapt = Math.abs(Tref - 16) > 1;
  const harshness = clamp(Math.exp(-Math.abs(Tref - 16) / 70), 0.2, 1);
  const frozenWorld = P.temperature === 'frozen';
  for (let c = 0; c < N; c++) {
    const iceCell = !!W.ice?.[c];
    if ((P.hasOceans && elev[c] <= 0) || (iceCell && !frozenWorld) || W.biome[c] === BIOME.Lake || W.biome[c] === BIOME['Volcanic field']) continue;
    const T = W.tempAnn[c];
    let tmin = 99, tmax = -99;
    for (let m = 0; m < 12; m++) { const t = W.tempM[m * N + c]; tmin = Math.min(tmin, t); tmax = Math.max(tmax, t); }
    let comfort = Math.exp(-(((T - Tref) / 15) ** 2)) * harshness;
    if (!adapt && tmin < -25) comfort *= 0.35;
    if (!adapt && tmax > 38) comfort *= 0.5;
    if (iceCell) comfort *= 0.15;
    const near = (W.discharge?.[c] ?? 0) > riverQ || lakeNear[c] ? 0.25 : 0;
    const water = clamp(smoothstep(120, 1100, W.precipAnn[c]) + near + ((W.oceanDist?.[c] ?? 1e9) < 120 ? 0.1 : 0), 0, 1);
    const food = 0.55 * W.fertility[c] + 0.45 * clamp(W.npp[c] / 1400, 0, 1);
    let h = comfort * (0.2 + 0.8 * water) * (0.2 + 0.8 * Math.max(food, P.biosphere === 'none' ? W.fertility[c] * 0.6 : 0));
    h *= 1 - smoothstep(0.015, 0.09, W.slope[c]) * 0.85;
    if (elev[c] > 2500) h *= 1 - smoothstep(2500, 4800, elev[c]) * 0.9;
    h *= 1 - 0.6 * W.hazardTotal[c];
    if (P.radioactive) h *= 1 - 0.8 * W.radiation[c];
    if (P.hostileBio) h *= 0.75;
    if (!P.breathable) { // sealed worlds: engineered sites on stable ground near water or ice
      const flat = 1 - smoothstep(0.004, 0.03, W.slope[c]);
      h = 0.14 * flat * (0.35 + 0.65 * clamp(water + (T < 0 ? 0.3 : 0), 0, 1)) * (1 - 0.8 * W.hazardTotal[c]) * (0.5 + 0.5 * Math.min(1, comfort + 0.3));
    }
    hab[c] = clamp(h, 0, 1);
  }
  W.habitability = hab;
  return hab;
}

/* ---------- the simulation ---------- */

const hue = (i) => `hsl(${Math.round((i * 137.508) % 360)} 58% 52%)`;
const pickW = (rng, items) => rng.weighted(items.map((it) => ({ it, w: it.w })), 'w').it;

/**
 * @param {object} W world with climate, geology, biomes, hazards, habitability
 * @param {object} P parameters
 */
export function runHistory(W, P, rng, noise) {
  const g = W.grid, N = g.N, hab = W.habitability;
  const alienWorld = P.population === 'alien';
  const end = P.year, hist = alienWorld ? 1800 : P.historyYears, start = end - hist;
  const dt = Math.max(1, Math.round(hist / 64));
  const failed = P.population === 'failed';
  const target = failed ? 20000 : populationTarget(P, POPULATION, rng.fork('target')) || 5000;
  // the vault's region count is a floor on the number of settlements: each region needs a centre
  const maxCities = Math.max(clamp(Math.round(target ** 0.37), 2, 240), Math.min(P.regionTarget || 0, 240));
  const techAt = (year) => (alienWorld ? lerp(0.4, P.tech, clamp(((year - start) / hist) ** 1.15, 0, 1)) : (P.fx?.techLoss ? Math.min(P.tech, 1.5) : P.tech));
  const rootLang = new Language(rng.fork('lang'));
  const log = [];
  const say = (year, type, text, extra = {}) => log.push({ year: Math.round(year), type, text, ...extra });
  // the history is stepped some years at a time: what happens in a step happens somewhere within it, not all in its last year
  const within = (year, key, notBefore = -Infinity) => Math.max(notBefore, year - ((Math.imul(key + 1, 0x9e3779b1) ^ Math.imul(Math.round(year), 0x85ebca6b)) >>> 0) % dt);

  /* --- candidate sites --- */
  const candScore = new Float32Array(N);
  const advantage = siteAdvantage(W, P);
  const depCells = new Set((W.deposits ?? []).filter((d) => d.richness > 0.5).map((d) => d.cell));
  const order = [];
  let hmax = 0;
  for (let c = 0; c < N; c++) hmax = Math.max(hmax, hab[c]);
  const habFloor = Math.min(0.06, hmax * 0.18); // on a hostile world even a little habitability counts
  for (let c = 0; c < N; c++) {
    if (hab[c] < habFloor || hab[c] <= 0) continue;
    const flat = W.slope[c] < 0.01 ? 1 : 0.7;
    candScore[c] = hab[c] ** 1.1 * Math.max(0.3, 1 + advantage.score[c]) * flat;
    order.push(c);
  }
  order.sort((a, b) => candScore[b] - candScore[a]);
  const cands = [];
  for (const c of order.slice(0, 6000 * 4 ** Math.max(0, g.level - 7))) {
    if (cands.length >= 700) break;
    let ok = true;
    for (const q of cands) if (g.gc(q, c) < 150) { ok = false; break; }
    if (ok) cands.push(c);
  }
  if (!cands.length) { // a hostile world: settle the flattest, most fertile dry land there is
    let best = -1, bv = -1;
    for (let c = 0; c < N; c++) {
      if ((P.hasOceans && W.elev[c] <= 0) || (W.lake?.[c] ?? -1) >= 0) continue; // a lake is as flat as ground gets
      const v = W.fertility[c] + (1 - Math.min(1, W.slope[c] * 20)) + hab[c] * 5;
      if (v > bv) { bv = v; best = c; }
    }
    cands.push(best >= 0 ? best : 0);
    candScore[cands[0]] = Math.max(candScore[cands[0]], 0.02);
  }
  const used = new Set();

  /* --- cultures, polities and settlements --- */
  const cultures = [], polities = [], cities = [], wars = [], ruins = [];
  const newCulture = (parent, year, lang) => {
    const id = cultures.length, l = lang ?? (parent ? parent.lang.drift(rng.fork(`culture${id}`), 0.3) : rootLang);
    const rel = parent && rng.chance(0.7) ? parent.religion : rng.pick(RELIGIONS);
    const religionName = parent && rel === parent.religion ? parent.religionName : `${rng.pick(rel.suffix)} of ${l.name()}`;
    const c = { id, name: `${l.name()}an`, lang: l, parent: parent?.id ?? -1, founded: Math.round(year), religion: rel, religionName, color: hue(id + 3), alien: alienWorld };
    cultures.push(c);
    return c;
  };
  const newPolity = (cityIds, year, govt, parentPolity) => {
    const id = polities.length, cap = cities[cityIds[0]], cul = cultures[cap.culture];
    const gov = govt ?? chooseGovernment(rng, techAt(year), P);
    const place = cul.lang.name();
    const pol = {
      id, name: `${gov.noun} ${place}`, government: gov.n, noun: gov.noun, capital: cap.id, culture: cap.culture, founded: Math.round(year), alive: true, color: hue(id * 3 + 1),
      stability: clamp(0.62 + gov.stab + (rng.next() - 0.5) * 0.25, 0.1, 0.98), parent: parentPolity ?? -1, wars: [],
    };
    polities.push(pol);
    for (const cid of cityIds) cities[cid].polity = id;
    return pol;
  };
  const nameCity = (culture) => culture.lang.place('town');
  const found = (cell, year, origin, parent, pop, culture, polity) => {
    used.add(cell);
    const cul = culture ?? cultures[parent?.culture ?? 0];
    const city = {
      id: cities.length, name: nameCity(cul), cell, founded: Math.round(year), origin, parent: parent?.id ?? -1, total: pop, pop, capacity: pop * 3, culture: cul.id, polity: polity ?? parent?.polity ?? -1,
      alive: true, roles: [], peak: pop, peakYear: Math.round(year), stability: 0.65, coastal: P.hasOceans && W.grid.neighbours(cell).some((j) => W.elev[j] <= 0), // the town can only stand on a shore its hex reaches
    };
    cities.push(city);
    return city;
  };
  const kill = (city, year, cause) => {
    if (!city.alive) return;
    city.alive = false; city.died = Math.round(year); city.cause = cause;
    ruins.push({ name: city.name, cell: city.cell, kind: 'settlement', year: Math.round(year), cause, pop: Math.round(city.peak), culture: city.culture, founded: city.founded });
    say(year, 'ruin', `${city.name} is abandoned (${cause}).`, { city: city.id });
  };

  /** Give a town up and move its people to the nearest other; the last town standing stays. */
  function abandon(c, year, cause) {
    let best = null, bd = Infinity;
    for (const o of cities) { if (o === c || !o.alive) continue; const km = g.gc(o.cell, c.cell); if (km < bd) { bd = km; best = o; } }
    if (!best) return false;
    best.total += c.total; c.total = 0;
    kill(c, year, cause);
    return true;
  }

  /* --- the first landing --- */
  const rootCulture = newCulture(null, start, rootLang);
  const brief = foundingBrief(rng.fork('outpost'), W, P, depCells);
  const patronName = `${rootLang.name()} ${brief.patronWord}`, purpose = brief.reason;
  const landing = chooseLanding(W, P, cands, candScore, brief, rng);
  const first = found(landing, start, alienWorld ? 'native' : 'planetfall', null, clamp(target * 0.02, 60, 3000), rootCulture);
  first.roles.push(alienWorld ? 'oldest city' : 'planetfall colony');
  const colony = alienWorld ? null : new Colony({ town: first, year: start, people: first.total, brief, patron: patronName });
  let port = first; // where ships set down
  const govt0 = alienWorld ? chooseGovernment(rng, 0.5, P) : GOVERNMENTS[0];
  newPolity([first.id], start, govt0);
  if (alienWorld) say(start, 'founding', `${first.name} rises among the first cities of the ${rootCulture.name} peoples.`, { city: first.id });
  else say(start, 'planetfall', `PLANETFALL. The ${patronName} lands at ${first.name}: ${purpose.label}.`, { city: first.id });
  W.patron = alienWorld ? null : { name: patronName, purpose: purpose.label, purposeId: purpose.id };

  // the survey: charter colonies at the best sites, staggered by distance and luck
  const ranked = cands.filter((c) => c !== landing).map((c) => ({ c, d: g.gc(landing, c), v: candScore[c] }));
  const surveyN = alienWorld ? Math.min(ranked.length, 6) : clamp(Math.round(maxCities * 0.35), 1, 28);
  const survey = ranked.sort((a, b) => b.v - a.v).slice(0, surveyN).sort((a, b) => a.d - b.d);
  const maxD = Math.max(1, ...survey.map((x) => x.d));
  const queue = survey.map((x, i) => ({ ...x, t: start + (0.03 + 0.52 * (x.d / maxD) ** 0.8 + 0.05 * rng.next()) * hist * (0.7 + 0.6 * rng.next()) })).sort((a, b) => a.t - b.t);
  W.survey = { sites: surveyN, lastFounded: 0 };

  /* --- what each town can hold (catchment.js) --- */
  const catchments = new Catchments(W, P), network = new Connections(W, P);
  // calibrate density to the world's population class, so even a hostile world can hold what its profile says
  let capSum = 0;
  for (let b = 0; b < catchments.land.length; b++) capSum += catchments.land[b] * density(techAt(end));
  const boost = clamp((target * 1.15) / Math.max(1, capSum), 0.2, 20000);
  const deposits = (W.deposits ?? []).filter((d) => d.richness > 0.4);
  const oreNear = (c) => deposits.reduce((s2, d) => { const km = g.gc(d.cell, c.cell); return km < 250 ? s2 + d.richness * (1 - km / 250) : s2; }, 0);
  const ores = new Map();
  const capacity = (year, alive) => {
    const tech = techAt(year), dens = density(tech) * boost, land = catchments.shares(alive, tech), phi = offTheLand(tech);
    const roads = new Map();
    for (const l of network.links) if (l.mode === 'road') { roads.set(l.a, (roads.get(l.a) ?? 0) + 1); roads.set(l.b, (roads.get(l.b) ?? 0) + 1); }
    const seats = new Set(polities.filter((p) => p.alive).map((p) => p.capital));
    let all = 0, offers = 0;
    const pull = alive.map((c, i) => {
      if (!ores.has(c.id)) ores.set(c.id, oreNear(c));
      all += land[i] * dens;
      // agglomeration: work gathers where people already are, a little less than in proportion to them
      const a = offer(c, { capital: seats.has(c.id), starport: c === port, coastal: c.coastal, roads: roads.get(c.id) ?? 0, river: (W.riverOrder?.[c.cell] ?? 0) > 0, ore: ores.get(c.id) }) * (c.total + 300) ** 0.75;
      offers += a;
      return a;
    });
    const hold = new Map(), jobs = new Map();
    alive.forEach((c, i) => {
      const farm = (1 - phi) * land[i] * dens, work = phi * all * (pull[i] / Math.max(1e-9, offers));
      const worth = Math.max(0.5, 1 + 0.7 * advantage.score[c.cell]) * network.factor(c.id);
      // its own ground always feeds some: no town can hold nothing
      const own = Math.max(MIN_VIABLE * 4, 0.25 * hab[c.cell] * g.area[c.cell] * dens);
      const k = Math.max(own, (farm + work) * worth);
      hold.set(c.id, k);
      jobs.set(c.id, work / Math.max(1e-9, farm + work));
    });
    return { hold, jobs };
  };

  const immTotal = alienWorld ? 0 : 0.6 * target;
  const innovation = P.fx?.goldRush ? 1.2 : 1;
  let lastSecession = start, lastKnownK = new Map();
  const every = Math.max(1, Math.round(20 / dt)); // the network is looked at again about every twenty years
  const works = (year) => (text, town) => say(year, 'road', text, { city: town.id });
  let step = 0;

  for (let year = start + dt; year <= end; year += dt, step++) {
    const tech = techAt(year);
    // founding from the survey queue
    while (queue.length && queue[0].t <= year) {
      const q = queue.shift();
      if (cities.filter((c) => c.alive).length >= maxCities || used.has(q.c)) continue;
      const parent = first.alive ? first : cities.find((c) => c.alive);
      if (!parent) break;
      const c = found(q.c, year, 'survey', parent, clamp(target * 0.004 * (0.5 + rng.next()), 30, 400), cultures[parent.culture], parent.polity);
      parent.total *= 0.97;
      W.survey.lastFounded = Math.round(year);
      say(year, 'founding', `${c.name} is chartered as a survey colony${c.coastal ? ' on the coast' : ''}.`, { city: c.id });
    }
    const alive = cities.filter((c) => c.alive);
    if (step % every === 0 && alive.length) {
      network.update(year, alive, tech, works(year));
      for (const c of alive) (c.curve ??= []).push([Math.round(year), c.total]);
    }
    const { hold: K, jobs } = capacity(year, alive);
    lastKnownK = K;
    network.repaired();
    // growth with offworld immigration early on; those a town cannot hold go to towns that can
    const immYear = immTotal / hist * Math.exp(-3 * (year - start) / hist) * (3 / (1 - Math.exp(-3)));
    let weightSum = 0;
    for (const c of alive) {
      c.capacity = (K.get(c.id) ?? 0) + (c === first && colony ? colony.support(year) : 0);
      weightSum += Math.max(0, c.capacity - c.total) / Math.max(1, c.capacity);
    }
    const leaving = [];
    for (const c of alive) {
      const r = (alienWorld ? 0.011 : 0.024) * (0.7 + 0.1 * tech) * innovation;
      if (c.total <= c.capacity) {
        c.total += c.total * r * (1 - c.total / c.capacity) * dt;
        if (weightSum > 0 && immYear > 0) c.total += immYear * dt * (Math.max(0, c.capacity - c.total) / Math.max(1, c.capacity)) / weightSum;
      } else {
        // no more than about one in seventy leaves in a year
        const out = Math.min(c.total - c.capacity, c.total * (1 - Math.exp(-0.015 * dt)));
        c.total -= out;
        leaving.push([c, out]);
      }
    }
    for (const [from, out] of leaving) {
      const to = alive.map((c) => (c === from ? 0 : Math.max(0, c.capacity - c.total) / (1 + g.gc(from.cell, c.cell) / 500) ** 2));
      const sum = to.reduce((a, b) => a + b, 0);
      if (sum <= 0) { from.total += out; continue; } // nowhere has room: they stay and make do
      alive.forEach((c, i) => { c.total += (out * to[i]) / sum; });
    }
    for (const c of alive) if (c.total > c.peak) { c.peak = c.total; c.peakYear = Math.round(year); }
    colony?.step(year, dt, (K.get(first.id) ?? 0) * (1 - (jobs.get(first.id) ?? 0)), rng, (when, type, text) => say(when, type, text, { city: first.id }));
    // a place too small to carry on is given up, and its people go to the nearest town
    for (const c of alive) {
      if (!c.alive || c.total >= MIN_VIABLE || year - c.founded < 40) continue;
      if (abandon(c, within(year, c.id, c.founded), 'its people drifted away')) K.delete(c.id);
    }
    // daughter colonies from crowded cities
    if (alive.length < maxCities) {
      for (const parent of alive.slice().sort((a, b) => b.total - a.total)) {
        if (cities.filter((c) => c.alive).length >= maxCities) break;
        if (parent.total < 600 || parent.total / Math.max(1, parent.capacity) < 0.6 || !rng.chance(0.28 * dt / 5)) continue;
        let best = -1, bestV = 0;
        for (const q of cands) {
          if (used.has(q)) continue;
          const d = g.gc(parent.cell, q);
          if (d < 130 || d > 900 || cities.some((c) => c.alive && g.gc(c.cell, q) < 120)) continue;
          const luck = 0.7 + 0.6 * rng.next();
          if (candScore[q] * 1.9 * luck / (1 + d / 600) <= bestV) continue; // could not win even by the easiest way
          const onCoast = (c) => P.hasOceans && g.neighbours(c).some((j) => W.elev[j] <= 0);
          const effort = effortBetween(W, parent.cell, q, onCoast(parent.cell) && onCoast(q));
          // what is already there: the river basin or the line between two towns carries traffic a lone site would not see
          const sameRiver = W.riverOrder?.[q] > 0 && cities.some((c) => c.alive && W.riverOrder[c.cell] > 0 && W.basin[c.cell] === W.basin[q]);
          const between = alive.some((o) => o !== parent && g.gc(parent.cell, o.cell) < 900 && d + g.gc(q, o.cell) < g.gc(parent.cell, o.cell) * 1.15);
          // settlers follow the roads: land beside one is taken before land without
          if (candScore[q] * 1.9 * luck / (1 + effort / 600) <= bestV) continue;
          const v = candScore[q] * (1 + (sameRiver ? 0.25 : 0) + (between ? 0.2 : 0) + 0.4 * network.roadside(q, alive)) / (1 + effort / 600) * luck;
          if (v > bestV) { bestV = v; best = q; }
        }
        if (best < 0) continue;
        const moved = parent.total * 0.06;
        parent.total -= moved;
        const nearCulture = cities.filter((c) => c.alive && g.gc(c.cell, best) < 350 && c.id !== parent.id)[0];
        const c = found(best, year, 'daughter', parent, clamp(moved, 30, 4000), cultures[nearCulture && rng.chance(0.35) ? nearCulture.culture : parent.culture], parent.polity);
        say(year, 'founding', `${c.name} is founded by settlers from ${parent.name}.`, { city: c.id });
      }
    }
    // cultures drift apart with distance and time
    for (const c of cities) {
      if (!c.alive || year - c.founded < 60) continue;
      const cul = cultures[c.culture], origin = cities.find((x) => x.culture === cul.id);
      if (!origin || g.gc(origin.cell, c.cell) < 900 || !rng.chance(0.03 * dt / 5)) continue;
      const nc = newCulture(cul, year);
      c.culture = nc.id;
      say(year, 'culture', `The people of ${c.name} are now a distinct culture, the ${nc.name}.`, { city: c.id });
    }
    // disasters, plagues, tag-driven catastrophes
    for (const c of alive) {
      if (!c.alive) continue;
      for (const d of rollDisasters(W, P, rng, c.cell, dt)) {
        const loss = d.severity * (tech >= 3 ? 0.08 : 0.16);
        c.total *= 1 - loss;
        if (harmOf({ type: 'disaster', hazard: d.key })) network.disrupt(c.id, d.severity, tech, dt);
        say(within(year, c.id, c.founded), 'disaster', `${d.kind} strikes ${c.name}${loss > 0.06 ? ' with great loss of life' : ''}.`, { city: c.id, hazard: d.key, severity: d.severity });
        if (d.severity > 0.92 && tech <= 2 && c.total < 3000) kill(c, year, d.kind.toLowerCase());
      }
    }
    if (alive.length && rng.chance(0.012 * dt * (1 + alive.length / 40))) {
      const epi = rng.pick(alive), sev = 0.05 + rng.next() * 0.2 * (tech < 3 ? 1.4 : 0.6);
      const hit = [];
      for (const c of alive) if (g.gc(c.cell, epi.cell) < 1800) { c.total *= 1 - sev * (c === epi ? 1.4 : 0.7); hit.push(c.id); }
      say(year, 'plague', `A plague breaks out at ${epi.name} and reaches ${hit.length} settlement${hit.length === 1 ? '' : 's'}; about ${Math.round(sev * 100)}% of the afflicted die.`, { city: epi.id, towns: hit, severity: sev });
    }
    if (P.fx?.doom && rng.chance(0.08 * dt / 10)) {
      for (const c of alive) c.total *= 0.62;
      say(year, 'doom', 'The recurring catastrophe strikes the world again and the cities lose nearly half their people.', { towns: alive.map((c) => c.id), severity: 0.8 });
    }
    politics(year);
    moveSeats(year);
  }

  /** A seat of government left far behind moves, and the starport goes where the people have gone. */
  function moveSeats(year) {
    for (const pol of polities) {
      if (!pol.alive || year - pol.founded < 25) continue;
      const members = cities.filter((c) => c.alive && c.polity === pol.id);
      if (!members.length) continue;
      const biggest = members.reduce((a, b) => (b.total > a.total ? b : a)), seat = cities[pol.capital];
      if (seat?.alive && seat.polity === pol.id && seat.total >= biggest.total * 0.35) continue;
      if (seat === biggest) continue;
      pol.capital = biggest.id;
      say(year, 'politics', `The seat of ${pol.name} moves${seat?.alive ? ` from ${seat.name}` : ''} to ${biggest.name}.`, { polity: pol.id, city: biggest.id });
    }
    const alive = cities.filter((c) => c.alive);
    if (!alive.length) return;
    const flat = alive.filter((c) => W.slope[c.cell] < 0.015);
    const biggest = (flat.length ? flat : alive).reduce((a, b) => (b.total > a.total ? b : a));
    if (!port.alive) { port = biggest; say(year, 'politics', `The ships now set down at ${port.name}.`, { city: port.id }); }
    else if (techAt(year) >= 3 && year - start > 60 && biggest.total > port.total * 4) {
      say(year, 'politics', `A new starport opens at ${biggest.name}, which has far outgrown ${port.name}.`, { city: biggest.id });
      port = biggest;
    }
  }

  /* --- polities: secession, merger and war --- */
  function adjacency(a, b) {
    let best = Infinity;
    for (const x of cities) if (x.alive && x.polity === a) for (const y of cities) if (y.alive && y.polity === b) best = Math.min(best, g.gc(x.cell, y.cell));
    return best;
  }
  function strengthOf(pid) { return cities.reduce((s, c) => s + (c.alive && c.polity === pid ? c.total : 0), 0) * (1 + 0.2 * (polities[pid].military ?? 0)); }
  function secede(pol, year, force = false) {
    const members = cities.filter((c) => c.alive && c.polity === pol.id);
    if (members.length < 2) return null;
    const cap = cities[pol.capital];
    const seed2 = members.slice().sort((a, b) => g.gc(cap.cell, b.cell) - g.gc(cap.cell, a.cell))[0];
    const group = members.filter((c) => g.gc(c.cell, seed2.cell) < g.gc(c.cell, cap.cell));
    if (!group.length || group.length === members.length) return null;
    group.sort((a, b) => b.total - a.total);
    const np = newPolity(group.map((c) => c.id), year, undefined, pol.id);
    if (pol.capital < 0 || !cities[pol.capital].alive || cities[pol.capital].polity !== pol.id) pol.capital = members.find((c) => c.polity === pol.id)?.id ?? pol.capital;
    say(year, 'secession', `${np.name} breaks away from ${pol.name}${force ? ' in a civil war' : ''}.`, { polity: np.id, parent: pol.id });
    return np;
  }
  function politics(year) {
    const live = polities.filter((p) => p.alive);
    for (const p of live) {
      const mem = cities.filter((c) => c.alive && c.polity === p.id);
      if (!mem.length) { p.alive = false; p.ended = Math.round(year); continue; }
      if (cities[p.capital].polity !== p.id || !cities[p.capital].alive) p.capital = mem.slice().sort((a, b) => b.total - a.total)[0].id;
      // a colonial administration matures into a government of the colonists' own after a century or so
      if (p.government === 'Colonial administration' && year - p.founded > 90 + 40 * rng.next()) {
        const gov = chooseGovernment(rng, techAt(year), P), old = p.name;
        p.government = gov.n; p.noun = gov.noun; p.name = `${gov.noun} ${cultures[p.culture].lang.name()}`;
        say(year, 'independence', `${old} reorganises as the ${p.name}, a ${gov.n.toLowerCase()}.`, { polity: p.id });
      }
      const cap = cities[p.capital];
      const stretch = Math.max(...mem.map((c) => g.gc(c.cell, cap.cell))) / 1500;
      const warlords = P.fx?.polities ?? 1;
      if (mem.length >= (P.fx?.polities >= 4 ? 2 : 4) && year - Math.max(p.founded, lastSecession) > 30 && rng.chance(0.012 * dt * (1.2 - p.stability + 0.4 * stretch) * (warlords >= 4 ? 3 : 1))) {
        secede(p, year); lastSecession = year;
      }
    }
    // wars between neighbouring polities
    const liveNow = polities.filter((p) => p.alive);
    if (liveNow.length >= 2 && rng.chance(0.28 * dt / 5 * (1 + 0.5 * (P.war ?? 0)))) {
      const a = rng.pick(liveNow), nbrs = liveNow.filter((p) => p !== a && adjacency(a.id, p.id) < 1100);
      if (nbrs.length) {
        const b = rng.pick(nbrs);
        const sa = strengthOf(a.id) * (0.7 + 0.6 * rng.next()), sb = strengthOf(b.id) * (0.7 + 0.6 * rng.next());
        const [win, lose] = sa >= sb ? [a, b] : [b, a];
        const cause = rng.pick(WAR_CAUSES), dur = rng.int(1, 9);
        const lc = cities.filter((c) => c.alive && c.polity === lose.id).sort((x, y) => Math.min(...cities.filter((z) => z.alive && z.polity === win.id).map((z) => g.gc(z.cell, x.cell))) - Math.min(...cities.filter((z) => z.alive && z.polity === win.id).map((z) => g.gc(z.cell, y.cell))));
        const take = lc.length <= 2 ? lc : lc.slice(0, 1 + (rng.chance(0.35) ? 1 : 0));
        for (const c of take) { c.polity = win.id; c.total *= 0.94; network.disrupt(c.id, Math.min(0.9, 0.3 + dur * 0.07), techAt(year), dt); }
        for (const c of cities) if (c.alive && (c.polity === win.id || c.polity === lose.id)) c.total *= 0.97;
        const fought = within(year, wars.length, Math.max(0, ...take.map((c) => c.founded)));
        const war = { start: Math.round(fought - dur), end: Math.round(fought), a: a.id, b: b.id, winner: win.id, cause, taken: take.map((c) => c.id) };
        wars.push(war); a.wars.push(wars.length - 1); b.wars.push(wars.length - 1);
        say(fought, 'war', `${win.name} defeats ${lose.name} in a war over ${cause}${take.length ? `, taking ${take.map((c) => c.name).join(' and ')}` : ''}.`, { polity: win.id, towns: war.taken, severity: Math.min(0.9, 0.3 + dur * 0.07) });
        if (!lc.some((c) => c.polity === lose.id && c.alive)) { lose.alive = false; lose.ended = Math.round(year); say(year, 'conquest', `${lose.name} ceases to exist.`, { polity: lose.id }); }
        lose.stability = clamp(lose.stability - 0.1, 0.05, 1); win.stability = clamp(win.stability + 0.02, 0.05, 1);
      }
    }
    // small polities fold into a neighbour
    for (const p of polities.filter((x) => x.alive)) {
      const mem = cities.filter((c) => c.alive && c.polity === p.id);
      if (mem.length === 1 && mem[0].total < 400 && p.id !== 0 && rng.chance(0.08 * dt / 5)) {
        const nb2 = polities.filter((q) => q.alive && q !== p).sort((x, y) => adjacency(p.id, x.id) - adjacency(p.id, y.id))[0];
        if (nb2) { mem[0].polity = nb2.id; p.alive = false; p.ended = Math.round(year); say(year, 'merger', `${p.name} joins ${nb2.name}.`, { polity: nb2.id }); }
      }
    }
    // tags that force a political shape
    const mid = start + hist * 0.55;
    if (P.civilWar && year >= mid && year - dt < mid) {
      const big = polities.filter((p) => p.alive).sort((a, b) => strengthOf(b.id) - strengthOf(a.id))[0];
      const np = big && secede(big, year, true);
      if (np) { wars.push({ start: Math.round(year), end: null, a: big.id, b: np.id, winner: null, cause: 'a civil war over who rules', taken: [] }); say(year, 'war', `Civil war grips ${big.name}.`, { polity: big.id, towns: [big.capital, np.capital].filter((id) => id >= 0), severity: 0.6 }); }
    }
    if (P.tags?.includes('Cold War') && year >= start + hist * 0.6 && year - dt < start + hist * 0.6 && polities.filter((p) => p.alive).length < 2) {
      const big = polities.filter((p) => p.alive)[0];
      if (big) secede(big, year);
    }
  }
  /**
   * Give the largest power the world's named government. A government from the vault's record also means one regime rules
   * the whole world, unless the tags say it is divided; a tag alone describes the leading power and leaves its rivals be.
   */
  function installGovernment(r) {
    const members = (p) => cities.filter((c) => c.alive && c.polity === p.id);
    const sizeOf = (p) => members(p).reduce((s2, c) => s2 + c.total, 0);
    const live = polities.filter((p) => p.alive && members(p).length).sort((a, b) => sizeOf(b) - sizeOf(a));
    if (!live.length) return;
    const [ruler, ...rivals] = live, form = governmentForm(P.government);
    const unite = !!P.record?.government && !DIVIDED_TAGS.some((t) => P.tags?.includes(t)) && rivals.length > 0;
    const reform = ruler.government !== form.n;
    if (!reform && !unite) { ruler.like = form.like; return; }
    // after the last political event, so nothing in the chronicle contradicts it
    const last = Math.max(ruler.founded, ...log.filter((e) => e.polity !== undefined).map((e) => e.year));
    const year = r.int(Math.min(end, last + 1), end), old = ruler.name;
    if (reform) {
      ruler.name = `${form.noun} ${ruler.name.slice(ruler.noun.length + 1)}`;
      ruler.government = form.n; ruler.noun = form.noun;
    }
    ruler.like = form.like;
    if (unite) {
      for (const p of rivals) {
        for (const c of members(p)) c.polity = ruler.id;
        p.alive = false; p.ended = year;
      }
      say(year, 'merger', `${old} absorbs its ${rivals.length} rival${rivals.length > 1 ? 's' : ''}${reform ? ` and proclaims the ${ruler.name}` : ''}.`, { polity: ruler.id });
    } else say(year, 'independence', `${old} reorganises as the ${ruler.name}, a ${form.n.toLowerCase()}.`, { polity: ruler.id });
    if (!cities[ruler.capital].alive || cities[ruler.capital].polity !== ruler.id) ruler.capital = members(ruler).sort((a, b) => b.total - a.total)[0].id;
  }

  /* --- collapse, doom and decline --- */
  const survivors = () => cities.filter((c) => c.alive);
  if (failed || P.tomb) {
    const when = end - (P.tomb ? rng.int(40, Math.min(hist - 20, 260)) : rng.int(12, Math.min(90, hist - 10)));
    const cause = P.tomb ? 'a catastrophe that left no survivors' : rng.pick(COLLAPSE_CAUSES);
    say(when, 'collapse', P.tomb ? 'Everyone dies. The cities stand empty.' : `The colony fails: ${cause}.`);
    for (const c of survivors()) kill(c, when + rng.int(0, 8), cause);
    for (const p of polities) if (p.alive) { p.alive = false; p.ended = when; }
    W.collapsed = { year: when, cause };
  } else if (P.decline || P.doom) {
    for (const c of survivors()) c.total *= P.doom ? 0.7 : 0.8;
    say(end - 40, 'decline', P.doom ? 'The world is visibly failing; those who can leave are leaving.' : 'Falling numbers and falling hopes mark the last decades.');
  }

  /* --- calibrate to the target population --- */
  let total = survivors().reduce((s2, c) => s2 + c.total, 0);
  const scale = failed || P.tomb || total <= 0 ? 1 : clamp(target / total, 1e-3, 1e3);
  for (const c of cities) { c.total *= scale; c.peak *= scale; c.capacity *= scale; for (const point of c.curve ?? []) point[1] = Math.round(point[1] * scale); }
  W.popScale = scale;
  // a world of few people has few places: what the scaling leaves too small is folded into its neighbours
  for (const c of survivors().sort((a, b) => a.total - b.total)) if (c.total < MIN_VIABLE) abandon(c, end - rng.int(1, 20), 'its people drifted away');
  moveSeats(end);
  total = survivors().reduce((s2, c) => s2 + c.total, 0);

  /* --- the network as it stands today --- */
  {
    const standing = survivors();
    network.prune(standing);
    if (standing.length) network.update(end, standing, techAt(end));
    for (const c of standing) (c.curve ??= []).push([Math.round(end), c.total]);
    W.links = network.links;
    for (const c of standing) c.reach = network.access.get(c.id) ?? 0;
  }

  /* --- settle the final facts --- */
  const aliveCities = survivors().sort((a, b) => b.total - a.total);
  const tlNow = techAt(end);
  // who of a town's country lives in the town itself: all who do not farm, and a share of those who do; a small place whole
  const { jobs } = capacity(end, aliveCities);
  const village = VILLAGE[Math.round(clamp(tlNow, 0, 4))];
  for (const c of cities) {
    if (!c.alive) { c.pop = 0; continue; }
    const j = jobs.get(c.id) ?? 0, share = Math.max(j + (1 - j) * village, clamp((800 - c.total) / 600, 0, 1));
    c.pop = Math.max(1, Math.min(Math.floor(c.total), Math.round(c.total * Math.min(1, share))));
  }
  if (port.alive) port.roles.push('starport');
  W.starport = port.alive ? port.id : -1;
  W.colony = colony ? colony.record(W, P, tlNow, cultures) : null;
  aliveCities.forEach((c, i) => { c.rank = i; });
  for (const c of aliveCities) c.advantages = advantage.why(c.cell).slice(0, 3);
  // the government the vault or a world tag names is the one in power today
  if (P.government && aliveCities.length) installGovernment(rng.fork('government'));
  assignRoles(W, P, aliveCities, polities, tlNow);
  for (const c of aliveCities) c.facilities = FACILITY_RULES.filter((r) => r.test(c, tlNow, P)).map((r) => r.key);
  for (const c of aliveCities) if (c.roles.includes('starport') && !c.facilities.includes('port')) c.facilities.push('port');

  // pre-existing and tag ruins
  const oldRuins = makeRuins(W, P, rng.fork('ruins'), cands, start, rootLang, alienWorld);
  ruins.push(...oldRuins);

  // political geography: nearest-city claims over the terrain, limited by reach
  const wetCost = (a, b, km) => {
    if (W.ice?.[b]) return Infinity;
    const water = P.hasOceans && W.elev[b] <= 0;
    return km * (water ? 7 : 1 + 7 * Math.min(0.2, W.slope[b])) * (W.lake?.[b] >= 0 ? 2 : 1);
  };
  const terr = aliveCities.length ? g.distance(aliveCities.map((c) => c.cell), { cost: wetCost, max: 2600 }) : null;
  const owner = new Int16Array(N).fill(-1), culture = new Int16Array(N).fill(-1), city = new Int16Array(N).fill(-1), pop = new Float32Array(N);
  const reachOf = (c) => Math.min(1500, 220 + 150 * Math.sqrt(c.total / 2000));
  if (terr) {
    const rural = aliveCities.map(() => ({ cells: [], w: 0 }));
    for (let c = 0; c < N; c++) {
      const s2 = terr.src[c];
      if (s2 < 0 || (P.hasOceans && W.elev[c] <= 0)) continue;
      const ct = aliveCities[s2];
      if (terr.dist[c] > reachOf(ct)) continue;
      owner[c] = ct.polity; culture[c] = ct.culture; city[c] = ct.id;
      const w = hab[c] * g.area[c] * gauss(terr.dist[c], reachOf(ct) * 0.8);
      if (w > 0) { rural[s2].cells.push(c); rural[s2].w += w; }
    }
    aliveCities.forEach((ct, i) => {
      const urban = ct.pop, rest = Math.max(0, ct.total - urban);
      pop[ct.cell] += urban;
      const r = rural[i];
      if (r.w > 0) for (const c of r.cells) pop[c] += (rest * hab[c] * g.area[c] * gauss(terr.dist[c], reachOf(ct) * 0.8)) / r.w;
      else pop[ct.cell] += rest;
    });
  }

  // a majority filter takes the speckle out of the claims: borders become coherent lines, not scattered cells
  const settle = (arr) => {
    const out = Int16Array.from(arr);
    for (let pass = 0; pass < 2; pass++) {
      for (let c = 0; c < N; c++) {
        if (P.hasOceans && W.elev[c] <= 0) continue;
        const votes = new Map([[arr[c], 1.5]]);
        for (let k = 0; k < 6; k++) { const j = g.nbr[c * 6 + k]; if (j >= 0 && (!P.hasOceans || W.elev[j] > 0)) votes.set(arr[j], (votes.get(arr[j]) ?? 0) + 1); }
        let best = arr[c], bv = -1;
        for (const [v, n] of votes) if (n > bv) { bv = n; best = v; }
        out[c] = best;
      }
      arr.set(out);
    }
  };
  settle(owner); settle(culture);

  // names, stats and the chronicle
  for (const p of polities) { p.cities = cities.filter((c) => c.alive && c.polity === p.id).map((c) => c.id); p.pop = p.cities.reduce((s2, id) => s2 + cities[id].total, 0); }
  log.sort((a, b) => a.year - b.year);
  Object.assign(W, {
    cities, cityOf: city, polities, wars, ruins, cultures, history: log.sort((a, b) => a.year - b.year), founded: Math.round(start), historyYears: hist, totalPop: Math.round(total),
    pop, owner, culture, terrDist: terr?.dist ?? null, patronName, startYear: start, endYear: end, targetPop: target, alienWorld, techNow: tlNow,
  });
  W.aliveCities = aliveCities;
  // keep a handle on carrying capacity for the dossier
  W.capacities = lastKnownK;
}

function chooseGovernment(rng, tl, P) {
  const options = GOVERNMENTS.filter((g2) => g2.w > 0 && g2.tl <= Math.ceil(tl)).map((g2) => ({ ...g2, w: g2.w * (P.government && g2.n.toLowerCase().includes(String(P.government).toLowerCase().split(' ')[0]) ? 8 : 1) }));
  return pickW(rng, options.length ? options : GOVERNMENTS.filter((g2) => g2.w > 0));
}

/** City roles from place and circumstance. Transport adds port and junction roles later. */
function assignRoles(W, P, alive, polities, tl) {
  const g = W.grid;
  for (const p of polities) if (p.alive) { const c = alive.find((x) => x.id === p.capital); if (c && !c.roles.includes('capital')) c.roles.push('capital'); }
  const metal = (W.deposits ?? []).filter((d) => ['iron', 'copper', 'tin', 'gold', 'nickel', 'gems', 'diamond', 'coal', 'uranium', 'rareearth'].includes(d.type) && d.richness > 0.5);
  alive.slice(0, P.regionTarget || 0).forEach((c) => c.roles.push('regional centre')); // alive is ordered largest first
  alive.forEach((c) => {
    if (metal.some((d) => g.gc(d.cell, c.cell) <= workReach(tl))) c.roles.push('mining town'); // ore it can dig and bring in
    if (W.fertility[c.cell] > 0.7 && c.pop > 150) c.roles.push('farming centre');
    if (c.coastal && c.rank < Math.max(3, alive.length * 0.15)) c.roles.push('major port');
    if (alive.some((o) => o.polity !== c.polity && g.gc(o.cell, c.cell) < 700) && P.war > 0) c.roles.push('fortress');
    if (c.rank === 0 && !c.roles.includes('capital')) c.roles.push('primate city');
    if (tl >= 2 && c.pop > 40000 && W.deposits.some((d) => d.type === 'coal' && g.gc(d.cell, c.cell) < 500)) c.roles.push('industrial centre');
    if (P.tags?.includes('Pilgrimage Site') && c.rank === 2) c.roles.push('pilgrimage centre');
    if (c.pop > 8000 && c.rank < 4 && tl >= 1.5) c.roles.push('university');
  });
}

/** Ruins that pre-date the history: failed earlier colonies, alien works, Mandate relics. */
function makeRuins(W, P, rng, cands, start, lang, alien) {
  const out = [];
  const g = W.grid;
  const add = (kind, n, cause, ageRange, namePrefix) => {
    const pool = rng.sample(cands, Math.min(cands.length, n * 3));
    for (const c of pool.slice(0, n)) {
      out.push({ name: `${namePrefix ?? ''}${lang.name()}`.trim(), cell: c, kind, year: Math.round(start - rng.int(...ageRange)), cause, pop: kind === 'alien' ? 0 : rng.int(200, 9000), founded: null });
    }
  };
  if (P.tags?.includes('Abandoned Colony')) add('colony', rng.int(2, 4), 'an earlier colony that failed', [60, 250]);
  if (P.alienRuins > 0 || P.tags?.includes('Alien Ruins')) add('alien', Math.max(2, P.alienRuins || 4), 'the work of a vanished non-human civilisation', [4000, 90000], 'The ');
  if (P.tags?.includes('Mandate Base')) add('mandate', 1, 'a Terran Mandate installation', [500, 700], 'Mandate Base ');
  if (P.tags?.includes('Badlands World') || P.tags?.includes('Battleground')) add('war', rng.int(2, 5), 'a war that wrecked the surrounding land', [90, 400]);
  void g;
  return out;
}
