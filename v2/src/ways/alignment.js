/**
 * The geometry of a way, to engineering rules.
 *
 * Horizontal alignment: corners are rounded to arcs no tighter than the standard allows where there is room for them.
 * Vertical alignment: the profile is fitted to the ground so that it nowhere exceeds the standard's grade, cutting and filling
 * as evenly as it can, and what that takes (cutting, embankment, tunnel, viaduct) is read off the difference.
 *
 * Pure: points are unit vectors on the sphere of radius `Rm` metres, heights are metres.
 */

const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const metresBetween = (a, b, Rm) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * Rm;

/**
 * Round every corner of a line to a circular arc of `radius` metres, or as near it as the two sides allow (an arc takes at
 * most half of each side, so neighbouring arcs never overlap). The ends do not move.
 */
export function roundCorners(pts, Rm, radius) {
  if (pts.length < 3) return pts.slice();
  const out = [pts[0]];
  for (let i = 1; i + 1 < pts.length; i++) {
    const b = pts[i], toA = sub(pts[i - 1], b), toC = sub(pts[i + 1], b), la = Math.hypot(...toA), lc = Math.hypot(...toC);
    if (!la || !lc) continue;
    const u = unit(toA), v = unit(toC), between = Math.acos(Math.max(-1, Math.min(1, dot(u, v)))), turn = Math.PI - between;
    if (turn < 0.02 || between < 0.05) { out.push(b); continue; }
    // the tangent length an arc of this radius needs, limited by the sides
    const tangent = Math.min((radius / Rm) * Math.tan(turn / 2), la * 0.49, lc * 0.49);
    const from = add(b, u, tangent), to = add(b, v, tangent), centre = add(b, unit(add(u, v)), tangent / Math.cos(between / 2));
    const r0 = sub(from, centre), r1 = sub(to, centre), sweep = Math.acos(Math.max(-1, Math.min(1, dot(unit(r0), unit(r1)))));
    const pieces = Math.max(2, Math.ceil(sweep / (Math.PI / 24)));
    for (let k = 0; k <= pieces; k++) {
      const t = k / pieces, s = Math.sin(sweep) || 1, wa = Math.sin((1 - t) * sweep) / s, wb = Math.sin(t * sweep) / s;
      out.push(unit([centre[0] + r0[0] * wa + r1[0] * wb, centre[1] + r0[1] * wa + r1[1] * wb, centre[2] + r0[2] * wa + r1[2] * wb]));
    }
  }
  out.push(pts.at(-1));
  return out;
}

/** The same line with stations no farther apart than `every` metres, and the distance along it of each. */
export function stations(pts, Rm, every) {
  const out = [pts[0]], at = [0];
  let run = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], len = metresBetween(a, b, Rm);
    if (len < 0.5 && i + 1 < pts.length) continue;
    const n = Math.max(1, Math.ceil(len / every));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      out.push(k === n ? b : unit([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]));
      at.push(run + len * t);
    }
    run += len;
  }
  return { pts: out, at };
}

/**
 * Fit a profile to the ground at no more than `maxGrade`.
 *
 * The lowest line of that grade lying on or above the ground (all fill) and the highest lying on or below it (all cut) are
 * found, and the profile runs midway: it follows the ground exactly wherever the ground is gentle enough, and shares the
 * work between cutting and filling where it is not. The two ends stay on the ground.
 *
 * @param {number[]} at distance of each station, metres
 * @param {number[]} ground height of the ground at each
 * @param {(number|null)[]} floor the least height allowed at each (a bridge's clearance), or null
 * @returns {{z: Float32Array, steep: boolean}} `steep` when the two ends are too far apart in height for the length
 */
export function profile(at, ground, floor, maxGrade) {
  const n = at.length, target = ground.map((h, i) => (floor[i] === null || floor[i] === undefined ? h : Math.max(h, floor[i])));
  const above = Float64Array.from(target), below = Float64Array.from(target), least = new Float64Array(n).fill(-Infinity);
  for (let i = 0; i < n; i++) if (floor[i] !== null && floor[i] !== undefined) least[i] = floor[i];
  for (let i = 1; i < n; i++) {
    const rise = maxGrade * (at[i] - at[i - 1]);
    above[i] = Math.max(above[i], above[i - 1] - rise);
    below[i] = Math.min(below[i], below[i - 1] + rise);
    least[i] = Math.max(least[i], least[i - 1] - rise);
  }
  for (let i = n - 2; i >= 0; i--) {
    const rise = maxGrade * (at[i + 1] - at[i]);
    above[i] = Math.max(above[i], above[i + 1] - rise);
    below[i] = Math.min(below[i], below[i + 1] + rise);
    least[i] = Math.max(least[i], least[i + 1] - rise);
  }
  const z = new Float32Array(n), total = at[n - 1], first = target[0], last = target[n - 1];
  const steep = Math.abs(last - first) > maxGrade * total + 0.01;
  for (let i = 0; i < n; i++) {
    if (steep) { z[i] = first + ((last - first) * at[i]) / (total || 1); continue; } // the way must be made longer to do better
    let h = Math.max((above[i] + below[i]) / 2, least[i]);
    // within reach of both ends
    h = Math.min(h, first + maxGrade * at[i], last + maxGrade * (total - at[i]));
    h = Math.max(h, first - maxGrade * at[i], last - maxGrade * (total - at[i]));
    z[i] = h;
  }
  return { z, steep };
}

/**
 * What the profile takes where it leaves the ground, as stretches along the way: a shallow cutting or embankment, or past
 * the standard's limits a tunnel or viaduct. `skip(i)` marks stations carried by something else (a bridge, a ferry).
 * @returns {{from:number, to:number, type:'cutting'|'embankment'|'tunnel'|'viaduct', depth:number}[]}
 */
export function earthworks(at, z, ground, cut, fill, skip = () => false) {
  const out = [];
  let open = null;
  for (let i = 0; i < at.length; i++) {
    const d = z[i] - ground[i];
    const type = skip(i) || Math.abs(d) < 1 ? null : d > 0 ? (d > fill ? 'viaduct' : 'embankment') : -d > cut ? 'tunnel' : 'cutting';
    if (open && open.type !== type) { open.to = (at[i - 1] + at[i]) / 2; out.push(open); open = null; }
    if (type) {
      open ??= { from: i ? (at[i - 1] + at[i]) / 2 : 0, to: at[i], type, depth: 0 };
      open.depth = Math.max(open.depth, Math.abs(d));
      open.to = at[i];
    }
  }
  if (open) out.push(open);
  return out;
}

/** The steepest grade of a profile. */
export function steepest(at, z) {
  let worst = 0;
  for (let i = 1; i < at.length; i++) if (at[i] > at[i - 1] + 0.5) worst = Math.max(worst, Math.abs(z[i] - z[i - 1]) / (at[i] - at[i - 1]));
  return worst;
}
