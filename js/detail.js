/* Screen-resolution detail renderer: the CPU fallback for the WebGL2 map (glmap.js).
   The simulation grid is ~50-100 km per cell. When the map is drawn, every screen pixel is mapped back onto the sphere:
   - The ground (sub-grid relief, landforms, river valleys) is WM.Terrain's, the CPU twin of the GPU shader, read at
     the pixel's scale. So without WebGL2 the coasts, hills and valleys fall where the GPU draws them and where the
     towns stand.
   - Coastlines are re-derived from the detailed elevation, so they stay crisp at every zoom.
   - Categorical layers (biomes, polities, rock...) take their cell from WM.Terrain.cellOf, the GPU's own warped pick, so
     their borders look organic, not blocky, and agree with the GPU map.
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
  this.det = WM.Field.prep(W);
  this.layer = mv.layer; this.month = mv.month;
  this.base = mv.baseCol; // unshaded per-cell colours
  this.T = WM.Detail.snowTemp(W, mv.month);
  // octaves needed: until sub-pixel
  var g = W.grid, pxPerCell;
  if (mv.mode === 'flat') pxPerCell = mv.flatK().s * 2 * Math.PI / g.W / step;
  else pxPerCell = Math.min(cv.width, cv.height) * 0.45 * mv.zoom * (2 * Math.PI / g.W) / step;
  // relief octaves, warp octaves and warp strength, set from the scale as the shader sets them (glmap.js)
  this.oct = WM.clamp(Math.log2(Math.max(1, pxPerCell)) + 1.4, 1.5, 12);
  this.f0 = g.W / (2 * Math.PI) * 0.75;
  this.woct = WM.clamp(this.oct - 1, 1.5, 5); this.warp = WM.clamp((pxPerCell - 1.5) / 1.5, 0, 1);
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
  var mv = this.mv, W = this.W, g = W.grid, det = this.det, P = W.sim, n3 = det.noise.n3;
  var w = this.w, step = this.step, cv = mv.cv, landA = det.land;
  var base = this.base, cat = !!WM.Detail.CAT[this.layer], layer = this.layer, oct = this.oct, f0 = this.f0, T = this.T;
  var Rkm = g.R, flat = mv.mode === 'flat', hasO = P.hasOceans, needWarp = cat || this.borders;
  var sy = py * step + step * 0.5, lat0, s, R, cx, cy, cr, sr, Y2;
  if (flat) { var FK = mv.flatK(); s = 2 * Math.PI * FK.s; var la0 = (FK.cy - sy) / FK.s + FK.v0; if (la0 < -Math.PI / 2 || la0 > Math.PI / 2) { for (var q = 0; q < w; q++) this.flag[py * w + q] = 0; return; } lat0 = la0; }
  else { R = Math.min(cv.width, cv.height) * 0.45 * mv.zoom; cx = cv.width / 2; cy = cv.height / 2; cr = Math.cos(mv.rotLat); sr = Math.sin(mv.rotLat); Y2 = -(sy - cy) / R; }
  var cosLat0 = flat ? Math.cos(lat0) : 0, kppFlat = flat ? 2 * Math.PI * Rkm / s * step : 0;
  var cities = W.cities || [], cityNear = det.cityNear, cityR = det.cityR, datum = W.datum || 0, I = {};
  for (var px = 0; px < w; px++) {
    var o = py * w + px, sx = px * step + step * 0.5, lat, lon, z2 = 1, kpp;
    if (flat) {
      var ll = mv.unproject(sx, sy); // the view-centred projection (render.js); cos of the turned latitude sets the scale
      lat = ll.lat; lon = ll.lon; kpp = kppFlat * Math.max(0.05, cosLat0);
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
    // the ground, exactly as the GPU draws it at this scale: WM.Terrain is the shader's CPU twin, so the fallback, the
    // GPU map and the towns built on the surface all stand on the same hills, coasts and valleys
    var e = WM.Terrain.height(W, lat, lon, oct, true, true, I, kpp);
    var c00 = I.c00, c10 = I.c10, c01 = I.c01, c11 = I.c11, w00 = I.w00, w10 = I.w10, w01 = I.w01, w11 = I.w11;
    var eb = I.base, sum = I.sum, rg = I.rg, hills = I.hills, canyon = I.canyon, wet = I.wet, tund = I.tund, carve = I.carve;
    var dune = I.dune, dpat = I.dpat, fdn = I.fdn, pool = I.pool, tpat = I.tpat, tpond = I.tpond, FB = det.form2;
    var volcw = FB[c00 * 4 + 2] * w00 + FB[c10 * 4 + 2] * w10 + FB[c01 * 4 + 2] * w01 + FB[c11 * 4 + 2] * w11;
    var cl = Math.cos(lat), PX = cl * Math.cos(lon), PY = cl * Math.sin(lon), PZ = Math.sin(lat), nk = Rkm / f0;
    this.e[o] = e; this.aux[o] = sum;
    var isLand = hasO ? e > 0 : true;
    var fl = 1 | (isLand ? 2 : 0);
    // pick the source cell for categorical colouring
    var cell;
    // the colouring cell: the same warped pick as the GPU (borders turn organic once a cell spans a few pixels)
    if (needWarp && this.warp > 0) cell = WM.Terrain.cellOf(W, lat, lon, isLand, this.warp, this.woct);
    else cell = w00 >= w10 && w00 >= w01 && w00 >= w11 ? c00 : (w10 >= w01 && w10 >= w11 ? c10 : (w01 >= w11 ? c01 : c11));
    var want = isLand ? 1 : 0;
    if (!(needWarp && this.warp > 0) && landA[cell] !== want) { // nearest corner with matching land status
      var bw = -1, cs = [c00, c10, c01, c11], ws = [w00, w10, w01, w11];
      for (var m = 0; m < 4; m++) if (landA[cs[m]] === want && ws[m] > bw) { bw = ws[m]; cell = cs[m]; }
    }
    this.own[o] = this.borders && isLand ? W.owner[cell] : -2;
    var r_, g_, b_;
    if (layer === 'elevation') {
      var cc = isLand ? WM.Render.ramp(WM.Render.RAMPS.land, e - (W.datum || 0)) : WM.Render.ramp(WM.Render.RAMPS.ocean, e);
      if (WM.isLake(W.lake[cell])) cc = [80, 140, 190];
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
        } else if (!WM.isLake(W.lake[cell])) {
          if (W.ice[cell] === 2 || W.biome[cell] === 4) { r_ = 132; g_ = 124; b_ = 116; } // rock beneath the ice; the ice itself is drawn below
          var mt = 1 + 0.09 * sum; r_ *= mt; g_ *= mt; b_ *= mt; // canopy and soil mottling
          fl |= 4;
          // landform texture: each kind of country gets its own ground pattern
          var hiL = e - datum, tn1 = n3(PX * f0 * 19 + 2, PY * f0 * 19 + 5, PZ * f0 * 19 + 8), tn2 = n3(PX * f0 * 61 + 9, PY * f0 * 61 + 1, PZ * f0 * 61 + 4);
          var f19 = WM.smooth(0.7, 2.5, nk / 19 / kpp), f61 = WM.smooth(0.7, 2.5, nk / 61 / kpp), mott = 0.5 * tn1 * f19 + 0.5 * tn2 * f61, cm;
          if (hills > 0.02) { cm = WM.clamp(0.5 + tn1 * 1.2, 0, 1) * hills * 0.45 * f19; r_ *= (1 + 0.2 * mott * hills) * (1 + 0.10 * cm); g_ *= (1 + 0.2 * mott * hills) * (1 + 0.03 * cm); b_ *= (1 + 0.2 * mott * hills) * (1 - 0.2 * cm); }
          var alp = Math.max(WM.smooth(0.25, 0.85, rg), WM.smooth(1800, 3000, hiL));
          if (alp > 0.02) { // alpine rock: banded strata, bare above the treeline
            var bnd = 0.5 + 0.5 * Math.sin(e * 0.06 + n3(PX * f0 * 26, PY * f0 * 26, PZ * f0 * 26) * 5), mk = alp * (0.35 + 0.5 * WM.smooth(-0.2, 0.5, tn1)), rs = 0.85 + 0.3 * tn2 * f61;
            r_ += ((112 + 38 * bnd) * rs - r_) * mk; g_ += ((102 + 36 * bnd) * rs - g_) * mk; b_ += ((94 + 32 * bnd) * rs - b_) * mk;
          }
          if (canyon > 0.03) { // canyon country: banded red and buff strata exposed on the walls
            var wall = WM.clamp(carve / 500, 0, 1), stra = 0.5 + 0.5 * Math.sin(e * 0.1 + n3(PX * f0 * 8, PY * f0 * 8, PZ * f0 * 8) * 2.5), cs = 0.82 + 0.3 * tn2 * f61, ck = WM.clamp(canyon * 0.55 + wall * 0.8, 0, 0.92);
            var cr_ = 168 + 38 * stra, cg_ = 92 + 48 * stra, cb_ = 60 + 32 * stra, pl = WM.smooth(0.5, 1, stra) * 0.6;
            r_ += ((cr_ + (226 - cr_) * pl) * cs - r_) * ck; g_ += ((cg_ + (196 - cg_) * pl) * cs - g_) * ck; b_ += ((cb_ + (150 - cb_) * pl) * cs - b_) * ck;
          }
          if (wet > 0.05) { // swamp: dark mossy ground, standing water and channels
            var bg = 0.5 + 0.5 * tn1;
            r_ += (62 + 26 * bg - r_) * wet * 0.55; g_ += (84 + 12 * bg - g_) * wet * 0.55; b_ += (56 + 4 * bg - b_) * wet * 0.55;
            var wp = 0.5 + 0.5 * tn2, mr = WM.smooth(0.02, 0.25, pool) * (1 - WM.smooth(0.35, 0.7, pool)) * 0.55 * wet, pw = WM.smooth(0.1, 0.5, pool) * 0.95;
            r_ += (96 - r_) * mr; g_ += (86 - g_) * mr; b_ += (58 - b_) * mr; r_ += (30 + 30 * wp - r_) * pw; g_ += (58 + 34 * wp - g_) * pw; b_ += (76 + 28 * wp - b_) * pw;
          }
          if (tund > 0.05) { // tundra: lichen mottle, polygon cracks, thaw ponds
            var lc = 0.5 + 0.5 * tn1, ts = 0.9 + 0.2 * tn2 * f61;
            r_ += ((120 + 30 * lc) * ts - r_) * tund * 0.5; g_ += ((118 + 22 * lc) * ts - g_) * tund * 0.5; b_ += ((96 + 12 * lc) * ts - b_) * tund * 0.5;
            var dk = 1 - 0.18 * tpat * tund * WM.smooth(0.7, 2.5, nk / 38 / kpp); r_ *= dk; g_ *= dk; b_ *= dk;
            r_ += (64 - r_) * tpond; g_ += (84 - g_) * tpond; b_ += (100 - b_) * tpond;
          }
          if (dune > 0.03) { var dl = 1 + 0.3 * (dpat - 0.5) * dune * fdn; r_ *= dl * (1 + 0.06 * dpat * dune * fdn); g_ *= dl; b_ *= dl * (1 - 0.1 * dpat * dune * fdn); }
          if (volcw > 0.3) { var vk = WM.smooth(0.55, 1, volcw + 0.3 * tn1) * 0.6; r_ += (52 - r_) * vk; g_ += (44 - g_) * vk; b_ += (42 - b_) * vk; }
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
