/** Small pieces shared by the network builders and the surface that draws them. */
import { hash32 } from '../kernel/rng.js';
import { clamp } from '../kernel/math.js';

export const hashInt = (a, b) => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 13;
  return h >>> 0;
};
export const unit = (h) => h / 4294967296;
export const saltOf = (seed) => hash32(`${seed}:surface`) | 0;

/** Width of a channel carrying `flow` m³/s, metres; a river is never drawn narrower than 4 m. */
export const channelWidth = (flow) => Math.min(2500, 4.2 * Math.sqrt(flow));
export const riverWidth = (flow) => clamp(4.2 * Math.sqrt(flow), 4, 2500);

/**
 * The least width, metres, of a river that the cargo vessels of a tech level can work: room for two to pass. Boats at TL0–1,
 * steam and motor barges at TL2, pushed barge trains and coasters from TL3. A narrower river carries no port.
 */
export const navigableWidth = (tl) => [15, 25, 60, 90, 90][clamp(Math.floor(tl), 0, 4)];

/** Point i of an edge's packed points. */
export const pointOf = (edge, i) => [edge.points[i * 3], edge.points[i * 3 + 1], edge.points[i * 3 + 2]];
