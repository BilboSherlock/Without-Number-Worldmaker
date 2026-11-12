/* Plate tectonics: plate growth, crust, Euler-pole motion, boundary classification,
   orogeny / subduction / rifting / hotspot profiles, ocean-floor age, sea level. */
'use strict';
WM.Tectonics = {};
WM.BOUNDARY = ['None', 'Continental collision', 'Oceanic trench', 'Continental arc', 'Island arc', 'Mid-ocean ridge', 'Continental rift', 'Transform fault'];

WM.Tectonics.run = function (W, P, rng, noise) {
  var g = W.grid, N = g.N, i, j, k;
  var nP = P.plates;
  var geoAmp = P.freakGeology ? 1.6 : 1.0;

  /* ---- 1. grow plates from seeds with noisy anisotropic Dijkstra ---- */
  var seeds = [], rate = [];
  for (k = 0; k < nP; k++) {
    seeds.push(g.cellOfVec(rng.unitVec()));
    rate.push(0.35 + Math.pow(rng(), 1.6) * 1.4); // a few very large plates, many small
  }
  var pn = new Float32Array(N);
  for (i = 0; i < N; i++) pn[i] = noise.warped(g.x[i] * 3.0 + 11, g.y[i] * 3.0, g.z[i] * 3.0, 5, 1.2);
  var plate = new Int16Array(N).fill(-1), h = new WM.Heap(N * 2);
  for (k = 0; k < nP; k++) h.push(0, seeds[k] * 64 + k); // encode plate id in low bits
  while (h.n > 0) {
    var code = h.pop(), cost = h.topKey, c = Math.floor(code / 64), p = code % 64;
    if (plate[c] >= 0) continue;
    plate[c] = p;
    for (k = 0; k < 8; k++) {
      j = g.nbr[c * 8 + k]; if (j < 0 || plate[j] >= 0) continue;
      h.push(cost + g.nd[c * 8 + k] * (0.15 + 2.2 * Math.pow(WM.clamp(pn[j] * 0.5 + 0.5, 0, 1), 2)) / rate[p], j * 64 + p);
    }
  }

  /* ---- 2. plate kinematics (Euler poles) ---- */
  var plates = [];
  for (k = 0; k < nP; k++) {
    var ax = rng.unitVec(), om = rng.range(0.3, 1.0) * (P.plateSpeed || 1);
    plates.push({ id: k, axis: ax, omega: om, density: rng(), area: 0, cont: 0, name: '' });
  }
  var vx = new Float32Array(N), vy = new Float32Array(N), vz = new Float32Array(N);
  for (i = 0; i < N; i++) {
    var pl = plates[plate[i]], a = pl.axis, px = g.x[i], py = g.y[i], pz = g.z[i];
    vx[i] = pl.omega * (a[1] * pz - a[2] * py);
    vy[i] = pl.omega * (a[2] * px - a[0] * pz);
    vz[i] = pl.omega * (a[0] * py - a[1] * px);
  }

  /* ---- 3. crust: continental vs oceanic ---- */
  var bias = plates.map(function () { var r = rng(); return r < 0.35 ? -0.45 : (r < 0.7 ? 0.0 : 0.35) + rng.range(-0.1, 0.1); });
  var cf = new Float32Array(N);
  for (i = 0; i < N; i++) {
    cf[i] = noise.warped(g.x[i] * 1.6, g.y[i] * 1.6, g.z[i] * 1.6, 6, 0.8) + bias[plate[i]] * 0.6;
  }
  var landTarget = WM.clamp(P.landFrac + 0.07, 0.02, 0.99);
  var thr = g.percentile(cf, 1 - landTarget);
  var crust = new Uint8Array(N);
  for (i = 0; i < N; i++) { crust[i] = cf[i] > thr ? 1 : 0; plates[plate[i]].area += g.area[i]; if (crust[i]) plates[plate[i]].cont += g.area[i]; }
  plates.forEach(function (pl) { pl.contFrac = pl.area > 0 ? pl.cont / pl.area : 0; pl.oceanic = pl.contFrac < 0.4; if (pl.oceanic) pl.density = 0.5 + pl.density * 0.5; else pl.density *= 0.5; });

  /* ---- 4. boundaries ---- */
  var bType = new Uint8Array(N), bMag = new Float32Array(N), isB = [];
  var vScale = 0;
  for (k = 0; k < nP; k++) vScale = Math.max(vScale, plates[k].omega);
  for (i = 0; i < N; i++) {
    var conv = 0, shear = 0, cnt = 0, other = -1, otherCrust = 0;
    for (k = 0; k < 4; k++) {
      j = g.nbr[i * 8 + k]; if (j < 0 || plate[j] === plate[i]) continue;
      var nx = g.x[j] - g.x[i], ny = g.y[j] - g.y[i], nz = g.z[j] - g.z[i];
      var nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      var rx = vx[i] - vx[j], ry = vy[i] - vy[j], rz = vz[i] - vz[j];
      var cv = rx * nx + ry * ny + rz * nz;
      conv += cv; shear += Math.sqrt(Math.max(0, rx * rx + ry * ry + rz * rz - cv * cv)); cnt++;
      other = j; otherCrust += crust[j];
    }
    if (!cnt) continue;
    conv /= cnt; shear /= cnt; var oc = otherCrust / cnt >= 0.5 ? 1 : 0;
    var m = Math.abs(conv) / vScale, t;
    if (conv > 0.12 * vScale) {
      if (crust[i] && oc) t = 1;
      else if (!crust[i] && oc) t = 2;
      else if (crust[i] && !oc) t = 3;
      else t = plates[plate[i]].density > plates[plate[other]].density ? 2 : 4;
    } else if (conv < -0.12 * vScale) {
      t = crust[i] ? 6 : 5;
    } else { t = 7; m = shear / vScale; }
    var along = noise.fbm(g.x[i] * 4 + 50, g.y[i] * 4, g.z[i] * 4, 3) * 0.5 + 0.5;
    bType[i] = t; bMag[i] = WM.clamp(0.35 + m, 0.35, 1.6) * (0.25 + 1.3 * along); isB.push(i);
  }

  /* ---- 5. distance fields ---- */
  var samePlate = function (a, b) { return plate[a] === plate[b]; };
  // propagate boundary influence within each plate only
  var bd = (function () {
    var dist = new Float64Array(N).fill(Infinity), src = new Int32Array(N).fill(-1), hp = new WM.Heap(N);
    isB.forEach(function (c) { dist[c] = 0; src[c] = c; hp.push(0, c); });
    while (hp.n > 0) {
      var c = hp.pop(), d = hp.topKey; if (d > dist[c] || d > 1500) continue;
      for (var kk = 0; kk < 8; kk++) {
        var jj = g.nbr[c * 8 + kk]; if (jj < 0 || !samePlate(c, jj)) continue;
        var nd = d + g.nd[c * 8 + kk]; if (nd < dist[jj]) { dist[jj] = nd; src[jj] = src[c]; hp.push(nd, jj); }
      }
    }
    return { dist: dist, src: src };
  })();
  var ridges = isB.filter(function (c) { return bType[c] === 5; });
  var dRidge = ridges.length ? WM.dijkstra(g, ridges, function (c) { return !crust[c]; }).dist : new Float32Array(N).fill(3000);
  var dOcean = WM.dijkstra(g, (function () { var a = []; for (var q = 0; q < N; q++) if (!crust[q]) a.push(q); return a; })(), null, null, 900).dist;
  var dCont = WM.dijkstra(g, (function () { var a = []; for (var q = 0; q < N; q++) if (crust[q]) a.push(q); return a; })(), null, null, 900).dist;

  /* ---- 6. elevation (km) ---- */
  var elev = new Float32Array(N), volc = new Float32Array(N), orog = new Float32Array(N), age = new Float32Array(N);
  for (i = 0; i < N; i++) {
    var X = g.x[i], Y = g.y[i], Z = g.z[i];
    var detail = noise.fbm(X * 6, Y * 6, Z * 6, 5);
    var rid = noise.ridged(X * 4.5 + 3, Y * 4.5, Z * 4.5, 5);
    var e;
    if (crust[i]) {
      var shelf = WM.smooth(0, 350, isFinite(dOcean[i]) ? dOcean[i] : 900);
      var craton = noise.fbm(X * 1.3 + 40, Y * 1.3, Z * 1.3, 3);
      age[i] = WM.clamp(1.8 + craton * 1.6, 0.3, 3.8); // Gyr
      e = WM.lerp(-0.12, 0.25 + 0.35 * (noise.fbm(X * 2.5, Y * 2.5, Z * 2.5, 4) * 0.5 + 0.5), shelf) + detail * 0.25;
      // ancient worn orogenies in old interiors
      var anc = noise.ridged(X * 3 + 9, Y * 3, Z * 3, 4);
      e += Math.pow(anc, 3) * 1.1 * shelf * WM.smooth(1.5, 3, age[i]) * geoAmp;
      orog[i] += Math.pow(anc, 3) * 0.3 * shelf;
    } else {
      var dr = isFinite(dRidge[i]) ? dRidge[i] : 3000;
      age[i] = dr / 2500 * 0.18; // Gyr, ~spreading model
      e = -(2.6 + 2.6 * Math.sqrt(WM.clamp(dr / 3000, 0, 1))) + detail * 0.25;
      var slope = WM.smooth(0, 260, isFinite(dCont[i]) ? dCont[i] : 900);
      e = WM.lerp(-0.25, e, slope);
    }
    // boundary profiles
    var s = bd.src[i];
    if (s >= 0) {
      var d = bd.dist[i], t2 = bType[s], m2 = bMag[s] * geoAmp, add = 0;
      switch (t2) {
        case 1: add = m2 * 4.6 * WM.gauss(d, 380) * (0.45 + 0.85 * rid); orog[i] += WM.gauss(d, 380); break;
        case 2: add = -m2 * 3.6 * WM.gauss(d, 90); break;
        case 3: add = m2 * 3.6 * WM.gauss(d - 170, 140) * (0.5 + 0.8 * rid); volc[i] += WM.gauss(d - 150, 90); orog[i] += WM.gauss(d - 170, 160); break;
        case 4: add = m2 * 4.2 * WM.gauss(d - 110, 75) * (0.3 + 1.0 * rid); volc[i] += WM.gauss(d - 110, 70); break;
        case 5: add = 0.6 * WM.gauss(d, 120) - 0.5 * WM.gauss(d, 30); volc[i] += 0.3 * WM.gauss(d, 60); break;
        case 6: add = -0.55 * m2 * WM.gauss(d, 60) + 0.7 * m2 * WM.gauss(d - 130, 70); volc[i] += 0.5 * WM.gauss(d, 100); break;
        case 7: add = 0.35 * (rid - 0.5) * WM.gauss(d, 90); break;
      }
      e += add;
    }
    elev[i] = e;
  }

  /* ---- 7. hotspots with trails ---- */
  var hotspots = [], nh = rng.int(2, 5) + (P.freakGeology ? 3 : 0) + (P.volcanic ? 5 : 0);
  for (var hs = 0; hs < nh; hs++) {
    var v = rng.unitVec(), c0 = g.cellOfVec(v), pv = [vx[c0], vy[c0], vz[c0]];
    var pl2 = Math.sqrt(pv[0] * pv[0] + pv[1] * pv[1] + pv[2] * pv[2]) || 1;
    hotspots.push({ cell: c0 });
    var pos = v.slice(), height = rng.range(3.5, 6.5), rad = rng.range(70, 140);
    for (var step = 0; step < 9; step++) {
      var cc = g.cellOfVec(pos);
      var ry = Math.ceil(rad / g.dyKm) + 1, cy = Math.floor(cc / g.W), cx = cc % g.W;
      for (var yy = cy - ry; yy <= cy + ry; yy++) {
        if (yy < 0 || yy >= g.H) continue;
        var rxn = Math.min(g.W / 2, Math.ceil(rad / g.dxKm[yy]) + 1);
        for (var xx = cx - rxn; xx <= cx + rxn; xx++) {
          var q = g.idx(xx, yy);
          var dd = Math.acos(WM.clamp(g.x[q] * pos[0] + g.y[q] * pos[1] + g.z[q] * pos[2], -1, 1)) * g.R;
          var bump = height * WM.gauss(dd, rad);
          if (bump > 0.02) { elev[q] = Math.max(elev[q], elev[q] * 0.3 + bump + (crust[q] ? 0.3 : -3.0) * 0.5); volc[q] += WM.gauss(dd, rad) * (1 - step / 9); }
        }
      }
      height *= 0.8;
      for (var dim = 0; dim < 3; dim++) pos[dim] -= pv[dim] / pl2 * 0.035;
      var pn2 = Math.sqrt(pos[0] * pos[0] + pos[1] * pos[1] + pos[2] * pos[2]); pos = pos.map(function (u) { return u / pn2; });
    }
  }

  /* ---- 8. sea level: area-weighted to hit target land fraction ---- */
  var sea = P.landFrac >= 0.999 ? -1e9 : g.percentile(elev, 1 - P.landFrac);
  for (i = 0; i < N; i++) elev[i] = (elev[i] - sea) * 1000; // metres

  // plate names by direction (filled later by naming)
  W.plate = plate; W.plates = plates; W.crust = crust; W.bType = bType; W.bMag = bMag;
  W.bDist = bd.dist; W.bSrc = bd.src; W.elev = elev; W.volc = volc; W.orog = orog; W.crustAge = age;
  W.hotspots = hotspots; W.plateVel = [vx, vy, vz];
};

/* craters for airless / thin-atmosphere worlds */
WM.Tectonics.craters = function (W, rng, count) {
  var g = W.grid;
  for (var n = 0; n < count; n++) {
    var v = rng.unitVec(), rad = 30 * Math.pow(1 - rng(), -0.9); rad = Math.min(rad, 900);
    var depth = Math.min(4500, rad * 25), cc = g.cellOfVec(v), cy = Math.floor(cc / g.W), cx = cc % g.W;
    var ry = Math.ceil(rad * 1.6 / g.dyKm) + 1;
    for (var yy = cy - ry; yy <= cy + ry; yy++) {
      if (yy < 0 || yy >= g.H) continue;
      var rxn = Math.min(g.W / 2, Math.ceil(rad * 1.6 / g.dxKm[yy]) + 1);
      for (var xx = cx - rxn; xx <= cx + rxn; xx++) {
        var q = g.idx(xx, yy);
        var d = Math.acos(WM.clamp(g.x[q] * v[0] + g.y[q] * v[1] + g.z[q] * v[2], -1, 1)) * g.R / rad;
        if (d > 1.6) continue;
        var prof = d < 1 ? (d * d - 1) : 0.25 * WM.gauss(d - 1, 0.25);
        W.elev[q] += prof * depth * (d < 1 ? 1 : 0.5);
      }
    }
  }
};
