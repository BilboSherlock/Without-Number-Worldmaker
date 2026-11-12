/* Landscape evolution: priority-flood depression routing, implicit stream-power
   fluvial incision (Braun & Willett 2013), sediment transport & marine deposition,
   thermal (talus) relaxation, glacial scouring at high latitude/altitude. */
'use strict';
WM.Erosion = {};

// Priority-flood (Barnes 2014) with epsilon: returns filled surface; ocean cells are outlets
WM.Erosion.fill = function (g, h, eps) {
  var N = g.N, f = new Float32Array(N), closed = new Uint8Array(N), hp = new WM.Heap(N);
  eps = eps === undefined ? 0.01 : eps;
  for (var i = 0; i < N; i++) {
    f[i] = h[i];
    if (h[i] <= 0) { closed[i] = 1; hp.push(h[i], i); }
  }
  if (hp.n === 0) { // no ocean: seed with global minimum
    var mi = 0; for (i = 1; i < N; i++) if (h[i] < h[mi]) mi = i;
    closed[mi] = 1; hp.push(h[mi], mi);
  }
  while (hp.n > 0) {
    var c = hp.pop();
    for (var k = 0; k < 8; k++) {
      var j = g.nbr[c * 8 + k]; if (j < 0 || closed[j]) continue;
      closed[j] = 1;
      if (f[j] <= f[c]) f[j] = f[c] + eps;
      hp.push(f[j], j);
    }
  }
  return f;
};

// steepest-descent receivers on surface s; ocean cells drain to self
WM.Erosion.receivers = function (g, s, oceanSelf) {
  var N = g.N, rec = new Int32Array(N), rd = new Float32Array(N);
  for (var i = 0; i < N; i++) {
    rec[i] = i; rd[i] = 1;
    if (oceanSelf && s[i] <= 0) continue;
    var best = 0;
    for (var k = 0; k < 8; k++) {
      var j = g.nbr[i * 8 + k]; if (j < 0) continue;
      var sl = (s[i] - s[j]) / g.nd[i * 8 + k];
      if (sl > best) { best = sl; rec[i] = j; rd[i] = g.nd[i * 8 + k]; }
    }
  }
  return { rec: rec, rd: rd };
};

// order cells from high to low (on filled surface) for accumulation
WM.Erosion.order = function (s) {
  var N = s.length, o = new Array(N);
  for (var i = 0; i < N; i++) o[i] = i;
  o.sort(function (a, b) { return s[b] - s[a]; });
  return o;
};

WM.Erosion.run = function (W, P, onIter) {
  var g = W.grid, N = g.N, h = W.elev, i, k, it;
  var iters = P.erosionIters, K = 0.035 * P.erosionStrength;
  var rain = W.precipAnn; // may be null on first pass
  var sedTotal = 0;
  W.sediment = W.sediment || new Float32Array(N);
  for (it = 0; it < iters; it++) {
    var f = WM.Erosion.fill(g, h, 0.5);
    var r = WM.Erosion.receivers(g, f, true), rec = r.rec, rd = r.rd;
    var ord = WM.Erosion.order(f);
    var A = new Float32Array(N);
    for (i = 0; i < N; i++) A[i] = g.area[i] * (rain ? WM.clamp(rain[i] / 800, 0.05, 4) : 1);
    for (var q = 0; q < N; q++) { i = ord[q]; if (rec[i] !== i) A[rec[i]] += A[i]; }
    // implicit incision, low to high
    var flux = new Float32Array(N);
    for (q = N - 1; q >= 0; q--) {
      i = ord[q]; var rc = rec[i];
      if (rc === i || h[i] <= 0) continue;
      var F = K * Math.sqrt(A[i]) / rd[i];
      var nh = (h[i] + F * h[rc]) / (1 + F);
      if (h[rc] <= 0) nh = Math.max(nh, 2); // coastal cells stay land
      if (nh < h[i]) { flux[i] += (h[i] - nh) * g.area[i]; h[i] = nh; }
    }
    // route sediment downstream; deposit in lowlands, basins, and the sea
    for (q = 0; q < N; q++) {
      i = ord[q]; var rc2 = rec[i], fl = flux[i];
      if (fl <= 0) continue;
      if (h[i] <= 0) { // marine: deposit, spreading onto shelf neighbours
        var room = Math.max(0, -20 - h[i]) * g.area[i];
        var dep = Math.min(room, fl * 0.6);
        h[i] += dep / g.area[i]; W.sediment[i] += dep / g.area[i]; fl -= dep;
        for (k = 0; k < 8 && fl > 0; k++) {
          var j = g.nbr[i * 8 + k]; if (j < 0 || h[j] > -20) continue;
          var d2 = Math.min(fl * 0.15, Math.max(0, -20 - h[j]) * g.area[j]);
          h[j] += d2 / g.area[j]; W.sediment[j] += d2 / g.area[j]; fl -= d2;
        }
        sedTotal += fl; continue;
      }
      // terrestrial deposition where flow gets flat (alluvial plains, depressions)
      var slope = rc2 === i ? 0 : (h[i] - h[rc2]) / rd[i];
      if (rc2 === i || slope < 0.15) {
        var dep2 = fl * (rc2 === i ? 0.9 : 0.12);
        h[i] += dep2 / g.area[i]; W.sediment[i] += dep2 / g.area[i]; fl -= dep2;
      }
      if (rc2 !== i) flux[rc2] += fl;
    }
    WM.Erosion.thermal(g, h, P.talus || 9, 2);
    if (P.glacial && W.tempAnn) WM.Erosion.glacial(W);
    if (onIter) onIter(it, iters);
  }
  W.drainA = null;
};

// talus relaxation: slopes steeper than tan(angle)*dist shed material downhill
WM.Erosion.thermal = function (g, h, maxSlopeMperKm, passes) {
  var N = g.N;
  for (var p = 0; p < passes; p++) {
    for (var i = 0; i < N; i++) {
      for (var k = 0; k < 4; k++) {
        var j = g.nbr[i * 8 + k]; if (j < 0) continue;
        var lim = maxSlopeMperKm * g.nd[i * 8 + k], d = h[i] - h[j];
        if (d > lim) { var mv = (d - lim) * 0.25; h[i] -= mv; h[j] += mv * g.area[i] / g.area[j]; }
      }
    }
  }
};

// glaciers widen and deepen valleys where mean annual temperature is well below freezing
WM.Erosion.glacial = function (W) {
  var g = W.grid, h = W.elev, T = W.tempAnn;
  for (var i = 0; i < g.N; i++) if (h[i] > 0 && T[i] < -6) h[i] *= 0.985;
};
