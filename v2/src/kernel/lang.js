/**
 * Procedural languages. Each language owns a phoneme inventory and syllable shapes, so places named in one culture sound
 * alike. `drift()` produces a daughter language that has shifted a few sounds, which is how cultures that split apart
 * come to speak recognisably related but different tongues.
 */
import { Rng } from './rng.js';

const ONSETS = ['b', 'd', 'g', 'k', 'p', 't', 'f', 'h', 'l', 'm', 'n', 'r', 's', 'v', 'z', 'br', 'dr', 'gr', 'kr', 'pr', 'tr', 'sh', 'ch', 'th', 'kh', 'st', 'sk', 'sl', 'j', 'w', 'y', 'gl', 'fl', 'cl', 'zh', 'q'];
const VOWELS = ['a', 'e', 'i', 'o', 'u', 'ai', 'ei', 'ou', 'ae', 'ia', 'ea', 'au', 'oi', 'y'];
const CODAS = ['', '', '', 'n', 'r', 's', 'l', 'm', 'k', 't', 'th', 'nd', 'rn', 'x', 'ng', 'sh', 'rd', 'lt', 'ss'];
const SHAPES = ['CV', 'CVC', 'CV', 'V', 'VC', 'CVV'];

const FEATURE_SUFFIX = {
  river: ['river', 'water', 'run'], lake: ['mere', 'lake'], mountain: ['peak', 'tor', 'fell'], coast: ['haven', 'point', 'bay'],
  town: ['ton', 'ford', 'stead', 'burg', 'gate', 'market'], hill: ['hill', 'down', 'barrow'],
};

function pickN(rng, arr, n) { return rng.sample(arr, Math.min(n, arr.length)); }

export class Language {
  /**
   * @param {Rng} rng
   * @param {object} [inv] explicit inventory (used by drift)
   */
  constructor(rng, inv) {
    this.baseSeed = rng.seed;
    this.rng = rng.fork('lang');
    const r = this.rng;
    this.onsets = inv?.onsets ?? pickN(r, ONSETS, r.int(9, 15));
    this.vowels = inv?.vowels ?? pickN(r, VOWELS, r.int(4, 7));
    this.codas = inv?.codas ?? ['', ...pickN(r, CODAS.filter(Boolean), r.int(3, 6))];
    this.shapes = inv?.shapes ?? pickN(r, SHAPES, r.int(3, 5));
    this.fresh = r.fork('names');
    this.used = new Set();
  }

  /** The phoneme inventory and seed, enough to rebuild this language elsewhere (a worker, a saved file). */
  spec() {
    return { seed: this.baseSeed, onsets: this.onsets, vowels: this.vowels, codas: this.codas, shapes: this.shapes };
  }

  static fromSpec(spec) {
    return new Language(new Rng(spec.seed), spec);
  }

  syllable(r = this.fresh) {
    const shape = r.pick(this.shapes);
    let s = '';
    for (const ch of shape) s += ch === 'C' ? r.pick(this.onsets) : r.pick(this.vowels);
    if (shape.endsWith('V') && r.chance(0.35)) s += r.pick(this.codas);
    return s;
  }

  /** A single proper name of 1–3 syllables, never repeated within this language. */
  name(minSyl = 1, maxSyl = 3) {
    const r = this.fresh;
    for (let tries = 0; tries < 40; tries++) {
      const n = r.int(minSyl, maxSyl) + (r.chance(0.25) ? 1 : 0);
      let s = '';
      for (let i = 0; i < n; i++) s += this.syllable(r);
      s = s.replace(/(.)\1{2,}/g, '$1$1');
      if (s.length < 3 || s.length > 11) continue;
      s = s[0].toUpperCase() + s.slice(1);
      if (!this.used.has(s)) { this.used.add(s); return s; }
    }
    return `Nameless ${this.used.size}`;
  }

  /** A place name shaped by what it is (a river, a town, a mountain...). */
  place(kind) {
    const r = this.fresh, base = this.name(1, 2);
    const suffix = FEATURE_SUFFIX[kind];
    if (!suffix || r.chance(0.4)) return base;
    const s = r.pick(suffix);
    return r.chance(0.5) ? `${base}${s}` : `${base} ${s[0].toUpperCase()}${s.slice(1)}`;
  }

  /** A daughter language: a few sounds change, the rest is kept. */
  drift(rng, amount = 0.25) {
    const r = rng.fork('drift');
    const mutate = (arr, pool) => arr.map((x) => (r.chance(amount) ? r.pick(pool) : x));
    return new Language(rng, {
      onsets: mutate(this.onsets, ONSETS), vowels: mutate(this.vowels, VOWELS),
      codas: mutate(this.codas, CODAS), shapes: this.shapes,
    });
  }
}

/** Convenience: a throwaway name from a seed. */
export const nameFrom = (seed) => new Language(new Rng(seed)).name();
