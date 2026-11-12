/* Global climate model, 12 months:
   - insolation from latitude and solar declination, or from the substellar point for tidally locked worlds
   - wind-driven ocean gyres: Sverdrup interior flow from wind-stress curl, with a Stommel western boundary layer
   - energy-balance model on the sphere: absorbed sunlight with snow/ice albedo feedback, linearised outgoing longwave,
     large-scale heat transport (implicit diffusion on a coarse grid), land/sea heat capacity, semi-Lagrangian
     ocean heat advection by the gyres. Spun up for several years; the greenhouse term is calibrated to the SWN temperature class.
   - 3-cell general circulation that follows the thermal equator (ITCZ), plus thermal monsoon pressure
   - semi-Lagrangian moisture advection: wind-dependent evaporation, saturation, orographic lift, convergence,
     storm-track frontal rain
   - tropical cyclone climatology */
'use strict';
WM.Climate = {};

WM.Climate.insolation = function (lat, decl) { // daily mean, as a fraction of the solar constant
  var t = -Math.tan(lat) * Math.tan(decl);
  var h0 = t >= 1 ? 0 : t <= -1 ? Math.PI : Math.acos(t);
  return Math.max(0, (h0 * Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.sin(h0)) / Math.PI);
};

WM.Climate.run = function (W, P, onStage) {
  var g = W.grid, N = g.N, Wd = g.W, H = g.H, i, m, x, y, k, c;
  var h = W.elev, ocean = new Uint8Array(N);
  for (i = 0; i < N; i++) ocean[i] = h[i] <= 0 && P.hasOceans ? 1 : 0;
  var tilt = P.tilt * WM.DEG, press = P.pressure;
  var airless = press < 0.05;
  var datum = W.datum || 0, lapse = airless ? 0 : 0.0065;

  // continentality: distance to ocean (km)
  var oc = []; for (i = 0; i < N; i++) if (ocean[i]) oc.push(i);
  var dSea = oc.length ? WM.dijkstra(g, oc, null, null, 3000).dist : new Float64Array(N).fill(3000);
  W.distSea = dSea;

  // ---------------- wind-driven ocean circulation ----------------
  var rotF0 = WM.clamp(Math.pow(24 / P.dayLength, 0.25), 0.6, 1.6);
  var cb1 = WM.clamp(30 / rotF0, 15, 45), cb2 = WM.clamp(60 / Math.sqrt(rotF0), 40, 75);
  function zonalWind(latd) { // idealised annual-mean surface zonal wind of the 3-cell circulation
    var al = Math.abs(latd);
    if (P.tidalLock || P.dayLength > 400) return 0;
    if (al < cb1) return -0.8 * Math.cos(Math.PI * al / (2 * cb1)) - 0.1;
    if (al < cb2) return 0.95 * Math.sin(Math.PI * (al - cb1) / (cb2 - cb1));
    return -0.45 * Math.sin(Math.PI * (al - cb2) / (90 - cb2));
  }
  var oU = new Float32Array(N), oV = new Float32Array(N); // m/s, v positive northward
  if (P.hasOceans && !P.tidalLock && P.dayLength < 400) {
    var psi = new Float64Array(N), curlRow = new Float64Array(H), Om = 2 * Math.PI / (P.dayLength * 3600);
    for (y = 0; y < H; y++) {
      var latA = g.rowLat[y] / WM.DEG, dlat = 0.5;
      var tA = zonalWind(latA + dlat), tB = zonalWind(latA - dlat);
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
    var sp2 = []; for (i = 0; i < N; i++) if (ocean[i]) sp2.push(Math.sqrt(oU[i] * oU[i] + oV[i] * oV[i]));
    sp2.sort(function (a1, b1) { return a1 - b1; });
    var p95 = sp2.length ? sp2[Math.floor(sp2.length * 0.95)] : 0, sc2 = p95 > 0 ? 0.35 / p95 : 0;
    for (y = 0; y < H; y++) for (x = 0; x < Wd; x++) {
      i = y * Wd + x; if (!ocean[i]) continue;
      oU[i] *= sc2; oV[i] *= sc2;
      if (psi[i] === 0) oU[i] = 0.12 * zonalWind(g.rowLat[y] / WM.DEG); // open circumpolar drift
      var spd = Math.sqrt(oU[i] * oU[i] + oV[i] * oV[i]); if (spd > 1.3) { oU[i] *= 1.3 / spd; oV[i] *= 1.3 / spd; }
    }
  }
  W.oceanU = oU; W.oceanV = oV;

  // ---------------- energy-balance model ----------------
  var S0 = 1361, Bc = 2.09, dt = 0.5; // dt in months, heat capacities in W*month/m^2/K
  var Ccap = new Float32Array(N), albBase = new Float32Array(N);
  var lw = P.landWater !== undefined ? WM.clamp(P.landWater, 0, 1.5) : 1;
  for (i = 0; i < N; i++) {
    if (ocean[i]) { Ccap[i] = airless ? 6 : 40; albBase[i] = 0.29; } // ~25 m mixed layer, cloud-inclusive albedo
    else { Ccap[i] = airless ? 2 : 4 + 3 * Math.exp(-dSea[i] / 400); albBase[i] = 0.35 - 0.05 * lw; }
  }
  var Qm = [];
  for (m = 0; m < 12; m++) {
    var decl = tilt * Math.sin(2 * Math.PI * (m - 2.5) / 12), q = new Float32Array(N), ecc = 1 + P.eccentricity * Math.cos(2 * Math.PI * (m - 0.5) / 12) * 2;
    for (i = 0; i < N; i++) q[i] = S0 * (P.tidalLock ? Math.max(0, g.x[i]) : WM.Climate.insolation(g.lat[i], decl) * ecc);
    Qm.push(q);
  }
  // coarse transport grid (~64 x 32 cells) for large-scale atmospheric and oceanic heat transport
  var cf = Math.max(1, Math.round(Wd / 64)), CW = Math.floor(Wd / cf), CH = Math.floor(H / cf), CN = CW * CH;
  var cOf = new Int32Array(N); for (y = 0; y < H; y++) for (x = 0; x < Wd; x++) cOf[y * Wd + x] = Math.min(CH - 1, Math.floor(y / cf)) * CW + Math.min(CW - 1, Math.floor(x / cf));
  var cA = new Float64Array(CN); for (i = 0; i < N; i++) cA[cOf[i]] += g.area[i];
  // bilinear weights from coarse-block centres to each fine cell, so the transport correction varies smoothly
  // instead of stepping at block edges (a stepped correction let sea ice split into latitude stripes)
  var bx0 = new Int32Array(Wd), bx1 = new Int32Array(Wd), bwx = new Float32Array(Wd), by0 = new Int32Array(H), by1 = new Int32Array(H), bwy = new Float32Array(H);
  for (x = 0; x < Wd; x++) { var fbx = (x + 0.5) / cf - 0.5, bxf = Math.floor(fbx); bwx[x] = fbx - bxf; bx0[x] = ((bxf % CW) + CW) % CW; bx1[x] = (bx0[x] + 1) % CW; }
  for (y = 0; y < H; y++) { var fby = WM.clamp((y + 0.5) / cf - 0.5, 0, CH - 1), byf = Math.min(CH - 2, Math.floor(fby)); if (CH < 2) { by0[y] = by1[y] = 0; bwy[y] = 0; } else { bwy[y] = fby - byf; by0[y] = byf; by1[y] = byf + 1; } }
  function cInterp(arr, x2, y2) { var a0 = by0[y2] * CW, a1 = by1[y2] * CW, wx2 = bwx[x2], wy2 = bwy[y2]; return (arr[a0 + bx0[x2]] * (1 - wx2) + arr[a0 + bx1[x2]] * wx2) * (1 - wy2) + (arr[a1 + bx0[x2]] * (1 - wx2) + arr[a1 + bx1[x2]] * wx2) * wy2; }
  var Ksub = 4; // sub-grid (mesoscale) transport pulling each cell toward the smooth large-scale field
  var Dn = airless ? 0.004 : 0.62 * Math.pow(WM.clamp(press, 0.05, 6), 0.55) * (P.tidalLock ? 1.6 : 1) / Math.sqrt(rotF0);
  var cEW = new Float64Array(CH), cNS = new Float64Array(CH + 1);
  for (y = 0; y < CH; y++) {
    var phi = (0.5 - (y + 0.5) / CH) * Math.PI, cph = Math.max(0.02, Math.cos(phi)), dxr = cph * 2 * Math.PI / CW, dyr = Math.PI / CH;
    cEW[y] = Dn / (dxr * dxr);
    cNS[y] = Dn * Math.cos((0.5 - y / CH) * Math.PI) / (cph * dyr * dyr);
  }
  var T = new Float32Array(N), Tn = new Float32Array(N), src = new Float32Array(N);
  var Tc = new Float64Array(CN), Cc = new Float64Array(CN), Sc = new Float64Array(CN), Hc = new Float64Array(CN), Tc2 = new Float64Array(CN);
  var target = 14 + P.baseTemp;
  for (i = 0; i < N; i++) T[i] = target + 25 * (Math.cos(g.lat[i]) - 0.75);
  function albedo(i2, t2) { return t2 < -2 ? albBase[i2] + (0.62 - albBase[i2]) * Math.min(1, (-2 - t2) / 10) : albBase[i2]; }
  var meanQ = 0, totA = 0;
  for (i = 0; i < N; i++) { var qa = 0; for (m = 0; m < 12; m++) qa += Qm[m][i] / 12; meanQ += qa * (1 - albedo(i, T[i])) * g.area[i]; totA += g.area[i]; }
  var Aeff = meanQ / totA - Bc * target;
  var Tout = []; for (m = 0; m < 12; m++) Tout.push(new Float32Array(N));
  var years = airless ? 3 : (P.quick ? 4 : 6), oceanSL = P.hasOceans && !P.tidalLock && sc2 > 0, upX = null, upY = null;
  if (oceanSL) {
    upX = new Float32Array(N); upY = new Float32Array(N); var secs = dt * 30.4 * 86400;
    for (i = 0; i < N; i++) { var yy = Math.floor(i / Wd); upX[i] = (i % Wd) - oU[i] * secs / (g.dxKm[yy] * 1e3); upY[i] = yy + oV[i] * secs / (g.dyKm * 1e3); }
  }
  var kl = airless ? 0 : 2.5 * Math.min(press, 2);
  for (var yr = 0; yr < years; yr++) {
    var gsum = 0;
    for (m = 0; m < 12; m++) {
      var qm = Qm[m];
      for (var sub = 0; sub < 2; sub++) {
        for (i = 0; i < N; i++) src[i] = qm[i] * (1 - albedo(i, T[i])) - Aeff;
        Tc.fill(0); Cc.fill(0); Sc.fill(0);
        for (i = 0; i < N; i++) { c = cOf[i]; var wa = g.area[i]; Tc[c] += T[i] * wa; Cc[c] += (ocean[i] && T[i] < -1.8 ? 8 : Ccap[i]) * wa; Sc[c] += src[i] * wa; }
        for (c = 0; c < CN; c++) { Tc[c] /= cA[c]; Cc[c] /= cA[c]; Sc[c] /= cA[c]; Tc2[c] = Tc[c]; }
        for (var it = 0; it < 24; it++) for (y = 0; y < CH; y++) for (x = 0; x < CW; x++) { // Gauss-Seidel on the implicit step
          c = y * CW + x;
          var num = Cc[c] * Tc[c] + dt * Sc[c] + dt * cEW[y] * (Tc2[y * CW + (x + 1) % CW] + Tc2[y * CW + (x - 1 + CW) % CW]), den = Cc[c] + dt * (Bc + 2 * cEW[y]);
          if (y > 0) { num += dt * cNS[y] * Tc2[c - CW]; den += dt * cNS[y]; }
          if (y < CH - 1) { num += dt * cNS[y + 1] * Tc2[c + CW]; den += dt * cNS[y + 1]; }
          Tc2[c] = num / den;
        }
        // local implicit radiation + land/sea exchange, then shift each coarse block so its mean matches the implicit transport solution
        for (y = 0; y < H; y++) for (x = 0; x < Wd; x++) {
          i = y * Wd + x;
          var Ci = ocean[i] && T[i] < -1.8 ? 8 : Ccap[i];
          var nb = T[y * Wd + (x + 1) % Wd] + T[y * Wd + (x - 1 + Wd) % Wd] + T[Math.max(0, y - 1) * Wd + x] + T[Math.min(H - 1, y + 1) * Wd + x];
          Tn[i] = (Ci * T[i] + dt * (src[i] + kl * nb)) / (Ci + dt * (Bc + 4 * kl));
        }
        Hc.fill(0); for (i = 0; i < N; i++) Hc[cOf[i]] += Tn[i] * g.area[i];
        for (c = 0; c < CN; c++) Hc[c] = Tc2[c] - Hc[c] / cA[c];
        for (y = 0; y < H; y++) for (x = 0; x < Wd; x++) {
          i = y * Wd + x; Tn[i] += cInterp(Hc, x, y);
          if (Ksub > 0) { var Ci2 = ocean[i] && Tn[i] < -1.8 ? 8 : Ccap[i], ks = dt * Ksub / (Ci2 + dt * Ksub); Tn[i] += (cInterp(Tc2, x, y) - Tn[i]) * ks; }
        }
        if (oceanSL) { // heat carried by the gyres
          for (i = 0; i < N; i++) {
            if (!ocean[i]) { T[i] = Tn[i]; continue; }
            var fyu = WM.clamp(upY[i], 0, H - 1.001), fxu = upX[i], x0 = Math.floor(fxu), y0 = Math.floor(fyu), tx = fxu - x0, ty = fyu - y0;
            x0 = ((x0 % Wd) + Wd) % Wd; var x1 = (x0 + 1) % Wd, y1 = Math.min(H - 1, y0 + 1);
            var i00 = y0 * Wd + x0, i10 = y0 * Wd + x1, i01 = y1 * Wd + x0, i11 = y1 * Wd + x1;
            var w00 = ocean[i00] * (1 - tx) * (1 - ty), w10 = ocean[i10] * tx * (1 - ty), w01 = ocean[i01] * (1 - tx) * ty, w11 = ocean[i11] * tx * ty, ws = w00 + w10 + w01 + w11;
            T[i] = ws > 0.05 ? (Tn[i00] * w00 + Tn[i10] * w10 + Tn[i01] * w01 + Tn[i11] * w11) / ws : Tn[i];
          }
        } else { var tmp = T; T = Tn; Tn = tmp; }
        if (yr === years - 1) { var to = Tout[m]; for (i = 0; i < N; i++) to[i] += T[i] * 0.5; }
      }
      for (i = 0; i < N; i++) gsum += T[i] * g.area[i];
    }
    // the greenhouse offset is recalibrated during spin-up so the SWN temperature class holds; spatial patterns stay emergent
    if (yr < years - 2) Aeff += Bc * (gsum / (12 * totA) - target) * 0.9;
  }
  var Tm = Tout, Tann = new Float32Array(N);
  for (m = 0; m < 12; m++) { var Tq = Tm[m]; for (i = 0; i < N; i++) { if (!ocean[i]) Tq[i] -= Math.max(0, h[i] - datum) * lapse; Tann[i] += Tq[i] / 12; } }
  var curr = new Float32Array(N); // SST anomaly against the zonal ocean mean: the fingerprint of warm and cold currents
  for (y = 0; y < H; y++) {
    var zs = 0, zn = 0; for (x = 0; x < Wd; x++) { i = y * Wd + x; if (ocean[i]) { zs += Tann[i]; zn++; } }
    if (!zn) continue; zs /= zn;
    for (x = 0; x < Wd; x++) { i = y * Wd + x; if (ocean[i]) curr[i] = Tann[i] - zs; }
  }
  W.currents = curr; W.tempM = Tm; W.tempAnn = Tann;
  if (onStage) onStage('winds');

  // ---------------- winds & moisture ----------------
  var Pm = [], U = [], V = [], Pann = new Float32Array(N), cyc = new Float32Array(N);
  var b1 = cb1, b2 = cb2;
  if (P.dayLength > 400 || P.tidalLock) { b1 = 70; b2 = 85; }
  var hasAir = !airless && press > 0.05;
  var sat = function (t) { return Math.exp(0.0687 * WM.clamp(t, -60, 60)); }; // relative Clausius-Clapeyron
  for (m = 0; m < 12; m++) {
    var u = new Float32Array(N), v = new Float32Array(N), T2 = Tm[m];
    var zm = new Float32Array(H);
    for (y = 0; y < H; y++) { var s = 0; for (x = 0; x < Wd; x++) s += T2[y * Wd + x]; zm[y] = s / Wd; }
    // thermal equator: the ITCZ follows the warmest zonal band (smoothed), so monsoons emerge from land heating
    var best = -1e9, itcz = 0;
    for (y = 0; y < H; y++) { var la2 = g.rowLat[y] / WM.DEG; if (Math.abs(la2) > 28) continue; var sm = 0, nn2 = 0; for (k = -3; k <= 3; k++) { var yk = WM.clamp(y + k, 0, H - 1); sm += zm[yk]; nn2++; } if (sm / nn2 > best) { best = sm / nn2; itcz = la2; } }
    itcz = WM.clamp(itcz * 0.8, -22, 22);
    var pr = new Float32Array(N);
    for (i = 0; i < N; i++) pr[i] = -(T2[i] - zm[Math.floor(i / Wd)]);
    g.blur(pr, 6);
    for (y = 0; y < H; y++) {
      var latd = g.rowLat[y] / WM.DEG, lp = latd - (P.tidalLock ? 0 : itcz), al = Math.abs(lp), sg = lp >= 0 ? 1 : -1, uu, vv;
      if (P.tidalLock) { uu = 0; vv = 0; }
      else if (al < b1) { uu = -0.8 * Math.cos(Math.PI * al / (2 * b1)) - 0.1; vv = -sg * 0.5 * Math.sin(Math.PI * al / b1); }
      else if (al < b2) { var t3 = (al - b1) / (b2 - b1); uu = 0.95 * Math.sin(Math.PI * t3); vv = sg * 0.3 * Math.sin(Math.PI * t3); }
      else { var t4 = (al - b2) / (90 - b2); uu = -0.45 * Math.sin(Math.PI * t4); vv = -sg * 0.2 * Math.sin(Math.PI * t4); }
      for (x = 0; x < Wd; x++) { i = y * Wd + x; u[i] = uu; v[i] = vv; }
    }
    var pgk = P.tidalLock ? 0.12 : 0.05; // thermal pressure-gradient flow: monsoons, sea breezes, substellar convergence
    for (y = 0; y < H; y++) for (x = 0; x < Wd; x++) {
      i = y * Wd + x;
      var gx = (pr[y * Wd + (x + 1) % Wd] - pr[y * Wd + (x - 1 + Wd) % Wd]) / (2 * g.dxKm[y]) * 100, gy = (pr[Math.max(0, y - 1) * Wd + x] - pr[Math.min(H - 1, y + 1) * Wd + x]) / (2 * g.dyKm) * 100;
      u[i] -= pgk * gx * 10; v[i] -= pgk * gy * 10;
      var spw = Math.sqrt(u[i] * u[i] + v[i] * v[i]); if (spw > 1.4) { u[i] *= 1.4 / spw; v[i] *= 1.4 / spw; }
    }
    U.push(u); V.push(v);
    var P2 = new Float32Array(N);
    if (hasAir && (P.hasOceans || P.landWater > 0)) {
      var qv = new Float32Array(N), qn = new Float32Array(N), steps = P.quick ? 18 : 26, wet = m > 0 ? Pm[m - 1] : null;
      var div = new Float32Array(N);
      for (y = 1; y < H - 1; y++) for (x = 0; x < Wd; x++) {
        i = y * Wd + x;
        div[i] = (u[y * Wd + (x + 1) % Wd] - u[y * Wd + (x - 1 + Wd) % Wd]) / (2 * g.dxKm[y]) * 300 + (v[(y - 1) * Wd + x] - v[(y + 1) * Wd + x]) / (2 * g.dyKm) * 300;
      }
      g.blur(div, 2);
      var lift = new Float32Array(N);
      for (y = 0; y < H; y++) for (x = 0; x < Wd; x++) {
        i = y * Wd + x; if (ocean[i]) continue;
        var dhx = (Math.max(0, h[y * Wd + (x + 1) % Wd]) - Math.max(0, h[y * Wd + (x - 1 + Wd) % Wd])) / (2 * g.dxKm[y]);
        var dhy = (Math.max(0, h[Math.max(0, y - 1) * Wd + x]) - Math.max(0, h[Math.min(H - 1, y + 1) * Wd + x])) / (2 * g.dyKm);
        lift[i] = Math.max(0, u[i] * dhx + v[i] * dhy) * 0.035;
      }
      // baroclinicity: frontal storms where the meridional temperature gradient is steep
      var baro = new Float32Array(H);
      for (y = 1; y < H - 1; y++) { var al3 = Math.abs(g.rowLat[y] / WM.DEG); baro[y] = al3 > 25 && al3 < 75 ? WM.clamp(Math.abs(zm[y - 1] - zm[y + 1]) / (2 * g.dyKm / 111) * 0.05, 0, 0.12) : 0; }
      for (i = 0; i < N; i++) qv[i] = ocean[i] ? sat(T2[i]) * 0.8 : sat(T2[i]) * 0.3;
      var stepDeg = 1.3 * Wd / 384; // the same distance per step at every resolution, so rain reaches equally far inland
      for (var st = 0; st < steps; st++) {
        for (y = 0; y < H; y++) {
          var cl = Math.max(0.15, g.rowCos[y]);
          for (x = 0; x < Wd; x++) {
            i = y * Wd + x;
            var sx = x - u[i] * stepDeg / cl, sy = y + v[i] * stepDeg; if (sy < 0) sy = 0; else if (sy > H - 1.001) sy = H - 1.001;
            var ix = Math.floor(sx), iy = sy | 0, fx2 = sx - ix, fy2 = sy - iy; ix = ((ix % Wd) + Wd) % Wd; var ix1 = ix + 1 === Wd ? 0 : ix + 1, r0 = iy * Wd, r1 = Math.min(H - 1, iy + 1) * Wd;
            qn[i] = (qv[r0 + ix] * (1 - fx2) + qv[r0 + ix1] * fx2) * (1 - fy2) + (qv[r1 + ix] * (1 - fx2) + qv[r1 + ix1] * fx2) * fy2;
          }
        }
        for (y = 0; y < H; y++) for (x = 0; x < Wd; x++) {
          i = y * Wd + x;
          var cap = sat(T2[i]), qq = qn[i], wnd = 0.55 + 0.6 * Math.sqrt(u[i] * u[i] + v[i] * v[i]);
          if (ocean[i]) qq += 0.08 * wnd * cap * Math.max(0, 1 - qq / cap) * (T2[i] > -2 ? 1 : 0.15);
          else { var soil = wet ? WM.clamp(wet[i] / 80, 0, 1) : 0.4; qq += 0.11 * wnd * cap * Math.max(0, 1 - qq / cap) * soil * (T2[i] > 0 ? 1 : 0.2) * P.landWater; }
          var pr2 = 0;
          if (qq > 0.92 * cap) pr2 += (qq - 0.92 * cap) * 0.6;
          pr2 += qq * Math.min(0.6, lift[i]);
          pr2 += qq * WM.clamp(-div[i] * 0.6, 0, 0.25);
          pr2 += qq * baro[y] * (ocean[i] ? 0.6 : 1);
          pr2 += qq * (ocean[i] ? 0.01 : 0.04);
          if (pr2 > qq) pr2 = qq;
          qq -= pr2; P2[i] += pr2; qv[i] = qq;
        }
        if (st % 6 === 5) g.blur(qv, 1);
      }
      // tropical cyclones: genesis over warm water away from the equator, carried west then poleward by the trades
      if (!P.quick && P.hasOceans && !P.tidalLock && P.dayLength < 200) {
        var gen = new Float32Array(N);
        for (i = 0; i < N; i++) { var al4 = Math.abs(g.lat[i] / WM.DEG); if (ocean[i] && T2[i] > 26.5 && al4 > 5 && al4 < 30) gen[i] = WM.clamp((T2[i] - 26.5) / 3, 0, 1); }
        for (var ct = 0; ct < 10; ct++) {
          var gn = new Float32Array(N);
          for (y = 0; y < H; y++) for (x = 0; x < Wd; x++) {
            i = y * Wd + x; var sgn = g.rowLat[y] >= 0 ? 1 : -1;
            var smp = g.sample(gen, x - (u[i] - 0.15) * 1.6 / Math.max(0.2, g.rowCos[y]), y + sgn * 0.7);
            gn[i] = Math.max(gen[i] * 0.9, smp * (ocean[i] ? (T2[i] > 24 ? 0.97 : 0.8) : 0.55));
          }
          gen = gn;
        }
        for (i = 0; i < N; i++) cyc[i] += gen[i] / 12;
      }
    }
    Pm.push(P2);
  }
  // normalise to a plausible global hydrological budget (mm/month)
  var tot = 0, ta = 0, tmean = 0;
  for (m = 0; m < 12; m++) for (i = 0; i < N; i++) tot += Pm[m][i] * g.area[i];
  for (i = 0; i < N; i++) { ta += g.area[i]; tmean += Tann[i] * g.area[i]; }
  tmean /= ta;
  var oceanFrac = 1 - P.landFrac;
  var targetP = (hasAir ? 1000 * Math.sqrt(Math.max(0.02, P.hasOceans ? oceanFrac / 0.71 : 0.05 * P.landWater)) * Math.exp(0.03 * WM.clamp(tmean - 14, -40, 40)) : 0) * WM.clamp(press, 0, 3) / Math.max(0.6, Math.min(press, 1.5)) * (P.precipMul || 1);
  if (press < 0.5) targetP *= press * 2;
  var scale = tot > 0 ? targetP * ta / tot : 0;
  for (m = 0; m < 12; m++) for (i = 0; i < N; i++) { Pm[m][i] *= scale; Pann[i] += Pm[m][i]; }
  W.precipM = Pm; W.precipAnn = Pann; W.windU = U; W.windV = V;
  var cmx = 0; for (i = 0; i < N; i++) cmx = Math.max(cmx, cyc[i]);
  for (i = 0; i < N; i++) cyc[i] = cmx > 0 ? WM.clamp(cyc[i] / Math.max(0.25, cmx), 0, 1) : 0;
  W.cyclone = cyc;

  // potential & actual evapotranspiration (mm/yr, Thornthwaite-like) and moisture
  var PET = new Float32Array(N), AET = new Float32Array(N);
  for (i = 0; i < N; i++) for (m = 0; m < 12; m++) {
    var pe2 = Tm[m][i] > 0 ? 4.6 * Tm[m][i] + 0.1 * Tm[m][i] * Tm[m][i] : 0;
    PET[i] += pe2; AET[i] += Math.min(pe2, Pm[m][i]);
  }
  W.pet = PET; W.aet = AET;
};
