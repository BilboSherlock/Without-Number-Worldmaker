/** Binary min-heap over (priority, id) pairs in typed arrays: no allocation per push, fast for 10^5–10^6 cells. */
export class MinHeap {
  constructor(capacity = 1024) {
    this.keys = new Float64Array(capacity);
    this.ids = new Int32Array(capacity);
    this.size = 0;
  }

  get length() { return this.size; }

  clear() { this.size = 0; }

  push(key, id) {
    if (this.size === this.keys.length) this.grow();
    let i = this.size++;
    const { keys, ids } = this;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      keys[i] = keys[p]; ids[i] = ids[p];
      i = p;
    }
    keys[i] = key; ids[i] = id;
  }

  /** Smallest key without removing it. */
  peekKey() { return this.keys[0]; }

  /** Remove and return the id with the smallest key; the key is left in `lastKey`. */
  pop() {
    const { keys, ids } = this;
    const id = ids[0];
    this.lastKey = keys[0];
    const n = --this.size;
    if (n > 0) {
      const key = keys[n], last = ids[n];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= key) break;
        keys[i] = keys[c]; ids[i] = ids[c];
        i = c;
      }
      keys[i] = key; ids[i] = last;
    }
    return id;
  }

  grow() {
    const keys = new Float64Array(this.keys.length * 2), ids = new Int32Array(this.ids.length * 2);
    keys.set(this.keys); ids.set(this.ids);
    this.keys = keys; this.ids = ids;
  }
}
