/**
 * Stars Without Number rules layer: table lookups, world rolling, faction rules. The raw tables live in swn.data.js.
 */
import * as T from './swn.data.js';

export const { ATMOSPHERE, TEMPERATURE, BIOSPHERE, POPULATION, TECH, TAGS, STARS, OTHER_SITES, FACTION_TAGS, FACTION_GOALS, FACTION_ASSETS } = T;

/** Roll 2d6 on a table whose rows carry `roll: [..]` arrays. */
export function rollOn(table, rng) {
  const r = rng.d(2, 6);
  return table.find((row) => row.roll.includes(r)) ?? table[0];
}

/** Find a table row by key; unknown keys fall back to the first row (callers validate beforehand when it matters). */
export const byKey = (table, key) => table.find((r) => r.key === key) ?? table[0];
export const hasKey = (table, key) => table.some((r) => r.key === key);

const TAG_INDEX = new Map(TAGS.map((t) => [t.n.toLowerCase(), t]));
export const tagByName = (name) => TAG_INDEX.get(String(name).toLowerCase()) ?? null;

export const starByName = (s) => {
  const q = String(s).toLowerCase();
  return STARS.find((x) => x.n.toLowerCase().includes(q) || q.includes(x.n.split(' ')[0].toLowerCase())) ?? null;
};

/** Human labels for the five profile fields of a world. */
export function profileLabels(w) {
  const tl = byKey(TECH, w.tech);
  return {
    atmosphere: byKey(ATMOSPHERE, w.atmosphere).n,
    temperature: byKey(TEMPERATURE, w.temperature).n,
    biosphere: byKey(BIOSPHERE, w.biosphere).n,
    population: byKey(POPULATION, w.population).n,
    tech: tl.n,
  };
}

export const techLabel = (tl) => byKey(TECH, tl).n;

/** Roll a complete SWN primary world: the five 2d6 tables plus two world tags. */
export function rollWorld(rng, name) {
  const w = {
    name,
    seed: Math.floor(rng.next() * 1e9).toString(36),
    atmosphere: rollOn(ATMOSPHERE, rng).key,
    temperature: rollOn(TEMPERATURE, rng).key,
    biosphere: rollOn(BIOSPHERE, rng).key,
    population: rollOn(POPULATION, rng).key,
    tech: rollOn(TECH, rng).key,
    tags: [],
  };
  const t1 = rng.pick(TAGS);
  let t2 = rng.pick(TAGS);
  while (t2 === t1) t2 = rng.pick(TAGS);
  w.tags = [t1.n, t2.n];
  // keep the physically contradictory pairs out
  if (w.tags.includes('Oceanic World') && w.tags.includes('Desert World')) {
    w.tags[1] = rng.pick(TAGS.filter((t) => t.n !== 'Desert World' && t.n !== 'Oceanic World')).n;
  }
  if (w.population === 'failed' && !w.tags.includes('Abandoned Colony') && rng.chance(0.4)) w.tags[1] = 'Abandoned Colony';
  return w;
}

/* ---------- factions (SWN faction turn rules) ---------- */

/** Hit points a faction rating contributes (SWN: HP from Force, Cunning and Wealth ratings 0–8). */
const HP_BY_RATING = [0, 1, 2, 4, 6, 9, 12, 16, 20];
export const hpOfRating = (r) => HP_BY_RATING[Math.max(0, Math.min(8, Math.round(r) || 0))];
export const factionHp = (f) => 4 + hpOfRating(f.force) + hpOfRating(f.cunning) + hpOfRating(f.wealth);

const SPREADS = {
  minor: [[3, 1, 1], [1, 3, 1], [1, 1, 3]],
  major: [[4, 3, 2], [3, 4, 2], [2, 3, 4], [4, 2, 3]],
  great: [[6, 5, 3], [5, 6, 4], [4, 5, 6], [6, 4, 5]],
};

export function genFaction(rng, name, opts = {}) {
  const size = opts.size ?? rng.pick(['minor', 'minor', 'major', 'major', 'great']);
  const [force, cunning, wealth] = rng.pick(SPREADS[size]);
  const f = { name, size, force, cunning, wealth, tag: opts.tag ?? rng.pick(FACTION_TAGS), goal: rng.pick(FACTION_GOALS), homeworld: opts.homeworld ?? '' };
  f.hp = factionHp(f);
  const count = size === 'minor' ? 2 : size === 'major' ? 4 : 6;
  f.assets = [];
  for (let i = 0; i < count; i++) {
    const stat = rng.pick(['Force', 'Cunning', 'Wealth']);
    const list = FACTION_ASSETS[stat], rating = f[stat.toLowerCase()];
    f.assets.push(`${stat[0]}: ${list[rng.int(0, Math.min(list.length - 1, rating * 3 + 1))]}`);
  }
  return f;
}
