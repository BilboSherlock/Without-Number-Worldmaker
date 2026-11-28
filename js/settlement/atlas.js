/* Atlas: the settlements of a planet, on its surface map.

   A settlement on the land is laid out on a frame of the planet's surface (WM.Field.frame: 150 x 100 cells around the
   place it stands, true to scale) and built on the ground the surface map draws (map.js). So there is one map: the
   surface map shows the town where it stands, and zooming in on it goes from a town's dot down to its lots and
   buildings without changing views.
     - The town as it stands (blocks, buildings, fields, roads, bridges, walls, rail) is painted into the surface map's
       terrain tiles (glmap.js asks for it as each tile is made: paintTile). Each tile maps town cells to its texels by
       an affine map taken at the tile's centre (the frame is true to scale and a tile is small, so it is exact to a
       fraction of a texel), and the town painter (paint.js) draws through it. The town is then shaded, cached and
       zoomed like the rest of the surface. Far out, where a town's cells are smaller than a texel, the tile shows its
       built-up area and main roads; the plan is made (plan.js, a few hundred milliseconds) once a tile needs it.
     - The marks (the chosen data fill, boundaries, places, facilities, labels, the selection) follow what the user
       picks, so they are drawn over the map each frame (drawMarks), for the settlement that is selected.
     - Without WebGL2 there are no tiles; the town is drawn over the CPU map through the same painter instead.
   The procedural town the surface paints from the simulation alone stops where a town has its own map (glmap.js
   setSiteSkip), so the two never disagree. Nothing here changes the simulation. */
'use strict';
(function () {
  var ST = WM.Settlement, MP = ST.SPACE.MAP, A = WM.Atlas = {}, TP = function () { return WM.TownPaint; };
  var UI = function () { return WM.SettlementUI; }, VIEW = function () { return window.WMUI && window.WMUI.mv; };

  // what the user has picked for the selected settlement (the settlement panel sets it): its marks and fill
  A.state = { M: null, layers: null, fill: 'none', ink: 0, year: null, sel: null, edit: null, drag: null, draw: 'plan' };

  // the settlements standing on this simulated planet, with their town maps made
  A.list = function (W) {
    var U = UI(); if (!U || !W) return [];
    return U.order.map(function (id) { return U.models[id]; }).filter(function (M) { var m = M.ent && M.ent.map; return m && m.frame && m.form === 'terrain' && M.ctx && M.ctx.planet === W; });
  };
  A.at = function (W, cell) { return A.list(W).filter(function (M) { return M.ent.map.anchor && M.ent.map.anchor.cell === cell; }); };
  // the town map's frame on the planet (cached on the map)
  A.frame = function (M) {
    var map = M.ent.map, f = map.frame; if (map._F && map._F.src === f) return map._F;
    var F = WM.Field.frame(f.Rkm, f.lat0, f.lon0, f.cellM, map.W, map.H); F.src = f; map._F = F; return F;
  };
  // the planet's own towns that have their town map: the surface stops painting them procedurally
  A.mappedCells = function (W) { var o = {}; A.list(W).forEach(function (M) { if (M.ctx.city) o[M.ctx.city.cell] = 1; }); return o; };

  // the built-up area and main roads, for tiles too coarse for the plan (cached on the map)
  function shapes(M) {
    var map = M.ent.map; if (map._atlas && map._atlas.M === M && map._atlas.gen === map._gen0) return map._atlas;
    var G = MP.ground(map), built = G.mask('atlasBuilt', function (q) { return map.foot[q] >= 0 && !map.water[q]; }).loops();
    var RL = MP.roadLines(M, map), roads = [];
    map.roads.forEach(function (r, ri) { if (!RL[ri] || !/^(main|arterial)$/.test(r.cls)) return; roads.push({ pts: RL[ri].pts, cls: r.cls }); });
    return (map._atlas = { M: M, gen: map._gen0, built: built, roads: roads, tl: Math.floor(ST.get(M, 'effectiveTL') || 0) });
  }
  var ROOF = [[160, 116, 84], [156, 120, 92], [138, 122, 116], [112, 114, 120], [150, 154, 162], [150, 154, 162]];
  function paintShapes(c, M, s) {
    var Sh = shapes(M), r = ROOF[WM.clamp(Sh.tl, 0, 5)];
    var poly = function (L, close) { L.forEach(function (p, k) { if (k) c.lineTo(p[0] * s, p[1] * s); else c.moveTo(p[0] * s, p[1] * s); }); if (close) c.closePath(); };
    if (Sh.built.length) { c.beginPath(); Sh.built.forEach(function (L) { poly(L, true); }); c.fillStyle = 'rgba(' + r.join(',') + ',0.92)'; c.fill('evenodd'); }
    Sh.roads.forEach(function (rd) { c.beginPath(); poly(rd.pts, false); c.strokeStyle = Sh.tl >= 3 ? 'rgba(60,62,68,0.9)' : 'rgba(226,212,180,0.9)'; c.lineWidth = Math.max(0.6, (rd.cls === 'main' ? 14 : 9) / M.ent.map.cellM * s); c.lineCap = 'round'; c.stroke(); });
  }

  // the town plan, made lazily when a tile needs it; the tiles over the town are then made again
  var planReady = function (M) { var p = M.ent.map._plan; return p !== undefined && p.M === M; };
  var planQ = [], planT = null;
  function wantPlan(M) {
    if (planReady(M) || planQ.indexOf(M) >= 0) return;
    planQ.push(M); if (planT) return;
    planT = setTimeout(function run() {
      var X = planQ.shift(); if (X && X.ent.map) { try { MP.planOf(X, X.ent.map); } catch (e) { console.error(e); } A.changed(X); }
      planT = planQ.length ? setTimeout(run, 20) : null;
    }, 30);
  }

  // a block's (or a part's) buildings, laid out in the background when a tile first shows it; then the tiles over it are
  // made again. A few milliseconds of work at a time, so the map keeps moving while a great city fills in.
  var bldQ = [], bldSet = new Set(), bldT = null;
  function wantBld(M, p) { if (p.bld || bldSet.has(p)) return; bldSet.add(p); bldQ.push([M, p]); if (!bldT) bldT = setTimeout(runBld, 0); }
  function runBld() {
    var t0 = Date.now(), done = [];
    while (bldQ.length && Date.now() - t0 < 10) { var x = bldQ.shift(); bldSet.delete(x[1]); if (!x[0].ent.map) continue; try { MP.planBuildingsOf(x[0], x[0].ent.map, x[1]); } catch (e) { console.error(e); } done.push(x); }
    var mv = VIEW();
    if (mv && mv.gl && done.length) {
      done.forEach(function (x) {
        var map = x[0].ent.map, F = A.frame(x[0]), P = x[1].poly || [[x[1].x, x[1].y]], b = [1e9, 1e9, -1e9, -1e9];
        P.forEach(function (q) { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); });
        var c = F.toLL((b[0] + b[2]) / 2, (b[1] + b[3]) / 2), cl = Math.cos(c.lat);
        mv.gl.dropCap([cl * Math.cos(c.lon), cl * Math.sin(c.lon), Math.sin(c.lat), (Math.hypot(b[2] - b[0], b[3] - b[1]) / 2 + 0.3) * map.cellM / (F.Rkm * 1000)]);
      });
      if (mv.requestDraw) mv.requestDraw(); else mv.draw();
    }
    bldT = bldQ.length ? setTimeout(runBld, 12) : null;
  }

  // where a town's cells land on a target: an affine map (cells -> pixels) taken at a reference cell, from a function
  // giving the pixel of a latitude and longitude. Returns [ax, bx, ay, by, tx, ty] (pixel = (ax x + ay y + tx, bx x + by y + ty)).
  function affineAt(F, x, y, px) {
    var ll0 = F.toLL(x, y), ll1 = F.toLL(x + 1, y), ll2 = F.toLL(x, y + 1), p0 = px(ll0.lat, ll0.lon), p1 = px(ll1.lat, ll1.lon), p2 = px(ll2.lat, ll2.lon);
    if (!p0 || !p1 || !p2) return null;
    var ax = p1[0] - p0[0], bx = p1[1] - p0[1], ay = p2[0] - p0[0], by = p2[1] - p0[1];
    return [ax, bx, ay, by, p0[0] - ax * x - ay * y, p0[1] - bx * x - by * y];
  }
  // paint through an affine map: the painter's view is isotropic (s pixels to the cell north-south) and the context
  // transform carries the rest (the stretch of an equirectangular texel, the slight turn of the meridians)
  function through(c, T) { var s = Math.hypot(T[2], T[3]) || 1; c.setTransform(T[0] / s, T[1] / s, T[2] / s, T[3] / s, T[4], T[5]); return s; }
  // the cells of a frame seen through the inverse of T, from target-pixel corners
  function boxOf(T, pts) {
    var det = T[0] * T[3] - T[2] * T[1]; if (!det) return null;
    var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    pts.forEach(function (p) { var dx = p[0] - T[4], dy = p[1] - T[5], x = (T[3] * dx - T[2] * dy) / det, y = (-T[1] * dx + T[0] * dy) / det; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); });
    return [x0, y0, x1, y1];
  }

  /* ---------- the ground part, into the surface map's tiles ---------- */
  // c: a 2D context of the tile's size (TS); t: {u0, v0, du, dv, TS, TW} (the tile's extent in u = lon / 2pi + 0.5,
  // v = 0.5 - lat / pi, and its texel layout: texel x = (u - u0) / du * TW + 2). Returns true if anything was painted.
  A.paintTile = function (W, c, t) {
    var list = A.list(W); if (!list.length) return false;
    var PI = Math.PI, uc = t.u0 + t.du / 2;
    var tex = function (lat, lon) { var u = lon / (2 * PI) + 0.5; u -= Math.round(u - uc); return [(u - t.u0) / t.du * t.TW + 2, t.TS - 2 - ((0.5 - lat / PI) - t.v0) / t.dv * t.TW]; };
    var llTex = function (X, Y) { return { lat: (0.5 - (t.v0 + (t.TS - 2 - Y) / t.TW * t.dv)) * PI, lon: (t.u0 + (X - 2) / t.TW * t.du - 0.5) * 2 * PI }; };
    var cLL = llTex(t.TS / 2, t.TS / 2), cl = Math.cos(cLL.lat), cv = [cl * Math.cos(cLL.lon), cl * Math.sin(cLL.lon), Math.sin(cLL.lat)];
    var half = Math.max(t.du * 2 * PI * Math.max(0.05, cl), t.dv * PI) * 0.75; // the tile's angular half-diagonal, near enough
    var done = false;
    list.forEach(function (M) {
      var F = A.frame(M), map = M.ent.map, cp = F.cap; if (cp[0] * cv[0] + cp[1] * cv[1] + cp[2] * cv[2] < Math.cos(Math.min(PI, cp[3] + half))) return;
      var q = F.toXY(cLL.lat, cLL.lon), T = affineAt(F, WM.clamp(q[0], 0, map.W), WM.clamp(q[1], 0, map.H), tex); if (!T) return;
      var box = boxOf(T, [[0, 0], [t.TS, 0], [0, t.TS], [t.TS, t.TS]]); if (!box || box[2] < -2 || box[3] < -2 || box[0] > map.W + 2 || box[1] > map.H + 2) return;
      var span = Math.hypot(T[2], T[3]) * map.H; if (span < 1.5) return; // under a texel or so: the town's dot is enough
      c.save(); var s = through(c, T);
      if (s >= 0.45 && planReady(M)) {
        var st = A.state.M === M ? A.state : {};
        var pad = Math.min(2, 150 / map.cellM); // what reaches into a tile from beside it (a wide road, a pier, a tree): metres, not cells
        TP().paint(c, M, map, { view: { ox: 0, oy: 0, s: s }, cw: t.TS, ch: t.TS, box: [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad], surface: true, part: 'ground', layers: st.layers || null, year: st.year || null, draw: 'plan', defer: function (p) { wantBld(M, p); } });
      } else { if (s >= 0.45) wantPlan(M); paintShapes(c, M, s); }
      c.restore(); done = true;
    });
    return done;
  };

  /* ---------- the marks, over the map ---------- */
  A.drawMarks = function (mv, ctx, sc) {
    var W = mv.W, list = A.list(W); if (!list.length) return;
    var cw = mv.cv.width, ch = mv.cv.height, cpu = !mv.gl || mv.gl.lost, st = A.state;
    // a town whose own map is a few dozen pixels across or more shows that instead of its dot (render.js)
    var ppr = mv.mode === 'flat' ? mv.flatK().s : Math.min(cw, ch) * 0.45 * mv.zoom;
    list.forEach(function (M) { var map = M.ent.map, an = M.ent.site && M.ent.site.anchor, cityI = an && an.cityIndex >= 0 ? an.cityIndex : -1; if (cityI >= 0 && map.W * map.cellM / (A.frame(M).Rkm * 1000) * ppr >= 40) mv._atlasBig[cityI] = 1; });
    var c0 = mv.unproject(cw / 2, ch / 2);
    var px = function (lat, lon) { var p = mv.project(lat, lon); return p && p.v !== false ? [p.x, p.y] : null; };
    list.forEach(function (M) {
      var F = A.frame(M), map = M.ent.map, sel = st.M === M;
      if (!sel && !cpu) return;
      var q = c0 ? F.toXY(c0.lat !== undefined ? c0.lat : c0[0], c0.lon !== undefined ? c0.lon : c0[1]) : [map.W / 2, map.H / 2];
      var T = affineAt(F, WM.clamp(q[0], 0, map.W), WM.clamp(q[1], 0, map.H), px); if (!T) return;
      var s = Math.hypot(T[2], T[3]), fw = s * map.H * map.W / map.H; if (fw < 3) return;
      var box = boxOf(T, [[0, 0], [cw, 0], [0, ch], [cw, ch]]); if (!box || box[2] < 0 || box[3] < 0 || box[0] > map.W || box[1] > map.H) return;
      ctx.save(); through(ctx, T);
      // without tiles, the town as it stands is drawn here too
      if (cpu) { if (s >= 0.45 && planReady(M)) TP().paint(ctx, M, map, { view: { ox: 0, oy: 0, s: s }, cw: cw, ch: ch, box: box, surface: true, part: 'ground', layers: sel ? st.layers : null, year: sel ? st.year : null }); else { if (s >= 0.45) wantPlan(M); paintShapes(ctx, M, s); } }
      if (sel) {
        // the frame of the town map, then its marks once there is room to read them
        ctx.setLineDash([4 * sc / s, 3 * sc / s]); ctx.strokeStyle = 'rgba(255,214,120,0.85)'; ctx.lineWidth = 1.1 * sc / s; ctx.strokeRect(0, 0, map.W * s, map.H * s); ctx.setLineDash([]);
        if (s >= 0.45 && planReady(M)) TP().paint(ctx, M, map, { view: { ox: 0, oy: 0, s: s }, cw: cw, ch: ch, box: box, surface: true, part: 'marks', layers: st.layers, fill: st.fill, ink: st.ink, year: st.year, sel: st.sel, edit: st.edit, drag: st.drag });
      }
      ctx.restore();
    });
  };
  // the pixel-to-cell map for the selected settlement where the view is now (for hit testing): null if it is not in view
  A.cellAt = function (mv, M, x, y) {
    if (!M || !M.ent.map || !M.ent.map.frame) return null;
    var ll = mv.unproject(x, y); if (!ll) return null; var la = ll.lat !== undefined ? ll.lat : ll[0], lo = ll.lon !== undefined ? ll.lon : ll[1];
    var p = A.frame(M).toXY(la, lo), map = M.ent.map, T = affineAt(A.frame(M), WM.clamp(p[0], 0, map.W), WM.clamp(p[1], 0, map.H), function (a, b) { var q = mv.project(a, b); return q && q.v !== false ? [q.x, q.y] : null; });
    return { x: p[0], y: p[1], s: T ? Math.hypot(T[2], T[3]) : 1, ok: p[0] >= 0 && p[1] >= 0 && p[0] < map.W && p[1] < map.H };
  };

  /* ---------- keeping the surface in step ---------- */
  // a town's map was made or changed (or its plan became ready): the surface stops painting it procedurally and the
  // tiles over it are made again; called with no town after a batch
  var chT = null, dirty = [];
  A.changed = function (M) {
    if (M && dirty.indexOf(M) < 0) dirty.push(M);
    if (chT) return;
    chT = setTimeout(function () {
      chT = null; var mv = VIEW(), list = dirty; dirty = []; if (!mv || !mv.W) return;
      if (mv.gl && mv.gl.W === mv.W) {
        if (mv.gl.setSiteSkip) mv.gl.setSiteSkip(A.mappedCells(mv.W));
        list.forEach(function (X) { if (X.ent.map && X.ent.map.frame && X.ctx && X.ctx.planet === mv.W) { var F = A.frame(X); mv.gl.dropCap(F.cap); } });
        if (!list.length) mv.gl.dropAll();
      }
      if (mv.requestDraw) mv.requestDraw(); else mv.draw();
    }, 120);
  };
  // the selected settlement's display changed (its layers, its year): only its tiles are made again, and only when the
  // ground part changed
  A.select = function (M, opts) {
    var old = A.state, ground = opts && (('layers' in opts && JSON.stringify(opts.layers) !== JSON.stringify(old.layers)) || ('year' in opts && opts.year !== old.year));
    A.state = Object.assign({}, old, opts || {}, { M: M });
    if (ground || old.M !== M) { if (old.M && old.M !== M && (old.layers || old.year)) A.changed(old.M); if (M && (A.state.layers || A.state.year)) A.changed(M); }
    var mv = VIEW(); if (mv) { if (mv.requestDraw) mv.requestDraw(); else mv.draw(); }
  };

  // is a settlement's town map in view, large enough to read (a sixth of the view's width or more)?
  A.inView = function (M) {
    var mv = VIEW(); if (!mv || !mv.W || !M || !M.ent.map || !M.ent.map.frame || M.ctx.planet !== mv.W) return false;
    var map = M.ent.map, q = A.cellAt(mv, M, mv.cv.width / 2, mv.cv.height / 2); if (!q) return false;
    return q.s * map.W >= mv.cv.width / 6 && Math.abs(q.x - map.W / 2) < map.W && Math.abs(q.y - map.H / 2) < map.H;
  };
  // centre the surface map on a settlement, its town map filling most of the view
  A.focus = function (M) {
    var mv = VIEW(); if (!mv || !mv.W || !M.ent || !M.ent.map || !M.ent.map.frame || M.ctx.planet !== mv.W) return false;
    var F = A.frame(M), cw = mv.cv.width, ch = mv.cv.height, Rm = F.Rkm * 1000;
    if (mv.mode !== 'flat') { mv.mode = 'flat'; var pb = document.getElementById('projBtn'); if (pb) pb.textContent = 'Globe'; }
    var ppr = Math.min(0.62 * cw / (F.W * F.cellM / Rm), 0.62 * ch / (F.H * F.cellM / Rm)); // the view-centred projection is true to scale at its centre
    mv.lookAt(F.lat0, F.lon0, ppr * 2 * Math.PI / mv.baseW);
    A.changed(); return true;
  };
})();
