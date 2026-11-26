/** Small pieces shared by the network builders and the surface that draws them. */
import { hash32 } from '../kernel/rng.js';
import { tangentFrame } from '../kernel/hexgrid.js';
import { clamp } from '../kernel/math.js';

export const hashInt = (a, b) => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 13;
  return h >>> 0;
};
export const unit = (h) => h / 4294967296;
export const saltOf = (seed) => hash32(`${seed}:surface`) | 0;

/** The point a river passes through in a simulation cell: off-centre, so valleys never run in straight lattice lines. */
export function cellNode(g, c, salt) {
  const p = [g.x[c], g.y[c], g.z[c]];
  const { east, north } = tangentFrame(p), a = unit(hashInt(c, salt)) * Math.PI * 2, r = g.step * 0.27 * unit(hashInt(c, salt ^ 0x51ed));
  const e = Math.cos(a) * r, n = Math.sin(a) * r;
  const x = p[0] + east[0] * e + north[0] * n, y = p[1] + east[1] * e + north[1] * n, z = p[2] + east[2] * e + north[2] * n, l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

/** Width of a river carrying `flow` m³/s, metres. */
export const riverWidth = (flow) => clamp(4.2 * Math.sqrt(flow), 4, 2500);

/**
 * The least width, metres, of a river that the cargo vessels of a tech level can work: room for two to pass. Boats at TL0–1,
 * steam and motor barges at TL2, pushed barge trains and coasters from TL3. A narrower river carries no port.
 */
export const navigableWidth = (tl) => [15, 25, 60, 90, 90][clamp(Math.floor(tl), 0, 4)];

/** Point i of an edge's packed points. */
export const pointOf = (edge, i) => [edge.points[i * 3], edge.points[i * 3 + 1], edge.points[i * 3 + 2]];
