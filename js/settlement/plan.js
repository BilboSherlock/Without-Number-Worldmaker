/* Settlement plan: the town drawn as a city plan of streets, blocks, lots and buildings, walls, towers and gates.

   Design. The plan is made in layers, each from the one before it and from the ground under it, never laid over it:

     1 fields     what the simulation says about every point: built or not (a smooth mask of the built cells, so the
                  town's edge and its shores are curves, not squares), height and slope (ground.js), density, wealth,
                  district, and the year the ground was first built on.
     2 network    one planar street graph. Its skeleton is the simulation's own roads (the smoothed lines the map
                  draws, dated point by point), the wall, and the town's edge and banks. Local streets then grow off
                  the skeleton, generation by generation, at a spacing set by technology, density and wealth. Each
                  runs out square to its parent, bends to hold a gradient a cart (or a car) can climb, and ends where
                  it meets another street, the edge of the town, or ground too steep to build on. A planned town's
                  streets run straight and cross; an old town's wander and meet. A street is as old as the land it
                  opens, never older than the street it leaves.
     3 blocks     the faces of the graph: the land between the streets. A block too big for its place is opened up
                  by lanes: in an old town along a relaxed Voronoi of the block (the irregular alleys of a town that
                  grew), in a planned or modern town straight across it (a subdivision). Each block is inset from
                  its streets by half their width (and a setback, and a pomerium inside a wall), so the street is
                  the space left between the blocks.
     4 use        each block takes its use from its district; then the plan places the special blocks: the market
                  square, the temple close, the citadel on high ground at the wall, the civic square, parks where the
                  ground is poor for building or a walk from any street, enclaves behind their own perimeter.
     5 lots       each block is cut into lots and built on (makeBuildings), housing the people the simulation put
                  there, each building no older than the street it fronts.

   The fields beyond the town are a Voronoi of parcels cut into strips. The blocks-to-lots cutting follows Oleg
   Dolya's (watabou) Medieval Fantasy City Generator; the street growth follows the procedural street-network models
   (Parish and Müller's growth along a skeleton), driven here by the simulation's own map and the ground.

   Built lazily from the map (map.plan is never stored in the model or the copy-out), deterministic from the map's
   seed; the buildings of a block are made only when that block is first drawn or asked for. */
'use strict';
(function () {
  var ST = WM.Settlement, SP = ST.SPACE, MP = SP.MAP;
  // street and lane widths in metres by technology level 0..4
  var RW = { main: [8, 10, 14, 22, 30], arterial: [6, 8, 11, 16, 22], street: [4, 5, 8, 12, 14], grid: [4, 5, 8, 12, 14], track: [3, 3, 4, 5, 6], lane: [2.5, 3, 4, 6, 8] };
  var RANK = { main: 4, arterial: 3, street: 2, grid: 2, lane: 1, track: 1 };
  var M2PP = [9, 11, 16, 26, 34]; // floor area per person at middling wealth, by technology
  var CUT = -2; // label of an edge made by a cut inside a block (no street on it)
  var IN_ST = -3, IN_LN = -4; // labels of the edges along a block's own inner streets and lanes (makeBuildings)
  var RES = /^(house|terrace|tenement|apartment|cottage|shack|mansion|tower|shop|inn)$/;
  var BLOCK = { civic: 'Civic square', market: 'Market square', temple: 'Temple close', citadel: 'Citadel', park: 'Park', farm: 'Fields', gate: 'Gate block', craft: 'Craftsmen’s block', merchant: 'Merchants’ block', patrician: 'Patrician block', slum: 'Slum block', admin: 'Government block', military: 'Military block', docks: 'Docks', residential: 'Residential block', industry: 'Industrial block', ruin: 'Ruined block', restricted: 'Restricted block', learning: 'College block', temples: 'Religious block', utility: 'Works yard', leisure: 'Pleasure block', port: 'Port' };
  MP.BLOCK_LABEL = BLOCK; MP.PLAN_RW = RW;
  MP.PLAN_USE = { mill: 'watermill', scrub: 'scrub on the slope', keep: 'keep', stable: 'stables', pavilion: 'pavilion', outbuilding: 'outbuilding', chapel: 'chapel', monument: 'monument' };
  MP.STREET_LABEL = { main: 'main road', arterial: 'arterial road', street: 'street', grid: 'street', lane: 'lane', track: 'track', wall: 'the wall', edge: 'the edge of the town', river: 'the river bank', shore: 'the shore' };

  /* ---------------------------------------------------------------- geometry (cell units; [x, y, edge label]) */
  // the shared plane geometry (WM.Geom, core.js), and two helpers of the plan's own
  var GE = WM.Geom, areaOf = GE.areaOf, cenOf = GE.cenOf, inPoly = GE.inPoly, segD = GE.segD, segX = GE.segX, clip = GE.clip, offsetPoly = GE.offsetPoly, insideParts = GE.insideParts, interiorOf = GE.interiorOf, simplifyClosed = GE.simplifyClosed;
  function longest(P) { var b = 0, bl = -1; for (var k = 0; k < P.length; k++) { var p = P[k], q = P[(k + 1) % P.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > bl) { bl = l; b = k; } } return b; }
  // an oriented rectangle about (cx, cy), axis u, shrunk until it fits inside P
  function rectIn(P, cx, cy, ux, uy, hl, hw) {
    for (var it = 0; it < 14; it++) {
      var r = [[cx - ux * hl + uy * hw, cy - uy * hl - ux * hw], [cx + ux * hl + uy * hw, cy + uy * hl - ux * hw], [cx + ux * hl - uy * hw, cy + uy * hl + ux * hw], [cx - ux * hl - uy * hw, cy - uy * hl + ux * hw]];
      if (r.every(function (q) { return inPoly(P, q[0], q[1]); })) return r; hl *= 0.88; hw *= 0.88;
    }
    return null;
  }

  /* ---------------------------------------------------------------- the plan */
  MP.planOf = function (M, map) {
    if (!map) return null;
    if (map._plan !== undefined && map._plan.M === M) return map._plan.P;
    var P = null; try { P = build(M, map); } catch (e) { if (typeof console !== 'undefined') console.error('plan', e); P = null; }
    Object.defineProperty(map, '_plan', { value: { M: M, P: P }, writable: true, configurable: true, enumerable: false });
    return P;
  };
  MP.planReset = function (map) { if (map && map._plan !== undefined) delete map._plan; };

  /* ---------------------------------------------------------------- the street graph
     A planar graph in cell units: nodes, straight edges, a bucket hash of each. Every line put into it is split
     where it crosses what is there, so the faces of the graph are the blocks. */
  function Graph() {
    var NX = [], NY = [], ADJ = [], E = [], EB = {}, NB = {}, BS = 1.5, stamp = 0, seen = [];
    var bk = function (v) { return Math.floor((v + 8) / BS); };
    var put = function (H, x0, y0, x1, y1, id) { for (var by = bk(y0); by <= bk(y1); by++) for (var bx = bk(x0); bx <= bk(x1); bx++) { var k = by * 1024 + bx; (H[k] || (H[k] = [])).push(id); } };
    var each = function (H, x, y, r, fn) { for (var by = bk(y - r); by <= bk(y + r); by++) for (var bx = bk(x - r); bx <= bk(x + r); bx++) { var L = H[by * 1024 + bx]; if (L) for (var q = 0; q < L.length; q++) fn(L[q]); } };
    var g = { NX: NX, NY: NY, ADJ: ADJ, E: E };
    g.node = function (x, y) { var id = NX.length; NX.push(x); NY.push(y); ADJ.push([]); put(NB, x, y, x, y, id); return id; };
    g.edge = function (a, b, at) {
      var id = E.length; E.push({ a: a, b: b, cls: at.cls, ref: at.ref === undefined ? -1 : at.ref, year: at.year, gen: at.gen || 0, sid: at.sid }); ADJ[a].push(id); ADJ[b].push(id); seen.push(0);
      put(EB, Math.min(NX[a], NX[b]), Math.min(NY[a], NY[b]), Math.max(NX[a], NX[b]), Math.max(NY[a], NY[b]), id); return id;
    };
    g.forNodes = function (x, y, r, fn) { each(NB, x, y, r, function (n) { if (Math.hypot(NX[n] - x, NY[n] - y) <= r) fn(n); }); };
    g.forEdges = function (x, y, r, fn) { stamp++; each(EB, x, y, r, function (id) { if (seen[id] === stamp) return; seen[id] = stamp; fn(id); }); };
    g.proj = function (id, x, y) { var e = E[id], ax = NX[e.a], ay = NY[e.a], dx = NX[e.b] - ax, dy = NY[e.b] - ay, l2 = dx * dx + dy * dy, t = l2 ? WM.clamp(((x - ax) * dx + (y - ay) * dy) / l2, 0, 1) : 0, px = ax + dx * t, py = ay + dy * t; return { id: id, t: t, px: px, py: py, d: Math.hypot(px - x, py - y) }; };
    g.nearest = function (x, y, r, skip) { var b = null; g.forEdges(x, y, r, function (id) { if (skip && skip(id)) return; var q = g.proj(id, x, y); if (q.d <= r && (!b || q.d < b.d)) b = q; }); return b; };
    g.split = function (id, x, y) {
      var e = E[id], a = e.a, b = e.b;
      if (Math.hypot(NX[a] - x, NY[a] - y) < 0.02) return a; if (Math.hypot(NX[b] - x, NY[b] - y) < 0.02) return b;
      var n = g.node(x, y); ADJ[b].splice(ADJ[b].indexOf(id), 1); e.b = n; ADJ[n].push(id); g.edge(n, b, e); return n;
    };
    // a node at (x, y): one already there, else a split of the edge it lies on, else a new one
    g.snap = function (x, y, eps) {
      var bn = -1, bd = eps; g.forNodes(x, y, eps, function (n) { var d = Math.hypot(NX[n] - x, NY[n] - y); if (d <= bd) { bd = d; bn = n; } }); if (bn >= 0) return bn;
      var q = eps > 0 ? g.nearest(x, y, eps) : null; return q ? g.split(q.id, q.px, q.py) : g.node(x, y);
    };
    var has = function (a, b) { for (var q = 0; q < ADJ[a].length; q++) { var e = E[ADJ[a][q]]; if ((e.a === a && e.b === b) || (e.a === b && e.b === a)) return true; } return false; };
    // a straight run between two nodes, split wherever it crosses the graph
    g.link = function (a, b, at) {
      if (a === b) return; var ax = NX[a], ay = NY[a], bx = NX[b], by = NY[b], len = Math.hypot(bx - ax, by - ay), hits = [];
      g.forEdges((ax + bx) / 2, (ay + by) / 2, len / 2 + 0.05, function (id) { var e = E[id]; if (e.a === a || e.a === b || e.b === a || e.b === b) return; var t = segX(ax, ay, bx, by, NX[e.a], NY[e.a], NX[e.b], NY[e.b]); if (t >= 0 && t * len > 0.01 && (1 - t) * len > 0.01) hits.push([t, id]); });
      hits.sort(function (p, q) { return p[0] - q[0]; }); var prev = a;
      hits.forEach(function (h) { var n = g.split(h[1], ax + (bx - ax) * h[0], ay + (by - ay) * h[0]); if (n !== prev && n !== b) { if (!has(prev, n)) g.edge(prev, n, at); prev = n; } });
      if (prev !== b && !has(prev, b)) g.edge(prev, b, at);
    };
    // a polyline [x, y, year] into the graph; its ends join what lies within eps0 / eps1 of them
    g.line = function (pts, atf, eps0, eps1) {
      var ns = pts.map(function (p, k) { return g.snap(p[0], p[1], k === 0 ? eps0 : k === pts.length - 1 ? eps1 : 0.03); });
      for (var k = 1; k < ns.length; k++) g.link(ns[k - 1], ns[k], atf(pts[k - 1], pts[k]));
    };
    // a polyline merged into the graph: only the stretches not already within r of it go in
    g.merge = function (pts, atf, r, closed) {
      if (closed) pts = pts.concat([pts[0]]);
      var D = [], k, q;
      for (k = 0; k < pts.length; k++) {
        var p = pts[k]; D.push([p[0], p[1], p[2], 1]); if (k === pts.length - 1) break;
        var o = pts[k + 1], n = Math.floor(Math.hypot(o[0] - p[0], o[1] - p[1]) / 0.3);
        for (q = 1; q < n; q++) D.push([p[0] + (o[0] - p[0]) * q / n, p[1] + (o[1] - p[1]) * q / n, p[2] === undefined ? undefined : p[2] + ((o[2] === undefined ? p[2] : o[2]) - p[2]) * q / n, 0]);
      }
      var on = D.map(function (d) { return !!g.nearest(d[0], d[1], r); }), m = D.length; k = 0;
      while (k < m) {
        if (on[k]) { k++; continue; }
        var s0 = k; while (k < m && !on[k]) k++;
        var i0 = s0 > 0 ? s0 - 1 : s0, i1 = k < m ? k : m - 1, run = [], rl = 0;
        for (q = i0; q <= i1; q++) if (q === i0 || q === i1 || D[q][3]) run.push(D[q]);
        for (q = 1; q < run.length; q++) rl += Math.hypot(run[q][0] - run[q - 1][0], run[q][1] - run[q - 1][1]);
        if (run.length >= 2 && (rl >= 0.5 || i0 === 0 || i1 === m - 1)) g.line(run, atf, on[i0] ? r + 0.05 : 0.12, on[i1] ? r + 0.05 : 0.12);
      }
    };
    // the faces: dead ends pruned, half-edges walked keeping each face on one side; interior faces only
    g.faces = function () {
      var nE = E.length, cut = new Uint8Array(nE), deg = ADJ.map(function (L) { return L.length; }), st = [], k;
      deg.forEach(function (d, n) { if (d === 1) st.push(n); });
      while (st.length) { var n = st.pop(); ADJ[n].forEach(function (id) { if (cut[id]) return; cut[id] = 1; var e = E[id], o = e.a === n ? e.b : e.a; deg[n]--; deg[o]--; if (deg[o] === 1) st.push(o); }); }
      var pos = new Int32Array(2 * nE), out = ADJ.map(function (L, n) {
        return L.filter(function (id) { return !cut[id]; }).map(function (id) { var e = E[id], o = e.a === n ? e.b : e.a; return { h: id * 2 + (e.a === n ? 0 : 1), ang: Math.atan2(NY[o] - NY[n], NX[o] - NX[n]) }; }).sort(function (p, q) { return p.ang - q.ang || p.h - q.h; });
      });
      out.forEach(function (L) { L.forEach(function (o, j) { pos[o.h] = j; }); });
      var org = function (h) { var e = E[h >> 1]; return h & 1 ? e.b : e.a; }, faceOf = new Int32Array(2 * nE).fill(-1), F = [];
      for (var h0 = 0; h0 < 2 * nE; h0++) {
        if (cut[h0 >> 1] || faceOf[h0] >= 0) continue;
        var hs = [], h = h0, guard = 0;
        do { faceOf[h] = F.length; hs.push(h); var v = org(h ^ 1), L = out[v], j = pos[h ^ 1]; h = L[(j - 1 + L.length) % L.length].h; } while (h !== h0 && ++guard < 20000);
        var P = hs.map(function (hh) { var o = org(hh); return [NX[o], NY[o], hh >> 1]; });
        F.push({ hs: hs, pts: P, area: areaOf(P) });
      }
      var pos2 = 0, neg = 0; F.forEach(function (f) { if (f.area > 0) pos2++; else if (f.area < 0) neg++; });
      var sg = pos2 >= neg ? 1 : -1; F.forEach(function (f) { f.inner = f.area * sg > 0; });
      return { F: F, faceOf: faceOf };
    };
    return g;
  }

  function build(M, map) {
    if (map.form !== 'terrain' || map.section) return null;
    var W = map.W, H = map.H, N = W * H, cm = map.cellM, tl = WM.clamp(Math.floor(ST.get(M, 'effectiveTL') || 0), 0, 4), R = WM.RNG(map.seed + '|plan'), i, k;
    var f0 = ST.get(M, 'founded') || 0, cur = ST.get(M, 'currentYear') || f0;
    var cellOf = function (x, y) { var cx = Math.floor(x), cy = Math.floor(y); return cx < 0 || cy < 0 || cx >= W || cy >= H ? -1 : cy * W + cx; };

    /* 1 fields: the built ground as a smooth region, the fields beyond, the ground's height and slope */
    var urbC = function (q) { return q >= 0 && map.foot[q] >= 0 && !map.water[q]; }, fldC = function (q) { return q >= 0 && !!(map.field && map.field[q]) && map.foot[q] < 0 && !map.water[q]; };
    var nU = 0, nF = 0; for (i = 0; i < N; i++) { if (urbC(i)) nU++; else if (fldC(i)) nF++; }
    if (nU < 4) return null;
    var G = MP.ground(map), RL = MP.roadLines(M, map), TOWN = G.mask('town', urbC);
    var urbP = function (x, y) { return TOWN.at(x, y) && !G.wet(x, y); };
    var builtAt = function (x, y) { var c = cellOf(x, y); return c >= 0 && map.foot[c] >= 0 ? map.built[c] || f0 : -Infinity; };
    var footNear = function (x, y) { var c = cellOf(x, y); if (urbC(c)) return c; var b = -1, bd = 9; for (var oy = -1; oy <= 1; oy++) for (var ox = -1; ox <= 1; ox++) { var q = cellOf(x + ox, y + oy), d = ox * ox + oy * oy; if (urbC(q) && d < bd) { bd = d; b = q; } } return b >= 0 ? b : c; };
    var planned = /grid|planned/i.test(String(ST.get(M, 'layout') || '')), organic = !planned && tl <= 2;
    // street spacing: by technology (a medieval lane-and-plot grain to a modern superblock), closer where the town is
    // dense, wider where it is rich; never so fine that a great city has more blocks than the map can carry
    var BASE = [62, 72, 90, 120, 160][tl] * (planned ? 1.1 : 1), spMin = Math.max(Math.sqrt(nU / 3000), 0.6);
    // the true spacing (metres) of the local streets at a point; the town-wide network below is grown no finer than
    // the map can carry, and a block it leaves bigger than this is laid out with its own inner streets when its
    // buildings are made (makeBuildings), so every town's streets are at their true spacing however big it is
    var spM = function (x, y) { var c = cellOf(x, y), d = c >= 0 ? map.dens[c] || 0 : 0, w = c >= 0 && map.wealth ? map.wealth[c] : 0.5; return BASE * WM.clamp(1.45 - 0.2 * Math.log10(Math.max(100, d)), 0.75, 1.3) * (0.85 + 0.3 * w); };
    var spAt = function (x, y) { return Math.max(spMin, spM(x, y) / cm); };
    var sp = Math.max(spMin, BASE / cm), spF = Math.max((tl <= 1 ? 230 : tl === 2 ? 320 : 420) / cm, Math.sqrt(nF / 1400), sp * 1.5);
    var maxG = [0.28, 0.3, 0.33, 0.4, 0.55][tl], streetG = [0.14, 0.12, 0.1, 0.08, 0.08][tl];
    var Pl = { M0: M, map0: map, W: W, H: H, cm: cm, tl: tl, sp: sp, spF: spF, planned: planned, organic: organic, maxGrade: maxG, streetGrade: streetG, blocks: [], G: G, RL: RL, spM: spM };

    /* obstacles: the roads and rivers (and later the streets and the wall), bucketed, for keeping buildings clear */
    var segs = [], BS = 2, bw = Math.ceil(W / BS), bh = Math.ceil(H / BS), bk = [], stamp = 0, seen = [];
    for (i = 0; i < bw * bh; i++) bk.push(null);
    var addSeg = function (ax, ay, bx, by, ref, half, cls) {
      var id = segs.length; segs.push({ ax: ax, ay: ay, bx: bx, by: by, ref: ref, half: half, cls: cls }); seen.push(0);
      var x0 = Math.max(0, Math.floor((Math.min(ax, bx) - half) / BS)), x1 = Math.min(bw - 1, Math.floor((Math.max(ax, bx) + half) / BS)), y0 = Math.max(0, Math.floor((Math.min(ay, by) - half) / BS)), y1 = Math.min(bh - 1, Math.floor((Math.max(ay, by) + half) / BS));
      for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) { var b = y * bw + x; (bk[b] || (bk[b] = [])).push(id); }
    };
    var near = function (x, y, rad, fn) {
      stamp++; var x0 = Math.max(0, Math.floor((x - rad) / BS)), x1 = Math.min(bw - 1, Math.floor((x + rad) / BS)), y0 = Math.max(0, Math.floor((y - rad) / BS)), y1 = Math.min(bh - 1, Math.floor((y + rad) / BS));
      for (var by = y0; by <= y1; by++) for (var bx = x0; bx <= x1; bx++) { var L = bk[by * bw + bx]; if (!L) continue; for (var q = 0; q < L.length; q++) { var id = L[q]; if (seen[id] === stamp) continue; seen[id] = stamp; var s = segs[id]; fn(s, segD(x, y, s.ax, s.ay, s.bx, s.by)); } }
    };
    var rpts = map.roads.map(function (r, ri) { return RL[ri] ? RL[ri].pts : null; });
    map.roads.forEach(function (r, ri) { var pts = rpts[ri]; if (!pts || !RW[r.cls]) return; var half = RW[r.cls][tl] / 2 / cm; for (k = 1; k < pts.length; k++) addSeg(pts[k - 1][0], pts[k - 1][1], pts[k][0], pts[k][1], ri, half, r.cls); });
    G.rivers.forEach(function (rv, j) { var half = Math.max(1.5, (rv.widthM || 4) / 2) / cm; for (var q = 1; q < rv.pts.length; q++) addSeg(rv.pts[q - 1][0], rv.pts[q - 1][1], rv.pts[q][0], rv.pts[q][1], -1 - j, half, 'river'); });
    Pl.near = near; Pl.rpts = rpts;
    Pl.roadYear = function (ri, x, y) { return MP.roadYearAt(RL[ri], x, y); };
    Pl.clear = function (x, y, m) { var okk = true; near(x, y, 1.6, function (s, d) { if (d < s.half + m) okk = false; }); return okk; };
    Pl.crosses = function (ax, ay, bx, by) { var hit = false; near((ax + bx) / 2, (ay + by) / 2, Math.hypot(bx - ax, by - ay) / 2 + 0.6, function (s) { if (!hit && segX(ax, ay, bx, by, s.ax, s.ay, s.bx, s.by) >= 0) hit = true; }); return hit; };

    /* 2 the network: the skeleton (roads, wall, town edge), then the streets grown off it */
    var g = Graph(), NX = g.NX, NY = g.NY, E = g.E;
    var order = map.roads.map(function (r, ri) { return ri; }).filter(function (ri) { return rpts[ri] && rpts[ri].length >= 2 && RW[map.roads[ri].cls]; })
      .sort(function (a, b) { var A = map.roads[a], B = map.roads[b]; return (RANK[B.cls] - RANK[A.cls]) || ((B.flow || 0) - (A.flow || 0)) || a - b; });
    var withYears = function (ri) { var l = RL[ri]; return l.pts.map(function (p, q) { return [p[0], p[1], l.ex[q]]; }); };
    order.forEach(function (ri) { var r = map.roads[ri]; g.merge(withYears(ri), function (p, q) { return { cls: r.cls, ref: ri, year: Math.max(p[2], q[2]), sid: 'r' + ri }; }, 0.45, false); });
    // the wall: the outline of the walled core, straightened into curtains, open where the sea or a lake guards it
    var wl = map.walls && map.walls.edges && map.walls.edges.length ? map.walls : null, wallLines = [], CORE = null;
    var wpop = ST.get(M, 'population') || 0, WSPEC = tl >= 4 ? { key: 'perimeter', name: 'defence perimeter', t: 2.5, gap: 260, corner: 9 } : tl === 3 ? { key: 'fence', name: 'perimeter fence', t: 0.6, gap: 220, corner: 9 }
      : tl === 0 || wpop < 2500 ? { key: 'palisade', name: 'timber palisade', t: 1.5, gap: 140, corner: 0.6 } : tl === 2 && wpop > 20000 ? { key: 'bastion', name: 'bastioned stone wall', t: 6, gap: 75, corner: 0.15 } : { key: 'curtain', name: 'stone curtain wall', t: 3.5, gap: 45, corner: 0.2 };
    var wallT = WSPEC.t / cm, clampL = function (L) { var Q = L.map(function (p) { return [WM.clamp(p[0], 0, W), WM.clamp(p[1], 0, H)]; }); Q.closed = L.closed; return Q; };
    if (wl) {
      var inCore = function (q) { return map.foot[q] >= 0 && !map.water[q] && map.rank[q] >= 0 && map.rank[q] < wl.lim; };
      CORE = G.mask('core', function (q) {
        if (inCore(q)) return true; if (map.water[q] !== 2 && map.water[q] !== 3) return false; // a river through the core is walled across
        var x = q % W, y = (q / W) | 0, n = 0; if (x > 0 && inCore(q - 1)) n++; if (x < W - 1 && inCore(q + 1)) n++; if (y > 0 && inCore(q - W)) n++; if (y < H - 1 && inCore(q + W)) n++; return n >= 2;
      });
      var CL = CORE.loops().map(clampL).filter(function (L) { return L.closed && Math.abs(areaOf(L)) > 4; }), big = CL.reduce(function (a, L) { return Math.abs(areaOf(L)) > Math.abs(a) ? areaOf(L) : a; }, 0);
      CL.filter(function (L) { return areaOf(L) * big > 0; }).forEach(function (L) {
        var S = simplifyClosed(L, Math.max(0.4, 0.22 * sp)), n = S.length; if (n < 3) return;
        var keep = S.map(function (A, j) { var B = S[(j + 1) % n], mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2, l = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, nx = -(B[1] - A[1]) / l, ny = (B[0] - A[0]) / l; return !(G.wet(mx + nx * 0.8, my + ny * 0.8) || G.wet(mx - nx * 0.8, my - ny * 0.8)); });
        if (keep.every(Boolean)) { S.closed = true; wallLines.push(S); return; }
        var k0 = keep.indexOf(false), run = null;
        for (var j = 1; j <= n; j++) { var q = (k0 + j) % n; if (keep[q]) { if (!run) run = [S[q]]; run.push(S[(q + 1) % n]); } else if (run) { run.closed = false; if (run.length >= 2) wallLines.push(run); run = null; } }
        if (run && run.length >= 2) { run.closed = false; wallLines.push(run); }
      });
      var wy = wl.built || f0;
      wallLines.forEach(function (L) { g.merge(L.map(function (p) { return [p[0], p[1], wy]; }), function () { return { cls: 'wall', year: wy, sid: 'wall' }; }, 0.35, L.closed); });
    }
    // the town's edge, its river banks and its shore close the blocks at the edge of the built ground
    var sideW = function (x, y, nx, ny) { var a = map.water[cellOf(x + nx * 0.7, y + ny * 0.7)] || 0, b = map.water[cellOf(x - nx * 0.7, y - ny * 0.7)] || 0; return a === 2 || a === 3 || b === 2 || b === 3 ? 'river' : G.wet(x + nx * 0.7, y + ny * 0.7) || G.wet(x - nx * 0.7, y - ny * 0.7) ? 'shore' : 'edge'; };
    TOWN.loops().map(clampL).forEach(function (L) {
      var S = simplifyClosed(L, 0.12); if (S.length < 3) return;
      g.merge(S, function (p, q) { var l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return { cls: sideW((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, -(q[1] - p[1]) / l, (q[0] - p[0]) / l), year: f0 }; }, 0.3, L.closed !== false);
    });
    // the character of the streets, from the settlement's layout: a planned origin is laid out straight throughout; a
    // town that grew without a plan winds and follows the ground, and only at TL3 and above are its newer quarters
    // subdivided straight round the old core (its walled heart, or the ground it first built on)
    var oldCore = function (x, y) { return CORE ? CORE.at(x, y) : builtAt(x, y) < f0 + (cur - f0) * 0.35; };
    var organicAt = function (x, y) { return !planned && (tl <= 2 || oldCore(x, y)); };
    var straightAt = function (x, y) { return !organicAt(x, y); };
    // the local streets: one rule makes them all. A street leaves its parent square to it, bends toward the contour to
    // hold a gradient a cart can climb (or, where none can, goes straight up as a stepped lane), and ends where it meets
    // another street, the town's edge or ground too steep to build on. They grow off the roads generation by
    // generation; then any block still too big for its place is opened up by lanes grown in from its own sides.
    var streets = [], MAXGEN = 4, capS = Math.round(4 * nU / (sp * sp) + 300), queue = [], stepsG = Math.max(streetG * 2.2, maxG * 0.9);
    var climb = function (x, y, dir, lim) {
      var gr = G.gradAt(x, y), gm = Math.hypot(gr[0], gr[1]); if (gm <= lim) return dir;
      var gx = gr[0] / gm, gy = gr[1] / gm, al = dir[0] * gx + dir[1] * gy; if (Math.abs(al) * gm <= lim) return dir;
      var b = lim / gm * (al >= 0 ? 1 : -1), cx = -gy, cy = gx, a = Math.sqrt(1 - b * b) * (dir[0] * cx + dir[1] * cy >= 0 ? 1 : -1); return [a * cx + b * gx, a * cy + b * gy];
    };
    var NOTST = /^(edge|shore|river)$/;
    // a street already leaves this side nearby (only what lies on the line or on the side it would grow into counts)
    var sideBlocked = function (x, y, nx, ny, r, skip) { var b = false; g.forNodes(x, y, r, function (n) { if (b || (NX[n] - x) * nx + (NY[n] - y) * ny < -0.05) return; g.ADJ[n].forEach(function (id) { var e = E[id]; if (NOTST.test(e.cls) || skip(id)) return; var o = e.a === n ? e.b : e.a, dx = NX[o] - NX[n], dy = NY[o] - NY[n], l = Math.hypot(dx, dy) || 1; if ((dx * nx + dy * ny) / l > 0.6) b = true; }); }); return b; };
    var firstHit = function (x, y, x2, y2, sx, sy) { var b = null; g.forEdges((x + x2) / 2, (y + y2) / 2, Math.hypot(x2 - x, y2 - y) / 2 + 0.05, function (id) { var e = E[id], t = segX(x, y, x2, y2, NX[e.a], NY[e.a], NX[e.b], NY[e.b]); if (t < 0) return; var px = x + (x2 - x) * t, py = y + (y2 - y) * t; if (Math.hypot(px - sx, py - sy) < 1e-3) return; if (!b || t < b.t) b = { id: id, t: t, px: px, py: py }; }); return b; };
    var addStreet = function (pts, end, cls, gen, steps) {
      var y0 = pts[0][2], P = GE.simplify(pts, 0.05), yv = y0, sid = 's' + streets.length;
      P.forEach(function (p) { yv = Math.max(yv, builtAt(p[0], p[1])); p[2] = Math.min(cur, yv); });
      g.line(P, function (p, q) { return { cls: cls, year: Math.max(p[2], q[2]), gen: gen, sid: sid }; }, 0.05, end ? 0.05 : 0);
      streets.push({ pts: P.map(function (p) { return [p[0], p[1]]; }), ex: P.map(function (p) { return p[2]; }), cls: cls, gen: gen, steps: !!steps });
      P.sid = sid; return P;
    };
    // one street's course from (sx, sy) in direction (nx, ny), holding grade lim; null if it comes to nothing
    var march = function (sx, sy, nx, ny, d, lim, organic, maxLen, minL, skip) {
      var x = sx, y = sy, dir = [nx, ny], pts = [[x, y]], len = 0, minLen = minL === undefined ? 0.45 * d : minL, step = Math.min(0.3 * d, 0.5), bend = organic ? (R() - 0.5) * 0.1 : 0;
      for (var it = 0; it < 600; it++) {
        dir = climb(x, y, dir, lim);
        if (organic) { var a = bend + (R() - 0.5) * 0.14, ca = Math.cos(a), sa = Math.sin(a); dir = [dir[0] * ca - dir[1] * sa, dir[0] * sa + dir[1] * ca]; }
        var x2 = x + dir[0] * step, y2 = y + dir[1] * step, hit = firstHit(x, y, x2, y2, sx, sy);
        if (hit) { if (len + step * hit.t < minLen) return null; pts.push([hit.px, hit.py]); return { pts: pts, end: hit }; }
        if (!urbP(x2, y2) || G.slopeAt(x2, y2) > 1.15 * maxG) return len < minLen ? null : { pts: pts, end: null };
        len += step; x = x2; y = y2;
        if (len > 0.35 * d) {
          var nb = g.nearest(x, y, 0.3 * d, skip);
          if (nb) {
            var e = E[nb.id], ex = NX[e.b] - NX[e.a], ey = NY[e.b] - NY[e.a], el = Math.hypot(ex, ey) || 1;
            if (Math.abs((ex * dir[0] + ey * dir[1]) / el) > 0.8) { if (len < minLen) return null; pts.push([x, y]); return { pts: pts, end: null }; } // alongside another: a dead end
            pts.push([x, y], [nb.px, nb.py]); return { pts: pts, end: nb }; // close ahead: run on to meet it
          }
        }
        pts.push([x, y]);
        if (len >= maxLen) return { pts: pts, end: null };
      }
      return { pts: pts, end: null };
    };
    var sprout = function (pt, sg, d, gen, maxF, skip) {
      var nx = -pt.ty * sg, ny = pt.tx * sg, organic = organicAt(pt.x, pt.y);
      if (!urbP(pt.x + nx * 0.25 * d, pt.y + ny * 0.25 * d) || !urbP(pt.x + nx * 0.5 * d, pt.y + ny * 0.5 * d)) return false;
      var st = g.nearest(pt.x, pt.y, 0.6); if (!st || sideBlocked(st.px, st.py, nx, ny, 0.45 * d, skip)) return false;
      var maxLen = (maxF || 8) * d, lim = planned ? streetG * 1.6 : streetG, steps = false;
      var m = march(st.px, st.py, nx, ny, d, lim, organic, maxLen);
      // where no cart can climb, people still need a way up: a steep lane, stepped where it must be
      if (!m && G.slopeAt(st.px + nx * 0.3 * d, st.py + ny * 0.3 * d) > lim) { m = march(st.px, st.py, nx, ny, d, stepsG, organic, maxLen); steps = !!m; }
      if (!m) return false;
      m.pts[0].push(Math.max(pt.yr, builtAt(st.px, st.py)));
      var cls = steps || (organic && gen >= 2) ? 'lane' : 'street', P = addStreet(m.pts, m.end, cls, gen, steps);
      if (gen < MAXGEN && !steps) queue.push({ pts: P, gen: gen, sid: P.sid });
      return true;
    };
    // walk a line and sprout from one side (or both) at the local spacing
    var along = function (P, sides, gen, mult, maxF) {
      var n = P.length, cum = [0], j = 1; if (n < 2) return;
      // an edge lying along this line (both its ends on it) is the line itself, not a street leaving it
      var onP = function (x, y) { for (var q = 1; q < n; q++) if (segD(x, y, P[q - 1][0], P[q - 1][1], P[q][0], P[q][1]) < 0.12) return true; return false; };
      var skip = function (id) { var e = E[id]; return onP(NX[e.a], NY[e.a]) && onP(NX[e.b], NY[e.b]); };
      for (var q = 1; q < n; q++) cum.push(cum[q - 1] + Math.hypot(P[q][0] - P[q - 1][0], P[q][1] - P[q - 1][1]));
      var tot = cum[n - 1];
      var at = function (sv) { while (j < n - 1 && cum[j] < sv) j++; while (j > 1 && cum[j - 1] > sv) j--; var a = P[j - 1], b = P[j], l = (cum[j] - cum[j - 1]) || 1e-9, t = WM.clamp((sv - cum[j - 1]) / l, 0, 1); return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, tx: (b[0] - a[0]) / l, ty: (b[1] - a[1]) / l, yr: Math.max(a[2], b[2]) }; };
      sides.forEach(function (sg) {
        // a planned grid alternates long and short blocks: cross streets close together, the streets between them farther
        var p0 = at(0), f = mult(p0), d = spAt(p0.x, p0.y) * f, pos = d * (organicAt(p0.x, p0.y) ? 0.25 + 0.6 * R() : 0.5);
        while (pos < tot - 0.3 * d && streets.length < capS) { var pt = at(pos), og = organicAt(pt.x, pt.y); f = mult(pt); d = spAt(pt.x, pt.y) * f; sprout(pt, sg, d, gen, maxF, skip); pos += d * (og ? 0.7 + 0.7 * R() : 1); }
      });
    };
    order.forEach(function (ri) { if (map.roads[ri].cls !== 'track' || RL[ri].up.some(function (u) { return u < Infinity; })) queue.push({ pts: withYears(ri), gen: 0, sid: 'r' + ri }); });
    for (var qi = 0; qi < queue.length && streets.length < capS; qi++) (function (src) { along(src.pts, [-1, 1], src.gen + 1, function (p) { return straightAt(p.x, p.y) && src.gen % 2 === 1 ? 1.7 : 1; }); })(queue[qi]);
    // a way that stops short of the next one is carried on to meet it (or, failing that, joined to the nearest street it
    // faces, where the climb allows): a town's ways lead somewhere. Only those at the town's edge or under ground too
    // steep to cross stay true dead ends.
    var joinEnds = function () {
      var ends = [], made = 0; g.ADJ.forEach(function (L, n) { if (L.length === 1 && !NOTST.test(E[L[0]].cls)) ends.push(n); });
      ends.forEach(function (n) {
        if (g.ADJ[n].length !== 1) return; var x = NX[n], y = NY[n]; if (!urbP(x, y)) return;
        var d = spAt(x, y), e0 = E[g.ADJ[n][0]], own = {}, p = n, id = g.ADJ[n][0], back = 0;
        // the way it was heading, read back along its own course
        for (var s = 0; s < 16; s++) { own[id] = 1; var e = E[id], o = e.a === p ? e.b : e.a; back += Math.hypot(NX[o] - NX[p], NY[o] - NY[p]); p = o; if (back > 0.4 * d || g.ADJ[p].length !== 2) break; id = g.ADJ[p][0] === id ? g.ADJ[p][1] : g.ADJ[p][0]; }
        var dx = x - NX[p], dy = y - NY[p], dl = Math.hypot(dx, dy); if (dl < 1e-6) return; dx /= dl; dy /= dl;
        var skip = function (q) { return !!own[q]; }, lim = planned ? streetG * 1.6 : streetG, og = organicAt(x, y), steps = false;
        var m = march(x, y, dx, dy, d, lim, og, 1.4 * d, 0, skip);
        if ((!m || !m.end) && G.slopeAt(x + dx * 0.3 * d, y + dy * 0.3 * d) > lim) { m = march(x, y, dx, dy, d, stepsG, og, 1.4 * d, 0, skip); steps = true; }
        if (!m || !m.end) {
          // nothing ahead: the nearest street it faces, if the way across is short, dry and climbable
          var b = null; g.forEdges(x, y, 0.8 * d, function (q) { if (own[q] || NOTST.test(E[q].cls)) return; var pr = g.proj(q, x, y); if (pr.d > 0.8 * d || pr.d < 1e-3) return; var cs = ((pr.px - x) * dx + (pr.py - y) * dy) / pr.d; if (cs < 0.2) return; var sc = pr.d * (1.6 - cs); if (!b || sc < b.sc) { b = pr; b.sc = sc; } });
          if (!b || !urbP((x + b.px) / 2, (y + b.py) / 2) || Math.abs(G.elevAt(b.px, b.py) - G.elevAt(x, y)) / (b.d * cm) > stepsG) return;
          steps = Math.abs(G.elevAt(b.px, b.py) - G.elevAt(x, y)) / (b.d * cm) > lim; m = { pts: [[x, y], [b.px, b.py]], end: b };
        }
        m.pts[0][2] = e0.year; addStreet(m.pts, m.end, steps || e0.cls === 'lane' ? 'lane' : 'street', e0.gen, steps); made++;
      });
      return made;
    };
    joinEnds();

    /* 3 blocks: the faces of the graph; a block too big for its place is opened up from its own sides first */
    var keepFace = function (f) { if (!f.inner || Math.abs(f.area) * cm * cm < 120) return false; f.ip = interiorOf(f.pts); return urbP(f.ip[0], f.ip[1]); };
    var FX = g.faces();
    for (var round = 0; round < 4; round++) {
      var opened = 0;
      FX.F.forEach(function (f) {
        if (!keepFace(f)) return; var d = spAt(f.ip[0], f.ip[1]), A = Math.abs(f.area); if (A < 2.6 * d * d) return;
        // lanes in from the block's street sides (its edge, shore and banks open nothing), square to them
        var P = f.pts, sg = f.area > 0 ? 1 : -1, run = [];
        var flush = function () { if (run.length >= 2) { var before = streets.length; along(run, [sg], 9, function () { return 1.6; }, 6); opened += streets.length - before; } run = []; };
        for (var q = 0; q <= P.length; q++) { var v = P[q % P.length], e = E[v[2]]; if (q < P.length && !NOTST.test(e.cls)) { if (!run.length) run.push([v[0], v[1], e.year]); var w = P[(q + 1) % P.length]; run.push([w[0], w[1], e.year]); } else flush(); }
        flush();
      });
      if (!opened) break;
      joinEnds(); FX = g.faces();
    }
    Pl.streets = streets; Pl.graph = g;

    // every street and lane is ground to keep clear, as the roads are
    E.forEach(function (e) { if (e.cls === 'street' || e.cls === 'lane') addSeg(NX[e.a], NY[e.a], NX[e.b], NY[e.b], -200, RW[e.cls][tl] / 2 / cm, e.cls); });

    var laneH = RW.lane[tl] / 2 / cm, kerb = 1 / cm, setback = (tl >= 3 ? 3 : 1) / cm, blocks = [], blockOfFace = {};
    var insetOf = function (e) { return NOTST.test(e.cls) ? (e.cls === 'river' ? 1.5 / cm : 0) : e.cls === 'wall' ? wallT / 2 + Math.max(laneH * 2, 4 / cm) : RW[e.cls] ? RW[e.cls][tl] / 2 / cm + (e.ref >= 0 ? setback : kerb) : laneH + kerb; };
    var closedW = wallLines.filter(function (L) { return L.closed; });
    var innerAt = function (x, y) { return !!wl && (closedW.length ? closedW.some(function (L) { return inPoly(L, x, y); }) : !!(CORE && CORE.at(x, y))); };
    FX.F.forEach(function (f, fi) {
      if (!keepFace(f)) return;
      var P = f.pts, D = P.map(function (v) { return insetOf(E[v[2]]); }), Q = offsetPoly(P, D) || offsetPoly(P, D.map(function (d) { return d * 0.5; }));
      if (!Q) return;
      var s = { id: blocks.length, kind: 'urban', x: f.ip[0], y: f.ip[1], raw: P, poly: Q, face: fi, eroad: {} };
      s.cell = footNear(s.x, s.y);
      P.forEach(function (v) { var e = E[v[2]]; if (e.ref >= 0) s.eroad[v[2]] = e.ref; });
      // the drawn block: the inset held to the built ground, marching each vertex back toward the middle
      if (Q.every(function (v) { return urbP(v[0], v[1]); })) s.shape = Q;
      else {
        var dense = [];
        for (k = 0; k < Q.length; k++) { var a2 = Q[k], b2 = Q[(k + 1) % Q.length], n = Math.max(1, Math.ceil(Math.hypot(b2[0] - a2[0], b2[1] - a2[1]) / 0.35)); for (var t = 0; t < n; t++) dense.push([a2[0] + (b2[0] - a2[0]) * t / n, a2[1] + (b2[1] - a2[1]) * t / n, a2[2]]); }
        s.shape = dense.map(function (v) { var dx = v[0] - s.x, dy = v[1] - s.y, L = Math.hypot(dx, dy), st = Math.max(1, Math.ceil(L / 0.2)), last = 0; for (var j = 1; j <= st; j++) { var qx = s.x + dx * j / st, qy = s.y + dy * j / st; if (!urbP(qx, qy)) break; last = j / st; } return [s.x + dx * last, s.y + dy * last, v[2]]; });
      }
      s.areaM2 = Math.abs(areaOf(s.shape.length >= 3 ? s.shape : Q)) * cm * cm;
      s.inner = innerAt(s.x, s.y);
      blockOfFace[fi] = s.id; blocks.push(s);
    });
    blocks.forEach(function (s) {
      var f = FX.F[s.face], nb = {}; f.hs.forEach(function (h) { var o = blockOfFace[FX.faceOf[h ^ 1]]; nb[h >> 1] = o === undefined ? -1 : o; });
      s.nb = nb;
      s.edgeCls = function (lab) { return lab === CUT ? null : lab === IN_ST ? 'street' : lab === IN_LN ? 'lane' : E[lab] ? E[lab].cls : null; };
      s.eyear = function (lab) { var e = E[lab]; return e && RANK[e.cls] ? e.year : -Infinity; };
      s.nbOf = function (lab) { return nb[lab] >= 0 ? blocks[nb[lab]] : null; };
    });

    /* the fields: parcels round their farmsteads, a Voronoi among themselves, held to the field ground */
    var farmS = [];
    for (var gy = 0; gy < H; gy += spF) for (var gx = 0; gx < W; gx += spF) { var fx = gx + spF * (0.5 + (R() - 0.5) * 0.7), fy = gy + spF * (0.5 + (R() - 0.5) * 0.7), fc = cellOf(fx, fy); if (fldC(fc)) farmS.push([fx, fy, fc]); }
    farmS.forEach(function (p, q) {
      var Rr = 1.6 * spF, C = [[p[0] - Rr, p[1] - Rr, -1], [p[0] + Rr, p[1] - Rr, -1], [p[0] + Rr, p[1] + Rr, -1], [p[0] - Rr, p[1] + Rr, -1]];
      C = clip(C, 0, 0, 1, 0, 0, -1); C = clip(C, W, 0, -1, 0, 0, -1); C = clip(C, 0, 0, 0, 1, 0, -1); C = clip(C, 0, H, 0, -1, 0, -1);
      farmS.forEach(function (o, j) { if (j === q || !C.length) return; var dd = Math.hypot(o[0] - p[0], o[1] - p[1]); if (dd > 4 * Rr || dd < 1e-9) return; C = clip(C, (p[0] + o[0]) / 2, (p[1] + o[1]) / 2, (p[0] - o[0]) / dd, (p[1] - o[1]) / dd, 0, -1); });
      if (!C.length) return;
      var mask = function (x, y) { return fldC(cellOf(x, y)) && !G.wet(x, y); }, dense = [];
      for (k = 0; k < C.length; k++) { var a2 = C[k], b2 = C[(k + 1) % C.length], n = Math.max(1, Math.ceil(Math.hypot(b2[0] - a2[0], b2[1] - a2[1]) / 0.35)); for (var t = 0; t < n; t++) dense.push([a2[0] + (b2[0] - a2[0]) * t / n, a2[1] + (b2[1] - a2[1]) * t / n, -1]); }
      var S = dense.map(function (v) { var dx = v[0] - p[0], dy = v[1] - p[1], L = Math.hypot(dx, dy), st = Math.max(1, Math.ceil(L / 0.2)), last = 0; for (var j = 1; j <= st; j++) { if (!mask(p[0] + dx * j / st, p[1] + dy * j / st)) break; last = j / st; } return [p[0] + dx * last, p[1] + dy * last, -1]; });
      var s = { id: blocks.length, kind: 'farm', use: 'farm', x: p[0], y: p[1], cell: p[2], poly: C, shape: S, eroad: {}, nb: {}, edgeCls: function () { return 'field'; }, eyear: function () { return -Infinity; }, nbOf: function () { return null; } };
      s.areaM2 = Math.abs(areaOf(S)) * cm * cm; if (s.areaM2 > 400) blocks.push(s);
    });

    // the block under a point: the face it lies in (its street half included), else the nearest of the right kind
    var BB = 2, bbw = Math.ceil(W / BB) + 2, bbuck = {};
    blocks.forEach(function (s) { var P = s.kind === 'urban' ? s.raw : s.shape, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; P.forEach(function (p) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }); s.bb = [x0, y0, x1, y1]; for (var by = Math.floor(y0 / BB); by <= Math.floor(y1 / BB); by++) for (var bx = Math.floor(x0 / BB); bx <= Math.floor(x1 / BB); bx++) { var key = by * bbw + bx; (bbuck[key] || (bbuck[key] = [])).push(s.id); } });
    var blockAt = function (x, y, pred) {
      var L = bbuck[Math.floor(y / BB) * bbw + Math.floor(x / BB)] || [];
      for (var q = 0; q < L.length; q++) { var s = blocks[L[q]]; if (pred && !pred(s)) continue; if (inPoly(s.kind === 'urban' ? s.raw : s.shape, x, y)) return s; }
      var want = pred ? null : urbC(cellOf(x, y)) || TOWN.at(x, y) ? 'urban' : null, b = null, bd = 1e9;
      blocks.forEach(function (s) { if ((pred && !pred(s)) || (want && s.kind !== want)) return; var d = Math.hypot(s.x - x, s.y - y); if (d < bd) { bd = d; b = s; } });
      return bd < Math.max(sp, spF) * 2.5 ? b : null;
    };
    Pl.blockAt = blockAt;

    /* 4 use: each block from its district, then the special blocks */
    var dists = M.ent.districts || [], facs = M.ent.facilities || [], wealth = map.wealth;
    var urbanS = blocks.filter(function (s) { return s.kind === 'urban'; });
    urbanS.forEach(function (s) {
      var c = s.cell, d = dists[map.foot[c]], t = d ? d.type : 'Residential', w = wealth && c >= 0 ? wealth[c] : 0.5; s.district = c >= 0 ? map.foot[c] : -1; s.wealth = w;
      s.use = /Ruins/.test(t) ? 'ruin' : /Informal|Slum/.test(t) || w < 0.2 ? 'slum' : /Market|Commercial|Corporate/.test(t) ? 'merchant' : /Industrial/.test(t) ? 'industry' : /Utility/.test(t) ? 'utility'
        : /Port|Warehouse/.test(t) ? 'docks' : /Starport/.test(t) ? 'port' : /Military/.test(t) ? 'military' : /Religious/.test(t) ? 'temples' : /Administrative|Civic/.test(t) ? 'admin' : /Academic/.test(t) ? 'learning'
        : /Entertainment/.test(t) ? 'leisure' : /Protected/.test(t) ? 'restricted' : w > 0.78 ? 'patrician' : /Historic/.test(t) ? 'craft' : 'residential';
    });
    // the ground under each block: height, slope (its middle and its interior point), the way it falls, flood
    blocks.forEach(function (s) {
      var ce = cenOf(s.poly), g1 = G.gradAt(ce[0], ce[1]), g2 = G.gradAt(s.x, s.y);
      s.elev = G.elevAt(s.x, s.y); s.grad = [(g1[0] + g2[0]) / 2, (g1[1] + g2[1]) / 2]; s.slope = Math.hypot(s.grad[0], s.grad[1]);
      s.flood = s.cell >= 0 && map.hazard[s.cell] === 1 && !map.levee;
    });
    Pl.elev0 = urbanS.reduce(function (a, s) { return Math.min(a, s.elev); }, 1e9);
    var facAt = function (key) { return facs.filter(function (f2) { return f2.key === key && f2.cell !== undefined && f2.x !== undefined; })[0] || null; };
    var isU = function (s) { return s.kind === 'urban'; };
    // the market square: at the market, else the centre
    var mf = facAt('market'), mx0 = mf ? mf.x : (map.center % W) + 0.5, my0 = mf ? mf.y : ((map.center / W) | 0) + 0.5, mk = blockAt(mx0, my0, isU);
    // a square is a few hectares at most: where the streets left the market in a great block (steep or broken ground
    // they could not cut), the square is the neighbouring block nearest the market that is of a square's size
    if (mk && mk.areaM2 > 30000) { var mk2 = Object.keys(mk.nb).map(function (j) { return mk.nbOf(+j); }).filter(function (o) { return o && o.kind === 'urban' && o.areaM2 >= 1200 && o.areaM2 <= 30000; }).sort(function (a, b) { return Math.hypot(a.x - mx0, a.y - my0) - Math.hypot(b.x - mx0, b.y - my0) || a.id - b.id; })[0]; mk = mk2 || null; }
    if (mk) { mk.use = 'market'; mk.fac = mf ? mf.id : null; }
    // the temple close: at the temple, in a block with room for the church and its yard; never on the square itself
    // (then the largest block across a street from it)
    var tf = facAt('temple'), tk = tf ? blockAt(tf.x, tf.y, isU) : null;
    if (tk && (tk === mk || tk.areaM2 < 1500)) tk = [tk].concat(Object.keys(tk.nb).map(function (j) { return tk.nbOf(+j); })).filter(function (o) { return o && o.kind === 'urban' && o.use !== 'market'; }).sort(function (a, b) { return b.areaM2 - a.areaM2 || a.id - b.id; })[0] || null;
    if (tk && tl <= 3) { tk.use = 'temple'; tk.fac = tf.id; }
    // the citadel: where a walled low-technology town keeps its garrison or its lord, on high ground at the wall
    var ruler = facAt('barracks') || facAt('admin');
    if (wl && tl <= 2 && ruler && urbanS.length >= 30) {
      var cand2 = urbanS.filter(function (s) { return s.inner && s.use !== 'market' && s.use !== 'temple' && s.raw.some(function (v) { return E[v[2]].cls === 'wall'; }); });
      var mil = cand2.filter(function (s) { return s.use === 'military'; }), pool = mil.length ? mil : cand2;
      var cit = pool.filter(function (s) { return s.slope < maxG && s.areaM2 > 2500; }).sort(function (a, b) { return (b.elev - a.elev) || (b.areaM2 - a.areaM2) || a.id - b.id; })[0];
      if (cit && cit.areaM2 > 2500) { cit.use = 'citadel'; cit.fac = ruler.id; Pl.citadel = cit.id; }
    }
    // gardens and greens by the district's character
    urbanS.forEach(function (s) {
      if (/^(market|temple|citadel)$/.test(s.use)) return; var r = MP.planHash(s.id, 3), t = s.use;
      var p = (t === 'patrician' ? 0.16 : t === 'admin' || t === 'learning' ? 0.14 : t === 'temples' ? 0.12 : t === 'residential' ? (tl >= 3 ? 0.06 : 0.025) : 0) * (s.inner && tl <= 1 ? 0.3 : 1);
      if (r < p && s.areaM2 > 1500) s.use = 'park';
    });
    var GEN = /^(residential|craft|slum|patrician|merchant|gate)$/, tier = ST.cls(M).tier;
    // ground too steep to build on stays green: a wooded slope, a hanging garden, a common
    urbanS.forEach(function (s) { if (GEN.test(s.use) && s.slope > maxG * 0.92 && s.areaM2 > 600) { s.use = 'park'; s.why = 'the ground falls about 1 in ' + Math.max(1, Math.round(1 / s.slope)) + ', too steep to build on at this technology'; } });
    // the town hall (or capitol, or civic centre) and its square, where the administration sits
    var af = facAt('admin') || facAt('court');
    if (af && tl >= 1 && tier >= 2) {
      var cv = blockAt(af.x, af.y, function (s) { return isU(s) && !/^(market|temple|citadel)$/.test(s.use) && s.slope < maxG * 0.6; });
      if (cv && cv.areaM2 > 1800) { cv.use = 'civic'; cv.fac = af.id; Pl.civic = cv.id; }
    }
    // parks a city's people can walk to: past a few tens of thousands of people at TL2 and above, every street
    // within a short walk of green ground, taken first where the land is poor for building (floodplain, slope)
    if (tl >= 2 && wpop >= 15000) {
      var Racc = (tl >= 3 ? 450 : 600) / cm, parks = urbanS.filter(function (s) { return s.use === 'park'; }), capP = Math.ceil(urbanS.length * 0.12);
      urbanS.filter(function (s) { return GEN.test(s.use); }).forEach(function (s) {
        if (parks.length >= capP || parks.some(function (q) { return Math.hypot(q.x - s.x, q.y - s.y) < Racc; })) return;
        var best = null, bs = -1e9;
        urbanS.forEach(function (o) { if (!GEN.test(o.use) || o.areaM2 < 2500 || Math.hypot(o.x - s.x, o.y - s.y) > Racc * 0.6) return; var sc = o.slope * 8 + (o.flood ? 1.2 : 0) + Math.min(1, o.areaM2 / 20000) + MP.planHash(o.id, 9) * 0.3 - (o.use === 'patrician' ? 0.4 : 0); if (sc > bs) { bs = sc; best = o; } });
        if (best) { best.use = 'park'; best.why = best.flood ? 'floodplain left open as a park' : best.slope > 0.1 ? 'a slope too steep for streets, laid out as a park' : 'laid out so every street is a short walk from a park'; parks.push(best); }
      });
    }
    // enclaves: the high-security districts (garrisons, restricted zones, corporate and starport compounds) are walled
    // or fenced off from the town round them: one perimeter round the enclave's blocks, a few gates on its best streets
    urbanS.forEach(function (s) {
      var d = dists[s.district]; if (!d || s.use === 'citadel' || /^(park|market|temple|civic)$/.test(s.use)) return;
      if (d.security === 'High' && /Military|Protected|Corporate|Starport/.test(d.type) || (tl >= 3 && d.security === 'High' && /Administrative/.test(d.type)))
        s.enclave = { kind: tl >= 3 ? 'fence' : tl >= 1 ? 'wall' : 'palisade', who: d.controllerName || '', edges: [], gates: [] };
    });
    var eg = {};
    urbanS.forEach(function (s) {
      if (!s.enclave) return; var P = s.poly;
      for (k = 0; k < P.length; k++) { var o = s.nbOf(P[k][2]); if (o && o.enclave && o.district === s.district) continue; s.enclave.edges.push(k);
        var B = P[(k + 1) % P.length], l2 = Math.hypot(B[0] - P[k][0], B[1] - P[k][1]); (eg[s.district] || (eg[s.district] = [])).push({ s: s, k: k, sc: (RANK[s.edgeCls(P[k][2])] || 0) * 100 + l2, x: (P[k][0] + B[0]) / 2, y: (P[k][1] + B[1]) / 2, len: l2 }); }
    });
    Object.keys(eg).forEach(function (dk) {
      var Ee = eg[dk], per = Ee.reduce(function (a, e) { return a + e.len; }, 0) * cm, nG = WM.clamp(Math.round(per / 900), 1, 4), got = [];
      Ee.sort(function (a, b) { return b.sc - a.sc || a.s.id - b.s.id || a.k - b.k; }).forEach(function (e) { if (got.length >= nG || e.len * cm < 8 || got.some(function (q) { return Math.hypot(q.x - e.x, q.y - e.y) * cm < 250; })) return; got.push(e); e.s.enclave.gates.push(e.k); });
    });
    // land value: highest at the market (or the centre) and on the busiest streets, falling away with distance
    var lvx = mk ? mk.x : (map.center % W) + 0.5, lvy = mk ? mk.y : ((map.center / W) | 0) + 0.5, Rc = Math.max(3, Math.sqrt(nU) / 2.2);
    Pl.lvAt = function (x, y) { var v = Math.exp(-Math.hypot(x - lvx, y - lvy) / Rc), on = 0; near(x, y, 1.2, function (sg, d2) { if (sg.cls === 'main' || sg.cls === 'arterial') on = Math.max(on, (sg.cls === 'main' ? 0.18 : 0.12) * (1 - d2 / 1.2)); }); return Math.min(1, v + on); };

    /* the wall's towers and gates: gates where the roads pass through, water gates on the rivers */
    if (wallLines.length && urbanS.some(function (s) { return s.inner; })) {
      var lines = wallLines, lenM = 0, towers = [], gates = [], gap = WSPEC.gap / cm;
      lines.forEach(function (L) { var n = L.length, segN = L.closed ? n : n - 1; for (k = 0; k < segN; k++) lenM += Math.hypot(L[(k + 1) % n][0] - L[k][0], L[(k + 1) % n][1] - L[k][1]) * cm; });
      var gmin = Math.max(40 / cm, 0.6 * sp);
      // a road that runs along the wall crosses it again and again: one gate for each real passage, where the road
      // goes from inside to outside, taken at the crossing nearest square to the wall
      var insideAt = function (x, y) { return innerAt(x, y); };
      var passages = function (pts, cb) {
        var cum = [0]; for (var q = 1; q < pts.length; q++) cum.push(cum[q - 1] + Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]));
        var hits = [];
        lines.forEach(function (L) { var n = L.length, segN = L.closed ? n : n - 1;
          for (var j = 0; j < segN; j++) { var A = L[j], B = L[(j + 1) % n];
            for (var q2 = 1; q2 < pts.length; q2++) { var t = segX(pts[q2 - 1][0], pts[q2 - 1][1], pts[q2][0], pts[q2][1], A[0], A[1], B[0], B[1]); if (t < 0) continue;
              var rx = pts[q2][0] - pts[q2 - 1][0], ry = pts[q2][1] - pts[q2 - 1][1], wx = B[0] - A[0], wy = B[1] - A[1], sn = Math.abs(rx * wy - ry * wx) / ((Math.hypot(rx, ry) * Math.hypot(wx, wy)) || 1);
              hits.push({ s: cum[q2 - 1] + Math.hypot(rx, ry) * t, x: pts[q2 - 1][0] + rx * t, y: pts[q2 - 1][1] + ry * t, sn: sn, ang: Math.atan2(wy, wx) }); } } });
        hits.sort(function (a, b) { return a.s - b.s; });
        var runs = []; hits.forEach(function (hh) { var last = runs[runs.length - 1]; if (last && hh.s - last[last.length - 1].s < 3 * sp) last.push(hh); else runs.push([hh]); });
        var at = function (sv) { for (var q3 = 1; q3 < cum.length; q3++) if (cum[q3] >= sv) { var f = (sv - cum[q3 - 1]) / ((cum[q3] - cum[q3 - 1]) || 1); return [pts[q3 - 1][0] + (pts[q3][0] - pts[q3 - 1][0]) * f, pts[q3 - 1][1] + (pts[q3][1] - pts[q3 - 1][1]) * f]; } return pts[pts.length - 1]; };
        runs.forEach(function (run) {
          var pa = at(Math.max(0, run[0].s - 0.8 * sp)), pb = at(Math.min(cum[cum.length - 1], run[run.length - 1].s + 0.8 * sp));
          if (run.length % 2 === 0 && insideAt(pa[0], pa[1]) === insideAt(pb[0], pb[1])) return;
          cb(run.slice().sort(function (a, b) { return b.sn - a.sn; })[0]);
        });
      };
      // the main roads and arterials have their gates, busiest first; a side street gets one only far from any other,
      // and a wall has the few gates it can man (the rest of its streets end at the wall)
      var gateCap = WM.clamp(Math.round(lenM / 700) + 2, 3, 12), sideGap = Math.max(gmin, 260 / cm);
      order.forEach(function (ri) {
        var r = map.roads[ri], pts = rpts[ri]; if (!/^(main|arterial|street|grid)$/.test(r.cls)) return;
        var major = RANK[r.cls] >= 3;
        passages(pts, function (g0) {
          if (gates.some(function (q) { return Math.hypot(q.x - g0.x, q.y - g0.y) < (major ? gmin : sideGap); })) return;
          if (!major && gates.filter(function (q) { return q.kind === 'gate'; }).length >= gateCap) return;
          gates.push({ x: g0.x, y: g0.y, ang: g0.ang, road: ri, name: r.name || '', kind: 'gate' });
        });
      });
      (map.rivers || []).forEach(function (rv) { if (!rv.pts || rv.pts.length < 2) return; passages(rv.pts, function (g0) { if (gates.some(function (q) { return Math.hypot(q.x - g0.x, q.y - g0.y) < gmin; })) return; gates.push({ x: g0.x, y: g0.y, ang: g0.ang, road: -1, name: 'Water gate', river: rv.name || '', kind: 'water' }); }); });
      // name the gates from their roads (or where they face)
      var cx0 = (map.center % W) + 0.5, cy0 = ((map.center / W) | 0) + 0.5, DIRN = ['East', 'South-east', 'South', 'South-west', 'West', 'North-west', 'North', 'North-east'];
      var GENERIC = /^(the\s+)?(gate|market|main|high|great|old|new|town|city)?$/i, seenN = {};
      gates.forEach(function (q) { var dir = DIRN[((Math.round(Math.atan2(q.y - cy0, q.x - cx0) / (Math.PI / 4)) % 8) + 8) % 8]; q.facing = dir.toLowerCase();
        if (q.kind !== 'water') { var base = q.name ? q.name.replace(/\s+(Road|Street|Way|Lane|Avenue|Row|Highway|Boulevard|Track|Yard|Alley|Walk|Passage|Causeway|Close|Court|Hill|Rise|Steps|Wynd|Drive|Loop)$/i, '') : ''; var nm = base && base.length < 22 && !GENERIC.test(base.replace(/\s+Gate$/i, '')) ? base : dir; q.name = tl >= 3 ? nm.replace(/\s+Gate$/i, '') + ' Checkpoint' : /\bGate$/i.test(nm) ? nm : nm + ' Gate'; }
        if (seenN[q.name]) q.name += ' (' + q.facing + ')'; seenN[q.name] = 1; });
      // towers at the corners and at intervals, kept clear of the gates
      var gateR = Math.max(10 / cm, 0.18 * sp);
      lines.forEach(function (L) { var n = L.length, segN = L.closed ? n : n - 1;
        for (k = 0; k < n; k++) { var p = L[k], pv = L[(k - 1 + n) % n], nx2 = L[(k + 1) % n], turn = Math.abs(((Math.atan2(nx2[1] - p[1], nx2[0] - p[0]) - Math.atan2(p[1] - pv[1], p[0] - pv[0])) + 3 * Math.PI) % (2 * Math.PI) - Math.PI), corner = (!L.closed && (k === 0 || k === n - 1)) || turn > WSPEC.corner; if (corner) towers.push([p[0], p[1]]); }
        for (k = 0; k < segN; k++) { var A = L[k], B = L[(k + 1) % n], len = Math.hypot(B[0] - A[0], B[1] - A[1]), m = Math.floor(len / gap); for (var q = 1; q <= m; q++) towers.push([A[0] + (B[0] - A[0]) * q / (m + 1), A[1] + (B[1] - A[1]) * q / (m + 1)]); } });
      towers = towers.filter(function (t) { return !gates.some(function (q) { return Math.hypot(q.x - t[0], q.y - t[1]) < gateR * 2.2; }); });
      Pl.wall = { lines: lines, towers: towers, gates: gates, lenM: Math.round(lenM), thickM: WSPEC.t, kind: wl.kind, build: WSPEC.name, built: wl.built, demolished: wl.demolished, fence: tl >= 3, palisade: WSPEC.key === 'palisade', gateR: gateR };
      // nothing is built on the wall
      lines.forEach(function (L) { var n = L.length, segN = L.closed ? n : n - 1; for (k = 0; k < segN; k++) addSeg(L[k][0], L[k][1], L[(k + 1) % n][0], L[(k + 1) % n][1], -100, wallT / 2 + 1.5 / cm, 'wall'); });
      // gate blocks: just outside a gate the town grows inns, stables and carters' yards
      gates.forEach(function (q) { if (q.kind !== 'gate') return; urbanS.forEach(function (s) { if (!s.inner && /residential|craft|slum|merchant/.test(s.use) && Math.hypot(s.x - q.x, s.y - q.y) < sp * 1.3) s.use = 'gate'; }); });
    }

    Pl.blocks = blocks;
    Pl.census = {}; blocks.forEach(function (s) { if (s.use) Pl.census[s.use] = (Pl.census[s.use] || 0) + 1; });
    Pl.urbanM2 = urbanS.reduce(function (a, s) { return a + (s.areaM2 || 0); }, 0);
    return Pl;
  }
  MP.planHash = function (i, k) { var x = Math.sin(i * 12.9898 + (k || 0) * 78.233) * 43758.5453; return x - Math.floor(x); };

  /* ---------------------------------------------------------------- buildings of one block */
  MP.planBuildings = function (M, map, k) {
    var Pl = MP.planOf(M, map); if (!Pl) return null; return MP.planBuildingsOf(M, map, MP.planBlock(Pl, k));
  };
  // the buildings of a block or of a part of one (a great block's own buildings are its parts': see makeBuildings)
  MP.planBuildingsOf = function (M, map, s) {
    var Pl = MP.planOf(M, map); if (!Pl || !s || !s.use) return null;
    if (!s.bld) { try { s.bld = makeBuildings(M, map, Pl, s); } catch (e) { if (typeof console !== 'undefined') console.error('plan buildings', e); s.bld = []; } }
    return s.bld;
  };
  // a block, or a part of a great block, by its id ("12", or "12.3" for part 3 of block 12)
  MP.planBlock = function (Pl, id) {
    var a = String(id).split('.'), s = Pl && Pl.blocks[+a[0]]; if (!s) return null;
    if (a.length < 2) return s;
    if (!s.parts && s.use && !s.bld) MP.planBuildingsOf(Pl.M0, Pl.map0, s); // the parts are made with the block's layout
    return s.parts ? s.parts[+a[1]] || null : null;
  };
  // the street a building fronts and its number: odd on one side, even on the other, counted along the road
  function arcOf(Pl, map, ri) {
    Pl._arc = Pl._arc || {}; if (Pl._arc[ri]) return Pl._arc[ri];
    var pts = map.roads[ri].pts, cum = [0]; for (var q = 1; q < pts.length; q++) cum.push(cum[q - 1] + Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]));
    return (Pl._arc[ri] = { pts: pts, cum: cum });
  }
  function numberOn(Pl, map, ri, x, y) {
    var A = arcOf(Pl, map, ri), pts = A.pts, best = 1e9, at = 0, side = 0;
    for (var q = 1; q < pts.length; q++) { var a = pts[q - 1], b = pts[q], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1e-9, t = WM.clamp(((x - a[0]) * dx + (y - a[1]) * dy) / l2, 0, 1), px = a[0] + dx * t, py = a[1] + dy * t, d = Math.hypot(px - x, py - y);
      if (d < best) { best = d; at = A.cum[q - 1] + Math.sqrt(l2) * t; side = (dx * (y - a[1]) - dy * (x - a[0])) >= 0 ? 0 : 1; } }
    return 1 + 2 * Math.round(at * Pl.cm / 14) + side;
  }

  function makeBuildings(M, map, Pl, s) {
    var W = map.W, cm = Pl.cm, cm2 = cm * cm, tl = Pl.tl, R = WM.RNG(map.seed + '|plan|b' + s.id), out = [], poly = s.poly;
    if (!poly || poly.length < 3) return out;
    var cellOf = function (x, y) { var cx = Math.floor(x), cy = Math.floor(y); return cx < 0 || cy < 0 || cx >= W || cy >= map.H ? -1 : cy * W + cx; };
    var farm = s.use === 'farm', mask = farm ? function (c) { return c >= 0 && (map.field[c] || map.foot[c] >= 0) && !map.water[c]; } : function (c) { return c >= 0 && map.foot[c] >= 0 && !map.water[c]; };
    var G = Pl.G, maskP = function (x, y) { return mask(cellOf(x, y)) && !G.wet(x, y); }, wpop = ST.get(M, 'population') || 0;
    var nearOpen = function (x, y) { for (var k = 0; k < 8; k++) { var a = k * Math.PI / 4; if (G.wet(x + Math.cos(a) * 1.1, y + Math.sin(a) * 1.1)) return true; } return false; };
    var ok = function (B, m) { for (var q = 0; q < B.length; q++) { if (!maskP(B[q][0], B[q][1]) || !Pl.clear(B[q][0], B[q][1], m)) return false; } var ce = cenOf(B); if (!maskP(ce[0], ce[1]) || !Pl.clear(ce[0], ce[1], m) || !(inPoly(s.poly, ce[0], ce[1]) || (s.shape && inPoly(s.shape, ce[0], ce[1])))) return false; for (q = 0; q < B.length; q++) { var a = B[q], b = B[(q + 1) % B.length]; if (Pl.crosses(a[0], a[1], b[0], b[1])) return false; } return true; };
    var dists = M.ent.districts || [], d = dists[s.district], dt = d ? d.type : 'Residential';
    // the people of this block: sampled from the simulated density under it
    var bb = poly.reduce(function (a, p) { return [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[2], p[0]), Math.max(a[3], p[1])]; }, [1e9, 1e9, -1e9, -1e9]);
    var stp = WM.clamp(Math.sqrt(Math.abs(areaOf(poly))) / 8, 0.08, 0.5), pop = 0, land = 0, wsum = 0, ns = 0;
    for (var yy = bb[1] + stp / 2; yy < bb[3]; yy += stp) for (var xx = bb[0] + stp / 2; xx < bb[2]; xx += stp) { if (!inPoly(poly, xx, yy)) continue; var c0 = cellOf(xx, yy); if (!mask(c0)) continue; land += stp * stp; if (map.foot[c0] >= 0) { pop += map.dens[c0] * stp * stp; wsum += map.wealth ? map.wealth[c0] : 0.5; ns++; } }
    var landM2 = land * cm2, wlth = ns ? wsum / ns : s.wealth || 0.5, den = landM2 > 0 ? pop / (landM2 / 1e6) : 0;
    // an open block (a square, a park) houses no one: the plan has given that ground to the town
    if (/^(park|market|civic)$/.test(s.use)) { s.openPop = Math.round(pop); pop = 0; }
    s.pop = Math.round(pop); s.landM2 = Math.round(landM2);
    var maxF = tl >= 4 ? 60 : tl >= 3 ? 14 : tl >= 2 ? 5 : 3, floors0 = WM.clamp(Math.round(Math.log10(1 + den) * 1.15 - 2.2 + (tl >= 3 ? 1 : 0)), 1, maxF);
    var m2pp = M2PP[tl] * (0.55 + 0.9 * wlth) * (s.use === 'slum' ? 0.6 : 1);
    var DUSE = MP.DUSE || {}, uses = (DUSE[dt] || ['house']).slice();
    if (s.use === 'gate') uses = ['inn', 'house', 'stable', 'shop', 'workshop', 'house'];
    if (s.use === 'citadel') uses = ['barracks', 'store', 'stable', 'chapel', 'barracks'];
    if (s.use === 'temple') uses = ['cloister', 'house', 'garden', 'chapel'];
    if (s.use === 'patrician') uses = ['house'];
    if (s.use === 'slum' && !/Informal|Slum/.test(dt)) uses = ['tenement', 'shack', 'house'];
    var resShare = uses.filter(function (u) { return RES.test(u); }).length / uses.length;
    var area0 = Math.abs(areaOf(poly)) * cm2, big = /warehouse|factory|hangar|utility|yard|barracks|compound|lab|college|civic|office/.test(uses[0]);
    var minLot = big ? 650 : den > 20000 ? 70 : den > 8000 ? 105 : den > 2500 ? 160 : den > 600 ? 260 : 480;
    if (!big && (wlth > 0.8 || s.use === 'patrician')) minLot *= 2.2; if (s.use === 'patrician') minLot = Math.max(minLot, 300); if (s.use === 'slum') minLot *= 0.55; if (tl >= 3) minLot *= 1.6; if (tl >= 4) minLot *= 1.6; if (s.use === 'citadel' || s.use === 'temple') minLot = Math.max(minLot, 220);
    // where houses are few and low, a lot is a household's plot: the land each household has here, up to a smallholding
    var hh = [5.5, 5, 4.2, 3, 2.6][tl];
    if (resShare > 0 && pop > 0 && floors0 <= 2) minLot = Math.max(minLot, Math.min(landM2 * resShare / (pop / hh) * 0.85, 2500));
    // a block bigger than the street spacing here allows (a great city's, whose town-wide streets are only as fine as
    // its map, or one on ground the street growth could not climb) is laid out with its own streets first: cut in two
    // across its length, again and again, until each piece is a block of the true size, the street between the
    // pieces at its true width. On a hillside the long streets follow the contours and the short ones climb, stepped
    // where a cart could not. The pieces are then cut into lots as any block is.
    var subs = [poly], inner = [];
    if (!/^(civic|market|park|temple|citadel)$/.test(s.use) && Pl.spM) {
      var f0B = ST.get(M, 'founded') || 0, RI = WM.RNG(map.seed + '|plan|i' + s.id), yIn =map.foot[s.cell] >= 0 ? map.built[s.cell] || f0B : f0B, orgB = Pl.organic || (!Pl.planned && tl <= 2);
      subs = [];
      // a great block (some square kilometres between a great city's main roads, or a big one anywhere) is first cut into parts of several
      // blocks or so; each part is laid out (its streets, lots and buildings) when it is first drawn or asked for, so
      // street level costs the same in a city of a hundred million as in a village
      var ic = interiorOf(poly), dC = Pl.spM(ic[0], ic[1]) / cm, huge = !s.parent && Math.abs(areaOf(poly)) > 16 * dC * dC, stopA = huge ? 8 : 2.4;
      var split = function (Q, depth) {
        var a = Math.abs(areaOf(Q)), ce = interiorOf(Q), d = Pl.spM(ce[0], ce[1]) / cm, n = Q.length;
        if (a <= stopA * d * d || depth > 18 || n < 3) { subs.push(Q); return; }
        var k = longest(Q), A = Q[k], B = Q[(k + 1) % n], ang = Math.atan2(B[1] - A[1], B[0] - A[0]) + (RI() - 0.5) * (orgB ? 0.5 : 0.06), nx = Math.cos(ang), ny = Math.sin(ang);
        var ext = function (ux, uy) { var lo = 1e9, hi = -1e9; Q.forEach(function (p) { var v = (p[0] - ce[0]) * ux + (p[1] - ce[1]) * uy; lo = Math.min(lo, v); hi = Math.max(hi, v); }); return [lo, hi]; };
        var gq = G.gradAt(ce[0], ce[1]), gl = Math.hypot(gq[0], gq[1]), steep = false;
        if (gl > 0.06) { // on a slope: across the slope while the piece runs far up it, otherwise down it
          var gx = gq[0] / gl, gy = gq[1] / gl, eg = ext(gx, gy);
          if (eg[1] - eg[0] > 1.6 * d) { nx = gx; ny = gy; } else { nx = -gy; ny = gx; steep = true; }
        }
        var e = ext(nx, ny), t = e[0] + (e[1] - e[0]) * (0.5 + (RI() - 0.5) * (orgB ? 0.3 : 0.1)), px = ce[0] + nx * t, py = ce[1] + ny * t;
        var cls = !orgB || a > 8 * d * d ? 'street' : 'lane', w = RW[cls][tl] / cm, lab = cls === 'street' ? IN_ST : IN_LN;
        var L1 = clip(Q, px, py, nx, ny, w / 2, lab), L2 = clip(Q, px, py, -nx, -ny, w / 2, lab);
        if (L1.length < 3 || L2.length < 3 || Math.abs(areaOf(L1)) < 0.35 * d * d || Math.abs(areaOf(L2)) < 0.35 * d * d) { subs.push(Q); return; }
        // the street's course across the piece: the run of the cut line inside it that holds the cut point
        var tx = -ny, ty = nx, ts = [];
        for (var q = 0; q < n; q++) { var P0 = Q[q], P1 = Q[(q + 1) % n], s0 = (P0[0] - px) * nx + (P0[1] - py) * ny, s1 = (P1[0] - px) * nx + (P1[1] - py) * ny; if ((s0 < 0) === (s1 < 0) || s0 === s1) continue; var f = s0 / (s0 - s1); ts.push((P0[0] + (P1[0] - P0[0]) * f - px) * tx + (P0[1] + (P1[1] - P0[1]) * f - py) * ty); }
        ts.sort(function (u, v) { return u - v; });
        var iv = null; for (q = 0; q + 1 < ts.length; q += 2) { var jv = [ts[q], ts[q + 1]]; if (jv[0] <= 0 && jv[1] >= 0) { iv = jv; break; } if (!iv || jv[1] - jv[0] > iv[1] - iv[0]) iv = jv; }
        if (iv) inner.push({ pts: [[px + tx * iv[0], py + ty * iv[0]], [px + tx * iv[1], py + ty * iv[1]]], cl: cls, ex: yIn, steps: steep && gl > Pl.streetGrade * 1.6 });
        split(L1, depth + 1); split(L2, depth + 1);
      };
      split(poly, 0);
      if (inner.length) s.inSt = inner;
      if (huge && subs.length > 1) {
        // the parts: each a block in its own right (it inherits the block's use, district and street sides), with its
        // own id ("block.part"), its own seed and its own share of the people under it
        s.parts = subs.map(function (Q, k) {
          var p = Object.create(s), ip = interiorOf(Q), c = cellOf(ip[0], ip[1]);
          p.id = s.id + '.' + k; p.parent = s; p.poly = Q; p.shape = Q; p.x = ip[0]; p.y = ip[1]; p.cell = c >= 0 && map.foot[c] >= 0 ? c : s.cell; p.areaM2 = Math.abs(areaOf(Q)) * cm2;
          p.bld = null; p.inSt = null; p.parts = null; p._bb = null; p.cover = undefined; p.pop = undefined; p.landM2 = undefined; p.trees = null; p.monument = null; p.quay = null; p.piers = null; p.strips = null; p.curtain = null;
          return p;
        });
        return out;
      }
    }
    var subMax = subs.reduce(function (m, Q) { return Math.max(m, Math.abs(areaOf(Q)) * cm2); }, 0);
    minLot = Math.max(minLot, subMax / 420); // at most a few hundred lots to a block
    // storeys: what the density calls for, more where the land is too tight for the floor area its people need
    var fl = floors0;
    if (resShare > 0 && pop > 0 && landM2 > 0 && pop * m2pp / (landM2 * fl * 0.8 * resShare) > 0.85) fl = Math.min(maxF, Math.ceil(pop * m2pp / (landM2 * 0.85 * 0.8 * resShare)));
    var chaos = tl >= 3 ? 0.04 : Pl.planned ? 0.12 : 0.34, sizeChaos = tl >= 3 ? 0.25 : 0.6, alleyW = RW.lane[tl] * 0.6 / cm, alleyAt = minLot * (tl >= 3 ? 10 : 18);
    var lots = [], wslope = s.slope || 0, maxG = Pl.maxGrade || 0.3, f0 = ST.get(M, 'founded') || 0, cur = ST.get(M, 'currentYear') || f0;
    var cut = function (Q, depth) {
      var a = Math.abs(areaOf(Q)) * cm2, lim = minLot * Math.pow(2, 4 * sizeChaos * (R() - 0.5));
      if (a < lim || depth > 16) { lots.push(Q); return; }
      var k = longest(Q), A = Q[k], B = Q[(k + 1) % Q.length], t = 0.5 + (R() - 0.5) * 0.4 * (chaos > 0.1 ? 1 : 0.3), px = A[0] + (B[0] - A[0]) * t, py = A[1] + (B[1] - A[1]) * t;
      var ang = Math.atan2(B[1] - A[1], B[0] - A[0]) + (R() - 0.5) * chaos, nx = Math.cos(ang), ny = Math.sin(ang), g = a > alleyAt ? alleyW / 2 : 0;
      // on a hillside the big pieces are cut along the contours first: terraces, each a step down the slope
      if (wslope > 0.07 && a > minLot * 5 && R() < WM.clamp((wslope - 0.05) / 0.12, 0, 0.85)) { var cq = cenOf(Q), gq = G.gradAt(cq[0], cq[1]), gl = Math.hypot(gq[0], gq[1]); if (gl > 1e-4) { nx = gq[0] / gl; ny = gq[1] / gl; px = cq[0]; py = cq[1]; } }
      var L1 = clip(Q, px, py, nx, ny, g, CUT), L2 = clip(Q, px, py, -nx, -ny, g, CUT);
      if (!L1.length || !L2.length || Math.abs(areaOf(L1)) * cm2 < lim * 0.2 || Math.abs(areaOf(L2)) * cm2 < lim * 0.2) { lots.push(Q); return; }
      cut(L1, depth + 1); cut(L2, depth + 1);
    };
    var add = function (B, use, floors, front, extra) {
      var ce = cenOf(B);
      // whatever the lot, nothing is built where the ground itself is too steep for the technology (a river's bank, a
      // quay's edge on a hillside): the plot stays open ground
      if (floors > 0 && Pl.G.slopeAt(ce[0], ce[1]) > maxG + 0.02) { use = tl <= 2 ? 'garden' : 'scrub'; floors = 0; }
      var c = cellOf(ce[0], ce[1]), fp = Math.abs(areaOf(B)) * cm2, b = { pts: B.map(function (p) { return [p[0], p[1]]; }), x: ce[0], y: ce[1], cell: c, use: use, floors: floors, fp: Math.round(fp), front: front ? Math.round(front.len * cm) : 0, fcls: front ? front.cls : null, built: map.foot[c] >= 0 ? map.built[c] : 0, empty: map.foot[c] >= 0 && !!map.cond[c], block: s.id };
      if (front && front.road >= 0 && map.roads[front.road] && map.roads[front.road].name) { b.street = map.roads[front.road].name; b.no = numberOn(Pl, map, front.road, front.x, front.y); }
      else {
        var so = map.streetOf && c >= 0 ? map.streetOf[c] : -1;
        // beyond the streets' reach (farmsteads, the far side of a big block): the nearest named road, however far
        if (!(so >= 0 && map.roads[so] && map.roads[so].name)) { so = -1; for (var rr = 1.5; rr <= 40 && so < 0; rr *= 2.5) { var bd = 1e9; Pl.near(ce[0], ce[1], rr, function (sg, dd) { if (sg.ref >= 0 && map.roads[sg.ref].name && dd < bd && dd <= rr) { bd = dd; so = sg.ref; } }); } }
        if (so >= 0) { b.street = map.roads[so].name; b.no = numberOn(Pl, map, so, ce[0], ce[1]); b.lane = true; }
      }
      if (b.use === 'temple' && b.fp < 350 && !(extra && extra.fac)) b.use = 'chapel'; // (a facility's own temple stays the temple, however small its close)
      if (extra) Object.keys(extra).forEach(function (k) { b[k] = extra[k]; });
      out.push(b); return b;
    };
    // the street face of a lot: its longest edge that is not a cut
    var frontOf = function (Q) { var b = null; for (var k = 0; k < Q.length; k++) { if (Q[k][2] === CUT) continue; var A = Q[k], B = Q[(k + 1) % Q.length], l = Math.hypot(B[0] - A[0], B[1] - A[1]), cls = s.edgeCls(Q[k][2]); if (!b || (RANK[cls] || 0) > (RANK[b.cls] || 0) || ((RANK[cls] || 0) === (RANK[b.cls] || 0) && l > b.len)) b = { k: k, len: l, cls: cls, road: Q[k][2] >= 0 && s.eroad[Q[k][2]] !== undefined ? s.eroad[Q[k][2]] : -1, ey: s.eyear(Q[k][2]), x: (A[0] + B[0]) / 2, y: (A[1] + B[1]) / 2, ux: (B[0] - A[0]) / (l || 1), uy: (B[1] - A[1]) / (l || 1) }; } return b; };
    // a building on its lot: the front part, deep enough to cover the share it should
    var onLot = function (Q, fr, cov) {
      if (cov >= 0.94 || !fr) return Q;
      var sg = areaOf(Q) >= 0 ? 1 : -1, nx = -fr.uy * sg, ny = fr.ux * sg, A = Q[fr.k], tot = Math.abs(areaOf(Q)), lo = 0, hi = 0;
      Q.forEach(function (p) { hi = Math.max(hi, (p[0] - A[0]) * nx + (p[1] - A[1]) * ny); });
      for (var it = 0; it < 12; it++) { var mid = (lo + hi) / 2, part = clip(Q, A[0] + nx * mid, A[1] + ny * mid, -nx, -ny, 0, CUT); if (part.length && Math.abs(areaOf(part)) < cov * tot) lo = mid; else hi = mid; }
      var B = clip(Q, A[0] + nx * hi, A[1] + ny * hi, -nx, -ny, 0, CUT); return B.length ? B : Q;
    };
    var shrink = function (Q, k) { var ce = cenOf(Q); return Q.map(function (p) { return [ce[0] + (p[0] - ce[0]) * k, ce[1] + (p[1] - ce[1]) * k, p[2]]; }); };
    var houseType = function (use, r) {
      if (use !== 'house') return use;
      return wlth < 0.2 && tl <= 2 ? 'shack' : wlth < 0.36 && den > 7000 ? 'tenement' : wlth > 0.82 ? 'mansion' : tl >= 3 && den > 15000 ? (tl >= 4 && den > 45000 ? 'tower' : 'apartment') : den > 6000 ? 'terrace' : den < 1500 ? 'cottage' : 'house';
    };
    var floorsFor = function (use, r) { return /garden|yard|scrub|stall/.test(use) ? 0 : use === 'mansion' ? Math.min(3, maxF) : use === 'shack' ? 1 : use === 'tower' ? Math.round(fl * (1.5 + r)) : /temple|keep/.test(use) ? Math.min(maxF + 1, tl >= 3 ? 4 : 3) : /outbuilding|stable|barn|chapel|pavilion|workshop|shack|stall/.test(use) ? Math.min(2, WM.clamp(Math.round(fl * (0.5 + 0.5 * r)), 1, maxF)) : WM.clamp(Math.round(fl * (0.75 + 0.5 * r)), 1, maxF); };
    var ext = poly; // where the special buildings go
    var fit = function (B, m) { for (var q = 0; B && q < 6; q++) { if (ok(B, m)) return B; B = shrink(B, 0.85); } return null; }; // a great building, made smaller until it stands clear
    var orient = function (Q) { var k = longest(Q), A = Q[k], B = Q[(k + 1) % Q.length], l = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1; return [(B[0] - A[0]) / l, (B[1] - A[1]) / l]; };
    var keepOut = [], fillCap = 1;
    var free2 = function (Q) { return !keepOut.some(function (K) { var ce = cenOf(Q); return inPoly(K, ce[0], ce[1]) || Q.some(function (p) { return inPoly(K, p[0], p[1]); }) || K.some(function (p) { return inPoly(Q, p[0], p[1]); }); }); };
    var big2 = function (K, m) { var ce = cenOf(K); return K.map(function (p) { var dx = p[0] - ce[0], dy = p[1] - ce[1], l = Math.hypot(dx, dy) || 1; return [p[0] + dx / l * m, p[1] + dy / l * m]; }); };

    if (farm) {
      // strips: furlongs or fields, cut across the longest edge, worked from a farmstead by the nearest road
      var S = s.shape && s.shape.length >= 3 ? s.shape : poly, u = orient(poly), nx0 = -u[1], ny0 = u[0], lo = 1e9, hi = -1e9, ce0 = cenOf(poly);
      poly.forEach(function (p) { var v = (p[0] - ce0[0]) * nx0 + (p[1] - ce0[1]) * ny0; lo = Math.min(lo, v); hi = Math.max(hi, v); });
      var sw = (tl <= 1 ? 22 : tl === 2 ? 45 : 90) / cm, strips = [];
      for (var t0 = lo; t0 < hi; t0 += sw) { var st = clip(clip(S, ce0[0] + nx0 * t0, ce0[1] + ny0 * t0, nx0, ny0, 0, CUT), ce0[0] + nx0 * (t0 + sw), ce0[1] + ny0 * (t0 + sw), -nx0, -ny0, 0, CUT); if (st.length) strips.push({ pts: st.map(function (p) { return [p[0], p[1]]; }), crop: Math.floor(R() * 4) }); }
      s.strips = strips; s.furrow = [u[0], u[1]];
      var by0 = null, bd0 = 1e9; poly.forEach(function (p) { Pl.near(p[0], p[1], 2, function (sg, dd) { if (sg.cls !== 'river' && dd < bd0) { bd0 = dd; by0 = p; } }); });
      var at = by0 ? [by0[0] + (ce0[0] - by0[0]) * 0.25, by0[1] + (ce0[1] - by0[1]) * 0.25] : ce0;
      var hw = (tl >= 3 ? 9 : 6) / cm, hl = (tl >= 3 ? 14 : 9) / cm, fh = rectIn(poly, at[0], at[1], u[0], u[1], hl, hw);
      if (fh && ok(fh, 1 / cm)) { add(fh, 'farm', tl >= 3 ? 2 : 1, null); var bn = rectIn(poly, at[0] - u[1] * hw * 3, at[1] + u[0] * hw * 3, u[0], u[1], hl * 1.2, hw * 1.1); if (bn && ok(bn, 1 / cm)) add(bn, 'barn', 1, null); }
      return out;
    }
    // the water's edge: a quay along a dock block's shore and river front, and piers or jetties out into open water
    // (many in the docks, the odd landing stage elsewhere at low technology)
    (function () {
      var S2 = s.shape && s.shape.length >= 3 ? s.shape : poly, sg = areaOf(S2) >= 0 ? 1 : -1, dock = /^(docks|port)$/.test(s.use) || /Port|Starport/.test(dt);
      var want = dock ? 14 : tl <= 2 && /^(merchant|market|gate|residential|craft)$/.test(s.use) ? 1 : 0, piers = [], quay = [], step = (dock ? 45 : 90) / cm;
      for (var k = 0; k < S2.length; k++) {
        var A = S2[k], B = S2[(k + 1) % S2.length], len = Math.hypot(B[0] - A[0], B[1] - A[1]); if (len < 1e-6) continue;
        var ux = (B[0] - A[0]) / len, uy = (B[1] - A[1]) / len, nx = uy * sg, ny = -ux * sg, wetN = 0, nS = 0;
        for (var t = Math.min(step / 2, len / 2); t < len; t += Math.min(step, Math.max(len / 2, 0.2))) {
          var px = A[0] + ux * t, py = A[1] + uy * t; nS++; if (!G.wet(px + nx * 0.5, py + ny * 0.5)) continue; wetN++;
          if (piers.length >= want || R() > (dock ? 0.85 : 0.4)) continue;
          var Lp = (tl <= 1 ? 14 + 16 * R() : tl === 2 ? 25 + 35 * R() : 40 + 80 * R()) / cm, wp = (tl <= 2 ? 5 : 10) / cm, ex = px + nx * Lp, ey = py + ny * Lp;
          if (!G.wet(ex, ey) || !G.wet(px + nx * Lp * 0.5, py + ny * Lp * 0.5) || Pl.crosses(px, py, ex, ey)) continue;
          piers.push([[px - ux * wp / 2, py - uy * wp / 2], [px + ux * wp / 2, py + uy * wp / 2], [ex + ux * wp / 2, ey + uy * wp / 2], [ex - ux * wp / 2, ey - uy * wp / 2]]);
        }
        if (dock && nS && wetN / nS >= 0.5) quay.push([[A[0], A[1]], [B[0], B[1]]]);
      }
      if (dock) for (var q = 0; q < poly.length; q++) if (s.edgeCls(poly[q][2]) === 'river') quay.push([[poly[q][0], poly[q][1]], [poly[(q + 1) % poly.length][0], poly[(q + 1) % poly.length][1]]]);
      if (piers.length) s.piers = piers; if (quay.length) s.quay = quay;
    })();
    if (s.use === 'civic') {
      // the seat of government on its square: the hall at the back, the square before it open to the best street,
      // a statue (or a fountain) where the square meets the street
      var frc = frontOf(ext), sgc = areaOf(ext) >= 0 ? 1 : -1, uc = frc ? [frc.ux, frc.uy] : orient(ext), inw = [-uc[1] * sgc, uc[0] * sgc], fx0 = frc ? frc.x : cenOf(ext)[0], fy0 = frc ? frc.y : cenOf(ext)[1], dep = 0;
      ext.forEach(function (p) { dep = Math.max(dep, (p[0] - fx0) * inw[0] + (p[1] - fy0) * inw[1]); });
      var Lh = WM.clamp(Math.sqrt(area0) * 0.5, 20, tl >= 3 ? 90 : 60) / cm, hall = rectIn(ext, fx0 + inw[0] * dep * 0.66, fy0 + inw[1] * dep * 0.66, uc[0], uc[1], Lh / 2, Lh * 0.28);
      if (hall && ok(hall, 1 / cm)) add(hall, 'civic', Math.min(maxF, tl >= 3 ? 6 : 3), null, { fac: s.fac });
      s.monument = { x: fx0 + inw[0] * dep * 0.22, y: fy0 + inw[1] * dep * 0.22, kind: tl >= 3 ? 'fountain' : 'statue', r: Math.max(2.5, Math.min(7, Math.sqrt(area0) * 0.03)) / cm };
      var trees2 = []; [-1, 1].forEach(function (sd) { for (var tq = 0.15; tq < 0.6; tq += 0.11) { var tx2 = fx0 + inw[0] * dep * tq + uc[0] * sd * Lh * 0.62, ty2 = fy0 + inw[1] * dep * tq + uc[1] * sd * Lh * 0.62; if (inPoly(ext, tx2, ty2) && Pl.clear(tx2, ty2, 2 / cm)) trees2.push([tx2, ty2, 3 / cm]); } });
      s.trees = trees2;
      return out;
    }
    if (s.use === 'market') {
      // an open square: a cross, well or fountain in the middle, stalls on market days
      var cm0 = cenOf(ext), uo = orient(ext); s.monument = { x: cm0[0], y: cm0[1], kind: tl >= 3 ? 'fountain' : tl >= 1 ? 'market cross' : 'well', r: Math.max(2.5, Math.min(8, Math.sqrt(area0) * 0.04)) / cm };
      var nSt = tl <= 2 ? WM.clamp(Math.round(area0 / 260), 4, 40) : 0, placed = [];
      for (var q = 0; q < nSt * 6 && placed.length < nSt; q++) {
        var px = bb[0] + (bb[2] - bb[0]) * R(), py = bb[1] + (bb[3] - bb[1]) * R(); if (!inPoly(ext, px, py) || Math.hypot(px - cm0[0], py - cm0[1]) < s.monument.r * 3) continue;
        if (placed.some(function (p) { return Math.hypot(p[0] - px, p[1] - py) < 7 / cm; })) continue;
        var stall = rectIn(ext, px, py, uo[0], uo[1], 1.6 / cm, 1.2 / cm); if (stall && ok(stall, 0.5 / cm)) { placed.push([px, py]); add(stall, 'stall', 0, null); }
      }
      return out;
    }
    if (s.use === 'park') {
      var trees = [], nT = WM.clamp(Math.round(area0 / (tl >= 3 ? 140 : 100)), 3, 260);
      for (var q2 = 0; q2 < nT * 5 && trees.length < nT; q2++) { var tx = bb[0] + (bb[2] - bb[0]) * R(), ty = bb[1] + (bb[3] - bb[1]) * R(), tr = (2.5 + 2.5 * R()) / cm; if (!inPoly(ext, tx, ty) || !mask(cellOf(tx, ty)) || !Pl.clear(tx, ty, tr)) continue; if (trees.some(function (t) { return Math.hypot(t[0] - tx, t[1] - ty) < (t[2] + tr) * 0.9; })) continue; trees.push([tx, ty, tr]); }
      s.trees = trees;
      if (area0 > 4000) { var cp = cenOf(ext), up = orient(ext), pv = rectIn(ext, cp[0], cp[1], up[0], up[1], 5 / cm, 5 / cm); if (pv && ok(pv, 1 / cm)) add(pv, 'pavilion', 1, null); }
      return out;
    }
    if (s.use === 'temple') {
      var ct = [s.x, s.y], ut = orient(ext), L = WM.clamp(Math.sqrt(area0) * 0.55, 18, tl >= 2 ? 120 : 80) / cm, tw = fit(rectIn(ext, ct[0], ct[1], ut[0], ut[1], L / 2, L * 0.22), 1 / cm);
      if (tw) { var tb = add(tw, 'temple', floorsFor('temple', 0.5), null, { fac: s.fac }); keepOut.push(big2(tw, 5 / cm)); void tb; }
      fillCap = 0.45;
    }
    if (s.use === 'citadel') {
      // its own curtain wall a little inside the block, towers at its corners, and the keep
      var cw = shrink(ext, 0.92); s.curtain = cw.map(function (p) { return [p[0], p[1]]; });
      var ck = [s.x, s.y], uk = orient(ext), side = WM.clamp(Math.sqrt(area0) * 0.3, 16, 46) / cm, kp = fit(rectIn(ext, ck[0], ck[1], uk[0], uk[1], side / 2, side / 2), 1 / cm);
      if (kp) { add(kp, 'keep', Math.min(maxF + 1, 4), null, { fac: s.fac }); keepOut.push(big2(kp, 8 / cm)); }
      fillCap = 0.5; poly = shrink(ext, 0.86);
    }
    if (subs.length > 1) subs.forEach(function (Q) { cut(Q, 0); }); else cut(poly, 0);
    var builtB = [];
    // first what each lot is for, then how many must be built to house the people the simulation put here
    var FPMAX = { mill: 220, cottage: 90 + 40 * tl, house: 140 + 60 * tl, terrace: 110 + 20 * tl, tenement: tl >= 3 ? 600 : 350, shack: 45, mansion: tl >= 3 ? 700 : 500, shop: 220 + 40 * tl, inn: 380, workshop: tl >= 3 ? 600 : 260, outbuilding: 80, apartment: 1400, tower: 2200, barracks: 900, store: 600, warehouse: 2500, factory: 4000, hangar: 5000, civic: 900, office: tl >= 4 ? 2500 : 1500, lab: 1500, college: 2000, cloister: 900, venue: 1500, compound: 2500, utility: 2500, stable: 220, chapel: 350, ruin: 200, temple: 1200 };
    var baseCov = den > 8000 ? 0.92 : den > 2500 ? 0.75 : 0.6, items = [];
    lots.forEach(function (Q) {
      if (!free2(Q)) return;
      var fr = frontOf(Q), r1 = R(), r2 = R(), r3 = R(), use = uses[Math.floor(r1 * uses.length)], inner = !fr, a = Math.abs(areaOf(Q)) * cm2;
      if (use === 'stall') use = 'shop'; // the stalls stand on the square; a market street is lined with shops
      use = houseType(use, r1);
      if (fr && (fr.cls === 'main' || fr.cls === 'arterial') && r2 < 0.55 && /house|terrace|tenement|apartment|cottage/.test(use)) use = r2 < 0.12 ? 'inn' : 'shop';
      if (inner && RES.test(use) && !/tower|apartment/.test(use)) use = r2 < 0.5 ? 'workshop' : 'outbuilding';
      // what the ground and the town round the lot ask of it: the slope, the floodplain, the water's edge, the
      // value of the land (near the market and on the busy streets), the street it fronts
      var cq = cenOf(Q), sl = G.slopeAt(cq[0], cq[1]), lv = Pl.lvAt ? Pl.lvAt(cq[0], cq[1]) : 0.5, wetL = map.hazard[cellOf(cq[0], cq[1])] === 1 && !map.levee && tl <= 2, tall = 0;
      var wf = !!(fr && fr.cls === 'river') || nearOpen(cq[0], cq[1]);
      if (wf && /^(docks|port)$/.test(s.use) && !inner) use = r2 < 0.75 ? 'warehouse' : RES.test(use) ? 'inn' : use;
      else if (fr && fr.cls === 'river' && tl >= 1 && tl <= 2 && /craft|industry|residential|gate/.test(s.use) && r2 < 0.3) use = 'mill';
      if (tl >= 3 && lv > 0.72 && wpop > 50000 && /shop|office|apartment|terrace|tenement/.test(use)) { use = /shop|office/.test(use) ? 'office' : 'apartment'; tall = 1 + lv; }
      var cov = Math.min(/tower|apartment/.test(use) ? 0.6 : /cottage|mansion/.test(use) ? 0.45 : baseCov, (FPMAX[use] || 600) / Math.max(1, a));
      cov *= 1 - WM.clamp((sl - 0.1) / Math.max(0.05, maxG - 0.1), 0, 1) * 0.45; // less of a steep lot can be levelled
      var fl1 = floorsFor(use, r1); if (tall) fl1 = Math.min(maxF, Math.round(fl1 * tall));
      if (fr && (fr.cls === 'main' || fr.cls === 'arterial') && tl >= 2 && /shop|inn|terrace|tenement|apartment|house|office/.test(use)) fl1 = Math.min(maxF, fl1 + 1);
      var score = (RANK[fr ? fr.cls : ''] || 0) * 0.25 + lv * 0.6 - sl * 3 - (wetL ? 0.45 : 0) + r3 * 0.35 + (use === 'mansion' ? WM.clamp((s.elev - (Pl.elev0 || 0)) / 40, 0, 0.4) : 0);
      items.push({ Q: Q, fr: fr, r1: r1, r3: r3, use: use, inner: inner, a: a, cov: cov, fl: fl1, steep: sl > maxG, score: score });
    });
    var resFloor = 0; items.forEach(function (it) { if (!it.inner && !it.steep && RES.test(it.use)) resFloor += it.a * it.cov * Math.max(1, it.fl - (/shop|inn/.test(it.use) ? 1 : 0)) * 0.8; });
    var need = pop * m2pp, fillRes = resFloor > 0 ? need / resFloor : 0;
    if (fillRes > 1) { var boost = fillRes; items.forEach(function (it) { if (RES.test(it.use) && it.fl > 0) it.fl = Math.min(it.use === 'tower' ? maxF * 2 : maxF, Math.max(it.fl, Math.round(it.fl * boost + 0.3))); }); fillRes = 1; }
    fillRes = WM.clamp(Math.min(fillRes, fillCap), resShare > 0 ? 0.03 : 0, 1);
    // the best lots are built first (and earliest): a good street front, dear land, flat dry ground
    var resLots = items.filter(function (it) { return !it.inner && !it.steep && RES.test(it.use); }).sort(function (a, b) { return b.score - a.score; });
    if (floors0 <= 2 && resLots.length) fillRes = Math.max(fillRes, Math.min(1, fillCap, pop / hh / resLots.length)); // a household to a house
    var nBuild = pop > 0 ? Math.max(1, Math.round(fillRes * resLots.length)) : Math.round(fillRes * resLots.length);
    resLots.forEach(function (it, k) { it.build = k < nBuild; });
    var pOther = Math.min(fillCap, big ? 0.8 : 0.7);
    s.cover = +(items.reduce(function (t, it) { return t + it.a * it.cov * (RES.test(it.use) ? fillRes : pOther); }, 0) / Math.max(1, area0)).toFixed(2); s.floors = fl;
    items.forEach(function (it) {
      var Q = it.Q, fr = it.fr, use = it.use, p = it.inner ? (RES.test(use) ? fillRes : pOther) * 0.45 : pOther, built = !it.steep && (it.build !== undefined ? it.build : it.r3 < p);
      if (!built) { var gu = it.steep ? (tl <= 2 ? 'garden' : 'scrub') : wlth > 0.6 || /cloister|garden/.test(uses[0]) ? 'garden' : /Industrial|Port|Warehouse|Starport/.test(dt) ? 'yard' : wlth < 0.3 ? 'yard' : 'garden'; if (R() < (it.steep ? 0.6 : 0.35)) { var fq = shrink(Q, 0.96); if (ok(fq, 0.3 / cm)) add(fq, gu, 0, fr, it.steep ? { steep: 1 } : null); } return; }
      var B = onLot(Q, fr, it.cov); if (/cottage|mansion|house/.test(use) && den < 3000) B = shrink(B, 0.9);
      if (!ok(B, 0.6 / cm)) { B = shrink(B, 0.78); if (!ok(B, 0.6 / cm)) return; }
      builtB.push([add(B, use, it.fl, fr), it.score, fr]);
    });
    // when each was built: the best lots when the block was first built on, the rest filling in over the decades
    // after, and none before the street it fronts reached it
    builtB.sort(function (a, b) { return b[1] - a[1]; });
    builtB.forEach(function (x, k) {
      var b = x[0], y0 = b.built || f0, frac = builtB.length > 1 ? k / (builtB.length - 1) : 0, yb = y0 + Math.min(70, Math.max(0, cur - y0) * 0.75) * Math.pow(frac, 1.6);
      if (x[2] && x[2].road >= 0) yb = Math.max(yb, Pl.roadYear(x[2].road, x[2].x, x[2].y));
      else if (x[2] && x[2].ey > -Infinity) yb = Math.max(yb, x[2].ey); // a side street or lane: not before it was cut
      b.built = Math.min(cur, Math.round(yb));
    });
    // residents: the people the simulation put here, shared out by floor area (soldiers in barracks, monks in cloisters)
    var CAPU = /^(house|terrace|tenement|apartment|cottage|shack|mansion|tower|shop|inn|barracks|cloister|keep)$/;
    var capOf = function (b, any) { return (CAPU.test(b.use) || (any && b.floors > 0)) && !b.empty ? b.fp * Math.max(1, b.floors - (b.use === 'shop' || b.use === 'inn' ? 1 : 0)) * 0.8 : 0; };
    var capT = 0; out.forEach(function (b) { b.cap = capOf(b, false); capT += b.cap; });
    if (!capT) out.forEach(function (b) { b.cap = capOf(b, true); capT += b.cap; });
    out.forEach(function (b) { b.occ = capT > 0 ? Math.round(b.cap * pop / capT) : 0; delete b.cap; });
    // the named places and the facilities of this block take the building nearest them
    var claim = function (x, y, set) { var b = null, bd = 1e9; out.forEach(function (o) { if (o.place || o.fac || /garden|yard|scrub|stall/.test(o.use)) return; var dd = Math.hypot(o.x - x, o.y - y); if (dd < bd) { bd = dd; b = o; } }); if (b && bd < Pl.sp * 1.2) set(b); };
    (map.places || []).forEach(function (p) { var q = Pl.blockAt(p.x, p.y, function (o) { return o.use && o.use !== 'farm'; }); if (q === (s.parent || s) && (!s.parent || inPoly(s.poly, p.x, p.y))) claim(p.x, p.y, function (b) { b.place = p.id; }); });
    (M.ent.facilities || []).forEach(function (f) { if (f.x === undefined || /^(walls|farms|mine|port|pad|docks|ruinsite|market|temple)$/.test(f.key || '') || f.id === s.fac) return; var q = Pl.blockAt(f.x, f.y, function (o) { return o.use && o.use !== 'farm'; }); if (q === (s.parent || s) && (!s.parent || inPoly(s.poly, f.x, f.y))) claim(f.x, f.y, function (b) { b.fac = f.id; }); });
    return out;
  }

  /* ---------------------------------------------------------------- lookup */
  // the block and building under a point (cell units)
  MP.planHit = function (M, map, x, y, withBuildings) {
    var Pl = MP.planOf(M, map); if (!Pl) return null;
    var s = Pl.blockAt(x, y); if (!s || !s.use) return null;
    var inside = s.shape && s.shape.length >= 3 ? inPoly(s.shape, x, y) : s.poly && inPoly(s.poly, x, y);
    if (!inside) return null;
    // a great block: the part under the point (its parts are made with the block's layout)
    if (withBuildings && !s.bld) MP.planBuildingsOf(M, map, s);
    if (s.parts) { var pt = null; s.parts.forEach(function (q) { if (!pt && inPoly(q.poly, x, y)) pt = q; }); if (pt) s = pt; }
    if (withBuildings) { var B = MP.planBuildingsOf(M, map, s) || []; for (var k = B.length - 1; k >= 0; k--) if (!/garden|yard|scrub/.test(B[k].use) && inPoly(B[k].pts, x, y)) return { block: s.id, b: k }; }
    return { block: s.id, b: -1 };
  };
  MP.planUseLabel = function (u) { return (MP.USE_LABEL || {})[u] || MP.PLAN_USE[u] || u; };
})();
