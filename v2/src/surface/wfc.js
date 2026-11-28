/**
 * A small wave-function-collapse solver over any graph.
 *
 * Each free node holds a set of still-possible classes (a bit mask) and a weight per class; edges may only join classes the
 * compatibility table allows. The solver keeps the graph arc-consistent, always collapses the most constrained node next,
 * and backs a choice out when it leaves a neighbour with nothing. A node that cannot be satisfied at all takes its fallback
 * class and is counted, so a solve always finishes.
 */

const bits = (m) => { let n = 0; while (m) { m &= m - 1; n++; } return n; };

/**
 * @param {object} o
 * @param {number} o.count       nodes
 * @param {number[][]} o.nbr     neighbour indices per node
 * @param {Int32Array} o.domain  possible classes per node (fixed nodes have a single bit)
 * @param {(node:number, cls:number)=>number} o.weight
 * @param {Int32Array} o.compat  compat[a] = mask of classes allowed beside class a
 * @param {Uint8Array} o.fallback class used when a node cannot be satisfied
 * @param {Uint8Array} o.fixed   1 = already decided from outside
 * @param {(node:number, step:number)=>number} o.random deterministic 0..1
 * @returns {{value: Uint8Array, relaxed: number}}
 */
export function solve({ count, nbr, domain, weight, compat, fallback, fixed, random }) {
  const value = new Uint8Array(count), done = new Uint8Array(count);
  let relaxed = 0;
  const support = (mask) => { let out = 0, c = 0; while (mask) { if (mask & 1) out |= compat[c]; mask >>>= 1; c++; } return out; };
  const queue = [];

  /** Narrow neighbours until consistent. Returns false (leaving `trail` to undo) when a free node would be left empty. */
  const propagate = (trail) => {
    while (queue.length) {
      const a = queue.pop(), allowed = support(domain[a]);
      for (const b of nbr[a]) {
        if (fixed[b] || done[b]) continue;
        const next = domain[b] & allowed;
        if (next === domain[b]) continue;
        if (!next) { if (trail) { queue.length = 0; return false; } continue; } // from outside constraints: leave it open
        trail?.push(b, domain[b]);
        domain[b] = next; queue.push(b);
      }
    }
    return true;
  };

  for (let a = 0; a < count; a++) if (fixed[a]) { value[a] = fallback[a]; done[a] = 1; queue.push(a); }
  propagate(null);

  for (let step = 0; step < count; step++) {
    let pick = -1, best = Infinity;
    for (let a = 0; a < count; a++) {
      if (done[a]) continue;
      const entropy = bits(domain[a]) + random(a, 0) * 0.5;
      if (entropy < best) { best = entropy; pick = a; }
    }
    if (pick < 0) break;
    const original = domain[pick];
    let options = original, chosen = -1, attempt = 1;
    while (options && chosen < 0) {
      let total = 0;
      for (let c = 0, m = options; m; c++, m >>>= 1) if (m & 1) total += weight(pick, c);
      let r = random(pick, attempt++) * total, cls = -1;
      for (let c = 0, m = options; m; c++, m >>>= 1) if (m & 1) { cls = c; r -= weight(pick, c); if (r <= 0) break; }
      // the choice must agree with every neighbour already decided
      let ok = true;
      for (const b of nbr[pick]) if (done[b] && !(compat[cls] & (1 << value[b]))) { ok = false; break; }
      if (ok) {
        const trail = [];
        domain[pick] = 1 << cls; queue.push(pick);
        if (propagate(trail)) chosen = cls;
        else for (let t = trail.length - 2; t >= 0; t -= 2) domain[trail[t]] = trail[t + 1];
      }
      if (chosen < 0) options &= ~(1 << cls);
    }
    if (chosen < 0) { chosen = fallback[pick]; relaxed++; }
    value[pick] = chosen; domain[pick] = 1 << chosen; done[pick] = 1;
  }
  return { value, relaxed };
}
