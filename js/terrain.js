/* CPU twin of the GPU terrain shader (glmap.js). Anything drawn as vectors over the map (rivers, roads) has to agree with
   the ground the shader draws, so this reproduces its elevation exactly: the same 256x256 value-noise lattice (same RNG
   seed, same trilinear-by-bilinear trick), the same rotated octaves, and the same hill, valley, canyon and river-valley
   terms. With it, a river can be placed in the lowest line of the detailed terrain and a road can contour round a slope
   instead of going over it.
   It is the app's one ground model: rivers and roads are refined on it, towns stand on WM.Terrain.ground (its finest
   form), and the CPU map (detail.js) draws it at each pixel's scale, with the shader's zoom fades, so the map looks
   the same with or without WebGL2.
   Fixed-detail for lines by design: they read it at a set octave count (about 1.5 km features), so refined lines do
   not change with zoom. */
'use strict';
WM.Terrain = {};

WM.Terrain.lattice = function () {
  if (WM.Terrain._lat) return WM.Terrain._lat;
  var n = 256, r1 = new Uint8Array(n * n), r2 = new Uint8Array(n * n), rng = WM.RNG('glmap-noise'), i, x, y;
  for (i = 0; i < n * n; i++) { r1[i] = Math.floor(rng() * 256); r2[i] = Math.floor(rng() * 256); }
  var d = new Float32Array(n * n * 4);
  for (y = 0; y < n; y++) for (x = 0; x < n; x++) {
    var o = (y * n + x) * 4, s = ((y + 17) % n) * n + (x + 37) % n;
    d[o] = r1[y * n + x] / 255; d[o + 1] = r1[s] / 255; d[o + 2] = r2[y * n + x] / 255; d[o + 3] = r2[s] / 255;
  }
  return (WM.Terrain._lat = d);
};

// value noise in [-1, 1], identical to the shader's vn()
WM.Terrain.vn = function (x, y, z) {
  var D = WM.Terrain._D || (WM.Terrain._D = WM.Terrain.lattice());
  var ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  // i & 255 is the shader's mod(i, 256) for any integer the map can reach (|i| < 2^31), without three divisions
  var zm = iz & 255, tx = ((ix & 255) + 37 * zm) & 255, ty = ((iy & 255) + 17 * zm) & 255, tx1 = (tx + 1) & 255, ty1 = (ty + 1) & 255;
  var o00 = (ty * 256 + tx) * 4, o10 = (ty * 256 + tx1) * 4, o01 = (ty1 * 256 + tx) * 4, o11 = (ty1 * 256 + tx1) * 4;
  var a =D[o00] * (1 - fx) * (1 - fy) + D[o10] * fx * (1 - fy) + D[o01] * (1 - fx) * fy + D[o11] * fx * fy;
  var b = D[o00 + 1] * (1 - fx) * (1 - fy) + D[o10 + 1] * fx * (1 - fy) + D[o01 + 1] * (1 - fx) * fy + D[o11 + 1] * fx * fy;
  return (a + (b - a) * fz) * 2 - 1;
};

// the same lattice read as two noise values at once (the shader's vn2: the second pair of channels)
WM.Terrain.vn2 = function (x, y, z) {
  var D = WM.Terrain._D || (WM.Terrain._D = WM.Terrain.lattice());
  var ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  var zm = iz & 255, tx = ((ix & 255) + 37 * zm) & 255, ty = ((iy & 255) + 17 * zm) & 255, tx1 = (tx + 1) & 255, ty1 = (ty + 1) & 255;
  var o00 = (ty * 256 + tx) * 4, o10 = (ty * 256 + tx1) * 4, o01 = (ty1 * 256 + tx) * 4, o11 = (ty1 * 256 + tx1) * 4, w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
  var r = D[o00] * w00 + D[o10] * w10 + D[o01] * w01 + D[o11] * w11, gg = D[o00 + 1] * w00 + D[o10 + 1] * w10 + D[o01 + 1] * w01 + D[o11 + 1] * w11;
  var b = D[o00 + 2] * w00 + D[o10 + 2] * w10 + D[o01 + 2] * w01 + D[o11 + 2] * w11, al = D[o00 + 3] * w00 + D[o10 + 3] * w10 + D[o01 + 3] * w01 + D[o11 + 3] * w11;
  return [(r + (gg - r) * fz) * 2 - 1, (b + (al - b) * fz) * 2 - 1];
};

/* The simulation cell that colours a point, exactly as the GPU picks it close in: the point is moved by a five-octave
   domain warp (the same distance on the ground east-west as north-south), the nearest cell centre is taken, and if
   that cell's land status disagrees with the point's (a lake or sea cell under dry ground, say) the nearest cell that
   agrees within two cells is used. So a lake's shore, a forest's edge or a desert's margin falls in the same place for
   a town built on the ground as on the map. land: whether the point itself is land (elevation above sea level). */
WM.Terrain.cellOf = function (W, lat, lon, land, warp, woct) {
  var g = W.grid, GW = g.W, GH = g.H, det = W._det, vn2 = WM.Terrain.vn2, f0 = GW / (2 * Math.PI) * 0.75;
  var fx = (lon / (2 * Math.PI) + 0.5) * GW - 0.5, fy = WM.clamp((0.5 - lat / Math.PI) * GH - 0.5, 0, GH - 1.001);
  // warp and woct, as the shader fades them in with zoom (the strength and the octave count); left out, the full warp
  var cl = Math.cos(lat), qx = cl * Math.cos(lon) * f0 * 1.6, qy = cl * Math.sin(lon) * f0 * 1.6, qz = Math.sin(lat) * f0 * 1.6, wa = warp === undefined ? 0.6 : 0.6 * warp, wx = 0, wy = 0;
  for (var k = 0; k < 5; k++) {
    var wk = woct === undefined ? 1 : Math.min(1, Math.max(0, woct - k)); if (wk <= 0) break;
    var d = vn2(qx + 11.1 + k * 5.3, qy + 3.3, qz + 5.5); wx += wa * wk * d[0]; wy += wa * wk * d[1];
    var nx = -0.8 * qy - 0.6 * qz, ny = 0.8 * qx + 0.36 * qy - 0.48 * qz, nz = 0.6 * qx - 0.48 * qy + 0.64 * qz; qx = nx * 2.4; qy = ny * 2.4; qz = nz * 2.4; wa *= 0.48;
  }
  var tx = fx + wx / Math.max(0.03, cl), ty = WM.clamp(fy + wy, 0, GH - 1.001), cx = Math.floor(tx + 0.5), cy = WM.clamp(Math.floor(ty + 0.5), 0, GH - 1);
  var wrap = function (x) { return ((x % GW) + GW) % GW; }, want = land ? 1 : 0, cell = cy * GW + wrap(cx);
  if (det.land[cell] !== want) {
    var bd = 1e9, bc = cell;
    for (var dy = -2; dy <= 2; dy++) { var yy = cy + dy; if (yy < 0 || yy >= GH) continue;
      for (var dx = -2; dx <= 2; dx++) { var c2 = yy * GW + wrap(cx + dx); if (det.land[c2] !== want) continue; var ddx = cx + dx - tx, ddy = yy - ty, dd = ddx * ddx + ddy * ddy; if (dd < bd) { bd = dd; bc = c2; } } }
    cell = bc;
  }
  return cell;
};

// bilinear read of a 4-channel cell field at a point on the world, the way the shader does it
WM.Terrain.cellAt = function (g, lat, lon) {
  var GW = g.W, GH = g.H, fx = (lon / (2 * Math.PI) + 0.5) * GW - 0.5, fy = WM.clamp((0.5 - lat / Math.PI) * GH - 0.5, 0, GH - 1.001);
  var x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  x0 = ((x0 % GW) + GW) % GW; var x1 = (x0 + 1) % GW, y1 = y0 + 1;
  return { c00: y0 * GW + x0, c10: y0 * GW + x1, c01: y1 * GW + x0, c11: y1 * GW + x1, w00: (1 - tx) * (1 - ty), w10: tx * (1 - ty), w01: (1 - tx) * ty, w11: tx * ty };
};

/* Elevation (m) at a point. oct = octaves of relief (6.5 is about 1.5 km features on a 6000 km world).
   withRivers adds the river-valley term (a world must have been given a raster by WM.Terrain.setRivers); full adds the
   finest landform terms (dunes, swamp pools, tundra) as the GPU draws them close in.
   kpp (km per pixel), when given, fades those terms out with distance as the shader does, for a map drawn at that
   scale; without it the ground is the one seen close in, which is what a town stands on.
   info, when given, is filled with the terms a painter colours by: the landform weights, the relief noise (sum), the
   ridging, the carving, the drainage line (vly), and the dune, pool and tundra patterns. */
WM.Terrain.height = function (W, lat, lon, oct, withRivers, full, info, kpp) {
  // the four cells about the point and their bilinear weights (WM.Terrain.cellAt, inline: this runs per pixel)
  var g = W.grid, det = W._det, E = W.elev, F = det.form, GW = g.W, GH = g.H;
  var fx = (lon / (2 * Math.PI) + 0.5) * GW - 0.5, fy = WM.clamp((0.5 - lat / Math.PI) * GH - 0.5, 0, GH - 1.001);
  var x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  x0 = ((x0 % GW) + GW) % GW; var x1 = (x0 + 1) % GW, y1 = y0 + 1;
  var c00 = y0 * GW + x0, c10 = y0 * GW + x1, c01 = y1 * GW + x0, c11 = y1 * GW + x1, w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
  var eb = E[c00] * w00 + E[c10] * w10 + E[c01] * w01 + E[c11] * w11, rough = det.rough[c00] * w00 + det.rough[c10] * w10 + det.rough[c01] * w01 + det.rough[c11] * w11;
  var rg = det.ridge[c00] * w00 + det.ridge[c10] * w10 + det.ridge[c01] * w01 + det.ridge[c11] * w11;
  var hills = (F[c00 * 4] * w00 + F[c10 * 4] * w10 + F[c01 * 4] * w01 + F[c11 * 4] * w11) * (1 - rg * 0.8), canyon = F[c00 * 4 + 1] * w00 + F[c10 * 4 + 1] * w10 + F[c01 * 4 + 1] * w01 + F[c11 * 4 + 1] * w11;
  var wet = F[c00 * 4 + 2] * w00 + F[c10 * 4 + 2] * w10 + F[c01 * 4 + 2] * w01 + F[c11 * 4 + 2] * w11, tund = F[c00 * 4 + 3] * w00 + F[c10 * 4 + 3] * w10 + F[c01 * 4 + 3] * w01 + F[c11 * 4 + 3] * w11;
  var rvw = withRivers ? WM.Terrain.riverAt(W, lat, lon) : 0;
  var cl = Math.cos(lat), PX = cl * Math.cos(lon), PY = cl * Math.sin(lon), PZ = Math.sin(lat), f0 = g.W / (2 * Math.PI) * 0.75, datum = W.datum || 0, vn = WM.Terrain.vn;
  var qx = PX * f0, qy = PY * f0, qz = PZ * f0, a = 1, sum = 0, k;
  for (k = 0; k < 12; k++) {
    var wk = Math.min(1, Math.max(0, oct - k)); if (wk <= 0) break;
    var nn = vn(qx + k * 31.17, qy + k * 17.31, qz + k * 7.13);
    if (rg > 0.02) nn = nn * (1 - rg) + (0.55 - Math.abs(nn)) * 1.8 * rg;
    var am = a * (1 - 0.8 * wet - 0.5 * tund) * (1 + (k < 2 ? 0.3 : -0.5) * hills);
    sum += am * nn * wk; a *= 0.63;
    var nx = -0.8 * qy - 0.6 * qz, ny = 0.8 * qx + 0.36 * qy - 0.48 * qz, nz = 0.6 * qx - 0.48 * qy + 0.64 * qz; qx = nx * 2.03; qy = ny * 2.03; qz = nz * 2.03;
  }
  var e = eb + rough * sum * 0.9 * (1 + 1.1 * hills), carve = 0, sm = WM.smooth, vly = 0;
  var nk = g.R / f0; // the shader's fade of a fine term at this scale: FD(fr) = sm(0.7, 2.5, nk / fr / kpp)
  if ((hills > 0.05 || rg > 0.1) && !(kpp >= 30)) {
    var vw = 0.25 * vn(PX * f0 * 5, PY * f0 * 5, PZ * f0 * 5);
    vly = 1 - Math.abs(vn(PX * f0 * 2.6 + 3.1 + vw, PY * f0 * 2.6 + 7.7 + vw, PZ * f0 * 2.6 + 1.9 + vw));
    carve += (hills * 0.45 + rg * 0.6) * rough * 0.8 * Math.pow(vly, 6);
  }
  if (canyon > 0.03) {
    var cx = PX * f0 * 1.3, cy = PY * f0 * 1.3, cz = PZ * f0 * 1.3, cw = vn(cx * 2.7 + 7, cy * 2.7 + 3, cz * 2.7 + 1) * 0.3;
    var d1 = 1 - Math.abs(vn(cx + cw, cy, cz + cw)), rx = -0.8 * cy - 0.6 * cz, ry = 0.8 * cx + 0.36 * cy - 0.48 * cz, rz = 0.6 * cx - 0.48 * cy + 0.64 * cz;
    var d2 = 1 - Math.abs(vn(rx * 2.9 + 1 + cw, ry * 2.9 + 4 + cw, rz * 2.9 + 6 + cw));
    var slot = sm(0.84, 0.99, d1) + 0.55 * sm(0.88, 0.99, d2) * sm(0.55, 0.9, d1), rim = sm(0.6, 0.86, d1) + 0.35 * sm(0.7, 0.92, d2);
    var stp = 150 + 110 * vn(PX * f0 * 0.7 + 2, PY * f0 * 0.7 + 2, PZ * f0 * 0.7 + 2), te = (e - datum) / stp, fl = Math.floor(te);
    e = e + (((fl + sm(0.55, 0.95, te - fl)) * stp + datum) - e) * canyon * 0.75;
    carve += canyon * (260 * rim + 820 * Math.min(slot, 1));
  }
  if (rvw > 0.01) { // river valleys: a flat floor near the sea, a deeper cut in the hills
    var hiV = Math.max(0, eb - datum);
    e = e + (eb - e) * rvw * (1 - sm(300, 900, hiV)) * 0.65;
    carve += rvw * (25 + 260 * sm(150, 2200, hiV));
  }
  var fl0 = Math.min(e, Math.max(eb * 0.4, datum + 3)); e = Math.max(e - carve, fl0);
  if (info) { info.hills = hills; info.canyon = canyon; info.wet = wet; info.tund = tund; info.rvw = rvw; info.pool = 0; info.base = eb; info.sum = sum; info.rg = rg; info.carve = carve; info.vly = vly; info.dune = 0; info.dpat = 0.5; info.c00 = c00; info.c10 = c10; info.c01 = c01; info.c11 = c11; info.w00 = w00; info.w10 = w10; info.w01 = w01; info.w11 = w11; info.fdn = 0; info.tpat = 0; info.tpond = 0; }
  if (!full) return e;
  // the finest landform terms, at full detail (as the GPU draws them once zoomed in): dune crests, swamp pools and
  // channels, tundra hummocks and thaw ponds. They move the shoreline in dunes and marshes, so a town needs them.
  var G = det.form2, dune = G[c00 * 4] * w00 + G[c10 * 4] * w10 + G[c01 * 4] * w01 + G[c11 * 4] * w11, f = f0;
  if (info) info.dune = dune;
  if (dune > 0.03) {
    var ph = (PX * 0.62 + PY * 0.31 + PZ * 0.72) * f * 240 + vn(PX * f * 0.9 + 5, PY * f * 0.9 + 2, PZ * f * 0.9 + 8) * 70 + vn(PX * f * 6 + 1, PY * f * 6 + 6, PZ * f * 6 + 2) * 11 + vn(PX * f * 24, PY * f * 24, PZ * f * 24) * 2.5;
    var dh = 0.35 + 0.65 * sm(-0.5, 0.6, vn(PX * f * 4 + 7, PY * f * 4 + 7, PZ * f * 4 + 3)), dp = 0.5 + 0.5 * Math.sin(ph); dp = dp * dp * (3 - 2 * dp); dp = 0.5 + (dp - 0.5) * dh;
    if (kpp) { var fdn = sm(2, 6, 1.8 / kpp); e += dune * fdn * 38 * (dp - 0.5); if (info) info.fdn = fdn; }
    else { e += dune * 38 * (dp - 0.5); if (info) info.fdn = 1; }
    if (info) info.dpat = dp;
  }
  if (wet > 0.05) {
    var rx2 = (-0.8 * PY - 0.6 * PZ) * f * 31, ry2 = (0.8 * PX + 0.36 * PY - 0.48 * PZ) * f * 31, rz2 = (0.6 * PX - 0.48 * PY + 0.64 * PZ) * f * 31;
    var pn = vn(PX * f * 11 + 8, PY * f * 11 + 2, PZ * f * 11 + 5) * 0.65 + vn(rx2, ry2, rz2) * 0.35, cw2 = 0.3 * vn(PX * f * 21, PY * f * 21, PZ * f * 21);
    var cn = Math.abs(vn(PX * f * 7 + 1 + cw2, PY * f * 7 + 9 + cw2, PZ * f * 7 + 3 + cw2));
    var pool = Math.max(sm(-0.02, -0.28, pn) * 0.9, (1 - sm(0, 0.07, cn)) * 0.8) * sm(0.1, 0.6, wet); if (kpp) pool *= sm(0.7, 2.5, nk / 11 / kpp);
    e -= pool * 4; if (info) info.pool = pool;
  }
  if (tund > 0.05) {
    var tp = sm(0.52, 0.66, vn(PX * f * 17 + 9, PY * f * 17 + 3, PZ * f * 17 + 3)) * sm(0.1, 0.5, tund); if (kpp) tp *= sm(0.7, 2.5, nk / 17 / kpp);
    e += tund * (5 * vn(PX * f * 75, PY * f * 75, PZ * f * 75) - 6 * tp);
    if (info) { info.tpond = tp; info.tpat = 1 - sm(0, 0.1, Math.abs(vn(PX * f * 38 + 4, PY * f * 38 + 4, PZ * f * 38 + 4))); }
  }
  return e;
};
// the ground exactly as the GPU draws it at its finest: all twelve octaves, river valleys and the finest landform terms.
// Everything built on the surface (towns, their streets and shores) stands on this.
WM.Terrain.ground = function (W, lat, lon, info) { return WM.Terrain.height(W, lat, lon, 12, true, true, info); };

/* River proximity raster. Rivers are drawn into an equirectangular grid as soft strokes whose width grows with
   discharge, and the GPU gets the same grid as a texture, so the valley it carves lies exactly where the vector river
   runs. The strokes are rasterised here in plain JavaScript (antialiased capsules, each batch of equal width laid over
   the last as a canvas would: v += (1 - v) * alpha * coverage), so the raster needs no DOM and is the same in the
   browser and the headless harness. Values are kept in 1/255 steps, the precision of the GPU texture, so the CPU twin
   and the shader read identical valleys. W._rvr = { w, h, a: Float32Array, u8: Uint8Array }. */
WM.Terrain.RW = 4096; WM.Terrain.RH = 2048;
WM.Terrain.setRivers = function (W, lines) {
  var w = WM.Terrain.RW, h = WM.Terrain.RH, val = new Float32Array(w * h), cov = new Float32Array(w * h), touched = new Int32Array(1 << 20), nt = 0;
  var kmPx = 2 * Math.PI * W.grid.R / w; // km per raster pixel at the equator
  var stamp = function (x0, y0, x1, y1, r) { // coverage of a capsule of radius r (pixels), 1 px antialiased edge
    var xa = Math.floor(Math.min(x0, x1) - r - 1), xb = Math.ceil(Math.max(x0, x1) + r + 1), ya = Math.max(0, Math.floor(Math.min(y0, y1) - r - 1)), yb = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + r + 1));
    var dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1e-9;
    for (var y = ya; y <= yb; y++) for (var x = xa; x <= xb; x++) {
      var px = x + 0.5, py = y + 0.5, t = WM.clamp(((px - x0) * dx + (py - y0) * dy) / L2, 0, 1), ex = px - (x0 + dx * t), ey = py - (y0 + dy * t);
      var c = WM.clamp(r + 0.5 - Math.sqrt(ex * ex + ey * ey), 0, 1); if (c <= 0) continue;
      var k = y * w + ((x % w) + w) % w;
      if (cov[k] === 0) { if (nt >= touched.length) { var t2 = new Int32Array(touched.length * 2); t2.set(touched); touched = t2; } touched[nt++] = k; }
      if (c > cov[k]) cov[k] = c;
    }
  };
  [[3.2, 0.22], [1.6, 0.4], [0.8, 0.7]].forEach(function (pass) {
    var scale = pass[0], alpha = pass[1], buckets = {};
    lines.forEach(function (ln) {
      var L = ln.lat.length, px = 0, py = 0, has = false;
      for (var n = 0; n < L; n += (n + 4 < L ? 4 : 1)) { // the raster is soft and coarse, so every fourth vertex is plenty
        var x = (ln.lon[n] / (2 * Math.PI) + 0.5) * w, y = (0.5 - ln.lat[n] / Math.PI) * h;
        if (has && Math.abs(x - px) < w / 2) {
          var wide = Math.round((WM.clamp(Math.sqrt(ln.v[n]) * 0.0045 / kmPx, 0, 12) * scale + scale * 2.2 + 1) * 2) / 2, sb = ln.ord ? (ln.ord[n] >= 4 ? 2 : ln.ord[n] >= 2 ? 1 : 0) : 1, key = wide + ':' + sb;
          (buckets[key] || (buckets[key] = { w: wide, s: sb, a: [] })).a.push(px, py, x, y);
        }
        px = x; py = y; has = true;
      }
    });
    Object.keys(buckets).sort().forEach(function (k) {
      var bk = buckets[k], al = alpha * (0.6 + 0.2 * bk.s), r = bk.w / 2;
      nt = 0;
      for (var m = 0; m < bk.a.length; m += 4) stamp(bk.a[m], bk.a[m + 1], bk.a[m + 2], bk.a[m + 3], r);
      for (var q = 0; q < nt; q++) { var i = touched[q]; val[i] += (1 - val[i]) * al * cov[i]; cov[i] = 0; }
    });
  });
  var a = new Float32Array(w * h), u8 = new Uint8Array(w * h);
  for (var i = 0; i < w * h; i++) { var b = Math.round(val[i] * 255); u8[i] = b; a[i] = b / 255; }
  W._rvr = { w: w, h: h, a: a, u8: u8 };
};
WM.Terrain.riverAt = function (W, lat, lon) {
  var R = W._rvr; if (!R) return 0;
  var x = (lon / (2 * Math.PI) + 0.5) * R.w - 0.5, y = WM.clamp((0.5 - lat / Math.PI) * R.h - 0.5, 0, R.h - 1.001), x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0;
  x0 = ((x0 % R.w) + R.w) % R.w; var x1 = (x0 + 1) % R.w, a = R.a;
  return a[y0 * R.w + x0] * (1 - tx) * (1 - ty) + a[y0 * R.w + x1] * tx * (1 - ty) + a[(y0 + 1) * R.w + x0] * (1 - tx) * ty + a[(y0 + 1) * R.w + x1] * tx * ty;
};
