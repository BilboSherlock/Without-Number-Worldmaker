/**
 * Design standards: what each kind of way is built to, by tech level.
 *
 * Everything that lays, shapes or draws a way reads this table, so a road is the same road in open country, in a town and
 * on any map. A new kind of way, or a different rule, is a change here.
 *
 * Widths and radii are metres, grades are rise over run, cut and fill are the deepest cutting and highest embankment built
 * before a tunnel or viaduct is used instead. Arrays are by tech level 0 to 4; a single value holds at every level.
 */
import { clamp } from '../kernel/math.js';

export const WAYS = {
  // between towns
  track: { name: 'track', width: [2.5, 3, 3.5, 3.5, 3.5], maxGrade: 0.15, minRadius: [8, 10, 15, 20, 20], cut: 3, fill: 2.5 },
  road: { name: 'road', width: [4, 5, 7, 9, 11], maxGrade: [0.12, 0.11, 0.09, 0.08, 0.08], minRadius: [12, 20, 60, 150, 200], cut: 12, fill: 10 },
  railway: { name: 'railway', width: [5, 5, 8, 10, 10], maxGrade: 0.025, minRadius: [200, 200, 400, 800, 1000], cut: 22, fill: 16 },
  maglev: { name: 'maglev', width: 12, maxGrade: 0.06, minRadius: 2500, cut: 25, fill: 20 },
  // within towns
  arterial: { name: 'high street', width: [5.4, 6.6, 9, 13.2, 18], maxGrade: 0.1 },
  collector: { name: 'street', width: [4.5, 5.5, 7.5, 11, 15], maxGrade: 0.12 },
  local: { name: 'side street', width: [2.8, 3.4, 4.7, 6.8, 9.3], maxGrade: 0.15 },
  lane: { name: 'lane', width: [2.5, 3, 4.1, 6, 8.3], maxGrade: 0.2 },
};

/**
 * How fast people travel, km/h while under way, stops included, by tech level 0 to 4: on foot, then carts, then the first
 * motors and trains, then fast traffic, then the vehicles of a spacefaring age. At TL0 a day of eight hours on a road is the
 * 30 to 40 km of Worlds Without Number.
 */
export const PACE = {
  offroad: [1.6, 1.8, 2.5, 8, 15],
  mountain: [0.8, 0.9, 1.2, 3, 8],
  track: [2.6, 3.2, 8, 25, 30],
  road: [4.2, 5, 15, 60, 90],
  street: [4.2, 5, 10, 25, 30],
  railway: [4.2, 5, 35, 90, 120],
  maglev: [4.2, 5, 35, 90, 300],
  sea: [4.5, 6, 14, 22, 30],
  air: [480, 480, 480, 480, 700],
  shuttle: [1800, 1800, 1800, 1800, 1800],
};
/** Hours a day a traveller is under way; trains, ships and aircraft go round the clock. */
const HOURS_A_DAY = [8, 8, 10, 12, 12];
const ALWAYS = new Set(['railway', 'maglev', 'sea', 'air', 'shuttle']);

export const pace = (mode, tech) => PACE[mode][clamp(Math.floor(tech), 0, 4)];
/** Hours that pass for each hour under way. */
export const daysFactor = (mode, tech) => (ALWAYS.has(mode) && !(clamp(Math.floor(tech), 0, 4) < 2 && mode !== 'sea') ? 1 : 24 / HOURS_A_DAY[clamp(Math.floor(tech), 0, 4)]);

/** The kind of way behind each class of the planet's network (1 to 4). */
export const RURAL = ['track', 'track', 'road', 'railway', 'maglev'];

/** Streets meet at no less than this angle, radians: sharper corners cannot be driven or built against. */
export const MIN_JUNCTION = (55 * Math.PI) / 180;

/** The standard for a kind of way at a tech level: every figure resolved to a number. */
export function standard(kind, tech) {
  const row = WAYS[kind], t = clamp(Math.floor(tech), 0, 4), out = { kind };
  for (const [key, v] of Object.entries(row)) out[key] = Array.isArray(v) ? v[t] : v;
  return out;
}
