/* Settlement map: a settlement laid out on its planet's surface, on a 150 x 100 grid of cells.

   The grid is a frame laid on the surface around where the settlement stands (WM.Field.frame: true to scale at any
   latitude), and the town is built on the ground the surface map draws. The steps run in a fixed order, each from its
   own random stream so that a value fixed in the note never shifts the others:
     1. scale        metres per cell, from the footprint the population needs (settlementMapScale overrides)
     2. frame        centred on the settlement's place on the planet (life.js, SP.anchor)
     3. ground       surveyed from the surface (WM.Field.survey): the detailed elevation, the sea, lakes and swamp pools,
                     the map's own rivers at their width, the cover of each point's simulation cell, the planet's other
                     towns that reach into the frame, ore bodies; then grade and the hazards that follow (floodplain,
                     steep ground, storm surge, wildfire, crevasses)
     4. founding     the first building site, scored by the founding reason's needs (water, defence, landing, resources)
     5. exits        the planet's own roads, each followed from the centre out of the frame and named for the town it
                     leads to; water is crossed only where the technology can bridge
     6. growth       the built area spreads from the founding point over the cheapest ground, faster along the roads.
                     Each cell's growth rank is dated against the population history (the built period of every block).
     7. districts    seeds placed where each district type belongs (industry downwind and downstream, the port on
                     navigable water, temples on high ground, slums on the floodplain), then contiguous regions sized to
                     their share; settlementMapDistricts positions override
     8. streets      arterials from the core to every district, then lanes (organic) or a rotated grid (planned)
     9. walls, fields, rail, and facilities sited by their own rules (water intake upstream, sewage downstream ...)
   Special forms (rings, tunnels, platforms, towers) replace the ground with their own geometry. A settlement on the
   land needs its planet's surface: until the planet is simulated it has no map. The vault holds no settlement-scale
   map; everything here is an application model. */
'use strict';
(function () {
  var ST = WM.Settlement, D = ST.D, SP = ST.SPACE, has = ST.has, put = ST.put, linkName = ST.linkName;
  // the town's grid: one local grid (WM.Grid.local, core.js) for every town map; WM.Field.frame places it on the sphere.
  // Its index helpers, neighbour slots (NB8) and searches are the shared ones; life.js and works.js take them from MP.G.
  var G = WM.Grid.local(150, 100), W = G.W, H = G.H, N = G.N;
  var MP = SP.MAP = { W: W, H: H, G: G };
  var cap = function (s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); };
  var HAZ = MP.HAZ = ['', 'flood', 'slide', 'surge', 'fire', 'crevasse'];
  MP.HAZ_LABEL = { flood: 'floodplain', slide: 'steep, landslide risk', surge: 'storm-surge zone', fire: 'wildfire risk', crevasse: 'crevasses' };
  MP.WATER_LABEL = ['', 'sea', 'river', 'marsh pools', 'lake'];
  MP.COVER_LABEL = ['open ground', 'woodland', 'sand', 'ice and snow', 'bare rock', 'reeds', 'river silt and gravel'];
  var NB8 = G.OFF;
  var BRIDGE_LIMIT = [10, 45, 150, 600, 2500, 5000];
  var X = G.X, Y = G.Y, cdist = G.cdist, inb = G.inb;

  /* ---------- directions and positions ---------- */
  var COMPASS = { east: 0, 'south-east': 45, south: 90, 'south-west': 135, west: 180, 'north-west': 225, north: 270, 'north-east': 315 };
  var CNAMES = Object.keys(COMPASS);
  var vec = function (n) { var a = COMPASS[n] * Math.PI / 180; return [Math.cos(a), Math.sin(a)]; };
  var turn = function (n, steps) { var a = ((COMPASS[n] + 45 * steps) % 360 + 360) % 360; return CNAMES.filter(function (c) { return COMPASS[c] === a; })[0]; };
  var opposite = function (n) { return turn(n, 4); };
  var nearestName = function (dx, dy) { var a = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, k = Math.round(a / 45) % 8; return CNAMES.filter(function (c) { return COMPASS[c] === k * 45; })[0]; };
  function dirsIn(s) {
    var out = [], rx = /\b(north|south)[\s-]?(east|west)\b|\b(north|south|east|west)(?:ern)?\b|\b(centre|center|middle|central)\b/gi, m;
    while ((m = rx.exec(s))) out.push(m[1] ? (m[1] + '-' + m[2]).toLowerCase() : m[3] ? m[3].toLowerCase() : 'centre');
    return out;
  }
  function ptsIn(s) { var out = [], rx = /(-?\d+(?:\.\d+)?)\s*%\s*(?:[,;x\/]\s*)?(-?\d+(?:\.\d+)?)\s*%|(-?\d+(?:\.\d+)?)\s*[,;\/]\s*(-?\d+(?:\.\d+)?)/g, m; while ((m = rx.exec(s))) { var a = m[1] !== undefined ? m[1] : m[3], b = m[1] !== undefined ? m[2] : m[4]; out.push([WM.clamp(+a, 0, 100) / 100, WM.clamp(+b, 0, 100) / 100]); } return out; }
  // fraction-of-map positions
  var anchorOf = function (n, reach) { if (n === 'centre') return [0.5, 0.5]; var v = vec(n); reach = reach || 0.36; return [0.5 + v[0] * reach, 0.5 + v[1] * reach]; };
  var edgeOf = function (n) { var v = vec(n), t = Math.min(v[0] ? 0.5 / Math.abs(v[0]) : 9, v[1] ? 0.5 / Math.abs(v[1]) : 9); return [WM.clamp(0.5 + v[0] * t, 0, 0.999), WM.clamp(0.5 + v[1] * t, 0, 0.999)]; };
  var cellOf = function (p) { return WM.clamp(Math.floor(p[1] * H), 0, H - 1) * W + WM.clamp(Math.floor(p[0] * W), 0, W - 1); };
  var pctOf = function (i) { var f = function (v) { return String(+v.toFixed(1)); }; return f((X(i) + 0.5) / W * 100) + '% ' + f((Y(i) + 0.5) / H * 100) + '%'; };
  MP.pctOf = pctOf;

  /* ---------- feature directives (where a note wants its settlement: read as placement hints, life.js) ---------- */
  var FEAT = [['river', /\b(river|stream|brook|creek|canal)\b/i], ['coast', /\b(coast|coastline|sea|ocean|shore|bay|gulf)\b/i], ['lake', /\b(lake|pond|lagoon|oasis|tarn|mere)\b/i],
    ['mountains', /\b(mountains?|peaks?|massif|range)\b/i], ['hills', /\b(hills?|knolls?|downs|rise)\b/i], ['ridge', /\bridges?\b/i], ['cliff', /\b(cliffs?|escarpment|bluffs?|scarp)\b/i],
    ['forest', /\b(forest|woods?|woodland|jungle|groves?)\b/i], ['marsh', /\b(marsh|swamp|wetlands?|fen|bog)\b/i], ['desert', /\b(desert|dunes?|sands?)\b/i], ['ice', /\b(ice|glacier|snowfield|icefield)\b/i],
    ['valley', /\b(valley|gorge|canyon|dale)\b/i], ['plateau', /\b(plateau|mesa|tableland)\b/i], ['crater', /\bcrater\b/i], ['island', /\b(island|isle|islet)\b/i], ['wind', /\bwinds?\b/i], ['ore', /\b(ore|lode|seam|deposit|quarry)\b/i]];
  MP.parseFeature = function (s) {
    s = String(s || ''); var best = null;
    FEAT.forEach(function (f) { var m = f[1].exec(s); if (m && (!best || m.index < best.at)) best = { kind: f[0], at: m.index, word: m[0].toLowerCase() }; });
    if (!best) return null;
    var size = /\b(small|little|narrow|minor|low)\b/i.test(s) ? 0.65 : /\b(large|great|wide|broad|big|major|high|vast)\b/i.test(s) ? 1.45 : 1;
    return { kind: best.kind, word: best.word, dirs: dirsIn(s), pts: ptsIn(s), size: size, text: s, stream: /\b(stream|brook|creek)\b/i.test(s) };
  };
  /* ---------- grid tools (the shared ones of WM.Grid) ---------- */
  var bfs = function (seeds, pass, maxD) { return G.bfs(seeds, pass, maxD); };
  // the cells of the cheapest way from a to a goal (a cell: A* with the straight-line estimate weighted by hk; or goal(i):
  // Dijkstra to the first cell where it holds); cost(i, j, diagonal) per step
  function astar(a, goal, cost, hk) {
    var h = null;
    if (typeof goal === 'number' && hk) { var gx = X(goal), gy = Y(goal); h = function (j) { return Math.hypot(X(j) - gx, Y(j) - gy) * hk; }; }
    var R = G.search({ src: a, goal: goal, cost: cost, h: h });
    return R.end < 0 ? null : G.path(R.prev, a, R.end);
  }
  // a diagonal step may not slip between two cells of water (or of anything blocked)
  var corners = G.corners;

  /* ---------- 1: scale ---------- */
  MP.peakPop = function (M) {
    var pop = ST.get(M, 'population') || 0, st = String(ST.get(M, 'status') || ''), tr = String(ST.get(M, 'populationTrend') || ''), cls = ST.cls(M);
    if (/Abandon|Ruin/.test(st) || pop === 0) return Math.max(pop * 4, (ST.get(M, 'foundingPopulation') || 0) * 3, cls.lo || 40, 40);
    if (/Declin/.test(st + tr)) return pop * 1.45;
    return pop;
  };
  function footprintKm2(M, T) {
    var cls = ST.cls(M), tier = cls.tier, etl = ST.get(M, 'effectiveTL') || 0, peak = MP.peakPop(M);
    var dens = [500, 1100, 2400, 5200, 8500][tier] * (etl >= 4 ? 1.25 : etl <= 1 ? 0.8 : 1) * (T.sealed ? 3 : 1) * (ST.kindOf(cls) === 'rural' ? 0.6 : 1) * (/Planned/.test(ST.get(M, 'layout') || '') ? 1.1 : 1);
    if (cls.form === 'tower') dens = 60000;
    var resid = peak / dens, other = resid * (tier >= 3 ? 0.35 : 0.2) + ((M.ent.facilities || []).some(function (f) { return /port|pad|mine|factory|refinery/.test(f.key || ''); }) ? 0.02 + resid * 0.08 : 0);
    return Math.max(tier <= 0 ? 0.004 : 0.015, resid + other);
  }
  var SCALES = [2, 3, 5, 8, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000];
  function chooseScale(km2) { for (var k = 0; k < SCALES.length; k++) if (km2 * 1e6 / (SCALES[k] * SCALES[k]) <= N * 0.26) return SCALES[k]; return SCALES[SCALES.length - 1]; }

  /* ---------- 3: the ground, surveyed from the planet's surface ---------- */
  // Everything here is read from the surface as the map draws it (WM.Field.survey): the ground's height, the sea and
  // the lakes, the swamp pools, the map's own rivers at their own width, and the cover of the simulation cell each
  // point is coloured from. Nothing is invented, so the town and the surface are one land: the coast the town is built
  // down to is the coast the map shows, and the river its bridges cross is the river the map draws.
  var FOREST = [6, 7, 8, 14, 15, 27, 28, 29], SAND = [11, 12, 20], MARSH = [17, 18], ROCK = [21, 24];
  function ground(T, S, P, R) {
    var e = T.elev, i, k, noise = new WM.Noise(R);
    for (i = 0; i < N; i++) {
      e[i] = S.elev[i];
      if (S.sea[i]) T.water[i] = 1; else if (S.lake[i]) T.water[i] = 4; else if (S.pool[i] > 0.3) T.water[i] = 3;
    }
    T.hasSea = false; for (i = 0; i < N; i++) if (T.water[i] === 1) { T.hasSea = true; break; }
    var dry = []; for (i = 0; i < N; i++) if (!T.water[i]) dry.push(e[i]); dry.sort(function (a, b) { return a - b; });
    T.relief = dry.length ? Math.max(3, dry[Math.floor(dry.length * 0.9)] - dry[Math.floor(dry.length * 0.1)]) : 3;
    // the map's rivers: each run of a river line across the frame becomes a chain of cells, stamped at the river's
    // width (4.5 m per square root of its discharge, the width the map draws it at) and laid at a level that only falls
    T.rivers = []; T.lakes = [];
    S.rivers.forEach(function (rv) {
      var path = [], wid = [], last = -1;
      for (k = 1; k < rv.pts.length; k++) {
        var a = rv.pts[k - 1], b = rv.pts[k], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2));
        for (var t = 0; t <= n; t++) {
          var x = Math.floor(a[0] + (b[0] - a[0]) * t / n), y = Math.floor(a[1] + (b[1] - a[1]) * t / n); if (!inb(x, y)) continue;
          var c = y * W + x; if (c === last) continue;
          if (last >= 0 && X(last) !== x && Y(last) !== y) { var cc = corners(last, c)[0]; path.push(cc); wid.push(rv.widthM[k - 1]); } // 4-connected
          path.push(c); wid.push(rv.widthM[k - 1] + (rv.widthM[k] - rv.widthM[k - 1]) * t / n); last = c;
        }
      }
      if (path.length < 2) return;
      var cut = path.findIndex(function (c) { return T.water[c] === 1; }); if (cut > 0) { path = path.slice(0, cut + 1); wid = wid.slice(0, cut + 1); } else if (cut === 0) return;
      var ri = T.rivers.length, maxW = Math.max.apply(null, wid), isWater = maxW / T.cellM >= 0.55, h = e[path[0]], cells = [], pts = [];
      path.forEach(function (c, idx) {
        if (T.water[c] === 4 || T.water[c] === 1) { h = Math.min(h, e[c] + 1); pts.push([X(c) + 0.5, Y(c) + 0.5]); return; }
        h = Math.min(h, e[c]) - 0.02 * T.cellM / 50;
        var wc = wid[idx] / T.cellM, rad = Math.max(0, (Math.round(wc) - 1) / 2), fpR = Math.min(30, Math.max(2, Math.round(wid[idx] * 10 / T.cellM))), cx = X(c), cy = Y(c), r = Math.ceil(rad);
        for (var dy = -r; dy <= r; dy++) for (var dx = -r; dx <= r; dx++) {
          if (Math.hypot(dx, dy) > rad + 0.01 || !inb(cx + dx, cy + dy)) continue; var j = (cy + dy) * W + cx + dx; if (T.water[j] === 1 || T.water[j] === 4) continue;
          if (isWater) { T.water[j] = 2; T.riverW[j] = wid[idx]; } else T.stream[j] = 1; e[j] = Math.min(e[j], h - (isWater ? 2 : 0.5));
          if (T.rIdx[j] < 0) { T.rIdx[j] = idx; T.rId[j] = ri; T.rNear[j] = idx; } T.rLvl[j] = h; T.rFpr[j] = fpR; cells.push(j);
        }
        pts.push([cx + 0.5, cy + 0.5]);
      });
      var p0 = pts[0], p1 = pts[pts.length - 1];
      T.rivers.push({ pts: pts, widthM: Math.round(maxW), water: isWater, kind: maxW >= 12 ? 'River' : 'Stream', from: nearestName(p0[0] - W / 2, p0[1] - H / 2), to: nearestName(p1[0] - W / 2, p1[1] - H / 2), idx: ri, n: path.length, line: rv.line });
    });
    var src = []; for (i = 0; i < N; i++) if (T.rIdx[i] >= 0) src.push(i);
    carry(T, src, 40); // distance to the nearest channel, its level and floodplain reach (for the flood hazard)
    // cover, from the simulation cell the map colours each point from
    for (i = 0; i < N; i++) {
      if (T.water[i]) continue;
      var b = P.biome ? P.biome[S.cell[i]] : -1, x2 = i % W, y2 = (i / W) | 0, cv = T.barren ? 4 : 0;
      if (b === 4 || (P.ice && P.ice[S.cell[i]] === 2)) cv = 3;
      else if (MARSH.indexOf(b) >= 0 && S.wet[i] > 0.3) cv = 5;
      else if (SAND.indexOf(b) >= 0) cv = 2;
      else if (ROCK.indexOf(b) >= 0) cv = 4;
      else if (T.bio && FOREST.indexOf(b) >= 0) cv = noise.fbm(x2 * 0.06, y2 * 0.06, 7.7, 3) > -0.28 ? 1 : 0; // woods, with clearings
      T.cover[i] = cv;
    }
    if (T.frozen) for (i = 0; i < N; i++) if (!T.water[i] && T.cover[i] !== 4) T.cover[i] = 3;
    // the other towns of the planet whose built-up area reaches into the frame: their ground is theirs
    T.other = new Int16Array(N).fill(-1); T.neighbours = [];
    S.towns.forEach(function (tw) {
      if (T.selfTown !== undefined && tw.index === T.selfTown) return;
      var rC = tw.rKm * 1000 / T.cellM, x0 = Math.max(0, Math.floor(tw.x - rC)), x1 = Math.min(W - 1, Math.ceil(tw.x + rC)), y0 = Math.max(0, Math.floor(tw.y - rC)), y1 = Math.min(H - 1, Math.ceil(tw.y + rC));
      for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) if (Math.hypot(x + 0.5 - tw.x, y + 0.5 - tw.y) <= rC && !T.water[y * W + x]) T.other[y * W + x] = tw.index;
      T.neighbours.push({ name: tw.name, pop: tw.pop, dir: nearestName(tw.x - W / 2, tw.y - H / 2), km: +(Math.hypot(tw.x - W / 2, tw.y - H / 2) * T.cellM / 1000).toFixed(1), index: tw.index });
    });
    // the nearest ore body (its direction from the frame, inside it if it is close)
    var dep = null, dd = 1e9; S.deposits.forEach(function (d) { var dist = Math.hypot(d.x - W / 2, d.y - H / 2); if (dist < dd) { dd = dist; dep = d; } });
    if (dep && dd * T.cellM < 60000) { T.ore = [WM.clamp(dep.x / W, 0.08, 0.92), WM.clamp(dep.y / H, 0.08, 0.92)]; T.oreName = WM.RESOURCES && WM.RESOURCES[dep.type] ? WM.RESOURCES[dep.type].n.split(' ')[0] : cap(dep.type); }
    derive(T, noise);
  }
  // breadth-first from the river channels, copying each channel cell's river, position, water level and floodplain reach
  function carry(T, src, maxD) {
    var d = T.rDist, q = new Int32Array(N), h = 0, t = 0; d.fill(32767);
    src.forEach(function (i) { d[i] = 0; q[t++] = i; });
    while (h < t) {
      var i = q[h++], nd = d[i] + 1; if (nd > maxD) continue; var x = i % W, y = (i / W) | 0;
      for (var k = 0; k < 4; k++) { var nx = x + NB8[k][0], ny = y + NB8[k][1]; if (!inb(nx, ny)) continue; var j = ny * W + nx; if (d[j] <= nd || T.water[j] === 1 || T.water[j] === 4) continue; d[j] = nd; T.rId[j] = T.rId[i]; T.rNear[j] = T.rNear[i]; T.rLvl[j] = T.rLvl[i]; T.rFpr[j] = T.rFpr[i]; q[t++] = j; }
    }
  }
  // grade, water distances, navigable water and the hazards that follow from the ground
  function derive(T, noise) {
    var e = T.elev, i;
    for (i = 0; i < N; i++) { var x = i % W, y = (i / W) | 0, m = 0; if (x > 0) m = Math.max(m, Math.abs(e[i] - e[i - 1])); if (x < W - 1) m = Math.max(m, Math.abs(e[i] - e[i + 1])); if (y > 0) m = Math.max(m, Math.abs(e[i] - e[i - W])); if (y < H - 1) m = Math.max(m, Math.abs(e[i] - e[i + W])); T.grade[i] = m / T.cellM; }
    var fw = [], sea = [], nav = []; for (i = 0; i < N; i++) { if (T.water[i] === 2 || T.water[i] === 4 || T.stream[i]) fw.push(i); if (T.water[i] === 1) sea.push(i); if (T.water[i] === 1 || T.water[i] === 4 || (T.water[i] === 2 && T.riverW[i] >= 15)) nav.push(i); }
    T.dFresh = bfs(fw); T.dSea = bfs(sea); T.dNav = bfs(nav);
    var surgeD = Math.max(2, Math.round(900 / T.cellM));
    for (i = 0; i < N; i++) {
      if (T.water[i]) continue; T.hazard[i] = 0;
      if (T.rDist[i] <= Math.max(1, T.rFpr[i]) && e[i] - T.rLvl[i] < 2.6) T.hazard[i] = 1;
      else if (T.dSea[i] <= surgeD && e[i] < 4.5 && T.hasSea) T.hazard[i] = 3;
      else if (T.grade[i] > 0.4) T.hazard[i] = 2;
      else if (T.cover[i] === 3 && noise.n3((i % W) * 0.2, ((i / W) | 0) * 0.2, 12.5) > 0.5) T.hazard[i] = 5;
    }
    // a river lays silt and gravel over its floodplain, even on a world with no soil
    for (i = 0; i < N; i++) if (T.hazard[i] === 1 && T.cover[i] === 4) T.cover[i] = 6;
    // crossing length of each water cell (metres along its narrowest run); water that runs off the map is not bridged
    var lim = BRIDGE_LIMIT[WM.clamp(Math.floor(T.etl), 0, 5)];
    for (i = 0; i < N; i++) {
      T.cross[i] = 0; if (!T.water[i]) continue; var x0 = i % W, y0 = (i / W) | 0, best = Infinity;
      [[1, 0], [0, 1], [1, 1], [1, -1]].forEach(function (d) {
        var n = 1, off = false, xx, yy;
        for (xx = x0 + d[0], yy = y0 + d[1]; ; xx += d[0], yy += d[1]) { if (!inb(xx, yy)) { off = true; break; } if (!T.water[yy * W + xx]) break; n++; }
        for (xx = x0 - d[0], yy = y0 - d[1]; ; xx -= d[0], yy -= d[1]) { if (!inb(xx, yy)) { off = true; break; } if (!T.water[yy * W + xx]) break; n++; }
        if (off) return; var step = T.cellM * (d[0] && d[1] ? 1.414 : 1), len = T.water[i] === 2 ? Math.max(T.riverW[i], (n - 1) * step) : n * step; best = Math.min(best, len);
      });
      T.crossM[i] = best; T.cross[i] = best <= lim ? 1 : 0;
      if (T.water[i] === 3) { T.cross[i] = 1; if (!isFinite(best)) T.crossM[i] = 9999; } // a swamp pool is shallow: a causeway crosses it at any length
    }
  }

  /* ---------- 4: the founding point and special spots ---------- */
  function spots(M, T, R) {
    var facs = M.ent.facilities || [], need = function (re) { return facs.some(function (f) { return re.test(f.key || ''); }); }, out = {};
    var pick = function (score) { var b = -1, bs = -1e9; for (var i = 0; i < N; i++) { if (T.water[i]) continue; var x = i % W, y = (i / W) | 0; if (x < 8 || y < 6 || x > W - 9 || y > H - 7) continue; var s = score(i, x, y); if (s > bs) { bs = s; b = i; } } return b; };
    if (need(/mine|refinery/)) out.mine = pick(function (i, x, y) { var r = Math.hypot(x - W / 2, y - H / 2) / (W / 2); if ((r < 0.2 && !T.ore) || r > 0.8) return -1e9; return (T.ore ? 6 * Math.exp(-Math.hypot(x - T.ore[0] * W, y - T.ore[1] * H) / (W * 0.06)) : 0) + (T.elev[i] - T.relief) / (T.relief + 1) + T.grade[i] * 4 + R() * 0.6 - (T.hazard[i] === 1 ? 1 : 0); });
    if (need(/ruinsite/)) out.ruins = pick(function (i, x, y) { var r = Math.hypot(x - W / 2, y - H / 2) / (W / 2); return (r > 0.15 && r < 0.55 ? 1 : 0) + R() - T.grade[i] * 2; });
    if (need(/sawmill/)) out.timber = pick(function (i, x, y) { var f = 0; for (var q = -2; q <= 2; q++) for (var p = -2; p <= 2; p++) if (inb(x + p, y + q) && T.cover[(y + q) * W + x + p] === 1) f++; return f / 25 - T.dFresh[i] * 0.05 + R() * 0.3 - Math.hypot(x - W / 2, y - H / 2) / W; });
    return out;
  }
  function founding(M, T, R, fixedCell) {
    var wt = (M.ent.site || {}).weights || { water: 1, build: 0.8, hazard: -1 }, g = function (k) { return wt[k] || 0; };
    var hasNav = T.dNav.some(function (v) { return v < 32767; });
    var best = -1, bs = -1e9, why = null, mean = function (i) { var x = i % W, y = (i / W) | 0, s = 0, n = 0; for (var k = 0; k < 8; k++) { var xx = x + NB8[k][0] * 6, yy = y + NB8[k][1] * 6; if (inb(xx, yy)) { s += T.elev[yy * W + xx]; n++; } } return n ? s / n : T.elev[i]; };
    var res = T.spots.mine !== undefined ? T.spots.mine : T.spots.ruins;
    // a coastal or island site, or a town with a water port, is founded at its harbour: the shore is not optional
    var harbour = hasNav && (/Coastal|Island|Ocean/.test(String(ST.get(M, 'siteType') || '')) || (M.ent.facilities || []).some(function (f) { return /^(port|docks)$/.test(f.key || ''); })) ? 5 : 0;
    var factors = function (i) {
      var x = i % W, y = (i / W) | 0, cd = Math.hypot((x - W / 2) / W, (y - H / 2) / H) * 2;
      return { water: Math.exp(-T.dFresh[i] * T.cellM / 350), coast: hasNav ? Math.exp(-T.dNav[i] * T.cellM / 250) : 0, build: 1 - WM.clamp(T.grade[i] / 0.15, 0, 1),
        defence: WM.clamp((T.elev[i] - mean(i)) / (T.relief * 0.12 + 2), -1, 1) + (T.dFresh[i] <= 2 && T.water[i] === 0 ? 0.15 : 0), resource: res !== undefined ? Math.exp(-cdist(i, res) / (W * 0.12)) : 0,
        route: T.dFresh[i] <= 3 && T.rDist[i] <= 3 ? 0.7 : 0.3, food: (T.hazard[i] === 1 ? 0.5 : 0) + (T.cover[i] === 0 ? 0.3 : 0), shelter: WM.clamp((mean(i) - T.elev[i]) / (T.relief * 0.1 + 2), 0, 1), hazard: T.hazard[i] ? 1 : 0, centre: cd };
    };
    if (typeof fixedCell === 'number' && fixedCell >= 0) { var fc = fixedCell; if (T.water[fc]) { var dd = bfs([fc]), b2 = -1; for (var j = 0; j < N; j++) if (!T.water[j] && (b2 < 0 || dd[j] < dd[b2])) b2 = j; fc = b2; } return { cell: fc, why: 'Placed where the note puts the core district.' }; }
    for (var i = 0; i < N; i++) {
      if (T.water[i]) continue; var x = i % W, y = (i / W) | 0; if (x < W * 0.14 || x > W * 0.86 || y < H * 0.14 || y > H * 0.86) continue;
      var F = factors(i), s = g('water') * F.water + g('coast') * F.coast + g('build') * F.build + g('defence') * F.defence + g('resource') * F.resource + g('route') * F.route + g('food') * F.food * 0.5 + g('shelter') * F.shelter * 0.5 + g('hazard') * F.hazard + harbour * F.coast - F.centre * (harbour ? 1.3 : 2.2) + R() * 0.12;
      if (s > bs) { bs = s; best = i; why = F; }
    }
    if (best < 0) best = (H >> 1) * W + (W >> 1);
    var F2 = why || factors(best), terms = [['fresh water', g('water') * F2.water], ['a landing or harbour', g('coast') * F2.coast], ['level ground', g('build') * F2.build], ['a defensible rise', g('defence') * F2.defence], ['the resource', g('resource') * F2.resource], ['a crossing place', g('route') * F2.route], ['fertile ground', g('food') * F2.food * 0.5], ['shelter', g('shelter') * F2.shelter * 0.5]]
      .filter(function (t) { return t[1] > 0.05; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 3).map(function (t) { return t[0]; });
    return { cell: best, why: 'The first buildings went where the founding reason’s needs met best: ' + (terms.join(', ') || 'the most level dry ground') + (F2.hazard ? ' (accepting some hazard)' : '') + '.' };
  }

  /* ---------- 5, 8: roads ---------- */
  function roadCost(T, opt) {
    var maxG = opt.maxGrade || 0.38, g0 = opt.grade0 || 0.07;
    return function (i, j, dg) {
      if (dg) { var cc = corners(i, j); if (T.water[cc[0]] || T.water[cc[1]]) return Infinity; }
      var d = dg ? 1.414 : 1;
      if (T.water[j]) { if (!T.cross[j] || opt.noWater) return Infinity; return d * (opt.water || 8); }
      if (opt.inside && !opt.inside(j)) return Infinity;
      var gr = Math.abs(T.elev[j] - T.elev[i]) / (T.cellM * d); if (gr > maxG) return Infinity;
      var c = d * (1 + (gr / g0) * (gr / g0) * (opt.gk || 1.5));
      if (T.hazard[j] === 1) c += 0.5 * d; if (T.cover[j] === 1) c += 0.3 * d; if (T.cover[j] === 5) c += 0.8 * d;
      if (T.road[j]) c *= opt.reuse || 0.4;
      return c;
    };
  }
  function bridgeKind(tl, lenM, river) { if (tl <= 0) return lenM <= 12 && river ? 'Ford' : 'Log bridge'; if (tl <= 1) return lenM <= 15 && river ? 'Ford' : lenM <= 35 ? 'Timber bridge' : 'Stone bridge'; if (tl <= 2) return lenM <= 60 ? 'Stone bridge' : 'Iron bridge'; if (tl <= 3) return lenM > 300 ? 'Suspension bridge' : 'Steel bridge'; return lenM > 800 ? 'Grav-anchored span' : 'Composite span'; }
  function addRoad(T, path, cls, kind, name) {
    if (!path || path.length < 2) return null;
    var r = { pts: path.map(function (c) { return [X(c) + 0.5, Y(c) + 0.5]; }), cells: path, cls: cls, kind: kind, name: name || '', bridges: [] }, run = [];
    var flush = function () { if (!run.length) return; var lenM = run.reduce(function (a, c) { return Math.max(a, T.crossM[c]); }, 0), riv = run.some(function (c) { return T.water[c] === 2 || T.water[c] === 3; }), mid = run[run.length >> 1]; r.bridges.push({ cells: run.slice(), lenM: Math.round(lenM), kind: T.sealed ? 'Pressurised bridge' : run.every(function (c) { return T.water[c] === 3; }) ? 'Causeway' : bridgeKind(T.etl, lenM, riv), at: [X(mid) + 0.5, Y(mid) + 0.5] }); run = []; };
    path.forEach(function (c) { if (T.water[c]) run.push(c); else flush(); T.road[c] = Math.max(T.road[c], cls === 'main' ? 3 : cls === 'arterial' ? 2 : 1); }); flush();
    T.roads.push(r); return r;
  }
  function roadKind(T, cls) {
    var e = T.etl; if (T.sealed) return cls === 'main' ? 'Surface track' : 'Pressurised corridor';
    if (cls === 'main') return e <= 0 ? 'Trail' : e <= 1 ? 'Dirt road' : e <= 2 ? 'Paved road' : e <= 3 ? 'Highway' : 'Transitway';
    if (cls === 'arterial') return e <= 0 ? 'Path' : e <= 1 ? 'Track' : e <= 2 ? 'Street' : 'Avenue';
    if (cls === 'grid') return 'Grid street'; if (cls === 'track') return e <= 1 ? 'Track' : 'Service road';
    return e <= 1 ? 'Lane' : 'Street';
  }
  function parseRoad(s) { var m = /^\s*([^:]+?)\s*:\s*(?:from\s+)?(.+?)\s+to\s+(.+?)\s*$/i.exec(String(s || '')); return m ? { name: m[1], a: m[2], b: m[3], text: s } : null; }
  // resolve a road end: a district name, a compass point (an edge), or a "x, y" position
  function endCell(T, s, dists, seeds) {
    var lc = String(s).toLowerCase().replace(/\s*\(.*$/, '').trim(), k = dists.findIndex(function (d) { return d.name.toLowerCase() === lc; });
    if (k >= 0 && seeds && seeds[k] !== undefined) return { cell: seeds[k], district: k };
    if (k >= 0) return { district: k };
    var p = ptsIn(s); if (p.length) return { cell: cellOf(p[0]), edge: /\b(edge|north|south|east|west)\b/i.test(s) };
    var d = dirsIn(s)[0]; if (d && d !== 'centre') return { cell: cellOf(edgeOf(d)), edge: true, dir: d };
    if (d === 'centre') return { cell: T.core };
    return null;
  }
  function exits(M, T, R, L, defined, dists) {
    var tier = ST.cls(M).tier, n = T.sealed ? 1 : [1, 1, 2, 3, 4][tier], cost = roadCost(T, { maxGrade: T.etl <= 1 ? 0.45 : 0.35 }), made = [], out = [];
    var hinter = (M.ent.hinterland || []).map(function (h) { return h.name; }), names = [];
    var nameFor = function (k) { var base = hinter[k] ? hinter[k] : L.name(); var nm = T.sealed ? base + ' Track' : base + ' ' + (T.etl <= 1 ? R.pick(['Way', 'Road', 'Track']) : T.etl <= 2 ? 'Road' : R.pick(['Highway', 'Road', 'Causeway'])); names.push(nm); return nm; };
    var anc = M.ent.site && M.ent.site.anchor, Sv = T.survey, routes = anc && anc.routes ? anc.routes.filter(function (r) { return r.kind === 'land'; }).slice(0, 6) : [];
    // on the planet's surface the main roads are the planet's own: each follows its road on the map from the centre out
    // of the frame (the road's line rasterised into a corridor the router is drawn along), named for the town it leads
    // to, so the town and the surface show one network. only: which routes (all when omitted); named: names a note gave them
    var planetRoads = function (only, named) {
      var word = T.etl <= 2 ? 'Road' : 'Highway', cx0 = W / 2, cy0 = H / 2;
      routes.forEach(function (rt, k) {
        if (only && only.indexOf(rt) < 0) return;
        var runs = Sv.roads.filter(function (r) { return r.index === rt.index && !r.sea && !r.river; }); if (!runs.length) return;
        var near = function (r) { return r.pts.reduce(function (a, q) { return Math.min(a, Math.hypot(q[0] - cx0, q[1] - cy0)); }, 1e9); };
        var run = runs.reduce(function (a, r) { return near(r) < near(a) ? r : a; }), kc = 0, bd = 1e9;
        run.pts.forEach(function (q, j) { var d = Math.hypot(q[0] - cx0, q[1] - cy0); if (d < bd) { bd = d; kc = j; } });
        // the side the route leaves by; a road that ends at the town has only one side, whichever way it was walked
        var fwd = run.pts.slice(kc), back = run.pts.slice(0, kc + 1).reverse(), far = function (sd) { var q = sd[sd.length - 1]; return sd.length > 1 && Math.hypot(q[0] - cx0, q[1] - cy0) > 3; };
        var side = rt.step > 0 ? (far(fwd) ? fwd : back) : (far(back) ? back : fwd); if (!far(side)) return;
        // where the road leaves the frame (or ends inside it, at a neighbour)
        var line = [side[0]], exitP = null;
        for (var q = 1; q < side.length && !exitP; q++) {
          var a = side[q - 1], b = side[q], t1 = 1;
          [[b[0] - a[0], 0 - a[0]], [a[0] - b[0], a[0] - (W - 0.01)], [b[1] - a[1], 0 - a[1]], [a[1] - b[1], a[1] - (H - 0.01)]].forEach(function (pq) { if (pq[0] < 0) { var t = pq[1] / pq[0]; if (t >= 0 && t < t1) t1 = t; } });
          var e = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1]; line.push(e); if (t1 < 1) exitP = e;
        }
        var end = exitP || line[line.length - 1], ec = Math.min(H - 1, Math.max(0, Math.floor(end[1]))) * W + Math.min(W - 1, Math.max(0, Math.floor(end[0]))), lc = [];
        for (var q2 = 1; q2 < line.length; q2++) { var a2 = line[q2 - 1], b2 = line[q2], nn = Math.max(1, Math.ceil(Math.hypot(b2[0] - a2[0], b2[1] - a2[1]) * 2)); for (var t2 = 0; t2 <= nn; t2++) { var xx = Math.floor(a2[0] + (b2[0] - a2[0]) * t2 / nn), yy = Math.floor(a2[1] + (b2[1] - a2[1]) * t2 / nn); if (inb(xx, yy)) lc.push(yy * W + xx); } }
        var dl = bfs(lc, null, 14), corr = function (i, j, dg) { var c = cost(i, j, dg); return c < Infinity ? c * (0.3 + 0.7 * WM.smooth(0.8, 5, dl[j])) : c; };
        if (T.water[ec]) { var dw = bfs([ec], null, 40), bc = -1; for (var q3 = 0; q3 < N; q3++) if (!T.water[q3] && dw[q3] < 32767 && (bc < 0 || dw[q3] < dw[bc])) bc = q3; if (bc < 0) return; ec = bc; }
        var p = astar(T.core, ec, corr, 0.3); if (!p) return;
        if (rt.to && made.some(function (m) { return m.to === rt.to; })) return;
        var nm = named && named[rt.index] ? named[rt.index].name : rt.to ? rt.to + ' ' + word : nameFor(k); if (!(named && named[rt.index]) && names.indexOf(nm) >= 0 && rt.to) nm = rt.to + ' ' + (word === 'Road' ? 'Way' : 'Road'); names.push(nm);
        var rd3 = addRoad(T, p, 'main', roadKind(T, 'main'), nm); if (!rd3) return;
        rd3.exit = true; rd3.dir = nearestName(X(ec) - X(T.core), Y(ec) - Y(T.core)); rd3.to = rt.to; rd3.planet = true; rd3.planetRoad = rt.index; rd3.planetCls = rt.cls; rd3.traffic = rt.traffic; made.push(rd3);
        if (named && named[rt.index]) rd3.text = named[rt.index].text;
        out.push(rd3.name + ': ' + (dists[0] ? dists[0].name : 'centre') + ' to ' + rd3.dir + ' (' + pctOf(ec) + ')');
      });
    };
    if (defined) {
      // a road the note names after a planet route ("Cistat Road: ...") is that route again, laid the same way as when it
      // was generated, so a copied note rebuilds the same streets; any other road is routed as written
      var viaP = Sv && routes.length && !T.sealed ? function (r) { return routes.filter(function (rt) { return rt.to && r.name.toLowerCase().indexOf(rt.to.toLowerCase()) === 0; })[0]; } : null;
      var wantP = [], namedP = {}, rest = [];
      defined.forEach(function (s) { var r = parseRoad(s), rt = r && viaP ? viaP(r) : null; if (rt && wantP.indexOf(rt) < 0) { wantP.push(rt); namedP[rt.index] = r; } else rest.push(s); });
      if (wantP.length) planetRoads(wantP, namedP);
      rest.forEach(function (s) {
        var r = parseRoad(s); if (!r) { T.notes.push({ level: 'warning', text: 'settlementMapRoads entry "' + s + '" is not "Name: from A to B"; ignored', prop: 'settlementMapRoads' }); return; }
        var a = endCell(T, r.a, dists), b = endCell(T, r.b, dists);
        if (!a || !b) { T.notes.push({ level: 'warning', text: 'Road "' + r.name + '": cannot place "' + (!a ? r.a : r.b) + '"', prop: 'settlementMapRoads' }); return; }
        if (a.district === 0 || a.cell === T.core || (a.cell === undefined && a.district === 0)) a = { cell: T.core };
        if (a.cell === undefined || b.cell === undefined) { T.pendingRoads.push(r); return; } // between districts: routed once the districts exist
        var p = astar(a.cell, b.cell, cost, 0.6); if (!p) { T.notes.push({ level: 'warning', text: 'Road "' + r.name + '" cannot be routed over this ground (water too wide to bridge at TL' + T.etl + ', or too steep)', prop: 'settlementMapRoads' }); return; }
        var rd = addRoad(T, p, 'main', roadKind(T, 'main'), r.name); if (!rd) return; rd.exit = !!b.edge; rd.text = r.text; made.push(rd);
      });
      return made;
    }
    var cands = CNAMES.map(function (d) { var e = edgeOf(d), j = (R() - 0.5) * 0.16, v = vec(d); return { dir: d, cell: cellOf([WM.clamp(e[0] - v[1] * j, 0, 0.999), WM.clamp(e[1] + v[0] * j, 0, 0.999)]) }; });
    if (Sv && routes.length && !T.sealed) {
      planetRoads(null, null);
      if (made.length) { T.exitText = out; return made; }
    }
    // no planet road reaches the town: tracks out to its own hinterland
    for (var k = 0; k < n; k++) {
      var best = null;
      cands.forEach(function (c) {
        if (made.some(function (m) { return m.dir === c.dir; })) return;
        var sep = made.reduce(function (a, m) { var d = Math.abs(COMPASS[m.dir] - COMPASS[c.dir]); d = Math.min(d, 360 - d); return Math.min(a, d); }, 360);
        if (made.length && sep < 80) return;
        var p = astar(T.core, c.cell, cost, 0.6); if (!p) return;
        var cst = 0; for (var q = 1; q < p.length; q++) cst += cost(p[q - 1], p[q], X(p[q - 1]) !== X(p[q]) && Y(p[q - 1]) !== Y(p[q]));
        cst = cst / Math.max(1, cdist(T.core, c.cell)) + R() * 0.3; if (!best || cst < best.cst) best = { c: c, p: p, cst: cst };
      });
      if (!best) break;
      var rd2 = addRoad(T, best.p, 'main', roadKind(T, 'main'), nameFor(k)); if (!rd2) break; rd2.exit = true; rd2.dir = best.c.dir; made.push(rd2);
      out.push(rd2.name + ': ' + (dists[0] ? dists[0].name : 'centre') + ' to ' + best.c.dir + ' (' + pctOf(best.c.cell) + ')');
    }
    T.exitText = out;
    return made;
  }

  /* ---------- 6: growth ---------- */
  function grow(M, T, R, cells) {
    var noise = new WM.Noise(R), near = bfs((function () { var s = []; for (var i = 0; i < N; i++) if (T.road[i]) s.push(i); return s; })(), null, 3);
    var planned = T.planned, rank = T.rank, got = 0;
    // the town spreads outward from its core over the cheapest ground, ranking each dry cell in the order it is taken
    var R = G.search({ src: T.core, n4: true, heap: 2048,
      until: function () { return got >= cells; },
      visit: function (i) { if (!T.water[i]) rank[i] = got++; },
      pass: function (j) { return !((T.water[j] && !T.road[j]) || (T.other && T.other[j] >= 0)); },
      cost: function (i, j) {
        var gr = Math.abs(T.elev[j] - T.elev[i]) / T.cellM, c = 1 + (gr / 0.09) * (gr / 0.09) * 1.6 + (gr > 0.3 ? 6 : 0) + (T.hazard[j] ? 1.3 : 0) + (T.cover[j] === 1 ? 0.3 : 0) + (T.cover[j] === 5 ? 1 : 0) + (T.water[j] ? 1.5 : 0);
        c *= near[j] <= 2 ? (planned ? 0.8 : 0.5) : 1; c += (noise.n3(X(j) * 0.18, Y(j) * 0.18, 5) + 1) * (planned ? 0.08 : 0.35);
        return c;
      } });
    T.footN = got;
    return R.dist;
  }

  /* ---------- 7: districts ---------- */
  function cellFeatures(T) {
    var cx = X(T.core), cy = Y(T.core), maxR = 1, eMin = 1e9, eMax = -1e9, i, F = [];
    for (i = 0; i < N; i++) if (T.rank[i] >= 0) { maxR = Math.max(maxR, Math.hypot(X(i) - cx, Y(i) - cy)); eMin = Math.min(eMin, T.elev[i]); eMax = Math.max(eMax, T.elev[i]); }
    var outside = []; for (i = 0; i < N; i++) if (T.rank[i] < 0) outside.push(i);
    T.depth = bfs(outside); T.maxR = maxR;
    var roadD = bfs((function () { var s = []; for (var q = 0; q < N; q++) if (T.road[q]) s.push(q); return s; })(), null, 40);
    var coreR = T.rDist[T.core] < 40 ? T.rNear[T.core] : null, coreId = T.rId[T.core], wv = T.wind ? T.wind.v : null;
    T.F = function (j) {
      var x = X(j), y = Y(j);
      return { r: Math.hypot(x - cx, y - cy) / maxR, e: (T.elev[j] - eMin) / Math.max(1, eMax - eMin), g: T.grade[j], nav: T.dNav[j], fresh: T.dFresh[j], haz: T.hazard[j], rf: T.footN ? T.rank[j] / T.footN : 0,
        dw: wv ? ((x - cx) * wv[0] + (y - cy) * wv[1]) / maxR : 0, ds: coreR !== null && T.rDist[j] < 40 && T.rId[j] === coreId ? WM.clamp((T.rNear[j] - coreR) / 20, -1, 1) : 0, depth: T.depth[j], road: roadD[j] };
    };
    T.roadD = roadD;
  }
  var DSCORE = {
    'Historic core': function (f) { return -f.r * 4 - f.rf * 2; }, Administrative: function (f) { return -f.r * 3 + f.e - f.rf; }, Civic: function (f) { return -f.r * 3 + f.e * 0.5; },
    Commercial: function (f) { return -f.r * 2.5 - f.road * 0.15; }, Market: function (f) { return -f.r * 2.5 - f.road * 0.25; }, Corporate: function (f) { return -f.r * 2 + f.e * 1.2 - f.dw * 0.5; }, Entertainment: function (f) { return -f.r * 2 - f.road * 0.1; },
    Residential: function (f, R) { return -Math.abs(f.r - 0.55) * 1.5 - f.dw * 0.8 - (f.haz ? 0.8 : 0) + R() * 0.8; }, 'Informal settlement': function (f) { return (f.haz ? 1.5 : 0) + f.dw + f.rf * 2 + f.r - f.e; }, 'Slum or neglected district': function (f) { return (f.haz === 1 ? 2 : f.haz ? 1 : 0) + f.dw * 1.2 + f.ds - f.e * 1.5 + f.r * 0.5; },
    Industrial: function (f, R, T, j) { return f.dw * 2 + f.ds * 1.5 + (T.spots.mine !== undefined ? 3 * Math.exp(-cdist(j, T.spots.mine) / 20) : 0) - Math.min(f.fresh, 20) * 0.03 + f.r - f.g * 4; },
    'Utility and infrastructure zone': function (f) { return f.dw + f.ds * 1.5 + f.r * 1.5 - Math.min(f.fresh, 20) * 0.04; }, Agricultural: function (f) { return f.r * 2 - f.g * 8 + (f.haz === 1 ? 0.6 : 0) + f.rf; },
    'Port or waterfront': function (f) { return (f.nav <= 1 ? 5 : f.nav <= 3 ? 2 : -f.nav * 0.3) - f.g * 4 - f.r * 0.5; }, Starport: function (f, R, T, j) { return flat(T, j) * 4 + f.r * 2 + f.dw * 0.4 - (f.haz ? 2 : 0); },
    'Warehouse and logistics': function (f) { return (f.nav <= 2 ? 2 : 0) - f.road * 0.2 + f.r * 0.6 - f.g * 4; }, Military: function (f) { return f.e * 2 + f.r - f.road * 0.1; }, Religious: function (f) { return f.e * 2.5 - f.r; },
    'Academic or research': function (f) { return -f.dw + f.r * 0.8 + f.e * 0.5; }, 'Protected or restricted zone': function (f) { return f.r * 2 + Math.min(f.road, 10) * 0.15; }, 'Ruins or abandoned quarter': function (f) { return f.rf * 3 + f.r + (f.haz ? 0.5 : 0); }
  };
  function flat(T, j) { var x = X(j), y = Y(j), s = 0, n = 0; for (var q = -2; q <= 2; q++) for (var p = -2; p <= 2; p++) if (inb(x + p, y + q)) { var c = (y + q) * W + x + p; s += T.water[c] ? 1 : T.grade[c]; n++; } return 1 - WM.clamp(s / n / 0.06, 0, 1); }
  function placeSeeds(M, T, R, dists, defined) {
    var cells = []; for (var i = 0; i < N; i++) if (T.rank[i] >= 0) cells.push(i);
    var seeds = new Array(dists.length), minSep = Math.max(3, Math.sqrt(T.footN / Math.max(1, dists.length)) * 0.55), out = [];
    var snap = function (c) { if (T.rank[c] >= 0) return c; var b = cells[0], bd = 1e9; cells.forEach(function (q) { var d = cdist(q, c); if (d < bd) { bd = d; b = q; } }); return b; };
    var used = {};
    // note-defined positions first
    (defined || []).forEach(function (s) {
      var m = /^\s*(.+?)\s*(?:@|:|\bat\b)\s*(.+)$/i.exec(String(s)); if (!m) { T.notes.push({ level: 'warning', text: 'settlementMapDistricts entry "' + s + '" is not "Name @ position"', prop: 'settlementMapDistricts' }); return; }
      var nm = m[1].toLowerCase(), k = dists.findIndex(function (d) { return d.name.toLowerCase() === nm; });
      if (k < 0) k = dists.findIndex(function (d, q) { return seeds[q] === undefined && d.type.toLowerCase().indexOf(nm.split(' ')[0]) >= 0; });
      if (k < 0) { T.notes.push({ level: 'warning', text: 'settlementMapDistricts names "' + m[1] + '", which is not one of the districts', prop: 'settlementMapDistricts' }); return; }
      var p = ptsIn(m[2]), dn = dirsIn(m[2]), c;
      if (p.length) c = cellOf(p[0]);
      else if (dn.length) { if (dn[0] === 'centre') c = T.core; else { var v = vec(dn[0]), bb = -1e9; cells.forEach(function (q) { var s2 = ((X(q) - X(T.core)) * v[0] + (Y(q) - Y(T.core)) * v[1]) / T.maxR; s2 = -Math.abs(s2 - 0.7); if (s2 > bb) { bb = s2; c = q; } }); } }
      else { T.notes.push({ level: 'warning', text: 'No position understood in "' + s + '"', prop: 'settlementMapDistricts' }); return; }
      var sc = snap(c); if (sc !== c) T.notes.push({ level: 'info', text: dists[k].name + ' was placed on the nearest built ground to the note’s position', prop: 'settlementMapDistricts' });
      if (used[sc]) sc = cells.filter(function (q) { return !used[q]; }).sort(function (a, b) { return cdist(a, sc) - cdist(b, sc); })[0];
      seeds[k] = sc; used[sc] = 1; dists[k].mapDefined = true;
    });
    if (seeds[0] === undefined && !used[T.core]) { seeds[0] = T.core; used[T.core] = 1; }
    dists.forEach(function (d, k) {
      if (seeds[k] !== undefined) return;
      var fn = DSCORE[d.type] || DSCORE.Residential, best = -1, bs = -1e9;
      cells.forEach(function (j) {
        if (used[j]) return; var f = T.F(j), s = fn(f, R, T, j);
        seeds.forEach(function (q) { if (q === undefined) return; var dd = cdist(j, q); if (dd < minSep) s -= (minSep - dd) * 0.9; });
        s += R() * 0.2; if (s > bs) { bs = s; best = j; }
      });
      if (best < 0) best = cells[k % cells.length]; seeds[k] = best; used[best] = 1;
    });
    dists.forEach(function (d, k) { out.push(d.name + ' @ ' + pctOf(seeds[k])); });
    T.districtText = out;
    return seeds;
  }
  function regions(T, seeds, tgt) {
    var K = seeds.length, wgt = seeds.map(function () { return 1; }), lab = new Int16Array(N), it, i;
    var step = function (i, j) { var gr = Math.abs(T.elev[j] - T.elev[i]) / T.cellM; return 1 + (gr > 0.15 ? 2.5 : 0) + (T.water[j] ? 4 : 0) + (T.road[j] >= 3 && !T.road[i] ? 0.6 : 0); };
    for (it = 0; it < 14; it++) {
      // each district grows from its seed, weighted so the big ones reach farther; the weights are tuned until the areas fit
      lab.fill(-1); seeds.forEach(function (s, k) { lab[s] = k; });
      G.search({ src: seeds, n4: true, heap: 2048, label: lab,
        pass: function (j) { return !(T.rank[j] < 0 && !(T.water[j] && T.road[j])); },
        cost: function (c, j) { return step(c, j) / wgt[lab[c]]; } });
      var area = new Array(K).fill(0); for (i = 0; i < N; i++) if (T.rank[i] >= 0 && lab[i] >= 0) area[lab[i]]++;
      var err = 0; for (var k2 = 0; k2 < K; k2++) { var r = tgt[k2] / Math.max(1, area[k2]); err = Math.max(err, Math.abs(Math.log(r))); wgt[k2] = WM.clamp(wgt[k2] * Math.pow(r, 0.55), 0.05, 40); }
      if (err < 0.1) break;
    }
    for (i = 0; i < N; i++) if (T.rank[i] < 0) lab[i] = -1;
    return lab;
  }

  /* ---------- 8: arterials, lanes, grid and rail ---------- */
  function streets(M, T, R, dists, seeds) {
    var art = roadCost(T, { maxGrade: 0.3, reuse: 0.35, water: 10 });
    var steep = roadCost(T, { maxGrade: 0.7, grade0: 0.12, reuse: 0.35, water: 10 }), steps = roadCost(T, { maxGrade: 9, grade0: 0.2, reuse: 0.35, water: 10 });
    seeds.forEach(function (s, k) {
      if (k === 0 || T.road[s] >= 2) return; var to = function (j) { return T.road[j] >= 2; }, p = astar(s, to, art), kind = roadKind(T, 'arterial');
      if (!p) { p = astar(s, to, steep); kind = T.etl <= 1 ? 'Switchback path' : 'Switchback road'; }
      if (!p) { p = astar(s, to, steps); kind = T.etl <= 2 ? 'Stepped lane' : 'Funicular and stairs'; }
      if (p) addRoad(T, p.reverse(), 'arterial', kind);
    });
    T.pendingRoads.forEach(function (r) {
      var a = endCell(T, r.a, dists, seeds), b = endCell(T, r.b, dists, seeds);
      if (!a || !b || a.cell === undefined || b.cell === undefined) return;
      var p = astar(a.cell, b.cell, art, 0.6); if (p) { var rd = addRoad(T, p, 'arterial', roadKind(T, 'arterial'), r.name); rd.text = r.text; }
      else T.notes.push({ level: 'warning', text: 'Road "' + r.name + '" cannot be routed', prop: 'settlementMapRoads' });
    });
    if (T.sealed) return;
    var spacingM = T.planned ? (T.etl >= 4 ? 150 : 110) : T.etl <= 1 ? 55 : T.etl <= 2 ? 80 : 110, sp = spacingM / T.cellM;
    T.streetSpacingM = spacingM;
    if (sp < 2.2) { T.notes.push({ level: 'info', text: 'At ' + T.cellM + ' m per cell, individual streets (about ' + spacingM + ' m apart) are below the map’s resolution; only main roads are drawn', prop: 'settlementMapScale' }); return; }
    if (T.planned) {
      // a rotated grid, aligned with the main road out of the core
      var ex = T.roads.filter(function (r) { return r.cls === 'main'; })[0], ang = 0;
      if (ex && ex.pts.length > 3) { var a0 = ex.pts[0], a1 = ex.pts[Math.min(ex.pts.length - 1, 6)]; ang = Math.atan2(a1[1] - a0[1], a1[0] - a0[0]); }
      var ux = Math.cos(ang), uy = Math.sin(ang), ox = X(T.core) + 0.5, oy = Y(T.core) + 0.5, ok = function (x, y) { var xi = Math.floor(x), yi = Math.floor(y); if (!inb(xi, yi)) return false; var c = yi * W + xi; return T.rank[c] >= 0 && T.grade[c] < 0.22 && !T.water[c] && T.lab[c] >= 0 && !/Agricultural|Starport|Ruins/.test(dists[T.lab[c]].type); };
      [[ux, uy], [-uy, ux]].forEach(function (u) {
        var v = [-u[1], u[0]];
        for (var o = -Math.ceil(W / sp); o <= Math.ceil(W / sp); o++) {
          var run = [];
          for (var t = -W; t <= W; t += 0.5) {
            var x = ox + v[0] * o * sp + u[0] * t, y = oy + v[1] * o * sp + u[1] * t;
            if (ok(x, y)) run.push([x, y]); else { if (run.length > 4) T.grid.push({ pts: run, cls: 'grid', kind: 'Grid street' }); run = []; }
          }
          if (run.length > 4) T.grid.push({ pts: run, cls: 'grid', kind: 'Grid street' });
        }
      });
      T.grid.forEach(function (g) { g.pts.forEach(function (p) { var c = Math.floor(p[1]) * W + Math.floor(p[0]); if (!T.road[c]) T.road[c] = 1; }); });
      return;
    }
    // organic lanes: points spread through each district, each joined to the nearest street by the easiest path
    var lane = roadCost(T, { maxGrade: 0.3, reuse: 0.3, water: 12, inside: function (j) { return T.rank[j] >= 0 || T.water[j]; } }), total = 0;
    dists.forEach(function (d, k) {
      var cells = []; for (var i = 0; i < N; i++) if (T.lab[i] === k && T.grade[i] < 0.25) cells.push(i);
      var n = Math.min(14, Math.round(cells.length / (sp * sp) * (/Agricultural|Starport|Ruins|Protected/.test(d.type) ? 0.25 : 1)));
      for (var q = 0; q < n && total < 110; q++) {
        var c = cells[Math.floor(R() * cells.length)]; if (c === undefined || T.roadD2(c) < sp * 0.7) continue;
        var p = astar(c, function (j) { return T.road[j] > 0; }, lane); if (!p || p.length > sp * 4) continue;
        addRoad(T, p.reverse(), 'street', roadKind(T, 'street')); total++;
      }
    });
  }
  function rail(M, T, R, dists, seeds) {
    var tier = ST.cls(M).tier, etl = T.etl, ext = (ST.get(M, 'industries') || []).join(' ');
    if (T.sealed || T.form !== 'terrain' || etl < 2 || (tier < 3 && !(/extraction/i.test(ext) && T.spots.mine !== undefined))) return;
    var stK = dists.findIndex(function (d) { return /Warehouse|Starport|Port|Industrial/.test(d.type); }); var st = stK >= 0 ? seeds[stK] : T.core;
    var cost = roadCost(T, { maxGrade: 0.06, grade0: 0.02, gk: 4, reuse: 0.9, water: 9 }), best = null;
    // the line runs out the way the planet's railway does (its trunk routes, class 3), or else the easiest way out
    var trunks = T.roads.filter(function (r) { return r.planet && r.planetCls >= 3; }).map(function (r) { return r.cells[r.cells.length - 1]; });
    (trunks.length ? trunks : CNAMES.map(function (d) { return cellOf(edgeOf(d)); })).forEach(function (e) { if (e === st) return; var p = astar(st, e, cost, 0.7); if (p && p.length > 1 && (!best || p.length < best.length)) best = p; });
    if (best) { var r = addRoad(T, best, 'rail', etl >= 4 ? 'Maglev line' : 'Railway'); T.roads.pop(); T.rail.push(r); r.station = st; }
    if (T.spots.mine !== undefined && etl >= 2) { var p2 = astar(T.spots.mine, function (j) { return T.road[j] >= 2; }, cost); if (p2 && p2.length > 1) { var r2 = addRoad(T, p2, 'rail', 'Ore line'); T.roads.pop(); T.rail.push(r2); } }
  }

  /* ---------- 9: walls, fields, facilities ---------- */
  function walls(M, T, R, setting) {
    var facs = M.ent.facilities || [], wf = facs.filter(function (f) { return f.key === 'walls'; })[0], s = String(setting || '').toLowerCase();
    if (/^(no|none|false)/.test(s) || (!wf && !/old|whole|all|true|yes|core/.test(s))) return { text: 'None' };
    var age = ST.get(M, 'age') || 0, whole = /whole|all|true|yes/.test(s) || (!/old|core/.test(s) && (T.etl >= 3 || age < 40 || ST.cls(M).tier <= 1)), frac = whole ? 1 : 0.35 + 0.35 * R();
    var lim = Math.round(T.footN * frac), inside = function (i) { return T.rank[i] >= 0 && T.rank[i] < lim; }, edges = [], gates = [];
    for (var i = 0; i < N; i++) { if (!inside(i)) continue; var x = i % W, y = (i / W) | 0;
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (o) { var nx = x + o[0], ny = y + o[1]; if (inb(nx, ny) && (inside(ny * W + nx) || T.water[ny * W + nx] === 1 || T.water[ny * W + nx] === 4)) return; var x0 = o[0] > 0 ? x + 1 : o[0] < 0 ? x : x, y0 = o[1] > 0 ? y + 1 : o[1] < 0 ? y : y; edges.push(o[0] ? [x0, y, x0, y + 1] : [x, y0, x + 1, y0]); }); }
    T.roads.forEach(function (r) { if (r.cls !== 'main' && r.cls !== 'arterial') return; for (var q = 1; q < r.cells.length; q++) { var a = inside(r.cells[q - 1]), b = inside(r.cells[q]); if (a !== b) { var c = a ? r.cells[q - 1] : r.cells[q]; if (!gates.some(function (g) { return Math.hypot(g[0] - X(c) - 0.5, g[1] - Y(c) - 0.5) < 3; })) gates.push([X(c) + 0.5, Y(c) + 0.5, r.name || '']); } } });
    T.walls = { edges: edges, gates: gates, kind: wf ? wf.name : T.etl >= 3 ? 'Perimeter fence' : 'Walls', whole: whole, frac: frac, lim: lim };
    return { text: whole ? 'Whole settlement' : 'Old town' };
  }
  function fields(M, T, R, cost) {
    var facs = M.ent.facilities || [], ag = ((M.ent.econ || {}).flows || []).filter(function (f) { return f.type === 'Agricultural'; })[0];
    if (!facs.some(function (f) { return f.key === 'farms' || f.key === 'pens'; }) || T.sealed || T.form !== 'terrain' || T.etl >= 4 || !T.breathable) return 0;
    var share = ag && ag.dem > 0 ? WM.clamp(ag.out / ag.dem, 0.05, 1) : 0.6, haPP = [1.1, 0.7, 0.4, 0.18][WM.clamp(Math.floor(T.etl), 0, 3)];
    var km2 = (ST.get(M, 'population') || 0) * haPP * share / 100, want = Math.round(km2 * 1e6 / (T.cellM * T.cellM));
    var free = 0; for (var i = 0; i < N; i++) if (T.rank[i] < 0 && !T.water[i] && T.grade[i] < 0.12) free++;
    want = Math.min(want, Math.round(free * 0.55));
    if (want < 3) { T.fieldNote = km2 > 0 ? 'Fields of about ' + (km2 < 1 ? Math.round(km2 * 100) + ' ha' : km2.toFixed(1) + ' km²') + ' lie beyond the map’s edge' : ''; return 0; }
    // fields spread out from the town's edge over the easiest open ground until there are enough of them
    var got = 0, edge = []; for (i = 0; i < N; i++) if (T.rank[i] >= 0) edge.push(i);
    G.search({ src: edge, n4: true, heap: 2048,
      until: function () { return got >= want; },
      visit: function (c) { if (T.rank[c] < 0 && !T.water[c]) { T.field[c] = 1; got++; } },
      pass: function (j) { return T.rank[j] < 0 && !(T.water[j] && !T.road[j]) && !(T.grade[j] > 0.12 && !T.water[j]); },
      cost: function (c, j) { return 1 + (T.hazard[j] === 1 ? -0.4 : T.hazard[j] ? 2 : 0) + (T.cover[j] === 1 ? 0.8 : 0) + (T.cover[j] === 5 ? 3 : 0) + T.grade[j] * 10 + (T.water[j] ? 2 : 0); } });
    T.fieldKm2 = got * T.cellM * T.cellM / 1e6; T.fieldShare = share;
    return got;
  }
  var FSCORE = {
    market: function (f, T, j) { return junction(T, j) - f.r * 3; }, granary: function (f, T, j) { return junction(T, j) * 0.5 - f.r * 2; }, admin: function (f) { return -f.r * 3 + f.e; }, court: function (f) { return -f.r * 2.5 + f.e * 0.5; },
    temple: function (f) { return f.e * 3 - f.r; }, watch: function (f, T, j) { return f.e * 2 - f.depth * 0.08 - gateD(T, j) * 0.05; }, barracks: function (f, T, j) { return -gateD(T, j) * 0.12 + f.e * 0.5; }, armoury: function (f, T, j) { return -gateD(T, j) * 0.1 - f.r; },
    water: function (f, T) { return T.etl <= 2 ? -Math.min(f.fresh, 30) * 1.2 - f.ds * 3 : -f.ds * 2 - f.depth * 0.1 - Math.min(f.fresh, 30) * 0.3; }, sanitation: function (f) { return f.ds * 3 + f.dw * 1.5 - f.depth * 0.15 - Math.min(f.fresh, 20) * 0.1; },
    power: function (f, T) { return T.etl <= 1 && T.rivers.length ? -Math.min(f.fresh, 30) * 2 : f.dw - f.depth * 0.1; }, pens: function (f) { return -f.depth * 0.3 + f.r; }, foodplant: function (f) { return f.dw - f.road * 0.2; },
    clinic: function (f) { return -f.r * 1.5 - f.road * 0.2; }, hospital: function (f) { return -f.r - f.g * 5 - f.road * 0.2; }, school: function (f) { return -Math.abs(f.r - 0.4) * 2; }, lab: function (f) { return -f.dw + f.r * 0.5; },
    refinery: function (f, T, j) { return (T.spots.mine !== undefined ? -cdist(j, T.spots.mine) * 0.08 : 0) + f.dw + f.ds; }, factory: function (f) { return f.dw + f.ds * 0.5 - f.road * 0.15; }, fabber: function (f) { return f.dw * 0.5 - f.road * 0.2; },
    workshop: function (f) { return -f.road * 0.3 + f.dw * 0.3; }, scrapyard: function (f) { return f.dw * 1.5 - f.depth * 0.2; }, sawmill: function (f, T, j) { return (T.spots.timber !== undefined ? -cdist(j, T.spots.timber) * 0.06 : 0) - Math.min(f.fresh, 20) * 0.1 + f.dw; },
    warehouse: function (f, T, j) { return (f.nav <= 2 ? 2 : 0) - f.road * 0.3 - gateD(T, j) * 0.03; }, depot: function (f, T, j) { return -gateD(T, j) * 0.08 - f.road * 0.3; }, office: function (f) { return -f.r * 2.5 + f.e * 0.4; }, corphq: function (f) { return -f.r * 2 + f.e; },
    inn: function (f, T, j) { return -gateD(T, j) * 0.06 - f.road * 0.4; }, venue: function (f, T, j) { return junction(T, j) * 0.6 - f.r * 2; }, comms: function (f) { return f.e * 3; }, datacentre: function (f) { return f.r + f.e * 0.5; },
    emergency: function (f, T, j) { return junction(T, j) * 0.5 - f.r * 2; }, lifesupport: function (f) { return -f.r * 2; }, blackmarket: function (f) { return (f.nav <= 2 ? 1 : 0) + f.r + f.dw; },
    docks: function (f) { return f.nav <= 1 ? 4 - f.r : -f.nav; }, customs: function (f, T, j) { return f.nav <= 2 ? 3 - f.r : -gateD(T, j) * 0.08; }, shipyard: function (f) { return f.nav <= 1 ? 3 + f.r : -f.nav; },
    fuel: function (f, T, j) { return (T.portCell !== undefined ? -cdist(j, T.portCell) * 0.1 : f.r) + f.depth * -0.05; }, housing: function (f) { return -Math.abs(f.r - 0.5); }
  };
  function junction(T, j) { var x = X(j), y = Y(j), n = 0; for (var q = -2; q <= 2; q++) for (var p = -2; p <= 2; p++) if (inb(x + p, y + q) && T.road[(y + q) * W + x + p]) n++; return n / 6; }
  function gateD(T, j) { var g = T.walls && T.walls.gates.length ? T.walls.gates : T.exitPts || []; return g.length ? g.reduce(function (a, p) { return Math.min(a, Math.hypot(X(j) + 0.5 - p[0], Y(j) + 0.5 - p[1])); }, 1e9) : 0; }
  function facilities(M, T, R, dists, seeds, landmarks) {
    var facs = M.ent.facilities || [], taken = new Uint8Array(N), port = T.etl >= 4, out = [];
    var mark = function (c, r) { for (var q = -r; q <= r; q++) for (var p = -r; p <= r; p++) if (inb(X(c) + p, Y(c) + q)) taken[(Y(c) + q) * W + X(c) + p] = 1; };
    var put1 = function (f, c, why) { f.x = X(c) + 0.5; f.y = Y(c) + 0.5; f.cell = c; mark(c, /port|pad|factory|farms|mine|refinery/.test(f.key || '') ? 2 : 1); if (why) f.mapWhy = why; if (T.lab[c] >= 0 && !f.defined) f.mapDistrict = dists[T.lab[c]].id; };
    var nearest = function (from, pred) { var d = bfs([from]), b = -1; for (var i = 0; i < N; i++) if (pred(i) && (b < 0 || d[i] < d[b])) b = i; return b; };
    // landmarks fixed by the note come first
    (landmarks || []).forEach(function (s, li) {
      var m = /^\s*(.+?)\s*(?:@|\bat\b)\s*(.+)$/i.exec(String(s)); if (!m) { T.notes.push({ level: 'warning', text: 'settlementMapLandmarks entry "' + s + '" is not "Name @ position"', prop: 'settlementMapLandmarks' }); return; }
      var nm = m[1].toLowerCase(), p = ptsIn(m[2]), dn = dirsIn(m[2]), dk = dists.findIndex(function (d) { return m[2].toLowerCase().indexOf(d.name.toLowerCase()) >= 0; }), c;
      if (p.length) c = cellOf(p[0]); else if (dk >= 0) c = seeds[dk]; else if (dn.length) c = dn[0] === 'centre' ? T.core : cellOf(anchorOf(dn[0], 0.3)); else { T.notes.push({ level: 'warning', text: 'No position understood in "' + s + '"', prop: 'settlementMapLandmarks' }); return; }
      if (T.water[c] && T.form === 'terrain') { c = nearest(c, function (i) { return !T.water[i]; }); T.notes.push({ level: 'info', text: m[1] + ' was moved off the water to the nearest shore', prop: 'settlementMapLandmarks' }); }
      var f = facs.filter(function (x) { return x.cell === undefined && ((x.local || '').toLowerCase().indexOf(nm) >= 0 || x.name.toLowerCase().indexOf(nm) >= 0 || nm.indexOf(x.name.toLowerCase()) >= 0 || x.key === nm); })[0];
      if (!f) { f = { id: 'lm' + (li + 1), key: null, name: cap(m[1]), cat: 'Landmark', fn: 'Recorded on the map', condition: '—', owner: 'unknown', access: 'Public', capacity: '—', landmark: true, why: 'Named in settlementMapLandmarks' }; facs.push(f); }
      put1(f, c, 'Placed where the map properties put it'); f.mapDefined = true;
    });
    var specials = { mine: T.spots.mine, ruinsite: T.spots.ruins };
    if (T.hub) { specials.port = specials.pad = Math.round(T.hub.y) * W + Math.round(T.hub.x); }
    facs.forEach(function (f) { if (f.cell !== undefined) return; if (specials[f.key] !== undefined && specials[f.key] >= 0) put1(f, specials[f.key], f.key === 'mine' ? 'On the ore body (high, broken ground)' : 'Where the ruins stand'); });
    // ports: on navigable water, or flat ground for landing craft
    facs.forEach(function (f) {
      if (f.cell !== undefined || !/^(port|pad|docks)$/.test(f.key || '')) return;
      var wantWater = f.key === 'docks' || (f.key === 'port' && !port), dk = dists.findIndex(function (d) { return /Starport|Port or waterfront/.test(d.type); }), best = -1, bs = -1e9;
      for (var i = 0; i < N; i++) { if (T.rank[i] < 0 && !(f.key === 'pad' && !T.water[i]) || T.water[i] || taken[i]) continue; var s = wantWater ? (T.dNav[i] <= 1 ? 5 : -T.dNav[i]) : flat(T, i) * 4 + T.F(i).r - (T.hazard[i] ? 3 : 0); if (dk >= 0 && T.lab[i] === dk) s += 2; if (T.rank[i] < 0) s -= 1.5; if (s > bs) { bs = s; best = i; } }
      if (best < 0) return; if (wantWater && T.dNav[best] > 1) T.notes.push({ level: 'warning', text: (f.local || f.name) + ' is a water port, but there is no navigable water on this map (' + (T.rivers.length ? 'the river is too narrow' : 'no coast, lake or river') + ')', prop: 'settlementPortType' });
      put1(f, best, wantWater ? 'On the water’s edge' : 'On the flattest open ground, at the edge of town'); T.portCell = best;
    });
    if (T.field && facs.some(function (f) { return f.key === 'farms' && f.cell === undefined; })) {
      var fc = []; for (var i = 0; i < N; i++) if (T.field[i] && !taken[i]) fc.push(i);
      if (fc.length) { var cx = fc.reduce(function (a, c) { return a + X(c); }, 0) / fc.length, cy = fc.reduce(function (a, c) { return a + Y(c); }, 0) / fc.length, b = fc.sort(function (a, c) { return Math.hypot(X(a) - cx, Y(a) - cy) - Math.hypot(X(c) - cx, Y(c) - cy); })[0]; facs.filter(function (f) { return f.key === 'farms' && f.cell === undefined; }).forEach(function (f) { put1(f, b, 'In the fields that feed the settlement'); }); }
    }
    var wallF = facs.filter(function (f) { return f.key === 'walls' && f.cell === undefined; })[0];
    if (wallF && T.walls && T.walls.gates.length) { var g = T.walls.gates[0]; put1(wallF, Math.floor(g[1]) * W + Math.floor(g[0]), 'At the main gate'); }
    // everything else inside its district, by its own siting rule, next to a street, off hazardous ground when critical
    facs.forEach(function (f) {
      if (f.cell !== undefined) return;
      var dk = dists.findIndex(function (d) { return d.id === f.district; }), fn = FSCORE[f.key] || function (ff) { return -ff.r - ff.road * 0.2; }, best = -1, bs = -1e9, crit = !!f.crit;
      for (var pass = 0; pass < 2 && best < 0; pass++) for (var i = 0; i < N; i++) {
        if (T.rank[i] < 0 || T.water[i] || taken[i] || (pass === 0 && dk >= 0 && T.lab[i] !== dk)) continue;
        var ff = T.F(i), s = fn(ff, T, i) - (ff.road > 1 ? (ff.road - 1) * 0.6 : 0) - (ff.haz ? (crit ? 8 : 0.8) : 0) - ff.g * 10 + R() * 0.15;
        if (s > bs) { bs = s; best = i; }
      }
      if (best < 0) return; put1(f, best, f.key && FSCORE[f.key] ? siteWhy(f.key, T, best) : null);
    });
    // nobody draws water below their own sewage: on a shared river the intake takes the upstream of the two places
    var wf0 = facs.filter(function (f) { return f.key === 'water' && f.cell !== undefined; })[0], sf0 = facs.filter(function (f) { return f.key === 'sanitation' && f.cell !== undefined; })[0];
    if (wf0 && sf0 && T.rDist[wf0.cell] < 5 && T.rDist[sf0.cell] < 5 && T.rId[wf0.cell] === T.rId[sf0.cell] && T.rNear[wf0.cell] > T.rNear[sf0.cell] && !wf0.defined && !sf0.defined) {
      ['x', 'y', 'cell', 'mapDistrict'].forEach(function (k) { var t = wf0[k]; wf0[k] = sf0[k]; sf0[k] = t; });
      wf0.mapWhy = 'Upstream of the town, where the water is clean'; sf0.mapWhy = 'Downstream of the town and its intake';
    }
    // anything outside the built area is reached by a track
    var trk = roadCost(T, { maxGrade: 0.4, reuse: 0.3, water: 9 });
    facs.forEach(function (f) { if (f.cell === undefined || T.rank[f.cell] >= 0 || T.road[f.cell]) return; var p = astar(f.cell, function (j) { return T.road[j] >= 1 && T.rank[j] >= 0 || T.road[j] >= 2; }, trk); if (p) addRoad(T, p.reverse(), 'track', roadKind(T, 'track')); });
    facs.forEach(function (f) { if (f.cell !== undefined && T.hazard[f.cell] && f.crit && !/farms|pens|docks|port|pad|water|power|walls/.test(f.key || '')) out.push({ level: 'warning', text: (f.local ? cap(f.local.replace(/^the /, '')) : f.name) + ' stands on ' + MP.HAZ_LABEL[HAZ[T.hazard[f.cell]]] + ' ground', prop: 'settlementFacilities' }); });
    var wf = facs.filter(function (f) { return f.key === 'water' && f.cell !== undefined; })[0], sf = facs.filter(function (f) { return f.key === 'sanitation' && f.cell !== undefined; })[0];
    if (wf && sf && T.rDist[wf.cell] < 5 && T.rDist[sf.cell] < 5 && T.rId[wf.cell] === T.rId[sf.cell] && T.rNear[wf.cell] > T.rNear[sf.cell]) out.push({ level: 'warning', text: 'The water intake is downstream of the sewage works', prop: 'settlementWaterInfrastructure' });
    return out;
  }
  function siteWhy(k, T, c) {
    var f = T.F(c);
    return { water: f.ds < 0 ? 'Upstream of the town, where the water is clean' : f.fresh <= 2 ? 'At the water’s edge' : 'Over the best groundwater', sanitation: f.ds > 0 ? 'Downstream and downwind of the town' : 'At the downwind edge', temple: 'On the highest ground in its district', comms: 'On high ground for line of sight',
      market: 'Where the most streets meet', admin: 'At the centre of the old town', watch: 'Overlooking the approaches', barracks: 'Near the main gate', power: T.etl <= 1 && f.fresh <= 2 ? 'On the river, to drive the wheels' : 'At the edge, downwind',
      refinery: 'Near the mine, downwind', factory: 'Downwind of the houses', inn: 'On the main road by the way in', docks: 'On the water’s edge', warehouse: f.nav <= 2 ? 'By the waterfront' : 'On the main road', hospital: 'On level, safe ground near the centre', sawmill: 'Between the woods and the water' }[k] || null;
  }

  /* ---------- special forms: rings, tunnels, platforms, towers and domes ---------- */
  function special(M, T, R, dists, km2) {
    var form = T.form, nD = Math.max(1, dists.length), cx = W / 2, cy = H / 2, shares = dists.map(function (d) { return Math.max(0.03, d.share); }), tot = shares.reduce(function (a, b) { return a + b; }, 0), i, x, y;
    var lab = T.lab, setD = function (xx, yy, k) { xx = Math.round(xx); yy = Math.round(yy); if (inb(xx, yy)) { var c = yy * W + xx; lab[c] = k; } }, seeds = [];
    if (!T.domes) for (i = 0; i < N; i++) { T.elev[i] = 10; T.water[i] = form === 'platform' ? 1 : 0; T.cover[i] = form === 'tunnel' ? 4 : 0; T.grade[i] = 0; }
    if (form === 'ring') {
      var R0 = 34, R1 = 44, acc = 0, bounds = shares.map(function (s) { var a = acc; acc += s / tot; return [a, acc]; });
      for (y = 0; y < H; y++) for (x = 0; x < W; x++) { var rr = Math.hypot(x - cx, y - cy), a = ((Math.atan2(y - cy, x - cx) + Math.PI / 2) / (2 * Math.PI) + 1) % 1; if (rr >= R0 && rr <= R1) { var k = bounds.findIndex(function (b) { return a >= b[0] && a < b[1]; }); setD(x, y, k < 0 ? nD - 1 : k); } }
      bounds.forEach(function (b) { var a2 = ((b[0] + b[1]) / 2) * 2 * Math.PI - Math.PI / 2; seeds.push(Math.round(cy + Math.sin(a2) * 39) * W + Math.round(cx + Math.cos(a2) * 39)); });
      var ring = []; for (var t = 0; t <= 96; t++) { var a3 = t / 96 * 2 * Math.PI; ring.push([cx + Math.cos(a3) * 39, cy + Math.sin(a3) * 39]); }
      T.roads.push({ pts: ring, cls: 'main', kind: 'Ring corridor', name: 'the Ring', bridges: [], cells: [] });
      var nSp = WM.clamp(ST.cls(M).tier + 1, 2, 6); for (var s2 = 0; s2 < nSp; s2++) { var a4 = s2 / nSp * 2 * Math.PI - Math.PI / 2; T.roads.push({ pts: [[cx, cy], [cx + Math.cos(a4) * 39, cy + Math.sin(a4) * 39]], cls: 'main', kind: 'Spoke lift', bridges: [], cells: [] }); }
      T.hub = { x: cx, y: cy, r: 6 }; T.portCell = Math.round(cy) * W + Math.round(cx);
      T.cellM = Math.max(1, Math.round(Math.sqrt(km2 * 1e6 / (Math.PI * (R1 * R1 - R0 * R0)))));
    } else if (form === 'platform' || form === 'tunnel' || T.domes) {
      // compact discs (platforms, caverns or domes) sized by share around the core
      var area = T.domes ? WM.clamp(km2 * 1e6 / (T.cellM * T.cellM), 40, N * 0.25) : form === 'tunnel' ? N * 0.2 : N * 0.16, placed = [], noise = new WM.Noise(R);
      dists.forEach(function (d, k) {
        var rad = Math.max(2.5, Math.sqrt(area * shares[k] / tot / Math.PI)), best = null;
        for (var tries = 0; tries < 400 && !best; tries++) {
          var px = k === 0 ? (T.domes ? X(T.core) : cx) : cx + (R() - 0.5) * W * 0.8, py = k === 0 ? (T.domes ? Y(T.core) : cy) : cy + (R() - 0.5) * H * 0.75;
          if (k > 0) { var dc = placed.reduce(function (a, p) { return Math.min(a, Math.hypot(px - p[0], py - p[1]) - p[2] - rad); }, 1e9); var near = placed.reduce(function (a, p) { return Math.min(a, Math.hypot(px - p[0], py - p[1])); }, 1e9); if (dc < (form === 'tunnel' ? 3 : 2) || near > rad * 2 + 22) continue; }
          if (px - rad < 2 || py - rad < 2 || px + rad > W - 3 || py + rad > H - 3) continue;
          if (T.domes) { var bad = 0; for (var q = -rad; q <= rad; q += 2) for (var p = -rad; p <= rad; p += 2) { var c = Math.round(py + q) * W + Math.round(px + p); if (inb(Math.round(px + p), Math.round(py + q)) && (T.water[c] || T.grade[c] > 0.3)) bad++; } if (bad > 2 && tries < 300) continue; }
          best = [px, py, rad];
        }
        if (!best) best = [cx + (k % 5 - 2) * 18, cy + (Math.floor(k / 5) - 1) * 22, rad];
        placed.push(best);
        for (y = -Math.ceil(best[2] * 1.3); y <= Math.ceil(best[2] * 1.3); y++) for (x = -Math.ceil(best[2] * 1.3); x <= Math.ceil(best[2] * 1.3); x++) {
          var dd = Math.hypot(x, y) / best[2] - (form === 'tunnel' ? 0.3 * noise.n3((best[0] + x) * 0.25, (best[1] + y) * 0.25, 4 + k) : 0);
          if (dd <= 1) { var xx = Math.round(best[0] + x), yy = Math.round(best[1] + y); if (!inb(xx, yy)) continue; var c2 = yy * W + xx; if (T.domes && T.water[c2]) continue; lab[c2] = k; if (form === 'platform') T.water[c2] = 0; if (form === 'tunnel') T.cover[c2] = 0; }
        }
        seeds.push(Math.round(best[1]) * W + Math.round(best[0]));
      });
      T.domeList = T.domes ? placed : null;
      // links: a spanning tree over the discs plus one loop for larger places
      var inT = [0], links = [];
      while (inT.length < placed.length) { var bd = 1e9, be = null; inT.forEach(function (a) { placed.forEach(function (b, bi) { if (inT.indexOf(bi) >= 0) return; var d = Math.hypot(placed[a][0] - b[0], placed[a][1] - b[1]); if (d < bd) { bd = d; be = [a, bi]; } }); }); if (!be) break; links.push(be); inT.push(be[1]); }
      if (placed.length > 4) links.push([1, placed.length - 1]);
      var rock = new WM.Noise(R), kindL = form === 'platform' ? 'Bridge' : form === 'tunnel' ? 'Tunnel' : 'Pressurised corridor';
      links.forEach(function (l) {
        var a = seeds[l[0]], b = seeds[l[1]], p;
        if (form === 'tunnel') p = astar(a, b, function (i2, j) { return lab[j] >= 0 ? 1 : 2 + 3 * (rock.n3(X(j) * 0.12, Y(j) * 0.12, 9) + 1); }, 0.5);
        else p = astar(a, b, function (i2, j, dg) { return (dg ? 1.414 : 1) * (lab[j] >= 0 ? 1 : T.domes && T.water[j] ? 9 : 2); }, 0.9);
        if (!p) return; var r = { pts: p.map(function (c) { return [X(c) + 0.5, Y(c) + 0.5]; }), cells: p, cls: 'main', kind: kindL, bridges: [], name: '' };
        if (form === 'platform') r.bridges.push({ cells: p.filter(function (c) { return lab[c] < 0; }), kind: 'Platform bridge', lenM: 0, at: r.pts[r.pts.length >> 1] });
        p.forEach(function (c) { T.road[c] = 2; }); T.roads.push(r);
      });
      if (form === 'tunnel') { T.roads.push({ pts: [[X(seeds[0]) + 0.5, Y(seeds[0]) + 0.5], [X(seeds[0]) + 0.5, 1]], cls: 'main', kind: 'Access shaft to the surface', name: '', bridges: [], cells: [] }); T.portCell = seeds[0]; }
      var cellArea = 0; for (i = 0; i < N; i++) if (lab[i] >= 0) cellArea++;
      if (!T.domes) T.cellM = Math.max(1, Math.round(Math.sqrt(km2 * 1e6 / Math.max(1, cellArea))));
    } else { // tower: levels stacked by function, sized by share
      var order = dists.map(function (d, k) { return k; }).sort(function (a, b) { var lv = function (t) { return /Utility|Industrial|Warehouse|Starport|Port/.test(t) ? 0 : /Slum|Informal|Ruins/.test(t) ? 1 : /Residential|Market|Commercial|Entertainment|Religious/.test(t) ? 2 : /Historic|Civic|Academic/.test(t) ? 3 : 4; }; return lv(dists[a].type) - lv(dists[b].type) || a - b; });
      var rows = H - 12, x0 = cx - 26, x1 = cx + 26, yb = H - 6;
      order.forEach(function (k) { var hgt = Math.max(3, Math.round(rows * shares[k] / tot)); for (y = yb - hgt + 1; y <= yb; y++) for (x = x0; x <= x1; x++) setD(x, y, k); seeds[k] = (yb - (hgt >> 1)) * W + Math.round(cx + (k % 2 ? 12 : -12)); T.roads.push({ pts: [[x0 + 1, yb - (hgt >> 1) + 0.5], [x1 - 1, yb - (hgt >> 1) + 0.5]], cls: 'street', kind: 'Level concourse', bridges: [], cells: [], name: '' }); yb -= hgt; });
      [cx - 16, cx + 16].forEach(function (lx) { T.roads.push({ pts: [[lx, H - 6], [lx, Math.max(2, yb)]], cls: 'main', kind: 'Lift core', bridges: [], cells: [], name: '' }); });
      var cA = 0; for (i = 0; i < N; i++) if (lab[i] >= 0) cA++; T.cellM = Math.max(1, Math.round(Math.sqrt(km2 * 1e6 / cA)));
      T.section = true;
    }
    // ranks by district order: the core first
    var rk = 0; dists.forEach(function (d, k) { for (i = 0; i < N; i++) if (lab[i] === k) T.rank[i] = rk++; }); T.footN = rk;
    for (i = 0; i < N; i++) if (lab[i] >= 0 && !T.road[i]) T.road[i] = 0;
    return seeds;
  }

  /* ---------- the whole map ---------- */
  SP.buildMap = function (M, C) {
    var cls = ST.cls(M), dists = M.ent.districts || [], etl = ST.get(M, 'effectiveTL') || 0, site = (M.ent.site || {}).type || 'Plain', form = cls.form;
    var fixedSeed = ST.get(M, 'mapSeed'), seed = has(fixedSeed) ? String(fixedSeed) : M.seed + ((M.rerolls.physical || 0) ? '/' + M.rerolls.physical : '');
    var Rs = function (s) { return WM.RNG(seed + '|map|' + s); }, L = new WM.Language(WM.RNG(M.seed + '|lang')); L.rng = Rs('names');
    var sealed = form === 'terrain' && !(C && C.breathable);
    var isDef = function (k) { var src = ST.source(M, k); return src === 'user' || src === 'vault' || (!!M.locks[k] && src !== 'missing'); };
    var T = { form: form, site: site, etl: etl, sealed: sealed, domes: sealed, breathable: !!(C && C.breathable), bio: !!(C && C.breathable && /miscible|hybrid|engineered|immiscible/.test(C.bio || '')), barren: !(C && /miscible|hybrid|engineered|immiscible|microbial/.test(C && C.bio || '')),
      frozen: (C && C.temp === 'frozen') || !!(M.ent.site && M.ent.site.anchor && M.ent.site.anchor.temp < -12), planned: /Planned/.test(ST.get(M, 'layout') || ''), notes: [], roads: [], grid: [], rail: [], pendingRoads: [], spots: {},
      elev: new Float32Array(N), water: new Uint8Array(N), cover: new Uint8Array(N), hazard: new Uint8Array(N), grade: new Float32Array(N), riverW: new Float32Array(N), stream: new Uint8Array(N),
      rIdx: new Int32Array(N).fill(-1), rLvl: new Float32Array(N).fill(-1e9), rId: new Int16Array(N).fill(-1), rNear: new Int32Array(N).fill(-1), rFpr: new Uint8Array(N), rDist: new Int16Array(N).fill(32767), rivers: [], lakes: [], cross: new Uint8Array(N), crossM: new Float32Array(N), road: new Uint8Array(N), rank: new Int32Array(N).fill(-1), lab: new Int16Array(N).fill(-1), field: new Uint8Array(N) };
    // 1: scale
    var km2 = footprintKm2(M, T), scaleSet = ST.get(M, 'mapScale'), cellM = has(scaleSet) && isFinite(parseFloat(scaleSet)) ? WM.clamp(parseFloat(scaleSet), 1, 5000) : chooseScale(km2);
    if (has(scaleSet) && !isFinite(parseFloat(scaleSet))) T.notes.push({ level: 'warning', text: 'settlementMapScale "' + scaleSet + '" is not a number of metres per cell; a scale was chosen', prop: 'settlementMapScale' });
    T.cellM = cellM;
    // 2-3: the frame on the planet and the ground under it
    var anc = M.ent.site && M.ent.site.anchor, Pl = C && C.planet, featStr = form === 'terrain' ? (ST.get(M, 'mapFeatures') || []).map(String) : [];
    if (form === 'terrain' && !(anc && Pl && Pl.grid && WM.Field)) { // no surface to stand on: no map until the planet is simulated
      M.ent.map = null;
      M.ent.mapPending = (C && C.w ? C.w.name : 'The planet') + ' has not been simulated, so the settlement has no ground to stand on yet. Open the world on the Surface view to simulate it; the settlement is then built on its surface.';
      return null;
    }
    M.ent.mapPending = null;
    var seeds;
    if (form === 'terrain') {
      var F = WM.Field.frame(Pl.grid.R, anc.lat0, anc.lon0, cellM, W, H), S = WM.Field.survey(Pl, F);
      T.frame = F; T.survey = S; T.selfTown = anc.cityIndex >= 0 ? anc.cityIndex : undefined;
      ground(T, S, Pl, Rs('terrain'));
      if (anc.wind && C && C.atm && !/airless|none|vacuum/i.test(C.atm)) T.wind = { from: anc.wind, v: vec(opposite(anc.wind)) };
      T.spots = spots(M, T, Rs('spots'));
      // 4: founding point (the note's core position wins)
      var coreSet = null, dSet = ST.get(M, 'mapDistricts');
      if (has(dSet) && dists[0]) dSet.forEach(function (s) { var m = /^\s*(.+?)\s*(?:@|:|\bat\b)\s*(.+)$/i.exec(String(s)); if (m && m[1].toLowerCase() === dists[0].name.toLowerCase()) { var p = ptsIn(m[2]); if (p.length) coreSet = cellOf(p[0]); } });
      var fd = founding(M, T, Rs('founding'), coreSet); T.core = fd.cell; T.foundingWhy = fd.why;
      // 5: exits, 6: growth (after the roads, so it ribbons along them)
      var rdSet = ST.get(M, 'mapRoads'); T.exitText = [];
      exits(M, T, Rs('exits'), L, has(rdSet) ? rdSet.map(String) : null, dists);
      if (!T.roads.length) T.road[T.core] = 3; // no way out over land (an island, say): streets still meet at the core
      T.exitPts = T.roads.filter(function (r) { return r.exit; }).map(function (r) { return r.pts[Math.min(r.pts.length - 1, 1)]; });
      var want = Math.round(km2 * 1e6 / (cellM * cellM));
      if (T.domes) { seeds = special(M, T, Rs('domes'), dists, km2); }
      else {
        grow(M, T, Rs('growth'), want);
        if (T.footN < want * 0.9) T.notes.push({ level: 'info', text: 'The site holds only ' + Math.round(100 * T.footN / Math.max(1, want)) + '% of the area the population would usually need: the settlement is denser than usual', prop: 'settlementFootprint' });
        cellFeatures(T);
        // 7: districts
        seeds = placeSeeds(M, T, Rs('districts'), dists, has(dSet) ? dSet : null);
        var tgt = dists.map(function (d) { return Math.max(1, d.share * T.footN); });
        T.lab = dists.length ? regions(T, seeds, tgt) : T.lab;
        // the gaps between the new walls of the old town (cells cut off from every seed) join the nearest district
        for (var i = 0; i < N; i++) if (T.rank[i] >= 0 && T.lab[i] < 0) { var bk = 0, bd = 1e9; seeds.forEach(function (s, k) { var d = cdist(i, s); if (d < bd) { bd = d; bk = k; } }); T.lab[i] = bk; }
        // 8: streets, then rail
        var rd2 = bfs((function () { var s = []; for (var q = 0; q < N; q++) if (T.road[q]) s.push(q); return s; })());
        T.roadD2 = function (c) { return rd2[c]; };
        streets(M, T, Rs('streets'), dists, seeds);
        rail(M, T, Rs('rail'), dists, seeds);
      }
      if (T.domes) cellFeaturesSpecial(T);
    } else {
      T.core = (H >> 1) * W + (W >> 1);
      seeds = special(M, T, Rs('form'), dists, km2);
      T.core = seeds[0] !== undefined ? seeds[0] : T.core;
      cellFeaturesSpecial(T);
    }
    // 9: walls, fields, facilities
    var wallSet = ST.get(M, 'mapWalls'), wallRes = form === 'terrain' && !T.domes ? walls(M, T, Rs('walls'), wallSet) : { text: T.domes ? 'Dome shells' : 'None' };
    if (has(wallSet) && /^(no|none|false)/i.test(String(wallSet)) && (M.ent.facilities || []).some(function (f) { return f.key === 'walls'; })) T.notes.push({ level: 'conflict', text: 'The facilities include walls, but settlementMapWalls says none; the map draws none', prop: 'settlementMapWalls' });
    var fieldN = form === 'terrain' && !T.domes ? fields(M, T, Rs('fields')) : 0;
    if (form === 'terrain' && !T.domes) { cellFeatures(T); }
    var lmSet = ST.get(M, 'mapLandmarks'); (M.ent.facilities || []).forEach(function (f) { delete f.x; delete f.y; delete f.cell; delete f.mapWhy; delete f.mapDefined; delete f.mapDistrict; });
    M.ent.facilities = (M.ent.facilities || []).filter(function (f) { return !f.landmark; });
    var facNotes = facilities(M, T, Rs('facilities'), dists, seeds, has(lmSet) ? lmSet : null);
    // fire risk: woodland that touches the built area
    if (form === 'terrain' && T.bio && !/frozen|cold/.test((C && C.temp) || '')) { var nearB = bfs((function () { var s = []; for (var q = 0; q < N; q++) if (T.rank[q] >= 0) s.push(q); return s; })(), null, 4); for (var q2 = 0; q2 < N; q2++) if (T.cover[q2] === 1 && nearB[q2] <= 4 && !T.hazard[q2]) T.hazard[q2] = 4; }
    // districts: positions and areas
    dists.forEach(function (d, k) { var s = seeds[k]; if (s !== undefined) { d.x = X(s) + 0.5; d.y = Y(s) + 0.5; d.cell = s; } d.areaCells = 0; });
    for (var c = 0; c < N; c++) if (T.lab[c] >= 0 && dists[T.lab[c]]) dists[T.lab[c]].areaCells++;
    dists.forEach(function (d) { d.areaKm2 = d.areaCells * cellM * cellM / 1e6; });
    // facilities move to the district they were sited in
    (M.ent.facilities || []).forEach(function (f) { if (f.mapDistrict && f.mapDistrict !== f.district) { var o = dists.filter(function (d) { return d.id === f.district; })[0], n = dists.filter(function (d) { return d.id === f.mapDistrict; })[0]; if (o) o.facilities = o.facilities.filter(function (x) { return x !== f.id; }); if (n && n.facilities.indexOf(f.id) < 0) n.facilities.push(f.id); f.district = f.mapDistrict; } else if (f.landmark && f.cell !== undefined && T.lab[f.cell] >= 0) { var dd = dists[T.lab[f.cell]]; f.district = dd.id; if (dd.facilities.indexOf(f.id) < 0) dd.facilities.push(f.id); } });
    var map = { form: form, W: W, H: H, cellM: T.cellM, kmPerCell: T.cellM / 1000, footKm2: T.footN * T.cellM * T.cellM / 1e6, seed: seed, synthetic: true, site: site, section: !!T.section, sealed: T.domes, domes: T.domeList || null, hub: T.hub || null,
      elev: T.elev, water: T.water, cover: T.cover, hazard: T.hazard, grade: T.grade, stream: T.stream, foot: T.lab, rank: T.rank, field: T.field, road: T.road, rIdx: T.rIdx,
      built: new Int32Array(N), cond: new Uint8Array(N), dens: new Float32Array(N), footN: T.footN, seeds: seeds, center: T.core, resSpot: T.spots.mine !== undefined ? T.spots.mine : null, spots: T.spots,
      roads: T.roads.concat(T.grid), rail: T.rail, rivers: T.rivers || [], lakes: T.lakes || [], walls: T.walls || null, wind: T.wind || null, relief: T.relief || 0, features: featStr, foundingWhy: T.foundingWhy || '', frame: T.frame ? { lat0: T.frame.lat0, lon0: T.frame.lon0, cellM: T.cellM, Rkm: T.frame.Rkm } : null, neighbours: T.neighbours || [], other: T.other || null,
      fieldKm2: T.fieldKm2 || 0, fieldShare: T.fieldShare, fieldNote: T.fieldNote || '', streetSpacingM: T.streetSpacingM || 0, dNav: T.dNav || null, dFresh: T.dFresh || null, dSea: T.dSea || null, datum: M.ent.site && M.ent.site.anchor ? M.ent.site.anchor.alt : null, anchor: M.ent.site ? M.ent.site.anchor || null : null, oreName: T.oreName || null, notes: T.notes.concat(facNotes), defined: { features: isDef('mapFeatures'), districts: isDef('mapDistricts'), roads: isDef('mapRoads'), seed: isDef('mapSeed'), scale: isDef('mapScale'), landmarks: isDef('mapLandmarks') } };
    M.ent.map = map;
    // copyable map properties: the same strings a note can hold, so pasting them back rebuilds this map
    var why = 'Map simulation: write these into the note to keep this map (or edit them and regenerate).';
    put(M, 'mapSeed', seed, 'Derived value', 'The map’s own seed. ' + why, 'derived');
    put(M, 'mapScale', T.cellM + ' m per cell', 'Application rule (scale from the footprint)', 'The scale that fits a footprint of ' + km2.toFixed(km2 < 1 ? 2 : 1) + ' km² on a ' + W + ' × ' + H + ' grid.', 'derived');
    put(M, 'mapDistricts', T.districtText || dists.map(function (d, k) { return d.name + ' @ ' + pctOf(seeds[k]); }), 'Application rule (district siting)', 'Each district type is sited by its own needs (see each district). Positions are percent of the map’s width and height. ' + why, 'derived');
    if ((T.exitText || []).length) put(M, 'mapRoads', T.exitText, 'Application rule (roads by grade and bridgeable water)', 'Main roads out, routed over the ground. ' + why, 'derived');
    put(M, 'mapWalls', wallRes.text, 'Derived value', T.walls ? (T.walls.whole ? 'The defences enclose the whole built area.' : 'The walls enclose the oldest ' + Math.round(T.walls.frac * 100) + '% of the town; later growth spread beyond the gates.') : null, 'derived');
    if (MP.prepare) MP.prepare(M, C, map);
    if (fieldN) M.why.foodInfrastructure = (M.why.foodInfrastructure || '') + ' Fields of ' + (T.fieldKm2 < 1 ? Math.round(T.fieldKm2 * 100) + ' ha' : T.fieldKm2.toFixed(1) + ' km²') + ' (about ' + Math.round(T.fieldShare * 100) + '% of the food it eats).';
    SP.dateMap(M);
    return map;
  };
  function cellFeaturesSpecial(T) {
    var cx = X(T.core), cy = Y(T.core), maxR = 1; for (var j = 0; j < N; j++) if (T.lab[j] >= 0) maxR = Math.max(maxR, Math.hypot(X(j) - cx, Y(j) - cy));
    var outside = []; for (j = 0; j < N; j++) if (T.lab[j] < 0) outside.push(j); var dep = bfs(outside);
    var rd = bfs((function () { var s = []; for (var q = 0; q < N; q++) if (T.road[q]) s.push(q); return s; })(), null, 40);
    T.depth = dep; T.maxR = maxR;
    T.F = function (q) { return { r: Math.hypot(X(q) - cx, Y(q) - cy) / maxR, e: 0.5, g: T.grade[q] || 0, nav: T.dNav ? T.dNav[q] : 99, fresh: T.dFresh ? T.dFresh[q] : 99, haz: T.hazard[q], rf: 0, dw: 0, ds: 0, depth: dep[q], road: rd[q] }; };
    if (!T.dNav) { T.dNav = new Int16Array(N).fill(T.form === 'platform' ? 0 : 99); T.dFresh = new Int16Array(N).fill(99); if (T.form === 'platform') { var sea = []; for (j = 0; j < N; j++) if (T.water[j]) sea.push(j); T.dNav = bfs(sea); } }
  }
  // when each block was built and which are empty now, from the population curve; districts take their dates from it
  SP.dateMap = function (M) {
    var map = M.ent.map; if (!map) return;
    var founded = ST.get(M, 'founded'), cur = ST.get(M, 'currentYear'), pop = ST.get(M, 'population') || 0, F = Math.max(1, map.footN), dists = M.ent.districts || [];
    if (!isFinite(founded)) founded = cur - (ST.get(M, 'age') || 0);
    var hist = M.ent.popHistory || [], curve;
    if (hist.length > 1) curve = hist.map(function (h) { return [h.year, h.pop]; });
    else { // no simulated history: a smooth curve to the present (rise and fall for declining places)
      var peak0 = MP.peakPop(M), f0 = Math.max(1, ST.get(M, 'foundingPopulation') || Math.min(50, peak0 * 0.05)), span = Math.max(1, cur - founded), decl = peak0 > pop * 1.05, tp = decl ? founded + span * 0.7 : cur; curve = [];
      for (var t = 0; t <= 40; t++) { var yr = Math.round(founded + span * t / 40), p; if (yr <= tp) { var u = (yr - founded) / Math.max(1, tp - founded); p = f0 + (peak0 - f0) / (1 + Math.exp(-9 * (u - 0.55))) / (1 / (1 + Math.exp(-9 * 0.45))); } else p = peak0 + (pop - peak0) * (yr - tp) / Math.max(1, cur - tp); curve.push([yr, Math.max(0, p)]); }
    }
    var peak = curve.reduce(function (a, c) { return Math.max(a, c[1]); }, 1), yearOf = new Int32Array(F), k = 0;
    for (var r = 0; r < F; r++) { var need = (r + 1) / F * peak; while (k < curve.length - 1 && curve[k][1] < need) k++; yearOf[r] = r === 0 ? founded : Math.max(founded, curve[k][0]); }
    var occ = WM.clamp(pop / peak, 0, 1), ruinK = dists.map(function (d) { return /Ruins/.test(d.type); });
    for (var i = 0; i < N; i++) {
      map.built[i] = 0; map.cond[i] = 0; if (map.rank[i] < 0 || map.foot[i] < 0) continue;
      map.built[i] = yearOf[map.rank[i]];
      if (map.rank[i] / F >= occ - 1e-9 && occ < 0.97) map.cond[i] = 1; if (ruinK[map.foot[i]]) map.cond[i] = 1;
    }
    if (MP.chronicle) MP.chronicle(M, { founded: founded, cur: cur, curve: curve, peak: peak, occ: occ });
    // residents per cell: the district's people spread over its blocks, denser toward the core and inside the walls
    var cx = X(map.center), cy = Y(map.center), mr = 1; for (i = 0; i < N; i++) if (map.foot[i] >= 0) mr = Math.max(mr, Math.hypot(X(i) - cx, Y(i) - cy));
    var wsum = dists.map(function () { return 0; }), wt = new Float32Array(N), lim = map.walls ? map.walls.lim : -1;
    for (i = 0; i < N; i++) { var dk = map.foot[i]; if (dk < 0 || !dists[dk]) continue; var w = (1.7 - Math.hypot(X(i) - cx, Y(i) - cy) / mr) * (map.rank[i] < lim ? 1.4 : 1) * (map.cond[i] ? 0.04 : 1); wt[i] = w; wsum[dk] += w; }
    for (i = 0; i < N; i++) { var d2 = map.foot[i]; map.dens[i] = d2 >= 0 && dists[d2] && wsum[d2] > 0 ? (dists[d2].pop || 0) * wt[i] / wsum[d2] : 0; }
    // a district dates from when a tenth of it had been built
    dists.forEach(function (d, kk) {
      var ys = []; for (var q = 0; q < N; q++) if (map.foot[q] === kk) ys.push(map.built[q]); ys.sort(function (a, b) { return a - b; });
      d.since = kk === 0 || d.type === 'Historic core' ? founded : ys.length ? ys[Math.floor(ys.length * 0.1)] : founded;
      d.abandoned = ys.length ? Math.round(100 * (function () { var n = 0; for (var q2 = 0; q2 < N; q2++) if (map.foot[q2] === kk && map.cond[q2]) n++; return n / ys.length; })()) : 0;
    });
    map.occupancy = occ; map.peak = Math.round(peak);
    if (MP.afterDates) MP.afterDates(M, map);
  };

  // session edits go through the map properties as overrides, so the regular pipeline rebuilds the map and the copy-out
  // carries the change
  SP.moveDistrict = function (M, C, k, fx, fy) {
    var map = M.ent.map, dists = M.ent.districts || []; if (!map || map.form !== 'terrain' || map.sealed) return false;
    var c = Math.floor(fy) * W + Math.floor(fx); if (!inb(Math.floor(fx), Math.floor(fy)) || map.water[c] || map.foot[c] < 0) return false;
    var cur = dists.map(function (d, q) { return d.name + ' @ ' + pctOf(q === k ? c : map.seeds[q]); });
    M.user.mapDistricts = cur; if (k === 0) M.user.mapDistricts[0] = dists[0].name + ' @ ' + pctOf(c);
    ST.generate(M, C, { only: ST.STAGES.slice(ST.STAGES.indexOf('physical')) }); M.edited = true; return true;
  };
  SP.addLandmark = function (M, C, name, fx, fy) {
    var cur = (ST.get(M, 'mapLandmarks') || []).slice(); cur.push(name + ' @ ' + pctOf(Math.floor(fy) * W + Math.floor(fx)));
    M.user.mapLandmarks = cur; ST.generate(M, C, { only: ST.STAGES.slice(ST.STAGES.indexOf('physical')) }); M.edited = true;
  };
  // rebuild the map arrays after an undo/redo (they are not kept in snapshots; the map is deterministic from the model)
  SP.rebuildMap = function (M, C) { if (!M.ent.districts) return; var keep = M._stage; M._stage = 'physical'; SP.buildMap(M, C); M._stage = keep; };
})();
