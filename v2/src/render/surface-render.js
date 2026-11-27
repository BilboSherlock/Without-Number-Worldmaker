/**
 * Drawing the continuous surface and the unified hex grid, for any projection.
 *
 * A projection is `{width, height, mpp, centre, unproject(px, py) → vec|null, project(vec) → [x, y, visible]}` where vectors
 * are unit directions and `mpp` is metres per canvas pixel. The planet map (flat and globe) and the region page both use it.
 */
import { addressOf, neighboursOf, latticeVec, cornersOf, formatAddress, levelForKm, spacingKm, MAX_LEVEL } from '../kernel/hexgrid.js';
import { clamp, smoothstep, TAU } from '../kernel/math.js';
import { surfaceOf } from '../surface/field.js';
import { coverOf, COVER } from '../surface/cover.js';
import { townAt } from '../surface/towns.js';
import { townGround } from './town-paint.js';
import { paintWays } from './way-paint.js';
import { oceanColor, layerById, layerColors, rgb, ramp } from './layers.js';

const COVER_RGB = COVER.map(([, c]) => rgb(c));
const HEIGHT = ramp([[-8000, '#0b2447'], [-800, '#2b7ab5'], [0, '#bfe1b0'], [60, '#a8d08d'], [500, '#d6c58a'], [1500, '#b89564'], [3000, '#8f6f55'], [4800, '#eeeeee'], [8000, '#ffffff']]);

/** Layers that are drawn from the continuous surface when the view is close enough. */
export const DETAIL_LAYERS = new Set(['satellite', 'elevation', 'cover']);

/**
 * Renders the ground of a view progressively (coarse first), a few milliseconds at a time so the page stays responsive.
 *
 * The picture never goes away while a better one is made: the last finished picture is kept and redrawn where its ground now
 * lies in the view (shifted and scaled), and the new one takes its place only when it is complete. Until then whichever of
 * the two is finer is on top.
 *
 * A projection may carry `kx`, `ky` (pixels per radian east and north) when the two differ; otherwise `mpp` gives the scale.
 */
export class GroundRenderer {
  constructor(onFrame) {
    this.onFrame = onFrame;
    this.key = null; this.timer = 0;
    this.done = null; this.partial = null;
  }

  /** Stop and forget every picture. */
  cancel() { clearTimeout(this.timer); this.key = null; this.done = null; this.partial = null; }

  /** Ask for the view identified by `key`; does nothing if it is already drawn or being drawn. */
  request(key, W, proj, layerId, month, year = Infinity) {
    // a town placed or changed since is drawn again
    key = `${key}|${surfaceOf(W).townVersion}|${year}`;
    if (this.key === key) return;
    clearTimeout(this.timer);
    this.key = key;
    const tag = { W, layerId, month, flat: !!proj.kx };
    if (!same(this.done?.tag, tag)) this.done = null;
    if (!same(this.partial?.tag, tag)) this.partial = null;
    const job = this.#job(W, proj, layerId, month, tag, year);
    const run = () => {
      const until = performance.now() + 24;
      let step;
      do step = job.next(); while (!step.done && !step.value && performance.now() < until);
      if (step.value) this.onFrame();
      if (!step.done) this.timer = setTimeout(run, 0);
    };
    this.timer = setTimeout(run, 0);
  }

  /** Yields false between rows and true each time a whole pass has been put on the canvas. */
  *#job(W, proj, layerId, month, tag, year) {
    const surface = surfaceOf(W), cover = coverOf(W), noise = surface.noise;
    const base = layerColors(W, layerById('satellite'), month), tmp = {};
    // a margin round the view, so that a short pan stays covered
    const mx = Math.round(proj.width * MARGIN), my = Math.round(proj.height * MARGIN);
    // the cover classes are those of the finest pass in every pass, so patches of vegetation do not move as it sharpens
    const level = levelForKm((Math.max(1, proj.mpp * 2) * 3) / 1000, W.grid.R), classed = level >= cover.base && layerId !== 'elevation';
    const hexRad = spacingKm(level, W.grid.R) / W.grid.R;
    for (const step of [9, 4, 2]) {
      const w = Math.ceil((proj.width + 2 * mx) / step), h = Math.ceil((proj.height + 2 * my) / step), res = Math.max(1, proj.mpp * step);
      const z = new Float32Array(w * h), kind = new Uint8Array(w * h), px = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const p = proj.unproject((x + 0.5) * step - mx, (y + 0.5) * step - my), i = y * w + x, o = i * 4;
          if (!p) { kind[i] = 255; continue; }
          const s = surface.sample(p, res, tmp);
          z[i] = s.water ? s.level : s.z; kind[i] = s.water;
          let col;
          if (s.water) {
            const d = oceanColor(-Math.max(1, s.depth));
            col = s.water === 1 ? d : [d[0] * 0.7 + 30, d[1] * 0.75 + 40, d[2] * 0.8 + 30];
          } else if (layerId === 'elevation') col = HEIGHT(s.z);
          else {
            const st = surface.stencil(p), a = st.c[0] * 4, b = st.c[1] * 4, c = st.c[2] * 4, wa = st.w[0], wb = st.w[1], wc = st.w[2];
            // sea cells must not tint the shore: take their land neighbours' colour
            const land = (k, n) => (surface.wet && W.elev[st.c[k]] <= 0 ? n : k === 0 ? a : k === 1 ? b : c);
            const best = W.elev[st.c[0]] > 0 ? a : W.elev[st.c[1]] > 0 ? b : W.elev[st.c[2]] > 0 ? c : -1;
            if (best < 0) col = COVER_RGB[2].slice();
            else {
              const qa = land(0, best), qb = land(1, best), qc = land(2, best);
              col = [base[qa] * wa + base[qb] * wb + base[qc] * wc, base[qa + 1] * wa + base[qb + 1] * wb + base[qc + 1] * wc, base[qa + 2] * wa + base[qb + 2] * wb + base[qc + 2] * wc];
            }
            if (classed) {
              // the hex only says what grows there; a warped lookup keeps its edges from showing
              const f = 0.9 / hexRad, wx = p[0] + hexRad * 0.55 * noise.noise(p[0] * f, p[1] * f, p[2] * f), wy = p[1] + hexRad * 0.55 * noise.noise(p[1] * f + 7, p[2] * f, p[0] * f), wz = p[2] + hexRad * 0.55 * noise.noise(p[2] * f + 19, p[0] * f, p[1] * f), l = Math.hypot(wx, wy, wz);
              const cls = cover.classAt(level, [wx / l, wy / l, wz / l]), cc = COVER_RGB[cls];
              const mix = layerId === 'cover' ? 1 : cls <= 1 ? 0.35 : 0.68;
              col = [col[0] * (1 - mix) + cc[0] * mix, col[1] * (1 - mix) + cc[1] * mix, col[2] * (1 - mix) + cc[2] * mix];
              const grain = 1 + noise.noise((p[0] * surface.Rm) / (res * 2.5), (p[1] * surface.Rm) / (res * 2.5), (p[2] * surface.Rm) / (res * 2.5)) * 0.07;
              col[0] *= grain; col[1] *= grain; col[2] *= grain;
            }
          }
          // what towns have built is part of the ground: streets, roofs, yards, quays and fields, at every zoom
          if (surface.towns.size && s.water !== 1 && layerId === 'satellite') {
            const built = townAt(surface, p, year);
            if (built && (!s.water || built.kind !== 7)) {
              const f = surface.Rm / Math.max(12, res * 1.5);
              col = townGround(built, noise.noise(p[0] * f, p[1] * f, p[2] * f) * 1.6);
              kind[i] = 0; z[i] = s.z;
            }
          }
          px[o] = col[0]; px[o + 1] = col[1]; px[o + 2] = col[2]; px[o + 3] = 255;
        }
        yield false;
      }
      // hillshade from the heights just sampled, lit from the north-west
      const cell = proj.mpp * step, exag = clamp(1.4 + Math.log10(Math.max(1, proj.mpp)) * 1.3, 1.4, 5);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (kind[i]) continue;
          const xm = x > 0 && kind[i - 1] !== 255 ? i - 1 : i, xp = x < w - 1 && kind[i + 1] !== 255 ? i + 1 : i, ym = y > 0 && kind[i - w] !== 255 ? i - w : i, yp = y < h - 1 && kind[i + w] !== 255 ? i + w : i;
          const gx = (z[xp] - z[xm]) / (2 * cell), gy = (z[yp] - z[ym]) / (2 * cell);
          const sh = clamp(1 + (gx + gy) * 0.55 * exag, 0.55, 1.35), o = i * 4;
          px[o] *= sh; px[o + 1] *= sh; px[o + 2] *= sh;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0);
      const frame = { canvas, step, tag, mx, my, width: proj.width, height: proj.height, centre: proj.centre, mpp: proj.mpp, kx: proj.kx, ky: proj.ky };
      if (step === 2) { this.done = frame; this.partial = null; } else this.partial = frame;
      yield true;
    }
  }

  /** Draw what there is of this view's ground, each picture placed where its ground now lies. */
  draw(ctx, proj, layerId, month, alpha = 1) {
    const tag = { W: this.done?.tag.W ?? this.partial?.tag.W, layerId, month, flat: !!proj.kx };
    // coarser first, so the finer picture lies on top wherever it reaches
    const frames = [this.done, this.partial].filter((f) => f && same(f.tag, tag)).sort((a, b) => b.mpp * b.step - a.mpp * a.step);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = alpha;
    for (const f of frames) {
      const [x, y, visible] = proj.project(f.centre);
      if (!visible) continue;
      const sx = proj.kx ? proj.kx / f.kx : f.mpp / proj.mpp, sy = proj.ky ? proj.ky / f.ky : f.mpp / proj.mpp;
      ctx.drawImage(f.canvas, x - (f.width / 2 + f.mx) * sx, y - (f.height / 2 + f.my) * sy, f.canvas.width * f.step * sx, f.canvas.height * f.step * sy);
    }
    ctx.restore();
  }
}

const MARGIN = 0.12;
const same = (a, b) => !!a && a.W === b.W && a.layerId === b.layerId && a.month === b.month && a.flat === b.flat;

/** The angular radius (cosine) of the view, for culling. */
function viewCos(proj, W, margin = 0) {
  const r = (Math.hypot(proj.width, proj.height) * 0.6 * proj.mpp) / (W.grid.R * 1000) + margin;
  return Math.cos(Math.min(Math.PI, r));
}

/** Rivers or roads as true-width lines, refined to the pixel. */
export function drawLines(ctx, W, proj, kind, dpr, year = Infinity) {
  if (kind === 'road') return paintWays(ctx, W, proj, dpr, year);
  const surface = surfaceOf(W), list = surface.rivers;
  const cut = viewCos(proj, W, W.grid.step * 2), c = proj.centre, res = proj.mpp * 3;
  const metreScale = 1 / proj.mpp, overview = clamp((W.grid.spacing * 1000) / proj.mpp / 14, 0.18, 4);
  const groups = new Map();
  for (const seg of list) {
    if (seg.a[0] * c[0] + seg.a[1] * c[1] + seg.a[2] * c[2] < cut) continue;
    if (seg.edge && seg.edge.built > year) continue; // not built yet in the year shown
    // far out, width shows rank; close in, it is the true width
    const trueW = ((seg.wa + seg.wb) / 2) * metreScale;
    const nominal = kind === 'river' ? dpr * overview * (seg.order <= 2 ? 0.8 : seg.order <= 4 ? 1.6 : 2.8) : dpr * overview * [0, 0.9, 1.5, 1.7, 2][seg.cls];
    const close = proj.mpp < 120;
    const width = close ? Math.max(trueW, dpr * (kind === 'river' ? 0.9 : 0.8)) : Math.max(nominal, trueW);
    const key = `${kind === 'river' ? 0 : seg.cls}:${Math.round(width * 2) / 2}:${seg.ferry ? 1 : 0}`;
    (groups.get(key) ?? groups.set(key, []).get(key)).push(seg);
  }
  const colours = { 0: '#4aa3df', 1: 'rgba(210,180,130,0.85)', 2: 'rgba(235,205,150,0.95)', 3: 'rgba(255,255,255,0.9)', 4: 'rgba(120,230,255,0.95)' };
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const [key, segs] of groups) {
    const [cls, width, ferry] = key.split(':');
    ctx.strokeStyle = colours[cls]; ctx.lineWidth = Math.max(0.4, +width);
    ctx.setLineDash(ferry === '1' ? [5 * dpr, 5 * dpr] : []);
    ctx.beginPath();
    for (const seg of segs) {
      let first = true, px = 0, py = 0;
      surface.trace(seg, res, (v) => {
        const [x, y, vis] = proj.project(v);
        if (!vis || (!first && Math.abs(x - px) > proj.width / 2)) { first = true; return; }
        if (first || (Math.max(px, x) < 0 || Math.min(px, x) > proj.width || Math.max(py, y) < 0 || Math.min(py, y) > proj.height)) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        first = false; px = x; py = y;
      });
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

/**
 * Trees, shrubs and boulders at true size, once a metre or so spans a pixel. Finding them is the costly part: pass a `cache`
 * object and set `still` false while the view moves, and the ones last found are drawn where they stand.
 */
export function drawObjects(ctx, W, proj, cache = {}, still = true) {
  if (proj.mpp > 1.3) return 0;
  const cover = coverOf(W), level = cover.objectLevel, k = 1 / proj.mpp;
  let n = 0;
  if (still || cache.W !== W) {
    cache.W = W; cache.found = [];
    if (still) eachVisibleHex(W, proj, level, 20000, (a) => {
      const o = cover.objectIn(level, a, neighboursOf(a));
      if (o) cache.found.push(o);
    });
  }
  for (const o of cache.found) {
    const [x, y, vis] = proj.project(o.p);
    if (!vis) continue;
    const r = o.radius * k;
    ctx.fillStyle = 'rgba(10,20,10,0.35)'; ctx.beginPath(); ctx.arc(x + r * 0.35, y + r * 0.35, r, 0, TAU); ctx.fill();
    ctx.fillStyle = o.kind === 'rock' ? `rgb(${120 + o.shade * 40},${112 + o.shade * 38},${104 + o.shade * 34})` : o.kind === 'reed' ? `rgb(${120 + o.shade * 30},${135 + o.shade * 30},80)` : o.kind === 'shrub' ? `rgb(${80 + o.shade * 40},${110 + o.shade * 35},55)` : `rgb(${30 + o.shade * 35},${75 + o.shade * 45},${35 + o.shade * 20})`;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    n++;
  }
  return n;
}

/** The finest level whose hexes are at least `px` pixels apart in this view. */
export const hexLevelFor = (W, proj, px) => levelForKm((px * proj.mpp) / 1000, W.grid.R);

/** Flood outward from the centre of the view over the hexes of a level. */
export function eachVisibleHex(W, proj, level, limit, visit) {
  const start = addressOf(level, proj.centre[0], proj.centre[1], proj.centre[2]);
  const pad = (spacingKm(level, W.grid.R) * 1000) / proj.mpp;
  // a text key: face, i and j packed into one number would lose the low bits on the later faces and skip hexes
  const keyOf = (a) => `${a.face},${a.i},${a.j}`, seen = new Set([keyOf(start)]), queue = [start];
  for (let q = 0; q < queue.length && q < limit; q++) {
    const a = queue[q], v = latticeVec(level, a.face, a.i, a.j), [x, y, vis] = proj.project(v);
    if (q > 0 && (!vis || x < -pad || y < -pad || x > proj.width + pad || y > proj.height + pad)) continue;
    visit(a, x, y);
    for (const b of neighboursOf(a)) {
      const key = keyOf(b);
      if (!seen.has(key)) { seen.add(key); queue.push(b); }
    }
  }
}

const CORNERS = [[2 / 3, -1 / 3], [1 / 3, 1 / 3], [-1 / 3, 2 / 3], [-2 / 3, 1 / 3], [-1 / 3, -1 / 3], [1 / 3, -2 / 3]];

/** The outline of one hex. */
export function hexPath(ctx, proj, a) {
  const n = 2 ** a.level;
  const inner = a.i > 0 && a.j > 0 && n - a.i - a.j > 0;
  const pts = inner ? CORNERS.map(([di, dj]) => latticeVec(a.level, a.face, a.i + di, a.j + dj)) : cornersOf(a);
  let first = true, px = 0;
  for (const v of pts) {
    const [x, y, vis] = proj.project(v);
    if (!vis || (!first && Math.abs(x - px) > proj.width / 2)) return;
    first ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    first = false; px = x;
  }
  ctx.closePath();
}

/** The reference grid at the level that suits the zoom, with addresses once the hexes are large. */
export function drawHexGrid(ctx, W, proj, dpr, level = hexLevelFor(W, proj, 34 * dpr)) {
  level = clamp(level, 2, MAX_LEVEL);
  const px = (spacingKm(level, W.grid.R) * 1000) / proj.mpp, labels = [];
  // as the zoom brings in a finer level, it fades in while the coarser one fades out
  const fine = level > 2 ? smoothstep(34 * dpr, 52 * dpr, px) : 1;
  const outline = (l, strength, visit) => {
    if (strength < 0.02) return;
    ctx.strokeStyle = `rgba(255,255,255,${(0.2 * strength).toFixed(3)})`; ctx.lineWidth = dpr * 0.7;
    ctx.beginPath();
    eachVisibleHex(W, proj, l, 5000, (a, x, y) => { hexPath(ctx, proj, a); visit?.(a, x, y); });
    ctx.stroke();
  };
  outline(level - 1, 1 - fine);
  outline(level, fine, (a, x, y) => { if (px > 96 * dpr) labels.push([formatAddress(a), x, y]); });
  if (labels.length) {
    ctx.save();
    ctx.font = `${Math.round(9.5 * dpr)}px ui-monospace, monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    for (const [text, x, y] of labels) ctx.fillText(text, x, y);
    ctx.restore();
  }
  return level;
}

/** A scale bar in true distance. */
export function drawScaleBar(ctx, proj, dpr, extra = '') {
  const target = 130 * dpr * proj.mpp, mag = 10 ** Math.floor(Math.log10(target)), nice = [5, 2, 1].map((k) => k * mag).find((v) => v <= target) ?? mag;
  const len = nice / proj.mpp, x = proj.width - len - 14 * dpr, y = proj.height - 16 * dpr;
  const text = `${nice >= 1000 ? `${nice / 1000} km` : `${nice} m`}${extra}`;
  ctx.save();
  ctx.lineWidth = 4 * dpr; ctx.strokeStyle = 'rgba(0,0,0,.7)';
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + len, y); ctx.stroke();
  ctx.lineWidth = 2 * dpr; ctx.strokeStyle = '#fff'; ctx.stroke();
  ctx.font = `${Math.round(10.5 * dpr)}px ui-monospace, monospace`; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
  ctx.lineWidth = 3 * dpr; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.strokeText(text, x + len, y - 5 * dpr);
  ctx.fillStyle = '#fff'; ctx.fillText(text, x + len, y - 5 * dpr);
  ctx.restore();
}

export { smoothstep };
