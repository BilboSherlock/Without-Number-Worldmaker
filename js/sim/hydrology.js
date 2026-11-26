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
  var up = new Int32Array(N), fe = WM.Erosion.fill(g, h, 0.05, up);
  var r = WM.Erosion.receivers(g, fe, true), rec = r.rec;
  var ord = new Int32Array(N); for (q = 0; q < N; q++) ord[q] = up[N - 1 - q]; // high to low, straight from the flood order
  var acc = new Float32Array(N); // m^3/s
  for (i = 0; i < N; i++) acc[i] = h[i] > 0 ? runoff[i] * g.area[i] * 1e3 / WM.SECONDS_PER_YEAR : 0;
  // inflow per depression = accumulated discharge reaching its lowest cell
  for (q = 0; q < N; q++) { i = ord[q]; if (rec[i] !== i) acc[rec[i]] += acc[i]; }
  lakes.forEach(function (L) {
    var inflow = 0, area = 0, pet = 0;
    L.cells.forEach(function (c) { inflow = Math.max(inflow, acc[c]); area += g.area[c]; pet += W.pet[c] * g.area[c]; });
    pet = Math.max(60, pet / area); // mm/yr; even cold basins lose some water to sublimation and evaporation, so a depression with no inflow stays dry
    var evapFull = area * pet * 1e3 / WM.SECONDS_PER_YEAR; // m3/s if fully flooded
    var sorted = L.cells.slice().sort(function (a, b) { return h[a] - h[b]; });
    L.inflow = inflow;
    if (inflow >= evapFull * 0.9) {
      L.cells.forEach(function (c) { lake[c] = WM.LAKE.FRESH; lakeLevel[c] = L.spill; });
      L.type = 'open'; L.level = L.spill; L.cellsWet = L.cells.length;
    } else {
      var a2 = 0, n = 0;
      for (n = 0; n < sorted.length; n++) { a2 += g.area[sorted[n]]; if (a2 * pet * 1e3 / WM.SECONDS_PER_YEAR >= inflow) break; }
      n = Math.min(sorted.length, n + 1);
      var lvl = h[sorted[Math.max(0, n - 1)]];
      if (inflow < 5) { for (var s = 0; s < n; s++) lake[sorted[s]] = WM.LAKE.FLAT; L.type = 'salt flat'; }
      else { for (s = 0; s < n; s++) { lake[sorted[s]] = WM.LAKE.SALT; lakeLevel[sorted[s]] = lvl; } L.type = 'salt lake'; }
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
    if (WM.isLake(lake[i])) o = mx[i]; else river[i] = o;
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
  WM.Hydrology.model(W, P);
};

/* River system model: the physical facts the renderers and the transport model need beyond "this cell is a river".
   Rules (Worlds Without Number's regional-map guidance plus ordinary fluvial geomorphology):
   - rivers rise in highlands and run to the sea or a sink; tributaries only ever converge, and where a river fans out
     into distributaries at its mouth the branches never rejoin;
   - falls and rapids sit where the gradient breaks, and stop boats;
   - a river reaching a low, flat coast builds a delta whose flooded margin is marsh. */
WM.Hydrology.model = function (W, P) {
  var g = W.grid, N = g.N, h = W.elev, Q = W.discharge, riv = W.river, rec = W.rec, i, k;
  var mainUp = new Int32Array(N).fill(-1), best = new Float64Array(N);
  for (i = 0; i < N; i++) if (riv[i] > 0) { var r = rec[i]; if (r >= 0 && r !== i && Q[i] > best[r]) { best[r] = Q[i]; mainUp[r] = i; } }
  var falls = [], deltas = [], deltaMask = new Uint8Array(N), qMax = 0;
  for (i = 0; i < N; i++) if (riv[i] > 0) qMax = Math.max(qMax, Q[i]);
  for (i = 0; i < N; i++) {
    if (riv[i] <= 0) continue;
    var rc = rec[i], dist = 1;
    for (k = 0; k < 8; k++) if (g.nbr[i * 8 + k] === rc) dist = g.nd[i * 8 + k];
    var drop = h[i] - (rc !== i ? Math.max(h[rc], 0) : h[i]), grad = drop / Math.max(1, dist); // metres per km
    if (h[i] > 40 && Q[i] > 40 && grad > 5) falls.push({ cell: i, drop: drop, grad: grad, q: Q[i], kind: grad > 22 && Q[i] < 4000 ? 'falls' : 'rapids' });
    // river mouth: the last land cell before the sea
    if (rc !== i && h[rc] <= 0 && h[i] > 0 && P.hasOceans && Q[i] > Math.max(800, qMax * 0.08) && h[i] < 60) {
      var apex = i, ups = 0; while (ups < 2 && mainUp[apex] >= 0 && h[mainUp[apex]] < 90) { apex = mainUp[apex]; ups++; }
      // candidate shore cells around the mouth: low land touching open water
      var shore = [], seen = {};
      var visit = function (c, d) { if (seen[c] || d > 2) return; seen[c] = 1; var wet = false; for (var kk = 0; kk < 8; kk++) { var j = g.nbr[c * 8 + kk]; if (j >= 0 && h[j] <= 0) wet = true; } if (wet && h[c] > 0 && h[c] < 45 && c !== i) shore.push(c); for (var k2 = 0; k2 < 8; k2++) { var j2 = g.nbr[c * 8 + k2]; if (j2 >= 0 && h[j2] > 0 && h[j2] < 60) visit(j2, d + 1); } };
      visit(i, 0);
      var nb = WM.clamp(Math.round(Math.log10(Q[i] / 400) * 2.2 + 1.5), 1, 4), br = [];
      shore.sort(function (a, b) { return g.gc(b, i) - g.gc(a, i); }); // far shores first, for a wide fan
      shore.forEach(function (c) { if (br.length < nb && br.every(function (b) { return g.gc(b[b.length - 1], c) > 0.8 * g.dyKm; })) br.push([apex, c]); });
      deltas.push({ apex: apex, mouth: i, q: Q[i], branches: br });
    }
  }
  // only the great rivers build deltas (a handful per world); the flooded margin around each becomes marsh
  deltas.sort(function (a, b) { return b.q - a.q; }); deltas = deltas.slice(0, Math.max(3, Math.round(g.W / 40)));
  var mark = function (c, d) { if (d > 2 || h[c] <= 0 || h[c] > 50) return; deltaMask[c] = Math.max(deltaMask[c], d === 0 ? 3 : d === 1 ? 2 : 1); for (var kk = 0; kk < 8; kk++) { var j = g.nbr[c * 8 + kk]; if (j >= 0) mark(j, d + 1); } };
  deltas.forEach(function (d) { mark(d.mouth, 0); if (d.apex !== d.mouth) mark(d.apex, 1); });
  falls.sort(function (a, b) { return b.drop * Math.sqrt(b.q) - a.drop * Math.sqrt(a.q); }); falls = falls.slice(0, Math.max(8, Math.round(g.W / 12)));
  // rapids and falls stop boats
  if (W.navigable) falls.forEach(function (f) { W.navigable[f.cell] = 0; });
  W.falls = falls; W.deltas = deltas; W.deltaMask = deltaMask; W.mainUp = mainUp;
};
