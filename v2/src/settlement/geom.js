/**
 * Plane geometry for the town plan: polygons as arrays of [x, y] (metres). A polygon with positive `signedArea` has its interior on
 * the left of each edge (the algebra is the same whichever way y points). Insetting, half-plane clipping and oriented bounding boxes
 * are the three operations the street graph needs to turn faces into blocks and blocks into lots.
 */

export const signedArea = (p) => {
  let s = 0;
  for (let i = 0, n = p.length; i < n; i++) { const a = p[i], b = p[(i + 1) % n]; s += a[0] * b[1] - b[0] * a[1]; }
  return s / 2;
};
export const polyArea = (p) => Math.abs(signedArea(p));

export function centroid(p) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, n = p.length; i < n; i++) {
    const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % n], f = x0 * y1 - x1 * y0;
    a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1e-9) { const n = p.length || 1; return [p.reduce((s, q) => s + q[0], 0) / n, p.reduce((s, q) => s + q[1], 0) / n]; }
  return [cx / (3 * a), cy / (3 * a)];
}

export function bbox(p) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of p) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}

export function pointInPoly(x, y, p) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Keep the part of the polygon on the side of the line through (px, py) that the normal (nx, ny) points to. */
export function clipHalfPlane(poly, px, py, nx, ny) {
  const out = [], n = poly.length;
  const side = (q) => (q[0] - px) * nx + (q[1] - py) * ny;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n], sa = side(a), sb = side(b);
    if (sa >= 0) out.push(a);
    if ((sa >= 0) !== (sb >= 0)) { const t = sa / (sa - sb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}

/**
 * Inset a polygon (positive signed area) by `dists[i]` along edge i (from p[i] to p[i+1]). Adjacent offset lines are intersected
 * (mitred, with the miter clamped). Returns null when the result collapses or turns inside out.
 */
export function insetPolygon(poly, dists) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const k = 0.5 ** attempt, n = poly.length, lines = [];
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
      const d = (Array.isArray(dists) ? dists[i] : dists) * k, nx = -dy / len, ny = dx / len;
      lines.push({ px: a[0] + nx * d, py: a[1] + ny * d, dx: dx / len, dy: dy / len, nx, ny, d });
    }
    const out = [];
    for (let i = 0; i < n; i++) {
      const L0 = lines[(i + n - 1) % n], L1 = lines[i], cr = L0.dx * L1.dy - L0.dy * L1.dx, base = poly[i];
      let x, y;
      if (Math.abs(cr) < 1e-6) { x = base[0] + (L0.nx * L0.d + L1.nx * L1.d) / 2; y = base[1] + (L0.ny * L0.d + L1.ny * L1.d) / 2; }
      else {
        const t = ((L1.px - L0.px) * L1.dy - (L1.py - L0.py) * L1.dx) / cr;
        x = L0.px + L0.dx * t; y = L0.py + L0.dy * t;
        const reach = Math.hypot(x - base[0], y - base[1]), cap = 3 * Math.max(L0.d, L1.d);
        if (reach > cap && reach > 0) { x = base[0] + ((x - base[0]) * cap) / reach; y = base[1] + ((y - base[1]) * cap) / reach; }
      }
      out.push([x, y]);
    }
    const original = signedArea(poly), inset = signedArea(out);
    let flipped = 0;
    for (let i = 0; i < n; i++) { // an edge that turned round means the offset overran a short side
      const a = poly[i], b = poly[(i + 1) % n], c = out[i], d = out[(i + 1) % n];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1.5) continue;
      if ((b[0] - a[0]) * (d[0] - c[0]) + (b[1] - a[1]) * (d[1] - c[1]) <= 0) flipped++;
    }
    // faces that pinch against themselves can flip a few edges; reject only when the result is clearly wrong
    const ok = inset > 0.02 * original && flipped <= Math.max(1, n * 0.06);
    if (ok) return out;
  }
  return null;
}

/** The smallest-area rotated rectangle around a polygon: {cx, cy, w, h, a} with `w` along angle `a`. */
export function orientedBox(poly) {
  let best = null;
  for (let i = 0, n = poly.length; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n], ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-6) continue;
    const c = Math.cos(-ang), s = Math.sin(-ang);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, y] of poly) { const u = x * c - y * s, v = x * s + y * c; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) {
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, ca = Math.cos(ang), sa = Math.sin(ang);
      best = { area, cx: cu * ca - cv * sa, cy: cu * sa + cv * ca, w: u1 - u0, h: v1 - v0, a: ang };
    }
  }
  return best ?? { area: 0, cx: 0, cy: 0, w: 0, h: 0, a: 0 };
}

/** Nearest point on segment a–b to (x, y): {x, y, t, d}. */
export function nearestOnSegment(x, y, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
  const px = a[0] + dx * t, py = a[1] + dy * t;
  return { x: px, y: py, t, d: Math.hypot(x - px, y - py) };
}

/** Proper intersection of segments p–q and r–s: {x, y, t, u} or null. */
export function segmentIntersection(p, q, r, s) {
  const d1x = q[0] - p[0], d1y = q[1] - p[1], d2x = s[0] - r[0], d2y = s[1] - r[1], den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((r[0] - p[0]) * d2y - (r[1] - p[1]) * d2x) / den, u = ((r[0] - p[0]) * d1y - (r[1] - p[1]) * d1x) / den;
  return { x: p[0] + d1x * t, y: p[1] + d1y * t, t, u };
}
