/**
 * Plate tectonics.
 *
 * Plates grow from seeds over a warped distance field, so their edges are irregular, and each rotates about its own Euler
 * pole. Boundaries are classified from relative motion (collision orogens, continental and island arcs, trenches, ridges,
 * rifts, transform faults). Mountains on the continents are recorded as belts, today's and the past's, and raised from
 * those records (belts.js); the sea floor's features follow the boundaries directly. Ocean depth follows a spreading-age model
 * (depth grows with the square root of age). Hotspots leave island chains along a plate's motion, and old cratons keep
 * worn interiors. Sea level is then chosen so the land fraction matches the world.
 */
import { clamp, gauss, smoothstep, lerp } from '../kernel/math.js';
import { crustAges, scatteredLandforms, rockHardness } from './landforms.js';
import { recordBelts, raiseBelts } from './belts.js';
import { BELT } from './belt-profiles.js';

export const BOUNDARY = { NONE: 0, COLLISION: 1, ARC: 2, ISLAND_ARC: 3, TRENCH: 4, RIDGE: 5, RIFT: 6, TRANSFORM: 7 };
export const BOUNDARY_NAMES = ['none', 'collision orogen', 'continental arc', 'island arc', 'trench', 'mid-ocean ridge', 'rift', 'transform fault'];
export const SETTING = { OCEAN: 0, SHELF: 1, CRATON: 2, PLATFORM: 3, OROGEN: 4, ARC: 5, RIFT: 6, HOTSPOT: 7, TRENCH: 8, RIDGE: 9 };
export const SETTING_NAMES = ['abyssal plain', 'continental shelf', 'craton', 'platform', 'orogenic belt', 'volcanic arc', 'rift valley', 'hotspot volcanic province', 'trench', 'ridge'];

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Rotate vector v about unit axis by angle (Rodrigues). */
function rotate(v, axis, ang) {
  const c = Math.cos(ang), s = Math.sin(ang), d = axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2];
  const x = cross(axis, v);
  return [v[0] * c + x[0] * s + axis[0] * d * (1 - c), v[1] * c + x[1] * s + axis[1] * d * (1 - c), v[2] * c + x[2] * s + axis[2] * d * (1 - c)];
}

function chooseSeeds(rng, n) {
  const seeds = [];
  for (let i = 0; i < n; i++) {
    let best = null, bestD = -1;
    for (let t = 0; t < 10; t++) { // best-candidate sampling spreads the seeds without a grid look
      const v = rng.unitVec();
      let nearest = Infinity;
      for (const s of seeds) nearest = Math.min(nearest, 1 - (v[0] * s[0] + v[1] * s[1] + v[2] * s[2]));
      if (nearest > bestD) { bestD = nearest; best = v; }
    }
    seeds.push(best);
  }
  return seeds;
}

/**
 * @param {object} W world being built (needs W.grid)
 * @param {object} P simulation parameters
 * @param {import('../kernel/rng.js').Rng} rng
 * @param {import('../kernel/noise.js').Noise} noise
 */
export function runTectonics(W, P, rng, noise) {
  const g = W.grid, N = g.N;
  const nPlates = clamp(P.platesEff ?? P.plates, 4, 48);
  const seeds = chooseSeeds(rng, nPlates);
  const plates = seeds.map((s, id) => ({
    id, seed: s, reach: 0.75 + rng.next() * 0.7, axis: rng.unitVec(), omega: (0.35 + rng.next() * 1.1) * (rng.chance(0.5) ? 1 : -1) * P.plateSpeedEff,
    age: rng.next(), continental: false, area: 0, cells: 0,
  }));

  // plates grow over a domain-warped field
  const plate = new Int16Array(N);
  for (let c = 0; c < N; c++) {
    const x = g.x[c], y = g.y[c], z = g.z[c];
    let wx = x + 0.24 * noise.fbm(x * 1.4 + 11, y * 1.4, z * 1.4, 3), wy = y + 0.24 * noise.fbm(x * 1.4, y * 1.4 + 23, z * 1.4, 3), wz = z + 0.24 * noise.fbm(x * 1.4, y * 1.4, z * 1.4 + 37, 3);
    const l = Math.hypot(wx, wy, wz) || 1;
    wx /= l; wy /= l; wz /= l;
    let best = 0, bd = Infinity;
    for (let p = 0; p < nPlates; p++) {
      const s = plates[p].seed, d = (1 - (wx * s[0] + wy * s[1] + wz * s[2])) / plates[p].reach;
      if (d < bd) { bd = d; best = p; }
    }
    plate[c] = best;
    plates[best].area += g.area[c]; plates[best].cells++;
  }

  // which plates carry continents: random order until their crust covers enough of the globe. Only about a quarter more crust than
  // the land wanted, so that, as on Earth, most continental crust is dry and the rest is shelf
  const contFrac = clamp((P.landFracTag ?? P.landFrac) * 1.2 + 0.03, 0.1, 0.98);
  let covered = 0;
  for (const p of rng.shuffle(plates.slice())) {
    if (covered / g.totalArea >= contFrac) break;
    p.continental = true; covered += p.area;
  }
  if (!plates.some((p) => p.continental)) plates[0].continental = true;
  const crust = new Uint8Array(N); // 1 = continental
  for (let c = 0; c < N; c++) crust[c] = plates[plate[c]].continental ? 1 : 0;

  // boundaries from relative motion
  const bKind = new Uint8Array(N), bStrength = new Float32Array(N);
  const velocity = (c, p) => { const w = cross(p.axis, [g.x[c], g.y[c], g.z[c]]); return [w[0] * p.omega, w[1] * p.omega, w[2] * p.omega]; };
  const ref = 0.9 * P.plateSpeedEff + 0.2;
  const mark = (c, kind, s) => {
    const rank = (k) => (k === BOUNDARY.COLLISION ? 5 : k === BOUNDARY.ARC || k === BOUNDARY.ISLAND_ARC || k === BOUNDARY.TRENCH ? 4 : k === BOUNDARY.RIDGE || k === BOUNDARY.RIFT ? 3 : k === BOUNDARY.TRANSFORM ? 2 : 0);
    if (rank(kind) > rank(bKind[c]) || (rank(kind) === rank(bKind[c]) && s > bStrength[c])) { bKind[c] = kind; bStrength[c] = s; }
  };
  for (let c = 0; c < N; c++) {
    const A = plates[plate[c]], vc = velocity(c, A), pc = [g.x[c], g.y[c], g.z[c]];
    for (let k = 0; k < 6; k++) { // each neighbouring pair once
      const j = g.nbr[c * 6 + k];
      if (j < c || plate[j] === plate[c]) continue;
      const B = plates[plate[j]], vj = velocity(j, B);
      let n = [g.x[j] - pc[0], g.y[j] - pc[1], g.z[j] - pc[2]];
      const dn = n[0] * pc[0] + n[1] * pc[1] + n[2] * pc[2];
      n = [n[0] - dn * pc[0], n[1] - dn * pc[1], n[2] - dn * pc[2]];
      const nl = Math.hypot(n[0], n[1], n[2]) || 1;
      n = [n[0] / nl, n[1] / nl, n[2] / nl];
      const rel = [vc[0] - vj[0], vc[1] - vj[1], vc[2] - vj[2]];
      const conv = rel[0] * n[0] + rel[1] * n[1] + rel[2] * n[2], speed = Math.hypot(rel[0], rel[1], rel[2]);
      const s = clamp(Math.abs(conv) / ref, 0, 1);
      const ac = crust[c] === 1, bc = crust[j] === 1;
      let kA, kB;
      if (conv > 0.25 * ref * 0.6) {
        if (ac && bc) kA = kB = BOUNDARY.COLLISION;
        else if (ac) { kA = BOUNDARY.ARC; kB = BOUNDARY.TRENCH; }
        else if (bc) { kA = BOUNDARY.TRENCH; kB = BOUNDARY.ARC; }
        else if (A.age > B.age) { kA = BOUNDARY.TRENCH; kB = BOUNDARY.ISLAND_ARC; } else { kA = BOUNDARY.ISLAND_ARC; kB = BOUNDARY.TRENCH; }
      } else if (conv < -0.2 * ref * 0.6) {
        if (!ac && !bc) kA = kB = BOUNDARY.RIDGE; else if (ac && bc) kA = kB = BOUNDARY.RIFT; else kA = kB = BOUNDARY.NONE; // passive margin
      } else if (speed > 0.05) kA = kB = BOUNDARY.TRANSFORM;
      else kA = kB = BOUNDARY.NONE;
      if (kA) mark(c, kA, s);
      if (kB) mark(j, kB, s);
    }
  }
  const boundaryCells = [];
  for (let c = 0; c < N; c++) if (bKind[c]) boundaryCells.push(c);
  const bd = g.distance(boundaryCells, { max: 4500 });
  const nearestKind = new Uint8Array(N), nearestStrength = new Float32Array(N);
  for (let c = 0; c < N; c++) {
    const s = bd.src[c];
    if (s >= 0) { nearestKind[c] = bKind[boundaryCells[s]]; nearestStrength[c] = bStrength[boundaryCells[s]]; }
  }
  const ridgeCells = boundaryCells.filter((c) => bKind[c] === BOUNDARY.RIDGE);
  const dRidge = ridgeCells.length ? g.distance(ridgeCells, { max: 6000 }).dist : new Float32Array(N).fill(Infinity);
  const contCells = [], oceanCells = [];
  for (let c = 0; c < N; c++) (crust[c] ? contCells : oceanCells).push(c);
  const dCont = contCells.length ? g.distance(contCells, { max: 1200 }).dist : new Float32Array(N).fill(Infinity);
  const dOcean = oceanCells.length ? g.distance(oceanCells, { max: 1200 }).dist : new Float32Array(N).fill(Infinity);

  // elevation
  const elev = new Float32Array(N), volc = new Float32Array(N);
  const scale = clamp(P.radius / 6371, 0.3, 2); // boundary features keep their real width on small worlds
  for (let c = 0; c < N; c++) {
    const x = g.x[c], y = g.y[c], z = g.z[c];
    let h;
    if (crust[c]) {
      // a continent stands higher inland than at its margins, so what the sea covers of it is its shelf, not its middle
      h = lerp(-260, 330, smoothstep(0, 450, dOcean[c])) + 420 * smoothstep(150, 1100, dOcean[c]);
      h += noise.fbm(x * 2.2 + 5, y * 2.2, z * 2.2, 4) * 320 + noise.fbm(x * 0.8, y * 0.8 + 9, z * 0.8, 2) * 260;
    } else {
      const age = clamp(dRidge[c] / 3600, 0, 1);
      h = -2450 - 2500 * Math.sqrt(age);
      h = lerp(-260, h, smoothstep(0, 700, dCont[c]));
      h += noise.fbm(x * 3 + 17, y * 3, z * 3, 3) * 180;
    }
    const d = bd.dist[c] / scale, s = nearestStrength[c], k = nearestKind[c];
    if (k && d < 1800) {
      const rough = 0.65 + 0.7 * noise.ridged(x * 6 + 3, y * 6, z * 6, 4);
      switch (k) {
        case BOUNDARY.ISLAND_ARC:
          h += s * 3800 * gauss(d - 140, 110) * (0.7 + 0.6 * rough);
          volc[c] = Math.max(volc[c], s * gauss(d - 130, 120));
          break;
        case BOUNDARY.TRENCH:
          h -= s * 5000 * gauss(d, 110) + s * 600 * gauss(d - 220, 160);
          break;
        case BOUNDARY.RIDGE: h += 450 * gauss(d, 250); volc[c] = Math.max(volc[c], 0.3 * gauss(d, 90)); break;
        default: break;
      }
    }
    elev[c] = h;
  }

  // hotspot chains: volcanoes laid down behind a plate as it drifts over a fixed plume
  const nHot = rng.int(2, 4) + (P.freakGeology || P.volcanic ? rng.int(3, 6) : 0);
  const hotspots = [];
  for (let i = 0; i < nHot; i++) {
    const pos = rng.unitVec(), plt = plates[plate[g.cellOfVec(pos)]], tall = 2600 + rng.next() * 1800;
    const chain = [];
    for (let k = 0; k < 9; k++) {
      const q = rotate(pos, plt.axis, -k * 0.045 * Math.sign(plt.omega));
      chain.push({ pos: q, h: tall * 0.82 ** k, r: (120 * 0.92 ** k) / scale });
    }
    hotspots.push(chain);
    for (const cone of chain) {
      const reach = Math.cos(Math.min(Math.PI, (cone.r * 3.2) / g.R));
      for (let c = 0; c < N; c++) {
        const dp = g.x[c] * cone.pos[0] + g.y[c] * cone.pos[1] + g.z[c] * cone.pos[2];
        if (dp < reach) continue;
        const d = g.R * Math.acos(clamp(dp, -1, 1)), f = gauss(d, cone.r);
        elev[c] += cone.h * f;
        volc[c] = Math.max(volc[c], f * (cone.h / tall));
      }
    }
  }

  // the mountains: recorded, then raised
  const belts = recordBelts(g, rng.fork('belts'), noise, { plate, plates, crust, bKind, bStrength, dOcean, BOUNDARY, radius: P.radius });
  const shaped = raiseBelts(g, noise, belts, elev, volc, P.gravity);
  W.belts = belts.records; W.beltOf = shaped.of; W.beltDist = shaped.dist;

  roughen(g, noise, elev, crust, dCont, bd.dist);

  // the rest of the past: flood basalts, rifts within plates, table mountains, spires and pits
  const crustAge = crustAges(g, noise, crust);
  W.landforms = scatteredLandforms(g, P, rng.fork('landforms'), noise, elev, crust, volc);
  W.crustAge = crustAge;
  W.hard = rockHardness(g, noise, crustAge, volc);

  // sea level: chosen so the land fraction matches
  const landFrac = P.hasOceans ? (P.landFracTag ?? P.landFrac) : 0.62;
  let level = g.quantile(elev, 1 - landFrac);
  // enclosed hollows below that level will count as land, so the sea is set a little higher to make up for them
  if (P.hasOceans) {
    // (twice: raising the sea joins some hollows to it and cuts off others)
    for (let pass = 0; pass < 2; pass++) {
      const hollow = smallWaters(g, elev, level).reduce((sum, r) => sum + r.area, 0) / g.totalArea;
      if (hollow <= 0.002) break;
      level = g.quantile(elev, 1 - Math.max(landFrac * 0.5, landFrac - hollow));
    }
  }
  for (let c = 0; c < N; c++) elev[c] -= level;

  W.plates = plates; W.plate = plate; W.crust = crust; W.elev = elev; W.volc = volc;
  W.boundary = { kind: nearestKind, strength: nearestStrength, dist: bd.dist, cells: boundaryCells, edgeKind: bKind };
  W.hotspots = hotspots.map((ch) => ch[0].pos);
  W.seaLevelShift = level;
  if (P.hasOceans) closeBasins(g, elev);
  classifySettings(W, P);
  if (P.craters) addCraters(W, P, rng, 260);
  if (P.fx?.craters) addCraters(W, P, rng, P.fx.craters);
}

/**
 * Give the land its grain, at every size from a thousand kilometres down to the mesh. Near sea level it breaks a coast into
 * headlands, bays and offshore islands; inland it makes uplands and basins, so that rivers have somewhere to gather. Both
 * are read at warped positions, which keeps the shapes from looking like noise.
 */
function roughen(g, noise, elev, crust, dCont, dBoundary) {
  const octaves = Math.min(7, g.level - 1);
  for (let c = 0; c < g.N; c++) {
    if (!crust[c] && !(dCont[c] < 600)) continue; // the deep ocean floor stays smooth
    const x = g.x[c], y = g.y[c], z = g.z[c];
    const wx = x + 0.12 * noise.fbm(x * 3 + 31, y * 3, z * 3, 3), wy = y + 0.12 * noise.fbm(x * 3, y * 3 + 47, z * 3, 3), wz = z + 0.12 * noise.fbm(x * 3, y * 3, z * 3 + 59, 3);
    const coast = Math.exp(-((elev[c] / 550) ** 2));
    const shelf = crust[c] ? 1 : smoothstep(600, 100, dCont[c]);
    elev[c] += shelf * coast * 620 * noise.fbm(wx * 7 + 5, wy * 7, wz * 7, octaves, 2, 0.58);
    // uplands and basins, stronger toward plate boundaries where the crust has been worked
    if (crust[c]) {
      const worked = 1 + 0.8 * gauss(dBoundary[c], 700);
      elev[c] += worked * (260 * (noise.ridged(wx * 5 + 71, wy * 5, wz * 5, octaves) - 0.45) + 150 * noise.fbm(wx * 14, wy * 14 + 13, wz * 14, octaves - 2));
    }
  }
}

/** The bodies of water too small to be a sea, with the sea at `level`. */
const smallWaters = (g, elev, level) => g.components((c) => elev[c] <= level).regions.filter((r) => r.area <= 0.004 * g.totalArea);

/**
 * Ground below sea level that no water joins to the ocean is not sea: it is a basin, where rivers may or may not make a
 * lake. Each small enclosed hollow is lifted to just above sea level keeping its shape, so the water balance decides.
 * Large enclosed waters (a Caspian) stay as they are.
 */
function closeBasins(g, elev) {
  for (const r of smallWaters(g, elev, 0)) {
    let floor = 0;
    for (const c of r.cells) floor = Math.min(floor, elev[c]);
    for (const c of r.cells) elev[c] = 1 + (elev[c] - floor) * 0.05;
  }
}

/** Tectonic setting of every cell, used by geology to choose rocks and ores. */
function classifySettings(W, P) {
  const g = W.grid, N = g.N, setting = new Uint8Array(N);
  const { kind, strength, dist } = W.boundary;
  for (let c = 0; c < N; c++) {
    const e = W.elev[c], d = dist[c], k = kind[c], s = strength[c];
    let st;
    if (e < 0) {
      st = e > -650 ? SETTING.SHELF : SETTING.OCEAN;
      if (k === BOUNDARY.RIDGE && d < 160) st = SETTING.RIDGE;
      else if (k === BOUNDARY.TRENCH && d < 170 && e < -3500) st = SETTING.TRENCH;
    } else if (k === BOUNDARY.COLLISION && d < 520 && s > 0.25) st = SETTING.OROGEN;
    else if ((k === BOUNDARY.ARC || k === BOUNDARY.ISLAND_ARC) && d < 380) st = SETTING.ARC;
    else if (k === BOUNDARY.RIFT && d < 280) st = SETTING.RIFT;
    else if (W.volc[c] > 0.35 && !(k === BOUNDARY.ARC)) st = SETTING.HOTSPOT;
    else if (W.beltOf[c] >= 0 && W.belts[W.beltOf[c]].type !== BELT.RIFT && W.beltDist[c] < 0.4 * W.belts[W.beltOf[c]].reach) st = SETTING.OROGEN;
    else if (e > 2400) st = SETTING.OROGEN;
    else if (d > 1900) st = SETTING.CRATON;
    else st = SETTING.PLATFORM;
    setting[c] = st;
  }
  W.setting = setting;
}

/** Impact craters on airless worlds: bowl, raised rim, and the occasional ejecta blanket. Sizes follow a power law. */
export function addCraters(W, P, rng, count) {
  const g = W.grid, N = g.N;
  const noiseless = P.pressure < 0.05; // with an atmosphere, weather would have erased the small ones
  for (let i = 0; i < count; i++) {
    const pos = rng.unitVec(), rad = (noiseless ? 18 : 40) * (1 / Math.max(0.04, rng.next())) ** 0.55 * clamp(P.radius / 6371, 0.4, 1.5), depth = Math.min(4200, rad * 22);
    const reach = Math.cos(Math.min(Math.PI, (rad * 1.9) / g.R));
    for (let c = 0; c < N; c++) {
      const dp = g.x[c] * pos[0] + g.y[c] * pos[1] + g.z[c] * pos[2];
      if (dp < reach) continue;
      const d = g.R * Math.acos(clamp(dp, -1, 1)) / rad;
      if (d < 0.92) W.elev[c] -= depth * (1 - d * d) * 0.9;
      else if (d < 1.9) W.elev[c] += depth * 0.34 * Math.exp(-((d - 1.0) ** 2) * 7);
    }
  }
}
