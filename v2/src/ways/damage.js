/**
 * What the world's wars and disasters do to its ways.
 *
 * Only things that can be broken are broken: bridges, fords, viaducts, tunnels and deep cuttings. Each event of the world's
 * history that does physical harm may break those near the towns it reached, by its kind and severity; each is repaired
 * after a time that depends on the age. Nothing here is chosen by dice: the same world always has the same damage.
 */
import { hashInt, unit, pointOf } from '../network/geometry.js';
import { townVector } from '../surface/siting.js';
import { harmOf } from '../world/events.js';

/** What each harm can break, with how likely a full-strength event is to break it, and how far from a town, km: base + per severity. */
const HARMS = {
  war: { reach: [12, 12], breaks: { bridge: 0.7, viaduct: 0.7 }, name: 'war' },
  flood: { reach: [15, 30], breaks: { bridge: 0.6, ford: 1 }, name: 'flood' },
  earthquake: { reach: [20, 70], breaks: { bridge: 0.5, viaduct: 0.6, tunnel: 0.4 }, name: 'earthquake' },
  landslide: { reach: [6, 10], breaks: { cutting: 0.8, tunnel: 0.3 }, name: 'landslide' },
};
/** Years to repair a break at full severity, by tech level 0 to 4. */
const REPAIR = [8, 6, 3, 2, 1];
/** A cutting shallower than this does not slide, metres. */
const DEEP = 3;

/** The places on every road that can be broken: how far along, where, and what stands there. */
function weakPoints(W) {
  const Rm = W.grid.R * 1000, out = [];
  (W.network?.roads ?? []).forEach((road, index) => {
    const n = road.points.length / 3, run = new Float64Array(n);
    for (let i = 1; i < n; i++) run[i] = run[i - 1] + Math.hypot(road.points[i * 3] - road.points[i * 3 - 3], road.points[i * 3 + 1] - road.points[i * 3 - 2], road.points[i * 3 + 2] - road.points[i * 3 - 1]) * Rm;
    const add = (type, from, to) => {
      const at = (from + Math.min(run[n - 1], to)) / 2;
      let lo = 0, hi = n - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (run[mid] < at) lo = mid + 1; else hi = mid; }
      out.push({ road: index, at, type, p: pointOf(road, lo), built: road.built ?? 0 });
    };
    for (const q of road.structures) if (q.type === 'bridge' || q.type === 'ford') add(q.type, q.from, q.to);
    for (const w of road.works ?? []) if (w.type === 'viaduct' || w.type === 'tunnel' || (w.type === 'cutting' && w.depth >= DEEP)) add(w.type, w.from, w.to);
  });
  return out;
}

const cache = new WeakMap();

/**
 * Every break in the world's history.
 * @returns {{road:number, at:number, type:string, p:number[], from:number, until:number, cause:string, town:string}[]}
 */
export function roadDamage(W) {
  let had = cache.get(W);
  if (had && had.network === W.network) return had.list;
  const list = [], weak = weakPoints(W), Rm = W.grid.R * 1000, tech = Math.min(4, Math.max(0, Math.floor(W.techNow ?? W.params.tech)));
  (W.history ?? []).forEach((e, k) => {
    const harm = HARMS[harmOf(e)];
    if (!harm) return;
    const severity = e.severity ?? 0.5, reach = ((harm.reach[0] + harm.reach[1] * severity) * 1000) / Rm, least = Math.cos(Math.min(1, reach));
    const towns = [...new Set([e.city, ...(e.towns ?? [])])].filter((id) => id !== undefined && W.cities[id]).map((id) => ({ town: W.cities[id], v: townVector(W, W.cities[id]) }));
    if (!towns.length) return;
    weak.forEach((q, i) => {
      const chance = harm.breaks[q.type];
      if (!chance || q.built > e.year) return;
      const near = towns.find(({ v }) => v[0] * q.p[0] + v[1] * q.p[1] + v[2] * q.p[2] >= least);
      if (!near || unit(hashInt(i + 1, hashInt(k + 1, e.year))) >= chance * severity) return;
      const years = Math.max(1, Math.round(REPAIR[tech] * (0.4 + severity)));
      list.push({ road: q.road, at: q.at, type: q.type, p: q.p, from: e.year, until: e.year + years, cause: harm.name, town: near.town.name });
    });
  });
  had = { network: W.network, list };
  cache.set(W, had);
  return list;
}

/** The breaks still unrepaired in a year (the world's present if none is given). */
export function damageIn(W, year = Infinity) {
  const now = year === Infinity ? W.endYear : year;
  return roadDamage(W).filter((d) => d.from <= now && now < d.until);
}

const FALLEN = { bridge: 'bridge down', ford: 'ford washed out', viaduct: 'viaduct down', tunnel: 'tunnel collapsed', cutting: 'cutting blocked' };

/** A break in words: what, since when and why. */
export const describeDamage = (d) => `${FALLEN[d.type]} near ${d.town} since ${d.from} (${d.cause})`;
