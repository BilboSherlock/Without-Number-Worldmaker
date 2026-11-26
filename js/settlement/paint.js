/* Town painter: one drawing of a settlement's map, used wherever it is shown.

   Everything is drawn in town-map cells (x east, y south) through a view {ox, oy, s}: canvas pixel = ox + x * s. The
   caller's own context transform applies on top, which is how the same drawing lands in very different places:
     - the planet's surface map (glmap.js): the town as it stands (part 'ground': blocks, lots and buildings, fields,
       roads and bridges, walls, levees, rail) is painted into each terrain tile it covers, through the tile's own
       affine map from town cells to texels (atlas.js), so it is shaded, cached and zoomed like the rest of the surface,
       on the surface's own ground (surface: true: no ground, water or relief of its own);
     - over the surface map: the marks (data fills, hazards, boundaries, places, facilities, labels, selection), drawn
       each frame through the view's projection, since they follow what the user picks;
     - a settlement with a special form (a ring, a tower, a tunnel) keeps a schematic of its own: both parts and its
       own ground, on a canvas of its own.
   The display state (layers, fill, ink, year, selection) is the caller's and is passed in; nothing here keeps any. */
'use strict';
(function () {
  var ST = WM.Settlement, SP = ST.SPACE, MP = SP.MAP, P = WM.TownPaint = {};
  var O = {}; // the paint in progress: its options
  var esc = function (s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  // the layers a paint shows when the caller names none
  P.LAYERS = { terrain: 1, contours: 0, hazards: 0, fields: 1, buildings: 1, boundary: 0, roads: 1, rail: 1, walls: 1, facilities: 1, places: 1, nbh: 0, utilities: 0, borders: 0, scars: 0, labels: 1 };
  var UCOL = function (u) { return 'rgb(' + u.col.join(',') + ')'; };
  var MPsys = function (k) { return (SP.MAP.SYS || []).filter(function (s) { return s.k === k; })[0] || { unserved: 'make do' }; };
  var LOTCOL = { mill: [150, 120, 84], shop: [216, 176, 74], inn: [208, 112, 58], stall: [226, 196, 110], civic: [143, 127, 208], temple: [239, 225, 160], cloister: [220, 205, 150], workshop: [138, 106, 82], factory: [120, 92, 74], warehouse: [111, 124, 138], hangar: [120, 134, 150], utility: [130, 140, 200], barracks: [176, 90, 106], store: [150, 110, 110], lab: [95, 179, 201], college: [120, 170, 200], office: [159, 176, 200], tower: [175, 190, 214], compound: [200, 90, 90], venue: [214, 120, 170], farm: [170, 140, 90], barn: [150, 100, 70] };
  var ROOF = { timber: [154, 132, 85], turf: [120, 128, 84], adobe: [201, 160, 114], stone: [125, 127, 134], brick: [165, 88, 63], concrete: [154, 154, 148], composite: [200, 204, 210], module: [184, 196, 204], rock: [110, 100, 92], deck: [150, 160, 170] };
  var MATNAME = { timber: 'timber', turf: 'turf and stone', adobe: 'mudbrick and adobe', stone: 'stone', brick: 'brick', concrete: 'concrete', composite: 'composites', module: 'modules', rock: 'rock-cut', deck: 'deck units' };
  var PCOL = { tavern: '#e08a5f', shop: '#e0d36a', workshop: '#b07d5a', shrine: '#f0e0a0', square: '#ffffff', house: '#b38ee0', lodging: '#d9b26a', baths: '#7fe0e0', store: '#9aa7ff', den: '#d9748f', well: '#5fb3d9' };
  var RANKC_V = { main: 4, arterial: 3, street: 2, grid: 2, track: 1 };
  var PAL = ['#e6a23c', '#5fb3d9', '#8fcf6a', '#d9748f', '#b38ee0', '#e0d36a', '#5fd1b3', '#e08a5f', '#9aa7ff', '#c9a37a', '#7fe0e0', '#ff9fd0'];
  var USE = { Residential: '#d9b26a', Commercial: '#e0d36a', Industrial: '#b07d5a', Agricultural: '#8fcf6a', Transport: '#5fb3d9', Civic: '#b38ee0', Military: '#d9748f', Religious: '#f0e0a0', Institutional: '#7fe0e0', Restricted: '#ff6b6b', Derelict: '#777777', Utility: '#9aa7ff', Mixed: '#c9a37a' };
  var FCAT = { Habitation: 'H', 'Food production and storage': 'F', 'Water extraction and treatment': 'W', 'Power generation and distribution': 'P', Medical: '+', Research: 'R', Industrial: 'I', 'Workshops and repair': 'K', Warehousing: 'S', Administration: 'A', Education: 'E', Religious: '†', 'Trade and market': '$', Hospitality: 'h', 'Security and defence': '!', Communications: 'C', Transport: 'T', 'Waste and sanitation': 'w', Recreation: 'r', 'Environmental control': 'L', 'Emergency response': 'e', Landmark: '★', 'Session location': '★' };
  var hex = function (h) { h = h.replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; };
  var mix = function (a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; };
  var hash = function (i, k) { var x = Math.sin(i * 12.9898 + (k || 0) * 78.233) * 43758.5453; return x - Math.floor(x); };
  var rampBuilt = function (t) { return mix([235, 170, 70], [90, 200, 245], t); };
  // the colour of one cell: ground (height, cover, water) shaded by slope, then the chosen fill over the built area
  var inkBase = false; // the plan drawn as ink on paper
  function cellColour(M, map, i, fillCols, hs, st) {
    var w = map.water[i], c;
    if (inkBase && map.form === 'terrain') {
      var sh = O.layers.terrain ? 0.55 + 0.45 * hs : 1;
      c = w === 1 || w === 4 ? [164, 188, 198] : w ? [176, 198, 204] : map.cover[i] === 1 ? [212, 218, 192] : map.cover[i] === 3 ? [240, 242, 244] : (O.layers.fields && map.field[i]) ? [230, 226, 198] : [238, 232, 216];
      if (!w) c = c.map(function (v) { return Math.min(255, v * sh + (1 - sh) * 200); });
      if (map.foot[i] >= 0 && st !== 0 && !w) c = mix(c, [226, 218, 200], 0.6);
      return c;
    }
    if (map.form !== 'terrain' && !map.sealed) { c = w ? [24, 60, 92] : map.form === 'tunnel' ? [36, 32, 28] : [10, 12, 16]; if (map.foot[i] >= 0) c = [48, 52, 58]; }
    else if (w) { var dep = WM.clamp(-map.elev[i] / 25, 0, 1); c = w === 1 ? mix([46, 104, 150], [20, 52, 92], dep) : w === 4 ? [44, 98, 140] : w === 3 ? [52, 92, 88] : [58, 120, 170]; }
    else {
      var cv = map.cover[i], e = map.elev[i], rel = Math.max(10, map.relief * 2.5), t = WM.clamp(e / rel, 0, 1);
      c = cv === 1 ? mix([58, 96, 52], [70, 92, 64], t) : cv === 2 ? mix([196, 170, 120], [170, 140, 100], t) : cv === 3 ? mix([226, 232, 238], [200, 208, 220], t) : cv === 4 ? mix([120, 112, 104], [150, 142, 132], t) : cv === 5 ? [96, 116, 80] : cv === 6 ? mix([150, 138, 112], [168, 156, 128], t) : mix([118, 138, 86], [150, 140, 108], t);
      if (O.layers.fields && map.field[i]) c = mix(c, [200, 186, 110], 0.55);
      if (O.layers.terrain) c = c.map(function (v) { return v * hs; });
    }
    var k = map.foot[i]; if (st === 0) k = -1;
    if (k >= 0 && fillCols && fillCols[k] !== undefined) {
      var fc = typeof fillCols[k] === 'function' ? fillCols[k](i) : fillCols[k];
      if (fc) c = mix(c, fc, map.water[i] ? 0.25 : 0.62);
    } else if (k >= 0) c = mix(c, [210, 200, 175], 0.3);
    if (k >= 0) {
      if (st === 2) c = mix(c, [64, 28, 16], 0.7);
      else if ((st === 3 || (st < 0 && map.cond[i])) && O.fill !== 'condition') c = mix(c, [70, 70, 70], 0.45);
      if (st < 0 && O.layers.scars && map.scar && map.scar[i]) c = mix(c, [225, 95, 40], 0.4);
    }
    return c;
  }
  function fillFor(M, map) {
    var dists = M.ent.districts || [], cur = ST.get(M, 'currentYear'), f0 = ST.get(M, 'founded'), cellKm2 = map.cellM * map.cellM / 1e6;
    if (O.fill === 'none') return null;
    return dists.map(function (d, k) {
      if (O.fill === 'districts') return hex(PAL[k % PAL.length]);
      if (O.fill === 'landuse') return hex(USE[d.use] || '#aaaaaa');
      if (O.fill === 'factions') { var fi = (M.ent.factions || []).findIndex(function (f) { return f.id === d.controller; }); return hex(fi >= 0 ? PAL[(fi + 3) % PAL.length] : '#55606a'); }
      if (O.fill === 'security') return hex({ High: '#5fb3d9', Moderate: '#c9a37a', Low: '#d9748f' }[d.security] || '#888888');
      if (O.fill === 'density') return function (i) { var den = map.dens[i] / cellKm2, t = WM.clamp(Math.log10(1 + den) / 4.7, 0, 1); return mix([40, 150, 120], [255, 70, 20], t); };
      if (O.fill === 'built') return function (i) { return rampBuilt(WM.clamp((map.built[i] - f0) / Math.max(1, cur - f0), 0, 1)); };
      if (O.fill === 'condition') return function (i) { return map.cond[i] ? [110, 110, 110] : [120, 200, 120]; };
      if (O.fill === 'wealth') return function (i) { var w = map.wealth ? map.wealth[i] : 0.5; return w < 0.5 ? mix([150, 50, 60], [215, 190, 120], w * 2) : mix([215, 190, 120], [110, 210, 160], (w - 0.5) * 2); };
      if (O.fill === 'traffic') { var lm = Math.log(1 + (map.flowMax || 1)); return function (i) { var t = map.flow ? Math.log(1 + map.flow[i]) / lm : 0; return mix([40, 50, 90], [255, 200, 60], WM.clamp(t, 0, 1)); }; }
      if (O.fill === 'services') { var us = map.util ? Object.keys(map.util).map(function (k) { return map.util[k]; }) : []; return function (i) { if (!us.length) return [120, 120, 120]; var n = 0; us.forEach(function (u) { if (u.served[i]) n++; }); var t = n / us.length; return t === 0 ? [170, 60, 60] : mix([210, 160, 80], [90, 190, 230], t); }; }
      if (O.fill === 'neighbourhoods') return function (i) { var k = map.nbh ? map.nbh[i] : -1; if (k < 0) return [90, 90, 90]; return hex(PAL[(k * 5 + 2) % PAL.length]); };
      if (O.fill === 'material') return function (i) { return ROOF[MP.style(M, map, i).key] || [150, 140, 120]; };
      return null;
    });
  }
  var view = { s: 1, ox: 0, oy: 0 }, base = null;
  function line(c, pts, smooth) { var p = smooth ? WM.Geom.chaikin(pts, 2, false) : pts; c.beginPath(); p.forEach(function (q, j) { var x = view.ox + q[0] * view.s, y = view.oy + q[1] * view.s; if (j) c.lineTo(x, y); else c.moveTo(x, y); }); }
  /* ---------- the plan (plan.js): blocks between the streets, lots and buildings close in, squares, parks, fields, walls ---------- */
  function planOn(M, map) { return O.draw === 'plan' && MP.planOf && map && map.form === 'terrain' && !map.section ? MP.planOf(M, map) : null; }
  function polyPath(c, P) { c.beginPath(); for (var k = 0; k < P.length; k++) { var x = view.ox + P[k][0] * view.s, y = view.oy + P[k][1] * view.s; if (k) c.lineTo(x, y); else c.moveTo(x, y); } c.closePath(); }
  var INK = { block: [228, 218, 196], bld: [196, 182, 156], big: [170, 156, 132], line: '#2b241c', park: [208, 216, 184], square: [236, 228, 208], garden: [216, 222, 192], yard: [230, 222, 202] };
  var CROP = [[196, 182, 112], [176, 170, 92], [150, 162, 84], [210, 194, 134]], CROP_INK = [[232, 226, 198], [224, 222, 190], [218, 220, 188], [236, 228, 202]];
  // a sign's least width in pixels: on the surface nothing is drawn wider than it is (a thin thing is a faint line)
  function mnp(v) { return O && O.surface ? Math.min(v, 0.35) : v; }
  function drawPlan(c, M, map, PL, STA, yr, cw, ch) {
    var s = view.s, cm = map.cellM, ink = O.ink, fc = ink ? null : fillFor(M, map), f0 = ST.get(M, 'founded') || 0, pxM = s / cm, GR = MP.ground(map);
    var vx0 = O.box[0], vy0 = O.box[1], vx1 = O.box[2], vy1 = O.box[3], mg = Math.max(PL.sp, PL.spF) * 1.8, GND = O.part !== 'marks', MRK = O.part !== 'ground', SURF = !!O.surface;
    var showB = O.layers.buildings && pxM * 7 >= 2.2, t0 = Date.now(), pending = false, budget = O.part === 'ground' ? 1e9 : 60;
    // on the planet's surface the blocks are paved by technology and, seen from too far for the buildings, take on
    // the colour of their roofs
    var PAVE = [[176, 160, 130], [176, 160, 130], [172, 166, 152], [150, 150, 148], [160, 164, 170], [160, 164, 170]][WM.clamp(PL.tl, 0, 5)];
    var rgb = function (a, al) { return al !== undefined ? 'rgba(' + Math.round(a[0]) + ',' + Math.round(a[1]) + ',' + Math.round(a[2]) + ',' + al + ')' : 'rgb(' + Math.round(a[0]) + ',' + Math.round(a[1]) + ',' + Math.round(a[2]) + ')'; };
    var colAt = function (cell) { var k = map.foot[cell]; if (!fc || k < 0 || !fc[k]) return null; return typeof fc[k] === 'function' ? fc[k](cell) : fc[k]; };
    // the blocks reaching the view, by their own bounds (a great block can reach far from its middle)
    var bbOf = function (p) { if (p._bb) return p._bb; var P = p.shape && p.shape.length >= 3 ? p.shape : p.poly || [[p.x, p.y]], b = [1e9, 1e9, -1e9, -1e9]; P.forEach(function (q) { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); }); return (p._bb = b); };
    var inBox = function (p) { var b = bbOf(p); return b[2] > vx0 - 1 && b[0] < vx1 + 1 && b[3] > vy0 - 1 && b[1] < vy1 + 1; };
    var vis = PL.blocks.filter(function (p) { return p.use && inBox(p); }); void mg;
    // a block's buildings: made now, or (painting the surface's tiles, O.defer) asked for in the background and drawn
    // when the tiles over it are made again, so a view never waits on them
    var bldOf = function (p) { if (p.bld) return p.bld; if (O.defer) { O.defer(p); pending = true; return null; } if (Date.now() - t0 > budget) { pending = true; return null; } return MP.planBuildingsOf(M, map, p); };
    var stOf = function (p) { return p.kind === 'farm' ? (yr && yr < f0 ? 0 : 1) : STA[p.cell]; };
    // close in, a great block is drawn as its parts, and only the parts in view are ever laid out
    if (showB) { var vx = []; vis.forEach(function (p) { if (!p.bld && !p.parts && p.use !== 'farm') bldOf(p); if (p.parts) p.parts.forEach(function (q) { if (inBox(q)) vx.push(q); }); else vx.push(p); }); vis = vx; }
    var roofCache = {}, roofOf = function (cell) { if (roofCache[cell] === undefined) roofCache[cell] = ROOF[MP.style(M, map, cell).key] || [150, 140, 120]; return roofCache[cell]; };
    // the ground of each block: built land between its streets, or fields in strips; over the surface's own ground
    // only the data fill is drawn, and only when one is chosen
    if (!GND) {
      if (fc) vis.forEach(function (p) { var P = p.shape && p.shape.length >= 3 ? p.shape : p.poly, st = stOf(p), fcc = colAt(p.cell); if (!P || P.length < 3 || !st || !fcc || p.use === 'farm') return; polyPath(c, P); c.fillStyle = rgb(fcc, 0.55); c.fill(); });
    } else vis.forEach(function (p) {
      var P = p.shape && p.shape.length >= 3 ? p.shape : p.poly, st = stOf(p); if (!P || P.length < 3 || !st) return;
      if (p.use === 'farm') {
        if (!O.layers.fields) return; var B0 = s >= 2.5 ? bldOf(p) : null;
        if (B0 && p.strips) p.strips.forEach(function (sp2, k) { polyPath(c, sp2.pts); c.fillStyle = rgb((ink ? CROP_INK : CROP)[sp2.crop], ink ? 1 : 0.55); c.fill(); if (s >= 5) { c.strokeStyle = ink ? 'rgba(43,36,28,.35)' : 'rgba(90,70,30,.45)'; c.lineWidth = 0.6; c.stroke(); } void k; });
        else { polyPath(c, P); c.fillStyle = rgb(ink ? CROP_INK[0] : CROP[0], ink ? 1 : 0.4); c.fill(); }
        return;
      }
      var sq = p.use === 'market' || p.use === 'civic', base = ink ? (p.use === 'park' ? INK.park : sq ? INK.square : INK.block) : p.use === 'park' ? [112, 146, 88] : sq ? [204, 192, 164] : null;
      // on the surface a block's ground is what lies between its buildings: yards and gardens where it is thinly
      // built (a village is green between its houses), paving where it is close built
      if (!base && SURF) { if (showB) bldOf(p); var cv = p.cover !== undefined ? p.cover : 0.6, yard = PL.tl <= 1 ? [118, 120, 80] : [100, 124, 76]; base = showB ? mix(yard, PAVE, WM.clamp((cv - 0.12) / 0.45, 0, 1)) : mix(roofOf(p.cell), mix(yard, PAVE, WM.clamp((cv - 0.12) / 0.45, 0, 1)), 0.35); }
      if (!base) { var fcc = colAt(p.cell); base = fcc ? mix([206, 196, 172], fcc, 0.6) : [206, 196, 172]; }
      if (st === 2) base = mix(base, [64, 28, 16], 0.6); else if (st === 3) base = mix(base, [90, 90, 90], 0.45);
      if (O.layers.terrain && GR && !SURF) { var shd = WM.clamp(GR.shadeAt(p.x, p.y), 0.7, 1.25), kk = ink ? 0.9 + 0.1 * shd : 0.8 + 0.2 * shd; base = base.map(function (v) { return Math.min(255, v * kk); }); }
      polyPath(c, P); c.fillStyle = rgb(base); c.fill();
      if (s >= 5) { c.strokeStyle = ink ? 'rgba(43,36,28,.45)' : 'rgba(30,22,14,.4)'; c.lineWidth = ink ? 0.8 : 0.6; c.stroke(); }
    });
    // the water's edge: quays along the docks, piers and jetties out into the water
    if (GND) vis.forEach(function (p) {
      if (!stOf(p)) return;
      if (s >= 2.5 && !p.bld && (p.use === 'docks' || p.use === 'port' || p.use === 'market')) bldOf(p);
      if (p.quay && s >= 2) { c.beginPath(); p.quay.forEach(function (e) { c.moveTo(view.ox + e[0][0] * s, view.oy + e[0][1] * s); c.lineTo(view.ox + e[1][0] * s, view.oy + e[1][1] * s); }); c.strokeStyle = ink ? INK.line : PL.tl <= 1 ? '#7a6044' : '#8f8a80'; c.lineWidth = Math.max(mnp(1.5), 2.5 / cm * s); c.lineCap = 'butt'; c.stroke(); }
      if (p.piers && s >= 2.5) p.piers.forEach(function (q) { polyPath(c, q); c.fillStyle = ink ? '#e8dfc8' : PL.tl <= 1 ? '#a6855a' : PL.tl === 2 ? '#bdb39c' : '#b9bdc2'; c.fill(); c.strokeStyle = ink ? INK.line : 'rgba(30,22,14,.8)'; c.lineWidth = 0.8; c.stroke(); });
    });
    // close in: lots and buildings, gardens and yards, trees, stalls and the market cross
    if (GND && (showB || s >= 4)) vis.forEach(function (p) {
      var st = stOf(p); if (!st || p.use === 'farm' && !showB) return;
      var B = (showB || p.use === 'park' || p.use === 'market') ? bldOf(p) : null; if (!B) return;
      if (p.trees && (showB || s >= 4)) p.trees.forEach(function (t) { var tx = view.ox + t[0] * s, ty = view.oy + t[1] * s, tr = Math.max(mnp(1.2), t[2] * s); c.beginPath(); c.arc(tx, ty, tr, 0, 2 * Math.PI); c.fillStyle = ink ? 'rgba(150,168,120,.9)' : 'rgba(62,104,52,.9)'; c.fill(); c.strokeStyle = ink ? 'rgba(43,36,28,.55)' : 'rgba(20,40,16,.6)'; c.lineWidth = 0.6; c.stroke(); });
      if (p.monument && (showB || s >= 4)) { var mx = view.ox + p.monument.x * s, my = view.oy + p.monument.y * s, mr = Math.max(mnp(2), p.monument.r * s); c.beginPath(); c.arc(mx, my, mr, 0, 2 * Math.PI); c.fillStyle = p.monument.kind === 'fountain' || p.monument.kind === 'well' ? (ink ? '#b8ccd4' : '#7fb8d8') : (ink ? '#9a8c74' : '#d8c9a0'); c.fill(); c.strokeStyle = ink ? INK.line : '#2a2018'; c.lineWidth = 1; c.stroke(); }
      if (!showB) return;
      var pShade = GR && !SURF ? (ink ? 0.94 + 0.06 * WM.clamp(GR.shadeAt(p.x, p.y), 0.7, 1.25) : 0.86 + 0.14 * WM.clamp(GR.shadeAt(p.x, p.y), 0.7, 1.25)) : 1;
      if (p.curtain) { polyPath(c, p.curtain); c.strokeStyle = ink ? INK.line : 'rgba(52,38,26,.95)'; c.lineWidth = Math.max(mnp(1.5), (PL.wall ? PL.wall.thickM : 3) / cm * s); c.stroke(); p.curtain.forEach(function (q) { c.beginPath(); c.arc(view.ox + q[0] * s, view.oy + q[1] * s, Math.max(mnp(2), 3.5 / cm * s), 0, 2 * Math.PI); c.fillStyle = ink ? '#8a7c66' : '#6a5440'; c.fill(); c.stroke(); }); }
      B.forEach(function (b, bi) {
        var bs = !yr ? (b.empty ? 3 : 1) : b.cell >= 0 && map.foot[b.cell] >= 0 ? MP.stateAt(map, b.cell, yr) : (yr < f0 ? 0 : 1); if (!bs || (yr && b.built > yr)) return;
        var sel = O.sel && O.sel.kind === 'bldg' && O.sel.id === p.id + ':' + bi;
        if (b.use === 'garden' || b.use === 'yard' || b.use === 'scrub') { if (pxM * 6 < 2 || bs !== 1) return; polyPath(c, b.pts); c.fillStyle = ink ? rgb(b.use === 'yard' ? INK.yard : INK.garden) : b.use === 'garden' ? 'rgba(110,150,80,.5)' : b.use === 'scrub' ? 'rgba(96,118,70,.55)' : 'rgba(150,135,110,.4)'; c.fill(); return; }
        if (bs === 2) { polyPath(c, b.pts); c.fillStyle = 'rgba(64,28,16,.75)'; c.fill(); return; }
        if (bs === 3) { polyPath(c, b.pts); c.strokeStyle = ink ? 'rgba(43,36,28,.7)' : 'rgba(30,30,30,.8)'; c.lineWidth = 0.8; c.setLineDash([2, 2]); c.stroke(); c.setLineDash([]); return; }
        var big = /temple|keep|civic|chapel/.test(b.use), col;
        if (ink) col = big ? INK.big : INK.bld;
        else { var rf = roofOf(b.cell >= 0 && map.foot[b.cell] >= 0 ? b.cell : p.cell); col = O.fill === 'material' ? rf : LOTCOL[b.use] ? mix(rf, LOTCOL[b.use], 0.55) : rf; }
        if (O.layers.terrain && pShade !== 1) col = col.map(function (v) { return Math.min(255, v * pShade); }); // the slope it stands on, lit as the ground is
        if (!ink && b.floors && pxM * 8 > 6) { var o = Math.min(4, 0.6 + b.floors * 0.45); c.save(); c.translate(o, o); polyPath(c, b.pts); c.fillStyle = 'rgba(0,0,0,.32)'; c.fill(); c.restore(); }
        polyPath(c, b.pts); c.fillStyle = rgb(col); c.fill();
        if (pxM * 6 >= 3) { c.strokeStyle = sel ? '#ffffff' : ink ? INK.line : 'rgba(20,14,10,.6)'; c.lineWidth = sel ? 2.2 : ink ? (pxM > 0.5 ? 1 : 0.7) : 0.7; c.stroke(); }
        if (big && ink && pxM * 10 > 8 && b.pts.length === 4) { var ce = [b.x, b.y]; c.beginPath(); c.moveTo(view.ox + b.pts[0][0] * s, view.oy + b.pts[0][1] * s); c.lineTo(view.ox + b.pts[2][0] * s, view.oy + b.pts[2][1] * s); c.moveTo(view.ox + b.pts[1][0] * s, view.oy + b.pts[1][1] * s); c.lineTo(view.ox + b.pts[3][0] * s, view.oy + b.pts[3][1] * s); c.strokeStyle = 'rgba(43,36,28,.5)'; c.lineWidth = 0.7; c.stroke(); void ce; }
      });
    });
    // enclaves: the perimeter of each high-security compound, broken only at its gates
    if (GND && O.layers.walls && s >= 1.5) vis.forEach(function (p) {
      var E = p.enclave; if (!E || !stOf(p) || !p.poly) return; var P = p.poly, n = P.length, gw = Math.max(6, 14 / cm * s) / s;
      c.beginPath();
      E.edges.forEach(function (k) { var A = P[k], B = P[(k + 1) % n], len = Math.hypot(B[0] - A[0], B[1] - A[1]); if (len < 1e-6) return;
        if (E.gates.indexOf(k) >= 0 && len > gw * 1.5) { var t0 = 0.5 - gw / 2 / len, t1 = 0.5 + gw / 2 / len; c.moveTo(view.ox + A[0] * s, view.oy + A[1] * s); c.lineTo(view.ox + (A[0] + (B[0] - A[0]) * t0) * s, view.oy + (A[1] + (B[1] - A[1]) * t0) * s); c.moveTo(view.ox + (A[0] + (B[0] - A[0]) * t1) * s, view.oy + (A[1] + (B[1] - A[1]) * t1) * s); c.lineTo(view.ox + B[0] * s, view.oy + B[1] * s); }
        else { c.moveTo(view.ox + A[0] * s, view.oy + A[1] * s); c.lineTo(view.ox + B[0] * s, view.oy + B[1] * s); } });
      c.lineCap = 'butt';
      if (E.kind === 'fence') { c.setLineDash([4, 2]); c.strokeStyle = ink ? 'rgba(43,36,28,.85)' : 'rgba(225,232,240,.95)'; c.lineWidth = Math.max(mnp(1.2), 0.6 / cm * s); c.stroke(); c.setLineDash([]); }
      else { c.strokeStyle = ink ? INK.line : 'rgba(60,44,30,.95)'; c.lineWidth = Math.max(mnp(1.6), (E.kind === 'palisade' ? 1.2 : 2.2) / cm * s); c.stroke(); }
    });
    // district boundaries run down the middle of the streets between blocks of different districts
    if (MRK && O.layers.boundary) {
      c.strokeStyle = ink ? 'rgba(43,36,28,.75)' : 'rgba(0,0,0,.7)'; c.lineWidth = Math.max(1.2, s * 0.1); c.setLineDash(ink ? [5, 3] : []); c.beginPath();
      vis.forEach(function (p) { if (p.kind !== 'urban' || !p.raw || !stOf(p)) return; for (var k = 0; k < p.raw.length; k++) { var A = p.raw[k], Bq = p.raw[(k + 1) % p.raw.length], o = p.nbOf(A[2]); if (!o || o.id < p.id || o.district === p.district) continue; c.moveTo(view.ox + A[0] * s, view.oy + A[1] * s); c.lineTo(view.ox + Bq[0] * s, view.oy + Bq[1] * s); } });
      c.stroke(); c.setLineDash([]);
    }
    // the selected block
    if (MRK && O.sel && (O.sel.kind === 'block' || O.sel.kind === 'bldg')) { var sp0 = MP.planBlock(PL, String(O.sel.id).split(':')[0]); if (sp0 && (sp0.shape || sp0.poly)) { polyPath(c, sp0.shape && sp0.shape.length >= 3 ? sp0.shape : sp0.poly); c.strokeStyle = O.sel.kind === 'block' ? '#ffffff' : 'rgba(255,255,255,.55)'; c.lineWidth = O.sel.kind === 'block' ? 2.4 : 1.2; c.stroke(); } }
    // big views fill in over a few frames, so the map stays responsive
    if (pending) O.pending = true;
  }
  // the plan's wall: curtains between towers, gatehouses on the roads, water gates on the rivers
  function drawPlanWall(c, map, PL, yr, cw, ch) {
    var Wl = PL.wall, s = view.s, cm = map.cellM, ink = O.ink, up = !yr ? !Wl.demolished : yr >= (Wl.built || 0) && (!Wl.demolished || yr < Wl.demolished);
    if (yr && yr < (Wl.built || 0)) return;
    var th = Math.max(Wl.fence ? 1.2 : 2, Wl.thickM / cm * s), dark = ink ? '#1f1812' : 'rgba(52,38,26,.97)';
    var path = function () { c.beginPath(); Wl.lines.forEach(function (L) { L.forEach(function (q, k) { var x = view.ox + q[0] * s, y = view.oy + q[1] * s; if (k) c.lineTo(x, y); else c.moveTo(x, y); }); if (L.closed) c.closePath(); }); };
    if (!up) { path(); c.setLineDash([6, 5]); c.strokeStyle = ink ? 'rgba(43,36,28,.45)' : 'rgba(242,226,176,.5)'; c.lineWidth = Math.max(mnp(1.2), th * 0.5); c.stroke(); c.setLineDash([]); return; }
    // openings at the gates: the curtain is cut away where the road passes
    c.save(); c.beginPath(); c.rect(view.ox + (O.box[0] - 50) * s, view.oy + (O.box[1] - 50) * s, (O.box[2] - O.box[0] + 100) * s, (O.box[3] - O.box[1] + 100) * s); Wl.gates.forEach(function (gt) { if (gt.kind === 'water') return; var gx = view.ox + gt.x * s, gy = view.oy + gt.y * s, r = Math.max(3, Wl.gateR * s * 0.5); c.moveTo(gx + r, gy); c.arc(gx, gy, r, 0, 2 * Math.PI); }); c.clip('evenodd');
    path(); c.lineJoin = 'round'; c.lineCap = 'butt';
    if (Wl.fence) { c.setLineDash([th * 3, th * 2]); c.strokeStyle = ink ? 'rgba(43,36,28,.85)' : 'rgba(200,210,220,.95)'; c.lineWidth = th; c.stroke(); c.setLineDash([]); }
    else { if (!ink) { c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = th + 2.5; c.stroke(); } c.strokeStyle = dark; c.lineWidth = th; c.stroke(); }
    c.restore();
    var tr = Wl.palisade ? Math.max(mnp(1.8), 2.5 / cm * s) : Math.max(mnp(2.2), (Wl.fence ? 3 : 4.5) / cm * s, th * 0.9);
    Wl.towers.forEach(function (t) { var x = view.ox + t[0] * s, y = view.oy + t[1] * s; c.beginPath(); if (Wl.palisade || Wl.fence) c.rect(x - tr, y - tr, 2 * tr, 2 * tr); else c.arc(x, y, tr, 0, 2 * Math.PI); c.fillStyle = ink ? '#8a7c66' : Wl.fence ? '#c8d2dc' : '#6a5440'; c.fill(); c.strokeStyle = dark; c.lineWidth = 1; c.stroke(); });
    Wl.gates.forEach(function (gt, gi) {
      var x = view.ox + gt.x * s, y = view.oy + gt.y * s, ux = Math.cos(gt.ang), uy = Math.sin(gt.ang), half = Math.max(4, Wl.gateR * s), depth = Math.max(3, th * 1.4), sel = O.sel && O.sel.kind === 'gate' && O.sel.id === gi;
      if (gt.kind === 'water') { c.beginPath(); c.moveTo(x - ux * half, y - uy * half); c.lineTo(x + ux * half, y + uy * half); c.strokeStyle = ink ? '#6f8ea0' : '#9fd3ff'; c.lineWidth = th + 1.5; c.stroke(); c.strokeStyle = sel ? '#fff' : dark; c.lineWidth = 1; c.setLineDash([2, 2]); c.stroke(); c.setLineDash([]); return; }
      // the gatehouse: two towers either side of the road through the wall
      [-1, 1].forEach(function (sg) { var gx = x + ux * half * 0.75 * sg, gy = y + uy * half * 0.75 * sg; c.save(); c.translate(gx, gy); c.rotate(gt.ang); c.beginPath(); c.rect(-half * 0.35, -depth, half * 0.7, depth * 2); c.fillStyle = ink ? '#8a7c66' : '#f2e2b0'; c.fill(); c.strokeStyle = sel ? '#ffffff' : dark; c.lineWidth = sel ? 2 : 1.1; c.stroke(); c.restore(); });
    });
  }
  /* ---------- the plan's ground (ground.js): smooth relief, shores, rivers, contours and roads that grow ---------- */
  // the ground at four pixels to the cell, each pixel's colour and slope taken between the cell centres, so the
  // terrain reads as a surface, not as squares
  // a set of closed loops as one path (cell units)
  function loopsPath(c, Ls) { var s = view.s; c.beginPath(); Ls.forEach(function (P) { P.forEach(function (q, k) { var x = view.ox + q[0] * s, y = view.oy + q[1] * s; if (k) c.lineTo(x, y); else c.moveTo(x, y); }); c.closePath(); }); }
  // neighbourhoods on the plan: their bounds run down the streets between blocks of one district, the selected one lit
  function planNbh(c, M, map, PL, STA) {
    var s = view.s, nbOf = function (p) { return p.cell >= 0 && map.nbh ? map.nbh[p.cell] : -1; }, nk = O.sel && O.sel.kind === 'nb' ? (M.ent.neighbourhoods || []).findIndex(function (n) { return n.id === O.sel.id; }) : -1;
    c.save(); c.setLineDash([3, 3]); c.strokeStyle = 'rgba(255,255,255,.6)'; c.lineWidth = 1; c.beginPath();
    PL.blocks.forEach(function (p) { if (p.kind !== 'urban' || !STA[p.cell] || nbOf(p) < 0) return; for (var k = 0; k < p.raw.length; k++) { var A = p.raw[k], B = p.raw[(k + 1) % p.raw.length], o = p.nbOf(A[2]); if (!o || o.id < p.id || o.district !== p.district || nbOf(o) < 0 || nbOf(o) === nbOf(p)) continue; c.moveTo(view.ox + A[0] * s, view.oy + A[1] * s); c.lineTo(view.ox + B[0] * s, view.oy + B[1] * s); } });
    c.stroke(); c.restore();
    if (nk >= 0) { c.fillStyle = 'rgba(255,255,255,.18)'; PL.blocks.forEach(function (p) { if (p.kind === 'urban' && nbOf(p) === nk) { polyPath(c, p.raw); c.fill(); } }); }
  }
  // a levee on the plan: along the river banks of the blocks it guards
  function planLevee(c, map, PL) {
    var s = view.s, g = PL.graph, on = {}; map.levee.cells.forEach(function (q) { on[q] = 1; });
    c.strokeStyle = 'rgba(120,90,50,.95)'; c.lineWidth = Math.max(mnp(1.5), 3 / map.cellM * s); c.lineCap = 'round'; c.beginPath();
    g.E.forEach(function (e) { if (e.cls !== 'river') return; var mx = (g.NX[e.a] + g.NX[e.b]) / 2, my = (g.NY[e.a] + g.NY[e.b]) / 2, hit = false; for (var oy = -1; oy <= 1 && !hit; oy++) for (var ox = -1; ox <= 1 && !hit; ox++) { var x = Math.floor(mx) + ox, y = Math.floor(my) + oy; if (x >= 0 && y >= 0 && x < map.W && y < map.H && on[y * map.W + x]) hit = true; } if (!hit) return; c.moveTo(view.ox + g.NX[e.a] * s, view.oy + g.NY[e.a] * s); c.lineTo(view.ox + g.NX[e.b] * s, view.oy + g.NY[e.b] * s); });
    c.stroke();
  }
  var pbCache = null;
  function planBase(M, map, STA, yr) {
    var key = [O.ink ? 1 : 0, yr || 0, O.layers.terrain, O.layers.fields, O.fill].join('|');
    if (pbCache && pbCache.map === map && pbCache.M === M && pbCache.key === key) return pbCache.cv;
    var W = map.W, H = map.H, N = W * H, K = 4, G = MP.ground(map), col = new Float32Array(N * 3), i, ink = !!O.ink;
    var BEACH = ink ? [236, 230, 210] : [206, 194, 154], BANK = ink ? [232, 228, 208] : [150, 152, 116];
    for (i = 0; i < N; i++) { var cc = map.water[i] ? (map.water[i] === 2 || map.water[i] === 3 ? BANK : BEACH) : cellColour(M, map, i, null, 1, yr ? STA[i] : -1); col[i * 3] = cc[0]; col[i * 3 + 1] = cc[1]; col[i * 3 + 2] = cc[2]; }
    var cv = document.createElement('canvas'); cv.width = W * K; cv.height = H * K;
    var ctx = cv.getContext('2d'), img = ctx.createImageData(W * K, H * K), d = img.data, gxA = G.gxA, gyA = G.gyA, sh = !!O.layers.terrain;
    var XA = new Int32Array(W * K), XB = new Int32Array(W * K), TX = new Float32Array(W * K);
    for (var px = 0; px < W * K; px++) { var fx = (px + 0.5) / K - 0.5, x0 = Math.floor(fx); XA[px] = Math.max(0, Math.min(W - 1, x0)); XB[px] = Math.max(0, Math.min(W - 1, x0 + 1)); TX[px] = fx - x0; }
    for (var py = 0; py < H * K; py++) {
      var fy = (py + 0.5) / K - 0.5, y0 = Math.floor(fy), ty = fy - y0, ya = Math.max(0, Math.min(H - 1, y0)) * W, yb = Math.max(0, Math.min(H - 1, y0 + 1)) * W;
      for (px = 0; px < W * K; px++) {
        var tx = TX[px], a = ya + XA[px], b = ya + XB[px], c2 = yb + XA[px], e2 = yb + XB[px], w0 = (1 - tx) * (1 - ty), w1 = tx * (1 - ty), w2 = (1 - tx) * ty, w3 = tx * ty;
        var r = col[a * 3] * w0 + col[b * 3] * w1 + col[c2 * 3] * w2 + col[e2 * 3] * w3, g2 = col[a * 3 + 1] * w0 + col[b * 3 + 1] * w1 + col[c2 * 3 + 1] * w2 + col[e2 * 3 + 1] * w3, bl = col[a * 3 + 2] * w0 + col[b * 3 + 2] * w1 + col[c2 * 3 + 2] * w2 + col[e2 * 3 + 2] * w3;
        if (sh) { var s0 = G.shade(gxA[a] * w0 + gxA[b] * w1 + gxA[c2] * w2 + gxA[e2] * w3, gyA[a] * w0 + gyA[b] * w1 + gyA[c2] * w2 + gyA[e2] * w3); s0 = ink ? 0.84 + 0.16 * s0 : (s0 < 0.6 ? 0.6 : s0 > 1.3 ? 1.3 : s0); r *= s0; g2 *= s0; bl *= s0; }
        var o = (py * W * K + px) * 4; d[o] = r; d[o + 1] = g2; d[o + 2] = bl; d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    pbCache = { map: map, M: M, key: key, cv: cv };
    return cv;
  }
  function planContours(c, map, G) {
    var s = view.s, N = map.W * map.H, lo = 1e9, hi = -1e9, i, ink = O.ink;
    for (i = 0; i < N; i++) if (!map.water[i]) { lo = Math.min(lo, map.elev[i]); hi = Math.max(hi, map.elev[i]); }
    var iv = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500].filter(function (v) { return (hi - lo) / v <= (s >= 8 ? 30 : 18); })[0] || 1000, L = G.contours(iv);
    var pth = function (P) { P.forEach(function (q, k) { var x = view.ox + q[0] * s, y = view.oy + q[1] * s; if (k) c.lineTo(x, y); else c.moveTo(x, y); }); if (P.closed) c.closePath(); };
    c.lineJoin = 'round'; c.lineCap = 'round';
    c.beginPath(); L.forEach(function (P) { if (!P.index) pth(P); }); c.strokeStyle = ink ? 'rgba(120,88,52,.38)' : 'rgba(46,34,22,.26)'; c.lineWidth = 0.8; c.stroke();
    c.beginPath(); L.forEach(function (P) { if (P.index) pth(P); }); c.strokeStyle = ink ? 'rgba(120,88,52,.62)' : 'rgba(46,34,22,.46)'; c.lineWidth = 1.3; c.stroke();
    // heights on the index contours, read uphill
    if (s >= 4) {
      var n = 0, cw = c.canvas.width, ch = c.canvas.height; c.font = '9px "IBM Plex Mono", monospace'; c.textAlign = 'center'; c.textBaseline = 'middle';
      L.forEach(function (P) { if (!P.index || P.length < 30 || n > 60) return; var m = P.length >> 1, a = P[m - 2], b = P[m + 2], x = view.ox + P[m][0] * s, y = view.oy + P[m][1] * s; if (x < 0 || y < 0 || x > cw || y > ch) return; var ang = Math.atan2(b[1] - a[1], b[0] - a[0]); if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI; n++;
        c.save(); c.translate(x, y); c.rotate(ang); c.lineWidth = 3; c.strokeStyle = ink ? 'rgba(244,239,226,.9)' : 'rgba(230,224,206,.75)'; c.strokeText(P.z + ' m', 0, 0); c.fillStyle = ink ? 'rgba(110,80,48,.95)' : 'rgba(46,34,22,.85)'; c.fillText(P.z + ' m', 0, 0); c.restore(); });
    }
    map._contour = iv;
  }
  function planWater(c, map, G) {
    var s = view.s, ink = O.ink, W = map.W, H = map.H;
    var loops = function (Ls) { c.beginPath(); Ls.forEach(function (P) { P.forEach(function (q, k) { var x = view.ox + q[0] * s, y = view.oy + q[1] * s; if (k) c.lineTo(x, y); else c.moveTo(x, y); }); c.closePath(); }); };
    c.save(); c.beginPath(); c.rect(view.ox, view.oy, W * s, H * s); c.clip();
    var WL = G.waterLoops();
    if (WL.length) {
      loops(WL); c.fillStyle = ink ? '#bccfd6' : '#3f7ba6'; c.fill('evenodd');
      // the shallows along the shore, then the shore line
      c.save(); loops(WL); c.clip('evenodd'); loops(WL); c.lineJoin = 'round';
      c.strokeStyle = ink ? 'rgba(43,36,28,.10)' : 'rgba(120,180,215,.32)'; c.lineWidth = Math.max(6, s * 1.4); c.stroke();
      c.strokeStyle = ink ? 'rgba(43,36,28,.16)' : 'rgba(150,205,230,.42)'; c.lineWidth = Math.max(3, s * 0.55); c.stroke(); c.restore();
      loops(WL); c.strokeStyle = ink ? 'rgba(43,36,28,.85)' : 'rgba(26,44,62,.75)'; c.lineWidth = ink ? 1.1 : 1; c.stroke();
    }
    var ML = G.marshLoops();
    if (ML.length) {
      loops(ML); c.fillStyle = ink ? 'rgba(176,196,180,.55)' : 'rgba(72,112,98,.55)'; c.fill('evenodd');
      if (s >= 3) { c.save(); loops(ML); c.clip('evenodd'); var st = Math.max(7, s * 0.7); c.beginPath(); for (var y = view.oy % st; y < view.oy + H * s; y += st) for (var x = view.ox % st + ((Math.round(y / st) & 1) ? st / 2 : 0); x < view.ox + W * s; x += st) { c.moveTo(x - st * 0.22, y); c.lineTo(x + st * 0.22, y); } c.strokeStyle = ink ? 'rgba(43,36,28,.45)' : 'rgba(26,60,40,.55)'; c.lineWidth = 1; c.stroke(); c.restore(); }
    }
    G.rivers.forEach(function (rv) {
      if (!rv.pts || rv.pts.length < 2) return; var wd = Math.max(rv.water ? 1.8 : 1.1, (rv.widthM || 4) / map.cellM * s);
      line(c, rv.pts, false); c.lineCap = 'round'; c.lineJoin = 'round';
      c.strokeStyle = ink ? 'rgba(43,36,28,.8)' : 'rgba(26,44,62,.7)'; c.lineWidth = wd + (ink ? 2 : 1.6); c.stroke();
      c.strokeStyle = ink ? '#bccfd6' : '#4886b4'; c.lineWidth = wd; c.stroke();
    });
    c.restore();
  }
  // a road's surface by technology: dirt, then setts or cobbles, then asphalt with pavements, then composite
  function roadSurf(it, tl, ink) {
    if (ink) return { edge: it.rural ? 'rgba(43,36,28,.55)' : 'rgba(43,36,28,.9)', fill: it.rural ? '#efe7d4' : '#f4efe2' };
    if (it.rural) return tl <= 1 ? { edge: 'rgba(110,84,50,.55)', fill: '#cbb487' } : tl === 2 ? { edge: 'rgba(90,80,64,.6)', fill: '#c6bba2' } : { edge: 'rgba(30,30,30,.7)', fill: '#5d6066' };
    if (tl <= 1) return { edge: 'rgba(96,72,44,.75)', fill: it.cl === 'main' ? '#e0cc9c' : '#d8c69e' };
    if (tl === 2) return { edge: 'rgba(60,52,42,.85)', fill: /main|arterial/.test(it.cl) ? '#d6ccb8' : '#cdc2ad' };
    if (tl === 3) return { edge: 'rgba(40,40,40,.7)', side: '#cfcac0', fill: /main|arterial/.test(it.cl) ? '#4c4f55' : '#5f6268' };
    return { edge: 'rgba(40,46,54,.7)', side: '#dde2e8', fill: /main|arterial/.test(it.cl) ? '#7a828c' : '#8a929b' };
  }
  // the roads as they stood in the year shown: each street only as far as the town had built along it, a main road
  // a country road until the town reached it, a bridge only once it was built (a ford or ferry before)
  function planRoads(c, M, map, PL, yr) {
    var L = MP.roadLines(M, map), s = view.s, cm = map.cellM, tl = PL.tl, ink = O.ink, Y = yr || Infinity, RW = MP.PLAN_RW, items = [], RK = { lane: -1, track: 0, grid: 1, street: 1, arterial: 2, main: 3 };
    var traf = O.fill === 'traffic' && !ink, lfm = Math.log(1 + (map.flowMax || 1));
    map.roads.forEach(function (r, ri) {
      var cl = yr && r.cls0 ? (r.chron ? r.cls : r.cls0) : r.cls; if (!RW[cl]) cl = 'street';
      // the boulevard laid on the line of the old walls runs where the plan's wall ran
      if (r.segs && !r.pts.length) { if (!yr || !r.since || r.since <= yr) { if (PL.wall) PL.wall.lines.forEach(function (Lw) { items.push({ pts: Lw.closed ? Lw.concat([Lw[0]]) : Lw, cl: cl, rural: false, r: r }); }); else items.push({ segs: r.segs, cl: cl, rural: false, r: r }); } return; }
      var l = L[ri]; if (!l) return; var run = null;
      var flush = function () { if (run && run.pts.length >= 2) items.push(run); run = null; };
      for (var k = 0; k < l.pts.length - 1; k++) {
        if (!(l.ex[k] <= Y && l.ex[k + 1] <= Y)) { flush(); continue; }
        var rural = !(l.up[k] <= Y && l.up[k + 1] <= Y), bi = l.bseg[k], key = (rural ? 'r' : 'u') + bi;
        if (!run || run.key !== key) { flush(); run = { key: key, pts: [l.pts[k]], cl: cl, rural: rural, br: bi >= 0 ? (r.bridges || [])[bi] || { kind: 'Bridge' } : bi === -2 ? { kind: 'Causeway' } : null, r: r }; }
        run.pts.push(l.pts[k + 1]);
      }
      flush();
    });
    // the local streets and lanes grown off the roads, each as far as it had been cut in the year shown
    (PL.streets || []).forEach(function (st) {
      var run = null; for (var k = 0; k < st.pts.length; k++) { if (st.ex[k] <= Y) { if (!run) run = { pts: [], cl: st.cls, rural: false, r: null, steps: st.steps }; run.pts.push(st.pts[k]); } else { if (run && run.pts.length >= 2) items.push(run); run = null; } }
      if (run && run.pts.length >= 2) items.push(run);
    });
    // the inner streets of the great blocks, laid out with their buildings (plan.js makeBuildings)
    var inner = function (p) { if (p.inSt) p.inSt.forEach(function (it) { if (it.ex <= Y) items.push({ pts: it.pts, cl: it.cl, rural: false, r: null, steps: it.steps }); }); if (p.parts) p.parts.forEach(inner); };
    (PL.blocks || []).forEach(inner);
    var sideM = tl >= 4 ? 4 : tl === 3 ? 3 : 0;
    // on the surface everything is at its true width (a street narrower than a pixel is a faint line, as from the air);
    // a plan drawn on its own keeps every street legible
    var widthPx = function (it) { var m = it.rural ? (tl >= 3 ? RW[it.cl][tl] * (it.cl === 'main' ? 0.8 : 0.6) : RW.track[tl] * (it.cl === 'main' ? 1.6 : 1.15)) : RW[it.cl][tl], mn = O.surface ? 0.35 : ({ main: 2.4, arterial: 1.9, street: 1.3, grid: 1.2, track: 1, lane: 0.8 }[it.cl] || 1.2) * (it.rural ? 0.75 : 1), w = Math.max(mn, m / cm * s); if (traf) w *= 0.6 + 1.6 * WM.clamp(Math.log(1 + ((it.r && it.r.flow) || 0)) / lfm, 0, 1); return w; };
    var path = function (it) { if (it.segs) { c.beginPath(); it.segs.forEach(function (e2) { c.moveTo(view.ox + e2[0] * s, view.oy + e2[1] * s); c.lineTo(view.ox + e2[2] * s, view.oy + e2[3] * s); }); } else line(c, it.pts, false); };
    // only the ways that reach the view (a great city has thousands; a tile shows a few)
    if (O.box) { var bx = O.box, mgn = 60 / cm, ptsBB = function (P) { if (P._bb) return P._bb; var b = [1e9, 1e9, -1e9, -1e9]; for (var q = 0; q < P.length; q++) { var v = P[q]; if (v[0] < b[0]) b[0] = v[0]; if (v[1] < b[1]) b[1] = v[1]; if (v[0] > b[2]) b[2] = v[0]; if (v[1] > b[3]) b[3] = v[1]; } return (P._bb = b); };
      items = items.filter(function (it) { if (!it.pts) return true; var b = ptsBB(it.pts); return b[2] > bx[0] - mgn && b[0] < bx[2] + mgn && b[3] > bx[1] - mgn && b[1] < bx[3] + mgn; }); }
    items.sort(function (a, b) { return (RK[a.cl] - RK[b.cl]) || ((a.rural ? 0 : 1) - (b.rural ? 0 : 1)); });
    var land = items.filter(function (it) { return !it.br; }), wet = items.filter(function (it) { return it.br; });
    c.lineCap = 'round'; c.lineJoin = 'round';
    land.forEach(function (it) { var w = widthPx(it), sf = roadSurf(it, tl, ink); path(it); c.strokeStyle = sf.edge; c.lineWidth = w + (sf.side ? 2 * sideM / cm * s : 0) + (O.surface ? Math.min(1.4, w * 0.3) : ink ? 1.8 : 1.4); c.stroke(); });
    if (sideM && !ink) land.forEach(function (it) { var sf = roadSurf(it, tl, ink); if (!sf.side) return; path(it); c.strokeStyle = sf.side; c.lineWidth = widthPx(it) + 2 * sideM / cm * s; c.stroke(); });
    land.forEach(function (it) { var sf = roadSurf(it, tl, ink); path(it); c.strokeStyle = traf ? 'rgb(' + mix([230, 220, 200], [255, 120, 40], WM.clamp(Math.log(1 + ((it.r && it.r.flow) || 0)) / lfm, 0, 1)).map(Math.round).join(',') + ')' : sf.fill; c.lineWidth = widthPx(it); c.stroke(); });
    // stepped lanes, where the ground is too steep for a cart: the map's sign for stairs, bars across the way
    land.forEach(function (it) { if (!it.steps) return; var w = widthPx(it); if (w < 2.5) return; path(it); c.lineCap = 'butt'; c.setLineDash([Math.max(0.8, w * 0.22), Math.max(1.4, w * 0.38)]); c.strokeStyle = ink ? 'rgba(43,36,28,.55)' : 'rgba(70,56,40,.5)'; c.lineWidth = w; c.stroke(); c.setLineDash([]); c.lineCap = 'round'; });
    // lane markings on the big roads of a modern town
    if (tl >= 3 && !ink && !traf) land.forEach(function (it) { if (!/^(main|arterial)$/.test(it.cl)) return; var w = widthPx(it); if (w < 7) return; path(it); c.setLineDash([Math.max(4, w * 0.8), Math.max(4, w * 0.8)]); c.strokeStyle = it.cl === 'main' ? 'rgba(240,210,90,.85)' : 'rgba(240,240,240,.7)'; c.lineWidth = Math.max(0.8, w * 0.06); c.stroke(); c.setLineDash([]); });
    // bridges, straight between their abutments; a ford or ferry before the bridge was built
    wet.forEach(function (it) {
      var w = widthPx(it), br = it.br, before = yr && br.since && yr < br.since; path(it);
      if (before || br.kind === 'Ford') { c.setLineDash([3, 3]); c.strokeStyle = ink ? 'rgba(43,36,28,.7)' : '#d8ecff'; c.lineWidth = Math.max(1.2, w * 0.7); c.stroke(); c.setLineDash([]); return; }
      c.lineCap = 'butt'; c.strokeStyle = ink ? INK.line : '#1b1b1b'; c.lineWidth = w + Math.max(mnp(3), 2.4 / cm * s); c.stroke();
      c.strokeStyle = ink ? '#f4efe2' : /Timber|Log/.test(br.kind || '') ? '#b08a5a' : /Stone/.test(br.kind || '') ? '#d6cbb2' : /Causeway/.test(br.kind || '') ? roadSurf(it, tl, ink).fill : '#a9b1ba'; c.lineWidth = w + Math.max(mnp(1), 1.2 / cm * s); c.stroke(); c.lineCap = 'round';
    });
  }
  /* ---------- the town, painted ---------- */
  /* Paint a settlement's map into a 2D context.
     o.view {ox, oy, s}: canvas pixel = ox + x * s for town-map cell x (the context's own transform applies on top)
     o.cw, o.ch: the canvas size in those pixels; o.box [x0, y0, x1, y1]: the cells in view (from cw and ch if omitted)
     o.surface: the ground is the planet's surface (no ground image, water or relief of its own: the surface draws them)
     o.part: 'ground' (the town as it stands: blocks, buildings, fields, roads, bridges, walls, rail, painted into the
       surface map's tiles), 'marks' (data fills, hazards, boundaries, places, facilities, labels, selection, drawn over
       the surface), or nothing for both
     o.layers, fill, ink, year, sel, edit, drag, draw ('plan' or 'cells'): what to show, as the settlement panel sets it
     Returns { pending } (true when buildings were left for a later paint to keep this one quick). */
  P.paint = function (c, M, map, o) {
    O = o; O.year = o.year || null; O.layers = o.layers || P.LAYERS; O.fill = o.fill || 'none'; O.draw = o.draw || 'plan'; O.pending = false;
    var cw = o.cw, ch = o.ch, SURF = !!o.surface, GND = o.part !== 'marks', MRK = o.part !== 'ground';
    view = o.view; O.box = o.box || [-view.ox / view.s, -view.oy / view.s, (cw - view.ox) / view.s, (ch - view.oy) / view.s];
    var map = M.ent.map; if (!map) { c.fillStyle = '#888'; c.font = '13px monospace'; c.fillText(M.ent.mapPending ? 'No map yet: the planet has not been simulated.' : 'No map: regenerate the districts and map.', 20, 30); return; }
    var W = map.W, H = map.H, N = W * H, i, dists = M.ent.districts || [], s = view.s;
    // base image at one pixel per cell, scaled up smoothly
    var PL = planOn(M, map); inkBase = !!(PL && O.ink);
    base = base || document.createElement('canvas'); base.width = W; base.height = H; var bc = base.getContext('2d'), img = bc.createImageData(W, H), fc = PL ? null : fillFor(M, map), yr = O.year, STA = new Int8Array(N);
    for (i = 0; i < N; i++) STA[i] = yr ? MP.stateAt(map, i, yr) : (map.foot[i] < 0 ? 0 : map.cond[i] ? 3 : 1);
    var shown = function (y0) { return !yr || !y0 || y0 <= yr; };
    for (i = 0; i < N; i++) {
      var x = i % W, y = (i / W) | 0, e = map.elev[i], ex = map.elev[i - (x > 0 ? 1 : 0)] - map.elev[i + (x < W - 1 ? 1 : 0)], ey = map.elev[i - (y > 0 ? W : 0)] - map.elev[i + (y < H - 1 ? W : 0)];
      var hs = WM.clamp(1 + (ex + ey) / (map.cellM * 2) * 0.9, 0.72, 1.22); void e;
      var col = cellColour(M, map, i, fc, hs, yr ? STA[i] : -1); img.data[i * 4] = col[0]; img.data[i * 4 + 1] = col[1]; img.data[i * 4 + 2] = col[2]; img.data[i * 4 + 3] = 255;
    }
    if (SURF) { /* the surface's own ground */ }
    else if (PL) { c.imageSmoothingEnabled = true; c.drawImage(planBase(M, map, STA, yr), view.ox, view.oy, W * s, H * s); }
    else { bc.putImageData(img, 0, 0); c.imageSmoothingEnabled = s < 9; c.drawImage(base, view.ox, view.oy, W * s, H * s); c.imageSmoothingEnabled = true; }
    // contours
    var GR = PL ? MP.ground(map) : null;
    if (PL && O.layers.contours && MRK && !SURF) planContours(c, map, GR);
    else if (O.layers.contours && map.form === 'terrain' && MRK && !SURF) {
      var lo = 1e9, hi = -1e9; for (i = 0; i < N; i++) if (!map.water[i]) { lo = Math.min(lo, map.elev[i]); hi = Math.max(hi, map.elev[i]); }
      var iv = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500].filter(function (v) { return (hi - lo) / v <= 18; })[0] || 1000;
      c.strokeStyle = 'rgba(40,30,20,.32)'; c.lineWidth = 0.8; c.beginPath();
      for (i = 0; i < N; i++) { var x1 = i % W, y1 = (i / W) | 0, a = Math.floor(map.elev[i] / iv); if (map.water[i]) continue;
        if (x1 < W - 1 && !map.water[i + 1] && Math.floor(map.elev[i + 1] / iv) !== a) { c.moveTo(view.ox + (x1 + 1) * s, view.oy + y1 * s); c.lineTo(view.ox + (x1 + 1) * s, view.oy + (y1 + 1) * s); }
        if (y1 < H - 1 && !map.water[i + W] && Math.floor(map.elev[i + W] / iv) !== a) { c.moveTo(view.ox + x1 * s, view.oy + (y1 + 1) * s); c.lineTo(view.ox + (x1 + 1) * s, view.oy + (y1 + 1) * s); } }
      c.stroke(); map._contour = iv;
    }
    // field furrows
    if (O.layers.fields && s >= 3 && !PL && GND && !SURF) { c.strokeStyle = 'rgba(120,96,40,.45)'; c.lineWidth = 0.7; c.beginPath(); for (i = 0; i < N; i++) if (map.field[i]) { var fx = view.ox + (i % W) * s, fy = view.oy + ((i / W) | 0) * s, o = hash((i / 37) | 0) < 0.5; for (var q = 0.25; q < 1; q += 0.33) { if (o) { c.moveTo(fx + q * s, fy); c.lineTo(fx + q * s, fy + s); } else { c.moveTo(fx, fy + q * s); c.lineTo(fx + s, fy + q * s); } } } c.stroke(); }
    // rivers as smooth lines (streams narrower than a cell show only here)
    if (SURF) { /* the surface draws its own water */ }
    else if (PL) planWater(c, map, GR);
    else (map.rivers || []).forEach(function (r) { c.strokeStyle = r.water ? 'rgba(70,140,200,.9)' : 'rgba(90,160,215,.95)'; c.lineWidth = Math.max(r.water ? 1.6 : 1.1, r.widthM / map.cellM * s * 0.9); c.lineCap = 'round'; c.lineJoin = 'round'; line(c, r.pts, true); c.stroke(); });
    // hazards
    if (!MRK) { /* hazards are marks */ }
    else if (O.layers.hazards && PL) [1, 2, 3, 4, 5].forEach(function (hz) { var Ls = GR.mask('hazard' + hz, function (q) { return map.hazard[q] === hz; }).loops(); if (!Ls.length) return; loopsPath(c, Ls); c.fillStyle = ['', 'rgba(80,160,255,.3)', 'rgba(255,120,60,.3)', 'rgba(255,220,80,.3)', 'rgba(255,80,40,.26)', 'rgba(170,220,255,.36)'][hz]; c.fill('evenodd'); c.strokeStyle = ['', 'rgba(40,110,200,.7)', 'rgba(200,80,30,.7)', 'rgba(190,150,30,.7)', 'rgba(200,50,20,.7)', 'rgba(120,170,210,.7)'][hz]; c.lineWidth = 1; c.setLineDash([4, 3]); c.stroke(); c.setLineDash([]); });
    else if (O.layers.hazards) for (i = 0; i < N; i++) { var hz = map.hazard[i]; if (!hz) continue; c.fillStyle = ['', 'rgba(80,160,255,.42)', 'rgba(255,120,60,.42)', 'rgba(255,220,80,.42)', 'rgba(255,80,40,.36)', 'rgba(170,220,255,.5)'][hz]; var hx = view.ox + (i % W) * s, hy = view.oy + ((i / W) | 0) * s; if (s >= 4) { c.fillRect(hx, hy, s * 0.5, s * 0.5); c.fillRect(hx + s * 0.5, hy + s * 0.5, s * 0.5, s * 0.5); } else c.fillRect(hx, hy, s, s); }
    // buildings: small blocks, as many as the cell's people need; empty blocks are hollow
    // close in: the lots of each block, coloured by use (or material), over the visible part only
    var x0v = Math.max(0, Math.floor(-view.ox / s)), x1v = Math.min(W - 1, Math.ceil((cw - view.ox) / s)), y0v = Math.max(0, Math.floor(-view.oy / s)), y1v = Math.min(H - 1, Math.ceil((ch - view.oy) / s));
    if (PL) drawPlan(c, M, map, PL, STA, yr, cw, ch);
    else if (!GND) { /* buildings are ground */ }
    else if (O.layers.buildings && s >= 12 && !map.section && MP.block) {
      for (var yy = y0v; yy <= y1v; yy++) for (var xx = x0v; xx <= x1v; xx++) {
        i = yy * W + xx; if (map.foot[i] < 0 || map.water[i] || !STA[i] || STA[i] === 2) continue;
        var B = MP.block(M, map, i), rf = ROOF[B.style.key] || [150, 140, 120];
        B.lots.forEach(function (l) {
          var lc = O.fill === 'material' ? rf : LOTCOL[l.use] ? mix(rf, LOTCOL[l.use], 0.55) : rf, lx = view.ox + l.x * s, ly = view.oy + l.y * s, lw = l.w * s, lh = l.h * s;
          if (STA[i] === 3) { c.strokeStyle = 'rgba(40,40,40,.7)'; c.lineWidth = 1; c.strokeRect(lx + 0.5, ly + 0.5, lw - 1, lh - 1); return; }
          c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(lx + Math.min(3, l.floors * 0.5), ly + Math.min(3, l.floors * 0.5), lw, lh);
          c.fillStyle = 'rgb(' + lc.map(Math.round).join(',') + ')'; c.fillRect(lx, ly, lw, lh); c.strokeStyle = 'rgba(20,14,10,.55)'; c.lineWidth = 0.8; c.strokeRect(lx, ly, lw, lh);
        });
      }
    } else if (O.layers.buildings && s >= 3.5 && !map.section) {
      var ck = map.cellM * map.cellM / 1e6;
      for (i = 0; i < N; i++) {
        if (map.foot[i] < 0 || map.water[i] || !STA[i] || STA[i] === 2) continue; var den = map.dens[i] / ck, n = WM.clamp(Math.round(Math.log10(1 + den) * 1.4), 1, 6), bx = view.ox + (i % W) * s, by = view.oy + ((i / W) | 0) * s, sz = s * (0.22 + 0.06 * Math.min(4, Math.log10(1 + den)));
        if (map.road[i] && s < 10) n = Math.max(0, n - 2);
        for (var b = 0; b < n; b++) { var px = bx + s * (0.12 + 0.72 * hash(i, b)) - sz / 2, py = by + s * (0.12 + 0.72 * hash(i, b + 7)) - sz / 2; if (STA[i] === 3) { c.strokeStyle = 'rgba(30,30,30,.6)'; c.lineWidth = 0.7; c.strokeRect(px, py, sz, sz); } else { c.fillStyle = 'rgba(40,32,26,.55)'; c.fillRect(px, py, sz, sz); } }
      }
    }
    // district boundaries
    if (O.layers.boundary && !PL && MRK) { c.strokeStyle = 'rgba(0,0,0,.7)'; c.lineWidth = Math.max(1, s * 0.12); c.beginPath(); for (i = 0; i < N; i++) { var x2 = i % W, y2 = (i / W) | 0, k2 = map.foot[i]; if (x2 < W - 1 && map.foot[i + 1] !== k2 && (k2 >= 0 || map.foot[i + 1] >= 0)) { c.moveTo(view.ox + (x2 + 1) * s, view.oy + y2 * s); c.lineTo(view.ox + (x2 + 1) * s, view.oy + (y2 + 1) * s); } if (y2 < H - 1 && map.foot[i + W] !== k2 && (k2 >= 0 || map.foot[i + W] >= 0)) { c.moveTo(view.ox + x2 * s, view.oy + (y2 + 1) * s); c.lineTo(view.ox + (x2 + 1) * s, view.oy + (y2 + 1) * s); } } c.stroke(); }
    // neighbourhood bounds: thin dashed lines inside the districts
    if (!MRK) { /* neighbourhoods are marks */ }
    else if ((O.layers.nbh || O.fill === 'neighbourhoods') && map.nbh && PL) planNbh(c, M, map, PL, STA);
    else if ((O.layers.nbh || O.fill === 'neighbourhoods') && map.nbh) {
      c.save(); c.setLineDash([3, 3]); c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = 1; c.beginPath();
      for (i = 0; i < N; i++) { var xn = i % W, yn = (i / W) | 0, kn = map.nbh[i]; if (kn < 0 || !STA[i]) continue;
        if (xn < W - 1 && map.nbh[i + 1] >= 0 && map.nbh[i + 1] !== kn && map.foot[i + 1] === map.foot[i]) { c.moveTo(view.ox + (xn + 1) * s, view.oy + yn * s); c.lineTo(view.ox + (xn + 1) * s, view.oy + (yn + 1) * s); }
        if (yn < H - 1 && map.nbh[i + W] >= 0 && map.nbh[i + W] !== kn && map.foot[i + W] === map.foot[i]) { c.moveTo(view.ox + xn * s, view.oy + (yn + 1) * s); c.lineTo(view.ox + (xn + 1) * s, view.oy + (yn + 1) * s); } }
      c.stroke(); c.restore();
      if (O.sel && O.sel.kind === 'nb') { var nk = (M.ent.neighbourhoods || []).findIndex(function (n) { return n.id === O.sel.id; }); if (nk >= 0) { c.fillStyle = 'rgba(255,255,255,.18)'; for (i = 0; i < N; i++) if (map.nbh[i] === nk) c.fillRect(view.ox + (i % W) * s, view.oy + ((i / W) | 0) * s, s + 0.5, s + 0.5); } }
    }
    // domes and hubs
    if (GND) (map.domes || []).forEach(function (d) { c.strokeStyle = 'rgba(190,225,255,.75)'; c.lineWidth = 1.5; c.beginPath(); c.arc(view.ox + d[0] * s, view.oy + d[1] * s, d[2] * s, 0, 2 * Math.PI); c.stroke(); });
    if (map.hub && GND) { c.strokeStyle = 'rgba(190,225,255,.8)'; c.lineWidth = 1.5; c.beginPath(); c.arc(view.ox + map.hub.x * s, view.oy + map.hub.y * s, map.hub.r * s, 0, 2 * Math.PI); c.stroke(); }
    // contested borders: red hatching on the band of tension
    if (O.layers.borders && map.contest && MRK) {
      c.save(); if (PL) { loopsPath(c, GR.mask('contest', function (q) { return map.contest[q] > 0; }).loops()); c.clip('evenodd'); } else { c.beginPath(); for (i = 0; i < N; i++) if (map.contest[i] && STA[i]) c.rect(view.ox + (i % W) * s, view.oy + ((i / W) | 0) * s, s + 0.3, s + 0.3); c.clip(); }
      var gap = Math.max(4, Math.min(10, s * 0.6)); c.strokeStyle = 'rgba(220,40,40,.5)'; c.lineWidth = 1; c.beginPath();
      for (var hx2 = -ch; hx2 < cw; hx2 += gap) { c.moveTo(hx2, 0); c.lineTo(hx2 + ch, ch); } c.stroke();
      c.fillStyle = 'rgba(220,40,40,.12)'; if (PL) { loopsPath(c, GR.mask('contest2', function (q) { return map.contest[q] === 2; }).loops()); c.fill('evenodd'); } else for (i = 0; i < N; i++) if (map.contest[i] === 2 && STA[i]) c.fillRect(view.ox + (i % W) * s, view.oy + ((i / W) | 0) * s, s + 0.3, s + 0.3);
      c.restore();
    }
    // disaster scars: outlines of what each event wrecked (all of them, or those near the year shown)
    if (map.scar && map.events && (O.layers.scars || yr) && MRK) {
      var span = Math.max(3, Math.round((ST.get(M, 'currentYear') - (ST.get(M, 'founded') || 0)) / 30));
      map.events.forEach(function (ev, k) {
        if (!ev.at) return; var near = yr && Math.abs(ev.year - yr) <= span; if (!O.layers.scars && !near) return; if (yr && ev.year > yr) return;
        c.strokeStyle = near ? 'rgba(255,140,40,.95)' : 'rgba(255,140,40,.55)'; c.lineWidth = near ? 2 : 1.2; c.beginPath();
        if (PL) loopsPath(c, GR.mask('scar' + k, function (q) { return map.scar[q] === k + 1; }).loops());
        else for (var q3 = 0; q3 < N; q3++) { if (map.scar[q3] !== k + 1) continue; var sx = q3 % W, sy = (q3 / W) | 0;
          if (sx === W - 1 || map.scar[q3 + 1] !== k + 1) { c.moveTo(view.ox + (sx + 1) * s, view.oy + sy * s); c.lineTo(view.ox + (sx + 1) * s, view.oy + (sy + 1) * s); }
          if (sx === 0 || map.scar[q3 - 1] !== k + 1) { c.moveTo(view.ox + sx * s, view.oy + sy * s); c.lineTo(view.ox + sx * s, view.oy + (sy + 1) * s); }
          if (sy === H - 1 || map.scar[q3 + W] !== k + 1) { c.moveTo(view.ox + sx * s, view.oy + (sy + 1) * s); c.lineTo(view.ox + (sx + 1) * s, view.oy + (sy + 1) * s); }
          if (sy === 0 || map.scar[q3 - W] !== k + 1) { c.moveTo(view.ox + sx * s, view.oy + sy * s); c.lineTo(view.ox + (sx + 1) * s, view.oy + sy * s); } }
        c.stroke();
        if (near) { var ex2 = view.ox + ev.at[0] * s, ey2 = view.oy + ev.at[1] * s; c.fillStyle = 'rgba(0,0,0,.75)'; c.font = 'bold 11px "IBM Plex Mono", monospace'; c.textAlign = 'center'; c.textBaseline = 'bottom'; var tx = ev.year + ' ' + ev.name; c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.85)'; c.strokeText(tx, ex2, ey2 - 6); c.fillStyle = '#ffb070'; c.fillText(tx, ex2, ey2 - 6); }
      });
    }
    // levees along the river once built
    if (!GND) { /* levees are ground */ }
    else if (O.layers.walls && map.levee && shown(map.levee.year) && PL) planLevee(c, map, PL);
    else if (O.layers.walls && map.levee && shown(map.levee.year)) {
      c.strokeStyle = 'rgba(120,90,50,.95)'; c.lineWidth = Math.max(1.5, s * 0.22); c.beginPath();
      map.levee.cells.forEach(function (lc) { var lx = lc % W, ly = (lc / W) | 0; [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (o) { var nx = lx + o[0], ny = ly + o[1]; if (nx < 0 || ny < 0 || nx >= W || ny >= H || map.water[ny * W + nx] !== 2) return;
        var ax = o[0] > 0 ? lx + 1 : lx, ay = o[1] > 0 ? ly + 1 : ly; if (o[0]) { c.moveTo(view.ox + ax * s, view.oy + ly * s); c.lineTo(view.ox + ax * s, view.oy + (ly + 1) * s); } else { c.moveTo(view.ox + lx * s, view.oy + ay * s); c.lineTo(view.ox + (lx + 1) * s, view.oy + ay * s); } }); });
      c.stroke();
    }
    // walls and gates, while they stood
    var wallsUp = map.walls && (!yr ? !map.walls.demolished : yr >= (map.walls.built || 0) && (!map.walls.demolished || yr < map.walls.demolished));
    if (O.layers.walls && map.walls && !wallsUp && !yr && map.walls.demolished && !PL && GND) map.walls.gates.forEach(function (gt) { var gx = view.ox + gt[0] * s, gy = view.oy + gt[1] * s, r = Math.max(2.5, s * 0.5); c.fillStyle = 'rgba(242,226,176,.8)'; c.strokeStyle = '#3c2c1e'; c.lineWidth = 1; c.fillRect(gx - r, gy - r, 2 * r, 2 * r); c.strokeRect(gx - r, gy - r, 2 * r, 2 * r); });
    if (O.layers.walls && PL && PL.wall) { /* the plan's wall is drawn over the roads, below */ }
    else if (O.layers.walls && wallsUp && GND) {
      c.strokeStyle = map.walls.kind && /fence|perimeter/i.test(map.walls.kind) ? 'rgba(200,210,220,.9)' : 'rgba(60,44,30,.95)'; c.lineWidth = Math.max(1.5, s * 0.35); c.lineCap = 'square'; c.beginPath();
      map.walls.edges.forEach(function (e2) { c.moveTo(view.ox + e2[0] * s, view.oy + e2[1] * s); c.lineTo(view.ox + e2[2] * s, view.oy + e2[3] * s); }); c.stroke();
      map.walls.gates.forEach(function (gt) { var gx = view.ox + gt[0] * s, gy = view.oy + gt[1] * s, r = Math.max(3, s * 0.7); c.fillStyle = '#f2e2b0'; c.strokeStyle = '#3c2c1e'; c.lineWidth = 1.2; c.fillRect(gx - r, gy - r, 2 * r, 2 * r); c.strokeRect(gx - r, gy - r, 2 * r, 2 * r); });
    }
    // roads: casing, then fill, by class; bridges and fords over them
    if (!GND) { /* roads are ground */ }
    else if (O.layers.roads && PL) planRoads(c, M, map, PL, yr);
    else if (O.layers.roads) {
      var W0 ={ main: 3.2, arterial: 2.4, street: 1.5, grid: 1.2, track: 1.3, rail: 1.5 }, zoomK = WM.clamp(s / 5, 0.7, 2.2), traf = O.fill === 'traffic', lfm = Math.log(1 + (map.flowMax || 1));
      ['track', 'grid', 'street', 'arterial', 'main'].forEach(function (cl) {
        map.roads.filter(function (r) { return (yr && r.cls0 ? (r.chron ? r.cls : r.cls0) : r.cls) === cl && shown(r.since); }).forEach(function (r) {
          var wd = W0[cl] * zoomK * (traf ? 0.6 + 1.6 * WM.clamp(Math.log(1 + (r.flow || 0)) / lfm, 0, 1) : 1), sm = cl !== 'grid' && !/Spoke|Lift|shaft/.test(r.kind);
          if (PL && MP.PLAN_RW && MP.PLAN_RW[cl]) wd = Math.max(wd, MP.PLAN_RW[cl][PL.tl] / map.cellM * s); // on the plan, roads at their true width
          c.lineCap = 'round'; c.lineJoin = 'round';
          if (/Pressurised|Tunnel|corridor/i.test(r.kind)) c.setLineDash([wd * 2, wd]); if (cl === 'track') c.setLineDash([wd * 1.6, wd * 1.4]);
          if (r.segs && !r.pts.length) { c.beginPath(); r.segs.forEach(function (e2) { c.moveTo(view.ox + e2[0] * s, view.oy + e2[1] * s); c.lineTo(view.ox + e2[2] * s, view.oy + e2[3] * s); }); } else line(c, r.pts, sm);
          c.strokeStyle = inkBase ? 'rgba(43,36,28,.9)' : 'rgba(30,22,14,.85)'; c.lineWidth = wd + 1.6; c.stroke();
          c.strokeStyle = inkBase && !traf ? '#f4efe2' : traf ? 'rgb(' + mix([230, 220, 200], [255, 120, 40], WM.clamp(Math.log(1 + (r.flow || 0)) / lfm, 0, 1)).map(Math.round).join(',') + ')' : cl === 'main' ? '#f6e3a8' : cl === 'arterial' ? '#efe2c0' : '#e2d8c2'; c.lineWidth = wd; c.stroke(); c.setLineDash([]);
          (r.bridges || []).forEach(function (br) {
            if (!br.cells || !br.cells.length || !shown(br.since)) return; var pts = br.cells.map(function (cc) { return [cc % W + 0.5, ((cc / W) | 0) + 0.5]; }); if (pts.length === 1) { var j = r.cells ? r.cells.indexOf(br.cells[0]) : -1; if (j > 0 && j < r.cells.length - 1) pts = [[r.cells[j - 1] % W + 0.5, ((r.cells[j - 1] / W) | 0) + 0.5], [r.cells[j + 1] % W + 0.5, ((r.cells[j + 1] / W) | 0) + 0.5]]; }
            line(c, pts, false); if (br.kind === 'Ford') { c.setLineDash([2, 2]); c.strokeStyle = '#cfe8ff'; c.lineWidth = wd; c.stroke(); c.setLineDash([]); }
            else { c.strokeStyle = '#1b1b1b'; c.lineWidth = wd + 3.2; c.stroke(); c.strokeStyle = '#ffffff'; c.lineWidth = wd + 0.6; c.stroke(); }
          });
        });
      });
    }
    // the plan's wall over the streets: they end at it, except where a gate lets the road through
    if (O.layers.walls && PL && PL.wall && GND) drawPlanWall(c, map, PL, yr, cw, ch);
    // utility networks: each system a thin coloured line, offset so they read side by side; sources ringed
    if (O.layers.utilities && map.util && !yr && MRK) {
      var uk = Object.keys(map.util), off = function (j) { return (j - (uk.length - 1) / 2) * Math.max(1.6, s * 0.14); };
      uk.forEach(function (k, j) { var u = map.util[k]; if (!u.edges.length) return; var o = off(j);
        c.strokeStyle = UCOL(u); c.globalAlpha = 0.9; c.lineWidth = Math.max(1, Math.min(3, s * 0.12)); c.lineCap = 'round'; c.beginPath();
        u.edges.forEach(function (e2) { c.moveTo(view.ox + (e2[0] % W + 0.5) * s + o, view.oy + (((e2[0] / W) | 0) + 0.5) * s + o); c.lineTo(view.ox + (e2[1] % W + 0.5) * s + o, view.oy + (((e2[1] / W) | 0) + 0.5) * s + o); }); c.stroke(); c.globalAlpha = 1;
        u.sources.forEach(function (sr) { if (sr.cell === undefined || sr.cell === null) return; var px = view.ox + (sr.cell % W + 0.5) * s, py = view.oy + (((sr.cell / W) | 0) + 0.5) * s; c.beginPath(); c.arc(px, py, Math.max(5, s * 0.6) + j * 2, 0, 2 * Math.PI); c.strokeStyle = UCOL(u); c.lineWidth = 2; c.stroke(); });
      });
    }
    if (O.layers.rail && GND) (map.rail || []).forEach(function (r) { line(c, r.pts, true); c.strokeStyle = '#1a1a1a'; c.lineWidth = 3; c.stroke(); c.setLineDash([5, 5]); c.strokeStyle = '#f0f0f0'; c.lineWidth = 1.6; c.stroke(); c.setLineDash([]); });
    // facilities
    // named places: small dots by kind, names when close in
    if (!MRK) return { pending: O.pending };
    if (O.layers.places && s >= 5) (map.places || []).forEach(function (p) {
      if (!shown(p.built) || !STA[p.cell] || STA[p.cell] === 2) return; var px = view.ox + p.x * s, py = view.oy + p.y * s, sel = O.sel && O.sel.kind === 'place' && O.sel.id === p.id, r0 = WM.clamp(s * 0.22, 2.5, 5);
      if (px < -20 || py < -20 || px > cw + 20 || py > ch + 20) return;
      c.beginPath(); c.arc(px, py, sel ? r0 + 2 : r0, 0, 2 * Math.PI); c.fillStyle = PCOL[p.kind] || '#ddd'; c.fill(); c.strokeStyle = sel ? '#fff' : '#111'; c.lineWidth = sel ? 2 : 1; c.stroke();
      if (s >= 13 || sel) { c.font = '10px "IBM Plex Mono", monospace'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.85)'; c.strokeText(p.name, px + r0 + 3, py); c.fillStyle = '#f4ead2'; c.fillText(p.name, px + r0 + 3, py); }
    });
    // checkpoints on the contested lines
    if (O.layers.borders) (map.checkpoints || []).forEach(function (cp) {
      var px = view.ox + cp.x * s, py = view.oy + cp.y * s, r0 = WM.clamp(s * 0.5, 4, 8), sel = O.sel && O.sel.kind === 'checkpoint' && O.sel.id === cp.id;
      c.beginPath(); c.moveTo(px, py - r0); c.lineTo(px + r0, py); c.lineTo(px, py + r0); c.lineTo(px - r0, py); c.closePath(); c.fillStyle = cp.level === 'contested' ? '#e03a3a' : '#e0a03a'; c.fill(); c.strokeStyle = sel ? '#fff' : '#000'; c.lineWidth = sel ? 2 : 1; c.stroke();
    });
    if (O.layers.facilities) (M.ent.facilities || []).forEach(function (f) {
      if (f.x === undefined || (yr && f.cell !== undefined && map.built[f.cell] > yr && map.foot[f.cell] >= 0)) return; var px = view.ox + f.x * s, py = view.oy + f.y * s, sel = O.sel && O.sel.kind === 'facility' && O.sel.id === f.id, r0 = WM.clamp(s * 0.9, 5, 11);
      c.fillStyle = sel ? '#ffffff' : f.landmark || f.session ? '#ffb3e6' : f.crit ? '#ffd27a' : '#ececec'; c.strokeStyle = '#000'; c.lineWidth = 1;
      c.beginPath(); c.rect(px - r0, py - r0, 2 * r0, 2 * r0); c.fill(); c.stroke();
      c.fillStyle = '#000'; c.font = 'bold ' + Math.round(r0 * 1.3) + 'px monospace'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(FCAT[f.cat] || '•', px, py + 0.5);
    });
    // labels: districts, then the main roads' names along them
    if (O.layers.labels) {
      if ((O.layers.nbh || O.fill === 'neighbourhoods') && s >= 4) (M.ent.neighbourhoods || []).forEach(function (n) { if (n.x === undefined || !n.cells) return; var px = view.ox + n.x * s, py = view.oy + n.y * s, sel = O.sel && O.sel.kind === 'nb' && O.sel.id === n.id;
        c.font = (sel ? 'bold ' : '') + 'italic 10px "IBM Plex Mono", monospace'; c.textAlign = 'center'; c.textBaseline = 'top'; c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.8)'; c.strokeText(n.name, px, py + 4); c.fillStyle = sel ? '#ffffff' : '#d8e6f4'; c.fillText(n.name, px, py + 4); });
      if (PL && PL.wall && O.layers.walls && s >= 6 && !(yr && yr < (PL.wall.built || 0))) PL.wall.gates.forEach(function (gt) { var px = view.ox + gt.x * s, py = view.oy + gt.y * s; if (px < -50 || py < -20 || px > cw + 50 || py > ch + 20) return; c.font = 'italic 10px "IBM Plex Mono", monospace'; c.textAlign = 'center'; c.textBaseline = 'top'; c.lineWidth = 3; c.strokeStyle = inkBase ? 'rgba(244,239,226,.9)' : 'rgba(0,0,0,.8)'; c.strokeText(gt.name, px, py + 8); c.fillStyle = inkBase ? '#2b241c' : '#f2e2b0'; c.fillText(gt.name, px, py + 8); });
      dists.forEach(function (d) { if (d.x === undefined || !shown(d.since)) return; var px = view.ox + d.x * s, py = view.oy + d.y * s, sel = O.sel && O.sel.kind === 'district' && O.sel.id === d.id;
        c.font = (sel ? 'bold ' : '') + '12px "IBM Plex Mono", monospace'; c.textAlign = 'center'; c.textBaseline = 'bottom'; c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.85)'; c.strokeText(d.name, px, py - 7); c.fillStyle = sel ? '#ffffff' : '#f4ead2'; c.fillText(d.name, px, py - 7); });
      map.roads.forEach(function (r) { if (!r.name || r.pts.length < 8 || !shown(r.since) || (s < 8 && RANKC_V[r.cls] < 3)) return; var m = Math.floor(r.pts.length * 0.62), a = r.pts[m - 3], b = r.pts[Math.min(r.pts.length - 1, m + 3)], ang = Math.atan2(b[1] - a[1], b[0] - a[0]); if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
        c.save(); c.translate(view.ox + r.pts[m][0] * s, view.oy + r.pts[m][1] * s); c.rotate(ang); c.font = 'italic 11px "IBM Plex Mono", monospace'; c.textAlign = 'center'; c.textBaseline = 'bottom'; c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.8)'; c.strokeText(r.name, 0, -4); c.fillStyle = '#f6e3a8'; c.fillText(r.name, 0, -4); c.restore(); });
    }
    if (O.edit === 'move') dists.forEach(function (d) { if (d.x === undefined) return; c.beginPath(); c.arc(view.ox + d.x * s, view.oy + d.y * s, 7, 0, 2 * Math.PI); c.fillStyle = 'rgba(255,255,255,.9)'; c.fill(); c.strokeStyle = '#000'; c.lineWidth = 1.5; c.stroke(); });
    if (O.drag) { c.beginPath(); c.arc(view.ox + O.drag.x * s, view.oy + O.drag.y * s, 8, 0, 2 * Math.PI); c.strokeStyle = '#ffd27a'; c.lineWidth = 2; c.stroke(); }
    if (O.sel && O.sel.kind === 'cell') { var bxs = O.sel.id % W, bys = (O.sel.id / W) | 0; c.strokeStyle = '#ffffff'; c.lineWidth = 2; c.strokeRect(view.ox + bxs * s - 1, view.oy + bys * s - 1, s + 2, s + 2); }
    if (O.sel && O.sel.kind === 'district') { var sk = dists.findIndex(function (d) { return d.id === O.sel.id; }); if (sk >= 0) { c.fillStyle = 'rgba(255,255,255,.16)'; if (PL) PL.blocks.forEach(function (p) { if (p.kind === 'urban' && p.district === sk) { polyPath(c, p.raw); c.fill(); } }); else for (i = 0; i < N; i++) if (map.foot[i] === sk) c.fillRect(view.ox + (i % W) * s, view.oy + ((i / W) | 0) * s, s + 0.5, s + 0.5); } }
    return { pending: O.pending };
  };
  // scale bar, north and wind arrows, for a map drawn on its own (a special form's schematic)
  P.furniture = function (c, map, cw, ch) {
    var mPerPx = map.cellM / view.s, nice = [1, 2, 5, 10, 20, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000].filter(function (v) { return v / mPerPx <= 140; }).pop() || 1, len = nice / mPerPx, x0 = 14, y0 = ch - 52;
    c.fillStyle = 'rgba(0,0,0,.65)'; c.fillRect(x0 - 6, y0 - 16, len + 64, 26); c.strokeStyle = '#f4ead2'; c.lineWidth = 2; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x0 + len, y0); c.moveTo(x0, y0 - 4); c.lineTo(x0, y0 + 4); c.moveTo(x0 + len, y0 - 4); c.lineTo(x0 + len, y0 + 4); c.stroke();
    c.fillStyle = '#f4ead2'; c.font = '11px "IBM Plex Mono", monospace'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(nice >= 1000 ? nice / 1000 + ' km' : nice + ' m', x0 + len + 6, y0);
    if (map.section) { c.fillText('cross-section: levels from base to crown', x0, 18); return; }
    var nx = cw - 250, ny = 26; c.fillStyle = 'rgba(0,0,0,.65)'; c.beginPath(); c.arc(nx, ny, 15, 0, 2 * Math.PI); c.fill(); c.fillStyle = '#f4ead2'; c.beginPath(); c.moveTo(nx, ny - 11); c.lineTo(nx - 5, ny + 3); c.lineTo(nx + 5, ny + 3); c.closePath(); c.fill(); c.font = 'bold 10px monospace'; c.textAlign = 'center'; c.fillText('N', nx, ny + 9);
    if (map.wind) { var v = map.wind.v, wx = nx - 42, wy = ny; c.fillStyle = 'rgba(0,0,0,.65)'; c.beginPath(); c.arc(wx, wy, 15, 0, 2 * Math.PI); c.fill(); c.strokeStyle = '#9fd3ff'; c.lineWidth = 2; c.beginPath(); c.moveTo(wx - v[0] * 10, wy - v[1] * 10); c.lineTo(wx + v[0] * 10, wy + v[1] * 10); c.stroke(); c.beginPath(); c.moveTo(wx + v[0] * 10, wy + v[1] * 10); c.lineTo(wx + v[0] * 4 - v[1] * 5, wy + v[1] * 4 + v[0] * 5); c.lineTo(wx + v[0] * 4 + v[1] * 5, wy + v[1] * 4 - v[0] * 5); c.closePath(); c.fillStyle = '#9fd3ff'; c.fill(); c.font = '9px monospace'; c.fillStyle = '#9fd3ff'; c.fillText('wind', wx, wy + 24); }
  }
  // the key to what the map shows, as HTML
  P.legend = function (M, map, o) {
    O = o; O.layers = o.layers || P.LAYERS; O.fill = o.fill || 'none'; O.draw = o.draw || 'plan'; view = o.view || view;
    var dists = M.ent.districts || [], leg = [], f0 = ST.get(M, 'founded'), cur = ST.get(M, 'currentYear'), sw = function (col, t) { return '<span><i style="background:' + col + '"></i>' + esc(t) + '</span>'; }, rgb = function (a) { return 'rgb(' + a.map(Math.round).join(',') + ')'; };
    if (O.fill === 'districts') leg = dists.map(function (d, k) { return sw(PAL[k % PAL.length], d.name); });
    else if (O.fill === 'landuse') leg = Object.keys(USE).filter(function (u) { return dists.some(function (d) { return d.use === u; }); }).map(function (u) { return sw(USE[u], u); });
    else if (O.fill === 'factions') leg = (M.ent.factions || []).filter(function (f) { return dists.some(function (d) { return d.controller === f.id; }); }).map(function (f) { return sw(PAL[((M.ent.factions || []).indexOf(f) + 3) % PAL.length], f.name); }).concat([sw('#55606a', 'the authorities')]);
    else if (O.fill === 'security') leg = [sw('#5fb3d9', 'high'), sw('#c9a37a', 'moderate'), sw('#d9748f', 'low')];
    else if (O.fill === 'built') leg = [0, 0.33, 0.66, 1].map(function (t) { return sw(rgb(rampBuilt(t)), String(Math.round(f0 + (cur - f0) * t))); });
    else if (O.fill === 'density') leg = [sw('rgb(40,150,120)', 'sparse'), sw('rgb(150,110,70)', WM.fmtNum(Math.round(Math.pow(10, 2.35))) + '/km²'), sw('rgb(255,70,20)', '50,000+/km²')];
    else if (O.fill === 'condition') leg = [sw('rgb(120,200,120)', 'lived in'), sw('rgb(110,110,110)', 'empty (' + Math.round(100 * (1 - (map.occupancy || 1))) + '% of blocks)')];
    else if (O.fill === 'wealth') leg = [sw('rgb(150,50,60)', 'destitute'), sw('rgb(215,190,120)', 'middling'), sw('rgb(110,210,160)', 'wealthy')];
    else if (O.fill === 'traffic') leg = [sw('rgb(40,50,90)', 'quiet'), sw('rgb(255,200,60)', 'busiest (' + WM.fmtNum(Math.round(map.flowMax || 0)) + ' trips a day)')];
    else if (O.fill === 'material') { var seen = {}; for (var q = 0; q < map.W * map.H; q++) if (map.foot[q] >= 0 && !map.water[q]) seen[MP.style(M, map, q).key] = 1; leg = Object.keys(seen).map(function (k) { return sw(rgb(ROOF[k] || [150, 140, 120]), MATNAME[k] || k); }); }
    else if (O.fill === 'services') leg = [sw('rgb(90,190,230)', 'every main service'), sw('rgb(210,160,80)', 'some'), sw('rgb(170,60,60)', 'none: wells, gutters, fuel')];
    else if (O.fill === 'neighbourhoods') leg = (M.ent.neighbourhoods || []).filter(function (n) { return n.cells; }).slice(0, 14).map(function (n) { return sw(PAL[((M.ent.neighbourhoods.indexOf(n)) * 5 + 2) % PAL.length], n.name); });
    if (O.fill === 'neighbourhoods' && !leg.length) leg = ['<span class="muted">too small to be split into neighbourhoods; its districts are the smallest unit</span>'];
    if (O.layers.utilities && map.util) leg = leg.concat(Object.keys(map.util).filter(function (k) { return map.util[k].edges.length; }).map(function (k) { var u = map.util[k]; return sw(UCOL(u), u.label.toLowerCase() + ' (' + Math.round(u.coverage * 100) + '% served)'); }));
    var yr = O.year || null; if (yr) leg.push(sw('rgb(64,28,16)', 'wrecked, not yet rebuilt'), sw('rgb(90,90,90)', 'empty'));
    if (O.layers.scars && map.events && map.events.length) leg.push(sw('rgb(255,140,40)', 'disaster scars'));
    if (O.layers.borders && map.contest && Array.prototype.some.call(map.contest, function (v) { return v; })) leg.push(sw('rgba(220,40,40,.8)', 'contested border'), sw('#e03a3a', 'checkpoint'));
    if (O.layers.places && (map.places || []).length && view.s >= 5) { var kinds = {}; map.places.forEach(function (p) { kinds[p.kind] = 1; }); leg = leg.concat(Object.keys(kinds).map(function (k) { return '<span><i style="background:' + PCOL[k] + ';border-radius:50%"></i>' + esc(k) + '</span>'; })); }
    if (O.layers.walls && map.levee) leg.push(sw('rgb(120,90,50)', 'levees (' + map.levee.year + ')'));
    var PLg = planOn(M, map);
    if (PLg) {
      if (O.ink) leg.push(sw('rgb(228,218,196)', 'blocks'), sw('rgb(196,182,156)', 'buildings'), sw('rgb(236,228,208)', 'market square'), sw('rgb(208,216,184)', 'park'));
      else leg.push(sw('rgb(204,192,164)', 'market square'), sw('rgb(112,146,88)', 'park'), sw('rgba(110,150,80,.8)', 'gardens'));
      if (PLg.wall) leg.push('<span class="muted">' + esc(PLg.wall.build) + ': ' + PLg.wall.towers.length + ' towers, ' + PLg.wall.gates.length + ' gates' + '</span>');
      if (view.s / map.cellM * 7 < 2.2 && O.layers.buildings) leg.push('<span class="muted">zoom in for lots and buildings</span>');
    }
    if (view.s >= 12 && O.layers.buildings && O.fill !== 'material' && !(PLg && O.ink)) leg.push('<span class="muted">lots by use: shops gold, inns orange, workshops brown, civic violet</span>');
    if (O.layers.hazards) leg = leg.concat([sw('rgba(80,160,255,.9)', 'floodplain'), sw('rgba(255,120,60,.9)', 'steep / slides'), sw('rgba(255,220,80,.9)', 'storm surge'), sw('rgba(255,80,40,.9)', 'wildfire'), sw('rgba(170,220,255,.9)', 'crevasses')].filter(function (x, j) { return Array.prototype.indexOf.call(map.hazard, j + 1) >= 0; }));
    if (O.layers.fields && map.fieldKm2) leg.push(sw('rgb(200,186,110)', 'fields'));
    if (O.layers.contours && map._contour) leg.push('<span>contours every ' + map._contour + ' m</span>');
    return leg.join('');
  };

  P.COLOURS = { PAL: PAL, USE: USE, ROOF: ROOF, LOTCOL: LOTCOL, PCOL: PCOL, FCAT: FCAT, MATNAME: MATNAME };
})();
