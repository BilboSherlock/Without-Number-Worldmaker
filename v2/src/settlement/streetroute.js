/**
 * Routing inside a town, on the plan's own hexes: invented roads where there is no planet to give them, and the service
 * road from each port, field or station to the centre. Precincts are obstacles, so no road has to be bent round one later.
 */
import { MinHeap } from '../kernel/heap.js';
import { lerp } from '../kernel/math.js';
import { nearRect } from './sites.js';

/**
 * @param {{grid: object, water: Uint8Array, slope: Float32Array, tl: number, sites: object[], width: number}} o `width` is the road's
 * @returns {(a: number[], b: number[]) => number[][]|null} a polyline in metres from a to b
 */
export function streetRouter({ grid, water, slope, tl, sites, width }) {
  const n = grid.n, cost = new Float64Array(n), blocked = new Uint8Array(n), margin = width / 2 + grid.cs * 0.8 + 1;
  for (let c = 0; c < n; c++) {
    if (sites.some((s) => nearRect(grid.x[c], grid.y[c], s.rect, margin))) blocked[c] = 1;
    // a river may be bridged from the second tech level; open water (1) is gone round wherever there is a way round
    cost[c] = 1 + slope[c] * 10 + (water[c] === 1 ? 600 : water[c] ? (tl >= 2 ? 30 : 300) : 0) + (blocked[c] ? 5000 : 0);
  }
  /** Is the straight line dry, clear of precincts and no steeper anywhere than `limit`? */
  const clearLine = (p, q, limit) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / (grid.cs * 0.7)));
    for (let s = 0; s <= steps; s++) {
      const c = grid.near(lerp(p[0], q[0], s / steps), lerp(p[1], q[1], s / steps));
      if (blocked[c] || water[c] || slope[c] > limit) return false;
    }
    return true;
  };

  return (a, b) => {
    const start = grid.near(a[0], a[1]), goal = grid.near(b[0], b[1]);
    const g = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), heap = new MinHeap(1024);
    g[start] = 0; heap.push(0, start);
    while (heap.length) {
      const c = heap.pop();
      if (c === goal) break;
      for (let k = 0; k < 6; k++) {
        const j = grid.nbr[c * 6 + k];
        if (j < 0 || !grid.inFrame(j)) continue;
        const ng = g[c] + cost[j];
        if (ng < g[j]) { g[j] = ng; prev[j] = c; heap.push(ng + Math.hypot(grid.x[j] - grid.x[goal], grid.y[j] - grid.y[goal]) / grid.d, j); }
      }
    }
    if (!Number.isFinite(g[goal])) return null;
    const raw = [], steep = [];
    for (let c = goal; c >= 0; c = prev[c]) { raw.push([grid.x[c], grid.y[c]]); steep.push(slope[c]); }
    raw.reverse(); steep.reverse();
    raw[0] = [a[0], a[1]]; raw[raw.length - 1] = [b[0], b[1]];
    // take the long straight line wherever it is clear, then ease the corners
    const pts = [raw[0]];
    for (let i = 0; i < raw.length - 1;) {
      // a shortcut may be no steeper than the ground the way round it crossed
      let j = i + 1, worst = Math.max(steep[i], steep[j]);
      while (j + 1 < raw.length && j - i < 40) {
        const limit = Math.max(worst, steep[j + 1]) + 0.03;
        if (!clearLine(raw[i], raw[j + 1], limit)) break;
        worst = limit - 0.03; j++;
      }
      const [x0, y0] = raw[i], [x1, y1] = raw[j], pieces = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / (grid.d * 4)));
      for (let s = 1; s <= pieces; s++) pts.push([lerp(x0, x1, s / pieces), lerp(y0, y1, s / pieces)]);
      i = j;
    }
    if (pts.length < 3) return pts;
    const out = [pts[0]];
    for (let i = 1; i + 1 < pts.length; i++) {
      out.push([lerp(pts[i][0], pts[i - 1][0], 0.2), lerp(pts[i][1], pts[i - 1][1], 0.2)], [lerp(pts[i][0], pts[i + 1][0], 0.2), lerp(pts[i][1], pts[i + 1][1], 0.2)]);
    }
    out.push(pts.at(-1));
    return out;
  };
}
