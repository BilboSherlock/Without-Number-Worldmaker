/**
 * The town plan: the physical layout of a settlement, built in layers from the ground up.
 *
 *   1. Ground: on a simulated planet, the planet's own surface at the town's true position (the same coast, river, relief and marsh
 *      the surface map shows, metre for metre); without one, invented relief from the settlement's seed.
 *   The working raster of every layer is hexagonal (hexraster.js): on a planet, the planet's own hexes.
 *   2. Network: on a planet the main roads ARE the planet's roads, cut to the frame (network/clip.js); elsewhere they are
 *      invented and routed over the terrain. Ports, fields and stations are then placed clear of them;
 *      local streets grow off them at a spacing set by technology (about 60 m at TL0 to 160 m at TL4), straight where the plan was
 *      laid out and wandering where it grew, stopping at water, steep ground, other streets and the town's edge; wherever ground
 *      inside the built area is still far from a street, one grows toward it.
 *   3. Blocks: the spaces the network encloses; any too large for its place are opened by lanes. Each takes a district and a date.
 *   4. Buildings: laid along each block's street fronts, sized by use, wealth and technology, housing the simulated population.
 *   5. Walls, gates and fields where the technology and the facilities call for them.
 * Every layer reads only the ones beneath it, and everything is deterministic from the settlement's seed. A great city is drawn
 * as its central three kilometres, because street-level detail beyond that is sprawl.
 */
import { Rng } from '../kernel/rng.js';
import { Noise } from '../kernel/noise.js';
import { Language } from '../kernel/lang.js';
import { clamp, lerp, smoothstep } from '../kernel/math.js';
import { tangentFrame } from '../kernel/hexgrid.js';
import { surfaceOf, WATER, flowing } from '../surface/field.js';
import { coverOf, C } from '../surface/cover.js';
import { townVector } from '../surface/siting.js';
import { clipRoads } from '../network/clip.js';
import { streetRouter } from './streetroute.js';
import { levelForKm } from '../kernel/hexgrid.js';
import { buildWorks } from './works.js';
import { buildStreetGraph, facesToBlocks } from './graph.js';
import { lotsAndBuildings, StreetIndex } from './lots.js';
import { pointInPoly, bbox as polyBox } from './geom.js';
import { planSites, siteNeeds } from './sites.js';
import { Occupancy, obbOverlap, corners } from './buildings.js';
import { validatePlan } from './validate.js';
import { HexRaster } from './hexraster.js';
import { standard, RURAL, MIN_JUNCTION } from '../ways/standards.js';

/** The frame is this many cells (of side `cs`) across and down. */
const GW = 360, GH = 240;
const DENSITY = [0.008, 0.012, 0.018, 0.022, 0.028]; // people per m² of built ground, by tech level
const SPACING = [62, 74, 95, 130, 160]; // street spacing in metres
const MATERIALS = [['timber', 'wattle and daub', 'thatch and cob'], ['timber', 'stone', 'timber and plaster'], ['stone', 'brick', 'timber and slate'], ['brick', 'concrete', 'steel frame'], ['concrete', 'composite', 'glass and steel'], ['composite', 'glass and steel', 'smart ceramic']];
const STREET_WORDS = ['Street', 'Lane', 'Row', 'Way', 'Road', 'Walk', 'Close', 'Terrace'];
const MAIN_WORDS = ['High Street', 'Road', 'Highway', 'Pike', 'Avenue', 'Causeway'];
/**
 * @param {object} S settlement from generateSettlement
 * @param {{W?: object, town?: object, world: object}} ctx
 */
export function generatePlan(S, ctx) {
  const { W, town } = ctx;
  const tl = clamp(Math.floor(+ctx.world.tech || 0), 0, 4);
  const rng = new Rng(`${S.planSeed ?? S.seed}:plan`), noise = new Noise(rng.fork('noise'));
  const lang = new Language(rng.fork('names'));
  const builtArea = S.pop / DENSITY[tl];
  const Rfull = clamp(Math.sqrt(builtArea / Math.PI), 70, 24000);
  const R = Math.min(Rfull, 1500);
  // the frame must also hold the big sites the town needs (a container port, a landing field, a runway) beside the built area
  const siteExtent = S.form === 'terrain' ? Math.max(0, ...siteNeeds(S, ctx, tl).map((n) => n.extent)) : 0;
  const width = clamp(Math.max(R * 4.4, siteExtent ? (R + siteExtent) * 3.1 : 0), 760, 100000), height = (width * GH) / GW, side = width / GW;
  const cx = width / 2, cy = height / 2;
  const cropped = Rfull > R * 1.02;
  const plan = {
    width, height, cs: side, tl, R, Rfull, cropped, popShown: cropped ? Math.round(Math.PI * R * R * DENSITY[tl]) : S.pop,
    seed: S.seed, schematic: S.form !== 'terrain', founded: S.founded, year: S.year,
  };
  if (plan.schematic) return schematic(plan, S, rng);
  // the hex raster: the planet's own hexes under a planet town. `cs` is the side of a square with a hex's area.
  const grid = W && town ? HexRaster.onPlanet(width, height, side, townVector(W, town), W.grid.R * 1000) : HexRaster.flat(width, height, side);
  const cs = grid.cs, N = grid.n;
  plan.grid = grid; plan.cs = cs;

  /* ---------- 1. ground ---------- */
  const elev = new Float32Array(N), water = new Uint8Array(N), marsh = new Uint8Array(N);
  const ground = inventedGround(rng);
  const relief = ground.relief;
  const coastDir = S.site === 'Coastal' || S.site === 'Island' ? [rng.pick([-1, 1]), 0] : null;
  const riverDir = S.site === 'River' || S.site === 'Valley' ? [Math.cos(rng.next() * Math.PI), Math.sin(rng.next() * Math.PI)] : null;
  const riverWidth = S.site === 'River' ? clamp(R * 0.06, 10, 160) : 0;
  const riverOffset = (rng.next() - 0.5) * R * 0.25, ph1 = rng.next() * 6.28, ph2 = rng.next() * 6.28;
  if (W && town) plan.datum = groundFromSurface(W, town, { elev, water, marsh, grid });
  else for (let i = 0; i < N; i++) {
      const px = grid.x[i] - cx, py = grid.y[i] - cy;
      const n1 = noise.fbm(px / (width * 0.35) + 3, py / (width * 0.35), 1.7, 3), n2 = noise.fbm(px / (R * 0.5) + 9, py / (R * 0.5), 5.1, 3);
      const central = 1 - smoothstep(0, R * 1.2, Math.hypot(px, py)) * 0.5;
      let z = ground.elev + ground.sx * px + ground.sy * py + (n1 * relief * 0.9 + n2 * relief * 0.22 * central);
      if (coastDir) {
        const d = px * coastDir[0] + py * coastDir[1];
        const shore = R * (0.55 + 0.25 * noise.fbm(px / (R * 0.8) + 21, py / (R * 0.8), 3.3, 3));
        z -= smoothstep(shore - R * 0.5, shore + R * 0.6, d) * 60 + Math.max(0, d - shore) * 0.05;
        if (d > shore) { water[i] = 1; z = Math.min(z, -2 - (d - shore) * 0.03); } else if (d > shore - R * 0.08) z = Math.min(z, 3 + (shore - d) * 0.08);
      }
      if (riverDir && riverWidth > 0) {
        const t = px * riverDir[0] + py * riverDir[1], across = -px * riverDir[1] + py * riverDir[0];
        const meander = Math.sin(t / (R * 0.9) + ph1) * R * 0.18 + Math.sin(t / (R * 0.37) + ph2) * R * 0.05 + riverOffset;
        const d = Math.abs(across - meander);
        if (d < riverWidth / 2 + cs * 0.4) { water[i] = Math.max(water[i], 2); z = Math.min(z, -1); } else if (d < riverWidth * 2.5) z -= (1 - d / (riverWidth * 2.5)) * 6;
      }
      if (S.site === 'Marsh') {
        if (noise.fbm(px / (R * 0.2) + 40, py / (R * 0.2), 2.2, 2) > 0.18 && !water[i]) marsh[i] = 1;
        if (marsh[i] && noise.fbm(px / (R * 0.07) + 8, py / (R * 0.07), 7, 2) > 0.2) water[i] = 1;
      }
      elev[i] = z;
  }
  Object.assign(plan, { elev, water, marsh, biome: W && town ? W.biome[town.cell] : ground.biome, naturalWater: water.slice() });
  // the gradient of each hex: a least-squares plane through its neighbours
  const slope = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let xx = 0, xy = 0, yy = 0, xz = 0, yz = 0;
    for (let k = 0; k < 6; k++) {
      const j = grid.nbr[i * 6 + k];
      if (j < 0) continue;
      const dx = grid.x[j] - grid.x[i], dy = grid.y[j] - grid.y[i], dz = elev[j] - elev[i];
      xx += dx * dx; xy += dx * dy; yy += dy * dy; xz += dx * dz; yz += dy * dz;
    }
    const det = xx * yy - xy * xy;
    if (det > 1e-9) slope[i] = Math.hypot((xz * yy - yz * xy) / det, (yz * xx - xz * xy) / det);
  }
  plan.slope = slope;
  const buildableSlope = [0.45, 0.4, 0.34, 0.3, 0.28][tl];

  /* ---------- 2. the street network ---------- */
  const street = new Uint8Array(N), streets = [];
  // the founding point: the middle, or the harbour or river bank for a town founded on the water
  let core = grid.near(width / 2, height / 2);
  // on a planet the town's place is already chosen, and its roads meet there
  const wantsWater = !town && (S.site === 'Coastal' || S.site === 'River' || S.facilities?.some((f) => f.key === 'docks' || f.key === 'port'));
  if (water[core] || wantsWater) core = nearestShore(grid, core, water, wantsWater, R) ?? core;
  if (water[core]) core = nearestLand(grid, core, water) ?? core;
  plan.core = { x: grid.x[core], y: grid.y[core] };

  // the main roads come first: the planet's own, or invented ones where there are none
  // the widths and grades every street here is built to
  const std = { high: standard('arterial', tl), street: standard('collector', tl), side: standard('local', tl), lane: standard('lane', tl) };
  const mainW = std.high.width;
  // railways and guideways have their own right of way: they are not streets, nothing fronts them and none branches off them
  const clipped = W && town ? clipRoads(W, town, width, height) : [];
  const lines = clipped.filter((r) => r.cls >= 3);
  let roads = clipped.filter((r) => r.cls < 3);
  if (!roads.length) roads = inventRoads({ plan, W, rng, grid, water, slope, tl, mainW, R, avoid: lines.map((l) => headingFrom(plan.core, l)).filter(Boolean) });

  // sites that take real ground (ports on the shore, landing fields, runways, stations) are placed clear of those roads and
  // their precincts reserved, so the streets grow around them and never across them
  const exits = [...roads, ...lines].map((r) => headingFrom(plan.core, r)).filter(Boolean);
  const { sites, reserved } = planSites(plan, S, { ctx, water, slope, elev, buildableSlope, rng: rng.fork('sites'), exits, roads: [...roads, ...lines], roadWidth: mainW });
  plan.sites = sites; plan.reserved = reserved;
  const isReserved = (px, py) => { const i = grid.at(px, py); return i >= 0 && reserved[i] > 0; };

  const edgeR = (ang) => R * (1 + 0.32 * noise.fbm(Math.cos(ang) * 1.6 + 50, Math.sin(ang) * 1.6, 8.5, 3)); // the ragged edge of the built area
  const inBuilt = (px, py) => { const dx = px - plan.core.x, dy = py - plan.core.y; return Math.hypot(dx, dy) < edgeR(Math.atan2(dy, dx)); };
  const isWater = (px, py) => { const i = grid.at(px, py); return i < 0 || water[i] > 0; };
  const slopeHere = (px, py) => slope[grid.near(px, py)];
  const CELL = 48, laid = new Map();
  const indexStreet = (pts) => {
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i], seg = { ax, ay, bx, by, angle: Math.atan2(by - ay, bx - ax) };
      for (let gy = Math.floor(Math.min(ay, by) / CELL); gy <= Math.floor(Math.max(ay, by) / CELL); gy++) {
        for (let gx = Math.floor(Math.min(ax, bx) / CELL); gx <= Math.floor(Math.max(ax, bx) / CELL); gx++) {
          const key = gy * 65536 + gx, list = laid.get(key);
          if (list) list.push(seg); else laid.set(key, [seg]);
        }
      }
    }
  };
  /** Every laid piece within `reach` of a point, with its foot there and how far off it is. */
  const piecesNear = (x, y, reach, visit) => {
    for (let gy = Math.floor((y - reach) / CELL); gy <= Math.floor((y + reach) / CELL); gy++) {
      for (let gx = Math.floor((x - reach) / CELL); gx <= Math.floor((x + reach) / CELL); gx++) {
        for (const s of laid.get(gy * 65536 + gx) ?? []) {
          const dx = s.bx - s.ax, dy = s.by - s.ay, t = clamp(((x - s.ax) * dx + (y - s.ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
          const fx = s.ax + dx * t, fy = s.ay + dy * t, d = Math.hypot(x - fx, y - fy);
          if (d <= reach) visit(s, fx, fy, d);
        }
      }
    }
  };
  const nearestPiece = (x, y, reach) => {
    let best = null;
    piecesNear(x, y, reach, (s, fx, fy, d) => { if (!best || d < best.d) best = { s, x: fx, y: fy, d }; });
    return best;
  };
  /** The angle between two directions taken as lines, 0 to a right angle. */
  const between = (a, b) => { const d = Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))); return d > Math.PI / 2 ? Math.PI - d : d; };
  /** The slope of the ground, as a vector uphill. */
  const uphill = (x, y) => {
    const e = cs * 2;
    return [(elev[grid.near(x + e, y)] - elev[grid.near(x - e, y)]) / (2 * e), (elev[grid.near(x, y + e)] - elev[grid.near(x, y - e)]) / (2 * e)];
  };
  const rasterise = (pts, cls, wMetres) => {
    indexStreet(pts);
    // wide enough that a line of marked hexes is never crossed between two unmarked neighbours
    const r = Math.max(grid.d * 0.62, Math.hypot(wMetres / 2, cs * 0.55));
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(len / (cs * 0.5)));
      for (let k = 0; k <= n; k++) {
        grid.within(lerp(x0, x1, k / n), lerp(y0, y1, k / n), r, (j) => { if (!water[j] || cls === 3) street[j] = Math.max(street[j], cls); });
      }
    }
  };
  // rail takes ground like a street (nothing is built on it) but is marked apart, so that streets cross it and do not use it
  const onRail = new Uint8Array(N), railPieces = [];
  const layRail = (st) => {
    for (let i = 1; i < st.pts.length; i++) {
      const [x0, y0] = st.pts[i - 1], [x1, y1] = st.pts[i], len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(len / (cs * 0.5)));
      railPieces.push({ ax: x0, ay: y0, bx: x1, by: y1, angle: Math.atan2(y1 - y0, x1 - x0) });
      for (let k = 0; k <= n; k++) grid.within(lerp(x0, x1, k / n), lerp(y0, y1, k / n), Math.max(grid.d * 0.62, st.width / 2), (j) => { if (!water[j] && !reserved[j]) { street[j] = 3; onRail[j] = 1; } }); // a precinct's ground is its own
    }
  };
  const railAt = (px, py) => { const i = grid.at(px, py); return i >= 0 && onRail[i] === 1; };
  const railAngle = (px, py) => {
    let best = 0, bd = Infinity;
    for (const s of railPieces) {
      const dx = s.bx - s.ax, dy = s.by - s.ay, t = clamp(((px - s.ax) * dx + (py - s.ay) * dy) / (dx * dx + dy * dy || 1), 0, 1), d = Math.hypot(px - s.ax - dx * t, py - s.ay - dy * t);
      if (d < bd) { bd = d; best = s.angle; }
    }
    return best;
  };
  const nearStreet = (px, py, rad) => grid.within(px, py, rad + cs * 0.3, (j) => street[j] > 0 && !onRail[j]);

  const mains = roads.map((road, i) => {
    const st = { id: streets.length, name: i === 0 ? 'High Street' : `${lang.name()} ${MAIN_WORDS[i % MAIN_WORDS.length]}`, pts: road.pts, cls: 3, width: road.invented ? Math.max(5, mainW * (W ? 0.55 : 1)) : Math.max(standard(RURAL[road.cls], tl).width, road.cls >= 2 ? mainW : std.side.width), built: S.founded, main: true, exit: i, label: road.label ?? '', planet: !road.invented, link: road.link };
    streets.push(st); rasterise(st.pts, 3, st.width);
    return st;
  });
  const rails = lines.map((line) => {
    const guide = line.cls === 4, kind = standard(RURAL[line.cls], tl), opened = W.network.roads[line.link.road]?.built ?? S.founded;
    const st = { id: streets.length, name: `${lang.name()} ${guide ? 'Guideway' : 'Railway'}`, pts: line.pts, cls: 3, rail: guide ? 'maglev' : 'railway', width: kind.width + 6, built: Math.max(S.founded, opened), main: true, label: line.label ?? '', planet: true, link: line.link };
    streets.push(st); layRail(st);
    return st;
  });
  // each site's service road runs from its gate to the nearest road already there, not all the way to the centre: the shortest
  // piece of new road that connects it. Side streets branch from it like any other main
  const access = [];
  const serve = sites.length ? streetRouter({ grid, water, slope, tl, sites, width: std.street.width }) : null;
  for (const s of sites) {
    const join = nearestOnRoads(s.gate, [...mains, ...access]) ?? [plan.core.x, plan.core.y];
    if (Math.hypot(join[0] - s.gate[0], join[1] - s.gate[1]) < grid.cs * 2) continue; // the gate already opens on a road
    const pts = serve(s.gate, join);
    if (!pts || pts.length < 2) continue;
    const st = { id: streets.length, name: s.roadName, pts, cls: 3, main: true, width: std.street.width, built: S.founded + S.age * 0.2, site: s.id };
    streets.push(st); access.push(st); rasterise(pts, 3, st.width);
  }

  // local streets grow off the roads, generation by generation
  const planned = /Planned|Colonial|Military|Corporate/.test(S.origin ?? '') && tl >= 2 && rng.chance(0.75);
  const sp0 = SPACING[tl] * (0.85 + 0.4 * (1 - S.wealth));
  const loose = tl <= 2 ? 1 : 0.15; // how far a side street strays from square to the one it leaves
  const grow = (from, heading, cls, maxLen, parent, built, through = false) => { // `through`: an avenue crosses what it meets
    if (isWater(from[0], from[1]) || railAt(from[0], from[1])) return null; // nothing branches off in mid-bridge or off the line
    // no street leaves a junction at a sliver to one already there
    let sliver = false;
    piecesNear(from[0], from[1], cs * 1.2 + 2, (s) => { if (between(heading, s.angle) < MIN_JUNCTION * 0.8) sliver = true; });
    if (sliver && !through) return null;
    const rule = cls === 2 ? std.street : std.side, w = rule.width, pts = [[from[0], from[1]]], step = cs * 1.15;
    let [x, y] = from, dir = heading, len = 0, beside = 0;
    const wobble = planned ? 0.02 : tl <= 2 ? 0.2 : 0.045; // modern streets are surveyed even where growth was piecemeal
    while (len < maxLen) {
      dir += noise.noise(x / (sp0 * 1.4) + parent * 7, y / (sp0 * 1.4), 6.1) * wobble * 2;
      // where straight on would climb harder than the street can, it turns along the contour
      const [gx, gy] = uphill(x, y);
      if (Math.abs(gx * Math.cos(dir) + gy * Math.sin(dir)) > rule.maxGrade * 0.75) {
        const contour = Math.atan2(gx, -gy), pick = Math.cos(contour - dir) >= 0 ? contour : contour + Math.PI;
        dir += clamp(Math.atan2(Math.sin(pick - dir), Math.cos(pick - dir)), -0.4, 0.4);
      }
      const nx = x + Math.cos(dir) * step, ny = y + Math.sin(dir) * step;
      if (nx < cs * 2 || ny < cs * 2 || nx > width - cs * 2 || ny > height - cs * 2 || isWater(nx, ny) || isReserved(nx, ny) || !inBuilt(nx, ny)) break;
      if (slopeHere(nx, ny) > buildableSlope * 1.4) break;
      if (railAt(nx, ny)) { // a street crosses the line well off its direction, at a level crossing, or stops short of it
        if (between(dir, railAngle(nx, ny)) < MIN_JUNCTION) break;
        x = nx; y = ny; len += step;
        continue;
      }
      if (!through && len > sp0 * 0.35 && nearStreet(nx, ny, cs * 1.6)) {
        // it has reached another street: it ends on it, turning in to meet it square if it would arrive at a sliver
        const hit = nearestPiece(nx, ny, cs * 4 + 12);
        if (!hit) pts.push([nx, ny]);
        else if (between(dir, hit.s.angle) >= MIN_JUNCTION) pts.push([hit.x, hit.y]);
        else {
          const foot = nearestPiece(x, y, sp0 * 0.5);
          if (foot && between(Math.atan2(foot.y - y, foot.x - x), foot.s.angle) >= MIN_JUNCTION && !isWater((x + foot.x) / 2, (y + foot.y) / 2) && !isReserved((x + foot.x) / 2, (y + foot.y) / 2)) pts.push([x, y], [foot.x, foot.y]);
          else pts.push([x, y]); // better a close than a sliver of a corner
        }
        break;
      }
      // a street running close beside another serves no ground the other does not: stop before building it
      if (!through && len > sp0 * 0.3) {
        const ox = -Math.sin(dir) * sp0 * 0.36, oy = Math.cos(dir) * sp0 * 0.36;
        beside = nearStreet(nx + ox, ny + oy, cs) || nearStreet(nx - ox, ny - oy, cs) ? beside + step : 0;
        if (beside > sp0 * 0.3) return null;
      }
      x = nx; y = ny; len += step;
      if (pts.length === 1 || len % (step * 3) < step) pts.push([x, y]);
    }
    // the street is drawn as chords between some of the steps, and a chord can clip a precinct that every step missed
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (cs * 0.5)));
      let clipped = false;
      for (let k = 1; k <= n && !clipped; k++) clipped = isReserved(lerp(ax, bx, k / n), lerp(ay, by, k / n));
      if (clipped) { pts.length = i; break; }
    }
    while (pts.length && railAt(pts.at(-1)[0], pts.at(-1)[1])) pts.pop(); // no street ends on the line
    if (pts.length < 2 || len < sp0 * 0.3) return null;
    const st = { id: streets.length, name: '', pts, cls, width: w, built: built ?? S.founded, parent };
    streets.push(st); rasterise(pts, cls, w);
    return st;
  };
  const along = (st, spacing) => {
    const out = [];
    let acc = spacing * 0.5;
    for (let i = 1; i < st.pts.length; i++) {
      const [x0, y0] = st.pts[i - 1], [x1, y1] = st.pts[i], L = Math.hypot(x1 - x0, y1 - y0);
      let d = 0;
      while (acc <= L - d) { d += acc; const t = d / L; out.push({ x: lerp(x0, x1, t), y: lerp(y0, y1, t), ang: Math.atan2(y1 - y0, x1 - x0) }); acc = spacing; }
      acc -= L - d;
    }
    return out;
  };
  // a town of any size is given its bones before its side streets: from the founding point an avenue runs each way no road
  // already goes (straight on, and across), so growth has through streets to hang from
  const gen1 = [];
  const avenues = [];
  if (R > sp0 * 3 && exits.length && mains.length) {
    const taken = exits.map(([x, y]) => Math.atan2(y, x)), apart = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    for (const turn of [Math.PI, Math.PI / 2, -Math.PI / 2]) {
      const a = taken[0] + turn;
      if (taken.some((b) => apart(a, b) < 0.9)) continue;
      const st = grow([plan.core.x, plan.core.y], a, 2, R * 0.95, -1, undefined, true);
      if (st) { avenues.push(st); taken.push(a); }
    }
    // and a large one gets cross avenues at a regular interval along its high street, so its quarters are laid out between them
    let walked = 0;
    for (const p of along(mains[0], sp0)) {
      if (!inBuilt(p.x, p.y) || Math.hypot(p.x - plan.core.x, p.y - plan.core.y) < sp0 * 2 || ++walked % 3) continue;
      for (const side of [1, -1]) {
        const st = grow([p.x, p.y], p.ang + (side * Math.PI) / 2, 2, R * 0.8, mains[0].id, undefined, true);
        if (st) avenues.push(st);
      }
    }
  }
  for (const m of [...mains, ...access, ...avenues]) {
    for (const p of along(m, sp0)) {
      for (const side of [1, -1]) {
        const a = p.ang + side * Math.PI / 2 + (planned ? 0 : (rng.next() - 0.5) * 0.5 * loose), dist = Math.hypot(p.x - plan.core.x, p.y - plan.core.y);
        if (!inBuilt(p.x, p.y) || (dist > R * 0.9 && rng.chance(0.4))) continue;
        const st = grow([p.x, p.y], a, 2, sp0 * (1.6 + rng.next() * 2.4) * (planned ? 1.8 : 1), m.id);
        if (st) gen1.push(st);
      }
    }
  }
  for (const st of gen1) {
    for (const p of along(st, sp0 * 0.62)) {
      if (!inBuilt(p.x, p.y)) continue;
      for (const side of [1, -1]) {
        if (rng.chance(0.28)) continue;
        const a = p.ang + side * Math.PI / 2 + (planned ? 0 : (rng.next() - 0.5) * 0.4 * loose);
        grow([p.x, p.y], a, 1, sp0 * (0.9 + rng.next() * 1.4), st.id);
      }
    }
  }
  function joinStrays() {
    const lengthOf = (st) => st.pts.reduce((a, q, i) => a + (i ? Math.hypot(q[0] - st.pts[i - 1][0], q[1] - st.pts[i - 1][1]) : 0), 0);
    const router = streetRouter({ grid, water, slope, tl, sites, width: std.street.width });
    for (let round = 0; round < 3; round++) {
      const copy = streets.filter((st) => !st.rail).map((st) => ({ ...st, pts: st.pts.map((p) => [...p]) }));
      const g = buildStreetGraph(copy, { tolerance: Math.max(cs * 1.8, 5), bucket: Math.max(25, cs * 4) });
      const parent = g.nodes.map((_, i) => i), find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
      for (const e of g.edges) parent[find(e.a)] = find(e.b);
      const groups = new Map(), groupOf = new Map();
      for (const e of g.edges) {
        const r = find(e.a), a = g.nodes[e.a], b = g.nodes[e.b], group = groups.get(r) ?? groups.set(r, { length: 0, ids: new Set() }).get(r);
        group.length += Math.hypot(b.x - a.x, b.y - a.y); group.ids.add(e.street); groupOf.set(e.street, r);
      }
      if (groups.size < 2) return;
      const [mainKey, main] = [...groups.entries()].sort((a, b) => b[1].length - a[1].length)[0];
      const joined = [...main.ids].flatMap((id) => streets[id].pts);
      const drop = new Set();
      let made = 0;
      for (const [key, group] of groups) {
        if (key === mainKey) continue;
        const mine = [...group.ids].filter((id) => !main.ids.has(id));
        if (!mine.length) continue;
        if (group.length < 160 && mine.every((id) => !streets[id].main)) { for (const id of mine) drop.add(id); continue; }
        let best = null, bd = Infinity;
        for (const id of mine) for (const p of streets[id].pts) for (const q of joined) { const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2; if (d < bd) { bd = d; best = [p, q]; } }
        if (!best) continue;
        const pts = router(best[0], best[1]);
        if (!pts || pts.length < 2) { if (mine.every((id) => !streets[id].main)) for (const id of mine) drop.add(id); continue; }
        // over water it is a bridge, and so a main way
        const wet = pts.some(([x, y], i) => isWater(x, y) || (i && isWater((x + pts[i - 1][0]) / 2, (y + pts[i - 1][1]) / 2)));
        const st = { id: streets.length, name: wet ? `${lang.name()} Bridge` : '', pts, cls: wet ? 3 : 2, main: wet, width: std.street.width, built: S.founded + S.age * 0.35 };
        streets.push(st); rasterise(pts, st.cls, st.width); made++;
      }
      if (drop.size) {
        const kept = streets.filter((st) => !drop.has(st.id));
        streets.length = 0;
        for (const st of kept) { st.id = streets.length; streets.push(st); }
        street.fill(0); onRail.fill(0); laid.clear(); railPieces.length = 0;
        for (const st of streets) if (st.rail) layRail(st); else rasterise(st.pts, st.cls, st.width);
      }
      if (!made && !drop.size) return;
    }
  }

  // a ring street helps an organic town hang together
  if (!planned && tl <= 3 && gen1.length > 3) {
    const arc = Math.min(R * 0.55, sp0 * 3.2), n = 40;
    let pts = [];
    const flush = () => {
      if (pts.length > 1) { const st = { id: streets.length, name: '', pts, cls: 2, width: std.street.width, built: S.founded + S.age * 0.3 }; streets.push(st); rasterise(st.pts, 2, st.width); }
      pts = [];
    };
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI * 2, rr = arc * (1 + 0.15 * noise.noise(Math.cos(a) * 2, Math.sin(a) * 2, 3.7));
      const px = plan.core.x + Math.cos(a) * rr, py = plan.core.y + Math.sin(a) * rr;
      if (isWater(px, py) || isReserved(px, py)) { flush(); continue; }
      if (pts.length) { // a chord between two clear points may still cut across a precinct
        const [lx, ly] = pts.at(-1);
        let crosses = false;
        for (let q = 1; q < 8 && !crosses; q++) crosses = isReserved(lx + ((px - lx) * q) / 8, ly + ((py - ly) * q) / 8);
        if (crosses) flush();
      }
      pts.push([px, py]);
    }
    flush();
  }
  // the town fills out: wherever ground inside the built area is still far from any street, a street grows toward it
  const spacingCells = Math.max(2, sp0 / grid.d);
  // laid-out and modern streets keep square to the high street, whichever way that runs
  const base = exits.length ? Math.atan2(exits[0][1], exits[0][0]) : 0, square = (a) => base + Math.round((a - base) / (Math.PI / 2)) * (Math.PI / 2);
  for (let round = 0; round < 14; round++) {
    const { dist, from } = grid.distanceField((i) => street[i] > 0 && !onRail[i]);
    const gaps = [];
    for (let i = 0; i < N; i++) {
      if ((grid.qi[i] & 1) || (grid.qj[i] & 1) || !grid.inFrame(i)) continue; // every fourth hex is enough to find gaps
      if (dist[i] > spacingCells * 0.9 && !water[i] && !reserved[i] && slope[i] < buildableSlope && inBuilt(grid.x[i], grid.y[i])) gaps.push(i);
    }
    if (gaps.length < 4) break;
    rng.shuffle(gaps);
    let made = 0;
    for (const i of gaps.slice(0, 40)) {
      if (made >= 10) break;
      const gx = grid.x[i], gy = grid.y[i], sx = grid.x[from[i]], sy = grid.y[from[i]];
      if (nearStreet(gx, gy, sp0 * 0.55)) continue;
      const ang = Math.atan2(gy - sy, gx - sx) + (rng.next() - 0.5) * (planned ? 0 : 0.5);
      let heading = planned || tl >= 3 ? square(ang) : ang;
      const stem = nearestPiece(sx, sy, cs * 3 + 8);
      if (stem) {
        const left = stem.s.angle + Math.PI / 2, side = Math.cos(left - heading) >= 0 ? left : left + Math.PI;
        const off = Math.atan2(Math.sin(heading - side), Math.cos(heading - side));
        if (Math.abs(off) > 1.2) continue; // the gap lies along that street, not off it: another will reach it
        heading = side + clamp(off, -0.4, 0.4);
      }
      const st = grow(stem ? [stem.x, stem.y] : [sx, sy], heading, 1 + (dist[i] > spacingCells * 2 ? 1 : 0), Math.hypot(gx - sx, gy - sy) * 1.4 + sp0, -1, S.founded + S.age * (0.25 + 0.7 * rng.next()));
      if (st) made++;
    }
    if (!made) break;
  }

  joinStrays();

  /* ---------- 3. blocks ---------- */
  const blockId = new Int32Array(N).fill(-1);
  const buildable = new Uint8Array(N);
  for (let i = 0; i < N; i++) buildable[i] = grid.inFrame(i) && !water[i] && !street[i] && !reserved[i] && inBuilt(grid.x[i], grid.y[i]) && slope[i] < buildableSlope ? 1 : 0;
  let blocks = labelBlocks(grid, buildable, blockId);
  const maxArea = (sp0 * 2.2) ** 2 * (S.tier >= 3 ? 1.4 : 1);
  // the planar street graph: blocks are the faces between streets, inset by the true street widths (the raster path is the fallback)
  let graph = null;
  if ((S.planMethod ?? 'graph') === 'graph') {
    try {
      const g = graphBlocks(plan, streets, { rng, grid, water, slope, buildableSlope, maxArea: (sp0 * 1.25) ** 2 * (S.tier >= 3 ? 1.3 : 1), tl, S, lang, edgeR, reserved });
      // the graph must account for most of the ground the raster found to be buildable, or the town is too sparse for it;
      // the least it may cover is a quarter of its circle, counting only what of the town's ground is dry
      const rasterArea = blocks.reduce((a, b) => a + b.area, 0), graphArea = g ? g.blocks.reduce((a, b) => a + b.area, 0) : 0;
      let within = 0, dry = 0;
      for (let i = 0; i < N; i++) if (grid.inFrame(i) && inBuilt(grid.x[i], grid.y[i])) { within++; if (!water[i]) dry++; }
      if (g && g.blocks.length >= 3 && graphArea >= Math.max(0.6 * rasterArea, 0.25 * Math.PI * R * R * (dry / Math.max(1, within)))) { blocks = g.blocks; graph = g.graph; blockId.fill(-1); for (const b of blocks) rasteriseBlock(b, blockId, grid); }
    } catch (e) { console.warn('worldmaker: street graph failed, using the raster plan', e); graph = null; }
  }
  plan.method = graph ? 'graph' : 'raster';
  // blocks too big for their place are opened up by lanes across their length
  for (let pass = 0; pass < (graph ? 0 : 3); pass++) {
    let split = 0;
    for (const b of blocks) {
      if (b.area < maxArea || b.cells < 12) continue;
      const a = b.angle + Math.PI / 2, half = Math.max(b.w, b.h);
      const p0 = [b.cx - Math.cos(a) * half, b.cy - Math.sin(a) * half], p1 = [b.cx + Math.cos(a) * half, b.cy + Math.sin(a) * half];
      const pts = [];
      for (let k = 0; k <= 60; k++) {
        const px = lerp(p0[0], p1[0], k / 60), py = lerp(p0[1], p1[1], k / 60), i = grid.at(px, py);
        if (i >= 0 && blockId[i] === b.id) pts.push([px, py]);
      }
      if (pts.length < 4) continue;
      const lane = { id: streets.length, name: '', pts: [pts[0], pts.at(-1)], cls: 1, width: std.lane.width, built: S.founded + S.age * 0.5 * rng.next(), parent: -1 };
      streets.push(lane); rasterise(lane.pts, 1, lane.width);
      for (let i = 0; i < street.length; i++) if (street[i] && buildable[i]) buildable[i] = 0;
      split++;
    }
    if (!split) break;
    blockId.fill(-1);
    blocks = labelBlocks(grid, buildable, blockId);
  }
  plan.street = street; plan.blockId = blockId;
  for (const st of rails) st.built = Math.min(st.built, S.year);
  for (const st of streets) if (!st.name) st.name = `${lang.name()} ${rng.pick(STREET_WORDS)}`;
  plan.streets = streets;
  markSteppedLanes(plan, streets, elev, grid, tl);

  // districts take blocks by nearest seed, seeds placed by what each district wants
  const districts = S.districts;
  const seeds = placeDistrictSeeds(districts, plan, blocks, water, elev, rng, grid);
  const coreBlocks = blocks.slice().sort((a, b) => Math.hypot(a.cx - plan.core.x, a.cy - plan.core.y) - Math.hypot(b.cx - plan.core.x, b.cy - plan.core.y));
  const marketBlock = coreBlocks.find((b) => b.area > sp0 * sp0 * (graph ? 0.08 : 0.5) && b.area < sp0 * sp0 * (graph ? 1.8 : 1e9)) ?? coreBlocks[0];
  for (const b of blocks) {
    const d = Math.hypot(b.cx - plan.core.x, b.cy - plan.core.y);
    let best = 0, bd = Infinity;
    seeds.forEach((sd, i) => { const dist = Math.hypot(b.cx - sd.x, b.cy - sd.y) / sd.weight; if (dist < bd) { bd = dist; best = i; } });
    b.district = seeds[best].district;
    const dd = districts[b.district];
    // when a block was built: nearer the core is older, and the town only reached its edge late
    const t = clamp((d / (R * 1.1)) ** 0.85, 0, 1);
    b.built = Math.min(S.year - 1, Math.round(S.founded + S.age * (0.02 + 0.93 * t) * (0.85 + 0.3 * rng.next())));
    b.use = b === marketBlock ? 'market' : dd.use;
    b.wealth = clamp(dd.wealth + (rng.next() - 0.5) * 0.15, 0.02, 0.98);
    b.density = clamp(1.05 - t * 0.7 - (dd.type === 'Agricultural' ? 0.3 : 0), 0.15, 1);
    b.elev = elev[grid.near(b.cx, b.cy)];
    b.open = b === marketBlock || b.steep || (b.use === 'Civic' && rng.chance(0.4)) || (b.use === 'Religious' && rng.chance(0.25));
    b.name = `${dd.name} ${b.id}`;
  }
  // people live somewhere: if every block came out open (the market, or ground judged too steep), the others are built on
  if (blocks.every((b) => b.open)) {
    for (const b of blocks) if (b !== marketBlock) b.open = false;
    if (blocks.length === 1) { marketBlock.open = false; marketBlock.use = 'Mixed'; } // one block is all there is: the market is the street in front of the houses
  }
  plan.blocks = blocks;
  plan.districtSeeds = seeds.map((sd) => ({ x: sd.x, y: sd.y, district: sd.district }));

  /* ---------- 4. disasters, lots and buildings ---------- */
  plan.scars = applyScars(plan, S, blocks, rng);
  // the sites' own buildings go in first, so everything else is placed around them
  const occ = new Occupancy();
  for (const s of sites) occ.add(s.buildings.flatMap((b) => b.parts));
  let index = null, placedOnGraph = false;
  if (graph) {
    index = new StreetIndex(graph);
    const placed = lotsAndBuildings(plan, S, { blocks, streets, index, rng, tl, materials: MATERIALS[clamp(tl + 1, 0, 5)], water: (x, y) => isWater(x, y), sites, occ });
    plan.buildings = placed.buildings; plan.lots = placed.lots;
    plan.graphStats = { nodes: graph.nodes.length, edges: graph.edges.length, junctions: graph.junctions, faces: graph.faces.length };
    placedOnGraph = placed.buildings.length > 0;
  }
  // a hamlet's few street faces may have no room for a single lot: its houses then stand along the streets on the raster
  if (!placedOnGraph) {
    if (graph) { index = null; plan.method = 'raster'; }
    plan.buildings = tidyRaster(placeBuildings(plan, S, blocks, districts, { street, blockId, water, grid, tl, rng }), { street, water, sites, occ, grid, blockId });
    plan.lots = cutLots(plan, S, rng);
  }
  // each site's buildings join the town's, tagged with their site and the district they stand beside
  for (const s of sites) {
    for (const b of s.buildings) {
      let best = -1, bd = Infinity;
      blocks.forEach((blk, i) => { const d = Math.hypot(blk.cx - b.x, blk.cy - b.y); if (d < bd) { bd = d; best = i; } });
      plan.buildings.push({ ...b, area: b.parts.reduce((a, p) => a + p.w * p.h * (p.round ? Math.PI / 4 : 1), 0), district: blocks[best]?.district ?? 0, siteId: s.id, street: -1, number: 0 });
    }
  }

  /* ---------- 5. walls, gates, fields ---------- */
  plan.wall = S.facilities?.some((f) => f.key === 'walls') ? buildWall(plan, blocks, mains, { cs, tl, S }) : null;
  plan.parcels = tl <= 3 && S.industries?.some((i) => /farm|Grain|Herd|food/i.test(i)) ? buildParcels(plan, { grid, rng, water, street, blockId, tl }) : null;
  plan.places = placeFacilities(plan, S, rng);
  houseThePeople(plan, S);
  assignResidents(plan);
  plan.works = buildWorks(plan, S);
  plan.validation = validatePlan(plan, { index, street });
  plan.stats = { blocks: blocks.length, buildings: plan.buildings.length, streets: streets.length, builtRadiusM: Math.round(R), sites: sites.length };
  return plan;
}

/* ---------- ground ---------- */

/** Invented ground for a settlement that has no simulated planet under it. */
function inventedGround(rng) {
  return { elev: 40 + rng.next() * 60, sx: (rng.next() - 0.5) * 0.04, sy: (rng.next() - 0.5) * 0.04, relief: 40 + rng.next() * 60, biome: 7 };
}

/**
 * Sample the planet's surface into the plan's raster, 1:1: the frame is centred on the town's true position, x east, y south.
 * Heights are given above the local water level, which is returned.
 */
function groundFromSurface(W, town, { elev, water, marsh, grid }) {
  const surface = surfaceOf(W), cover = coverOf(W), centre = townVector(W, town), frame = tangentFrame(centre), tmp = {};
  const res = Math.max(2, grid.cs / 2), level = levelForKm((grid.cs * 4) / 1000, W.grid.R), levels = [];
  for (let i = 0; i < grid.n; i++) {
    const p = surface.offset(centre, grid.x[i] - grid.width / 2, grid.height / 2 - grid.y[i], frame);
    const s = surface.natural(p, res, tmp); // a town is planned on the ground as nature left it, not on its own earthworks
    elev[i] = s.z;
    if (s.water && !(s.water === WATER.STREAM && s.flowWidth < grid.cs)) { water[i] = flowing(s.water) ? 2 : 1; if (!(i % 7)) levels.push(s.level); }
    else if (cover.classAt(level, p) === C.MARSH) marsh[i] = 1;
  }
  levels.sort((a, b) => a - b);
  let datum = levels.length ? levels[levels.length >> 1] : Infinity;
  if (!levels.length) { for (let i = 0; i < elev.length; i++) datum = Math.min(datum, elev[i]); datum -= 4; }
  for (let i = 0; i < elev.length; i++) elev[i] = water[i] ? Math.min(elev[i] - datum, -0.5) : Math.max(elev[i] - datum, 0.3);
  return datum;
}

/** Which way a road leaves the town: toward its end farthest from the centre. */
function headingFrom(core, road) {
  const far = [road.pts[0], road.pts.at(-1)].sort((a, b) => Math.hypot(b[0] - core.x, b[1] - core.y) - Math.hypot(a[0] - core.x, a[1] - core.y))[0];
  const dx = far[0] - core.x, dy = far[1] - core.y, l = Math.hypot(dx, dy);
  if (l < 1) return null;
  const heading = [dx / l, dy / l];
  heading.label = road.label;
  return heading;
}

/**
 * Roads for a town the planet gives none. With no planet they run to the frame's edge; a planet town off the road network
 * gets only local tracks that stop short, so nothing appears on the plan that the planet's map would have to show.
 */
function inventRoads({ plan, W, rng, grid, water, slope, tl, mainW, R, avoid = [] }) {
  const { width, height, core } = plan, headings = [];
  const want = rng.int(2, 3);
  for (let t = 0; t < 40 && headings.length < want; t++) {
    const a = rng.next() * Math.PI * 2, hd = [Math.cos(a), Math.sin(a)];
    if (![...headings, ...avoid].some((o) => o[0] * hd[0] + o[1] * hd[1] > 0.5)) headings.push(hd);
  }
  const route = streetRouter({ grid, water, slope, tl, sites: [], width: mainW });
  return headings.map((hd) => {
    const far = W ? R * 1.1 : Math.max(width, height);
    // as far as asked, or to the frame's edge, whichever comes first
    const tx = hd[0] > 0 ? (width - 3 * grid.cs - core.x) / hd[0] : hd[0] < 0 ? (3 * grid.cs - core.x) / hd[0] : Infinity;
    const ty = hd[1] > 0 ? (height - 3 * grid.cs - core.y) / hd[1] : hd[1] < 0 ? (3 * grid.cs - core.y) / hd[1] : Infinity;
    const len = Math.min(far, tx, ty);
    const pts = route([core.x, core.y], [core.x + hd[0] * len, core.y + hd[1] * len]);
    return pts && { pts, cls: 2, label: '', invented: true };
  }).filter(Boolean);
}

/* ---------- search and geometry ---------- */

/** The point of the nearest road to a place, in metres, or null where there is no road. */
function nearestOnRoads([x, y], streets) {
  let best = null, bd = Infinity;
  for (const st of streets) for (let i = 1; i < st.pts.length; i++) {
    const [ax, ay] = st.pts[i - 1], [bx, by] = st.pts[i], dx = bx - ax, dy = by - ay;
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    const px = ax + dx * t, py = ay + dy * t, d = Math.hypot(x - px, y - py);
    if (d < bd) { bd = d; best = [px, py]; }
  }
  return best;
}

function nearestLand(grid, from, water) {
  let best = null, bd = (grid.cs * 90) ** 2;
  for (let i = 0; i < grid.n; i++) {
    if (water[i]) continue;
    const d = (grid.x[i] - grid.x[from]) ** 2 + (grid.y[i] - grid.y[from]) ** 2;
    if (d < bd && grid.interior(i)) { bd = d; best = i; }
  }
  return best;
}

/** The land hex nearest `from` that touches water: a harbour or river bank to found a town on. */
function nearestShore(grid, from, water, want, maxM) {
  if (!want) return null;
  const x = grid.x[from], y = grid.y[from], wet = (j) => water[j] > 0;
  let best = null, bd = Infinity;
  grid.within(x, y, Math.min(maxM * 1.2, grid.cs * 90), (i) => {
    if (water[i] || !grid.interior(i)) return;
    if (!grid.touches(i, wet) && !grid.touches(i, (j) => grid.touches(j, wet))) return;
    const d = (grid.x[i] - x) ** 2 + (grid.y[i] - y) ** 2;
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

/** Build the street graph and its blocks; lanes cut across big blocks become streets of the graph too. */
function graphBlocks(plan, streets, { rng, grid, water, slope, buildableSlope, maxArea, tl, S, lang, edgeR, reserved }) {
  // the town's edge is a closed virtual street, so streets that run out to it bound blocks instead of leaving the ground open
  const ring = { id: -1, pts: [], width: 0.6, cls: 0, virtual: true, built: S.founded };
  for (let k = 0; k <= 96; k++) { const a = (k / 96) * Math.PI * 2, r = edgeR(a); ring.pts.push([plan.core.x + Math.cos(a) * r, plan.core.y + Math.sin(a) * r]); }
  ring.pts[96] = ring.pts[0];
  const { width, height } = plan, cs = grid.cs, graph = buildStreetGraph([...streets, ring], { tolerance: Math.max(cs * 1.8, 5), bucket: Math.max(25, cs * 4), wet: (x, y) => { const i = grid.near(x, y); return water[i] > 0 || reserved[i] > 0; } }); // no end is moved into water or a precinct
  // ground that is water or a reserved precinct cannot take blocks
  const isWater = (x, y) => { const i = grid.at(x, y); return i < 0 || water[i] > 0 || reserved[i] > 0; };
  const slopeAt = (x, y) => slope[grid.near(x, y)];
  const res = facesToBlocks(graph, streets, { realStreets: streets.length, width, height, margin: cs * 1.2, isWater, slopeAt, buildableSlope, minArea: 40, maxFace: Math.PI * plan.R * plan.R * 1.8, maxArea, laneWidth: standard('lane', tl).width, jitter: () => rng.next() });
  // A lane is cut within its block, which stops short of the streets round it by their half-widths: carry each end on to
  // the way it should meet (an earlier lane counts), or the lane would be a piece of street joined to nothing.
  // (reach: far enough to span the widest street, met at a slant)
  const laneReach = standard('arterial', tl).width * 2;
  const meet = (from, back) => {
    const dx = from[0] - back[0], dy = from[1] - back[1], len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
    let best = null, bt = Math.max(32, laneReach);
    for (const e of graph.edges) {
      if (e.cls === 0 || e.rail) continue; // neither the town's edge nor a railway is a street
      const a = graph.nodes[e.a], b = graph.nodes[e.b], ex = b.x - a.x, ey = b.y - a.y, det = ux * ey - uy * ex;
      if (Math.abs(det) < 1e-9) continue;
      const t = ((a.x - from[0]) * ey - (a.y - from[1]) * ex) / det, s = ((a.x - from[0]) * uy - (a.y - from[1]) * ux) / det;
      if (t > -1 && t < bt && s >= -0.02 && s <= 1.02) { bt = t; best = [from[0] + ux * t, from[1] + uy * t]; }
    }
    return best && !isWater(best[0], best[1]) ? best : from;
  };
  for (const l of res.lanes) { // a lane is a street like any other: it joins the graph so lots can front it
    const ends = [meet(l.pts[0], l.pts[1]), meet(l.pts[1], l.pts[0])];
    if (ends[0] === l.pts[0] && ends[1] === l.pts[1]) continue; // it reaches no street at either end: no lane at all
    l.pts = ends;
    const st = { id: streets.length, name: `${lang.name()} ${rng.pick(STREET_WORDS)}`, pts: l.pts, cls: 1, width: l.width, built: S.founded + S.age * 0.5 * rng.next(), parent: -1 };
    streets.push(st);
    const a = graph.nodes.length; graph.nodes.push({ x: l.pts[0][0], y: l.pts[0][1], edges: [] }, { x: l.pts[1][0], y: l.pts[1][1], edges: [] });
    graph.edges.push({ a, b: a + 1, street: st.id, width: l.width, cls: 1, live: true });
  }
  const blocks = res.blocks.map((b, id) => ({ ...b, id, cells: 0, bbox: [0, 0, 0, 0] }));
  return { blocks, graph };
}

/** Mark the hexes a block polygon covers (the raster is derived from the polygons, never the other way round). */
function rasteriseBlock(b, blockId, grid) {
  const [bx0, by0, bx1, by1] = polyBox(b.poly);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, n = 0;
  const take = (i) => {
    blockId[i] = b.id; n++;
    x0 = Math.min(x0, grid.x[i]); x1 = Math.max(x1, grid.x[i]); y0 = Math.min(y0, grid.y[i]); y1 = Math.max(y1, grid.y[i]);
  };
  grid.box(bx0, by0, bx1, by1, (i) => { if (grid.inFrame(i) && pointInPoly(grid.x[i], grid.y[i], b.poly)) take(i); });
  if (!n) take(grid.near(b.cx, b.cy));
  b.cells = n; b.bbox = [x0, y0, x1, y1]; // metres, centre to centre
}

/** Connected components of buildable hexes, with area, centroid and principal axis. */
function labelBlocks(grid, buildable, blockId) {
  const blocks = [], stack = [];
  for (let s = 0; s < buildable.length; s++) {
    if (!buildable[s] || blockId[s] >= 0) continue;
    const id = blocks.length, ox = grid.x[s], oy = grid.y[s];
    let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    blockId[s] = id; stack.push(s);
    while (stack.length) {
      const c = stack.pop(), x = grid.x[c] - ox, y = grid.y[c] - oy;
      n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
      x0 = Math.min(x0, grid.x[c]); x1 = Math.max(x1, grid.x[c]); y0 = Math.min(y0, grid.y[c]); y1 = Math.max(y1, grid.y[c]);
      for (let k = 0; k < 6; k++) {
        const j = grid.nbr[c * 6 + k];
        if (j >= 0 && buildable[j] && blockId[j] < 0) { blockId[j] = id; stack.push(j); }
      }
    }
    const mx = sx / n, my = sy / n, cxx = sxx / n - mx * mx, cyy = syy / n - my * my, cxy = sxy / n - mx * my;
    blocks.push({ id, cells: n, area: n * grid.area, cx: ox + mx, cy: oy + my, angle: 0.5 * Math.atan2(2 * cxy, cxx - cyy), w: x1 - x0 + grid.cs, h: y1 - y0 + grid.cs, bbox: [x0, y0, x1, y1] });
  }
  return blocks;
}

function placeDistrictSeeds(districts, plan, blocks, water, elev, rng, grid) {
  const seeds = [], core = plan.core;
  const nearWater = blocks.filter((b) => grid.within(b.cx, b.cy, grid.cs * 4.3, (i) => water[i] > 0));
  const elevOf = (b) => elev[grid.near(b.cx, b.cy)];
  const high = blocks.slice().sort((a, b) => elevOf(b) - elevOf(a)), low = high.slice().reverse();
  const pickBlock = (list) => (list.length ? rng.pick(list.slice(0, Math.max(1, Math.ceil(list.length * 0.3)))) : blocks.length ? rng.pick(blocks) : { cx: core.x, cy: core.y });
  for (const d of districts) {
    let at;
    if (d.type === 'Historic core') at = { cx: core.x, cy: core.y };
    else if (d.near === 'centre') at = pickBlock(blocks.filter((b) => Math.hypot(b.cx - core.x, b.cy - core.y) < plan.R * 0.45));
    else if (d.near === 'port' || d.type === 'Port or waterfront') at = pickBlock(nearWater);
    else if (d.near === 'high') at = pickBlock(high);
    else if (d.near === 'low') at = pickBlock(low);
    else if (d.near === 'edge' || d.near === 'outer') at = pickBlock(blocks.filter((b) => Math.hypot(b.cx - core.x, b.cy - core.y) > plan.R * 0.65));
    else at = pickBlock(blocks);
    seeds.push({ x: at.cx, y: at.cy, district: d.id, weight: 0.6 + d.share * 3 });
  }
  return seeds;
}

/** Population at a year, from the settlement's own curve. */
export function popAt(S, year) {
  const c = S.popCurve;
  if (!c?.length) return S.pop;
  if (year <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) if (year <= c[i][0]) return lerp(c[i - 1][1], c[i][1], (year - c[i - 1][0]) / Math.max(1, c[i][0] - c[i - 1][0]));
  return c.at(-1)[1];
}

/* ---------- buildings ---------- */

function placeBuildings(plan, S, blocks, districts, { street, blockId, water, grid, tl, rng }) {
  const out = [];
  // distance to the nearest street, with the direction toward it, by breadth-first search from the street hexes
  const { dist, from } = grid.distanceField((i) => street[i] > 0, 40), cs = grid.cs;
  const material = MATERIALS[clamp(tl + 1, 0, 5)];
  const depthM = [9, 11, 12, 16, 20][tl];
  const frontCells = Math.max(1, Math.ceil(depthM / grid.d) + 1);
  // estimate the building count to scale footprints on very large towns
  const estimate = plan.popShown / [5, 5, 6, 5, 4][tl];
  const cap = 22000, fScale = Math.max(1, Math.sqrt(estimate / cap));
  const occ = new Map(), cell = 3 * cs;
  const taken = (x, y, r) => {
    const ox = Math.floor(x / cell), oy = Math.floor(y / cell);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) for (const b of occ.get(`${ox + dx},${oy + dy}`) ?? []) if (Math.hypot(b.x - x, b.y - y) < b.r + r) return true;
    return false;
  };
  const mark = (x, y, r) => { const k = `${Math.floor(x / cell)},${Math.floor(y / cell)}`; (occ.get(k) ?? occ.set(k, []).get(k)).push({ x, y, r }); };
  for (const b of blocks) {
    if (b.open || b.ruined) continue;
    const cells = [], [x0, y0, x1, y1] = b.bbox;
    grid.box(x0, y0, x1, y1, (i) => { if (blockId[i] === b.id && dist[i] >= 0 && dist[i] <= frontCells) cells.push(i); });
    const use0 = b.use;
    for (const i of rng.shuffle(cells)) {
      const px = grid.x[i] + (rng.next() - 0.5) * cs, py = grid.y[i] + (rng.next() - 0.5) * cs;
      if (!rng.chance(b.density * 0.95 * clamp(1.3 - (dist[i] / (frontCells + 1)) * 0.5, 0.5, 1))) continue;
      const sx = grid.x[from[i]], sy = grid.y[from[i]];
      const faceAngle = Math.atan2(py - sy, px - sx) + Math.PI / 2;
      let use = use0 === 'Mixed' ? rng.pick(['Residential', 'Residential', 'Commercial', 'Residential', 'Workshop']) : use0;
      if (use === 'Commercial' && dist[i] > 2) use = 'Residential';
      if (use === 'Civic') use = rng.chance(0.3) ? 'Civic' : 'Residential';
      const big = ['Industrial', 'Military', 'Utility', 'Transport'].includes(use) ? 2.2 : ['Commercial', 'Civic', 'Religious'].includes(use) ? 1.5 : 1;
      const fw = (5.5 + rng.next() * 5 + b.wealth * 5) * big * fScale, fd = (6 + rng.next() * 6 + b.wealth * 4) * (big > 1 ? 1.4 : 1) * fScale;
      const r = Math.max(fw, fd) * 0.62;
      if (taken(px, py, r) || px < r || py < r || px > plan.width - r || py > plan.height - r) continue;
      if (water[grid.near(px, py)]) continue;
      mark(px, py, r);
      const centrality = 1 - Math.min(1, Math.hypot(px - plan.core.x, py - plan.core.y) / plan.R);
      const storeys = clamp(Math.round(1 + b.wealth * (tl >= 3 ? 3 : 1.2) + centrality * (tl >= 2 ? 2.2 : 0.6) + (tl >= 4 ? 1 : 0) + rng.next() - 0.4), 1, tl >= 4 ? 14 : tl >= 3 ? 8 : tl >= 2 ? 4 : 3);
      out.push({
        x: px, y: py, w: fw, h: fd, a: faceAngle, block: b.id, use, storeys, built: Math.min(S.year, Math.round(b.built + rng.next() * 18)),
        mat: b.scar?.kind === 'fire' && tl >= 1 ? (tl >= 3 ? 'concrete' : 'stone') : material[Math.min(material.length - 1, Math.floor(rng.next() * (b.wealth * 0.8 + 0.3) * material.length))], district: b.district,
      });
    }
  }
  void districts;
  return out;
}

/**
 * Streets steeper than a cart can climb become stepped lanes (drawn with the stairs symbol): the grade a cart holds is about 1 in 7
 * at TL0 falling to 1 in 12 at TL3–4. Marks `stepped` on a street and the fraction of it that is stepped.
 */
function markSteppedLanes(plan, streets, elev, grid, tl) {
  const limit = [1 / 7, 1 / 8, 1 / 10, 1 / 12, 1 / 12][clamp(tl, 0, 4)];
  const z = (x, y) => elev[grid.near(x, y)];
  let steppedCount = 0;
  for (const st of streets) {
    if (st.main || st.pts.length < 3) { st.stepped = false; st.steppedFrac = 0; continue; }
    let steep = 0, total = 0;
    for (let i = 1; i < st.pts.length; i++) {
      const [x0, y0] = st.pts[i - 1], [x1, y1] = st.pts[i], len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 1) continue;
      total += len;
      if (Math.abs(z(x1, y1) - z(x0, y0)) / len > limit) steep += len;
    }
    st.steppedFrac = total ? steep / total : 0;
    st.stepped = st.steppedFrac > 0.4;
    if (st.stepped) steppedCount++;
  }
  plan.steppedLanes = steppedCount;
}

const SCAR_RULES = [
  [/fire|burn/i, 'fire'], [/flood|surge|tsunami|river flood/i, 'flood'], [/earthquake|quake/i, 'earthquake'], [/war|raid|siege|sack|battle/i, 'war'],
  [/landslide/i, 'landslide'], [/epidemic|plague/i, null],
];

/**
 * Disasters in the chronicle leave their mark on real blocks: fires burn the dense old core, floods the lowest ground, quakes a
 * cluster, wars and raids the edge. A scarred block is rebuilt some years later (after a fire, in stone or brick), or, now and
 * then, left empty. The timeline shows the block burnt in between.
 * @returns {{year: number, kind: string, blocks: number[]}[]}
 */
function applyScars(plan, S, blocks, rng) {
  const scars = [];
  if (!S.events?.length || !blocks.length) return scars;
  const core = plan.core, dist = (b) => Math.hypot(b.cx - core.x, b.cy - core.y);
  for (const e of S.events) {
    if (!['disaster', 'conflict'].includes(e.cat) || e.year >= S.year) continue;
    // the world's events say what they did; invented ones are read by their names
    const kind = e.source === 'planet' ? e.harm : SCAR_RULES.find(([rx]) => rx.test(e.name))?.[1];
    if (!kind) continue;
    const alive = blocks.filter((b) => !b.open && (b.firstBuilt ?? b.built) <= e.year - 1 && !b.scar);
    if (!alive.length) continue;
    const share = e.severity ? 0.01 + 0.14 * e.severity : 0.03 + 0.08 * rng.next();
    const n = clamp(Math.round(alive.length * share), 1, e.severity ? 60 : 12);
    let pool;
    if (kind === 'fire') pool = alive.slice().sort((a, b) => b.density - a.density || dist(a) - dist(b));
    else if (kind === 'flood') pool = alive.slice().sort((a, b) => a.elev - b.elev);
    else if (kind === 'war') pool = alive.slice().sort((a, b) => dist(b) - dist(a));
    else { const seed = rng.pick(alive); pool = alive.slice().sort((a, b) => Math.hypot(a.cx - seed.cx, a.cy - seed.cy) - Math.hypot(b.cx - seed.cx, b.cy - seed.cy)); }
    const hit = pool.slice(0, n);
    for (const b of hit) {
      b.firstBuilt = b.firstBuilt ?? b.built;
      b.scar = { year: Math.round(e.year), kind };
      const recent = S.year - e.year < 6;
      if (recent || rng.chance(0.22)) { b.ruined = true; b.built = S.year + 1; } // left empty (or still being cleared)
      else b.built = Math.min(S.year - 1, Math.round(e.year + 3 + rng.next() * 17));
    }
    scars.push({ year: Math.round(e.year), kind, name: e.name, blocks: hit.map((b) => b.id) });
  }
  return scars;
}

/**
 * Lots: each block is cut again and again across its longer side into plots the size the tech level, wealth and density call for;
 * buildings are then assigned to the lot they stand on. Returns oriented rectangles in metres.
 */
function cutLots(plan, S, rng) {
  const { blocks, blockId, grid, tl } = plan, cs = grid.cs, lots = [];
  const base = [160, 210, 260, 340, 420][clamp(tl, 0, 4)];
  const byBlock = new Map(blocks.map((b) => [b.id, []]));
  for (const bd of plan.buildings) byBlock.get(bd.block)?.push(bd);
  for (const b of blocks) {
    if (b.open) continue;
    const target = Math.max(base * (0.7 + 0.8 * b.wealth) * (1.25 - 0.4 * b.density), b.area / 260);
    const c = Math.cos(b.angle), s = Math.sin(b.angle);
    // the block's extent in its own principal frame
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    const [x0, y0, x1, y1] = b.bbox;
    grid.box(x0, y0, x1, y1, (i) => {
      if (blockId[i] !== b.id) return;
      const px = grid.x[i] - b.cx, py = grid.y[i] - b.cy, u = px * c + py * s, v = -px * s + py * c;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    });
    if (!Number.isFinite(u0)) continue;
    u0 -= cs / 2; u1 += cs / 2; v0 -= cs / 2; v1 += cs / 2; // cells are points here: pad to their full extent
    const stack = [[u0, u1, v0, v1]], mine = [];
    while (stack.length && mine.length < 400) {
      const [a0, a1, b0, b1] = stack.pop(), w = a1 - a0, h = b1 - b0;
      if (w * h > target * 1.6 && Math.max(w, h) > 8) { // cut across the longer side, a little off centre
        const t = 0.5 + (rng.next() - 0.5) * 0.2;
        if (w >= h) { const m = a0 + w * t; stack.push([a0, m, b0, b1], [m, a1, b0, b1]); } else { const m = b0 + h * t; stack.push([a0, a1, b0, m], [a0, a1, m, b1]); }
        continue;
      }
      const cu = (a0 + a1) / 2, cv = (b0 + b1) / 2, px = b.cx + cu * c - cv * s, py = b.cy + cu * s + cv * c;
      const at = grid.at(px, py);
      if (at < 0 || blockId[at] !== b.id) continue; // the piece lies in a street or beyond the block
      mine.push({ block: b.id, x: px, y: py, w, h, a: b.angle, built: b.built, building: -1 });
    }
    for (const bd of byBlock.get(b.id)) {
      const lot = mine.find((l) => { const dx = bd.x - l.x, dy = bd.y - l.y, lc = Math.cos(-l.a), ls = Math.sin(-l.a); return Math.abs(dx * lc - dy * ls) <= l.w / 2 && Math.abs(dx * ls + dy * lc) <= l.h / 2; })
        ?? mine.reduce((best, l) => (!best || Math.hypot(bd.x - l.x, bd.y - l.y) < Math.hypot(bd.x - best.x, bd.y - best.y) ? l : best), null);
      if (lot) { bd.lot = lots.length + mine.indexOf(lot); if (lot.building < 0) lot.building = 0; lot.built = Math.min(lot.built, bd.built); lot.use = bd.use; }
    }
    lots.push(...mine);
  }
  void S;
  return lots;
}

/** The least share of a town's floor that is somewhere to live (ports, fields and stations apart), in a small place and a large. */
const HOMES = { small: 0.8, large: 0.6, upTo: 2000 };

/**
 * People are housed before anything else is built for them. Where the blocks' uses leave too little of the town to live in,
 * buildings are turned to homes until there is enough: first the shops, halls and shrines that stand among houses, at the
 * edge before the centre. A shop in a larger town keeps its trade with a home over it.
 */
function houseThePeople(plan, S) {
  const floor = (b) => (b.area ?? b.w * b.h) * b.storeys, home = (b) => b.use === 'Residential' || b.use === 'Mixed';
  const own = plan.buildings.filter((b) => !b.site);
  const all = own.reduce((a, b) => a + floor(b), 0), small = S.pop <= HOMES.upTo, want = all * (small ? HOMES.small : HOMES.large);
  let homes = own.reduce((a, b) => a + (home(b) ? floor(b) : 0), 0);
  if (homes >= want) return;
  const from = (b) => Math.hypot(b.x - plan.core.x, b.y - plan.core.y);
  const among = (b) => { const d = S.districts[b.district]; return d && (d.use === 'Residential' || d.use === 'Mixed') ? 0 : 1; };
  const rank = { Commercial: 0, Workshop: 1, Civic: 2, Religious: 2, Military: 3, Utility: 4, Transport: 4, Warehouse: 4, Industrial: 4 };
  const turn = own.filter((b) => !home(b)).sort((a, b) => (a.facility ? 1 : 0) - (b.facility ? 1 : 0) || (rank[a.use] ?? 4) - (rank[b.use] ?? 4) || among(a) - among(b) || from(b) - from(a));
  const kept = new Set(); // one of each kind of public and trading building stays as it is while there are others to turn
  const spare = turn.filter((b) => { if ((rank[b.use] ?? 4) >= 4 || kept.has(b.use)) return true; kept.add(b.use); return false; });
  for (const b of [...spare, ...turn.filter((x) => !spare.includes(x))]) {
    if (homes >= want) break;
    // a facility keeps its work, with people living in it; so does a shop or workshop in a town of any size
    b.use = b.facility || (!small && (b.use === 'Commercial' || b.use === 'Workshop')) ? 'Mixed' : 'Residential';
    if (plan.lots?.[b.lot]) plan.lots[b.lot].use = b.use;
    homes += floor(b);
  }
}

/** The simulated population shared out by floor area, so the buildings house the people the world says live here. */
function assignResidents(plan) {
  const footprint = (bd) => bd.area ?? bd.w * bd.h;
  let floor = 0;
  for (const bd of plan.buildings) if (!bd.site && (bd.use === 'Residential' || bd.use === 'Mixed')) floor += footprint(bd) * bd.storeys;
  const k = floor > 0 ? (plan.popShown * 0.94) / floor : 0;
  for (const bd of plan.buildings) {
    if (bd.site) bd.residents = 0; // port, field and station buildings are workplaces
    else bd.residents = bd.use === 'Residential' || bd.use === 'Mixed' ? Math.max(1, Math.round(footprint(bd) * bd.storeys * k)) : Math.round(footprint(bd) * 0.02);
  }
}

/**
 * Raster-fallback buildings are rotated rectangles placed on a cell grid; keep only those that sit legally: dry, off the street
 * cells, clear of transport precincts and of each other. A building that does not fit is shrunk, then dropped.
 */
function tidyRaster(list, { street, water, sites, occ, grid, blockId }) {
  const out = [], cellAt = (x, y) => grid.near(x, y);
  for (const bd of list) {
    const ny = Math.cos(bd.a), nx = -Math.sin(bd.a); // the building's own "inward" axis; nudging along it moves it off a street it crowds
    let done = false;
    for (const f of [1, 0.85, 0.7, 0.55]) {
      for (const dv of [0, 1.5, -1.5, 3, -3, 5, -5, 8, -8]) {
        const p = { x: bd.x + nx * dv, y: bd.y + ny * dv, w: bd.w * f, h: bd.h * f, a: bd.a, round: false };
        const pts = [...corners(p), [p.x, p.y]];
        if (blockId[cellAt(p.x, p.y)] !== bd.block || pts.some(([x, y]) => water[cellAt(x, y)] || street[cellAt(x, y)])) continue;
        if (sites.some((s) => obbOverlap(p, s.rect, 1.2)) || occ.collides([p], 0.4)) continue;
        occ.add([p]);
        out.push({ ...bd, x: p.x, y: p.y, w: p.w, h: p.h, parts: [p], shape: 'rectangle', area: p.w * p.h });
        done = true; break;
      }
      if (done) break;
    }
  }
  return out;
}

/* ---------- walls and fields ---------- */

function buildWall(plan, blocks, mains, { cs, tl, S }) {
  const core = plan.core, n = 72, radial = new Float32Array(n);
  for (const b of blocks) {
    const dx = b.cx - core.x, dy = b.cy - core.y, a = Math.floor(((Math.atan2(dy, dx) + Math.PI) / (Math.PI * 2)) * n) % n;
    if (b.built <= S.founded + S.age * 0.55) radial[a] = Math.max(radial[a], Math.hypot(dx, dy) + Math.sqrt(b.area) * 0.5);
  }
  const inner = plan.R * 0.55;
  for (let i = 0; i < n; i++) if (!radial[i]) radial[i] = inner;
  const sm = Float32Array.from(radial);
  for (let pass = 0; pass < 4; pass++) for (let i = 0; i < n; i++) sm[i] = (sm[(i + n - 1) % n] + sm[i] * 2 + sm[(i + 1) % n]) / 4;
  const pts = [];
  for (let i = 0; i < n; i++) { const a = -Math.PI + ((i + 0.5) / n) * Math.PI * 2, rr = Math.max(sm[i], inner * 0.8) + cs * 1.5; pts.push([core.x + Math.cos(a) * rr, core.y + Math.sin(a) * rr]); }
  const kind = tl <= 0 ? 'palisade' : tl === 1 ? 'curtain wall' : tl === 2 ? (S.pop > 20000 ? 'bastioned wall' : 'curtain wall') : tl === 3 ? 'perimeter fence' : 'defence perimeter';
  const gates = [];
  for (const m of mains) {
    let best = null, bd = Infinity;
    for (let i = 0; i < pts.length; i++) {
      for (let k = 1; k < m.pts.length; k++) {
        const d = Math.hypot(m.pts[k][0] - pts[i][0], m.pts[k][1] - pts[i][1]);
        if (d < bd) { bd = d; best = { x: pts[i][0], y: pts[i][1], road: m.name, idx: i }; }
      }
    }
    if (best && bd < plan.R * 0.5) gates.push({ ...best, name: `${m.name.replace(/ (Street|Road|Highway|Pike|Avenue|Causeway)$/, '')} Gate` });
  }
  return { kind, pts, gates, towerEvery: 45 };
}

function buildParcels(plan, { grid, rng, water, street, blockId, tl }) {
  const parcel = new Int16Array(grid.n).fill(-1), seeds = [];
  const farRing = plan.R * 1.15, n = clamp(Math.round(plan.R / 28), 10, 160), size = [260, 300, 340, 400, 420][tl];
  for (let i = 0; i < n * 6 && seeds.length < n; i++) {
    const a = rng.next() * Math.PI * 2, d = lerp(farRing, Math.min(plan.width, plan.height) * 0.48, Math.sqrt(rng.next()));
    const x = plan.core.x + Math.cos(a) * d, y = plan.core.y + Math.sin(a) * d * 0.8;
    if (x < 0 || y < 0 || x >= plan.width || y >= plan.height || water[grid.near(x, y)]) continue;
    if (seeds.some((s) => Math.hypot(s.x - x, s.y - y) < size * 0.6)) continue;
    seeds.push({ x, y, crop: rng.int(0, 3), angle: rng.next() * Math.PI });
  }
  for (let i = 0; i < grid.n; i++) {
      if (water[i] || street[i] || blockId[i] >= 0 || !grid.inFrame(i)) continue;
      const px = grid.x[i], py = grid.y[i];
      if (Math.hypot(px - plan.core.x, py - plan.core.y) < farRing * 0.98) continue;
      let best = -1, bd = size * 1.2;
      seeds.forEach((s, k) => { const d = Math.hypot(px - s.x, py - s.y); if (d < bd) { bd = d; best = k; } });
      parcel[i] = best;
  }
  return { parcel, seeds };
}

/** Name the facilities and put each in the building nearest where it belongs. */
function placeFacilities(plan, S, rng) {
  const places = [], core = plan.core, used = new Set(), { grid, water } = plan;
  const toWater = grid.distanceField((i) => water[i] > 0).dist;
  const nearestWater = (b) => { const d = toWater[grid.near(b.x, b.y)]; return d < 0 ? 1e9 : d; };
  const choose = (pred, scoreFn) => {
    let best = null, bs = Infinity;
    for (const b of plan.buildings) { if (b.site || used.has(b) || !pred(b)) continue; const s = scoreFn(b); if (s < bs) { bs = s; best = b; } }
    return best;
  };
  const harbour = (plan.sites ?? []).find((s) => s.type === 'seaport' || s.type === 'riverport');
  for (const f of S.facilities ?? []) {
    let b;
    if (f.key === 'market') { const blk = plan.blocks.find((x) => x.use === 'market'); places.push({ name: f.name, key: f.key, x: blk?.cx ?? core.x, y: blk?.cy ?? core.y, square: true }); continue; }
    if (['docks', 'port'].includes(f.key) && harbour) { places.push({ name: f.name, key: f.key, x: harbour.center[0], y: harbour.center[1], site: harbour.id }); continue; }
    if (['docks', 'port'].includes(f.key)) b = choose(() => true, nearestWater);
    else if (['barracks', 'armoury', 'watch'].includes(f.key)) b = choose((x) => x.use === 'Military' || x.use === 'Residential', (x) => Math.hypot(x.x - core.x, x.y - core.y) * (x.use === 'Military' ? 0.4 : 1) + rng.next() * 80);
    else if (['mine', 'refinery', 'factory', 'sawmill', 'fabber', 'scrapyard', 'shipyard', 'power'].includes(f.key)) b = choose((x) => x.use === 'Industrial', () => rng.next() * 100);
    else if (['temple', 'admin', 'court', 'school', 'hospital', 'clinic', 'lab'].includes(f.key)) b = choose(() => true, (x) => Math.hypot(x.x - core.x, x.y - core.y) * (x.use === 'Civic' || x.use === 'Religious' ? 0.4 : 1) + rng.next() * 120);
    else b = choose(() => true, () => rng.next() * 1000);
    if (!b) continue;
    used.add(b); b.facility = f.key; b.use = b.use === 'Residential' ? 'Civic' : b.use;
    b.storeys = Math.max(b.storeys, 2); // a facility is a bigger building than a house, but never grows past its lot, so it stays clear of its neighbours
    if (!b.parts) { b.w *= 1.3; b.h *= 1.2; }
    places.push({ name: f.name, key: f.key, x: b.x, y: b.y, building: plan.buildings.indexOf(b) });
  }
  for (const s of plan.sites ?? []) if (!places.some((p) => p.site === s.id)) places.push({ name: s.name, key: s.type, x: s.center[0], y: s.center[1], site: s.id });
  return places;
}

/** Orbital, tunnelled, platform and tower settlements have no ground to stand on: a schematic stands in. */
function schematic(plan, S, rng) {
  plan.schematicKind = S.form;
  const n = clamp(S.districts.length, 3, 12), nodes = [], links = [];
  const cx = plan.width / 2, cy = plan.height / 2;
  S.districts.forEach((d, i) => {
    if (S.form === 'ring') { const a = (i / n) * Math.PI * 2; nodes.push({ x: cx + Math.cos(a) * plan.R * 1.2, y: cy + Math.sin(a) * plan.R * 1.2 * 0.7, district: i, r: 30 + d.share * 200 }); links.push([i, (i + 1) % n]); }
    else if (S.form === 'tower') { nodes.push({ x: cx + (rng.next() - 0.5) * 80, y: plan.height * 0.1 + (i / n) * plan.height * 0.8, district: i, r: 20 + d.share * 120 }); if (i) links.push([i - 1, i]); }
    else if (S.form === 'platform') { const a = rng.next() * Math.PI * 2, rr = plan.R * (0.3 + rng.next() * 0.9); nodes.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr * 0.7, district: i, r: 20 + d.share * 150 }); if (i) links.push([i - 1, i]); }
    else { const a = rng.next() * Math.PI * 2, rr = plan.R * (0.2 + rng.next() * 1.2); nodes.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr * 0.7, district: i, r: 20 + d.share * 150 }); if (i) links.push([rng.int(0, i - 1), i]); }
  });
  Object.assign(plan, { nodes, links, streets: [], blocks: [], buildings: [], places: [], stats: { nodes: nodes.length } });
  return plan;
}
