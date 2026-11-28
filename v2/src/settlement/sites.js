/**
 * Transport and trade sites that take real ground: sea and river ports on the actual shoreline, starports and airports on flat
 * dry land, and rail stations on the line. Each is planned before the streets so the town grows around it, at the size its
 * traffic needs, and reserves its precinct so no street, block or house is laid across it.
 *
 *  - Port: a quay along a straight run of shore with dry ground behind it. Harbours get a landing stage and sheds; TL2 ports piers,
 *    long warehouses, cranes and sidings; TL3–4 a container terminal (gantry cranes, stacks, transit sheds) with a tank farm.
 *    Ships lie alongside at the scale the technology builds them.
 *  - Starport: a landing field of pads on a grid with terminal, tower, hangars, fuel tanks and a fenced perimeter.
 *  - Airport: a runway with parallel taxiway, apron, terminal and hangars, aligned to the prevailing wind.
 *  - Rail station: tracks and platforms along the rail line, a station hall, goods shed and engine shed.
 */
import { surfaceOf } from '../surface/field.js';
import { townVector } from '../surface/siting.js';
import { navigableWidth } from '../network/geometry.js';
import { clamp, lerp } from '../kernel/math.js';
import { railHeadingAt } from '../network/clip.js';
import { pointInPoly, bbox } from './geom.js';
import { corners, obbOverlap } from './buildings.js';
import { builtDensity } from './programme.js';


/** Oriented rectangle polygon (positive area) centred at (cx, cy), `w` along angle `a`. */
export function rectPoly(cx, cy, a, w, h) {
  const c = Math.cos(a), s = Math.sin(a);
  return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([u, v]) => [cx + c * u - s * v, cy + s * u + c * v]);
}

/** What a quay needs: length along the shore and depth of yard behind it, by technology and traffic. */
export function portDims(tl, pop, river, harbour = 1) {
  // the quay a town needs is set by the cargo it moves: tonnes a head a year, the share that goes by water, and what a metre
  // of quay can handle with the gear of the age. So length grows in proportion to population.
  const t = clamp(Math.floor(tl), 0, 4);
  // `harbour` is the town's sea trade against the usual port's: a quiet one lands half as much for its size, a great one more
  const tonnes = pop * [0.3, 0.8, 3, 8, 12][t] * (river ? 0.25 : 0.5) * clamp(0.5 + 0.5 * Math.sqrt(harbour), 0.5, 3);
  let L = clamp(tonnes / [150, 250, 600, 1500, 2500][t], [20, 30, 40, 60, 60][t], river ? [160, 220, 500, 900, 900][t] : [220, 300, 900, 2200, 2200][t]);
  let D = t <= 1 ? clamp(30 + L * 0.2, 28, 70) : t === 2 ? clamp(60 + L * 0.12, 60, 190) : clamp(100 + L * 0.15, 100, 460);
  // a port never swallows its town: cap it at about an eighth of the built area, scaling quay and yard together
  const cap = (pop / builtDensity(tl, pop)) * 0.125, f = Math.min(1, Math.sqrt(cap / (L * D)));
  return { L: Math.max(20, L * f), D: Math.max(20, D * f) };
}

/** The width of the river a town stands on, metres: the planet's own, or for invented ground the one the plan will draw. */
export function townRiverWidth(S, ctx) {
  const { W, town } = ctx;
  if (W && town) {
    const hit = surfaceOf(W).nearestLine('river', townVector(W, town), 2500, 20);
    return hit ? lerp(hit.seg.wa, hit.seg.wb, hit.t) : 0;
  }
  return S.site === 'River' ? clamp(Math.min(Math.sqrt(S.pop / builtDensity(+ctx.world?.tech || 0, S.pop) / Math.PI), 1500) * 0.06, 10, 160) : 0;
}

/** A landing field: pads on a 150 m pitch, a terminal strip, hangars and tanks. Shrinks the pad count to fit `maxSide`. A
 * place of a few hundred people has only a graded landing ground (`field`). */
export function starportDims(pop, maxSide = Infinity) {
  if (pop < 2500) return { pads: 1, cols: 1, rows: 1, fw: 130, fd: 140, field: true };
  let pads = clamp(Math.round(1 + Math.sqrt(pop / 4000)), 1, 28), cols, rows, fw, fd;
  for (;;) { cols = Math.ceil(Math.sqrt(pads * 1.4)); rows = Math.ceil(pads / cols); fw = cols * 150 + 120; fd = rows * 150 + 250; if ((fw <= maxSide && fd <= maxSide) || pads <= 1) break; pads--; }
  return { pads, cols, rows, fw, fd, field: false };
}

/**
 * Which sites will exist, and about how big, so the frame can be made large enough before the ground is built.
 * A sea or river port wherever the town works the water; a starport only where the planet says there is one; an airport for a
 * big modern city; a station where a railway passes through (or a large industrial town has one).
 */
export function siteNeeds(S, ctx, tl) {
  const needs = [];
  const pop = S.pop, roles = ctx.town?.roles ?? [], keys = new Set((S.facilities ?? []).map((f) => f.key));
  if (S.form !== 'terrain') return needs;
  const waterTown = keys.has('docks') || keys.has('port') || roles.includes('major port') || ((S.site === 'Coastal' || S.site === 'Island' || S.site === 'River') && pop >= 300);
  // on a river alone, only one wide enough for the age's vessels gets a port
  const onSea = S.site === 'Coastal' || S.site === 'Island' || !!ctx.town?.coastal;
  if (waterTown && (onSea || townRiverWidth(S, ctx) >= navigableWidth(tl))) needs.push({ type: 'port', extent: portDims(tl, pop, !onSea, ctx.town?.trade?.harbour).L });
  if (roles.includes('starport') || keys.has('pad')) { const d = starportDims(pop); needs.push({ type: 'starport', extent: Math.max(d.fw, d.fd) }); }
  else if (tl >= 3 && S.tier >= 3 && pop > 30000) needs.push({ type: 'airport', extent: clamp(1100 + 300 * Math.log10(pop / 3e4), 1100, 2400) + 160 });
  if (tl >= 2 && pop >= 150 && (railHeading(ctx) || (S.tier >= 3 && pop > 15000))) needs.push({ type: 'rail', extent: 500 });
  return needs;
}

/** The heading (unit vector, y south) of a railway leaving the town, from the planet's road network. */
export function railHeading(ctx) {
  return railHeadingAt(ctx.W, ctx.town);
}

/** Does any of the roads come within `margin` metres of the rectangle? */
function crossesRoad(roads, rect, margin) {
  const c = Math.cos(rect.a), s = Math.sin(rect.a), hw = rect.w / 2 + margin, hh = rect.h / 2 + margin, reach = Math.hypot(hw, hh);
  const local = ([x, y]) => [(x - rect.x) * c + (y - rect.y) * s, -(x - rect.x) * s + (y - rect.y) * c];
  for (const road of roads) {
    for (let i = 1; i < road.pts.length; i++) {
      const a = road.pts[i - 1], b = road.pts[i];
      if (Math.min(a[0], b[0]) > rect.x + reach || Math.max(a[0], b[0]) < rect.x - reach || Math.min(a[1], b[1]) > rect.y + reach || Math.max(a[1], b[1]) < rect.y - reach) continue;
      const p = local(a), q = local(b);
      let t0 = 0, t1 = 1;
      for (const [d, from, half] of [[q[0] - p[0], p[0], hw], [q[1] - p[1], p[1], hh]]) {
        if (Math.abs(d) < 1e-9) { if (Math.abs(from) > half) { t0 = 2; break; } continue; }
        let u = (-half - from) / d, v = (half - from) / d;
        if (u > v) [u, v] = [v, u];
        t0 = Math.max(t0, u); t1 = Math.min(t1, v);
      }
      if (t0 <= t1) return true;
    }
  }
  return false;
}

/**
 * Plan the sites. Returns them with `reserved` (a raster of cells they take) so street growth, routing and block formation avoid them.
 * @param {object} plan {width,height,grid,cs,R,core,tl}
 * @param {object} S
 * @param {object} o {ctx, water, slope, buildableSlope, rng, exits, roads, roadWidth}: no site is placed over a road
 */
export function planSites(plan, S, o) {
  const { width, height, grid, cs, core, tl } = plan;
  const { water, slope, rng, ctx } = o;
  const reserved = new Uint8Array(grid.n), sites = [];
  const needs = siteNeeds(S, ctx, tl);
  const inFrame = (x, y, m) => x > m && y > m && x < width - m && y < height - m;
  const waterAt = (x, y) => { const i = grid.at(x, y); return i < 0 || water[i] > 0; };
  const slopeAt = (x, y) => slope[grid.near(x, y)];
  const reservedAt = (x, y) => { const i = grid.at(x, y); return i >= 0 && reserved[i] > 0; };
  const blocksRoad = (rect) => crossesRoad(o.roads ?? [], rect, (o.roadWidth ?? 10) / 2 + 6);
  /** Mark the cells a precinct covers (a margin of a cell all round) and level them: a site is graded flat before it is built. */
  /** Dredge a port's berth and reclaim its yard, so the quay is a straight line on real water. */
  const grade = (site) => {
    const [x0, y0, x1, y1] = bbox(site.poly);
    grid.box(x0 - cs * 4, y0 - cs * 4, x1 + cs * 4, y1 + cs * 4, (i) => {
      const px = grid.x[i], py = grid.y[i];
      if (pointInPoly(px, py, site.poly) || nearRect(px, py, site.rect, cs * 0.75)) { if (water[i]) { water[i] = 0; if (o.elev) o.elev[i] = 1; } }
      else if (nearRect(px, py, site.dredge, 0) && !reserved[i]) { water[i] = Math.max(water[i], 1); if (o.elev) o.elev[i] = Math.min(o.elev[i], -4); }
    });
  };
  const reserve = (poly, rect, level) => {
    const [x0, y0, x1, y1] = bbox(poly), cells = [];
    grid.box(x0 - cs, y0 - cs, x1 + cs, y1 + cs, (i) => {
      const px = grid.x[i], py = grid.y[i];
      if (pointInPoly(px, py, poly) || nearRect(px, py, rect, Math.max(cs * 0.75, 9))) { reserved[i] = 1; if (!water[i]) cells.push(i); }
    });
    if (o.elev && cells.length) {
      let z = 0; for (const i of cells) z += o.elev[i];
      z = level ?? z / cells.length;
      for (const i of cells) { o.elev[i] = z; slope[i] = Math.min(slope[i], 0.004); }
    }
  };
  // the ground the town can get to without putting to sea (a river it may bridge): a site is no use on any other
  const reach = new Uint8Array(grid.n), walk = [grid.near(core.x, core.y)];
  reach[walk[0]] = 1;
  while (walk.length) {
    const c = walk.pop();
    for (let k = 0; k < 6; k++) { const j = grid.nbr[c * 6 + k]; if (j >= 0 && !reach[j] && water[j] !== 1) { reach[j] = 1; walk.push(j); } }
  }
  const flatDry = (poly, maxSlope) => {
    // a later site never builds over an earlier one's gate, and leaves a road's width between precincts
    const footprint = rectFromPoly(poly);
    if (blocksRoad(footprint) || !reach[grid.near(footprint.x, footprint.y)]) return false;
    if (sites.some((s) => nearRect(s.gate[0], s.gate[1], footprint, 24) || obbOverlap(footprint, s.rect, 28))) return false;
    const [x0, y0, x1, y1] = bbox(poly);
    let n = 0, bad = 0, sl = 0;
    for (let k = 0; k < 90; k++) {
      const x = x0 + ((k * 0.618034 * 13) % 1) * (x1 - x0), y = y0 + ((k * 0.381966 * 17) % 1) * (y1 - y0);
      if (!pointInPoly(x, y, poly)) continue;
      n++; sl += slopeAt(x, y);
      if (waterAt(x, y) || reservedAt(x, y) || !inFrame(x, y, cs * 3)) bad++;
    }
    if (!(n > 4 && bad === 0 && sl / n <= maxSlope)) return false;
    // the samples can step over a stream, so every hex under the site is looked at: no site is laid across a river, and only
    // a scrap of other water (a marsh pool, a notch of shore) may be filled in for one
    let hexes = 0, pools = 0, river = false;
    grid.box(x0, y0, x1, y1, (i) => {
      if (river || !pointInPoly(grid.x[i], grid.y[i], poly)) return;
      hexes++;
      if (water[i] === 2) river = true; else if (water[i]) pools++;
    });
    return !river && pools <= hexes * 0.06;
  };
  const built = (f) => Math.round(S.founded + S.age * f);

  for (const need of needs) {
    let site = null;
    if (need.type === 'port') site = planPort(plan, S, { ...o, waterAt, slopeAt, reservedAt, inFrame, flatDry, built, blocksRoad, reach });
    else if (need.type === 'starport') site = planStarport(plan, S, { ...o, waterAt, reservedAt, flatDry, built });
    else if (need.type === 'airport') site = planAirport(plan, S, { ...o, waterAt, reservedAt, flatDry, built });
    else if (need.type === 'rail') site = planRail(plan, S, { ...o, waterAt, reservedAt, flatDry, built });
    if (!site) continue;
    site.rect = rectFromPoly(site.poly);
    if (nearRect(core.x, core.y, site.rect, 22)) continue; // the town's founding point is never inside a precinct
    site.id = sites.length;
    if (site.dredge) grade(site);
    reserve(site.poly, site.rect, site.level);
    // whatever the grading left in water or off the frame is struck from the plan
    site.buildings = site.buildings.filter((b) => b.parts.every((p) => corners(p).every(([x, y]) => !waterAt(x, y) && inFrame(x, y, 0))));
    // a vessel must float: ships whose hull would rest on land (a bulging shore) are not drawn
    if (site.type === 'seaport' || site.type === 'riverport') {
      site.ships = site.ships.filter((sh) => [[0, 0], [sh.w / 2 - 2, 0], [-sh.w / 2 + 2, 0], [0, sh.h / 2 - 1], [0, -sh.h / 2 + 1]].every(([u, v]) => { const x = sh.x + Math.cos(sh.a) * u - Math.sin(sh.a) * v, y = sh.y + Math.sin(sh.a) * u + Math.cos(sh.a) * v; return waterAt(x, y) || nearRect(x, y, site.berth, 0); }));
    }
    sites.push(site);
  }
  void core; void height; void rng;
  return { sites, reserved };
}

/** The oriented rectangle {x, y, w, h, a} of a four-cornered polygon. */
export function rectFromPoly(p) {
  const w = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]), h = Math.hypot(p[2][0] - p[1][0], p[2][1] - p[1][1]);
  return { x: (p[0][0] + p[2][0]) / 2, y: (p[0][1] + p[2][1]) / 2, w, h, a: Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]) };
}

/** Is the point within `m` metres of the rectangle? */
export function nearRect(x, y, r, m = 0) {
  const c = Math.cos(-r.a), s = Math.sin(-r.a), dx = x - r.x, dy = y - r.y, u = dx * c - dy * s, v = dx * s + dy * c;
  return Math.abs(u) <= r.w / 2 + m && Math.abs(v) <= r.h / 2 + m;
}

/* ---------- ports ---------- */

function planPort(plan, S, o) {
  const { grid, cs, core, tl, R } = plan, { water, rng, waterAt, flatDry, inFrame, built } = o;
  const pop = S.pop;
  // shoreline: dry hexes touching water
  const shore = [], wetCell = (j) => water[j] > 0;
  for (let i = 0; i < grid.n; i++) if (!water[i] && o.reach[i] && grid.interior(i) && grid.touches(i, wetCell)) shore.push(i);
  if (!shore.length) return null;
  // where there is sea or lake shore the port is on it; a river is used only where there is nothing else and it is navigable
  const open = shore.filter((i) => grid.touches(i, (j) => water[j] === 1) && !grid.touches(i, (j) => water[j] === 2));
  const river = !open.length;
  if (river && townRiverWidth(S, o.ctx) < navigableWidth(tl)) return null;
  const berths = river ? shore : open;
  const { L: Lr, D } = portDims(tl, pop, river, o.ctx.town?.trade?.harbour);
  // The quay is a straight edge laid along the shore, and the harbour is graded to fit it: the berth in front is dredged, the yard
  // behind reclaimed, as real harbours are. So what matters in choosing the place is how much dry land lies behind a stretch of
  // shore and how much open water in front of it.
  const seaDepth = river ? cs * 1.4 : cs * 3.2;
  const probe = (cx, cy, tx, ty, ox, oy, len, dep) => {
    let land = 0, nl = 0, sea = 0, ns = 0;
    for (let i = 0; i < 9; i++) {
      const u = -len / 2 + (len * (i + 0.5)) / 9;
      for (let j = 0; j < 5; j++) {
        const vi = ((j + 0.5) / 5) * dep, vs = cs * 0.6 + ((j + 0.5) / 5) * (seaDepth - cs * 0.6);
        const xi = cx + tx * u - ox * vi, yi = cy + ty * u - oy * vi, xs = cx + tx * u + ox * vs, ys = cy + ty * u + oy * vs;
        nl++; if (inFrame(xi, yi, cs * 2) && !waterAt(xi, yi) && !o.reservedAt(xi, yi) && o.slopeAt(xi, yi) < o.buildableSlope) land++;
        ns++; if (inFrame(xs, ys, cs * 2) && waterAt(xs, ys)) sea++;
      }
    }
    return { land: land / nl, sea: sea / ns };
  };
  // A quay is straight and a river is not: along a river the bank must really run straight for the quay's length, or building
  // it would fill the channel in. Found by feeling for the water's edge at points along it.
  const straightBank = (px, py, tx, ty, ox, oy, len) => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i <= 12; i++) {
      const u = -len / 2 + (len * i) / 12;
      let v = -cs * 4;
      while (v <= cs * 4 && !waterAt(px + tx * u + ox * v, py + ty * u + oy * v)) v += cs / 2;
      if (v > cs * 4) return false;
      lo = Math.min(lo, v); hi = Math.max(hi, v);
    }
    return hi - lo <= Math.max(cs * 2.5, 30);
  };
  let best = null;
  for (const at of berths.filter((_, i) => i % 3 === 0)) {
    const px = grid.x[at], py = grid.y[at];
    // outward (toward the water) direction from the water hexes within a few cells
    let ox = 0, oy = 0;
    grid.within(px, py, cs * 4.5, (j) => { if (water[j]) { ox += (grid.x[j] - px) / cs; oy += (grid.y[j] - py) / cs; } });
    const ol = Math.hypot(ox, oy);
    if (ol < 1e-6) continue;
    ox /= ol; oy /= ol;
    const tx = -oy, ty = ox; // along the shore
    for (const frac of river ? [1, 0.7, 0.45, 0.28, 0.16] : [1, 0.7, 0.45]) {
      const len = Lr * frac, dep = D * Math.max(0.7, frac);
      const rect = { x: px - ox * (dep / 2), y: py - oy * (dep / 2), w: len, h: dep, a: Math.atan2(ty, tx) };
      if (nearRect(core.x, core.y, rect, 24) || o.blocksRoad(rect)) continue; // the founding point and the roads stay out of the yard
      const { land, sea } = probe(px, py, tx, ty, ox, oy, len, dep);
      if (land < 0.62 || sea < 0.6) continue;
      if (river && !straightBank(px, py, tx, ty, ox, oy, len)) continue;
      const dist = Math.hypot(px - core.x, py - core.y);
      const score = 0.45 * land + 0.25 * sea + 0.55 * frac + 0.25 * (1 - Math.min(1, dist / (R * 1.8)));
      if (!best || score > best.score) best = { score, cx: px, cy: py, tx, ty, ox, oy, len, dep };
      break; // the longest quay that fits here
    }
  }
  if (!best) return null;
  const { cx: sx0, cy: sy0, tx, ty, ox, oy } = best;
  const len = best.len, dep = best.dep;
  // slide the quay line to the median shoreline along its length so the dredging and reclaiming stay small
  const shoreAt = (u) => { for (let v = -cs * 3; v <= cs * 3; v += cs / 4) if (!waterAt(sx0 + tx * u - ox * v, sy0 + ty * u - oy * v)) return v; return 0; };
  const offs = []; for (let i = 0; i < 12; i++) offs.push(shoreAt(-len / 2 + (len * (i + 0.5)) / 12));
  offs.sort((p, q) => p - q);
  const median = offs[Math.floor(offs.length / 2)];
  // sliding must not carry the yard across a road or a railway: the place first chosen was clear of them
  const slid = { x: sx0 - ox * (median + dep / 2), y: sy0 - oy * (median + dep / 2), w: len, h: dep, a: Math.atan2(ty, tx) };
  const shift = o.blocksRoad(slid) ? 0 : median;
  const cx = sx0 - ox * shift, cy = sy0 - oy * shift;
  const a = Math.atan2(ty, tx), inx = -ox, iny = -oy; // inland unit vector
  // local frame: u along the quay (centred), v inland from the quay edge; the precinct is len × dep
  const P = (u, v) => [cx + tx * u + inx * v, cy + ty * u + iny * v];
  const poly = [P(-len / 2, 0), P(len / 2, 0), P(len / 2, dep), P(-len / 2, dep)];
  // orient polygon so its signed area is positive
  const site = {
    type: river ? 'riverport' : 'seaport', name: river ? 'River wharf' : tl <= 1 ? 'Harbour' : tl === 2 ? 'Docks' : 'Container terminal', poly: positive(poly), aprons: [], lines: [], buildings: [], ships: [],
    gate: P(0, dep + 24), roadName: river ? 'Wharf Road' : 'Port Road', level: 3, dredge: { x: P(0, -(seaDepth + cs * 0.9) / 2)[0], y: P(0, -(seaDepth + cs * 0.9) / 2)[1], w: len, h: Math.max(1, seaDepth - cs * 0.9), a }, reclaim: true, berth: { x: P(0, -seaDepth / 2)[0], y: P(0, -seaDepth / 2)[1], w: len, h: seaDepth, a }, stats: { quayM: Math.round(len), depthM: Math.round(dep), areaM2: Math.round(len * dep) }, center: P(0, dep / 2),
  };
  site.lines.push({ kind: 'quay', pts: [P(-len / 2, -0.3), P(len / 2, -0.3)], width: tl >= 3 ? 3 : 2.2 });
  const piece = (u, v, w, h, use, extra = {}) => { // an oriented building w (along the quay) × h (inland) at local (u, v) centre
    const [x, y] = P(u, v);
    return { x, y, w, h, a, parts: [{ x, y, w, h, a, round: !!extra.round }], use, storeys: extra.storeys ?? 1, built: built(0.04), mat: extra.mat ?? 'timber', shape: extra.shape ?? 'rectangle', site: site.type, block: -1, lot: -1, district: -1, ...extra.more };
  };
  const ship = (u, v, w, h, kind) => { const [x, y] = P(u, v); site.ships.push({ x, y, w, h, a, kind }); };
  const free = (u0, u1) => u1 - u0;
  // the layout follows what the plot can hold: a container terminal needs a deep yard and a long quay, a dock a modest one
  const layout = tl >= 3 && dep >= 130 && len >= 220 ? 3 : tl >= 2 && dep >= 90 && len >= 120 ? 2 : 1;
  const apron = layout === 3 ? 30 : layout === 2 ? 16 : 8;
  site.aprons.push({ poly: positive([P(-len / 2, 0), P(len / 2, 0), P(len / 2, apron), P(-len / 2, apron)]), kind: 'apron' });
  if (layout === 1) {
    const jetties = clamp(Math.round(len / 70), 1, 4);
    for (let i = 0; i < jetties; i++) { const u = -len / 2 + (len * (i + 0.5)) / jetties, jl = 18 + rng.next() * 16; site.aprons.push({ poly: positive([P(u - 2, 0), P(u + 2, 0), P(u + 2, -jl), P(u - 2, -jl)]), kind: 'pier' }); ship(u + 6, -jl * 0.5, 5 + rng.next() * 3, 2.2 + rng.next(), 'boat'); if (rng.chance(0.5)) ship(u - 6.5, -jl * 0.7, 6 + rng.next() * 4, 2.4, 'boat'); }
    for (let u = -len / 2 + 8; u < len / 2 - 26; u += 15 + rng.next() * 4) site.buildings.push(piece(u, apron + 9, 9 + rng.next() * 5, 7 + rng.next() * 3, 'Warehouse', { shape: 'shed' }));
    site.buildings.push(piece(len / 2 - 12, apron + 22 < dep ? apron + 22 : dep - 8, 11, 8, 'Commercial', { shape: 'customs house', storeys: 2 }));
  } else if (layout === 2) {
    const piers = clamp(Math.round(len / 140), 1, 6);
    for (let i = 0; i < piers; i++) {
      const u = -len / 2 + (len * (i + 0.5)) / piers, pl = 55 + rng.next() * 50;
      site.aprons.push({ poly: positive([P(u - 7, 0), P(u + 7, 0), P(u + 7, -pl), P(u - 7, -pl)]), kind: 'pier' });
      ship(u + 16, -pl * 0.55, 42 + rng.next() * 30, 9 + rng.next() * 3, 'steamer'); if (rng.chance(0.7)) ship(u - 16, -pl * 0.45, 36 + rng.next() * 25, 8.5 + rng.next() * 3, 'sailing ship');
    }
    ship(-len / 2 + 20, -26, 30, 8, 'sailing ship');
    const wh = Math.max(14, Math.min(70 + rng.next() * 30, dep - apron - 34));
    for (let u = -len / 2 + 14; u < len / 2 - 40; u += 36) site.buildings.push(piece(u, apron + 8 + wh / 2, 24, wh, 'Warehouse', { shape: 'warehouse', mat: 'brick', storeys: 2 }));
    for (let u = -len / 2 + 30; u < len / 2 - 30; u += 90) site.buildings.push(piece(u, 4, 5, 4, 'Transport', { shape: 'crane', mat: 'steel' }));
    site.lines.push({ kind: 'track', pts: [P(-len / 2, apron - 5), P(len / 2, apron - 5)], width: 1.6 });
    site.buildings.push(piece(len / 2 - 14, dep - 12, 18, 12, 'Commercial', { shape: 'customs house', mat: 'brick', storeys: 3 }));
  } else {
    // container terminal: gantry cranes on the quay, stacks behind, transit sheds at the rear, tank farm at one end
    const cranes = clamp(Math.floor(len / 70), 1, 18);
    for (let i = 0; i < cranes; i++) site.buildings.push(piece(-len / 2 + (len * (i + 0.5)) / cranes, 5, 32, 10, 'Transport', { shape: 'gantry crane', mat: 'steel' }));
    let u = -len / 2 + 30, berth = 0;
    while (u + 180 < len / 2 && berth < 6) { const sl = 160 + rng.next() * 140; ship(u + sl / 2, -20, sl, 30 + rng.next() * 12, 'container ship'); u += sl + 25; berth++; }
    const stackV0 = apron + 14, stackV1 = dep - 70, rows = Math.max(0, Math.floor((stackV1 - stackV0) / 40));
    let stacks = 0;
    for (let r = 0; r < rows && stacks < 700; r++) for (let su = -len / 2 + 20; su + 62 < len / 2 - 90 && stacks < 700; su += 74) { site.buildings.push(piece(su + 31, stackV0 + r * 40 + 8.5, 62, 17, 'Stack', { shape: 'container stack', mat: 'steel', more: { stack: true } })); stacks++; }
    for (let su = -len / 2 + 90; su + 110 < len / 2 - 90; su += 140) site.buildings.push(piece(su + 55, dep - 30, 110, 34, 'Warehouse', { shape: 'transit shed', mat: 'steel', storeys: 1 }));
    // the tank farm at the far end, two columns of tanks
    const tankRows = Math.max(0, Math.floor((dep - 60 - apron - 40) / 50)), tanks = Math.min(clamp(Math.round(len / 300), 2, 8), tankRows * 2);
    for (let i = 0; i < tanks; i++) { const r = 24 + (i % 3) * 3; site.buildings.push(piece(len / 2 - 28 - (i % 2) * 36, apron + 40 + Math.floor(i / 2) * 50, r, r, 'Utility', { shape: 'storage tank', round: true, mat: 'steel' })); }
    site.buildings.push(piece(-len / 2 + 40, dep - 12, 40, 18, 'Commercial', { shape: 'port office', mat: 'glass and steel', storeys: 4 }));
    site.lines.push({ kind: 'track', pts: [P(-len / 2, dep - 55), P(len / 2, dep - 55)], width: 2 });
  }
  void free;
  return site;
}

const positive = (poly) => { let s = 0; for (let i = 0, n = poly.length; i < n; i++) { const a = poly[i], b = poly[(i + 1) % n]; s += a[0] * b[1] - b[0] * a[1]; } return s < 0 ? poly.slice().reverse() : poly; };

/* ---------- places on flat dry ground ---------- */

/** Find a spot for a w × h rectangle on flat dry ground clear of the core and other sites, preferring the direction of `prefer`. */
function findFlat(plan, o, w, h, { prefer, minDist, maxSlope = 0.035, angleFor }) {
  const { core, R, width, height } = plan;
  let best = null;
  const half = Math.hypot(w, h) / 2;
  // the ground is graded level once a site is chosen, so a modest natural slope is acceptable; try the flattest places first
  for (const slopeLimit of [maxSlope, maxSlope * 2, maxSlope * 4, maxSlope * 8]) {
    for (let ring = 0; ring < 7; ring++) {
      const dist = Math.max(minDist, R * 0.9 + half * 0.7) + ring * Math.max(60, half * 0.35);
      for (let k = 0; k < 28; k++) {
        const dir = (k / 28) * Math.PI * 2 + ring * 0.11, cx = core.x + Math.cos(dir) * dist, cy = core.y + Math.sin(dir) * dist;
        const a = angleFor ? angleFor(dir) : dir + Math.PI / 2;
        const poly = rectPoly(cx, cy, a, w, h);
        const pref = prefer ? Math.cos(dir - Math.atan2(prefer[1], prefer[0])) : 0;
        const score = pref * 40 - ring * 25 + (cx > 0 && cy > 0 && cx < width && cy < height ? 0 : -999);
        // the ground is only examined for a spot that would be an improvement: examining it is the costly part
        if ((!best || score > best.score) && o.flatDry(poly, slopeLimit)) best = { score, cx, cy, a, poly, dir };
      }
      if (best) break;
    }
    if (best) break;
  }
  return best;
}

function planStarport(plan, S, o) {
  const { tl, width, height, core } = plan, { rng, built } = o;
  const maxSide = Math.min(width, height) * 0.46;
  const pitch = 150;
  let { pads, cols, rows, fw, fd, field } = starportDims(S.pop, maxSide);
  fw = Math.min(fw, maxSide); fd = Math.min(fd, maxSide);
  const spot = findFlat(plan, o, fw, fd, { prefer: o.exits?.[0], minDist: plan.R * 1.0 });
  if (!spot) return null;
  const { cx, cy, a } = spot, c = Math.cos(a), s = Math.sin(a), P = (u, v) => [cx + c * u - s * v, cy + s * u + c * v];
  const site = { type: 'starport', name: field ? 'Landing ground' : 'Starport', poly: positive(spot.poly), aprons: [{ poly: positive(rectPoly(cx, cy, a, fw - 40, fd - 40)), kind: 'apron' }], lines: [{ kind: 'fence', pts: [...spot.poly, spot.poly[0]], width: 1 }], buildings: [], ships: [], gate: P(0, fd / 2 + 24), roadName: 'Starport Way', center: [cx, cy], stats: { pads, fieldM2: Math.round(fw * fd), padDiameterM: field ? 50 : 70 } };
  const piece = (u, v, w, h, use, extra = {}) => { const [x, y] = P(u, v); return { x, y, w, h, a, parts: [{ x, y, w, h, a, round: !!extra.round }], use, storeys: extra.storeys ?? 1, built: built(0.1), mat: extra.mat ?? 'concrete', shape: extra.shape ?? 'rectangle', site: 'starport', block: -1, lot: -1, district: -1 }; };
  // a minimal starport: a flat landing zone, a control hut, a hydrogen pump and a store; no towers and no terminal
  if (field) {
    site.buildings.push(piece(0, -8, 50, 50, 'Pad', { shape: 'landing ground', round: true }));
    if (rng.chance(0.4)) site.ships.push({ x: P(0, -8)[0], y: P(0, -8)[1], w: 26, h: 26, a, kind: 'shuttle' });
    site.buildings.push(piece(-fw / 2 + 24, fd / 2 - 18, 18, 10, 'Warehouse', { shape: 'store shed', mat: 'steel' }));
    site.buildings.push(piece(0, fd / 2 - 16, 7, 6, 'Transport', { shape: 'control hut', mat: 'steel' }));
    site.buildings.push(piece(fw / 2 - 20, fd / 2 - 18, 8, 8, 'Utility', { shape: 'hydrogen pump', round: true, mat: 'steel' }));
    return site;
  }
  let placed = 0;
  for (let r = 0; r < rows && placed < pads; r++) for (let q = 0; q < cols && placed < pads; q++, placed++) {
    const u = -fw / 2 + 60 + pitch / 2 + q * pitch, v = -fd / 2 + 60 + pitch / 2 + r * pitch;
    site.buildings.push(piece(u, v, 70, 70, 'Pad', { shape: 'landing pad', round: true }));
    if (rng.chance(0.3 + 0.3 * (tl >= 4))) site.ships.push({ x: P(u, v)[0], y: P(u, v)[1], w: 38, h: 38, a, kind: 'shuttle' });
  }
  const tw = Math.min(fw - 60, 90 + pads * 6);
  site.buildings.push(piece(0, fd / 2 - 40, tw, 46, 'Transport', { shape: 'terminal', storeys: 3, mat: 'glass and steel' }));
  site.buildings.push(piece(tw / 2 + 24, fd / 2 - 40, 14, 14, 'Transport', { shape: 'control tower', round: true, storeys: 8 }));
  for (let i = 0; i < clamp(Math.round(pads / 3), 1, 6); i++) site.buildings.push(piece(-fw / 2 + 50 + i * 76, fd / 2 - 100, 60, 40, 'Warehouse', { shape: 'hangar', mat: 'steel' }));
  for (let i = 0; i < 4; i++) site.buildings.push(piece(fw / 2 - 40, -fd / 2 + 40 + i * 38, 22, 22, 'Utility', { shape: 'fuel tank', round: true, mat: 'steel' }));
  void core;
  return site;
}

function planAirport(plan, S, o) {
  const { width, height, core } = plan, { rng, built, ctx } = o;
  const len = clamp(1100 + 300 * Math.log10(S.pop / 3e4), 1100, 2400), L = Math.min(len, Math.min(width, height) * 0.62), wide = 300;
  // aligned with the prevailing wind where the planet knows it
  let windAngle = null;
  if (ctx.W && ctx.town) { const u = ctx.W.windU?.[ctx.town.cell] ?? 0, v = -(ctx.W.windV?.[ctx.town.cell] ?? 0); if (Math.hypot(u, v) > 0.05) windAngle = Math.atan2(v, u); }
  const spot = findFlat(plan, o, L + 160, wide, { prefer: o.exits?.[1] ?? o.exits?.[0], minDist: plan.R * 1.05, maxSlope: 0.03, angleFor: (dir) => { const a = windAngle ?? dir + Math.PI / 2; return Math.sin(a - dir) >= 0 ? a : a + Math.PI; } });
  if (!spot) return null;
  const { cx, cy, a } = spot, c = Math.cos(a), s = Math.sin(a), P = (u, v) => [cx + c * u - s * v, cy + s * u + c * v];
  const site = { type: 'airport', name: 'Airport', poly: positive(spot.poly), aprons: [{ poly: positive(rectPoly(...P(0, 90), a, 330, 70)), kind: 'apron' }], lines: [], buildings: [], ships: [], gate: P(0, wide / 2 + 24), roadName: 'Airport Road', center: [cx, cy], stats: { runwayM: Math.round(L), runwayWidthM: 45 } };
  site.lines.push({ kind: 'runway', pts: [P(-L / 2, -60), P(L / 2, -60)], width: 45 }, { kind: 'taxiway', pts: [P(-L / 2 + 80, -10), P(L / 2 - 80, -10)], width: 15 }, { kind: 'taxiway', pts: [P(-90, -10), P(-90, 90)], width: 15 }, { kind: 'fence', pts: [...spot.poly, spot.poly[0]], width: 1 });
  const piece = (u, v, w, h, use, extra = {}) => { const [x, y] = P(u, v); return { x, y, w, h, a, parts: [{ x, y, w, h, a, round: !!extra.round }], use, storeys: extra.storeys ?? 1, built: built(0.7), mat: 'concrete', shape: extra.shape ?? 'rectangle', site: 'airport', block: -1, lot: -1, district: -1 }; };
  site.buildings.push(piece(0, 120, 110, 32, 'Transport', { shape: 'terminal', storeys: 2 }), piece(70, 120, 12, 12, 'Transport', { shape: 'control tower', round: true, storeys: 6 }));
  for (let i = 0; i < 3; i++) site.buildings.push(piece(-150 - i * 62, 108, 52, 36, 'Warehouse', { shape: 'hangar' }));
  site.ships.push({ x: P(-30, 78)[0], y: P(-30, 78)[1], w: 38, h: 36, a, kind: 'airliner' }, { x: P(30, 78)[0], y: P(30, 78)[1], w: 34, h: 32, a, kind: 'airliner' });
  void rng; void core;
  return site;
}

function planRail(plan, S, o) {
  const { tl, R, core, width, height } = plan, { rng, built, ctx } = o;
  const heading = railHeading(ctx) ?? o.exits?.[0] ?? [1, 0];
  const a = Math.atan2(heading[1], heading[0]);
  const tracks = clamp(Math.round(Math.log10(S.pop + 10) * 1.5) - 2, 1, 10), platL = clamp(70 + 30 * tracks, 100, tl >= 4 ? 330 : 250), pw = tracks * 6.5 + 60, pl = platL + 240;
  const nx = -Math.sin(a), ny = Math.cos(a);
  let spot = null;
  const beside = pw / 2 + (o.roadWidth ?? 10) / 2 + 7; // centre of the yard from the running line
  // beside the railway, at the end where the lines stop (the network's station for this town)
  const lines = (o.roads ?? []).filter((r) => r.cls >= 3 && !r.invented);
  const far = (p) => Math.hypot(p[0] - core.x, p[1] - core.y);
  const end = lines.flatMap((r) => [r.pts[0], r.pts.at(-1)]).reduce((best, p) => (!best || far(p) < far(best) ? p : best), null);
  const along = [];
  for (const road of lines) {
    for (let i = 1; i < road.pts.length; i++) {
      const [x0, y0] = road.pts[i - 1], [x1, y1] = road.pts[i], len = Math.hypot(x1 - x0, y1 - y0), la = Math.atan2(y1 - y0, x1 - x0);
      for (let d = 0; d < len; d += 60) {
        const px = x0 + ((x1 - x0) * d) / len, py = y0 + ((y1 - y0) * d) / len;
        // a yard half its length out from the end of the line ends where the line does, and reaches no further into town
        const out = Math.hypot(px - end[0], py - end[1]);
        if (far([px, py]) <= R * 1.4 + pl / 2 || out < pl) along.push({ px, py, la, d: Math.abs(out - pl / 2) + (far([px, py]) < far(end) ? pl : 0) });
      }
    }
  }
  along.sort((p, q) => p.d - q.d);
  for (const limit of [0.05, 0.12, 0.3]) {
    for (const { px, py, la } of along) {
      for (const side of [1, -1]) {
        const cx = px - Math.sin(la) * beside * side, cy = py + Math.cos(la) * beside * side, poly = rectPoly(cx, cy, la, pl, pw);
        if (!spot && o.flatDry(poly, limit) && !nearRect(core.x, core.y, rectFromPoly(poly), 24)) spot = { cx, cy, poly, a: la };
      }
      if (spot) break;
    }
    if (spot) break;
    for (const off of [0, 1, -1, 2, -2, 3, -3, 4, -4]) for (const dist of [0.3, 0.45, 0.6, 0.2, 0.8, 1.0, 1.3, -0.4, -0.7, -1.0, 1.6]) {
      const cx = core.x + heading[0] * R * dist + nx * (pw / 2 + 26) * off, cy = core.y + heading[1] * R * dist + ny * (pw / 2 + 26) * off, poly = rectPoly(cx, cy, a, pl, pw);
      if (!spot && o.flatDry(poly, limit) && !nearRect(core.x, core.y, rectFromPoly(poly), 24)) spot = { cx, cy, poly };
    }
    if (spot) break;
  }
  if (!spot) return null;
  const { cx, cy } = spot, line = spot.a ?? a;
  const angle = -Math.sin(line) * (cx - core.x) + Math.cos(line) * (cy - core.y) >= 0 ? line : line + Math.PI; // the station hall faces the town
  const c = Math.cos(angle), s = Math.sin(angle), P = (u, v) => [cx + c * u - s * v, cy + s * u + c * v];
  const site = { type: 'rail', name: tl >= 4 ? 'Maglev station' : 'Railway station', poly: positive(spot.poly), aprons: [{ poly: positive(rectPoly(cx, cy, angle, pl, pw)), kind: 'yard' }], lines: [], buildings: [], ships: [], gate: P(0, -pw / 2 - 24), roadName: 'Station Road', center: [cx, cy], stats: { tracks, platformM: platL, areaM2: Math.round(pl * pw) } };
  const piece = (u, v, w, h, use, extra = {}) => { const [x, y] = P(u, v); return { x, y, w, h, a: angle, parts: [{ x, y, w, h, a: angle, round: false }], use, storeys: extra.storeys ?? 1, built: built(0.5), mat: extra.mat ?? 'brick', shape: extra.shape ?? 'rectangle', site: 'rail', block: -1, lot: -1, district: -1 }; };
  for (let t = 0; t < tracks; t++) {
    const v = -pw / 2 + 36 + t * 6.5;
    const ext = 0; // the lines end at the precinct's boundary; the throat of the yard is inside it
    site.lines.push({ kind: 'track', pts: [P(-pl / 2 - ext, v), P(pl / 2 + ext, v)], width: tl >= 4 ? 2.4 : 1.8 });
  }
  if (tracks === 1) site.buildings.push(piece(0, -pw / 2 + 36 + 4.5, platL, 4.2, 'Transport', { shape: 'platform', mat: 'concrete' }));
  for (let t = 0; t + 1 < tracks; t += 2) site.buildings.push(piece(0, -pw / 2 + 36 + t * 6.5 + 3.25, platL, 4.2, 'Transport', { shape: 'platform', mat: 'concrete' }));
  site.buildings.push(piece(0, -pw / 2 + 14, platL * 0.5, 20, 'Transport', { shape: 'station hall', storeys: 2 }));
  if (tl <= 3) site.buildings.push(piece(-pl / 2 + 30, pw / 2 - 12, 46, 14, 'Warehouse', { shape: 'goods shed' }), piece(pl / 2 - 36, pw / 2 - 14, 28, 18, 'Industrial', { shape: 'engine shed' }));
  void rng;
  return site;
}
