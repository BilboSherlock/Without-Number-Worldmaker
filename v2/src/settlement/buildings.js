/**
 * Building footprints. A building is a set of oriented rectangles (parts) that share one orientation, so an L-shaped house, a
 * courtyard hall, a cross-plan church or a fort with corner towers are all just lists of parts. Parts are generated in a local
 * frame (u along the street front, v inward from the building line), placed in world space, and accepted only if every corner
 * lies inside the lot, clear of every street, dry, and not overlapping any part already placed (oriented-box separating-axis test).
 */
import { pointInPoly } from './geom.js';

/** World-space rectangle {x, y, w, h, a} (centre, size, angle). `round` parts are towers, silos and apses, tested by their square. */
export function corners(p) {
  const c = Math.cos(p.a), s = Math.sin(p.a), hw = p.w / 2, hh = p.h / 2;
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([u, v]) => [p.x + c * u - s * v, p.y + s * u + c * v]);
}

/** Do two oriented rectangles overlap (separating axis theorem)? `margin` is extra clearance in metres. */
export function obbOverlap(a, b, margin = 0) {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (dx * dx + dy * dy > (Math.hypot(a.w, a.h) / 2 + Math.hypot(b.w, b.h) / 2 + margin) ** 2) return false;
  for (const r of [a, b]) {
    for (const ang of [r.a, r.a + Math.PI / 2]) {
      const ax = Math.cos(ang), ay = Math.sin(ang);
      const proj = (p) => { let lo = Infinity, hi = -Infinity; for (const [x, y] of corners(p)) { const d = x * ax + y * ay; if (d < lo) lo = d; if (d > hi) hi = d; } return [lo, hi]; };
      const [a0, a1] = proj(a), [b0, b1] = proj(b);
      if (a1 + margin <= b0 || b1 + margin <= a0) return false;
    }
  }
  return true;
}

/** Spatial hash of placed parts: fast overlap queries however many buildings the town has. */
export class Occupancy {
  constructor(cell = 24) { this.cell = cell; this.map = new Map(); this.count = 0; }

  #keys(p) {
    const r = Math.hypot(p.w, p.h) / 2, c = this.cell, out = [];
    for (let y = Math.floor((p.y - r) / c); y <= Math.floor((p.y + r) / c); y++) for (let x = Math.floor((p.x - r) / c); x <= Math.floor((p.x + r) / c); x++) out.push(`${x},${y}`);
    return out;
  }

  add(parts) { for (const p of parts) { for (const k of this.#keys(p)) (this.map.get(k) ?? this.map.set(k, []).get(k)).push(p); this.count++; } }

  /** The first placed part that overlaps any of `parts`, or null. */
  collides(parts, margin = 0.4) {
    for (const p of parts) for (const k of this.#keys(p)) for (const q of this.map.get(k) ?? []) if (obbOverlap(p, q, margin)) return q;
    return null;
  }
}

/* ---------- shapes in the local frame: u along the front (centred), v inward from the building line ---------- */

const part = (u0, v0, w, h, round = false) => ({ u0, v0, w, h, round });

/**
 * Choose a footprint for a use on a lot. Returns {shape, parts} fitted to `frontage` and `depth` metres, or a plain rectangle.
 * The choices follow how such buildings are really laid out: shops build to the line with party walls; terraces fill the frontage;
 * wealthy houses and apartment blocks wrap a court; churches are cross-plan; mills and warehouses are long halls; civic buildings and
 * forts enclose a court; towers and silos are round.
 */
export function chooseShape({ use, tl, wealth, density, frontage, depth, lotArea, frontCls, corner, rng }) {
  const W = frontage, D = depth;
  const rect = (w = W, h = D) => ({ shape: 'rectangle', parts: [part(-w / 2, 0, w, h)] });
  if (W < 4 || D < 4) return rect(Math.max(2, W), Math.max(2, D));
  if (use === 'Religious') {
    if (W >= 14 && D >= 18 && lotArea > 300) {
      const nave = W * 0.38, apse = Math.min(nave * 0.9, D * 0.18), d = D - apse * 0.8;
      return { shape: 'cross-plan church', parts: [part(-nave / 2, 0, nave, d), part(-W / 2, d * 0.36, W, d * 0.2), part(-apse / 2, d, apse, apse, true)] };
    }
    return rect(Math.min(W, 12), Math.min(D, 16));
  }
  if (use === 'Military') {
    if (W >= 16 && D >= 16 && tl <= 2) { const t = 4.2, w = Math.min(W, D, 34), k = (w - 2 * t) / 2; return { shape: 'keep with corner towers', parts: [part(-k, 0, 2 * k, w), part(-w / 2, 0, t, t, true), part(w / 2 - t, 0, t, t, true), part(-w / 2, w - t, t, t, true), part(w / 2 - t, w - t, t, t, true)].map((p, i) => (i === 0 ? { ...p, u0: -w / 2 + t, w: w - 2 * t } : p)) }; }
    return rect(Math.min(W, 40), Math.min(D, 22));
  }
  if (use === 'Civic' || use === 'Administrative') {
    if (W >= 22 && D >= 22) { const t = Math.max(6, Math.min(W, D) * 0.22), w = Math.min(W, 70), d = Math.min(D, 60); return { shape: 'courtyard hall', parts: [part(-w / 2, 0, w, t), part(-w / 2, t, t, d - t), part(w / 2 - t, t, t, d - t), part(-w / 2 + t, d - t, w - 2 * t, t)] }; }
    return rect(Math.min(W, 26), Math.min(D, 18));
  }
  if (use === 'Industrial' || use === 'Warehouse' || use === 'Workshop') {
    const w = Math.min(W, tl >= 3 ? 46 : 22), h = Math.min(D, w * (tl >= 2 ? 2.8 : 1.8));
    const parts = [part(-w / 2, 0, w, h)];
    if (tl >= 2 && tl <= 3 && use === 'Industrial' && D - h > 6 && W > 12) parts.push(part(w / 2 - 3.5, h + 0.8, 3.2, 3.2, true)); // a chimney behind the hall
    return { shape: use === 'Warehouse' ? 'warehouse' : 'long hall', parts };
  }
  if (use === 'Commercial') {
    if (corner && W >= 12 && D >= 12) return { shape: 'corner shop', parts: [part(-W / 2, 0, W, Math.min(D, 14))] };
    return rect(W, Math.min(D, tl >= 3 ? 24 : 14));
  }
  // housing
  if (tl <= 1) return rect(Math.min(W, 6 + wealth * 6), Math.min(D, 6 + wealth * 5));
  if (frontCls <= 1 && wealth < 0.45 && density > 0.5 && tl === 2) return { shape: 'terrace', parts: [part(-W / 2, 0, W, Math.min(D, 9))] };
  if (tl >= 3 && W >= 18 && D >= 18 && wealth > 0.35 && lotArea > 650) { // an apartment block round a court, open to the rear
    const t = Math.min(9, D * 0.32), w = Math.min(W, 48), d = Math.min(D, 38);
    return { shape: 'courtyard block', parts: [part(-w / 2, 0, w, t), part(-w / 2, t, t, d - t), part(w / 2 - t, t, t, d - t)] };
  }
  if (W >= 11 && D >= 14 && wealth > 0.5 && rng.next() < 0.6) { const w = Math.min(W, 15 + wealth * 6), d = Math.min(D, 14 + wealth * 6), s = rng.next() < 0.5 ? -1 : 1, wing = w * 0.42; return { shape: 'L-shaped house', parts: [part(-w / 2, 0, w, d * 0.55), part(s < 0 ? -w / 2 : w / 2 - wing, d * 0.55, wing, d * 0.45)] }; }
  if (tl >= 4 && lotArea > 400 && rng.next() < 0.35) { const r = Math.min(W, D, 18 + wealth * 8); return { shape: 'round tower', parts: [part(-r / 2, 0, r, r, true)] }; }
  return rect(Math.min(W, 8 + wealth * 8), Math.min(D, 9 + wealth * 6));
}

/** Local parts → world-space rectangles, given the front origin O, front direction (dx, dy) and inward normal (nx, ny). */
export function placeParts(local, O, dx, dy, nx, ny) {
  const a = Math.atan2(dy, dx);
  return local.map((p) => {
    const uc = p.u0 + p.w / 2, vc = p.v0 + p.h / 2;
    return { x: O[0] + dx * uc + nx * vc, y: O[1] + dy * uc + ny * vc, w: p.w, h: p.h, a, round: !!p.round };
  });
}

/** Do all corners of every part lie inside the polygon? */
export const partsInside = (parts, poly) => parts.every((p) => corners(p).every(([x, y]) => pointInPoly(x, y, poly)));

/** The bounding rectangle of a set of parts in the building's own frame (for hit tests and labels). */
export function boundsOf(parts) {
  const a = parts[0].a, c = Math.cos(-a), s = Math.sin(-a);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of parts) for (const [x, y] of corners(p)) { const u = x * c - y * s, v = x * s + y * c; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; }
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, ca = Math.cos(a), sa = Math.sin(a);
  return { x: cu * ca - cv * sa, y: cu * sa + cv * ca, w: u1 - u0, h: v1 - v0, a };
}

export const footprintArea = (parts) => parts.reduce((s, p) => s + p.w * p.h * (p.round ? Math.PI / 4 : 1), 0);
