/** Suns of Gold style trade procedure: cargo tables, sales chart, dice. Raw tables live in trade.data.js. */
import * as D from './trade.data.js';

export const { CLASSES: TRADE_CLASSES, TAGS: TRADE_TAGS, TROUBLE } = D;

/** @type {{id:number, n:string, types:string[], price:number, tl:number, bulk:string}[]} */
export const GOODS = D.GOODS.map(([n, types, price, tl, bulk], id) => ({ id, n, types, price, tl, bulk }));

/** Every cargo type named by the goods list, in a stable order. */
export const TRADE_TYPES = [...new Set(GOODS.flatMap((g) => g.types))].sort();

const CHART = { 3: 0.3, 4: 0.4, 5: 0.5, 6: 0.6, 7: 0.7, 8: 0.8, 9: 0.9, 10: 1, 11: 1, 12: 1.1, 13: 1.2, 14: 1.4, 15: 1.6, 16: 1.8, 17: 2, 18: 2.5 };

/** The 3d6 sales chart: modified roll → price multiplier. */
export function salesChart(roll) {
  const r = Math.round(roll);
  if (r <= 2) return 0.1;
  if (r >= 19) return 3;
  return CHART[r];
}

const P3D6 = (() => {
  const p = {};
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) for (let c = 1; c <= 6; c++) p[a + b + c] = (p[a + b + c] ?? 0) + 1 / 216;
  return p;
})();

/** Expected sales multiplier of 3d6 + mod, averaged over the distribution (used for market quotes). */
export function expectedMultiplier(mod) {
  let s = 0;
  for (let r = 3; r <= 18; r++) s += P3D6[r] * salesChart(r + mod);
  return s;
}

/** Roll a dice spec such as "1d4+1", "2" or "1d6". */
export function rollSpec(rng, spec) {
  const m = /^(\d+)d(\d+)(?:\+(\d+))?$/.exec(spec);
  if (!m) return Number(spec);
  let s = Number(m[3] ?? 0);
  for (let i = 0; i < Number(m[1]); i++) s += rng.int(1, Number(m[2]));
  return s;
}

export const GOOD_BY_ID = (id) => GOODS[id];
