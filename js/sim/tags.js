/* Tag engine: one place that turns SWN world tags into simulation effects.
   - WM.Tags.mergeFx   combines the per-tag fx of swn.js with sensible rules (war = max, rain = product, sea level = most
                       water wins, government = first listed) instead of "last tag overwrites".
   - WM.Tags.compile   builds P.tx, the extra knobs the physical stages read: erosion, talus, intraplate rifts, flood-basalt
                       provinces, tepuis and spires (Freak Geology), quake strength, and which landmarks the tags demand.
   - WM.Tags.place     after the cities and routes-to-be exist, places the landmarks the tags imply (holy sites, resorts,
                       penal colonies, camps, vaults, archives, test ranges, specialty sources...), tilts city roles and trade
                       attraction (hub, spaceyard, industry, pilgrim gateways), sets the offworld contact rules, and lays out
                       a Great Work (road, railway or canal) for the transport stage to honour. */
'use strict';
WM.Tags = {};

WM.Tags.mergeFx = function (tags) {
  var fx = {};
  (tags || []).forEach(function (t) {
    var tag = WM.SWN.tagByName(t); if (!tag) return;
    for (var k in tag.fx) {
      var v = tag.fx[k], o = fx[k];
      if (o === undefined) fx[k] = v;
      else if (typeof v === 'number') fx[k] = k === 'precipMul' ? o * v : k === 'craters' ? o + v : k === 'landFrac' ? Math.min(o, v) : Math.max(o, v);
    } // strings (government): the first listed tag wins
  });
  return fx;
};

// effects the base table cannot express. sites: landmark kinds and how many
WM.Tags.X = {
  'Great Work': { works: 1 },
  'Pilgrimage Site': { sites: [{ id: 'holy', n: 1 }] },
  'Pleasure World': { sites: [{ id: 'resort', n: 3 }] },
  'Prison Planet': { sites: [{ id: 'penal', n: 2 }] },
  'Refugees': { sites: [{ id: 'camps', n: 3 }] },
  'Sealed Menace': { sites: [{ id: 'vault', n: 1 }] },
  'Mandate Base': { sites: [{ id: 'mandate', n: 1 }] },
  'Preceptor Archive': { sites: [{ id: 'archive', n: 1 }] },
  'Psionics Academy': { sites: [{ id: 'academy', n: 1 }] },
  'Perimeter Agency': { sites: [{ id: 'agency', n: 1 }] },
  'Area 51': { sites: [{ id: 'range', n: 1 }] },
  'Local Specialty': { sites: [{ id: 'specialty', n: 1 }] },
  'Sole Supplier': { sites: [{ id: 'specialty', n: 1 }] },
  'Taboo Treasure': { sites: [{ id: 'contraband', n: 1 }] },
  'Zombies': { sites: [{ id: 'cordon', n: 2 }] },
  'Heavy Industry': { industrial: 1 },
  'Major Spaceyard': { spaceyard: 1 },
  'Trade Hub': { hub: 1 },
  'Cultural Power': { culture: 1 },
  'Quarantined World': { noOffworld: 1 },
  'Out of Contact': { noOffworld: 1, noStarport: 1 },
  'Minimal Contact': { oneStarport: 1 },
  'Freak Geology': { erodeMul: 0.8, riftN: 1, tepuiN: 4, spireN: 10, lipN: 2 },
  'Seismic Instability': { riftN: 3, quakeMul: 1.5 },
  'Badlands World': { erodeMul: 1.9, talus: 15 },
  'Desert World': { erodeMul: 0.75 },
  'Terraform Failure': { erodeMul: 1.2 }
};

WM.Tags.compile = function (P) {
  var tx = { sites: {}, flags: {}, erodeMul: 1, talus: 0, quakeMul: 1, riftN: 0, tepuiN: 0, spireN: 0, lipN: 0 };
  (P.tags || []).forEach(function (t) {
    var x = WM.Tags.X[t]; if (!x) return;
    for (var k in x) {
      var v = x[k];
      if (k === 'sites') v.forEach(function (s) { tx.sites[s.id] = Math.max(tx.sites[s.id] || 0, s.n); });
      else if (k === 'erodeMul') tx.erodeMul *= v;
      else if (k === 'riftN' || k === 'tepuiN' || k === 'spireN' || k === 'lipN') tx[k] += v;
      else if (k === 'quakeMul' || k === 'talus') tx[k] = Math.max(tx[k], v);
      else tx.flags[k] = v;
    }
  });
  return (P.tx = tx);
};

/* ---------- landmarks and city roles (runs after the cities exist, before transport) ---------- */
WM.Tags.place = function (W, P, rng) {
  var g = W.grid, N = g.N, tx = P.tx || WM.Tags.compile(P), F = tx.flags, cities = W.cities || [], marks = W.landmarks = [], k;
  W.megaworks = []; // W.fixedRc may already hold remnant roads from the WWN site tags
  var datum = W.datum || 0, cellKm = Math.sqrt(g.totalArea / N);
  var lang = W.cultures && W.cultures[0] ? W.cultures[0].lang : null, oldRng = lang ? lang.rng : null;
  if (lang) lang.rng = rng;
  var nm = function () { return lang ? lang.name() : WM.Perilous.placeName(rng); };
  var isLand = function (c) { return (W.elev[c] > 0 || !P.hasOceans) && !WM.isLake(W.lake[c]) && W.ice[c] !== 2; };
  var starCities = function () { return cities.filter(function (c) { return c.roles.some(function (r) { return /starport/.test(r); }); }); };
  var role = function (c, r) { if (c && c.roles.indexOf(r) < 0) c.roles.push(r); };
  var nearestCity = function (cell) { var b = null, bd = 1e9; cities.forEach(function (c) { var d = g.gc(c.cell, cell); if (d < bd) { bd = d; b = c; } }); return b; };
  var mark = function (id, kind, name, cell, text, tag) { marks.push({ id: id, kind: kind, name: name, cell: cell, text: text, tag: tag }); };

  // distance (km) to the nearest city, computed once and only if a location-driven tag asks for it
  var cd = null;
  var cityDist = function () {
    if (cd) return cd; cd = new Float32Array(N).fill(6000);
    var vs = cities.map(function (c) { return [g.x[c.cell], g.y[c.cell], g.z[c.cell]]; });
    if (vs.length) for (var q = 0; q < N; q++) { var bd = -1, x = g.x[q], y = g.y[q], z = g.z[q]; for (var v = 0; v < vs.length; v++) { var d = x * vs[v][0] + y * vs[v][1] + z * vs[v][2]; if (d > bd) bd = d; } cd[q] = Math.acos(WM.clamp(bd, -1, 1)) * g.R; }
    return cd;
  };
  var slopeAt = function (c) { return WM.Geology.slopeAt(W, c); };
  // greedy best-n placement of a score field with a minimum spacing
  var pick = function (n, score, sepKm) {
    var cand = [];
    for (var q = 0; q < N; q++) { if (!isLand(q)) continue; var s = score(q); if (s > 0.02) cand.push([s * (0.8 + 0.4 * rng()), q]); }
    cand.sort(function (a, b) { return b[0] - a[0]; });
    var out = [];
    for (var j = 0; j < cand.length && out.length < n; j++) if (out.every(function (o) { return g.gc(o, cand[j][1]) > sepKm; })) out.push(cand[j][1]);
    return out;
  };
  var coast = function (q) { return W.distSea[q] < cellKm * 1.6; };
  var DEF = {
    holy: function (q) { var d = cityDist()[q], hi = W.elev[q] - datum; return (0.35 * WM.smooth(500, 3000, hi) + 0.25 * (W.river[q] ? 1 : 0) + 0.2 * (coast(q) ? 1 : 0) + 0.2) * WM.gauss(d - 350, 380) * (W.habitability[q] > 0.02 ? 1 : 0.4); },
    resort: function (q) { return coast(q) ? WM.gauss(W.tempAnn[q] - 24, 9) * WM.clamp(1 - slopeAt(q) / 25, 0, 1) * (cityDist()[q] > 50 ? 1 : 0.4) * (cityDist()[q] < 800 ? 1 : 0.3) : 0; },
    penal: function (q) { return WM.smooth(300, 1500, cityDist()[q]) * (coast(q) ? 1 : 0.55) * (1 - 0.5 * WM.gauss(W.tempAnn[q] - 15, 25)); },
    camps: function (q) { return WM.gauss(cityDist()[q] - 130, 90) * WM.clamp(1 - slopeAt(q) / 20, 0, 1) * (W.precipAnn[q] > 200 ? 1 : 0.4); },
    vault: function (q) { return WM.smooth(500, 2000, cityDist()[q]) * (0.4 + 0.6 * WM.smooth(700, 3000, W.elev[q] - datum)); },
    mandate: function (q) { return W.habitability[q] * WM.gauss(W.elev[q] - datum - 250, 500) * (cityDist()[q] > 120 ? 1 : 0.3) * WM.clamp(1 - slopeAt(q) / 15, 0, 1); },
    academy: function (q) { return WM.gauss(cityDist()[q] - 260, 160) * (0.3 + W.habitability[q]); },
    range: function (q) { return (1 - WM.smooth(200, 700, W.precipAnn[q])) * WM.clamp(1 - slopeAt(q) / 12, 0, 1) * WM.gauss(cityDist()[q] - 450, 260); },
    contraband: function (q) { return W.habitability[q] * WM.gauss(cityDist()[q] - 500, 320); },
    cordon: function (q) { return WM.gauss(cityDist()[q] - 140, 70) * (W.habitability[q] > 0.1 ? 1 : 0.4); }
  };
  var TEXT = {
    holy: ['Shrine of ', 'Pilgrims converge here from every province; the roads leading to it are among the busiest and best kept.'],
    resort: ['Resort coast of ', 'Warm shallows, beaches and pleasure-towns serving visitors from across the sector.'],
    penal: ['Penal colony of ', 'A prison settlement placed where escape is hardest: remote, harsh, and far from any city.'],
    camps: ['Refugee camps at ', 'Displaced people crowd the fringe of the nearest city, short of land, work and clean water.'],
    vault: ['Sealed vault of ', 'Something terrible is locked away here. The roads stop well short, by design.'],
    mandate: ['Mandate base at ', 'A Terran Mandate installation on stable ground, perhaps still drawing power.'],
    academy: ['Academy of ', 'A secluded campus where psychics are trained, away from frightened neighbours.'],
    range: ['Restricted range at ', 'A closed proving ground in empty arid country; the authorities say nothing happens here.'],
    contraband: ['Contraband works at ', 'The source of an export that is illegal or abhorrent elsewhere, kept well away from the cities.'],
    cordon: ['Plague cordon at ', 'Soldiers hold a perimeter around a stricken district; the dead do not stay down.']
  };
  Object.keys(tx.sites).forEach(function (id) {
    var n = tx.sites[id], cells = [];
    if (id === 'archive' || id === 'agency') { // sited in the capital region, beside the starport
      var base = id === 'archive' ? cities[0] : (starCities()[0] || cities[0]);
      if (base) { cells = [base.cell]; role(base, id === 'archive' ? 'Preceptor Archive seat' : 'Perimeter Agency station'); }
      mark(id, 'institution', (id === 'archive' ? 'Archive of ' : 'Agency station at ') + (base ? base.name : nm()), cells[0] !== undefined ? cells[0] : 0, id === 'archive' ? 'The Preceptors keep their centre in the capital, where scholars and students can reach it.' : 'Agents hunting maltech work openly from the starport district.', id);
      return;
    }
    if (id === 'specialty') {
      var dep = (W.deposits || []).filter(function (d) { return d.type === 'exotic'; }).sort(function (a, b) { return b.size - a.size; })[0] || (W.deposits || []).slice().sort(function (a, b) { return b.size - a.size; })[0];
      var sc = dep ? dep.cell : (pick(1, function (q) { return W.habitability[q]; }, 0)[0]);
      if (sc !== undefined) { mark(id, 'resource', 'Source of the ' + nm() + ' trade', sc, 'The prized product is made or gathered here, and the roads and ports around it are built for it.', id); var nc0 = nearestCity(sc); if (nc0) { role(nc0, 'specialty trade'); nc0.attract = (nc0.attract || 1) * 1.6; } }
      return;
    }
    cells = pick(n, DEF[id], id === 'camps' || id === 'cordon' ? 120 : 700);
    cells.forEach(function (c) {
      var base = nm(), t = TEXT[id]; mark(id, id === 'holy' ? 'holy' : 'site', t[0] + base, c, t[1], id);
      var nc = nearestCity(c);
      if (id === 'holy' && nc) { role(nc, 'pilgrim gateway'); nc.attract = (nc.attract || 1) * 2.2; }
      if (id === 'resort' && nc && g.gc(nc.cell, c) < 500) { role(nc, 'resort'); nc.attract = (nc.attract || 1) * 1.4; }
    });
  });

  // legacy terrain features from the Worlds Without Number table: a collapsed megastructure (pit) and, sometimes, a megaplex
  (W.legacy || []).forEach(function (l) { if (l.kind === 'pit') mark('pit', 'legacy', 'The Pit of ' + nm(), l.cell, 'A collapsed ancient megastructure left a steep-walled hole about ' + Math.round(l.radius * 2) + ' km across; its rim is ruin, its floor is rumour.', 'Pit'); });
  if (rng.chance(0.3)) { var mp = pick(1, function (q) { return W.habitability[q] * WM.clamp(1 - slopeAt(q) / 8, 0, 1) * (cityDist()[q] > 150 ? 1 : 0.2); }, 0)[0]; if (mp !== undefined) mark('megaplex', 'legacy', 'The Megaplex of ' + nm(), mp, 'The ruin of one vast ancient structure stretches for endless miles across the plain.', 'Megaplex'); }
  // city roles and trade attraction
  var stars = starCities();
  var hubC = stars[0] || cities.filter(function (c) { return /port/.test(c.roles.join(' ')); })[0] || cities[0]; // low-tech hubs are the big harbours
  if (F.hub && hubC) { role(hubC, 'trade hub'); hubC.attract = (hubC.attract || 1) * 2.5; }
  if (F.spaceyard && (stars[0] || cities[0])) { var yc = stars[0] || cities[0]; role(yc, 'orbital spaceyard'); yc.attract = (yc.attract || 1) * 1.8; }
  if (F.culture && cities[0]) { role(cities[0], 'cultural capital'); cities[0].attract = (cities[0].attract || 1) * 1.5; }
  if (F.industrial) {
    var coalNear = function (c) { return (W.deposits || []).some(function (d) { return (d.type === 'coal' || d.type === 'iron') && g.gc(d.cell, c.cell) < 400; }); };
    cities.slice().sort(function (a, b) { return (coalNear(b) ? 1.6 : 1) * b.pop - (coalNear(a) ? 1.6 : 1) * a.pop; }).slice(0, 3).forEach(function (c) { role(c, 'heavy industry'); c.attract = (c.attract || 1) * 1.5; });
  }
  // offworld contact: the Scream, quarantines and closed societies decide who may land
  if (F.noStarport) cities.forEach(function (c) { c.roles = c.roles.filter(function (r) { return !/starport/.test(r); }); });
  else if (F.oneStarport) stars.slice(1).forEach(function (c) { c.roles = c.roles.filter(function (r) { return !/starport/.test(r); }); if (stars[0]) stars[0].roles = stars[0].roles.map(function (r) { return /starport/.test(r) ? 'enclave starport' : r; }); });
  if (F.noOffworld && !F.noStarport) cities.forEach(function (c) { c.roles = c.roles.map(function (r) { return /^starport/.test(r) ? r + ', interdicted' : r; }); });

  // Great Work: the biggest city is tied to a distant one by a road, railway or canal the rest of the network grows around
  if (F.works && cities.length >= 2) {
    var a = cities[0], TL = Math.floor(P.tech), done = false;
    var partners = cities.slice(1, 14).filter(function (c) { var d = g.gc(a.cell, c.cell); return d > 500 && d < 3500; }).sort(function () { return rng() - 0.5; });
    for (var pi = 0; pi < partners.length && !done; pi++) {
      var b = partners[pi], path = WM.Civ.astar(W, a.cell, b.cell);
      if (!path || path.sea || path.cells.length < 6) continue;
      var kinds = ['road']; if (TL >= 2) kinds.push('railway'); if (a.coastal && b.coastal && TL >= 1) kinds.push('canal');
      var kind = rng.pick(kinds), label = kind === 'canal' ? 'Great Canal' : kind === 'railway' ? 'Great Trunk Railway' : 'Great Road', nameW = label + ' of ' + nm();
      if (kind === 'canal') { W.navigable = W.navigable || new Uint8Array(N); path.cells.forEach(function (c) { if (W.elev[c] > 0) W.navigable[c] = Math.max(W.navigable[c], 1); }); }
      else { W.fixedRc = W.fixedRc || new Uint8Array(N); path.cells.forEach(function (c) { W.fixedRc[c] = 3; }); }
      var km = 0; for (k = 1; k < path.cells.length; k++) km += g.gc(path.cells[k - 1], path.cells[k]);
      W.megaworks.push({ kind: kind, name: nameW, a: a.name, b: b.name, cells: path.cells, km: km });
      mark('work', 'work', nameW, path.cells[path.cells.length >> 1], 'The ' + kind + ' ties ' + a.name + ' to ' + b.name + ' over about ' + Math.round(km) + ' km. It was the work of generations, and the trade of two regions now runs along it.', 'Great Work');
      role(a, 'Great Work terminus'); role(b, 'Great Work terminus');
      a.attract = (a.attract || 1) * 1.3; b.attract = (b.attract || 1) * 1.3; done = true;
    }
  }
  if (lang) lang.rng = oldRng;
  return marks;
};
