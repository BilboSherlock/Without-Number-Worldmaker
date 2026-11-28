/**
 * The river network: the flow routing's river cells gathered into edges that run from a source or confluence to the next
 * confluence, lake or mouth. Each edge stores its points, the water surface at them (which only ever falls) and the flow.
 * Everything that draws, carves, sites or plans by a river reads these edges.
 */
import { hashInt, saltOf } from './geometry.js';
import { warpOf } from '../surface/drainage.js';

export function buildRivers(W) {
  const g = W.grid, N = g.N, salt = saltOf(W.params.seed), wet = W.params.hasOceans, warp = warpOf(W);
  const isRiver = (c) => W.riverOrder[c] > 0;
  const donors = new Uint8Array(N);
  for (let c = 0; c < N; c++) if (isRiver(c) && W.flowTo[c] >= 0) donors[W.flowTo[c]]++;
  const edges = [];
  for (let start = 0; start < N; start++) {
    if (!isRiver(start) || donors[start] === 1 || W.flowTo[start] < 0) continue;
    const cells = [start];
    for (let c = W.flowTo[start]; c >= 0; c = W.flowTo[c]) {
      cells.push(c);
      if (!isRiver(c) || donors[c] !== 1) break;
    }
    const m = cells.length, points = new Float64Array(m * 3), z = new Float64Array(m), flow = new Float32Array(m), order = new Uint8Array(m);
    cells.forEach((c, i) => {
      points.set(warp.from([g.x[c], g.y[c], g.z[c]]), i * 3); // the cell's centre, bent as the ground is
      // the water surface comes from the flood-filled terrain, and is never allowed to rise along the way
      const floor = wet && W.elev[c] <= 0 ? 0 : Math.max(W.filled[c], 0.3);
      z[i] = i ? Math.min(z[i - 1], floor) : floor;
      flow[i] = isRiver(c) ? W.discharge[c] : flow[i - 1];
      order[i] = isRiver(c) ? W.riverOrder[c] : order[i - 1];
    });
    edges.push({ kind: 'river', cells: Int32Array.from(cells), points, z, flow, order, key: hashInt(start, salt ^ 0x2f1) });
  }
  return edges;
}
