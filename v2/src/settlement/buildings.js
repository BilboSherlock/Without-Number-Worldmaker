/**
 * Building footprints. A building is a set of oriented rectangles (parts) that share one orientation, so an L-shaped house, a
 * courtyard, a church with its arms and tower or a keep with corner towers are all lists of parts. These are the tests that
 * keep them apart (oriented-box separating axes) and measure them.
 */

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

/** The bounding rectangle of a set of parts in the building's own frame (for hit tests and labels). */
export function boundsOf(parts) {
  const a = parts[0].a, c = Math.cos(-a), s = Math.sin(-a);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of parts) for (const [x, y] of corners(p)) { const u = x * c - y * s, v = x * s + y * c; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; }
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, ca = Math.cos(a), sa = Math.sin(a);
  return { x: cu * ca - cv * sa, y: cu * sa + cv * ca, w: u1 - u0, h: v1 - v0, a };
}

export const footprintArea = (parts) => parts.reduce((s, p) => s + p.w * p.h * (p.round ? Math.PI / 4 : 1), 0);
