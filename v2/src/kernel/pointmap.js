/**
 * A hash table from a pair of 32-bit integers to a small non-negative integer, in typed arrays with open addressing.
 * Several times quicker than a Map for the millions of lookups the ground makes, and it can be emptied at once.
 */
export class PointMap {
  /** @param {number} [bits] initial size is 2^bits slots */
  constructor(bits = 14) { this.#alloc(1 << bits); }

  #alloc(size) {
    this.mask = size - 1;
    this.a = new Int32Array(size); this.b = new Int32Array(size);
    this.v = new Int32Array(size).fill(-1);
    this.count = 0;
  }

  #slot(a, b) {
    let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
    h ^= h >>> 15;
    return h & this.mask;
  }

  /** The value stored for the pair, or -1. */
  get(a, b) {
    const { v, mask } = this;
    for (let i = this.#slot(a, b); v[i] >= 0; i = (i + 1) & mask) if (this.a[i] === a && this.b[i] === b) return v[i];
    return -1;
  }

  /** Store a value for a pair not already in the table. */
  add(a, b, value) {
    if (this.count * 2 > this.mask) this.#grow();
    const { v, mask } = this;
    let i = this.#slot(a, b);
    while (v[i] >= 0) i = (i + 1) & mask;
    this.a[i] = a; this.b[i] = b; v[i] = value;
    this.count++;
  }

  #grow() {
    const { a, b, v } = this;
    this.#alloc(v.length * 2);
    for (let i = 0; i < v.length; i++) if (v[i] >= 0) this.add(a[i], b[i], v[i]);
  }

  clear() {
    this.v.fill(-1);
    this.count = 0;
  }
}
