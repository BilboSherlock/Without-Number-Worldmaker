/* Colonisation history: from planetfall (about three centuries ago in this sector; see WM.Planet.planetfallYears) to the
   present, in five-year steps. One landing founds the first colony; its surveyors find the other sites, which are settled
   over the world's development cycle, nearer ones first.

   Framework: Distant Lights (Kevin Crawford, Sine Nomine Publishing), whose tables and rules of thumb for borderworld
   outposts drive the founding and the early years. The tables below are this tool's own wording of those ideas:
   - an outpost is founded by a PATRON for a PURPOSE (refuelling stop, mine, refuge, garrison, prison, resort, retreat,
     dig, embassy, pirate haven...), and its first government follows from both (viceregency, bureaucracy, kleptocracy...);
   - outposts live on shipped-in food and supplies until local farms and workshops replace them, so a founding is a
     struggle for self-sufficiency, not a growth curve;
   - a worker digs out a fixed value of ore a day (10 / 50 / 100 / 200 credits for common, useful, valuable and precious
     materials), so deposits pull settlers and boom-towns follow strikes;
   - things go wrong in recognisable ways: Accident, Boom, Capture, Expansion, Hazard, Isolation, Pirates, Plague,
     Privation, Raiding, Regression, Strife. Each is rolled yearly against the conditions that make it likely, and each
     leaves a mark on the map and in the record;
   - the patron's grip loosens with distance and neglect, and colonies drift to self-rule.
   The population model is logistic growth toward a carrying capacity set by habitat (climate, soil, water, slope, harbours,
   ore), technology (the colony starts at the patron's TL4 and settles toward the world's TL) and the world's SWN population
   class; immigration at the landing sites, pioneering at the frontier, and daughter colonies fill the land. Native
   peoples, where the world has them, begin already settled and meet the newcomers. Territory, secession and war are
   handled every thirty years by WM.Civ.updatePolities. */
'use strict';
WM.Colony = {};

// d12: why the outpost was founded. w = weight, site = what kind of place suits it
WM.Colony.PURPOSE = [
  { by: ['power', 'corp', 'explorer', 'institute'], k: 'depot', n: 'refuelling stop and supply depot', w: 1.2, site: 'harbour' },
  { by: ['power', 'corp', 'exile', 'institute'], k: 'blacksite', n: 'black site for deeds best done unseen', w: 0.5, site: 'remote' },
  { by: ['despised', 'sect', 'exile'], k: 'refuge', n: 'refuge for a persecuted people', w: 1.0, site: 'remote' },
  { by: ['corp', 'power', 'exile', 'explorer', 'sect'], k: 'mine', n: 'mine on a rich lode', w: 1.8, site: 'ore' },
  { by: ['sect', 'explorer', 'exile', 'despised'], k: 'retreat', n: 'religious retreat', w: 0.7, site: 'scenic' },
  { by: ['corp', 'exile', 'power'], k: 'resort', n: 'pleasure resort and hunting reserve', w: 0.4, site: 'warm coast' },
  { by: ['institute', 'explorer', 'alien', 'corp', 'sect'], k: 'dig', n: 'archaeological forward base', w: 0.6, site: 'ruin' },
  { by: ['power', 'despised', 'corp', 'exile', 'explorer', 'sect', 'institute', 'alien'], k: 'crash', n: 'forced landing that became a home', w: 0.6, site: 'any' },
  { by: ['power', 'corp', 'institute', 'alien'], k: 'garrison', n: 'naval garrison', w: 0.9, site: 'harbour' },
  { by: ['power', 'institute', 'explorer', 'sect', 'alien'], k: 'embassy', n: 'embassy to the natives', w: 0.4, site: 'native' },
  { by: ['exile', 'corp'], k: 'haven', n: 'criminal and pirate haven', w: 0.5, site: 'remote coast' },
  { by: ['power', 'exile', 'corp'], k: 'prison', n: 'prison colony', w: 0.5, site: 'remote' }
];
// d8: who sent them
WM.Colony.PATRON = [
  { k: 'power', n: 'a neighbouring planetary power', gov: ['Viceregency', 'Bureaucracy', 'Viceregency'], tie: 1.0 },
  { k: 'despised', n: 'a despised and hated group', gov: ['Tribal confederacy', 'Mayoralty', 'Theocracy'], tie: 0.3 },
  { k: 'corp', n: 'a far trader or corporation', gov: ['Corporate oligarchy', 'Bureaucracy', 'Technocracy'], tie: 0.9 },
  { k: 'exile', n: 'a pirate, exiled noble or renegade', gov: ['Kleptocracy', 'Hereditary', 'Autocracy'], tie: 0.2 },
  { k: 'explorer', n: 'an explorer or adventurer', gov: ['Mayoralty', 'Technocracy', 'Hereditary'], tie: 0.4 },
  { k: 'sect', n: 'a religious or philosophical sect', gov: ['Theocracy', 'Mayoralty', 'Mandarinate'], tie: 0.5 },
  { k: 'institute', n: 'an educational or scientific institution', gov: ['Technocracy', 'Bureaucracy', 'Republic'], tie: 0.8 },
  { k: 'alien', n: 'an alien species, perhaps now gone', gov: ['Alien polity', 'Technocracy', 'Bureaucracy'], tie: 0.5 }
];
// governments a self-ruling colony drifts toward, by what it started as
WM.Colony.INDEP = { 'Viceregency': ['Republic', 'Monarchy', 'Military junta', 'Mayoralty'], 'Bureaucracy': ['Republic', 'Technocracy', 'Military junta'], 'Corporate oligarchy': ['Corporate oligarchy', 'Republic', 'Technocracy'],
  'Kleptocracy': ['Autocracy', 'Military junta', 'Monarchy'], 'Hereditary': ['Monarchy', 'Feudal'], 'Mayoralty': ['Republic', 'City-state', 'Mayoralty'], 'Technocracy': ['Technocracy', 'Republic'], 'Theocracy': ['Theocracy', 'Mandarinate'], 'Tribal confederacy': ['Tribal confederacy', 'Feudal', 'Monarchy'] };
// value of a day's work at a deposit (Distant Lights extraction tiers, credits)
WM.Colony.ORE_DAY = { copper: 50, gold: 100, iron: 10, nickel: 100, tin: 50, diamond: 100, coal: 10, oil: 50, salt: 10, bauxite: 50, uranium: 100, geothermal: 50, rareearth: 100, ice: 10, exotic: 200, helium3: 100 };
// carrying-capacity density by technology (people per km2 at full habitability, before the world's own scaling)
WM.Colony.DENS = [2, 12, 50, 140, 260, 520];

WM.Colony.simulate = function (S) {
  var W = S.W, P = S.P, rng = S.rng, g = W.grid, N = g.N, i, k, j, log = S.log, hab = S.hab, present = S.present, alien = S.alien;
  var years = P.historyYears || 300, start = present - years, dt = 5, cellKm = Math.sqrt(g.totalArea / N);
  S.founded = start;
  var pop = S.pop, cult = S.cult, owner = S.owner, cultures = S.cultures, polities = S.polities, ruins = S.ruins;
  var densAt = function (tl) { var a = Math.floor(WM.clamp(tl, 0, 5)), b = Math.min(5, a + 1), t = WM.clamp(tl, 0, 5) - a; return WM.lerp(WM.Colony.DENS[a], WM.Colony.DENS[b], t); };
  var natives = alien || !!(P.fx && P.fx.primitiveAliens);
  var simTarget = S.target > 0 ? S.target : 30000;
  var TLfinal = alien ? Math.min(P.tech, 3) : P.tech;

  /* ---- habitat and capacity ---- */
  var Kb = new Float32Array(N), Ksum = 0, landCells = [];
  for (i = 0; i < N; i++) { Kb[i] = Math.pow(hab[i], 1.5) * g.area[i]; if (Kb[i] > 0) { Ksum += Kb[i]; landCells.push(i); } }
  if (Ksum <= 0) { S.cityCache = []; return; }
  // capacity: K_i = Kb_i * kscale * tf, where tf = density(now) / density(final tech) is 1 at the end, so the capacities sum to 1.5 times the SWN class
  var kscale = WM.clamp(1.5 * simTarget / Ksum, 1e-9, 1e9);
  var ore = new Float32Array(N); // value of ore within reach of a cell (credits per worker-day, best deposit)
  (W.deposits || []).forEach(function (d) { var v = (WM.Colony.ORE_DAY[d.type] || 10) * (0.6 + 0.4 * d.size); ore[d.cell] = Math.max(ore[d.cell], v); for (var kk = 0; kk < 8; kk++) { var jj = g.nbr[d.cell * 8 + kk]; if (jj >= 0) ore[jj] = Math.max(ore[jj], v * 0.5); } });
  var coast = new Uint8Array(N); for (i = 0; i < N; i++) coast[i] = W.distSea[i] < cellKm * 1.4 && W.elev[i] > 0 ? 1 : 0;
  var WK = new Float64Array(8), Kfloor = new Float32Array(N); // Kfloor: a landing site always supports its founders
  // urban potential: harbours, river towns and ore camps support far more people than their own fields (trade feeds them), more so with technology
  var urb = new Float32Array(N); for (i = 0; i < N; i++) { if (hab[i] > 0.15) urb[i] = (coast[i] ? 0.7 : 0) + (W.river[i] >= 3 ? 0.5 : W.river[i] > 0 ? 0.25 : 0) + Math.min(0.8, ore[i] / 150) + (W.navigable && W.navigable[i] ? 0.2 : 0); }
  var dev = new Float32Array(N); // infrastructure and cultivated land (0..1): irrigation, roads, farms, workshops
  var lastHit = new Int16Array(N); // years since a disaster struck, to damp repeats

  /* ---- technology: the colony starts at the patron's TL4 and settles toward the world's TL ---- */
  var tlTau = 45 + 25 * rng(), regress = 0, regressEnd = 0, isolated = false, isoEnd = 0;
  var tlAt = function (age) {
    if (alien) return WM.lerp(Math.min(1, TLfinal), TLfinal, WM.smooth(0, years, age));
    var t0 = 4, tgt = TLfinal;
    var base = tgt >= 4 ? t0 + (tgt - t0) * WM.smooth(40, years, age) : tgt + (t0 - tgt) * Math.exp(-age / tlTau);
    return WM.clamp(base - (regress > 0 ? regress : 0), 0, 5);
  };

  /* ---- natives: already settled, tribal, spread over the habitable land ---- */
  var nativeCults = [];
  if (natives) {
    var nNat = alien ? rng.int(3, 6) : rng.int(2, 4), seeds = [];
    for (k = 0; k < nNat; k++) { var sc0 = landCells[Math.floor(rng() * landCells.length)]; if (hab[sc0] < 0.1) { k--; if (seeds.length > 40) break; continue; } seeds.push(sc0); }
    seeds.forEach(function (s) { var cu = S.newCulture(-1, s); cu.native = true; cu.name += alien ? '' : ' (native)'; nativeCults.push(cu.id); });
    var NK = alien ? 0.6 : 0.25, ntl = Math.min(P.tech, 2);
    landCells.forEach(function (c) {
      var bd = 1e9, bi = 0; seeds.forEach(function (s, n) { var d = g.gc(s, c); if (d < bd) { bd = d; bi = n; } });
      if (hab[c] > 0.05) { pop[c] = Kb[c] * (alien ? kscale * 0.7 : densAt(ntl) * 0.5) * NK * (0.7 + 0.6 * rng()) + 1; cult[c] = nativeCults[bi]; }
    });
    seeds.forEach(function (s, n) { S.newPolity(s, nativeCults[n], start, alien ? 'Alien polity' : 'Tribal confederacy'); });
  }

  /* ---- landing sites: purpose, patron, place ---- */
  var cls = S.popKey, nSites = alien ? (P.fx && P.fx.primitiveAliens ? 1 : rng.int(0, 2)) : cls === 'failed' || cls === 'outpost' ? 1 : cls === 'small' ? rng.int(1, 2) : cls === 'millions' ? rng.int(2, 3) : cls === 'hundreds' ? rng.int(3, 5) : rng.int(4, 8);
  if (alien && !natives) nSites = 0;
  if (!alien && nSites < 1) nSites = 1;
  var sites = [], tags = P.tags || [], hasTag = function (t) { return tags.indexOf(t) >= 0; };
  var sepKm = Math.max(600, 0.12 * g.R * 2 * Math.PI / (nSites + 1));
  var depot = function (cell) { return coast[cell] || W.river[cell] > 0 ? 1 : 0.35; };
  var siteScore = function (purpose, c) {
    var s = hab[c]; if (s < 0.06 && purpose.site !== 'ore') return 0;
    switch (purpose.site) {
      case 'harbour': return s * (coast[c] ? 1.6 : 0.2);
      case 'ore': return (ore[c] > 0 ? 0.3 + Math.sqrt(ore[c]) : 0) * (0.2 + s);
      case 'remote': return s * WM.smooth(500, 3000, W.distSea[c] + 800 * (1 - hab[c])) * 0.6 + 0.1 * s;
      case 'remote coast': return s * (coast[c] ? 1 : 0.1) * (1 - 0.6 * hab[c]);
      case 'warm coast': return coast[c] ? s * WM.gauss(W.tempAnn[c] - 24, 8) : 0;
      case 'scenic': return s * (0.3 + 0.7 * WM.smooth(500, 2500, W.elev[c])) * (W.river[c] ? 1.3 : 1);
      case 'ruin': return (ruins.some(function (r) { return g.gc(r.cell, c) < 300; }) || (W.poi || []).some(function (p) { return p.kind === 'ruin' && g.gc(p.cell, c) < 300; })) ? s + 0.3 : s * 0.1;
      case 'native': return natives && pop[c] > 20 ? s : s * 0.05;
      default: return s * depot(c);
    }
  };
  for (k = 0; k < nSites; k++) {
    var purpose = null, pw = WM.Colony.PURPOSE.map(function (p) { return p.w * (p.k === 'embassy' && !natives ? 0 : 1) * (p.k === 'mine' && !(W.deposits || []).length ? 0.1 : 1); }), tot = pw.reduce(function (a, b) { return a + b; }, 0), r = rng() * tot;
    for (j = 0; j < pw.length; j++) { r -= pw[j]; if (r <= 0) { purpose = WM.Colony.PURPOSE[j]; break; } }
    purpose = purpose || WM.Colony.PURPOSE[7];
    if (k === 0 && cls !== 'billions' && cls !== 'hundreds' && !alien && rng.chance(0.55)) purpose = WM.Colony.PURPOSE[rng.pick([0, 2, 3, 7, 8])]; // the first landing is usually the ordinary kind
    var best = -1, bs = 0;
    for (var tr = 0; tr < 500; tr++) {
      var c0 = landCells[Math.floor(rng() * landCells.length)];
      if (sites.some(function (s) { return g.gc(s.cell, c0) < sepKm; })) continue;
      var sc = siteScore(purpose, c0) * (0.7 + 0.6 * rng());
      if (sc > bs) { bs = sc; best = c0; }
    }
    if (best < 0) continue;
    var allowed = WM.Colony.PATRON.filter(function (pt) { return purpose.by.indexOf(pt.k) >= 0; }), patron = rng.pick(allowed.length ? allowed : WM.Colony.PATRON), gov = rng.pick(patron.gov);
    // the survey sites are mostly the planetfall patron's own charters; a purpose it would not pursue goes to another
    // party, licensed through the planetfall port
    var org = sites[0];
    if (org && (allowed.indexOf(org.patron) >= 0 || rng.chance(0.6))) { patron = org.patron; gov = rng.chance(0.7) ? org.gov : rng.pick(patron.gov); }
    if (hasTag('Megacorps')) { patron = WM.Colony.PATRON[2]; gov = 'Corporate oligarchy'; }
    if (P.gov && k === 0) gov = P.gov;
    // Planetfall founds the first colony; the surveyors it sends out find the rest, and those are settled over the
    // world's development cycle: the nearer and better sites in the first decades, the far side of the world generations
    // later (by great-circle distance from planetfall, with the luck of the survey)
    var landYear = start;
    if (org) { var fd = g.gc(org.cell, best) / (Math.PI * g.R), span = Math.min(years * 0.45, 160); landYear = start + Math.round(Math.max(6, span * WM.clamp(0.08 + 0.92 * Math.pow(fd, 0.8) * (0.55 + 0.9 * rng()), 0.05, 1))); landYear = start + Math.ceil((landYear - start) / dt) * dt; } // (on the five-year steps, when it lands)
    sites.push({ cell: best, purpose: purpose, patron: patron, gov: gov, year: landYear, landed: false, origin: !org,
      p0: Math.max(30, Math.round(simTarget * (cls === 'outpost' || cls === 'failed' ? 0.2 : 0.006) * (0.6 + 0.8 * rng()) / Math.max(1, nSites))), indep: 0, hold: patron.tie }); // founding parties are sized so the land fills by about the two-hundredth year
  }
  if (!sites.length && !alien) { var fb = landCells.sort(function (a, b) { return hab[b] - hab[a]; })[0]; sites.push({ cell: fb, purpose: WM.Colony.PURPOSE[7], patron: WM.Colony.PATRON[0], gov: 'Viceregency', year: start, landed: false, p0: Math.max(30, simTarget * 0.002), indep: start + 80, hold: 1, origin: true }); }
  sites.forEach(function (s) { if (!s.indep) s.indep = s.year + rng.int(30, 140); }); // the patron's grip lapses a generation or three after landing
  S.sites = sites.map(function (s) { return s.cell; });
  S.founders = sites.map(function (s) { return { cell: s.cell, year: s.year, purpose: s.purpose.n, patron: s.patron.n, gov: s.gov, independence: s.indep, planetfall: !!s.origin }; });
  S.planetfall = sites.length ? { cell: sites[0].cell, year: sites[0].year } : null;
  // a small world's few landing sites must be able to hold their founders; on a big world the founders spread out like anyone else
  if (cls === 'outpost' || cls === 'failed' || cls === 'small') sites.forEach(function (s) { Kfloor[s.cell] = Math.max(Kfloor[s.cell], Math.max(60, 2.5 * s.p0, (cls === 'small' ? simTarget * 0.3 : simTarget) / sites.length)); });
  var siteCult = {}, sitePol = {};

  /* ---- bookkeeping ---- */
  var cityCache = S.cityCache || [], lastPol = start, wars = S.war || 0;
  var nameNear = function (c) { return WM.Civ.nearestCityName(cityCache, g, c); };
  var failYear = P.population === 'failed' || cls === 'failed' ? rng.int(start + 60, present - 40) : 1e9;
  var tombYear = P.tomb && !(P.popTarget > 0) ? rng.int(Math.max(start + 100, present - 250), present - 15) : 1e9;
  var doomNext = P.doom ? start + rng.int(80, 160) : 1e9;
  var mile = { 1000: false, 1e4: false, 1e5: false, 1e6: false, 1e7: false, 1e8: false, 1e9: false };
  var pickPop = function (minPop, bias) { // a populated cell, weighted toward big ones (bias 1) or uniform (bias 0)
    var tries = 0; while (tries++ < 200) { var q = landCells[Math.floor(rng() * landCells.length)]; if (pop[q] >= (minPop || 100) && (bias === 0 || rng() < Math.min(1, Math.pow(pop[q] / (maxPop || 1), 0.4)))) return q; } return -1;
  }, maxPop = 1;
  var hit = function (cell, radiusKm, frac, minFrac) { // damage everyone within a radius, falling off with distance
    var ry = Math.ceil(radiusKm / g.dyKm) + 1, cy = Math.floor(cell / g.W), cx = cell % g.W, lost = 0, before = 0;
    for (var yy = cy - ry; yy <= cy + ry; yy++) { if (yy < 0 || yy >= g.H) continue; var rx = Math.min(g.W >> 1, Math.ceil(radiusKm / g.dxKm[yy]) + 1);
      for (var xx = cx - rx; xx <= cx + rx; xx++) { var q = g.idx(xx, yy); if (pop[q] <= 0) continue; var d = g.gc(cell, q); if (d > radiusKm) continue; var f = (minFrac || 0) + (frac - (minFrac || 0)) * (1 - d / radiusKm); before += pop[q]; lost += pop[q] * f; pop[q] *= 1 - f; } }
    return before > 0 ? lost / before : 0; // the share of the people in reach who died
  };
  var activeSites = function () { return sites.filter(function (s) { return s.landed; }); };

  /* ---- the years ---- */
  var TLnow = tlAt(0), isoYears = 0, tlBand = Math.round(TLnow);
  var pop0 = 0; for (i = 0; i < N; i++) pop0 += pop[i]; sites.forEach(function (s) { pop0 += s.p0; }); Object.keys(mile).forEach(function (m) { if (+m <= pop0 * 1.5) mile[m] = true; }); // skip milestones the founders already exceed
  /* ---- the settlement layer (settle.js): towns, harvests, trade, disease, faith, states and war ---- */
  var urbF = 0;
  var X = { cellKm: cellKm, ore: ore, coast: coast, dev: dev, urb: urb, simTarget: simTarget, loreScale: 1, TL: function () { return TLnow; }, urbF: function () { return urbF; },
    nameNear: function (c) { return nameNear(c); }, newPolity: S.newPolity, isolatedNow: function () { return isolated; },
    atWarNear: function (c) { var o = owner[c]; return o >= 0 && polities[o] && polities[o].atWar; } };
  var Z = WM.Settle.create(S, X); S.Z = Z; W._emergentWars = true;
  nameNear = function (c) { return Z.nearestName(c); };
  polities.forEach(function (p) { // peoples that were here before the landings: a faith and a seat each
    var f = Z.newFaith(p.capital, start, 'ancestral', p.culture), st = Z.found(p.capital, start, p.culture, f.id, 0, { site: true }); st.name = p.capName; st.owner = p.id; st.flags.capital = true;
  });
  for (var year = start; year <= present; year += dt) {
    var age = year - start; TLnow = tlAt(age); S.TLnow = TLnow;
    if (isolated && year >= isoEnd) { isolated = false; log.push({ year: year, text: 'Contact is restored after ' + isoYears + ' years of isolation. The colony has gone its own way in that time.' }); }
    if (regress > 0 && year >= regressEnd) { regress = Math.max(0, regress - 0.15 * dt / 5); }
    var tlNowBand = Math.round(TLnow);
    if (tlNowBand !== tlBand && age >= 20) { var TLN = WM.SWN.TECH.filter(function (t) { return t.key === tlNowBand; })[0]; log.push({ year: year, text: tlNowBand > tlBand ? 'Industry and learning reach TL' + tlNowBand + (TLN ? ' (' + TLN.note.toLowerCase() + ').' : '.') : 'Technology slips to TL' + tlNowBand + (TLN ? ' (' + TLN.note.toLowerCase() + '): skills and spare parts are lost faster than they are made.' : '.'), tech: true }); tlBand = tlNowBand; }
    var totalNow = 0; maxPop = 1; for (i = 0; i < N; i++) { totalNow += pop[i]; if (pop[i] > maxPop) maxPop = pop[i]; }

    /* landings and immigration from the patron */
    sites.forEach(function (s) {
      if (!s.landed && year >= s.year) {
        // a survey colony's people come from planetfall (a culture of its own in time, but descended from the first one), and
        // up to half its founding party leaves the first colony to go there
        var o0 = sites[0], fromO = !s.origin && o0.landed && siteCult[o0.cell] !== undefined, moved = 0;
        if (fromO) { moved = Math.min(s.p0 * 0.5, Math.max(0, pop[o0.cell] - 2 * o0.p0) * 0.3); pop[o0.cell] -= moved; }
        s.landed = true; var cu = S.newCulture(fromO ? siteCult[o0.cell] : -1, s.cell); siteCult[s.cell] = cu.id; cult[s.cell] = cu.id;
        var pl = S.newPolity(s.cell, cu.id, year, s.gov); pl.colonial = true; pl.patron = s.patron.n; pl.purpose = s.purpose.n; pl.indepYear = s.indep; sitePol[s.cell] = pl.id; owner[s.cell] = pl.id;
        pop[s.cell] += s.p0 * (alien ? 0.2 : 1);
        var kindText = s.purpose.k === 'mine' && ore[s.cell] > 0 ? 'to work a ' + (ore[s.cell] >= 200 ? 'precious' : ore[s.cell] >= 100 ? 'valuable' : ore[s.cell] >= 50 ? 'useful' : 'common') + ' lode' : 'as a ' + s.purpose.n;
        if (s.origin) log.push({ year: year, cell: s.cell, text: 'PLANETFALL: a party sent by ' + s.patron.n + ' lands ' + kindText + ' and founds ' + pl.capName + ' (' + s.gov + '), the first colony. Its surveyors begin mapping the world for further sites.', founding: true, planetfall: true });
        else log.push({ year: year, cell: s.cell, text: (fromO ? 'Following the ' + nameNear(o0.cell) + ' survey, ' : '') + (s.patron === o0.patron ? 'a charter party' : 'a party sent by ' + s.patron.n) + (fromO && moved > 0 ? ', with settlers from ' + nameNear(o0.cell) + ',' : '') + ' founds ' + pl.capName + ' ' + kindText + ' (' + s.gov + ').', founding: true });
        var fa = Z.faithFor(s.patron.k, cu.id, s.cell, year), st0 = Z.found(s.cell, year, cu.id, fa.id, s.p0, { site: true, purpose: s.purpose.k }); st0.name = pl.capName; st0.owner = pl.id; st0.flags.capital = true;
      }
    });
    var supplied = !isolated;
    activeSites().forEach(function (s) { if (cls === 'outpost' || cls === 'failed' || cls === 'small') return; var a = year - s.year; Kfloor[s.cell] = (3 * s.p0 + 60) * Math.exp(-a / 70) * (supplied ? 1 : 0.6); }); // shipped-in supplies carry a landing party until its own fields do
    activeSites().forEach(function (s) {
      var a = year - s.year, flow = s.p0 * 0.06 * Math.exp(-a / 70) * (supplied ? 1 : 0) * (1 + ore[s.cell] / 200) * (s.purpose.k === 'prison' || s.purpose.k === 'refuge' ? 0.5 : 1);
      if (flow > 0) pop[s.cell] += flow * dt; // colonists, workers and cargo arrive in the patron's ships
    });

    /* growth toward carrying capacity: shipped-in food gives way to local farms (dev) */
    urbF = 1.5 * WM.smooth(0.8, 3.5, TLnow); var tf = densAt(TLnow) / densAt(TLfinal), early = Math.exp(-age / 55), rr = (0.022 + 0.012 * early) * dt;
    for (i = 0; i < N; i++) {
      var pi0 = pop[i]; if (pi0 <= 0) continue;
      var Ki = Math.max(Kfloor[i], Kb[i] * kscale * tf * (0.55 + 0.6 * dev[i]) * Z.kmul[i] * (0.6 + 0.4 * Z.fMean[Z.cc[i]]) + 2), ert = Math.exp(Math.min(rr, 2));
      pop[i] = Ki * pi0 * ert / (Ki + pi0 * (ert - 1)); // exact logistic step: stable however large the step
      if (pop[i] < 1) pop[i] = 0;
      var press = pop[i] / Ki; dev[i] = WM.clamp(dev[i] + 0.012 * dt * (press > 0.1 ? 1 : 0) * (0.5 + 0.5 * tf) - (press < 0.02 ? 0.01 * dt : 0), 0, 1);
      if (lastHit[i] > 0) lastHit[i] = Math.max(0, lastHit[i] - dt);
    }

    /* migration and frontier pioneering: pressure at home pushes people toward empty, habitable, watered, ore-bearing country */
    var nb = pop.slice();
    for (i = 0; i < N; i++) {
      if (pop[i] < 3) continue; // (capacity, not an absolute head-count, decides whether a place sends people out)
      var Kc = Math.max(Kfloor[i], Kb[i] * kscale * tf * (0.55 + 0.6 * dev[i]) * Z.kmul[i] + 2), pr = WM.clamp(pop[i] / Kc, 0, 1.6);
      if (pr < 0.03 && Z.stress[i] < 0.02) continue;
      var out = pop[i] * 0.1 * Math.min(1, pr * 1.8) * (dt / 5) * (1 + 2.5 * Z.stress[i]), ws = 0, wk = WK; WK.fill(0);
      for (k = 0; k < 8; k++) {
        j = g.nbr[i * 8 + k]; if (j < 0 || hab[j] <= 0.02) continue;
        var Kj = Math.max(Kfloor[j], Kb[j] * kscale * tf * (0.55 + 0.6 * dev[j]) * Z.kmul[j] + 2), room = pop[j] < Kj ? 1 : 0.15;
        wk[k] = hab[j] * (W.river[j] ? 1.4 : 1) * (coast[j] ? 1.15 : 1) * (1 + ore[j] / 150) * room; ws += wk[k];
      }
      if (ws <= 0) continue;
      nb[i] -= out;
      for (k = 0; k < 8; k++) {
        if (!wk[k]) continue; j = g.nbr[i * 8 + k]; var mv = out * wk[k] / ws;
        if (pop[j] < 50 && cult[j] !== cult[i]) cult[j] = cult[i];
        else if (natives && cult[j] !== cult[i] && pop[j] >= 50 && cult[j] >= 0 && cultures[cult[j]] && cultures[cult[j]].native && rng.chance(0.08)) nb[j] *= 0.985; // newcomers crowd out natives at the margins
        nb[j] += mv;
      }
      // pioneers: where the next cell is empty, good land and free for the taking, a steady trickle of families goes first, so the
      // frontier advances about a cell in ten to fifteen years instead of waiting for pressure to build
      for (k = 0; k < 8; k++) {
        j = g.nbr[i * 8 + k]; if (j < 0 || hab[j] < 0.08) continue;
        var Kj2 = Math.max(Kfloor[j], Kb[j] * kscale * tf * Z.kmul[j] + 2); if (pop[j] > 0.35 * Kj2) continue;
        var pf = Math.min(0.12 * pop[i] * Math.min(1, pr * 3) * Math.sqrt(hab[j]) * (dt / 5), 0.4 * Kj2);
        if (pf > 0.05) { nb[j] += pf; nb[i] -= pf; if (pop[j] < 50 && cult[j] !== cult[i]) cult[j] = cult[i]; }
      }
    }
    // daughter colonies: sea- and air-borne hops to good country not yet settled; reach grows with technology
    var nHop = alien ? (rng.chance(0.2) ? 1 : 0) : P.population === 'outpost' ? 0 : Math.round(dt / 5 * (TLnow >= 3 ? 1.2 : TLnow >= 1.5 ? 0.6 : 0.25) * (1 + totalNow / simTarget * 2) * (1 + 1.2 * Math.max(0, Math.log10(simTarget / 2e5)))); // bigger worlds are settled from many fronts at once
    for (var hn = 0; hn < nHop; hn++) {
      var src = landCells[Math.floor(rng() * landCells.length)];
      if (hab[src] < 0.25 || pop[src] > 10) continue;
      var from = pickPop(400, 1); if (from < 0) continue;
      var dkm = g.gc(from, src), reach = 400 + 700 * TLnow + (coast[from] ? 800 : 0);
      if (dkm > reach || (W.elev[from] > 0 && !coast[from] && dkm > 1200 && TLnow < 3)) continue;
      nb[src] += Math.min(pop[from] * 0.05, 2000 + totalNow * 0.002); nb[from] -= Math.min(pop[from] * 0.05, 2000 + totalNow * 0.002); cult[src] = cult[from];
    }
    pop = nb; S.pop = pop;
    S.isolated = isolated; Z.step(year, dt, TLnow, !isolated, totalNow);
    var pc = 0, tp = 0; for (i = 0; i < N; i++) if (pop[i] > 0) { pc++; tp += pop[i]; }
    (S.trace = S.trace || []).push({ year: year, pop: tp, cells: pc, towns: Z.living().length, tl: Math.round(TLnow * 100) / 100 });

    /* ---- events: the Distant Lights list, plus the world's tags ---- */
    var yrs = dt, ev = function (rate) { return rng() < 1 - Math.pow(1 - rate, yrs); };
    var total = 0; maxPop = 1; for (i = 0; i < N; i++) { total += pop[i]; if (pop[i] > maxPop) maxPop = pop[i]; }
    if (total > 0) {
      // milestones
      Object.keys(mile).forEach(function (m) { if (!mile[m] && total >= +m && +m <= simTarget * 1.2) { mile[m] = true; var big = pickPop(0, 1); log.push({ year: year, cell: big >= 0 ? big : undefined, text: 'The colony passes ' + WM.fmtNum(+m) + ' inhabitants' + (+m >= 1e5 ? '; ' + nameNear(big >= 0 ? big : sites[0].cell) + ' has become a real city.' : '.'), milestone: true }); } });
      // Accident: failed tech or judgment nearly wipes out a settlement
      if (TLnow >= 2.5 && ev(0.006)) { var ca = pickPop(500, 1); if (ca >= 0) { var lostA = hit(ca, 110, rng.range(0.15, 0.4), 0.05); TLnow = Math.max(0, TLnow - 0.0); log.push({ year: year, cell: ca, text: 'ACCIDENT: ' + rng.pick(['a reactor failure', 'a dam collapse', 'a refinery fire', 'an atmosphere-plant breach', 'a spike-drive test gone wrong']) + ' at ' + nameNear(ca) + ' kills about ' + Math.round(lostA * 100) + '% of the people around it.' }); } }
      // Boom: a strike or a trade windfall draws newcomers
      if (ev(0.008)) {
        var bc = -1, bv = 0; for (var bt = 0; bt < 60; bt++) { var q = landCells[Math.floor(rng() * landCells.length)]; var v = ore[q] + (coast[q] ? 20 : 0); if (hab[q] > 0.08 && v > bv && pop[q] < 2000 * (1 + totalNow / 1e5)) { bv = v; bc = q; } }
        if (bc >= 0 && bv >= 20) { var gain = Math.max(100, total * 0.01 * (bv / 100 + 0.3)); pop[bc] += gain; dev[bc] = Math.min(1, dev[bc] + 0.3); var near = pickPop(200, 1); if (near >= 0) cult[bc] = cult[near]; log.push({ year: year, cell: bc, text: 'BOOM: ' + (ore[bc] >= 20 ? 'a rich strike' : 'a trade windfall') + ' near ' + nameNear(bc) + ' draws a rush of newcomers.' }); }
      }
      // Expansion: a planned push by the patron, or a refugee wave, swells a settlement
      if (supplied && ev(0.01)) { var ce = pickPop(300, 1); if (ce >= 0) { pop[ce] += total * 0.02; dev[ce] = Math.min(1, dev[ce] + 0.15); log.push({ year: year, cell: ce, text: 'EXPANSION: ' + rng.pick(['a new patron-funded charter', 'refugees from a neighbouring world', 'a recruiting drive', 'a resettlement programme']) + ' brings a surge of settlers to ' + nameNear(ce) + '.' }); } }
      // Hazard: the land bites back, by exposure
      if (W.hazard && ev(0.012)) {
        var ch = pickPop(200, 0), HZ = W.hazards || {}, kinds = ['quake', 'volcano', 'flood', 'cyclone', 'drought', 'wildfire', 'landslide', 'tsunami'].filter(function (kn) { return HZ[kn]; });
        if (ch >= 0 && kinds.length) { var bk = kinds[0], bw = -1; kinds.forEach(function (kn) { var w = HZ[kn][ch] * (0.5 + rng()); if (w > bw) { bw = w; bk = kn; } });
          if (bw > 0.12 && lastHit[ch] === 0) { hit(ch, 140 + 160 * bw, WM.clamp(0.05 + 0.4 * bw, 0.05, 0.5), 0.02); lastHit[ch] = 25; log.push({ year: year, cell: ch, text: 'HAZARD: ' + { quake: 'a great earthquake', volcano: 'a volcanic eruption', flood: 'a catastrophic flood', cyclone: 'a monster cyclone', drought: 'a ruinous drought', wildfire: 'a firestorm', landslide: 'a mountainside collapse', tsunami: 'a tsunami' }[bk] + ' devastates the country around ' + nameNear(ch) + '.', disaster: true }); } }
      }
      // Isolation: long spells without a ship; the patron forgets or cannot come
      if (!isolated && supplied && age > 10 && ev(0.006 * (alien ? 0.3 : 1))) { isolated = true; isoYears = rng.int(10, 45); isoEnd = year + isoYears; log.push({ year: year, text: 'ISOLATION: ' + rng.pick(['a spike-drive ban', 'a patron in collapse', 'a closed lane and a lost beacon', 'a war far away']) + ' cuts the colony off from outside help. No ship lands for about ' + isoYears + ' years.' }); }
      // Pirates: raiders hit the richest harbour a weak colony has
      if (TLnow >= 2.5 && !alien && ev(0.01 * (sites.some(function (s) { return s.purpose.k === 'haven'; }) ? 0.5 : 1))) {
        var cp = -1, bpp = 0; for (var pt = 0; pt < 40; pt++) { var q2 = pickPop(300, 1); if (q2 >= 0 && coast[q2] && pop[q2] > bpp) { bpp = pop[q2]; cp = q2; } }
        if (cp >= 0) { hit(cp, 60, 0.12, 0.02); log.push({ year: year, cell: cp, text: 'PIRATES: raiders strike ' + nameNear(cp) + ', carrying off cargo and captives. The town builds batteries and walls.' }); }
      }
      // Plague, famine and raiding are not rolled here: they arise in the settlement layer from density, trade, harvests and war
      // Regression: the tech base erodes
      if (TLnow >= 1.2 && !alien && ev(0.005)) { regress = 0.4 + rng() * 0.8; regressEnd = year + rng.int(40, 120); log.push({ year: year, text: 'REGRESSION: ' + rng.pick(['the engineers who kept the machines running die without heirs', 'spare parts run out and cannot be made locally', 'a burned archive takes the manuals with it']) + '. The colony slides down a rung of technology.' }); }
      // Strife: civil conflict in an unstable polity
      if (ev(0.008)) { var cs = pickPop(300, 1); if (cs >= 0) { hit(cs, 100, 0.1, 0.02); log.push({ year: year, cell: cs, text: 'STRIFE: ' + rng.pick(['rival factions', 'a labour revolt', 'a coup', 'a succession dispute']) + ' tear at ' + nameNear(cs) + ' in street fighting; the losers are killed or exiled.' }); } }
      // tag and condition events carried over from the older model
      if (year >= failYear && year - dt < failYear) { for (i = 0; i < N; i++) pop[i] *= 0.02; log.push({ year: year, text: rng.pick(['Crop blight and supply failure', 'A plague without cure', 'War between the colony’s founders', 'A catastrophic reactor failure']) + ' dooms the colony. Survivors abandon the settlements.', disaster: true }); }
      if (year >= tombYear && year - dt < tombYear) { for (i = 0; i < N; i++) pop[i] = 0; log.push({ year: year, text: rng.pick(['An engineered plague', 'Orbital bombardment', 'A rogue AI purge', 'Nuclear exchange between the great powers', 'Something no survivor lived to name']) + ' kills every living soul. The cities stand empty.', disaster: true }); }
      if (year >= doomNext) { doomNext = year + rng.int(100, 200); for (i = 0; i < N; i++) pop[i] *= 0.45; log.push({ year: year, text: 'The cyclical doom returns: ' + rng.pick(['the long winter', 'the burning season', 'the great tides', 'the swarm years', 'the seismic purge']) + ' — over half the population dies.', disaster: true }); }
      if (P.seismic && ev(0.04)) { var qc = pickPop(100, 0); if (qc >= 0) { hit(qc, 120, 0.2, 0.03); log.push({ year: year, cell: qc, text: 'A great earthquake strikes ' + nameNear(qc) + '.', disaster: true }); } }
      if (P.decline && year > present - 100) for (i = 0; i < N; i++) pop[i] *= 0.985;
    }

    /* patron's grip: self-rule comes when the patron cannot enforce its will */
    polities.forEach(function (p) {
      if (!p.alive || !p.colonial || p.indepDone) return;
      var st = sites.filter(function (s) { return sitePol[s.cell] === p.id; })[0];
      if (st && year >= p.indepYear - (isolated ? 25 : 0)) {
        p.indepDone = true; p.colonial = false;
        var next = rng.pick(WM.Colony.INDEP[p.gov] || ['Republic', 'Monarchy']), old = p.gov;
        if (next !== old && !(P.gov && polities.indexOf(p) === 0)) { p.gov = next; p.name = rng.pick(WM.GOV_FORMS[next] || ['{X} ' + next]).replace('{X}', cultures[Math.max(0, p.culture)].lang.name()); }
        if (next !== old) log.push({ year: year, cell: p.capital, text: 'The ' + old.toLowerCase() + ' of ' + p.capName + ' ' + rng.pick(['loses its patron’s ear and rules itself', 'declares that it answers to no one', 'sends the last viceroy home']) + ': it becomes the ' + p.name + ' (' + next + ').', independence: true });
        else log.push({ year: year, cell: p.capital, text: p.capName + ' stops waiting on its patron: the ' + old.toLowerCase() + ' carries on as a colony in name only.', independence: true });
      }
    });

    /* polities: territory and secession every thirty years (wars are fought by the settlement layer) */
    if (year - lastPol >= 30 || year + dt > present) {
      lastPol = year;
      var cities = Z.cityList(50);
      cityCache = cities; S.cityCache = cities;
      WM.Civ.updatePolities(W, P, rng, pop, cult, owner, polities, cultures, cities, year, log, S.newPolity, S.newCulture, TLnow, wars, present);
      Z.syncOwners();
    }
  }
  Z.finish();
  // people without a state are an error in the record: if every polity has fallen but people remain, the largest town proclaims one
  var tot2 = 0, bigCell = -1, bigPop = 0; for (i = 0; i < N; i++) { tot2 += pop[i]; if (pop[i] > bigPop) { bigPop = pop[i]; bigCell = i; } }
  if (tot2 > 0 && !polities.some(function (p) { return p.alive; }) && bigCell >= 0) {
    var cuS = cultures[Math.max(0, cult[bigCell])] || S.newCulture(-1, bigCell), plS = S.newPolity(bigCell, cuS.id, present - 20);
    for (i = 0; i < N; i++) if (pop[i] > 5) owner[i] = plS.id;
    log.push({ year: present - 20, cell: bigCell, text: 'Out of the wreck of earlier states, ' + plS.name + ' is proclaimed at ' + plS.capName + '.' });
  }
  S.pop = pop; S.cityCache = cityCache; S.TLnow = TLnow;
};
