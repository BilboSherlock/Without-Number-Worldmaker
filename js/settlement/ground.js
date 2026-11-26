/* Settlement ground: the simulated terrain read as a continuous surface, for the city plan.

   The map is simulated on a grid of cells, but the ground is not made of squares. This module reads the grid as
   a smooth surface and gives the plan (plan.js) and its drawing (view.js) the same answers:

     elevation     bilinear between cell centres; gradient, slope and hillshade from it
     water         the sea and lakes as smooth shorelines (marching squares over a softened water mask, then
                   corner-cutting), so a coast is a curve and not a staircase; marsh likewise; rivers and streams
                   as smoothed centre lines at their simulated width
     contours      marching squares over the elevation at a chosen interval, smoothed, every fifth one an index
     roads         each simulated road (an 8-connected chain of cells from the router) straightened where it only
                   stepped between cells (Douglas-Peucker inside half a cell), then rounded (Chaikin), with its
                   bridges kept straight between their abutments and its ends joined to the roads they meet.
                   Each point of a road carries the year it was made (the year the first block beside it was built,
                   grown out from the older end so a street extends as the town does) and, for the main roads that
                   were country roads before the town reached them, the year it became a street.

   All of it is read-only over the map, deterministic, and cached off the map (non-enumerable), so nothing here
   reaches the model, the copy-out or the golden worlds. */
'use strict';
(function () {
  var ST = WM.Settlement, MP = ST.SPACE.MAP;
  var hide = function (o, k, v) { Object.defineProperty(o, k, { value: v, writable: true, configurable: true, enumerable: false }); return v; };

  /* ---------------------------------------------------------------- polylines */
  // smoothing and simplifying are the shared plane geometry (WM.Geom, core.js)
  var chaikin = WM.Geom.chaikin, simplify = WM.Geom.simplify, smoothLine = WM.Geom.smoothLine;

  /* ---------------------------------------------------------------- marching squares */
  // the level-lv lines of a field F (gw x gh nodes; node (gx, gy) stands at (gx + ox, gy + oy)), as polylines
  function iso(F, gw, gh, lv, ox, oy) {
    var segs = [], adj = {};
    var put = function (e1, e2) { var k = segs.length >> 1; segs.push(e1, e2); (adj[e1] || (adj[e1] = [])).push(k); (adj[e2] || (adj[e2] = [])).push(k); };
    for (var gy = 0; gy < gh - 1; gy++) for (var gx = 0; gx < gw - 1; gx++) {
      var i = gy * gw + gx, a = F[i], b = F[i + 1], c = F[i + gw + 1], d = F[i + gw];
      var code = (a >= lv ? 8 : 0) | (b >= lv ? 4 : 0) | (c >= lv ? 2 : 0) | (d >= lv ? 1 : 0); if (code === 0 || code === 15) continue;
      var T = 2 * i, R = 2 * (i + 1) + 1, B = 2 * (i + gw), L = 2 * i + 1;
      switch (code) {
        case 1: case 14: put(L, B); break;
        case 2: case 13: put(B, R); break;
        case 3: case 12: put(L, R); break;
        case 4: case 11: put(T, R); break;
        case 6: case 9: put(T, B); break;
        case 7: case 8: put(L, T); break;
        case 5: if ((a + b + c + d) / 4 >= lv) { put(L, T); put(B, R); } else { put(T, R); put(L, B); } break;
        case 10: if ((a + b + c + d) / 4 >= lv) { put(T, R); put(L, B); } else { put(L, T); put(B, R); } break;
      }
    }
    var pt = function (e) {
      var n = e >> 1, x = n % gw, y = (n / gw) | 0, f0 = F[n];
      if (e & 1) { var f1 = F[n + gw], t = (lv - f0) / ((f1 - f0) || 1e-9); return [x + ox, y + t + oy]; }
      var f2 = F[n + 1], t2 = (lv - f0) / ((f2 - f0) || 1e-9); return [x + t2 + ox, y + oy];
    };
    var nS = segs.length >> 1, used = new Uint8Array(nS), out = [];
    var walk = function (k, from) {
      var ids = [from], cur = from;
      while (k >= 0 && !used[k]) {
        used[k] = 1; var e1 = segs[2 * k], e2 = segs[2 * k + 1], nx = e1 === cur ? e2 : e1; ids.push(nx); cur = nx;
        var L2 = adj[cur]; k = -1; for (var q = 0; q < L2.length; q++) if (!used[L2[q]]) { k = L2[q]; break; }
      }
      var closed = ids.length > 2 && ids[0] === ids[ids.length - 1]; if (closed) ids.pop();
      var P = ids.map(pt); P.closed = closed; return P;
    };
    Object.keys(adj).forEach(function (e) { if (adj[e].length === 1 && !used[adj[e][0]]) out.push(walk(adj[e][0], +e)); });
    for (var k = 0; k < nS; k++) if (!used[k]) out.push(walk(k, segs[2 * k]));
    return out;
  }
  function blur(F, gw, gh) {
    var T = new Float32Array(F.length), O = new Float32Array(F.length), x, y;
    for (y = 0; y < gh; y++) for (x = 0; x < gw; x++) { var i = y * gw + x, l = x > 0 ? F[i - 1] : F[i], r = x < gw - 1 ? F[i + 1] : F[i]; T[i] = (l + 2 * F[i] + r) / 4; }
    for (y = 0; y < gh; y++) for (x = 0; x < gw; x++) { var j = y * gw + x, u = y > 0 ? T[j - gw] : T[j], dn = y < gh - 1 ? T[j + gw] : T[j]; O[j] = (u + 2 * T[j] + dn) / 4; }
    return O;
  }
  MP.iso = iso;

  /* ---------------------------------------------------------------- the ground */
  MP.ground = function (map) {
    if (!map) return null;
    if (map._ground) return map._ground;
    var W = map.W, H = map.H, N = W * H, cm = map.cellM, e = map.elev, i, x, y;
    var G = { W: W, H: H, cm: cm }, LG = WM.Grid.local(W, H);
    var ec = function (cx, cy) { cx = cx < 0 ? 0 : cx >= W ? W - 1 : cx; cy = cy < 0 ? 0 : cy >= H ? H - 1 : cy; return e[cy * W + cx]; };
    // a field read between cell centres (the shared bilinear sampler, clamped at the map's edge)
    var bil = function (A, px, py) { return LG.sample(A, px - 0.5, py - 0.5); };
    G.elevAt = function (px, py) { return bil(e, px, py); };
    // gradient per cell centre (rise per metre), central differences
    var gxA = new Float32Array(N), gyA = new Float32Array(N);
    for (i = 0; i < N; i++) { x = i % W; y = (i / W) | 0; var xl = Math.max(0, x - 1), xr = Math.min(W - 1, x + 1), yu = Math.max(0, y - 1), yd = Math.min(H - 1, y + 1); gxA[i] = (e[y * W + xr] - e[y * W + xl]) / ((xr - xl || 1) * cm); gyA[i] = (e[yd * W + x] - e[yu * W + x]) / ((yd - yu || 1) * cm); }
    G.gxA = gxA; G.gyA = gyA;
    G.gradAt = function (px, py) { return [bil(gxA, px, py), bil(gyA, px, py)]; };
    G.slopeAt = function (px, py) { return Math.hypot(bil(gxA, px, py), bil(gyA, px, py)); };
    // hillshade: light from the north-west, slopes exaggerated so gentle ground still reads
    var LX = -0.55, LY = -0.62, LZ = 0.56, Lz0 = LZ / Math.sqrt(LX * LX + LY * LY + LZ * LZ), Ln = Math.sqrt(LX * LX + LY * LY + LZ * LZ);
    G.shade = function (gx, gy) { var z = 2.6, nx = -gx * z, ny = -gy * z, d = (nx * LX + ny * LY + LZ) / (Ln * Math.sqrt(nx * nx + ny * ny + 1)); return d / Lz0; };
    G.shadeAt = function (px, py) { return G.shade(bil(gxA, px, py), bil(gyA, px, py)); };

    // open water (sea and lakes) and marsh: a softened mask on the cell centres, two rings beyond the map so every
    // shore closes; a point is wet where the softened mask reads half or more
    var gw = W + 4, gh = H + 4, OX = -1.5, OY = -1.5;
    // any cell predicate as a softened field (pred takes the cell index)
    var field = function (pred) {
      var F = new Float32Array(gw * gh);
      for (var gy = 0; gy < gh; gy++) for (var gx = 0; gx < gw; gx++) { var cx = gx - 2, cy = gy - 2; if (cx < -1 || cy < -1 || cx > W || cy > H) continue; F[gy * gw + gx] = pred(Math.max(0, Math.min(H - 1, cy)) * W + Math.max(0, Math.min(W - 1, cx))) ? 1 : 0; }
      return blur(F, gw, gh);
    };
    var OPEN = field(function (q) { return map.water[q] === 1 || map.water[q] === 4; }), anyOpen = false;
    for (i = 0; i < N; i++) if (map.water[i] === 1 || map.water[i] === 4) { anyOpen = true; break; }
    var fAt = function (F, px, py) { var fx = px - OX, fy = py - OY, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0; if (x0 < 0 || y0 < 0 || x0 >= gw - 1 || y0 >= gh - 1) return 0; var k = y0 * gw + x0; return (F[k] * (1 - tx) + F[k + 1] * tx) * (1 - ty) + (F[k + gw] * (1 - tx) + F[k + gw + 1] * tx) * ty; };
    G.openAt = function (px, py) { return anyOpen ? fAt(OPEN, px, py) : 0; };
    G.wet = function (px, py) { return anyOpen && fAt(OPEN, px, py) >= 0.5; };
    var loops = function (F) { return iso(F, gw, gh, 0.5, OX, OY).map(function (P) { var Q = chaikin(P, 2, P.closed); Q.closed = P.closed; return Q; }).filter(function (P) { return P.length >= 3; }); };
    G.waterLoops = function () { return G._wl || (G._wl = anyOpen ? loops(OPEN) : []); };
    G.marshLoops = function () { if (G._ml) return G._ml; var any = false; for (var q = 0; q < N; q++) if (map.water[q] === 3) { any = true; break; } return (G._ml = any ? loops(field(function (q) { return map.water[q] === 3; })) : []); };
    // any area of cells (the built town, the walled core, a hazard, a scar) as a smooth region: at(x, y) reads
    // whether a point is in it, loops() its outline; the same softened field drives both, so they agree
    var masks = {};
    G.mask = function (key, pred) {
      if (masks[key]) return masks[key];
      var F = field(pred), any = false; for (var q = 0; q < N && !any; q++) if (pred(q)) any = true;
      var R = { at: function (px, py) { return any && fAt(F, px, py) >= 0.5; }, val: function (px, py) { return any ? fAt(F, px, py) : 0; }, loops: function () { return R._l || (R._l = any ? loops(F) : []); } };
      return (masks[key] = R);
    };
    // rivers and streams: smoothed centre lines at their width
    G.rivers = (map.rivers || []).map(function (rv) { return { pts: rv.pts && rv.pts.length >= 2 ? smoothLine(rv.pts, 0.5, 3) : rv.pts || [], widthM: rv.widthM, water: rv.water, kind: rv.kind, name: rv.name }; });
    // contours at an interval, each smoothed; every fifth an index contour
    var cache = {};
    G.contours = function (iv) {
      if (cache[iv]) return cache[iv];
      var cw = W + 2, ch = H + 2, F = new Float32Array(cw * ch), lo = 1e9, hi = -1e9;
      for (var gy = 0; gy < ch; gy++) for (var gx = 0; gx < cw; gx++) F[gy * cw + gx] = ec(gx - 1, gy - 1);
      for (var q = 0; q < N; q++) if (!map.water[q]) { lo = Math.min(lo, e[q]); hi = Math.max(hi, e[q]); }
      var out = [];
      for (var z = Math.ceil(lo / iv) * iv; z <= hi; z += iv) iso(F, cw, ch, z, -0.5, -0.5).forEach(function (P) { if (P.length < 3) return; var Q = chaikin(P, 2, P.closed); Q.closed = P.closed; Q.z = z; Q.index = Math.round(z / iv) % 5 === 0; out.push(Q); });
      return (cache[iv] = out);
    };
    return hide(map, '_ground', G);
  };

  /* ---------------------------------------------------------------- roads */
  var RANK = { main: 4, arterial: 3, street: 2, grid: 2, track: 1 };
  MP.roadLines = function (M, map) {
    if (!map || !map.roads) return [];
    if (map._rl && map._rl.M === M && map._rl.n === map.roads.length) return map._rl.L;
    var W = map.W, H = map.H, f0 = ST.get(M, 'founded') || 0, L = [];
    var cellOf = function (p) { var cx = Math.floor(p[0]), cy = Math.floor(p[1]); return cx < 0 || cy < 0 || cx >= W || cy >= H ? -1 : cy * W + cx; };
    var yearAt = function (c) { // the year the first block beside this point was built
      if (c < 0) return NaN; var x = c % W, y = (c / W) | 0, best = NaN;
      [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (o) { var xx = x + o[0], yy = y + o[1]; if (xx < 0 || yy < 0 || xx >= W || yy >= H) return; var j = yy * W + xx; if (map.foot[j] >= 0 && map.built[j] > 0 && !(best <= map.built[j])) best = map.built[j]; });
      return best;
    };
    var order = map.roads.map(function (r, ri) { return ri; }).sort(function (a, b) { return ((RANK[map.roads[b].cls] || 0) - (RANK[map.roads[a].cls] || 0)) || a - b; });
    var done = [], SB = {}; // the lines drawn so far, their segments bucketed
    order.forEach(function (ri) {
      var r = map.roads[ri]; if (!r.pts || r.pts.length < 2) { L[ri] = null; return; }
      var P = r.pts, n = P.length, straight = r.cls === 'grid' || /Spoke|Lift|shaft/.test(r.kind || ''), wet = P.map(function (p) { var c = cellOf(p); return c >= 0 && !!map.water[c]; });
      // pieces: land runs smoothed, water runs (bridges and fords) straight between the land on either side
      var out = [], bseg = [], k = 0;
      var bridgeOf = function (c) { var bs = r.bridges || []; for (var q = 0; q < bs.length; q++) if ((bs[q].cells || []).indexOf(c) >= 0) return q; return -2; };
      while (k < n - 1) {
        if (wet[k + 1] && k + 1 < n) {
          var a = k, b = k + 1; while (b < n - 1 && wet[b]) b++;
          var br = bridgeOf(cellOf(P[Math.min(n - 1, a + 1)]));
          if (!out.length) out.push([P[a][0], P[a][1]]);
          out.push([P[b][0], P[b][1]]); bseg.push(br); k = b; continue;
        }
        var e2 = k + 1; while (e2 < n - 1 && !wet[e2 + 1]) e2++;
        var run = P.slice(k, e2 + 1), sm = straight ? simplify(run, 0.05) : smoothLine(run, 0.5, 3);
        for (var q = out.length ? 1 : 0; q < sm.length; q++) { out.push([sm[q][0], sm[q][1]]); if (out.length > 1) bseg.push(-1); }
        k = e2;
      }
      // where it shares its way with a road already drawn it runs on that road's line (one street, not two side by
      // side), and its ends meet the roads they join
      var onDone = function (p, r0) {
        var best = null, bd = r0, x0 = Math.floor((p[0] - r0) / 2), x1 = Math.floor((p[0] + r0) / 2), y0 = Math.floor((p[1] - r0) / 2), y1 = Math.floor((p[1] + r0) / 2);
        for (var by = y0; by <= y1; by++) for (var bx = x0; bx <= x1; bx++) { var Lb = SB[by * 512 + bx]; if (!Lb) continue; for (var q2 = 0; q2 < Lb.length; q2++) { var sgm = Lb[q2], A = sgm[0], B = sgm[1], dx = B[0] - A[0], dy = B[1] - A[1], l2 = dx * dx + dy * dy || 1e-9, t = Math.max(0, Math.min(1, ((p[0] - A[0]) * dx + (p[1] - A[1]) * dy) / l2)), px = A[0] + dx * t, py = A[1] + dy * t, d = Math.hypot(px - p[0], py - p[1]); if (d < bd) { bd = d; best = [px, py]; } } }
        return best;
      };
      for (var q3 = 0; q3 < out.length; q3++) { var sn = onDone(out[q3], q3 === 0 || q3 === out.length - 1 ? 1.2 : 0.55); if (sn) out[q3] = sn; }
      // when each point was made, and when a country road became a street
      var m = out.length, yv = new Float32Array(m), ex = new Float32Array(m), up = new Float32Array(m), main = r.cls === 'main' || !!r.exit, since = r.since || f0;
      for (q = 0; q < m; q++) yv[q] = yearAt(cellOf(out[q]));
      if (main) { for (q = 0; q < m; q++) { ex[q] = Math.min(since, isNaN(yv[q]) ? since : yv[q]); up[q] = isNaN(yv[q]) ? Infinity : yv[q]; } }
      else {
        // a gap (fields, a bridge) takes the later of the years either side; then the street grows from its ends
        var lf = new Float32Array(m), rt = new Float32Array(m), last = NaN;
        for (q = 0; q < m; q++) { if (!isNaN(yv[q])) last = yv[q]; lf[q] = last; } last = NaN;
        for (q = m - 1; q >= 0; q--) { if (!isNaN(yv[q])) last = yv[q]; rt[q] = last; }
        for (q = 0; q < m; q++) { var v = yv[q]; if (isNaN(v)) v = isNaN(lf[q]) ? (isNaN(rt[q]) ? since : rt[q]) : isNaN(rt[q]) ? lf[q] : Math.max(lf[q], rt[q]); yv[q] = v; }
        var fw = new Float32Array(m), bw = new Float32Array(m);
        fw[0] = yv[0]; for (q = 1; q < m; q++) fw[q] = Math.max(yv[q], fw[q - 1]);
        bw[m - 1] = yv[m - 1]; for (q = m - 2; q >= 0; q--) bw[q] = Math.max(yv[q], bw[q + 1]);
        for (q = 0; q < m; q++) { ex[q] = Math.max(f0, Math.min(fw[q], bw[q])); up[q] = r.cls === 'track' ? Infinity : ex[q]; }
      }
      var line = { ri: ri, pts: out, ex: ex, up: up, bseg: bseg, cls: r.cls };
      L[ri] = line; done.push(line);
      for (q = 1; q < m; q++) { var A0 = out[q - 1], B0 = out[q]; for (var by = Math.floor((Math.min(A0[1], B0[1]) - 0.1) / 2); by <= Math.floor((Math.max(A0[1], B0[1]) + 0.1) / 2); by++) for (var bx = Math.floor((Math.min(A0[0], B0[0]) - 0.1) / 2); bx <= Math.floor((Math.max(A0[0], B0[0]) + 0.1) / 2); bx++) { var kb = by * 512 + bx; (SB[kb] || (SB[kb] = [])).push([A0, B0]); } }
    });
    hide(map, '_rl', { M: M, n: map.roads.length, L: L });
    return L;
  };
  // the year the road was made at the point of it nearest (x, y)
  MP.roadYearAt = function (line, x, y) { if (!line) return 0; var b = 0, bd = 1e9; for (var q = 0; q < line.pts.length; q++) { var d = Math.hypot(line.pts[q][0] - x, line.pts[q][1] - y); if (d < bd) { bd = d; b = q; } } return line.ex[b]; };
})();
