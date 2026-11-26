/* Settlement works: the parts of the town that sit between the streets and the people.

     neighbourhoods  each neighbourhood is given ground of its own inside its district (a few may reach over a district
                     line), and from that ground its residents, standing, institutions, places, access, current issue
                     and its dealings with the neighbourhoods round it
     utilities       water, drainage, power, communications and (in sealed towns) air: where each comes from, the
                     network that carries it along the streets, which blocks it reaches, who depends on each source and
                     what happens when one fails
     places          every named place gets a purpose, access, a notable feature, what is going on there now, and the
                     faction and people tied to it
     floor plans     on demand, a plan of any named place or facility, floor by floor, from what such a building needs
     region          the settlements, ruins, wild country and routes around the town, from the simulated planet where
                     there is one, otherwise placed by the town's own terrain

   Everything is computed from the model and the map, deterministically, and nothing touches the vault. */
'use strict';
(function () {
  var ST = WM.Settlement, D = ST.D, SP = ST.SPACE, MP = SP.MAP, put = ST.put, has = ST.has;
  // the town's grid and its tools are the shared ones (WM.Grid.local, core.js), as map.js sets them on MP.G
  var G = MP.G, W = G.W, H = G.H, N = G.N, X = G.X, Y = G.Y, inb = G.inb, NB8 = G.OFF, NB4 = NB8.slice(0, 4);
  var CN = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
  var dirName = function (dx, dy) { var a = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360; return CN[Math.round(a / 45) % 8]; };
  var DIRV = { east: [1, 0], 'south-east': [0.71, 0.71], south: [0, 1], 'south-west': [-0.71, 0.71], west: [-1, 0], 'north-west': [-0.71, -0.71], north: [0, -1], 'north-east': [0.71, -0.71] };
  var cap = function (s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); };
  var hash = function (s) { s = String(s); var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; };
  var pickH = function (arr, key) { return arr[Math.floor(hash(key) * arr.length) % arr.length]; };
  var RANKC = { main: 4, arterial: 3, street: 2, grid: 2, track: 1 };
  var bfs = function (seeds, pass, maxD) { return G.bfs(seeds, pass, maxD); };
  var roundPop = ST.roundPop;
  var WEALTH = function (w) { return MP.WEALTH_WORD ? MP.WEALTH_WORD(w) : w > 0.6 ? 'comfortable' : 'modest'; };

  /* ================================================================================================= neighbourhoods */
  var INSTITUTION = /Administration|Religious|Education|Medical|Security|Emergency|Trade and market|Communications/;
  function neighbourhoods(M, map) {
    var nbs = M.ent.neighbourhoods || [], dists = M.ent.districts || [], i, k;
    map.nbh = new Int16Array(N).fill(-1);
    if (!nbs.length) return;
    var idx = {}; nbs.forEach(function (n, j) { idx[n.id] = j; if (n.issue0 === undefined) n.issue0 = n.issue; if (n.character0 === undefined) n.character0 = n.character; });
    dists.forEach(function (d, dk) {
      var own = nbs.filter(function (n) { return n.districts[0] === d.id; }); if (!own.length) return;
      var cells = []; for (i = 0; i < N; i++) if (map.foot[i] === dk && !map.water[i]) cells.push(i);
      if (!cells.length) return;
      // seeds spread across the district: the cell nearest its centre first, then each the farthest from those already chosen
      var cx = d.x !== undefined ? d.x - 0.5 : X(cells[0]), cy = d.y !== undefined ? d.y - 0.5 : Y(cells[0]);
      var seeds = [cells.reduce(function (a, c) { return Math.hypot(X(c) - cx, Y(c) - cy) < Math.hypot(X(a) - cx, Y(a) - cy) ? c : a; }, cells[0])];
      while (seeds.length < own.length) {
        var best = -1, bd = -1; cells.forEach(function (c) { var m = 1e9; seeds.forEach(function (s) { m = Math.min(m, Math.hypot(X(c) - X(s), Y(c) - Y(s))); }); if (m > bd) { bd = m; best = c; } });
        if (best < 0 || bd < 1.5) break; seeds.push(best);
      }
      var q = []; seeds.forEach(function (s, j) { map.nbh[s] = idx[own[j].id]; q.push(s); });
      for (var h = 0; h < q.length; h++) { var a = q[h]; for (k = 0; k < 4; k++) { var nx = X(a) + NB4[k][0], ny = Y(a) + NB4[k][1]; if (!inb(nx, ny)) continue; var j2 = ny * W + nx; if (map.foot[j2] === dk && !map.water[j2] && map.nbh[j2] < 0) { map.nbh[j2] = map.nbh[a]; q.push(j2); } } }
      // pockets cut off by water or a ridge go to the nearest seed
      cells.forEach(function (c) { if (map.nbh[c] >= 0) return; var bs = 0, bdd = 1e9; seeds.forEach(function (s, j) { var dd = Math.hypot(X(c) - X(s), Y(c) - Y(s)); if (dd < bdd) { bdd = dd; bs = j; } }); map.nbh[c] = idx[own[bs].id]; });
    });
    // a neighbourhood that spans two districts reaches a few blocks over the line
    nbs.forEach(function (n, nk) {
      if (n.districts.length < 2) return; var o = dists.findIndex(function (d) { return d.id === n.districts[1]; }); if (o < 0) return;
      var mine = []; for (i = 0; i < N; i++) if (map.nbh[i] === nk) mine.push(i); if (!mine.length) return;
      var dd = bfs(mine, function (j) { return map.foot[j] === o || map.nbh[j] === nk; }, 3);
      for (i = 0; i < N; i++) if (map.foot[i] === o && !map.water[i] && dd[i] > 0 && dd[i] <= 3) map.nbh[i] = nk;
    });
    // what the ground says about each
    var acc = nbs.map(function () { return { n: 0, sx: 0, sy: 0, pop: 0, empty: 0, w: 0, wn: 0, contest: 0, flood: 0, scar: {} }; }), adj = {};
    for (i = 0; i < N; i++) {
      k = map.nbh[i]; if (k < 0) continue; var a2 = acc[k]; a2.n++; a2.sx += X(i); a2.sy += Y(i); a2.pop += map.dens[i] || 0;
      if (map.cond[i]) a2.empty++; else if (map.wealth) { a2.w += map.wealth[i]; a2.wn++; }
      if (map.contest && map.contest[i]) a2.contest++; if (map.hazard[i] === 1) a2.flood++;
      if (map.scar && map.scar[i]) a2.scar[map.scar[i]] = (a2.scar[map.scar[i]] || 0) + 1;
      var x = X(i), y = Y(i);
      [[1, 0], [0, 1]].forEach(function (o2) { if (!inb(x + o2[0], y + o2[1])) return; var j = (y + o2[1]) * W + x + o2[0], k2 = map.nbh[j]; if (k2 >= 0 && k2 !== k) { var key = Math.min(k, k2) + ':' + Math.max(k, k2); adj[key] = (adj[key] || 0) + 1; } });
    }
    var facs = M.ent.facilities || [], places = map.places || [], cps = map.checkpoints || [], cur = ST.get(M, 'currentYear') || 0, cellKm2 = map.cellM * map.cellM / 1e6;
    nbs.forEach(function (n, nk) {
      var a = acc[nk], d = dists.filter(function (x) { return x.id === n.districts[0]; })[0] || {};
      n.cells = a.n;
      if (!a.n) { n.x = d.x; n.y = d.y; n.standing = d.standing || ''; n.institutions = []; n.places = []; n.relations = []; n.access = d.security || ''; n.issue = n.issue0; return; }
      var mx = a.sx / a.n, my = a.sy / a.n, lc = -1, ld = 1e9; for (i = 0; i < N; i++) if (map.nbh[i] === nk) { var dd2 = Math.hypot(X(i) - mx, Y(i) - my); if (dd2 < ld) { ld = dd2; lc = i; } }
      n.x = X(lc) + 0.5; n.y = Y(lc) + 0.5; n.labelCell = lc;
      n.areaKm2 = +(a.n * cellKm2).toFixed(3); n.pop = roundPop(Math.round(a.pop));
      n.emptyShare = Math.round(100 * a.empty / a.n); n.wealth = a.wn ? +(a.w / a.wn).toFixed(2) : 0; n.standing = a.wn ? WEALTH(n.wealth) : 'abandoned';
      n.groups = [n.group].concat(d.groups || []).filter(function (x, j, arr) { return x && arr.indexOf(x) === j; });
      var inMe = function (c) { return c !== undefined && c >= 0 && map.nbh[c] === nk; };
      n.institutions = facs.filter(function (f) { return inMe(f.cell) && INSTITUTION.test(f.cat || ''); }).map(function (f) { return f.id; });
      n.locations = facs.filter(function (f) { return inMe(f.cell); }).map(function (f) { return f.id; }).slice(0, 8);
      var kinds = {}; n.places = places.filter(function (p) { if (!inMe(p.cell)) return false; kinds[p.kind] = (kinds[p.kind] || 0) + 1; return kinds[p.kind] <= 2; }).map(function (p) { return p.id; }).slice(0, 8);
      places.forEach(function (p) { if (inMe(p.cell)) p.nb = n.id; });
      // access: who keeps order and who watches the ways in
      var myCp = cps.filter(function (c) { return inMe(c.cell); });
      n.access = (d.security === 'High' ? 'Watched: patrols ask strangers their business' : d.security === 'Low' ? 'Open, and nobody keeps order after dark' : 'Open; patrolled by day') + (myCp.length ? '. ' + myCp.map(function (c) { return 'A ' + c.kind.toLowerCase() + ' on ' + (c.road || 'the road'); }).join('; ') + ' controls the way in' : '') + (a.contest > a.n * 0.3 ? '. The border between rival powers runs through it' : '');
      // the issue of the day, from what has happened to its ground before the generic ones
      var scarK = Object.keys(a.scar).sort(function (p, q2) { return a.scar[q2] - a.scar[p]; })[0], ev = scarK ? map.events[+scarK - 1] : null;
      var trend = d.trend || '';
      n.issue = ev && cur - ev.year <= 25 && a.scar[scarK] >= Math.max(2, a.n * 0.1) ? (ev.rebuilt && ev.rebuilt <= cur ? 'people still argue over who got rebuilt first after the ' + ev.name.toLowerCase() + ' of ' + ev.year : 'still clearing up after the ' + ev.name.toLowerCase() + ' of ' + ev.year)
        : a.contest > a.n * 0.3 ? 'the border between ' + (d.controllerName || 'the authorities') + ' and its rivals runs down its streets'
        : n.emptyShare >= 25 ? 'one house in ' + Math.max(2, Math.round(100 / n.emptyShare)) + ' stands empty and squatters are moving in'
        : a.flood > a.n * 0.3 && !map.levee ? 'the river comes into the houses most wet seasons'
        : /going down/.test(trend) ? 'the better-off families are moving out and the landlords no longer repair'
        : /rising/.test(trend) ? 'newcomers with money are buying up houses and rents are rising'
        : n.issue0;
      n.character = n.standing === 'wealthy' ? 'prosperous and well kept; ' + n.character0 : n.standing === 'destitute' ? 'poor and crowded; ' + n.character0 : n.character0;
    });
    // dealings with the neighbourhoods next door, from shared frontage, standing and who rules each
    var ctl = function (n) { var d = dists.filter(function (x) { return x.id === n.districts[0]; })[0]; return d ? d.controller || d.controllerName : ''; };
    nbs.forEach(function (n) { n.relations = []; });
    Object.keys(adj).sort(function (p, q2) { return adj[q2] - adj[p]; }).forEach(function (key) {
      var ab = key.split(':').map(Number), A = nbs[ab[0]], B = nbs[ab[1]]; if (!A || !B) return;
      var dw = (A.wealth || 0) - (B.wealth || 0), rival = ctl(A) !== ctl(B), sameG = A.groups && B.groups && A.groups[0] && A.groups[0] === B.groups[0];
      var add = function (P, Q, kind) { if (P.relations.length < 4) P.relations.push({ to: Q.id, kind: kind }); };
      if (rival && (map.contest && A.cells && B.cells)) { add(A, B, 'feuds with'); add(B, A, 'feuds with'); }
      else if (dw > 0.18) { add(A, B, 'looks down on'); add(B, A, 'resents'); }
      else if (dw < -0.18) { add(A, B, 'resents'); add(B, A, 'looks down on'); }
      else if (sameG) { add(A, B, 'intermarries with'); add(B, A, 'intermarries with'); }
      else { add(A, B, 'trades with'); add(B, A, 'trades with'); }
    });
  }

  /* ====================================================================================================== utilities */
  // each system by technology: what it is called, from which TL it is piped, how far a block may be from it, and what failure means
  var SYS = [
    { k: 'water', label: 'Water', col: [80, 165, 240], keys: ['water', 'lifesupport'], piped: 2, mainOnly: 2,
      how: ['wells and water-carriers', 'wells, cisterns and a few fountains', 'an aqueduct feeding public fountains', 'piped water mains from a treatment works', 'pressurised mains with treatment and recycling', 'recycled water loops'],
      fail: 'lose running water', unserved: 'draw water from wells, cisterns or the river' },
    { k: 'drain', label: 'Drainage', col: [170, 120, 70], keys: ['sanitation'], piped: 1, mainOnly: -1,
      how: ['open gutters and cesspits', 'stone-lined drains to the river', 'covered drains and night-soil carts', 'sewers to a treatment works', 'sealed sewers and recyclers', 'closed-loop waste recovery'],
      fail: 'have sewage backing up into the streets', unserved: 'rely on cesspits and the gutters' },
    { k: 'power', label: 'Power', col: [245, 205, 70], keys: ['power'], piped: 3, minTL: 3, mainOnly: -1,
      how: ['', '', '', 'overhead power lines from the generating station', 'a buried power grid', 'a buried power grid with local storage'],
      fail: 'go dark', unserved: 'burn fuel or go without' },
    { k: 'comms', label: 'Communications', col: [190, 140, 240], keys: ['comms', 'datacentre'], piped: 3, minTL: 3, mainOnly: 3,
      how: ['', '', '', 'telegraph and telephone lines from the exchange', 'fibre and relay masts', 'fibre, relays and a mesh of local nodes'],
      fail: 'lose contact with the rest of the town and the world', unserved: 'send runners' },
    { k: 'air', label: 'Air', col: [120, 230, 220], keys: ['lifesupport'], piped: 0, sealedOnly: true, mainOnly: -1,
      how: ['air ducts and scrubbers', 'air ducts and scrubbers', 'air ducts and scrubbers', 'air ducts and scrubbers', 'air ducts, scrubbers and pressure doors', 'air ducts, scrubbers and pressure doors'],
      fail: 'lose air: the pressure doors close and the clock starts', unserved: 'live on emergency bottles' }
  ];
  function utilities(M, map) {
    var tl = WM.clamp(Math.floor(ST.get(M, 'effectiveTL') || 0), 0, 5), facs = M.ent.facilities || [], dists = M.ent.districts || [], i;
    var live = function (c) { return map.foot[c] >= 0 && !map.cond[c] && !map.water[c]; };
    var total = 0; for (i = 0; i < N; i++) if (live(i)) total += map.dens[i] || 0; total = Math.max(1, total);
    var dPop = dists.map(function () { return 0; }); for (i = 0; i < N; i++) if (live(i)) dPop[map.foot[i]] += map.dens[i] || 0;
    map.util = {}; facs.forEach(function (f) { f.serves = []; }); dists.forEach(function (d) { d.services = {}; });
    var wells = (map.places || []).filter(function (p) { return p.kind === 'well'; }).map(function (p) { return p.cell; });
    SYS.forEach(function (S) {
      if (S.sealedOnly && !map.sealed) return;
      var src = facs.filter(function (f) { return S.keys.indexOf(f.key) >= 0 && f.cell !== undefined; });
      if (S.minTL && tl < S.minTL) return; // before the technology there is no network: a mill or generator serves only its own works
      var piped = tl >= S.piped && (src.length || S.k === 'drain');
      var U = { k: S.k, label: S.label, col: S.col, how: S.how[tl] || S.how[S.how.length - 1], mode: piped ? 'network' : 'local', edges: [], net: new Uint8Array(N), served: new Int8Array(N), sources: [], coverage: 0, unserved: [], single: false };
      var owner = new Int8Array(N).fill(-1), seeds = [];
      if (piped) {
        // the streets the network may follow: the main roads only for an aqueduct or trunk lines, otherwise every street
        var onRoad = new Uint8Array(N), minRank = S.mainOnly >= 0 && tl <= S.mainOnly ? 3 : 1;
        map.roads.forEach(function (r) { if ((RANKC[r.cls] || 1) < minRank) return; (r.cells || []).forEach(function (c) { if (map.foot[c] >= 0 || map.road[c]) onRoad[c] = 1; }); });
        var srcCells = src.map(function (f) { return f.cell; });
        if (!srcCells.length) { // drains with no works fall to the outfall: the built cell nearest the water, or the lowest one
          var best = -1, bv = 1e9; for (i = 0; i < N; i++) if (map.foot[i] >= 0 && !map.water[i]) { var v = map.dFresh && map.dFresh[i] < 99 ? map.dFresh[i] * 1000 + map.elev[i] : 1e6 + map.elev[i]; if (v < bv) { bv = v; best = i; } }
          if (best >= 0) { srcCells = [best]; U.sources.push({ name: map.dFresh && map.dFresh[best] < 4 ? 'the outfall into the water' : 'the soakaway at the low end of town', fid: null, cell: best, pop: 0, districts: [] }); }
        } else src.forEach(function (f) { U.sources.push({ name: f.local ? cap(f.local.replace(/^the /, '')) : f.name, fid: f.id, cell: f.cell, pop: 0, districts: [] }); });
        // each source joins the nearest street by the shortest spur over land
        var par = new Int32Array(N).fill(-1), q = [], qh = 0;
        srcCells.forEach(function (s, j) {
          var dd = new Int16Array(N).fill(-1), pp = new Int32Array(N).fill(-1), qq = [s], found = onRoad[s] ? s : -1; dd[s] = 0;
          for (var h = 0; h < qq.length && found < 0; h++) { var a = qq[h]; if (dd[a] >= 40) continue; for (var k = 0; k < 4; k++) { var nx = X(a) + NB4[k][0], ny = Y(a) + NB4[k][1]; if (!inb(nx, ny)) continue; var b = ny * W + nx; if (dd[b] >= 0 || (map.water[b] && !map.road[b])) continue; dd[b] = dd[a] + 1; pp[b] = a; if (onRoad[b]) { found = b; break; } qq.push(b); } }
          var c = found; while (c >= 0 && c !== s) { var p0 = pp[c]; if (owner[c] < 0) { owner[c] = j; U.net[c] = 1; if (p0 >= 0) U.edges.push([p0, c]); } c = p0; }
          owner[s] = j; U.net[s] = 1; q.push(s); if (found >= 0 && found !== s) q.push(found);
        });
        // then down every street it may follow, each block of main taking its water from the nearest source along the pipes
        // (roads step diagonally, so the pipes do too)
        for (qh = 0; qh < q.length; qh++) { var a3 = q[qh]; for (var k3 = 0; k3 < 8; k3++) { var nx3 = X(a3) + NB8[k3][0], ny3 = Y(a3) + NB8[k3][1]; if (!inb(nx3, ny3)) continue; var b3 = ny3 * W + nx3; if (!onRoad[b3] || owner[b3] >= 0) continue; owner[b3] = owner[a3]; par[b3] = a3; U.net[b3] = 1; U.edges.push([a3, b3]); q.push(b3); } }
        for (i = 0; i < N; i++) if (U.net[i]) seeds.push(i);
      } else {
        // no network: what each block can reach on foot (wells, fountains, the river) or, for drains, nothing but the gutter
        if (S.k === 'water') { wells.forEach(function (c) { seeds.push(c); owner[c] = 0; }); if (map.dFresh) for (i = 0; i < N; i++) if (map.foot[i] >= 0 && map.dFresh[i] <= 1) { seeds.push(i); owner[i] = 0; }
          U.sources.push({ name: wells.length ? 'wells and the nearest fresh water' : 'the nearest fresh water', fid: null, cell: seeds[0], pop: 0, districts: [] }); }
      }
      // which blocks it reaches: a short walk from the network (longer to a fountain or well, shorter to a pipe at the door)
      // in metres: a pipe or cable runs from the street to the door; people walk to a fountain or well; masts reach further
      var cm = map.cellM, m2c = function (m) { return Math.max(1, Math.ceil(m / cm)); };
      var reach = piped ? (S.k === 'water' && tl === 2 ? m2c(250) : S.k === 'comms' && tl >= 4 ? m2c(600) : Math.max(1, m2c(Math.max(60, (map.streetSpacingM || 80) * 0.75)))) : (S.k === 'water' ? m2c(300) : 0);
      // once the technology is mature, distribution pipes run down every street of the connected built-up area; only
      // informal settlements (and at its first technology level, the poorest blocks) are left off it
      var firstTL = S.minTL || S.piped + 1, mature = piped && tl >= firstTL && S.k !== 'air';
      var dists0 = M.ent.districts || [], informal = function (c) { var d = dists0[map.foot[c]]; return d && /Informal|Slum|Ruins/.test(d.type); };
      var connectable = function (c) { return !mature || (!informal(c) && !(tl === firstTL && map.wealth && map.wealth[c] < 0.22)); };
      if (mature) reach = 999;
      U.reachM = reach >= 999 ? null : reach * cm; U.mature = mature;
      if (seeds.length && reach >= 0) {
        var dd2 = new Int16Array(N).fill(32767), q2 = []; seeds.forEach(function (s) { dd2[s] = 0; q2.push(s); });
        for (var h2 = 0; h2 < q2.length; h2++) { var a4 = q2[h2]; if (dd2[a4] >= reach) continue; for (var k4 = 0; k4 < 4; k4++) { var nx4 = X(a4) + NB4[k4][0], ny4 = Y(a4) + NB4[k4][1]; if (!inb(nx4, ny4)) continue; var b4 = ny4 * W + nx4; if (dd2[b4] <= dd2[a4] + 1 || map.foot[b4] < 0 || map.water[b4] || !connectable(b4)) continue; dd2[b4] = dd2[a4] + 1; owner[b4] = owner[a4]; q2.push(b4); } }
        for (i = 0; i < N; i++) if (live(i) && dd2[i] <= reach && owner[i] >= 0) U.served[i] = owner[i] + 1;
      }
      // who depends on what
      var served = 0, dServed = dists.map(function () { return 0; }), perSrc = U.sources.map(function () { return { pop: 0, d: {} }; });
      for (i = 0; i < N; i++) if (U.served[i]) { var pp2 = map.dens[i] || 0, o = U.served[i] - 1; served += pp2; dServed[map.foot[i]] += pp2; if (perSrc[o]) { perSrc[o].pop += pp2; perSrc[o].d[map.foot[i]] = (perSrc[o].d[map.foot[i]] || 0) + pp2; } }
      U.coverage = served / total; U.single = piped && U.sources.length === 1;
      U.sources.forEach(function (s, j) {
        var ps = perSrc[j]; s.pop = roundPop(Math.round(ps.pop)); s.share = Math.round(100 * ps.pop / total);
        s.districts = Object.keys(ps.d).sort(function (a, b) { return ps.d[b] - ps.d[a]; }).map(function (k) { return dists[k] ? dists[k].name : ''; }).filter(Boolean);
        s.failure = s.pop > 0 && piped ? 'If ' + (s.fid ? 'the ' + s.name.replace(/^the /i, '') : s.name) + ' fails, about ' + WM.fmtNum(s.pop) + ' people (' + s.share + '% of the town)' + (s.districts.length ? ' in ' + s.districts.slice(0, 3).join(', ') + (s.districts.length > 3 ? ' and beyond' : '') : '') + ' ' + S.fail + (U.single ? '; there is no second source' : '') + '.' : '';
        var f = s.fid ? facs.filter(function (x) { return x.id === s.fid; })[0] : null;
        if (f) f.serves.push({ system: S.label, how: U.how, pop: s.pop, share: s.share, districts: s.districts, single: U.single, failure: s.failure });
      });
      dists.forEach(function (d, k) { d.services[S.k] = dPop[k] > 0 ? Math.round(100 * dServed[k] / dPop[k]) : null; if (dPop[k] > 0 && dServed[k] / dPop[k] < 0.5) U.unserved.push({ name: d.name, id: d.id, share: Math.round(100 * dServed[k] / dPop[k]) }); });
      map.util[S.k] = U;
    });
  }

  /* ========================================================================================================= places */
  var PURPOSE = { tavern: 'Drink, food, gossip and hired hands', shop: 'Selling goods to the street', workshop: 'Making and mending', shrine: 'Worship, alms and sanctuary', square: 'Markets, gatherings and proclamations', house: 'Home of a family that matters', lodging: 'Beds for travellers and the newly arrived', baths: 'Washing, steam and talk', store: 'Holding goods for merchants', den: 'Vice, fences and quiet meetings', well: 'Water for the street, and the street’s news' };
  var FEATURE = {
    tavern: ['a cellar older than the town above it', 'a wall of debts chalked by the door', 'a long table where only regulars sit', 'a back room with its own door to the alley', 'a famous stew that has not changed in years', 'a sign from a ship long since wrecked', 'a landlord’s dog that will not let strangers past', 'a balcony over the busiest corner'],
    shop: ['a shutter that opens into a counter', 'goods stacked to the ceiling', 'a ledger of who owes what, kept under lock', 'a window of curiosities nobody buys', 'a back door to the workshop of a cousin', 'scales that are known to be honest'],
    workshop: ['a forge or machine heard three streets away', 'apprentices sleeping above the work', 'a yard of half-finished work', 'tools older than the master', 'a guild mark over the door', 'a cellar used for something else'],
    shrine: ['an ancient image worn smooth by hands', 'a roof of gifts left by the grateful', 'a spring or well said to heal', 'the graves of founders under the floor', 'a bell rung for every death in the quarter', 'an alms box that is never robbed'],
    square: ['a fountain or well at its centre', 'a stone where the laws are read', 'an old tree everyone meets under', 'gallows or stocks, still used', 'a monument nobody remembers the reason for', 'arcades where stalls shelter'],
    house: ['a walled garden', 'a tower or lookout above the roofs', 'a private chapel', 'a strongroom in the cellar', 'servants who see everything', 'a portrait gallery of the family’s rise'],
    lodging: ['a stable yard or vehicle bay', 'a common room that never empties', 'rooms let by the hour as well as the night', 'a keeper who remembers every face', 'a noticeboard of jobs and wanted posters', 'a strongbox for guests’ valuables'],
    baths: ['a furnace fed day and night', 'a hot pool fed from deep pipes', 'private rooms for those who pay', 'mosaics of old gods', 'an attendant who sells secrets', 'cold plunge pools in the cellar'],
    store: ['a hoist over the street', 'a night watchman and his dogs', 'goods with the wrong seals on them', 'a cellar that floods', 'tallies kept by three rival clerks', 'a loft where people sleep against the rules'],
    den: ['a lookout on the roof', 'two ways out, one of them hidden', 'a game that never stops', 'a fence’s back room', 'debts collected by a quiet giant', 'a front of perfect respectability'],
    well: ['a winch and chain kept by the street', 'a trough for animals', 'water that tastes of iron', 'a stone with the founders’ names', 'a queue at dawn that is the street’s news', 'a cover locked at night']
  };
  var OPPORTUNITY = ['the keeper needs a courier no one will recognise', 'a buyer is wanted for a stake in the business', 'a debt is owed here that someone would pay to have collected', 'an old map was found in the cellar', 'they are hiring guards for a delivery', 'a regular has vanished and their family asks around', 'a rival offers coin to have the place shut down', 'goods are arriving tonight that are not on any list'];
  function enrichPlaces(M, map) {
    var dists = M.ent.districts || [], npcs = M.ent.npcs || [], probs = M.ent.problems || [], cur = ST.get(M, 'currentYear') || 0, nbs = M.ent.neighbourhoods || [];
    (map.places || []).forEach(function (p) {
      var d = dists[map.foot[p.cell]], k = p.id + '|' + map.seed, w = map.wealth ? map.wealth[p.cell] : 0.5, contested = map.contest && map.contest[p.cell];
      p.purpose = PURPOSE[p.kind] || 'A local landmark';
      p.access = p.kind === 'den' ? 'By introduction only; strangers are turned away' : p.kind === 'house' ? 'Private: by invitation, past servants' : p.kind === 'store' ? 'Merchants and carriers only; watched at night' : p.kind === 'square' || p.kind === 'well' ? 'Open to all' : p.kind === 'shrine' ? 'Open to the faithful; the inner rooms to priests' : w > 0.68 ? 'Open, but the doorman judges by clothes' : contested ? 'Open; both sides drink here and watch each other' : 'Open to anyone with coin';
      p.feature = pickH(FEATURE[p.kind] || ['nothing out of the ordinary'], k);
      var ev = map.scar && map.scar[p.cell] ? map.events[map.scar[p.cell] - 1] : null, nb = nbs.filter(function (n) { return n.id === p.nb; })[0];
      var pr = d ? probs.filter(function (q) { return (q.links || []).some(function (l) { return l.id === d.id; }); })[0] : null;
      p.current = pr && hash(k + 'p') < 0.45 ? 'Caught up in the town’s trouble: ' + pr.text.charAt(0).toLowerCase() + pr.text.slice(1) : ev && cur - ev.year < 15 ? 'Rebuilt after the ' + ev.name.toLowerCase() + ' of ' + ev.year + ', and still in debt for it' : contested ? 'Both sides of the border want it on their side' : nb && hash(k + 'n') < 0.4 ? 'The talk here is that ' + nb.issue : cap(pickH(OPPORTUNITY, k + 'o'));
      p.problem = pr ? pr.id : null;
      p.faction = d && d.controller ? d.controller : null; p.controller = d ? d.controllerName : '';
      p.npcs = npcs.filter(function (n) { return n.id === p.npc || n.homeCell === p.cell; }).map(function (n) { return n.id; });
    });
  }

  /* ===================================================================================================== floor plans */
  // room programmes by kind of building: [name, relative area]; the first room fronts the street
  var PROG = {
    tavern: { g: [['Taproom', 4], ['Kitchen', 2], ['Snug', 1], ['Store', 1], ['Yard', 1.5]], u: [['Guest room', 1], ['Guest room', 1], ['Guest room', 1], ['Landlord’s rooms', 1.5]], c: [['Cellar', 3], ['Barrel store', 2]] },
    shop: { g: [['Shopfront', 3], ['Counter', 1], ['Back store', 2], ['Workroom', 1.5]], u: [['Living room', 2], ['Bedroom', 1.5], ['Bedroom', 1]] },
    workshop: { g: [['Workshop floor', 5], ['Forge and machines', 2], ['Materials store', 1.5], ['Office', 1]], u: [['Apprentices’ loft', 2], ['Master’s rooms', 1.5]] },
    shrine: { g: [['Nave', 5], ['Sanctum', 2], ['Vestry', 1], ['Porch', 1]], c: [['Crypt', 3]] },
    house: { g: [['Hall', 2], ['Great room', 3], ['Kitchen', 1.5], ['Parlour', 1.5], ['Study', 1]], u: [['Bedchamber', 2], ['Bedchamber', 1.5], ['Nursery', 1], ['Servants’ rooms', 1.5]], c: [['Strongroom', 1], ['Wine cellar', 2]] },
    lodging: { g: [['Common room', 3], ['Kitchen', 1.5], ['Keeper’s office', 1], ['Stable yard', 2.5]], u: [['Dormitory', 3], ['Room', 1], ['Room', 1], ['Room', 1]] },
    baths: { g: [['Changing room', 1.5], ['Warm room', 2.5], ['Hot room', 2], ['Cold pool', 2], ['Furnace', 1]] },
    store: { g: [['Loading bay', 2], ['Stacks', 4], ['Stacks', 3], ['Clerks’ office', 1]], u: [['Loft store', 4]] },
    den: { g: [['Front room', 2], ['Gaming room', 3], ['Back room', 1.5], ['Hidden stair', 0.6]], u: [['Lookout', 1], ['Stash', 1], ['Boss’s room', 2]] },
    Medical: { g: [['Reception', 1.5], ['Ward', 4], ['Surgery', 2], ['Pharmacy', 1], ['Staff room', 1]], u: [['Ward', 4], ['Isolation', 1.5]] },
    Administration: { g: [['Entrance hall', 2], ['Council chamber', 3], ['Offices', 2.5], ['Records', 1.5], ['Guardroom', 1]], u: [['Offices', 4], ['Archive', 2]] },
    'Security and defence': { g: [['Guardroom', 2], ['Cells', 2], ['Armoury', 1.5], ['Barracks', 3.5], ['Yard', 2]] },
    Religious: { g: [['Nave', 5], ['Sanctum', 2], ['Vestry', 1], ['Cloister', 2]] },
    'Trade and market': { g: [['Stalls', 4], ['Stalls', 3], ['Weigh house', 1], ['Market office', 1]] },
    Industrial: { g: [['Production floor', 6], ['Raw materials', 2], ['Loading bay', 2], ['Office', 1], ['Control room', 1]] },
    Research: { g: [['Lobby', 1], ['Laboratory', 4], ['Clean room', 2], ['Offices', 2], ['Secure store', 1]] },
    Education: { g: [['Hall', 3], ['Classroom', 2], ['Classroom', 2], ['Library', 2], ['Office', 1]] },
    Hospitality: { g: [['Common room', 3], ['Kitchen', 1.5], ['Bar', 1.5], ['Stores', 1]], u: [['Room', 1], ['Room', 1], ['Room', 1], ['Room', 1]] },
    Warehousing: { g: [['Loading bay', 2], ['Stacks', 5], ['Cold store', 1.5], ['Office', 1]] },
    Transport: { g: [['Concourse', 4], ['Ticket hall', 1.5], ['Cargo shed', 3], ['Offices', 1]] },
    Habitation: { g: [['Stair hall', 1], ['Dwelling', 2.5], ['Dwelling', 2.5], ['Dwelling', 2], ['Shared yard', 1.5]], u: [['Dwelling', 2.5], ['Dwelling', 2.5], ['Dwelling', 2], ['Landing', 0.7]] },
    'Food production and storage': { g: [['Threshing floor', 3], ['Granary bins', 4], ['Mill room', 2], ['Tally office', 1]], u: [['Grain loft', 4]] },
    'Water extraction and treatment': { g: [['Pump hall', 4], ['Settling tanks', 3], ['Filter beds', 3], ['Keeper’s office', 1]] },
    'Power generation and distribution': { g: [['Turbine hall', 5], ['Switch room', 2], ['Fuel store', 2], ['Control room', 1]] },
    'Waste and sanitation': { g: [['Intake', 2], ['Settling tanks', 4], ['Sludge yard', 2], ['Office', 1]] },
    Communications: { g: [['Equipment room', 3], ['Operators’ room', 2], ['Generator', 1.5], ['Office', 1]], u: [['Mast base', 2], ['Relay room', 2]] },
    Recreation: { g: [['Hall', 4], ['Stage', 2], ['Bar', 1.5], ['Back rooms', 1.5]] },
    'Environmental control': { g: [['Scrubber hall', 4], ['Pump room', 2], ['Control room', 1.5], ['Spares', 1]] },
    'Emergency response': { g: [['Engine bay', 4], ['Watch room', 1.5], ['Equipment', 2], ['Crew quarters', 2]] },
    'Workshops and repair': { g: [['Workshop floor', 5], ['Parts store', 2], ['Office', 1], ['Yard', 2]] },
    _: { g: [['Main hall', 4], ['Plant room', 2], ['Control room', 1], ['Store', 1.5], ['Office', 1]] }
  };
  function bsp(rx, ry, rw, rh, rooms, out, doors) {
    if (rooms.length === 1) { out.push({ x: rx, y: ry, w: rw, h: rh, name: rooms[0][0] }); return; }
    var tot = rooms.reduce(function (a, r) { return a + r[1]; }, 0), acc = 0, cut = 1;
    for (var i = 0; i < rooms.length - 1; i++) { acc += rooms[i][1]; cut = i + 1; if (acc >= tot / 2) break; }
    var A = rooms.slice(0, cut), B = rooms.slice(cut), fa = A.reduce(function (a, r) { return a + r[1]; }, 0) / tot;
    if (rw >= rh) { var wa = rw * fa; bsp(rx, ry, wa, rh, A, out, doors); bsp(rx + wa, ry, rw - wa, rh, B, out, doors); doors.push({ x: rx + wa, y: ry + rh * 0.62, v: true }); }
    else { var hb = rh * (1 - fa); bsp(rx, ry + hb, rw, rh - hb, A, out, doors); bsp(rx, ry, rw, hb, B, out, doors); doors.push({ x: rx + rw * 0.4, y: ry + hb, v: false }); } // the first group fronts the street (the bottom)
  }
  // a plan of a building: widths and depths in metres, one level per floor (cellar, ground, upper floors)
  MP.floorPlan = function (o) {
    var prog = PROG[o.kind] || PROG[o.cat] || PROG._; if (o.kind === 'square' || o.kind === 'well') return null;
    var R = WM.RNG(String(o.seed)), wM = Math.max(6, Math.round(o.wM)), dM = Math.max(6, Math.round(o.dM)), floors = Math.max(1, Math.min(6, o.floors || 1)), levels = [];
    var jitter = function (rooms) { return rooms.map(function (r) { return [r[0], r[1] * (0.8 + 0.4 * R())]; }); };
    if (prog.c && (o.tl || 0) >= 1 && R() < 0.75) { var cr = [], cd = []; bsp(0, 0, wM, dM, jitter(prog.c), cr, cd); levels.push({ name: 'Cellar', rooms: cr, doors: cd, stair: true }); }
    var gr = [], gd = []; bsp(0, 0, wM, dM, jitter(prog.g), gr, gd); levels.push({ name: 'Ground floor', rooms: gr, doors: gd, entrance: { x: gr[0].x + gr[0].w / 2, y: dM } });
    for (var f = 1; f < floors; f++) { var ur = [], ud = [], up = prog.u || [['Upper room', 2], ['Room', 1.5], ['Store', 1]]; bsp(0, 0, wM, dM, jitter(up), ur, ud); levels.push({ name: f === 1 ? 'First floor' : f === 2 ? 'Second floor' : 'Floor ' + f, rooms: ur, doors: ud }); }
    return { wM: wM, dM: dM, levels: levels, material: o.material || '' };
  };
  // a plan for a named place or a facility of this town
  MP.planFor = function (M, map, kind, id) {
    var e = kind === 'place' ? (map.places || []).filter(function (p) { return p.id === id; })[0] : (M.ent.facilities || []).filter(function (f) { return f.id === id; })[0];
    if (!e || e.cell === undefined) return null;
    var b = MP.block(M, map, e.cell), lot = b && b.lots.length ? b.lots.slice().sort(function (a, c) { return c.w * c.h - a.w * a.h; })[0] : null;
    var big = kind === 'facility' ? 1.6 : 1, wM = (lot ? lot.w : 0.6) * map.cellM * big, dM = (lot ? lot.h : 0.6) * map.cellM * big;
    if (wM < 8) { wM = 8 + hash(id) * 6; } if (dM < 8) { dM = 9 + hash(id + 'd') * 8; }
    return MP.floorPlan({ kind: kind === 'place' ? e.kind : null, cat: e.cat, seed: map.seed + '|plan|' + id, wM: wM, dM: dM, floors: lot ? lot.floors || 1 : 1, tl: ST.get(M, 'effectiveTL'), material: b ? b.style.material : '' });
  };

  /* ========================================================================================================= region */
  var REL_UP = ['governs', 'protects', 'trades with', 'sponsors'], REL_PEER = ['competes with', 'trades with', 'claims land from'], REL_DOWN = ['supplies', 'depends on', 'pays tribute to', 'trades with'];
  function region(M, map) {
    var cls = ST.cls(M), kind = ST.kindOf(cls), pop = ST.get(M, 'population') || 0, R = WM.RNG(map.seed + '|region'), L = ST.lang(M, WM.RNG(map.seed + '|region|names')), T = M.themes || {};
    var feats = ST.get(M, 'mapFeatures') || [], tl = Math.floor(ST.get(M, 'effectiveTL') || 0), nodes = [], zones = [];
    var dirOf = function (re) { var f = feats.filter(function (x) { return re.test(x); })[0]; var m = f && /(north-east|north-west|south-east|south-west|north|south|east|west)\s*$/.exec(f); return m ? m[1] : null; };
    var coast = dirOf(/^(Wide )?Coast|^Cliff|^Island|^Small island/), hills = dirOf(/^(Mountains|Hills|Low hills)/), forest = dirOf(/^Forest/) || (feats.some(function (x) { return /^Forest$/.test(x); }) ? 'all round' : null);
    var river = (map.rivers || [])[0], routeBy = function (dir) { return coast && dir === coast ? 'by sea along the coast' : river && river.to && dir === river.to ? 'downriver' : river && river.from && dir === river.from ? 'upriver' : tl >= 4 ? 'by air or road' : tl >= 3 ? 'by rail and road' : tl >= 1 ? 'by road' : 'by track'; };
    // a compass point covers 45°: each place is spread within its own (by name), so places on one bearing do not stack
    var add = function (o) { o.id = 'g' + (nodes.length + 1); o.bearing = o.bearing || 'north'; var v = DIRV[o.bearing] || [0, -1], a = Math.atan2(v[1], v[0]) + (hash(o.name + '|b') - 0.5) * 0.7; o.x = +(Math.cos(a) * o.km).toFixed(2); o.y = +(Math.sin(a) * o.km).toFixed(2); if (!o.route) o.route = routeBy(o.bearing); nodes.push(o); return o; };
    var P = map._planet, A = map.anchor, size = function (p) { return p >= 1e6 ? 'great city' : p >= 1e5 ? 'city' : p >= 1e4 ? 'town' : p >= 1000 ? 'market town' : 'village'; };
    if (cls.form === 'terrain' && P && A && P.grid) {
      var g = P.grid, Rk = g.R || g.dyKm * g.H / Math.PI, la0 = g.lat[A.cell], lo0 = g.lon[A.cell];
      var dist = function (c) { var la = g.lat[c], lo = g.lon[c], h = Math.sin((la - la0) / 2) * Math.sin((la - la0) / 2) + Math.cos(la0) * Math.cos(la) * Math.sin((lo - lo0) / 2) * Math.sin((lo - lo0) / 2); return 2 * Rk * Math.asin(Math.min(1, Math.sqrt(h))); };
      var brg = function (c) { var dl = g.lon[c] - lo0; if (dl > Math.PI) dl -= 2 * Math.PI; if (dl < -Math.PI) dl += 2 * Math.PI; return dirName(dl * Math.cos(la0), -(g.lat[c] - la0)); };
      var lim = Math.max(250, g.dyKm * 6), me = String(ST.get(M, 'name') || '').toLowerCase();
      var near = (P.cities || []).filter(function (c) { return c.cell !== A.cell && String(c.name || '').toLowerCase() !== me; }).map(function (c) { return { c: c, d: dist(c.cell) }; }).filter(function (x) { return x.d <= lim; }).sort(function (a, b) { return a.d - b.d; }).slice(0, 7);
      near.forEach(function (x, j) { var p = x.c.pop || 0, rel = p > pop * 3 ? (j === 0 || p > pop * 20 ? REL_UP[0] : REL_UP[2]) : p * 3 < pop ? pickH(REL_DOWN, x.c.name + j) : pickH(REL_PEER, x.c.name + j);
        add({ name: x.c.name || L.name(), kind: size(p), km: Math.round(x.d), bearing: brg(x.c.cell), rel: rel, pop: p ? roundPop(p) : null, from: 'planet' }); });
      (P.ruins || []).map(function (r) { return { r: r, d: dist(r.cell) }; }).filter(function (x) { return x.d <= lim; }).sort(function (a, b) { return a.d - b.d; }).slice(0, 2).forEach(function (x) { add({ name: x.r.name, kind: x.r.kind || 'ruin', km: Math.round(x.d), bearing: brg(x.r.cell), rel: 'lies in ruins near', from: 'planet', ruin: true }); });
      map.region = { planet: true, radiusKm: 0 };
    } else map.region = { planet: false, radiusKm: 0 };
    // settlements the planet does not hold: the seat of power, a rival, a garrison, a holy place, old ruins
    if (cls.form === 'terrain' && kind !== 'camp') {
      var spread = function (lo, hi) { return Math.round(lo + R() * (hi - lo)); }, away = function (avoid) { var c = CN.filter(function (d) { return d !== avoid; }); return c[Math.floor(R() * c.length)]; };
      if (!nodes.some(function (n) { return n.rel === 'governs'; }) && cls.tier <= 3 && ST.get(M, 'profile') !== 'Distant Lights') add({ name: L.name() + (tl >= 3 ? ' City' : ''), kind: 'regional capital', km: spread(40, 160), bearing: away(coast), rel: 'governs', from: 'generated' });
      if (cls.tier >= 1 && cls.tier <= 3 && nodes.filter(function (n) { return n.rel === 'competes with'; }).length === 0) add({ name: L.name(), kind: 'market town', km: spread(18, 45), bearing: away(coast), rel: 'competes with', from: 'generated' });
      if (T.war || /Military|Strategic/.test((M.foundingRec || {}).n || '')) add({ name: L.name() + ' ' + (tl >= 3 ? 'Base' : 'Fort'), kind: 'military post', km: spread(6, 25), bearing: hills || away(coast), rel: 'protects', from: 'generated' });
      if (T.religion) add({ name: 'Shrine of ' + L.name(), kind: 'religious centre', km: spread(10, 40), bearing: hills || away(coast), rel: 'draws pilgrims from', from: 'generated' });
      if (!nodes.some(function (n) { return n.ruin; }) && (T.decline || T.ruins || (M.ent.facilities || []).some(function (f) { return f.key === 'ruinsite'; }))) add({ name: L.name(), kind: 'abandoned settlement', km: spread(8, 35), bearing: away(coast), rel: 'lies in ruins near', ruin: true, from: 'generated' });
      if (coast && !nodes.some(function (n) { return /port/.test(n.kind); }) && cls.tier >= 2) add({ name: L.name() + ' Haven', kind: 'port', km: spread(20, 60), bearing: coast === 'north' || coast === 'south' ? (R() < 0.5 ? 'east' : 'west') : (R() < 0.5 ? 'north' : 'south'), rel: 'trades with', route: 'by sea along the coast', from: 'generated' });
    }
    // the hinterland: villages placed by what they do (fishers on the coast, miners in the hills, farmers on the open land)
    (M.ent.hinterland || []).forEach(function (h, j) {
      var b = /fishing/.test(h.kind) && coast ? coast : /mining|herders/.test(h.kind) && hills ? hills : CN[(Math.floor(hash(h.name) * 8) + j * 3) % 8];
      if (/fishing/.test(h.kind) && coast) { var ci = CN.indexOf(coast); b = CN[(ci + (j % 2 ? 1 : 7)) % 8]; }
      add({ name: h.name, kind: h.kind, km: Math.round(3 + hash(h.name + 'k') * 18 + j * 1.5), bearing: b, rel: h.rel, hinter: true, from: 'hinterland', route: 'by track' });
    });
    // off-world and sponsor ties: an outpost depends on shipments, not on fields
    var patron = (ST.get(M, 'patron') || [])[0], rts = ST.get(M, 'tradeRoutes') || [];
    rts.filter(function (r) { return /Spike lane|In-system|Supply run/.test(r); }).slice(0, 3).forEach(function (r) { add({ name: ST.linkName ? ST.linkName(r.replace(/^(Spike lane to|In-system shipping to|Supply run from)\s*/, '')) : r, kind: /Spike/.test(r) ? 'world along a spike lane' : /In-system/.test(r) ? 'world in this system' : 'supply base', km: 0, bearing: 'north', rel: /Supply/.test(r) ? 'resupplies' : 'trades with', offworld: true, route: /Spike/.test(r) ? 'by spike drive' : /In-system/.test(r) ? 'by in-system shipping' : 'by supply run', from: 'trade routes' }); });
    if (patron && !nodes.some(function (n) { return n.offworld; }) && /Distant Lights/.test(ST.get(M, 'profile') || '')) add({ name: ST.linkName ? ST.linkName(patron) : String(patron), kind: 'sponsor', km: 0, bearing: 'north', rel: 'sponsors', offworld: true, route: 'by supply run', from: 'patron' });
    // wild country around
    if (forest) zones.push({ kind: 'forest', dir: forest, name: 'the ' + L.name() + ' woods' });
    if (hills) zones.push({ kind: /Mountains/.test(feats.join(' ')) ? 'mountains' : 'hills', dir: hills, name: 'the ' + L.name() + (/Mountains/.test(feats.join(' ')) ? ' Mountains' : ' Hills') });
    if (coast) zones.push({ kind: 'sea', dir: coast, name: 'the sea' });
    if (feats.some(function (x) { return /^Desert/.test(x); })) zones.push({ kind: 'desert', dir: 'all round', name: 'the ' + L.name() + ' waste' });
    if (feats.some(function (x) { return /^Marsh/.test(x); })) zones.push({ kind: 'marsh', dir: dirOf(/^Marsh/) || 'south', name: 'the ' + L.name() + ' fens' });
    if (river) zones.push({ kind: 'river', from: river.from, to: river.to, name: river.kind || 'the river' });
    var onWorld = nodes.filter(function (n) { return !n.offworld; });
    map.region.nodes = nodes; map.region.zones = zones; map.region.radiusKm = Math.max(30, onWorld.reduce(function (a, n) { return Math.max(a, n.km); }, 0) * 1.15);
    // the regional network, written as the note would: name (kind, distance and direction; relation)
    if (nodes.length) put(M, 'neighbours', nodes.filter(function (n) { return !n.hinter; }).map(function (n) { return n.name + ' (' + n.kind + (n.offworld ? ', off-world' : ', ' + n.km + ' km ' + n.bearing) + '; ' + n.rel + ')'; }), map.region.planet ? 'Planet simulation and application rule' : 'Application rule (regional network)', (map.region.planet ? 'Cities and ruins within reach on the simulated planet, ' : '') + 'with the seat of power, rivals, garrisons, holy places and ruins the settlement’s themes call for. Relations follow relative size and purpose.', 'derived');
  }

  /* ======================================================================================================= the hook */
  MP.works = function (M, map) {
    neighbourhoods(M, map);
    utilities(M, map);
    enrichPlaces(M, map);
    region(M, map);
  };
  MP.SYS = SYS;
})();
