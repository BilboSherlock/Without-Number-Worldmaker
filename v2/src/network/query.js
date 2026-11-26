/** Questions about the stored road network: the way between two towns, and what a town or the world has of it. */
import { MinHeap } from '../kernel/heap.js';
import { pointOf } from './geometry.js';

/** Road speeds by class, km/h with rests (as the transport stage uses). */
const SPEED = [1.6, 2.6, 4.2, 55, 160];
const FERRY = 8.5, FORD_HOURS = 0.5;

/**
 * The quickest way between two towns by road (ferries, bridges and fords included).
 * @returns {{points: number[][], km: number, hours: number, crossings: {bridge:number, ford:number, ferry:number}}|null}
 */
export function roadRoute(W, fromTown, toTown) {
  const net = W.network;
  if (!net?.roads?.length) return null;
  const at = (town) => net.roadNodes.findIndex((n) => n.city === town);
  const start = at(fromTown), goal = at(toTown);
  if (start < 0 || goal < 0) return null;
  const next = net.roadNodes.map(() => []);
  for (const e of net.roads) {
    const ferried = e.structures.filter((q) => q.type === 'ferry').reduce((s, q) => s + Math.min(e.length, q.to) - q.from, 0);
    const fords = e.structures.filter((q) => q.type === 'ford').length;
    const hours = (e.length - ferried) / 1000 / SPEED[e.cls] + ferried / 1000 / FERRY + fords * FORD_HOURS;
    next[e.a].push({ to: e.b, e, hours, back: false });
    next[e.b].push({ to: e.a, e, hours, back: true });
  }
  const best = new Float64Array(net.roadNodes.length).fill(Infinity), came = new Array(net.roadNodes.length), heap = new MinHeap(256);
  best[start] = 0; heap.push(0, start);
  while (heap.length) {
    const n = heap.pop();
    if (n === goal) break;
    if (heap.lastKey > best[n]) continue;
    for (const step of next[n]) {
      const h = best[n] + step.hours;
      if (h < best[step.to]) { best[step.to] = h; came[step.to] = { from: n, ...step }; heap.push(h, step.to); }
    }
  }
  if (!Number.isFinite(best[goal])) return null;
  const legs = [];
  for (let n = goal; n !== start; n = came[n].from) legs.push(came[n]);
  legs.reverse();
  const points = [], crossings = { bridge: 0, ford: 0, ferry: 0 };
  let metres = 0;
  for (const { e, back } of legs) {
    const n = e.points.length / 3;
    for (let i = 0; i < n; i++) points.push(pointOf(e, back ? n - 1 - i : i));
    for (const q of e.structures) crossings[q.type]++;
    metres += e.length;
  }
  return { points, km: Math.round(metres / 1000), hours: best[goal], crossings };
}

/** Totals for the whole network. */
export function networkTotals(W) {
  const out = { km: 0, bridge: 0, ford: 0, ferry: 0 };
  for (const e of W.network?.roads ?? []) {
    out.km += e.length / 1000;
    for (const q of e.structures) out[q.type]++;
  }
  out.km = Math.round(out.km);
  return out;
}

export const describeCrossings = (c) => ['bridge', 'ford', 'ferry'].filter((k) => c[k]).map((k) => `${c[k]} ${k === 'ferry' ? (c[k] === 1 ? 'ferry' : 'ferries') : `${k}${c[k] === 1 ? '' : 's'}`}`).join(', ');
