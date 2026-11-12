/* Hydrology: runoff, lake basins (open & endorheic/salt), flow routing, discharge,
   rivers with Strahler order, drainage basins, sea ice & glaciers. */
'use strict';
WM.Hydrology = {};

WM.Hydrology.run = function (W, P) {
  var g = W.grid, N = g.N, h = W.elev, i, k, q;
  var runoff = new Float32Array(N); // mm/yr
  for (i = 0; i < N; i++) runoff[i] = Math.max(0, W.precipAnn[i] - W.aet[i]);
  W.runoff = runoff;

  // depressions
  var f = WM.Erosion.fill(g, h, 0);
  var lake = new Uint8Array(N), lakeLevel = new Float32Array(N), basinId = new Int32Array(N).fill(-1);
  var lakes = [];
  // label connected depression regions
  for (i = 0; i < N; i++) {
    if (basinId[i] !== -1 || h[i] <= 0 || f[i] - h[i] < 1) continue;
    var id = lakes.length, stack = [i], cells = []; basinId[i] = id;
    while (stack.length) {
      var c = stack.pop(); cells.push(c);
      for (k = 0; k < 8; k++) {
        var j = g.nbr[c * 8 + k];
        if (j < 0 || basinId[j] !== -1 || h[j] <= 0 || f[j] - h[j] < 1 || Math.abs(f[j] - f[c]) > 0.5) continue;
        basinId[j] = id; stack.push(j);
      }
    }
    var deep = 0; for (var cc = 0; cc < cells.length; cc++) deep = Math.max(deep, f[cells[cc]] - h[cells[cc]]);
    if (deep < 12) { cells.forEach(function (q2) { basinId[q2] = -2; }); continue; }
    lakes.push({ id: id, cells: cells, spill: f[i] });
  }
  // flow routing on epsilon-filled surface for accumulation
  var fe = WM.Erosion.fill(g, h, 0.05);
  var r = WM.Erosion.receivers(g, fe, true), rec = r.rec;
  var ord = WM.Erosion.order(fe);
  var acc = new Float32Array(N); // m^3/s
  for (i = 0; i < N; i++) acc[i] = h[i] > 0 ? runoff[i] * g.area[i] * 1e3 / 3.156e7 : 0;
  // inflow per depression = accumulated discharge reaching its lowest cell
  for (q = 0; q < N; q++) { i = ord[q]; if (rec[i] !== i) acc[rec[i]] += acc[i]; }
  lakes.forEach(function (L) {
    var inflow = 0, area = 0, pet = 0;
    L.cells.forEach(function (c) { inflow = Math.max(inflow, acc[c]); area += g.area[c]; pet += W.pet[c] * g.area[c]; });
    pet = pet / area; // mm/yr
    var evapFull = area * pet * 1e3 / 3.156e7; // m3/s if fully flooded
    var sorted = L.cells.slice().sort(function (a, b) { return h[a] - h[b]; });
    L.inflow = inflow;
    if (inflow >= evapFull * 0.9 || pet < 50) {
      L.cells.forEach(function (c) { lake[c] = 1; lakeLevel[c] = L.spill; });
      L.type = 'open'; L.level = L.spill; L.cellsWet = L.cells.length;
    } else {
      var a2 = 0, n = 0;
      for (n = 0; n < sorted.length; n++) { a2 += g.area[sorted[n]]; if (a2 * pet * 1e3 / 3.156e7 >= inflow) break; }
      n = Math.min(sorted.length, n + 1);
      var lvl = h[sorted[Math.max(0, n - 1)]];
      if (inflow < 5) { for (var s = 0; s < n; s++) lake[sorted[s]] = 3; L.type = 'salt flat'; }
      else { for (s = 0; s < n; s++) { lake[sorted[s]] = 2; lakeLevel[sorted[s]] = lvl; } L.type = 'salt lake'; }
      L.level = lvl; L.cellsWet = n;
    }
    L.area = 0; for (var z = 0; z < L.cells.length; z++) if (lake[L.cells[z]]) L.area += g.area[L.cells[z]];
  });
  lakes = lakes.filter(function (L) { return L.cellsWet > 0 && L.area > 0; });

  // rivers: threshold scales with grid cell size so maps stay readable
  var cellA = g.totalArea / N;
  var thrQ = (P.riverThreshold || 1) * 120 * Math.sqrt(cellA / 10000);
  var river = new Uint8Array(N); // Strahler order
  var mx = new Uint8Array(N), cnt = new Uint8Array(N);
  for (q = 0; q < N; q++) {
    i = ord[q];
    if (h[i] <= 0 || acc[i] < thrQ) continue;
    var o = mx[i] === 0 ? 1 : (cnt[i] >= 2 ? mx[i] + 1 : mx[i]);
    if (lake[i] === 1 || lake[i] === 2) o = mx[i]; else river[i] = o;
    var rc = rec[i]; if (rc === i || o === 0) continue;
    if (o > mx[rc]) { mx[rc] = o; cnt[rc] = 1; } else if (o === mx[rc] && cnt[rc] < 255) cnt[rc]++;
  }
  // drainage basins: label by outlet
  var outlet = new Int32Array(N).fill(-1);
  for (q = N - 1; q >= 0; q--) { i = ord[q]; outlet[i] = rec[i] === i ? i : outlet[rec[i]]; }
  var bs = {};
  for (i = 0; i < N; i++) if (h[i] > 0) { var o = outlet[i]; bs[o] = (bs[o] || 0) + g.area[i]; }
  var basins = Object.keys(bs).map(function (o) { return { outlet: +o, area: bs[o], q: acc[+o] }; }).sort(function (a, b) { return b.area - a.area; }).slice(0, 12);

  // ice: sea ice & glaciers
  var ice = new Uint8Array(N);
  for (i = 0; i < N; i++) {
    var T = W.tempAnn[i], Tmax = -99;
    for (var m = 0; m < 12; m++) Tmax = Math.max(Tmax, W.tempM[m][i]);
    if (h[i] <= 0) { if (P.hasOceans && T < -4) ice[i] = 1; if (!P.hasOceans) ice[i] = 0; }
    else if (Tmax < 0 && W.precipAnn[i] > 30) ice[i] = 2;
    else if (T < -12 && W.precipAnn[i] > 60) ice[i] = 2;
  }

  // navigability (0 none, 1 small craft / barges, 2 sea-going ships) and floodplain hazard
  var nav = new Uint8Array(N), flood = new Float32Array(N);
  for (i = 0; i < N; i++) {
    if (h[i] <= 0) continue;
    if (river[i] > 0 && ice[i] !== 2) {
      var dh = Math.max(0, h[i] - Math.max(0, h[rec[i]])), dist = 1;
      for (var kk = 0; kk < 8; kk++) if (g.nbr[i * 8 + kk] === rec[i]) dist = g.nd[i * 8 + kk];
      var grad = dh / Math.max(1, dist); // m per km
      if (acc[i] > 3000 && grad < 1.2) nav[i] = 2; else if (acc[i] > 300 && grad < 2.5) nav[i] = 1;
      flood[i] = WM.clamp(Math.log10(acc[i] / 50 + 1) * 0.35 * WM.clamp(1.5 - grad, 0, 1.5), 0, 1);
    }
  }
  for (var pass = 0; pass < 2; pass++) { // spread onto adjacent lowlands
    var f2 = flood.slice();
    for (i = 0; i < N; i++) { if (h[i] <= 0 || flood[i] > 0.05) continue; var bst = 0; for (var k2 = 0; k2 < 8; k2++) { var j2 = g.nbr[i * 8 + k2]; if (j2 >= 0 && flood[j2] > 0 && h[i] - h[j2] < 40) bst = Math.max(bst, flood[j2] * 0.55); } f2[i] = bst; }
    flood = f2;
  }
  W.navigable = nav; W.flood = flood;
  W.lake = lake; W.lakeLevel = lakeLevel; W.lakes = lakes; W.rec = rec; W.discharge = acc;
  W.river = river; W.outlet = outlet; W.basins = basins; W.ice = ice; W.flowOrder = ord;
};
