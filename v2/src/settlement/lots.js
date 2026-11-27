/**
 * Lots and buildings on the block polygons. Each block is cut again and again across its longer side (recursive half-plane
 * splits) into plots the size the tech level, wealth and density call for. Every built lot then gets a building whose use, footprint
 * and setback follow from where the lot is:
 *
 *  - the street it fronts decides the use (shops and workshops on arterials and corners, houses on side streets, warehouses by the
 *    port, civic buildings on squares) and the building line (shops stand on the line, houses behind a yard that grows with wealth);
 *  - the lot's frontage and depth, the technology and the wealth decide the shape (rectangle, terrace, L-shaped house, courtyard
 *    block, cross-plan church, keep with corner towers, long hall, round tower…);
 *  - a footprint is accepted only if every corner of every part lies inside the lot, dry, clear of every street edge by half its
 *    width, clear of every transport precinct, and not overlapping any building already placed (oriented-box separating axis test).
 *    A shape that fails is shrunk, then replaced by a plain rectangle, then dropped, so nothing overlaps or clips by construction.
 *
 * Every building gets an address counted along the street it faces (odd numbers on one side, even on the other).
 */
import { orientedBox, pointInPoly, clipHalfPlane, signedArea, polyArea, nearestOnSegment, centroid, bbox } from './geom.js';
import { Occupancy, obbOverlap, corners, chooseShape, placeParts, boundsOf, footprintArea } from './buildings.js';
import { clamp } from '../kernel/math.js';

const KERB = 0.7;

/** Nearest street edge to a point, from a bucket grid over the street graph. */
export class StreetIndex {
  constructor(graph, bucket = 40) {
    this.graph = graph; this.bucket = bucket; this.grid = new Map();
    graph.edges.forEach((e, i) => {
      const a = graph.nodes[e.a], b = graph.nodes[e.b];
      const x0 = Math.floor(Math.min(a.x, b.x) / bucket), x1 = Math.floor(Math.max(a.x, b.x) / bucket), y0 = Math.floor(Math.min(a.y, b.y) / bucket), y1 = Math.floor(Math.max(a.y, b.y) / bucket);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) (this.grid.get(`${x},${y}`) ?? this.grid.set(`${x},${y}`, []).get(`${x},${y}`)).push(i);
    });
  }

  /**
   * @param {boolean} real only streets anyone fronts: not the virtual ring that closes the town's edge, nor a railway
   * @returns {{d: number, edge: object, x: number, y: number} | null}
   */
  nearest(x, y, radius = 120, real = false) {
    const { graph, bucket } = this;
    let best = null;
    for (let r = 0; r <= Math.ceil(radius / bucket) && !best; r++) {
      const cx = Math.floor(x / bucket), cy = Math.floor(y / bucket);
      for (let yy = cy - r; yy <= cy + r; yy++) {
        for (let xx = cx - r; xx <= cx + r; xx++) {
          if (Math.max(Math.abs(xx - cx), Math.abs(yy - cy)) !== r) continue;
          for (const i of this.grid.get(`${xx},${yy}`) ?? []) {
            const e = graph.edges[i];
            if (real && (e.cls === 0 || e.rail)) continue;
            const h = nearestOnSegment(x, y, [graph.nodes[e.a].x, graph.nodes[e.a].y], [graph.nodes[e.b].x, graph.nodes[e.b].y]);
            if (!best || h.d < best.d) best = { d: h.d, edge: e, x: h.x, y: h.y };
          }
        }
      }
    }
    return best;
  }

  /** Is a point at least half a street's width plus `gap` from every street edge near it? (the virtual ring does not count) */
  clear(x, y, gap = 0.25) {
    const { graph, bucket } = this, cx = Math.floor(x / bucket), cy = Math.floor(y / bucket);
    for (let yy = cy - 1; yy <= cy + 1; yy++) {
      for (let xx = cx - 1; xx <= cx + 1; xx++) {
        for (const i of this.grid.get(`${xx},${yy}`) ?? []) {
          const e = graph.edges[i];
          if (e.cls === 0) continue;
          const h = nearestOnSegment(x, y, [graph.nodes[e.a].x, graph.nodes[e.a].y], [graph.nodes[e.b].x, graph.nodes[e.b].y]);
          if (h.d < e.width / 2 + gap) return false;
        }
      }
    }
    return true;
  }
}

/** Cut one polygon into lots no larger than ~1.6 × `target`. */
function split(poly, target, rng, out, depth) {
  const box = orientedBox(poly), area = polyArea(poly);
  if (area <= target * 1.6 || depth > 10 || Math.min(box.w, box.h) < 5) { if (area > 4) out.push({ poly, area, box }); return; }
  const ang = box.w >= box.h ? box.a : box.a + Math.PI / 2, nx = Math.cos(ang), ny = Math.sin(ang), along = Math.max(box.w, box.h);
  const t = (rng.next() - 0.5) * 0.2 * along, px = box.cx + nx * t, py = box.cy + ny * t;
  let A = clipHalfPlane(poly, px, py, nx, ny), B = clipHalfPlane(poly, px, py, -nx, -ny);
  if (A.length < 3 || B.length < 3 || polyArea(A) < 3 || polyArea(B) < 3) { out.push({ poly, area, box }); return; }
  if (signedArea(A) < 0) A = A.reverse();
  if (signedArea(B) < 0) B = B.reverse();
  split(A, target, rng, out, depth + 1); split(B, target, rng, out, depth + 1);
}

/** The nine points of a rectangle (corners, edge midpoints, centre) used to test it against water and the like. */
function samples(p) {
  const c = corners(p), pts = [...c, [p.x, p.y]];
  for (let i = 0; i < 4; i++) pts.push([(c[i][0] + c[(i + 1) % 4][0]) / 2, (c[i][1] + c[(i + 1) % 4][1]) / 2]);
  return pts;
}

/**
 * Does a set of parts sit legally? Inside the lot, dry, clear of the streets and of site precincts, and not overlapping a building.
 * Returns '' when it fits, otherwise a short reason (used by the validator's counters and by tests).
 */
export function fits(parts, { lot, water, index, sites, occ }) {
  for (const p of parts) {
    const pts = samples(p);
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i];
      if (lot && !pointInPoly(x, y, lot)) return 'lot';
      if (water(x, y)) return 'water';
      if (i < 5 && index && !index.clear(x, y)) return 'street';
    }
    for (const s of sites ?? []) if (obbOverlap(p, s.rect, 1.2)) return 'site';
  }
  return occ.collides(parts, 0.4) ? 'building' : '';
}

/**
 * @param {object} plan
 * @param {object} S settlement
 * @param {object} o {blocks, streets, index: StreetIndex, rng, tl, materials, water(x,y), sites: [], occ: Occupancy}
 * @returns {{lots: object[], buildings: object[]}}
 */
export function lotsAndBuildings(plan, S, o) {
  const { blocks, streets, index, rng, tl } = o;
  const sites = o.sites ?? [], occ = o.occ ?? new Occupancy(), lots = [], buildings = [];
  const baseTarget = [160, 210, 260, 340, 420][clamp(tl, 0, 4)];
  const estimate = plan.popShown / [5, 5, 6, 5, 4][tl], cap = 26000, fScale = Math.max(1, Math.sqrt(estimate / cap));
  const materials = o.materials;
  const ports = sites.filter((s) => s.type === 'seaport' || s.type === 'riverport' || s.type === 'rail');
  const nearPort = (x, y) => ports.some((s) => Math.hypot(x - s.center[0], y - s.center[1]) < Math.max(s.rect.w, s.rect.h) * 0.5 + 140);
  const cumulative = new Map(); // street id → cumulative lengths along its polyline
  const along = (st, x, y) => {
    let cum = cumulative.get(st.id);
    if (!cum) { cum = [0]; for (let i = 1; i < st.pts.length; i++) cum.push(cum[i - 1] + Math.hypot(st.pts[i][0] - st.pts[i - 1][0], st.pts[i][1] - st.pts[i - 1][1])); cumulative.set(st.id, cum); }
    let best = null;
    for (let i = 1; i < st.pts.length; i++) {
      const h = nearestOnSegment(x, y, st.pts[i - 1], st.pts[i]);
      if (!best || h.d < best.d) { const sx = st.pts[i][0] - st.pts[i - 1][0], sy = st.pts[i][1] - st.pts[i - 1][1]; best = { d: h.d, at: cum[i - 1] + h.t * Math.hypot(sx, sy), side: sx * (y - h.y) - sy * (x - h.x) }; }
    }
    return best;
  };
  const stats = { shapes: {}, rejected: { lot: 0, water: 0, street: 0, site: 0, building: 0 } };

  // blocks from a pinched face can overlap their neighbours a little; wherever they do, the lot belongs to the block that came first
  // (or to an open square), so no two lots, and so no two buildings, ever share ground
  const BCELL = 150, blockGrid = new Map();
  blocks.forEach((blk, j) => { const [x0, y0, x1, y1] = bbox(blk.poly); for (let y = Math.floor(y0 / BCELL); y <= Math.floor(y1 / BCELL); y++) for (let x = Math.floor(x0 / BCELL); x <= Math.floor(x1 / BCELL); x++) (blockGrid.get(`${x},${y}`) ?? blockGrid.set(`${x},${y}`, []).get(`${x},${y}`)).push(j); });
  const claimed = (b, x, y) => {
    for (const j of blockGrid.get(`${Math.floor(x / BCELL)},${Math.floor(y / BCELL)}`) ?? []) {
      const o = blocks[j];
      if (o === b || !(o.open || o.ruined || j < b.id)) continue;
      if (pointInPoly(x, y, o.poly)) return true;
    }
    return false;
  };
  const LOTCELL = 60, lotGrid = new Map(), lotCen = [];
  const lotCells = (poly) => { const [x0, y0, x1, y1] = bbox(poly), out = []; for (let y = Math.floor(y0 / LOTCELL); y <= Math.floor(y1 / LOTCELL); y++) for (let x = Math.floor(x0 / LOTCELL); x <= Math.floor(x1 / LOTCELL); x++) out.push(`${x},${y}`); return out; };
  const registerLot = (i, poly, cen) => { lotCen[i] = cen; for (const k of lotCells(poly)) (lotGrid.get(k) ?? lotGrid.set(k, []).get(k)).push(i); };
  const lotConflict = (poly, cen) => {
    for (const k of lotCells(poly)) for (const i of lotGrid.get(k) ?? []) {
      const o = lots[i];
      if (pointInPoly(cen[0], cen[1], o.poly) || pointInPoly(lotCen[i][0], lotCen[i][1], poly)) return true;
    }
    return false;
  };
  for (const b of blocks) {
    if (b.open || b.ruined) continue;
    const target = Math.max(baseTarget * (0.7 + 0.8 * b.wealth) * (1.25 - 0.4 * b.density), b.area / 300);
    const mine = [];
    split(b.poly, target, rng, mine, 0);
    // cutting a concave block with a straight line can leave a sliver lying across a neighbour: keep the bigger piece wherever two overlap
    mine.sort((p, q) => q.area - p.area);
    for (let i = mine.length - 1; i >= 0; i--) {
      const c = centroid(mine[i].poly);
      if (mine.some((o, k) => { if (k >= i) return false; const co = centroid(o.poly); return pointInPoly(c[0], c[1], o.poly) || pointInPoly(co[0], co[1], mine[i].poly); })) mine.splice(i, 1);
    }
    for (const l of mine) {
      const cen = centroid(l.poly);
      if (!pointInPoly(cen[0], cen[1], b.poly)) continue; // a sliver cut from a pinched block: not a plot
      if (claimed(b, cen[0], cen[1]) || lotConflict(l.poly, cen)) continue; // already another block's, or another lot's, ground
      const lotIndex = lots.length;
      registerLot(lotIndex, l.poly, cen);
      const lot = { block: b.id, poly: l.poly, area: l.area, x: l.box.cx, y: l.box.cy, w: l.box.w, h: l.box.h, a: l.box.a, built: b.built, building: -1 };
      lots.push(lot);
      if (sites.some((s) => pointInPoly(cen[0], cen[1], s.poly))) { lot.site = true; continue; } // inside a precinct: not a plot
      if (!rng.chance(0.35 + 0.65 * b.density)) continue; // an empty plot: yard, garden, ground not yet built on

      // the front: the lot edge nearest a real street, and which of the lot's edges lie along streets (a corner lot has two)
      const poly = l.poly, n = poly.length, edges = [];
      let front = -1, fd = Infinity, fhit = null;
      for (let i = 0; i < n; i++) {
        const a = poly[i], c = poly[(i + 1) % n], len = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (len < 2.5) continue;
        const hit = index.nearest((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, 150, true);
        if (!hit) continue;
        edges.push({ i, len, hit, dx: (c[0] - a[0]) / len, dy: (c[1] - a[1]) / len });
        if (hit.d < fd) { fd = hit.d; front = i; fhit = hit; }
      }
      if (front < 0) continue;
      const frontEdge = edges.find((e) => e.i === front);
      const touching = edges.filter((e) => e.hit.d <= e.hit.edge.width / 2 + KERB + 2.2);
      const corner = touching.length >= 2 && touching.some((e) => Math.abs(e.dx * frontEdge.dy - e.dy * frontEdge.dx) > 0.5);
      const a = poly[front], c = poly[(front + 1) % n], len = frontEdge.len, dx = frontEdge.dx, dy = frontEdge.dy, nx = -dy, ny = dx;
      const frontCls = fhit.edge.cls ?? 1;
      const dCore = Math.hypot(lot.x - plan.core.x, lot.y - plan.core.y), centrality = 1 - Math.min(1, dCore / plan.R);

      // use: what the block is for, then what the frontage says
      let use = b.use === 'Mixed' ? rng.pick(['Residential', 'Residential', 'Commercial', 'Residential', 'Workshop']) : b.use;
      if (use === 'Civic') use = rng.chance(0.3) ? 'Civic' : 'Residential';
      if (use === 'Residential' && tl >= 1) {
        if (frontCls >= 3 && centrality > 0.15 && rng.chance(0.55)) use = 'Commercial'; // shops line the high street
        else if (frontCls >= 2 && corner && rng.chance(0.4)) use = 'Commercial'; // a corner shop on a through street
        else if (frontCls >= 2 && centrality > 0.45 && rng.chance(0.25)) use = 'Commercial';
      } else if (use === 'Commercial' && frontCls <= 1 && centrality < 0.4 && !corner && rng.chance(0.6)) use = 'Residential'; // not on a lane
      if ((use === 'Industrial' || use === 'Workshop') && nearPort(lot.x, lot.y) && rng.chance(0.6)) use = 'Warehouse';

      // setback: shops and workshops on the building line, houses behind a yard
      const setback = use === 'Commercial' || use === 'Workshop' ? (tl >= 3 ? 1.2 : 0.25) : use === 'Residential' ? (tl <= 1 ? 0.8 : 1.2 + b.wealth * 3.2 * (frontCls >= 2 ? 0.5 : 1)) : 1.4 + (tl >= 3 ? 1.5 : 0);
      const front0 = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
      const lotDepth = Math.max(4, depthFromFront(poly, front0, nx, ny) - setback - 0.4);
      let frontage = Math.min(len * 0.94, (use === 'Residential' ? 24 : 40) * fScale + 2);

      let placed = null, shapeName = '';
      for (let tries = 0; tries < 7 && !placed; tries++) {
        const shrink = tries === 0 ? 1 : 0.88 ** tries, plain = tries >= 3;
        const f = Math.max(3, frontage * shrink), d = Math.max(3, lotDepth * shrink);
        const choice = plain
          ? { shape: 'rectangle', parts: [{ u0: -Math.min(f, (6 + b.wealth * 7) * fScale) / 2, v0: 0, w: Math.min(f, (6 + b.wealth * 7) * fScale), h: Math.min(d, (7 + b.wealth * 6) * fScale), round: false }] }
          : chooseShape({ use, tl, wealth: b.wealth, density: b.density, frontage: f, depth: d, lotArea: l.area, frontCls, corner, rng });
        if (fScale > 1.05) for (const p of choice.parts) { p.u0 *= fScale; p.v0 *= fScale; p.w *= fScale; p.h *= fScale; }
        // slide along the front until the footprint fits (corner lots slide toward the corner)
        for (const slide of [0, -0.22, 0.22, -0.4, 0.4]) {
          const O = [front0[0] + dx * len * slide + nx * setback, front0[1] + dy * len * slide + ny * setback];
          const parts = placeParts(choice.parts, O, dx, dy, nx, ny);
          const why = fits(parts, { lot: poly, water: o.water, index, sites, occ });
          if (!why) { placed = { parts, shape: choice.shape }; break; }
          if (tries === 0 && slide === 0) stats.rejected[why]++;
        }
      }
      if (!placed) continue;
      occ.add(placed.parts);
      shapeName = placed.shape; stats.shapes[shapeName] = (stats.shapes[shapeName] ?? 0) + 1;
      const box = boundsOf(placed.parts), area = footprintArea(placed.parts);
      const storeys = clamp(Math.round(1 + b.wealth * (tl >= 3 ? 3 : 1.2) + centrality * (tl >= 2 ? 2.2 : 0.6) + (tl >= 4 ? 1 : 0) + (frontCls >= 3 ? 0.6 : 0) + rng.next() - 0.4), 1, tl >= 4 ? 14 : tl >= 3 ? 8 : tl >= 2 ? 4 : 3);
      const st = streets[fhit.edge.street] ?? null;
      const at = st ? along(st, box.x, box.y) : null;
      const bd = {
        x: box.x, y: box.y, w: box.w, h: box.h, a: box.a, parts: placed.parts, shape: shapeName, area, block: b.id, use, storeys: ['Industrial', 'Warehouse'].includes(use) ? Math.min(storeys, tl >= 3 ? 3 : 2) : storeys,
        built: Math.min(S.year, Math.round(b.built + rng.next() * 18)), lot: lotIndex, district: b.district,
        mat: b.scar?.kind === 'fire' && tl >= 1 ? (tl >= 3 ? 'concrete' : 'stone') : materials[Math.min(materials.length - 1, Math.floor(rng.next() * (b.wealth * 0.8 + 0.3) * materials.length))],
        street: st?.id ?? -1, number: at ? Math.floor(at.at / (Math.max(box.w, 4) + 3)) * 2 + (at.side >= 0 ? 1 : 2) : 0, corner,
      };
      lot.building = buildings.length; lot.use = use;
      buildings.push(bd);
    }
  }
  plan.shapeStats = stats;
  return { lots, buildings };
}

/** How far a polygon extends from a point on its front edge along the inward normal. */
function depthFromFront(poly, [fx, fy], nx, ny) {
  let best = 0;
  for (const [x, y] of poly) best = Math.max(best, (x - fx) * nx + (y - fy) * ny);
  return best;
}
