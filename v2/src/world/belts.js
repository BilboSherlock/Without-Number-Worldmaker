/**
 * The planet's mountain belts, recorded and then raised.
 *
 * A belt is a record: what made it, how long it has been quiet, how wide and how high it was built. Two kinds of record are
 * written. Today's belts lie along the plate boundaries where the plates press, part or shear. Old belts lie along the seams
 * inside continents, where smaller pieces of crust were once welded together; they are the older, lower, rounder ranges far
 * from any plate edge. The ground is then raised from the records (belt-profiles.js lays out each cross-section), so every
 * mountain has a cause that can be named.
 */
import { clamp, gauss, smoothstep } from '../kernel/math.js';
import { BELT, SIDE, RELIEF, REACH, RIDGE_SPACING, beltProfile, stripeZone, broken } from './belt-profiles.js';

const TAU = Math.PI * 2;
/** The thickened crust a belt stands on, metres, by kind: broad ground raised under the ranges. */
const ROOT = [0, 1900, 1600, 900, 3900, 500, 0, 300];

/**
 * How far a belt quiet for `quietMyr` million years has worn: the share of its height and of its root that is left, and
 * the spread of its crests (2σ² km²). Old ranges stay as low hills for a very long time.
 */
export function wearOf(quietMyr) {
  const spread = Math.min(130, 20 * Math.sqrt(quietMyr / 200));
  return { height: 0.28 + 0.72 * Math.exp(-quietMyr / 330), root: 0.12 + 0.88 * Math.exp(-quietMyr / 230), g: quietMyr > 30 ? 2 * spread * spread : 0, sigma: spread };
}

/** The pieces of crust the continents were assembled from: a warped nearest-seed partition of the continental cells. */
function terranes(g, rng, noise, crust, scale) {
  const cells = [];
  let area = 0;
  for (let c = 0; c < g.N; c++) if (crust[c]) { cells.push(c); area += g.area[c]; }
  const of = new Int16Array(g.N).fill(-1);
  const count = clamp(Math.round(area / (2.4e6 * scale * scale)), 2, 90);
  if (!cells.length) return of;
  const seeds = [];
  for (let i = 0; i < count; i++) {
    const c = cells[rng.int(0, cells.length - 1)];
    seeds.push([g.x[c], g.y[c], g.z[c]]);
  }
  for (const c of cells) {
    const x = g.x[c], y = g.y[c], z = g.z[c];
    const wx = x + 0.16 * noise.fbm(x * 3 + 7, y * 3, z * 3, 4), wy = y + 0.16 * noise.fbm(x * 3, y * 3 + 19, z * 3, 4), wz = z + 0.16 * noise.fbm(x * 3, y * 3, z * 3 + 29, 4);
    let best = 0, bd = -Infinity;
    for (let i = 0; i < count; i++) {
      const d = wx * seeds[i][0] + wy * seeds[i][1] + wz * seeds[i][2];
      if (d > bd) { bd = d; best = i; }
    }
    of[c] = best;
  }
  return of;
}

/**
 * @param {object} o {plate, plates, crust, bKind, bStrength, dOcean, BOUNDARY, radius}
 * @returns {{records: object[], layers: {name: string, cells: number[], record: number[], group: Int16Array, passable: Function}[]}}
 *   Each layer lists the cells of its belts' fronts with the record of each, and says which cells a belt may spread over.
 */
export function recordBelts(g, rng, noise, o) {
  const { plate, plates, crust, bKind, bStrength, dOcean, BOUNDARY } = o;
  const scale = clamp(o.radius / 6371, 0.45, 1.3); // belts are narrower on a small world
  const records = [];
  const write = (type, strength, quietMyr, extra) => {
    records.push({
      type, quietMyr: Math.round(quietMyr), reach: REACH[type] * (0.45 + 0.55 * strength) * scale, relief: RELIEF[type] * (0.7 + 0.5 * strength),
      strength, phase: rng.next() * TAU, lower: -1, ...extra,
    });
    return records.length - 1;
  };

  /* today: along the plate boundaries, one record for each pair of plates and kind of meeting */
  const fronts = new Map();
  for (let c = 0; c < g.N; c++) {
    const k = bKind[c];
    if (k !== BOUNDARY.COLLISION && k !== BOUNDARY.ARC && k !== BOUNDARY.RIFT && k !== BOUNDARY.TRANSFORM) continue;
    if (!crust[c]) continue;
    let other = -1;
    for (let n = 0; n < 6; n++) { const j = g.nbr[c * 6 + n]; if (j >= 0 && plate[j] !== plate[c]) { other = plate[j]; break; } }
    if (other < 0) continue;
    const mine = plate[c], pair = k === BOUNDARY.COLLISION ? `${Math.min(mine, other)}:${Math.max(mine, other)}` : `${mine}:${other}`;
    const key = `${k}:${pair}`;
    let f = fronts.get(key);
    if (!f) fronts.set(key, (f = { kind: k, a: mine, b: other, cells: [], strength: 0 }));
    f.cells.push(c); f.strength += bStrength[c];
  }
  const now = { name: 'present', cells: [], record: [], group: plate, passable: (from, to) => plate[from] === plate[to] };
  for (const f of fronts.values()) {
    const s = f.strength / f.cells.length;
    let type;
    if (f.kind === BOUNDARY.COLLISION) type = s > 0.5 ? BELT.HIMALAYAN : BELT.URAL;
    else if (f.kind === BOUNDARY.ARC) type = rng.chance(0.22) ? BELT.LARAMIDE : BELT.ANDEAN;
    else if (f.kind === BOUNDARY.RIFT) type = BELT.RIFT;
    else if (rng.chance(0.5)) type = BELT.TRANSPRESSION;
    else continue;
    // where continents collide, the older plate goes under
    const lower = f.kind === BOUNDARY.COLLISION ? (plates[f.a].age >= plates[f.b].age ? f.a : f.b) : -1;
    const id = write(type, s, rng.next() * 12, { present: true, lower, cell: f.cells[f.cells.length >> 1] });
    for (const c of f.cells) { now.cells.push(c); now.record.push(id); }
  }

  /* the past: along the seams between the pieces the continents are made of */
  const piece = terranes(g, rng, noise, crust, scale);
  const seams = new Map();
  for (let c = 0; c < g.N; c++) {
    if (piece[c] < 0) continue;
    for (let n = 0; n < 6; n++) {
      const j = g.nbr[c * 6 + n];
      if (j < 0 || piece[j] < 0 || piece[j] <= piece[c]) continue;
      const key = piece[c] * 1000 + piece[j];
      let s = seams.get(key);
      if (!s) seams.set(key, (s = { a: piece[c], b: piece[j], cells: [] }));
      s.cells.push(c);
    }
  }
  const past = { name: 'past', cells: [], record: [], group: piece, passable: (from, to) => crust[to] === 1 };
  for (const s of seams.values()) {
    if (s.cells.length < 6 || !rng.chance(0.7)) continue; // some pieces joined without raising anything lasting
    let inland = 0;
    for (const c of s.cells) inland += dOcean[c] === Infinity ? 1200 : dOcean[c];
    // the margins were added last, so their seams are young; the interiors are the oldest ground
    const margin = inland / s.cells.length < 500;
    const quiet = margin ? 40 + rng.next() * 320 : 200 * Math.pow(9, rng.next());
    const kinds = quiet < 400 ? [BELT.HIMALAYAN, BELT.URAL, BELT.URAL, BELT.ANDEAN, BELT.LARAMIDE, BELT.TRANSPRESSION] : [BELT.URAL, BELT.URAL, BELT.INTRAPLATE, BELT.ANDEAN];
    const id = write(rng.pick(kinds), 0.2 + rng.next() * 0.7, quiet, { present: false, lower: rng.chance(0.5) ? s.a : s.b, cell: s.cells[s.cells.length >> 1] });
    for (const c of s.cells) { past.cells.push(c); past.record.push(id); }
  }
  return { records, layers: [now, past] };
}

/**
 * Raise the ground from the records.
 * @param {Float32Array} elev metres, changed in place
 * @param {Float32Array} volc volcanic activity 0..1, changed in place
 * @param {number} gravity surface gravity in standard gravities: rock under less weight holds higher mountains
 * @returns {{of: Int16Array, dist: Float32Array}} for each cell the belt that shapes it most (-1 for none) and the km
 *   from that belt's front
 */
export function raiseBelts(g, noise, { records, layers }, elev, volc, gravity = 1) {
  // the height rock can bear falls with its weight (not quite in proportion: erosion and isostasy soften it)
  const lift = clamp(gravity ** -0.6, 0.75, 1.45);
  const N = g.N, of = new Int16Array(N).fill(-1), dist = new Float32Array(N), weight = new Float32Array(N);
  const spacing = g.spacing, Rk = g.R;
  // a ridge only shows where the mesh has the cells to draw it
  const shows = (wave) => smoothstep(1.7, 3.2, wave / spacing);
  for (const layer of layers) {
    if (!layer.cells.length) continue;
    let widest = 0;
    for (const r of layer.record) widest = Math.max(widest, records[r].reach);
    const spread = g.distance(layer.cells, { max: widest * 1.3, cost: (from, to, km) => (layer.passable(from, to) ? km : Infinity) });
    for (let c = 0; c < N; c++) {
      const s = spread.src[c];
      if (s < 0) continue;
      const id = layer.record[s], belt = records[id], front = layer.cells[s];
      const x = g.x[c], y = g.y[c], z = g.z[c];
      // straight-line distance to the nearest front cell: distance counted along the grid would show its hexagons
      let d = Rk * Math.hypot(x - g.x[front], y - g.y[front], z - g.z[front]);
      if (d > belt.reach * 1.25) continue;
      const at = (km, shift) => noise.noise((x * Rk) / km + shift, (y * Rk) / km - shift, (z * Rk) / km + 0.5 * shift);
      d = Math.max(0, d + 28 * at(150, 3.1) + 10 * at(55, 8.7)); // the front wanders
      const type = belt.type, wear = wearOf(belt.quietMyr);
      const side = belt.lower >= 0 && layer.group[c] === belt.lower ? SIDE.LOWER : SIDE.UPPER;
      const jitter = 0.13 * at(190, 5.7);
      const along = 1 + 0.34 * at(300, 12.3) + 0.16 * at(110, 21.9); // peaks and saddles along the range
      const relief = belt.relief * wear.height * along;
      const profile = beltProfile(type, side, d, belt.reach, jitter, wear.g);
      let h = relief * profile;
      h += ROOT[type] * (side === SIDE.LOWER ? 0.35 : 1) * (0.45 + 0.55 * belt.strength) * wear.root * (1 - smoothstep(0.45, 1.15, d / belt.reach));

      const raised = Math.max(0, relief * profile), zone = stripeZone(type, side, d, belt.reach, jitter);
      const wave = RIDGE_SPACING[type], intensity = belt.relief / RELIEF[type] * wear.height;
      const worn = Math.exp(-(2 * Math.PI * Math.PI * (0.15 * wear.sigma) ** 2) / (wave * wave));
      const show = shows(wave) * worn;
      if (show > 0.02 && zone > 0) {
        // parallel ridges, following the front, broken here and there into gaps
        const meander = 16 * at(350, 31.4);
        const notch = 0.75 * smoothstep(0.05, 0.5, at(wave * 1.3, 41.9));
        const ridge = broken(Math.cos((TAU * (d + meander)) / wave + belt.phase + 1.6 * at(wave * 2, 52.3)), notch);
        h += show * zone * (0.35 * raised + 170 * intensity) * (ridge < 0 ? 1.3 * ridge : ridge);
        // and unevenness drawn out along the strike: quick across the belt, slow along it
        const across = 0.8 * wave, u = d / across, a = Rk / (across * 8);
        h += show * zone * 0.3 * raised * 1.4 * noise.noise(x * a + 0.6 * u, y * a + 0.64 * u + belt.phase, z * a + 0.48 * u);
      }
      // rounded massifs, in every direction
      h += 0.22 * raised * at(95, 63.7) + 0.12 * raised * at(45, 71.3) * shows(45);

      if (belt.present) {
        if (type === BELT.ANDEAN || type === BELT.LARAMIDE) {
          const v = belt.strength * gauss(d - 0.3 * belt.reach, 90);
          volc[c] = Math.max(volc[c], v);
          h += 1500 * v * smoothstep(0.45, 0.8, at(48, 83.1)); // volcanoes standing along the arc
        } else if (type === BELT.RIFT) {
          volc[c] = Math.max(volc[c], 0.45 * belt.strength * gauss(d, 160));
          h -= 1300 * belt.strength * gauss(d, 90); // the valley between the shoulders
        } else if (type === BELT.URAL || type === BELT.HIMALAYAN) volc[c] = Math.max(volc[c], 0.05 * belt.strength * gauss(d, 400));
      }

      h *= lift;
      elev[c] += h;
      const mine = Math.abs(h) * (d < belt.reach ? 1 : 0.2);
      if (mine > weight[c] && mine > 120) { weight[c] = mine; of[c] = id; dist[c] = d; }
    }
  }
  return { of, dist };
}
