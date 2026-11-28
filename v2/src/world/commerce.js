/**
 * What a town has to work with: the resources within its reach and the trade that comes through it. The industries a town
 * can follow, the size of its harbour and the make-up of its quarters are read from this and nowhere else.
 */
import { BIOME, DEPOSITS } from '../data/earth.js';
import { clamp } from '../kernel/math.js';
import { riverWidth, navigableWidth } from '../network/geometry.js';

/** How far from a town its people can work a deposit and bring it in, km, by tech level 0 to 4: carts, then rail, then more. */
const WORK_KM = [40, 60, 120, 200, 300];
export const workReach = (tech) => WORK_KM[clamp(Math.floor(tech), 0, 4)];

const FOREST = new Set([5, 6, 7, 8, 15, 16, 18]);
const GRASS = new Set(['Temperate grassland', 'Tropical savanna', 'Semi-arid shrubland', 'Cold desert and steppe', 'Mediterranean woodland'].map((n) => BIOME[n]));
const TRADE_OF = new Map(DEPOSITS.map((d) => [d.id, d.trade]));

/** The land cells of the country round a town: out to some 60 km. */
function countryOf(W, cell) {
  const g = W.grid, rings = g.spacing < 45 ? 2 : 1, seen = new Set([cell]);
  let edge = [cell];
  for (let r = 0; r < rings; r++) {
    const next = [];
    for (const c of edge) for (const j of g.neighbours(c)) if (!seen.has(j)) { seen.add(j); next.push(j); }
    edge = next;
  }
  return [...seen].filter((c) => !W.params.hasOceans || W.elev[c] > 0);
}

/**
 * The resources a town can work.
 * @returns {{deposits: {name:string, trade:string, richness:number, km:number, near:boolean}[], fertility:number, grass:number,
 *   forest:number, water: 'sea'|'lake'|'river'|null, harbour: boolean}} `near` deposits are the town's own to dig; others it
 *   can only process. Shares are of the country round.
 */
export function resourcesOf(W, town) {
  const g = W.grid, c = town.cell, tech = W.techNow ?? W.params.tech, reach = workReach(tech);
  const deposits = (W.deposits ?? [])
    .map((d) => ({ name: d.name, trade: TRADE_OF.get(d.type), richness: Math.min(1, d.richness), km: Math.round(g.gc(d.cell, c)) }))
    .filter((d) => d.km <= reach * 2)
    .map((d) => ({ ...d, near: d.km <= reach }))
    .sort((a, b) => b.richness / (1 + b.km / reach) - a.richness / (1 + a.km / reach));
  const land = countryOf(W, c), share = (test) => (land.length ? land.filter(test).length / land.length : 0);
  const river = W.riverOrder?.[c] > 0 ? riverWidth(W.discharge[c]) : 0;
  const water = town.coastal ? 'sea' : g.neighbours(c).some((j) => W.lake?.[j] >= 0 && W.lakeDepth[j] > 0) ? 'lake' : river >= 25 ? 'river' : null;
  return {
    deposits,
    fertility: land.length ? land.reduce((s, j) => s + (W.fertility?.[j] ?? 0), 0) / land.length : 0,
    grass: share((j) => GRASS.has(W.biome[j])),
    forest: share((j) => FOREST.has(W.biome[j])),
    water,
    harbour: town.coastal || river >= navigableWidth(tech),
  };
}

const median = (values) => {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  return v.length ? v[v.length >> 1] : 1;
};
const round = (x) => Math.round(x * 1000) / 1000;

/**
 * Record on each town the trade it sees, from the demand carried by the network: `index` (all of it, 1 being the usual town),
 * the shares of it that are only `passing` through and that go by water (`sea`, rivers too), and `harbour`, its water
 * trade against the usual port.
 * @param {object[]} towns
 * @param {{own: number[], through: number[], sea: number[]}} flows demand by town, in the order of `towns`
 */
export function measureTrade(towns, { own, through, sea }) {
  const total = towns.map((_, i) => own[i] + through[i] + sea[i]), usual = median(total), usualSea = median(sea);
  towns.forEach((town, i) => {
    // a harbour with no traffic measured is taken as a usual one
    town.trade = { index: round(total[i] / usual), passing: round(total[i] ? through[i] / total[i] : 0), sea: round(total[i] ? sea[i] / total[i] : 0), harbour: town.coastal || sea[i] > 0 ? round(sea[i] / usualSea) : 1 };
  });
}
