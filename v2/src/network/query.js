/** Questions about the stored road network: the way between two towns, and what a town or the world has of it. */
import { waysOf } from '../ways/graph.js';

/**
 * The quickest way between two towns by the ways that exist: planet roads, and the streets of whichever of the two are planned.
 * Null when either town has neither a road nor streets.
 */
export function roadRoute(W, fromTown, toTown, opts) {
  if (!W.network?.roads?.length) return null;
  const graph = waysOf(W), on = (id) => graph.cityNodes.has(id) || graph.townNodes.has(id);
  return on(fromTown) && on(toTown) ? graph.route({ town: fromTown }, { town: toTown }, opts) : null;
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
