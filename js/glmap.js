/* GPU map renderer (WebGL2), built around a tile cache so exploring is smooth even on small integrated GPUs.
   1. Terrain tiles (256x256, world-space, power-of-two detail levels, kept in GPU texture arrays with LRU eviction):
      interpolate the simulation fields, add fractal sub-grid relief with as many octaves as the level can show,
      re-derive the coastline, pick categorical colours through an organic domain warp, and for the satellite view lay
      down snow, ice, sea colour and human land use at its real extent: field parcels where the crops are, pasture,
      plantation clear-cuts, towns inside their built-up footprint with street blocks and industrial districts, and
      open-pit mines. This is the expensive part, and each tile is made once.
   2. Every frame, one cheap pass per screen pixel reads the two cached levels that bracket the zoom, blends them by
      fractional level (detail never pops), and shades: hillshade from the tiles' detailed elevation, bare rock on steep
      slopes, polity borders. Panning and zooming over cached ground therefore costs the same at any zoom.
   Settlements that have their own town map are painted into the satellite tiles they cover as each tile is made
   (atlas.js, paintTile: the town drawn through the tile's own map from town cells to texels, then laid over the
   tile's colour), so a town is shaded, cached and zoomed with the ground it stands on; a town that changes drops the
   tiles over it (dropCap).
   Missing tiles are made a few per frame, nearest the centre first, with the parent level standing in; at rest the
   cache fills ahead of the user (next level in, ring around the view). detail.js stays as the fallback without
   WebGL2, and for the dossier's map snapshots. */
'use strict';
WM.GLMap = function (canvas) {
  var gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('WebGL2 is not available');
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('float render targets are not available');
  this.gl = gl; this.cv = canvas; this.tex = {};
  this.p1s = {}; // terrain-pass variants, compiled on first use (each layer only carries the code it needs)
  this.variant('sat');
  this.vao = gl.createVertexArray();
  this.lut = this.makeLUT();
  this.makeNoise();
  var self = this;
  canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); self.lost = true; });
};
WM.GLMap.LAYER = { satellite: 'sat', elevation: 'elev', plates: 'cat', koppen: 'cat', biome: 'cat', rock: 'cat', soil: 'cat', landuse: 'cat', political: 'pol', culture: 'pol' };
WM.GLMap.DEFS = {
  sat: '#define SAT\n#define CATLAYER true\n#define SMOOTHCOL (uWarp <= 0.0)',
  satlu: '#define SAT\n#define LU\n#define CATLAYER true\n#define SMOOTHCOL (uWarp <= 0.0)',
  elev: '#define ELEV\n#define CATLAYER false\n#define SMOOTHCOL false',
  pol: '#define POL\n#define CATLAYER true\n#define SMOOTHCOL false',
  cat: '#define CATLAYER true\n#define SMOOTHCOL false',
  smooth: '#define SMOOTH\n#define CATLAYER false\n#define SMOOTHCOL true'
};
WM.GLMap.LU_KM = [2.5, 6]; // km per pixel: pixel-level land use fully shown below the first, cell averages above the second
WM.GLMap.prototype.variant = function (k) {
  return this.p1s[k] || (this.p1s[k] = this.program(WM.GLMap.VS, WM.GLMap.FS1.replace('%DEFS%', WM.GLMap.DEFS[k])));
};
WM.GLMap.prototype.program = function (vs, fs) {
  var gl = this.gl, p = gl.createProgram();
  [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(function (s) {
    var sh = gl.createShader(s[0]); gl.shaderSource(sh, s[1]); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(sh));
    gl.attachShader(p, sh);
  });
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
  var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (var i = 0; i < n; i++) { var info = gl.getActiveUniform(p, i), name = info.name.replace(/\[0\]$/, ''); u[name] = gl.getUniformLocation(p, info.name); }
  return { p: p, u: u };
};
WM.GLMap.prototype.texture = function (name, w, h, fmt, data, linear) {
  var gl = this.gl, t = this.tex[name];
  var F = fmt === 'f32' ? [gl.RGBA32F, gl.RGBA, gl.FLOAT] : fmt === 'r8' ? [gl.R8, gl.RED, gl.UNSIGNED_BYTE] : [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE];
  if (!t || t.w !== w || t.h !== h || t.fmt !== fmt) {
    if (t) gl.deleteTexture(t.t);
    t = this.tex[name] = { t: gl.createTexture(), w: w, h: h, fmt: fmt };
    gl.bindTexture(gl.TEXTURE_2D, t.t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, F[0], w, h);
    var flt = linear ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, flt); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, flt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, fmt === 'r8' ? gl.REPEAT : gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  } else gl.bindTexture(gl.TEXTURE_2D, t.t);
  if (data) { gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, F[1], F[2], data); }
  return t;
};
// colour ramps for the elevation layer: row 0 land (0..6000 m above datum), row 1 sea (-8000..0 m)
WM.GLMap.prototype.makeLUT = function () {
  var d = new Uint8Array(256 * 2 * 4), R = WM.Render.RAMPS;
  for (var x = 0; x < 256; x++) {
    var a = WM.Render.ramp(R.land, x / 255 * 6000), b = WM.Render.ramp(R.ocean, -8000 + x / 255 * 8000);
    for (var k = 0; k < 3; k++) { d[x * 4 + k] = a[k]; d[(256 + x) * 4 + k] = b[k]; }
    d[x * 4 + 3] = 255; d[(256 + x) * 4 + 3] = 255;
  }
  return this.texture('lut', 256, 2, 'u8', d, true);
};

// Noise source: a 256x256 RGBA texture holding two random lattices (R, B) and the same lattices shifted by (37, 17)
// (G, A). Treating z as an offset of (37, 17) per layer, one bilinear fetch returns two neighbouring z-layers at once,
// so 3D value noise costs a single 2D texture read (a full-rate operation even on small integrated GPUs). With the
// fractional coordinate smoothstepped the result is C1-continuous, so hillshading shows no facets.
WM.GLMap.prototype.makeNoise = function () {
  var gl = this.gl, n = 256, r1 = new Uint8Array(n * n), r2 = new Uint8Array(n * n), rng = WM.RNG('glmap-noise'), i, x, y;
  for (i = 0; i < n * n; i++) { r1[i] = Math.floor(rng() * 256); r2[i] = Math.floor(rng() * 256); }
  var d = new Uint8Array(n * n * 4);
  for (y = 0; y < n; y++) for (x = 0; x < n; x++) {
    var o = (y * n + x) * 4, s = ((y + 17) % n) * n + (x + 37) % n;
    d[o] = r1[y * n + x]; d[o + 1] = r1[s]; d[o + 2] = r2[y * n + x]; d[o + 3] = r2[s];
  }
  var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, n, n);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, d);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  this.noise = t;
};

/* ---------- per-world data ---------- */
// the town sites as a texture; a town in `skip` (cells) is not painted procedurally, because its own settlement map is
// painted into the tiles instead (atlas.js), so the surface shows the town's real built area and nothing else
WM.GLMap.prototype.setSiteSkip = function (skip) {
  var g = this.W.grid, sites = this.sites || [], ns = sites.length, S = new Float32Array(ns * 2 * 4);
  sites.forEach(function (s, n) {
    var p = s.p || [g.x[s.cell], g.y[s.cell], g.z[s.cell]];
    S[n * 4] = p[0]; S[n * 4 + 1] = p[1]; S[n * 4 + 2] = p[2]; S[n * 4 + 3] = s.kind === 1 && skip && skip[s.cell] ? 0 : s.r;
    S[(ns + n) * 4] = s.kind; S[(ns + n) * 4 + 1] = s.ind; S[(ns + n) * 4 + 2] = s.rank; S[(ns + n) * 4 + 3] = 0;
  });
  this.texture('sites', ns, 2, 'f32', S);
};
WM.GLMap.prototype.setWorld = function (W) {
  var g = W.grid, N = g.N, P = W.sim, det = WM.Field.prep(W), i;
  this.W = W; this.GW = g.W; this.GH = g.H;
  // terrain: elevation, sub-grid roughness, ridge weight, glacier mask
  var terr = new Float32Array(N * 4);
  for (i = 0; i < N; i++) { terr[i * 4] = W.elev[i]; terr[i * 4 + 1] = det.rough[i]; terr[i * 4 + 2] = det.ridge[i]; terr[i * 4 + 3] = det.glac[i]; }
  this.texture('terr', g.W, g.H, 'f32', terr);
  var fm = new Float32Array(N * 4), fm2 = new Float32Array(N * 4);
  fm.set(det.form); fm2.set(det.form2);
  this.texture('form', g.W, g.H, 'f32', fm); this.texture('form2', g.W, g.H, 'f32', fm2);
  this.texture('rvr', W._rvr.w, W._rvr.h, 'r8', W._rvr.u8, true); // river proximity raster (valleys, floodplains)
  // flags: 1 land, 2 lake, 4 ice sheet, 8 sea ice, 16 ice biome
  var fl = this.flags = new Uint8Array(N);
  for (i = 0; i < N; i++) fl[i] = det.land[i] | (WM.isLake(W.lake[i]) ? 2 : 0) | (W.ice[i] === 2 ? 4 : 0) | (W.ice[i] === 1 ? 8 : 0) | (W.biome[i] === 4 ? 16 : 0);
  // sites: towns (footprint from population and tech) and open-pit mines
  var sites = [];
  // a town stands on its site (the dry ground nearest its cell's centre: WM.Field.prep), as its roads and its own map do
  (W.cities || []).forEach(function (c, n) { var st = det.sites[n], cl = Math.cos(st[0]); sites.push({ cell: c.cell, p: [cl * Math.cos(st[1]), cl * Math.sin(st[1]), Math.sin(st[0])], r: WM.Field.townRadiusKm(c.pop, P.tech), kind: 1, ind: c.pop > 2e5 && P.tech >= 2 && n < 6 ? 1 : 0, rank: n }); });
  (W.mines || []).forEach(function (m) { sites.push({ cell: m.cell, r: 0.8 + Math.min(4, Math.sqrt(m.out / 4000)), kind: 2, ind: 0, rank: 0 }); });
  if (!sites.length) sites.push({ cell: 0, r: 0, kind: 0, ind: 0, rank: 0 });
  this.sites = sites; this.setSiteSkip(null);
  // aux: month temperature (snow, pack ice, crop season), owner, nearest town (+1), nearest mine (+1)
  var aux = this.aux = new Float32Array(N * 4), townD = new Float32Array(N).fill(1e9), mineD = new Float32Array(N).fill(1e9), cellKm = g.dyKm;
  for (i = 0; i < N; i++) aux[i * 4 + 1] = W.owner ? W.owner[i] : -1;
  sites.forEach(function (s, n) {
    if (!s.kind) return;
    var reach = s.r * (s.ind ? 2.1 : 1.4) + 2, cy = Math.floor(s.cell / g.W), cx = s.cell % g.W, ry = Math.ceil(reach / cellKm) + 1;
    for (var dy = -ry; dy <= ry; dy++) {
      var yy = cy + dy; if (yy < 0 || yy >= g.H) continue;
      var rx = Math.min(g.W >> 1, Math.ceil(reach / g.dxKm[yy]) + 1);
      for (var dx = -rx; dx <= rx; dx++) {
        var j = yy * g.W + ((cx + dx) % g.W + g.W) % g.W, d = g.gc(s.cell, j) - s.r;
        if (s.kind === 1 && d < townD[j]) { townD[j] = d; aux[j * 4 + 2] = n + 1; }
        if (s.kind === 2 && d < mineD[j]) { mineD[j] = d; aux[j * 4 + 3] = n + 1; }
      }
    }
  });
  this.auxMonth = null;
  // sea colour inputs: annual temperature, cold upwelling, plankton strength and colour
  var pal = WM.Surface.palette(W, P), sea = new Float32Array(N * 4), plk = new Uint8Array(N * 4);
  var hsl = function (h, s, l) { return WM.Render.hslToRgb('hsl(' + Math.round(((h % 360) + 360) % 360) + ',' + Math.round(s * 100) + '%,' + Math.round(l * 100) + '%)'); };
  var mic = hsl(pal.microbe[1], 0.55, 0.32), nat = hsl(pal.native[1], 0.5, 0.3);
  for (i = 0; i < N; i++) {
    if (det.land[i]) continue;
    sea[i * 4] = W.tempAnn[i]; sea[i * 4 + 1] = W.currents ? WM.clamp(-W.currents[i] / 4, 0, 1) : 0;
    var K = 0, pc = [0, 0, 0];
    if (pal.bios !== 'none' && P.hasOceans) {
      K = (pal.bios === 'remnant' ? 0.3 : 0.45) * (pal.bios === 'microbial' ? 1.4 : 1);
      pc = pal.bios === 'microbial' ? mic : WM.Surface.terranShare(W, P, pal, i) > 0.5 ? [40, 110, 90] : nat;
    }
    sea[i * 4 + 2] = K; plk[i * 4] = pc[0]; plk[i * 4 + 1] = pc[1]; plk[i * 4 + 2] = pc[2];
  }
  this.texture('sea', g.W, g.H, 'f32', sea); this.texture('plk', g.W, g.H, 'u8', plk);
  this.texture('lu', g.W, g.H, 'u8', W.luMix || new Uint8Array(N * 4));
  this.haze = pal.haze; this.light = pal.light;
  this.ver = (this.ver || 0) + 1; if (this.tfbo) this.resetTiles();
};
// colours for the current layer (unshaded, one per cell); alpha carries the cell flags. For the satellite view, img is
// the natural cover and imgLU the same with each cell's land use blended in by area (used when zoomed out).
WM.GLMap.prototype.setBase = function (img, imgLU) {
  var N = this.flags.length, fl = this.flags, self = this;
  var up = function (name, src) {
    var key = name + 'Buf', d = self[key] && self[key].length === N * 4 ? self[key] : (self[key] = new Uint8Array(N * 4));
    d.set(src); for (var i = 0; i < N; i++) d[i * 4 + 3] = fl[i];
    self.texture(name, self.GW, self.GH, 'u8', d);
  };
  up('base', img); up('baseLU', imgLU || img);
  this.ver = (this.ver || 0) + 1; // cached tiles are now stale
};
WM.GLMap.prototype.setMonth = function (month) {
  if (this.auxMonth === month) return;
  var W = this.W, T = month >= 0 ? W.tempM[month] : W.tempAnn, aux = this.aux, N = T.length;
  for (var i = 0; i < N; i++) aux[i * 4] = T[i];
  this.texture('aux', this.GW, this.GH, 'f32', aux); this.auxMonth = month; this.ver = (this.ver || 0) + 1;
};

/* ---------- tile cache ---------- */
// Tiles are 256x256 texels: 252 of world plus a two-texel apron (so neighbour samples for hillshading never leave
// the tile). Level L divides the equirectangular world into
// 2^(L+1) x 2^L tiles. Each tile stores detailed elevation (R32F), colour (RGBA8) and flags + owner (RG8).
WM.GLMap.TS = 256; WM.GLMap.TW = 252; WM.GLMap.CAP = 96; WM.GLMap.PG = 64; WM.GLMap.LMAX = 13;
// the deepest level for a world: a texel no bigger than a canvas pixel at the deepest zoom (render.js, zmax), so a
// street is as sharp on a planet the size of the Earth as on a moon
WM.GLMap.prototype.lmax = function () { var R = this.W ? this.W.grid.R : 6400; return WM.clamp(Math.ceil(Math.log2(2 * Math.PI * R * 1000 / (WM.GLMap.TW * (WM.MapView.STREET || 0.08))) - 1), WM.GLMap.LMAX, 22); };
WM.GLMap.prototype.initAtlas = function () {
  var gl = this.gl, CAP = WM.GLMap.CAP, TS = WM.GLMap.TS;
  this.fLin = !!gl.getExtension('OES_texture_float_linear');
  var mk = function (fmt, lin) {
    var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, t); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, fmt, TS, TS, CAP);
    var f = lin ? gl.LINEAR : gl.NEAREST; gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  this.aE = mk(gl.RG16F, true); this.aC = mk(gl.RGBA8, true); this.aF = mk(gl.RG8, false);
  this.page = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.page);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R16I, WM.GLMap.PG, WM.GLMap.PG, 2);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  this.pageBuf = new Int16Array(WM.GLMap.PG * WM.GLMap.PG * 2);
  this.tfbo = gl.createFramebuffer();
  this.pR = this.program(WM.GLMap.VS, WM.GLMap.FSR);
  this.pO = this.program(WM.GLMap.VS, WM.GLMap.FSO);
  this.resetTiles();
};
WM.GLMap.prototype.resetTiles = function () {
  this.tiles = new Map(); this.free = []; for (var i = WM.GLMap.CAP - 1; i >= 0; i--) this.free.push(i); this.frame = 0;
};
// drop the cached tiles that reach a cap ([x, y, z, angular radius]) on the world; they are made again when next seen
// (the two level-0 tiles are made again at once, being the fallback of last resort)
WM.GLMap.prototype.dropCap = function (cap) {
  if (!this.tiles) return;
  var PI = Math.PI, la = Math.asin(WM.clamp(cap[2], -1, 1)), lo = Math.atan2(cap[1], cap[0]), r = cap[3], self = this;
  var la0 = la - r, la1 = la + r, dlo = Math.abs(la) + r >= PI / 2 ? PI : Math.asin(Math.min(1, Math.sin(r) / Math.max(1e-6, Math.cos(Math.abs(la) + r))));
  this.tiles.forEach(function (t, k) {
    var du = 1 / Math.pow(2, t.L + 1), dv = 1 / Math.pow(2, t.L), tla1 = (0.5 - t.ty * dv) * PI, tla0 = (0.5 - (t.ty + 1) * dv) * PI;
    if (tla1 < la0 || tla0 > la1) return;
    var tlo0 = (t.tx * du - 0.5) * 2 * PI, tlo1 = tlo0 + du * 2 * PI, mid = (tlo0 + tlo1) / 2, d = Math.abs(WM.wrapLon(lo - mid));
    if (d > (tlo1 - tlo0) / 2 + dlo + 1e-9) return;
    self.tiles.delete(k); self.free.push(t.layer);
  });
};
WM.GLMap.prototype.dropAll = function () { if (this.tiles) this.resetTiles(); };
// everything a tile's pixels depend on; any change empties the cache
WM.GLMap.prototype.signature = function (mv, borders) { return [mv.layer, mv.month, borders ? 1 : 0, this.ver || 0].join('|'); };
WM.GLMap.prototype.alloc = function () {
  if (this.free.length) return this.free.pop();
  var victim = null;
  this.tiles.forEach(function (t, k) { if (t.L > 0 && t.used < this.frame && (!victim || t.used < victim.t.used)) victim = { k: k, t: t }; }, this);
  if (!victim) return -1;
  this.tiles.delete(victim.k); return victim.t.layer;
};
WM.GLMap.prototype.genTile = function (mv, L, tx, ty, borders) {
  var layer = this.alloc(); if (layer < 0) return false;
  var gl = this.gl, W = this.W, g = W.grid, P = W.sim, PI = Math.PI, TS = WM.GLMap.TS;
  var du = 1 / Math.pow(2, L + 1), dv = 1 / Math.pow(2, L), cLat = (0.5 - (ty + 0.5) * dv) * PI;
  var texPerCell = 2 * Math.pow(2, L) * WM.GLMap.TW / g.W, kppT = 2 * PI * g.R * du / WM.GLMap.TW * Math.max(0.05, Math.cos(cLat));
  // tiles are made once, so they can afford full quality: relief octaves to just below a texel, a five-octave warp
  var oct = WM.clamp(Math.log2(Math.max(1, texPerCell)) + 1.4, 1.5, 17), key = WM.GLMap.LAYER[mv.layer] || 'smooth';
  if (key === 'sat' && kppT < WM.GLMap.LU_KM[1] * 1.25) key = 'satlu';
  var A = this.variant(key), u = A.u, T = this.tex, unit = 0;
  gl.bindFramebuffer(gl.FRAMEBUFFER, this.tfbo);
  gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.aE, 0, layer);
  gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, this.aC, 0, layer);
  gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, this.aF, 0, layer);
  gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
  gl.viewport(0, 0, TS, TS); gl.useProgram(A.p); gl.bindVertexArray(this.vao);
  var bind = function (name, t, target) { if (u[name] === undefined) return; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target || gl.TEXTURE_2D, t); gl.uniform1i(u[name], unit++); };
  // far satellite tiles use the land-use-averaged colours as their base; near tiles draw land use themselves
  bind('tTerr', T.terr.t); bind('tForm', T.form.t); bind('tForm2', T.form2.t); bind('tRvr', T.rvr.t); bind('tBase', (key === 'sat' ? T.baseLU : T.base).t); bind('tBaseLU', T.baseLU.t); bind('tAux', T.aux.t); bind('tSea', T.sea.t);
  bind('tPlk', T.plk.t); bind('tLU', T.lu.t); bind('tSites', T.sites.t); bind('tLUT', T.lut.t); bind('tNoise', this.noise);
  gl.uniform4f(u.uTile, tx * du, ty * dv, du, dv);
  // A deep tile is a few metres across, far below what 32-bit positions on the sphere can resolve. So the shader works
  // in offsets from the tile's centre, and everything absolute is done here in double precision: the centre itself
  // (latitude, longitude, their sines and cosines, the point on the sphere), and for each relief octave the noise
  // lattice point the centre falls on (the noise repeats every 256 lattice units, so it is passed modulo 256).
  var latC = (0.5 - (ty + 0.5) * dv) * PI, lonC = ((tx + 0.5) * du - 0.5) * 2 * PI, cA = Math.cos(latC), sA = Math.sin(latC), cO = Math.cos(lonC), sO = Math.sin(lonC);
  var P0 = [cA * cO, cA * sO, sA], ob = this.obBuf || (this.obBuf = new Float32Array(16 * 3)), F0 = g.W / (2 * PI) * 0.75, q = [P0[0] * F0, P0[1] * F0, P0[2] * F0];
  for (var k = 0; k < 16; k++) {
    var off = [k * 31.17, k * 17.31, k * 7.13];
    for (var c3 = 0; c3 < 3; c3++) { var z = q[c3] + off[c3]; ob[k * 3 + c3] = z - 256 * Math.floor(z / 256); }
    q = [(0 * q[0] - 0.8 * q[1] - 0.6 * q[2]) * 2.03, (0.8 * q[0] + 0.36 * q[1] - 0.48 * q[2]) * 2.03, (0.6 * q[0] - 0.48 * q[1] + 0.64 * q[2]) * 2.03]; // ROT (column-major, as in the shader) * q * 2.03
  }
  gl.uniform2f(u.uTC, latC, lonC); gl.uniform4f(u.uSC, cA, sA, cO, sO); gl.uniform3f(u.uP0, P0[0], P0[1], P0[2]); gl.uniform3fv(u.uOB, ob);
  gl.uniform2f(u.uGrid, g.W, g.H); gl.uniform1f(u.uRkm, g.R); gl.uniform1f(u.uDatum, W.datum || 0);
  gl.uniform1f(u.uOct, oct); gl.uniform1f(u.uWoct, WM.clamp(oct - 1, 1.5, 5));
  gl.uniform1f(u.uWarp, WM.clamp((texPerCell - 1.5) / 1.5, 0, 1)); gl.uniform2f(u.uLuK, WM.GLMap.LU_KM[0], WM.GLMap.LU_KM[1]); gl.uniform1f(u.uF0, g.W / (2 * PI) * 0.75);
  gl.uniform1f(u.uPress, P.pressure); gl.uniform1f(u.uTech, WM.clamp(Math.floor(P.tech), 0, 5)); gl.uniform1f(u.uMonth, mv.month);
  gl.uniform1i(u.uHasO, P.hasOceans ? 1 : 0); gl.uniform1i(u.uBorders, borders ? 1 : 0);
  gl.uniform1i(u.uSeaCities, P.seaCities ? 1 : 0); gl.uniform1i(u.uPolitical, mv.layer === 'political' ? 1 : 0);
  gl.uniform4f(u.uHaze, this.haze[0][0] / 255, this.haze[0][1] / 255, this.haze[0][2] / 255, this.haze[1]);
  gl.uniform3f(u.uLight, this.light[0], this.light[1], this.light[2]);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  if (mv.layer === 'satellite') this.paintTowns(L, tx, ty, layer, du, dv);
  this.tiles.set(L + '/' + tx + '/' + ty, { L: L, tx: tx, ty: ty, layer: layer, used: this.frame });
  return true;
};
// the settlements with their own town maps, painted over a tile's colour (atlas.js draws them into a 2D canvas laid
// out as the tile is, which is then blended onto the tile's colour layer)
WM.GLMap.prototype.paintTowns = function (L, tx, ty, layer, du, dv) {
  if (!WM.Atlas || !WM.Atlas.paintTile) return;
  var TS = WM.GLMap.TS, cv = this.ovCv || (this.ovCv = document.createElement('canvas')); cv.width = TS; cv.height = TS;
  var c = cv.getContext('2d'), painted = false;
  try { painted = WM.Atlas.paintTile(this.W, c, { u0: tx * du, v0: ty * dv, du: du, dv: dv, TS: TS, TW: WM.GLMap.TW, L: L }); } catch (e) { console.error('town tile', e); }
  if (!painted) return;
  var gl = this.gl, t = this.ovTex || (this.ovTex = gl.createTexture());
  gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.bindFramebuffer(gl.FRAMEBUFFER, this.tfbo);
  gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.aC, 0, layer);
  gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, null, 0, 0); gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, null, 0, 0);
  gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
  gl.viewport(0, 0, TS, TS); gl.useProgram(this.pO.p); gl.bindVertexArray(this.vao);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(this.pO.u.tOv, 0);
  gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA); // alpha keeps 1 - built, for the resolve pass
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.disable(gl.BLEND);
};
// fractional detail level wanted for the view: one tile texel per screen pixel at the view centre
WM.GLMap.prototype.levelFor = function (mv) {
  var cw = mv.cv.width, ch = mv.cv.height, pxPerRad = mv.mode === 'flat' ? mv.flatK().s : Math.min(cw, ch) * 0.45 * mv.zoom;
  return Math.log2(Math.max(1e-3, pxPerRad * 2 * Math.PI / (2 * WM.GLMap.TW)));
};
// tiles covering the screen at level L (sampled on a grid fine enough that no tile can fall between samples)
WM.GLMap.prototype.coverage = function (mv, Ls) {
  var cw = mv.cv.width, ch = mv.cv.height, n = 22, sets = Ls.map(function () { return new Map(); }), cx = cw / 2, cy = ch / 2;
  for (var j = 0; j <= n; j++) for (var i = 0; i <= n; i++) {
    var px = i / n * cw, py = j / n * ch, p = mv.unproject(px, py); if (!p) continue;
    var u = ((p.lon + Math.PI) / (2 * Math.PI)) % 1; if (u < 0) u += 1; var v = WM.clamp(0.5 - p.lat / Math.PI, 0, 0.99999), d = (px - cx) * (px - cx) + (py - cy) * (py - cy);
    Ls.forEach(function (L, k) {
      if (L < 0) return;
      var nx = Math.pow(2, L + 1), ny = Math.pow(2, L), tx = Math.min(nx - 1, Math.floor(u * nx)), ty = Math.min(ny - 1, Math.floor(v * ny)), key = L + '/' + tx + '/' + ty, o = sets[k].get(key);
      if (!o || d < o.d) sets[k].set(key, { L: L, tx: tx, ty: ty, d: d });
    });
  }
  return sets;
};
// page table window for one level: the smallest wrapped x-range and y-range holding all the given tiles
WM.GLMap.prototype.window = function (L, list) {
  if (L < 0 || !list.length) return { ox: 0, oy: 0, w: 0, h: 0 };
  var nx = Math.pow(2, L + 1), xs = [], y0 = 1e9, y1 = -1;
  list.forEach(function (t) { if (xs.indexOf(t.tx) < 0) xs.push(t.tx); y0 = Math.min(y0, t.ty); y1 = Math.max(y1, t.ty); });
  xs.sort(function (a, b) { return a - b; });
  var gap = -1, at = 0;
  for (var i = 0; i < xs.length; i++) { var nxt = i + 1 < xs.length ? xs[i + 1] : xs[0] + nx, gp = nxt - xs[i]; if (gp > gap) { gap = gp; at = (i + 1) % xs.length; } }
  var ox = xs[at], w = Math.min(WM.GLMap.PG, nx - gap + 1);
  return { ox: ox, oy: y0, w: w, h: Math.min(WM.GLMap.PG, y1 - y0 + 1) };
};

/* ---------- drawing ---------- */
// mv: the MapView (projection state); q: render scale (1 = one GPU pixel per canvas pixel); moving: the view is in motion.
// Returns true while tiles the screen needs are still being generated (call again next frame).
WM.GLMap.prototype.render = function (mv, q, moving) {
  var gl = this.gl, W = this.W; if (!W || this.lost) return false;
  if (!this.tfbo) this.initAtlas();
  var cw = mv.cv.width, ch = mv.cv.height;
  if (this.cv.width !== cw || this.cv.height !== ch) { this.cv.width = cw; this.cv.height = ch; }
  var g = W.grid, flat = mv.mode === 'flat', borders = !!(mv.ov.borders && W.owner && /political|satellite|elevation/.test(mv.layer));
  var sig = this.signature(mv, borders); if (sig !== this.sig) { this.resetTiles(); this.sig = sig; }
  this.frame++;
  // detail levels: the child (at least one texel per pixel) and its parent, blended by the fractional level
  var Lf = this.levelFor(mv) - 0.15, Lc = WM.clamp(Math.ceil(Lf), 0, this.lmax()), Lp = Lc - 1, t = Lc === 0 ? 1 : WM.clamp(Lf - Lp, 0, 1);
  var sets = this.coverage(mv, [Lc, Lp]), need = [], self = this, have = function (k) { var o = self.tiles.get(k); if (o) o.used = self.frame; return !!o; };
  // the two level-0 tiles are the fallback of last resort and are always kept
  for (var x0 = 0; x0 < 2; x0++) if (!have('0/' + x0 + '/0')) this.genTile(mv, 0, x0, 0, borders);
  [1, 0].forEach(function (k) { sets[k].forEach(function (o, key) { if (!have(key)) need.push(o); }); });
  // parents before children, nearest the centre first; a few tiles per frame keeps the frame rate up while moving
  need.sort(function (a, b) { return a.L - b.L || a.d - b.d; });
  var budget = moving ? (Lc >= 7 ? 1 : 2) : 4, made = 0;
  for (var n = 0; n < need.length && made < budget; n++) if (this.genTile(mv, need[n].L, need[n].tx, need[n].ty, borders)) made++;
  this.lastSets = sets; this.lastLc = Lc;
  // page tables for the two levels
  var PG = WM.GLMap.PG, pb = this.pageBuf, wins = [this.window(Lc, Array.from(sets[0].values())), this.window(Lp, Array.from(sets[1].values()))];
  pb.fill(-1);
  [Lc, Lp].forEach(function (L, k) {
    if (L < 0) return; var wn = wins[k], nx = Math.pow(2, L + 1);
    for (var yy = 0; yy < wn.h; yy++) for (var xx = 0; xx < wn.w; xx++) { var o = self.tiles.get(L + '/' + ((wn.ox + xx) % nx) + '/' + (wn.oy + yy)); if (o) pb[k * PG * PG + yy * PG + xx] = o.layer; }
  });
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.page); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, PG, PG, 2, gl.RED_INTEGER, gl.SHORT, pb);
  // resolve the cached tiles onto the canvas, shading as it goes
  var R = this.pR, u = R.u, K = flat ? mv.flatK() : null, Rpx = Math.min(cw, ch) * 0.45 * mv.zoom;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, cw, ch); gl.useProgram(R.p); gl.bindVertexArray(this.vao);
  var arr = [['aE', this.aE], ['aC', this.aC], ['aF', this.aF], ['tPage', this.page]];
  arr.forEach(function (a, i) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D_ARRAY, a[1]); gl.uniform1i(u[a[0]], i); });
  gl.uniform2f(u.uCanvas, cw, ch); gl.uniform1f(u.uRkm, g.R); gl.uniform1f(u.uT, t);
  gl.uniform1i(u.uMode, flat ? 0 : 1); gl.uniform4f(u.uGlobe, Rpx, mv.rotLon, Math.cos(mv.rotLat), Math.sin(mv.rotLat));
  if (K) { gl.uniform4f(u.uFlat, K.cx, K.cy, K.s, K.v0); gl.uniform3f(u.uTurn, K.lo, K.ca, K.sa); }
  // close in, each pixel is found as an offset from the view centre and each level's tiles relative to where the centre
  // falls among them (both in double precision here), so the resolve stays exact to a fraction of a texel at any depth
  var deep = !!(K && !K.flat0 && cw / (2 * K.s) < 0.01 && Math.abs(mv.lat0) < 1.45);
  gl.uniform1i(u.uDeep, deep ? 1 : 0); gl.uniform1f(u.uLat0, mv.lat0);
  var u0 = (mv.lon0 + Math.PI) / (2 * Math.PI), v0 = 0.5 - mv.lat0 / Math.PI, org = [0, 0, 0, 0];
  [Lc, Lp].forEach(function (L, k) { if (L < 0) return; var nx = Math.pow(2, L + 1), ny = Math.pow(2, L), r = (u0 * nx - wins[k].ox) % nx; if (r < 0) r += nx; org[k * 2] = r; org[k * 2 + 1] = v0 * ny - wins[k].oy; });
  gl.uniform2fv(u.uOrg, org);
  gl.uniform1iv(u.uLv, [Lc, Math.max(0, Lp)]);
  gl.uniform2iv(u.uPgO, [wins[0].ox, wins[0].oy, wins[1].ox, wins[1].oy]); gl.uniform2iv(u.uPgN, [wins[0].w, wins[0].h, Lp < 0 ? 0 : wins[1].w, Lp < 0 ? 0 : wins[1].h]);
  var l0 = this.tiles.get('0/0/0'), l1 = this.tiles.get('0/1/0'); gl.uniform1iv(u.uL0, [l0 ? l0.layer : -1, l1 ? l1.layer : -1]);
  var S = WM.Detail.SHADE[mv.layer] || [0.55, 0.9, 1, 0];
  gl.uniform4f(u.uShade, S[0], S[1], S[2], S[3]); gl.uniform3f(u.uBg, 5 / 255, 7 / 255, 12 / 255);
  gl.uniform1i(u.uSat, mv.layer === 'satellite' ? 1 : 0); gl.uniform1i(u.uPol, mv.layer === 'political' ? 1 : 0); gl.uniform1i(u.uBord, borders ? 1 : 0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  return need.length > made;
};
// while the view rests, fill the cache ahead of the user: the next level in around the centre, then a ring of tiles
// around the screen at the current level. Returns true while there is more to do.
WM.GLMap.prototype.prefetch = function (mv) {
  if (!this.lastSets || !this.W || this.lost) return false;
  var self = this, Lc = this.lastLc, borders = !!(mv.ov.borders && this.W.owner && /political|satellite|elevation/.test(mv.layer));
  if (this.signature(mv, borders) !== this.sig) return false;
  var want = [], cur = this.lastSets[0], room = WM.GLMap.CAP - 12 - cur.size - this.lastSets[1].size;
  if (room <= 0) return false;
  if (Lc < this.lmax()) cur.forEach(function (o) { // children of the central tiles
    if (o.d > Math.pow(Math.min(mv.cv.width, mv.cv.height) * 0.45, 2)) return;
    for (var dy = 0; dy < 2; dy++) for (var dx = 0; dx < 2; dx++) want.push({ L: Lc + 1, tx: o.tx * 2 + dx, ty: o.ty * 2 + dy, d: o.d });
  });
  cur.forEach(function (o) { // a ring around the view
    var nx = Math.pow(2, Lc + 1), ny = Math.pow(2, Lc);
    for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) { var ty = o.ty + dy; if (ty < 0 || ty >= ny) continue; want.push({ L: Lc, tx: ((o.tx + dx) % nx + nx) % nx, ty: ty, d: o.d + 1e7 }); }
  });
  want.sort(function (a, b) { return a.d - b.d; });
  var made = 0, left = 0;
  for (var i = 0; i < want.length; i++) {
    var k = want[i].L + '/' + want[i].tx + '/' + want[i].ty; if (this.tiles.has(k)) continue;
    if (made >= 2 || made >= room) { left++; continue; }
    // never evict a tile on screen to make room for a guess
    if (!this.free.length) { var old = false; this.tiles.forEach(function (t) { if (t.L > 0 && t.used < self.frame) old = true; }); if (!old) return false; }
    if (this.genTile(mv, want[i].L, want[i].tx, want[i].ty, borders)) { made++; room--; }
  }
  return left > 0 && room > 0;
};
/* ---------- shaders ---------- */
WM.GLMap.VS = '#version 300 es\nvoid main(){ vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }';
// the towns' canvas onto a tile: canvas row r is texel row r (the tile pass counts rows from the bottom as well)
WM.GLMap.FSO = '#version 300 es\nprecision highp float; uniform sampler2D tOv; out vec4 o; void main(){ o = texelFetch(tOv, ivec2(gl_FragCoord.xy), 0); }';

WM.GLMap.FS1 = [
'#version 300 es',
'%DEFS%',
'precision highp float; precision highp int; precision highp sampler2D;',
'uniform sampler2D tTerr, tForm, tForm2, tRvr, tBase, tBaseLU, tAux, tSea, tPlk, tLU, tSites, tLUT;',
'#define FD(fr) smoothstep(0.7, 2.5, nk / (fr) / kpp)',
'uniform vec2 uGrid, uLuK; uniform float uRkm, uDatum, uOct, uWoct, uWarp, uF0, uPress, uTech, uMonth;',
'uniform int uHasO, uBorders, uSeaCities, uPolitical;',
'uniform vec3 uLight; uniform vec4 uTile, uHaze; uniform vec2 uTC; uniform vec4 uSC; uniform vec3 uP0, uOB[16];',
'layout(location = 0) out vec4 oData; layout(location = 1) out vec4 oCol; layout(location = 2) out vec4 oFl;',
'const float PI = 3.141592653589793;',
// value noise from a 128^3 random volume: one trilinear fetch with a smoothstepped fractional coordinate gives
// C1-continuous noise (no facets in the hillshade). Range about [-1, 1].
'uniform sampler2D tNoise;',
'vec4 vnT(vec3 p, out float fz){ vec3 i = mod(floor(p), 256.0), f = fract(p); f = f * f * (3.0 - 2.0 * f); fz = f.z; return textureLod(tNoise, (i.xy + vec2(37.0, 17.0) * i.z + f.xy + 0.5) / 256.0, 0.0); }',
'float vn(vec3 p){ float fz; vec4 t = vnT(p, fz); return mix(t.r, t.g, fz) * 2.0 - 1.0; }',
'vec2 vn2(vec3 p){ float fz; vec4 t = vnT(p, fz); return vec2(mix(t.r, t.g, fz), mix(t.b, t.a, fz)) * 2.0 - 1.0; }',
// octaves are rotated against each other so the lattice of the value noise never lines up
'const mat3 ROT = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);',
'float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }',
'int GWi, GHi;',
'int wrapX(int x){ return x - GWi * int(floor(float(x) / float(GWi))); }',
'int flagsAt(ivec2 c){ return int(texelFetch(tBase, c, 0).a * 255.0 + 0.5); }',
'vec3 lut(float row, float t){ return texture(tLUT, vec2(clamp(t, 0.0, 1.0) * (255.0 / 256.0) + 0.5 / 256.0, (row + 0.5) / 2.0)).rgb; }',
'vec3 finish(vec3 c){ return mix(c, uHaze.rgb, uHaze.a) * uLight; }',
'vec3 oceanCol(ivec2 cell, float e){',
'  vec4 s = texelFetch(tSea, cell, 0); float d = max(0.0, -e), t = s.x; vec3 c;',
'  if (d > 3000.0) c = vec3(8.0, 22.0, 50.0);',
'  else if (d > 1200.0) c = mix(vec3(14.0, 40.0, 82.0), vec3(8.0, 22.0, 50.0), (d - 1200.0) / 1800.0);',
'  else if (d > 200.0) c = mix(vec3(22.0, 70.0, 118.0), vec3(14.0, 40.0, 82.0), (d - 200.0) / 1000.0);',
'  else c = mix(vec3(46.0, 128.0, 156.0), vec3(22.0, 70.0, 118.0), d / 200.0);',
'  if (d < 60.0 && t > 20.0) c = mix(c, vec3(70.0, 190.0, 196.0), (1.0 - d / 60.0) * 0.7);',
'  if (t < 5.0) c = mix(c, vec3(40.0, 52.0, 64.0), clamp((5.0 - t) / 12.0, 0.0, 0.45));',
'  float amt = (s.y * 0.5 + (d < 200.0 ? 0.2 : 0.0)) * s.z;',
'  c = mix(c, texelFetch(tPlk, cell, 0).rgb * 255.0, amt);',
'  return finish(c / 255.0);',
'}',
// local east/north frame (km) around a point, for parcels and street grids that keep their precision at any zoom
'vec2 localKm(vec3 P, vec3 O){ vec3 e1 = normalize(cross(vec3(0.0, 0.0, 1.0), O) + vec3(1e-6, 0.0, 0.0)); vec3 e2 = cross(O, e1); vec3 d = P - O; return vec2(dot(d, e1), dot(d, e2)) * uRkm; }',
// field parcels: farm districts each with their own orientation and parcel shape; season decides the palette
'vec3 fieldColour(vec2 id, float h, float T){',
'  vec3 c;',
'  if (uMonth >= 0.0 && T < 4.0) c = h < 0.45 ? vec3(126.0, 104.0, 80.0) : h < 0.75 ? vec3(98.0, 110.0, 66.0) : vec3(150.0, 128.0, 98.0);', // winter: ploughed, winter cereals, stubble
'  else if (h < 0.3) c = vec3(102.0, 132.0, 60.0); else if (h < 0.52) c = vec3(132.0, 152.0, 72.0); else if (h < 0.72) c = vec3(200.0, 180.0, 108.0);',
'  else if (h < 0.86) c = vec3(214.0, 196.0, 128.0); else c = vec3(146.0, 120.0, 88.0);',
'  return c * (0.93 + 0.14 * hash12(id + 17.0)) / 255.0;',
'}',
'float vn2d(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x), f.y); }',
'vec3 fieldMean(float T){ return (uMonth >= 0.0 && T < 4.0) ? vec3(122.0, 110.0, 80.0) / 255.0 : vec3(158.0, 156.0, 92.0) / 255.0; }',
'void main(){',
'  GWi = int(uGrid.x); GHi = int(uGrid.y);',
// this pass renders one cache tile: texel (i, row-from-top r) samples world (u, v) = origin + (i - 1.5, r - 1.5) / 252
// of the tile extent; the outer ring of texels is an apron shared with the neighbours, so filtering and hillshading
// cross tile edges without seams
// offsets from the tile's centre (exact at any depth), then the point on the sphere as the centre plus a difference
// computed without cancellation (half-angle forms), so P - uP0 keeps its precision for the relief octaves
'  float dlo = ((gl_FragCoord.x - 2.0) / 252.0 - 0.5) * uTile.z * 2.0 * PI, dla = -((254.0 - gl_FragCoord.y) / 252.0 - 0.5) * uTile.w * PI;',
'  float lat = clamp(uTC.x + dla, -0.5 * PI, 0.5 * PI), lon = uTC.y + dlo, u = lon / (2.0 * PI) + 0.5, v = 0.5 - lat / PI;',
'  float h1 = sin(0.5 * dla), h2 = sin(0.5 * dlo), dcA = -uSC.x * 2.0 * h1 * h1 - uSC.y * sin(dla), dsA = -uSC.y * 2.0 * h1 * h1 + uSC.x * sin(dla);',
'  float dcO = -uSC.z * 2.0 * h2 * h2 - uSC.w * sin(dlo), dsO = -uSC.w * 2.0 * h2 * h2 + uSC.z * sin(dlo);',
'  vec3 dP = vec3(dcA * (uSC.z + dcO) + uSC.x * dcO, dcA * (uSC.w + dsO) + uSC.x * dsO, dsA);',
'  float kpp = 2.0 * PI * uRkm * uTile.z / 252.0 * max(0.05, cos(lat));', // km per tile texel
'  float lit = 1.0;',
'  float GW = uGrid.x, GH = uGrid.y;',
'  float fx = (lon / (2.0 * PI) + 0.5) * GW - 0.5, fy = clamp((0.5 - lat / PI) * GH - 0.5, 0.0, GH - 1.001);',
'  float fx0 = floor(fx), fy0 = floor(fy), tx = fx - fx0, ty = fy - fy0;',
'  int x0 = wrapX(int(fx0)), x1 = wrapX(int(fx0) + 1), y0 = int(fy0), y1 = min(y0 + 1, GHi - 1);',
'  ivec2 c00 = ivec2(x0, y0), c10 = ivec2(x1, y0), c01 = ivec2(x0, y1), c11 = ivec2(x1, y1);',
'  vec4 w = vec4((1.0 - tx) * (1.0 - ty), tx * (1.0 - ty), (1.0 - tx) * ty, tx * ty);',
'  vec4 terr = texelFetch(tTerr, c00, 0) * w.x + texelFetch(tTerr, c10, 0) * w.y + texelFetch(tTerr, c01, 0) * w.z + texelFetch(tTerr, c11, 0) * w.w;',
'  float cl = max(0.0, uSC.x + dcA); vec3 P = uP0 + dP;',
// fractal sub-grid relief; the octave count is fractional so detail fades in smoothly as you zoom
// landform weights (see WM.Field.landforms): hills, canyon country, swamp, tundra / dunes, strata, volcanic ground
'  vec4 fm = texelFetch(tForm, c00, 0) * w.x + texelFetch(tForm, c10, 0) * w.y + texelFetch(tForm, c01, 0) * w.z + texelFetch(tForm, c11, 0) * w.w;',
'  vec4 fm2 = texelFetch(tForm2, c00, 0) * w.x + texelFetch(tForm2, c10, 0) * w.y + texelFetch(tForm2, c01, 0) * w.z + texelFetch(tForm2, c11, 0) * w.w;',
'  float a = 1.0, sum = 0.0, rg = terr.z; vec3 q = dP * uF0;',
'  float rvw = texture(tRvr, vec2(lon / (2.0 * PI) + 0.5, clamp(0.5 - lat / PI, 0.0, 1.0))).r, vlyV = 0.0;',
'  float nk = uRkm / uF0, hills = fm.x * (1.0 - rg * 0.8), canyon = fm.y, wet = fm.z, tund = fm.w, dune = fm2.x;',
'  for (int k = 0; k < 16; k++) {',
'    float wk = clamp(uOct - float(k), 0.0, 1.0); if (wk <= 0.0) break;',
'    float nn = vn(uOB[k] + q);',
'    if (rg > 0.02) nn = nn * (1.0 - rg) + (0.55 - abs(nn)) * 1.8 * rg;',
'    float am = a * (1.0 - 0.8 * wet - 0.5 * tund);',
'    am *= 1.0 + (k < 2 ? 0.3 : -0.5) * hills;', // hills: broad rolling swells, fine detail damped
'    sum += am * nn * wk; a *= 0.63; q = ROT * q * 2.03;',
'  }',
'  float e = terr.x + terr.y * sum * 0.9 * (1.0 + 1.1 * hills), carve = 0.0;',
// branching drainage valleys cut into hills and mountains
'  if ((hills > 0.05 || rg > 0.1) && kpp < 30.0) { float vly = 1.0 - abs(vn(P * uF0 * 2.6 + vec3(3.1, 7.7, 1.9) + 0.25 * vn(P * uF0 * 5.0))); vlyV = vly; carve += (hills * 0.45 + rg * 0.6) * terr.y * 0.8 * pow(vly, 6.0); }',
// canyon country: slot canyons with tributaries, rims, and stepped mesas and buttes
'  if (canyon > 0.03) {',
'    vec3 cq = P * uF0 * 1.3; float cw = vn(cq * 2.7 + vec3(7.0, 3.0, 1.0)) * 0.3;',
'    float d1 = 1.0 - abs(vn(cq + vec3(cw, 0.0, cw))), d2 = 1.0 - abs(vn(ROT * cq * 2.9 + vec3(1.0, 4.0, 6.0) + cw));',
'    float slot = smoothstep(0.84, 0.99, d1) + 0.55 * smoothstep(0.88, 0.99, d2) * smoothstep(0.55, 0.9, d1);',
'    float rim = smoothstep(0.6, 0.86, d1) + 0.35 * smoothstep(0.7, 0.92, d2);',
'    float stp = 150.0 + 110.0 * vn(P * uF0 * 0.7 + vec3(2.0)), te = (e - uDatum) / stp;',
'    e = mix(e, (floor(te) + smoothstep(0.55, 0.95, fract(te))) * stp + uDatum, canyon * 0.75);',
'    carve += canyon * (260.0 * rim + 820.0 * min(slot, 1.0));',
'  }',
// river valleys from the raster the vector rivers were drawn into: a flat floor near the sea, a deeper cut in the hills
'  if (rvw > 0.01) { float hiV = max(0.0, terr.x - uDatum); e = mix(e, terr.x, rvw * (1.0 - smoothstep(300.0, 900.0, hiV)) * 0.65); carve += rvw * (25.0 + 260.0 * smoothstep(150.0, 2200.0, hiV)); }',
'  { float fl0 = min(e, max(terr.x * 0.4, uDatum + 3.0)); e = max(e - carve, fl0); }',
'  float dpat = 0.5, fdn = 0.0, pool = 0.0, tpat = 0.0, tpond = 0.0;',
// dune fields: sinuous crests that bend, fading out once a wavelength is under a few texels
'  if (dune > 0.03) {',
'    fdn = smoothstep(2.0, 6.0, 1.8 / kpp);',
// the crest phase is bent by noise worth many wavelengths, so crests curve, merge and fork instead of running straight
'    float ph = dot(P, vec3(0.62, 0.31, 0.72)) * uF0 * 240.0 + vn(P * uF0 * 0.9 + vec3(5.0, 2.0, 8.0)) * 70.0 + vn(P * uF0 * 6.0 + vec3(1.0, 6.0, 2.0)) * 11.0 + vn(P * uF0 * 24.0) * 2.5;',
'    float dh = 0.35 + 0.65 * smoothstep(-0.5, 0.6, vn(P * uF0 * 4.0 + vec3(7.0, 7.0, 3.0)));',
'    dpat = 0.5 + 0.5 * sin(ph); dpat = dpat * dpat * (3.0 - 2.0 * dpat); dpat = 0.5 + (dpat - 0.5) * dh; e += dune * fdn * 38.0 * (dpat - 0.5);',
'  }',
// swamp: standing pools and meandering channels
'  if (wet > 0.05) {',
'    float pn = vn(P * uF0 * 11.0 + vec3(8.0, 2.0, 5.0)) * 0.65 + vn(ROT * P * uF0 * 31.0) * 0.35;',
'    float cn = abs(vn(P * uF0 * 7.0 + vec3(1.0, 9.0, 3.0) + 0.3 * vn(P * uF0 * 21.0)));',
'    pool = max(smoothstep(-0.02, -0.28, pn) * 0.9, (1.0 - smoothstep(0.0, 0.07, cn)) * 0.8) * smoothstep(0.1, 0.6, wet) * FD(11.0); e -= pool * 4.0;',
'  }',
// tundra: patterned ground, hummocks and thaw ponds
'  if (tund > 0.05) {',
'    tpat = 1.0 - smoothstep(0.0, 0.1, abs(vn(P * uF0 * 38.0 + vec3(4.0))));',
'    tpond = smoothstep(0.52, 0.66, vn(P * uF0 * 17.0 + vec3(9.0, 3.0, 3.0))) * smoothstep(0.1, 0.5, tund) * FD(17.0);',
'    e += tund * (5.0 * vn(P * uF0 * 75.0) - 6.0 * tpond);',
'  }',
'  bool isLand = uHasO == 1 ? e > 0.0 : true; int want = isLand ? 1 : 0; float fl = isLand ? 3.0 : 1.0;',
// source cell for colouring: categorical layers go through a domain warp so their borders are organic. The warp
// fades in with zoom (uWarp); while a grid cell spans under two pixels it would be invisible, so it is skipped.
'  ivec2 cell; float tx2 = fx, ty2 = fy;',
'  if (uWarp > 0.0 && (uBorders == 1 || CATLAYER)) {',
// the warp is the same distance on the ground east-west as north-south, so the cells narrowing toward a pole do not
// show as wedges
'    float wa = 0.6 * uWarp, wx = 0.0, wy = 0.0; vec3 wq = P * uF0 * 1.6;',
'    for (int k2 = 0; k2 < 5; k2++) {',
'      float wk2 = clamp(uWoct - float(k2), 0.0, 1.0); if (wk2 <= 0.0) break; float fk2 = float(k2);',
'      vec2 d2 = vn2(wq + vec3(11.1 + fk2 * 5.3, 3.3, 5.5)); wx += wa * wk2 * d2.x; wy += wa * wk2 * d2.y;',
'      wq = ROT * wq * 2.4; wa *= 0.48;',
'    }',
'    tx2 = fx + wx / max(0.03, cl); ty2 = clamp(fy + wy, 0.0, GH - 1.001); int nx = int(floor(tx2 + 0.5)), ny = clamp(int(floor(ty2 + 0.5)), 0, GHi - 1);',
'    cell = ivec2(wrapX(nx), ny);',
'    if ((flagsAt(cell) & 1) != want) {',
'      float bd = 1e9; ivec2 bc = cell;',
'      for (int dy = -2; dy <= 2; dy++) { int yy = ny + dy; if (yy < 0 || yy >= GHi) continue;',
'        for (int dx = -2; dx <= 2; dx++) { int xx = nx + dx; ivec2 c3 = ivec2(wrapX(xx), yy); if ((flagsAt(c3) & 1) != want) continue;',
'          float ddx = float(xx) - tx2, ddy = float(yy) - ty2, dd = ddx * ddx + ddy * ddy; if (dd < bd) { bd = dd; bc = c3; } } }',
'      cell = bc;',
'    }',
'  } else {',
'    cell = w.x >= w.y && w.x >= w.z && w.x >= w.w ? c00 : (w.y >= w.z && w.y >= w.w ? c10 : (w.z >= w.w ? c01 : c11));',
'    if ((flagsAt(cell) & 1) != want) { float bw = -1.0;',
'      if ((flagsAt(c00) & 1) == want && w.x > bw) { bw = w.x; cell = c00; } if ((flagsAt(c10) & 1) == want && w.y > bw) { bw = w.y; cell = c10; }',
'      if ((flagsAt(c01) & 1) == want && w.z > bw) { bw = w.z; cell = c01; } if ((flagsAt(c11) & 1) == want && w.w > bw) { bw = w.w; cell = c11; } }',
'  }',
'  vec4 bc4 = texelFetch(tBase, cell, 0); int flags = int(bc4.a * 255.0 + 0.5); vec4 aux = texelFetch(tAux, cell, 0);',
'  float own = isLand && uBorders == 1 ? aux.y : -2.0;',
'  vec3 col = bc4.rgb;',
'#if defined(SMOOTH) || defined(SAT)',
// smooth fields: bilinear among corners that share this pixel's land status, so coasts stay sharp. The satellite view
// blends the same way but around the warped point, so cover changes softly along organic lines, as it does from orbit,
// instead of switching at cell-shaped edges.
'  {',
'    float bx = tx2, by = ty2, bx0 = floor(bx), by0 = floor(by), bu = bx - bx0, bv = by - by0;',
'    int ix0 = wrapX(int(bx0)), ix1 = wrapX(int(bx0) + 1), iy0 = clamp(int(by0), 0, GHi - 1), iy1 = min(iy0 + 1, GHi - 1);',
'    ivec2 cs[4] = ivec2[4](ivec2(ix0, iy0), ivec2(ix1, iy0), ivec2(ix0, iy1), ivec2(ix1, iy1));',
'    vec4 wb = vec4((1.0 - bu) * (1.0 - bv), bu * (1.0 - bv), (1.0 - bu) * bv, bu * bv);',
'    vec3 acc = vec3(0.0); float tw = 0.0;',
'    for (int m = 0; m < 4; m++) { float wt = (flagsAt(cs[m]) & 1) == want ? wb[m] + 1e-4 : 0.0; if (wt > 0.0) { acc += texelFetch(tBase, cs[m], 0).rgb * wt; tw += wt; } }',
'    if (tw > 0.0) col = acc / tw;',
'  }',
'#endif',
'#ifdef ELEV',
'  col = isLand ? lut(0.0, (e - uDatum) / 6000.0) : lut(1.0, (e + 8000.0) / 8000.0);',
'  if ((flags & 2) != 0) col = vec3(80.0, 140.0, 190.0) / 255.0; if ((flags & 4) != 0 && isLand) col = vec3(238.0, 243.0, 248.0) / 255.0;',
'#endif',
'#ifdef POL',
'  if (!isLand && !(uPolitical == 1 && uSeaCities == 1 && aux.y >= 0.0)) col = lut(1.0, (min(-1.0, e) + 8000.0) / 8000.0);',
'#endif',
'#ifdef SAT',
'  {',
'    if (!isLand) {',
'      if ((flags & 8) != 0) col = vec3(215.0, 228.0, 238.0) / 255.0 * (0.85 + 0.12 * sum);',
'      else { col = oceanCol(cell, min(-1.0, e)); if (uMonth >= 0.0 && uHasO == 1) col = mix(col, finish(vec3(222.0, 230.0, 238.0) / 255.0), clamp((-1.8 - aux.x) / 4.0, 0.0, 1.0)); }',
'    } else if ((flags & 2) == 0) {',
'      if ((flags & 20) != 0) col = vec3(132.0, 124.0, 116.0) / 255.0;',
'      col *= 1.0 + 0.09 * sum; fl += 4.0;',
'      float hi = e - uDatum;',
// ---- landform ground texture: hills, alpine rock, canyon strata, swamp, tundra, dunes, lava ----
'      {',
'        float tn1 = vn(P * uF0 * 19.0 + vec3(2.0, 5.0, 8.0)), tn2 = vn(ROT * P * uF0 * 61.0 + vec3(9.0, 1.0, 4.0));',
'        float f19 = FD(19.0), f61 = FD(61.0), mott = 0.5 * tn1 * f19 + 0.5 * tn2 * f61;',
'        if (hills > 0.02) { float cm = clamp(0.5 + tn1 * 1.2, 0.0, 1.0) * hills * 0.45 * f19; col *= (1.0 + 0.2 * mott * hills) * mix(vec3(1.0), vec3(1.10, 1.03, 0.80), cm); }',
'        float alp = max(smoothstep(0.25, 0.85, rg), smoothstep(1800.0, 3000.0, hi));',
'        if (alp > 0.02) {',
'          float bnd = 0.5 + 0.5 * sin(e * 0.06 + vn(P * uF0 * 26.0) * 5.0);',
'          vec3 rk = mix(vec3(112.0, 102.0, 94.0), vec3(150.0, 138.0, 126.0), bnd) / 255.0 * (0.85 + 0.3 * tn2 * f61);',
'          col = mix(col, finish(rk), alp * (0.35 + 0.5 * smoothstep(-0.2, 0.5, tn1)));',
'        }',
'        if (canyon > 0.03) {',
'          float wall = clamp(carve / 500.0, 0.0, 1.0), stra = 0.5 + 0.5 * sin(e * 0.1 + vn(P * uF0 * 8.0) * 2.5);',
'          vec3 cc = mix(mix(vec3(168.0, 92.0, 60.0), vec3(206.0, 140.0, 92.0), stra), vec3(226.0, 196.0, 150.0), smoothstep(0.5, 1.0, stra) * 0.6) * (0.82 + 0.3 * tn2 * f61) / 255.0;',
'          col = mix(col, finish(cc), clamp(canyon * 0.55 + wall * 0.8, 0.0, 0.92));',
'        }',
'        if (wet > 0.05) {',
'          col = mix(col, finish(mix(vec3(62.0, 84.0, 56.0), vec3(88.0, 96.0, 60.0), 0.5 + 0.5 * tn1) / 255.0), wet * 0.55);',
'          col = mix(col, finish(vec3(96.0, 86.0, 58.0) / 255.0), smoothstep(0.02, 0.25, pool) * (1.0 - smoothstep(0.35, 0.7, pool)) * 0.55 * wet);',
'          col = mix(col, finish(mix(vec3(30.0, 58.0, 76.0), vec3(60.0, 92.0, 104.0), 0.5 + 0.5 * tn2) / 255.0), smoothstep(0.1, 0.5, pool) * 0.95);',
'        }',
'        if (tund > 0.05) {',
'          col = mix(col, finish(mix(vec3(120.0, 118.0, 96.0), vec3(150.0, 140.0, 108.0), 0.5 + 0.5 * tn1) * (0.9 + 0.2 * tn2 * f61) / 255.0), tund * 0.5);',
'          col *= 1.0 - 0.18 * tpat * tund * FD(38.0);',
'          col = mix(col, finish(vec3(64.0, 84.0, 100.0) / 255.0), tpond);',
'        }',
'        if (dune > 0.03) col *= (1.0 + 0.3 * (dpat - 0.5) * dune * fdn) * mix(vec3(1.0), vec3(1.06, 1.0, 0.9), dpat * dune * fdn);',
// riparian strip: gallery forest and damp ground along rivers, even in dry country; streams in the hill valleys
'        if (rvw > 0.05) col = mix(col, finish(mix(vec3(86.0, 112.0, 70.0), vec3(60.0, 92.0, 56.0), fm2.y) / 255.0), smoothstep(0.1, 0.55, rvw) * (0.18 + 0.3 * fm2.y));',
'        if (vlyV > 0.97 && fm2.y > 0.15) col = mix(col, finish(vec3(58.0, 84.0, 104.0) / 255.0), smoothstep(0.975, 0.997, vlyV) * fm2.y * (1.0 - smoothstep(1.2, 3.5, kpp)) * 0.85);',
'        if (fm2.z > 0.3) col = mix(col, finish(vec3(52.0, 44.0, 42.0) / 255.0), smoothstep(0.55, 1.0, fm2.z + 0.3 * tn1) * 0.6);',
'      }',
'#ifdef LU',
// ---- human land use at its real extent (only when zoomed in far enough to see it; further out the base colour
//      carries each cell's area-weighted mix, and the two cross-fade over uLuK so the change cannot be seen) ----
'      float luNear = 1.0 - smoothstep(uLuK.x, uLuK.y, kpp);',
'      vec3 farCol = texelFetch(tBaseLU, cell, 0).rgb * (1.0 + 0.09 * sum); if ((flags & 20) != 0) farCol = col;',
'      vec4 lu = luNear > 0.0 ? (texelFetch(tLU, c00, 0) * w.x + texelFetch(tLU, c10, 0) * w.y + texelFetch(tLU, c01, 0) * w.z + texelFetch(tLU, c11, 0) * w.w) : vec4(0.0);',
'      float wild = 1.0 - smoothstep(0.25, 0.6, rg) * 0.85 - smoothstep(2200.0, 3400.0, hi) * 0.9;', // fields keep off mountain belts and high ground
'      float tw2 = clamp((0.35 / kpp - 1.5) / 3.0, 0.0, 1.0);',
'      vec2 lun = (lu.x > 0.004 || lu.y > 0.01) ? vn2(P * uF0 * 3.5 + vec3(5.1, 1.7, 9.3)) : vec2(0.0);', // one fetch: field clustering and pasture patches
'      if (lu.y > 0.01) {', // pasture: lighter, yellower grass in broad patches
'        float pn = lun.y * 0.5 + 0.5;',
'        col = mix(col, finish(vec3(156.0, 164.0, 96.0) / 255.0), clamp(lu.y * 1.3 - pn * 0.4, 0.0, 0.45) * wild);',
'      }',
'      if (lu.z > 0.01) {', // plantation forestry: blocks clear-felled and replanted at different times
'        float ps3 = 1.5 + uTech * 0.4; vec2 q3 = vec2(lon * uRkm * cl, lat * uRkm) / ps3; float h3 = hash12(floor(q3));',
'        if (h3 < 0.22) col = mix(col, finish(mix(vec3(132.0, 138.0, 88.0), vec3(108.0, 96.0, 74.0), h3 * 4.0) / 255.0), min(1.0, lu.z * 2.5) * (0.35 + 0.65 * tw2) * wild);',
'      }',
'      if (lu.x > 0.004) {', // cropland: fields cluster where farming is, parcels sized by tech level
'        float pn2 = lun.x * 0.66 + vn(ROT * P * uF0 * 13.0 + vec3(2.0, 7.0, 1.0)) * 0.34;',
'        float th = (lu.x - 0.5) * 1.15, ew = clamp(kpp / (GW > 0.0 ? 40.0 : 1.0), 0.03, 0.25);',
'        float cov = (lu.x >= 0.97 ? 1.0 : smoothstep(th + ew, th - ew, pn2)) * clamp(wild, 0.0, 1.0);',
'        if (cov > 0.002) {',
'          float ps = uTech < 0.5 ? 0.08 : uTech < 1.5 ? 0.22 : uTech < 2.5 ? 0.45 : uTech < 3.5 ? 0.9 : 1.6;',
'          float rs = ps * 22.0; vec2 xy = vec2(lon * uRkm * cl, lat * uRkm); vec2 rid = floor(xy / rs);',
'          float ang = hash12(rid) * 3.1416, asp = 0.45 + hash12(rid + 3.0) * 1.1; mat2 Rm = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));',
'          vec2 lq = Rm * (xy - (rid + 0.5) * rs) / vec2(ps, ps * asp); vec2 id = floor(lq) + rid * 37.0, fr = fract(lq);',
'          float ppx = ps / kpp, twf = clamp((ppx - 1.2) / 2.5, 0.0, 1.0);',
'          vec3 fc = mix(fieldMean(aux.x), fieldColour(id, hash12(id), aux.x), twf);',
'          float edge = min(min(fr.x, 1.0 - fr.x) * ppx, min(fr.y, 1.0 - fr.y) * ppx * asp);', // hedgerows and farm tracks, in pixels
'          fc = mix(fc, vec3(86.0, 96.0, 62.0) / 255.0, (1.0 - smoothstep(0.4, 1.2, edge)) * 0.55 * clamp((ppx - 5.0) / 6.0, 0.0, 1.0));',
'          col = mix(col, finish(fc), cov * 0.95);',
'        }',
'      }',
// towns: built-up only inside the footprint their population needs; dense core, suburbs with gardens, street blocks
'      int ti = luNear > 0.0 ? int(aux.z + 0.5) - 1 : -1;',
'      if (ti >= 0) {',
'        vec4 s0 = texelFetch(tSites, ivec2(ti, 0), 0), s1 = texelFetch(tSites, ivec2(ti, 1), 0);',
'        float dkm = length(P - s0.xyz) * uRkm, rad = s0.w * (1.0 + 0.32 * vn(P * uF0 * 60.0 + vec3(1.3, 8.1, 2.9)));',
'        float er = max(rad, kpp * 0.8), cov = (1.0 - smoothstep(er * 0.72, er * 1.05, dkm)) * min(1.0, rad * rad / (er * er));',
'        vec2 lk = localKm(P, s0.xyz); float ang = hash12(vec2(float(ti), 3.0)) * 1.57; lk = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * lk;',
'        float bsz = uTech < 1.5 ? 0.12 : uTech < 3.5 ? 0.22 : 0.32, bpx = bsz / kpp, twu = clamp((bpx - 1.5) / 3.0, 0.0, 1.0);',
'        float core = 1.0 - smoothstep(0.0, max(rad, 0.5), dkm);',
'        float organic = (1.0 - smoothstep(1.5, 4.0, uTech)) * (0.5 + 0.5 * core) + 0.18 + 0.3 * core * smoothstep(0.0, 1.0, 1.0 - dkm / max(rad, 0.4));',
'        vec2 wn = vec2(vn2d(lk / (bsz * 7.0)), vn2d(lk / (bsz * 7.0) + 17.3)) - 0.5; vec2 lkw = lk + wn * bsz * 6.0 * organic;',
'        vec2 bq = lkw / bsz, bid = floor(bq), bf = fract(bq); float bh = hash12(bid + 41.0);',
// roofs and paving: cool concrete greys at high tech, slate and brick at middling tech, terracotta and thatch below;
// seen from orbit a built-up area reads darker and greyer than the country around it
'        vec3 roof = uTech >= 4.0 ? mix(vec3(118.0, 122.0, 132.0), vec3(178.0, 180.0, 186.0), bh) : uTech >= 2.0 ? mix(vec3(104.0, 100.0, 102.0), vec3(158.0, 132.0, 118.0), bh) : mix(vec3(146.0, 98.0, 74.0), vec3(170.0, 140.0, 104.0), bh);',
'        vec3 garden = vec3(86.0, 110.0, 66.0), street = uTech >= 3.0 ? vec3(70.0, 72.0, 78.0) : vec3(120.0, 108.0, 92.0);',
'        float green = (1.0 - core) * 0.55 * step(0.6 - core * 0.4, hash12(bid + 7.0));',
'        float park = step(0.945, hash12(bid + 13.0)) * (1.0 - core * 0.7);',
'        vec3 blockC = mix(roof * (0.78 + 0.4 * hash12(bid + 5.0)), garden, max(green, park)); float sw = min(min(bf.x, 1.0 - bf.x), min(bf.y, 1.0 - bf.y)) * bpx;',
// individual lots and buildings once blocks are many pixels wide; a darker side edge reads as shadow
'        vec2 lq2 = bq * vec2(3.0 + floor(hash12(bid + 2.0) * 3.0), 2.0 + floor(hash12(bid + 9.0) * 3.0)); vec2 lf2 = fract(lq2); float lgap = min(min(lf2.x, 1.0 - lf2.x), min(lf2.y, 1.0 - lf2.y)) * bpx / 3.0;',
'        float twb = clamp((bpx - 9.0) / 14.0, 0.0, 1.0) * (1.0 - max(green, park));',
'        blockC *= 1.0 - twb * (0.35 * (1.0 - smoothstep(0.25, 0.9, lgap)) + 0.2 * (hash12(floor(lq2) + bid * 3.0) - 0.5));',
'        blockC = mix(blockC, street, (1.0 - smoothstep(0.3, 1.0, sw)) * clamp((bpx - 3.0) / 4.0, 0.0, 1.0));',
// arterial avenues every few blocks, wider and lighter than side streets, and the radial roads into the centre
'        vec2 aq = bq / 5.0; float apx = min(min(fract(aq.x), 1.0 - fract(aq.x)), min(fract(aq.y), 1.0 - fract(aq.y))) * 5.0 * bpx;',
'        float ave = (1.0 - smoothstep(0.5, 1.4 + bpx * 0.05, apx)) * clamp((bpx * 5.0 - 6.0) / 8.0, 0.0, 1.0);',
'        blockC = mix(blockC, street * 1.12, ave * 0.9);',
'        vec3 meanU = mix(mix(roof, street, 0.35), garden, (1.0 - core) * 0.3);',
'        vec3 uc = mix(meanU, blockC, twu) / 255.0;',
'        if (s1.y > 0.5) {', // industrial districts and rail yards on the edge of big cities
'          float ind = smoothstep(0.25, 0.45, vn(P * uF0 * 30.0 + vec3(4.4, 4.4, 1.1))) * (1.0 - smoothstep(rad * 1.2, rad * 2.0, dkm)) * smoothstep(rad * 0.5, rad * 0.9, dkm);',
'          if (ind > 0.0) { vec2 iq = lk / (bsz * 3.0); float ih = hash12(floor(iq) + 91.0); vec3 ic = mix(vec3(118.0, 116.0, 114.0), vec3(150.0, 112.0, 88.0), step(0.7, ih)) * (0.85 + 0.25 * ih) / 255.0;',
'            uc = mix(uc, ic, ind * (1.0 - cov)); cov = max(cov, ind * min(1.0, rad * rad / (er * er))); }',
'        }',
'        col = mix(col, finish(uc), cov); if (cov > 0.3) fl += 8.0;',
'      }',
'      int mi = luNear > 0.0 ? int(aux.w + 0.5) - 1 : -1;', // open-pit mines: terraced pits, spoil heaps
'      if (mi >= 0) {',
'        vec4 m0 = texelFetch(tSites, ivec2(mi, 0), 0); float dk = length(P - m0.xyz) * uRkm, mr = m0.w, me = max(mr, kpp * 0.8);',
'        float mc = (1.0 - smoothstep(me * 0.7, me, dk)) * min(1.0, mr * mr / (me * me));',
'        float ring = 0.5 + 0.5 * sin(dk / max(mr, 0.1) * 26.0); vec3 pc = mix(vec3(118.0, 104.0, 92.0), vec3(168.0, 140.0, 112.0), ring * clamp((mr / kpp - 2.0) / 4.0, 0.0, 1.0) + 0.3) * (0.8 + 0.25 * dk / max(mr, 0.1));',
'        col = mix(col, finish(pc / 255.0), mc); if (mc > 0.3) fl += 8.0 * (1.0 - step(8.0, mod(fl, 16.0)));',
'      }',
'      col = mix(farCol, col, luNear);',
'#endif',
// ---- snow and ice ----
'      float gi = clamp((terr.w + 0.35 * sum - 0.45) / 0.18, 0.0, 1.0);',
'      float Tb = (texelFetch(tAux, c00, 0).x * w.x + texelFetch(tAux, c10, 0).x * w.y + texelFetch(tAux, c01, 0).x * w.z + texelFetch(tAux, c11, 0).x * w.w) - 0.0065 * (e - terr.x);',
'      float sn = uPress > 0.02 && Tb < -2.0 ? clamp((-2.0 - Tb) / 7.0, 0.0, 1.0) * 0.92 : 0.0; sn = max(sn, gi * 0.97);',
'      col = mix(col, vec3(245.0, 248.0, 252.0) / 255.0, sn);',
'    }',
'  }',
'#endif',
'  float eh = unpackHalf2x16(packHalf2x16(vec2(e, 0.0))).x; oData = vec4(eh, e - eh, 0.0, 1.0); oCol = vec4(col, 1.0); oFl = vec4(fl / 255.0, (own + 2.0) / 255.0, 0.0, 1.0);',
'}'
].join('\n');

// Resolve and shade, in one pass straight to the canvas. Per screen pixel: find the world point, read it from the
// cached tiles (the level just finer than the screen and its parent, blended by fractional zoom so detail never pops),
// hillshade from the tiles' detailed elevation at the neighbouring pixels, bare rock on steep slopes, polity borders.
WM.GLMap.FSR = [
'#version 300 es',
'precision highp float; precision highp int; precision highp sampler2DArray; precision highp isampler2DArray;',
'uniform sampler2DArray aE, aC, aF; uniform isampler2DArray tPage;',
'uniform vec2 uCanvas; uniform float uRkm, uT; uniform int uMode;',
'uniform vec4 uFlat; uniform vec3 uTurn, uBg; uniform vec4 uGlobe, uShade;',
'uniform int uLv[2]; uniform ivec2 uPgO[2], uPgN[2]; uniform int uL0[2]; uniform int uSat, uPol, uBord, uDeep; uniform float uLat0; uniform vec2 uOrg[2];',
'out vec4 o;',
'const float PI = 3.141592653589793;',
// rel: the position in tiles of level L relative to the level's page window (k), or for k < 0 the absolute u, v
'bool find(int k, int L, vec2 rel, out float layer, out vec2 st, out vec2 nn){',
'  float nx = exp2(float(L) + 1.0), ny = exp2(float(L)); nn = vec2(nx, ny); int ntx = int(nx);',
'  if (k < 0) { float fu = rel.x * nx, fv = rel.y * ny; int tx = int(floor(fu)), ty = min(int(floor(fv)), int(ny) - 1); st = vec2(fu - float(tx), fv - float(ty)); layer = float(uL0[tx - ntx * int(floor(float(tx) / float(ntx)))]); return layer >= 0.0; }',
'  int wx = int(floor(rel.x)), wy = int(floor(rel.y)); st = rel - vec2(float(wx), float(wy)); wy = min(wy, int(ny) - 1 - uPgO[k].y);',
'  wx -= ntx * int(floor(float(wx) / float(ntx)));',
'  if (wx >= uPgN[k].x || wy < 0 || wy >= uPgN[k].y) return false;',
'  int l = texelFetch(tPage, ivec3(wx, wy, k), 0).r; layer = float(l); return l >= 0;',
'}',
'vec3 tc(vec2 st, float layer){ return vec3((2.0 + st.x * 252.0) / 256.0, (254.0 - st.y * 252.0) / 256.0, layer); }',
'float E(vec3 c){ vec2 h = texture(aE, c).rg; return h.x + h.y; }', // elevation stored as half-float + exact remainder
'ivec4 F(vec3 c){ vec4 f = texelFetch(aF, ivec3(int(c.x * 256.0), int(c.y * 256.0), int(c.z)), 0); return ivec4(int(f.r * 255.0 + 0.5), int(f.g * 255.0 + 0.5) - 2, 0, 0); }',
'void main(){',
'  vec2 sp = vec2(gl_FragCoord.x, uCanvas.y - gl_FragCoord.y);',
'  float lat, lon, z2 = 1.0, kpp, dU = 0.0, dV = 0.0;',
'  if (uMode == 0) {',
// the view-centred flat projection (render.js, flatK): plate carree in a frame turned to face the view centre.
// Latitude comes from atan2, not asin, so it stays exact to the last metre even beside a pole.
'    float s = uFlat.z, lo = (sp.x - uFlat.x) / s, dlaS = (uFlat.y - sp.y) / s, la = dlaS + uFlat.w;',
'    if (abs(la) > 0.5 * PI) { o = vec4(uBg, 1.0); return; }',
'    lo -= 2.0 * PI * floor((lo + PI) / (2.0 * PI));',
'    float cla = cos(la), x2 = cla * cos(lo), y2 = cla * sin(lo), zs = sin(la), xr = x2 * uTurn.y - zs * uTurn.z, zr = x2 * uTurn.z + zs * uTurn.y;',
'    lat = atan(zr, length(vec2(xr, y2))); lon = uTurn.x + atan(y2, xr); lon -= 2.0 * PI * floor((lon + PI) / (2.0 * PI));',
'    kpp = uRkm / s * max(0.05, cla);',
// close in: the pixel's offset from the view centre, exactly. Its longitude offset is the small angle atan(y2, xr); its
// latitude offset is the turned-latitude offset less what the turn costs off the centre meridian (a series in the
// small quantity eps, exact to far below a texel at these zooms)
'    if (uDeep == 1) { float hh = 2.0 * sin(0.5 * lo) * sin(0.5 * lo), eps = cla * uTurn.z * hh, phi = uLat0 + dlaS, cp = cos(phi), spp = sin(phi);',
'      dU = atan(y2, xr) / (2.0 * PI); dV = -(dlaS - eps / cp - eps * eps * spp / (2.0 * cp * cp * cp)) / PI; }',
'  } else {',
'    float R = uGlobe.x; vec2 c = uCanvas * 0.5; float X = (sp.x - c.x) / R, Y2 = -(sp.y - c.y) / R, rr = X * X + Y2 * Y2;',
'    if (rr > 1.0) { o = vec4(uBg, 1.0); return; }',
'    z2 = sqrt(1.0 - rr); float yv = Y2 * uGlobe.z + z2 * uGlobe.w, zv = -Y2 * uGlobe.w + z2 * uGlobe.z;',
'    lat = asin(clamp(yv, -1.0, 1.0)); lon = atan(X, zv) + uGlobe.y; lon = mod(lon + PI, 2.0 * PI) - PI;',
'    kpp = uRkm / R / max(0.3, sqrt(z2));',
'  }',
'  float u = (lon + PI) / (2.0 * PI), v = clamp(0.5 - lat / PI, 0.0, 0.99999);',
// screen-pixel steps in world coordinates (wrapped across the date line), for neighbour samples
'  bool dp = uDeep == 1 && uMode == 0; vec2 uvD = vec2(dU, dV);',
'  vec2 dx = dp ? dFdx(uvD) : vec2(dFdx(u), dFdx(v)), dy = dp ? dFdy(uvD) : vec2(dFdy(u), dFdy(v)); dx.x -= floor(dx.x + 0.5); dy.x -= floor(dy.x + 0.5);',
'  vec2 n0 = vec2(exp2(float(uLv[0]) + 1.0), exp2(float(uLv[0]))), n1 = vec2(exp2(float(uLv[1]) + 1.0), exp2(float(uLv[1])));',
'  vec2 r0 = dp ? uOrg[0] + uvD * n0 : vec2(u, v) * n0 - vec2(uPgO[0]), r1 = dp ? uOrg[1] + uvD * n1 : vec2(u, v) * n1 - vec2(uPgO[1]);',
'  float lc, lp; vec2 sc, sq, nc, np; bool hc = find(0, uLv[0], r0, lc, sc, nc), hp = find(1, uLv[1], r1, lp, sq, np);',
'  if (!hp) hp = find(-1, 0, vec2(u, v), lp, sq, np);',
'  float t = hc ? uT : 0.0; if (!hp) t = 1.0;',
'  float e = 0.0, eL = 0.0, eR = 0.0, eU = 0.0, eD = 0.0, bt = 0.0; vec3 col = vec3(0.0); vec4 cc;',
// the colour layer's alpha is 1 less the share a town painted over it (paintTowns): built ground is not bare rock
'  if (t > 0.0) { vec2 ax = dx * nc, ay = dy * nc;',
'    e += E(tc(sc, lc)) * t; cc = texture(aC, tc(sc, lc)); col += cc.rgb * t; bt += (1.0 - cc.a) * t;',
'    eL += E(tc(sc - ax, lc)) * t; eR += E(tc(sc + ax, lc)) * t; eU += E(tc(sc - ay, lc)) * t; eD += E(tc(sc + ay, lc)) * t; }',
'  if (t < 1.0) { float w = 1.0 - t; vec2 ax = dx * np, ay = dy * np;',
'    e += E(tc(sq, lp)) * w; cc = texture(aC, tc(sq, lp)); col += cc.rgb * w; bt += (1.0 - cc.a) * w;',
'    eL += E(tc(sq - ax, lp)) * w; eR += E(tc(sq + ax, lp)) * w; eU += E(tc(sq - ay, lp)) * w; eD += E(tc(sq + ay, lp)) * w; }',
'  bool useC = t >= 0.5; vec2 s0 = useC ? sc : sq, an = useC ? nc : np; float ly = useC ? lc : lp;',
'  ivec4 f0 = F(tc(s0, ly)); int fl = f0.x; bool land = (fl & 2) != 0;',
// hillshade, exaggerated more when zoomed out so relief still reads (light from the north-west, 45 degrees up)
'  float ex = land ? clamp(4.5 + 3.4 * sqrt(kpp), 4.5, 34.0) : clamp(1.5 + 0.9 * sqrt(kpp), 1.5, 12.0);',
'  if (land) { eL = max(0.0, eL); eR = max(0.0, eR); eU = max(0.0, eU); eD = max(0.0, eD); }',
'  float gx = (eR - eL) / (2.0 * kpp * 1000.0) * ex, gy = (eD - eU) / (2.0 * kpp * 1000.0) * ex;',
'  float nl = sqrt(gx * gx + gy * gy + 1.0), dotv = (gx * 0.5 + gy * 0.5 + 0.7071) / nl / 0.7071, sh = clamp(dotv * 0.5, 0.0, 1.0);',
'  if (uSat == 1 && (fl & 4) != 0 && (fl & 8) == 0) { float slope = sqrt(gx * gx + gy * gy) / ex; if (slope > 0.22) col = mix(col, vec3(128.0, 118.0, 108.0) / 255.0, clamp((slope - 0.22) / 0.35, 0.0, 0.8) * (1.0 - bt)); }',
'  float shade = land ? uShade.x + uShade.y * sh : uShade.z + uShade.w * sh;',
// a town is lit as the slope it stands on, but softly: its roofs and streets stay readable on a mountainside
'  shade = mix(shade, uShade.x + uShade.y * (0.62 + 0.3 * sh), bt * 0.7);',
'  if (uBord == 1 && f0.y >= -1) {',
'    ivec4 fl1 = F(tc(s0 - (useC ? dx * nc : dx * np), ly)), fu1 = F(tc(s0 - (useC ? dy * nc : dy * np), ly));',
'    if ((fl1.y >= -1 && fl1.y != f0.y) || (fu1.y >= -1 && fu1.y != f0.y)) { if (uPol == 1) { col = vec3(25.0, 15.0, 15.0) / 255.0; shade = 1.0; } else col = col * 0.4 + vec3(255.0, 236.0, 190.0) / 255.0 * 0.6; }',
'  }',
'  o = vec4(col * (uMode == 0 ? 1.0 : 0.55 + 0.45 * z2) * shade, 1.0);',
'}'
].join('\n');

