/**
 * Where exactly each town stands. The simulation puts a town in a hex tens of kilometres across; here it takes a real spot
 * satisfying the constraints its record implies: dry and gentle ground, on the shore if it is a coastal town, beside the
 * river if its hex carries one.
 */
import { llToVec, vecToLl, tangentFrame } from '../kernel/hexgrid.js';
import { surfaceOf } from './field.js';

const dry = (s) => !s.water && s.riverDist > s.riverWidth / 2 + 40;

/** A shore point reached by walking from the town's hex toward each neighbouring sea hex. */
function onCoast(S, W, town, centre) {
  const g = W.grid, tmp = {};
  const seas = g.neighbours(town.cell).filter((j) => W.elev[j] <= 0);
  if (W.elev[town.cell] <= 0) return null;
  let best = null, bd = Infinity;
  for (const j of seas) {
    const to = [g.x[j], g.y[j], g.z[j]];
    const at = (t) => {
      const v = [centre[0] + (to[0] - centre[0]) * t, centre[1] + (to[1] - centre[1]) * t, centre[2] + (to[2] - centre[2]) * t], l = Math.hypot(...v);
      return [v[0] / l, v[1] / l, v[2] / l];
    };
    let lo = 0, hi = -1;
    for (let k = 1; k <= 24; k++) {
      if (S.sample(at(k / 24), 60, tmp).water === 1) { hi = k / 24; break; }
      lo = k / 24;
    }
    if (hi < 0) continue;
    for (let k = 0; k < 14; k++) { const mid = (lo + hi) / 2; if (S.sample(at(mid), 8, tmp).water === 1) hi = mid; else lo = mid; }
    // step a little way inland from the water's edge
    const hop = Math.hypot(to[0] - centre[0], to[1] - centre[1], to[2] - centre[2]) * S.Rm;
    for (const back of [220, 400, 700]) {
      const p = at(Math.max(0, lo - back / hop));
      if (!dry(S.sample(p, 8, tmp)) || S.slope(p, 80) > 0.2) continue;
      if (lo < bd) { bd = lo; best = p; }
      break;
    }
  }
  return best;
}

/** A spot on a river bank near where the river passes through the town's hex. */
function onRiver(S, town) {
  const node = S.riverNode(town.cell), frame = tangentFrame(node), width = S.riverWidth(town.cell), tmp = {};
  for (const gap of [140, 260, 450, 800]) {
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2, r = width / 2 + gap;
      const p = S.offset(node, Math.cos(a) * r, Math.sin(a) * r, frame);
      const s = S.sample(p, 8, tmp);
      if (dry(s) && s.riverDist < width / 2 + gap + 100 && S.slope(p, 80) < 0.2) return p;
    }
  }
  return null;
}

/** The nearest gentle dry ground to a point, searched on a widening spiral. */
function onDryGround(S, centre) {
  const frame = tangentFrame(centre), tmp = {};
  for (let k = 0; k < 400; k++) {
    const r = k * k * 0.55 * Math.max(1, S.spacingM / 55000), a = k * 2.39996;
    const p = r ? S.offset(centre, Math.cos(a) * r, Math.sin(a) * r, frame) : centre;
    if (dry(S.sample(p, 8, tmp)) && S.slope(p, 80) < 0.18) return p;
  }
  return centre;
}

/** Give every town of a world its `lat` and `lon`. */
export function siteTowns(W) {
  const S = surfaceOf(W), g = W.grid;
  for (const town of W.cities ?? []) {
    const centre = [g.x[town.cell], g.y[town.cell], g.z[town.cell]];
    let p = null;
    if (town.coastal && W.params.hasOceans) p = onCoast(S, W, town, centre);
    if (!p && W.riverOrder?.[town.cell]) p = onRiver(S, town);
    p ??= onDryGround(S, centre);
    [town.lat, town.lon] = vecToLl(p[0], p[1], p[2]);
  }
  // roads run to the towns: any line index built before now is stale
  S.townAt = null; S.roadList = null; S.roadIndex = null;
}

/** A town's position as (lat, lon), radians. */
export const townPosition = (W, town) => (Number.isFinite(town.lat) ? [town.lat, town.lon] : [W.grid.lat[town.cell], W.grid.lon[town.cell]]);
export const townVector = (W, town) => llToVec(...townPosition(W, town));

/** The heading from a town to a simulation cell, as a unit vector in plan space (x east, y south). */
export function headingTo(W, town, cell) {
  const p = townVector(W, town), { east, north } = tangentFrame(p), g = W.grid;
  const d = [g.x[cell] - p[0], g.y[cell] - p[1], g.z[cell] - p[2]];
  const x = d[0] * east[0] + d[1] * east[1] + d[2] * east[2], y = -(d[0] * north[0] + d[1] * north[1] + d[2] * north[2]), l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
}
