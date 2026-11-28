/* Settlement life: what happens on the ground plan that map.js lays out.

     anchor     when the planet has been simulated, the settlement stands on a real cell of it: the coast, river, relief,
                biome, wind, ore and hazards of that cell become the map's terrain features (copyable as mapFeatures),
                and its climate and altitude are the planet's
     flows      people walk (or drive) from every home to the places of work, trade and worship by the cheapest way
                over the street network, and trade comes in from the roads out; the busiest streets become the arterials
     streets    every street gets a name from what it leads to, what lies on it, its ground, or the local language
     borders    where districts held by different powers meet, the border is tense or contested and the roads across it
                have checkpoints
     places     named taverns, shops, shrines, squares and houses, sited by footfall and district, with the people of the
                settlement given addresses
     blocks     each block of the map divided into lots, every lot a building with a use, a height and a material
     chronicle  the town grows decade by decade with its population; fires, floods, earthquakes and raids from the history
                burn or wreck real blocks that are rebuilt (or not) after, walls are built and later pulled down for a
                boulevard, blocks empty as the town declines, and every block's standing rises or falls with age

   Everything here reads the map and the model and writes only to them; the vault is never touched. */
'use strict';
(function () {
  var ST = WM.Settlement, SP = ST.SPACE, MP = SP.MAP, has = ST.has, put = ST.put;
  // the town's grid and its tools are the shared ones (WM.Grid.local, core.js), as map.js sets them on MP.G
  var G = MP.G, W = G.W, H = G.H, N = G.N, X = G.X, Y = G.Y, inb = G.inb, NB8 = G.OFF;
  var CN = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
  var dirName = function (dx, dy) { var a = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360; return CN[Math.round(a / 45) % 8]; };
  var opp = function (n) { return CN[(CN.indexOf(n) + 4) % 8]; };
  var cap = function (s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); };
  var hash = function (i, k) { var x = Math.sin(i * 12.9898 + (k || 0) * 78.233) * 43758.5453; return x - Math.floor(x); };
  var bfs = function (seeds, pass, maxD) { return G.bfs(seeds, pass, maxD); };
  var quant = function (arr, q) { if (!arr.length) return 0; var a = arr.slice().sort(function (x, y) { return x - y; }); return a[Math.min(a.length - 1, Math.floor(q * a.length))]; };

  /* ======================================================================================================== anchor */
  var FOREST = [6, 7, 8, 14, 15], DESERT = [11, 12, 20], WET = [17, 18];
  var HZ_NAME = { quake: 'Earthquakes', volcano: 'Volcanic eruptions', flood: 'River floods', cyclone: 'Cyclones', drought: 'Drought', wildfire: 'Wildfire', landslide: 'Landslides', tsunami: 'Tsunami' };
  // to a metre or so (five decimals of a degree), so a place copied out into a note is found again exactly
  MP.fmtLL = function (lat, lon) { return Math.abs(lat).toFixed(5) + '°' + (lat >= 0 ? 'N' : 'S') + ' ' + Math.abs(lon).toFixed(5) + '°' + (lon >= 0 ? 'E' : 'W'); };
  // the water a settlement is founded on, where its cell has it: the sea for a port or a coastal site, a river for a river
  // site or crossing (from what the note or the user fixed: its site type, map features and founding reason)
  function waterWanted(M, A) {
    var fx = function (k) { return ST.fixed(M, k) ? ST.get(M, k) : null; }, st = String(fx('siteType') || ''), fe = (fx('mapFeatures') || []).join('; '), fr = String(fx('foundingReason') || '');
    var feats = (A && A.feats || []).join('; ');
    return { sea: /Coast|Island/.test(feats) && (/Coastal|Island|Ocean/.test(st) || /Coast|Island/.test(fe) || /Port/i.test(fr)), river: /River|Stream/.test(feats) && (/River/.test(st) || /(^|; )(River|Stream)/.test(fe) || /crossroads|crossing|ford|bridge/i.test(fr)) };
  }
  MP.parseLL = function (s) {
    var m = /(-?\d+(?:\.\d+)?)\s*°?\s*([NS])?\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*°?\s*([EW])?/i.exec(String(s || '')); if (!m) return null;
    var la = +m[1] * (/s/i.test(m[2] || '') ? -1 : 1), lo = +m[3] * (/w/i.test(m[4] || '') ? -1 : 1);
    return Math.abs(la) <= 90 && Math.abs(lo) <= 180 ? [la, lo] : null;
  };
  function slopeOf(P, c) { return WM.Geology && WM.Geology.slopeAt ? WM.Geology.slopeAt(P, c) : 0; }
  // the best cell on the planet for this settlement's founding reason, when neither the note nor the planet's cities say
  function chooseCell(M, P, wt, R) {
    var g = P.grid, datum = P.datum || 0, tier = ST.cls(M).tier, best = -1, bs = -1e9, i, k;
    var cityD = new Int16Array(g.N).fill(99), q = [];
    (P.cities || []).forEach(function (c) { cityD[c.cell] = 0; q.push(c.cell); });
    for (var h = 0; h < q.length; h++) { var c0 = q[h]; if (cityD[c0] >= 6) continue; for (k = 0; k < 8; k++) { var j0 = g.nbr[c0 * 8 + k]; if (j0 >= 0 && cityD[j0] > cityD[c0] + 1) { cityD[j0] = cityD[c0] + 1; q.push(j0); } } }
    var dep = new Uint8Array(g.N); (P.deposits || []).forEach(function (d) { dep[d.cell] = 1; for (var kk = 0; kk < 8; kk++) { var j1 = g.nbr[d.cell * 8 + kk]; if (j1 >= 0) dep[j1] = 1; } });
    var w = function (key) { return (wt && wt[key]) || 0; };
    // the note's terrain directives ("River from north to south", "Hills west") are where it wants to stand: ground
    // that has them is preferred (the ground itself is always the planet's)
    var hints = (ST.get(M, 'mapFeatures') || []).map(function (x) { return MP.parseFeature(x); }).filter(Boolean).map(function (f) { return f.kind; });
    var bio = function (i, L) { return P.biome && L.indexOf(P.biome[i]) >= 0; }, FOREST = [6, 7, 8, 14, 15, 27, 28, 29], SAND = [11, 12, 20], MARSH = [17, 18];
    var hintScore = function (i, sea, riv, nearRiv, lakeN) {
      var sl = slopeOf(P, i), o = 0;
      hints.forEach(function (h) {
        o += h === 'river' ? (riv || nearRiv ? 1.2 : 0) : h === 'coast' || h === 'island' ? (sea ? 1.2 : 0) : h === 'lake' ? (lakeN ? 1.2 : 0)
          : h === 'mountains' || h === 'ridge' || h === 'cliff' ? WM.smooth(25, 90, sl) : h === 'hills' || h === 'valley' ? WM.smooth(8, 30, sl) * (1 - WM.smooth(80, 140, sl))
          : h === 'plateau' ? WM.smooth(800, 1600, P.elev[i] - datum) * (1 - WM.smooth(20, 60, sl)) : h === 'forest' ? (bio(i, FOREST) ? 1 : 0) : h === 'marsh' ? (bio(i, MARSH) ? 1 : 0)
          : h === 'desert' ? (bio(i, SAND) ? 1 : 0) : h === 'ice' ? (P.biome && P.biome[i] === 4 ? 1 : 0) : h === 'ore' ? dep[i] : 0;
      });
      return o;
    };
    for (i = 0; i < g.N; i++) {
      if (P.elev[i] <= datum || (P.lake && P.lake[i])) continue;
      var t = P.tempAnn ? P.tempAnn[i] : 12; if (t < -18 || t > 42) continue;
      var sea = 0, riv = P.river ? P.river[i] : 0, nearRiv = 0, mean = 0, n = 0;
      var lakeN = 0;
      for (k = 0; k < 8; k++) { var j = g.nbr[i * 8 + k]; if (j < 0) continue; if (P.elev[j] <= datum && !(P.lake && P.lake[j])) sea++; if (P.lake && P.lake[j]) lakeN++; if (P.river && P.river[j] >= 2) nearRiv = 1; mean += P.elev[j]; n++; }
      mean = n ? mean / n : P.elev[i];
      var s = w('water') * (riv ? 0.7 + 0.08 * Math.min(riv, 4) : nearRiv ? 0.4 : 0.1) + w('coast') * (sea ? 1 : 0) + w('build') * (1 - WM.smooth(5, 60, slopeOf(P, i)))
        + w('food') * (P.fertility ? P.fertility[i] : 0.4) * 0.6 + w('defence') * WM.clamp((P.elev[i] - mean) / 400, -1, 1) + w('resource') * dep[i] + w('route') * (riv && sea ? 1 : riv ? 0.4 : 0.2)
        + w('hazard') * (P.hazard ? P.hazard[i] : 0) * 1.5 - (P.ice && P.ice[i] ? 2 : 0) - Math.abs(t - 15) * 0.02;
      if (hints.length) s += hintScore(i, sea, riv, nearRiv, lakeN);
      if (cityD[i] === 0) s -= 0.6; else if (tier <= 2 && cityD[i] <= 4) s += 0.35; else if (tier >= 3 && cityD[i] <= 2) s -= 0.3;
      s += R() * 0.35;
      if (s > bs) { bs = s; best = i; }
    }
    return best;
  }
  // the local terrain features of a planet cell, written as the directives a note would use
  function featuresAt(P, c, bioOK) {
    var g = P.grid, datum = P.datum || 0, out = [], k, j, e0 = P.elev[c] - datum;
    var ocean = [0, 0], nOcean = 0, lakeV = [0, 0], nLake = 0, forV = [0, 0], nFor = 0, hi = -1e9, hiD = null, lo = 1e9, loD = null, allLow = true, higher = [];
    for (k = 0; k < 8; k++) {
      j = g.nbr[c * 8 + k]; if (j < 0) continue; var o = g.OFF[k], isLake = P.lake && P.lake[j], sea = P.elev[j] <= datum && !isLake, d = P.elev[j] - P.elev[c];
      if (sea) { ocean[0] += o[0]; ocean[1] += o[1]; nOcean++; continue; }
      if (isLake) { lakeV[0] += o[0]; lakeV[1] += o[1]; nLake++; }
      if (P.biome && FOREST.indexOf(P.biome[j]) >= 0) { forV[0] += o[0]; forV[1] += o[1]; nFor++; }
      if (d > hi) { hi = d; hiD = dirName(o[0], o[1]); } if (d < lo) { lo = d; loD = dirName(o[0], o[1]); } if (d > -150) allLow = false; if (d > 300) higher.push(k);
    }
    var coastD = nOcean ? dirName(ocean[0] || 0.01, ocean[1]) : null;
    if (nOcean >= 6) out.push(e0 > 150 ? 'Island' : 'Small island'); else if (nOcean) out.push((nOcean >= 4 ? 'Wide ' : '') + 'Coast ' + coastD);
    // the river through the cell: downstream to its receiver, upstream from the biggest tributary
    var order = P.river ? P.river[c] : 0, rv = null;
    if (order > 0 && !(P.lake && P.lake[c])) {
      var rec = P.rec ? P.rec[c] : -1, toD = rec >= 0 && rec !== c ? (function () { var s = g.step(c, rec); return dirName(s[0], s[1]); })() : coastD || (loD || 'south'), fromD = null, bestQ = -1, trib = null, tq = -1;
      for (k = 0; k < 8; k++) { j = g.nbr[c * 8 + k]; if (j < 0 || !P.rec || P.rec[j] !== c || !(P.river[j] > 0)) continue; var qv = P.discharge ? P.discharge[j] : P.river[j]; var dn = dirName(g.OFF[k][0], g.OFF[k][1]); if (qv > bestQ) { if (fromD) { trib = fromD; tq = bestQ; } bestQ = qv; fromD = dn; } else if (qv > tq) { trib = dn; tq = qv; } }
      if (!fromD || fromD === toD) fromD = opp(toD);
      var word = order >= 5 ? 'Wide river' : order >= 3 ? 'River' : order === 2 ? 'Small river' : 'Stream';
      out.push(word + ' from ' + fromD + ' to ' + toD); rv = { order: order, from: fromD, to: toD };
      if (trib && trib !== fromD && trib !== toD) out.push('Stream from ' + trib + ' to ' + toD);
      if (higher.length >= 2 && higher.some(function (a) { return higher.some(function (b) { return g.OFF[a][0] === -g.OFF[b][0] && g.OFF[a][1] === -g.OFF[b][1]; }); })) out.push('Valley from ' + fromD + ' to ' + toD);
    }
    if (nLake) out.push('Lake ' + dirName(lakeV[0] || 0.01, lakeV[1]));
    // relief: the ground rises toward the highest neighbour; a lone summit or a high flat top
    var sl = slopeOf(P, c);
    if (hi > 1100 || (e0 > 2600 && sl > 22)) out.push('Mountains ' + hiD); else if (hi > 320 || sl > 11) out.push((hi > 650 ? '' : 'Low ') + 'hills ' + hiD);
    else if (allLow && e0 > 350) out.push(sl < 5 ? 'Plateau centre' : 'Hills centre');
    if (nOcean && e0 > 220 && sl > 14) out.push('Cliff ' + coastD);
    var b = P.biome ? P.biome[c] : -1;
    if (FOREST.indexOf(b) >= 0 && bioOK) out.push(nFor >= 6 ? 'Forest' : 'Forest ' + (nFor ? dirName(forV[0] || 0.01, forV[1]) : hiD || 'north'));
    else if (nFor >= 3 && bioOK) out.push('Forest ' + dirName(forV[0] || 0.01, forV[1]));
    if (DESERT.indexOf(b) >= 0) out.push('Desert'); if (b === 4) out.push('Ice'); if (WET.indexOf(b) >= 0) out.push('Marsh ' + (coastD || loD || 'south'));
    // the prevailing wind: the mean of the twelve months
    var u = 0, v = 0; if (P.windU && P.windU.length) { for (var m = 0; m < P.windU.length; m++) { u += P.windU[m][c]; v += P.windV[m][c]; } u /= P.windU.length; v /= P.windU.length; }
    var windFrom = Math.hypot(u, v) > 0.15 ? dirName(-u, v) : null; // u east, v north; the map's y runs south
    if (windFrom) out.push('Wind from ' + windFrom);
    // the nearest ore body within reach
    var dep = null, dd = 1e9; (P.deposits || []).forEach(function (d) { var s = g.step(c, d.cell), dist = Math.hypot(s[0], s[1]); if (dist <= 1.6 && dist < dd) { dd = dist; dep = { type: d.type, dir: dist < 0.5 ? 'centre' : dirName(s[0], s[1]), size: d.size }; } });
    if (dep) { var rn = WM.RESOURCES && WM.RESOURCES[dep.type] ? WM.RESOURCES[dep.type].n.split(' ')[0] : cap(dep.type); out.push(rn + ' ore body ' + (dep.dir === 'centre' ? hiD || 'north' : dep.dir)); dep.name = rn; }
    var hz = {}; if (P.hazards) Object.keys(HZ_NAME).forEach(function (kk) { if (P.hazards[kk]) hz[kk] = +P.hazards[kk][c].toFixed(2); });
    return { feats: out, river: rv, deposit: dep, coast: coastD, hz: hz, wind: windFrom, alt: Math.round(e0), temp: P.tempAnn ? +P.tempAnn[c].toFixed(1) : null, rain: P.precipAnn ? Math.round(P.precipAnn[c]) : null,
      biome: P.biome && WM.BIOMES && WM.BIOMES[b] ? WM.BIOMES[b].n : null, slope: Math.round(sl) };
  }
  // called by the site stage; returns null when there is no simulated planet to stand on
  SP.anchor = function (M, C, wt) {
    var P = C && C.planet, cls = ST.cls(M); M.ent.anchorNote = null;
    var locSet = ST.get(M, 'mapLocation'), fixed = ST.fixed(M, 'mapLocation');
    if (cls.form !== 'terrain') return null;
    if (!P || !P.grid || !P.elev) { if (fixed) M.ent.anchorNote = 'mapLocation is set, but ' + (C && C.w ? C.w.name : 'the planet') + ' has not been simulated in this session, so the local terrain is synthetic. Simulate the planet (Surface tab) to stand the settlement on it.'; return null; }
    var g = P.grid, datum = P.datum || 0, R = WM.RNG(M.seed + '|anchor'), cell = -1, how = '', city = null, name = String(ST.get(M, 'name') || '').toLowerCase();
    var land = function (i) { return P.elev[i] > datum && !(P.lake && P.lake[i]); };
    var ll0 = null;
    if (fixed) { var ll = MP.parseLL(locSet); if (ll) { ll0 = [ll[0] * Math.PI / 180, ll[1] * Math.PI / 180]; cell = g.cellAt(ll0[0], ll0[1]); how = 'the note’s mapLocation'; } else M.ent.anchorNote = 'mapLocation "' + locSet + '" is not a latitude and longitude such as 12.5°N 40.2°W; a site was chosen'; }
    if (cell < 0 && C.city) { city = C.city; cell = city.cell; how = 'the planet’s town of ' + city.name; }
    if (cell < 0) { city = (P.cities || []).filter(function (c) { return String(c.name || '').toLowerCase() === name; })[0]; if (city) { cell = city.cell; how = 'the simulated city of the same name'; } }
    if (cell < 0) { cell = chooseCell(M, P, wt, R); how = 'the best ground on the simulated planet for its founding reason'; }
    if (cell < 0) return null;
    if (!land(cell)) { var bd = 1e9, bc = cell; for (var i = 0; i < g.N; i++) if (land(i)) { var s = g.step(cell, i), d = Math.hypot(s[0], s[1]); if (d < bd) { bd = d; bc = i; } } cell = bc; ll0 = null; how += ' (moved to the nearest land)'; }
    var bioOK = !!(C.breathable && /miscible|hybrid|engineered|immiscible/.test(C.bio || ''));
    var A = featuresAt(P, cell, bioOK);
    A.cell = cell; A.lat = +(g.lat[cell] * 180 / Math.PI).toFixed(2); A.lon = +(g.lon[cell] * 180 / Math.PI).toFixed(2); A.how = how; A.city = city ? city.name : null; A.cellKm = Math.round(g.dyKm);
    // the exact point the settlement's frame is centred on: the note's own latitude and longitude, or else the town's
    // site on the surface (the dry ground nearest its cell's centre, where the planet's roads meet: WM.Field.prep)
    A.cityIndex = city ? (P.cities || []).indexOf(city) : -1;
    // a settlement that is not one of the planet's towns finds room for its own size (its population's built area) near the cell
    if (!ll0 && WM.Field) { var det = WM.Field.prep(P), rT = WM.Field.townRadiusKm(ST.get(M, 'population') || 0, P.sim ? P.sim.tech : 3);
      var reach = Math.max(0.75 * Math.PI * g.R / g.H, 2 * rT);
      ll0 = A.cityIndex >= 0 && det.sites ? det.sites[A.cityIndex] : WM.Field.dryPoint(P, g.lat[cell], g.lon[cell], reach, rT, waterWanted(M, A));
      // a low coastal cell can be under the sea once its coast is drawn in detail: the nearest land cells that are dry
      if (ll0.dry === false && A.cityIndex < 0 && !fixed) {
        var cand = []; for (var j = 0; j < g.N; j++) if (j !== cell && land(j)) { var sj = g.step(cell, j); cand.push([Math.hypot(sj[0], sj[1]) - Math.min(P.elev[j], 300) * 0.002, j]); }
        cand.sort(function (a, b) { return a[0] - b[0]; });
        for (var t = 0; t < Math.min(12, cand.length); t++) { var q = WM.Field.dryPoint(P, g.lat[cand[t][1]], g.lon[cand[t][1]], reach, rT, waterWanted(M, featuresAt(P, cand[t][1], bioOK))); if (q.dry !== false) { ll0 = q; cell = cand[t][1]; how += ' (moved to dry ground nearby)'; A = featuresAt(P, cell, bioOK); A.cell = cell; A.lat = +(g.lat[cell] * 180 / Math.PI).toFixed(2); A.lon = +(g.lon[cell] * 180 / Math.PI).toFixed(2); A.how = how; A.city = null; A.cellKm = Math.round(g.dyKm); A.cityIndex = -1; break; } }
      }
    }
    // the frame stands on the point as it is written out (mapLocation), so a note made from the copy-out rebuilds it exactly
    if (ll0) { A.lat = +(ll0[0] * 180 / Math.PI).toFixed(5); A.lon = +(WM.wrapLon(ll0[1]) * 180 / Math.PI).toFixed(5); ll0 = [A.lat * Math.PI / 180, A.lon * Math.PI / 180]; }
    A.lat0 = ll0 ? ll0[0] : g.lat[cell]; A.lon0 = ll0 ? ll0[1] : g.lon[cell];
    A.where = MP.fmtLL(A.lat, A.lon); A.routes = routesAt(P, cell);
    return A;
  };
  // the planet's routes through a cell: which way each leaves (on the town map's compass), what it is and where it goes.
  // The town's main roads follow them out, so the roads on the town map are the planet's roads.
  function routesAt(P, c) {
    var g = P.grid, roads = P.roads || [], cityAt = {}, out = {};
    (P.cities || []).forEach(function (t) { cityAt[t.cell] = t; });
    var destOf = function (path, k, step) { for (var q = k + step; q >= 0 && q < path.length; q += step) { var t = cityAt[path[q]]; if (t && t.cell !== c) return t; } var e = path[step > 0 ? path.length - 1 : 0], b = null, bd = 3; (P.cities || []).forEach(function (t) { if (t.cell === c) return; var s = g.step(e, t.cell), d = Math.hypot(s[0], s[1]); if (d < bd) { bd = d; b = t; } }); return b; };
    roads.forEach(function (r, ri) {
      var path = r.path || []; for (var k = 0; k < path.length; k++) {
        if (path[k] !== c) continue;
        [-1, 1].forEach(function (step) {
          var n = path[k + step]; if (n === undefined || n === c) return;
          var s = g.step(c, n), dir = dirName(s[0], s[1]), kind = r.sea ? 'sea' : r.river ? 'river' : 'land', to = destOf(path, k, step);
          var key = kind + ':' + dir, o = out[key]; if (o && o.traffic >= (r.traffic || 0)) return;
          out[key] = { dir: dir, kind: kind, cls: r.cls || 1, traffic: r.traffic || 0, to: to ? to.name : null, toPop: to ? to.pop : 0, index: ri, step: step };
        });
      }
    });
    // one way to each town (its busiest), and no more than two country roads that lead to no town
    var L = Object.keys(out).map(function (k) { return out[k]; }).sort(function (a, b) { return b.traffic - a.traffic || (a.dir < b.dir ? -1 : 1); }), seen = {}, free = 0;
    return L.filter(function (r) { if (r.kind !== 'land') return true; if (r.to) { if (seen[r.to]) return false; seen[r.to] = 1; return true; } return ++free <= 2; });
  }
  SP.routesAt = routesAt;
  SP.HZ_NAME = HZ_NAME;

  /* ======================================================================================================== helpers */
  // every road gets the list of cells it runs over (special forms and grid streets are drawn from points only)
  function cellsOf(r) {
    if (r.cells && r.cells.length) return r.cells;
    var out = [], seen = {};
    for (var k = 1; k < r.pts.length; k++) { var a = r.pts[k - 1], b = r.pts[k], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2));
      for (var t = 0; t <= n; t++) { var x = Math.floor(a[0] + (b[0] - a[0]) * t / n), y = Math.floor(a[1] + (b[1] - a[1]) * t / n); if (!inb(x, y)) continue; var c = y * W + x; if (!seen[c]) { seen[c] = 1; out.push(c); } } }
    if (r.pts.length === 1) { var c1 = Math.floor(r.pts[0][1]) * W + Math.floor(r.pts[0][0]); if (inb(Math.floor(r.pts[0][0]), Math.floor(r.pts[0][1]))) out.push(c1); }
    return out;
  }
  var RANKC = { main: 4, arterial: 3, street: 2, grid: 2, track: 1 };
  function climate(M, C) {
    var a = M.ent.site && M.ent.site.anchor, t = a && a.temp !== null && a.temp !== undefined ? a.temp : { frozen: -22, cold: 1, varcold: 3, temperate: 12, warm: 23, varwarm: 21, burning: 48 }[(C || {}).temp] , rain = a && a.rain ? a.rain : null;
    if (t === undefined) t = 12;
    if (rain === null) { var site = (M.ent.site || {}).type || ''; rain = /Desert/.test(site) ? 180 : /Marsh|Forest|River/.test(site) ? 1100 : /Ice/.test(site) ? 300 : 750; if ((C || {}).temp === 'burning') rain = 60; }
    return { t: t, rain: rain };
  }

  /* ======================================================================================================== materials */
  // what a block is built of and how it is roofed: technology when it was built, climate, and what the land offers
  MP.style = function (M, map, i) {
    var tl = Math.floor(ST.get(M, 'effectiveTL') || 0), cur = ST.get(M, 'currentYear') || 0, yr = Math.max(map.built[i] || cur, map.rebuilt ? map.rebuilt[i] || 0 : 0), age = cur - yr;
    if (map.form === 'ring') return { material: 'Modular habitat units', roof: 'Under the ring’s hull', key: 'module' };
    if (map.form === 'tunnel') return { material: 'Rock-cut chambers and sealed fronts', roof: 'Living rock', key: 'rock' };
    if (map.form === 'platform') return { material: 'Composite deck units on floats', roof: 'Flat, with wind screens', key: 'deck' };
    if (map.form === 'tower') return { material: 'Prefabricated level units', roof: 'The level above', key: 'module' };
    if (map.sealed) return { material: tl >= 4 ? 'Printed regolith under pressure domes' : 'Pressurised modules under domes', roof: 'Sealed', key: 'module' };
    var cl = map.clim || { t: 12, rain: 750 }, then = age > 250 && tl >= 2 ? tl - 1 : age > 120 && tl >= 4 ? 3 : tl;
    var wood = map.woodNear ? map.woodNear[i] : 0, stone = map.relief > 140 || (map.rockNear && map.rockNear[i]), arid = cl.rain < 320, wet = map.hazard[i] === 1 || map.water[i] === 3;
    var fireRebuilt = map.scar && map.scar[i] && map.events[map.scar[i] - 1] && /Fire|Raid|War/.test(map.events[map.scar[i] - 1].kind) && map.rebuilt[i];
    var m, key;
    if (then <= 1) {
      if (fireRebuilt) { m = stone ? 'Stone, rebuilt after the fire' : 'Brick and stone, rebuilt after the fire'; key = 'stone'; }
      else if (cl.t < -5) { m = 'Turf and stone, half sunk into the ground'; key = 'turf'; }
      else if (arid) { m = 'Mudbrick (adobe)'; key = 'adobe'; }
      else if (wet && wood) { m = 'Timber on stilts'; key = 'timber'; }
      else if (stone && !wood) { m = 'Dry stone and slate'; key = 'stone'; }
      else if (wood) { m = cl.t < 4 ? 'Log and turf' : 'Timber and thatch'; key = 'timber'; }
      else { m = 'Wattle, daub and stone footings'; key = 'timber'; }
    } else if (then <= 2) {
      if (arid) { m = 'Adobe and stone'; key = 'adobe'; } else if (stone) { m = 'Stone'; key = 'stone'; } else if (wet) { m = 'Brick on timber piles'; key = 'brick'; } else { m = wood && !fireRebuilt ? 'Brick and timber' : 'Brick'; key = 'brick'; }
    } else if (then <= 3) { m = age > 60 ? 'Brick and early concrete' : 'Concrete, steel and glass'; key = 'concrete'; }
    else { m = arid ? 'Printed earth composites' : 'Printed composites and prefab panels'; key = 'composite'; }
    var roof = cl.t < 3 || (cl.t < 9 && cl.rain > 900) ? 'Steep pitched roofs for the snow' : arid ? 'Flat roofs around shaded courtyards' : cl.t > 21 && cl.rain > 1100 ? 'Deep eaves, verandas and raised floors' : then >= 3 ? 'Flat roofs' : cl.rain > 900 ? 'Pitched slate roofs' : 'Pitched tile roofs';
    if (then <= 1 && key === 'timber' && !arid && cl.t >= 3) roof = cl.rain > 700 ? 'Steep thatched roofs' : 'Shingled roofs';
    return { material: m, roof: roof, key: key, era: yr };
  };
  function architecture(M, map) {
    var tally = {}, roofs = {}, n = 0;
    for (var i = 0; i < N; i++) { if (map.foot[i] < 0 || map.water[i]) continue; var s = MP.style(M, map, i); tally[s.material] = (tally[s.material] || 0) + 1; roofs[s.roof] = (roofs[s.roof] || 0) + 1; n++; }
    var top = Object.keys(tally).sort(function (a, b) { return tally[b] - tally[a]; }), rf = Object.keys(roofs).sort(function (a, b) { return roofs[b] - roofs[a]; })[0];
    if (!n) return '';
    var txt = top[0] + (rf ? ', ' + rf.toLowerCase() : '');
    if (top[1] && tally[top[1]] > n * 0.12) txt += '; ' + top[1].toLowerCase() + ' in ' + Math.round(100 * tally[top[1]] / n) + '% of blocks';
    return txt;
  }

  /* ======================================================================================================== flows */
  var HUBW = { 'Trade and market': 4, Administration: 1.6, Industrial: 2.6, Warehousing: 1.6, Transport: 3, Religious: 1.1, Education: 1.2, Medical: 1, Hospitality: 1, 'Workshops and repair': 1.3, 'Food production and storage': 1.1, Recreation: 1, 'Security and defence': 0.6, Research: 0.8 };
  function costFn(map) {
    var built = function (j) { return map.foot[j] >= 0; };
    return function (i, j, dg) {
      if (map.water[j] && !map.road[j]) return Infinity;
      var d = dg ? 1.414 : 1, rd = map.road[j], c = rd >= 3 ? 0.32 : rd === 2 ? 0.42 : rd === 1 ? 0.6 : built(j) ? 1.5 : 3.2;
      if (map.form === 'terrain') { var gr = Math.abs(map.elev[j] - map.elev[i]) / (map.cellM * d); c *= 1 + (gr / 0.08) * (gr / 0.08); if (gr > 0.6 && !rd) return Infinity; }
      else if (map.foot[j] < 0 && !rd) return Infinity;
      return c * d;
    };
  }
  // a walking tree from one cell over the town (the shared search); a diagonal step may not cut the corner of open water
  function dijkstra(src, cost) {
    var R = G.search({ src: src, f32: true, order: true, heap: 2048, cost: function (i, j, dg) { return dg && map_water_blocked(i, j) ? Infinity : cost(i, j, dg); } });
    return { dist: R.dist, prev: R.prev, order: R.order };
  }
  var map_water_blocked = function () { return false; };
  function flows(M, map, R) {
    var cost = costFn(map), facs = M.ent.facilities || [], hubs = [], pop = ST.get(M, 'population') || 0, i;
    map_water_blocked = function (i2, j2) { var a = i2 - i2 % W + j2 % W, b = j2 - j2 % W + i2 % W; return (map.water[a] && !map.road[a]) || (map.water[b] && !map.road[b]); };
    var addHub = function (c, w, label, kind) {
      if (c === undefined || c === null || c < 0 || (map.water[c] && !map.road[c])) return;
      var near = hubs.filter(function (h) { return Math.hypot(X(h.c) - X(c), Y(h.c) - Y(c)) < 3 && h.kind === kind; })[0];
      if (near) { near.w += w; if (label && near.label.indexOf(label) < 0) near.label += ', ' + label; } else hubs.push({ c: c, w: w, label: label || '', kind: kind || 'work' });
    };
    addHub(map.center, 2.5, 'the centre', 'work');
    facs.forEach(function (f) { if (f.cell === undefined || f.landmark) return; var w = HUBW[f.cat]; if (w) addHub(f.cell, w, f.local ? f.local.replace(/^the /, '') : f.name, 'work'); });
    hubs.sort(function (a, b) { return b.w - a.w; }); hubs = hubs.slice(0, 13);
    // the roads out bring the trade in
    var ec = M.ent.econ || {}, tons = (ec.imports || []).concat(ec.exports || []).reduce(function (a, x) { return a + (x.tons || 0); }, 0), tl = ST.get(M, 'effectiveTL') || 0;
    var loads = tons / 30 / ([0.4, 0.8, 3, 12, 20, 25][WM.clamp(Math.floor(tl), 0, 5)]), exitsL = map.roads.filter(function (r) { return r.exit && r.cells && r.cells.length; });
    exitsL.forEach(function (r) { addHub(r.cells[r.cells.length - 1], 0, r.name, 'exit'); });
    var work = hubs.filter(function (h) { return h.kind === 'work'; }), exits = hubs.filter(function (h) { return h.kind === 'exit'; });
    var trees = work.map(function (h) { return dijkstra(h.c, cost); });
    var D0 = Math.max(6, Math.sqrt(map.footN || 100) * 0.55) * 0.6;
    // every home sends its people to the places of work in proportion to their pull and nearness (a gravity model)
    var flow = new Float32Array(N), totW = 0, cellTrips = new Float32Array(N), share = work.map(function () { return new Float32Array(N); });
    for (i = 0; i < N; i++) { if (!(map.dens[i] > 0)) continue; cellTrips[i] = map.dens[i] * 2; }
    for (i = 0; i < N; i++) { if (!cellTrips[i]) continue; var s = 0, wts = work.map(function (h, k) { var t = trees[k].dist[i]; var v = t < Infinity ? h.w * Math.exp(-t / D0) : 0; s += v; return v; });
      if (s > 0) wts.forEach(function (v, k) { share[k][i] = cellTrips[i] * v / s; }); totW += cellTrips[i]; }
    // trade: each road out carries its share of the loads to the market, the warehouses and the port
    var tradeTo = work.filter(function (h) { return /market|warehouse|port|dock|depot|pad|landing|centre/i.test(h.label); }); if (!tradeTo.length) tradeTo = work.slice(0, 1);
    exits.forEach(function (h) { var per = loads * 6 / Math.max(1, exits.length); tradeTo.forEach(function (t) { var k = work.indexOf(t); share[k][h.c] += per / tradeTo.length; }); h.trade = per; });
    work.forEach(function (h, k) {
      var T = trees[k], acc = share[k];
      for (var q = T.order.length - 1; q > 0; q--) { var c = T.order[q], p = T.prev[c]; if (p < 0 || !acc[c]) continue; flow[c] += acc[c]; acc[p] += acc[c]; }
      flow[h.c] += acc[h.c];
    });
    map.flow = flow; map.hubs = hubs.map(function (h) { return { cell: h.c, label: h.label, kind: h.kind, w: +h.w.toFixed(2) }; });
    // roads: their traffic, then the busiest streets become arterials and busy tracks become streets
    // a road's traffic is what it carries through the town (a road out runs on through open country to the map's edge)
    var med = function (r) { var on = r.cells.filter(function (c) { return !map.water[c] || map.road[c]; }), inT = on.filter(function (c) { return map.foot[c] >= 0; }); return quant((inT.length >= 3 ? inT : on).map(function (c) { return flow[c]; }), 0.5); };
    map.roads.forEach(function (r) { r.flow = Math.round(med(r)); });
    var streets = map.roads.filter(function (r) { return r.cls === 'street' || r.cls === 'grid'; }), artF = quant(map.roads.filter(function (r) { return r.cls === 'arterial'; }).map(function (r) { return r.flow; }), 0.5);
    var cut = Math.max(quant(streets.map(function (r) { return r.flow; }), 0.86), artF * 0.45, 1);
    streets.forEach(function (r) { if (r.flow >= cut && r.cells.length >= 4) { r.cls = 'arterial'; r.promoted = true; r.cells.forEach(function (c) { if (map.road[c] < 2) map.road[c] = 2; }); } });
    var stMed = quant(streets.map(function (r) { return r.flow; }), 0.5);
    map.roads.forEach(function (r) { if (r.cls === 'track' && r.flow > Math.max(stMed, 1) && r.cells.some(function (c) { return map.foot[c] >= 0; })) { r.cls = 'street'; r.promoted = true; } });
    var bi = -1, bv = -1; for (i = 0; i < N; i++) if (map.foot[i] >= 0 && !map.water[i] && flow[i] > bv) { bv = flow[i]; bi = i; }
    map.busiest = bi; map.flowMax = bv; map.tripsPerDay = Math.round(totW + loads * 6);
    map.exitTrade = exits.map(function (h) { return { name: h.label, loads: Math.round(h.trade / 6) }; });
  }

  /* ======================================================================================================== street names */
  var SUF = {
    main: ['Road', 'Way', 'High Road'], arterial: ['Street', 'Road', 'Gate', 'Avenue'], street: ['Lane', 'Row', 'Street', 'Alley', 'Walk', 'Close', 'Court', 'Yard', 'Passage', 'Wynd'], track: ['Track', 'Path', 'Drove'],
    hi: ['Street', 'Avenue', 'Boulevard', 'Parade', 'Concourse', 'Drive', 'Plaza Way', 'Terrace']
  };
  var FAC_STREET = { market: 'Market', temple: 'Temple', admin: 'Hall', court: 'Court', granary: 'Granary', sawmill: 'Mill', power: 'Mill', water: 'Well', docks: 'Dock', port: 'Port', inn: 'Inn', barracks: 'Barrack', watch: 'Watch', hospital: 'Infirmary', clinic: 'Physic', school: 'School', warehouse: 'Warehouse', factory: 'Foundry', refinery: 'Smelter', mine: 'Pit', workshop: 'Smith', pens: 'Drovers', farms: 'Field', customs: 'Customs', shipyard: 'Shipwright', venue: 'Playhouse', lab: 'College' };
  function nameStreets(M, map, L, R) {
    var tl = Math.floor(ST.get(M, 'effectiveTL') || 0), used = {}, facs = M.ent.facilities || [], dists = M.ent.districts || [];
    map.roads.forEach(function (r) { if (r.name) used[r.name.toLowerCase()] = 1; });
    var facAt = {}; facs.forEach(function (f) { if (f.cell !== undefined && f.key) facAt[f.cell] = f; });
    var uniq = function (nm) { var b = nm, k = 0; while (used[nm.toLowerCase()]) { nm = k < 7 ? ['Upper', 'Lower', 'Little', 'New', 'Old', 'Back', 'Great'][k] + ' ' + b : b + ' ' + (k - 5); k++; } used[nm.toLowerCase()] = 1; return nm; };
    var near = function (r, pred) { for (var q = 0; q < r.cells.length; q++) { var c = r.cells[q], x = X(c), y = Y(c); for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) if (inb(x + dx, y + dy) && pred((y + dy) * W + x + dx)) return (y + dy) * W + x + dx; } return -1; };
    // grid streets: one name per line (a run split by a park keeps its name); numbered one way, named the other
    var lines = {}, gridR = map.roads.filter(function (r) { return r.cls === 'grid' && !r.name; });
    gridR.forEach(function (r) {
      var a = r.pts[0], b = r.pts[r.pts.length - 1], ang = Math.atan2(b[1] - a[1], b[0] - a[0]), ux = Math.cos(ang), uy = Math.sin(ang), dir = Math.abs(ux) >= Math.abs(uy) ? 0 : 1;
      if ((dir === 0 && ux < 0) || (dir === 1 && uy < 0)) { ux = -ux; uy = -uy; }
      var key = dir + ':' + Math.round(-a[0] * uy + a[1] * ux); (lines[key] = lines[key] || []).push(r);
    });
    var nums = 0, ord = function (n) { return n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'); };
    Object.keys(lines).sort(function (a, b) { var pa = a.split(':'), pb = b.split(':'); return pa[0] - pb[0] || pa[1] - pb[1]; }).forEach(function (k) {
      var dir = +k.split(':')[0], nm = dir ? uniq(ord(++nums) + ' Street') : uniq(cap(L.name()) + ' ' + (tl >= 3 ? 'Avenue' : 'Street'));
      lines[k].forEach(function (r) { r.name = nm; });
    });
    var order = map.roads.filter(function (r) { return !r.name && r.cls !== 'rail'; }).sort(function (a, b) { return (RANKC[b.cls] || 0) - (RANKC[a.cls] || 0) || b.flow - a.flow; });
    order.forEach(function (r) {
      if (!r.cells.length) { r.name = ''; return; }
      var cls = r.cls, steep = /Switchback|Stepped|Funicular/.test(r.kind || ''), bridged = (r.bridges || []).length > 0, nm = null;
      var waterSide = r.cells.filter(function (c) { var x = X(c), y = Y(c); return NB8.some(function (o) { var xx = x + o[0], yy = y + o[1]; return inb(xx, yy) && (map.water[yy * W + xx] === 1 || map.water[yy * W + xx] === 2 || map.water[yy * W + xx] === 4); }); }).length / r.cells.length;
      var fc = near(r, function (c) { return !!facAt[c]; }), f = fc >= 0 ? facAt[fc] : null;
      var gate = map.walls && map.walls.gates.some(function (g) { return r.cells.some(function (c) { return Math.hypot(X(c) + 0.5 - g[0], Y(c) + 0.5 - g[1]) < 1.6; }); });
      var endD = map.foot[r.cells[0]] >= 0 ? dists[map.foot[r.cells[0]]] : null;
      var pick = R();
      if (steep) nm = (pick < 0.5 ? cap(L.name()) : (f && FAC_STREET[f.key] ? FAC_STREET[f.key] : 'Long')) + ' ' + (tl >= 3 && /Funicular/.test(r.kind) ? 'Incline' : R.pick(['Steps', 'Stairs', 'Climb']));
      else if (waterSide > 0.55 && map.form === 'terrain') nm = (pick < 0.5 ? cap(L.name()) + ' ' : '') + R.pick(['Quay', 'Wharf', 'Strand', 'Embankment']);
      else if (bridged && pick < 0.7) nm = 'Bridge ' + (cls === 'street' ? 'Lane' : 'Street');
      else if (gate && pick < 0.75) nm = 'Gate ' + (cls === 'arterial' ? 'Street' : 'Lane');
      else if (f && FAC_STREET[f.key] && pick < 0.7) nm = FAC_STREET[f.key] + ' ' + (cls === 'arterial' ? R.pick(tl >= 3 ? ['Street', 'Avenue'] : ['Street', 'Road']) : R.pick(SUF.street));
      else if (cls === 'arterial' && endD && pick < 0.55 && !/Historic/.test(endD.type)) nm = endD.name.replace(/^the\s+/i, '').replace(/\s+(Quarter|Ward|Side|Reach|End|Rows|Heights|Green|Court)$/i, '') + ' ' + (tl >= 3 ? R.pick(['Avenue', 'Road']) : 'Road');
      else nm = cap(L.name()) + ' ' + R.pick(cls === 'arterial' ? (tl >= 3 ? SUF.hi : SUF.arterial) : cls === 'track' ? SUF.track : SUF.street);
      r.name = uniq(nm);
    });
  }

  /* ======================================================================================================== borders */
  function borders(M, map) {
    var dists = M.ent.districts || [], facs = M.ent.factions || [], fOf = function (id) { return facs.filter(function (f) { return f.id === id; })[0] || null; };
    var tl = ST.get(M, 'effectiveTL') || 0, pair = {}, i;
    var level = function (a, b) {
      var A = dists[a], B = dists[b]; if (!A || !B || A.controller === B.controller) return 0;
      var fa = fOf(A.controller), fb = fOf(B.controller), lv = 0;
      [fa, fb].forEach(function (f) { if (f) lv = Math.max(lv, f.relation === 'rival' ? 2 : f.relation === 'hidden' ? 1 : f.theme === 'war' || f.theme === 'crime' ? 1.5 : 0.6); });
      if (fa && fb) lv = Math.max(lv, 1.5);
      if ((A.security === 'High' && B.security === 'Low') || (A.security === 'Low' && B.security === 'High')) lv = Math.max(lv, 1);
      return lv;
    };
    map.contest = new Uint8Array(N);
    for (i = 0; i < N; i++) { var k = map.foot[i]; if (k < 0) continue; var x = X(i), y = Y(i);
      for (var q = 0; q < 4; q++) { var nx = x + NB8[q][0], ny = y + NB8[q][1]; if (!inb(nx, ny)) continue; var j = ny * W + nx, k2 = map.foot[j]; if (k2 < 0 || k2 === k) continue;
        var key = Math.min(k, k2) + ':' + Math.max(k, k2); if (pair[key] === undefined) pair[key] = level(k, k2); var lv = pair[key]; if (lv >= 1) map.contest[i] = Math.max(map.contest[i], lv >= 2 ? 2 : 1); } }
    // the band of tension reaches a block or two either side of the line
    var band = bfs((function () { var s = []; for (var c = 0; c < N; c++) if (map.contest[c] === 2) s.push(c); return s; })(), function (j) { return map.foot[j] >= 0; }, 2);
    for (i = 0; i < N; i++) if (!map.contest[i] && band[i] <= 2 && map.foot[i] >= 0) map.contest[i] = 1;
    // checkpoints where the roads cross a contested line
    var cps = [];
    map.roads.forEach(function (r) { if (!(RANKC[r.cls] >= 2)) return; for (var q2 = 1; q2 < r.cells.length; q2++) { var a = r.cells[q2 - 1], b = r.cells[q2], ka = map.foot[a], kb = map.foot[b]; if (ka < 0 || kb < 0 || ka === kb) continue;
      var lv2 = pair[Math.min(ka, kb) + ':' + Math.max(ka, kb)]; if (!(lv2 >= 1)) continue; if (cps.some(function (c) { return Math.hypot(c.x - X(b) - 0.5, c.y - Y(b) - 0.5) < 5; })) continue;
      var A = dists[ka], B = dists[kb], holder = (A.security === 'High' ? A : B.security === 'High' ? B : fOf(A.controller) ? A : B), hf = fOf(holder.controller);
      var kind = hf && hf.theme === 'crime' ? 'Gang lookout' : hf && hf.theme === 'war' ? 'Militia barricade' : hf && hf.theme === 'corporate' ? (tl >= 4 ? 'Corporate scanner gate' : 'Company gate') : hf && hf.theme === 'religion' ? 'Pilgrim gate' : tl >= 4 ? 'Scanner checkpoint' : tl >= 3 ? 'Police checkpoint' : 'Watch post';
      cps.push({ id: 'cp' + (cps.length + 1), cell: b, x: X(b) + 0.5, y: Y(b) + 0.5, kind: kind, road: r.name, a: A.name, b: B.name, held: holder.controllerName || holder.name, level: lv2 >= 2 ? 'contested' : 'tense' }); } });
    map.checkpoints = cps.slice(0, 14);
    dists.forEach(function (d, k) { d.borders = []; dists.forEach(function (o, k2) { var lv = pair[Math.min(k, k2) + ':' + Math.max(k, k2)]; if (k !== k2 && lv >= 1) d.borders.push({ with: o.name, id: o.id, level: lv >= 2 ? 'contested' : 'tense' }); }); });
  }

  /* ======================================================================================================== blocks */
  var DUSE = {
    'Historic core': ['house', 'shop', 'house', 'civic', 'inn', 'house'], Residential: ['house'], Market: ['shop', 'shop', 'inn', 'house', 'stall'], Commercial: ['shop', 'office', 'shop', 'house'],
    Industrial: ['workshop', 'factory', 'yard', 'workshop', 'house'], 'Utility and infrastructure zone': ['utility', 'yard', 'utility'], Agricultural: ['farm', 'barn', 'farm', 'garden'],
    'Port or waterfront': ['warehouse', 'inn', 'workshop', 'house', 'warehouse'], Starport: ['hangar', 'warehouse', 'yard', 'office'], 'Warehouse and logistics': ['warehouse', 'warehouse', 'yard', 'office'],
    Military: ['barracks', 'yard', 'barracks', 'store'], Religious: ['temple', 'house', 'cloister', 'garden'], 'Academic or research': ['lab', 'college', 'house', 'garden'], Administrative: ['civic', 'office', 'house'],
    Civic: ['civic', 'house', 'garden'], Corporate: ['office', 'tower', 'office'], Entertainment: ['venue', 'inn', 'shop', 'house'], 'Informal settlement': ['shack'], 'Slum or neglected district': ['tenement', 'shack', 'tenement', 'shop'],
    'Protected or restricted zone': ['compound', 'yard', 'lab'], 'Ruins or abandoned quarter': ['ruin']
  };
  MP.DUSE = DUSE;
  MP.USE_LABEL = { house: 'house', shop: 'shop with rooms above', inn: 'tavern', civic: 'public building', stall: 'market stalls', office: 'offices', workshop: 'workshop', factory: 'works', yard: 'yard', utility: 'plant', farm: 'farmhouse', barn: 'barn', garden: 'garden', warehouse: 'warehouse', hangar: 'hangar', barracks: 'barracks', store: 'stores', temple: 'temple', cloister: 'cloister', lab: 'laboratory', college: 'college', tower: 'tower block', venue: 'venue', shack: 'shack', tenement: 'tenement', compound: 'secure compound', ruin: 'ruin', mansion: 'mansion', apartment: 'apartment block', terrace: 'terraced houses', cottage: 'cottage' };
  // the lots of a block, each a building (or a yard or garden): deterministic from the cell, so it never needs storing
  MP.block = function (M, map, i) {
    if (map.foot[i] < 0 || (map.water[i] && !map.road[i])) return null;
    var d = (M.ent.districts || [])[map.foot[i]], tl = Math.floor(ST.get(M, 'effectiveTL') || 0), cellKm2 = map.cellM * map.cellM / 1e6, den = (map.dens[i] || 0) / cellKm2, wl = map.wealth ? map.wealth[i] : 0.5;
    var uses = DUSE[d ? d.type : 'Residential'] || ['house'], front = map.road[i] > 0 && map.flow && map.flow[i] > (map.flowMed || 0), empty = map.cond[i];
    var plotM = /warehouse|factory|hangar|farm|barn|utility|yard/.test(uses[0]) ? 32 : wl > 0.8 ? 26 : den > 20000 ? 7 : den > 8000 ? 9 : den > 2000 ? 12 : 18;
    if (tl >= 3) plotM *= 1.35; if (map.form !== 'terrain' && !map.sealed) plotM = 10;
    var n = WM.clamp(Math.round(map.cellM / plotM), 1, 5), lots = [], roadH = false, roadV = false, x0 = X(i), y0 = Y(i);
    if (map.road[i]) { roadH = (x0 > 0 && map.road[i - 1]) || (x0 < W - 1 && map.road[i + 1]); roadV = (y0 > 0 && map.road[i - W]) || (y0 < H - 1 && map.road[i + W]); if (!roadH && !roadV) roadH = true; }
    var cover = WM.clamp(den / 9000, 0.3, 0.97) * (wl > 0.8 ? 0.6 : 1), maxF = tl >= 4 ? 60 : tl >= 3 ? 14 : tl >= 2 ? 5 : 3;
    var floors0 = WM.clamp(Math.round(Math.log10(1 + den) * 1.15 - 2.2 + (tl >= 3 ? 1 : 0)), 1, maxF), st = MP.style(M, map, i);
    var strip = map.road[i] && n <= 2; // a street through a small block: houses in a row along each side of it
    for (var a = 0; a < n; a++) for (var b = 0; b < n; b++) {
      var mid = (n - 1) / 2, onRoad = (roadH && Math.abs(b - mid) < 0.6) || (roadV && Math.abs(a - mid) < 0.6);
      if (onRoad && n >= 3) continue;
      var r1 = hash(i, a * 7 + b), r2 = hash(i, a * 13 + b * 3 + 5), use = uses[Math.floor(r1 * uses.length)];
      if (use === 'house') use = wl < 0.2 && tl <= 2 ? 'shack' : wl < 0.36 && den > 7000 ? 'tenement' : wl > 0.82 ? 'mansion' : tl >= 3 && den > 15000 ? (tl >= 4 && den > 45000 ? 'tower' : 'apartment') : den > 6000 ? 'terrace' : den < 1500 ? 'cottage' : 'house';
      if (front && r2 < 0.55 && /house|terrace|tenement|apartment|cottage/.test(use)) use = r2 < 0.12 ? 'inn' : 'shop';
      var built = r2 < cover || /warehouse|factory|hangar|temple|civic|tower/.test(use);
      if (!built) use = wl > 0.6 ? 'garden' : /Industrial|Port|Warehouse|Starport/.test(d ? d.type : '') ? 'yard' : 'garden';
      if (empty) use = /garden|yard/.test(use) ? use : 'ruin';
      var fl = /garden|yard|stall/.test(use) ? 0 : use === 'mansion' ? Math.min(3, maxF) : use === 'shack' ? 1 : use === 'tower' ? Math.round(floors0 * (1.5 + r1)) : WM.clamp(Math.round(floors0 * (0.7 + 0.6 * r1)), 1, maxF);
      var jx = (hash(i, a + 31) - 0.5) * 0.1 / n, jy = (hash(i, b + 47) - 0.5) * 0.1 / n, pad = /garden|yard/.test(use) ? 0.04 : 0.12 + (wl > 0.8 ? 0.12 : 0);
      if (strip) { // lot (a, b) becomes one of n frontages on each side of the street
        if (b > 0 && n === 1) continue; var seg = (n === 1 ? 0 : a), sides = roadH ? [[0.04, 0.06], [0.64, 0.06]] : [[0.06, 0.04], [0.06, 0.64]], side = sides[b % 2] || sides[0], len = 0.9 / n;
        if (n === 1) sides.forEach(function (sd, si) { lots.push(roadH ? { x: x0 + 0.05, y: y0 + sd[0], w: 0.9, h: 0.3, use: si ? use : uses[0] === 'house' ? use : use, floors: fl } : { x: x0 + sd[1], y: y0 + 0.05, w: 0.3, h: 0.9, use: use, floors: fl }); });
        else lots.push(roadH ? { x: x0 + 0.05 + seg * len, y: y0 + side[0], w: len * 0.88, h: 0.3, use: use, floors: fl } : { x: x0 + side[0], y: y0 + 0.05 + seg * len, w: 0.3, h: len * 0.88, use: use, floors: fl });
        continue;
      }
      lots.push({ x: x0 + (a + pad / 2) / n + jx, y: y0 + (b + pad / 2) / n + jy, w: (1 - pad) / n, h: (1 - pad) / n, use: use, floors: fl });
    }
    var places = (map.places || []).filter(function (p) { return p.cell === i; });
    return { cell: i, district: d, lots: lots, style: st, plotM: Math.round(plotM), floors: floors0, wealth: wl, street: map.streetOf && map.streetOf[i] >= 0 ? map.roads[map.streetOf[i]].name : '', places: places, empty: !!empty, front: !!front };
  };
  var WEALTH_WORD = function (w) { return w > 0.78 ? 'wealthy' : w > 0.58 ? 'comfortable' : w > 0.38 ? 'modest' : w > 0.2 ? 'poor' : 'destitute'; };
  MP.WEALTH_WORD = WEALTH_WORD;

  /* ======================================================================================================== places */
  var ADJ = ['Red', 'Golden', 'Drowned', 'Silver', 'Crooked', 'Laughing', 'Broken', 'Black', 'Lucky', 'Wandering', 'Sleeping', 'Rusty', 'Blind', 'Hanged', 'Green', 'Copper', 'Leaning', 'Last'];
  var NOUN = ['Lantern', 'Anchor', 'Wheel', 'Stag', 'Comet', 'Kettle', 'Gear', 'Moth', 'Crown', 'Pike', 'Mule', 'Star', 'Bell', 'Lamp', 'Fox', 'Hammer', 'Oar', 'Goat'];
  var NOUN_HI = ['Relay', 'Drive', 'Orbit', 'Circuit', 'Signal', 'Vector', 'Airlock', 'Beacon'];
  var TRADE_LO = ['Smithy', 'Bakery', 'Chandlery', 'Apothecary', 'Tannery', 'Cooperage', 'Tailor', 'Cobbler', 'Pawnshop', 'Bookbinder', 'Ropewalk', 'Pottery', 'Butcher', 'Brewhouse', 'Dyeworks', 'Saddlery'];
  var TRADE_HI = ['Repair Shop', 'Pharmacy', 'Noodle Bar', 'Arms Dealer', 'Data Den', 'Clinic', 'Tailor', 'Pawnshop', 'Fabrication Shop', 'Grocery', 'Tech Salvage', 'Tattoo Parlour', 'Gene Clinic', 'Drone Shop'];
  var PKIND = {
    tavern: { cat: 'Hospitality', score: function (f) { return f.flow * 1.6 + f.gate * 1 + (f.dt === 'Port or waterfront' ? 1.2 : 0) + (/Entertainment|Market|Historic/.test(f.dt) ? 0.8 : 0) - f.wl * 0.4; } },
    shop: { cat: 'Trade and market', score: function (f) { return f.flow * 2 + (/Market|Commercial|Historic/.test(f.dt) ? 1.2 : 0) + f.wl * 0.4; } },
    workshop: { cat: 'Workshops and repair', score: function (f) { return (/Industrial|Warehouse|Port/.test(f.dt) ? 1.6 : 0.2) + f.flow * 0.5 - f.wl; } },
    shrine: { cat: 'Religious', score: function (f) { return f.e * 2 + (/Religious|Historic/.test(f.dt) ? 1 : 0) + f.flow * 0.3; } },
    square: { cat: 'Landmark', score: function (f) { return f.flow * 2.4 + f.junc * 1.5 - f.r * 0.5; } },
    house: { cat: 'Habitation', score: function (f) { return f.wl * 2.6 + f.e * 0.8 - f.flow * 0.6; } },
    lodging: { cat: 'Hospitality', score: function (f) { return f.gate * 1.5 + f.flow * 0.8 + (/Port|Starport|Market/.test(f.dt) ? 1 : 0) - f.wl * 0.8; } },
    baths: { cat: 'Recreation', score: function (f) { return (f.fresh <= 2 ? 2 : 0) + f.flow * 0.6; } },
    store: { cat: 'Warehousing', score: function (f) { return (/Port|Warehouse|Starport|Industrial/.test(f.dt) ? 1.8 : 0) + (f.nav <= 2 ? 1 : 0); } },
    den: { cat: 'Hospitality', score: function (f) { return (1 - f.wl) * 2 + (f.contest ? 1.4 : 0) + (/Slum|Informal|Port/.test(f.dt) ? 1 : 0); } },
    well: { cat: 'Water extraction and treatment', score: function (f) { return f.junc + (f.fresh > 3 ? 0.6 : -1) + f.flow * 0.4; } }
  };
  function placeName(kind, L, R, tl, map, c, streetName) {
    var sur = cap(L.name());
    switch (kind) {
      case 'tavern': return 'The ' + R.pick(ADJ) + ' ' + R.pick(tl >= 4 && R() < 0.5 ? NOUN_HI : NOUN);
      case 'shop': return sur + '’s ' + R.pick(tl >= 3 ? TRADE_HI : TRADE_LO);
      case 'workshop': return sur + (tl >= 3 ? R.pick([' Fabrication', ' Machine Works', ' Repairs']) : R.pick([' Works', ' Forge', ' Mill', ' Yard']));
      case 'shrine': return R.pick(['Shrine of ', 'Chapel of ', 'Little Temple of ']) + cap(L.name());
      case 'square': return (streetName && R() < 0.5 ? streetName.replace(/\s+\S+$/, '') : sur) + ' ' + R.pick(tl >= 3 ? ['Plaza', 'Square', 'Circus'] : ['Square', 'Cross', 'Green', 'Market Cross']);
      case 'house': return sur + R.pick([' House', ' Hall', ' Court', ' Villa']);
      case 'lodging': return R.pick(['Mother ' + sur + '’s', sur + '’s Rooms', 'The ' + R.pick(ADJ) + ' Bunkhouse', sur + ' Lodging House']);
      case 'baths': return 'The ' + sur + ' Baths';
      case 'store': return sur + ' & ' + cap(L.name()) + (tl >= 3 ? ' Logistics' : ' Warehouse');
      case 'den': return R.pick(['The Back Room at ' + sur + '’s', 'The ' + R.pick(ADJ) + ' ' + R.pick(NOUN) + ' Den', sur + '’s Cellar', 'The Pit']);
      case 'well': return sur + '’s ' + (tl >= 3 ? 'Standpipe' : 'Well');
    }
    return sur;
  }
  var PDESC = { tavern: 'tavern', shop: 'shop', workshop: 'workshop', shrine: 'shrine', square: 'open square', house: 'fine house', lodging: 'lodging house', baths: 'bathhouse', store: 'warehouse', den: 'den', well: 'public well' };
  function addressOf(map, c) {
    var ri = map.streetOf ? map.streetOf[c] : -1; if (ri < 0) return { street: '', no: 0 };
    var r = map.roads[ri], best = 0, bd = 1e9; r.cells.forEach(function (q, k) { var d = Math.hypot(X(q) - X(c), Y(q) - Y(c)); if (d < bd) { bd = d; best = k; } });
    var a = r.cells[Math.max(0, best - 1)], b = r.cells[Math.min(r.cells.length - 1, best + 1)], side = ((X(b) - X(a)) * (Y(c) - Y(a)) - (Y(b) - Y(a)) * (X(c) - X(a))) >= 0 ? 0 : 1;
    return { street: r.name, no: 1 + 2 * Math.round(best * map.cellM / 14) + side };
  }
  MP.addressOf = addressOf;
  function places(M, map, L, R) {
    var dists = M.ent.districts || [], tl = Math.floor(ST.get(M, 'effectiveTL') || 0), taken = {}, out = [];
    (M.ent.facilities || []).forEach(function (f) { if (f.cell !== undefined) taken[f.cell] = 1; });
    var junc = function (c) { var n = 0, x = X(c), y = Y(c); for (var q = 0; q < 4; q++) { var xx = x + NB8[q][0], yy = y + NB8[q][1]; if (inb(xx, yy) && map.road[yy * W + xx]) n++; } return n >= 3 ? 1 : 0; };
    var eMin = 1e9, eMax = -1e9, cand = [], i; for (i = 0; i < N; i++) if (map.foot[i] >= 0 && !map.water[i] && !map.cond[i]) { cand.push(i); eMin = Math.min(eMin, map.elev[i]); eMax = Math.max(eMax, map.elev[i]); }
    if (!cand.length) { map.places = []; return; }
    var fmax = Math.max(1, map.flowMax || 1), cx = X(map.center), cy = Y(map.center), mr = 1; cand.forEach(function (c) { mr = Math.max(mr, Math.hypot(X(c) - cx, Y(c) - cy)); });
    // the ways in: the gates, and where each road out leaves the built area
    var gates = (map.walls && !map.walls.demolished ? map.walls.gates : []).slice();
    map.roads.forEach(function (r) { if (!r.exit) return; for (var q = 1; q < r.cells.length; q++) if (map.foot[r.cells[q]] < 0) { var c0 = r.cells[q - 1]; gates.push([X(c0) + 0.5, Y(c0) + 0.5]); break; } });
    var F = function (c) { var d = dists[map.foot[c]]; return { flow: Math.log10(1 + (map.flow ? map.flow[c] : 0)) / Math.log10(1 + fmax), dt: d ? d.type : '', wl: map.wealth ? map.wealth[c] : 0.5, e: (map.elev[c] - eMin) / Math.max(1, eMax - eMin), junc: junc(c), r: Math.hypot(X(c) - cx, Y(c) - cy) / mr,
      gate: gates.some(function (g) { return Math.hypot(X(c) + 0.5 - g[0], Y(c) + 0.5 - g[1]) < 2.5; }) ? 1 : 0, fresh: map.dFresh ? map.dFresh[c] : 99, nav: map.dNav ? map.dNav[c] : 99, contest: map.contest ? map.contest[c] : 0 }; };
    var want = WM.clamp(Math.round(6 + (map.footN || 0) / 22), 6, map.form === 'terrain' && !map.sealed ? 80 : 30);
    var mix = [['tavern', 0.16], ['shop', 0.26], ['workshop', 0.12], ['shrine', 0.06], ['square', 0.06], ['house', 0.1], ['lodging', 0.07], ['store', 0.06], ['den', 0.05], ['baths', tl <= 3 ? 0.03 : 0], ['well', tl <= 2 ? 0.03 : 0]];
    var feat = {}; cand.forEach(function (c) { feat[c] = F(c); });
    mix.forEach(function (m) {
      var k = m[0], n = Math.max(m[1] > 0.05 ? 1 : 0, Math.round(want * m[1])), spec = PKIND[k];
      for (var q = 0; q < n; q++) {
        var best = -1, bs = -1e9;
        cand.forEach(function (c) { if (taken[c]) return; var s = spec.score(feat[c]) + R() * 0.6; if (out.some(function (p) { return p.kind === k && Math.hypot(X(p.cell) - X(c), Y(p.cell) - Y(c)) < 4; })) s -= 3; if (s > bs) { bs = s; best = c; } });
        if (best < 0) break; taken[best] = 1;
        var ad = addressOf(map, best), d = dists[map.foot[best]], st = MP.style(M, map, best), fl = MP.block(M, map, best), lot = fl && fl.lots.filter(function (l) { return l.floors; })[0];
        var nm = placeName(k, L, R, tl, map, best, ad.street);
        var desc = cap((lot && lot.floors > 1 ? (['', 'one', 'two', 'three', 'four', 'five'][lot.floors] || lot.floors) + '-storey ' : '') + st.material.toLowerCase().replace(/,.*$/, '') + ' ' + PDESC[k]) + (ad.street ? ' on ' + ad.street : '') + (feat[best].gate ? ', by the way in' : '') + (feat[best].flow > 0.75 ? ', on one of the busiest streets in town' : feat[best].flow < 0.25 ? ', on a quiet corner' : '') + (feat[best].contest ? ', on a disputed border' : '') + '.';
        out.push({ id: 'pl' + (out.length + 1), name: nm, kind: k, cat: spec.cat, cell: best, x: X(best) + 0.5, y: Y(best) + 0.5, district: d ? d.id : null, districtName: d ? d.name : '', street: ad.street, no: ad.no, address: (ad.no ? 'No. ' + ad.no + ' ' : '') + (ad.street || 'an unnamed way') + (d ? ', ' + d.name : ''), built: map.built[best], desc: desc, owner: cap(L.name()) + ' ' + cap(L.name()) });
      }
    });
    // the people of the settlement live and work somewhere
    var npcs = M.ent.npcs || [], fac = function (id) { return (M.ent.facilities || []).filter(function (f) { return f.id === id; })[0]; };
    var ROLE = [[/inn|tavern|host|barkeep/i, 'tavern'], [/merchant|trader|shop|broker|fixer/i, 'shop'], [/clergy|priest|preacher|monk|cult/i, 'shrine'], [/crime|boss|smuggl|thief|gang/i, 'den'], [/artisan|engineer|smith|mechanic|craft/i, 'workshop'], [/noble|patron|magnate|elite|executive/i, 'house']];
    npcs.forEach(function (n) {
      var kind = (ROLE.filter(function (r) { return r[0].test(n.role || ''); })[0] || [])[1], p = kind ? out.filter(function (x) { return x.kind === kind && !x.npc; })[0] : null;
      if (p) { p.npc = n.id; p.owner = n.name; n.workplace = p.name; }
      var home = null, f = n.location ? fac(n.location) : null;
      if (p && /house|shop|tavern|den/.test(kind)) home = p.cell;
      else { var want2 = /elite|noble|patron|magnate|executive|governor|mayor/i.test((n.role || '') + ' ' + (n.title || '')) ? 0.75 : /crime|beggar|labour|worker/i.test(n.role || '') ? 0.25 : 0.5, bd = 1e9; var near = f && f.cell !== undefined ? f.cell : map.center;
        for (var q = 0; q < cand.length; q += 3) { var c = cand[q], s = Math.abs((map.wealth ? map.wealth[c] : 0.5) - want2) * 30 + Math.hypot(X(c) - X(near), Y(c) - Y(near)) * 0.25 + hash(c, n.id.length) * 2; if (s < bd) { bd = s; home = c; } } }
      if (home !== null && home !== undefined) { var ad2 = addressOf(map, home), dd = dists[map.foot[home]]; n.address = (ad2.no ? 'No. ' + ad2.no + ' ' : '') + (ad2.street || 'off the main road') + (dd ? ', ' + dd.name : ''); n.homeCell = home; }
    });
    map.places = out;
  }

  /* ======================================================================================================== the passes */
  // once, when the ground plan is laid out: the base state every later pass starts again from
  MP.prepare = function (M, C, map) {
    map.roads.forEach(function (r) { r.cells = cellsOf(r); r.cls0 = r.cls; r.name0 = r.name || ''; });
    map.road0 = new Uint8Array(map.road); map._planet = C && C.planet ? C.planet : null;
    map.clim = climate(M, C);
    // what building stuff lies to hand: woodland and bare rock within a short walk
    if (map.form === 'terrain') {
      var wd = bfs((function () { var s = []; for (var q = 0; q < N; q++) if (map.cover[q] === 1) s.push(q); return s; })(), null, 14), rk = bfs((function () { var s = []; for (var q = 0; q < N; q++) if (map.cover[q] === 4 || map.grade[q] > 0.45) s.push(q); return s; })(), null, 10);
      map.woodNear = new Uint8Array(N); map.rockNear = new Uint8Array(N); for (var i = 0; i < N; i++) { map.woodNear[i] = wd[i] <= 14 ? 1 : 0; map.rockNear[i] = rk[i] <= 10 ? 1 : 0; }
    }
  };
  // after every dating of the blocks (the map build, and again once the history is known): the life of the streets
  MP.afterDates = function (M, map) {
    var R = function (s) { return WM.RNG(map.seed + '|life|' + s); }, L = new WM.Language(WM.RNG(M.seed + '|lang')); L.rng = R('names');
    flows(M, map, R('flows'));
    var fl = []; for (var c = 0; c < N; c++) if (map.road[c] && map.foot[c] >= 0) fl.push(map.flow[c]); map.flowMed = quant(fl, 0.5);
    nameStreets(M, map, L, R('streets'));
    // the street each block fronts: the nearest named road
    var so = new Int16Array(N).fill(-1), dq = new Int16Array(N).fill(32767), qq = [];
    map.roads.forEach(function (r, ri) { if (!r.name) return; r.cells.forEach(function (q) { if (so[q] < 0 || (RANKC[r.cls] || 0) < (RANKC[map.roads[so[q]].cls] || 0)) { so[q] = ri; if (dq[q]) { dq[q] = 0; qq.push(q); } } }); });
    for (var h = 0; h < qq.length; h++) { var a = qq[h], ax = X(a), ay = Y(a); if (dq[a] >= 8) continue; for (var k = 0; k < 4; k++) { var nx = ax + NB8[k][0], ny = ay + NB8[k][1]; if (!inb(nx, ny)) continue; var j = ny * W + nx; if (dq[j] > dq[a] + 1) { dq[j] = dq[a] + 1; so[j] = so[a]; qq.push(j); } } }
    map.streetOf = so;
    borders(M, map);
    wealth(M, map, map._dates, R('wealth'));
    var L2 = new WM.Language(WM.RNG(M.seed + '|lang')); L2.rng = R('placenames'); places(M, map, L2, R('places'));
    map.architecture = architecture(M, map);
    MP.lifeProps(M, map);
    if (MP.planReset) MP.planReset(map); // the drawn plan (plan.js) is rebuilt lazily from this pass
    if (MP.works) MP.works(M, map); // neighbourhoods, utilities, place details and the region (works.js)
  };

  /* ======================================================================================================== chronicle */
  var SPATIAL = { Fire: 'Fire', Flood: 'Flood', Earthquake: 'Earthquake', War: 'War', Raid: 'Raid', Contamination: 'Contamination', Landslide: 'Landslide', Wildfire: 'Wildfire', 'Storm surge': 'Storm surge', Tsunami: 'Tsunami', 'Evacuation or abandonment': null };
  // called by SP.dateMap once each block has the year it was first built and the curve of the population
  MP.chronicle = function (M, o) {
    var map = M.ent.map; if (!map) return;
    var R = WM.RNG(map.seed + '|chronicle'), L = new WM.Language(WM.RNG(M.seed + '|lang')); L.rng = WM.RNG(map.seed + '|chronicle|names');
    var founded = o.founded, cur = o.cur, curve = o.curve, F = Math.max(1, map.footN), dists = M.ent.districts || [], tl = Math.floor(ST.get(M, 'effectiveTL') || 0), i;
    // every pass starts again from the ground plan, so the same model always gives the same town
    map._dates = o; map.rebuilt = new Int32Array(N); map.lost = new Int32Array(N); map.scar = new Uint16Array(N); map.events = []; map.levee = null;
    if (map.road0) map.road.set(map.road0);
    map.roads = map.roads.filter(function (r) { return !r.chron; });
    map.roads.forEach(function (r) { if (r.cls0) r.cls = r.cls0; r.name = r.name0 || ''; r.promoted = false; });
    if (map.walls) { delete map.walls.why; map.walls.demolished = 0; map.walls.built = 0; }
    var fixedMap = M.ent.histFixed ? (M.ent.events || []).filter(function (e) { return e.map && !/^(Walls raised|Walls demolished|Levees built)$/.test(e.n); }) : [];
    M.ent.events = (M.ent.events || []).filter(function (e) { return !e.map; });
    var built = map.built, inBuilt = function (c, y) { return map.foot[c] >= 0 && built[c] > 0 && built[c] <= y && !map.water[c]; };
    // blocks empty as the population falls from its peak: each block from the outside in, in the year it was no longer needed
    var pk = 0; curve.forEach(function (c, k) { if (c[1] > curve[pk][1]) pk = k; });
    var peak = curve[pk][1] || 1;
    for (i = 0; i < N; i++) { if (!map.cond[i] || map.foot[i] < 0) continue; var need = (map.rank[i] + 1) / F * peak, ly = 0;
      for (var k = pk; k < curve.length; k++) if (curve[k][1] < need) { ly = curve[k][0]; break; } map.lost[i] = ly || cur; }
    var ruinsK = dists.map(function (d) { return /Ruins/.test(d.type); });
    // flammability of what stood at the time: timber burns, brick and concrete much less
    var flam = function (c) { var s = MP.style(M, map, c).key; return { timber: 1, turf: 0.5, adobe: 0.35, stone: 0.3, brick: 0.45, concrete: 0.2, composite: 0.15, module: 0.12 }[s] || 0.4; };
    var builtAt = function (y) { var a = []; for (var c = 0; c < N; c++) if (inBuilt(c, y)) a.push(c); return a; };
    var record = function (ev, kind, cells, year, rebuildIn, permanent, text) {
      if (!cells.length) return null;
      var idx = map.events.length + 1, sx = 0, sy = 0, dcount = {};
      cells.forEach(function (c) { map.scar[c] = idx; sx += X(c); sy += Y(c); dcount[map.foot[c]] = (dcount[map.foot[c]] || 0) + 1;
        if (permanent) { map.cond[c] = 1; if (!map.lost[c] || map.lost[c] > year) map.lost[c] = year; map.rebuilt[c] = 0; }
        else if (year + rebuildIn <= cur && !(map.cond[c] && map.lost[c] && map.lost[c] <= year + rebuildIn)) map.rebuilt[c] = year + rebuildIn; });
      var dk = Object.keys(dcount).sort(function (a, b) { return dcount[b] - dcount[a]; })[0], dn = dists[dk] ? dists[dk].name : '';
      var ha = cells.length * map.cellM * map.cellM / 1e4, size = ha >= 100 ? (ha / 100).toFixed(1) + ' km²' : Math.round(ha) + ' ha';
      var e = { year: year, kind: kind, name: ev ? ev.n : kind, cells: cells.length, area: size, district: dn, at: [sx / cells.length + 0.5, sy / cells.length + 0.5], rebuilt: permanent ? null : year + rebuildIn <= cur ? year + rebuildIn : null, text: text.replace('{n}', cells.length).replace('{area}', size).replace('{d}', dn || 'the town') };
      map.events.push(e); if (ev) ev.where = e.text; return e;
    };
    var hist = (M.ent.events || []).filter(function (e) { return SPATIAL[e.n]; }).sort(function (a, b) { return a.year - b.year; });
    // map-born events: the ground's own hazards strike the blocks built on them, at a rate set by how much is exposed
    var expo = { 1: 0, 2: 0, 3: 0, 4: 0 }; for (i = 0; i < N; i++) if (map.foot[i] >= 0 && map.hazard[i]) expo[map.hazard[i]] = (expo[map.hazard[i]] || 0) + 1;
    var nearFire = 0; if (map.form === 'terrain') for (i = 0; i < N; i++) if (map.hazard[i] === 4) nearFire++;
    var planetHz = (M.ent.site && M.ent.site.anchor && M.ent.site.anchor.hz) || {};
    var extra = [], span = Math.max(1, cur - founded);
    var sched = function (n, rate, mk) { var t = founded + 5, got = 0; while (t < cur && extra.length < 6 && got < 3) { t += Math.max(4, Math.round(-Math.log(1 - R() * 0.999) / rate)); if (t < cur) { extra.push(mk(t)); got++; } } void n; };
    if (expo[1] > F * 0.03 && !hist.some(function (e) { return e.n === 'Flood'; })) sched(0, tl >= 3 ? 1 / 110 : 1 / 70, function (t) { return { year: t, n: 'Flood', map: true, cat: 'disaster', cause: 'the river rose over the floodplain the town was built on', effect: 'blocks damaged', trace: 'flood marks on the walls' }; });
    if (expo[2] > F * 0.03 || planetHz.landslide > 0.35) sched(0, 1 / 70, function (t) { return { year: t, n: 'Landslide', map: true, cat: 'disaster', cause: 'building on steep ground', effect: 'blocks lost', trace: 'a raw scar on the hillside' }; });
    if (expo[3] > F * 0.02 || planetHz.cyclone > 0.35 || planetHz.tsunami > 0.3) sched(0, 1 / 60, function (t) { return { year: t, n: planetHz.tsunami > 0.3 && R() < 0.4 ? 'Tsunami' : 'Storm surge', map: true, cat: 'disaster', cause: 'low ground by the sea', effect: 'blocks flooded', trace: 'a high-water mark and new sea walls' }; });
    if (nearFire > 20 && map.clim && map.clim.rain < 1400 && tl <= 3) sched(0, tl >= 2 ? 1 / 120 : 1 / 80, function (t) { return { year: t, n: 'Wildfire', map: true, cat: 'disaster', cause: 'woodland running up to the edge of town', effect: 'outer blocks burned', trace: 'a firebreak and charred stumps' }; });
    if (planetHz.quake > 0.4 && !hist.some(function (e) { return e.n === 'Earthquake'; })) sched(0, 1 / 90, function (t) { return { year: t, n: 'Earthquake', map: true, cat: 'disaster', cause: 'a fault near the town', effect: 'blocks shaken down', trace: 'cracked walls and braced houses' }; });
    extra.sort(function (a, b) { return a.year - b.year; }); extra = M.ent.histFixed ? fixedMap : extra.slice(0, 5); // a written sequence is followed as it stands (its map-born events included)
    var all = hist.concat(extra).sort(function (a, b) { return a.year - b.year; }), levee = null, wallsBuilt = null;
    var lim = map.walls ? map.walls.lim : 0, yearOfRank = function (r) { var c2 = -1; for (var q = 0; q < N; q++) if (map.rank[q] === r) { c2 = q; break; } return c2 >= 0 ? built[c2] : founded; };
    if (map.walls) { wallsBuilt = map.walls.whole && tl >= 3 ? founded : yearOfRank(Math.max(0, Math.min(F - 1, lim - 1))); }
    all.forEach(function (ev) {
      var year = ev.year, now = builtAt(year); if (!now.length) { if (ev.map && M.ent.histFixed) { ev.effect = 'no blocks struck'; M.ent.events.push(ev); } return; }
      var dk = ev.district ? dists.findIndex(function (d) { return d.id === ev.district; }) : -1, cells = [], start;
      var pickIn = function (pred) { var a = now.filter(pred); return a.length ? a[Math.floor(R() * a.length)] : now[Math.floor(R() * now.length)]; };
      switch (ev.n) {
        case 'Fire': {
          start = pickIn(function (c) { return dk < 0 || map.foot[c] === dk; });
          var target = WM.clamp(Math.round(now.length * (0.04 + 0.16 * flam(start))), 3, 600), seen = {}, q = [start]; seen[start] = 1;
          while (q.length && cells.length < target) { var c = q.shift(); cells.push(c); for (var kk = 0; kk < 8; kk++) { var nx = X(c) + NB8[kk][0], ny = Y(c) + NB8[kk][1]; if (!inb(nx, ny)) continue; var j = ny * W + nx; if (seen[j] || !inBuilt(j, year)) continue; seen[j] = 1; if (R() < 0.35 + 0.55 * flam(j) + (map.dens[j] > 0 ? 0.08 : 0)) q.push(j); } }
          var e = record(ev, 'Fire', cells, year, 1 + Math.floor(R() * 4), false, 'Burned {n} blocks ({area}) of {d}' + (tl >= 1 && flam(start) > 0.6 ? '; rebuilt in brick and stone' : '; rebuilt'));
          if (e && /Great|great/.test(ev.n) === false && cells.length > 30) e.name = 'Great Fire';
          break; }
        case 'Flood': case 'Storm surge': case 'Tsunami': {
          var hz = ev.n === 'Flood' ? 1 : 3, prot = levee && levee.year < year && hz === 1;
          cells = now.filter(function (c) { return map.hazard[c] === hz && (!prot || R() < 0.25); });
          if (!cells.length && hz === 3) cells = now.filter(function (c) { return map.dSea && map.dSea[c] <= 3; });
          if (!cells.length) cells = now.filter(function (c) { return map.hazard[c] === 1; });
          var perm = cells.filter(function (c) { return tl <= 1 && R() < 0.15; });
          record(ev, ev.n === 'Flood' ? 'Flood' : 'Surge', cells, year, 1 + Math.floor(R() * 2), false, (ev.n === 'Flood' ? 'The river flooded {n} blocks ({area}) of {d}' : ev.n + ' drowned {n} low-lying blocks ({area})') + (prot ? ', fewer than before thanks to the levees' : ''));
          if (perm.length) perm.forEach(function (c) { map.cond[c] = 1; map.lost[c] = year; map.rebuilt[c] = 0; });
          if (hz === 1 && tl >= 2 && !levee && cells.length > 4 && year + 3 <= cur) levee = { year: year + 2 + Math.floor(R() * 5), after: year };
          break; }
        case 'Earthquake': {
          cells = now.filter(function (c) { return R() < 0.05 + map.grade[c] * 0.6 + (map.hazard[c] === 1 ? 0.12 : 0) + (MP.style(M, map, c).key === 'stone' || MP.style(M, map, c).key === 'adobe' ? 0.08 : 0); });
          var slid = cells.filter(function (c) { return map.hazard[c] === 2 && R() < 0.5; });
          record(ev, 'Earthquake', cells, year, 1 + Math.floor(R() * 5), false, 'Shook down {n} blocks ({area}) across the town' + (slid.length ? '; ' + slid.length + ' on the slopes slid away and were never rebuilt' : ''));
          slid.forEach(function (c) { map.cond[c] = 1; map.lost[c] = year; map.rebuilt[c] = 0; });
          break; }
        case 'Landslide': {
          var sl = now.filter(function (c) { return map.hazard[c] === 2 || map.grade[c] > 0.3; }); if (!sl.length) return;
          start = sl[Math.floor(R() * sl.length)]; cells = sl.filter(function (c) { return Math.hypot(X(c) - X(start), Y(c) - Y(start)) < 2 + R() * 3; });
          record(ev, 'Landslide', cells, year, 0, true, 'A slide carried away {n} blocks ({area}) of {d}; the ground was left empty');
          break; }
        case 'Wildfire': {
          var edge = now.filter(function (c) { var x = X(c), y = Y(c); return NB8.some(function (o2) { var xx = x + o2[0], yy = y + o2[1]; return inb(xx, yy) && map.hazard[yy * W + xx] === 4; }); });
          if (!edge.length) return; start = edge[Math.floor(R() * edge.length)];
          cells = edge.filter(function (c) { return Math.hypot(X(c) - X(start), Y(c) - Y(start)) < 6; });
          record(ev, 'Wildfire', cells, year, 1 + Math.floor(R() * 3), false, 'A wildfire from the woods burned {n} blocks ({area}) on the edge of {d}');
          break; }
        case 'War': case 'Raid': {
          var out = []; for (var c3 = 0; c3 < N; c3++) if (!inBuilt(c3, year)) out.push(c3);
          var dep = bfs(out, null, 6), reach = ev.n === 'War' ? 4 : 2, ang = R() * Math.PI * 2, cx = X(map.center), cy = Y(map.center);
          cells = now.filter(function (c) { if (dep[c] > reach) return false; var a2 = Math.atan2(Y(c) - cy, X(c) - cx), da = Math.abs(((a2 - ang + Math.PI * 3) % (Math.PI * 2)) - Math.PI); return da < (ev.n === 'War' ? 1.6 : 0.8); });
          record(ev, ev.n, cells, year, 2 + Math.floor(R() * 6), false, (ev.n === 'War' ? 'Fighting wrecked {n} blocks ({area}) on the edge of town' : 'Raiders burned {n} outlying blocks ({area})'));
          if (map.walls && wallsBuilt && wallsBuilt > year && year - founded > 2) { wallsBuilt = Math.min(wallsBuilt, year + 2 + Math.floor(R() * 4)); map.walls.why = 'Built after the ' + ev.n.toLowerCase() + ' of ' + year; }
          break; }
        case 'Contamination': {
          var pool = now.filter(function (c) { return dk < 0 || map.foot[c] === dk; }); if (!pool.length) return; start = pool[Math.floor(R() * pool.length)];
          cells = pool.filter(function (c) { return Math.hypot(X(c) - X(start), Y(c) - Y(start)) < 3 + R() * 3; });
          record(ev, 'Contamination', cells, year, 0, true, 'Contamination closed {n} blocks ({area}) of {d}; they are fenced off still');
          break; }
      }
      if (ev.map) { var last = map.events[map.events.length - 1]; if (last && last.year === year) { ev.effect = last.cells + ' blocks ' + (last.rebuilt ? 'damaged, rebuilt by ' + last.rebuilt : 'lost'); M.ent.events.push(ev); } else if (M.ent.histFixed) { ev.effect = 'no blocks struck'; M.ent.events.push(ev); } }
    });
    M.ent.events.sort(function (a, b) { return a.year - b.year; });
    // walls: raised when the old town was complete (or after a raid); pulled down for a boulevard once the town outgrew them
    if (map.walls) {
      map.walls.built = Math.max(founded, Math.min(cur, wallsBuilt || founded)); if (!map.walls.why) map.walls.why = map.walls.whole ? 'Raised round the whole town' : 'Raised round the old town when it was complete';
      map.walls.demolished = 0; map.roads = map.roads.filter(function (r) { return !r.chron; });
      if (!map.walls.whole && tl >= 2) {
        var outsideN = Math.max(0, F - lim), outgrew = outsideN > lim * 1.3 ? yearOfRank(Math.min(F - 1, Math.round(lim * 2.3))) : 0;
        if (outgrew && outgrew + 8 <= cur - 2) {
          var dy = Math.min(cur - 2, outgrew + 8 + Math.floor(R() * 25));
          map.walls.demolished = dy;
          var ring = []; for (i = 0; i < N; i++) { if (!(map.rank[i] >= 0 && map.rank[i] < lim)) continue; var x = X(i), y = Y(i); if (NB8.slice(0, 4).some(function (o2) { var xx = x + o2[0], yy = y + o2[1]; return inb(xx, yy) && !(map.rank[yy * W + xx] >= 0 && map.rank[yy * W + xx] < lim) && map.foot[yy * W + xx] >= 0; })) ring.push(i); }
          var nm = tl >= 3 ? R.pick(['Ring Boulevard', 'the Ring', 'Wall Boulevard']) : R.pick(['Old Wall Road', 'the Ring', 'Wall Street', 'the Boulevard']);
          map.roads.push({ pts: [], segs: map.walls.edges, cells: ring, cls: 'arterial', kind: 'Boulevard on the line of the old walls', name: nm, bridges: [], chron: true, since: dy, flow: 0 });
          ring.forEach(function (c) { if (map.road[c] < 2) map.road[c] = 2; });
          map.events.push({ year: dy, kind: 'Walls', name: 'The walls came down', cells: ring.length, area: '', district: '', at: map.walls.gates[0] ? [map.walls.gates[0][0], map.walls.gates[0][1]] : [X(map.center), Y(map.center)], text: 'The old walls were pulled down and their line became ' + nm });
          M.ent.events.push({ year: dy, n: 'Walls demolished', map: true, cat: 'economic', cause: 'the town had long outgrown them', effect: 'a boulevard on their line', trace: 'a ring road and a few surviving gates', where: 'The old walls became ' + nm });
          M.ent.events.sort(function (a, b) { return a.year - b.year; });
        }
      }
      if (map.walls.built > founded + 1 && !M.ent.events.some(function (e) { return e.n === 'Walls raised'; })) { M.ent.events.push({ year: map.walls.built, n: 'Walls raised', map: true, cat: 'political', cause: map.walls.why.toLowerCase(), effect: 'the old town enclosed', trace: map.walls.demolished ? 'surviving gates' : 'the walls', where: map.walls.kind + ' around ' + (map.walls.whole ? 'the whole town' : 'the old town') }); M.ent.events.sort(function (a, b) { return a.year - b.year; }); }
    }
    if (levee) { levee.cells = []; for (i = 0; i < N; i++) if (map.hazard[i] === 1 && map.foot[i] >= 0 && map.rIdx && NB8.slice(0, 4).some(function (o2) { var xx = X(i) + o2[0], yy = Y(i) + o2[1]; return inb(xx, yy) && map.water[yy * W + xx] === 2; })) levee.cells.push(i);
      if (levee.cells.length) { map.levee = levee; map.events.push({ year: levee.year, kind: 'Levee', name: 'Levees built', cells: levee.cells.length, area: '', district: '', at: [X(levee.cells[0]) + 0.5, Y(levee.cells[0]) + 0.5], text: 'Levees were raised along the river after the flood of ' + levee.after });
        M.ent.events.push({ year: levee.year, n: 'Levees built', map: true, cat: 'infrastructure', cause: 'the flood of ' + levee.after, effect: 'floodplain blocks protected', trace: 'earth banks along the river' }); M.ent.events.sort(function (a, b) { return a.year - b.year; }); } } else map.levee = null;
    // ruins districts: everything in them empty by the time of the abandonment
    for (i = 0; i < N; i++) if (map.foot[i] >= 0 && ruinsK[map.foot[i]] && !map.lost[i]) map.lost[i] = Math.max(built[i], Math.round(founded + span * 0.8));
    // roads and bridges date from the blocks they serve; the main roads are as old as the town
    map.roads.forEach(function (r) { if (r.chron) return; if (r.cls === 'main' || r.exit || map.form !== 'terrain') { r.since = founded; } else { var ys = r.cells.filter(function (c) { return built[c] > 0; }).map(function (c) { return built[c]; }); r.since = ys.length ? quant(ys, 0.3) : founded; }
      (r.bridges || []).forEach(function (b) { b.since = r.since; }); });
    var infra = (M.ent.events || []).filter(function (e) { return e.n === 'Infrastructure construction'; })[0];
    if (infra) { var mb = map.roads.filter(function (r) { return r.cls === 'main' && (r.bridges || []).some(function (b) { return b.kind !== 'Ford'; }); })[0]; if (mb) { mb.bridges.forEach(function (b) { if (b.kind !== 'Ford') { b.since = infra.year; b.why = 'Built in the works of ' + infra.year + '; a ferry or ford served before'; } }); infra.where = 'Built the ' + mb.bridges[0].kind.toLowerCase() + ' on ' + (mb.name || 'the main road'); } }
    map.epochs = curve.filter(function (c, k, a) { return k === 0 || k === a.length - 1 || k % Math.max(1, Math.floor(a.length / 48)) === 0; }).map(function (c) { return { year: c[0], pop: Math.round(c[1]) }; });
  };
  function wealth(M, map, o, R) {
    var dists = M.ent.districts || [], cur = o.cur, i, cx = X(map.center), cy = Y(map.center), mr = 1, eMin = 1e9, eMax = -1e9, wv = map.wind ? map.wind.v : null;
    for (i = 0; i < N; i++) if (map.foot[i] >= 0) { mr = Math.max(mr, Math.hypot(X(i) - cx, Y(i) - cy)); eMin = Math.min(eMin, map.elev[i]); eMax = Math.max(eMax, map.elev[i]); }
    var nuis = [], ix = 0, iy = 0; for (i = 0; i < N; i++) { var d = dists[map.foot[i]]; if (d && /Industrial|Utility|Warehouse|Starport/.test(d.type)) { nuis.push(i); ix += X(i); iy += Y(i); } }
    var nd = bfs(nuis, null, 12); if (nuis.length) { ix /= nuis.length; iy /= nuis.length; }
    var prosp = (M.ent.popHistory || []).length ? M.ent.popHistory[M.ent.popHistory.length - 1].prosperity : 0.5;
    var TYPE = { 'Historic core': 0.12, Administrative: 0.22, Corporate: 0.25, Civic: 0.1, Commercial: 0.08, Market: 0, Residential: 0, Religious: 0.05, 'Academic or research': 0.1, Entertainment: 0, Industrial: -0.18, 'Utility and infrastructure zone': -0.2, 'Warehouse and logistics': -0.12, 'Port or waterfront': -0.06, Starport: -0.05, Agricultural: -0.05, Military: 0, 'Slum or neglected district': -0.3, 'Informal settlement': -0.36, 'Protected or restricted zone': 0.05, 'Ruins or abandoned quarter': -0.4 };
    map.wealth = new Float32Array(N); map.wealth0 = new Float32Array(N);
    var noise = new WM.Noise(R);
    for (i = 0; i < N; i++) {
      var k = map.foot[i]; if (k < 0) continue; var dd = dists[k], r = Math.hypot(X(i) - cx, Y(i) - cy) / mr, e = (map.elev[i] - eMin) / Math.max(1, eMax - eMin);
      var downwind = wv && nuis.length ? WM.clamp(((X(i) - ix) * wv[0] + (Y(i) - iy) * wv[1]) / mr, -1, 1) : 0, near = nd[i] < 32767 ? Math.exp(-nd[i] / 5) : 0;
      var base = 0.55 + 0.22 * e - 0.08 * r + (map.hazard[i] === 1 ? -0.14 : 0) + (map.dNav && map.dNav[i] <= 2 && map.hazard[i] !== 1 ? 0.06 : 0) - near * (0.2 + 0.15 * Math.max(0, downwind)) + (TYPE[dd.type] || 0) + 0.08 * noise.fbm(X(i) * 0.12, Y(i) * 0.12, 3.3, 2);
      var yr = Math.max(map.built[i], map.rebuilt[i] || 0), age = cur - yr, heritage = r < 0.25 && prosp > 0.5 ? 0.08 : 0;
      var now = base - 0.16 * WM.clamp(age / 140, 0, 1) + (age > 140 ? heritage * 1.5 : heritage) + (map.rebuilt[i] ? 0.05 : 0) + (map.contest && map.contest[i] === 2 ? -0.08 : 0) + (prosp - 0.5) * 0.15;
      if (map.cond[i]) now = 0.04;
      map.wealth0[i] = WM.clamp(base + 0.04, 0, 1); map.wealth[i] = WM.clamp(now, 0, 1);
    }
    // a district's trend is its standing against the town's: old quarters slide as newer ones are built, a prized core recovers
    var tn = 0, t0 = 0, tc = 0; for (var q0 = 0; q0 < N; q0++) if (map.foot[q0] >= 0 && !map.water[q0]) { tn += map.wealth[q0]; t0 += map.wealth0[q0]; tc++; }
    var avgNow = tc ? tn / tc : 0.5, avgThen = tc ? t0 / tc : 0.5;
    dists.forEach(function (d, k) {
      var s = 0, s0 = 0, n = 0, so = 0, no = 0; for (var q = 0; q < N; q++) if (map.foot[q] === k && !map.water[q]) { s += map.wealth[q]; s0 += map.wealth0[q]; n++; if (!map.cond[q]) { so += map.wealth[q]; no++; } }
      // standing is how the lived-in blocks fare; the empty ones still count against the trend
      d.wealth = no ? +(so / no).toFixed(2) : n ? +(s / n).toFixed(2) : 0.5; d.wealthThen = n ? +(s0 / n).toFixed(2) : 0.5; var df = (n ? s / n : 0.5) - avgNow - (d.wealthThen - avgThen);
      d.standing = no ? WEALTH_WORD(d.wealth) : 'abandoned'; d.trend = !no ? 'emptied' : df > 0.035 ? 'rising (gentrifying)' : df < -0.035 ? 'going down in the world' : 'holding steady';
      var tally = {}; for (q = 0; q < N; q++) if (map.foot[q] === k && !map.water[q]) { var st = MP.style(M, map, q).material; tally[st] = (tally[st] || 0) + 1; }
      d.architecture = Object.keys(tally).sort(function (a, b) { return tally[b] - tally[a]; })[0] || '';
    });
  }
  // what a cell looked like in a given year: 0 not yet built, 1 standing, 2 wrecked (and not yet rebuilt), 3 empty
  MP.stateAt = function (map, i, yr) {
    if (map.foot[i] < 0 || !(map.built[i] > 0) || map.built[i] > yr) return 0;
    if (map.lost && map.lost[i] && map.lost[i] <= yr) return 3;
    if (map.scar && map.scar[i]) { var e = map.events[map.scar[i] - 1]; if (e && e.year <= yr && (!map.rebuilt[i] || yr < map.rebuilt[i])) return e.rebuilt || map.rebuilt[i] ? 2 : yr >= e.year ? 3 : 1; }
    return 1;
  };
  // the copyable properties and texts this module adds (called at the end of the map build)
  MP.lifeProps = function (M, map) {
    if (map.architecture) put(M, 'architecture', map.architecture, 'Application rule (materials by technology when built, climate and what the land offers)', 'Each block’s material follows the technology of its time, the climate (' + Math.round(map.clim.t) + ' °C mean, ' + map.clim.rain + ' mm of rain a year) and the timber or stone close to hand; blocks rebuilt after a fire use less flammable stuff.', 'derived');
  };
})();
