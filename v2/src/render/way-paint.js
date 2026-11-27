/**
 * Painting the planet's ways, for any projection.
 *
 * From far out a way is a line coloured by its class. Close in it is drawn at its true width as what it is: a made surface
 * with its edges, a railway on its ballast, a guideway; a bridge or viaduct as a deck over what it crosses, a tunnel as a
 * faint broken line, a ferry as dashes on the water. Streets in towns use the same colours (town-paint.js).
 */
import { pointOf } from '../network/geometry.js';
import { damageIn } from '../ways/damage.js';
import { clamp } from '../kernel/math.js';

/** Surface colours, shared with town streets. */
export const PAVING = { track: '#cbbf9c', road: '#e8d9b0', railway: '#8d8478', maglev: '#8fe6f5' };
const FAR = ['', 'rgba(210,180,130,0.85)', 'rgba(235,205,150,0.95)', 'rgba(255,255,255,0.9)', 'rgba(120,230,255,0.95)'];
const KIND = ['track', 'track', 'road', 'railway', 'maglev'];

const bounds = new WeakMap();
/** The middle and angular radius of a way, so one off screen is skipped without looking at its points. */
function boundOf(edge) {
  let b = bounds.get(edge);
  if (!b) {
    const n = edge.points.length / 3;
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < n; i++) { x += edge.points[i * 3]; y += edge.points[i * 3 + 1]; z += edge.points[i * 3 + 2]; }
    const l = Math.hypot(x, y, z) || 1;
    x /= l; y /= l; z /= l;
    let far = 1;
    for (let i = 0; i < n; i++) far = Math.min(far, edge.points[i * 3] * x + edge.points[i * 3 + 1] * y + edge.points[i * 3 + 2] * z);
    bounds.set(edge, (b = { x, y, z, radius: Math.acos(clamp(far, -1, 1)) }));
  }
  return b;
}

/** Add a stretch of a way, from point `first` to `last`, to the current path, taking every `stride`th point. */
function trace(ctx, proj, edge, first, last, stride) {
  let pen = false, px = 0;
  for (let i = first; ; i = Math.min(last, i + stride)) {
    const [x, y, visible] = proj.project(pointOf(edge, i));
    if (!visible || (pen && Math.abs(x - px) > proj.width / 2)) pen = false;
    else if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
    px = x;
    if (i >= last) break;
  }
}

/**
 * @param {number} year only ways built by then are drawn
 */
export function paintWays(ctx, W, proj, dpr, year = Infinity) {
  const net = W.network;
  if (!net?.roads?.length) return;
  const Rm = W.grid.R * 1000, view = (Math.hypot(proj.width, proj.height) * 0.6 * proj.mpp) / Rm, c = proj.centre;
  const near = proj.mpp < 12;
  const overview = clamp((W.grid.spacing * 1000) / proj.mpp / 14, 0.18, 4);
  const seen = [];
  for (const edge of net.roads) {
    if (edge.built > year) continue;
    const b = boundOf(edge);
    if (Math.acos(clamp(b.x * c[0] + b.y * c[1] + b.z * c[2], -1, 1)) > view + b.radius + 0.002) continue;
    // points are about 120 m apart: from far, one in several is as good as all
    const spacing = edge.length / Math.max(1, edge.points.length / 3 - 1);
    seen.push({ edge, stride: Math.max(1, Math.floor((proj.mpp * 3) / Math.max(1, spacing))) });
  }
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // a cross where a way is broken and not yet repaired
  const crosses = () => {
    const r = (near ? 7 : clamp(overview * 2, 2, 5)) * dpr;
    ctx.beginPath();
    for (const d of damageIn(W, year)) {
      const [x, y, visible] = proj.project(d.p);
      if (!visible || x < -r || y < -r || x > proj.width + r || y > proj.height + r) continue;
      ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r);
    }
    ctx.setLineDash([]); ctx.strokeStyle = '#1b1b1f'; ctx.lineWidth = 4 * dpr; ctx.stroke(); ctx.strokeStyle = '#ff5a4a'; ctx.lineWidth = 2 * dpr; ctx.stroke();
  };
  if (!near) {
    for (let cls = 1; cls <= 4; cls++) {
      ctx.strokeStyle = FAR[cls]; ctx.lineWidth = Math.max(0.4, dpr * overview * [0, 0.9, 1.5, 1.7, 2][cls]);
      ctx.beginPath();
      for (const { edge, stride } of seen) if (edge.cls === cls) trace(ctx, proj, edge, 0, edge.points.length / 3 - 1, stride);
      ctx.stroke();
    }
    crosses();
    return;
  }

  const px = (m) => m / proj.mpp, along = new WeakMap();
  // the point of a way at a distance along it
  const indexAt = (edge, m) => {
    let at = along.get(edge);
    if (!at) {
      const n = edge.points.length / 3;
      at = new Float64Array(n);
      for (let i = 1; i < n; i++) at[i] = at[i - 1] + Math.hypot(edge.points[i * 3] - edge.points[i * 3 - 3], edge.points[i * 3 + 1] - edge.points[i * 3 - 2], edge.points[i * 3 + 2] - edge.points[i * 3 - 1]) * Rm;
      along.set(edge, at);
    }
    let lo = 0, hi = at.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (at[mid] < m) lo = mid + 1; else hi = mid; }
    return lo;
  };
  const stretch = (edge, span, stride) => trace(ctx, proj, edge, Math.max(0, indexAt(edge, span.from) - 1), indexAt(edge, span.to), stride);
  const stroke = (colour, width, dash = []) => { ctx.strokeStyle = colour; ctx.lineWidth = Math.max(0.6, width); ctx.setLineDash(dash); ctx.stroke(); ctx.setLineDash([]); };

  for (const { edge, stride } of seen) {
    const kind = KIND[edge.cls], width = Math.max(px(edge.width), dpr * 1.2), last = edge.points.length / 3 - 1;
    const tunnels = (edge.works ?? []).filter((w) => w.type === 'tunnel');
    const decks = [...(edge.works ?? []).filter((w) => w.type === 'viaduct'), ...edge.structures.filter((q) => q.type === 'bridge')];
    const ferries = edge.structures.filter((q) => q.type === 'ferry');
    // the made way, with its edges
    ctx.beginPath(); trace(ctx, proj, edge, 0, last, stride); stroke('rgba(40,34,28,.75)', width + 2 * dpr);
    stroke(PAVING[kind], width);
    if (kind === 'railway') { stroke('#2e2a26', width * 0.5, [Math.max(1, px(0.4)), Math.max(1, px(0.5))]); stroke('#c9c2b4', width * 0.12); }
    else if (kind === 'maglev') stroke('#ffffff', width * 0.18);
    for (const d of decks) { ctx.beginPath(); stretch(edge, d, stride); stroke('#1b1b1f', width + 4 * dpr); stroke('#d7d2c6', width + 1.5 * dpr); stroke(PAVING[kind], width * 0.85); }
    for (const t of tunnels) { ctx.beginPath(); stretch(edge, t, stride); stroke('rgba(120,135,110,.92)', width + 3 * dpr); stroke('rgba(235,225,195,.55)', width * 0.6, [6 * dpr, 6 * dpr]); }
    for (const f of ferries) { ctx.beginPath(); stretch(edge, f, stride); stroke('#3d7fb8', width + 3 * dpr); stroke('rgba(255,255,255,.8)', Math.max(1, width * 0.3), [5 * dpr, 5 * dpr]); }
  }
  crosses();
}
