/**
 * The works of a planet's past that plate boundaries do not explain, carried over from the legacy generator
 * (js/sim/tectonics.js): worn mountain belts deep inside continents, flood-basalt plateaus, rifts within a plate, table
 * mountains, spires, a collapse pit, and how hard the rock is. Each large one is recorded in `W.landforms`, so it can be
 * named and shown.
 *
 * Heights are metres, distances kilometres.
 */
import { clamp, gauss, smoothstep } from '../kernel/math.js';

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Visit every cell within `radius` km of a cell, with the distance as a share of the radius. */
function within(g, centre, radius, fn) {
  const x = g.x[centre], y = g.y[centre], z = g.z[centre], reach = Math.cos(Math.min(Math.PI, radius / g.R));
  for (let c = 0; c < g.N; c++) {
    const dot = g.x[c] * x + g.y[c] * y + g.z[c] * z;
    if (dot >= reach) fn(c, (g.R * Math.acos(clamp(dot, -1, 1))) / radius);
  }
}

/**
 * Old orogenies, worn low: ridged belts in the interiors of the oldest crust.
 * @param {Float32Array} elev metres, changed in place
 * @param {Float32Array} dOcean km from the ocean crust
 * @returns {Float32Array} crust age, billions of years (0 for ocean crust)
 */
export function ancientBelts(g, noise, P, elev, crust, dOcean) {
  const age = new Float32Array(g.N), amp = P.freakGeology ? 1.6 : 1;
  for (let c = 0; c < g.N; c++) {
    if (!crust[c]) continue;
    const x = g.x[c], y = g.y[c], z = g.z[c];
    age[c] = clamp(1.8 + noise.fbm(x * 1.3 + 40, y * 1.3, z * 1.3, 3) * 1.6, 0.3, 3.8);
    const inland = smoothstep(0, 350, dOcean[c]), old = smoothstep(1.5, 3, age[c]);
    if (inland * old > 0) elev[c] += noise.ridged(x * 3 + 9, y * 3, z * 3, 4) ** 3 * 1100 * inland * old * amp;
  }
  return age;
}

/**
 * Flood basalts, rifts within plates, table mountains, spires and a collapse pit.
 * @returns {{kind: string, cell: number, radius: number}[]}
 */
export function scatteredLandforms(g, P, rng, noise, elev, crust, volc) {
  const cellKm = Math.sqrt(g.totalArea / g.N), found = [];
  const continental = [];
  for (let c = 0; c < g.N; c++) if (crust[c]) continental.push(c);
  if (!continental.length) return found;
  const somewhere = () => continental[rng.int(0, continental.length - 1)];
  // features meant to be sheer or small keep at least a few cells across, whatever the grid
  const size = (lo, hi) => lo[0] + rng.next() * (hi[0] - lo[0]);

  // large igneous provinces: broad lava plateaus built in steps
  for (let n = 0, count = rng.int(0, 2) + (P.volcanic ? 2 : 0); n < count; n++) {
    const centre = somewhere(), radius = 500 + rng.next() * 500, height = 900 + rng.next() * 700;
    within(g, centre, radius, (c, u) => {
      if (!crust[c]) return;
      // an irregular edge: lava follows the ground, not a circle
      const w = smoothstep(1, 0.5, u + 0.45 * noise.fbm(g.x[c] * 5 + n * 13, g.y[c] * 5, g.z[c] * 5, 4));
      if (w <= 0) return;
      const step = Math.round(noise.fbm(g.x[c] * 9 + n * 7, g.y[c] * 9, g.z[c] * 9, 2) * 3) * 120;
      elev[c] = Math.max(elev[c], elev[c] * 0.5 + (height + step) * w);
      volc[c] = Math.min(1, volc[c] + 0.35 * w);
    });
    found.push({ kind: 'flood basalt', cell: centre, radius });
  }

  // rifts within a plate: a sunken floor between raised shoulders, along part of a great circle
  for (let n = 0, count = rng.int(0, 2) + (P.freakGeology ? 2 : 0); n < count; n++) {
    const centre = somewhere(), a = [g.x[centre], g.y[centre], g.z[centre]];
    const b = unit(cross(rng.unitVec(), a)), normal = cross(a, b), length = (1200 + rng.next() * 1600) / g.R, wiggle = rng.next() * 6.28;
    for (let c = 0; c < g.N; c++) {
      if (!crust[c]) continue;
      const x = g.x[c], y = g.y[c], z = g.z[c], along = Math.atan2(x * b[0] + y * b[1] + z * b[2], x * a[0] + y * a[1] + z * a[2]);
      if (along < 0 || along > length) continue;
      const d = Math.asin(clamp(x * normal[0] + y * normal[1] + z * normal[2], -1, 1)) * g.R + 25 * Math.sin(along * 14 + wiggle);
      if (Math.abs(d) > 260) continue;
      const fade = Math.sin((Math.PI * along) / length);
      elev[c] += fade * (-500 * gauss(d, 40) + 350 * gauss(Math.abs(d) - 100, 55));
      volc[c] = Math.min(1, volc[c] + fade * 0.3 * gauss(d, 70));
    }
    const mid = unit([a[0] + b[0] * Math.tan(length / 2), a[1] + b[1] * Math.tan(length / 2), a[2] + b[2] * Math.tan(length / 2)]);
    found.push({ kind: 'rift', cell: g.cellOfVec(mid), radius: (length * g.R) / 2 });
  }

  // table mountains: sheer-sided, standing out of the lowlands
  for (let n = 0, count = P.freakGeology ? rng.int(3, 6) : rng.int(0, 1); n < count; n++) {
    const centre = somewhere(), radius = size([Math.max(70, cellKm * 1.5)], [Math.max(150, cellKm * 3)]), height = 1000 + rng.next() * 1000;
    within(g, centre, radius, (c, u) => {
      const w = smoothstep(1, 0.8, u);
      if (w > 0 && crust[c]) elev[c] += height * w * (0.92 + 0.08 * noise.fbm(g.x[c] * 14, g.y[c] * 14, g.z[c] * 14, 2));
    });
    found.push({ kind: 'table mountain', cell: centre, radius });
  }

  // spires: narrow towers of resistant rock
  for (let n = 0, count = P.freakGeology ? rng.int(3, 8) : 0; n < count; n++) {
    const centre = somewhere(), radius = Math.max(60, cellKm * 1.2), height = 1200 + rng.next() * 1400;
    within(g, centre, radius * 1.6, (c, u) => { if (crust[c]) elev[c] += height * Math.exp(-u * u * 4); });
    found.push({ kind: 'spire', cell: centre, radius });
  }

  // a collapse pit: a fallen ancient work leaves a steep-walled hole
  if (rng.chance(0.3 + (P.ruins > 0 || P.alienRuins > 0 ? 0.2 : 0))) {
    const centre = somewhere(), radius = size([Math.max(80, cellKm * 0.9)], [Math.max(160, cellKm * 1.6)]), depth = 700 + rng.next() * 500;
    within(g, centre, radius * 1.3, (c, u) => { if (crust[c]) elev[c] -= depth * smoothstep(1, 0.65, u); });
    found.push({ kind: 'pit', cell: centre, radius });
  }
  return found;
}

/** Rock resistance, 0 to 1: old shields, lava and strong strata stand against water; young basins give way. */
export function rockHardness(g, noise, age, volc) {
  const hard = new Float32Array(g.N);
  for (let c = 0; c < g.N; c++) {
    hard[c] = clamp(0.5 + 0.4 * noise.fbm(g.x[c] * 7 + 80, g.y[c] * 7, g.z[c] * 7, 3) + (age[c] ? (0.25 * (age[c] - 1.8)) / 1.6 : 0) + 0.2 * Math.min(1, volc[c]), 0, 1);
  }
  return hard;
}
