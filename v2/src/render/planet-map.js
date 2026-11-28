/**
 * The planet map, over the unified hex grid, with a flat and a globe (orthographic) projection and vector overlays (rivers,
 * routes, borders, towns, labels, wind, the reference hexes). From far out the ground is one value per simulation hex,
 * interpolated; closer than a hex it is drawn from the continuous surface (surface-render.js) down to single trees. The flat
 * map is equirectangular from orbit and turns true to scale about the view's latitude as you zoom in. Pan with the mouse,
 * zoom with the wheel.
 */
import { clamp, DEG, TAU, valueNoise, smoothstep, wrapLon, norm3 } from '../kernel/math.js';
import { latLonOf, unprojector } from '../kernel/projection.js';
import { HexSphereGrid, llToVec, vecToLl, addressOf, spacingKm } from '../kernel/hexgrid.js';
import { townPosition } from '../surface/siting.js';
import { GroundRenderer, DETAIL_LAYERS, drawLines, ObjectLayer, drawHexGrid, drawScaleBar, hexPath, hexLevelFor } from './surface-render.js';
import { layerById, layerColors, oceanColor } from './layers.js';
import { paintPlan, paintLabels, hitPlan, ALL_LAYERS } from './town-paint.js';
import { surfaceOf } from '../surface/field.js';
import { placeTown } from '../surface/towns.js';
import { builtDensity } from '../settlement/programme.js';
import { QUARTER, quartersIn, madeQuarter, planQuarter } from '../settlement/quarters.js';
import { GLRenderer } from './gl-map.js';

const HALF_PI = Math.PI / 2;
export const OVERLAYS = [
  ['rivers', 'Rivers', true], ['cities', 'Settlements', true], ['roads', 'Roads and rail', true], ['sea', 'Sea lanes', false], ['air', 'Air and shuttle links', false],
  ['ports', 'Ports', false], ['borders', 'Borders', true], ['labels', 'Labels', true], ['wind', 'Wind', false], ['deposits', 'Deposits', false],
  ['ruins', 'Ruins', false], ['sites', 'Perilous and WWN sites', false], ['graticule', 'Latitude and longitude', false], ['hexes', 'Hex grid', true],
];

export class PlanetMap {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{onHover?: Function, onClick?: Function, onView?: Function, getTown?: Function, onTowns?: Function}} hooks
   *   `getTown(id, build)` gives `{plan, S}` for a town, or null until it is made; `onTowns(list)` hears which towns are drawn
   */
  constructor(canvas, hooks = {}) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d');
    this.hooks = hooks;
    this.W = null; this.layerId = 'satellite'; this.month = -1; this.projection = 'flat';
    this.view = { lon: 0, lat: 0, zoom: 1 };
    this.overlays = new Set(OVERLAYS.filter((o) => o[2]).map((o) => o[0]));
    this.selection = null; this.focus = null;
    // how towns are shown where they are close enough to see: they are part of this map, not a view of their own
    this.townStyle = { fill: 'none', layers: new Set(ALL_LAYERS.filter((l) => l !== 'hexes' && l !== 'lots')), year: Infinity, selected: null };
    this.placed = []; this.drawnTowns = [];
    this.quarterTimer = 0; // the next quarter of a great city waiting to be planned
    this.buf = document.createElement('canvas'); this.bctx = this.buf.getContext('2d');
    this.moving = false; this.dirty = true; this.pending = false; this.idleTimer = 0;
    this.ground = new GroundRenderer(() => this.invalidate());
    this.objects = new ObjectLayer(() => this.invalidate());
    this.hex = null; // the picked reference hex, any level
    // the GPU draws the ground on a canvas behind this one; this canvas keeps only the vector overlays
    this.gl = null; this.renderer = 'cpu';
    if (!new URLSearchParams(location.search).has('cpu')) {
      try {
        const glCanvas = document.createElement('canvas');
        glCanvas.style.pointerEvents = 'none';
        canvas.before(glCanvas);
        this.gl = new GLRenderer(glCanvas); this.glCanvas = glCanvas; this.renderer = 'webgl2';
      } catch (e) { console.info('worldmaker: using the CPU map renderer (%s)', e.message); this.glCanvas?.remove(); this.gl = null; }
    }
    this.#bind();
  }

  setWorld(W) {
    this.W = W;
    this.prep = W ? prepare(W) : null;
    this.colorsKey = null; this.glKey = null; this.hex = null;
    this.townStyle.year = Infinity; this.townStyle.selected = null; this.drawnTowns = []; this.placed = [];
    this.ground.cancel();
    if (W && this.gl) this.gl.setElevation(W.grid, W.elev);
    this.fit();
  }

  /** Show the world as it stood in a year of its history (the present when at or past its last). */
  setYear(year) {
    this.townStyle.year = this.W && year < this.W.endYear ? year : Infinity;
    this.invalidate();
  }

  setLayer(id, month = this.month) { this.layerId = id; this.month = month; this.invalidate(); }
  setProjection(p) { this.projection = p; this.invalidate(); }
  toggleOverlay(key, on) { if (on ?? !this.overlays.has(key)) this.overlays.add(key); else this.overlays.delete(key); this.invalidate(); }
  fit() { this.view = { lon: 0, lat: 0, zoom: 1 }; this.invalidate(); }

  /** Centre on a cell at a zoom (1 = whole world). */
  goTo(cell, zoom) {
    if (this.W) this.goToPoint(...surfaceOf(this.W).cellLatLon(cell), zoom);
  }

  goToPoint(lat, lon, zoom) {
    this.view.lat = lat; this.view.lon = lon;
    if (zoom) this.view.zoom = clamp(zoom, 0.7, this.maxZoom);
    this.invalidate();
  }

  /** Centre on a reference hex, zoomed so it fills a good part of the view. */
  goToAddress(a, v) {
    const [lat, lon] = vecToLl(v[0], v[1], v[2]);
    const km = spacingKm(a.level, this.W.grid.R), r = (Math.min(this.canvas.width, this.canvas.height) / 2) * 0.92;
    const zoom = this.projection === 'flat' ? (this.W.grid.R * Math.cos(lat) * TAU) / (km * 4) : (this.canvas.width / 4 / km) * (this.W.grid.R / r);
    this.hex = a;
    this.goToPoint(lat, lon, Math.max(1, zoom));
  }

  get maxZoom() { return 150000; }

  resize() {
    const r = this.canvas.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(10, Math.round(r.width * dpr)), h = Math.max(10, Math.round(r.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    if (this.glCanvas && (this.glCanvas.width !== w || this.glCanvas.height !== h)) { this.glCanvas.width = w; this.glCanvas.height = h; }
    this.dpr = dpr;
    if (this.W) this.draw(); else this.invalidate();
  }

  invalidate() {
    this.dirty = true;
    if (!this.pending) { this.pending = true; requestAnimationFrame(() => { this.pending = false; this.draw(); }); }
  }

  /** px per radian of longitude in the flat projection. */
  get scale() { return (this.canvas.width / TAU) * this.view.zoom; }

  /** px per radian of latitude: equirectangular from orbit, true to scale about the view's latitude when zoomed in. */
  get scaleY() {
    const near = smoothstep(Math.log(6), Math.log(60), Math.log(this.view.zoom));
    return this.scale / (1 + (Math.max(0.08, Math.cos(this.view.lat)) - 1) * near);
  }

  /** The radius of the globe, canvas pixels. */
  get radius() { return (Math.min(this.canvas.width, this.canvas.height) / 2) * 0.92 * this.view.zoom; }

  /** Metres per canvas pixel at the centre of the view. */
  get mpp() {
    const Rm = this.W.grid.R * 1000;
    return this.projection === 'flat' ? Rm / this.scaleY : Rm / this.radius;
  }

  /** The current view as plain data (kernel/projection.js). */
  get spec() {
    const { width, height } = this.canvas, { lat, lon } = this.view;
    return this.projection === 'flat' ? { kind: 'flat', width, height, lat, lon, kx: this.scale, ky: this.scaleY } : { kind: 'globe', width, height, lat, lon, radius: this.radius };
  }

  /** The current view as the surface renderer wants it. */
  proj() {
    return {
      view: this.spec, width: this.canvas.width, height: this.canvas.height, mpp: this.mpp, centre: llToVec(this.view.lat, this.view.lon),
      project: (v) => this.project(Math.asin(clamp(v[1], -1, 1)), Math.atan2(v[2], v[0])),
      ...(this.projection === 'flat' ? { kx: this.scale, ky: this.scaleY } : {}),
    };
  }

  /* ---------- projections ---------- */

  /** Screen pixel → [lat, lon] or null off the map (canvas pixels). */
  unproject(px, py) { return latLonOf(this.spec, px, py); }

  /** [lat, lon] → [px, py, visible]. */
  project(lat, lon) {
    const { width: w, height: h } = this.canvas, v = this.view;
    if (this.projection === 'flat') {
      let dl = wrapLon(lon - v.lon);
      return [w / 2 + dl * this.scale, h / 2 - (lat - v.lat) * this.scaleY, true];
    }
    const r = this.radius, dl = lon - v.lon, cp = Math.cos(lat), sp = Math.sin(lat), c0 = Math.cos(v.lat), s0 = Math.sin(v.lat);
    const x = cp * Math.sin(dl), y = c0 * sp - s0 * cp * Math.cos(dl), z = s0 * sp + c0 * cp * Math.cos(dl);
    return [w / 2 + x * r, h / 2 - y * r, z > 0];
  }

  pick(clientX, clientY) {
    if (!this.W) return null;
    const rect = this.canvas.getBoundingClientRect(), sx = this.canvas.width / rect.width;
    const ll = this.unproject((clientX - rect.left) * sx, (clientY - rect.top) * sx);
    if (!ll) return null;
    const v = llToVec(ll[0], ll[1]), level = hexLevelFor(this.W, this.proj(), 34 * (this.dpr ?? 1));
    return { cell: surfaceOf(this.W).cellOf(v), lat: ll[0], lon: ll[1], hex: addressOf(level, v[0], v[1], v[2]) };
  }

  /* ---------- drawing ---------- */

  draw() {
    this.dirty = false;
    const { canvas, ctx } = this;
    if (!canvas.width) { this.resize(); return; }
    if (this.gl) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!this.W) { this.gl.clear(); return; }
      try { this.#glDraw(); this.#drawOverlays(); return; } catch (e) { // a context lost or a driver fault: carry on with the CPU renderer
        console.warn('worldmaker: WebGL failed, falling back to the CPU renderer', e);
        this.glCanvas?.remove(); this.gl = null; this.renderer = 'cpu';
      }
    }
    ctx.fillStyle = getComputedStyle(canvas).getPropertyValue('--map-bg') || '#090d12';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!this.W) return;
    const q = this.moving ? 2 : 1;
    this.#renderImage(q);
    this.#drawOverlays();
  }

  /** The ground on the GPU: upload the layer's colours when they change, then one full-screen pass. */
  #glDraw() {
    const { canvas, W } = this, g = W.grid, P = W.params, v = this.view, flat = this.projection === 'flat';
    const layer = layerById(this.layerId), key = `${layer.id}:${layer.monthly ? this.month : -1}`;
    if (this.glKey !== key) { this.gl.setColors(g, layerColors(W, layer, this.month)); this.glKey = key; }
    const w = canvas.width, h = canvas.height, s = this.scale, r = this.radius;
    const pxPerCell = (flat ? s : r) * g.step;
    this.gl.draw({
      width: w, height: h, lon: v.lon, lat: v.lat, scale: s, scaleY: this.scaleY, globeR: r, globe: !flat,
      detailAmp: clamp(pxPerCell / 6, 0, 1) * 520 * (P.radius / 6371) ** 0.5, exag: clamp(0.35 + 0.1 * Math.log2(Math.max(1, pxPerCell)), 0.2, 1.1),
      shade: layer.shade ?? 0.7, pxPerCell, smooth: layer.smooth, oceanDim: (layer.ocean ?? 'layer') !== 'layer', kind: layer.id === 'satellite' ? 1 : layer.id === 'elevation' ? 2 : 0, wet: P.hasOceans,
    });
    this.#atmosphere();
  }

  /** The air seen edge-on round a globe that has any. */
  #atmosphere() {
    if (this.projection === 'flat' || this.W.params.pressure < 0.05) return;
    const { ctx } = this, w = this.canvas.width, h = this.canvas.height, r = this.radius;
    const grad = ctx.createRadialGradient(w / 2, h / 2, r * 0.96, w / 2, h / 2, r * 1.05);
    grad.addColorStop(0, 'rgba(120,170,255,0.28)'); grad.addColorStop(1, 'rgba(120,170,255,0)');
    ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(w / 2, h / 2, r * 1.05, 0, TAU); ctx.fill();
  }

  #renderImage(q) {
    const { canvas, W } = this, g = W.grid, P = W.params;
    const w = Math.ceil(canvas.width / q), h = Math.ceil(canvas.height / q);
    if (this.buf.width !== w || this.buf.height !== h) { this.buf.width = w; this.buf.height = h; this.img = this.bctx.createImageData(w, h); }
    const img = this.img ?? (this.img = this.bctx.createImageData(w, h)), data = img.data;
    const layer = layerById(this.layerId), colors = layerColors(W, layer, this.month);
    const smooth = layer.smooth, shadeK = layer.shade ?? 0.7, oceanMode = layer.ocean ?? 'layer';
    const elev = W.elev, wet = P.hasOceans, st = { c: [0, 0, 0], w: [0, 0, 0] };
    const v = this.view, flat = this.projection === 'flat';
    const s = flat ? this.scale / q : 0, sy = flat ? this.scaleY / q : 0, r = flat ? 0 : this.radius / q, sp0 = Math.sin(v.lat), cp0 = Math.cos(v.lat);
    // relief detail frequency follows the zoom so features stay sharp
    const pxPerCell = flat ? s * g.step : r * g.step;
    const detailAmp = clamp(pxPerCell / 6, 0, 1) * 520 * (P.radius / 6371) ** 0.5, freq0 = 1 / g.step;
    const lightX = -0.6, lightY = -0.6; // light from the north-west
    const exaggeration = clamp(0.35 + 0.1 * Math.log2(Math.max(1, pxPerCell)), 0.2, 1.1);
    const space = [8, 11, 16];
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        let lat, lon;
        const o = (py * w + px) * 4;
        if (flat) {
          lat = v.lat - (py - h / 2) / sy;
          if (lat > HALF_PI || lat < -HALF_PI) { data[o] = space[0]; data[o + 1] = space[1]; data[o + 2] = space[2]; data[o + 3] = 255; continue; }
          lon = v.lon + (px - w / 2) / s;
        } else {
          const x = (px - w / 2) / r, y = -(py - h / 2) / r, d = x * x + y * y;
          if (d > 1) { data[o] = space[0]; data[o + 1] = space[1]; data[o + 2] = space[2]; data[o + 3] = 255; continue; }
          const z = Math.sqrt(1 - d);
          lat = Math.asin(clamp(z * sp0 + y * cp0, -1, 1)); lon = v.lon + Math.atan2(x, z * cp0 - y * sp0);
        }
        const cl = Math.cos(lat), vx = cl * Math.cos(lon), vy = Math.sin(lat), vz = cl * Math.sin(lon);
        g.stencil(vx, vy, vz, st);
        const c0 = st.c[0], c1 = st.c[1], c2 = st.c[2], w0 = st.w[0], w1 = st.w[1], w2 = st.w[2];
        let e = elev[c0] * w0 + elev[c1] * w1 + elev[c2] * w2;
        // slopes from the heights half a hex to the east and south
        const d = g.step * 0.6, ex = -Math.sin(lon) * d, ez = Math.cos(lon) * d;
        const at = (x, y, z) => { g.stencil(x, y, z, st); return elev[st.c[0]] * st.w[0] + elev[st.c[1]] * st.w[1] + elev[st.c[2]] * st.w[2]; };
        let gx = (at(vx + ex, vy, vz + ez) - e) / 0.6, gy = (at(vx + Math.sin(lat) * Math.cos(lon) * d, vy - cl * d, vz + Math.sin(lat) * Math.sin(lon) * d) - e) / 0.6;
        if (detailAmp > 1) {
          const nx = lon * freq0 * 6, ny = lat * freq0 * 6;
          const n0 = valueNoise(nx, ny, 3) + 0.5 * valueNoise(nx * 2.1, ny * 2.1, 7) - 0.75;
          e += n0 * detailAmp * (e > 0 ? 0.6 + clamp(e / 1500, 0, 1.4) * 0.8 : 0.35);
        }
        const isSea = wet && e < 0;
        const blend = (k) => colors[c0 * 4 + k] * w0 + colors[c1 * 4 + k] * w1 + colors[c2 * 4 + k] * w2;
        let rr, gg, bb;
        if (isSea && oceanMode !== 'layer') {
          const c = oceanColor(e); rr = c[0] * 0.55; gg = c[1] * 0.55; bb = c[2] * 0.55;
        } else if (isSea && oceanMode === 'layer' && (layer.id === 'satellite' || layer.id === 'elevation')) {
          if (layer.id === 'elevation') { const c = oceanColor(e); rr = c[0]; gg = c[1]; bb = c[2]; }
          else { const cc = [blend(0), blend(1), blend(2)]; const dep = oceanColor(e); rr = cc[0] * 0.55 + dep[0] * 0.45; gg = cc[1] * 0.55 + dep[1] * 0.45; bb = cc[2] * 0.55 + dep[2] * 0.45; }
        } else {
          let cc;
          if (smooth) cc = [blend(0), blend(1), blend(2)];
          else {
            // a warped nearest-hex lookup gives categorical boundaries natural edges
            let ox = 0, oz = 0;
            if (pxPerCell > 3) {
              ox = (valueNoise(lon * freq0 * 1.25, lat * freq0 * 1.25, 5) - 0.5) * 0.85 * g.step;
              oz = (valueNoise(lon * freq0 * 1.25 + 9, lat * freq0 * 1.25, 9) - 0.5) * 0.85 * g.step;
            }
            const ci = g.cellAt(vx + ox, vy, vz + oz);
            cc = [colors[ci * 4], colors[ci * 4 + 1], colors[ci * 4 + 2]];
          }
          rr = cc[0]; gg = cc[1]; bb = cc[2];
        }
        // hillshade
        if (!isSea || oceanMode === 'layer') {
          const slope = exaggeration * 0.00022;
          const sh = clamp(1 + (gx * lightX + gy * lightY) * slope * (isSea ? 0.3 : 1) * shadeK * 2.2, 0.55, 1.35);
          rr *= sh; gg *= sh; bb *= sh;
        }
        // globe limb shading
        if (!flat) { const x = (px - w / 2) / r, y = -(py - h / 2) / r, z = Math.sqrt(Math.max(0, 1 - x * x - y * y)), lit = 0.55 + 0.45 * clamp(z * 1.1, 0, 1); rr *= lit; gg *= lit; bb *= lit; }
        data[o] = rr; data[o + 1] = gg; data[o + 2] = bb; data[o + 3] = 255;
      }
    }
    this.bctx.putImageData(img, 0, 0);
    this.ctx.imageSmoothingEnabled = q > 1;
    this.ctx.drawImage(this.buf, 0, 0, this.canvas.width, this.canvas.height);
    this.#atmosphere();
  }

  /* ---------- overlays ---------- */

  #drawOverlays() {
    const { ctx, W, prep } = this, on = this.overlays;
    if (!W || !prep) return;
    const dpr = this.dpr ?? 1, z = this.view.zoom, flat = this.projection === 'flat';
    const pxPerCell = (flat ? this.scale : this.radius) * W.grid.step;
    const proj = this.proj();
    this.#placeTowns(proj);
    // closer than a simulation hex, the ground comes from the continuous surface
    // it fades in over a range of zoom rather than switching on
    const fade = DETAIL_LAYERS.has(this.layerId) ? smoothstep(14, 24, pxPerCell) : 0, detail = fade > 0;
    if (detail) {
      if (!this.moving) this.ground.request([this.layerId, this.month, this.projection, proj.width, proj.height, this.view.lat, this.view.lon, this.view.zoom].join(), W, proj, this.layerId, this.month, this.townStyle.year);
      this.ground.draw(ctx, proj, this.layerId, this.month, fade);
    } else this.ground.cancel();
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const P = (lat, lon) => this.project(lat, lon);
    const seg = (arr, i) => { const a = P(arr[i], arr[i + 1]), b = P(arr[i + 2], arr[i + 3]); return a[2] && b[2] && (!flat || Math.abs(a[0] - b[0]) < this.canvas.width / 2) ? [a, b] : null; };
    const inView = (x, y) => x > -40 && y > -40 && x < this.canvas.width + 40 && y < this.canvas.height + 40;
    if (on.has('graticule')) {
      ctx.strokeStyle = 'rgba(255,255,255,0.13)'; ctx.lineWidth = dpr * 0.7; ctx.beginPath();
      for (let lat = -80; lat <= 80; lat += 10) { let first = true; for (let lon = -180; lon <= 180; lon += 4) { const p = P(lat * DEG, lon * DEG); if (!p[2] || (flat && !first && Math.abs(p[0] - this.lastGx) > this.canvas.width / 3)) { first = true; continue; } first ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]); first = false; this.lastGx = p[0]; } }
      for (let lon = -180; lon < 180; lon += 15) { let first = true; for (let lat = -88; lat <= 88; lat += 4) { const p = P(lat * DEG, lon * DEG); if (!p[2]) { first = true; continue; } first ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]); first = false; } }
      ctx.stroke();
    }
    if (on.has('hexes')) drawHexGrid(ctx, W, proj, dpr);
    if (on.has('borders') && prep.borders.length) {
      ctx.strokeStyle = 'rgba(255,245,220,0.85)'; ctx.lineWidth = dpr * clamp(pxPerCell * 0.06, 0.8, 2.4); ctx.beginPath();
      for (let i = 0; i < prep.borders.length; i += 4) { const s = seg(prep.borders, i); if (s && inView(s[0][0], s[0][1])) { ctx.moveTo(s[0][0], s[0][1]); ctx.lineTo(s[1][0], s[1][1]); } }
      ctx.stroke();
    }
    if (on.has('rivers')) drawLines(ctx, W, proj, 'river', dpr);
    if (detail) this.objects.draw(ctx, W, proj, !this.moving);
    if (on.has('roads')) drawLines(ctx, W, proj, 'road', dpr, this.townStyle.year);
    if (on.has('sea')) { ctx.setLineDash([6 * dpr, 5 * dpr]); ctx.strokeStyle = 'rgba(140,210,255,0.8)'; ctx.lineWidth = dpr * 1.2; ctx.beginPath(); for (const path of prep.sea) { if (path.built > this.townStyle.year) continue; let first = true, px0 = 0; for (let i = 0; i < path.length; i += 2) { const p = P(path[i], path[i + 1]); if (!p[2] || (flat && !first && Math.abs(p[0] - px0) > this.canvas.width / 2)) { first = true; continue; } first ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]); first = false; px0 = p[0]; } } ctx.stroke(); ctx.setLineDash([]); }
    if (on.has('air')) { ctx.setLineDash([2 * dpr, 6 * dpr]); ctx.strokeStyle = 'rgba(255,230,140,0.7)'; ctx.lineWidth = dpr; ctx.beginPath(); for (let i = 0; i < prep.air.length; i += 4) { const s = seg(prep.air, i); if (s && inView(s[0][0], s[0][1])) { ctx.moveTo(s[0][0], s[0][1]); ctx.lineTo(s[1][0], s[1][1]); } } ctx.stroke(); ctx.setLineDash([]); }
    if (on.has('wind')) {
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = dpr; ctx.beginPath();
      for (let i = 0; i < prep.wind.length; i += 4) {
        const lat = prep.wind[i], lon = prep.wind[i + 1], u = prep.wind[i + 2], vv = prep.wind[i + 3], p = P(lat, lon);
        if (!p[2] || !inView(p[0], p[1])) continue;
        const len = 14 * dpr * Math.min(1.4, Math.hypot(u, vv) * 2), a = Math.atan2(-vv, u), x1 = p[0] + Math.cos(a) * len, y1 = p[1] + Math.sin(a) * len;
        ctx.moveTo(p[0], p[1]); ctx.lineTo(x1, y1); ctx.lineTo(x1 - Math.cos(a - 0.5) * 4 * dpr, y1 - Math.sin(a - 0.5) * 4 * dpr); ctx.moveTo(x1, y1); ctx.lineTo(x1 - Math.cos(a + 0.5) * 4 * dpr, y1 - Math.sin(a + 0.5) * 4 * dpr);
      }
      ctx.stroke();
    }
    const dot = (lat, lon, r, fill, stroke, shape = 'c') => {
      const p = P(lat, lon); if (!p[2] || !inView(p[0], p[1])) return null;
      ctx.fillStyle = fill; ctx.strokeStyle = stroke; ctx.lineWidth = dpr * 1.2; ctx.beginPath();
      if (shape === 'c') ctx.arc(p[0], p[1], r, 0, TAU); else if (shape === 'd') { ctx.moveTo(p[0], p[1] - r); ctx.lineTo(p[0] + r, p[1]); ctx.lineTo(p[0], p[1] + r); ctx.lineTo(p[0] - r, p[1]); ctx.closePath(); } else { ctx.rect(p[0] - r, p[1] - r, r * 2, r * 2); }
      ctx.fill(); ctx.stroke(); return p;
    };
    if (on.has('deposits')) for (const d of prep.deposits) dot(d.lat, d.lon, 3.2 * dpr, d.color, 'rgba(0,0,0,.7)', 'd');
    if (on.has('ruins')) for (const d of prep.ruins) dot(d.lat, d.lon, 3.4 * dpr, 'rgba(210,190,160,0.95)', 'rgba(60,40,20,.9)', 's');
    if (on.has('sites')) for (const d of prep.sites) dot(d.lat, d.lon, 4 * dpr, d.color, '#fff', 'd');
    if (on.has('ports')) for (const d of prep.ports) dot(d.lat, d.lon, 3.2 * dpr, '#6ec6ff', '#0b2447', 's');
    this.#drawTowns(ctx, proj);
    if (on.has('cities')) {
      ctx.font = `${Math.round(11 * dpr)}px ${getComputedStyle(this.canvas).fontFamily || 'sans-serif'}`; ctx.textBaseline = 'middle';
      this.hitCities = [];
      const maxRank = 14 + 10 * z ** 1.5;
      const year = this.townStyle.year;
      for (const c of prep.cities) {
        const sel = this.selection === c.id;
        if (c.founded > year || (c.rank > maxRank && !sel)) continue;
        const r = (1.8 + 1.15 * Math.log10(popIn(c, year) + 10)) * dpr * clamp(0.75 + pxPerCell / 40, 0.8, 1.8);
        // a town drawn street by street needs no dot, only its name above it
        const open = this.drawnTowns.find((t) => t.placed.town.id === c.id);
        if (open) {
          const at = P(c.lat, c.lon), lift = Math.min(open.placed.plan.R * open.k, this.canvas.height * 0.45);
          if (at[2] && on.has('labels')) { ctx.fillStyle = 'rgba(0,0,0,.8)'; ctx.fillText(c.name, at[0] + 1, at[1] - lift + 1); ctx.fillStyle = '#fff'; ctx.fillText(c.name, at[0], at[1] - lift); }
          continue;
        }
        const p = dot(c.lat, c.lon, Math.min(r, 14 * dpr), c.capital ? '#ffd24a' : '#ffffff', sel ? '#ff5a5a' : 'rgba(0,0,0,.85)', c.capital ? 'd' : 'c');
        if (!p) continue;
        this.hitCities.push({ x: p[0], y: p[1], r: Math.max(8 * dpr, r), id: c.id });
        if (on.has('labels') && (z > 1.8 || c.rank < 8 + z * 6 || sel)) { ctx.fillStyle = 'rgba(0,0,0,.8)'; ctx.fillText(c.name, p[0] + r + 5 * dpr + 1, p[1] + 1); ctx.fillStyle = '#fff'; ctx.fillText(c.name, p[0] + r + 5 * dpr, p[1]); }
      }
    }
    if (on.has('labels')) {
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const f of prep.labels) {
        if (f.tier > z * 1.1 + 0.6) continue;
        const p = P(f.lat, f.lon); if (!p[2] || !inView(p[0], p[1])) continue;
        ctx.font = `${f.italic ? 'italic ' : ''}${Math.round(f.size * dpr * clamp(0.75 + z * 0.12, 0.8, 1.4))}px ${getComputedStyle(this.canvas).fontFamily || 'serif'}`;
        ctx.strokeStyle = 'rgba(0,0,0,.65)'; ctx.lineWidth = 3 * dpr; ctx.strokeText(f.name, p[0], p[1]);
        ctx.fillStyle = f.color; ctx.fillText(f.name, p[0], p[1]);
      }
      ctx.textAlign = 'start';
    }
    if (this.focus) { const p = P(this.focus.lat, this.focus.lon); if (p[2]) { ctx.strokeStyle = '#ff5a5a'; ctx.lineWidth = dpr * 2; ctx.beginPath(); ctx.arc(p[0], p[1], 9 * dpr, 0, TAU); ctx.moveTo(p[0] - 14 * dpr, p[1]); ctx.lineTo(p[0] - 5 * dpr, p[1]); ctx.moveTo(p[0] + 14 * dpr, p[1]); ctx.lineTo(p[0] + 5 * dpr, p[1]); ctx.moveTo(p[0], p[1] - 14 * dpr); ctx.lineTo(p[0], p[1] - 5 * dpr); ctx.moveTo(p[0], p[1] + 14 * dpr); ctx.lineTo(p[0], p[1] + 5 * dpr); ctx.stroke(); } }
    if (this.hex) { ctx.strokeStyle = '#ffd24a'; ctx.lineWidth = dpr * 2; ctx.beginPath(); hexPath(ctx, proj, this.hex); ctx.stroke(); }
    drawScaleBar(ctx, proj, dpr);
    if (this.route) { ctx.strokeStyle = '#ff8a3c'; ctx.lineWidth = dpr * 2.4; ctx.beginPath(); let first = true, px = 0; for (const v of this.route) { const p = proj.project(v); if (!p[2] || (!first && flat && Math.abs(p[0] - px) > this.canvas.width / 2)) { first = true; continue; } first ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]); first = false; px = p[0]; } ctx.stroke(); }
    ctx.restore();
  }

  /**
   * Put on the surface every town big enough on screen to be seen as more than a dot, asking for its plan if need be (new
   * plans wait for a still view). Placed towns are part of the ground from then on.
   */
  #placeTowns(proj) {
    const get = this.hooks.getTown, W = this.W;
    this.placed = [];
    if (!get) return;
    const surface = surfaceOf(W), dpr = this.dpr ?? 1, tl = Math.floor(+(W.techNow ?? W.params.tech) || 0);
    for (const c of this.prep.cities) {
      const town = W.cities[c.id];
      if (town.founded > this.townStyle.year) continue;
      const radius = Math.max(70, Math.sqrt((c.pop * 1.12) / builtDensity(tl, c.pop) / Math.PI)), px = radius / proj.mpp;
      if (px * 2 < 60 * dpr) continue;
      const [x, y, visible] = this.project(c.lat, c.lon), margin = px * 3 + 100;
      if (!visible || x < -margin || y < -margin || x > this.canvas.width + margin || y > this.canvas.height + margin) continue;
      const entry = get(c.id, !this.moving);
      if (!entry) continue;
      const placed = placeTown(surface, town, entry.plan, entry.S);
      if (placed) { placed.ctx = entry.ctx; this.placed.push(placed); }
    }
  }

  /**
   * The placed towns' streets, buildings, walls and names, through the same projection as the ground. A town covers so
   * little of the planet that the projection is a plain linear map across what of it is in view; it is taken at the
   * middle of the view, so it is exact where the eye is.
   */
  #drawTowns(ctx, proj) {
    this.drawnTowns = [];
    const dpr = this.dpr ?? 1, style = this.townStyle;
    for (const placed of this.placed) {
      const plan = placed.plan, near = placed.toPlan(proj.centre) ?? [plan.core.x, plan.core.y];
      const ax = clamp(near[0], 0, plan.width), ay = clamp(near[1], 0, plan.height), step = 100;
      const o = proj.project(placed.toVec(ax, ay)), ex = proj.project(placed.toVec(ax + step, ay)), ey = proj.project(placed.toVec(ax, ay + step));
      if (!o[2]) continue;
      const a = (ex[0] - o[0]) / step, b = (ex[1] - o[1]) / step, c = (ey[0] - o[0]) / step, d = (ey[1] - o[1]) / step, k = Math.sqrt(Math.abs(a * d - b * c));
      if (k * plan.R * 2 < 90 * dpr) continue; // from here the ground's own pixels show the town
      const selected = style.selected?.town === placed.town.id && !style.selected.quarter ? style.selected.hit : null;
      ctx.save();
      ctx.setTransform(a, b, c, d, o[0] - a * ax - c * ay, o[1] - b * ax - d * ay);
      paintPlan(ctx, plan, placed.S, { k, dpr, fill: style.fill, layers: style.layers, year: style.year, selected });
      if (plan.cropped && placed.ctx && k * QUARTER >= 130 * dpr) this.#drawQuarters(ctx, placed, { k, a, b, c, d, e: o[0] - a * ax - c * ay, f: o[1] - b * ax - d * ay });
      ctx.restore();
      this.drawnTowns.push({ placed, k });
      if (style.layers.has('labels') && k > 0.3) {
        const font = getComputedStyle(this.canvas).fontFamily || 'sans-serif';
        paintLabels(ctx, plan, placed.S, { k, dpr, year: style.year, layers: style.layers, width: this.canvas.width, height: this.canvas.height, font, toScreen: (x, y) => proj.project(placed.toVec(x, y)) });
        ctx.font = `${Math.round(11 * dpr)}px ${font}`; ctx.textBaseline = 'middle';
      }
    }
    this.hooks.onTowns?.(this.drawnTowns);
  }

  /**
   * The quarters of a great city that are in view, in the town's own transform. Those not yet planned are planned one at
   * a time once the view rests, nearest the middle of the view first, each drawn as soon as it is made.
   */
  #drawQuarters(ctx, placed, { k, a, b, c, d, e, f }) {
    const plan = placed.plan, style = this.townStyle, det = a * d - b * c, W = this.canvas.width, H = this.canvas.height;
    if (!det) return;
    const corners = [[0, 0], [W, 0], [0, H], [W, H]].map(([x, y]) => [(d * (x - e) - c * (y - f)) / det, (a * (y - f) - b * (x - e)) / det]);
    const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]);
    const list = quartersIn(plan, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
    if (list.length > 48) return; // so far out that the ground's own colour says it
    let next = null;
    for (const [i, j] of list) {
      const quarter = madeQuarter(plan, i, j);
      if (!quarter) { next ??= [i, j]; continue; }
      const chosen = style.selected?.town === placed.town.id && style.selected.quarter === `${i},${j}` ? style.selected.hit : null;
      ctx.save();
      ctx.translate(...quarter.offset);
      paintPlan(ctx, quarter.plan, quarter.S, { k, dpr: this.dpr ?? 1, fill: style.fill, layers: style.layers, year: style.year, selected: chosen });
      ctx.restore();
    }
    if (!next || this.moving || this.quarterTimer) return;
    this.quarterTimer = setTimeout(() => {
      this.quarterTimer = 0;
      planQuarter(placed.S, placed.ctx, plan, ...next);
      this.invalidate();
    }, 0);
  }

  /** What part of a drawn town is under a screen point: its building, street, block, gate or place. */
  townHit(clientX, clientY) {
    if (!this.drawnTowns.length) return null;
    const rect = this.canvas.getBoundingClientRect(), s = this.canvas.width / rect.width, v = unprojector(this.spec)((clientX - rect.left) * s, (clientY - rect.top) * s);
    if (!v) return null;
    for (const { placed, k } of this.drawnTowns) {
      const q = placed.toPlan(v);
      if (!q) continue;
      const hit = hitPlan(placed.plan, q[0], q[1], k, this.townStyle.year);
      if (hit && hit.type !== 'ground') return { placed, hit };
      // past the centre, the quarters made so far answer the same way
      for (const quarter of placed.plan.quarters?.values() ?? []) {
        const x = q[0] - quarter.offset[0], y = q[1] - quarter.offset[1];
        if (x < 0 || y < 0 || x > quarter.plan.width || y > quarter.plan.height) continue;
        const part = hitPlan(quarter.plan, x, y, k, this.townStyle.year);
        if (part && part.type !== 'ground') return { placed, hit: part, quarter };
      }
      if (hit && placed.at(q[0], q[1], this.townStyle.year)) return { placed, hit };
    }
    return null;
  }

  /* ---------- interaction ---------- */

  #bind() {
    const c = this.canvas;
    let drag = null;
    const settle = () => { clearTimeout(this.idleTimer); this.idleTimer = setTimeout(() => { this.moving = false; this.invalidate(); }, 140); };
    c.addEventListener('pointerdown', (e) => {
      if (!this.W) return;
      c.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, lat: this.view.lat, lon: this.view.lon, moved: false };
      c.classList.add('grabbing');
    });
    c.addEventListener('pointermove', (e) => {
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.hypot(dx, dy) > 3) drag.moved = true;
        if (drag.moved) {
          const k = this.canvas.width / c.getBoundingClientRect().width;
          if (this.projection === 'flat') { this.view.lon = wrapLon(drag.lon - (dx * k) / this.scale); this.view.lat = clamp(drag.lat + (dy * k) / this.scaleY, -HALF_PI, HALF_PI); }
          else { const rad = this.radius; this.view.lon = wrapLon(drag.lon - (dx * k) / rad / Math.max(0.2, Math.cos(this.view.lat))); this.view.lat = clamp(drag.lat + (dy * k) / rad, -HALF_PI * 0.98, HALF_PI * 0.98); }
          this.moving = true; this.invalidate(); settle(); this.hooks.onView?.(this.view);
        }
      } else this.hooks.onHover?.(this.pick(e.clientX, e.clientY), e, this.townHit(e.clientX, e.clientY));
    });
    c.addEventListener('pointerup', (e) => {
      c.classList.remove('grabbing');
      if (drag && !drag.moved) this.hooks.onClick?.(this.pick(e.clientX, e.clientY), e, this.#hitCity(e), this.townHit(e.clientX, e.clientY));
      drag = null;
    });
    c.addEventListener('pointerleave', () => this.hooks.onHover?.(null));
    c.addEventListener('wheel', (e) => {
      if (!this.W) return;
      e.preventDefault();
      const before = this.pick(e.clientX, e.clientY);
      const z0 = this.view.zoom, z1 = clamp(z0 * Math.exp(-e.deltaY * 0.0016), this.projection === 'flat' ? 0.6 : 0.7, this.maxZoom);
      this.view.zoom = z1;
      if (this.projection === 'flat' && before) { // keep the point under the cursor still
        const after = this.pick(e.clientX, e.clientY);
        if (after) { this.view.lon = wrapLon(this.view.lon + before.lon - after.lon); this.view.lat = clamp(this.view.lat + before.lat - after.lat, -HALF_PI, HALF_PI); }
      }
      this.moving = true; this.invalidate(); settle(); this.hooks.onView?.(this.view);
    }, { passive: false });
    c.addEventListener('dblclick', (e) => { const p = this.pick(e.clientX, e.clientY); if (p) { this.view.lat = p.lat; this.view.lon = p.lon; this.view.zoom *= 2; this.invalidate(); this.hooks.onView?.(this.view); } });
  }

  #hitCity(e) {
    if (!this.hitCities) return null;
    const rect = this.canvas.getBoundingClientRect(), k = this.canvas.width / rect.width, x = (e.clientX - rect.left) * k, y = (e.clientY - rect.top) * k;
    let best = null, bd = Infinity;
    for (const c of this.hitCities) { const d = Math.hypot(c.x - x, c.y - y); if (d < c.r + 4 && d < bd) { bd = d; best = c.id; } }
    return best;
  }
}

/* ---------- helpers ---------- */

/** A town's people in a year: its share, then, of the people it has now. */
function popIn(c, year) {
  const curve = c.curve;
  if (!Number.isFinite(year) || curve.length < 2) return c.pop;
  const now = curve.at(-1)[1] || 1;
  let before = curve[0];
  for (const point of curve) {
    if (point[0] >= year) {
      const t = point[0] === before[0] ? 1 : clamp((year - before[0]) / (point[0] - before[0]), 0, 1);
      return (c.pop * (before[1] + (point[1] - before[1]) * t)) / now;
    }
    before = point;
  }
  return c.pop;
}

/** Precompute the vector overlays of a world as flat arrays of latitude/longitude. */
function prepare(W) {
  const g = W.grid, P = W.params, N = g.N, surface = surfaceOf(W);
  const out = { borders: [], sea: [], air: [], wind: [], cities: [], deposits: [], ruins: [], sites: [], ports: [], labels: [] };
  // what the simulation records of a cell is marked where that cell's ground lies
  const marked = (c, more) => { const [lat, lon] = surface.cellLatLon(c); return { lat, lon, ...more }; };
  if (W.owner) {
    // a border is the shared edge of two hexes with different owners
    const corner = (c, a, b) => {
      return vecToLl(...surface.warp.from(norm3([g.x[c] + g.x[a] + g.x[b], g.y[c] + g.y[a] + g.y[b], g.z[c] + g.z[a] + g.z[b]])));
    };
    for (let c = 0; c < N; c++) {
      const o = W.owner[c];
      if (o < 0) continue;
      const ring = g.neighbours(c), m = ring.length;
      for (let k = 0; k < m; k++) {
        const j = ring[k], other = W.owner[j];
        if (other === o || (other >= 0 && j < c) || (other < 0 && P.hasOceans && W.elev[j] <= 0)) continue;
        out.borders.push(...corner(c, ring[(k + m - 1) % m], j), ...corner(c, j, ring[(k + 1) % m]));
      }
    }
  }
  out.borders = Float32Array.from(out.borders);
  const pathLL = (cells) => cells.flatMap((c) => surface.cellLatLon(c));
  const T = W.transport;
  if (T) {
        for (const l of T.seaLanes) out.sea.push(Object.assign(pathLL(l.path), { built: l.built ?? 0 }));
    for (const a of T.air) { const ca = W.cities[a.a], cb = W.cities[a.b]; if (ca && cb) out.air.push(...townPosition(W, ca), ...townPosition(W, cb)); }
    out.air = Float32Array.from(out.air);
    for (const p of T.ports) { const c = W.cities[p.city]; if (c) { const [lat, lon] = townPosition(W, c); out.ports.push({ lat, lon }); } }
  } else out.air = new Float32Array(0);
  // wind arrows on a sparse lattice
  const coarse = new HexSphereGrid(3, g.R); // one arrow per hex of level 3
  for (let i = 0; i < coarse.N; i++) { const c = surface.cellOf([coarse.x[i], coarse.y[i], coarse.z[i]]); out.wind.push(coarse.lat[i], coarse.lon[i], W.windU[c], W.windV[c]); }
  out.wind = Float32Array.from(out.wind);
  (W.aliveCities ?? []).forEach((c, rank) => out.cities.push({ id: c.id, name: c.name, lat: townPosition(W, c)[0], lon: townPosition(W, c)[1], pop: c.pop, rank, capital: c.roles.includes('capital'), founded: c.founded, curve: c.curve ?? [] }));
  const depColor = { iron: '#b04a3c', copper: '#d9843c', tin: '#9aa7b3', nickel: '#8fd0c0', gold: '#ffd24a', gems: '#d36bd6', diamond: '#bfefff', coal: '#222', oil: '#111', bauxite: '#c0654a', uranium: '#7be25d', salt: '#fff', lithium: '#e6a3ff', sulfur: '#f2ee4a', rareearth: '#ff7aa8', geothermal: '#ff5a3c', ice: '#cfe8ff' };
  for (const d of W.deposits ?? []) out.deposits.push(marked(d.cell, { color: depColor[d.type] ?? '#fff' }));
  for (const r of W.ruins ?? []) out.ruins.push(marked(r.cell));
  for (const s of W.perilousSites ?? []) out.sites.push(marked(s.cell, { color: s.kind === 'danger' ? '#ff6a4a' : '#6af0c0' }));
  for (const s of W.sites ?? []) out.sites.push(marked(s.cell, { color: s.kind === 'ruin' ? '#c8a0ff' : '#ffd070' }));
  const lbl = { Continent: [15, '#fff', 0, true], Ocean: [14, '#bfe3ff', 0, true], Sea: [12, '#bfe3ff', 1, true], Island: [11, '#fff', 1.4, false], Isle: [10, '#eee', 3, false], Mountains: [11, '#f4e4cc', 1.2, true], River: [10, '#9fd4ff', 3, true], Lake: [10, '#9fd4ff', 2.4, true], 'Salt lake': [10, '#d8ecff', 2.4, true], Forest: [11, '#b9f0a8', 2.2, true], Desert: [11, '#ffe39a', 2.2, true], Plain: [11, '#dff0a0', 2.4, true], Tundra: [11, '#e0ecf2', 2.6, true], Swamp: [10, '#b5d9c4', 3, true], Plateau: [10, '#f0d8b8', 2.2, true], Rift: [10, '#f0c8a0', 2.4, true], 'Table mountain': [10, '#f4e4cc', 3, true], Spire: [10, '#f4e4cc', 3, true], Pit: [10, '#e8b8a0', 2.4, true] };
  for (const f of W.features ?? []) { const l = lbl[f.type]; if (l) out.labels.push(marked(f.cell, { name: f.name, size: l[0], color: l[1], tier: l[2], italic: l[3] })); }
  return out;
}
