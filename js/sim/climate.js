/* Global climate model, 12 months:
   - insolation from latitude and solar declination, or from the substellar point for tidally locked worlds
   - wind-driven ocean gyres: Sverdrup interior flow from wind-stress curl, with a Stommel western boundary layer
   - energy-balance model on the sphere: absorbed sunlight with snow/ice albedo feedback, linearised outgoing longwave,
     large-scale heat transport (implicit diffusion on a coarse grid), land/sea heat capacity, semi-Lagrangian
     ocean heat advection by the gyres. Spun up for several years; the greenhouse term is calibrated to the SWN temperature class.
   - 3-cell general circulation that follows the thermal equator (ITCZ), plus thermal monsoon pressure
   - semi-Lagrangian moisture advection: wind-dependent evaporation, saturation, orographic lift, convergence,
     storm-track frontal rain
   - tropical cyclone climatology

   WM.Climate.run drives the stages below in that order. Each stage is its own function on purpose: the inner loops run
   tens of millions of times, and a JavaScript engine optimises a focused function far better than one loop among
   many in a single long routine. */
'use strict';
(function () {
  var Climate = WM.Climate = {};
  // calibration constants, tuned so an Earth-like world reproduces Earth's zonal temperature and rainfall profile
  Climate.tune = { Dn: 1.0, iceAlb: 0.6, subsid: 0.9, itczBoost: 0.5 }; // fitted on three Earth-like seeds: rms zonal land temperature 2.7 C, rainfall 23%

  var SOLAR = 1361;     // W/m^2
  var OLR_B = 2.09;     // outgoing longwave per kelvin, W/m^2/K
  var DT = 0.5;         // energy-balance time step, months (heat capacities are in W*month/m^2/K)
  var K_SUB = 4;        // sub-grid (mesoscale) transport pulling each cell toward the smooth large-scale field
  var FAR_FROM_SEA = 3000; // km; the continentality search stops here, and landlocked cells take this value

  Climate.insolation = function (lat, decl) { // daily mean, as a fraction of the solar constant
    var t = -Math.tan(lat) * Math.tan(decl);
    var h0 = t >= 1 ? 0 : t <= -1 ? Math.PI : Math.acos(t);
    return Math.max(0, (h0 * Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.sin(h0)) / Math.PI);
  };

  function saturation(t) { return Math.exp(0.0687 * WM.clamp(t, -60, 60)); } // relative Clausius-Clapeyron

  // a slowly rotating or tidally locked world has no banded circulation to speak of
  function slowRotator(P) { return P.tidalLock || P.dayLength > 400; }

  // idealised annual-mean surface zonal wind of the 3-cell circulation; cb1 and cb2 are the cell boundaries in degrees
  function zonalWind(C, latd) {
    var al = Math.abs(latd), cb1 = C.cb1, cb2 = C.cb2;
    if (slowRotator(C.P)) return 0;
    if (al < cb1) return -0.8 * Math.cos(Math.PI * al / (2 * cb1)) - 0.1;
    if (al < cb2) return 0.95 * Math.sin(Math.PI * (al - cb1) / (cb2 - cb1));
    return -0.45 * Math.sin(Math.PI * (al - cb2) / (90 - cb2));
  }

  /* ---------------- continentality ---------------- */
  // distance to the nearest ocean, km
  function distanceToSea(g, ocean) {
    var N = g.N, oc = [], i;
    for (i = 0; i < N; i++) if (ocean[i]) oc.push(i);
    var d = oc.length ? WM.dijkstra(g, oc, null, null, FAR_FROM_SEA).dist : new Float64Array(N).fill(FAR_FROM_SEA);
    for (i = 0; i < N; i++) if (!isFinite(d[i])) d[i] = FAR_FROM_SEA; // unreached cells (no ocean, or beyond the search radius) are simply far from the sea
    return d;
  }

  /* ---------------- wind-driven ocean circulation ---------------- */
  // returns { u, v } in m/s (v positive northward) and whether any gyre circulation exists
  function oceanGyres(C) {
    var g = C.g, P = C.P, ocean = C.ocean, N = g.N, Wd = g.W, H = g.H, i, x, y, k;
    var oU = new Float32Array(N), oV = new Float32Array(N), out = { u: oU, v: oV, active: false };
    if (!P.hasOceans || P.tidalLock || !(P.dayLength < 400)) return out;
    var psi = new Float64Array(N), curlRow = new Float64Array(H), Om = 2 * Math.PI / (P.dayLength * 3600);
    for (y = 0; y < H; y++) {
      var latA = g.rowLat[y] / WM.DEG, dlat = 0.5;
      var tA = zonalWind(C, latA + dlat), tB = zonalWind(C, latA - dlat);
      curlRow[y] = -(tA * Math.abs(tA) - tB * Math.abs(tB)) / (2 * dlat * 111e3); // -dTau/dy
    }
    var delta = Math.max(1.5, 160 / g.dxKm[H >> 1]); // western boundary layer width in cells
    for (y = 1; y < H - 1; y++) {
      var beta = 2 * Om * Math.max(0.1, g.rowCos[y]) / (g.R * 1e3), dxm = g.dxKm[y] * 1e3, row0 = y * Wd, anyLand = false;
      for (x = 0; x < Wd; x++) if (!ocean[row0 + x]) { anyLand = true; break; }
      if (!anyLand) continue; // circumpolar row
      for (x = 0; x < Wd; x++) { // each ocean run: Sverdrup transport integrated from its eastern shore, closed by a western boundary current
        if (!ocean[row0 + x] || ocean[row0 + (x - 1 + Wd) % Wd]) continue;
        var len = 0; while (len < Wd && ocean[row0 + (x + len) % Wd]) len++;
        for (k = 0; k < len; k++) psi[row0 + (x + k) % Wd] = curlRow[y] / beta * (-(len - k - 0.5) * dxm) * (1 - Math.exp(-(k + 0.5) / delta)) * 1e-6;
      }
    }
    for (y = 1; y < H - 1; y++) for (x = 0; x < Wd; x++) {
      i = y * Wd + x; if (!ocean[i]) continue;
      var iE = y * Wd + (x + 1) % Wd, iW = y * Wd + (x - 1 + Wd) % Wd, iN = (y - 1) * Wd + x, iS = (y + 1) * Wd + x;
      var pE = ocean[iE] ? psi[iE] : psi[i], pW = ocean[iW] ? psi[iW] : psi[i], pN = ocean[iN] ? psi[iN] : psi[i], pS = ocean[iS] ? psi[iS] : psi[i];
      oV[i] = (pE - pW) / (2 * g.dxKm[y]); oU[i] = -(pN - pS) / (2 * g.dyKm);
    }
    // scale so the fastest currents (95th percentile) run at about 0.35 m/s
    var speeds = []; for (i = 0; i < N; i++) if (ocean[i]) speeds.push(Math.sqrt(oU[i] * oU[i] + oV[i] * oV[i]));
    speeds.sort(function (a, b) { return a - b; });
    var p95 = speeds.length ? speeds[Math.floor(speeds.length * 0.95)] : 0, scale = p95 > 0 ? 0.35 / p95 : 0;
    for (y = 0; y < H; y++) for (x = 0; x < Wd; x++) {
      i = y * Wd + x; if (!ocean[i]) continue;
      oU[i] *= scale; oV[i] *= scale;
      if (psi[i] === 0) oU[i] = 0.12 * zonalWind(C, g.rowLat[y] / WM.DEG); // open circumpolar drift
      var spd = Math.sqrt(oU[i] * oU[i] + oV[i] * oV[i]); if (spd > 1.3) { oU[i] *= 1.3 / spd; oV[i] *= 1.3 / spd; }
    }
    out.active = scale > 0;
    return out;
  }

  /* ---------------- energy-balance model ---------------- */
  // monthly top-of-atmosphere insolation, W/m^2
  function insolationMonths(C) {
    var g = C.g, P = C.P, N = g.N, Wd = g.W, H = g.H, tilt = P.tilt * WM.DEG, Qm = [], i, y;
    for (var m = 0; m < 12; m++) {
      var decl = tilt * Math.sin(2 * Math.PI * (m - 2.5) / 12), q = new Float32Array(N), ecc = 1 + P.eccentricity * Math.cos(2 * Math.PI * (m - 0.5) / 12) * 2;
      if (P.tidalLock) for (i = 0; i < N; i++) q[i] = SOLAR * Math.max(0, g.x[i]);
      else for (y = 0; y < H; y++) q.fill(SOLAR * (Climate.insolation(g.rowLat[y], decl) * ecc), y * Wd, (y + 1) * Wd); // daily-mean insolation depends on latitude alone
      Qm.push(q);
    }
    return Qm;
  }

  // The coarse transport grid (~64 x 32 blocks) on which large-scale atmospheric and oceanic heat transport is solved,
  // with bilinear weights from block centres to each fine cell so the transport correction varies smoothly instead
  // of stepping at block edges (a stepped correction let sea ice split into latitude stripes).
  function coarseGrid(g, Dn) {
    var N = g.N, Wd = g.W, H = g.H, x, y, i;
    var cf = Math.max(1, Math.round(Wd / 64)), CW = Math.floor(Wd / cf), CH = Math.floor(H / cf), CN = CW * CH;
    var cOf = new Int32Array(N); for (y = 0; y < H; y++) for (x = 0; x < Wd; x++) cOf[y * Wd + x] = Math.min(CH - 1, Math.floor(y / cf)) * CW + Math.min(CW - 1, Math.floor(x / cf));
    var cA = new Float64Array(CN); for (i = 0; i < N; i++) cA[cOf[i]] += g.area[i];
    var bx0 = new Int32Array(Wd), bx1 = new Int32Array(Wd), bwx = new Float32Array(Wd), by0 = new Int32Array(H), by1 = new Int32Array(H), bwy = new Float32Array(H);
    for (x = 0; x < Wd; x++) { var fbx = (x + 0.5) / cf - 0.5, bxf = Math.floor(fbx); bwx[x] = fbx - bxf; bx0[x] = ((bxf % CW) + CW) % CW; bx1[x] = (bx0[x] + 1) % CW; }
    for (y = 0; y < H; y++) { var fby = WM.clamp((y + 0.5) / cf - 0.5, 0, CH - 1), byf = Math.min(CH - 2, Math.floor(fby)); if (CH < 2) { by0[y] = by1[y] = 0; bwy[y] = 0; } else { bwy[y] = fby - byf; by0[y] = byf; by1[y] = byf + 1; } }
    // diffusion coefficients between blocks: east-west per row, north-south per row edge
    var cEW = new Float64Array(CH), cNS = new Float64Array(CH + 1);
    for (y = 0; y < CH; y++) {
      var phi = (0.5 - (y + 0.5) / CH) * Math.PI, cph = Math.max(0.02, Math.cos(phi)), dxr = cph * 2 * Math.PI / CW, dyr = Math.PI / CH;
      cEW[y] = Dn / (dxr * dxr);
      cNS[y] = Dn * Math.cos((0.5 - y / CH) * Math.PI) / (cph * dyr * dyr);
    }
    return { CW: CW, CH: CH, CN: CN, cOf: cOf, cA: cA, bx0: bx0, bx1: bx1, bwx: bwx, by0: by0, by1: by1, bwy: bwy, cEW: cEW, cNS: cNS };
  }

  // Semi-Lagrangian departure stencil of the (steady) gyres: for each ocean cell, the four cells its water came from
  // one time step ago and their weights. on[i] is 0 where the cell is land or its upstream point is nearly all land.
  function gyreStencil(C, gyres) {
    var g = C.g, ocean = C.ocean, N = g.N, Wd = g.W, H = g.H, oU = gyres.u, oV = gyres.v;
    var idx = new Int32Array(N * 4), wgt = new Float32Array(N * 4), on = new Uint8Array(N), secs = DT * 30.4 * 86400;
    for (var i = 0; i < N; i++) {
      if (!ocean[i]) continue;
      var yy = (i / Wd) | 0, fxu = (i - yy * Wd) - oU[i] * secs / (g.dxKm[yy] * 1e3), fyu = WM.clamp(yy + oV[i] * secs / (g.dyKm * 1e3), 0, H - 1.001);
      var x0 = Math.floor(fxu), y0 = Math.floor(fyu), tx = fxu - x0, ty = fyu - y0;
      x0 = ((x0 % Wd) + Wd) % Wd; var x1 = (x0 + 1) % Wd, y1 = Math.min(H - 1, y0 + 1);
      var i00 = y0 * Wd + x0, i10 = y0 * Wd + x1, i01 = y1 * Wd + x0, i11 = y1 * Wd + x1;
      var w00 = ocean[i00] * (1 - tx) * (1 - ty), w10 = ocean[i10] * tx * (1 - ty), w01 = ocean[i01] * (1 - tx) * ty, w11 = ocean[i11] * tx * ty, ws = w00 + w10 + w01 + w11;
      if (ws <= 0.05) continue;
      on[i] = 1; var o4 = i * 4;
      idx[o4] = i00; idx[o4 + 1] = i10; idx[o4 + 2] = i01; idx[o4 + 3] = i11;
      wgt[o4] = w00 / ws; wgt[o4 + 1] = w10 / ws; wgt[o4 + 2] = w01 / ws; wgt[o4 + 3] = w11 / ws;
    }
    return { idx: idx, wgt: wgt, on: on };
  }

  // One half-month step of the energy-balance model. E carries the fields and scratch; E.T is advanced in place
  // (E.T and E.Tn swap roles when there is no ocean advection).
  function ebmStep(E, qm, Aeff) {
    var g = E.g, N = g.N, Wd = g.W, H = g.H, area = g.area, K = E.coarse, CW = K.CW, CH = K.CH, CN = K.CN, cOf = K.cOf, cA = K.cA;
    var T = E.T, Tn = E.Tn, src = E.src, Ccap = E.Ccap, iceC = E.iceC, albBase = E.albBase, iceAlb = E.iceAlb;
    var Tc = E.Tc, Cc = E.Cc, Sc = E.Sc, Hc = E.Hc, Tc2 = E.Tc2, kl = E.kl, denL = E.denL, dKs = DT * K_SUB, xp = E.xp, xm = E.xm;
    var i, c, x, y, ti;
    Tc.fill(0); Cc.fill(0); Sc.fill(0);
    for (i = 0; i < N; i++) { // absorbed sunlight (snow/ice albedo inline) and coarse-block sums in one pass
      ti = T[i]; var ab = albBase[i]; if (ti < -2) ab += (iceAlb - ab) * Math.min(1, (-2 - ti) / 10);
      var si = qm[i] * (1 - ab) - Aeff; src[i] = si;
      c = cOf[i]; var wa = area[i]; Tc[c] += ti * wa; Cc[c] += (ti < -1.8 ? iceC[i] : Ccap[i]) * wa; Sc[c] += si * wa;
    }
    for (c = 0; c < CN; c++) { Tc[c] /= cA[c]; Cc[c] /= cA[c]; Sc[c] /= cA[c]; Tc2[c] = Tc[c]; }
    var cEW = K.cEW, cNS = K.cNS;
    for (var it = 0; it < 24; it++) for (y = 0; y < CH; y++) { // Gauss-Seidel on the implicit step
      var rowC = y * CW, eW = DT * cEW[y], nN = y > 0 ? DT * cNS[y] : 0, nS = y < CH - 1 ? DT * cNS[y + 1] : 0;
      for (x = 0; x < CW; x++) {
        c = rowC + x;
        var num = Cc[c] * Tc[c] + DT * Sc[c] + eW * (Tc2[rowC + (x + 1 === CW ? 0 : x + 1)] + Tc2[rowC + (x === 0 ? CW - 1 : x - 1)]), den = Cc[c] + DT * OLR_B + 2 * eW + nN + nS;
        if (nN) num += nN * Tc2[c - CW];
        if (nS) num += nS * Tc2[c + CW];
        Tc2[c] = num / den;
      }
    }
    // local implicit radiation + land/sea exchange, then shift each coarse block so its mean matches the implicit transport solution
    Hc.fill(0);
    for (y = 0; y < H; y++) {
      var row = y * Wd, rN = (y > 0 ? y - 1 : 0) * Wd, rS = (y < H - 1 ? y + 1 : H - 1) * Wd;
      for (x = 0; x < Wd; x++) {
        i = row + x; ti = T[i];
        var Ci = ti < -1.8 ? iceC[i] : Ccap[i];
        var tn = (Ci * ti + DT * (src[i] + kl * (T[row + xp[x]] + T[row + xm[x]] + T[rN + x] + T[rS + x]))) / (Ci + DT * denL);
        Tn[i] = tn; Hc[cOf[i]] += tn * area[i];
      }
    }
    for (c = 0; c < CN; c++) Hc[c] = Tc2[c] - Hc[c] / cA[c];
    var bx0 = K.bx0, bx1 = K.bx1, bwx = K.bwx, by0 = K.by0, by1 = K.by1, bwy = K.bwy;
    for (y = 0; y < H; y++) {
      var a0 = by0[y] * CW, a1 = by1[y] * CW, wy = bwy[y], row2 = y * Wd;
      for (x = 0; x < Wd; x++) {
        var b0 = bx0[x], b1 = bx1[x], wx = bwx[x];
        var A0 = a0 + b0, A1 = a0 + b1, B0 = a1 + b0, B1 = a1 + b1;
        i = row2 + x;
        var tv = Tn[i] + (Hc[A0] * (1 - wx) + Hc[A1] * wx) * (1 - wy) + (Hc[B0] * (1 - wx) + Hc[B1] * wx) * wy;
        var Ci2 = tv < -1.8 ? iceC[i] : Ccap[i];
        tv += ((Tc2[A0] * (1 - wx) + Tc2[A1] * wx) * (1 - wy) + (Tc2[B0] * (1 - wx) + Tc2[B1] * wx) * wy - tv) * (dKs / (Ci2 + dKs));
        Tn[i] = tv;
      }
    }
    var sl = E.gyre;
    if (sl) { // heat carried by the gyres
      var slI = sl.idx, slW = sl.wgt, slOn = sl.on;
      for (i = 0; i < N; i++) {
        if (!slOn[i]) { T[i] = Tn[i]; continue; }
        var o = i * 4;
        T[i] = Tn[slI[o]] * slW[o] + Tn[slI[o + 1]] * slW[o + 1] + Tn[slI[o + 2]] * slW[o + 2] + Tn[slI[o + 3]] * slW[o + 3];
      }
    } else { E.T = Tn; E.Tn = T; }
  }

  // Spin the energy-balance model up and return the last year's twelve monthly-mean sea-level temperature fields.
  function energyBalance(C, dSea, gyres) {
    var g = C.g, P = C.P, ocean = C.ocean, N = g.N, Wd = g.W, airless = C.airless, press = C.press, TU = Climate.tune, i, m, x;
    var Ccap = new Float32Array(N), albBase = new Float32Array(N), iceC = new Float32Array(N);
    var lw = P.landWater !== undefined ? WM.clamp(P.landWater, 0, 1.5) : 1;
    for (i = 0; i < N; i++) {
      if (ocean[i]) { Ccap[i] = airless ? 6 : 40; albBase[i] = 0.29; } // ~25 m mixed layer, cloud-inclusive albedo
      else { Ccap[i] = airless ? 2 : 4 + 3 * Math.exp(-dSea[i] / 400); albBase[i] = 0.35 - 0.05 * lw; }
      iceC[i] = ocean[i] ? 8 : Ccap[i]; // heat capacity once sea ice forms
    }
    var Qm = insolationMonths(C);
    var Dn = airless ? 0.004 : 0.62 * TU.Dn * Math.pow(WM.clamp(press, 0.05, 6), 0.55) * (P.tidalLock ? 1.6 : 1) / Math.sqrt(C.rotF0);
    var coarse = coarseGrid(g, Dn), CN = coarse.CN;
    var target = 15.2 + P.baseTemp; // sea-level mean; the land lapse-rate correction later lowers the reported global mean to about 14 C for an Earth-like world
    var T = new Float32Array(N);
    for (i = 0; i < N; i++) T[i] = target + 25 * (Math.cos(g.lat[i]) - 0.75);
    // greenhouse offset that balances the starting state; recalibrated during spin-up below
    var meanQ = 0, totA = 0;
    for (i = 0; i < N; i++) {
      var qa = 0; for (m = 0; m < 12; m++) qa += Qm[m][i] / 12;
      var t0 = T[i], alb = t0 < -2 ? albBase[i] + (TU.iceAlb - albBase[i]) * Math.min(1, (-2 - t0) / 10) : albBase[i];
      meanQ += qa * (1 - alb) * g.area[i]; totA += g.area[i];
    }
    var Aeff = meanQ / totA - OLR_B * target;
    var xp = new Int32Array(Wd), xm = new Int32Array(Wd);
    for (x = 0; x < Wd; x++) { xp[x] = (x + 1) % Wd; xm[x] = (x - 1 + Wd) % Wd; }
    var kl = airless ? 0 : 2.5 * Math.min(press, 2); // land/sea and cell-to-cell exchange
    var E = {
      g: g, coarse: coarse, T: T, Tn: new Float32Array(N), src: new Float32Array(N), Ccap: Ccap, iceC: iceC, albBase: albBase, iceAlb: TU.iceAlb,
      Tc: new Float64Array(CN), Cc: new Float64Array(CN), Sc: new Float64Array(CN), Hc: new Float64Array(CN), Tc2: new Float64Array(CN),
      kl: kl, denL: OLR_B + 4 * kl, xp: xp, xm: xm, gyre: P.hasOceans && !P.tidalLock && gyres.active ? gyreStencil(C, gyres) : null
    };
    var Tout = []; for (m = 0; m < 12; m++) Tout.push(new Float32Array(N));
    var years = airless ? 3 : (P.quick ? 4 : 6), area = g.area;
    for (var yr = 0; yr < years; yr++) {
      var gsum = 0;
      for (m = 0; m < 12; m++) {
        for (var sub = 0; sub < 2; sub++) {
          ebmStep(E, Qm[m], Aeff);
          if (yr === years - 1) accumulateHalf(Tout[m], E.T, N);
        }
        gsum = addAreaSum(gsum, E.T, area, N);
      }
      // the greenhouse offset is recalibrated during spin-up so the SWN temperature class holds; spatial patterns stay emergent
      if (yr < years - 2) Aeff += OLR_B * (gsum / (12 * totA) - target) * 0.9;
    }
    return Tout;
  }
  function accumulateHalf(out, T, N) { for (var i = 0; i < N; i++) out[i] += T[i] * 0.5; }
  // add the area-weighted sum of a field to a running total
  function addAreaSum(acc, T, area, N) { for (var i = 0; i < N; i++) acc += T[i] * area[i]; return acc; }

  // SST anomaly against the zonal ocean mean: the fingerprint of warm and cold currents
  function currentAnomaly(C, Tann) {
    var g = C.g, ocean = C.ocean, Wd = g.W, H = g.H, curr = new Float32Array(g.N), x, i;
    for (var y = 0; y < H; y++) {
      var zs = 0, zn = 0; for (x = 0; x < Wd; x++) { i = y * Wd + x; if (ocean[i]) { zs += Tann[i]; zn++; } }
      if (!zn) continue; zs /= zn;
      for (x = 0; x < Wd; x++) { i = y * Wd + x; if (ocean[i]) curr[i] = Tann[i] - zs; }
    }
    return curr;
  }

  /* ---------------- winds ---------------- */
  // One month's surface winds from that month's temperatures. Returns { u, v, zm (zonal-mean temperature per row), itcz (degrees) }.
  function monthWinds(C, T2) {
    var g = C.g, P = C.P, N = g.N, Wd = g.W, H = g.H, i, x, y, k;
    var b1 = C.cb1, b2 = C.cb2; if (slowRotator(P)) { b1 = 70; b2 = 85; }
    var u = new Float32Array(N), v = new Float32Array(N), zm = new Float32Array(H);
    for (y = 0; y < H; y++) { var s = 0; for (x = 0; x < Wd; x++) s += T2[y * Wd + x]; zm[y] = s / Wd; }
    // thermal equator: the ITCZ follows the warmest zonal band (smoothed), so monsoons emerge from land heating
    var best = -1e9, itcz = 0;
    for (y = 0; y < H; y++) { var la2 = g.rowLat[y] / WM.DEG; if (Math.abs(la2) > 28) continue; var sm = 0, nn2 = 0; for (k = -3; k <= 3; k++) { var yk = WM.clamp(y + k, 0, H - 1); sm += zm[yk]; nn2++; } if (sm / nn2 > best) { best = sm / nn2; itcz = la2; } }
    itcz = WM.clamp(itcz * 0.8, -22, 22);
    // thermal pressure: warm places draw air in
    var pr = new Float32Array(N);
    for (y = 0; y < H; y++) { var zmy = zm[y]; for (i = y * Wd, k = i + Wd; i < k; i++) pr[i] = -(T2[i] - zmy); }
    g.blur(pr, 6);
    for (y = 0; y < H; y++) {
      var latd = g.rowLat[y] / WM.DEG, lp = latd - (P.tidalLock ? 0 : itcz), al = Math.abs(lp), sg = lp >= 0 ? 1 : -1, uu, vv;
      if (P.tidalLock) { uu = 0; vv = 0; }
      else if (al < b1) { uu = -0.8 * Math.cos(Math.PI * al / (2 * b1)) - 0.1; vv = -sg * 0.5 * Math.sin(Math.PI * al / b1); }
      else if (al < b2) { var t3 = (al - b1) / (b2 - b1); uu = 0.95 * Math.sin(Math.PI * t3); vv = sg * 0.3 * Math.sin(Math.PI * t3); }
      else { var t4 = (al - b2) / (90 - b2); uu = -0.45 * Math.sin(Math.PI * t4); vv = -sg * 0.2 * Math.sin(Math.PI * t4); }
      u.fill(uu, y * Wd, (y + 1) * Wd); v.fill(vv, y * Wd, (y + 1) * Wd);
    }
    var pgk = P.tidalLock ? 0.12 : 0.05; // thermal pressure-gradient flow: monsoons, sea breezes, substellar convergence
    for (y = 0; y < H; y++) for (x = 0; x < Wd; x++) {
      i = y * Wd + x;
      var gx = (pr[y * Wd + (x + 1) % Wd] - pr[y * Wd + (x - 1 + Wd) % Wd]) / (2 * g.dxKm[y]) * 100, gy = (pr[Math.max(0, y - 1) * Wd + x] - pr[Math.min(H - 1, y + 1) * Wd + x]) / (2 * g.dyKm) * 100;
      u[i] -= pgk * gx * 10; v[i] -= pgk * gy * 10;
      var spw = Math.sqrt(u[i] * u[i] + v[i] * v[i]); if (spw > 1.4) { u[i] *= 1.4 / spw; v[i] *= 1.4 / spw; }
    }
    return { u: u, v: v, zm: zm, itcz: itcz };
  }

  /* ---------------- moisture ---------------- */
  // per-month scratch, reused across months: saturation capacity, evaporation, rain-out fraction and a 4-point stencil
  function moistureScratch(N) {
    return { cap: new Float32Array(N), evap: new Float32Array(N), rain: new Float32Array(N), idx: new Int32Array(N * 4), wgt: new Float32Array(N * 4) };
  }

  // The month's winds and temperatures are fixed, so saturation, evaporation, the rain-out fraction and the advection
  // stencil are computed once here and reused by every advection step. wet is last month's rainfall (null in January),
  // which sets how much the land can evaporate. Also seeds the moisture field qv.
  function moistureSetup(C, S, wind, T2, wet, qv) {
    var g = C.g, P = C.P, ocean = C.ocean, h = C.h, N = g.N, Wd = g.W, H = g.H, u = wind.u, v = wind.v, zm = wind.zm, itcz = wind.itcz, TU = Climate.tune, i, x, y;
    var div = new Float32Array(N);
    for (y = 1; y < H - 1; y++) for (x = 0; x < Wd; x++) {
      i = y * Wd + x;
      div[i] = (u[y * Wd + (x + 1) % Wd] - u[y * Wd + (x - 1 + Wd) % Wd]) / (2 * g.dxKm[y]) * 300 + (v[(y - 1) * Wd + x] - v[(y + 1) * Wd + x]) / (2 * g.dyKm) * 300;
    }
    g.blur(div, 2);
    var lift = new Float32Array(N); // orographic: wind blowing uphill
    for (y = 0; y < H; y++) for (x = 0; x < Wd; x++) {
      i = y * Wd + x; if (ocean[i]) continue;
      var dhx = (Math.max(0, h[y * Wd + (x + 1) % Wd]) - Math.max(0, h[y * Wd + (x - 1 + Wd) % Wd])) / (2 * g.dxKm[y]);
      var dhy = (Math.max(0, h[Math.max(0, y - 1) * Wd + x]) - Math.max(0, h[Math.min(H - 1, y + 1) * Wd + x])) / (2 * g.dyKm);
      lift[i] = Math.max(0, u[i] * dhx + v[i] * dhy) * 0.035;
    }
    // baroclinicity: frontal storms where the meridional temperature gradient is steep
    var baro = new Float32Array(H);
    for (y = 1; y < H - 1; y++) { var al3 = Math.abs(g.rowLat[y] / WM.DEG); baro[y] = al3 > 25 && al3 < 75 ? WM.clamp(Math.abs(zm[y - 1] - zm[y + 1]) / (2 * g.dyKm / 111) * 0.05, 0, 0.12) : 0; }
    var cap = S.cap, E = S.evap, rf = S.rain, aI = S.idx, aW = S.wgt;
    var stepDeg = 1.3 * Wd / 384; // the same distance per step at every resolution, so rain reaches equally far inland
    for (y = 0; y < H; y++) {
      var cl = Math.max(0.15, g.rowCos[y]), bro = baro[y];
      // Hadley circulation: air sinks in the subtropics (about 15-35 degrees from the thermal equator), suppressing rain, and rises
      // at the ITCZ, enhancing it. Orographic lift still wins over mountains. It varies with latitude only.
      var lpa = Math.abs(g.rowLat[y] / WM.DEG - (P.tidalLock ? 0 : itcz)), hadley = P.tidalLock ? 0 : (TU.subsid * WM.gauss(lpa - 26, 9) - TU.itczBoost * WM.gauss(lpa, 7));
      var hadleyMul = WM.clamp(1 - hadley, 0.25, 1.8);
      for (x = 0; x < Wd; x++) {
        i = y * Wd + x;
        var ti2 = T2[i], cp = saturation(ti2), wnd = 0.55 + 0.6 * Math.sqrt(u[i] * u[i] + v[i] * v[i]);
        cap[i] = cp; qv[i] = cp * (ocean[i] ? 0.8 : 0.3);
        if (ocean[i]) E[i] = 0.08 * wnd * cp * (ti2 > -2 ? 1 : 0.15);
        else E[i] = 0.11 * wnd * cp * (wet ? WM.clamp(wet[i] / 80, 0, 1) : 0.4) * (ti2 > 0 ? 1 : 0.2) * P.landWater;
        rf[i] = (Math.min(0.6, lift[i]) + WM.clamp(-div[i] * 0.6, 0, 0.25) + bro * (ocean[i] ? 0.6 : 1) + (ocean[i] ? 0.01 : 0.04)) * hadleyMul;
        var sx = x - u[i] * stepDeg / cl, sy = y + v[i] * stepDeg; if (sy < 0) sy = 0; else if (sy > H - 1.001) sy = H - 1.001;
        var ix = Math.floor(sx), iy = sy | 0, fx2 = sx - ix, fy2 = sy - iy; ix = ((ix % Wd) + Wd) % Wd; var ix1 = ix + 1 === Wd ? 0 : ix + 1, r0 = iy * Wd, r1 = Math.min(H - 1, iy + 1) * Wd;
        var o4 = i * 4; aI[o4] = r0 + ix; aI[o4 + 1] = r0 + ix1; aI[o4 + 2] = r1 + ix; aI[o4 + 3] = r1 + ix1;
        aW[o4] = (1 - fx2) * (1 - fy2); aW[o4 + 1] = fx2 * (1 - fy2); aW[o4 + 2] = (1 - fx2) * fy2; aW[o4 + 3] = fx2 * fy2;
      }
    }
  }

  // one advection step: gather moisture from upwind (old field qv), evaporate, rain out into rainOut, write the new field qn
  function moistureStep(S, qv, qn, rainOut, N) {
    var cap = S.cap, E = S.evap, rf = S.rain, aI = S.idx, aW = S.wgt;
    for (var i = 0; i < N; i++) {
      var q4 = i * 4, qq = qv[aI[q4]] * aW[q4] + qv[aI[q4 + 1]] * aW[q4 + 1] + qv[aI[q4 + 2]] * aW[q4 + 2] + qv[aI[q4 + 3]] * aW[q4 + 3];
      var cq = cap[i], sp = 1 - qq / cq;
      if (sp > 0) qq += E[i] * sp;
      var pr2 = qq * rf[i]; if (qq > 0.92 * cq) pr2 += (qq - 0.92 * cq) * 0.6;
      if (pr2 > qq) pr2 = qq;
      rainOut[i] += pr2; qn[i] = qq - pr2;
    }
  }

  // one month's rainfall (unscaled; the global budget is normalised afterwards)
  function monthRain(C, S, wind, T2, wet) {
    var g = C.g, N = g.N, rainOut = new Float32Array(N), qv = new Float32Array(N), qn = new Float32Array(N), steps = C.P.quick ? 18 : 26;
    moistureSetup(C, S, wind, T2, wet, qv);
    for (var st = 0; st < steps; st++) {
      moistureStep(S, qv, qn, rainOut, N);
      var swap = qv; qv = qn; qn = swap;
      if (st % 6 === 5) g.blur(qv, 1);
    }
    return rainOut;
  }

  /* ---------------- tropical cyclones ---------------- */
  // genesis over warm water away from the equator, carried west then poleward by the trades; adds this month's
  // twelfth of the annual track density to cyc. Uses the moisture scratch, which is free again by now.
  function cycloneTracks(C, S, u, T2, cyc) {
    var g = C.g, ocean = C.ocean, N = g.N, Wd = g.W, H = g.H, idx = S.idx, wgt = S.wgt, keep = S.rain, i, x, y;
    var gen = new Float32Array(N), gn = new Float32Array(N);
    for (i = 0; i < N; i++) { var al4 = Math.abs(g.lat[i] / WM.DEG); if (ocean[i] && T2[i] > 26.5 && al4 > 5 && al4 < 30) gen[i] = WM.clamp((T2[i] - 26.5) / 3, 0, 1); }
    // the storm-track stencil and decay are fixed for the month
    for (y = 0; y < H; y++) {
      var sgn = g.rowLat[y] >= 0 ? 1 : -1, rc = Math.max(0.2, g.rowCos[y]), fy3 = WM.clamp(y + sgn * 0.7, 0, H - 1.001), y03 = Math.floor(fy3), ty3 = fy3 - y03, y13 = Math.min(H - 1, y03 + 1);
      for (x = 0; x < Wd; x++) {
        i = y * Wd + x;
        var fx3 = x - (u[i] - 0.15) * 1.6 / rc, x03 = Math.floor(fx3), tx3 = fx3 - x03; x03 = ((x03 % Wd) + Wd) % Wd; var x13 = (x03 + 1) % Wd, o3 = i * 4;
        idx[o3] = y03 * Wd + x03; idx[o3 + 1] = y03 * Wd + x13; idx[o3 + 2] = y13 * Wd + x03; idx[o3 + 3] = y13 * Wd + x13;
        wgt[o3] = (1 - tx3) * (1 - ty3); wgt[o3 + 1] = tx3 * (1 - ty3); wgt[o3 + 2] = (1 - tx3) * ty3; wgt[o3 + 3] = tx3 * ty3;
        keep[i] = ocean[i] ? (T2[i] > 24 ? 0.97 : 0.8) : 0.55; // storms hold together over warm water and die over land
      }
    }
    for (var ct = 0; ct < 10; ct++) {
      for (i = 0; i < N; i++) {
        var o5 = i * 4, smp = gen[idx[o5]] * wgt[o5] + gen[idx[o5 + 1]] * wgt[o5 + 1] + gen[idx[o5 + 2]] * wgt[o5 + 2] + gen[idx[o5 + 3]] * wgt[o5 + 3];
        gn[i] = Math.max(gen[i] * 0.9, smp * keep[i]);
      }
      var swap = gen; gen = gn; gn = swap;
    }
    for (i = 0; i < N; i++) cyc[i] += gen[i] / 12;
  }

  /* ---------------- global budgets ---------------- */
  // scale the raw monthly rain to a plausible global hydrological budget (mm/month); returns the annual total per cell
  function normaliseRain(C, Pm, Tann) {
    var g = C.g, P = C.P, press = C.press, N = g.N, i, m, tot = 0, ta = 0, tmean = 0;
    for (m = 0; m < 12; m++) for (i = 0; i < N; i++) tot += Pm[m][i] * g.area[i];
    for (i = 0; i < N; i++) { ta += g.area[i]; tmean += Tann[i] * g.area[i]; }
    tmean /= ta;
    var oceanFrac = 1 - P.landFrac;
    var targetP = (C.hasAir ? 1000 * Math.sqrt(Math.max(0.02, P.hasOceans ? oceanFrac / 0.71 : 0.05 * P.landWater)) * Math.exp(0.03 * WM.clamp(tmean - 14, -40, 40)) : 0) * WM.clamp(press, 0, 3) / Math.max(0.6, Math.min(press, 1.5)) * (P.precipMul || 1);
    if (press < 0.5) targetP *= press * 2;
    var scale = tot > 0 ? targetP * ta / tot : 0, Pann = new Float32Array(N);
    for (m = 0; m < 12; m++) { var pm = Pm[m]; for (i = 0; i < N; i++) { pm[i] *= scale; Pann[i] += pm[i]; } }
    return Pann;
  }

  // potential and actual evapotranspiration (mm/yr, Thornthwaite-like)
  function evapotranspiration(Tm, Pm, N) {
    var PET = new Float32Array(N), AET = new Float32Array(N);
    for (var m = 0; m < 12; m++) {
      var tmM = Tm[m], pmM = Pm[m];
      for (var i = 0; i < N; i++) { var tC = tmM[i], pe = tC > 0 ? 4.6 * tC + 0.1 * tC * tC : 0; PET[i] += pe; AET[i] += Math.min(pe, pmM[i]); }
    }
    return { pet: PET, aet: AET };
  }

  /* ---------------- driver ---------------- */
  // Reads W.elev (and W.datum); writes distSea, oceanU/V, currents, tempM/tempAnn, windU/V, precipM/precipAnn, cyclone, pet, aet.
  // P.quick runs a shorter spin-up and skips cyclones: enough for the erosion coupling pass.
  Climate.run = function (W, P, onStage) {
    var g = W.grid, N = g.N, h = W.elev, i, m;
    var ocean = new Uint8Array(N);
    for (i = 0; i < N; i++) ocean[i] = h[i] <= 0 && P.hasOceans ? 1 : 0;
    var press = P.pressure, airless = press < 0.05, rotF0 = WM.clamp(Math.pow(24 / P.dayLength, 0.25), 0.6, 1.6);
    var C = { g: g, P: P, h: h, ocean: ocean, press: press, airless: airless, hasAir: !airless && press > 0.05, rotF0: rotF0, cb1: WM.clamp(30 / rotF0, 15, 45), cb2: WM.clamp(60 / Math.sqrt(rotF0), 40, 75) };

    var dSea = W.distSea = distanceToSea(g, ocean);
    var gyres = oceanGyres(C);
    W.oceanU = gyres.u; W.oceanV = gyres.v;

    // temperatures: the model works at sea level; the lapse rate then cools the land by its height
    var Tm = energyBalance(C, dSea, gyres), Tann = new Float32Array(N), datum = W.datum || 0, lapse = airless ? 0 : 0.0065;
    for (m = 0; m < 12; m++) { var Tq = Tm[m]; for (i = 0; i < N; i++) { if (!ocean[i]) Tq[i] -= Math.max(0, h[i] - datum) * lapse; Tann[i] += Tq[i] / 12; } }
    W.currents = currentAnomaly(C, Tann); W.tempM = Tm; W.tempAnn = Tann;
    if (onStage) onStage('winds');

    // winds, rain and storms, month by month
    var Pm = [], U = [], V = [], cyc = new Float32Array(N), S = moistureScratch(N);
    var rains = C.hasAir && (P.hasOceans || P.landWater > 0), storms = rains && !P.quick && P.hasOceans && !P.tidalLock && P.dayLength < 200;
    for (m = 0; m < 12; m++) {
      var wind = monthWinds(C, Tm[m]);
      U.push(wind.u); V.push(wind.v);
      Pm.push(rains ? monthRain(C, S, wind, Tm[m], m > 0 ? Pm[m - 1] : null) : new Float32Array(N));
      if (storms) cycloneTracks(C, S, wind.u, Tm[m], cyc);
    }
    W.precipAnn = normaliseRain(C, Pm, Tann); W.precipM = Pm; W.windU = U; W.windV = V;

    var cmx = 0; for (i = 0; i < N; i++) cmx = Math.max(cmx, cyc[i]);
    for (i = 0; i < N; i++) cyc[i] = cmx > 0 ? WM.clamp(cyc[i] / Math.max(0.25, cmx), 0, 1) : 0;
    W.cyclone = cyc;

    var et = evapotranspiration(Tm, Pm, N);
    W.pet = et.pet; W.aet = et.aet;
  };
})();
