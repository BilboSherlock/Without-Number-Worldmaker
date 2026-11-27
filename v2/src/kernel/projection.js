/**
 * How a view's pixels map to the planet. A view is described by plain data, so the same description can be sent to a
 * worker to paint the ground there:
 *
 *   {kind: 'flat',  width, height, lat, lon, kx, ky}      pixels per radian east and north about (lat, lon)
 *   {kind: 'globe', width, height, lat, lon, radius}      an orthographic globe of `radius` pixels
 *   {kind: 'local', width, height, centre, mpp, Rm}       a true-scale plan about a point, x east and y south
 */
import { llToVec, tangentFrame } from './hexgrid.js';
import { clamp, wrapLon } from './math.js';

/** (px, py) → [lat, lon] for the planet map's two projections, or null off the map. */
export function latLonOf(view, px, py) {
  const { width: w, height: h, lat, lon } = view;
  if (view.kind === 'flat') {
    const at = lat - (py - h / 2) / view.ky;
    return at > Math.PI / 2 || at < -Math.PI / 2 ? null : [at, wrapLon(lon + (px - w / 2) / view.kx)];
  }
  const x = (px - w / 2) / view.radius, y = -(py - h / 2) / view.radius, d = x * x + y * y;
  if (d > 1) return null;
  const z = Math.sqrt(1 - d), sp = Math.sin(lat), cp = Math.cos(lat);
  return [Math.asin(clamp(z * sp + y * cp, -1, 1)), wrapLon(lon + Math.atan2(x, z * cp - y * sp))];
}

/** A function (px, py) → unit vector of the planet, or null off the map. */
export function unprojector(view) {
  if (view.kind !== 'local') return (px, py) => { const at = latLonOf(view, px, py); return at ? llToVec(at[0], at[1]) : null; };
  const { centre: c, mpp, Rm, width, height } = view, { east, north } = tangentFrame(c);
  return (px, py) => {
    const e = ((px - width / 2) * mpp) / Rm, n = (-(py - height / 2) * mpp) / Rm;
    const x = c[0] + east[0] * e + north[0] * n, y = c[1] + east[1] * e + north[1] * n, z = c[2] + east[2] * e + north[2] * n, l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  };
}
