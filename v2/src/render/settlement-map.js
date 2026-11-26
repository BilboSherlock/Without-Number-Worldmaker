/**
 * The settlement map: ground, fields, blocks, streets, buildings, walls and labels drawn from a town plan, in metres, with pan,
 * zoom, a timeline (only what was built by the chosen year is drawn) and hit-testing for the inspector.
 */
import { clamp, TAU, lerp } from '../kernel/math.js';
import { rgb, ramp } from './layers.js';
import { oceanColor } from './layers.js';
import { BIOMES } from '../data/earth.js';
import { tangentFrame, addressOf, formatAddress, levelForKm } from '../kernel/hexgrid.js';
import { surfaceOf } from '../surface/field.js';
import { townVector } from '../surface/siting.js';
import { drawHexGrid, hexLevelFor } from './surface-render.js';

export const FILLS = [['district', 'Districts'], ['use', 'Land use'], ['wealth', 'Wealth'], ['density', 'Density'], ['age', 'Built period'], ['neighbourhood', 'Neighbourhoods'], ['water', 'Water supply'], ['drains', 'Drainage'], ['power', 'Power grid'], ['none', 'Terrain only']];
export const USE_COLOR = { Residential: '#c9a56a', Commercial: '#e0794a', Industrial: '#8a8f99', Civic: '#6aa5d9', Religious: '#c58ae0', Military: '#d9534f', Transport: '#4fb3a0', Utility: '#98a0a8', Mixed: '#d6b47a', market: '#f2d04a', Restricted: '#a55', Informal: '#9b7a5a', Agricultural: '#8ab36a', Workshop: '#b98a5a', Warehouse: '#a58a6a', Stack: '#b5483a', Pad: '#8f969c' };
const WEALTH = ramp([[0, '#6d3a2e'], [0.5, '#c9a56a'], [1, '#4aa36d']]);
const DENS = ramp([[0, '#2a3a2e'], [0.5, '#a58a4a'], [1, '#e0604a']]);
const AGE = ramp([[0, '#4a5ac9'], [0.5, '#c9b84a'], [1, '#d94a4a']]);
const css = (el, name, fallback) => getComputedStyle(el).getPropertyValue(name).trim() || fallback;
export const districtColor = (id) => `hsl(${(id * 137.5 + 30) % 360} 50% 52%)`;

const districtRgb = (id) => {
  const h = ((id * 137.5 + 30) % 360) / 30, s = 0.5, l = 0.52, a = s * Math.min(l, 1 - l);
  const f = (n) => { const k = (n + h) % 12; return (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255; };
  return [f(0), f(8), f(4)];
};


/** Add the outline of a building's parts (rotated rectangles, ellipses for towers, tanks and pads) to the current path. */
function partsPath(ctx, b) {
  const parts = b.parts ?? [b];
  for (const p of parts) {
    const c = Math.cos(p.a), s = Math.sin(p.a);
    if (p.round) { ctx.moveTo(p.x + (p.w / 2) * c, p.y + (p.w / 2) * s); ctx.ellipse(p.x, p.y, p.w / 2, p.h / 2, p.a, 0, TAU); continue; }
    const w2 = p.w / 2, h2 = p.h / 2;
    ctx.moveTo(p.x + c * -w2 - s * -h2, p.y + s * -w2 + c * -h2); ctx.lineTo(p.x + c * w2 - s * -h2, p.y + s * w2 + c * -h2);
    ctx.lineTo(p.x + c * w2 - s * h2, p.y + s * w2 + c * h2); ctx.lineTo(p.x + c * -w2 - s * h2, p.y + s * -w2 + c * h2); ctx.closePath();
  }
}

const CONTAINERS = ['#b5483a', '#3a6ab5', '#c9a23a', '#4a8f5a', '#8a8f94', '#d0d0cc'];
const SITE_GROUND = { seaport: '#7d8186', riverport: '#7d8186', starport: '#5a6458', airport: '#55644f', rail: '#6c635a' };
const APRON = { apron: '#a1a6ab', pier: '#8d7d63', yard: '#867a6c' };

/** Colour of a building: by use, with variety for container stacks. */
function buildingColor(b, fill) {
  if (b.use === 'Stack') return CONTAINERS[Math.abs(Math.floor(b.x * 0.37 + b.y * 0.71)) % CONTAINERS.length];
  return fill === 'use' || fill === 'district' || fill === 'none' ? shade(USE_COLOR[b.use] ?? '#bbb', 0.78 - b.storeys * 0.03) : shade('#b9a98a', 0.8);
}

/**
 * The ground of the transport sites: the graded precinct, quay, aprons and piers, runways, tracks and fences, then the ships and
 * aircraft standing on them. `k` is pixels per metre so hairlines stay visible when zoomed out.
 */
function drawSites(ctx, plan, k, pass = 0) {
  for (const s of plan.sites ?? []) {
    if (pass === 1) { drawVessels(ctx, s); continue; }
    ctx.fillStyle = SITE_GROUND[s.type] ?? '#777'; ctx.beginPath(); s.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill();
    for (const a of s.aprons) { ctx.fillStyle = APRON[a.kind] ?? '#999'; ctx.beginPath(); a.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill(); }
    ctx.lineCap = 'butt';
    for (const l of s.lines) {
      ctx.beginPath(); l.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (l.kind === 'runway') { ctx.strokeStyle = '#2f3236'; ctx.lineWidth = l.width; ctx.stroke(); ctx.strokeStyle = '#e8e8e0'; ctx.lineWidth = Math.max(0.8, 1 / k); ctx.setLineDash([30, 24]); ctx.stroke(); ctx.setLineDash([]); }
      else if (l.kind === 'taxiway') { ctx.strokeStyle = '#43474c'; ctx.lineWidth = l.width; ctx.stroke(); }
      else if (l.kind === 'track') { ctx.strokeStyle = '#3a342e'; ctx.lineWidth = Math.max(l.width, 1 / k); ctx.stroke(); ctx.strokeStyle = '#b8b0a2'; ctx.lineWidth = Math.max(l.width * 0.35, 0.5 / k); ctx.stroke(); }
      else if (l.kind === 'quay') { ctx.strokeStyle = '#e4ded0'; ctx.lineWidth = Math.max(l.width, 1.2 / k); ctx.stroke(); }
      else if (l.kind === 'fence') { ctx.strokeStyle = '#1f2326'; ctx.lineWidth = Math.max(1, 1.2 / k); ctx.setLineDash([6, 4]); ctx.stroke(); ctx.setLineDash([]); }
    }
  }
}

/** Ships, aircraft and shuttles, drawn over the buildings so a shuttle sits on its pad. */
function drawVessels(ctx, s) {
  for (const sh of s.ships) {
    ctx.save(); ctx.translate(sh.x, sh.y); ctx.rotate(sh.a);
    const w = sh.w, h = sh.h;
    if (sh.kind === 'airliner') { ctx.fillStyle = '#e8eaec'; ctx.fillRect(-w / 2, -h * 0.07, w, h * 0.14); ctx.fillRect(-w * 0.1, -h / 2, w * 0.22, h); ctx.fillRect(-w / 2, -h * 0.18, w * 0.12, h * 0.36); }
    else if (sh.kind === 'shuttle') { ctx.fillStyle = '#c9ced3'; ctx.beginPath(); ctx.moveTo(w / 2, 0); ctx.lineTo(-w / 2, -h / 2.4); ctx.lineTo(-w * 0.3, 0); ctx.lineTo(-w / 2, h / 2.4); ctx.closePath(); ctx.fill(); }
    else {
      ctx.fillStyle = sh.kind === 'container ship' ? '#2f3b4a' : sh.kind === 'steamer' ? '#3a3f46' : sh.kind === 'sailing ship' ? '#6f5232' : '#7b6246';
      ctx.beginPath(); ctx.moveTo(-w / 2, -h / 2); ctx.lineTo(w / 2 - h * 0.7, -h / 2); ctx.lineTo(w / 2, 0); ctx.lineTo(w / 2 - h * 0.7, h / 2); ctx.lineTo(-w / 2, h / 2); ctx.closePath(); ctx.fill();
      if (sh.kind === 'container ship') { for (let i = 0; i < 9; i++) { ctx.fillStyle = CONTAINERS[i % CONTAINERS.length]; ctx.fillRect(-w / 2 + 4 + (i * w * 0.8) / 9, -h * 0.36, (w * 0.8) / 9 - 1, h * 0.72); } }
      else if (sh.kind === 'steamer') { ctx.fillStyle = '#c8c0b0'; ctx.fillRect(-w * 0.1, -h * 0.25, w * 0.25, h * 0.5); }
    }
    ctx.restore();
  }
}

/** Pixels per raster hex when a plan's ground or blocks are baked into an image. */
const BAKE = 2.5;
function bakeCanvas(plan) {
  const cv = document.createElement('canvas');
  cv.width = Math.round((plan.width / plan.cs) * BAKE); cv.height = Math.round((plan.height / plan.cs) * BAKE);
  return cv;
}

/** The plan's blocks as a canvas over the whole frame, cached on the plan, for drawing under any transform. */
export function blockCanvas(plan) {
  if (plan._blocks) return plan._blocks;
  const cv = bakeCanvas(plan), { grid, blockId } = plan;
  const cx = cv.getContext('2d'), img = cx.createImageData(cv.width, cv.height), colours = plan.blocks.map((b) => districtRgb(b.district));
  for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
    const at = grid.at(((x + 0.5) * plan.width) / cv.width, ((y + 0.5) * plan.height) / cv.height), id = at < 0 ? -1 : blockId[at];
    if (id < 0) continue;
    const c = colours[id], o = (y * cv.width + x) * 4;
    img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = plan.blocks[id].open ? 200 : 120;
  }
  cx.putImageData(img, 0, 0);
  plan._blocks = cv;
  return cv;
}

/** Add a raster hex's outline to the current path. */
function hexOutline(ctx, grid, c) {
  const pts = grid.corners(c);
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let k = 1; k < 6; k++) ctx.lineTo(pts[k][0], pts[k][1]);
  ctx.closePath();
}

/**
 * Draw a town plan into a context whose transform already maps plan metres to pixels (kx, ky are pixels per metre).
 * The surface map uses it so a town opens out of its dot into blocks, streets and buildings as you zoom.
 */
export function drawPlanOnSurface(ctx, plan, kx, ky, dpr) {
  ctx.imageSmoothingEnabled = false;
  if (plan.method === 'graph') {
    ctx.globalAlpha = 0.5;
    for (const b of plan.blocks) { ctx.fillStyle = b.open ? 'rgb(220,210,150)' : `rgb(${districtRgb(b.district).map(Math.round)})`; ctx.beginPath(); b.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill(); }
    ctx.globalAlpha = 1;
  } else ctx.drawImage(blockCanvas(plan), 0, 0, plan.width, plan.height);
  drawSites(ctx, plan, Math.min(kx, ky));
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const minWidth = (1.2 * dpr) / Math.min(kx, ky);
  for (const pass of [0, 1]) {
    for (const st of plan.streets) {
      ctx.strokeStyle = pass === 0 ? 'rgba(30,26,22,.8)' : st.cls === 3 ? '#e8d9b0' : '#cbbf9c';
      ctx.lineWidth = Math.max(st.width + (pass === 0 ? 2 : 0), minWidth);
      ctx.beginPath();
      st.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }
  }
  if (ky * 8 > 1.4 * dpr) {
    ctx.fillStyle = 'rgba(200,170,120,.95)';
    ctx.beginPath();
    for (const b of plan.buildings) if (!b.site) partsPath(ctx, b);
    ctx.fill();
    ctx.fillStyle = 'rgba(160,165,170,.95)';
    ctx.beginPath();
    for (const b of plan.buildings) if (b.site) partsPath(ctx, b);
    ctx.fill();
    drawSites(ctx, plan, Math.min(kx, ky), 1);
  }
  if (plan.wall) {
    ctx.strokeStyle = '#c9b48a'; ctx.lineWidth = Math.max(2, minWidth * 1.3);
    ctx.beginPath(); plan.wall.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke();
  }
}

export class SettlementMap {
  constructor(canvas, hooks = {}) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d'); this.hooks = hooks;
    this.plan = null; this.S = null; this.fill = 'district';
    this.layers = new Set(['buildings', 'streets', 'labels', 'wall', 'fields', 'places', 'lots', 'sites', 'hexes']);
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

  blockColor(b) {
    const S = this.S;
    switch (this.fill) {
      case 'use': return USE_COLOR[b.use] ?? '#999';
      case 'neighbourhood': return b.nb >= 0 ? districtColor((b.nb ?? 0) * 3 + 1) : '#777';
      case 'water': case 'power': case 'drains': return b.util?.[this.fill] ? '#4aa36d' : '#c9503c';
      case 'wealth': return `rgb(${WEALTH(b.wealth).map(Math.round)})`;
      case 'density': return `rgb(${DENS(b.density).map(Math.round)})`;
      case 'age': return `rgb(${AGE(clamp((b.built - S.founded) / Math.max(1, S.age), 0, 1)).map(Math.round)})`;
      default: return districtColor(b.district);
    }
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
    // fields
    if (L.has('fields') && p.parcels) {
      const { parcel, seeds } = p.parcels, cols = ['rgba(150,170,80,.55)', 'rgba(190,175,90,.55)', 'rgba(120,150,80,.55)', 'rgba(170,140,90,.5)'];
      for (let crop = 0; crop < cols.length; crop++) {
        ctx.fillStyle = cols[crop]; ctx.beginPath();
        for (let i = 0; i < parcel.length; i++) if (parcel[i] >= 0 && seeds[parcel[i]].crop === crop) hexOutline(ctx, p.grid, i);
        ctx.fill();
      }
    }
    // blocks
    if (this.fill !== 'none') {
      const alpha = k * p.cs > 6 ? 0.42 : 0.62;
      ctx.globalAlpha = alpha;
      const colors = new Map();
      for (const b of p.blocks) {
        const first = b.firstBuilt ?? b.built, burnt = b.scar && year >= b.scar.year && year < b.built;
        colors.set(b.id, burnt ? (b.scar.kind === 'flood' ? 'rgb(70,100,130)' : 'rgb(55,40,34)') : first <= year ? (b.open ? 'rgba(220,210,150,1)' : this.blockColor(b)) : null);
      }
      if (p.method === 'graph') {
        for (const b of p.blocks) { const col = colors.get(b.id); if (!col) continue; ctx.fillStyle = col; ctx.beginPath(); b.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill(); }
      } else for (let i = 0; i < p.blockId.length; i++) { const id = p.blockId[i]; if (id < 0) continue; const col = colors.get(id); if (!col) continue; ctx.fillStyle = col; ctx.beginPath(); hexOutline(ctx, p.grid, i); ctx.fill(); }
      if (this.waterLayer && p.method === 'graph') { ctx.globalAlpha = 1; ctx.imageSmoothingEnabled = true; ctx.drawImage(this.waterLayer, 0, 0, p.width, p.height); }
      ctx.globalAlpha = 1;
    }
    if (L.has('sites')) drawSites(ctx, p, k);
    // streets
    if (L.has('streets')) {
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const pass of [0, 1]) {
        for (const st of p.streets) {
          if (st.built > year) continue;
          ctx.strokeStyle = pass === 0 ? 'rgba(30,26,22,.85)' : st.cls === 3 ? '#e8d9b0' : st.cls === 2 ? '#d9cba5' : '#c9bd9a';
          ctx.lineWidth = Math.max((st.width + (pass === 0 ? 2.2 : 0)), 1.2 / k);
          ctx.beginPath(); st.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
          if (pass === 1 && st.stepped) { // stepped lane: bars across the way, the stairs symbol
            ctx.save(); ctx.strokeStyle = 'rgba(60,50,40,.85)'; ctx.lineWidth = Math.max(st.width * 0.9, 1 / k); ctx.setLineDash([Math.max(1.4, 1 / k), Math.max(1.4, 1 / k)]); ctx.stroke(); ctx.restore();
          }
        }
      }
      if (L.has('lots') && k * 8 > 4) {
        ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 0.5 / k * dpr;
        for (const l of p.lots ?? []) { if (l.built > year) continue; if (l.poly) { ctx.beginPath(); l.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke(); } else { ctx.save(); ctx.translate(l.x, l.y); ctx.rotate(l.a); ctx.strokeRect(-l.w / 2, -l.h / 2, l.w, l.h); ctx.restore(); } }
      }
    }
    // buildings
    if (L.has('buildings') && k * 8 > 1.1) {
      const byColor = new Map();
      for (const b of p.buildings) {
        if (b.built > year) continue;
        const col = buildingColor(b, this.fill);
        (byColor.get(col) ?? byColor.set(col, []).get(col)).push(b);
      }
      for (const [col, list] of byColor) { ctx.fillStyle = col; ctx.beginPath(); for (const b of list) partsPath(ctx, b); ctx.fill(); }
      if (k * 8 > 6) { ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = 0.4 / k * dpr; for (const list of byColor.values()) { ctx.beginPath(); for (const b of list) partsPath(ctx, b); ctx.stroke(); } }
    }
    if (L.has('sites')) drawSites(ctx, p, k, 1);
    // wall
    if (L.has('wall') && p.wall) {
      const w = p.wall;
      ctx.strokeStyle = '#4a3a2a'; ctx.lineWidth = Math.max(2.6, 2 / k); ctx.beginPath(); w.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke();
      ctx.strokeStyle = '#c9b48a'; ctx.lineWidth = Math.max(1.3, 1 / k); ctx.stroke();
      ctx.fillStyle = '#8a7048';
      for (const g of w.gates) { ctx.beginPath(); ctx.arc(g.x, g.y, Math.max(5, 4 / k), 0, TAU); ctx.fill(); }
    }
    // selection
    if (this.selected) {
      ctx.strokeStyle = '#ff5a5a'; ctx.lineWidth = Math.max(2 / k, 0.8); const s = this.selected;
      if (s.type === 'building') { const b = p.buildings[s.index]; ctx.beginPath(); partsPath(ctx, b); ctx.stroke(); }
      else if (s.type === 'block') { const b = p.blocks[s.index]; if (b.poly) { ctx.beginPath(); b.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke(); } else ctx.strokeRect(b.bbox[0], b.bbox[1], b.bbox[2] - b.bbox[0], b.bbox[3] - b.bbox[1]); }
      else if (s.type === 'street') { const st = p.streets[s.index]; ctx.beginPath(); st.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); }
    }
    ctx.restore();
    if (this.geo && L.has('hexes')) drawHexGrid(ctx, this.geo.W, this.#proj(), dpr);
    // labels in screen space
    if (L.has('labels')) this.#labels(ctx, p, S, dpr, year);
  }

  #labels(ctx, p, S, dpr, year) {
    const k = this.cam.k, font = css(this.canvas, '--font-ui', 'sans-serif');
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const text = (t, x, y, size, color = '#fff') => { ctx.font = `${Math.round(size * dpr)}px ${font}`; ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.lineWidth = 3 * dpr; ctx.strokeText(t, x, y); ctx.fillStyle = color; ctx.fillText(t, x, y); };
    if (k * p.R < this.canvas.width * 0.5 || k < 0.6) {
      // district names at the overview scale
      const seen = new Set();
      for (const sd of p.districtSeeds ?? []) { const d = S.districts[sd.district]; if (!d || seen.has(d.id)) continue; seen.add(d.id); const [x, y] = this.toScreen(sd.x, sd.y); text(d.name, x, y, 12, '#fff'); }
    }
    if (k > 1.6) for (const st of p.streets) { if (st.built > year || !st.name || (st.cls < 2 && k < 3.5)) continue; const mid = st.pts[Math.floor(st.pts.length / 2)]; const [x, y] = this.toScreen(mid[0], mid[1]); if (x < 0 || y < 0 || x > this.canvas.width || y > this.canvas.height) continue; text(st.name, x, y, 10, '#f2e8cc'); }
    if (this.layers.has('places')) for (const pl of p.places ?? []) { const [x, y] = this.toScreen(pl.x, pl.y); if (x < -50 || y < -50 || x > this.canvas.width + 50 || y > this.canvas.height + 50) continue; if (k < 1 && !pl.square) continue; ctx.fillStyle = '#ff5a5a'; ctx.beginPath(); ctx.arc(x, y - 4 * dpr, 3 * dpr, 0, TAU); ctx.fill(); text(pl.name, x, y + 8 * dpr, 10, '#ffe9a0'); }
    if (p.wall) for (const g of p.wall.gates) { if (k < 0.5) break; const [x, y] = this.toScreen(g.x, g.y); text(g.name, x, y - 12 * dpr, 10, '#e8d4a8'); }
    ctx.textAlign = 'start';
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
    const year = this.year ?? Infinity;
    for (let i = p.buildings.length - 1; i >= 0; i--) {
      const b = p.buildings[i], reach = Math.max(b.w, b.h);
      if (b.built > year || Math.abs(b.x - w.x) > reach || Math.abs(b.y - w.y) > reach) continue;
      for (const q of b.parts ?? [b]) {
        const c = Math.cos(-q.a), s = Math.sin(-q.a), dx = w.x - q.x, dy = w.y - q.y, lx = dx * c - dy * s, ly = dx * s + dy * c;
        if (q.round ? (lx / (q.w / 2)) ** 2 + (ly / (q.h / 2)) ** 2 <= 1 : Math.abs(lx) <= q.w / 2 && Math.abs(ly) <= q.h / 2) return { type: 'building', index: i, x: w.x, y: w.y };
      }
    }
    for (const g of p.wall?.gates ?? []) if (Math.hypot(g.x - w.x, g.y - w.y) < 12 / this.cam.k + 8) return { type: 'gate', gate: g, x: w.x, y: w.y };
    for (let i = 0; i < (p.places ?? []).length; i++) { const pl = p.places[i]; if (Math.hypot(pl.x - w.x, pl.y - w.y) < 10 / this.cam.k + 6) return { type: 'place', index: i, x: w.x, y: w.y }; }
    const at = p.grid.at(w.x, w.y);
    if (at >= 0) {
      const id = p.blockId[at];
      if (id >= 0 && (p.blocks[id].firstBuilt ?? p.blocks[id].built) <= year) return { type: 'block', index: id, x: w.x, y: w.y };
      let best = null, bd = (6 / this.cam.k) ** 2 + 30;
      p.streets.forEach((st, i) => { if (st.built > year) return; for (let j = 1; j < st.pts.length; j++) { const d = segDist2(w.x, w.y, st.pts[j - 1], st.pts[j]); if (d < bd && d < (st.width * 1.2 + 4) ** 2) { bd = d; best = i; } } });
      if (best !== null) return { type: 'street', index: best, x: w.x, y: w.y };
      return { type: 'ground', x: w.x, y: w.y, elev: p.elev[at], water: p.water[at], hex: p.grid.label(at) };
    }
    return null;
  }
}

function segDist2(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1, t = clamp(((px - a[0]) * dx + (py - a[1]) * dy) / l2, 0, 1);
  return (px - (a[0] + dx * t)) ** 2 + (py - (a[1] + dy * t)) ** 2;
}

function shade(hex, f) { const c = rgb(hex.startsWith('#') ? hex : '#bbbbbb'); return `rgb(${Math.round(clamp(c[0] * f, 0, 255))},${Math.round(clamp(c[1] * f, 0, 255))},${Math.round(clamp(c[2] * f, 0, 255))})`; }
export { lerp, levelForKm };
