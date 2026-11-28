/* Civilization & history: habitability, colonization from landing sites, logistic growth and
   migration, cultures with drifting languages, settlements, polity territory competition,
   wars/secessions/plagues/the Scream, ruins, trade roads, and SWN faction derivation. */
'use strict';
WM.Civ = {};

WM.Language.derive = function (parent, rng) {
  var L = Object.create(WM.Language.prototype);
  L.rng = rng;
  L.cons = parent.cons.slice(); L.vows = parent.vows.slice(); L.fin = parent.fin.slice(); L.pat = parent.pat.slice();
  var pool = ['b','d','g','k','l','m','n','r','s','t','v','z','sh','th','kh','ts','ll','dr'];
  for (var i = 0; i < 2; i++) L.cons[rng.int(0, L.cons.length - 1)] = rng.pick(pool);
  L.vows[rng.int(0, L.vows.length - 1)] = rng.pick(['a','e','i','o','u','ae','ei','ou','y']);
  if (rng.chance(0.4)) L.pat.push(rng.pick(['CVC', 'CV', 'VC']));
  L.minS = parent.minS; L.maxS = parent.maxS;
  L.suffixes = [L.word(1, 1), parent.suffixes[0], L.word(1, 1)];
  return L;
};

WM.GOV_FORMS = {
  'Monarchy': ['Kingdom of {X}', '{X} Throne', 'Principality of {X}'],
  'Republic': ['{X} Republic', 'Commonwealth of {X}', 'Free State of {X}'],
  'Theocracy': ['Holy {X}', '{X} Synod', 'Sacred Dominion of {X}'],
  'Corporate oligarchy': ['{X} Combine', '{X} Holdings Authority', '{X} Charter Company'],
  'Technocracy': ['{X} Directorate', '{X} Technate', 'Rational Order of {X}'],
  'Military junta': ['{X} Command', 'Protectorate of {X}', '{X} Stratocracy'],
  'Tribal confederacy': ['{X} Clans', 'Confederacy of {X}', '{X} Moot'],
  'Anarchic commune': ['{X} Free Communes', '{X} Mutual League'],
  'Cybercommunist collective': ['{X} Collective', 'People’s Network of {X}'],
  'Hivemind': ['The {X} Gestalt', 'Unity of {X}'],
  'Mandarinate': ['{X} Mandarinate', 'Examined Realm of {X}'],
  'Police state': ['{X} Security State', 'Ordered Realm of {X}'],
  'Psychic theocracy': ['{X} Mindchurch', 'Dominion of the {X} Adepts'],
  'Autocracy': ['{X} Autarchy', 'Dominion of {X}'],
  'AI custodianship': ['{X} Custodial Mind', 'The {X} Arbiter'],
  'City-state': ['Free City of {X}', '{X} Hanse'],
  // governments of fresh outposts (Distant Lights)
  'Viceregency': ['Viceroyalty of {X}', '{X} Colonial Directorate', '{X} Residency'],
  'Bureaucracy': ['{X} Colonial Office', '{X} Administrative Authority', 'Directorate of {X}'],
  'Feudal': ['{X} Fiefs', 'Marches of {X}', '{X} Sworn Lords'],
  'Hereditary': ['House of {X}', '{X} Dynasty', 'The {X} Seat'],
  'Kleptocracy': ['The {X} Syndicate', '{X} Brotherhood', 'The {X} Take'],
  'Mayoralty': ['{X} Town Assembly', 'Free Settlement of {X}', '{X} Moot'],
  'Native rule': ['{X} Peoples', 'Nation of {X}'],
  'Alien polity': ['The {X} Hegemony', '{X} Brood-Realm', 'Concord of {X}']
};
WM.Civ.govByTL = function (rng, tl) {
  if (tl <= 1) return rng.pick(['Monarchy', 'Tribal confederacy', 'Theocracy', 'Monarchy', 'City-state']);
  if (tl <= 2) return rng.pick(['Monarchy', 'Republic', 'Theocracy', 'Military junta', 'City-state', 'Republic']);
  return rng.pick(['Republic', 'Corporate oligarchy', 'Technocracy', 'Military junta', 'Republic', 'Theocracy', 'Mandarinate', 'Monarchy']);
};

WM.Civ.habitability = function (W, P) {
  var g = W.grid, N = g.N, hab = new Float32Array(N), i;
  var cellKm = Math.sqrt(g.totalArea / N);
  for (i = 0; i < N; i++) {
    var h = W.elev[i], T = W.tempAnn[i], Pp = W.precipAnn[i];
    var land = h > 0 && !WM.isLake(W.lake[i]);
    var v = 0;
    if (P.flying && !land) { v = 0.15; }
    if (!land) {
      if (P.seaCities && h > -2500 && P.hasOceans && W.ice[i] !== 1) v = 0.25 + 0.2 * WM.gauss(T - 18, 14);
      hab[i] = v; continue;
    }
    if (W.ice[i] === 2) { hab[i] = P.domes ? 0.05 : 0.01; continue; }
    var slope = WM.Geology.slopeAt(W, i);
    var flat = WM.clamp(1 - slope / 30, 0, 1);
    var coast = W.distSea[i] < cellKm * 1.6 ? 1 : 0;
    var riv = W.river[i] ? Math.min(1, W.river[i] / 4) : 0;
    if (P.breathable && !P.domes) {
      var tc = WM.gauss(T - 17, 13);
      var water = Math.max(WM.smooth(150, 900, Pp), riv * 0.9, coast * 0.3);
      v = tc * (0.25 + 0.75 * water) * (0.25 + 0.75 * W.fertility[i]) * (0.4 + 0.6 * flat);
      v += 0.14 * coast * tc + 0.16 * riv * tc;
      if (h > 3000) v *= 0.4;
      if (P.hostileBio) v *= 0.6;
    } else {
      // sealed habitats: flat ground, moderate temperatures, water/ice and ore nearby
      var tm = WM.gauss(T - 10, 40);
      v = 0.25 * flat + 0.15 * tm + 0.1 * coast + 0.15 * riv + 0.05;
    }
    if (P.badlands && W.badMask && W.badMask[i]) v *= 0.25;
    if (P.radioactive && W.radiation && W.radiation[i] > 0.6) v *= 0.3;
    if (W.hazard) v *= 1 - 0.4 * W.hazard[i]; // settlers learn to avoid the worst-shaken, -flooded and -burned country
    if (W.habMod) v = v * W.habMod[i] + W.habAdd[i]; // Worlds Without Number site tags: cursed land, healing springs...
    hab[i] = WM.clamp(v, 0, 1);
  }
  // resource bonus
  (W.deposits || []).forEach(function (d) { hab[d.cell] = Math.min(1, hab[d.cell] + 0.12 * d.size); });
  return hab;
};

WM.Civ.run = function (W, P, rng) {
  var g = W.grid, N = g.N, i, k;
  var hab = W.habitability = WM.Civ.habitability(W, P);
  var log = [], present = P.year || 3200, scream = P.screamYear || 2600;
  var popInfo = WM.SWN.find(WM.SWN.POPULATION, P.population);
  var alien = !!popInfo.alien;
  var founded = alien ? present - rng.int(2500, 5000) : rng.int(2150, 2520);
  if (P.population === 'outpost' && rng.chance(0.5)) founded = rng.int(scream + 50, present - 60);
  var pop = new Float32Array(N), cult = new Int16Array(N).fill(-1), owner = new Int16Array(N).fill(-1);
  var cultures = [], polities = [], ruins = [], cityCache = [];
  var baseLang = new WM.Language(rng);
  var TLnow = alien ? Math.min(P.tech, 2) : 4.5;
  var gov0 = P.gov || null;

  var cand = []; for (i = 0; i < N; i++) if (hab[i] > 0.05) cand.push(i);
  cand.sort(function (a, b) { return hab[b] - hab[a]; });
  var nLand = 4, war = P.war || 0;

  function newCulture(parentIdx, origin) {
    var lang = parentIdx >= 0 ? WM.Language.derive(cultures[parentIdx].lang, rng) : (cultures.length === 0 ? baseLang : WM.Language.derive(baseLang, rng));
    var cu = { id: cultures.length, lang: lang, name: lang.name(), parent: parentIdx, origin: origin, color: WM.Civ.color(rng) };
    cultures.push(cu); return cu;
  }
  function newPolity(capital, cultureId, year, gov) {
    var cu = cultures[cultureId];
    gov = gov || (gov0 && (polities.length === 0 || rng.chance(0.35)) ? gov0 : null) || (alien && cultureId < nLand ? 'Alien polity' : WM.Civ.govByTL(rng, TLnow));
    var X = cu.lang.name();
    var form = rng.pick(WM.GOV_FORMS[gov] || ['{X} ' + gov, 'The ' + gov + ' of {X}']);
    var pl = { id: polities.length, capital: capital, culture: cultureId, gov: gov, name: form.replace('{X}', X), founded: year, alive: true, color: WM.Civ.color(rng), power: 1, cells: 0, pop: 0, capName: cu.lang.name() };
    polities.push(pl); return pl;
  }

  // The SWN population class is drawn once, up front, so the three centuries of history can aim at it (see colony.js)
  var target = P.popTarget >= 0 ? P.popTarget : popInfo.min + (popInfo.max - popInfo.min) * Math.pow(rng(), 1.5);
  var S = { W: W, P: P, rng: rng, hab: hab, log: log, present: present, alien: alien, pop: pop, cult: cult, owner: owner, cultures: cultures, polities: polities, ruins: ruins, cityCache: cityCache,
    newCulture: newCulture, newPolity: newPolity, baseLang: baseLang, war: war, target: target, popKey: popInfo.key };
  WM.Colony.simulate(S);
  pop = S.pop; cityCache = S.cityCache; founded = S.founded; TLnow = S.TLnow || TLnow;

  // final scaling to SWN population class
  if ((P.population === 'failed' || P.tomb) && !(P.popTarget > 0)) target = 0;
  var tot = 0; for (i = 0; i < N; i++) tot += pop[i];
  if (tot <= 0 && target > 0) { // history wiped everyone out but the record says people live here: survivors cling to the best sites
    var nSurv = Math.max(1, P.regionTarget || 3);
    cand.slice(0, nSurv * 3).forEach(function (c2, n) { if (n % 3 === 0) { pop[c2] = 1; if (cult[c2] < 0) cult[c2] = 0; } });
    for (i = 0; i < N; i++) tot += pop[i];
    log.push({ year: present - rng.int(5, 40), text: 'A handful of survivors still endure in scattered enclaves.' });
  }
  var sc = tot > 0 ? target / tot : 0;
  for (i = 0; i < N; i++) pop[i] *= sc;
  W.totalPop = target;

  // final cities with urban populations. With the settlement layer the cities are its largest towns, with the size, founding,
  // faith, wealth and institutions they earned; without it (a world nobody lives on) they come from the population peaks.
  var urbanFrac = [0.05, 0.12, 0.45, 0.75, 0.85, 0.9][Math.min(5, Math.floor(P.tech))];
  var maxCities = Math.max(1, Math.min(P.urban ? 80 : 45, P.regionTarget > 0 ? P.regionTarget : Math.round(Math.pow(Math.max(1, target), 0.2))));
  var settleMode = !!(S.settlements && S.settlements.length && target > 0), finalCities;
  if (settleMode) {
    S.settlements.forEach(function (s) { s.urb *= sc; s.rural *= sc; s.peak *= sc; s.wealth *= sc; });
    finalCities = S.settlements.filter(function (s) { return s.alive && pop[s.cell] > 0; }).sort(function (a, b) { return b.urb - a.urb; }).slice(0, maxCities).map(function (s) { return { cell: s.cell, pop: Math.max(1, s.urb), sid: s.id }; });
  } else finalCities = target > 0 ? WM.Civ.findCities(W, pop, maxCities) : [];
  finalCities.forEach(function (ct) {
    var st = ct.sid !== undefined ? S.settlements[ct.sid] : null, old = cityCache.filter(function (o) { return o.cell === ct.cell; })[0];
    var cu = cultures[Math.max(0, cult[ct.cell])];
    ct.name = st ? st.name : old ? old.name : cu.lang.name(); ct.culture = st ? st.cult : cult[ct.cell];
    ct.founded = st ? st.founded : old ? old.founded : present - rng.int(10, 90);
    if (!st) { var nbPop = pop[ct.cell]; for (k = 0; k < 8; k++) { var j2 = g.nbr[ct.cell * 8 + k]; if (j2 >= 0) nbPop += pop[j2] * 0.3; } ct.pop = Math.max(50, nbPop * urbanFrac); }
    ct.owner = st && st.owner >= 0 ? st.owner : owner[ct.cell];
    ct.coastal = W.distSea[ct.cell] < Math.sqrt(g.totalArea / N) * 1.6;
    ct.river = W.river[ct.cell] > 0;
    ct.dome = !!(P.domes || !P.breathable);
    ct.floating = (W.elev[ct.cell] <= 0);
    if (st) { ct.wealth = st.wealth; ct.trade = st.trade; ct.faith = S.faiths && S.faiths[st.faith] ? S.faiths[st.faith].name : ''; ct.institutions = Object.keys(st.inst); ct.unrest = st.unrest; ct.lode = st.lode; ct.mined = st.playedOut; }
  });
  finalCities.sort(function (a, b) { return b.pop - a.pop; });
  var urbanTotal = target * urbanFrac * 0.55;
  if (settleMode) { var sp = finalCities.reduce(function (a, ct) { return a + ct.pop; }, 0) || 1; finalCities.forEach(function (ct) { ct.pop = Math.max(40, urbanTotal * ct.pop / sp); }); } // keep the simulated hierarchy; fit its total to the world's urban population
  else { var zs = 0; finalCities.forEach(function (ct, n) { ct.z = Math.pow(n + 1, -1.05) * (0.7 + 0.6 * rng()); zs += ct.z; }); finalCities.forEach(function (ct) { ct.pop = Math.max(40, urbanTotal * ct.z / zs); delete ct.z; }); } // rank-size (Zipf) urban hierarchy
  finalCities.sort(function (a, b) { return b.pop - a.pop; });
  finalCities.forEach(function (ct) { pop[ct.cell] = Math.max(pop[ct.cell], ct.pop * 1.15); }); // a city's cell holds at least its urban core
  // roles
  polities.forEach(function (p) { p.cities = 0; });
  finalCities.forEach(function (ct, n) {
    var roles = [];
    var pl = ct.owner >= 0 ? polities[ct.owner] : null;
    if (pl && pl.capital === ct.cell) roles.push('capital');
    if (n === 0 && P.tech >= 4) roles.push('starport (class A)');
    else if (n < 3 && P.tech >= 3) roles.push('starport');
    if (ct.floating) roles.push(P.flying ? 'flying city' : 'seagoing city');
    else if (ct.dome) roles.push('sealed arcology');
    if (ct.coastal && !ct.floating) roles.push('port');
    var dep = (W.deposits || []).filter(function (d) { return g.gc(d.cell, ct.cell) < 300; })[0];
    if (dep) roles.push(WM.RESOURCES[dep.type].n.split(' ')[0].toLowerCase() + ' mining');
    if (W.fertility[ct.cell] > 0.6 && !ct.dome) roles.push('agricultural hub');
    if (ct.institutions) { if (ct.institutions.indexOf('univ') >= 0) roles.push('university town'); if (ct.institutions.indexOf('walls') >= 0 && ct.institutions.length > 1) roles.push('walled city'); if (ct.mined) roles.push('depleted mining town'); if (ct.trade > 0.6) roles.push('trading centre'); }
    ct.roles = roles;
    if (pl) pl.cities++;
  });
  // add remaining ruins for old abandoned cities; tag-based ruins
  var ruinsN = P.ruins || 0;
  for (var rr = 0; rr < ruinsN * 2; rr++) {
    var rc = cand[rng.int(0, Math.max(0, Math.min(cand.length - 1, 1500)))];
    if (rc === undefined) break;
    ruins.push({ cell: rc, name: baseLang.name(), abandoned: rng.int(founded + 15, Math.max(founded + 16, present - 15)), peak: rng.int(2000, 200000), culture: 0, kind: 'colonial ruin' });
  }
  for (var ar = 0; ar < (P.alienRuins || 0) * 2; ar++) {
    var ac = rng.int(0, N - 1); if (W.elev[ac] <= 0 && P.hasOceans) continue;
    ruins.push({ cell: ac, name: WM.Perilous.placeName(rng), abandoned: -rng.int(10000, 900000), peak: 0, kind: 'alien ruin' });
  }

  // A recorded world government (from an imported sector table) means one regime rules today,
  // unless the tags say the world is divided.
  var divided = ['Civil War', 'Cold War', 'Warlords', 'Sectarians', 'Anarchists', 'Nomads'].some(function (t) { return (P.tags || []).indexOf(t) >= 0; });
  if (P.ext && P.ext.sociPol && target > 0 && !divided) {
    var live = polities.filter(function (p) { return p.alive; });
    if (live.length) {
      var size = {}; for (i = 0; i < N; i++) if (owner[i] >= 0) size[owner[i]] = (size[owner[i]] || 0) + pop[i];
      live.sort(function (a, b) { return (size[b.id] || 0) - (size[a.id] || 0); });
      var ruler = live[0], X0 = cultures[Math.max(0, ruler.culture)].lang.name();
      var oldName = ruler.name;
      ruler.gov = P.ext.sociPol;
      ruler.name = rng.pick(WM.GOV_FORMS[ruler.gov] || ['{X} ' + ruler.gov, 'The ' + ruler.gov + ' of {X}']).replace('{X}', X0);
      live.slice(1).forEach(function (p) { p.alive = false; p.fell = present - rng.int(5, 120); });
      for (i = 0; i < N; i++) if (owner[i] >= 0 || pop[i] > 1) owner[i] = ruler.id;
      var uy = present - rng.int(10, 140);
      log.push({ year: uy, cell: ruler.capital, text: (live.length > 1 ? 'Unification: ' + oldName + ' absorbs its ' + (live.length - 1) + ' rival' + (live.length > 2 ? 's' : '') + ' and proclaims ' : oldName + ' reorganises as ') + ruler.name + ' (' + ruler.gov + ').' });
      finalCities.forEach(function (ct) { ct.owner = ruler.id; if (ct.cell === ruler.capital && ct.roles.indexOf('capital') < 0) ct.roles.unshift('capital'); });
    }
  }
  // roads
  W.roads = WM.Transport ? [] : WM.Civ.roads(W, P, finalCities, rng); // the transport simulation builds the real network later
  // polity summaries
  var alive = polities.filter(function (p) { return p.alive; });
  for (i = 0; i < N; i++) if (owner[i] >= 0) { polities[owner[i]].popNow = (polities[owner[i]].popNow || 0) + pop[i]; }
  alive.forEach(function (p) { p.popNow = p.popNow || 0; p.capitalCity = finalCities.filter(function (c2) { return c2.cell === p.capital; })[0]; });
  if (target === 0) alive.forEach(function (p) { p.alive = false; p.fell = present; });

  W.pop = pop; W.culture = cult; W.owner = owner; W.cities = finalCities; W.polities = polities; W.cultures = cultures;
  W.founders = S.founders || []; W.planetfall = S.planetfall || null; W.settlements = S.settlements || []; W.faiths = S.faiths || []; W.epidemics = S.epidemics || []; W.tradeLinks = S.tradeLinks || []; W.famineDeaths = S.deaths; W.popTrace = S.trace || []; W.ruins = ruins; W.history = log.sort(function (a, b) { return a.year - b.year; }); W.founded = founded;
  W.wars = W._wars || []; delete W._wars; delete W._borderNoise;
  W.factions = WM.Civ.factions(W, P, rng, alive.filter(function (p) { return p.popNow > 0; }));
  if (WM.WWN) WM.WWN.attach(W, P, WM.RNG((P.seed || '') + ':wwn2')); // community, court and faction tags
  if (WM.Society) WM.Society.run(W, P, WM.RNG((P.seed || '') + ':society'));
};

WM.Civ.gc = function (g, a, b) { return Math.acos(WM.clamp(g.x[a] * g.x[b] + g.y[a] * g.y[b] + g.z[a] * g.z[b], -1, 1)) * g.R; };
WM.Civ.color = function (rng) { var hue = Math.floor(rng() * 360); return 'hsl(' + hue + ',' + rng.int(45, 75) + '%,' + rng.int(45, 62) + '%)'; };
WM.Civ.pickPopulated = function (pop, rng) {
  for (var t = 0; t < 200; t++) { var i = rng.int(0, pop.length - 1); if (pop[i] > 100) return i; }
  return -1;
};
WM.Civ.nearestCityName = function (cities, g, c) {
  var best = null, bd = 1e9;
  cities.forEach(function (ct) { var d = g.gc(ct.cell, c); if (d < bd) { bd = d; best = ct; } });
  return best ? best.name : 'the frontier';
};
WM.Civ.findCities = function (W, pop, maxN) {
  var g = W.grid, N = g.N, cand = [], i, k;
  var mxp = 0; for (i = 0; i < N; i++) if (pop[i] > mxp) mxp = pop[i];
  var thr = Math.max(mxp * 0.02, Math.min(20, mxp * 0.5)); // local maxima above 2% of the densest cell
  for (i = 0; i < N; i++) {
    if (pop[i] < thr) continue;
    var isMax = true;
    for (k = 0; k < 8; k++) { var j = g.nbr[i * 8 + k]; if (j >= 0 && pop[j] > pop[i]) { isMax = false; break; } }
    if (isMax || (W.distSea[i] < 150 && pop[i] > thr * 3)) cand.push(i);
  }
  cand.sort(function (a, b) { return pop[b] - pop[a]; });
  var out = [], minD = Math.sqrt(g.totalArea / N) * 2.2;
  for (i = 0; i < cand.length && out.length < maxN; i++) {
    var c = cand[i];
    if (out.some(function (o) { return g.gc(o.cell, c) < minD; })) continue;
    out.push({ cell: c, pop: pop[c] });
  }
  return out;
};

WM.Civ.terrainCost = function (W, j) {
  var h = W.elev[j];
  if (h <= 0) return W.grid ? 6 : 6; // sea crossings are expensive for territory
  var c = 1 + Math.max(0, h - 500) / 900;
  if (W.ice[j] === 2) c += 4;
  var b = W.biome[j]; if (b === 15 || b === 17 || b === 28) c += 1; if (b === 12) c += 1.5;
  return c;
};

WM.Civ.updatePolities = function (W, P, rng, pop, cult, owner, polities, cultures, cities, year, log, newPolity, newCulture, TLnow, war, present) {
  var g = W.grid, N = g.N, i, k;
  var alive = polities.filter(function (p) { return p.alive; });
  // a capital drained of people moves to wherever the polity's people are; the polity falls only if it has none left
  var bestCell = {}; for (i = 0; i < N; i++) { var oo = owner[i]; if (oo >= 0 && pop[i] > (bestCell[oo] ? pop[bestCell[oo]] : 0)) bestCell[oo] = i; }
  alive.forEach(function (p) {
    var bc0 = bestCell[p.id], bp0 = bc0 !== undefined ? pop[bc0] : 0;
    if (pop[p.capital] < 1.5 || (bp0 > 0 && pop[p.capital] < 0.02 * bp0)) {
      var inherit = cities.filter(function (c) { return owner[c.cell] === p.id; })[0];
      if (!inherit && bc0 !== undefined && bp0 >= 3) inherit = { cell: bc0, name: WM.Civ.nearestCityName(cities, g, bc0) };
      if (inherit) { p.capital = inherit.cell; log.push({ year: year, cell: inherit.cell, text: p.name + ' moves its capital to ' + inherit.name + '.' }); }
      else { p.alive = false; p.fell = year; log.push({ year: year, cell: p.capital, text: p.name + ' collapses as its heartland empties.' }); }
    }
  });
  alive = polities.filter(function (p) { return p.alive; });
  // strength from previous territory
  alive.forEach(function (p) { p.pop = 0; });
  for (i = 0; i < N; i++) if (owner[i] >= 0 && polities[owner[i]].alive) polities[owner[i]].pop += pop[i];
  alive.forEach(function (p) { p.power = Math.max(1, Math.log10(p.pop + 10)); });
  var reach = 500 + 300 * TLnow;
  if (!W._borderNoise) { // fixed, spatially coherent cost noise so frontiers follow terrain grain instead of grid octagons
    var bnz = new WM.Noise(WM.RNG((P.seed || '') + ':borders')); W._borderNoise = new Float32Array(N);
    for (i = 0; i < N; i++) W._borderNoise[i] = 0.75 + 0.5 * (0.5 + 0.5 * bnz.fbm(g.x[i] * 4, g.y[i] * 4, g.z[i] * 4, 4));
  }
  var bn = W._borderNoise;
  // territory: Dijkstra with per-polity power scaling
  // (the shared search: each cell takes the polity it was reached from, and no polity reaches past three times its reach)
  var own = new Int16Array(N).fill(-1);
  alive.forEach(function (p) { own[p.capital] = p.id; });
  var dist = g.search({ src: alive.map(function (p) { return p.capital; }), settle: 'lazy', heap: N, label: own, bound: reach * 3,
    cost: function (c, j, dg, k) {
      var tc = WM.Civ.terrainCost(W, j) * bn[j];
      if (W.river[j] >= 3 && W.rec[c] !== j && W.rec[j] !== c) tc += 0.45 * W.river[j]; // major rivers make natural frontiers
      return g.nd[c * 8 + k] * tc / (polities[own[c]].power / 3);
    } }).dist;
  for (i = 0; i < N; i++) owner[i] = (pop[i] > 5 || (W.elev[i] > 0 && dist[i] < reach * 0.6)) ? own[i] : -1;
  // secession / new states for big cities far from any capital
  var founded = 0;
  cities.forEach(function (ct) {
    if (founded >= 3 || ct.pop < 2000) return;
    var o = owner[ct.cell];
    var far = o < 0 || dist[ct.cell] > reach * (polities[o].fragile ? 0.8 : 1.6);
    if (!far || alive.length > 14 || alive.some(function (p) { return p.capital === ct.cell; })) return;
    var parentCult = cult[ct.cell] >= 0 ? cult[ct.cell] : 0;
    var cu = (o >= 0 && rng.chance(0.6)) ? newCulture(parentCult, ct.cell) : cultures[parentCult];
    var np = newPolity(ct.cell, cu.id, year);
    owner[ct.cell] = np.id; alive.push(np); founded++;
    if (cu.parent >= 0) {
      for (i = 0; i < N; i++) if (cult[i] === parentCult && g.gc(i, ct.cell) < 600) cult[i] = cu.id;
    }
    log.push({ year: year, cell: ct.cell, text: (o >= 0 ? ct.name + ' breaks away from ' + polities[o].name + ', proclaiming the ' : 'The settlers of ' + ct.name + ' organise as the ') + np.name + '.' });
  });
  alive.forEach(function (p) { p.fragile = false; });
  // wars between neighbours: fought by the settlement layer when it is running (W._emergentWars), rolled here otherwise
  if (!W._emergentWars) {
  // wars between neighbours
    var adj = {};
    for (i = 0; i < N; i++) {
      var a = owner[i]; if (a < 0) continue;
      for (k = 0; k < 4; k++) { var j2 = g.nbr[i * 8 + k]; if (j2 < 0) continue; var b = owner[j2]; if (b >= 0 && b !== a) adj[Math.min(a, b) + ':' + Math.max(a, b)] = 1; }
    }
    Object.keys(adj).forEach(function (key) {
      var ab = key.split(':').map(Number), A = polities[ab[0]], B = polities[ab[1]];
      if (!A.alive || !B.alive) return;
      if (!rng.chance(0.12 + 0.08 * war)) return;
      var sa = A.pop * rng.range(0.5, 1.5), sb = B.pop * rng.range(0.5, 1.5);
      var win = sa > sb ? A : B, lose = win === A ? B : A, ratio = Math.max(sa, sb) / Math.max(1, Math.min(sa, sb));
      var warName = rng.pick(['War of the ', 'The ', 'The Long ', 'The Bitter ']) + rng.pick(['Rivers', 'Crowns', 'Salt', 'Iron', 'Succession', 'Passes', 'Ash', 'Harvest', 'Lanterns', 'Ninety Days']) + (rng.chance(0.5) ? ' War' : '');
      var rec2 = { year: year, name: warName, a: A.id, b: B.id, winner: win.id, decisive: ratio > 2.2 };
      (W._wars = W._wars || []).push(rec2);
      if (ratio > 2.2) {
        lose.alive = false; lose.fell = year; lose.conqueredBy = win.id;
        for (i = 0; i < N; i++) if (owner[i] === lose.id) owner[i] = win.id;
        for (i = 0; i < N; i++) if (pop[i] > 0 && owner[i] === win.id && g.gc(i, lose.capital) < 500) pop[i] *= 0.85;
        log.push({ year: year, cell: lose.capital, text: warName + ': ' + win.name + ' conquers ' + lose.name + '.' });
      } else {
        log.push({ year: year, cell: lose.capital, text: warName + ' between ' + A.name + ' and ' + B.name + ' ends in ' + rng.pick(['a bloody stalemate', 'a negotiated border', 'exhaustion', 'a dynastic marriage', 'an uneasy truce']) + '.' });
      }
    });
  
  }
  // tag-driven present-day politics
  if (year + 20 > present) {
    alive = polities.filter(function (p) { return p.alive; }).sort(function (x, y) { return y.pop - x.pop; });
    if (P.civilWar && alive.length) {
      var big = alive[0], far2 = cities.filter(function (c) { return owner[c.cell] === big.id && c.cell !== big.capital; }).sort(function (x, y) { return g.gc(y.cell, big.capital) - g.gc(x.cell, big.capital); })[0];
      if (far2) {
        var rebels = newPolity(far2.cell, cult[far2.cell] >= 0 ? cult[far2.cell] : 0, year, rng.pick(['Military junta', 'Republic', 'Theocracy']));
        rebels.rebelOf = big.id; rebels.name = rng.pick(['Restored ', 'Free ', 'Loyalist ', 'True ']) + big.name.replace(/^(Kingdom of |Holy |Free State of )/, '');
        for (i = 0; i < N; i++) if (owner[i] === big.id && g.gc(i, far2.cell) < g.gc(i, big.capital)) owner[i] = rebels.id;
        log.push({ year: year, cell: far2.cell, text: 'CIVIL WAR: ' + rebels.name + ' rises against ' + big.name + '. The fighting continues today.' });
        P.civilWar = false;
      }
    }
  }
};

// A* road network over a minimum spanning tree of cities (+ a few redundant links)
WM.Civ.roads = function (W, P, cities, rng) {
  var g = W.grid, out = [];
  if (cities.length < 2) return out;
  var n = Math.min(cities.length, 30), inTree = [0], edges = [];
  var used = new Uint8Array(n); used[0] = 1;
  while (inTree.length < n) {
    var best = null, bd = 1e9;
    inTree.forEach(function (a) { for (var b = 0; b < n; b++) { if (used[b]) continue; var d = g.gc(cities[a].cell, cities[b].cell); if (d < bd) { bd = d; best = [a, b]; } } });
    if (!best) break; used[best[1]] = 1; inTree.push(best[1]); edges.push(best);
  }
  for (var e = 0; e < Math.floor(n / 4); e++) { var a = rng.int(0, n - 1), b = rng.int(0, n - 1); if (a !== b && g.gc(cities[a].cell, cities[b].cell) < 2500) edges.push([a, b]); }
  edges.forEach(function (ed) {
    var path = WM.Civ.astar(W, cities[ed[0]].cell, cities[ed[1]].cell);
    if (path) out.push({ a: ed[0], b: ed[1], path: path.cells, sea: path.sea });
  });
  return out;
};
WM.Civ.astar = function (W, s, t) {
  // A* over the planet grid (an open search: a cell may be expanded again), by terrain, cheaper along rivers, dear at sea
  var g = W.grid, nd = g.nd;
  var R = g.search({ src: s, goal: t, settle: 'open', limit: 60000, h: function (j) { return g.gc(j, t); },
    cost: function (c, j, dg, k) { return nd[c * 8 + k] * (W.elev[j] > 0 ? WM.Civ.terrainCost(W, j) * (W.river[j] && W.river[c] ? 0.8 : 1) : 3.5); } });
  if (R.prev[t] < 0) return null;
  var path = g.path(R.prev, s, t), sea = false;
  for (var q = 0; q < path.length - 1; q++) if (W.elev[path[q]] <= 0) sea = true; // the cells it passes through and leaves from (not the one it reaches)
  return { cells: path, sea: sea };
};

WM.Civ.factions = function (W, P, rng, polities) {
  var F = [], sorted = polities.slice().sort(function (a, b) { return b.popNow - a.popNow; });
  sorted.slice(0, 3).forEach(function (p, n) {
    var tag = n === 0 ? 'Planetary Government' : rng.pick(['Planetary Government', 'Imperialists', 'Deep Rooted', 'Warlike', 'Machiavellian']);
    if (/Theocracy|Synod|Holy/.test(p.name + p.gov)) tag = 'Theocratic';
    var f = WM.SWN.genFaction(rng, p.name, { size: n === 0 && sorted.length === 1 ? 'major' : (n === 0 ? 'major' : 'minor'), tag: tag });
    f.polity = p.id; F.push(f);
  });
  var lang = W.cultures[0] ? W.cultures[0].lang : new WM.Language(rng);
  var tagMap = { 'Megacorps': ['Plutocratic', '{X} Consolidated'], 'Pretech Cultists': ['Fanatical', 'Keepers of {X}'], 'Perimeter Agency': ['Perimeter Agency', 'Perimeter Station {X}'], 'Preceptor Archive': ['Preceptor Archive', 'Archive of {X}'], 'Psionics Academy': ['Psychic Academy', 'The {X} Academy'], 'Mercenaries': ['Mercenary Group', '{X} Free Company'], 'Hostile Space': ['Pirates', 'The {X} Reavers'], 'Revolutionaries': ['Secretive', '{X} Liberation Front'], 'Exchange Consulate': ['Exchange Consulate', 'Exchange Consulate of {X}'], 'Eugenic Cult': ['Eugenics Cult', 'The {X} Perfected'], 'Secret Masters': ['Secretive', 'The {X} Circle'], 'Sectarians': ['Fanatical', 'Brotherhood of {X}'], 'Gold Rush': ['Scavengers', '{X} Prospectors’ Union'] };
  (P.tagNames || []).forEach(function (t) {
    if (!tagMap[t]) return;
    F.push(WM.SWN.genFaction(rng, tagMap[t][1].replace('{X}', lang.name()), { size: 'minor', tag: tagMap[t][0] }));
  });
  if (F.length < 2 && W.totalPop > 0) F.push(WM.SWN.genFaction(rng, lang.name() + ' ' + rng.pick(['Syndicate', 'Guild', 'Cartel', 'Lodge']), { size: 'minor' }));
  return F;
};
