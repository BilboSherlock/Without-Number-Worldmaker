/**
 * A great city past the window its centre is planned in (docs/settlements.md). The rest of its footprint is shared out
 * into quarters, and each is planned by the town planner itself (plan.js), only when something looks at it, so a city of
 * any size costs only what is seen of it and every part of it is made the same way.
 *
 * This module only says where the quarters are, which ground is each one's and which avenues run between them. A quarter
 * is the ground nearer its middle than any other's; the middles lie on an irregular lattice over the whole city. Avenues
 * join neighbouring middles, as the roads between the villages a city has swallowed do, and the planet's roads run on
 * through: to the planner they are the quarter's main roads, and its streets grow from them as a town's do. Everything is
 * drawn from the settlement's seed, so a quarter comes out the same whenever it is made and meets its neighbours.
 */
import { Rng } from '../kernel/rng.js';
import { Language } from '../kernel/lang.js';
import { clamp, lerp } from '../kernel/math.js';
import { clipSegment } from '../network/clip.js';
import { Footprint, WINDOW } from '../surface/footprint.js';
import { generatePlan } from './plan.js';
import { nearRect } from './sites.js';
import { builtDensity } from './programme.js';

/** The distance between neighbouring quarters' middles, metres. */
export const QUARTER = 700;
/** The frame a quarter is planned in, metres: room for all of it wherever its edges fall. */
const FRAME = QUARTER * 2.2;
/** How many quarters a plan remembers before the oldest is let go. */
const KEEP = 64;
/** The street spacings a quarter is tried at, as shares of the usual, until its people have homes. */
const SPACINGS = [1, 0.5, 0.3];
const ROW = Math.sqrt(3) / 2;

/** Ground a quarter may build on: past the window, and off any port, field or station of the town's that reaches out there. */
const clear = (plan, x, y) => (Math.abs(x) > WINDOW[0] || Math.abs(y) > WINDOW[1]) && !plan.sites.some((s) => nearRect(x + plan.width / 2, y + plan.height / 2, s.rect, 20));

/** The middle of quarter (a, b), metres east and south of the town: its lattice place, shaken. */
function middle(plan, a, b) {
  const key = `${a},${b}`, known = (plan.middles ??= new Map());
  let at = known.get(key);
  if (!at) {
    const r = new Rng(`${plan.seed}:quarter:${key}`);
    known.set(key, (at = [QUARTER * (a + b / 2 + (r.next() - 0.5) * 0.48), QUARTER * (b * ROW + (r.next() - 0.5) * 0.48)]));
  }
  return at;
}

/** The quarter a point belongs to: the one whose middle is nearest. */
function quarterAt(plan, x, y) {
  const b0 = Math.round(y / (QUARTER * ROW)), a0 = Math.round(x / QUARTER - b0 / 2);
  let best = null, bd = Infinity;
  for (let b = b0 - 1; b <= b0 + 1; b++) {
    for (let a = a0 - 1; a <= a0 + 1; a++) {
      const [mx, my] = middle(plan, a, b), d = (mx - x) ** 2 + (my - y) ** 2;
      if (d < bd) { bd = d; best = [a, b]; }
    }
  }
  return best;
}

/**
 * The quarters holding ground of the city past its window: "a,b" → how many footprint cells of it are theirs.
 * @param {object} plan
 */
export function cityQuarters(plan) {
  if (plan.quarterCells) return plan.quarterCells;
  const out = new Map(), f = plan.footprint;
  if (plan.cropped) {
    for (const [q, r] of f.list) {
      const [x, y] = f.point(q, r);
      if (!clear(plan, x, y)) continue;
      const key = quarterAt(plan, x, y).join();
      out.set(key, (out.get(key) ?? 0) + 1);
    }
  }
  return (plan.quarterCells = out);
}

/** The quarters of the city that meet a box given in the plan's frame, nearest its middle first. */
export function quartersIn(plan, x0, y0, x1, y1) {
  const have = cityQuarters(plan), cx = plan.width / 2, cy = plan.height / 2, mx = (x0 + x1) / 2 - cx, my = (y0 + y1) / 2 - cy;
  return [...have.keys()].map((k) => k.split(',').map(Number))
    .map(([a, b]) => [a, b, ...middle(plan, a, b)])
    .filter(([, , x, y]) => x + QUARTER > x0 - cx && x - QUARTER < x1 - cx && y + QUARTER > y0 - cy && y - QUARTER < y1 - cy)
    .sort((p, q) => Math.hypot(p[2] - mx, p[3] - my) - Math.hypot(q[2] - mx, q[3] - my))
    .map(([a, b]) => [a, b]);
}

/**
 * Plan every quarter from the town's middle out to a point of its plan's frame, so that a journey to there has streets all
 * the way. A point inside the window needs none.
 */
export function planWayTo(S, ctx, plan, x, y) {
  const have = cityQuarters(plan), dx = x - plan.width / 2, dy = y - plan.height / 2;
  if (Math.abs(dx) <= WINDOW[0] && Math.abs(dy) <= WINDOW[1]) return;
  const n = Math.ceil(Math.hypot(dx, dy) / (QUARTER / 4)), seen = new Set();
  for (let k = 0; k <= n; k++) {
    const [a, b] = quarterAt(plan, (dx * k) / n, (dy * k) / n), key = `${a},${b}`;
    if (!seen.has(key) && have.has(key)) planQuarter(S, ctx, plan, a, b);
    seen.add(key);
  }
}

/** A quarter already made, or undefined. */
export const madeQuarter = (plan, a, b) => plan.quarters?.get(`${a},${b}`);

/**
 * Plan (or recall) one quarter.
 * @param {object} S the settlement
 * @param {{W:object, town:object, world:object}} ctx as the town's own plan was made with
 * @param {object} plan that plan
 * @returns {{a:number, b:number, plan:object, S:object, offset:number[], people:number}|null} `plan` is a town plan in its
 *   own frame; add `offset` to its coordinates for the town plan's. Null where the city has no ground.
 */
export function planQuarter(S, ctx, plan, a, b) {
  const key = `${a},${b}`, cells = cityQuarters(plan).get(key);
  if (!cells) return null;
  const made = (plan.quarters ??= new Map());
  let quarter = made.get(key);
  if (quarter) { made.delete(key); made.set(key, quarter); return quarter; }
  quarter = make(S, ctx, plan, a, b, cells);
  made.set(key, quarter);
  plan.quarterVersion = (plan.quarterVersion ?? 0) + 1; // whatever reads the city's streets looks again
  if (made.size > KEEP) made.delete(made.keys().next().value);
  return quarter;
}

/** The avenues near a quarter, each a line from one middle to a neighbour's, cut to the city's ground past the window. */
function avenues(plan, a, b) {
  const out = [];
  // east along a row, and down to the two below: [step in a, step in b, how likely it is built, the name's line]
  const LINKS = [[1, 0, 0.85, (i, j) => `row:${j}`], [0, 1, 0.65, (i) => `down:${i}`], [-1, 1, 0.35, (i, j) => `across:${i + j}`]];
  for (let j = b - 2; j <= b + 1; j++) {
    for (let i = a - 2; i <= a + 2; i++) {
      for (const [di, dj, odds, line] of LINKS) {
        const r = new Rng(`${plan.seed}:avenue:${i},${j}:${di},${dj}`);
        if (!r.chance(odds)) continue;
        const [x0, y0] = middle(plan, i, j), [x1, y1] = middle(plan, i + di, j + dj);
        const len = Math.hypot(x1 - x0, y1 - y0), bow = (r.next() - 0.5) * len * 0.16, nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
        const name = `${new Language(new Rng(`${plan.seed}:way:${line(i, j)}`)).name()} Avenue`;
        const pts = [];
        for (let k = 0, n = Math.ceil(len / 35); k <= n; k++) { const t = k / n, swing = Math.sin(t * Math.PI) * bow; pts.push([lerp(x0, x1, t) + nx * swing, lerp(y0, y1, t) + ny * swing]); }
        out.push({ pts, cls: 2, name });
      }
    }
  }
  return out;
}

/** The stretches of some lines where `keep` holds, looked at every few metres. */
function where(lines, keep) {
  const out = [];
  for (const line of lines) {
    let pts = [];
    const end = () => { if (pts.length > 1) out.push({ ...line, pts }); pts = []; };
    for (let s = 1; s < line.pts.length; s++) {
      const [ax, ay] = line.pts[s - 1], [bx, by] = line.pts[s], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 35));
      for (let k = s === 1 ? 0 : 1; k <= n; k++) {
        const x = lerp(ax, bx, k / n), y = lerp(ay, by, k / n);
        if (keep(x, y)) pts.push([x, y]); else end();
      }
    }
    end();
  }
  return out;
}

/** The pieces of some lines that lie in a frame centred at `at`, in that frame's own coordinates. */
function framed(lines, at, width, height) {
  const ox = at[0] - width / 2, oy = at[1] - height / 2, out = [];
  for (const line of lines) {
    let pts = null;
    const end = () => { if (pts?.length > 1) out.push({ pts, cls: line.cls, label: line.label ?? '', name: line.name, link: line.link }); pts = null; };
    for (let s = 1; s < line.pts.length; s++) {
      const p = [line.pts[s - 1][0] - ox, line.pts[s - 1][1] - oy], q = [line.pts[s][0] - ox, line.pts[s][1] - oy];
      const inside = clipSegment(p, q, 1, 1, width - 1, height - 1);
      if (!inside) { end(); continue; }
      const [u, v] = inside, from = [lerp(p[0], q[0], u), lerp(p[1], q[1], u)];
      if (!pts || u > 1e-9) { end(); pts = [from]; }
      pts.push([lerp(p[0], q[0], v), lerp(p[1], q[1], v)]);
      if (v < 1 - 1e-9) end();
    }
    end();
  }
  return out;
}

/**
 * A way into a quarter's ground where none runs through it: streets grow only from a way that is there, so one is led from
 * the nearest point of those about to the middle of the ground. None is needed when a way already crosses it.
 */
function wayIn(lines, ground, inside, from) {
  if (!ground.list.length) return [];
  for (const line of lines) {
    for (let i = 1; i < line.pts.length; i++) {
      const [ax, ay] = line.pts[i - 1], [bx, by] = line.pts[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 20));
      for (let k = 0; k <= n; k++) if (line.cls < 3 && inside(lerp(ax, bx, k / n), lerp(ay, by, k / n))) return [];
    }
  }
  const pts = ground.list.map((c) => ground.point(...c)), mean = pts.reduce((m, [x, y]) => [m[0] + x / pts.length, m[1] + y / pts.length], [0, 0]);
  const nearest = (list, to) => list.reduce((best, p) => (!best || Math.hypot(p[0] - to[0], p[1] - to[1]) < Math.hypot(best[0] - to[0], best[1] - to[1]) ? p : best), null);
  const heart = nearest(pts, mean), roads = lines.filter((l) => l.cls < 3).flatMap((l) => l.pts);
  return [{ pts: [nearest(roads, heart) ?? from, heart], cls: 1, name: undefined }];
}

function make(S, ctx, plan, a, b, cells) {
  const { footprint, tl } = plan, at = middle(plan, a, b), width = FRAME, height = (FRAME * 2) / 3;
  const open = (x, y) => clear(plan, x, y), city = (x, y) => open(x, y) && footprint.contains(x, y);
  const inside = (x, y) => city(x, y) && (([i, j]) => i === a && j === b)(quarterAt(plan, x, y));
  // its ground's outline, found as a town's is, on a fine lattice
  const ground = new Footprint(16);
  for (let r = Math.floor((at[1] - height / 2) / (16 * ROW)); r * 16 * ROW < at[1] + height / 2; r++) {
    for (let q = Math.floor((at[0] - width / 2) / 16 - r / 2); 16 * (q + r / 2) < at[0] + width / 2; q++) if (inside(...ground.point(q, r))) ground.add(q, r, 0);
  }
  // its people: its share of the city's ground, at the city's own density
  const people = Math.max(1, Math.round((cells * footprint.cellArea * builtDensity(tl, S.pop)) / 1.12));
  // the city's character here is that of the nearest part of the town already planned
  const mx = plan.width / 2 + at[0], my = plan.height / 2 + at[1];
  const near = (plan.districtSeeds ?? []).reduce((best, d) => (!best || Math.hypot(d.x - mx, d.y - my) < Math.hypot(best.x - mx, best.y - my) ? d : best), null);
  // ground the city reached late was built late
  const oldest = footprint.cells.get(footprint.lastKey) || 1;
  const builtAt = (x, y) => Math.min(S.year - 1, Math.round(S.founded + S.age * (0.02 + 0.93 * clamp((footprint.cost(x, y) ?? oldest) / oldest, 0, 1) ** 0.85)));
  // a quarter has no port, field or station of its own, no wall and no farms, and its share of the people
  const quarterS = { ...S, pop: people, planSeed: `${S.planSeed ?? S.seed}:quarter:${a},${b}`, facilities: [], industries: [], events: [] };
  const ways = [...where(plan.farRoads ?? [], open), ...where(avenues(plan, a, b), city)];
  ways.push(...where(wayIn(ways, ground, inside, at), open));
  const part = {
    at, width, height, people, inside, builtAt, city: footprint, datum: plan.datum, district: near?.district ?? 0,
    outline: ground.outline(), radius: QUARTER * 0.7, Rfull: plan.Rfull,
    centrality: clamp(1 - Math.hypot(...at) / Math.max(1, plan.Rfull), 0, 1),
    // the planet's roads and railways run on past the centre; avenues are laid only on the city's own ground
    roads: framed(ways, at, width, height),
  };
  // a corner of ground may front too few homes at the usual street spacing: its streets are then laid closer
  let own;
  for (const spacing of SPACINGS) {
    own = generatePlan(quarterS, { ...ctx, quarter: { ...part, spacing } });
    if (!(own.homes?.unhoused > own.homes?.households * 0.02)) break;
  }
  return { a, b, plan: own, S: quarterS, offset: [mx - own.width / 2, my - own.height / 2], people };
}
