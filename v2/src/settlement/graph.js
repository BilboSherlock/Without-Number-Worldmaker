/**
 * The planar street graph. Street polylines are snapped to the streets they meet, split at every crossing, and joined into one graph
 * of nodes (junctions and ends) and edges (street segments between them). Dead-end spurs are pruned for the purpose of finding
 * blocks; the blocks are the bounded faces of what remains, found by walking half-edges around every junction. Each face is inset
 * by half the true width of the streets that bound it, so streets and blocks tile the ground without overlapping.
 */
import { signedArea, polyArea, centroid, bbox, pointInPoly, insetPolygon, orientedBox, nearestOnSegment, segmentIntersection, clipHalfPlane } from './geom.js';

const QUANT = 20; // nodes closer than 5 cm are one node
const nodeKey = (x, y) => `${Math.round(x * QUANT)},${Math.round(y * QUANT)}`;

/**
 * @param {{id:number, pts:number[][], width:number, cls:number, built:number}[]} streets polylines (end points are moved onto the streets they meet)
 * @param {{tolerance: number, bucket: number}} o
 */
export function buildStreetGraph(streets, o) {
  const tol = o.tolerance, bucket = o.bucket;
  /* ---- segments ---- */
  const segs = [], byStreet = new Map();
  streets.forEach((st) => {
    const list = [];
    for (let i = 1; i < st.pts.length; i++) {
      if (Math.hypot(st.pts[i][0] - st.pts[i - 1][0], st.pts[i][1] - st.pts[i - 1][1]) < 0.05) continue;
      list.push(segs.length); segs.push({ st, i, splits: [] });
    }
    byStreet.set(st.id, list);
  });
  const A = (s) => s.st.pts[s.i - 1], B = (s) => s.st.pts[s.i];
  const grid = new Map();
  const cellsOf = (a, b) => {
    const out = [], x0 = Math.floor(Math.min(a[0], b[0]) / bucket), x1 = Math.floor(Math.max(a[0], b[0]) / bucket), y0 = Math.floor(Math.min(a[1], b[1]) / bucket), y1 = Math.floor(Math.max(a[1], b[1]) / bucket);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push(`${x},${y}`);
    return out;
  };
  segs.forEach((s, idx) => { for (const k of cellsOf(A(s), B(s))) (grid.get(k) ?? grid.set(k, []).get(k)).push(idx); });
  const near = (x, y, r) => {
    const set = new Set();
    for (let yy = Math.floor((y - r) / bucket); yy <= Math.floor((y + r) / bucket); yy++) for (let xx = Math.floor((x - r) / bucket); xx <= Math.floor((x + r) / bucket); xx++) for (const i of grid.get(`${xx},${yy}`) ?? []) set.add(i);
    return set;
  };

  /* ---- snap the ends of every street onto the street it meets ---- */
  for (const st of streets) {
    if (st.virtual || st.planet) continue; // a planet road is where it is: other streets snap to it, it never moves
    for (const end of [0, st.pts.length - 1]) {
      const p = st.pts[end];
      let best = null;
      for (const i of near(p[0], p[1], tol)) {
        const s = segs[i];
        if (s.st === st || s.st.rail) continue; // a street does not end on a railway
        const h = nearestOnSegment(p[0], p[1], A(s), B(s));
        // never onto a stretch over water (a bridge), unless the street already ends in water
        // and never into ground that is someone's precinct, wherever it starts
        if (h.d <= tol && (!best || h.d < best.d) && !(o.wet?.(h.x, h.y) && !o.wet(p[0], p[1])) && !o.barred?.(h.x, h.y)) best = { ...h, i };
      }
      if (best) {
        const s = segs[best.i];
        if (best.t < 0.03) st.pts[end] = [...A(s)]; else if (best.t > 0.97) st.pts[end] = [...B(s)]; else { st.pts[end] = [best.x, best.y]; s.splits.push(best.t); }
      }
    }
  }
  /* ---- crossings ---- */
  const seen = new Set();
  for (const list of grid.values()) {
    for (let x = 0; x < list.length; x++) {
      for (let y = x + 1; y < list.length; y++) {
        const i = list[x], j = list[y], key = i < j ? `${i}|${j}` : `${j}|${i}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const a = segs[i], b = segs[j];
        if (a.st === b.st) continue;
        const hit = segmentIntersection(A(a), B(a), A(b), B(b));
        if (hit && hit.t > 1e-4 && hit.t < 1 - 1e-4 && hit.u > 1e-4 && hit.u < 1 - 1e-4) { a.splits.push(hit.t); b.splits.push(hit.u); }
      }
    }
  }

  /* ---- nodes and edges ---- */
  const nodes = [], nodeIndex = new Map(), edges = [], edgeIndex = new Map();
  const node = (x, y) => { const k = nodeKey(x, y); let n = nodeIndex.get(k); if (n === undefined) { n = nodes.length; nodeIndex.set(k, n); nodes.push({ x, y, edges: [] }); } return n; };
  for (const s of segs) {
    const a = A(s), b = B(s), ts = [...new Set(s.splits.map((t) => Math.round(t * 1e4) / 1e4))].sort((p, q) => p - q);
    const pts = [a, ...ts.map((t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]), b];
    for (let k = 1; k < pts.length; k++) {
      const u = node(pts[k - 1][0], pts[k - 1][1]), v = node(pts[k][0], pts[k][1]);
      if (u === v) continue;
      const ek = u < v ? `${u}|${v}` : `${v}|${u}`;
      if (edgeIndex.has(ek)) { const e = edges[edgeIndex.get(ek)]; if (s.st.width > e.width) { e.width = s.st.width; e.street = s.st.id; } continue; }
      edgeIndex.set(ek, edges.length);
      edges.push({ a: u, b: v, street: s.st.id, width: s.st.width, cls: s.st.cls, rail: !!s.st.rail, live: true });
    }
  }
  edges.forEach((e, i) => { nodes[e.a].edges.push(i); nodes[e.b].edges.push(i); });

  /* ---- prune dead ends (for finding blocks only) ---- */
  const degree = nodes.map((n) => n.edges.length), queue = [];
  degree.forEach((d, i) => { if (d <= 1) queue.push(i); });
  while (queue.length) {
    const u = queue.pop();
    for (const ei of nodes[u].edges) {
      const e = edges[ei];
      if (!e.live) continue;
      e.live = false;
      const v = e.a === u ? e.b : e.a;
      degree[u]--; degree[v]--;
      if (degree[v] <= 1) queue.push(v);
    }
  }

  /* ---- faces: walk half-edges, turning at each junction to the next edge around it ---- */
  const out = nodes.map(() => []); // outgoing half-edges sorted by angle
  edges.forEach((e, i) => {
    if (!e.live) return;
    out[e.a].push({ h: i * 2, ang: Math.atan2(nodes[e.b].y - nodes[e.a].y, nodes[e.b].x - nodes[e.a].x) });
    out[e.b].push({ h: i * 2 + 1, ang: Math.atan2(nodes[e.a].y - nodes[e.b].y, nodes[e.a].x - nodes[e.b].x) });
  });
  for (const list of out) list.sort((p, q) => p.ang - q.ang);
  const origin = (h) => (h & 1 ? edges[h >> 1].b : edges[h >> 1].a), target = (h) => (h & 1 ? edges[h >> 1].a : edges[h >> 1].b);
  const next = (h) => {
    const v = target(h), list = out[v], twin = h ^ 1, idx = list.findIndex((x) => x.h === twin);
    return list[(idx - 1 + list.length) % list.length].h;
  };
  const used = new Set(), faces = [];
  for (let e = 0; e < edges.length; e++) {
    if (!edges[e].live) continue;
    for (const h0 of [e * 2, e * 2 + 1]) {
      if (used.has(h0)) continue;
      const loop = []; let h = h0, guard = 0;
      do { used.add(h); loop.push(h); h = next(h); } while (h !== h0 && ++guard < 5000);
      if (h !== h0) continue; // a runaway walk: not a face
      const pts = loop.map((x) => [nodes[origin(x)].x, nodes[origin(x)].y]);
      faces.push({ half: loop, pts, area: signedArea(pts) });
    }
  }
  // the unbounded face of each component winds the other way from every bounded one
  let outer = 0;
  for (const f of faces) if (Math.abs(f.area) > Math.abs(outer)) outer = f.area;
  const bounded = faces.filter((f) => Math.sign(f.area) !== Math.sign(outer) && Math.abs(f.area) > 1e-6);
  return { nodes, edges, faces: bounded, allFaces: faces.length, junctions: nodes.filter((n) => n.edges.length >= 3).length };
}

const KERB = 0.7;

/**
 * Turn faces into blocks: inset by the half-widths of the bounding streets, drop what lies in water, on steep ground, off the frame
 * or beyond `maxFace`, and open any block bigger than `maxArea` with a lane across its length.
 * @returns {{blocks: object[], lanes: object[]}} blocks carry `poly`, `area`, `box`, and the ids of the streets around them
 */
export function facesToBlocks(graph, streets, o) {
  const { nodes, edges } = graph, blocks = [], lanes = [];
  const edgeOf = (h) => edges[h >> 1];
  const waterAt = (x, y) => o.isWater(x, y);
  const lanesW = o.laneWidth, wanted = [];
  for (const f of graph.faces) {
    // orient with positive area, keeping each edge's width paired with the edge that follows each vertex
    let pts = f.pts, half = f.half;
    if (f.area < 0) { pts = pts.slice().reverse(); half = half.slice().reverse(); }
    const n = pts.length, dists = [];
    // vertex i of the (possibly reversed) loop starts the edge to vertex i+1: that edge is half[i] forward, or half[n-2-i mod] reversed
    for (let i = 0; i < n; i++) {
      const e = f.area < 0 ? edgeOf(half[(n - 2 - i + n) % n]) : edgeOf(half[i]);
      dists.push(e.width / 2 + KERB);
    }
    const ids = [...new Set(half.map((h) => edgeOf(h).street))].filter((id) => id >= 0 && id < o.realStreets);
    // drop vertices closer than 40 cm to the last kept one (an edge keeps the width of the street it started on)
    const cp = [pts[0]], cd = [dists[0]];
    for (let i = 1; i < n; i++) if (Math.hypot(pts[i][0] - cp.at(-1)[0], pts[i][1] - cp.at(-1)[1]) >= 0.4) { cp.push(pts[i]); cd.push(dists[i]); }
    if (cp.length >= 3) wanted.push({ pts: cp, dists: cd, ids }); 
  }
  const accept = (poly, ids) => {
    const a = polyArea(poly);
    if (a < o.minArea) return;
    const [x0, y0, x1, y1] = bbox(poly);
    if (x0 < o.margin || y0 < o.margin || x1 > o.width - o.margin || y1 > o.height - o.margin) return;
    const c = centroid(poly);
    let wet = 0, steep = 0, n = 0;
    for (let k = 0; k < 24; k++) {
      const x = x0 + ((k * 0.618034 * 7) % 1) * (x1 - x0), y = y0 + ((k * 0.381966 * 11) % 1) * (y1 - y0);
      if (!pointInPoly(x, y, poly)) continue;
      n++; if (waterAt(x, y)) wet++; if (o.slopeAt(x, y) > o.buildableSlope * 1.3) steep++;
    }
    if (!n || wet / n > 0.45) return;
    const box = orientedBox(poly);
    blocks.push({ poly, area: a, cx: c[0], cy: c[1], box, angle: box.a, w: Math.max(box.w, box.h), h: Math.min(box.w, box.h), streets: ids, steep: steep / n > 0.5 });
  };
  const open = (poly, ids, depth) => {
    const a = polyArea(poly);
    if (a <= o.maxArea || depth > 5) { accept(poly, ids); return; }
    const box = orientedBox(poly), ang = box.w >= box.h ? box.a : box.a + Math.PI / 2, nx = Math.cos(ang), ny = Math.sin(ang);
    const along = Math.max(box.w, box.h), t = (o.jitter() - 0.5) * 0.24 * along;
    const px = box.cx + nx * t, py = box.cy + ny * t;
    let A = clipHalfPlane(poly, px, py, nx, ny), B = clipHalfPlane(poly, px, py, -nx, -ny);
    if (A.length < 3 || B.length < 3) { accept(poly, ids); return; }
    // the lane across the block, clipped to its outline
    const dx = -ny, dy = nx, reach = Math.max(box.w, box.h);
    // the longest unbroken run of the cut line that lies inside the block and on dry, unreserved ground
    let p0 = null, p1 = null, runStart = null, runEnd = null, bestLen = 0;
    const closeRun = () => { if (runStart) { const l = Math.hypot(runEnd[0] - runStart[0], runEnd[1] - runStart[1]); if (l > bestLen) { bestLen = l; p0 = runStart; p1 = runEnd; } } runStart = runEnd = null; };
    for (let k = -50; k <= 50; k++) {
      const x = px + dx * (k / 50) * reach, y = py + dy * (k / 50) * reach;
      if (pointInPoly(x, y, poly) && !waterAt(x, y)) { if (!runStart) runStart = [x, y]; runEnd = [x, y]; } else closeRun();
    }
    closeRun();
    if (signedArea(A) < 0) A = A.reverse();
    if (signedArea(B) < 0) B = B.reverse();
    const Ai = insetPolygon(A, lanesW / 2 + KERB * 0.5), Bi = insetPolygon(B, lanesW / 2 + KERB * 0.5);
    if (p0 && p1 && Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) > 4) lanes.push({ pts: [p0, p1], width: lanesW, cls: 1 });
    if (Ai) open(Ai, ids, depth + 1);
    if (Bi) open(Bi, ids, depth + 1);
  };
  for (const w of wanted) {
    const inset = insetPolygon(w.pts, w.dists);
    if (!inset) continue;
    if (polyArea(inset) > o.maxFace) continue; // the ground around the town, not a block
    open(inset, w.ids, 0);
  }
  void streets; void nodes;
  return { blocks, lanes };
}
