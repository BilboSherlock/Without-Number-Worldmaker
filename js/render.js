/* Map rendering: raster layers baked at grid resolution, vector overlays, equirectangular
   (zoom/pan) and orthographic globe (drag-rotate) projections. */
'use strict';
WM.Render = {};

WM.Render.ramp = function (stops, v) {
  if (v <= stops[0][0]) return stops[0][1];
  for (var i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      var a = stops[i - 1], b = stops[i], t = (v - a[0]) / (b[0] - a[0]);
      return [a[1][0] + (b[1][0] - a[1][0]) * t, a[1][1] + (b[1][1] - a[1][1]) * t, a[1][2] + (b[1][2] - a[1][2]) * t];
    }
  }
  return stops[stops.length - 1][1];
};
WM.Render.RAMPS = {
  ocean: [[-8000, [8, 16, 45]], [-4000, [16, 40, 90]], [-1000, [30, 80, 140]], [-150, [60, 130, 180]], [0, [110, 175, 205]]],
  land: [[0, [70, 120, 60]], [300, [120, 150, 80]], [900, [180, 170, 105]], [1800, [165, 125, 85]], [3000, [125, 95, 75]], [4300, [220, 215, 210]], [6000, [255, 255, 255]]],
  temp: [[-50, [60, 0, 90]], [-30, [80, 60, 200]], [-15, [70, 140, 240]], [0, [210, 240, 250]], [10, [120, 200, 110]], [20, [240, 220, 70]], [30, [240, 130, 40]], [40, [200, 30, 30]], [80, [90, 0, 0]], [200, [40, 0, 0]]],
  precip: [[0, [235, 220, 180]], [250, [225, 205, 110]], [500, [160, 200, 100]], [1000, [60, 160, 90]], [2000, [30, 130, 160]], [3500, [30, 60, 160]], [6000, [60, 20, 120]]],
  seq: [[0, [20, 20, 30]], [0.25, [60, 40, 120]], [0.5, [180, 60, 110]], [0.75, [250, 150, 60]], [1, [250, 250, 160]]],
  green: [[0, [60, 50, 40]], [0.3, [150, 140, 80]], [0.6, [90, 160, 70]], [1, [20, 110, 40]]],
  anomaly: [[-8, [40, 80, 220]], [0, [230, 230, 230]], [8, [220, 60, 40]]]
};

WM.Render.HZC = [[230, 70, 60], [255, 120, 30], [60, 160, 255], [80, 220, 230], [190, 110, 255], [230, 200, 70], [255, 80, 160], [170, 130, 90]];
WM.Render.LAYERS = [
  ['satellite', 'Satellite (true colour)'], ['elevation', 'Elevation / bathymetry'], ['plates', 'Tectonic plates & boundaries'],
  ['crustAge', 'Crust type & age'], ['volcanism', 'Volcanism & orogeny'], ['temperature', 'Temperature'], ['precip', 'Precipitation'],
  ['currents', 'Sea-surface temperature anomaly'], ['storms', 'Tropical cyclone exposure'], ['hazard', 'Natural hazard exposure'], ['hazardkind', 'Dominant natural hazard'], ['koppen', 'Köppen climate'], ['holdridge', 'Holdridge life zones'], ['biome', 'Biomes'], ['npp', 'Net primary productivity'],
  ['rock', 'Bedrock geology'], ['soil', 'Soil orders'], ['fertility', 'Soil fertility'], ['habitability', 'Habitability'],
  ['population', 'Population density'], ['political', 'Political'], ['landuse', 'Land use'], ['access', 'Travel time to starport'], ['culture', 'Cultures'], ['radiation', 'Radiation (if any)']
];

WM.Render.hslToRgb = function (s) {
  var m = /hsl\((\d+),(\d+)%,(\d+)%\)/.exec(s); if (!m) return [128, 128, 128];
  var h = +m[1] / 360, sat = +m[2] / 100, l = +m[3] / 100;
  var q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat, p = 2 * l - q;
  function f(t) { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; }
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
};

WM.Render.hillshade = function (W) {
  var g = W.grid, N = g.N, s = new Float32Array(N), Wd = g.W, H = g.H;
  for (var y = 0; y < H; y++) for (var x = 0; x < Wd; x++) {
    var i = y * Wd + x;
    var e = Math.max(0, W.elev[y * Wd + (x + 1) % Wd]), w = Math.max(0, W.elev[y * Wd + (x - 1 + Wd) % Wd]);
    var n = Math.max(0, W.elev[Math.max(0, y - 1) * Wd + x]), so = Math.max(0, W.elev[Math.min(H - 1, y + 1) * Wd + x]);
    var dx = (e - w) / (2 * g.dxKm[y]), dy = (n - so) / (2 * g.dyKm);
    s[i] = WM.clamp(0.5 + (-dx + dy) * 0.035, 0, 1);
  }
  return s;
};

// bake a layer into an ImageData-sized RGBA buffer at grid resolution
WM.Render.bake = function (W, layer, month, unshaded) {
  var g = W.grid, N = g.N, P = W.sim, img = new Uint8ClampedArray(N * 4), i;
  var R = WM.Render.RAMPS, ramp = WM.Render.ramp;
  if (!W._shade) W._shade = WM.Render.hillshade(W);
  var sh = W._shade;
  var T = month >= 0 ? W.tempM[month] : W.tempAnn, Pr = month >= 0 ? W.precipM[month] : W.precipAnn, pm = month >= 0 ? 12 : 1;
  var maxPop = 0; if (W.pop) for (i = 0; i < N; i++) maxPop = Math.max(maxPop, W.pop[i] / g.area[i]);
  var plateCols = W.plates.map(function (p, k) { return WM.Render.hslToRgb('hsl(' + ((k * 137) % 360) + ',' + (p.oceanic ? 35 : 65) + '%,' + (p.oceanic ? 40 : 58) + '%)'); });
  var polCols = (W.polities || []).map(function (p) { return WM.Render.hslToRgb(p.color); });
  var culCols = (W.cultures || []).map(function (c) { return WM.Render.hslToRgb(c.color); });
  for (i = 0; i < N; i++) {
    var h = W.elev[i], c, land = h > 0 || !P.hasOceans, shade = land ? (0.55 + 0.9 * sh[i]) : 1;
    var water = !land || W.lake[i] === 1 || W.lake[i] === 2;
    switch (layer) {
      case 'satellite':
        c = WM.Surface.color(W, P, i, month); if (water) shade = 1;
        break;
      case 'elevation': c = land ? ramp(R.land, h - (W.datum || 0)) : ramp(R.ocean, h); if (W.lake[i] === 1 || W.lake[i] === 2) c = [80, 140, 190]; break;
      case 'plates':
        c = plateCols[W.plate[i]].slice();
        if (W.bType[i]) c = [[0, 0, 0], [255, 60, 60], [40, 40, 200], [255, 140, 0], [255, 200, 0], [60, 255, 120], [200, 60, 255], [240, 240, 240]][W.bType[i]];
        if (!land) { c[0] *= 0.75; c[1] *= 0.75; c[2] *= 0.85; }
        shade = 0.7 + 0.6 * sh[i];
        break;
      case 'crustAge': c = W.crust[i] ? ramp(R.seq, WM.clamp(W.crustAge[i] / 4, 0, 1)) : ramp([[0, [255, 80, 60]], [0.06, [240, 200, 60]], [0.12, [60, 160, 200]], [0.2, [20, 40, 120]]], W.crustAge[i]); break;
      case 'volcanism': c = ramp(R.seq, WM.clamp(W.volc[i] * 0.8 + W.orog[i] * 0.3, 0, 1)); if (!land) { c = [c[0] * 0.6, c[1] * 0.6, c[2] * 0.8]; } break;
      case 'temperature': c = ramp(R.temp, T[i]); shade = land ? 0.8 + 0.4 * sh[i] : 1; break;
      case 'precip': c = ramp(R.precip, Pr[i] * pm); if (!land) { c = [c[0] * 0.75, c[1] * 0.75, c[2] * 0.85]; } shade = land ? 0.8 + 0.4 * sh[i] : 1; break;
      case 'currents': c = !land ? ramp(R.anomaly, W.currents[i]) : [90, 90, 90]; break;
      case 'storms': c = ramp([[0, [40, 50, 60]], [0.2, [70, 110, 160]], [0.5, [230, 200, 80]], [0.8, [230, 90, 40]], [1, [170, 20, 60]]], W.cyclone ? W.cyclone[i] : 0); if (!land) { c = [c[0] * 0.8, c[1] * 0.8, c[2] * 0.9]; } break;
      case 'hazard': c = ramp([[0, [30, 40, 35]], [0.15, [60, 110, 70]], [0.35, [220, 200, 80]], [0.6, [230, 110, 40]], [1, [190, 30, 50]]], W.hazard ? WM.clamp(W.hazard[i] / 0.6, 0, 1) : 0); if (!land) c = [c[0] * 0.45, c[1] * 0.5, c[2] * 0.7]; shade = land ? 0.85 + 0.3 * sh[i] : 1; break;
      case 'hazardkind':
        if (!W.hazards) { c = [60, 60, 60]; break; }
        var hk = -1, hv = 0.2; WM.Hazards.KINDS.forEach(function (kd, n) { var v = W.hazards[kd[0]][i]; if (v > hv) { hv = v; hk = n; } });
        if (!land) { c = hk === 0 || hk === 1 ? [70, 40, 50] : [22, 30, 48]; break; }
        c = hk < 0 ? [70, 80, 70] : WM.Render.HZC[hk].map(function (x) { return x * (0.45 + 0.55 * hv); }); shade = 0.85 + 0.3 * sh[i]; break;
      case 'holdridge':
        if (!land || W.holdridge[i] < 0) { c = [25, 45, 85]; break; }
        var hz = WM.HOLDRIDGE.names[W.holdridge[i]], nz = WM.HOLDRIDGE.regions[hz.region][1].length;
        var wetF = nz > 1 ? hz.idx / (nz - 1) : 0, hue = [0, 200, 150, 110, 70, 45, 25][hz.region];
        c = hz.region === 0 ? [235, 240, 245] : WM.Render.hslToRgb('hsl(' + Math.round(hue + 60 * wetF * (hz.region > 3 ? -0.3 : 0.4)) + ',' + Math.round(25 + 55 * wetF) + '%,' + Math.round(72 - 38 * wetF) + '%)');
        shade = 0.85 + 0.3 * sh[i]; break;
      case 'koppen': c = (WM.KOPPEN[W.koppen[i]] || [80, 80, 80]).slice(); if (!land) c = [25, 45, 85]; shade = land ? 0.85 + 0.3 * sh[i] : 1; break;
      case 'biome': c = WM.Biomes.color(W, i, P).slice(); shade = 1; break;
      case 'npp': c = land ? ramp(R.green, WM.clamp(W.npp[i] / 2500, 0, 1)) : [20, 30, 50]; break;
      case 'rock': c = WM.ROCKS[W.rock[i]].c.slice(); shade = 0.8 + 0.4 * sh[i]; break;
      case 'soil': c = land && !water ? WM.SOILS[W.soil[i]].c.slice() : [25, 40, 70]; break;
      case 'fertility': c = land && !water ? ramp(R.green, W.fertility[i]) : [25, 40, 70]; break;
      case 'habitability': c = ramp(R.seq, W.habitability[i]); if (!land) c = [c[0] * 0.5 + 10, c[1] * 0.5 + 20, c[2] * 0.5 + 50]; break;
      case 'population':
        var d = W.pop[i] / g.area[i];
        c = d > 0.001 ? ramp(R.seq, WM.clamp(Math.log10(d * 100 + 1) / Math.log10(maxPop * 100 + 1), 0, 1)) : (land ? [45, 45, 50] : [15, 22, 40]);
        break;
      case 'political': case 'culture':
        var base = land ? 150 + 60 * (sh[i] - 0.5) : 0;
        c = land ? [base, base, base * 0.95] : ramp(R.ocean, h);
        var o = layer === 'political' ? W.owner[i] : (W.pop[i] > 1 ? W.culture[i] : -1);
        var cc = o >= 0 ? (layer === 'political' ? polCols[o] : culCols[o]) : null;
        if (cc && (land || layer === 'political' && P.seaCities)) c = [c[0] * 0.35 + cc[0] * 0.65, c[1] * 0.35 + cc[1] * 0.65, c[2] * 0.35 + cc[2] * 0.65];
        if (W.lake[i] === 1 || W.lake[i] === 2) c = [70, 120, 170];
        shade = 1;
        break;
      case 'landuse':
        var lu = W.landUse ? W.landUse[i] : 0;
        if (lu > 0) c = WM.LANDUSE[lu].c.slice();
        else if (land) { var bc = WM.Biomes.color(W, i, P), gy = (bc[0] + bc[1] + bc[2]) / 3; c = [gy * 0.55 + bc[0] * 0.2, gy * 0.55 + bc[1] * 0.2, gy * 0.55 + bc[2] * 0.2]; }
        else c = ramp(R.ocean, h);
        if (land && (W.lake[i] === 1 || W.lake[i] === 2)) c = [70, 120, 170];
        shade = land ? 0.85 + 0.3 * sh[i] : 1; break;
      case 'access':
        var ah = W.transport && W.transport.access ? W.transport.access[i] : Infinity;
        if (!land && !(ah < Infinity && W.transport.trafWater && W.transport.trafWater[i] > 0)) { c = ramp(R.ocean, h); c = [c[0] * 0.7, c[1] * 0.7, c[2] * 0.7]; }
        else if (!isFinite(ah)) c = [70, 60, 70];
        else c = ramp([[0, [255, 250, 200]], [0.25, [250, 200, 70]], [0.45, [220, 110, 50]], [0.65, [150, 50, 90]], [0.85, [60, 30, 90]], [1, [25, 15, 40]]], WM.clamp(Math.log10(ah + 1) / 3.4, 0, 1));
        shade = land ? 0.85 + 0.3 * sh[i] : 1; break;
      case 'radiation': c = W.radiation ? ramp([[0, [30, 40, 30]], [0.5, [120, 200, 60]], [1, [240, 255, 80]]], W.radiation[i]) : [50, 50, 50]; break;
      default: c = [255, 0, 255];
    }
    if (W.ice[i] === 2 && layer === 'elevation') c = [238, 243, 248];
    if (unshaded) shade = 1;
    img[i * 4] = c[0] * shade; img[i * 4 + 1] = c[1] * shade; img[i * 4 + 2] = c[2] * shade; img[i * 4 + 3] = 255;
  }
  return img;
};

/* ------------- Map view (canvas wrapper) ------------- */
WM.MapView = function (canvas) {
  this.cv = canvas; this.ctx = canvas.getContext('2d');
  this.mode = 'flat'; this.zoom = 1; this.ox = 0; this.oy = 0; this.rotLon = 0; this.rotLat = 0.3;
  this.layer = 'satellite'; this.month = -1;
  this.ov = { rivers: true, cities: true, roads: true, sealanes: true, airways: false, ports: true, borders: true, labels: true, wind: false, ocurrents: false, deposits: false, ruins: false, sites: false, graticule: false, hexes: false };
  this.hexSize = 8;
  this.off = document.createElement('canvas');
  var self = this, drag = null;
  canvas.addEventListener('mousedown', function (e) { drag = { x: e.clientX, y: e.clientY, ox: self.ox, oy: self.oy, rl: self.rotLon, rt: self.rotLat, moved: false }; });
  window.addEventListener('mouseup', function (e) { if (drag && !drag.moved && self.onClick) self.onClick(self.pick(e)); drag = null; });
  window.addEventListener('mousemove', function (e) {
    if (drag) {
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (self.mode === 'flat') { self.ox = drag.ox + dx; self.oy = drag.oy + dy; }
      else { var r = Math.min(self.cv.width, self.cv.height) * 0.45 * self.zoom; self.rotLon = drag.rl - dx / r; self.rotLat = WM.clamp(drag.rt + dy / r, -1.55, 1.55); }
      self.draw();
    } else if (e.target === canvas && self.onHover) self.onHover(self.pick(e), e);
  });
  canvas.addEventListener('wheel', function (e) {
    e.preventDefault();
    var f = e.deltaY < 0 ? 1.15 : 1 / 1.15, rect = canvas.getBoundingClientRect();
    var mx = (e.clientX - rect.left) * canvas.width / rect.width, my = (e.clientY - rect.top) * canvas.height / rect.height;
    var nz = WM.clamp(self.zoom * f, 0.5, 256); f = nz / self.zoom;
    if (self.mode === 'flat') { self.ox = mx - (mx - self.ox) * f; self.oy = my - (my - self.oy) * f; }
    self.zoom = nz; self.draw();
  }, { passive: false });
};
WM.MapView.prototype.setWorld = function (W) { this.W = W; this.route = null; this.rebake(); this.fit(); };
WM.MapView.prototype.fit = function () {
  var cw = this.cv.width, ch = this.cv.height;
  this.zoom = 1; this.baseW = Math.min(cw, ch * 2); this.ox = (cw - this.baseW) / 2; this.oy = (ch - this.baseW / 2) / 2; this.draw();
};
WM.MapView.prototype.rebake = function () {
  if (!this.W) return;
  var g = this.W.grid; this.off.width = g.W; this.off.height = g.H;
  var img = WM.Render.bake(this.W, this.layer, this.month);
  var octx = this.off.getContext('2d'), id = octx.createImageData(g.W, g.H); id.data.set(img); octx.putImageData(id, 0, 0);
  this.baked = img;
  var ub = WM.Render.bake(this.W, this.layer, this.month, true), bc = new Uint8ClampedArray(g.N * 3);
  for (var i = 0; i < g.N; i++) { bc[i * 3] = ub[i * 4]; bc[i * 3 + 1] = ub[i * 4 + 1]; bc[i * 3 + 2] = ub[i * 4 + 2]; }
  this.baseCol = bc; this.bakeId = (this.bakeId || 0) + 1; this.det = null; this.job = null;
  this.draw();
};
WM.MapView.prototype.resize = function () {
  var r = this.cv.parentElement.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  this.cv.width = Math.max(200, r.width * dpr); this.cv.height = Math.max(150, r.height * dpr);
  this.cv.style.width = r.width + 'px'; this.cv.style.height = r.height + 'px';
  this.dpr = dpr; this.fit();
};
// projection: lat/lon (rad) -> canvas px
WM.MapView.prototype.project = function (lat, lon) {
  if (this.mode === 'flat') {
    var s = this.baseW * this.zoom;
    return { x: this.ox + (lon + Math.PI) / (2 * Math.PI) * s, y: this.oy + (0.5 - lat / Math.PI) * s / 2, v: true };
  }
  var R = Math.min(this.cv.width, this.cv.height) * 0.45 * this.zoom, cx = this.cv.width / 2, cy = this.cv.height / 2;
  var l = lon - this.rotLon, cl = Math.cos(lat);
  var x = cl * Math.sin(l), y = Math.sin(lat), z = cl * Math.cos(l);
  var y2 = y * Math.cos(this.rotLat) - z * Math.sin(this.rotLat), z2 = y * Math.sin(this.rotLat) + z * Math.cos(this.rotLat);
  return { x: cx + x * R, y: cy - y2 * R, v: z2 > 0 };
};
WM.MapView.prototype.unproject = function (px, py) {
  if (this.mode === 'flat') {
    var s = this.baseW * this.zoom, u = (px - this.ox) / s, v = (py - this.oy) / (s / 2);
    if (v < 0 || v > 1) return null;
    u = u - Math.floor(u);
    return { lat: (0.5 - v) * Math.PI, lon: u * 2 * Math.PI - Math.PI };
  }
  var R = Math.min(this.cv.width, this.cv.height) * 0.45 * this.zoom, x = (px - this.cv.width / 2) / R, y2 = -(py - this.cv.height / 2) / R;
  var rr = x * x + y2 * y2; if (rr > 1) return null;
  var z2 = Math.sqrt(1 - rr);
  var y = y2 * Math.cos(this.rotLat) + z2 * Math.sin(this.rotLat), z = -y2 * Math.sin(this.rotLat) + z2 * Math.cos(this.rotLat);
  return { lat: Math.asin(WM.clamp(y, -1, 1)), lon: Math.atan2(x, z) + this.rotLon };
};
WM.MapView.prototype.pick = function (e) {
  if (!this.W) return -1;
  var rect = this.cv.getBoundingClientRect();
  var p = this.unproject((e.clientX - rect.left) * this.cv.width / rect.width, (e.clientY - rect.top) * this.cv.height / rect.height);
  if (!p) return -1;
  var lon = ((p.lon + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  return this.W.grid.cellAt(p.lat, lon);
};
WM.MapView.prototype.cellXY = function (i) { var g = this.W.grid; return this.project(g.lat[i], g.lon[i]); };

WM.MapView.prototype.viewKey = function () {
  return [this.mode, this.zoom.toFixed(6), Math.round(this.ox), Math.round(this.oy), this.rotLon.toFixed(6), this.rotLat.toFixed(6), this.cv.width, this.cv.height, this.bakeId, this.ov.borders ? 1 : 0].join('|');
};
WM.MapView.prototype.draw = function () {
  var ctx = this.ctx, cv = this.cv, W = this.W;
  ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, cv.width, cv.height);
  if (!W) return;
  var key = this.viewKey(), det = this.det, exact = det && det.key === key;
  if (this.syncDetail && !exact && this.baseCol) { // offscreen snapshots: render detail immediately
    var ps = new WM.Detail.Pass(this, 1); ps.run(1e9);
    det = this.det = { key: key, canvas: ps.canvas, step: 1, mode: this.mode, ox: this.ox, oy: this.oy, s: this.baseW * this.zoom, w: ps.w, h: ps.h }; exact = true;
  }
  if (!exact) {
    if (this.mode === 'flat') {
      var s = this.baseW * this.zoom;
      ctx.imageSmoothingEnabled = true;
      var x0 = this.ox - Math.ceil((this.ox) / s) * s; // tile horizontally for wrap
      for (var x = x0; x < cv.width; x += s) ctx.drawImage(this.off, x, this.oy, s, s / 2);
      if (det && det.mode === 'flat') { // reuse the last detailed frame, transformed, until the new one is ready
        var k = s / det.s;
        ctx.drawImage(det.canvas, this.ox - det.ox * k, this.oy - det.oy * k, det.w * det.step * k, det.h * det.step * k);
      }
    } else this.drawGlobe();
    this.scheduleDetail(key);
  } else {
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(det.canvas, 0, 0, det.w * det.step, det.h * det.step);
    if (this.mode === 'globe') this.drawRim();
    if (det.step > 1) this.scheduleDetail(key);
  }
  this.drawOverlays();
};
WM.MapView.prototype.scheduleDetail = function (key) {
  if (this.syncDetail || !this.baseCol || typeof WM.Detail === 'undefined') return;
  if (this.job && this.job.key === key) return;
  var self = this; clearTimeout(this._dt); this.job = null;
  this._dt = setTimeout(function () {
    if (self.viewKey() !== key) return;
    var start = self.det && self.det.key === key ? self.det.step : 99;
    var steps = [4, 2, 1].filter(function (s) { return s < start; });
    if (!steps.length) return;
    var job = self.job = { key: key, steps: steps, pass: new WM.Detail.Pass(self, steps[0]) };
    (function slice() {
      if (self.job !== job || self.viewKey() !== key) return;
      if (job.pass.run(22)) {
        var ps = job.pass;
        self.det = { key: key, canvas: ps.canvas, step: ps.step, mode: self.mode, ox: self.ox, oy: self.oy, s: self.baseW * self.zoom, w: ps.w, h: ps.h };
        job.steps.shift();
        self.drawNoSchedule();
        if (!job.steps.length) { self.job = null; return; }
        job.pass = new WM.Detail.Pass(self, job.steps[0]);
      }
      setTimeout(slice, 0);
    })();
  }, this.det ? 110 : 30);
};
WM.MapView.prototype.drawNoSchedule = function () {
  var ctx = this.ctx, det = this.det;
  ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, this.cv.width, this.cv.height);
  ctx.imageSmoothingEnabled = true; ctx.drawImage(det.canvas, 0, 0, det.w * det.step, det.h * det.step);
  if (this.mode === 'globe') this.drawRim();
  this.drawOverlays();
};
WM.MapView.prototype.drawRim = function () {
  var cv = this.cv, ctx = this.ctx, P = this.W.sim;
  var R = Math.min(cv.width, cv.height) * 0.45 * this.zoom, cx = cv.width / 2, cy = cv.height / 2;
  if (P.pressure > 0.05 && R < 4 * Math.max(cv.width, cv.height)) {
    var grd = ctx.createRadialGradient(cx, cy, R * 0.98, cx, cy, R * 1.06);
    grd.addColorStop(0, P.breathable ? 'rgba(120,180,255,0.45)' : 'rgba(220,180,90,0.45)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grd; ctx.beginPath(); ctx.arc(cx, cy, R * 1.06, 0, Math.PI * 2); ctx.arc(cx, cy, R * 0.985, 0, Math.PI * 2, true); ctx.fill('evenodd');
  }
};
WM.MapView.prototype.drawGlobe = function () {
  var cv = this.cv, ctx = this.ctx, W = this.W, g = W.grid;
  var R = Math.min(cv.width, cv.height) * 0.45 * this.zoom, cx = cv.width / 2, cy = cv.height / 2;
  var step = this.dpr > 1 ? 3 : 2;
  var x0 = Math.max(0, Math.floor(cx - R)), x1 = Math.min(cv.width, Math.ceil(cx + R)), y0 = Math.max(0, Math.floor(cy - R)), y1 = Math.min(cv.height, Math.ceil(cy + R));
  var w = Math.ceil((x1 - x0) / step), h = Math.ceil((y1 - y0) / step);
  if (w <= 0 || h <= 0) return;
  var id = ctx.createImageData(w, h), d = id.data, img = this.baked;
  var cr = Math.cos(this.rotLat), sr = Math.sin(this.rotLat);
  for (var py = 0; py < h; py++) {
    var Y2 = -((y0 + py * step) - cy) / R;
    for (var px = 0; px < w; px++) {
      var X = ((x0 + px * step) - cx) / R, rr = X * X + Y2 * Y2;
      var o = (py * w + px) * 4;
      if (rr > 1) { d[o + 3] = 0; continue; }
      var z2 = Math.sqrt(1 - rr), y = Y2 * cr + z2 * sr, z = -Y2 * sr + z2 * cr;
      var lat = Math.asin(y), lon = Math.atan2(X, z) + this.rotLon;
      var gx = Math.floor(((lon / (2 * Math.PI) + 0.5) % 1 + 1) % 1 * g.W), gy = Math.min(g.H - 1, Math.floor((0.5 - lat / Math.PI) * g.H));
      var k = (gy * g.W + gx) * 4, lit = 0.55 + 0.45 * z2;
      d[o] = img[k] * lit; d[o + 1] = img[k + 1] * lit; d[o + 2] = img[k + 2] * lit; d[o + 3] = 255;
    }
  }
  var tmp = document.createElement('canvas'); tmp.width = w; tmp.height = h; tmp.getContext('2d').putImageData(id, 0, 0);
  ctx.imageSmoothingEnabled = true; ctx.drawImage(tmp, x0, y0, w * step, h * step);
  this.drawRim();
};

WM.MapView.prototype.seg = function (a, b) {
  var g = this.W.grid, p = this.project(g.lat[a], g.lon[a]), q = this.project(g.lat[b], g.lon[b]);
  if (!p.v || !q.v) return null;
  if (this.mode === 'flat' && Math.abs(p.x - q.x) > this.baseW * this.zoom / 2) return null;
  return [p, q];
};
WM.MapView.prototype.forWraps = function (fn) { // draw flat overlays repeated across horizontal wraps
  if (this.mode !== 'flat') { fn(0); return; }
  var s = this.baseW * this.zoom, x0 = this.ox - Math.ceil(this.ox / s) * s;
  for (var x = x0; x < this.cv.width; x += s) fn(x - this.ox);
};
WM.MapView.prototype.drawOverlays = function () {
  var ctx = this.ctx, W = this.W, g = W.grid, ov = this.ov, self = this, i, k;
  var px = Math.max(0.6, this.baseW * this.zoom / g.W) * (this.mode === 'flat' ? 1 : 0.8 * Math.min(this.cv.width, this.cv.height) * this.zoom / this.baseW);
  var sc = this.dpr || 1;
  this.forWraps(function (dx) {
    ctx.save(); ctx.translate(dx, 0);
    if (ov.graticule) {
      ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 1;
      for (var la = -60; la <= 60; la += 30) self.polyline(function (t) { return [la * WM.DEG, -Math.PI + t * 2 * Math.PI]; });
      for (var lo = -180; lo < 180; lo += 30) self.polyline(function (t) { return [(-90 + t * 180) * WM.DEG, lo * WM.DEG]; });
    }
    if (ov.borders && W.owner && !self.det && (self.layer === 'political' || self.layer === 'satellite' || self.layer === 'elevation')) {
      ctx.strokeStyle = self.layer === 'political' ? 'rgba(20,10,10,0.85)' : 'rgba(255,240,200,0.55)'; ctx.lineWidth = 1.2 * sc; ctx.setLineDash([3 * sc, 2 * sc]);
      ctx.beginPath();
      for (i = 0; i < g.N; i++) {
        var o = W.owner[i]; if (o < 0) continue;
        for (k = 1; k <= 3; k += 2) {
          var j = g.nbr[i * 8 + k]; if (j < 0) continue;
          if (W.owner[j] !== o && W.elev[j] > -500) {
            var p = self.cellXY(i), q = self.cellXY(j);
            if (!p.v || !q.v || Math.abs(p.x - q.x) > px * 3) continue;
            var mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2, ex = -(q.y - p.y) / 2, ey = (q.x - p.x) / 2;
            ctx.moveTo(mx - ex, my - ey); ctx.lineTo(mx + ex, my + ey);
          }
        }
      }
      ctx.stroke(); ctx.setLineDash([]);
    }
    var det = WM.Detail ? WM.Detail.prep(W) : null;
    var kmPerPx = self.mode === 'flat' ? 2 * Math.PI * g.R / (self.baseW * self.zoom) : g.R / (Math.min(self.cv.width, self.cv.height) * 0.45 * self.zoom);
    var half = self.mode === 'flat' ? self.baseW * self.zoom / 2 : 1e9;
    if (ov.rivers && det) {
      // smoothed, meandering channels; width follows Strahler order when zoomed out and real hydraulic width (~4.5*sqrt(Q) m) when zoomed in
      var buckets = {};
      det.rivers.forEach(function (ln) {
        var prev = null;
        for (var n = 0; n < ln.lat.length; n++) {
          var p = self.project(ln.lat[n], ln.lon[n]);
          if (!p.v) { prev = null; continue; }
          if (prev && Math.abs(p.x - prev.x) < half) {
            var ordw = Math.max(0.6, Math.min(px * 0.6, 0.45 + ln.ord[n] * 0.5)), realw = 4.5 * Math.sqrt(Math.max(1, ln.v[n])) / 1000 / kmPerPx;
            var wdt = Math.max(ordw, realw) * sc, key = (Math.round(wdt * 3) / 3).toFixed(2);
            (buckets[key] = buckets[key] || []).push(prev.x, prev.y, p.x, p.y);
          }
          prev = p;
        }
      });
      ctx.strokeStyle = self.layer === 'satellite' || self.layer === 'elevation' ? 'rgba(62,118,178,0.95)' : 'rgba(70,140,230,0.9)'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      Object.keys(buckets).sort(function (a2, b2) { return a2 - b2; }).forEach(function (kk) {
        var arr = buckets[kk]; ctx.lineWidth = +kk; ctx.beginPath();
        for (var m = 0; m < arr.length; m += 4) { ctx.moveTo(arr[m], arr[m + 1]); ctx.lineTo(arr[m + 2], arr[m + 3]); }
        ctx.stroke();
      });
    }
    if (det && (ov.roads || ov.sealanes)) {
      var TLr = W.sim.tech, tmax = 1; det.roads.forEach(function (rd) { if (rd.sea || rd.river) tmax = Math.max(tmax, rd.traffic || 0); });
      var zf = Math.min(1.8, 0.8 + 0.25 * Math.log2(self.zoom + 1));
      var drawLine = function (pts) {
        ctx.beginPath(); var prev = null;
        for (var n = 0; n < pts.lat.length; n++) {
          var p = self.project(pts.lat[n], pts.lon[n]);
          if (!p.v) { prev = null; continue; }
          if (prev && Math.abs(p.x - prev.x) < half) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y);
          prev = p;
        }
        ctx.stroke();
      };
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (ov.sealanes) det.roads.forEach(function (rd) {
        if (!rd.sea && !rd.river) return;
        var f = Math.sqrt((rd.traffic || 0) / tmax);
        ctx.strokeStyle = rd.river ? 'rgba(170,240,255,' + (0.5 + 0.4 * f) + ')' : 'rgba(225,240,255,' + (0.25 + 0.55 * f) + ')';
        ctx.lineWidth = (0.8 + 2.6 * f) * zf * sc; ctx.setLineDash(rd.river ? [] : [3 * sc, 4 * sc]); drawLine(rd.pts);
      });
      ctx.setLineDash([]);
      if (ov.roads) [1, 2, 3].forEach(function (cl) {
        det.roads.forEach(function (rd) {
          if (rd.sea || rd.river || (rd.cls || 1) !== cl) return;
          var lw = [0, 0.9, 1.7, 2.8][cl] * zf * sc;
          if (cl === 3 && TLr >= 2) { // railways / maglev: casing plus a light core
            ctx.strokeStyle = 'rgba(30,20,20,0.85)'; ctx.lineWidth = lw + 1.6 * sc; drawLine(rd.pts);
            ctx.strokeStyle = TLr >= 4 ? 'rgba(140,230,255,0.95)' : 'rgba(250,235,200,0.95)'; ctx.lineWidth = lw * 0.55; ctx.setLineDash(TLr >= 4 ? [] : [5 * sc, 3 * sc]); drawLine(rd.pts); ctx.setLineDash([]);
            return;
          }
          ctx.strokeStyle = cl === 1 ? 'rgba(150,105,60,0.75)' : (TLr >= 3 ? 'rgba(255,205,110,0.9)' : 'rgba(185,120,60,0.95)');
          ctx.lineWidth = lw; ctx.setLineDash(cl === 1 ? [2 * sc, 2.5 * sc] : []); drawLine(rd.pts); ctx.setLineDash([]);
        });
      });
    }
    if (ov.airways && W.transport && W.transport.air && W.transport.air.length) {
      W.transport.air.forEach(function (ar) {
        var A = W.cities[ar.a].cell, B = W.cities[ar.b].cell, ax = g.x[A], ay = g.y[A], az = g.z[A], bx = g.x[B], by = g.y[B], bz = g.z[B];
        var om = Math.acos(WM.clamp(ax * bx + ay * by + az * bz, -1, 1)), so = Math.sin(om) || 1;
        ctx.strokeStyle = ar.mode === 'orbital shuttle' ? 'rgba(255,160,255,0.8)' : 'rgba(255,255,255,0.65)'; ctx.lineWidth = 1.1 * sc; ctx.setLineDash([1.5 * sc, 3 * sc]);
        ctx.beginPath(); var prev = null;
        for (var n = 0; n <= 40; n++) {
          var t = n / 40, fa = Math.sin((1 - t) * om) / so, fb = Math.sin(t * om) / so, x = fa * ax + fb * bx, y = fa * ay + fb * by, z = fa * az + fb * bz;
          var p = self.project(Math.asin(WM.clamp(z, -1, 1)), Math.atan2(y, x));
          if (!p.v) { prev = null; continue; }
          if (prev && Math.abs(p.x - prev.x) < half) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); prev = p;
        }
        ctx.stroke(); ctx.setLineDash([]);
      });
    }
    if (self.route && self.route.length > 1) {
      ctx.strokeStyle = 'rgba(255,61,242,0.9)'; ctx.lineWidth = 3.5 * sc; ctx.lineCap = 'round'; ctx.beginPath(); var pr = null;
      self.route.forEach(function (c) { var p = self.cellXY(c); if (!p.v) { pr = null; return; } if (pr && Math.abs(p.x - pr.x) < half) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); pr = p; });
      ctx.stroke();
    }
    if (ov.wind && W.windU) {
      var m = self.month >= 0 ? self.month : 0, U = W.windU[m], V = W.windV[m], st = Math.max(2, Math.round(g.W / 48));
      ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1 * sc; ctx.beginPath();
      for (var yy = Math.floor(st / 2); yy < g.H; yy += st) for (var xx = 0; xx < g.W; xx += Math.max(1, Math.round(st / Math.max(0.3, g.rowCos[yy])))) {
        i = yy * g.W + xx; var c0 = self.cellXY(i); if (!c0.v) continue;
        var len = 10 * sc * Math.min(1.5, Math.sqrt(U[i] * U[i] + V[i] * V[i])), ang = Math.atan2(-V[i], U[i]);
        var ex2 = c0.x + Math.cos(ang) * len, ey2 = c0.y + Math.sin(ang) * len;
        ctx.moveTo(c0.x, c0.y); ctx.lineTo(ex2, ey2);
        ctx.moveTo(ex2, ey2); ctx.lineTo(ex2 - Math.cos(ang - 0.5) * 3 * sc, ey2 - Math.sin(ang - 0.5) * 3 * sc);
        ctx.moveTo(ex2, ey2); ctx.lineTo(ex2 - Math.cos(ang + 0.5) * 3 * sc, ey2 - Math.sin(ang + 0.5) * 3 * sc);
      }
      ctx.stroke();
    }
    if (ov.ocurrents && W.oceanU) {
      var st5 = Math.max(2, Math.round(g.W / 64 / Math.max(1, Math.min(4, self.zoom / 1.5))));
      ctx.lineWidth = 1.1 * sc; ctx.beginPath();
      for (var y5 = Math.floor(st5 / 2); y5 < g.H; y5 += st5) for (var x5 = 0; x5 < g.W; x5 += Math.max(1, Math.round(st5 / Math.max(0.3, g.rowCos[y5])))) {
        var i5 = y5 * g.W + x5, su = W.oceanU[i5], sv = W.oceanV[i5], spd5 = Math.sqrt(su * su + sv * sv); if (spd5 < 0.02) continue;
        var c5 = self.cellXY(i5); if (!c5.v || c5.x < -20 || c5.x > self.cv.width + 20 || c5.y < -20 || c5.y > self.cv.height + 20) continue;
        var len5 = (5 + 16 * Math.min(1, spd5 / 0.6)) * sc, ang5 = Math.atan2(-sv, su), ex5 = c5.x + Math.cos(ang5) * len5, ey5 = c5.y + Math.sin(ang5) * len5;
        ctx.moveTo(c5.x, c5.y); ctx.lineTo(ex5, ey5);
        ctx.moveTo(ex5, ey5); ctx.lineTo(ex5 - Math.cos(ang5 - 0.5) * 3.5 * sc, ey5 - Math.sin(ang5 - 0.5) * 3.5 * sc);
        ctx.moveTo(ex5, ey5); ctx.lineTo(ex5 - Math.cos(ang5 + 0.5) * 3.5 * sc, ey5 - Math.sin(ang5 + 0.5) * 3.5 * sc);
      }
      ctx.strokeStyle = 'rgba(150,230,255,0.75)'; ctx.stroke();
    }
    if (ov.hexes && self.mode === 'flat') self.drawHexes();
    if (ov.deposits && W.deposits) {
      ctx.font = (9 * sc) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      W.deposits.forEach(function (d) { var p = self.cellXY(d.cell); if (!p.v) return; var R2 = WM.RESOURCES[d.type]; ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(p.x - 9 * sc, p.y - 6 * sc, 18 * sc, 12 * sc); ctx.fillStyle = R2.c; ctx.fillText(R2.sym, p.x, p.y); });
    }
    if (ov.ruins && W.ruins) {
      W.ruins.forEach(function (r) { var p = self.cellXY(r.cell); if (!p.v) return; ctx.strokeStyle = r.kind === 'alien ruin' ? '#d08cff' : '#c9b38a'; ctx.lineWidth = 1.5 * sc; ctx.beginPath(); ctx.moveTo(p.x - 4 * sc, p.y - 4 * sc); ctx.lineTo(p.x + 4 * sc, p.y + 4 * sc); ctx.moveTo(p.x + 4 * sc, p.y - 4 * sc); ctx.lineTo(p.x - 4 * sc, p.y + 4 * sc); ctx.stroke(); });
    }
    if (ov.sites && W.sites) {
      ctx.font = 'bold ' + (10 * sc) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      W.sites.forEach(function (s4, n) {
        var p = self.cellXY(s4.cell); if (!p.v) return;
        ctx.fillStyle = s4.kind === 'danger' ? '#e0483e' : '#3ec6e0'; ctx.beginPath();
        ctx.moveTo(p.x, p.y - 7 * sc); ctx.lineTo(p.x + 7 * sc, p.y); ctx.lineTo(p.x, p.y + 7 * sc); ctx.lineTo(p.x - 7 * sc, p.y); ctx.fill();
        ctx.fillStyle = '#000'; ctx.fillText(String(n + 1), p.x, p.y + 0.5);
      });
    }
    if (ov.cities && W.cities) {
      var top = W.cities.length ? W.cities[0].pop : 1;
      W.cities.forEach(function (c, n) {
        var p = self.cellXY(c.cell); if (!p.v) return;
        var r = (2 + 4 * Math.sqrt(c.pop / top)) * sc;
        var cap = c.roles.indexOf('capital') >= 0;
        ctx.fillStyle = cap ? '#ffd23f' : '#fff'; ctx.strokeStyle = '#111'; ctx.lineWidth = 1.2 * sc;
        if (ov.ports && W.transport) {
          if (c.roles.some(function (q) { return /starport/.test(q); })) { ctx.strokeStyle = '#ffb84d'; ctx.lineWidth = 1.6 * sc; ctx.beginPath(); ctx.arc(p.x, p.y, r + 4 * sc, 0, Math.PI * 2); ctx.stroke(); }
          var pt = W.transport.ports.filter(function (q) { return q.city === n; })[0];
          if (pt && pt.throughput > 0) { var ps2 = (pt.rank === 'Major port' ? 4.5 : 3.2) * sc, px2 = p.x - r - ps2 - 2 * sc; ctx.fillStyle = pt.kind === 'river' ? '#9ae8ff' : '#3fa2ff'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1 * sc; ctx.beginPath(); ctx.moveTo(px2, p.y - ps2); ctx.lineTo(px2 + ps2, p.y); ctx.lineTo(px2, p.y + ps2); ctx.lineTo(px2 - ps2, p.y); ctx.closePath(); ctx.fill(); ctx.stroke(); }
          ctx.fillStyle = cap ? '#ffd23f' : '#fff'; ctx.strokeStyle = '#111'; ctx.lineWidth = 1.2 * sc;
        }
        ctx.beginPath(); if (cap) WM.Render.star(ctx, p.x, p.y, r + 2 * sc); else ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        if (ov.labels && (n < 12 + self.zoom * 4 || cap)) {
          ctx.font = (cap ? 'bold ' : '') + (10.5 * sc) + 'px "Segoe UI", sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          ctx.lineWidth = 3 * sc; ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.strokeText(c.name, p.x + r + 3 * sc, p.y); ctx.fillStyle = '#fff'; ctx.fillText(c.name, p.x + r + 3 * sc, p.y);
        }
      });
    }
    if (ov.labels && W.features) {
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      W.features.forEach(function (f) {
        var p = self.cellXY(f.cell); if (!p.v) return;
        var st2 = { Continent: ['bold ' + 15 * sc + 'px Georgia, serif', 'rgba(255,245,220,0.9)'], Ocean: ['italic ' + 14 * sc + 'px Georgia, serif', 'rgba(170,210,255,0.85)'], Sea: ['italic ' + 12 * sc + 'px Georgia, serif', 'rgba(170,210,255,0.8)'], Mountains: ['italic ' + 11 * sc + 'px Georgia, serif', 'rgba(255,210,170,0.9)'], Island: [11 * sc + 'px Georgia, serif', 'rgba(255,245,220,0.85)'] }[f.type];
        if (!st2) return;
        if (f.type === 'Island' && self.zoom < 1.5) return;
        ctx.font = st2[0]; ctx.lineWidth = 3 * sc; ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        var txt = f.type === 'Continent' ? f.name.toUpperCase().split('').join(' ') : f.name;
        ctx.strokeText(txt, p.x, p.y); ctx.fillStyle = st2[1]; ctx.fillText(txt, p.x, p.y);
      });
    }
    if (self.selected >= 0 && self.selected !== undefined) {
      var ps = self.cellXY(self.selected); if (ps.v) { ctx.strokeStyle = '#ff3df2'; ctx.lineWidth = 2 * sc; ctx.beginPath(); ctx.arc(ps.x, ps.y, 8 * sc, 0, Math.PI * 2); ctx.stroke(); }
    }
    ctx.restore();
  });
};
WM.MapView.prototype.polyline = function (fn) {
  var ctx = this.ctx, prev = null; ctx.beginPath();
  for (var t = 0; t <= 1.0001; t += 1 / 120) {
    var ll = fn(t), p = this.project(ll[0], ll[1]);
    if (!p.v) { prev = null; continue; }
    if (prev) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y);
    prev = p;
  }
  ctx.stroke();
};
WM.MapView.prototype.drawHexes = function () {
  // hexcrawl overlay: flat-top hexes sized in grid cells at the equator
  var ctx = this.ctx, s = this.baseW * this.zoom, g = this.W.grid;
  var r = this.hexSize * s / g.W, hw = r * 1.5, hh = r * Math.sqrt(3);
  ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 1;
  ctx.beginPath();
  var cols = Math.ceil(s / hw) + 1, rows = Math.ceil(s / 2 / hh) + 1;
  for (var c = 0; c < cols; c++) for (var rr = 0; rr < rows; rr++) {
    var cx = this.ox + c * hw, cy = this.oy + rr * hh + (c % 2 ? hh / 2 : 0);
    if (cx < -r || cx > this.cv.width + r || cy < -r || cy > this.cv.height + r) continue;
    for (var k = 0; k <= 6; k++) { var a = Math.PI / 3 * k, x = cx + r * Math.cos(a), y = cy + r * Math.sin(a); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
  }
  ctx.stroke();
  if (r > 18) {
    ctx.fillStyle = 'rgba(255,255,255,0.45)'; ctx.font = Math.min(11, r / 3) + 'px monospace'; ctx.textAlign = 'center';
    for (c = 0; c < cols; c++) for (rr = 0; rr < rows; rr++) {
      var cx2 = this.ox + c * hw, cy2 = this.oy + rr * hh + (c % 2 ? hh / 2 : 0);
      if (cx2 < 0 || cx2 > this.cv.width || cy2 < 0 || cy2 > this.cv.height) continue;
      ctx.fillText(('0' + c).slice(-2) + ('0' + rr).slice(-2), cx2, cy2 - r * 0.6);
    }
  }
};
WM.Render.holdColor = function (k) {
  var hz = WM.HOLDRIDGE.names[k], nz = WM.HOLDRIDGE.regions[hz.region][1].length, wetF = nz > 1 ? hz.idx / (nz - 1) : 0, hue = [0, 200, 150, 110, 70, 45, 25][hz.region];
  return hz.region === 0 ? [235, 240, 245] : WM.Render.hslToRgb('hsl(' + Math.round(hue + 60 * wetF * (hz.region > 3 ? -0.3 : 0.4)) + ',' + Math.round(25 + 55 * wetF) + '%,' + Math.round(72 - 38 * wetF) + '%)');
};
WM.Render.star = function (ctx, x, y, r) {
  for (var k = 0; k < 10; k++) { var a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r * 0.45 : r; var px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr; if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py); }
  ctx.closePath();
};

/* Legends */
WM.Render.legend = function (W, layer) {
  var items = [], P = W.sim, i;
  function sw(c) { return 'rgb(' + c.map(Math.round).join(',') + ')'; }
  function grad(stops, fmt) { return { grad: stops.map(function (s) { return sw(s[1]); }), labels: [fmt(stops[0][0]), fmt(stops[stops.length - 1][0])] }; }
  var R = WM.Render.RAMPS;
  switch (layer) {
    case 'elevation': return { grad: R.ocean.concat(R.land).map(function (s) { return sw(s[1]); }), labels: ['-8 km', '+6 km'] };
    case 'temperature': return grad(R.temp.slice(0, 9), function (v) { return v + ' °C'; });
    case 'precip': return grad(R.precip, function (v) { return v + ' mm/yr'; });
    case 'currents': return grad(R.anomaly, function (v) { return (v > 0 ? '+' : '') + v + ' °C'; });
    case 'hazard': return { grad: ['rgb(30,40,35)', 'rgb(60,110,70)', 'rgb(220,200,80)', 'rgb(230,110,40)', 'rgb(190,30,50)'], labels: ['sheltered', 'disaster-prone'] };
    case 'hazardkind': return { items: [['Low exposure', 'rgb(70,80,70)']].concat(WM.Hazards.KINDS.map(function (kd, n) { return [kd[1], 'rgb(' + WM.Render.HZC[n].join(',') + ')']; })) };
    case 'storms': return { grad: ['rgb(40,50,60)', 'rgb(70,110,160)', 'rgb(230,200,80)', 'rgb(230,90,40)', 'rgb(170,20,60)'], labels: ['none', 'frequent landfalls'] };
    case 'holdridge': var hs = {}; for (i = 0; i < W.grid.N; i++) if (W.holdridge[i] >= 0) hs[W.holdridge[i]] = 1;
      return { items: Object.keys(hs).map(function (k) { var cc = WM.Render.bake ? null : null; return [WM.HOLDRIDGE.names[k].n, 'rgb(' + WM.Render.holdColor(+k).map(Math.round).join(',') + ')']; }) };
    case 'npp': return { grad: R.green.map(function (s) { return sw(s[1]); }), labels: ['0', '2500 g/m²/yr'] };
    case 'fertility': return { grad: R.green.map(function (s) { return sw(s[1]); }), labels: ['barren', 'rich'] };
    case 'habitability': case 'volcanism': case 'population': return { grad: R.seq.map(function (s) { return sw(s[1]); }), labels: ['low', 'high'] };
    case 'plates': return { items: WM.BOUNDARY.slice(1).map(function (n, k) { return [n, sw([[255, 60, 60], [40, 40, 200], [255, 140, 0], [255, 200, 0], [60, 255, 120], [200, 60, 255], [240, 240, 240]][k])]; }) };
    case 'satellite': return WM.Surface.legend(W, P);
    case 'biome':
      var seen = {}; for (i = 0; i < W.grid.N; i++) seen[W.biome[i]] = 1;
      return { items: Object.keys(seen).map(function (b) { return [WM.BIOMES[b].n, sw(WM.Biomes.color(W, W.biome.indexOf(+b), P))]; }) };
    case 'koppen':
      var ks = {}; for (i = 0; i < W.grid.N; i++) ks[W.koppen[i]] = (ks[W.koppen[i]] || 0) + 1;
      return { items: Object.keys(ks).filter(function (k) { return k !== 'Ocean'; }).sort().map(function (k) { return [k, sw(WM.KOPPEN[k] || [80, 80, 80])]; }) };
    case 'rock': var rs = {}; for (i = 0; i < W.grid.N; i++) rs[W.rock[i]] = 1; return { items: Object.keys(rs).map(function (r) { return [WM.ROCKS[r].n, sw(WM.ROCKS[r].c)]; }) };
    case 'soil': var ss = {}; for (i = 0; i < W.grid.N; i++) if (W.elev[i] > 0) ss[W.soil[i]] = 1; return { items: Object.keys(ss).map(function (r) { return [WM.SOILS[r].n, sw(WM.SOILS[r].c)]; }) };
    case 'political': return { items: W.polities.filter(function (p) { return p.alive; }).map(function (p) { return [p.name, p.color]; }) };
    case 'access': return { grad: [[255, 250, 200], [250, 200, 70], [220, 110, 50], [150, 50, 90], [60, 30, 90], [25, 15, 40]].map(sw), labels: ['1 h', '1 day', '1 week', '3 months+'] };
    case 'landuse': var lus = {}; if (W.landUse) for (i = 0; i < W.grid.N; i++) lus[W.landUse[i]] = (lus[W.landUse[i]] || 0) + 1;
      return { items: Object.keys(lus).filter(function (k) { return +k > 0; }).map(function (k) { return [WM.LANDUSE[k].n, sw(WM.LANDUSE[k].c)]; }) };
    case 'culture': return { items: W.cultures.map(function (c) { return [c.name, c.color]; }) };
    case 'crustAge': return { items: [['Young oceanic crust', 'rgb(255,80,60)'], ['Old oceanic crust', 'rgb(20,40,120)'], ['Young continental', 'rgb(60,40,120)'], ['Ancient shield', 'rgb(250,250,160)']] };
  }
  return { items: [] };
};
