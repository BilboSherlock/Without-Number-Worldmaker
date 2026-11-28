/**
 * Building the town: the programme (programme.js) is fitted to plots (parcels.js) with the types and forms of the
 * catalogue (typology.js, forms.js) in the local fabric (fabric.js). Public buildings and works claim their places first,
 * farms take the outskirts, and homes fill outward from the centre until every household has one.
 */
import { clamp, lerp } from '../kernel/math.js';
import { CONDITIONS } from '../data/settlement.data.js';
import { Fabric, WALLS, ROOFS } from './fabric.js';
import { households, establishments, RANK_WEALTH } from './programme.js';
import { DWELLINGS, ESTABLISHMENTS, BUILDING_TYPES, dwellingChoices, typeName } from './typology.js';
import { shape } from './forms.js';
import { Parcels, frontages, pointAt, inPlot } from './parcels.js';
import { boundsOf, footprintArea, corners, obbOverlap } from './buildings.js';
import { pointInPoly, bbox, centroid } from './geom.js';

/** Floor a household takes in a block of flats, m², by tech level. */
const FLAT = [38, 42, 52, 78, 70];
const FLAT_SIZE = { elite: 2, middle: 1.35, craft: 1, clergy: 1, farm: 1, military: 0.6, labour: 0.8, poor: 0.6 };

/** What each kind of district draws to itself. */
const DISTRICT_DRAWS = {
  Religious: /temple|shrine|monastery/, Military: /barracks|armoury|watch|keep|barrack/, Industrial: /factory|smelter|foodworks|potter|tannery|brewery|workshop|smithy|plant|scrapyard/,
  'Warehouse and logistics': /warehouse|stables|customs|granary/, 'Port or waterfront': /warehouse|fishery|boatyard|customs|tavern/,
  Market: /shop|tavern|restaurant|inn|bakery|butcher|guildhall/, Commercial: /shop|tavern|restaurant|inn|office|supermarket/, Entertainment: /tavern|theatre|restaurant|inn/,
  Corporate: /office|datacentre|restaurant/, Administrative: /hall|court|office/, Civic: /hall|court|school|library|clinic|bathhouse/, 'Academic or research': /lab|school|library/, 'Historic core': /temple|hall|inn|shop|guildhall|tavern/,
};
const SIGNS_A = ['Red', 'White', 'Black', 'Golden', 'Blue', 'Green', 'Old', 'Broken', 'Lucky', 'Silent', 'Three', 'Last'];
const SIGNS_B = ['Lion', 'Boar', 'Star', 'Anchor', 'Crown', 'Wheel', 'Lantern', 'Stag', 'Comet', 'Barrel', 'Key', 'Bell'];

const triangular = (rng, [lo, mid, hi]) => { const u = rng.next(), p = (mid - lo) / Math.max(1e-6, hi - lo); return u < p ? lo + Math.sqrt(u * (hi - lo) * (mid - lo)) : hi - Math.sqrt((1 - u) * (hi - lo) * (hi - mid)); };
/** Floor area of a building's parts, each over its own storeys. */
const floorOf = (parts) => parts.reduce((a, p) => a + (p.role === 'chimney' || p.role === 'mast' || p.role === 'wheel' ? 0 : p.w * p.h * (p.round ? Math.PI / 4 : 1) * p.storeys), 0);

/**
 * @param {object} plan the plan so far: grid, water, elev, core, R, popShown, seed
 * @param {object} S the settlement
 * @param {{blocks:object[], streets:object[], index:object, rng:object, tl:number, ctx:object, lang:object, slope:Float32Array,
 *   buildableSlope:number, sites:object[], occ:object, blockId:Int32Array, graph:boolean}} o
 * @returns {{lots:object[], buildings:object[], places:object[]}} and sets plan.fabric, plan.homes, plan.shapeStats
 */
export function buildTown(plan, S, o) {
  const { blocks, streets, index, rng, tl, ctx, lang, slope, sites, occ, blockId } = o;
  const { grid, water, core, R } = plan;
  const fabric = new Fabric(S, ctx, tl, rng.fork('fabric'));
  const people = Math.max(1, Math.round(plan.popShown * 0.94));
  const homes = households(S, tl, people, ctx.world);
  const remaining = { ...homes.byRank };
  const left = () => Object.values(remaining).reduce((a, b) => a + b, 0);
  const lots = [], buildings = [], unplaced = {}, shapes = {};

  /* ---------- the ground ---------- */
  const inSite = (x, y) => sites.some((s) => pointInPoly(x, y, s.poly));
  // a precinct keeps a clear metre round it
  const inPrecinct = (parts) => sites.some((s) => parts.some((p) => obbOverlap(p, s.rect, 1.2)));
  const free = (x, y) => { const i = grid.at(x, y); return i >= 0 && !water[i] && slope[i] < o.buildableSlope * 1.25 && !(plan.reserved?.[i] && inSite(x, y)); };
  const parcels = new Parcels({ index, free, step: Math.max(1.5, grid.cs * 0.9) });
  const CELL = 120, near = new Map();
  if (o.graph) blocks.forEach((b) => { const [x0, y0, x1, y1] = bbox(b.poly); for (let y = Math.floor(y0 / CELL); y <= Math.floor(y1 / CELL); y++) for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++) { const k = y * 100003 + x; (near.get(k) ?? near.set(k, []).get(k)).push(b); } });
  const blockAt = (x, y) => {
    if (o.graph) return near.get(Math.floor(y / CELL) * 100003 + Math.floor(x / CELL))?.find((b) => pointInPoly(x, y, b.poly)) ?? null;
    const i = grid.at(x, y);
    return i >= 0 && blockId[i] >= 0 ? blocks[blockId[i]] : null;
  };

  /* ---------- how each stretch of frontage lies ---------- */
  const wind = (() => {
    const { W, town } = ctx;
    if (W?.windU && town) { const u = W.windU[town.cell], v = W.windV[town.cell], l = Math.hypot(u, v); if (l > 0.05) return [u / l, -v / l]; }
    const a = rng.fork('wind').next() * Math.PI * 2;
    return [Math.cos(a), Math.sin(a)];
  })();
  const heightAt = (x, y) => plan.elev[grid.near(x, y)];
  const coreZ = heightAt(core.x, core.y);
  const market = blocks.find((b) => b.use === 'market');
  // roads run on past the town: only the frontage near it is worth walking
  const runs = frontages(streets).filter((r) => Math.hypot(r.mid[0] - core.x, r.mid[1] - core.y) < R * 1.5);
  for (const run of runs) {
    const [x, y] = run.mid, dx = x - core.x, dy = y - core.y, d = Math.hypot(dx, dy);
    run.d = d;
    run.c = o.centrality ?? 1 - Math.min(1, d / R);
    // how urban a spot is: its nearness to the middle, and a little the size of the whole
    run.u = clamp(run.c * 0.75 + Math.log10(Math.max(1, plan.popShown) / 1200) * 0.12, 0, 1);
    run.downwind = d > 1 ? ((dx * wind[0] + dy * wind[1]) / d) * (1 - run.c) : 0;
    run.wet = grid.within(x, y, 45, (i) => water[i] > 0) ? 1 : 0;
    run.high = clamp((heightAt(x, y) - coreZ) / 25, -1, 1);
    run.district = S.districts[blockAt(x, y)?.district ?? nearestDistrict(plan, x, y)] ?? S.districts[0];
    run.square = market ? clamp(1 - Math.hypot(x - market.cx, y - market.cy) / Math.max(60, R * 0.3), 0, 1) : 0;
    run.noise = rng.next();
    run.main = run.street.cls >= 3 || !!run.street.main;
  }

  /* ---------- putting one building on one plot ---------- */
  const dated = (block) => Math.min(S.year, Math.round(block.built + rng.next() * 18));
  const condition = (wealth, built) => CONDITIONS[clamp(Math.round(rng.next() * 1.8 + (1 - wealth) * 1.8 + (S.year - built) / 220 - 0.6), 0, 4)];

  /** Storeys, walls, roof and colours of a building of a type for a rank. */
  function dress(type, rank, block, u) {
    const [lo, hi] = type.storeys, top = Math.max(1, Math.min(hi, fabric.maxStoreys));
    const storeys = clamp(Math.round(lo + (top - lo) * clamp(u * 0.8 + (rng.next() - 0.5) * 0.7, 0, 1)), Math.min(lo, top), top);
    const grade = RANK_WEALTH[rank] ?? clamp(Math.round(block.wealth * 4), 0, 4);
    const proof = !!block.scar && block.scar.kind === 'fire' && tl >= 1;
    const walls = fabric.wall(grade, storeys, rng, proof);
    const deep = ['slab', 'perimeter', 'tower', 'hall', 'module'].includes(type.form);
    const roofShape = fabric.roofShape(grade, rng, deep);
    const roofing = fabric.roofing(grade, walls, rng, roofShape === 'flat');
    return { storeys, walls, roofing, roofShape, grade };
  }

  function record(type, parts, yard, look, block, more) {
    const jitter = (rng.next() - 0.5) * 18, box = boundsOf(parts), built = dated(block);
    return {
      x: box.x, y: box.y, w: box.w, h: box.h, a: box.a, parts, yard,
      type: type.id, shape: typeName(type.id, tl).toLowerCase(), use: type.use, block: block.id, district: block.district,
      storeys: look.storeys, area: footprintArea(parts), floor: floorOf(parts), built,
      walls: look.walls, roofing: look.roofing, roofShape: look.roofShape, mat: fabric.wallName(look.walls), roof: ROOFS[look.roofing].name,
      wallColor: fabric.colour(WALLS, look.walls, jitter), roofColor: fabric.colour(ROOFS, look.roofing, jitter * 0.7),
      households: 0, residents: 0, rank: look.rank ?? null, condition: condition(block.wealth, built), street: -1, number: 0, corner: false, ...more,
    };
  }

  /**
   * Try to cut a plot at `s` along a run and build `type` on it.
   * @returns {object|null} the building, with its plot's width
   */
  function place(type, rank, run, s, width, depth) {
    const plot = parcels.cut(run, s, width, depth, Math.min(depth, type.lot[1][0] * 0.82));
    if (!plot) return null;
    const c = centroid(plot.poly), block = blockAt(c[0], c[1]);
    if (!block || block.open || block.ruined) return null;
    const look = dress(type, rank, block, run.u);
    const [b0, b1] = type.back ?? [0.5, 1.5], back = lerp(b0, b1, clamp(block.wealth * 0.7 + rng.next() * 0.5 - run.u * 0.3, 0, 1));
    if (plot.D - back < 2.5 || plot.W < 3.2) return null;
    const made = shape({ W: plot.W, D: plot.D, back, rng, type, storeys: look.storeys, roof: look.roofShape, wealth: block.wealth, tl, templePlan: fabric.templePlan });
    if (!made.parts.length) return null;
    const a = Math.atan2(plot.u[1], plot.u[0]);
    const parts = made.parts.map((p) => {
      const [x, y] = inPlot(plot, p.u + p.w / 2, p.v + p.h / 2);
      // a ridge named in the plot's frame stays so: u along the street, v into the plot
      return { x, y, w: p.w, h: p.h, a, round: !!p.round, role: p.role, roof: p.roof, ridge: p.ridge, storeys: p.storeys ?? look.storeys };
    });
    // the plot is open ground, but check the walls themselves against what a coarse look can miss
    for (const p of parts) for (const [x, y] of [...corners(p), [p.x, p.y]]) if (water[grid.near(x, y)] || !index.clear(x, y, 0.1)) return null;
    if (occ.collides(parts, -0.05) || inPrecinct(parts)) return null;
    const rect = (f) => (f.kind === 'tree' || f.kind === 'sails'
      ? (([x, y]) => ({ kind: f.kind, x, y, r: f.r }))(inPlot(plot, f.u, f.v))
      : { kind: f.kind, poly: [inPlot(plot, f.u, f.v), inPlot(plot, f.u + f.w, f.v), inPlot(plot, f.u + f.w, f.v + f.h), inPlot(plot, f.u, f.v + f.h)] });
    parcels.add(plot);
    occ.add(parts);
    const lot = lots.length;
    const b = record(type, parts, made.yard.map(rect), { ...look, rank }, block, { lot, street: run.street.id, side: run.side, at: s + plot.W / 2 });
    b.corner = index.fronted(...inPlot(plot, -0.1, plot.D * 0.4), 2.5) || index.fronted(...inPlot(plot, plot.W + 0.1, plot.D * 0.4), 2.5);
    lots.push({ block: block.id, poly: plot.poly, area: plot.W * plot.D, x: c[0], y: c[1], w: plot.W, h: plot.D, a, built: block.built, building: buildings.length, use: b.use });
    buildings.push(b);
    shapes[type.id] = (shapes[type.id] ?? 0) + 1;
    b.plotWidth = plot.W;
    return b;
  }

  /** Households a dwelling holds once built. */
  function holds(type, b, rank) {
    if (type.homes !== 'flats') return type.homes;
    const living = b.parts.reduce((a, p) => a + (['chimney', 'shed', 'link', 'curtain'].includes(p.role) ? 0 : p.w * p.h * (p.round ? Math.PI / 4 : 1) * p.storeys), 0);
    return Math.max(1, Math.floor((living * 0.8) / (FLAT[tl] * (FLAT_SIZE[rank] ?? 1))));
  }

  /** Give a building's households their ranks: first `rank`, then whoever still needs a home. */
  function settle(b, rank, n) {
    let want = n;
    for (const r of [rank, ...Object.keys(remaining)]) {
      const take = Math.min(want, remaining[r] ?? 0);
      if (take > 0) { remaining[r] -= take; want -= take; b.households += take; }
      if (!want) break;
    }
    if (b.households && b.use !== 'Residential') b.use = 'Mixed';
  }

  /* ---------- 1. public buildings and works ---------- */
  const requests = establishments(S, tl, { pop: plan.popShown, trade: ctx.town?.trade, coast: runs.some((r) => r.wet) && (S.site === 'Coastal' || S.site === 'Island' || !!ctx.town?.coastal), river: runs.some((r) => r.wet), harbour: sites.some((s) => /seaport|riverport/.test(s.type)) }, rng.fork('programme'));
  const preferred = new Map(); // type → runs, best first
  const bestRuns = (type) => {
    let list = preferred.get(type.id);
    if (list) return list;
    const w = type.where ?? {};
    const score = (r) => r.noise * 0.7 + (w.core ?? 0) * (r.c - 0.5) * 2.4 + (w.front === 'main' ? (r.main ? 1.4 : r.street.cls >= 2 ? 0.5 : -0.4) : r.main ? -0.2 : 0)
      + (w.water ?? 0) * r.wet * 1.5 + (w.wind ?? 0) * r.downwind * 2 + (w.high ?? 0) * r.high + (w.square ?? 0) * r.square * 3 + (w.gate ?? 0) * (r.main && r.c < 0.45 ? 1.5 : 0)
      + (DISTRICT_DRAWS[r.district?.type]?.test(type.id) ? 1.6 : 0);
    list = { order: runs.map((r) => [score(r), r]).sort((a, b) => b[0] - a[0]).map(([, r]) => r), from: 0 };
    preferred.set(type.id, list);
    return list;
  };
  const full = new Set(); // types the town has no more room for
  const stands = new Map(); // type → where each of it was put
  const crowds = (type, run, apart) => apart > 0 && (stands.get(type.id) ?? []).some(([x, y]) => Math.hypot(run.mid[0] - x, run.mid[1] - y) < apart);
  for (const req of requests) {
    const type = ESTABLISHMENTS[req.type] ?? DWELLINGS[req.type];
    if (!type) continue;
    if (full.has(type.id)) { unplaced[req.type] = (unplaced[req.type] ?? 0) + 1; continue; }
    const list = bestRuns(type), small = type.lot[0][2] < 15;
    let built = null;
    for (const scale of [1, 0]) {
      // a small place builds its public buildings small: a hamlet's hall is a larger house
      const grown = clamp(Math.log10(Math.max(1, plan.popShown) / 150) / 1.6, 0, 1), tiny = clamp(plan.popShown / 400, 0.6, 1);
      const size = (range) => (range[0] + (triangular(rng, range) - range[0]) * grown) * tiny;
      const width = scale ? size(type.lot[0]) : type.lot[0][0] * tiny, depth = scale ? size(type.lot[1]) : type.lot[1][0] * tiny;
      for (let k = list.from; k < list.order.length && k < list.from + (small ? 60 : 200) && !built; k++) {
        const run = list.order[k], length = run.line.at.at(-1);
        if (crowds(type, run, (type.apart ?? 0) * (scale ? 1 : 0.4))) continue;
        for (let s = run.from; s < run.to && s + width <= length && !built;) {
          const end = parcels.takenTo(run, s, width);
          if (end !== null) { s = end + 0.01; continue; }
          built = place(type, null, run, s, width, depth);
          s += small ? 4 : 12;
        }
        // what has been found full for a small building need not be tried again
        if (!built && small && !scale && k === list.from) list.from++;
        if (built) (stands.get(type.id) ?? stands.set(type.id, []).get(type.id)).push(run.mid);
      }
      if (built) break;
    }
    if (!built) { unplaced[req.type] = (unplaced[req.type] ?? 0) + 1; full.add(type.id); continue; }
    built.business = type.id;
    built.why = req.why;
    if (req.facility) { built.facility = req.facility; built.name = req.name; }
    else if (type.sign) built.name = `The ${rng.pick(SIGNS_A)} ${rng.pick(SIGNS_B)}`;
    else if (type.use === 'Commercial' || type.use === 'Workshop') built.name = `${lang.name()}’s ${typeName(type.id, tl).toLowerCase()}`;
    else if (type.id === 'temple' || type.id === 'monastery') built.name = `${typeName(type.id, tl)} of ${lang.name()}`;
    // shopkeepers and craftsmen live over their work
    if (type.live && left() > 0 && built.storeys >= (tl >= 3 ? 2 : 1)) settle(built, remaining.craft ? 'craft' : 'middle', 1);
  }

  /* ---------- 2. homes ---------- */
  const informal = (district) => /Informal|Slum/.test(district?.type ?? '');
  function drawRank(run, wealth) {
    const type = run.district?.type;
    const lean = {
      elite: (wealth > 0.6 ? 3 : 0.15) * (run.high > 0.2 ? 1.6 : 1) * (run.downwind > 0.25 ? 0.2 : 1),
      middle: 0.4 + wealth * 1.4, craft: 1 + (run.main ? 0.6 : 0), labour: 1.5 - wealth * 0.8,
      poor: (informal(run.district) ? 8 : wealth < 0.35 ? 2.5 : 0.25) * (run.downwind > 0 ? 1.5 : 0.7),
      clergy: type === 'Religious' ? 6 : run.c > 0.5 ? 1.2 : 0.6, military: type === 'Military' ? 12 : 0.25, farm: run.c < 0.3 ? 1 : 0.05,
    };
    const options = Object.keys(remaining).filter((r) => remaining[r] > 0).map((r) => [r, remaining[r] * (lean[r] ?? 1)]);
    return options.length ? rng.weighted(options, (x) => x[1])[0] : null;
  }

  /** One dwelling for `rank` at `s`, trying what suits first and then whatever will go in. */
  function dwell(rank, run, s, forward) {
    const wanted = informal(run.district) && tl <= 3 ? { hut: 3, tenement: run.u > 0.5 ? 2 : 0.2 } : dwellingChoices(rank, tl, run.u, fabric);
    let options = Object.entries(wanted).filter(([, w]) => w > 0);
    for (let tries = 0; tries < 3 && options.length; tries++) {
      const pick = rng.weighted(options, (x) => x[1]), type = DWELLINGS[pick[0]];
      options = options.filter((x) => x !== pick);
      const wealth = run.district?.wealth ?? 0.5;
      // richer plots run wider; land is plentiful away from the middle, and scarce in it
      const loose = type.join === 'party' ? 1.06 - run.u * 0.1 : 1 + (1 - run.u) * 0.45;
      const width = triangular(rng, type.lot[0]) * (0.9 + wealth * 0.22) * loose;
      let depth = triangular(rng, type.lot[1]) * (type.join === 'party' ? 1 : 1 + (1 - run.u) * 0.2);
      if (run.u > 0.7 && type.join === 'party') depth *= 0.9;
      for (const [w, d] of [[width, depth], [type.lot[0][0], type.lot[1][0]]]) {
        const at = forward ? s : s - w;
        if (at < 0) continue;
        const b = place(type, rank, run, at, w, d);
        if (b) { settle(b, rank, holds(type, b, rank)); return b; }
      }
    }
    return null;
  }

  /** Walk a stretch of frontage from the end nearer the middle of the town, building as `who` asks. */
  function line(run, who) {
    const a = pointAt(run, run.from), b = pointAt(run, run.to), forward = Math.hypot(a[0] - core.x, a[1] - core.y) <= Math.hypot(b[0] - core.x, b[1] - core.y);
    let s = forward ? run.from : run.to, misses = 0;
    while (forward ? s < run.to - 1 : s > run.from + 1) {
      const narrow = 4, end = forward ? parcels.takenTo(run, s, narrow) : parcels.takenFrom(run, s - narrow, narrow);
      if (end !== null) { s = forward ? end + 0.01 : end - 0.01; continue; }
      // a front that opens onto another street or the water takes no plot of any size
      if (!parcels.openAt(run, forward ? s + 0.5 : s - 1.5)) { s += forward ? 2 : -2; continue; }
      const rank = who(run);
      if (!rank) return;
      const made = dwell(rank, run, s, forward);
      if (made) { s += forward ? made.plotWidth + 0.01 : -made.plotWidth - 0.01; misses = 0; }
      else { s += forward ? 4 : -4; if (++misses > 8) return; }
    }
  }

  // farming households take the outskirts
  if (remaining.farm) {
    for (const run of runs.filter((r) => r.c < 0.4).sort((a, b) => a.c - b.c + (a.noise - b.noise) * 0.15)) {
      if (!remaining.farm) break;
      let made = 0;
      line(run, () => (remaining.farm && made++ < 3 ? 'farm' : null));
    }
    // those the edge had no room for live in the town and walk to their fields
    remaining.labour = (remaining.labour ?? 0) + (remaining.farm ?? 0); remaining.farm = 0;
  }
  const reach = (r) => r.d / R - (r.street.cls - 1) * 0.12 + r.noise * 0.3;
  const outward = runs.slice().sort((a, b) => reach(a) - reach(b));
  for (const run of outward) {
    if (!left()) break;
    line(run, (r) => drawRank(r, r.district?.wealth ?? 0.5));
  }

  /* ---------- 3. what the frontage could not hold ---------- */
  let crowded = 0;
  if (left()) {
    const dwellings = buildings.filter((b) => b.households > 0);
    // blocks of flats go up
    for (const b of dwellings) {
      if (!left()) break;
      const type = BUILDING_TYPES[b.type];
      if (type.homes !== 'flats') continue;
      const top = Math.min(type.storeys[1] + 2, fabric.maxStoreys, WALLS[b.walls].storeys);
      if (b.storeys >= top) continue;
      const before = holds(type, b, b.rank);
      for (const p of b.parts) if (p.storeys === b.storeys) p.storeys = top;
      b.storeys = top; b.floor = floorOf(b.parts);
      settle(b, b.rank ?? 'labour', Math.max(0, holds(type, b, b.rank) - before));
    }
    // and the rest double up, the poorest houses first, as crowded towns do
    const order = dwellings.slice().sort((a, b) => (RANK_WEALTH[a.rank] ?? 2) - (RANK_WEALTH[b.rank] ?? 2) || b.floor - a.floor);
    for (let k = 0; left() > 0 && order.length; k++) {
      const b = order[k % order.length], before = b.households;
      settle(b, b.rank ?? 'labour', 1);
      crowded += b.households - before;
    }
  }

  /* ---------- 4. the market square ---------- */
  const square = marketSquare();
  function marketSquare() {
    if (!market?.poly || !(S.facilities?.some((f) => f.key === 'market') || plan.popShown >= 600)) return null;
    const type = { id: 'markethall', use: 'Commercial' }, look = { ...dress({ storeys: [1, 1], form: 'hall' }, 3, market, 0.8), roofShape: 'hip' };
    look.roofing = fabric.roofing(3, look.walls, rng, false);
    const angle = market.angle ?? 0, ux = Math.cos(angle), uy = Math.sin(angle);
    const rect = (du, dv, w, h, role, more = {}) => ({ x: market.cx + ux * du - uy * dv, y: market.cy + uy * du + ux * dv, w, h, a: angle, round: false, role, roof: 'hip', storeys: 1, ...more });
    const fits = (p) => [...corners(p), [p.x, p.y]].every(([x, y]) => pointInPoly(x, y, market.poly) && index.clear(x, y, 0.5) && free(x, y)) && !occ.collides([p], 0.8) && !inPrecinct([p]);
    const parts = [];
    for (const [w, h] of [[26, 12], [18, 9], [11, 7], [7, 5]]) { const hall = rect(0, 0, w, h, 'main'); if (fits(hall)) { parts.push(hall); occ.add([hall]); break; } }
    if (!parts.length) return null;
    if (tl <= 2) {
      // stalls in rows about the hall, and the town's well
      for (let row = -2; row <= 2; row++) for (let col = -5; col <= 5; col++) {
        if (parts.length > 26 || rng.chance(0.5)) continue;
        const stall = rect(col * 4.2, row * 6.5 + (row < 0 ? -6 : 6), 2.4, 1.8, 'stall', { roof: 'gable' });
        if (row !== 0 && fits(stall)) { parts.push(stall); occ.add([stall]); }
      }
      const well = rect(parts[0].w / 2 + 6, 0, 2.6, 2.6, 'well', { round: true, roof: 'cone' });
      if (fits(well)) { parts.push(well); occ.add([well]); }
    }
    const b = record(type, parts, [], look, { ...market, built: S.founded + 2 }, { facility: 'market', name: S.facilities?.find((f) => f.key === 'market')?.name ?? 'Market hall', shape: 'market hall' });
    buildings.push(b);
    shapes.markethall = 1;
    return b;
  }

  /* ---------- 5. the people, the numbers, the places ---------- */
  const size = people / Math.max(1, homes.count);
  const lived = buildings.filter((b) => b.households > 0);
  const total = lived.reduce((a, b) => a + b.households, 0);
  let given = 0, running = 0;
  for (const b of lived) {
    running += b.households;
    const upto = Math.round((running / total) * Math.min(people, total * size));
    b.residents = upto - given; given = upto;
  }
  // doors are numbered along each street, odd on one side and even on the other
  const sides = new Map();
  for (const b of buildings) if (b.street >= 0) { const k = `${b.street}:${b.side}`; (sides.get(k) ?? sides.set(k, []).get(k)).push(b); }
  for (const list of sides.values()) { list.sort((a, b) => a.at - b.at); list.forEach((b, i) => { b.number = i * 2 + (b.side > 0 ? 1 : 2); }); }
  for (const b of buildings) { delete b.side; delete b.at; delete b.plotWidth; }

  const places = [], harbour = sites.find((s) => s.type === 'seaport' || s.type === 'riverport');
  for (const f of S.facilities ?? []) {
    if (f.key === 'market') { places.push({ name: f.name, key: f.key, x: square?.x ?? market?.cx ?? core.x, y: square?.y ?? market?.cy ?? core.y, square: true, ...(square ? { building: buildings.indexOf(square) } : {}) }); continue; }
    if ((f.key === 'docks' || f.key === 'port') && harbour) { places.push({ name: f.name, key: f.key, x: harbour.center[0], y: harbour.center[1], site: harbour.id }); continue; }
    let i = buildings.findIndex((b) => b.facility === f.key);
    if (i < 0 && f.key === 'farms') i = buildings.findIndex((b) => b.type === 'farmstead');
    if (i >= 0) places.push({ name: f.name, key: f.key, x: buildings[i].x, y: buildings[i].y, building: i });
  }
  for (const s of sites) if (!places.some((p) => p.site === s.id)) places.push({ name: s.name, key: s.type, x: s.center[0], y: s.center[1], site: s.id });

  plan.fabric = { summary: fabric.summary, sealed: fabric.sealed };
  plan.homes = { households: homes.count, size: Math.round(size * 10) / 10, byRank: homes.byRank, crowded, unhoused: left() };
  plan.shapeStats = { shapes, unplaced };
  return { lots, buildings, places };
}

/** The district whose seed is nearest a point, for frontage outside every block. */
function nearestDistrict(plan, x, y) {
  let best = 0, bd = Infinity;
  for (const s of plan.districtSeeds ?? []) { const d = Math.hypot(s.x - x, s.y - y); if (d < bd) { bd = d; best = s.district; } }
  return best;
}
