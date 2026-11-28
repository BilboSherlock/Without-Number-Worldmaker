/**
 * Deterministic random numbers.
 *
 * Every random decision in the app flows from a string seed. `fork(label)` derives an independent stream, so adding a
 * stage to a pipeline never disturbs the numbers another stage draws (the property the golden tests rely on).
 */

/** xmur3 string hash: returns a generator of 32-bit words. */
function hasher(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

/** Hash a string to one unsigned 32-bit integer. */
export function hash32(str) {
  return hasher(String(str))();
}

export class Rng {
  /** @param {string|number} seed */
  constructor(seed) {
    this.seed = String(seed);
    const next = hasher(this.seed);
    this.s0 = next();
    this.s1 = next();
    this.s2 = next();
    this.s3 = next();
    for (let i = 0; i < 12; i++) this.next();
  }

  /** sfc32: uniform float in [0, 1). */
  next() {
    this.s0 >>>= 0; this.s1 >>>= 0; this.s2 >>>= 0; this.s3 >>>= 0;
    let t = (this.s0 + this.s1) | 0;
    this.s0 = this.s1 ^ (this.s1 >>> 9);
    this.s1 = (this.s2 + (this.s2 << 3)) | 0;
    this.s2 = (this.s2 << 21) | (this.s2 >>> 11);
    this.s3 = (this.s3 + 1) | 0;
    t = (t + this.s3) | 0;
    this.s2 = (this.s2 + t) | 0;
    return (t >>> 0) / 4294967296;
  }

  /** An independent stream derived from this one's seed and a label. */
  fork(label) {
    return new Rng(`${this.seed}/${label}`);
  }

  float(lo = 0, hi = 1) { return lo + this.next() * (hi - lo); }

  /** Integer in [lo, hi], inclusive. */
  int(lo, hi) { return lo + Math.floor(this.next() * (hi - lo + 1)); }

  /** Sum of `n` dice with `sides` faces. */
  d(n, sides) {
    let t = 0;
    for (let i = 0; i < n; i++) t += 1 + Math.floor(this.next() * sides);
    return t;
  }

  chance(p) { return this.next() < p; }

  pick(arr) { return arr[Math.floor(this.next() * arr.length)]; }

  /** Pick by weight: `{w}`-weighted items, another key, or a function giving each item's weight. */
  weighted(items, key = 'w') {
    const weight = typeof key === 'function' ? key : (it) => it[key];
    let total = 0;
    for (const it of items) total += weight(it);
    let r = this.next() * total;
    for (const it of items) {
      r -= weight(it);
      if (r <= 0) return it;
    }
    return items[items.length - 1];
  }

  /** Standard normal (Box–Muller). */
  normal() {
    const u = 1 - this.next(), v = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /** Log-normal with the given median and sigma of the underlying normal. */
  lognormal(median, sigma) { return median * Math.exp(sigma * this.normal()); }

  /** In-place Fisher–Yates shuffle; returns the array. */
  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  /** `n` distinct items (order random). */
  sample(arr, n) { return this.shuffle(arr.slice()).slice(0, n); }

  /** A uniformly distributed unit vector. */
  unitVec() {
    const z = this.next() * 2 - 1, t = this.next() * Math.PI * 2, r = Math.sqrt(1 - z * z);
    return [r * Math.cos(t), r * Math.sin(t), z];
  }
}

/** Shorthand constructor. */
export const rng = (seed) => new Rng(seed);
