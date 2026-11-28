/**
 * The one painter of the continuous surface, in three passes over a picture: the natural ground of each pixel
 * (`paintRows`, run by the ground workers or, where there are none, by the page), what placed towns have made of it
 * (`paintTowns`, run by the page, which holds the towns), and the light on it (`shadeGround`). Pure: no DOM.
 *
 * A job is plain data describing one pass over a view: `{view, step, mx, my, w, h, res, layerId, level, classed, hexRad,
 * cell, exag}`: `w` × `h` pixels each standing for `step` view pixels, with a margin of (mx, my) view pixels round it;
 * `res` is the finest feature asked of the surface and `cell` the metres a painted pixel covers.
 */
import { unprojector } from '../kernel/projection.js';
import { clamp } from '../kernel/math.js';
import { coverOf, COVER } from '../surface/cover.js';
import { WATER } from '../surface/field.js';
import { townAt, TOWN } from '../surface/towns.js';
import { townGround } from './town-paint.js';
import { oceanColor, rgb, ramp } from './layers.js';

const COVER_RGB = COVER.map(([, c]) => rgb(c));
const HEIGHT = ramp([[-8000, '#0b2447'], [-800, '#2b7ab5'], [0, '#bfe1b0'], [60, '#a8d08d'], [500, '#d6c58a'], [1500, '#b89564'], [3000, '#8f6f55'], [4800, '#eeeeee'], [8000, '#ffffff']]);
/** The water code of a pixel off the map. */
export const OFF = 255;

/** The colour of the ground at p, whose sample is s. `base` is the satellite colour of every simulation cell, RGBA. */
function colourOf(surface, job, base, cover, p, s) {
  if (s.water) {
    const d = oceanColor(-Math.max(1, s.depth));
    return s.water === WATER.SEA ? d : [d[0] * 0.7 + 30, d[1] * 0.75 + 40, d[2] * 0.8 + 30];
  }
  if (job.layerId === 'elevation') return HEIGHT(s.z);
  const W = surface.W, noise = surface.noise, st = surface.stencil(p), wa = st.w[0], wb = st.w[1], wc = st.w[2];
  // sea cells must not tint the shore: take their land neighbours' colour
  const dry = (k) => !surface.wet || W.elev[st.c[k]] > 0;
  const best = W.elev[st.c[0]] > 0 ? 0 : W.elev[st.c[1]] > 0 ? 1 : W.elev[st.c[2]] > 0 ? 2 : -1;
  let col;
  if (best < 0) col = COVER_RGB[2].slice();
  else {
    const a = st.c[dry(0) ? 0 : best] * 4, b = st.c[dry(1) ? 1 : best] * 4, c = st.c[dry(2) ? 2 : best] * 4;
    col = [base[a] * wa + base[b] * wb + base[c] * wc, base[a + 1] * wa + base[b + 1] * wb + base[c + 1] * wc, base[a + 2] * wa + base[b + 2] * wb + base[c + 2] * wc];
  }
  if (!job.classed) return col;
  // the hex only says what grows there; a warped lookup keeps its edges from showing
  const { hexRad, level, res } = job, f = 0.9 / hexRad;
  const wx = p[0] + hexRad * 0.55 * noise.noise(p[0] * f, p[1] * f, p[2] * f), wy = p[1] + hexRad * 0.55 * noise.noise(p[1] * f + 7, p[2] * f, p[0] * f), wz = p[2] + hexRad * 0.55 * noise.noise(p[2] * f + 19, p[0] * f, p[1] * f), l = Math.hypot(wx, wy, wz);
  const cls = cover.classAt(level, [wx / l, wy / l, wz / l]), cc = COVER_RGB[cls];
  const mix = job.layerId === 'cover' ? 1 : cls <= 1 ? 0.35 : 0.68;
  const grain = 1 + noise.noise((p[0] * surface.Rm) / (res * 2.5), (p[1] * surface.Rm) / (res * 2.5), (p[2] * surface.Rm) / (res * 2.5)) * 0.07;
  return [(col[0] * (1 - mix) + cc[0] * mix) * grain, (col[1] * (1 - mix) + cc[1] * mix) * grain, (col[2] * (1 - mix) + cc[2] * mix) * grain];
}

function put(px, o, col) { px[o] = col[0]; px[o + 1] = col[1]; px[o + 2] = col[2]; px[o + 3] = 255; }

/**
 * @param {import('../surface/field.js').Surface} surface
 * @param {object} job see above
 * @param {Uint8ClampedArray} base the satellite colour of every simulation cell, RGBA
 * @param {number} y0 the first row
 * @param {number} y1 the row after the last
 * @returns {{px:Uint8ClampedArray, z:Float32Array, water:Uint8Array}} for the rows asked: colour, the height to shade by
 *   and the water code
 */
export function paintRows(surface, job, base, y0, y1) {
  const { step, mx, my, w, res } = job, unproject = unprojector(job.view), cover = job.classed ? coverOf(surface.W) : null, s = {};
  const n = w * (y1 - y0), px = new Uint8ClampedArray(n * 4), z = new Float32Array(n), water = new Uint8Array(n);
  for (let y = y0, i = 0; y < y1; y++) {
    for (let x = 0; x < w; x++, i++) {
      const p = unproject((x + 0.5) * step - mx, (y + 0.5) * step - my);
      if (!p) { water[i] = OFF; continue; }
      surface.sample(p, res, s);
      z[i] = s.water ? s.level : s.z; water[i] = s.water;
      put(px, i * 4, colourOf(surface, job, base, cover, p, s));
    }
  }
  return { px, z, water };
}

/**
 * Lay the placed towns over a painted picture: their earthworks, which change what is ground and what is water, and on
 * the satellite layer everything they have built: streets, roofs, yards, quays and fields, at every zoom.
 * @param {{px, z, water}} image the whole picture
 * @param {number} year towns and buildings of later years are left out
 */
export function paintTowns(surface, job, base, image, year, y0 = 0, y1 = job.h) {
  const towns = [...surface.towns.values()];
  if (!towns.length) return;
  const { step, mx, my, w, res } = job, unproject = unprojector(job.view), cover = job.classed ? coverOf(surface.W) : null, s = {};
  const { px, z, water } = image, built = job.layerId === 'satellite', noise = surface.noise, f = surface.Rm / Math.max(12, res * 1.5);
  for (let y = y0; y < y1; y++) {
    for (let x = 0, i = y * w; x < w; x++, i++) {
      if (water[i] === OFF) continue;
      const p = unproject((x + 0.5) * step - mx, (y + 0.5) * step - my);
      let near = false;
      for (const town of towns) {
        const q = town.toPlan(p);
        if (!q) continue;
        near = true;
        if (town.earthwork(q[0], q[1])) { // filled or dug: paint the point afresh from the changed ground
          surface.sample(p, res, s);
          z[i] = s.water ? s.level : s.z; water[i] = s.water;
          put(px, i * 4, colourOf(surface, job, base, cover, p, s));
          break;
        }
      }
      if (!near || !built || water[i] === WATER.SEA || water[i] === WATER.STREAM) continue; // a stream runs on through a town
      const hit = townAt(surface, p, year);
      if (!hit || (water[i] && hit.kind === TOWN.SUBURB)) continue;
      put(px, i * 4, townGround(hit, noise.noise(p[0] * f, p[1] * f, p[2] * f) * 1.6));
      water[i] = WATER.NONE;
    }
  }
}

/** Shade the land from the heights just sampled, lit from the north-west. Water is left flat. */
export function shadeGround(job, { px, z, water }) {
  const { w, h, cell, exag } = job;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (water[i]) continue;
      const xm = x > 0 && water[i - 1] !== OFF ? i - 1 : i, xp = x < w - 1 && water[i + 1] !== OFF ? i + 1 : i;
      const ym = y > 0 && water[i - w] !== OFF ? i - w : i, yp = y < h - 1 && water[i + w] !== OFF ? i + w : i;
      const sh = clamp(1 + ((z[xp] - z[xm] + z[yp] - z[ym]) / (2 * cell)) * 0.55 * exag, 0.55, 1.35), o = i * 4;
      px[o] *= sh; px[o + 1] *= sh; px[o + 2] *= sh;
    }
  }
}
