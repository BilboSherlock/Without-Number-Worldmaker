/* The surface field: the world's geometry below the simulation grid, shared by everything that draws or builds on the
   surface (the GPU and CPU renderers, the vector overlays, and the towns built on the ground).
   - per-world preparation: relief roughness, mountain weight, the land mask, landform weights;
   - the rivers as smoothed, terrain-snapped, meandering lines with their discharge, and their valley raster;
   - the roads as lines refined onto the detailed terrain (eased grades, kept out of river bottoms).
   It needs no DOM, so the headless harness and the tests build on exactly the ground the map shows. WM.Terrain
   (terrain.js) is the matching point sampler: the detailed elevation at any latitude and longitude. */
'use strict';
WM.Field = {};
// per-world precomputation: roughness, mountain weight, land mask, city footprints, smoothed river and road polylines
WM.Field.prep = function (W) {
  if (W._det) return W._det;
  var g = W.grid, N = g.N, P = W.sim, i, k;
  var rough = new Float32Array(N), ridge = new Float32Array(N), land = new Uint8Array(N);
  for (i = 0; i < N; i++) {
    var mx = 0, e = W.elev[i];
    for (k = 0; k < 8; k++) { var j = g.nbr[i * 8 + k]; if (j >= 0) mx = Math.max(mx, Math.abs(e - W.elev[j])); }
    var isLand = e > 0 || !P.hasOceans; land[i] = isLand ? 1 : 0;
    var orog = W.orog ? W.orog[i] : 0, volc = W.volc ? W.volc[i] : 0;
    rough[i] = (isLand ? 55 : 18) + 0.3 * mx + 260 * WM.clamp(orog, 0, 1.5) + 140 * WM.clamp(volc, 0, 1);
    if (P.hasOceans && Math.abs(e) < 220) rough[i] = Math.max(rough[i], 55 + 0.15 * Math.abs(e));
    ridge[i] = WM.clamp(orog * 1.3 + (isLand && e - (W.datum || 0) > 1500 ? 0.35 : 0), 0, 1);
  }
  var glac = new Float32Array(N); for (i = 0; i < N; i++) glac[i] = W.ice[i] === 2 || (land[i] && W.biome[i] === 4) ? 1 : 0;
  var det = { glac: glac, rough: rough, ridge: ridge, land: land, noise: new WM.Noise(WM.RNG('detail:' + P.seed)) };
  var lf = WM.Field.landforms(W, det); det.form = lf.form; det.form2 = lf.form2;
  // city footprints: nearest city within ~1.5 cells of each cell
  var cityNear = new Int16Array(N).fill(-1);
  (W.cities || []).forEach(function (c, n) {
    var cx = c.cell % g.W, cy = Math.floor(c.cell / g.W);
    for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) {
      var yy = cy + dy; if (yy < 0 || yy >= g.H) continue;
      var j = yy * g.W + ((cx + dx) % g.W + g.W) % g.W;
      if (cityNear[j] < 0 || W.cities[cityNear[j]].pop < c.pop) cityNear[j] = n;
    }
  });
  det.cityNear = cityNear;
  det.cityR = (W.cities || []).map(function (c) { return WM.Field.townRadiusKm(c.pop, P.tech); }); // built-up radius in km
  W._det = det; // WM.Terrain reads it
  var t0 = performance.now();
  det.rivers = WM.Field.riverLines(W, det.noise); det.riverMs = Math.round(performance.now() - t0);
  WM.Terrain.setRivers(W, det.rivers); det.rasterMs = Math.round(performance.now() - t0) - det.riverMs;
  // each town's centre: the dry ground nearest its cell's centre (a coastal cell's centre can lie in the sea once the
  // coast is drawn in detail). The map draws the town there, its roads meet there, and its own plan is centred there.
  det.sites = (W.cities || []).map(function (c) { return WM.Field.dryPoint(W, g.lat[c.cell], g.lon[c.cell], 0.75 * Math.PI * g.R / g.H, WM.Field.townRadiusKm(c.pop, P.tech)); });
  // roads: splined through their cells and smoothed, but held exactly on every town they serve, so a road on the map
  // runs into the town's centre and the town's own roads (map.js) meet it there
  var townAt = {}, at = {}; (W.cities || []).forEach(function (c, n) { townAt[c.cell] = 1; var s = det.sites[n], cl = Math.cos(s[0]); at[c.cell] = [cl * Math.cos(s[1]), cl * Math.sin(s[1]), Math.sin(s[0])]; });
  det.roads = (W.roads || []).map(function (rd) {
    var pins = []; rd.path.forEach(function (c, k) { for (var q = 0; q < (k < rd.path.length - 1 ? 4 : 1); q++) pins.push(q === 0 && (townAt[c] || k === 0 || k === rd.path.length - 1) ? 1 : 0); });
    var sp = WM.Field.spline(W, rd.path, null, null, 4, 0, at); sp.pins = pins;
    return { sea: rd.sea, river: rd.river, cls: rd.cls || 1, traffic: rd.traffic || 0, pins: pins, pts: rd.river ? sp : WM.Field.relax(sp, rd.sea ? 6 : 3, pins) };
  });
  W._det = det;
  return det;
};

/* Landform weights per cell (0..1), blended bilinearly by both renderers to give each region its own sub-grid terrain:
   form  = [hills, canyon / mesa country, swamp / wetland, tundra]
   form2 = [dune sea, sedimentary strata, volcanic ground, 0] */
WM.Field.landforms = function (W, det) {
  var g = W.grid, N = g.N, P = W.sim, i, k, j, c, datum = W.datum || 0, sm = WM.smooth;
  var F = new Float32Array(N * 4), G = new Float32Array(N * 4), mx = new Float32Array(N), rv = new Float32Array(N), lk = new Uint8Array(N);
  for (i = 0; i < N; i++) {
    var e = W.elev[i], m = 0, near = 0, nl = 0;
    for (k = 0; k < 8; k++) {
      j = g.nbr[i * 8 + k]; if (j < 0) continue;
      m = Math.max(m, Math.abs(e - W.elev[j]));
      if (W.river && W.river[j] > 0) near = 1;
      if (W.lake && (WM.isLake(W.lake[j]))) nl = 1;
    }
    mx[i] = m; rv[i] = W.river && W.river[i] > 0 ? 1 : near * 0.5; lk[i] = nl;
  }
  for (i = 0; i < N; i++) {
    if (!det.land[i]) continue;
    var he = W.elev[i] - datum, bi = W.biome[i], ridge = det.ridge[i], pr = W.precipAnn[i], T = W.tempAnn[i], ice = W.ice[i] === 2 || bi === 4;
    var rock = W.rock ? W.rock[i] : 0, sed = (rock === 11 || rock === 12 || rock === 13 || rock === 14 || rock === 5 || rock === 6) ? 1 : 0;
    if (ice) continue;
    var hills = sm(40, 380, mx[i]) * (1 - 0.85 * ridge) * sm(20, 200, he);
    var arid = 1 - sm(450, 1100, pr);
    var canyon = (1 - 0.7 * ridge) * sm(250, 800, he) * (arid * (0.25 + 0.75 * sed) * 0.9 + rv[i] * sm(300, 1200, mx[i]) * 0.7);
    var wet = (bi === 17 || bi === 18) ? 1 : 0;
    if (W.flood && he < 400) wet = Math.max(wet, Math.min(1, W.flood[i] * 1.2));
    if (lk[i] && he < 300) wet = Math.max(wet, 0.5);
    if (T < -8) wet = 0;
    var tund = bi === 5 ? 1 : bi === 23 ? 0.7 : (W.koppen && (W.koppen[i] === 'Dfc' || W.koppen[i] === 'Dfd') && T < -4 ? 0.4 : 0);
    var dune = (bi === 12 ? 1 : bi === 11 ? 0.55 : 0) * (1 - sm(300, 900, mx[i])) * (1 - sm(1800, 2800, he));
    if (P.pressure < 0.05) { wet = 0; tund = 0; }
    F[i * 4] = hills; F[i * 4 + 1] = Math.min(1, canyon); F[i * 4 + 2] = wet; F[i * 4 + 3] = tund;
    G[i * 4] = dune; G[i * 4 + 1] = WM.smooth(250, 1100, pr); // humidity (0 desert, 1 wet), used for streams and riparian green
    void sed; G[i * 4 + 2] = W.volc ? WM.clamp(W.volc[i] * 1.2, 0, 1) : 0;
  }
  [F, G].forEach(function (A, ai) { // one smoothing pass so landform edges blend over a cell or two
    var B = A.slice(), nch = ai === 0 ? 4 : 3;
    for (i = 0; i < N; i++) {
      if (!det.land[i]) continue;
      for (c = 0; c < nch; c++) {
        var s = 0, cnt = 0;
        for (k = 0; k < 8; k++) { j = g.nbr[i * 8 + k]; if (j >= 0 && det.land[j]) { s += A[j * 4 + c]; cnt++; } }
        if (cnt) B[i * 4 + c] = 0.5 * A[i * 4 + c] + 0.5 * s / cnt;
      }
    }
    A.set(B);
  });
  return { form: F, form2: G };
};

// smooth a dense polyline (moving average on unit vectors, ends pinned) so grid-routed roads and lanes lose their stair-steps
WM.Field.relax = function (pts, k, pins) {
  var n = pts.lat.length; if (n < 5) return pts;
  var X = [], Y = [], Z = [], i, j;
  for (i = 0; i < n; i++) { var cl = Math.cos(pts.lat[i]); X.push(cl * Math.cos(pts.lon[i])); Y.push(cl * Math.sin(pts.lon[i])); Z.push(Math.sin(pts.lat[i])); }
  for (var it = 0; it < 2; it++) {
    var nx = X.slice(), ny = Y.slice(), nz = Z.slice();
    for (i = 1; i < n - 1; i++) {
      if (pins && pins[i]) continue;
      var w = Math.min(k, i, n - 1 - i), sx = 0, sy = 0, sz = 0;
      for (j = -w; j <= w; j++) { sx += X[i + j]; sy += Y[i + j]; sz += Z[i + j]; }
      nx[i] = sx; ny[i] = sy; nz[i] = sz;
    }
    X = nx; Y = ny; Z = nz;
  }
  var out = { lat: [], lon: [], v: pts.v };
  for (i = 0; i < n; i++) { var L = Math.sqrt(X[i] * X[i] + Y[i] * Y[i] + Z[i] * Z[i]) || 1; out.lat.push(Math.asin(Z[i] / L)); out.lon.push(Math.atan2(Y[i], X[i])); }
  return out;
};
// Catmull-Rom through cell centres on the sphere (passes exactly through each centre, so tributaries meet their trunk)
// with optional meander displacement that is zero at the control points.
// at: optional points (unit vectors by cell) that replace some cells' centres, such as the towns' own sites
WM.Field.spline = function (W, cells, vals, noise, sub, meander, at) {
  var g = W.grid, n = cells.length, out = { lat: [], lon: [], v: [] };
  if (n < 2) return out;
  var P = cells.map(function (c) { return at && at[c] ? at[c] : [g.x[c], g.y[c], g.z[c]]; });
  // unwrap: keep consecutive points on the same side (vectors are already continuous on the sphere)
  for (var s = 0; s < n - 1; s++) {
    var p0 = P[Math.max(0, s - 1)], p1 = P[s], p2 = P[s + 1], p3 = P[Math.min(n - 1, s + 2)];
    var v1 = vals ? vals[s] : 0, v2 = vals ? vals[s + 1] : 0;
    for (var t = 0; t < sub; t++) {
      var u = t / sub, u2 = u * u, u3 = u2 * u, q = [0, 0, 0];
      for (var a = 0; a < 3; a++) q[a] = 0.5 * ((2 * p1[a]) + (-p0[a] + p2[a]) * u + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * u2 + (-p0[a] + 3 * p1[a] - 3 * p2[a] + p3[a]) * u3);
      if (meander && noise && u > 0) {
        // displace perpendicular to the segment, within the tangent plane
        var dx = p2[0] - p1[0], dy = p2[1] - p1[1], dz = p2[2] - p1[2];
        var px = q[1] * dz - q[2] * dy, py = q[2] * dx - q[0] * dz, pz = q[0] * dy - q[1] * dx, pl = Math.sqrt(px * px + py * py + pz * pz) || 1;
        var amp = meander * Math.sin(Math.PI * u) * (noise.n3(q[0] * 90, q[1] * 90, q[2] * 90) * 0.7 + noise.n3(q[0] * 260, q[1] * 260, q[2] * 260) * 0.3);
        q[0] += px / pl * amp; q[1] += py / pl * amp; q[2] += pz / pl * amp;
      }
      var l = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2]);
      out.lat.push(Math.asin(WM.clamp(q[2] / l, -1, 1))); out.lon.push(Math.atan2(q[1], q[0])); out.v.push(v1 + (v2 - v1) * u);
    }
  }
  var e = P[n - 1]; out.lat.push(Math.asin(WM.clamp(e[2], -1, 1))); out.lon.push(Math.atan2(e[1], e[0])); out.v.push(vals ? vals[n - 1] : 0);
  return out;
};

/* Terrain-following line refinement (rivers and roads). The polyline arrives as unit vectors through the coarse grid's cell
   centres; each vertex may slide sideways (7 candidate offsets) and dynamic programming picks the sequence that is best
   on the detailed terrain WM.Terrain.height: low ground and gentle downhill for a river, gentle grades for a road.
   o = { K: offsets each side, step: km per offset, mu: pull back toward the coarse route, kappa: smoothness, oct,
         rivers: include river valleys in the terrain, cost(h0, h1, km): extra cost of one step } */
WM.Field.snap = function (W, X, Y, Z, o) {
  var n = X.length; if (n < 3) return { X: X, Y: Y, Z: Z };
  var K = o.K, M = 2 * K + 1, R = W.grid.R, H = new Float32Array(n * M), B = new Float32Array(n * M), PX = new Float64Array(n * M), PY = new Float64Array(n * M), PZ = new Float64Array(n * M), i, m;
  for (i = 0; i < n; i++) {
    var a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), tx = X[b] - X[a], ty = Y[b] - Y[a], tz = Z[b] - Z[a];
    var nx = Y[i] * tz - Z[i] * ty, ny = Z[i] * tx - X[i] * tz, nz = X[i] * ty - Y[i] * tx, nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    for (m = 0; m < M; m++) {
      var off = (m - K) * o.step / R, x = X[i] + nx * off, y = Y[i] + ny * off, z = Z[i] + nz * off, l = Math.sqrt(x * x + y * y + z * z); x /= l; y /= l; z /= l;
      PX[i * M + m] = x; PY[i * M + m] = y; PZ[i * M + m] = z;
      var la = Math.asin(WM.clamp(z, -1, 1)), lo = Math.atan2(y, x);
      H[i * M + m] = WM.Terrain.height(W, la, lo, o.oct, o.rivers); if (o.pen) B[i * M + m] = o.pen(la, lo);
    }
  }
  var D = new Float64Array(n * M).fill(Infinity), from = new Int8Array(n * M);
  var held = function (i, m) { return m !== K && ((o.pin && (i === 0 || i === n - 1)) || (o.pins && o.pins[i])) ? 1e9 : 0; };
  for (m = 0; m < M; m++) D[m] = o.mu * Math.abs(m - K) + held(0, m);
  for (i = 1; i < n; i++) {
    var dk = Math.acos(WM.clamp(X[i] * X[i - 1] + Y[i] * Y[i - 1] + Z[i] * Z[i - 1], -1, 1)) * R;
    for (m = 0; m < M; m++) {
      var h1 = H[i * M + m], best = Infinity, bj = K;
      for (var j = Math.max(0, m - 2); j <= Math.min(M - 1, m + 2); j++) { // a river or road bends gradually: at most two offsets per step
        var c = D[(i - 1) * M + j] + o.kappa * Math.abs(m - j) + o.cost(H[(i - 1) * M + j], h1, dk);
        if (c < best) { best = c; bj = j; }
      }
      D[i * M + m] = best + o.mu * Math.abs(m - K) + B[i * M + m] + held(i, m); from[i * M + m] = bj;
    }
  }
  var bm = 0, bc = Infinity; for (m = 0; m < M; m++) if (D[(n - 1) * M + m] < bc) { bc = D[(n - 1) * M + m]; bm = m; }
  var X2 = new Float64Array(n), Y2 = new Float64Array(n), Z2 = new Float64Array(n), HH = new Float32Array(n);
  for (i = n - 1; i >= 0; i--) { X2[i] = PX[i * M + bm]; Y2[i] = PY[i * M + bm]; Z2[i] = PZ[i * M + bm]; HH[i] = H[i * M + bm]; bm = from[i * M + bm]; }
  return { X: X2, Y: Y2, Z: Z2, H: HH };
};

// Roads are refined onto the detailed terrain: each keeps its end points (cities and junctions) and slides between them
// to ease its grades (a walker's Tobler pace, steeper roads and railways penalised harder, and a toll for sitting in a
// river valley bottom: the road runs beside the river, not in it). One road can be refined on demand (a town being
// built needs its roads exact); the rest are refined a few per idle slice after the first draw, so a map never stalls.
WM.Field.refineRoad = function (W, rd) {
  if (rd.refined || rd.sea || rd.river || !rd.pts || rd.pts.lat.length <= 3) return rd;
  rd.refined = true;
  var g = W.grid, cellKm = g.dyKm, P0 = rd.pts, n = P0.lat.length, X = new Float64Array(n), Y = new Float64Array(n), Z = new Float64Array(n), k;
  for (k = 0; k < n; k++) { var cl = Math.cos(P0.lat[k]); X[k] = cl * Math.cos(P0.lon[k]); Y[k] = cl * Math.sin(P0.lon[k]); Z[k] = Math.sin(P0.lat[k]); }
  var hard = (rd.cls || 1) >= 3 ? 2.2 : (rd.cls || 1) >= 2 ? 1.4 : 1;
  var pins = rd.pins && rd.pins.length === n ? rd.pins : null;
  var sn = WM.Field.snap(W, X, Y, Z, { K: 2, step: cellKm * 0.06, mu: 3, kappa: 6, oct: 6.5, rivers: true, pin: true, pins: pins,
    pen: function (la, lo) { var r = WM.Terrain.riverAt(W, la, lo); return r > 0.55 ? 40 * (r - 0.55) : 0; },
    cost: function (h0, h1, km) { var s = (h1 - h0) / (km * 1000), v = 6 * Math.exp(-3.5 * Math.abs(s)), pen = 1 + hard * 6 * Math.max(0, Math.abs(s) - 0.06); return km / Math.max(0.4, v) * 60 * pen / 10; } });
  for (var pass = 0; pass < 2; pass++) for (k = 1; k < n - 1; k++) { if (pins && pins[k]) continue; var sx = 0.25 * sn.X[k - 1] + 0.5 * sn.X[k] + 0.25 * sn.X[k + 1], sy = 0.25 * sn.Y[k - 1] + 0.5 * sn.Y[k] + 0.25 * sn.Y[k + 1], sz = 0.25 * sn.Z[k - 1] + 0.5 * sn.Z[k] + 0.25 * sn.Z[k + 1], sl = Math.sqrt(sx * sx + sy * sy + sz * sz); sn.X[k] = sx / sl; sn.Y[k] = sy / sl; sn.Z[k] = sz / sl; }
  var zero = Array.from(sn.X, function () { return 0; }), dn = WM.Field.splineVec(sn.X, sn.Y, sn.Z, zero, zero, 2), m = dn.X.length, lat = new Array(m), lon = new Array(m);
  for (k = 0; k < m; k++) { lat[k] = Math.asin(WM.clamp(dn.Z[k], -1, 1)); lon[k] = Math.atan2(dn.Y[k], dn.X[k]); }
  rd.pts = { lat: lat, lon: lon, v: dn.v };
  if (pins) { rd.pins = []; for (k = 0; k < m; k++) rd.pins.push(k % 2 === 0 && pins[k / 2] ? 1 : 0); } // the dense line keeps its towns
  return rd;
};
WM.Field.refineRoads = function (W, onTick) {
  var det = W._det; if (!det || det.roadsRefining) return; det.roadsRefining = true;
  var list = det.roads.filter(function (r) { return !r.refined; }), idx = 0;
  var step = function () {
    var t0 = performance.now(); while (idx < list.length && performance.now() - t0 < 12) { try { WM.Field.refineRoad(W, list[idx]); } catch (e) { /* keep the unrefined road */ } idx++; }
    if (onTick) onTick(idx >= list.length);
    if (idx < list.length) setTimeout(step, 0); else det.roadsRefined = true;
  };
  setTimeout(step, 50);
};

// Catmull-Rom through unit vectors, sub points per segment; v and ord are interpolated linearly
WM.Field.splineVec = function (X, Y, Z, V, O, sub) {
  var n = X.length, out = { X: [], Y: [], Z: [], v: [], ord: [] };
  for (var s = 0; s < n - 1; s++) {
    var p0 = Math.max(0, s - 1), p1 = s, p2 = s + 1, p3 = Math.min(n - 1, s + 2);
    for (var t = 0; t < sub; t++) {
      var u = t / sub, u2 = u * u, u3 = u2 * u, q = [0, 0, 0], A = [X, Y, Z];
      for (var a = 0; a < 3; a++) q[a] = 0.5 * ((2 * A[a][p1]) + (-A[a][p0] + A[a][p2]) * u + (2 * A[a][p0] - 5 * A[a][p1] + 4 * A[a][p2] - A[a][p3]) * u2 + (-A[a][p0] + 3 * A[a][p1] - 3 * A[a][p2] + A[a][p3]) * u3);
      var l = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2]) || 1;
      out.X.push(q[0] / l); out.Y.push(q[1] / l); out.Z.push(q[2] / l); out.v.push(V[s] + (V[s + 1] - V[s]) * u); out.ord.push(O[s] + (O[s + 1] - O[s]) * u);
    }
  }
  out.X.push(X[n - 1]); out.Y.push(Y[n - 1]); out.Z.push(Z[n - 1]); out.v.push(V[n - 1]); out.ord.push(O[n - 1]);
  return out;
};

// sine-generated meanders (Langbein and Leopold): wavelength about 11 channel widths, amplitude a fraction of it, and
// strong only where the valley is flat. Returns lat/lon lines. Steep and small streams stay nearly straight.
WM.Field.meander = function (W, ln, noise, grad, amount) {
  var R = W.grid.R, n = ln.X.length, X = ln.X, Y = ln.Y, Z = ln.Z, lat = new Float64Array(n), lon = new Float64Array(n), phase = Math.abs(X[0] * 913 + Y[0] * 377) % 6.283, s = 0;
  for (var i = 0; i < n; i++) {
    var a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), tx = X[b] - X[a], ty = Y[b] - Y[a], tz = Z[b] - Z[a];
    var nx = Y[i] * tz - Z[i] * ty, ny = Z[i] * tx - X[i] * tz, nz = X[i] * ty - Y[i] * tx, nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    var ds = i ? Math.acos(WM.clamp(X[i] * X[i - 1] + Y[i] * Y[i - 1] + Z[i] * Z[i - 1], -1, 1)) * R : 0; s += ds;
    var q = Math.max(1, ln.v[i]), w = 4.5 * Math.sqrt(q) / 1000, lam = WM.clamp(11 * w, ln.dsT * 8, 60), sl = grad ? grad[i] : 0.0005;
    var flat = 1 - WM.smooth(0.0004, 0.004, sl), env = Math.min(1, s / 6, (n - 1 - i) * (ds || 1) / 6 + (ln.free ? 1 : 0)); // pinned toward the junction at the downstream end
    var amp = lam * (0.06 + 0.3 * flat) * amount * (0.7 + 0.3 * noise.n3(X[i] * 40, Y[i] * 40, Z[i] * 40)) * Math.max(0, env);
    phase += 2 * Math.PI * ds / lam + 0.08 * noise.n3(X[i] * 300 + 7, Y[i] * 300, Z[i] * 300);
    var d = amp * (Math.sin(phase) + 0.28 * Math.sin(2 * phase + 1.1)) / R, x = X[i] + nx * d, y = Y[i] + ny * d, z = Z[i] + nz * d, l = Math.sqrt(x * x + y * y + z * z);
    lat[i] = Math.asin(WM.clamp(z / l, -1, 1)); lon[i] = Math.atan2(y, x);
    X[i] = x / l; Y[i] = y / l; Z[i] = z / l;
  }
  ln.lat = lat; ln.lon = lon; return ln;
};

// chains: each source flows to the first junction where it is not the dominant tributary. Each chain is snapped to the
// detailed terrain, densified, meandered, and tributary ends are joined to the trunk; deltas add distributaries.
WM.Field.riverLines = function (W, noise) {
  if (!W.river) return [];
  var g = W.grid, N = g.N, riv = W.river, rec = W.rec, Q = W.discharge, i, SUBC = 6, OCT = 6.5, cellKm = g.dyKm;
  var mainUp = W.mainUp || (function () { var mu = new Int32Array(N).fill(-1), bs = new Float64Array(N); for (var q = 0; q < N; q++) if (riv[q] > 0) { var r = rec[q]; if (r >= 0 && r !== q && Q[q] > bs[r]) { bs[r] = Q[q]; mu[r] = q; } } return mu; })();
  var chains = [], where = {}; // where[cell] = [chain index, coarse index]: trunk vertex a tributary joins
  for (i = 0; i < N; i++) {
    if (riv[i] <= 0 || (mainUp[i] >= 0 && riv[mainUp[i]] > 0)) continue; // not a head
    var pts = [i], cur = i, guard = 0;
    while (guard++ < 20000) {
      var r2 = rec[cur]; if (r2 < 0 || r2 === cur) break;
      pts.push(r2);
      if (riv[r2] > 0 && mainUp[r2] === cur) cur = r2; else break;
    }
    if (pts.length < 2) continue;
    chains.push({ pts: pts, q: pts.map(function (c) { return Q[c] || Q[i]; }), ord: pts.map(function (c) { return riv[c] || riv[pts[pts.length - 2]]; }) });
  }
  chains.forEach(function (ch, ci) { for (var j = 0; j < ch.pts.length - 1; j++) where[ch.pts[j]] = [ci, j]; });
  var lines = [];
  chains.forEach(function (ch, ci) {
    var sp = WM.Field.spline(W, ch.pts, ch.q, null, SUBC, 0), so = WM.Field.spline(W, ch.pts, ch.ord, null, SUBC, 0), n = sp.lat.length, X = new Float64Array(n), Y = new Float64Array(n), Z = new Float64Array(n);
    for (var k = 0; k < n; k++) { var cl = Math.cos(sp.lat[k]); X[k] = cl * Math.cos(sp.lon[k]); Y[k] = cl * Math.sin(sp.lon[k]); Z[k] = Math.sin(sp.lat[k]); }
    // 1. slide the line into the lowest ground of the detailed terrain
    var sn = WM.Field.snap(W, X, Y, Z, { K: 3, step: cellKm * 0.05, mu: 7, kappa: 14, oct: OCT, rivers: false, cost: function (h0, h1, km) { return h1 + 3 * Math.max(0, h1 - h0); } });
    // smooth the snapped line (two light moving-average passes) so valley-following does not leave angular kinks
    for (var pass = 0; pass < 3; pass++) for (k = 1; k < n - 1; k++) { var sx = 0.25 * sn.X[k - 1] + 0.5 * sn.X[k] + 0.25 * sn.X[k + 1], sy = 0.25 * sn.Y[k - 1] + 0.5 * sn.Y[k] + 0.25 * sn.Y[k + 1], sz = 0.25 * sn.Z[k - 1] + 0.5 * sn.Z[k] + 0.25 * sn.Z[k + 1], sl = Math.sqrt(sx * sx + sy * sy + sz * sz); sn.X[k] = sx / sl; sn.Y[k] = sy / sl; sn.Z[k] = sz / sl; }
    // 2. densify to about a channel-resolving step, then meander
    var qMean = ch.q[ch.q.length - 1], dsT = qMean > 1500 ? 2.0 : qMean > 150 ? 1.2 : 0.9, sub = Math.max(2, Math.round(cellKm / SUBC / dsT));
    var dn = WM.Field.splineVec(sn.X, sn.Y, sn.Z, sp.v, so.v, sub), m = dn.X.length, grad = new Float32Array(m), HH = sn.H;
    for (k = 0; k < m; k++) { var c0 = Math.min(HH.length - 1, Math.floor(k / sub)), c1 = Math.min(HH.length - 1, c0 + 2), c2 = Math.max(0, c0 - 2); grad[k] = Math.abs(HH[c2] - HH[c1]) / ((c1 - c2 + 0.001) * cellKm / SUBC * 1000); }
    var endFree = W.elev[ch.pts[ch.pts.length - 1]] <= 0 || WM.isLake(W.lake[ch.pts[ch.pts.length - 1]]);
    var ln = { X: Float64Array.from(dn.X), Y: Float64Array.from(dn.Y), Z: Float64Array.from(dn.Z), v: dn.v, ord: dn.ord, free: endFree, sub: sub, dsT: dsT, endCell: ch.pts[ch.pts.length - 1] };
    WM.Field.meander(W, ln, noise, grad, 1);
    ch.line = ln; ch.sub = sub;
  });
  // 3. tributary ends meet the trunk exactly: the last stretch is pulled onto the trunk's vertex for that junction
  chains.forEach(function (ch) {
    var ln = ch.line, w = where[ch.pts[ch.pts.length - 1]]; if (!w || w[0] === undefined) return;
    var tr = chains[w[0]]; if (!tr || !tr.line) return;
    var ti = Math.min(tr.line.lat.length - 1, w[1] * SUBC * tr.sub), L = ln.lat.length, tl = tr.line.lat[ti], to = tr.line.lon[ti], span = Math.min(L - 1, 14);
    for (var j = 0; j <= span; j++) { var t = Math.pow(1 - (span - j) / span, 2), li = L - 1 - (span - j), dl = to - ln.lon[li]; if (dl > Math.PI) dl -= 2 * Math.PI; if (dl < -Math.PI) dl += 2 * Math.PI; if (j === span) { ln.lat[li] = tl; ln.lon[li] = to; } else { ln.lat[li] += (tl - ln.lat[li]) * t; ln.lon[li] += dl * t; } }
  });
  chains.forEach(function (ch) { var l = ch.line; lines.push({ lat: l.lat, lon: l.lon, v: l.v, ord: l.ord }); });
  // 4. deltas: distributaries fan out from the apex and never rejoin (they only split further)
  (W.deltas || []).forEach(function (d) {
    var apexW = where[d.apex], trunk = apexW && chains[apexW[0]] && chains[apexW[0]].line, ap = trunk ? [trunk.lat[Math.min(trunk.lat.length - 1, apexW[1] * SUBC * chains[apexW[0]].sub)], trunk.lon[Math.min(trunk.lat.length - 1, apexW[1] * SUBC * chains[apexW[0]].sub)]] : [g.lat[d.apex], g.lon[d.apex]];
    d.branches.forEach(function (b, bi) {
      var tgt = b[b.length - 1], sea = -1, k2; for (k2 = 0; k2 < 8; k2++) { var j2 = g.nbr[tgt * 8 + k2]; if (j2 >= 0 && W.elev[j2] <= 0) { sea = j2; break; } }
      var cells = [d.apex, tgt]; if (sea >= 0) cells.push(sea);
      var sp = WM.Field.spline(W, cells, [d.q * 0.3, d.q * 0.3, d.q * 0.3], null, 12, 0), L = sp.lat.length, X = new Float64Array(L), Y = new Float64Array(L), Z = new Float64Array(L);
      for (var k3 = 0; k3 < L; k3++) { var cl2 = Math.cos(sp.lat[k3]); X[k3] = cl2 * Math.cos(sp.lon[k3]); Y[k3] = cl2 * Math.sin(sp.lon[k3]); Z[k3] = Math.sin(sp.lat[k3]); }
      var dn2 = WM.Field.splineVec(X, Y, Z, sp.v, sp.v.map(function () { return 2; }), 2), ln2 = { X: Float64Array.from(dn2.X), Y: Float64Array.from(dn2.Y), Z: Float64Array.from(dn2.Z), v: dn2.v, ord: dn2.ord, free: true, dsT: 3 };
      WM.Field.meander(W, ln2, noise, null, 0.8);
      ln2.lat[0] = ap[0]; ln2.lon[0] = ap[1];
      lines.push({ lat: ln2.lat, lon: ln2.lon, v: ln2.v, ord: ln2.ord, delta: true });
    });
  });
  return lines;
};

/* ---------- local frames and surveys ---------- */

// a line's bounding cap on the sphere: its mean direction and the widest angle from it (for culling and for finding the
// lines that reach a place)
WM.Field.cap = function (ln) {
  var L = ln.lat.length, X = 0, Y = 0, Z = 0, n, r = 0;
  for (n = 0; n < L; n++) { var cl = Math.cos(ln.lat[n]); X += cl * Math.cos(ln.lon[n]); Y += cl * Math.sin(ln.lon[n]); Z += Math.sin(ln.lat[n]); }
  var m = Math.hypot(X, Y, Z) || 1; X /= m; Y /= m; Z /= m;
  for (n = 0; n < L; n++) { var c2 = Math.cos(ln.lat[n]); r = Math.max(r, Math.acos(WM.clamp(X * c2 * Math.cos(ln.lon[n]) + Y * c2 * Math.sin(ln.lon[n]) + Z * Math.sin(ln.lat[n]), -1, 1))); }
  return [X, Y, Z, r];
};

/* A local frame: a grid of square cells (x east, y south, origin at the north-west corner) laid on the surface around a
   point, north up. It is the flat map's projection at full turn (render.js): the sphere turned so the point sits on the
   turned equator, then plate carree, which is true to scale at the centre and off by under a millionth across a town.
   So a town laid out in its frame and drawn by the map land on the same ground, at any latitude, the poles included. */
WM.Field.frame = function (Rkm, lat0, lon0, cellM, w, h) {
  var a = lat0, ca = Math.cos(a), sa = Math.sin(a), Rm = Rkm * 1000;
  // the frame is a local grid (WM.Grid.local: its cells, neighbours and searches) placed on the sphere
  var F = { lat0: lat0, lon0: lon0, cellM: cellM, W: w, H: h, Rkm: Rkm, wKm: w * cellM / 1000, hKm: h * cellM / 1000, grid: WM.Grid.local(w, h) };
  // grid position -> latitude, longitude (radians)
  F.toLL = function (x, y) {
    var lo = (x - w / 2) * cellM / Rm, la = (h / 2 - y) * cellM / Rm, cl = Math.cos(la), x2 = cl * Math.cos(lo), y2 = cl * Math.sin(lo), z2 = Math.sin(la);
    var X = x2 * ca - z2 * sa, Z = x2 * sa + z2 * ca;
    return { lat: Math.atan2(Z, Math.hypot(X, y2)), lon: WM.wrapLon(lon0 + Math.atan2(y2, X)) };
  };
  // latitude, longitude -> grid position
  F.toXY = function (lat, lon) {
    var dl = lon - lon0, cl = Math.cos(lat), x = cl * Math.cos(dl), y = cl * Math.sin(dl), z = Math.sin(lat);
    var lo = Math.atan2(y, x * ca + z * sa), la = Math.asin(WM.clamp(-x * sa + z * ca, -1, 1));
    return [w / 2 + lo * Rm / cellM, h / 2 - la * Rm / cellM];
  };
  // the frame as a cap (centre direction and angular radius), to find the lines that reach it
  var cl0 = Math.cos(lat0); F.cap = [cl0 * Math.cos(lon0), cl0 * Math.sin(lon0), Math.sin(lat0), Math.hypot(w, h) / 2 * cellM / Rm];
  return F;
};

/* A survey of the surface inside a frame, cell by cell: what a town built there stands on. Nothing is invented; every
   value is read from the world as the map draws it:
     elev     the detailed ground (WM.Terrain.ground: all octaves, valleys, dunes, pools) in metres above sea level
     sea      below sea level on a world with seas; lake: the cell the GPU colours the point from is a lake
     cell     that simulation cell (biome, soil, climate, land use, owner); pool: swamp pool depth (0..1)
     rivers   the map's own river lines that cross the frame, in grid coordinates, with their discharge and width
     roads    the map's roads (refined onto the ground first), in grid coordinates, with class, traffic and index
     towns    the planet's towns whose built-up area reaches into the frame (with their position and radius)
     deposits ore bodies within reach */
WM.Field.survey = function (W, F) {
  var det = WM.Field.prep(W), g = W.grid, w = F.W, h = F.H, n = w * h, P = W.sim, hasO = !!P.hasOceans, i, info = {};
  var S = { F: F, elev: new Float32Array(n), sea: new Uint8Array(n), lake: new Uint8Array(n), cell: new Int32Array(n), pool: new Float32Array(n), wet: new Float32Array(n), rivers: [], roads: [], towns: [], deposits: [] };
  for (i = 0; i < n; i++) {
    var ll = F.toLL(i % w + 0.5, ((i / w) | 0) + 0.5), e = WM.Terrain.ground(W, ll.lat, ll.lon, info), land = !hasO || e > 0, c = WM.Terrain.cellOf(W, ll.lat, ll.lon, land);
    S.elev[i] = e; S.sea[i] = land ? 0 : 1; S.cell[i] = c; S.pool[i] = info.pool || 0; S.wet[i] = info.wet || 0;
    if (land && W.lake && (WM.isLake(W.lake[c]))) S.lake[i] = 1;
  }
  var reach = function (ln) { var b = ln.cap || (ln.cap = WM.Field.cap(ln)), C = F.cap; return b[0] * C[0] + b[1] * C[1] + b[2] * C[2] >= Math.cos(Math.min(Math.PI, b[3] + C[3] * 1.2)); };
  var mx = 0.08 * w; // margin: parts of lines just outside the frame still matter at its edge
  var clip = function (ln, extra) { // runs of consecutive points inside the frame (plus margin), in grid coordinates
    var runs = [], cur = null, L = ln.lat.length;
    for (var k = 0; k < L; k++) {
      var p = F.toXY(ln.lat[k], ln.lon[k]), inside = p[0] > -mx && p[1] > -mx && p[0] < w + mx && p[1] < h + mx;
      if (inside) { if (!cur) { cur = { pts: [], idx: [] }; if (k) { var q = F.toXY(ln.lat[k - 1], ln.lon[k - 1]); cur.pts.push(q); cur.idx.push(k - 1); } runs.push(cur); } cur.pts.push(p); cur.idx.push(k); }
      else if (cur) { cur.pts.push(p); cur.idx.push(k); cur = null; }
    }
    runs.forEach(function (r) { extra(r); });
    return runs;
  };
  det.rivers.forEach(function (ln, li) {
    if (!reach(ln)) return;
    clip(ln, function (r) { r.q = r.idx.map(function (k) { return ln.v[k] || 1; }); r.ord = r.idx.map(function (k) { return ln.ord ? ln.ord[k] : 1; }); r.widthM = r.q.map(function (q) { return 4.5 * Math.sqrt(Math.max(1, q)); }); r.line = li; r.delta = !!ln.delta; S.rivers.push(r); });
  });
  det.roads.forEach(function (rd, ri) {
    if (!rd.pts || !reach(rd.pts)) return;
    WM.Field.refineRoad(W, rd); rd.pts.cap = null;
    clip(rd.pts, function (r) { r.index = ri; r.cls = rd.cls || 1; r.traffic = rd.traffic || 0; r.sea = !!rd.sea; r.river = !!rd.river; S.roads.push(r); });
  });
  (W.cities || []).forEach(function (c, k) {
    var s = det.sites[k], p = F.toXY(s[0], s[1]), rKm = WM.Field.townRadiusKm(c.pop, P.tech), rC = rKm * 1000 / F.cellM;
    if (p[0] + rC < -mx || p[1] + rC < -mx || p[0] - rC > w + mx || p[1] - rC > h + mx) return;
    S.towns.push({ index: k, name: c.name, pop: c.pop, x: p[0], y: p[1], rKm: rKm, cell: c.cell });
  });
  (W.deposits || []).forEach(function (d) { var p = F.toXY(g.lat[d.cell], g.lon[d.cell]); S.deposits.push({ type: d.type, size: d.size, x: p[0], y: p[1], cell: d.cell }); });
  return S;
};
/* Where a town of radius rKm stands near a point, within maxKm: the point itself if the detailed ground there is dry
   (above the sea, out of the swamp pools) with room around it for most of the town; otherwise the place on rings
   around it that has the most dry ground within the town's radius, less a penalty for distance. A coastal cell of the
   simulation can be mostly sea once its coast is drawn in detail, and the town then stands on the part that is land.
   want {sea, river}: the town is founded on the water (a port, a river crossing), so a site with the sea or a river
   at its edge counts for more, and the point itself is kept only if it has them.
   Returns [lat, lon] in radians (the point itself if nothing within reach is dry). */
WM.Field.dryPoint = function (W, lat, lon, maxKm, rKm, want) {
  var info = {}, hasO = !!W.sim.hasOceans, R = W.grid.R, rT = Math.max(0.5, rKm || 1), wS = !!(want && want.sea && hasO), wR = !!(want && want.river);
  // a river town starts from the nearest point of the rivers the surface draws (WM.Field.riverLines), and keeps to it
  var at = function (la, lo, dx, dy) { var c = Math.max(0.05, Math.cos(la)); return [la - dy / R, lo + dx / R / c]; };
  var rl = wR && W._det && W._det.rivers;
  if (rl) {
    var sl = Math.sin(lat), cl0 = Math.cos(lat), bd = Math.cos(maxKm / R), bp = null, near = function (la, lo) { return sl * Math.sin(la) + cl0 * Math.cos(la) * Math.cos(lo - lon); };
    // wanting the sea as well: the nearest point where a river meets the sea, else the nearest point of a river
    var wet = function (la, lo) { for (var j = 0; j <= 8; j++) { var q = j ? at(la, lo, 0.5 * rT * Math.cos(j * Math.PI / 4), 0.5 * rT * Math.sin(j * Math.PI / 4)) : [la, lo]; if (WM.Terrain.ground(W, q[0], q[1], info) <= 1.5) return true; } return false; };
    if (wS) rl.forEach(function (ln) { for (var k = ln.lat.length - 1; k >= 0; k--) { var d = near(ln.lat[k], ln.lon[k]); if (d > bd && wet(ln.lat[k], ln.lon[k])) { bd = d; bp = [ln.lat[k], ln.lon[k]]; } } });
    if (!bp) rl.forEach(function (ln) { for (var k = 0; k < ln.lat.length; k++) { var d = near(ln.lat[k], ln.lon[k]); if (d > bd) { bd = d; bp = [ln.lat[k], ln.lon[k]]; } } });
    if (bp) { lat = bp[0]; lon = bp[1]; maxKm = Math.max(3 * rT, 3); }
    wR = false;
  }
  var dry = function (la, lo) { var e = WM.Terrain.ground(W, la, lo, info); return (!hasO || e > 1.5) && info.pool <= 0.3; }; // swamp pools are water; rivers are no bar (towns grow along them)
  var room = function (la, lo) { // share of dry ground at 12 points 0.6 town radii out
    var n = 0; for (var k = 0; k < 12; k++) { var a = k * Math.PI / 6, q = at(la, lo, 0.6 * rT * Math.cos(a), 0.6 * rT * Math.sin(a)); if (dry(q[0], q[1])) n++; } return n / 12;
  };
  // the water the town wants, within its radius: 0 to 1
  var water = function (la, lo) {
    if (!wS) return 1;
    for (var k = 0; k < 16; k++) { var a = k * Math.PI / 8, f = (k % 2 ? 0.25 : 0.55) * rT, q = at(la, lo, f * Math.cos(a), f * Math.sin(a)); if (WM.Terrain.ground(W, q[0], q[1], info) <= 1.5) return 1; }
    return 0;
  };
  var step = Math.max(0.5, rT / 2, wS ? Math.min(maxKm / 40, rT) : 0);
  if (dry(lat, lon)) { var r0 = room(lat, lon); if (r0 >= 0.6 && water(lat, lon) >= 1) return [lat, lon]; }
  var best = null, bs = -1e9, good = false;
  for (var r = step; r <= maxKm && !good; r += step) {
    var n = Math.max(8, Math.round(2 * Math.PI * r / step));
    for (var k = 0; k < n; k++) {
      var a = 2 * Math.PI * k / n, q = at(lat, lon, r * Math.cos(a), r * Math.sin(a)); if (!dry(q[0], q[1])) continue;
      var rm = room(q[0], q[1]);
      var wt = water(q[0], q[1]), sc = rm + 0.8 * wt - 0.35 * r / maxKm;
      if (sc > bs) { bs = sc; best = [q[0], WM.wrapLon(q[1])]; }
      if (rm >= 0.85 && wt >= 1) good = true; // a site with room for the whole town (and its water): finish this ring and stop
    }
  }
  var out = best || [lat, lon]; if (!best && !dry(lat, lon)) out.dry = false; // nothing dry within reach: the caller may look further
  return out;
};

// the built-up area a town of this size needs at this tech level (people per km2), the one rule the map and the town
// generator share for a town's extent
WM.Field.townDensity = function (tech) { return [400, 900, 1800, 2600, 3200, 4000][WM.clamp(tech | 0, 0, 5)]; };
WM.Field.townRadiusKm = function (pop, tech) { return Math.sqrt(pop / WM.Field.townDensity(tech) / Math.PI) + 0.25; };
