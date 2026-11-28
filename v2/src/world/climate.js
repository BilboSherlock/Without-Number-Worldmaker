/**
 * Climate.
 *
 * Temperature: twelve months of daily-mean insolation from axial tilt and orbital eccentricity (or a fixed substellar
 * point for tidally locked worlds), turned into radiative equilibrium temperature, mixed toward the global mean by an
 * atmospheric heat transport that grows with pressure, then smoothed through land and ocean thermal inertia. Continentality,
 * lapse rate, boundary currents and an ice-albedo feedback are applied on top.
 *
 * Moisture: a three-cell circulation (band width scales with rotation) with a migrating ITCZ, plus thermal monsoons from
 * land–sea contrast, drives semi-Lagrangian advection of humidity. Air picks up water over the sea, rains out when forced
 * up mountains (orographic), converging (ITCZ and storm tracks) or oversaturated, and is dried by subsidence in the
 * subtropics. Rain shadows fall out of the advection with no special case.
 */
import { clamp, gauss, smoothstep, lerp, DEG, TAU } from '../kernel/math.js';

const monthDecl = (tilt, m) => tilt * DEG * Math.sin((TAU * (m + 0.5 - 3)) / 12);

/** Mean daily insolation relative to the solar constant at latitude `lat` for solar declination `decl`. */
function insolation(lat, decl) {
  const tp = Math.tan(lat) * Math.tan(decl);
  const h0 = tp >= 1 ? 0 : tp <= -1 ? Math.PI : Math.acos(-tp);
  return Math.max(0, (h0 * Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.sin(h0)) / Math.PI);
}

/** Cooling with height, degrees per kilometre. */
export const lapseRate = (P) => (P.pressure < 0.05 ? 0 : 6.2 * clamp(P.pressure, 0.3, 1.6) ** 0.35);

const qsat = (T) => Math.exp(0.066 * (clamp(T, -60, 60) - 28));

/**
 * @param {object} W world (needs elev, grid)
 * @param {object} P parameters
 * @param {{quick?: boolean}} [opts] quick: four months, few iterations, annual fields only (for the erosion coupling pass)
 */
export function runClimate(W, P, opts = {}) {
  const g = W.grid, N = g.N;
  // zonal quantities are tabulated on latitude rows (south pole to north pole) and interpolated to the cells
  const H = 181, rowLat = (j) => -Math.PI / 2 + (j / (H - 1)) * Math.PI;
  const rowOf = new Int16Array(N), rowT = new Float32Array(N);
  for (let c = 0; c < N; c++) {
    const f = ((g.lat[c] + Math.PI / 2) / Math.PI) * (H - 1), j = clamp(Math.floor(f), 0, H - 2);
    rowOf[c] = j; rowT[c] = f - j;
  }
  const atRow = (table, c, m) => table[rowOf[c] * 12 + m] * (1 - rowT[c]) + table[(rowOf[c] + 1) * 12 + m] * rowT[c];
  const wet = P.hasOceans;
  const isLand = new Uint8Array(N);
  for (let c = 0; c < N; c++) isLand[c] = !wet || W.elev[c] > 0 ? 1 : 0;
  const oceanCells = [], landCells = [];
  for (let c = 0; c < N; c++) (isLand[c] ? landCells : oceanCells).push(c);
  const dOcean = oceanCells.length ? g.distance(oceanCells, { max: 3500 }).dist : new Float32Array(N).fill(Infinity);
  const dLand = landCells.length ? g.distance(landCells, { max: 2500 }).dist : new Float32Array(N).fill(Infinity);

  /* ---------- temperature ---------- */
  const tilt = P.tidalLock ? 0 : (P.tiltEff ?? P.tilt), ecc = P.tidalLock ? 0 : P.eccentricity;
  const peri = ((P.seed.length * 7) % 12) / 12 * TAU;
  const months = opts.quick ? [0, 3, 6, 9] : [...Array(12).keys()];
  const airless = P.pressure < 0.05;
  const tau = airless ? 0.02 : clamp(0.42 + 0.28 * Math.log10(Math.max(P.pressure, 0.01)), 0.05, 0.7) + (P.tidalLock ? 0.25 : 0);
  const targetMean = airless ? -20 + P.baseTemp : 15 + P.baseTemp;

  // radiative equilibrium per latitude row and month
  const rad = new Float32Array(H * 12);
  let qbar = 0, wsum = 0;
  for (let j = 0; j < H; j++) {
    const lat = rowLat(j), w = Math.max(0, Math.cos(lat));
    for (let m = 0; m < 12; m++) {
      const dist = (1 + ecc * Math.cos(((m + 0.5) / 12) * TAU - peri)) ** 2;
      const q = insolation(lat, monthDecl(tilt, m)) * dist;
      rad[j * 12 + m] = q; qbar += q * w; wsum += w;
    }
  }
  qbar /= wsum;
  // atmospheric heat transport redistributes energy: mix each latitude's insolation toward the global mean
  for (let i = 0; i < rad.length; i++) rad[i] = (1 - tau) * rad[i] + tau * qbar;
  const seriesLand = new Float32Array(H * 12), seriesSea = new Float32Array(H * 12);
  const alphaLand = airless ? 0.9 : 0.62, alphaSea = airless ? 0.9 : 0.2;
  for (let j = 0; j < H; j++) {
    const base = new Float32Array(12);
    let mean = 0;
    for (let m = 0; m < 12; m++) { base[m] = 288 * Math.pow(rad[j * 12 + m] / qbar, 0.25) - 273.15; mean += base[m] / 12; }
    for (const [series, alpha] of [[seriesLand, alphaLand], [seriesSea, alphaSea]]) {
      let prev = mean; // exponential relaxation through three annual cycles
      const out = new Float32Array(12);
      for (let cycle = 0; cycle < 3; cycle++) for (let m = 0; m < 12; m++) { prev = alpha * base[m] + (1 - alpha) * prev; out[m] = prev; }
      for (let m = 0; m < 12; m++) series[j * 12 + m] = out[m];
    }
  }

  // surface temperature per cell and month, before mixing and lapse
  const T = new Float32Array(N * 12);
  const solar = (c, m) => {
    if (!P.tidalLock) return 0;
    const dot = g.x[c]; // substellar point at lon 0, lat 0
    return Math.max(0, dot);
  };
  for (let c = 0; c < N; c++) {
    const cont = smoothstep(0, 1100, dOcean[c]);
    for (const m of months) {
      let t;
      if (P.tidalLock) {
        t = 288 * Math.pow((1 - tau) * (solar(c, m) / 0.25) + tau, 0.25) - 273.15;
      } else {
        const l = atRow(seriesLand, c, m), s = atRow(seriesSea, c, m);
        t = isLand[c] ? lerp(s, l, cont) : lerp(s, l, 0.3 * (1 - smoothstep(0, 700, dLand[c])));
      }
      T[m * N + c] = t;
    }
  }
  // pin the global mean to the target
  let gm = 0;
  for (const m of months) for (let c = 0; c < N; c++) gm += (T[m * N + c] * g.area[c]) / g.totalArea / months.length;
  const shift = targetMean - gm;
  const lapse = lapseRate(P);

  // boundary currents: warm poleward flow along western ocean margins, cold equatorward flow along eastern ones
  const sstAnom = new Float32Array(N);
  if (wet && !airless && !P.tidalLock) {
    for (let c = 0; c < N; c++) {
      if (isLand[c]) continue;
      const lat = Math.abs(g.lat[c]) / DEG;
      if (lat < 8 || lat > 62) continue;
      const stepKm = Math.max(40, g.spacing), maxSteps = Math.ceil(1600 / stepKm);
      const dLon = stepKm / (g.R * Math.cos(g.lat[c]));
      let west = -1, east = -1;
            for (let s = 1; s <= maxSteps && (west < 0 || east < 0); s++) {
        if (west < 0 && isLand[g.cellOf(g.lat[c], g.lon[c] - s * dLon)]) west = s * stepKm;
        if (east < 0 && isLand[g.cellOf(g.lat[c], g.lon[c] + s * dLon)]) east = s * stepKm;
      }
      let a = 0;
      if (west >= 0 && lat < 48) a += 5 * (1 - west / 1600) * Math.sin((Math.PI * (lat - 8)) / 46); // land to the west: warm western boundary current
      if (east >= 0 && lat > 10 && lat < 45) a -= 4.5 * (1 - east / 1600) * Math.sin((Math.PI * (lat - 10)) / 40);
      sstAnom[c] = a;
    }
    const soft = g.blur(sstAnom, 3, 1);
    for (let c = 0; c < N; c++) sstAnom[c] = soft[c] * (isLand[c] ? 0.25 : 1.25);
  }

  // final temperatures: pin the mean, add currents, lapse rate and the ice-albedo feedback
  const albedoCool = new Float32Array(N);
  for (let pass = 0; pass < 2; pass++) {
    for (const m of months) {
      for (let c = 0; c < N; c++) {
        let t = T[m * N + c] + (pass === 0 ? shift : 0);
        if (pass === 0) {
          t += sstAnom[c] * (0.5 + 0.5 * Math.cos(g.lat[c]));
          if (isLand[c]) t -= lapse * Math.max(0, W.elev[c]) / 1000;
        }
        T[m * N + c] = t;
      }
    }
    if (pass === 0 && !airless) { // ice-albedo: perennially cold cells reflect more and cool further
      for (let c = 0; c < N; c++) {
        let ann = 0;
        for (const m of months) ann += T[m * N + c] / months.length;
        albedoCool[c] = 7 * smoothstep(-2, -22, ann);
        for (const m of months) T[m * N + c] -= albedoCool[c];
      }
    }
  }
  const tempAnn = new Float32Array(N);
  for (let c = 0; c < N; c++) { let s = 0; for (const m of months) s += T[m * N + c]; tempAnn[c] = s / months.length; }
  W.tempAnn = tempAnn; W.sstAnom = sstAnom;
  if (!opts.quick) W.tempM = T;

  /* ---------- circulation and moisture ---------- */
  const rot = clamp(24 / Math.max(P.dayLength, 4), 0.25, 3); // faster rotation, narrower circulation cells
  const hadley = clamp(30 / Math.sqrt(rot), 11, 62);
  const itcz = new Float32Array(12);
  for (let m = 0; m < 12; m++) itcz[m] = clamp(0.5 * (monthDecl(tilt, m) / DEG), -22, 22);

  const precip = new Float32Array(N * 12), windU = new Float32Array(N), windV = new Float32Array(N);
  const q = new Float32Array(N), qn = new Float32Array(N), rain = new Float32Array(N), u = new Float32Array(N), v = new Float32Array(N);
  const nIter = opts.quick ? 6 : 16, spinup = opts.quick ? 3 : 8;
  const elev = W.elev, lat = g.lat, cosLat = new Float32Array(N);
  for (let c = 0; c < N; c++) cosLat[c] = Math.max(0.05, Math.cos(lat[c]));
  const dryBudget = !wet;
  const lowCut = dryBudget ? g.quantile(elev, 0.2) : 0; // damp low basins act as the moisture source on a dry world
  const stepLen = 520 / g.R; // one advection step, radians

  // monsoon anomalies are taken against each latitude band's mean
  const band = new Int16Array(N), nBands = 90, bandSum = new Float64Array(nBands), bandCount = new Int32Array(nBands);
  for (let c = 0; c < N; c++) { band[c] = clamp(Math.floor(((g.lat[c] + Math.PI / 2) / Math.PI) * nBands), 0, nBands - 1); bandCount[band[c]]++; }
  // the advection stencil: three departure cells and weights per cell, fixed while a month's wind holds
  const dep = new Int32Array(N * 3), depW = new Float32Array(N * 3), eUpwind = new Float32Array(N), st = { c: [0, 0, 0], w: [0, 0, 0] };
  const gradScale = 52 / g.spacing; // pressure gradients are per 52 km, whatever the grid level

  for (const m of months) {
    const Tm = m * N;
    // wind field for the month
    const cen = itcz[m];
    for (let c = 0; c < N; c++) {
      if (P.tidalLock) {
        const x = g.x[c], y = g.y[c], z = g.z[c], px = 1 - x * x, py = -x * y, pz = -x * z; // tangent toward the substellar point
        const lam = g.lon[c], ph = lat[c];
        const eu = px * -Math.sin(lam) + pz * Math.cos(lam), nv = px * -Math.sin(ph) * Math.cos(lam) + py * Math.cos(ph) + pz * -Math.sin(ph) * Math.sin(lam);
        const mag = Math.hypot(eu, nv) || 1;
        u[c] = (0.9 * eu) / mag * Math.min(1, mag * 3); v[c] = (0.9 * nv) / mag * Math.min(1, mag * 3);
        continue;
      }
      const b = Math.abs(lat[c] / DEG - cen * 0.5) / hadley; // position within the circulation bands
      const f = -Math.sin(Math.PI * b), band = Math.floor(b);
      u[c] = 0.85 * f;
      const sgn = lat[c] >= cen * 0.5 ? 1 : -1;
      v[c] = sgn * 0.32 * Math.abs(f) * (band % 2 === 0 ? -1 : 1);
    }
    // thermal monsoon: wind drawn from cold to warm surfaces, from the departure of each cell from its latitude's mean
    const anom = new Float32Array(N);
    bandSum.fill(0);
    for (let c = 0; c < N; c++) bandSum[band[c]] += T[Tm + c];
    for (let c = 0; c < N; c++) anom[c] = T[Tm + c] - bandSum[band[c]] / bandCount[band[c]];
    const press = g.blur(anom, 5, 1);
    for (let c = 0; c < N; c++) {
      if (P.tidalLock || airless) continue;
      let dpx = 0, dpy = 0, ring = 0; // least-squares gradient over the ring of neighbours
      for (let k = 0; k < 6; k++) {
        const j = g.nbr[c * 6 + k];
        if (j < 0) continue;
        const d = press[j] - press[c];
        dpx += d * g.ne[c * 6 + k]; dpy += d * g.nn[c * 6 + k]; ring++;
      }
      dpx *= (2 / ring) * gradScale; dpy *= (2 / ring) * gradScale;
      const k = 0.07 * (0.4 + 0.6 * Math.abs(Math.sin(lat[c])));
      u[c] += clamp(dpx * k, -0.5, 0.5); v[c] += clamp(dpy * k, -0.5, 0.5); // toward warmer (low pressure) side
    }
    // spin-up humidity from the previous month, then iterate advection
    if (m === months[0]) for (let c = 0; c < N; c++) q[c] = isLand[c] ? 0.2 * qsat(T[Tm + c]) : 0.7 * qsat(T[Tm + c]);
    rain.fill(0);
    let counted = 0;
    for (let c = 0; c < N; c++) { // semi-Lagrangian departure points
      const dphi = v[c] * stepLen, dlam = clamp((u[c] * stepLen) / cosLat[c], -8 * g.step, 8 * g.step);
      const sl = clamp(lat[c] - dphi, -Math.PI / 2 + 1e-4, Math.PI / 2 - 1e-4), sn = g.lon[c] - dlam, cs = Math.cos(sl);
      g.stencil(cs * Math.cos(sn), Math.sin(sl), cs * Math.sin(sn), st);
      let up = 0;
      for (let k = 0; k < 3; k++) { dep[c * 3 + k] = st.c[k]; depW[c * 3 + k] = st.w[k]; up += elev[st.c[k]] * st.w[k]; }
      eUpwind[c] = up;
    }
    for (let it = 0; it < nIter; it++) {
      for (let c = 0; c < N; c++) {
        const t = T[Tm + c];
        const o = c * 3;
        let qa2 = q[dep[o]] * depW[o] + q[dep[o + 1]] * depW[o + 1] + q[dep[o + 2]] * depW[o + 2];
        const eUp = eUpwind[c];
        const qs = qsat(t);
        // sources
        let evap;
        if (!isLand[c]) evap = 0.34 * qs * (0.6 + 0.4 * Math.min(1, Math.hypot(u[c], v[c]) * 2));
        else if (dryBudget) evap = elev[c] <= lowCut ? 0.12 * qs : 0.01 * qs;
        else evap = 0.15 * qs * clamp(1 - dOcean[c] / 6000, 0.5, 1);
        if (t < -15) evap *= 0.25;
        qa2 += evap;
        // lift: orography, convergence, storm tracks, minus subtropical subsidence
        const ascent = Math.max(0, (isLand[c] ? elev[c] : 0) - (isLand[c] || eUp > 0 ? Math.max(eUp, 0) : 0)) / 700;
        const latd = Math.abs(lat[c]) / DEG, mer = Math.abs(lat[c] / DEG - cen);
        let lift = 0.15 + 0.7 * Math.min(ascent, 1.6) + 0.62 * gauss(mer, 9) * smoothstep(8, 22, t) + 0.28 * gauss(latd - 0.78 * hadley * 1.6, 13) * rot ** 0.3;
        lift *= 1 - 0.78 * gauss(mer - hadley * 0.93, hadley * 0.3);
        if (P.tidalLock) lift = 0.08 + 0.9 * Math.min(ascent, 1.6) + 0.6 * smoothstep(0.4, 0.95, g.x[c]);
        const cap = qs * 1.0;
        let r = qa2 * Math.min(0.92, lift * 0.62);
        if (qa2 - r > cap) r += qa2 - r - cap;
        qn[c] = Math.max(0, qa2 - r);
        if (it >= spinup) rain[c] += r;
      }
      q.set(qn);
      if (it >= spinup) counted++;
    }
    for (let c = 0; c < N; c++) precip[Tm + c] = rain[c] / Math.max(1, counted);
    for (let c = 0; c < N; c++) { windU[c] += u[c] / months.length; windV[c] += v[c] / months.length; }
  }

  // normalise to a physically sensible global mean (the water budget of the world), keeping the simulated pattern
  const oceanFrac = 1 - g.mean(isLand);
  const water = wet ? 0.5 + 0.7 * oceanFrac : P.landWater * 1.4;
  const tempFactor = clamp(Math.exp(0.055 * (targetMean - 15)), 0.04, 3);
  const wanted = 1000 * (P.precipMul ?? 1) * water * tempFactor; // mm per year, global mean
  let raw = 0;
  for (const m of months) for (let c = 0; c < N; c++) raw += (precip[m * N + c] * g.area[c]) / g.totalArea;
  raw = (raw / months.length) * 12;
  const k = raw > 0 ? wanted / raw : 0;
  for (const m of months) for (let c = 0; c < N; c++) precip[m * N + c] *= k;
  const precipAnn = new Float32Array(N);
  for (let c = 0; c < N; c++) { let s = 0; for (const m of months) s += precip[m * N + c]; precipAnn[c] = (s / months.length) * 12; }
  W.precipAnn = precipAnn; W.windU = windU; W.windV = windV; W.itcz = itcz; W.hadleyDeg = hadley; W.isLandClimate = isLand;
  W.oceanDist = dOcean;
  if (!opts.quick) W.precipM = precip;
  else W.precipM = null;
}

/** Potential evapotranspiration for a month (mm), Hargreaves-like: warm months dry the ground. */
export const pet = (tC) => 3.8 * Math.max(0, tC) ** 1.15;
