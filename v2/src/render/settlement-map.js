/**
 * The settlement map: ground, fields, blocks, streets, buildings, walls and labels drawn from a town plan, in metres, with pan,
 * zoom, a timeline (only what was built by the chosen year is drawn) and hit-testing for the inspector.
 */
import { clamp, TAU, lerp } from '../kernel/math.js';
import { rgb } from './layers.js';
import { oceanColor } from './layers.js';
import { BIOMES } from '../data/earth.js';
import { tangentFrame, addressOf, formatAddress, levelForKm } from '../kernel/hexgrid.js';
import { surfaceOf } from '../surface/field.js';
import { townVector } from '../surface/siting.js';
import { drawHexGrid, hexLevelFor } from './surface-render.js';
import { paintPlan, paintLabels, hitPlan, bakeCanvas, districtColor, ALL_LAYERS, BAKE } from './town-paint.js';

export { FILLS, USE_COLOR, districtColor } from './town-paint.js';

const css = (el, name, fallback) => getComputedStyle(el).getPropertyValue(name).trim() || fallback;

export class SettlementMap {
  constructor(canvas, hooks = {}) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d'); this.hooks = hooks;
    this.plan = null; this.S = null; this.fill = 'district';
    this.layers = new Set(ALL_LAYERS);
    this.geo = null; // {W, town} when the plan stands on a simulated planet
    this.year = null; this.selected = null; this.cam = { x: 0, y: 0, k: 1 }; this.pending = false;
    const c = canvas; let drag = null;
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, cx: this.cam.x, cy: this.cam.y, moved: false }; });
    c.addEventListener('pointermove', (e) => {
      if (drag) {
        const k = c.width / c.getBoundingClientRect().width, dx = (e.clientX - drag.x) * k, dy = (e.clientY - drag.y) * k;
        if (Math.hypot(dx, dy) > 3) drag.moved = true;
        if (drag.moved) { this.cam.x = drag.cx - dx / this.cam.k; this.cam.y = drag.cy - dy / this.cam.k; this.invalidate(); }
      } else this.hooks.onHover?.(this.hit(e), e);
    });
    c.addEventListener('pointerup', (e) => { if (drag && !drag.moved) this.hooks.onClick?.(this.hit(e), e); drag = null; });
    c.addEventListener('pointerleave', () => this.hooks.onHover?.(null));
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect(), k = c.width / rect.width, sx = (e.clientX - rect.left) * k, sy = (e.clientY - rect.top) * k;
      const before = this.toWorld(sx, sy), nk = clamp(this.cam.k * Math.exp(-e.deltaY * 0.0016), this.minK ?? 0.05, 60);
      this.cam.k = nk; const after = this.toWorld(sx, sy);
      this.cam.x += before.x - after.x; this.cam.y += before.y - after.y; this.invalidate();
    }, { passive: false });
  }

  /** @param {{W: object, town: object}|null} geo where on the planet the plan stands */
  setPlan(plan, S, geo = null) {
    this.plan = plan; this.S = S; this.geo = plan && !plan.schematic ? geo : null; this.selected = null; this.year = S?.year ?? null;
    this.ground = plan && !plan.schematic ? this.#bakeGround(plan) : null;
    this.waterLayer = this.ground ? this.#bakeWater(plan) : null;
    this.fit();
  }

  fit() {
    const p = this.plan; if (!p) return;
    const { width: w, height: h } = this.canvas;
    this.minK = Math.min(w / p.width, h / p.height) * 0.4;
    const k = Math.min(w / p.width, h / p.height) * 0.98;
    // frame the built area, not the whole frame
    const span = p.schematic ? Math.max(p.width, p.height) : Math.min(p.width, p.height, p.R * 2.5);
    this.cam = { x: p.core?.x ?? p.width / 2, y: p.core?.y ?? p.height / 2, k: Math.max(k, Math.min(w, h) / span) };
    this.invalidate();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(10, Math.round(r.width * dpr)); this.canvas.height = Math.max(10, Math.round(r.height * dpr)); this.dpr = dpr;
    if (this.plan) this.fit(); else this.invalidate();
  }

  invalidate() { if (!this.pending) { this.pending = true; requestAnimationFrame(() => { this.pending = false; this.draw(); }); } }
  toWorld(sx, sy) { const { width: w, height: h } = this.canvas; return { x: (sx - w / 2) / this.cam.k + this.cam.x, y: (sy - h / 2) / this.cam.k + this.cam.y }; }
  toScreen(x, y) { const { width: w, height: h } = this.canvas; return [(x - this.cam.x) * this.cam.k + w / 2, (y - this.cam.y) * this.cam.k + h / 2]; }
  centreOn(x, y, k) { this.cam.x = x; this.cam.y = y; if (k) this.cam.k = k; this.invalidate(); }

  /** The view as the planet's surface sees it: plan metres (x east, y south) round the town's true position. */
  #proj() {
    const { W, town } = this.geo, surface = surfaceOf(W), c = townVector(W, town), frame = tangentFrame(c), p = this.plan, { width, height } = this.canvas;
    const vec = (x, y) => surface.offset(c, x - p.width / 2, p.height / 2 - y, frame);
    return {
      width, height, mpp: 1 / this.cam.k, centre: vec(this.cam.x, this.cam.y), vec,
      project: (v) => {
        const d = v[0] * c[0] + v[1] * c[1] + v[2] * c[2], k = surface.Rm / d;
        const [x, y] = this.toScreen(p.width / 2 + (v[0] * frame.east[0] + v[1] * frame.east[1] + v[2] * frame.east[2]) * k, p.height / 2 - (v[0] * frame.north[0] + v[1] * frame.north[1] + v[2] * frame.north[2]) * k);
        return [x, y, d > 0.5];
      },
    };
  }

  /** The planet hex address of a point of the plan, at the level the grid is drawn at. */
  hexAt(x, y) {
    if (!this.geo) return null;
    const P = this.#proj(), v = P.vec(x, y), level = hexLevelFor(this.geo.W, P, 34 * (this.dpr ?? 1));
    return formatAddress(addressOf(level, v[0], v[1], v[2]));
  }

  /** Ground colour from elevation, water, marsh and biome, shaded from the north-west; smooth between the hexes. */
  #bakeGround(p) {
    // (BAKE pixels to a raster hex, as the painter's images)
    const cv = bakeCanvas(p), { grid } = p, w = cv.width, h = cv.height;
    const cx = cv.getContext('2d'), img = cx.createImageData(w, h), d = img.data, biome = rgb(BIOMES[p.biome]?.color ?? '#8fa56a');
    const land = [biome[0] * 0.9 + 25, biome[1] * 0.9 + 25, biome[2] * 0.9 + 18];
    const z = new Float32Array(w * h), kind = new Uint8Array(w * h), st = { c: [0, 0, 0], w: [0, 0, 0] };
    this.wetMask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      grid.stencil(((x + 0.5) * p.width) / w, ((y + 0.5) * p.height) / h, st);
      let e = 0, wet = 0, river = 0, marsh = 0;
      for (let k = 0; k < 3; k++) {
        const c = st.c[k], f = st.w[k];
        e += p.elev[c] * f;
        if (p.water[c]) { wet += f; if (p.water[c] === 2) river += f; }
        if (p.marsh[c]) marsh += f;
      }
      const i = y * w + x;
      z[i] = e; kind[i] = wet >= 0.5 ? (river > wet / 2 ? 2 : 1) : marsh >= 0.5 ? 3 : 0;
    }
    const reach = Math.max(1, Math.round(BAKE));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, e = z[i];
      let c;
      if (kind[i] === 1 || kind[i] === 2) { const dep = clamp(-e / 40, 0, 1); c = kind[i] === 2 ? [80 - 20 * dep, 140 - 30 * dep, 190 - 30 * dep] : oceanColor(-100 - 3000 * dep * dep); this.wetMask[i] = 1; }
      else if (kind[i] === 3) { c = [90, 120, 95]; this.wetMask[i] = 1; }
      else {
        const xe = z[y * w + Math.min(w - 1, x + reach)] - z[y * w + Math.max(0, x - reach)], ye = z[Math.min(h - 1, y + reach) * w + x] - z[Math.max(0, y - reach) * w + x];
        const sh = clamp(1 + (-xe - ye) * 0.0035 * (p.cs < 20 ? 1 : 20 / p.cs), 0.72, 1.25), hi = clamp(e / 600, 0, 1);
        c = [land[0] * sh * (1 - 0.15 * hi) + 30 * hi, land[1] * sh * (1 - 0.1 * hi) + 20 * hi, land[2] * sh];
      }
      d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; d[i * 4 + 3] = 255;
    }
    cx.putImageData(img, 0, 0);
    return cv;
  }

  /** Water and marsh alone, drawn over the block fill so polygons that reach into a shore do not paint over the water. */
  #bakeWater(p) {
    const cv = bakeCanvas(p);
    const cx = cv.getContext('2d'), src = this.ground.getContext('2d').getImageData(0, 0, cv.width, cv.height), img = cx.createImageData(cv.width, cv.height);
    for (let i = 0; i < this.wetMask.length; i++) if (this.wetMask[i]) img.data.set(src.data.subarray(i * 4, i * 4 + 4), i * 4);
    cx.putImageData(img, 0, 0);
    return cv;
  }

  draw() {
    const { ctx, canvas, plan: p, S } = this;
    if (!canvas.width) return;
    ctx.fillStyle = css(canvas, '--map-bg', '#090d12'); ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!p) return;
    const dpr = this.dpr ?? 1, k = this.cam.k, L = this.layers, year = this.year ?? Infinity;
    const [ox, oy] = this.toScreen(0, 0);
    ctx.save();
    if (p.schematic) { this.#schematic(ctx, p, S, dpr); ctx.restore(); return; }
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.ground, ox, oy, p.width * k, p.height * k);
    ctx.setTransform(k, 0, 0, k, ox, oy);
    paintPlan(ctx, p, S, { k, dpr, fill: this.fill, layers: L, year, selected: this.selected, water: this.waterLayer });
    ctx.restore();
    if (this.geo && L.has('hexes')) drawHexGrid(ctx, this.geo.W, this.#proj(), dpr);
    if (L.has('labels')) paintLabels(ctx, p, S, { k, dpr, year, layers: L, toScreen: (x, y) => this.toScreen(x, y), width: canvas.width, height: canvas.height, font: css(canvas, '--font-ui', 'sans-serif') });
  }

  #schematic(ctx, p, S, dpr) {
    const k = this.cam.k, [ox, oy] = this.toScreen(0, 0);
    ctx.setTransform(k, 0, 0, k, ox, oy);
    ctx.fillStyle = 'rgba(20,30,45,.9)'; ctx.fillRect(0, 0, p.width, p.height);
    ctx.strokeStyle = 'rgba(160,200,230,.6)'; ctx.lineWidth = 5; ctx.beginPath();
    for (const [a, b] of p.links) { ctx.moveTo(p.nodes[a].x, p.nodes[a].y); ctx.lineTo(p.nodes[b].x, p.nodes[b].y); } ctx.stroke();
    p.nodes.forEach((n) => { ctx.fillStyle = districtColor(n.district); ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, TAU); ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 2; ctx.stroke(); });
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.textAlign = 'center'; ctx.font = `${12 * dpr}px sans-serif`; ctx.fillStyle = '#fff';
    p.nodes.forEach((n) => { const [x, y] = this.toScreen(n.x, n.y); ctx.fillText(S.districts[n.district].name, x, y); });
    ctx.textAlign = 'start'; ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.fillText(`Schematic: a ${S.class.toLowerCase()} has no ground to stand on.`, 16 * dpr, 24 * dpr);
  }

  /** What is under the pointer? */
  hit(e) {
    const p = this.plan; if (!p) return null;
    const rect = this.canvas.getBoundingClientRect(), kx = this.canvas.width / rect.width, w = this.toWorld((e.clientX - rect.left) * kx, (e.clientY - rect.top) * kx);
    if (p.schematic) { const i = p.nodes.findIndex((n) => Math.hypot(n.x - w.x, n.y - w.y) < n.r); return i >= 0 ? { type: 'district', district: p.nodes[i].district, x: w.x, y: w.y } : null; }
    return hitPlan(p, w.x, w.y, this.cam.k, this.year ?? Infinity);
  }
}

export { lerp, levelForKm };
