/* Screen-resolution detail renderer.
   The simulation grid is ~50-100 km per cell. When the map is drawn, every screen pixel is mapped back onto the sphere:
   - Continuous fields (elevation, temperature...) are interpolated bilinearly.
   - Fractal sub-grid terrain is added. Its amplitude follows local relief and it becomes ridged in orogenic belts.
   - Coastlines are re-derived from the detailed elevation, so they stay crisp at every zoom.
   - Categorical layers (biomes, polities, rock...) use domain-warped nearest lookup, so their borders look organic, not blocky.
   - Hillshade, snowlines, scree and urban sprawl are computed per pixel.
   The work runs progressively (coarse pass, then finer passes) on idle so panning stays responsive. */
'use strict';
WM.Detail = {};

WM.Detail.SHADE = { // [aLand, bLand, aWater, bWater] applied as a + b*sh, sh in 0..1 (0.5 = flat)
  satellite: [0.5, 1.0, 0.86, 0.28], elevation: [0.5, 1.0, 0.86, 0.28], plates: [0.72, 0.56, 0.72, 0.56], temperature: [0.82, 0.36, 1, 0],
  precip: [0.82, 0.36, 1, 0], koppen: [0.82, 0.36, 1, 0], rock: [0.72, 0.56, 0.8, 0.4], biome: [0.82, 0.36, 1, 0], political: [0.8, 0.4, 1, 0],
  culture: [0.8, 0.4, 1, 0], landuse: [0.8, 0.4, 1, 0], population: [0.8, 0.4, 1, 0], economy: [0.8, 0.4, 1, 0]
};
WM.Detail.CAT = { satellite: 1, plates: 1, koppen: 1, biome: 1, rock: 1, soil: 1, political: 1, culture: 1, landuse: 1 };

// per-world precomputation: roughness, mountain weight, land mask, city footprints, smoothed river and road polylines
WM.Detail.prep = function (W) {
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
  det.cityR = (W.cities || []).map(function (c) { // built-up radius in km: density falls with TL
    var dens = [400, 900, 1800, 2600, 3200, 4000][WM.clamp(P.tech | 0, 0, 5)];
    return Math.sqrt(c.pop / dens / Math.PI) + 0.4;
  });
  det.rivers = WM.Detail.riverLines(W, det.noise);
  det.roads = (W.roads || []).map(function (rd) { return { sea: rd.sea, river: rd.river, cls: rd.cls || 1, traffic: rd.traffic || 0, pts: rd.river ? WM.Detail.spline(W, rd.path, null, null, 4) : WM.Detail.relax(WM.Detail.spline(W, rd.path, null, null, 4), rd.sea ? 6 : 3) }; });
  W._det = det;
  return det;
};

// smooth a dense polyline (moving average on unit vectors, ends pinned) so grid-routed roads and lanes lose their stair-steps
WM.Detail.relax = function (pts, k) {
  var n = pts.lat.length; if (n < 5) return pts;
  var X = [], Y = [], Z = [], i, j;
  for (i = 0; i < n; i++) { var cl = Math.cos(pts.lat[i]); X.push(cl * Math.cos(pts.lon[i])); Y.push(cl * Math.sin(pts.lon[i])); Z.push(Math.sin(pts.lat[i])); }
  for (var it = 0; it < 2; it++) {
    var nx = X.slice(), ny = Y.slice(), nz = Z.slice();
    for (i = 1; i < n - 1; i++) {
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
WM.Detail.spline = function (W, cells, vals, noise, sub, meander) {
  var g = W.grid, n = cells.length, out = { lat: [], lon: [], v: [] };
  if (n < 2) return out;
  var P = cells.map(function (c) { return [g.x[c], g.y[c], g.z[c]]; });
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
  var e = cells[n - 1]; out.lat.push(g.lat[e]); out.lon.push(g.lon[e]); out.v.push(vals ? vals[n - 1] : 0);
  return out;
};

// chains: each source flows to the first junction where it is not the dominant tributary
WM.Detail.riverLines = function (W, noise) {
  if (!W.river) return [];
  var g = W.grid, N = g.N, riv = W.river, rec = W.rec, Q = W.discharge, i;
  var mainUp = new Int32Array(N).fill(-1), best = new Float64Array(N);
  for (i = 0; i < N; i++) if (riv[i] > 0) { var r = rec[i]; if (r >= 0 && r !== i && Q[i] > best[r]) { best[r] = Q[i]; mainUp[r] = i; } }
  var lines = [], cellAng = 2 * Math.PI / g.W;
  for (i = 0; i < N; i++) {
    if (riv[i] <= 0 || (mainUp[i] >= 0 && riv[mainUp[i]] > 0)) continue; // not a head
    var pts = [i], cur = i, guard = 0;
    while (guard++ < 20000) {
      var r2 = rec[cur]; if (r2 < 0 || r2 === cur) break;
      pts.push(r2);
      if (riv[r2] > 0 && mainUp[r2] === cur) cur = r2; else break;
    }
    if (pts.length < 2) continue;
    var q = pts.map(function (c) { return Q[c] || Q[i]; }), ord = pts.map(function (c) { return riv[c] || riv[pts[pts.length - 2]]; });
    var sp = WM.Detail.spline(W, pts, q, noise, 6, cellAng * 0.22);
    var so = WM.Detail.spline(W, pts, ord, null, 6, 0);
    sp.ord = so.v; lines.push(sp);
  }
  return lines;
};

WM.Detail.snowTemp = function (W, month) { return month >= 0 ? W.tempM[month] : W.tempAnn; };

/* Render one pass. view: { mode, w, h, step, ...projection params }. Returns { img: ImageData, w, h }.
   Processing happens in row slices: this is a generator-like object with run(budgetMs). */
WM.Detail.Pass = function (mv, step) {
  var W = mv.W, cv = mv.cv;
  this.mv = mv; this.W = W; this.step = step;
  this.w = Math.ceil(cv.width / step); this.h = Math.ceil(cv.height / step);
  var n = this.w * this.h;
  this.e = new Float32Array(n); this.col = new Uint8ClampedArray(n * 3); this.own = new Int32Array(n);
  this.kpp = new Float32Array(n); this.flag = new Uint8Array(n); // 1 valid, 2 land, 4 snow-able, 8 urban
  this.lit = new Float32Array(n); this.aux = new Float32Array(n);
  this.row = 0; this.phase = 1; this.done = false;
  this.det = WM.Detail.prep(W);
  this.layer = mv.layer; this.month = mv.month;
  this.base = mv.baseCol; // unshaded per-cell colours
  this.T = WM.Detail.snowTemp(W, mv.month);
  // octaves needed: until sub-pixel
  var g = W.grid, pxPerCell;
  if (mv.mode === 'flat') pxPerCell = mv.baseW * mv.zoom / g.W / step;
  else pxPerCell = Math.min(cv.width, cv.height) * 0.45 * mv.zoom * (2 * Math.PI / g.W) / step;
  this.oct = WM.clamp(Math.ceil(Math.log2(Math.max(1, pxPerCell))) + 2, 2, 13);
  this.f0 = g.W / (2 * Math.PI) * 0.75;
  this.woct = WM.clamp(this.oct - 1, 2, 7);
  this.borders = mv.ov.borders && W.owner && /political|satellite|elevation|economy/.test(mv.layer);
};
WM.Detail.Pass.prototype.run = function (budget) {
  var t0 = performance.now();
  while (!this.done && performance.now() - t0 < budget) {
    if (this.phase === 1) { this.rowP1(this.row++); if (this.row >= this.h) { this.phase = 2; this.row = 0; } }
    else { var r1 = Math.min(this.h, this.row + 24); for (var r = this.row; r < r1; r++) this.rowP2(r); this.row = r1; if (this.row >= this.h) this.finish(); }
  }
  return this.done;
};
WM.Detail.Pass.prototype.rowP1 = function (py) {
  var mv = this.mv, W = this.W, g = W.grid, det = this.det, P = W.sim, noise = det.noise, n3 = noise.n3;
  var w = this.w, step = this.step, cv = mv.cv, GW = g.W, GH = g.H, elev = W.elev, rough = det.rough, ridgeA = det.ridge, landA = det.land;
  var base = this.base, cat = !!WM.Detail.CAT[this.layer], layer = this.layer, oct = this.oct, f0 = this.f0, T = this.T;
  var Rkm = g.R, flat = mv.mode === 'flat', hasO = P.hasOceans, needWarp = cat || this.borders;
  var sy = py * step + step * 0.5, lat0, s, R, cx, cy, cr, sr, Y2;
  if (flat) { s = mv.baseW * mv.zoom; var v = (sy - mv.oy) / (s / 2); if (v < 0 || v > 1) { for (var q = 0; q < w; q++) this.flag[py * w + q] = 0; return; } lat0 = (0.5 - v) * Math.PI; }
  else { R = Math.min(cv.width, cv.height) * 0.45 * mv.zoom; cx = cv.width / 2; cy = cv.height / 2; cr = Math.cos(mv.rotLat); sr = Math.sin(mv.rotLat); Y2 = -(sy - cy) / R; }
  var cosLat0 = flat ? Math.cos(lat0) : 0, kppFlat = flat ? 2 * Math.PI * Rkm / s * step : 0;
  var cities = W.cities || [], cityNear = det.cityNear, cityR = det.cityR;
  for (var px = 0; px < w; px++) {
    var o = py * w + px, sx = px * step + step * 0.5, lat, lon, z2 = 1, kpp;
    if (flat) {
      var u = (sx - mv.ox) / s; u -= Math.floor(u);
      lat = lat0; lon = u * 2 * Math.PI - Math.PI; kpp = kppFlat * Math.max(0.05, cosLat0);
    } else {
      var X = (sx - cx) / R, rr = X * X + Y2 * Y2;
      if (rr > 1) { this.flag[o] = 0; continue; }
      z2 = Math.sqrt(1 - rr);
      var yv = Y2 * cr + z2 * sr, zv = -Y2 * sr + z2 * cr;
      lat = Math.asin(WM.clamp(yv, -1, 1)); lon = Math.atan2(X, zv) + mv.rotLon;
      lon = ((lon + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
      kpp = Rkm / R * step / Math.max(0.3, Math.sqrt(z2));
    }
    this.kpp[o] = kpp; this.lit[o] = flat ? 1 : 0.55 + 0.45 * z2;
    // grid coords (cell centres at integer+0.5)
    var fx = (lon / (2 * Math.PI) + 0.5) * GW - 0.5, fy = (0.5 - lat / Math.PI) * GH - 0.5;
    if (fy < 0) fy = 0; else if (fy > GH - 1.001) fy = GH - 1.001;
    var x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    x0 = ((x0 % GW) + GW) % GW; var x1 = (x0 + 1) % GW, y1 = y0 + 1;
    var c00 = y0 * GW + x0, c10 = y0 * GW + x1, c01 = y1 * GW + x0, c11 = y1 * GW + x1;
    var w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
    var eb = elev[c00] * w00 + elev[c10] * w10 + elev[c01] * w01 + elev[c11] * w11;
    var rb = rough[c00] * w00 + rough[c10] * w10 + rough[c01] * w01 + rough[c11] * w11;
    var rg = ridgeA[c00] * w00 + ridgeA[c10] * w10 + ridgeA[c01] * w01 + ridgeA[c11] * w11;
    var cl = Math.cos(lat), PX = cl * Math.cos(lon), PY = cl * Math.sin(lon), PZ = Math.sin(lat);
    // fractal sub-grid relief: gain 0.56 so slopes steepen slightly with zoom, ridged in mountain belts
    var f = f0, a = 1, sum = 0;
    for (var k = 0; k < oct; k++) {
      var nn = n3(PX * f + k * 31.17, PY * f + k * 17.31, PZ * f + k * 7.13);
      if (rg > 0.02) nn = nn * (1 - rg) + (0.55 - Math.abs(nn)) * 1.8 * rg;
      sum += a * nn; a *= 0.6; f *= 2.03;
    }
    var e = eb + rb * sum * 0.9;
    this.e[o] = e; this.aux[o] = sum;
    var isLand = hasO ? e > 0 : true;
    var fl = 1 | (isLand ? 2 : 0);
    // pick the source cell for categorical colouring
    var cell;
    if (needWarp) {
      // multi-octave domain warp (cell units), finer octaves added as zoom grows so borders stay organic
      var wf = f0 * 1.6, wa = 0.55, wx = 0, wy = 0;
      for (var k2 = 0; k2 < this.woct; k2++) {
        wx += wa * n3(PX * wf + 11.1 + k2 * 5.3, PY * wf + 3.3, PZ * wf + 5.5);
        wy += wa * n3(PX * wf + 41.7, PY * wf + 23.9 + k2 * 7.1, PZ * wf + 13.1);
        wf *= 2.4; wa *= 0.48;
      }
      var tx2 = fx + wx, ty2 = fy + wy, nx = Math.round(tx2), ny = Math.round(ty2);
      if (ny < 0) ny = 0; else if (ny >= GH) ny = GH - 1;
      cell = ny * GW + ((nx % GW) + GW) % GW;
      if (landA[cell] !== (isLand ? 1 : 0)) { // nearest cell to the warped point that shares this pixel's land status
        var bd = 1e9, bc = -1;
        for (var dy = -2; dy <= 2; dy++) { var yy = ny + dy; if (yy < 0 || yy >= GH) continue;
          for (var dx = -2; dx <= 2; dx++) { var xx = nx + dx, cc3 = yy * GW + ((xx % GW) + GW) % GW;
            if (landA[cc3] !== (isLand ? 1 : 0)) continue;
            var ddx = xx - tx2, ddy = yy - ty2, dd = ddx * ddx + ddy * ddy; if (dd < bd) { bd = dd; bc = cc3; } } }
        if (bc >= 0) cell = bc;
      }
    } else cell = w00 >= w10 && w00 >= w01 && w00 >= w11 ? c00 : (w10 >= w01 && w10 >= w11 ? c10 : (w01 >= w11 ? c01 : c11));
    var want = isLand ? 1 : 0;
    if (!needWarp && landA[cell] !== want) { // nearest corner with matching land status
      var bw = -1, cs = [c00, c10, c01, c11], ws = [w00, w10, w01, w11];
      for (var m = 0; m < 4; m++) if (landA[cs[m]] === want && ws[m] > bw) { bw = ws[m]; cell = cs[m]; }
    }
    this.own[o] = this.borders && isLand ? W.owner[cell] : -2;
    var r_, g_, b_;
    if (layer === 'elevation') {
      var cc = isLand ? WM.Render.ramp(WM.Render.RAMPS.land, e - (W.datum || 0)) : WM.Render.ramp(WM.Render.RAMPS.ocean, e);
      if (W.lake[cell] === 1 || W.lake[cell] === 2) cc = [80, 140, 190];
      if (W.ice[cell] === 2) cc = [238, 243, 248];
      r_ = cc[0]; g_ = cc[1]; b_ = cc[2];
    } else if (cat) {
      r_ = base[cell * 3]; g_ = base[cell * 3 + 1]; b_ = base[cell * 3 + 2];
      if (!isLand && (layer === 'political' || layer === 'culture')) { var oc2 = WM.Render.ramp(WM.Render.RAMPS.ocean, Math.min(-1, e)); if (!(layer === 'political' && P.seaCities && W.owner[cell] >= 0)) { r_ = oc2[0]; g_ = oc2[1]; b_ = oc2[2]; } }
      if (layer === 'satellite') {
        var glac = det.glac, gb = glac[c00] * w00 + glac[c10] * w10 + glac[c01] * w01 + glac[c11] * w11;
        if (!isLand) {
          var oc;
          if (W.ice[cell] === 1) { var si = 0.85 + 0.12 * sum; oc = [215 * si, 228 * si, 238 * si]; }
          else { var spal = WM.Surface.palette(W, P); oc = WM.Surface.finish(spal, WM.Surface.ocean(W, P, spal, cell, Math.min(-1, e)), 1); }
          r_ = oc[0]; g_ = oc[1]; b_ = oc[2];
        } else if (W.lake[cell] !== 1 && W.lake[cell] !== 2) {
          if (W.ice[cell] === 2 || W.biome[cell] === 4) { r_ = 132; g_ = 124; b_ = 116; } // rock beneath the ice; the ice itself is drawn below
          var mt = 1 + 0.09 * sum; r_ *= mt; g_ *= mt; b_ *= mt; // canopy and soil mottling
          fl |= 4;
          // ice sheets and glaciers: bilinear glacier mask perturbed by relief, so ice tongues follow valleys
          var gi = WM.clamp((gb + 0.35 * sum - 0.45) / 0.18, 0, 1);
          // seasonal / permanent snow from lapse-rate corrected temperature
          var tb = T[c00] * w00 + T[c10] * w10 + T[c01] * w01 + T[c11] * w11 - 0.0065 * (e - eb);
          var sn = P.pressure > 0.02 && tb < -2 ? WM.clamp((-2 - tb) / 7, 0, 1) * 0.92 : 0;
          sn = Math.max(sn, gi * 0.97);
          if (sn > 0) { r_ += (245 - r_) * sn; g_ += (248 - g_) * sn; b_ += (252 - b_) * sn; }
          // urban sprawl
          var cn = cityNear[cell];
          if (cn >= 0) {
            var cc2 = cities[cn].cell, dot = PX * g.x[cc2] + PY * g.y[cc2] + PZ * g.z[cc2];
            var dkm = Math.acos(WM.clamp(dot, -1, 1)) * Rkm, rad = cityR[cn] * (1 + 0.45 * n3(PX * f0 * 40, PY * f0 * 40, PZ * f0 * 40));
            if (dkm < rad) {
              var ur = WM.clamp((rad - dkm) / Math.max(0.5, rad * 0.35), 0, 1), tex = 0.82 + 0.3 * Math.abs(n3(PX * f0 * 400, PY * f0 * 400, PZ * f0 * 400));
              var uc = P.tech >= 4 ? [168, 166, 170] : [150, 132, 112];
              r_ += (uc[0] * tex - r_) * ur * 0.85; g_ += (uc[1] * tex - g_) * ur * 0.85; b_ += (uc[2] * tex - b_) * ur * 0.85; fl |= 8;
            }
          }
        }
      }
    } else { // smooth: bilinear among corners that share this pixel's land status, so coasts stay sharp
      var cs2 = [c00, c10, c01, c11], ws2 = [w00, w10, w01, w11], tw = 0; r_ = 0; g_ = 0; b_ = 0;
      for (var m2 = 0; m2 < 4; m2++) { var wt = landA[cs2[m2]] === want ? ws2[m2] + 1e-4 : 0; if (wt > 0) { var cb = cs2[m2] * 3; r_ += base[cb] * wt; g_ += base[cb + 1] * wt; b_ += base[cb + 2] * wt; tw += wt; } }
      if (tw > 0) { r_ /= tw; g_ /= tw; b_ /= tw; } else { r_ = base[cell * 3]; g_ = base[cell * 3 + 1]; b_ = base[cell * 3 + 2]; }
    }
    this.col[o * 3] = r_; this.col[o * 3 + 1] = g_; this.col[o * 3 + 2] = b_; this.flag[o] = fl;
  }
};
WM.Detail.Pass.prototype.rowP2 = function (py) {
  if (!this.img) this.img = new ImageData(this.w, this.h);
  var w = this.w, h = this.h, d = this.img.data, e = this.e, kpp = this.kpp, flag = this.flag, col = this.col;
  var S = WM.Detail.SHADE[this.layer] || [0.55, 0.9, 1, 0], sat = this.layer === 'satellite', own = this.own, bord = this.borders;
  var pol = this.layer === 'political';
  for (var px = 0; px < w; px++) {
    var o = py * w + px, q = o * 4, fl = flag[o];
    if (!(fl & 1)) { d[q + 3] = 0; continue; }
    var xl = px > 0 && (flag[o - 1] & 1) ? o - 1 : o, xr = px < w - 1 && (flag[o + 1] & 1) ? o + 1 : o;
    var yu = py > 0 && (flag[o - w] & 1) ? o - w : o, yd = py < h - 1 && (flag[o + w] & 1) ? o + w : o;
    var land = fl & 2;
    var ex = land ? WM.clamp(2.5 + 2.2 * Math.sqrt(kpp[o]), 2.5, 22) : WM.clamp(1 + 0.6 * Math.sqrt(kpp[o]), 1, 8);
    var ew = land ? 1 : 1, eL = e[xl], eR = e[xr], eU = e[yu], eD = e[yd];
    if (land) { eL = Math.max(0, eL); eR = Math.max(0, eR); eU = Math.max(0, eU); eD = Math.max(0, eD); }
    var gx = (eR - eL) / (Math.max(1, xr - xl) * kpp[o] * 1000) * ex * ew, gy = (eD - eU) / (Math.max(1, (yd - yu) / w) * kpp[o] * 1000) * ex;
    // light from the north-west, 45 degrees up; screen y grows downward
    var nl = Math.sqrt(gx * gx + gy * gy + 1), dotv = (gx * 0.5 + gy * 0.5 + 0.7071) / nl / 0.7071;
    var sh = WM.clamp(dotv * 0.5, 0, 1);
    var r = col[o * 3], g = col[o * 3 + 1], b = col[o * 3 + 2];
    if (sat && (fl & 4) && !(fl & 8)) { // bare rock on steep slopes
      var slope = Math.sqrt(gx * gx + gy * gy) / ex;
      if (slope > 0.22) { var k = WM.clamp((slope - 0.22) / 0.35, 0, 0.8); r += (128 - r) * k; g += (118 - g) * k; b += (108 - b) * k; }
    }
    var shade = land ? S[0] + S[1] * sh : S[2] + S[3] * sh;
    if (bord && own[o] >= -1) {
      var oo = own[o], diff = (px > 0 && own[o - 1] >= -1 && own[o - 1] !== oo) || (py > 0 && own[o - w] >= -1 && own[o - w] !== oo);
      if (diff) { if (pol) { r = 25; g = 15; b = 15; shade = 1; } else { r = r * 0.4 + 255 * 0.6; g = g * 0.4 + 236 * 0.6; b = b * 0.4 + 190 * 0.6; } }
    }
    var lit = this.lit[o] * shade;
    d[q] = r * lit; d[q + 1] = g * lit; d[q + 2] = b * lit; d[q + 3] = 255;
  }
};
WM.Detail.Pass.prototype.finish = function () {
  this.done = true;
  var c = document.createElement('canvas'); c.width = this.w; c.height = this.h;
  c.getContext('2d').putImageData(this.img || new ImageData(this.w, this.h), 0, 0);
  this.canvas = c;
  this.e = this.col = this.own = this.kpp = this.flag = this.lit = this.aux = null; this.img = null;
};
