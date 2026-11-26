/**
 * The sector economy: a month-by-month interstellar market built on the Suns of Gold trade procedure.
 *
 *  - Every world has output and demand by cargo type (from its planet simulation when it has one, else a survey estimate).
 *    Stocks fill from production and drain through consumption and trade; scarcity and glut move the effective price modifiers,
 *    so prices answer traffic. Large lots move thin markets.
 *  - Merchant houses and free traders fly ships along spike lanes within their drive rating, choosing by expected profit per
 *    week after Friction, crew pay, fuel and risk, then roll the real 3d6 sale and the 1d10 trouble check.
 *  - Events (harvests, strikes, plagues, lodes, crackdowns, wars, raids, crazes) bend a world's markets for a while; local
 *    currencies float against the sector's reference credit with each world's trade balance.
 * Descriptive text, trouble entries and the commodity list are original to this tool.
 */
import { Rng } from '../kernel/rng.js';
import { clamp, mean } from '../kernel/math.js';
import { Language } from '../kernel/lang.js';
import { GOODS, TRADE_TYPES, TRADE_CLASSES, TRADE_TAGS, TROUBLE, salesChart, expectedMultiplier, rollSpec } from '../data/trade.js';
import { populationOf, techOf, classOf, tradeTagsOf, surveyEstimate, currencyBacking } from './profile.js';

/** What a world's market was built from; if this changes, its market starts afresh. */
const signature = (w) => JSON.stringify({ ...w, record: w.record?.raw });

const DAYS_PER_MONTH = 30.44;
const CREW_PAY_PER_DAY = 100;
const SHIP_COST_PER_TON = 1500;
const HOUSE_SUFFIX = ['Combine', 'Mercantile', 'Freight Line', 'Trading Company', 'Carriers', 'Exchange', 'Cartel', 'Haulage'];
const CURRENCY_NAMES = ['credit', 'mark', 'scrip', 'crown', 'thaler', 'bond'];

export const EVENTS = [
  { id: 'harvest', name: 'Bumper harvest', months: 3, supply: { Agricultural: 1.6, Livestock: 1.3 }, text: (w) => `A bumper harvest on ${w} floods the grain markets.` },
  { id: 'blight', name: 'Blight', months: 4, supply: { Agricultural: 0.45 }, demand: { Medical: 1.3 }, text: (w) => `Blight cuts the harvest on ${w}; food prices climb.` },
  { id: 'strike', name: 'General strike', months: 2, supply: { Tool: 0.55, Consumer: 0.55, Vehicle: 0.55, Postech: 0.6 }, fric: 1, text: (w) => `A general strike idles the factories of ${w}.` },
  { id: 'plague', name: 'Plague', months: 4, demand: { Medical: 3, Biotech: 2 }, quota: 0.7, fric: 1, text: (w) => `Plague on ${w}: medicine is gold and the ports are half closed.` },
  { id: 'lode', name: 'New lode', months: 6, supply: { Mineral: 1.8, Rare: 1.6 }, text: (w) => `Prospectors on ${w} strike a rich new lode.` },
  { id: 'crackdown', name: 'Crackdown', months: 3, fric: 2, banned: ['Luxury', 'Maltech'], text: (w) => `${w}'s government cracks down on imports and smuggling.` },
  { id: 'war', name: 'Border war', months: 6, demand: { Military: 4, Survival: 2, Medical: 1.8 }, trouble: 1, text: (w) => `War on the border of ${w}: arms and medicine are in demand.` },
  { id: 'pirates', name: 'Pirate raids', months: 3, trouble: 2, fric: 1, text: (w) => `Pirate raiders prey on the traffic of ${w}.` },
  { id: 'craze', name: 'Luxury craze', months: 3, demand: { Luxury: 3, Cultural: 2.5 }, text: (w) => `A craze for offworld luxuries sweeps ${w}.` },
  { id: 'pretech', name: 'Pretech find', months: 2, supply: { Pretech: 6 }, text: (w) => `Scavengers on ${w} unearth a cache of pretech.` },
  { id: 'colony', name: 'Colony drive', months: 5, demand: { Survival: 3, Agricultural: 1.4, Astronautic: 1.6 }, text: (w) => `${w} launches a colony drive and buys supplies in bulk.` },
];

export class SectorEconomy {
  /**
   * @param {object} sector
   * @param {{simulated?: Record<string, object>, year?: number, seed?: string}} [opts] simulated: worldId → W.economy
   */
  constructor(sector, opts = {}) {
    this.sector = sector;
    this.seed = opts.seed ?? sector.seed ?? sector.name;
    this.rng = new Rng(`econ:${this.seed}`);
    this.month = 0;
    this.year = opts.year ?? 3200;
    this.worlds = [];
    this.byId = new Map();
    this.byHex = new Map();
    this.houses = [];
    this.ships = [];
    this.news = [];
    this.laneFlow = new Map();
    this.history = [];
    this.dist = new Map();
    this.build(opts.simulated ?? {});
  }

  /* ---------- construction ---------- */

  build(simulated) {
    const r = this.rng.fork('build');
    for (const sys of this.sector.systems) {
      sys.worlds.forEach((w, wi) => {
        const cls = classOf(w), C = TRADE_CLASSES[cls], tags = tradeTagsOf(w, r);
        const pop = populationOf(w), tl = techOf(w), sim = simulated[w.id];
        const profile = sim ? { output: sim.output, demand: sim.demand, source: 'simulation', reach: sim.integration } : { ...surveyEstimate(w, r), reach: null };
        let fric = w.record?.tradeFriction > 0 ? w.record.tradeFriction : C.fric, trouble = C.trouble;
        if (!(w.record?.tradeFriction > 0)) for (const t of tags) fric += TRADE_TAGS[t].fric ?? 0;
        for (const t of tags) trouble += TRADE_TAGS[t].trouble ?? 0;
        let quotaMul = tags.reduce((a, t) => a * (TRADE_TAGS[t].quota ?? 1), 1);
        let reach = profile.reach;
        if (reach === null || reach === undefined) {
          const tg = w.tags ?? [];
          reach = [0.25, 0.35, 0.5, 0.75, 0.9, 0.95][clamp(Math.floor(tl), 0, 5)] - (tg.some((x) => ['Badlands World', 'Freak Weather', 'Seismic Instability'].includes(x)) ? 0.15 : 0) + (tg.includes('Urbanized Surface') ? 0.1 : 0);
        } else if (!(w.record?.tradeFriction > 0)) fric += reach < 0.25 ? 1 : 0;
        reach = clamp(reach, 0.05, 1);
        quotaMul *= 0.4 + 0.6 * reach;
        const lang = new Language(new Rng(`cur:${w.name}`));
        const mods = {};
        for (const [t, v] of Object.entries(C.mods)) mods[t] = (mods[t] ?? 0) + v;
        const banned = [];
        let scarceType = null;
        for (const t of tags) {
          const T = TRADE_TAGS[t];
          for (const [k, v] of Object.entries(T.demand ?? {})) mods[k] = (mods[k] ?? 0) + v;
          for (const [k, v] of Object.entries(T.supply ?? {})) mods[k] = (mods[k] ?? 0) - v;
          banned.push(...(T.banned ?? []));
          if (T.scarce) { scarceType = r.pick(['Agricultural', 'Medical', 'Survival', 'Tool', 'Mineral']); mods[scarceType] = (mods[scarceType] ?? 0) + 3; }
        }
        const supply = {}, demand = {}, stock = {};
        for (const t of TRADE_TYPES) { supply[t] = profile.output[t] ?? 0; demand[t] = profile.demand[t] ?? 0; stock[t] = demand[t] * (0.8 + r.next()); }
        const EW = {
          id: w.id, name: w.name, hex: sys.hex, world: w, sig: signature(w), cls, tags, pop, tl, fric: clamp(fric, 1, 8), trouble: clamp(trouble, 1, 6), quotaMul, reach, profile,
          mods, banned, supply, demand, stock, base: { supply: { ...supply }, demand: { ...demand } }, events: [], quotaUsed: {}, news: [], scarceType,
          currency: { name: `${lang.name()} ${r.pick(CURRENCY_NAMES)}`, backing: currencyBacking(w, r), rate: 1, balance: 0 },
          exports: 0, imports: 0, exportsBy: {}, importsBy: {}, hist: [], gdp: 0, lastPrice: {},
        };
        EW.quota = Math.floor((pop / 5000) * quotaMul);
        EW.gdp = (sim ? sim.gdp : pop * [400, 900, 3500, 12000, 30000, 60000][clamp(Math.floor(tl), 0, 5)]) / 12;
        EW.table = this.rollTable(EW, new Rng(`table:${w.id}`));
        this.worlds.push(EW); this.byId.set(w.id, EW);
        if (!this.byHex.has(sys.hex)) this.byHex.set(sys.hex, []);
        this.byHex.get(sys.hex).push(EW);
      });
    }
    this.buildFleets(r.fork('fleets'));
  }

  /** The world's d10 trade table: ten cargoes it deals in, weighted toward what it makes plenty of and what it badly needs. */
  rollTable(EW, rng) {
    const pool = GOODS.filter((g) => !g.types.some((t) => EW.banned.includes(t)) && g.tl <= Math.max(EW.tl + 1, 1)).map((g) => {
      let w = 0.2;
      for (const t of g.types) w += (EW.supply[t] > 0 ? Math.min(4, Math.log10(EW.supply[t] + 1)) : 0) * 0.6 + (EW.demand[t] > 0 ? Math.min(3, Math.log10(EW.demand[t] + 1)) * 0.3 : 0) + Math.abs(EW.mods[t] ?? 0) * 0.35;
      return { g, w };
    });
    const picks = [];
    const bag = pool.slice();
    while (picks.length < 10 && bag.length) {
      const it = rng.weighted(bag);
      picks.push(it.g.id);
      bag.splice(bag.indexOf(it), 1);
    }
    return picks;
  }

  buildFleets(r) {
    const worlds = this.worlds.filter((w) => w.pop > 0);
    if (!worlds.length) return;
    const major = worlds.filter((w) => w.tl >= 3).sort((a, b) => b.pop - a.pop);
    const nHouses = clamp(Math.round(worlds.length / 8), 2, 6);
    const lang = new Language(r);
    for (let i = 0; i < nHouses; i++) {
      const hq = (major.length ? major : worlds)[i % Math.max(1, (major.length ? major : worlds).length)];
      this.houses.push({ id: this.houses.length, name: `${lang.name()} ${r.pick(HOUSE_SUFFIX)}`, hq: hq.id, cash: 0, free: false, profit: 0, dividends: 0, ships: [], revenue: 0 });
    }
    const addShip = (house, home, big) => {
      const cap = big ? r.pick([200, 300, 500, 800, 1000, 1500]) : r.pick([100, 150, 200, 300]);
      const ship = {
        id: this.ships.length, name: `${lang.name()} ${r.pick(['Star', 'Venture', 'Fortune', 'Drifter', 'Pride', 'Wanderer', 'Hope'])}`, house: house.id, cap, drive: big ? r.int(2, 4) : r.int(1, 3),
        at: home.hex, to: null, eta: 0, cargo: null, crew: 3 + Math.round(cap / 120), value: cap * SHIP_COST_PER_TON, profit: 0, legs: 0, idle: 0,
      };
      this.ships.push(ship); house.ships.push(ship.id);
      house.cash += ship.value * (0.6 + r.next());
    };
    for (const h of this.houses) {
      const home = this.byId.get(h.hq);
      const n = r.int(3, 6);
      for (let i = 0; i < n; i++) addShip(h, home, true);
    }
    const free = Math.max(2, Math.round(worlds.length / 3));
    for (let i = 0; i < free; i++) {
      const home = r.pick(worlds);
      const house = { id: this.houses.length, name: `Free trader ${lang.name()}`, hq: home.id, cash: 0, free: true, profit: 0, dividends: 0, ships: [], revenue: 0 };
      this.houses.push(house);
      addShip(house, home, false);
    }
  }

  /**
   * Continue another economy in this freshly built one (the sector was reloaded): the date, news, houses and ships carry
   * on, and so does the market of every world that has not changed. The old economy must not be used afterwards.
   */
  carryOver(old) {
    this.month = old.month; this.year = old.year; this.history = old.history;
    this.worlds = this.worlds.map((fresh) => {
      const prev = old.byId.get(fresh.id);
      return prev && prev.sig === fresh.sig ? Object.assign(prev, { world: fresh.world }) : fresh;
    });
    this.byId = new Map(this.worlds.map((w) => [w.id, w]));
    for (const list of this.byHex.values()) list.forEach((w, i) => { list[i] = this.byId.get(w.id); });
    this.news = old.news.filter((n) => this.byId.has(n.world));
    this.laneFlow = new Map([...old.laneFlow].filter(([k]) => k.split('-').every((hex) => this.byHex.has(hex))));
    if (!old.ships.length || !this.worlds.length) return;
    this.houses = old.houses; this.ships = old.ships;
    for (const h of this.houses) if (!this.byId.has(h.hq)) h.hq = this.worlds[0].id;
    for (const ship of this.ships) {
      if (ship.sold || [ship.at, ship.to].every((hex) => !hex || this.byHex.has(hex))) continue;
      // its port or destination is gone: it turns up at headquarters, and any cargo is written off
      Object.assign(ship, { at: this.byId.get(this.houses[ship.house].hq).hex, to: null, eta: 0, cargo: null });
    }
  }

  /** Replace a world's profile (called after its planet is simulated, so its market follows the simulation). */
  setSimulated(worldId, sim) {
    const EW = this.byId.get(worldId);
    if (!EW || !sim) return;
    EW.profile = { output: sim.output, demand: sim.demand, source: 'simulation', reach: sim.integration };
    for (const t of TRADE_TYPES) { EW.base.supply[t] = sim.output[t] ?? 0; EW.base.demand[t] = sim.demand[t] ?? 0; EW.supply[t] = EW.base.supply[t]; EW.demand[t] = EW.base.demand[t]; }
    EW.gdp = sim.gdp / 12;
    if (sim.integration) { EW.reach = clamp(sim.integration, 0.05, 1); EW.quota = Math.floor((EW.pop / 5000) * EW.quotaMul * (0.4 + 0.6 * EW.reach) / (0.4 + 0.6 * clamp(EW.reach, 0.05, 1))); }
    EW.table = this.rollTable(EW, new Rng(`table:${worldId}:sim`));
  }

  /* ---------- prices ---------- */

  /** Effective price modifier of a cargo type at a world: class and tags, market scarcity, and live events. */
  modOf(EW, type) {
    const supply = EW.supply[type] ?? 0, demand = EW.demand[type] ?? 0, stock = EW.stock[type] ?? 0;
    const z = (demand - supply) / (demand + supply + 1);
    const cover = stock / (demand + 1);
    const stockMod = cover < 0.3 ? 1.5 : cover > 3 ? -1.5 : 0;
    let m = (EW.mods[type] ?? 0) + 3 * 0.6 * z + stockMod;
    for (const ev of EW.events) if (ev.def.demand?.[type]) m += Math.log2(ev.def.demand[type]) * 0.8; else if (ev.def.supply?.[type]) m -= Math.log2(ev.def.supply[type]) * 0.8;
    return clamp(m, -6, 6);
  }

  goodMod(EW, good) { return mean(good.types.map((t) => this.modOf(EW, t))); }

  /** Expected price per tonne for buying (the world sells) or selling (the world buys) `tons`, with lot slippage. */
  quote(EW, good, side, tons = 0) {
    const m = this.goodMod(EW, good);
    let p = good.price * expectedMultiplier(m);
    const types = good.types, stockAvail = Math.max(1, mean(types.map((t) => EW.stock[t] ?? 0)) + EW.quota), depth = Math.max(1, mean(types.map((t) => EW.demand[t] ?? 0)) + EW.quota * 0.5);
    if (side === 'buy') p *= 1 + 0.45 * (tons / stockAvail) + 0.03 * EW.fric;
    else p *= (1 - 0.04 * EW.fric) * (1 - 0.4 * clamp(tons / depth, 0, 1));
    return p;
  }

  /* ---------- routes ---------- */

  /** Days between every pair of systems for a given drive rating (a lane is usable when its length fits the drive). */
  distances(drive) {
    if (this.dist.has(drive)) return this.dist.get(drive);
    const adj = new Map(this.sector.systems.map((s) => [s.hex, []]));
    for (const l of this.sector.lanes) if (l.hexes <= drive) { adj.get(l.a)?.push([l.b, l.hexes * 6 + 1]); adj.get(l.b)?.push([l.a, l.hexes * 6 + 1]); }
    const out = new Map();
    for (const s of this.sector.systems) {
      const d = new Map([[s.hex, 0]]), todo = [s.hex];
      while (todo.length) {
        todo.sort((a, b) => d.get(b) - d.get(a));
        const c = todo.pop();
        for (const [n, w] of adj.get(c) ?? []) if (d.get(c) + w < (d.get(n) ?? Infinity)) { d.set(n, d.get(c) + w); todo.push(n); }
      }
      out.set(s.hex, d);
    }
    this.dist.set(drive, out);
    return out;
  }

  /** Lanes along the cheapest route (for lane flow accounting). */
  routeLanes(from, to, drive) {
    const adj = new Map(this.sector.systems.map((s) => [s.hex, []]));
    for (const l of this.sector.lanes) if (l.hexes <= drive) { adj.get(l.a)?.push([l.b, l.hexes * 6 + 1]); adj.get(l.b)?.push([l.a, l.hexes * 6 + 1]); }
    const d = new Map([[from, 0]]), prev = new Map(), todo = [from];
    while (todo.length) {
      todo.sort((a, b) => d.get(b) - d.get(a));
      const c = todo.pop();
      if (c === to) break;
      for (const [n, w] of adj.get(c) ?? []) if (d.get(c) + w < (d.get(n) ?? Infinity)) { d.set(n, d.get(c) + w); prev.set(n, c); todo.push(n); }
    }
    const keys = [];
    for (let x = to; prev.has(x); x = prev.get(x)) keys.push(prev.get(x) < x ? `${prev.get(x)}-${x}` : `${x}-${prev.get(x)}`);
    return keys;
  }

  /** The best deal a ship can make from where it is: cargo, destination and profit per week, or null. */
  bestDeal(ship, cash) {
    const dist = this.distances(ship.drive).get(ship.at);
    if (!dist) return null;
    let best = null;
    for (const src of this.byHex.get(ship.at) ?? []) {
      for (const [hex, days] of dist) {
        if (hex === ship.at || days <= 0) continue;
        for (const dst of this.byHex.get(hex) ?? []) {
          if (dst.pop <= 0) continue;
          const crew = ship.crew * CREW_PAY_PER_DAY * days, fuel = ship.cap * 4 * days / 6;
          for (const gid of src.table) {
            const good = GOODS[gid];
            if (good.types.some((t) => dst.banned.includes(t) || src.banned.includes(t))) continue;
            const avail = Math.min(...good.types.map((t) => Math.max(0, (src.stock[t] ?? 0) - 0.2 * (src.demand[t] ?? 0))));
            const quota = Math.max(0, src.quota - (src.quotaUsed[good.id] ?? 0));
            let tons = Math.floor(Math.min(ship.cap, quota, avail, cash / Math.max(1, good.price * 0.5)));
            if (tons < 5) continue;
            for (let iter = 0; iter < 2; iter++) {
              const risk = 1 - 0.18 * ((dst.troubleNow ?? dst.trouble) / 10); // trouble is a 1d10 check each arrival
              const buy = this.quote(src, good, 'buy', tons), sell = this.quote(dst, good, 'sell', tons) * risk;
              const affordable = Math.floor(cash / buy);
              if (affordable < tons) tons = Math.max(0, affordable);
              if (tons < 5) break;
              const profit = tons * (sell - buy) - crew - fuel;
              const perWeek = profit / (days / 7);
              if (iter === 1 && (!best || perWeek > best.perWeek) && profit > 0.08 * tons * buy) best = { src, dst, good, tons, days, profit, perWeek, buy, sell, to: hex };
            }
          }
        }
      }
    }
    return best;
  }

  /* ---------- the monthly step ---------- */

  stepMonth() {
    const r = this.rng.fork(`m${this.month}`);
    this.laneMonth = new Map();
    for (const EW of this.worlds) this.updateWorld(EW, r);
    this.houses.forEach((h) => { h.monthProfit = 0; });
    for (const ship of this.ships) this.stepShip(ship, r);
    for (const EW of this.worlds) this.settleWorld(EW, r);
    this.stepHouses(r);
    for (const [k, v] of this.laneMonth) this.laneFlow.set(k, (this.laneFlow.get(k) ?? 0) * 0.7 + v * 0.3);
    this.month++;
    if (this.month % 12 === 0) this.year++;
    this.history.push({ month: this.month, gdp: this.gdp(), flow: [...this.laneMonth.values()].reduce((a, b) => a + b, 0) });
    if (this.history.length > 240) this.history.shift();
    if (this.news.length > 120) this.news.length = 120;
  }

  advance(months) {
    for (let i = 0; i < months; i++) this.stepMonth();
  }

  updateWorld(EW, r) {
    EW.quotaUsed = {};
    EW.events = EW.events.filter((e) => e.until > this.month);
    // multipliers from events
    const sm = {}, dm = {};
    EW.fricEv = 0; EW.troubleEv = 0; EW.quotaEv = 1;
    for (const e of EW.events) {
      for (const [t, v] of Object.entries(e.def.supply ?? {})) sm[t] = (sm[t] ?? 1) * v;
      for (const [t, v] of Object.entries(e.def.demand ?? {})) dm[t] = (dm[t] ?? 1) * v;
      EW.fricEv += e.def.fric ?? 0; EW.troubleEv += e.def.trouble ?? 0; EW.quotaEv *= e.def.quota ?? 1;
    }
    for (const t of TRADE_TYPES) {
      const noise = 0.94 + r.next() * 0.12;
      EW.supply[t] = EW.base.supply[t] * (sm[t] ?? 1) * noise;
      EW.demand[t] = EW.base.demand[t] * (dm[t] ?? 1) * (0.96 + r.next() * 0.08);
      // stocks fill from production and drain by consumption
      EW.stock[t] = Math.max(0, EW.stock[t] + EW.supply[t] - EW.demand[t]);
      const cap = EW.demand[t] * 4 + EW.supply[t] * 3 + 5; // spoilage, dumping and warehousing limits
      if (EW.stock[t] > cap) EW.stock[t] = cap + (EW.stock[t] - cap) * 0.4;
    }
    EW.fricNow = clamp(EW.fric + EW.fricEv, 1, 9); EW.troubleNow = clamp(EW.trouble + EW.troubleEv, 1, 8);
    EW.quota = Math.floor((EW.pop / 5000) * EW.quotaMul * EW.quotaEv);
    // events
    if (r.chance(0.045) && EW.pop > 0) {
      const def = r.pick(EVENTS);
      if (!EW.events.some((e) => e.def.id === def.id)) {
        EW.events.push({ def, until: this.month + def.months + r.int(0, 2), from: this.month });
        for (const b of def.banned ?? []) if (!EW.banned.includes(b)) EW.banned.push(b);
        const text = def.text(EW.name);
        EW.news.unshift({ month: this.month, text }); this.news.unshift({ month: this.month, world: EW.id, text, kind: def.id });
        if (EW.news.length > 12) EW.news.length = 12;
      }
    }
    if (EW.events.length === 0) EW.banned = EW.banned.filter((t) => !EVENTS.some((e) => e.banned?.includes(t)) || (TRADE_TAGS[EW.tags[0]]?.banned ?? []).includes(t));
  }

  stepShip(ship, r) {
    const house = this.houses[ship.house];
    let budget = DAYS_PER_MONTH;
    for (let guard = 0; guard < 6 && budget > 0; guard++) {
      if (ship.to) {
        if (ship.eta > budget) { ship.eta -= budget; budget = 0; break; }
        budget -= ship.eta; ship.eta = 0;
        this.arrive(ship, house, r);
        continue;
      }
      const deal = this.bestDeal(ship, house.cash * (house.free ? 1 : 0.4));
      if (!deal) {
        ship.idle++;
        house.cash -= ship.crew * CREW_PAY_PER_DAY * budget * 0.15 + ship.value * 0.001; // a ship in port still costs money
        if (ship.idle > 3 && r.chance(0.4)) this.reposition(ship);
        break;
      }
      ship.idle = 0;
      this.depart(ship, house, deal, r);
    }
  }

  depart(ship, house, d, r) {
    const { src, good, tons } = d;
    const buy = this.quote(src, good, 'buy', tons) * (0.97 + 0.06 * r.next());
    const cost = tons * buy;
    house.cash -= cost + ship.cap * 4 * d.days / 6; // the purchase and the fuel for the run
    for (const t of good.types) src.stock[t] = Math.max(0, (src.stock[t] ?? 0) - tons / good.types.length);
    src.quotaUsed[good.id] = (src.quotaUsed[good.id] ?? 0) + tons;
    src.exports += cost; src.currency.balance += cost; src.exportsBy[good.n] = (src.exportsBy[good.n] ?? 0) + tons;
    ship.cargo = { good: good.id, tons, cost, from: src.id }; ship.to = d.to; ship.eta = d.days + r.next() * 2; ship.legsDays = d.days;
    ship.from = ship.at;
    ship.at = null;
    for (const key of this.routeLanes(ship.from, d.to, ship.drive)) this.laneMonth.set(key, (this.laneMonth.get(key) ?? 0) + cost);
  }

  arrive(ship, house, r) {
    const dst = (this.byHex.get(ship.to) ?? []).find((w) => w.pop > 0) ?? this.byHex.get(ship.to)?.[0];
    const c = ship.cargo;
    ship.at = ship.to; ship.to = null;
    if (!c || !dst) { ship.cargo = null; return; }
    const good = GOODS[c.good];
    let tons = c.tons, delay = 0, fricExtra = 0, note = '';
    // trouble: roll 1d10 against the world's threshold
    if (r.int(1, 10) <= (dst.troubleNow ?? dst.trouble)) {
      const table = TROUBLE[dst.cls] ?? TROUBLE.Agricultural, entry = table[r.int(0, 5)], amount = rollSpec(r, entry[2]);
      if (entry[0] === 'delay') delay = amount * 7; else if (entry[0] === 'loss') tons = Math.max(0, Math.floor(tons * (1 - Math.min(1, amount / 10)))); else fricExtra = amount;
      note = entry[1];
      if (note && r.chance(0.5)) this.news.unshift({ month: this.month, world: dst.id, kind: 'trouble', text: `${ship.name} at ${dst.name}: ${note.toLowerCase()}.` });
    }
    const roll = r.d(3, 6), mod = this.goodMod(dst, good);
    const mult = salesChart(roll + mod);
    const depth = Math.max(1, mean(good.types.map((t) => dst.demand[t] ?? 0)) + dst.quota * 0.5);
    const slip = 1 - 0.4 * clamp(tons / depth, 0, 1);
    const fric = clamp((dst.fricNow ?? dst.fric) + fricExtra, 1, 12);
    const proceeds = tons * good.price * mult * (1 - 0.04 * fric) * slip;
    const crew = ship.crew * CREW_PAY_PER_DAY * (ship.legsDays + delay);
    house.cash += proceeds - crew;
    const profit = proceeds - c.cost - crew;
    ship.profit += profit; ship.legs++; house.profit += profit; house.monthProfit = (house.monthProfit ?? 0) + profit; house.revenue += proceeds;
    for (const t of good.types) dst.stock[t] = (dst.stock[t] ?? 0) + tons / good.types.length;
    dst.imports += proceeds; dst.currency.balance -= proceeds; dst.importsBy[good.n] = (dst.importsBy[good.n] ?? 0) + tons;
    ship.last = { good: good.n, tons, from: c.from, to: dst.id, roll, mod: +mod.toFixed(1), mult, profit: Math.round(profit), note };
    ship.eta = delay > 0 ? delay : 0; // a delay holds the ship in port
    ship.cargo = null;
  }

  /** A ship with no profitable run moves toward the busiest world within reach. */
  reposition(ship) {
    const dist = this.distances(ship.drive).get(ship.at);
    if (!dist) return;
    let best = null;
    for (const [hex, d] of dist) {
      if (hex === ship.at) continue;
      const pop = Math.max(...(this.byHex.get(hex) ?? [{ pop: 0 }]).map((w) => w.pop));
      const s = Math.log10(pop + 10) / (1 + d / 20);
      if (!best || s > best.s) best = { hex, d, s };
    }
    if (best) { ship.from = ship.at; ship.to = best.hex; ship.eta = best.d; ship.cargo = null; ship.at = null; ship.legsDays = best.d; }
  }

  settleWorld(EW) {
    // the currency floats against the reference credit with the trade balance
    const scale = EW.gdp + 1;
    const bal = EW.currency.balance / scale;
    EW.currency.rate = clamp(EW.currency.rate * (1 + 0.05 * Math.tanh(bal * 4)), 0.3, 3);
    EW.currency.balance *= 0.5;
    EW.hist.push({ month: this.month, rate: EW.currency.rate, exports: EW.exports, imports: EW.imports });
    if (EW.hist.length > 120) EW.hist.shift();
    EW.exports = 0; EW.imports = 0;
    const stockValue = (t) => EW.stock[t] ?? 0;
    void stockValue;
  }

  stepHouses(r) {
    for (const h of this.houses) {
      if (h.free) continue;
      const fleetValue = h.ships.reduce((a, id) => a + this.ships[id].value, 0);
      if (h.cash > fleetValue * 2.2) { const div = (h.cash - fleetValue * 2) * 0.15; h.cash -= div; h.dividends += div; }
      if (h.cash > fleetValue * 1.4 && (h.monthProfit ?? 0) > 0 && h.ships.length < 14 && r.chance(0.2)) {
        const hq = this.byId.get(h.hq), cap = r.pick([300, 500, 800, 1000]);
        const ship = { id: this.ships.length, name: `${h.name.split(' ')[0]} ${r.pick(['Resolve', 'Venture', 'Dawn', 'Meridian'])}`, house: h.id, cap, drive: r.int(2, 4), at: hq.hex, to: null, eta: 0, cargo: null, crew: 3 + Math.round(cap / 120), value: cap * SHIP_COST_PER_TON, profit: 0, legs: 0, idle: 0 };
        this.ships.push(ship); h.ships.push(ship.id); h.cash -= ship.value;
        this.news.unshift({ month: this.month, world: h.hq, kind: 'house', text: `${h.name} commissions a new hull, the ${ship.name}.` });
      }
      if (h.cash < -fleetValue * 0.3 && h.ships.length > 2) { // a failing house sells a hull
        const id = h.ships.pop(); h.cash += this.ships[id].value * 0.5; this.ships[id].sold = true; this.ships[id].at = null; this.ships[id].to = null;
        this.news.unshift({ month: this.month, world: h.hq, kind: 'house', text: `${h.name} sells a hull to cover its debts.` });
      }
    }
    this.ships = this.ships.map((s) => s);
  }

  /* ---------- views ---------- */

  gdp() { return this.worlds.reduce((a, w) => a + w.gdp, 0) * 12; }

  /** Total value moving on lanes now, per month. */
  laneTraffic() {
    return [...this.laneFlow.values()].reduce((a, b) => a + b, 0);
  }

  /** A world's full market for display. */
  worldMarket(worldId) {
    const EW = this.byId.get(worldId);
    if (!EW) return null;
    const table = EW.table.map((gid, i) => {
      const good = GOODS[gid], m = this.goodMod(EW, good), buy = this.quote(EW, good, 'buy', 0), sell = this.quote(EW, good, 'sell', 0);
      const prev = EW.lastPrice[gid] ?? sell;
      EW.lastPrice[gid] = sell;
      return { roll: i + 1, good, mod: m, buy, sell, trend: sell > prev * 1.02 ? 'up' : sell < prev * 0.98 ? 'down' : 'flat', banned: good.types.some((t) => EW.banned.includes(t)), stockTons: Math.round(mean(good.types.map((t) => EW.stock[t] ?? 0))) };
    });
    const wanted = TRADE_TYPES.map((t) => ({ type: t, z: ((EW.demand[t] ?? 0) - (EW.supply[t] ?? 0)) / ((EW.demand[t] ?? 0) + (EW.supply[t] ?? 0) + 1), demand: EW.demand[t], supply: EW.supply[t] }))
      .filter((x) => x.demand > 0.5).sort((a, b) => b.z - a.z).slice(0, 5);
    const trouble = (TROUBLE[EW.cls] ?? []).map((t, i) => ({ roll: i + 1, kind: t[0], text: t[1], amount: t[2] }));
    return { world: EW, table, wanted, trouble, events: EW.events, news: EW.news, class: TRADE_CLASSES[EW.cls], tagInfo: EW.tags.map((t) => ({ name: t, note: TRADE_TAGS[t].note })) };
  }

  /**
   * The trade desk: roll the Suns of Gold procedure for any cargo at any world.
   * @param {{side?: 'sell'|'buy', tons?: number, rng?: Rng}} [o]
   */
  tradeDesk(worldId, goodId, o = {}) {
    const EW = this.byId.get(worldId), good = GOODS[goodId];
    if (!EW || !good) return null;
    const r = o.rng ?? new Rng(`desk:${worldId}:${goodId}:${this.month}:${Math.random()}`);
    const tons = o.tons ?? 20, dice = [r.int(1, 6), r.int(1, 6), r.int(1, 6)], roll = dice[0] + dice[1] + dice[2];
    const mod = this.goodMod(EW, good), fric = EW.fricNow ?? EW.fric;
    const mult = salesChart(roll + mod), trouble = r.int(1, 10), thr = EW.troubleNow ?? EW.trouble;
    let troubleEntry = null;
    if (trouble <= thr) { const t = (TROUBLE[EW.cls] ?? TROUBLE.Agricultural)[r.int(0, 5)]; troubleEntry = { kind: t[0], text: t[1], amount: rollSpec(r, t[2]) }; }
    const gross = tons * good.price * mult;
    return { world: EW.name, good: good.n, tons, dice, roll, mod: +mod.toFixed(2), friction: fric, multiplier: mult, base: good.price, gross, net: gross * (1 - 0.04 * fric), troubleRoll: trouble, troubleThreshold: thr, trouble: troubleEntry, banned: good.types.some((t) => EW.banned.includes(t)) };
  }

  /** Sector-wide numbers for the Economy panel. */
  summary() {
    const live = this.ships.filter((s) => !s.sold);
    return {
      gdp: this.gdp(), traffic: this.laneTraffic(), ships: live.length, inTransit: live.filter((s) => s.to).length, month: this.month, year: this.year, monthOfYear: this.month % 12,
      houses: this.houses.filter((h) => !h.free).map((h) => ({ ...h, fleet: h.ships.length, value: h.ships.reduce((a, id) => a + this.ships[id].value, 0) })),
      free: this.houses.filter((h) => h.free).length, news: this.news.slice(0, 30),
    };
  }
}

export { TRADE_TYPES, GOODS };
