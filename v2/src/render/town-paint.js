/**
 * Painting a town plan. Every view of a town (the surface map, the globe, the town page) draws it through here, into a
 * context whose transform maps plan metres to pixels, so a town looks the same and shows the same things wherever it is seen.
 */
import { PAVING } from './way-paint.js';
import { clamp, TAU } from '../kernel/math.js';
import { rgb, ramp } from './layers.js';
import { TOWN } from '../surface/towns.js';

export const FILLS = [['district', 'Districts'], ['use', 'Land use'], ['wealth', 'Wealth'], ['density', 'Density'], ['age', 'Built period'], ['neighbourhood', 'Neighbourhoods'], ['water', 'Water supply'], ['drains', 'Drainage'], ['power', 'Power grid'], ['none', 'Terrain only']];
export const USE_COLOR = { Residential: '#c9a56a', Commercial: '#e0794a', Industrial: '#8a8f99', Civic: '#6aa5d9', Religious: '#c58ae0', Military: '#d9534f', Transport: '#4fb3a0', Utility: '#98a0a8', Mixed: '#d6b47a', market: '#f2d04a', Restricted: '#a55', Informal: '#9b7a5a', Agricultural: '#8ab36a', Workshop: '#b98a5a', Warehouse: '#a58a6a', Stack: '#b5483a', Pad: '#8f969c' };
export const ALL_LAYERS = ['buildings', 'streets', 'labels', 'wall', 'fields', 'places', 'lots', 'sites', 'hexes'];

const WEALTH = ramp([[0, '#6d3a2e'], [0.5, '#c9a56a'], [1, '#4aa36d']]);
const DENS = ramp([[0, '#2a3a2e'], [0.5, '#a58a4a'], [1, '#e0604a']]);
const AGE = ramp([[0, '#4a5ac9'], [0.5, '#c9b84a'], [1, '#d94a4a']]);
export const districtColor = (id) => `hsl(${(id * 137.5 + 30) % 360} 50% 52%)`;

export const districtRgb = (id) => {
  const h = ((id * 137.5 + 30) % 360) / 30, s = 0.5, l = 0.52, a = s * Math.min(l, 1 - l);
  const f = (n) => { const k = (n + h) % 12; return (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255; };
  return [f(0), f(8), f(4)];
};

/* ---------- the ground a town makes, pixel by pixel ---------- */

const FIELD_GROUND = [[150, 170, 80], [190, 175, 90], [120, 150, 80], [170, 140, 90]];

/**
 * The colour of the ground at a point of a placed town (as `townAt` gives it), for the surface renderer: this is what a town
 * looks like from too far to draw its streets one by one, and the ground under them from near.
 * @param {number} grain a value in [-1, 1] varying over the ground, for the outer city's roofs and gardens
 */
export function townGround(hit, grain = 0) {
  const plan = hit.placed.plan;
  switch (hit.kind) {
    case TOWN.STREET: return [190, 180, 155];
    case TOWN.BUILDING: { const b = plan.buildings[hit.building]; if (b.roofColor) return b.roofColor; const c = rgb(USE_COLOR[b.use] ?? '#b0a090'); return [c[0] * 0.75, c[1] * 0.72, c[2] * 0.7]; }
    case TOWN.LOT: { const d = districtRgb(plan.blocks[hit.block].district); return [138 + d[0] * 0.12, 140 + d[1] * 0.12, 108 + d[2] * 0.12]; }
    case TOWN.PARK: return [124, 158, 90];
    case TOWN.VERGE: return grain > 0.2 ? [146, 142, 114] : [132, 148, 100];
    case TOWN.SITE: return [128, 132, 136];
    case TOWN.FIELD: return FIELD_GROUND[plan.parcels.seeds[plan.parcels.parcel[hit.at]]?.crop ?? 0];
    default: return grain > 0.1 ? [163, 145, 130] : grain > -0.35 ? [150, 146, 135] : [122, 144, 96]; // outer city: roofs, yards, gardens
  }
}

/* ---------- vectors ---------- */

/** Add the outline of a building's parts (rotated rectangles, ellipses for towers, tanks and pads) to the current path. */
export function partsPath(ctx, b) {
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

const shade = (hex, f) => { const c = rgb(hex.startsWith('#') ? hex : '#bbbbbb'); return `rgb(${Math.round(clamp(c[0] * f, 0, 255))},${Math.round(clamp(c[1] * f, 0, 255))},${Math.round(clamp(c[2] * f, 0, 255))})`; };

/** Colour of a building: its roof as built, its use where that is what is asked, with variety for container stacks. */
function buildingColor(b, fill) {
  if (b.use === 'Stack') return CONTAINERS[Math.abs(Math.floor(b.x * 0.37 + b.y * 0.71)) % CONTAINERS.length];
  if (fill === 'use') return shade(USE_COLOR[b.use] ?? '#bbb', 0.78 - Math.min(8, b.storeys) * 0.02);
  if ((fill === 'none' || fill === 'district') && b.roofColor) return `rgb(${b.roofColor.join(',')})`;
  return fill === 'none' || fill === 'district' ? shade(USE_COLOR[b.use] ?? '#bbb', 0.78) : shade('#b9a98a', 0.8);
}

const trace = (ctx, pts) => pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));

/**
 * The ground of the transport sites: the graded precinct, quay, aprons and piers, runways, tracks and fences, then the ships
 * and aircraft standing on them. `k` is pixels per metre so hairlines stay visible when zoomed out.
 */
function drawSites(ctx, plan, k, vessels = false) {
  for (const s of plan.sites ?? []) {
    if (vessels) { drawVessels(ctx, s); continue; }
    ctx.fillStyle = SITE_GROUND[s.type] ?? '#777'; ctx.beginPath(); trace(ctx, s.poly); ctx.closePath(); ctx.fill();
    for (const a of s.aprons) { ctx.fillStyle = APRON[a.kind] ?? '#999'; ctx.beginPath(); trace(ctx, a.poly); ctx.closePath(); ctx.fill(); }
    ctx.lineCap = 'butt';
    for (const l of s.lines) {
      ctx.beginPath(); trace(ctx, l.pts);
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
export const BAKE = 2.5;
export function bakeCanvas(plan) {
  const cv = document.createElement('canvas');
  cv.width = Math.round((plan.width / plan.cs) * BAKE); cv.height = Math.round((plan.height / plan.cs) * BAKE);
  return cv;
}

const fieldImages = new WeakMap();
/**
 * The fields of a plan as one picture over its frame, made once: filling a town's farmland hex by hex on every redraw
 * takes seconds.
 */
function fieldImage(plan) {
  let cv = fieldImages.get(plan);
  if (cv) return cv;
  cv = bakeCanvas(plan);
  const most = 4096 / Math.max(cv.width, cv.height);
  if (most < 1) { cv.width = Math.round(cv.width * most); cv.height = Math.round(cv.height * most); }
  const { parcel, seeds } = plan.parcels, g = cv.getContext('2d'), img = g.createImageData(cv.width, cv.height), d = img.data;
  for (let y = 0, o = 0; y < cv.height; y++) {
    for (let x = 0; x < cv.width; x++, o += 4) {
      const c = plan.grid.at(((x + 0.5) * plan.width) / cv.width, ((y + 0.5) * plan.height) / cv.height);
      const col = c >= 0 && parcel[c] >= 0 ? FIELD_GROUND[seeds[parcel[c]].crop] : null;
      if (!col) continue;
      d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 140;
    }
  }
  g.putImageData(img, 0, 0);
  fieldImages.set(plan, cv);
  return cv;
}

/** Add a raster hex's outline to the current path. */
function hexOutline(ctx, grid, c) {
  const pts = grid.corners(c);
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let k = 1; k < 6; k++) ctx.lineTo(pts[k][0], pts[k][1]);
  ctx.closePath();
}

function blockColor(S, fill, b) {
  switch (fill) {
    case 'use': return USE_COLOR[b.use] ?? '#999';
    case 'neighbourhood': return b.nb >= 0 ? districtColor((b.nb ?? 0) * 3 + 1) : '#777';
    case 'water': case 'power': case 'drains': return b.util?.[fill] ? '#4aa36d' : '#c9503c';
    case 'wealth': return `rgb(${WEALTH(b.wealth).map(Math.round)})`;
    case 'density': return `rgb(${DENS(b.density).map(Math.round)})`;
    case 'age': return `rgb(${AGE(clamp((b.built - S.founded) / Math.max(1, S.age), 0, 1)).map(Math.round)})`;
    default: return districtColor(b.district);
  }
}

/* ---------- close in: yards, roofs and what stands on them ---------- */

const YARDS = {
  garden: [126, 148, 92], yard: [166, 148, 116], court: [178, 166, 142], paving: [158, 156, 148], grave: [130, 144, 100], pen: [150, 128, 96], timber: [156, 130, 94],
  stock: [158, 140, 112], vats: [140, 128, 110], racks: [150, 142, 118], slip: [150, 132, 104], spoil: [122, 114, 102], scrap: [112, 102, 94], play: [176, 152, 122], field: [168, 160, 96],
};
const rgbs = (c, f = 1) => `rgb(${Math.min(255, c[0] * f) | 0},${Math.min(255, c[1] * f) | 0},${Math.min(255, c[2] * f) | 0})`;
/** The light comes from the north-west; a face looking at it is brighter. */
const lit = (nx, ny) => 1 + 0.2 * ((-nx - ny) * Math.SQRT1_2);

/** The plan rectangle the canvas shows, or null where it cannot be told. */
function seen(ctx) {
  if (!ctx.getTransform || !ctx.canvas) return null;
  const m = ctx.getTransform().inverse(), w = ctx.canvas.width, h = ctx.canvas.height;
  const xs = [], ys = [];
  for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h]]) { xs.push(m.a * x + m.c * y + m.e); ys.push(m.b * x + m.d * y + m.f); }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
const within = (box, x, y, r) => !box || (x + r > box[0] && y + r > box[1] && x - r < box[2] && y - r < box[3]);

function path(ctx, pts) { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); }
function face(ctx, pts, color) { path(ctx, pts); ctx.fillStyle = color; ctx.fill(); }
function strokes(ctx, lines, color, width) { ctx.beginPath(); for (const [a, b] of lines) { ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); } ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); }
const mid = (a, b, t = 0.5) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** A yard: its ground, and what is set out on it. */
function paintYard(ctx, f, k) {
  if (f.kind === 'tree') {
    ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.beginPath(); ctx.arc(f.x + f.r * 0.35, f.y + f.r * 0.35, f.r, 0, TAU); ctx.fill();
    ctx.fillStyle = '#4f7a38'; ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(190,215,130,.35)'; ctx.beginPath(); ctx.arc(f.x - f.r * 0.3, f.y - f.r * 0.3, f.r * 0.5, 0, TAU); ctx.fill();
    return;
  }
  if (f.kind === 'sails') return;
  const base = YARDS[f.kind] ?? YARDS.yard, [a, b, c, d] = f.poly;
  face(ctx, f.poly, rgbs(base));
  if (k < 3) return;
  const long = Math.hypot(d[0] - a[0], d[1] - a[1]), across = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const rows = (step) => Array.from({ length: Math.max(0, Math.floor(long / step) - 1) }, (_, i) => { const t = ((i + 1) * step) / long; return [mid(a, d, t), mid(b, c, t)]; });
  const cols = (step) => Array.from({ length: Math.max(0, Math.floor(across / step) - 1) }, (_, i) => { const t = ((i + 1) * step) / across; return [mid(a, b, t), mid(d, c, t)]; });
  if (f.kind === 'garden') strokes(ctx, rows(1.4), 'rgba(80,100,50,.35)', 0.35);
  else if (f.kind === 'timber') strokes(ctx, cols(1.1), 'rgba(96,66,40,.7)', 0.45);
  else if (f.kind === 'racks') strokes(ctx, rows(2.2), 'rgba(80,60,44,.6)', 0.25);
  else if (f.kind === 'slip') strokes(ctx, cols(2.4), 'rgba(80,62,46,.6)', 0.3);
  else if (f.kind === 'grave') strokes(ctx, rows(3), 'rgba(200,200,190,.55)', 0.3);
  else if (f.kind === 'pen') { path(ctx, f.poly); ctx.strokeStyle = '#5d4a34'; ctx.lineWidth = 0.35; ctx.stroke(); }
  else if (f.kind === 'vats' || f.kind === 'stock') for (let i = 1; i < across / 2.6; i++) for (let j = 1; j < long / 2.6; j++) { const p = mid(mid(a, b, (i * 2.6) / across), mid(d, c, (i * 2.6) / across), (j * 2.6) / long); ctx.fillStyle = f.kind === 'vats' ? '#6d5a48' : '#8d7a60'; ctx.beginPath(); ctx.arc(p[0], p[1], 0.75, 0, TAU); ctx.fill(); }
}

/** One part of a building seen from above: its roof's faces shaded by the way they lie. */
function paintRoof(ctx, b, p, k) {
  const roof = b.roofColor ?? [150, 140, 130], wall = b.wallColor ?? [140, 130, 115], line = Math.max(0.18, 1 / k);
  if (p.role === 'chimney' || p.role === 'mast') {
    ctx.fillStyle = p.role === 'mast' ? '#d8d8d8' : '#5a4038'; ctx.beginPath(); ctx.arc(p.x, p.y, p.w / 2, 0, TAU); ctx.fill();
    ctx.fillStyle = '#1c1614'; ctx.beginPath(); ctx.arc(p.x, p.y, p.w / 5, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.fillRect(p.x, p.y, Math.min(14, p.storeys * 1.2), p.w * 0.45);
    return;
  }
  if (p.round) {
    const r = p.w / 2;
    if (p.roof === 'none') { ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.82, 0, TAU); ctx.strokeStyle = rgbs(wall); ctx.lineWidth = r * 0.34; ctx.stroke(); return; }
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fillStyle = rgbs(p.role === 'tank' ? [160, 166, 170] : roof); ctx.fill();
    if (p.roof === 'cone') for (let i = 0; i < 10; i++) { const t0 = (i / 10) * TAU, t1 = ((i + 1) / 10) * TAU, m = (t0 + t1) / 2; face(ctx, [[p.x, p.y], [p.x + Math.cos(t0) * r, p.y + Math.sin(t0) * r], [p.x + Math.cos(t1) * r, p.y + Math.sin(t1) * r]], rgbs(roof, lit(Math.cos(m), Math.sin(m)))); }
    else if (p.roof === 'dome') { ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.beginPath(); ctx.arc(p.x - r * 0.3, p.y - r * 0.3, r * 0.45, 0, TAU); ctx.fill(); }
    else { ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = line; ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.72, 0, TAU); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(30,22,18,.7)'; ctx.lineWidth = line; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.stroke();
    return;
  }
  const c = Math.cos(p.a), s = Math.sin(p.a), at = (u, v) => [p.x + c * u - s * v, p.y + s * u + c * v], hw = p.w / 2, hh = p.h / 2;
  const q = [at(-hw, -hh), at(hw, -hh), at(hw, hh), at(-hw, hh)];
  if (p.role === 'stall') { face(ctx, q, '#c9b48a'); strokes(ctx, [0.25, 0.5, 0.75].map((t) => [mid(q[0], q[1], t), mid(q[3], q[2], t)]), '#a8483c', 0.35); }
  else if (p.role === 'headframe') { face(ctx, q, '#6a6660'); strokes(ctx, [[q[0], q[2]], [q[1], q[3]]], '#d8d4cc', 0.7); }
  else if (p.role === 'wheel') { face(ctx, q, '#6c5036'); strokes(ctx, [0.2, 0.4, 0.6, 0.8].map((t) => [mid(q[0], q[3], t), mid(q[1], q[2], t)]), '#3d2c1e', 0.3); }
  else if (p.roof === 'none' || p.role === 'wall') face(ctx, q, rgbs(wall, 0.75));
  else if (p.roof === 'flat') {
    face(ctx, q, rgbs(roof, 1.04));
    const e = Math.min(0.5, hw * 0.2, hh * 0.2);
    path(ctx, [at(-hw + e, -hh + e), at(hw - e, -hh + e), at(hw - e, hh - e), at(-hw + e, hh - e)]); ctx.strokeStyle = rgbs(wall, 0.82); ctx.lineWidth = Math.max(line, e); ctx.stroke();
  } else if (p.roof === 'dome') { face(ctx, q, rgbs(roof)); ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.beginPath(); ctx.ellipse(...at(-hw * 0.2, -hh * 0.2), hw * 0.6, hh * 0.6, p.a, 0, TAU); ctx.fill(); }
  else if (p.roof === 'saw') {
    const n = Math.max(2, Math.round(p.h / 6));
    for (let i = 0; i < n; i++) { const v0 = -hh + (p.h * i) / n, v1 = -hh + (p.h * (i + 1)) / n, vm = v0 + (v1 - v0) * 0.72; face(ctx, [at(-hw, v0), at(hw, v0), at(hw, vm), at(-hw, vm)], rgbs(roof, 1.02)); face(ctx, [at(-hw, vm), at(hw, vm), at(hw, v1), at(-hw, v1)], 'rgb(150,185,200)'); }
  } else {
    // a pitched roof: the ridge runs along the named side, or the longer one
    const along = p.ridge ? p.ridge === 'u' : p.w >= p.h, L = along ? hw : hh, S2 = along ? hh : hw;
    const pt = (l, t) => (along ? at(l, t) : at(t, l));
    const n = along ? [-s, c] : [c, s], e = along ? [c, s] : [-s, c];
    const inset = p.roof === 'hip' || p.roof === 'cone' ? Math.min(S2, L) : 0;
    face(ctx, [pt(-L, -S2), pt(L, -S2), pt(L - inset, 0), pt(-L + inset, 0)], rgbs(roof, lit(-n[0], -n[1])));
    face(ctx, [pt(-L, S2), pt(L, S2), pt(L - inset, 0), pt(-L + inset, 0)], rgbs(roof, lit(n[0], n[1])));
    if (inset) {
      face(ctx, [pt(-L, -S2), pt(-L, S2), pt(-L + inset, 0)], rgbs(roof, lit(-e[0], -e[1])));
      face(ctx, [pt(L, -S2), pt(L, S2), pt(L - inset, 0)], rgbs(roof, lit(e[0], e[1])));
    }
    strokes(ctx, [[pt(-L + inset, 0), pt(L - inset, 0)]], 'rgba(35,24,18,.55)', line);
  }
  path(ctx, q); ctx.strokeStyle = 'rgba(30,22,18,.65)'; ctx.lineWidth = line; ctx.stroke();
}

/** Everything of the buildings seen close: yards first, then shadows, then roofs. */
function paintDetail(ctx, plan, o, tinted) {
  const { k, year = Infinity } = o, box = seen(ctx);
  const list = plan.buildings.filter((b) => b.built <= year && within(box, b.x, b.y, Math.max(b.w, b.h) + 30));
  for (const b of list) for (const f of b.yard ?? []) paintYard(ctx, f, k);
  // shadows fall to the south-east, longer for taller buildings
  ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.beginPath();
  for (const b of list) { const reach = Math.min(8, 0.9 * b.storeys); partsPath(ctx, { parts: (b.parts ?? [b]).filter((p) => p.role !== 'stall').map((p) => ({ ...p, x: p.x + reach * 0.6, y: p.y + reach * 0.6 })) }); }
  ctx.fill('nonzero');
  for (const b of list) {
    if (b.use === 'Stack' || !b.roofColor || tinted) { ctx.fillStyle = buildingColor(b, o.fill); ctx.beginPath(); partsPath(ctx, b); ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 0.4 / k; ctx.stroke(); continue; }
    for (const p of b.parts) paintRoof(ctx, b, p, k);
  }
  for (const b of list) for (const f of b.yard ?? []) if (f.kind === 'sails') strokes(ctx, [0, 1, 2, 3].map((i) => { const t = 0.4 + (i * Math.PI) / 2; return [[f.x, f.y], [f.x + Math.cos(t) * f.r, f.y + Math.sin(t) * f.r]]; }), '#e8e0cc', 0.9);
}

/**
 * The town as it stood in `year`: fields, blocks, sites, streets, lots, buildings, walls and the selection.
 * @param {CanvasRenderingContext2D} ctx its transform maps plan metres to pixels
 * @param {{k:number, dpr?:number, fill?:string, layers?:Set<string>, year?:number, selected?:object, water?:HTMLCanvasElement}} o
 *   `k` is pixels per metre; `water`, when given, is laid over the block fill so a polygon never paints over a shore
 */
export function paintPlan(ctx, plan, S, o) {
  const { k, dpr = 1, fill = 'district', year = Infinity, selected = null } = o;
  const L = o.layers ?? new Set(ALL_LAYERS);
  if (L.has('fields') && plan.parcels) { ctx.imageSmoothingEnabled = true; ctx.drawImage(fieldImage(plan), 0, 0, plan.width, plan.height); }
  if (fill !== 'none') {
    ctx.globalAlpha = k * plan.cs > 6 ? 0.42 : 0.62;
    const colors = new Map();
    for (const b of plan.blocks) {
      const first = b.firstBuilt ?? b.built, burnt = b.scar && year >= b.scar.year && year < b.built;
      colors.set(b.id, burnt ? (b.scar.kind === 'flood' ? 'rgb(70,100,130)' : 'rgb(55,40,34)') : first <= year ? (b.open ? 'rgba(220,210,150,1)' : blockColor(S, fill, b)) : null);
    }
    if (plan.method === 'graph') {
      for (const b of plan.blocks) { const col = colors.get(b.id); if (!col) continue; ctx.fillStyle = col; ctx.beginPath(); trace(ctx, b.poly); ctx.closePath(); ctx.fill(); }
    } else for (let i = 0; i < plan.blockId.length; i++) { const id = plan.blockId[i]; if (id < 0) continue; const col = colors.get(id); if (!col) continue; ctx.fillStyle = col; ctx.beginPath(); hexOutline(ctx, plan.grid, i); ctx.fill(); }
    ctx.globalAlpha = 1;
    if (o.water && plan.method === 'graph') { ctx.imageSmoothingEnabled = true; ctx.drawImage(o.water, 0, 0, plan.width, plan.height); }
  }
  if (L.has('sites')) drawSites(ctx, plan, k);
  if (L.has('streets')) {
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // from far, only the main ways are told apart; the side streets follow as they become wide enough to see
    const least = k < 0.12 ? 3 : k < 0.3 ? 2 : 1;
    for (const pass of [0, 1]) {
      for (const st of plan.streets) {
        if (st.built > year || st.cls < least || st.rail) continue;
        ctx.strokeStyle = pass === 0 ? 'rgba(30,26,22,.85)' : st.cls === 3 ? '#e8d9b0' : st.cls === 2 ? '#d9cba5' : '#c9bd9a';
        ctx.lineWidth = Math.max(st.width + (pass === 0 ? 2.2 : 0), (pass === 0 ? 2.2 : 1.2) / k);
        ctx.beginPath(); trace(ctx, st.pts); ctx.stroke();
        if (pass === 1 && st.stepped) { // stepped lane: bars across the way, the stairs symbol
          ctx.save(); ctx.strokeStyle = 'rgba(60,50,40,.85)'; ctx.lineWidth = Math.max(st.width * 0.9, 1 / k); ctx.setLineDash([Math.max(1.4, 1 / k), Math.max(1.4, 1 / k)]); ctx.stroke(); ctx.restore();
        }
      }
    }
    // the railway goes over the streets it meets: its ballast and rails, or the guideway
    for (const st of plan.streets) {
      if (!st.rail || st.built > year) continue;
      const line = (colour, width, dash = []) => { ctx.strokeStyle = colour; ctx.lineWidth = Math.max(width, 0.8 / k); ctx.setLineDash(dash); ctx.stroke(); };
      const bed = Math.max(st.width - 6, 2.5 / k);
      ctx.lineCap = 'butt';
      ctx.beginPath(); trace(ctx, st.pts);
      line('rgba(30,26,22,.85)', bed + 2.2); line(PAVING[st.rail], bed);
      if (st.rail === 'maglev') line('#ffffff', bed * 0.18);
      else { line('#2e2a26', bed * 0.55, [0.8, 1.2]); line('#c9c2b4', bed * 0.12); }
      ctx.setLineDash([]); ctx.lineCap = 'round';
    }
    if (L.has('lots') && k * 8 > 4) {
      ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = (0.5 / k) * dpr;
      for (const l of plan.lots ?? []) {
        if (l.built > year) continue;
        if (l.poly) { ctx.beginPath(); trace(ctx, l.poly); ctx.closePath(); ctx.stroke(); }
        else { ctx.save(); ctx.translate(l.x, l.y); ctx.rotate(l.a); ctx.strokeRect(-l.w / 2, -l.h / 2, l.w, l.h); ctx.restore(); }
      }
    }
  }
  // from a pixel and a half to the metre the yards, roof faces and shadows can be told apart
  if (L.has('buildings') && k >= 1.5) paintDetail(ctx, plan, o, fill === 'use');
  else if (L.has('buildings') && k * 8 > 1.1) {
    const byColor = new Map();
    for (const b of plan.buildings) {
      if (b.built > year) continue;
      const col = buildingColor(b, fill);
      (byColor.get(col) ?? byColor.set(col, []).get(col)).push(b);
    }
    for (const [col, list] of byColor) { ctx.fillStyle = col; ctx.beginPath(); for (const b of list) partsPath(ctx, b); ctx.fill(); }
    if (k * 8 > 6) { ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = (0.4 / k) * dpr; for (const list of byColor.values()) { ctx.beginPath(); for (const b of list) partsPath(ctx, b); ctx.stroke(); } }
  }
  if (L.has('sites') && k * 8 > 1.1) drawSites(ctx, plan, k, true);
  if (L.has('wall') && plan.wall) {
    const w = plan.wall;
    ctx.strokeStyle = '#4a3a2a'; ctx.lineWidth = Math.max(2.6, 2 / k); ctx.beginPath(); trace(ctx, w.pts); ctx.closePath(); ctx.stroke();
    ctx.strokeStyle = '#c9b48a'; ctx.lineWidth = Math.max(1.3, 1 / k); ctx.stroke();
    ctx.fillStyle = '#8a7048';
    for (const g of w.gates) { ctx.beginPath(); ctx.arc(g.x, g.y, Math.max(5, 4 / k), 0, TAU); ctx.fill(); }
  }
  if (selected) {
    ctx.strokeStyle = '#ff5a5a'; ctx.lineWidth = Math.max(2 / k, 0.8);
    if (selected.type === 'building') { ctx.beginPath(); partsPath(ctx, plan.buildings[selected.index]); ctx.stroke(); }
    else if (selected.type === 'block') { const b = plan.blocks[selected.index]; if (b.poly) { ctx.beginPath(); trace(ctx, b.poly); ctx.closePath(); ctx.stroke(); } else ctx.strokeRect(b.bbox[0], b.bbox[1], b.bbox[2] - b.bbox[0], b.bbox[3] - b.bbox[1]); }
    else if (selected.type === 'street') { ctx.beginPath(); trace(ctx, plan.streets[selected.index].pts); ctx.stroke(); }
  }
}

/**
 * Names of districts, streets, places and gates, written upright in screen pixels.
 * @param {{k:number, dpr?:number, year?:number, layers?:Set<string>, toScreen:(x:number,y:number)=>number[], width:number, height:number, font?:string}} o
 */
export function paintLabels(ctx, plan, S, o) {
  const { k, dpr = 1, year = Infinity, toScreen, width, height, font = 'sans-serif' } = o;
  const L = o.layers ?? new Set(ALL_LAYERS);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const on = (x, y) => x > -50 && y > -50 && x < width + 50 && y < height + 50;
  const text = (t, x, y, size, color = '#fff') => { ctx.font = `${Math.round(size * dpr)}px ${font}`; ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.lineWidth = 3 * dpr; ctx.strokeText(t, x, y); ctx.fillStyle = color; ctx.fillText(t, x, y); };
  if (k * plan.R < width * 0.5 || k < 0.6) {
    const seen = new Set();
    for (const sd of plan.districtSeeds ?? []) { const d = S.districts[sd.district]; if (!d || seen.has(d.id)) continue; seen.add(d.id); const [x, y] = toScreen(sd.x, sd.y); if (on(x, y)) text(d.name, x, y, 12); }
  }
  if (k > 1.6) {
    for (const st of plan.streets) {
      if (st.built > year || !st.name || (st.cls < 2 && k < 3.5)) continue;
      const mid = st.pts[Math.floor(st.pts.length / 2)], [x, y] = toScreen(mid[0], mid[1]);
      if (on(x, y)) text(st.name, x, y, 10, '#f2e8cc');
    }
  }
  if (L.has('places')) {
    for (const pl of plan.places ?? []) {
      const [x, y] = toScreen(pl.x, pl.y);
      if (!on(x, y) || (k < 1 && !pl.square)) continue;
      ctx.fillStyle = '#ff5a5a'; ctx.beginPath(); ctx.arc(x, y - 4 * dpr, 3 * dpr, 0, TAU); ctx.fill(); text(pl.name, x, y + 8 * dpr, 10, '#ffe9a0');
    }
  }
  if (plan.wall && k >= 0.5) for (const g of plan.wall.gates) { const [x, y] = toScreen(g.x, g.y); if (on(x, y)) text(g.name, x, y - 12 * dpr, 10, '#e8d4a8'); }
  ctx.textAlign = 'start';
}

function segDist2(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1, t = clamp(((px - a[0]) * dx + (py - a[1]) * dy) / l2, 0, 1);
  return (px - (a[0] + dx * t)) ** 2 + (py - (a[1] + dy * t)) ** 2;
}

/** What of the town lies at a plan point: a building, gate, place, block, street or the open ground. `k` is pixels per metre. */
export function hitPlan(plan, x, y, k, year = Infinity) {
  for (let i = plan.buildings.length - 1; i >= 0; i--) {
    const b = plan.buildings[i], reach = Math.max(b.w, b.h);
    if (b.built > year || Math.abs(b.x - x) > reach || Math.abs(b.y - y) > reach) continue;
    for (const q of b.parts ?? [b]) {
      const c = Math.cos(-q.a), s = Math.sin(-q.a), dx = x - q.x, dy = y - q.y, lx = dx * c - dy * s, ly = dx * s + dy * c;
      if (q.round ? (lx / (q.w / 2)) ** 2 + (ly / (q.h / 2)) ** 2 <= 1 : Math.abs(lx) <= q.w / 2 && Math.abs(ly) <= q.h / 2) return { type: 'building', index: i, x, y };
    }
  }
  for (const g of plan.wall?.gates ?? []) if (Math.hypot(g.x - x, g.y - y) < 12 / k + 8) return { type: 'gate', gate: g, x, y };
  for (let i = 0; i < (plan.places ?? []).length; i++) { const pl = plan.places[i]; if (Math.hypot(pl.x - x, pl.y - y) < 10 / k + 6) return { type: 'place', index: i, x, y }; }
  if (x < 0 || y < 0 || x > plan.width || y > plan.height) return null;
  const at = plan.grid.at(x, y);
  if (at < 0) return null;
  const id = plan.blockId[at];
  if (id >= 0 && (plan.blocks[id].firstBuilt ?? plan.blocks[id].built) <= year) return { type: 'block', index: id, x, y };
  let best = null, bd = (6 / k) ** 2 + 30;
  plan.streets.forEach((st, i) => { if (st.built > year) return; for (let j = 1; j < st.pts.length; j++) { const d = segDist2(x, y, st.pts[j - 1], st.pts[j]); if (d < bd && d < (st.width * 1.2 + 4) ** 2) { bd = d; best = i; } } });
  if (best !== null) return { type: 'street', index: best, x, y };
  return { type: 'ground', x, y, elev: plan.elev[at], water: plan.water[at], hex: plan.grid.label(at) };
}
