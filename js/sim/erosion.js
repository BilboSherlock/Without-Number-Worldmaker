/* Landscape evolution: priority-flood depression routing, implicit stream-power
   fluvial incision (Braun & Willett 2013), sediment transport & marine deposition,
   thermal (talus) relaxation, glacial scouring at high latitude/altitude. */
'use strict';
WM.Erosion = {};

// Priority-flood (Barnes 2014) with epsilon: returns filled surface; ocean cells are outlets
// ordOut (optional Int32Array(N)) receives the cells in the order they were settled, which is low to high on the
// filled surface: a ready-made drainage order, so callers need not sort
// scratch (optional) is { f: Float32Array(N), closed: Uint8Array(N), hp: WM.Heap }, reused between calls by loops that
// fill every iteration; the returned surface is then scratch.f, overwritten by the next call that is given the same scratch
WM.Erosion.fill = function (g, h, eps, ordOut, scratch) {
  var N = g.N, no = 0, f, closed, hp;
  if (scratch) { f = scratch.f; closed = scratch.closed.fill(0); hp = scratch.hp; hp.n = 0; }
  else { f = new Float32Array(N); closed = new Uint8Array(N); hp = new WM.Heap(N); }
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
    if (ordOut) ordOut[no++] = c;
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
// out (optional) is { rec: Int32Array(N), rd: Float32Array(N) } to fill in place and return
WM.Erosion.receivers = function (g, s, oceanSelf, out) {
  var N = g.N, rec = out ? out.rec : new Int32Array(N), rd = out ? out.rd : new Float32Array(N);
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

WM.Erosion.run = function (W, P, onIter) {
  var g = W.grid, N = g.N, h = W.elev, i, k, it;
  var iters = P.erosionIters, K = 0.035 * P.erosionStrength * (P.tx && P.tx.erodeMul || 1), hard = W.hard; // hard: rock resistance 0..1 from tectonics
  var rain = W.precipAnn; // may be null on first pass
  W.sediment = W.sediment || new Float32Array(N);
  // rain weighting does not change between iterations
  var scratch = { f: new Float32Array(N), closed: new Uint8Array(N), hp: new WM.Heap(N) }, recBuf = { rec: new Int32Array(N), rd: new Float32Array(N) };
  var A0 = new Float32Array(N), up = new Int32Array(N), ord = new Int32Array(N), A = new Float32Array(N), flux = new Float32Array(N);
  for (i = 0; i < N; i++) A0[i] = g.area[i] * (rain ? WM.clamp(rain[i] / 800, 0.05, 4) : 1);
  for (it = 0; it < iters; it++) {
    var f = WM.Erosion.fill(g, h, 0.5, up, scratch);
    var r = WM.Erosion.receivers(g, f, true, recBuf), rec = r.rec, rd = r.rd;
    for (i = 0; i < N; i++) ord[i] = up[N - 1 - i]; // high to low
    A.set(A0);
    for (var q = 0; q < N; q++) { i = ord[q]; if (rec[i] !== i) A[rec[i]] += A[i]; }
    // implicit incision, low to high
    flux.fill(0);
    for (q = N - 1; q >= 0; q--) {
      i = ord[q]; var rc = rec[i];
      if (rc === i || h[i] <= 0) continue;
      var F = K * (hard ? 1.7 - 1.1 * hard[i] : 1) * Math.sqrt(A[i]) / rd[i]; // resistant rock holds ridges up, soft rock opens basins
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
        continue; // whatever is left is lost to the deep ocean
      }
      // terrestrial deposition where flow gets flat (alluvial plains, depressions)
      var slope = rc2 === i ? 0 : (h[i] - h[rc2]) / rd[i];
      if (rc2 === i || slope < 0.15) {
        var dep2 = fl * (rc2 === i ? 0.9 : 0.12);
        h[i] += dep2 / g.area[i]; W.sediment[i] += dep2 / g.area[i]; fl -= dep2;
      }
      if (rc2 !== i) flux[rc2] += fl;
    }
    WM.Erosion.thermal(g, h, (P.tx && P.tx.talus) || P.talus || 9, 2);
    if (P.glacial && W.tempAnn) WM.Erosion.glacial(W);
    if (onIter) onIter(it, iters);
  }
  W.slope = null; // the ground has moved: WM.Geology.slopeAt recomputes on next use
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
