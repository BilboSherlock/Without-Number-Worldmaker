/* Without Number Worldmaker — core utilities: RNG, noise, spherical grid, heap, names */
'use strict';
var WM = window.WM = window.WM || {};

/* ---------- math helpers ---------- */
WM.clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
WM.lerp = function (a, b, t) { return a + (b - a) * t; };
WM.smooth = function (e0, e1, x) { var t = WM.clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
WM.wrapLon = function (lon) { return lon - Math.floor((lon + Math.PI) / (2 * Math.PI)) * 2 * Math.PI; }; // into [-pi, pi)
WM.gauss = function (x, w) { return Math.exp(-(x * x) / (w * w)); };
WM.DEG = Math.PI / 180;

/* ---------- seeded RNG (cyrb128 + sfc32) ---------- */
WM.hashSeed = function (str) {
  str = String(str);
  var h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (var i = 0, k; i < str.length; i++) {
    k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  return [(h1 ^ h2 ^ h3 ^ h4) >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0];
};
WM.RNG = function (seed) {
  var s = WM.hashSeed(seed), a = s[0], b = s[1], c = s[2], d = s[3];
  var f = function () {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    var t = (a + b) | 0;
    a = b ^ (b >>> 9); b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0; t = (t + d) | 0; c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (var i = 0; i < 15; i++) f();
  f.range = function (lo, hi) { return lo + f() * (hi - lo); };
  f.int = function (lo, hi) { return lo + Math.floor(f() * (hi - lo + 1)); };
  f.pick = function (arr) { return arr[Math.floor(f() * arr.length)]; };
  f.chance = function (p) { return f() < p; };
  f.d = function (n, s) { var t = 0; for (var i = 0; i < n; i++) t += 1 + Math.floor(f() * s); return t; };
  f.normal = function () { var u = 1 - f(), v = f(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  f.weighted = function (items, wkey) {
    var tot = 0, i; for (i = 0; i < items.length; i++) tot += items[i][wkey || 'w'];
    var r = f() * tot; for (i = 0; i < items.length; i++) { r -= items[i][wkey || 'w']; if (r <= 0) return items[i]; }
    return items[items.length - 1];
  };
  f.shuffle = function (arr) { for (var i = arr.length - 1; i > 0; i--) { var j = Math.floor(f() * (i + 1)); var t = arr[i]; arr[i] = arr[j]; arr[j] = t; } return arr; };
  f.unitVec = function () { var z = f() * 2 - 1, t = f() * Math.PI * 2, r = Math.sqrt(1 - z * z); return [r * Math.cos(t), r * Math.sin(t), z]; };
  return f;
};

/* ---------- 3D simplex noise (Gustavson) ---------- */
WM.Noise = function (rng) {
  var grad3 = [[1,1,0],[-1,1,0],[1,-1,0],[-1,-1,0],[1,0,1],[-1,0,1],[1,0,-1],[-1,0,-1],[0,1,1],[0,-1,1],[0,1,-1],[0,-1,-1]];
  var p = new Uint8Array(256), perm = new Uint8Array(512), pm12 = new Uint8Array(512), i;
  for (i = 0; i < 256; i++) p[i] = i;
  for (i = 255; i > 0; i--) { var j = Math.floor(rng() * (i + 1)); var t = p[i]; p[i] = p[j]; p[j] = t; }
  for (i = 0; i < 512; i++) { perm[i] = p[i & 255]; pm12[i] = perm[i] % 12; }
  var F3 = 1 / 3, G3 = 1 / 6;
  function n3(xin, yin, zin) {
    var n0, n1, n2, n3v, s = (xin + yin + zin) * F3;
    var i = Math.floor(xin + s), j = Math.floor(yin + s), k = Math.floor(zin + s);
    var t = (i + j + k) * G3, x0 = xin - (i - t), y0 = yin - (j - t), z0 = zin - (k - t);
    var i1, j1, k1, i2, j2, k2;
    if (x0 >= y0) {
      if (y0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
      else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; }
      else { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; }
    } else {
      if (y0 < z0) { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; }
      else if (x0 < z0) { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; }
      else { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
    }
    var x1 = x0 - i1 + G3, y1 = y0 - j1 + G3, z1 = z0 - k1 + G3;
    var x2 = x0 - i2 + 2 * G3, y2 = y0 - j2 + 2 * G3, z2 = z0 - k2 + 2 * G3;
    var x3 = x0 - 1 + 0.5, y3 = y0 - 1 + 0.5, z3 = z0 - 1 + 0.5;
    var ii = i & 255, jj = j & 255, kk = k & 255, g;
    var t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
    if (t0 < 0) n0 = 0; else { g = grad3[pm12[ii + perm[jj + perm[kk]]]]; t0 *= t0; n0 = t0 * t0 * (g[0] * x0 + g[1] * y0 + g[2] * z0); }
    var t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
    if (t1 < 0) n1 = 0; else { g = grad3[pm12[ii + i1 + perm[jj + j1 + perm[kk + k1]]]]; t1 *= t1; n1 = t1 * t1 * (g[0] * x1 + g[1] * y1 + g[2] * z1); }
    var t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
    if (t2 < 0) n2 = 0; else { g = grad3[pm12[ii + i2 + perm[jj + j2 + perm[kk + k2]]]]; t2 *= t2; n2 = t2 * t2 * (g[0] * x2 + g[1] * y2 + g[2] * z2); }
    var t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
    if (t3 < 0) n3v = 0; else { g = grad3[pm12[ii + 1 + perm[jj + 1 + perm[kk + 1]]]]; t3 *= t3; n3v = t3 * t3 * (g[0] * x3 + g[1] * y3 + g[2] * z3); }
    return 32 * (n0 + n1 + n2 + n3v);
  }
  this.n3 = n3;
  this.fbm = function (x, y, z, oct, lac, gain) {
    lac = lac || 2; gain = gain || 0.5;
    var a = 1, f = 1, s = 0, norm = 0;
    for (var o = 0; o < oct; o++) { s += a * n3(x * f, y * f, z * f); norm += a; a *= gain; f *= lac; }
    return s / norm;
  };
  this.ridged = function (x, y, z, oct) {
    var a = 1, f = 1, s = 0, norm = 0, w = 1;
    for (var o = 0; o < oct; o++) {
      var v = 1 - Math.abs(n3(x * f, y * f, z * f)); v *= v; v *= w; w = WM.clamp(v * 2, 0, 1);
      s += a * v; norm += a; a *= 0.5; f *= 2.1;
    }
    return s / norm;
  };
  this.warped = function (x, y, z, oct, amt) {
    var qx = this.fbm(x + 5.2, y + 1.3, z + 2.8, 3), qy = this.fbm(x + 1.7, y + 9.2, z + 4.1, 3), qz = this.fbm(x + 8.3, y + 2.8, z + 7.7, 3);
    return this.fbm(x + amt * qx, y + amt * qy, z + amt * qz, oct);
  };
};

/* ---------- grids ----------
   WM.Grid is the one cell lattice of the app. There are two kinds, with the same interface:
   - the planet: new WM.Grid(W, H, radiusKm). Equirectangular cells over the sphere, wrapping east to west, with
     latitude, longitude, unit vectors, areas (km²) and neighbour distances (km). Every simulation stage runs on it.
   - a local grid: WM.Grid.local(w, h). Square cells with no wrap, distances in cells. A town's map is one; placed on the
     sphere by WM.Field.frame (field.js), which turns its cells to latitude and longitude and back.
   Both carry W, H, N; nbr and nd (eight neighbour slots per cell, -1 off the grid, the diagonals in slots 4 to 7);
   OFF (the slot offsets); the index helpers X, Y, inb (as closures, cheap in hot loops); and the shared tools:
   bfs (4-neighbour steps), search (Dijkstra and A*), path, sample (bilinear).
   The slot order is the grid kind's own and fixed (OFF): the searches settle ties in slot order, so every town and
   world laid out before stays exactly as it was. */
WM.Grid = function (W, H, radiusKm) {
  var N = W * H, g = this;
  g.W = W; g.H = H; g.N = N; g.R = radiusKm || 6371; g.wrap = true; g.OFF = WM.Grid.OFF_SPHERE;
  g.lat = new Float32Array(N); g.lon = new Float32Array(N);
  g.x = new Float32Array(N); g.y = new Float32Array(N); g.z = new Float32Array(N);
  g.rowLat = new Float32Array(H); g.rowCos = new Float32Array(H);
  g.area = new Float32Array(N); // km^2
  g.dyKm = Math.PI * g.R / H;
  g.dxKm = new Float32Array(H); // clamped near poles for numerical sanity
  var totalA = 0;
  for (var y = 0; y < H; y++) {
    var la = (0.5 - (y + 0.5) / H) * Math.PI;
    g.rowLat[y] = la; g.rowCos[y] = Math.cos(la);
    g.dxKm[y] = 2 * Math.PI * g.R * Math.max(0.12, Math.cos(la)) / W;
    for (var x = 0; x < W; x++) {
      var i = y * W + x, lo = ((x + 0.5) / W) * 2 * Math.PI - Math.PI;
      g.lat[i] = la; g.lon[i] = lo;
      var c = Math.cos(la);
      g.x[i] = c * Math.cos(lo); g.y[i] = c * Math.sin(lo); g.z[i] = Math.sin(la);
      g.area[i] = (2 * Math.PI * g.R / W) * Math.cos(la) * g.dyKm; totalA += g.area[i];
    }
  }
  g.totalArea = totalA;
  // 8-neighbours with distances (km)
  g.nbr = new Int32Array(N * 8); g.nd = new Float32Array(N * 8);
  var off = g.OFF;
  for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
    i = y * W + x;
    for (var k = 0; k < 8; k++) {
      var nx = (x + off[k][0] + W) % W, ny = y + off[k][1];
      if (ny < 0 || ny >= H) { g.nbr[i * 8 + k] = -1; g.nd[i * 8 + k] = 1e9; continue; }
      var j = ny * W + nx;
      g.nbr[i * 8 + k] = j;
      var ddx = off[k][0] * (g.dxKm[y] + g.dxKm[ny]) * 0.5, ddy = off[k][1] * g.dyKm;
      g.nd[i * 8 + k] = Math.sqrt(ddx * ddx + ddy * ddy);
    }
  }
  WM.Grid.tools(g);
};
// neighbour slots: the planet's run west, east, north, south, then the diagonals; a local grid's run east, west, south,
// north, then the diagonals (the order the town layout has always used)
WM.Grid.OFF_SPHERE = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];
WM.Grid.OFF_LOCAL = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
// index helpers as closures over the grid's size: cheap enough for the innermost loops. They are tools, not data, so
// they are kept off the grid's enumerable fields (exports and the golden digests see only the data).
WM.Grid.tools = function (g) {
  var W = g.W, H = g.H, wrap = g.wrap, put = function (k, v) { Object.defineProperty(g, k, { value: v, writable: true, configurable: true, enumerable: false }); };
  put('wrap', wrap); put('OFF', g.OFF);
  put('X', function (i) { return i % W; });
  put('Y', function (i) { return (i / W) | 0; });
  put('inb', wrap ? function (x, y) { return y >= 0 && y < H; } : function (x, y) { return x >= 0 && y >= 0 && x < W && y < H; });
  // the step from cell a to cell b in cells (east-west the short way round on the planet)
  put('step', function (a, b) { var dx = b % W - a % W, dy = ((b / W) | 0) - ((a / W) | 0); if (wrap) { if (dx > W / 2) dx -= W; if (dx < -W / 2) dx += W; } return [dx, dy]; });
  // straight-line distance between two cells, in cells (a local grid)
  put('cdist', function (a, b) { return Math.hypot(a % W - b % W, ((a / W) | 0) - ((b / W) | 0)); });
  // the two cells beside a diagonal step from i to j (the corners it cuts)
  put('corners', function (i, j) { return [i - i % W + j % W, j - j % W + i % W]; });
  return g;
};
// A local grid: w x h square cells, no wrap, distances in cells. One lattice per size, shared by every map of that size
// (a town's frame on the sphere is WM.Field.frame, which carries this grid as F.grid).
WM.Grid.local = function (w, h) {
  var C = WM.Grid._local || (WM.Grid._local = {}), key = w + 'x' + h;
  if (C[key]) return C[key];
  var g = Object.create(WM.Grid.Local.prototype), N = w * h, x, y, k, off = WM.Grid.OFF_LOCAL;
  g.W = w; g.H = h; g.N = N; g.wrap = false; g.OFF = off;
  g.nbr = new Int32Array(N * 8); g.nd = new Float32Array(N * 8);
  for (y = 0; y < h; y++) for (x = 0; x < w; x++) for (k = 0; k < 8; k++) {
    var nx = x + off[k][0], ny = y + off[k][1], s = (y * w + x) * 8 + k;
    if (nx < 0 || ny < 0 || nx >= w || ny >= h) { g.nbr[s] = -1; g.nd[s] = 1e9; } else { g.nbr[s] = ny * w + nx; g.nd[s] = k >= 4 ? Math.SQRT2 : 1; }
  }
  WM.Grid.tools(g);
  return (C[key] = g);
};
// the local kind shares the grid's tools; the planet-only ones (latitude, areas, blur, percentile, eachNear) need the
// sphere and are not used on it
WM.Grid.Local = function () {};
WM.Grid.Local.prototype = Object.create(WM.Grid.prototype);
WM.Grid.Local.prototype.constructor = WM.Grid.Local;
WM.Grid.Local.prototype.idx = function (x, y) { x = WM.clamp(x, 0, this.W - 1); y = WM.clamp(y, 0, this.H - 1); return y * this.W + x; };
// bilinear sample at fractional cell coordinates (cell centres on the integers), held at the edges
WM.Grid.Local.prototype.sample = function (f, fx, fy) {
  var W = this.W, H = this.H, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  var xa = x0 < 0 ? 0 : x0 >= W ? W - 1 : x0, xb = x0 + 1 < 0 ? 0 : x0 + 1 >= W ? W - 1 : x0 + 1, ya = y0 < 0 ? 0 : y0 >= H ? H - 1 : y0, yb = y0 + 1 < 0 ? 0 : y0 + 1 >= H ? H - 1 : y0 + 1;
  return (f[ya * W + xa] * (1 - tx) + f[ya * W + xb] * tx) * (1 - ty) + (f[yb * W + xa] * (1 - tx) + f[yb * W + xb] * tx) * ty;
};

/* ---------- searches on a grid ---------- */
// Breadth-first steps to the nearest seed over the four edge neighbours: an Int16Array of step counts (32767 where
// unreached). pass(j) optional; maxD stops the spread.
WM.Grid.prototype.bfs = function (seeds, pass, maxD) {
  var N = this.N, nbr = this.nbr, d = new Int16Array(N).fill(32767), q = new Int32Array(N), h = 0, t = 0;
  seeds.forEach(function (i) { if (d[i]) { d[i] = 0; q[t++] = i; } });
  while (h < t) {
    var i = q[h++], nd = d[i] + 1; if (maxD && nd > maxD) continue;
    for (var k = 0; k < 4; k++) { var j = nbr[i * 8 + k]; if (j >= 0 && d[j] > nd && (!pass || pass(j))) { d[j] = nd; q[t++] = j; } }
  }
  return d;
};
/* Dijkstra, or A* with a heuristic, from one cell or many. The one search of the grids (the planet's travel network,
   two layers deep with its ports and transfers, has its own: WM.Transport.search).
     src      a cell or an array of cells
     cost     cost(i, j, diagonal, slot) of the step i -> j; Infinity (or NaN) blocks it. Default: the slot distance nd.
     pass     pass(j): j may be entered (tested before the cost)
     goal     a cell, or goal(i): stop when it is settled (end in the result)
     h        h(j): the A* estimate added to a cell's key when it is queued
     settle   'closed' (default): a settled cell is final and never reopened; 'lazy': a stale queue entry is skipped by
              its key; 'open': nothing is closed (a cell may be expanded again)
     maxDist  stop once the nearest unsettled cell is farther (lazy settle)
     bound    reach no cell at this cost or more (it stays at Infinity, unlabelled)
     limit    stop after this many pops
     until    until(): stop before the next pop once it is true (a growth that has taken all it needs)
     visit    visit(i): called as each cell is settled (a growth ranking cells in the order they are reached)
     n4       step to the four edge neighbours only (slots 0 to 3)
     f32      keep distances as Float32 (as some callers always have)
     order    collect the cells in the order they were settled
     origin   track which source each cell was reached from (result.src)
     label    an array of the caller's, already set at the sources: each cell reached takes the label of the cell it
              was reached from (regions grown from seeds; the caller's cost may read it)
   Returns { dist, prev, src, order, end }. */
WM.Grid.prototype.search = function (o) {
  var N = this.N, nbr = this.nbr, ndA = this.nd, dist = o.f32 ? new Float32Array(N) : new Float64Array(N), prev = new Int32Array(N).fill(-1);
  dist.fill(Infinity);
  var mode = o.settle || 'closed', done = mode === 'closed' ? new Uint8Array(N) : null, order = o.order ? [] : null;
  var src = o.origin ? new Int32Array(N).fill(-1) : null, lab = src || o.label || null;
  var cost = o.cost, pass = o.pass, h = o.h, maxDist = o.maxDist || Infinity, limit = o.limit || 0, count = 0, end = -1, K = o.n4 ? 4 : 8;
  var until = o.until || null, visit = o.visit || null, bound = o.bound || Infinity;
  var goal = o.goal, isGoal = typeof goal === 'number' ? function (i) { return i === goal; } : goal || null;
  var hp = new WM.Heap(o.heap || 1024), S = Array.isArray(o.src) ? o.src : [o.src];
  for (var s = 0; s < S.length; s++) { var c0 = S[s]; dist[c0] = 0; if (src) src[c0] = c0; hp.push(0, c0); }
  while (hp.n > 0) {
    if (limit && count++ >= limit) break;
    if (until && until()) break;
    var i = hp.pop(), key = hp.topKey;
    if (done) { if (done[i]) continue; done[i] = 1; }
    else if (mode === 'lazy') { if (key > dist[i]) continue; if (key > maxDist) break; }
    if (order) order.push(i);
    if (visit) visit(i);
    if (isGoal && isGoal(i)) { end = i; break; }
    var di = dist[i];
    for (var k = 0; k < K; k++) {
      var j = nbr[i * 8 + k]; if (j < 0) continue;
      if (done && done[j]) continue;
      if (pass && !pass(j)) continue;
      var c = cost ? cost(i, j, k >= 4, k) : ndA[i * 8 + k]; if (!(c < Infinity)) continue;
      var nd = di + c;
      if (nd < dist[j] && nd < bound) { dist[j] = nd; prev[j] = i; if (lab) lab[j] = lab[i]; hp.push(h ? nd + h(j) : nd, j); }
    }
  }
  return { dist: dist, prev: prev, src: src, order: order, end: end };
};
// the cells from a to b along a search's prev links (b back to a, then reversed); null if b was not reached
WM.Grid.prototype.path = function (prev, a, b) {
  if (b < 0) return null;
  var p = [], c = b; while (c >= 0) { p.push(c); if (c === a) break; c = prev[c]; }
  return p.reverse();
};
WM.Grid.prototype.idx =function (x, y) { x = ((x % this.W) + this.W) % this.W; y = WM.clamp(y, 0, this.H - 1); return y * this.W + x; };
WM.Grid.prototype.cellAt = function (latRad, lonRad) {
  var y = Math.floor((0.5 - latRad / Math.PI) * this.H), x = Math.floor(((lonRad + Math.PI) / (2 * Math.PI)) * this.W);
  return this.idx(x, y);
};
// great-circle distance in km between two cells
WM.Grid.prototype.gc = function (a, b) {
  return Math.acos(WM.clamp(this.x[a] * this.x[b] + this.y[a] * this.y[b] + this.z[a] * this.z[b], -1, 1)) * this.R;
};
// latitude and longitude (radians) of a unit vector given as x, y, z
WM.latLon = function (x, y, z) { return [Math.asin(WM.clamp(z, -1, 1)), Math.atan2(y, x)]; };
WM.Grid.prototype.cellOfVec = function (v) {
  var ll = WM.latLon(v[0], v[1], v[2]);
  return this.cellAt(ll[0], ll[1]);
};
// Visit the cells around the unit vector v: fn(cell, great-circle km from v). The scan is the latitude-longitude box
// that contains the circle of radius reachKm, so cells somewhat beyond reachKm are visited too; a caller that wants a
// hard edge tests the distance it is given.
WM.Grid.prototype.eachNear = function (v, reachKm, fn) {
  var W = this.W, c0 = this.cellOfVec(v), cy = Math.floor(c0 / W), cx = c0 % W, ry = Math.ceil(reachKm / this.dyKm) + 1;
  for (var yy = cy - ry; yy <= cy + ry; yy++) {
    if (yy < 0 || yy >= this.H) continue;
    var rx = Math.min(W / 2, Math.ceil(reachKm / this.dxKm[yy]) + 1);
    for (var xx = cx - rx; xx <= cx + rx; xx++) {
      var q = this.idx(xx, yy);
      fn(q, Math.acos(WM.clamp(this.x[q] * v[0] + this.y[q] * v[1] + this.z[q] * v[2], -1, 1)) * this.R);
    }
  }
};
// bilinear sample of a field at fractional cell coords
WM.Grid.prototype.sample = function (f, fx, fy) {
  var W = this.W, H = this.H;
  fy = WM.clamp(fy, 0, H - 1.001);
  var x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  x0 = ((x0 % W) + W) % W; var x1 = (x0 + 1) % W, y1 = Math.min(H - 1, y0 + 1);
  return (f[y0 * W + x0] * (1 - tx) + f[y0 * W + x1] * tx) * (1 - ty) + (f[y1 * W + x0] * (1 - tx) + f[y1 * W + x1] * tx) * ty;
};
// box blur with x-wrap, n passes, optional mask weight
// (row pass is a running sum, so its cost does not grow with the polar kernel width)
WM.Grid.prototype.blur = function (f, passes, mask) {
  var W = this.W, H = this.H, N = this.N, tmp = this._blurTmp || (this._blurTmp = new Float32Array(N)), y, x, dx, j;
  if (!this._blurR) { this._blurR = new Int32Array(H); for (y = 0; y < H; y++) this._blurR[y] = Math.min(6, Math.max(1, Math.round(1 / Math.max(0.15, this.rowCos[y])))); }
  var R = this._blurR;
  for (var p = 0; p < passes; p++) {
    for (y = 0; y < H; y++) {
      var r = R[y], row = y * W, s = 0, ws = 0;
      if (2 * r + 1 >= W) { // kernel wider than the row: plain sum
        for (x = 0; x < W; x++) { s = 0; ws = 0; for (dx = -r; dx <= r; dx++) { j = row + ((x + dx) % W + W) % W; var w0 = mask ? mask[j] : 1; s += f[j] * w0; ws += w0; } tmp[row + x] = ws > 0 ? s / ws : f[row + x]; }
        continue;
      }
      for (dx = -r; dx <= r; dx++) { j = row + ((dx + W) % W); var w = mask ? mask[j] : 1; s += f[j] * w; ws += w; }
      for (x = 0; x < W; x++) {
        tmp[row + x] = ws > 1e-6 ? s / ws : f[row + x];
        var jo = row + (x - r < 0 ? x - r + W : x - r), ji = row + (x + r + 1 >= W ? x + r + 1 - W : x + r + 1);
        if (mask) { var mo = mask[jo], mi = mask[ji]; s += f[ji] * mi - f[jo] * mo; ws += mi - mo; } else s += f[ji] - f[jo];
      }
    }
    for (y = 0; y < H; y++) {
      var ra = (y > 0 ? y - 1 : 0) * W, rb = y * W, rc = (y < H - 1 ? y + 1 : H - 1) * W;
      for (x = 0; x < W; x++) {
        if (mask) { var wa = mask[ra + x], wb = mask[rb + x], wc = mask[rc + x], w3 = wa + wb + wc; f[rb + x] = w3 > 0 ? (tmp[ra + x] * wa + tmp[rb + x] * wb + tmp[rc + x] * wc) / w3 : tmp[rb + x]; }
        else f[rb + x] = (tmp[ra + x] + tmp[rb + x] + tmp[rc + x]) / 3;
      }
    }
  }
  return f;
};
// area-weighted percentile value of field
WM.Grid.prototype.percentile = function (f, q) {
  var N = this.N, arr = new Uint32Array(N);
  for (var i = 0; i < N; i++) arr[i] = i;
  arr.sort(function (a, b) { return f[a] - f[b]; }); // sort the typed array in place; no boxed copy of every index
  var target = this.totalArea * q, acc = 0;
  for (i = 0; i < N; i++) { acc += this.area[arr[i]]; if (acc >= target) return f[arr[i]]; }
  return f[arr[N - 1]];
};

/* ---------- binary min-heap on (key, value) ---------- */
/* ---------- plane geometry ----------
   WM.Geom: the one set of 2D helpers for points [x, y] (a third entry, an edge label, rides along where kept), used by
   the town plan, its ground and its painter. Polygons are arrays of points, closed implicitly; either winding. */
WM.Geom = {};
WM.Geom.segD = function (px, py, ax, ay, bx, by) { var dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t; var x = ax + dx * t - px, y = ay + dy * t - py; return Math.sqrt(x * x + y * y); };
WM.Geom.segX = function (ax, ay, bx, by, cx, cy, dx, dy) { // where segment AB crosses CD, as t along AB, or -1
  var r1 = bx - ax, r2 = by - ay, s1 = dx - cx, s2 = dy - cy, den = r1 * s2 - r2 * s1; if (Math.abs(den) < 1e-12) return -1;
  var t = ((cx - ax) * s2 - (cy - ay) * s1) / den, u = ((cx - ax) * r2 - (cy - ay) * r1) / den; return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : -1;
};
WM.Geom.areaOf = function (P) { var a = 0, n = P.length; for (var k = 0; k < n; k++) { var p = P[k], q = P[(k + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
WM.Geom.cenOf = function (P) {
  var a = 0, cx = 0, cy = 0, n = P.length, k;
  for (k = 0; k < n; k++) { var p = P[k], q = P[(k + 1) % n], c = p[0] * q[1] - q[0] * p[1]; a += c; cx += (p[0] + q[0]) * c; cy += (p[1] + q[1]) * c; }
  if (Math.abs(a) < 1e-12) { cx = 0; cy = 0; for (k = 0; k < n; k++) { cx += P[k][0]; cy += P[k][1]; } return [cx / n, cy / n]; }
  return [cx / (3 * a), cy / (3 * a)];
};
WM.Geom.inPoly = function (P, x, y) { var c = false; for (var k = 0, j = P.length - 1; k < P.length; j = k++) { var a = P[k], b = P[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
// a point well inside a polygon: its centroid if inside, else the middle of its widest span across
WM.Geom.interiorOf = function (P) {
  var c = WM.Geom.cenOf(P); if (WM.Geom.inPoly(P, c[0], c[1])) return c;
  var y0 = 1e9, y1 = -1e9; P.forEach(function (p) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); });
  var best = null, bw = -1;
  [0.5, 0.3, 0.7, 0.15, 0.85].forEach(function (f) {
    var y = y0 + (y1 - y0) * f + 1e-7, xs = [];
    for (var k = 0, j = P.length - 1; k < P.length; j = k++) { var a = P[k], b = P[j]; if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])); }
    xs.sort(function (a, b) { return a - b; });
    for (k = 0; k + 1 < xs.length; k += 2) if (xs[k + 1] - xs[k] > bw) { bw = xs[k + 1] - xs[k]; best = [(xs[k] + xs[k + 1]) / 2, y]; }
  });
  return best || c;
};
// keep the part of P where (x - a)·n >= off; edges along the cut line get label lab (P convex, or cut once)
WM.Geom.clip = function (P, ax, ay, nx, ny, off, lab) {
  var out = [], n = P.length; if (!n) return out;
  for (var k = 0; k < n; k++) {
    var A = P[k], B = P[(k + 1) % n], ga = (A[0] - ax) * nx + (A[1] - ay) * ny - off, gb = (B[0] - ax) * nx + (B[1] - ay) * ny - off;
    if (ga >= 0) out.push(A);
    if ((ga >= 0) !== (gb >= 0)) { var t = ga / (ga - gb); out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, ga >= 0 ? lab : A[2]]); }
  }
  return out.length >= 3 ? out : [];
};
// a polygon inset edge by edge, each by its own distance (mitred corners; an edge the inset swallows is dropped)
WM.Geom.offsetPoly = function (P, D) {
  var sg = WM.Geom.areaOf(P) >= 0 ? 1 : -1, L = [], k, dmax = 0;
  for (k = 0; k < P.length; k++) {
    var A = P[k], B = P[(k + 1) % P.length], len = Math.hypot(B[0] - A[0], B[1] - A[1]); if (len < 1e-7) continue;
    var ux = (B[0] - A[0]) / len, uy = (B[1] - A[1]) / len, nx = -uy * sg, ny = ux * sg; dmax = Math.max(dmax, D[k]);
    L.push({ px: A[0] + nx * D[k], py: A[1] + ny * D[k], ux: ux, uy: uy, lab: A[2] });
  }
  var vx = function (a, b) {
    var cr = a.ux * b.uy - a.uy * b.ux; if (Math.abs(cr) < 0.08) return [b.px, b.py];
    var t = ((b.px - a.px) * b.uy - (b.py - a.py) * b.ux) / cr, x = a.px + a.ux * t, y = a.py + a.uy * t;
    return Math.hypot(x - b.px, y - b.py) > 4 * dmax + 0.5 ? [b.px, b.py] : [x, y];
  };
  for (var it = 0; it < 64 && L.length >= 3; it++) {
    var V = L.map(function (l, j) { return vx(L[(j - 1 + L.length) % L.length], l); }), bad = -1;
    for (k = 0; k < L.length; k++) { var a = V[k], b = V[(k + 1) % L.length]; if ((b[0] - a[0]) * L[k].ux + (b[1] - a[1]) * L[k].uy < -1e-9) { bad = k; break; } }
    if (bad < 0) { var Q = V.map(function (v, j) { return [v[0], v[1], L[j].lab]; }), aQ = WM.Geom.areaOf(Q); return aQ * sg > 0 && Math.abs(aQ) > 0.12 * Math.abs(WM.Geom.areaOf(P)) ? Q : null; }
    L.splice(bad, 1);
  }
  return null;
};
// the parts of segment AB that lie inside polygon P
WM.Geom.insideParts = function (ax, ay, bx, by, P) {
  var ts = [0, 1], out = [];
  for (var k = 0; k < P.length; k++) { var A = P[k], B = P[(k + 1) % P.length], t = WM.Geom.segX(ax, ay, bx, by, A[0], A[1], B[0], B[1]); if (t > 0 && t < 1) ts.push(t); }
  ts.sort(function (a, b) { return a - b; });
  for (k = 1; k < ts.length; k++) { var t0 = ts[k - 1], t1 = ts[k], tm = (t0 + t1) / 2; if (t1 - t0 < 1e-6 || !WM.Geom.inPoly(P, ax + (bx - ax) * tm, ay + (by - ay) * tm)) continue; var last = out[out.length - 1]; if (last && Math.abs(last[1] - t0) < 1e-9) last[1] = t1; else out.push([t0, t1]); }
  return out.map(function (r) { return [[ax + (bx - ax) * r[0], ay + (by - ay) * r[0]], [ax + (bx - ax) * r[1], ay + (by - ay) * r[1]]]; });
};
// corner-cutting; the ends of an open line stay put
WM.Geom.chaikin = function (pts, n, closed) {
  for (var r = 0; r < n; r++) {
    if (pts.length < 3) return pts;
    var o = closed ? [] : [pts[0]], m = pts.length, last = closed ? m : m - 1;
    for (var i = 0; i < last; i++) { var a = pts[i], b = pts[(i + 1) % m]; o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); }
    if (!closed) o.push(pts[m - 1]);
    pts = o;
  }
  return pts;
};
// Douglas-Peucker, iterative
WM.Geom.simplify = function (A, tol) {
  if (A.length < 3) return A.slice();
  var keep = new Uint8Array(A.length), st = [[0, A.length - 1]]; keep[0] = keep[A.length - 1] = 1;
  while (st.length) {
    var s = st.pop(), a = A[s[0]], b = A[s[1]], bi = -1, bd = tol;
    for (var q = s[0] + 1; q < s[1]; q++) { var d = WM.Geom.segD(A[q][0], A[q][1], a[0], a[1], b[0], b[1]); if (d > bd) { bd = d; bi = q; } }
    if (bi >= 0) { keep[bi] = 1; st.push([s[0], bi], [bi, s[1]]); }
  }
  return A.filter(function (p, k) { return keep[k]; });
};
WM.Geom.simplifyClosed = function (L, tol) {
  var S = WM.Geom.simplify; if (L.length < 4) return L.slice();
  var far = 0, fd = -1; for (var q = 1; q < L.length; q++) { var d = Math.hypot(L[q][0] - L[0][0], L[q][1] - L[0][1]); if (d > fd) { fd = d; far = q; } }
  return S(L.slice(0, far + 1), tol).slice(0, -1).concat(S(L.slice(far).concat([L[0]]), tol).slice(0, -1));
};
// simplified within tol, then rounded by n rounds of corner-cutting
WM.Geom.smoothLine = function (pts, tol, n) { return WM.Geom.chaikin(WM.Geom.simplify(pts, tol), n, false); };

WM.Heap = function (cap) {
  this.k = new Float64Array(cap); this.v = new Int32Array(cap); this.n = 0;
};
WM.Heap.prototype.push = function (key, val) {
  if (this.n >= this.k.length) {
    var nk = new Float64Array(this.k.length * 2), nv = new Int32Array(this.k.length * 2);
    nk.set(this.k); nv.set(this.v); this.k = nk; this.v = nv;
  }
  var i = this.n++, K = this.k, V = this.v;
  while (i > 0) { var p = (i - 1) >> 1; if (K[p] <= key) break; K[i] = K[p]; V[i] = V[p]; i = p; }
  K[i] = key; V[i] = val;
};
WM.Heap.prototype.pop = function () {
  var K = this.k, V = this.v, top = V[0]; this.topKey = K[0];
  var n = --this.n; if (n <= 0) return top;
  var key = K[n], val = V[n], i = 0;
  while (true) {
    var l = 2 * i + 1; if (l >= n) break;
    var r = l + 1, c = (r < n && K[r] < K[l]) ? r : l;
    if (K[c] >= key) break; K[i] = K[c]; V[i] = V[c]; i = c;
  }
  K[i] = key; V[i] = val; return top;
};

/* ---------- multi-source distance over a grid ---------- */
// sources: array of cell idx; passable(i) optional; costFn(i, j, km) optional. A shorthand for grid.search.
WM.dijkstra = function (grid, sources, passable, costFn, maxDist) {
  var nd = grid.nd, R = grid.search({ src: sources, pass: passable || null, cost: costFn ? function (i, j, dg, k) { return costFn(i, j, nd[i * 8 + k]); } : null,
    settle: 'lazy', maxDist: maxDist, origin: true, heap: grid.N });
  return { dist: R.dist, src: R.src };
};

/* ---------- procedural language / names ---------- */
WM.Language = function (rng) {
  var C = ['b','c','d','f','g','h','j','k','l','m','n','p','q','r','s','t','v','w','x','y','z','th','sh','ch','kh','zh','ng','tz','dr','kr','st','vr','ll','rr','ph','gr','br','ts'];
  var V1 = ['a','e','i','o','u','a','e','i','o','y'], V2 = ['ae','ai','au','ei','ia','io','ou','ea','oa','aa','uu','ä','ö','é'];
  var pick = function (arr, n) { var a = rng.shuffle(arr.slice()); return a.slice(0, n); };
  this.cons = pick(C, rng.int(8, 14));
  this.vows = pick(V1, rng.int(3, 5)).concat(pick(V2, rng.int(0, 2)));
  this.fin = pick(['n','r','s','l','m','th','x','k','d','sk','nd','rn','sh','t',''], rng.int(3, 6));
  this.pat = rng.pick([['CV','CVC','V'], ['CV','CV','CVC'], ['CVC','VC','CV'], ['CV','CVC','CVC'], ['V','CV','CVC']]);
  this.minS = rng.int(1, 2); this.maxS = this.minS + rng.int(1, 2);
  this.rng = rng;
  this.suffixes = [this.word(1, 1), this.word(1, 1), this.word(1, 1)];
};
WM.Language.prototype.syll = function (p) {
  var r = this.rng, s = '';
  for (var i = 0; i < p.length; i++) {
    var ch = p[i];
    if (ch === 'C') s += (i === p.length - 1 && i > 0) ? r.pick(this.fin.concat(this.cons.slice(0, 3))) : r.pick(this.cons);
    else s += r.pick(this.vows);
  }
  return s;
};
WM.Language.prototype.word = function (mn, mx) {
  var rr = this.rng;
  var n = rr.int(mn || this.minS, mx || this.maxS), w = '';
  for (var i = 0; i < n; i++) w += this.syll(rr.pick(this.pat));
  if (w.length > 9) w = w.slice(0, rr.int(6, 9));
  w = w.replace(/([aeiouyäöé])\1\1+/g, '$1$1').replace(/([aeiouyäöé]{2})[aeiouyäöé]+/g, '$1');
  return w;
};
WM.Language.prototype.name = function () {
  var w = this.word(), tries = 0;
  while ((w.length < 3 || !/[^aeiouyäöé]/.test(w)) && tries++ < 10) w = this.word(this.minS + 1, this.maxS + 1);
  if (this.rng.chance(0.25)) w += this.rng.pick(this.suffixes);
  return w.charAt(0).toUpperCase() + w.slice(1);
};
WM.cap = function (s) { return s.charAt(0).toUpperCase() + s.slice(1); };
WM.fmtNum = function (n) {
  var s = n < 0 ? '−' : '', a = Math.abs(n);
  if (a >= 1e12) return s + (a / 1e12).toFixed(a >= 1e14 ? 0 : a >= 1e13 ? 1 : 2) + ' trillion';
  if (a >= 1e9) return s + (a / 1e9).toFixed(a >= 1e11 ? 0 : a >= 1e10 ? 1 : 2) + ' billion';
  if (a >= 1e6) return s + (a / 1e6).toFixed(a >= 1e8 ? 0 : 1) + ' million';
  if (a >= 1e4) return s + Math.round(a / 1000).toLocaleString('en-US') + ',000';
  return s + String(Math.round(a));
};
// compact form for tight spaces (stat tiles): 72.2T, 773M, 12k
WM.fmtShort = function (n) {
  var s = n < 0 ? '−' : '', a = Math.abs(n), f = function (v, u) { return s + (v >= 100 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, '')) + u; };
  if (a >= 1e12) return f(a / 1e12, 'T'); if (a >= 1e9) return f(a / 1e9, 'B'); if (a >= 1e6) return f(a / 1e6, 'M'); if (a >= 1e4) return f(a / 1e3, 'k');
  return s + Math.round(a).toLocaleString('en-US');
};
WM.yieldFrame =function () { return new Promise(function (res) { setTimeout(res, 0); }); };

/* ---------- shared facts ---------- */
// what a cell of W.lake holds: 0 none, 1 freshwater lake, 2 salt lake, 3 salt flat (dry bed). Open water is 1 or 2.
WM.LAKE = { NONE: 0, FRESH: 1, SALT: 2, FLAT: 3 };
WM.isLake = function (v) { return v === 1 || v === 2; };
WM.SECONDS_PER_YEAR = 3.156e7;
