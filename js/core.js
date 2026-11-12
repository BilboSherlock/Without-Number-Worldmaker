/* Without Number Worldmaker — core utilities: RNG, noise, spherical grid, heap, names */
'use strict';
var WM = window.WM = window.WM || {};

/* ---------- math helpers ---------- */
WM.clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
WM.lerp = function (a, b, t) { return a + (b - a) * t; };
WM.smooth = function (e0, e1, x) { var t = WM.clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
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

/* ---------- equirectangular spherical grid ---------- */
WM.Grid = function (W, H, radiusKm) {
  var N = W * H, g = this;
  g.W = W; g.H = H; g.N = N; g.R = radiusKm || 6371;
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
  var off = [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]];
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
};
WM.Grid.prototype.idx = function (x, y) { x = ((x % this.W) + this.W) % this.W; y = WM.clamp(y, 0, this.H - 1); return y * this.W + x; };
WM.Grid.prototype.cellAt = function (latRad, lonRad) {
  var y = Math.floor((0.5 - latRad / Math.PI) * this.H), x = Math.floor(((lonRad + Math.PI) / (2 * Math.PI)) * this.W);
  return this.idx(x, y);
};
WM.Grid.prototype.cellOfVec = function (v) {
  var la = Math.asin(WM.clamp(v[2], -1, 1)), lo = Math.atan2(v[1], v[0]);
  return this.cellAt(la, lo);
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
WM.Grid.prototype.blur = function (f, passes, mask) {
  var W = this.W, H = this.H, N = this.N, tmp = new Float32Array(N);
  for (var p = 0; p < passes; p++) {
    for (var y = 0; y < H; y++) {
      var r = Math.max(1, Math.round(1 / Math.max(0.15, this.rowCos[y])));
      r = Math.min(r, 6);
      for (var x = 0; x < W; x++) {
        var s = 0, ws = 0;
        for (var dx = -r; dx <= r; dx++) { var j = y * W + ((x + dx + W) % W); var w = mask ? mask[j] : 1; s += f[j] * w; ws += w; }
        tmp[y * W + x] = ws > 0 ? s / ws : f[y * W + x];
      }
    }
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
      var s2 = 0, ws2 = 0;
      for (var dy = -1; dy <= 1; dy++) { var yy = WM.clamp(y + dy, 0, H - 1), j2 = yy * W + x, w2 = mask ? mask[j2] : 1; s2 += tmp[j2] * w2; ws2 += w2; }
      f[y * W + x] = ws2 > 0 ? s2 / ws2 : tmp[y * W + x];
    }
  }
  return f;
};
// area-weighted percentile value of field
WM.Grid.prototype.percentile = function (f, q) {
  var N = this.N, idx = new Uint32Array(N);
  for (var i = 0; i < N; i++) idx[i] = i;
  var arr = Array.prototype.slice.call(idx).sort(function (a, b) { return f[a] - f[b]; });
  var target = this.totalArea * q, acc = 0;
  for (i = 0; i < N; i++) { acc += this.area[arr[i]]; if (acc >= target) return f[arr[i]]; }
  return f[arr[N - 1]];
};

/* ---------- binary min-heap on (key, value) ---------- */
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

/* ---------- multi-source Dijkstra over grid ---------- */
// sources: array of cell idx; passable(i) optional; costFn(i,j,d) optional
WM.dijkstra = function (grid, sources, passable, costFn, maxDist) {
  var N = grid.N, dist = new Float64Array(N).fill(Infinity), src = new Int32Array(N).fill(-1);
  var h = new WM.Heap(N);
  for (var s = 0; s < sources.length; s++) { var c = sources[s]; dist[c] = 0; src[c] = c; h.push(0, c); }
  maxDist = maxDist || Infinity;
  while (h.n > 0) {
    var i = h.pop(), di = h.topKey;
    if (di > dist[i]) continue;
    if (di > maxDist) break;
    for (var k = 0; k < 8; k++) {
      var j = grid.nbr[i * 8 + k]; if (j < 0) continue;
      if (passable && !passable(j)) continue;
      var nd = di + (costFn ? costFn(i, j, grid.nd[i * 8 + k]) : grid.nd[i * 8 + k]);
      if (nd < dist[j]) { dist[j] = nd; src[j] = src[i]; h.push(nd, j); }
    }
  }
  return { dist: dist, src: src };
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
  w = w.replace(/([aeiouyäöé])+/g, '$1$1').replace(/([aeiouyäöé]{2})[aeiouyäöé]+/g, '$1');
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
  if (n >= 1e9) return (n / 1e9).toFixed(2) + ' billion';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + ' million';
  if (n >= 1e4) return Math.round(n / 1000) + ',000';
  return String(Math.round(n));
};
WM.yieldFrame = function () { return new Promise(function (res) { setTimeout(res, 0); }); };
