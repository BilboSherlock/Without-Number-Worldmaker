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
    var land = h > 0 && W.lake[i] !== 1 && W.lake[i] !== 2;
    var v = 0;
    if (P.flying && !land) { v = 0.15; }
    if (!land) {
      if (P.seaCities && h > -2500 && P.hasOceans && W.ice[i] !== 1) v = 0.25 + 0.2 * WM.gauss(T - 18, 14);
      hab[i] = v; continue;
    }
    if (W.ice[i] === 2) { hab[i] = P.domes ? 0.05 : 0.01; continue; }
    var slope = WM.Geology.slope(g, W.elev, i);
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
  var dt = alien ? 50 : 20;
  var pop = new Float32Array(N), cult = new Int16Array(N).fill(-1), owner = new Int16Array(N).fill(-1);
  var cultures = [], polities = [], ruins = [], cityCache = [];
  var baseLang = new WM.Language(rng);
  var DENS = [2, 12, 50, 140, 260, 520];
  var densAt = function (tl) { var a = Math.floor(tl), b = Math.min(5, a + 1), t = tl - a; return WM.lerp(DENS[a], DENS[b], t); };
  var TLnow = alien ? Math.min(P.tech, 2) : 4.5;
  var gov0 = P.gov || null;

  // landing sites
  var cand = []; for (i = 0; i < N; i++) if (hab[i] > 0.05) cand.push(i);
  cand.sort(function (a, b) { return hab[b] - hab[a]; });
  var nLand = alien ? rng.int(2, 4) : (P.population === 'outpost' || P.population === 'failed' ? 1 : rng.int(1, 3));
  var sites = [];
  for (var c = 0; c < cand.length && sites.length < nLand; c++) {
    var ci = cand[Math.floor(Math.pow(rng(), 3) * Math.min(cand.length, 400))];
    if (sites.some(function (s) { return WM.Civ.gc(g, s, ci) < 1500; })) continue;
    sites.push(ci);
  }
  if (!sites.length && cand.length) sites.push(cand[0]);
  if (!sites.length) sites.push(rng.int(0, N - 1));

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
  sites.forEach(function (s, n) {
    var cu = newCulture(-1, s);
    pop[s] = alien ? 20000 : rng.int(4000, 40000); cult[s] = cu.id;
    var pl = newPolity(s, cu.id, founded);
    log.push({ year: founded, cell: s, text: alien ? 'The ' + cu.name + ' people arise around ' + pl.capName + '.' : 'Colony ship ' + rng.pick(['Hope', 'Meridian', 'Covenant', 'Long Reach', 'Tranquility', 'Second Dawn', 'Providence']) + ' of the ' + cu.name + ' charter lands; ' + pl.capName + ' founded.' });
  });

  var war = P.war || 0, failYear = P.population === 'failed' ? rng.int(founded + 60, present - 40) : 1e9;
 var tombYear = P.tomb && !(P.popTarget > 0) ? rng.int(Math.max(founded + 100, present - 400), present - 15) : 1e9;
  var doomNext = P.doom ? founded + rng.int(150, 300) : 1e9;
  var screamDone = alien || founded > scream;
  var humanArrival = alien && rng.chance(0.6) ? rng.int(2200, 2500) : 0;
  var lastPolityUpdate = founded;

  for (var year = founded + dt; year <= present; year += dt) {
    // tech level trajectory
    if (alien) TLnow = WM.lerp(Math.min(P.tech, 1), P.tech, (year - founded) / (present - founded));
    else if (year < scream) TLnow = 4.5;
    else TLnow = WM.lerp(Math.min(P.tech, 2.5), P.tech, WM.smooth(scream, present, year));
    var dens = densAt(WM.clamp(TLnow, 0, 5)) * (P.domes || !P.breathable ? 0.35 : 1) * (P.urban ? 3 : 1);
    var r = (alien ? 0.006 : 0.025) * dt;
    // growth
    for (i = 0; i < N; i++) {
      if (pop[i] <= 0) continue;
      var K = Math.pow(hab[i], 1.5) * g.area[i] * dens + 1;
      pop[i] += r * pop[i] * (1 - pop[i] / K);
      if (pop[i] < 1) pop[i] = 0;
    }
    // migration / expansion
    var nb = pop.slice();
    for (i = 0; i < N; i++) {
      if (pop[i] < 100) continue;
      var Ki = Math.pow(hab[i], 1.5) * g.area[i] * dens + 1;
      var press = WM.clamp(pop[i] / Ki, 0, 1.5);
      if (press < 0.02) continue;
      var out = pop[i] * 0.12 * Math.min(1, press * 2), ws = 0, wk = [];
      for (k = 0; k < 8; k++) {
        var j = g.nbr[i * 8 + k], w = 0;
        if (j >= 0) { w = hab[j] * (W.river[j] ? 1.5 : 1) * (pop[j] < Math.pow(hab[j], 1.5) * g.area[j] * dens ? 1 : 0.2); }
        wk.push(w); ws += w;
      }
      if (ws <= 0) continue;
      nb[i] -= out;
      for (k = 0; k < 8; k++) {
        if (!wk[k]) continue; j = g.nbr[i * 8 + k];
        if (pop[j] < 50 && cult[j] !== cult[i]) cult[j] = cult[i];
        nb[j] += out * wk[k] / ws;
      }
    }
    // long-distance colonisation by sea/air in the Mandate era
    var nCol = alien ? (rng.chance(0.3) ? 1 : 0) : (year < scream ? rng.int(2, 6) : (rng.chance(0.4) ? 1 : 0));
    for (var cn = 0; cn < nCol && P.population !== 'outpost'; cn++) {
      var src = cand[Math.floor(Math.pow(rng(), 2) * Math.min(cand.length, 3000))];
      if (src !== undefined && pop[src] < 10) {
        var from = sites[rng.int(0, sites.length - 1)], best = -1, bd2 = 1e9;
        for (var ss = 0; ss < 12; ss++) { var tc2 = WM.Civ.pickPopulated(pop, rng); if (tc2 >= 0) { var dd2 = WM.Civ.gc(g, tc2, src); if (dd2 < bd2) { bd2 = dd2; best = tc2; } } }
        if (best >= 0) from = best;
        nb[src] += alien ? 500 : 3000; cult[src] = cult[from];
      }
    }
    pop = nb;
    // events
    if (!screamDone && year >= scream) {
      screamDone = true;
      var loss = P.domes || !P.breathable ? 0.6 : 0.35;
      for (i = 0; i < N; i++) pop[i] *= 1 - loss * (0.6 + 0.4 * rng());
      log.push({ year: scream, text: 'THE SCREAM. Psychics across human space die or go mad; the jump gates fall silent. Contact with the wider sector is lost and ' + Math.round(loss * 100) + '% of the population perishes in the collapse that follows.' });
      // fragmentation
      polities.filter(function (p) { return p.alive; }).forEach(function (p) { p.fragile = true; });
    }
    if (humanArrival && year >= humanArrival && year - dt < humanArrival) {
      var hs = cand[rng.int(0, Math.min(200, cand.length - 1))];
      var hc = newCulture(-1, hs); pop[hs] += 5000; cult[hs] = hc.id; hc.name += ' (human colonists)';
      newPolity(hs, hc.id, year, 'Republic');
      log.push({ year: year, cell: hs, text: 'Human colonists arrive and found an enclave among the natives.' });
    }
    if (year >= failYear && year - dt < failYear) {
      for (i = 0; i < N; i++) pop[i] *= 0.02;
      log.push({ year: year, text: rng.pick(['Crop blight and supply failure', 'A plague without cure', 'War between the colony’s founders', 'A catastrophic reactor failure']) + ' dooms the colony. Survivors abandon the settlements.' });
    }
    if (year >= tombYear && year - dt < tombYear) {
      for (i = 0; i < N; i++) pop[i] = 0;
      log.push({ year: year, text: rng.pick(['An engineered plague', 'Orbital bombardment', 'A rogue AI purge', 'Nuclear exchange between the great powers', 'Something no survivor lived to name']) + ' kills every living soul. The cities stand empty.' });
    }
    if (year >= doomNext) {
      doomNext = year + rng.int(150, 320);
      for (i = 0; i < N; i++) pop[i] *= 0.45;
      log.push({ year: year, text: 'The cyclical doom returns: ' + rng.pick(['the long winter', 'the burning season', 'the great tides', 'the swarm years', 'the seismic purge']) + ' — over half the population dies.' });
    }
    if (rng.chance(0.012 * dt / 20)) {
      var pc = WM.Civ.pickPopulated(pop, rng); if (pc >= 0) {
        var rad = rng.range(800, 2500);
        for (i = 0; i < N; i++) if (pop[i] > 0 && WM.Civ.gc(g, pc, i) < rad) pop[i] *= 0.7;
        log.push({ year: year, cell: pc, text: rng.pick(['A plague', 'A famine', 'A great drought', 'A volcanic winter', 'A bloody pogrom']) + ' devastates the region around ' + WM.Civ.nearestCityName(cityCache, g, pc) + '.' });
      }
    }
    if (P.seismic && rng.chance(0.05)) {
      var qc = WM.Civ.pickPopulated(pop, rng); if (qc >= 0) { pop[qc] *= 0.8; log.push({ year: year, cell: qc, text: 'A great earthquake strikes ' + WM.Civ.nearestCityName(cityCache, g, qc) + '.' }); }
    }
    if (P.decline && year > present - 150) for (i = 0; i < N; i++) pop[i] *= 0.97;

    // polity update every century (and final step)
    if (year - lastPolityUpdate >= 100 || year + dt > present) {
      lastPolityUpdate = year;
      var cities = WM.Civ.findCities(W, pop, 50);
      // record ruins: previous cities whose cell population collapsed
      cityCache.forEach(function (oc) {
        if (pop[oc.cell] < oc.pop * 0.15 && !ruins.some(function (r2) { return r2.cell === oc.cell; })) {
          ruins.push({ cell: oc.cell, name: oc.name, abandoned: year, peak: oc.pop, culture: oc.culture });
        }
      });
      // name cities by culture (keep old names)
      cities.forEach(function (ct) {
        var old = cityCache.filter(function (o) { return o.cell === ct.cell; })[0];
        var cu = cultures[Math.max(0, cult[ct.cell])];
        ct.culture = cult[ct.cell]; ct.name = old ? old.name : cu.lang.name(); ct.founded = old ? old.founded : year;
      });
      cityCache = cities;
      WM.Civ.updatePolities(W, P, rng, pop, cult, owner, polities, cultures, cities, year, log, newPolity, newCulture, TLnow, war, present);
    }
  }

  // final scaling to SWN population class
  var target = P.popTarget >= 0 ? P.popTarget : popInfo.min + (popInfo.max - popInfo.min) * Math.pow(rng(), 1.5);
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

  // final cities with urban populations
  var urbanFrac = [0.05, 0.12, 0.45, 0.75, 0.85, 0.9][Math.min(5, Math.floor(P.tech))];
  var finalCities = target > 0 ? WM.Civ.findCities(W, pop, Math.max(1, Math.min(P.urban ? 80 : 45, P.regionTarget > 0 ? P.regionTarget : Math.round(Math.pow(target, 0.2))))) : [];
  finalCities.forEach(function (ct) {
    var old = cityCache.filter(function (o) { return o.cell === ct.cell; })[0];
    var cu = cultures[Math.max(0, cult[ct.cell])];
    ct.name = old ? old.name : cu.lang.name(); ct.culture = cult[ct.cell];
    ct.founded = old ? old.founded : present - rng.int(10, 90);
    var nbPop = pop[ct.cell]; for (k = 0; k < 8; k++) { var j2 = g.nbr[ct.cell * 8 + k]; if (j2 >= 0) nbPop += pop[j2] * 0.3; }
    ct.pop = Math.max(50, nbPop * urbanFrac);
    ct.owner = owner[ct.cell];
    ct.coastal = W.distSea[ct.cell] < Math.sqrt(g.totalArea / N) * 1.6;
    ct.river = W.river[ct.cell] > 0;
    ct.dome = !!(P.domes || !P.breathable);
    ct.floating = (W.elev[ct.cell] <= 0);
  });
  finalCities.sort(function (a, b) { return b.pop - a.pop; });
  // urban hierarchy: rank-size (Zipf) distribution of the urban population
  var urbanTotal = target * urbanFrac * 0.55, zs = 0;
  finalCities.forEach(function (ct, n) { ct.z = Math.pow(n + 1, -1.05) * (0.7 + 0.6 * rng()); zs += ct.z; });
  finalCities.forEach(function (ct) { ct.pop = Math.max(40, urbanTotal * ct.z / zs); delete ct.z; });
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
    var dep = (W.deposits || []).filter(function (d) { return WM.Civ.gc(g, d.cell, ct.cell) < 300; })[0];
    if (dep) roles.push(WM.RESOURCES[dep.type].n.split(' ')[0].toLowerCase() + ' mining');
    if (W.fertility[ct.cell] > 0.6 && !ct.dome) roles.push('agricultural hub');
    ct.roles = roles;
    if (pl) pl.cities++;
  });
  // add remaining ruins for old abandoned cities; tag-based ruins
  var ruinsN = P.ruins || 0;
  for (var rr = 0; rr < ruinsN * 2; rr++) {
    var rc = cand[rng.int(0, Math.max(0, Math.min(cand.length - 1, 1500)))];
    if (rc === undefined) break;
    ruins.push({ cell: rc, name: baseLang.name(), abandoned: rng.int(Math.min(founded + 50, scream), scream + 200), peak: rng.int(2000, 200000), culture: 0, kind: 'colonial ruin' });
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
  W.ruins = ruins; W.history = log.sort(function (a, b) { return a.year - b.year; }); W.founded = founded;
  W.wars = W._wars || []; delete W._wars; delete W._borderNoise;
  W.factions = WM.Civ.factions(W, P, rng, alive.filter(function (p) { return p.popNow > 0; }));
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
  cities.forEach(function (ct) { var d = WM.Civ.gc(g, ct.cell, c); if (d < bd) { bd = d; best = ct; } });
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
    if (out.some(function (o) { return WM.Civ.gc(g, o.cell, c) < minD; })) continue;
    out.push({ cell: c, pop: pop[c] });
  }
  return out;
};

WM.Civ.terrainCost = function (W, j) {
  var h = W.elev[j];
  if (h <= 0) return W.grid ? 6 : 6; // sea crossings are expensive for territory
  var c = 1 + Math.max(0, h - 500) / 900;
  if (W.ice[j] === 2) c += 4;
  var b = W.biome[j]; if (b === 15 || b === 17) c += 1; if (b === 12) c += 1.5;
  return c;
};

WM.Civ.updatePolities = function (W, P, rng, pop, cult, owner, polities, cultures, cities, year, log, newPolity, newCulture, TLnow, war, present) {
  var g = W.grid, N = g.N, i, k;
  var alive = polities.filter(function (p) { return p.alive; });
  // capitals that depopulated collapse
  alive.forEach(function (p) {
    if (pop[p.capital] < 30) {
      var inherit = cities.filter(function (c) { return owner[c.cell] === p.id; })[0];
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
  var dist = new Float64Array(N).fill(Infinity), own = new Int16Array(N).fill(-1), hp = new WM.Heap(N);
  alive.forEach(function (p) { dist[p.capital] = 0; own[p.capital] = p.id; hp.push(0, p.capital); });
  while (hp.n > 0) {
    var c = hp.pop(), d = hp.topKey; if (d > dist[c]) continue;
    var pw = polities[own[c]].power;
    for (k = 0; k < 8; k++) {
      var j = g.nbr[c * 8 + k]; if (j < 0) continue;
      var tc = WM.Civ.terrainCost(W, j) * bn[j];
      if (W.river[j] >= 3 && W.rec[c] !== j && W.rec[j] !== c) tc += 0.45 * W.river[j]; // major rivers make natural frontiers
      var nd = d + g.nd[c * 8 + k] * tc / (pw / 3);
      if (nd < dist[j] && nd < reach * 3) { dist[j] = nd; own[j] = own[c]; hp.push(nd, j); }
    }
  }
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
      for (i = 0; i < N; i++) if (cult[i] === parentCult && WM.Civ.gc(g, i, ct.cell) < 600) cult[i] = cu.id;
    }
    log.push({ year: year, cell: ct.cell, text: (o >= 0 ? ct.name + ' breaks away from ' + polities[o].name + ', proclaiming the ' : 'The settlers of ' + ct.name + ' organise as the ') + np.name + '.' });
  });
  alive.forEach(function (p) { p.fragile = false; });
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
      for (i = 0; i < N; i++) if (pop[i] > 0 && owner[i] === win.id && WM.Civ.gc(g, i, lose.capital) < 500) pop[i] *= 0.85;
      log.push({ year: year, cell: lose.capital, text: warName + ': ' + win.name + ' conquers ' + lose.name + '.' });
    } else {
      log.push({ year: year, cell: lose.capital, text: warName + ' between ' + A.name + ' and ' + B.name + ' ends in ' + rng.pick(['a bloody stalemate', 'a negotiated border', 'exhaustion', 'a dynastic marriage', 'an uneasy truce']) + '.' });
    }
  });
  // tag-driven present-day politics
  if (year + 20 > present) {
    alive = polities.filter(function (p) { return p.alive; }).sort(function (x, y) { return y.pop - x.pop; });
    if (P.civilWar && alive.length) {
      var big = alive[0], far2 = cities.filter(function (c) { return owner[c.cell] === big.id && c.cell !== big.capital; }).sort(function (x, y) { return WM.Civ.gc(g, y.cell, big.capital) - WM.Civ.gc(g, x.cell, big.capital); })[0];
      if (far2) {
        var rebels = newPolity(far2.cell, cult[far2.cell] >= 0 ? cult[far2.cell] : 0, year, rng.pick(['Military junta', 'Republic', 'Theocracy']));
        rebels.rebelOf = big.id; rebels.name = rng.pick(['Restored ', 'Free ', 'Loyalist ', 'True ']) + big.name.replace(/^(Kingdom of |Holy |Free State of )/, '');
        for (i = 0; i < N; i++) if (owner[i] === big.id && WM.Civ.gc(g, i, far2.cell) < WM.Civ.gc(g, i, big.capital)) owner[i] = rebels.id;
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
    inTree.forEach(function (a) { for (var b = 0; b < n; b++) { if (used[b]) continue; var d = WM.Civ.gc(g, cities[a].cell, cities[b].cell); if (d < bd) { bd = d; best = [a, b]; } } });
    if (!best) break; used[best[1]] = 1; inTree.push(best[1]); edges.push(best);
  }
  for (var e = 0; e < Math.floor(n / 4); e++) { var a = rng.int(0, n - 1), b = rng.int(0, n - 1); if (a !== b && WM.Civ.gc(g, cities[a].cell, cities[b].cell) < 2500) edges.push([a, b]); }
  edges.forEach(function (ed) {
    var path = WM.Civ.astar(W, cities[ed[0]].cell, cities[ed[1]].cell);
    if (path) out.push({ a: ed[0], b: ed[1], path: path.cells, sea: path.sea });
  });
  return out;
};
WM.Civ.astar = function (W, s, t) {
  var g = W.grid, N = g.N, gs = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), hp = new WM.Heap(1024);
  gs[s] = 0; hp.push(0, s); var count = 0, sea = false;
  while (hp.n > 0 && count++ < 60000) {
    var c = hp.pop(); if (c === t) break;
    for (var k = 0; k < 8; k++) {
      var j = g.nbr[c * 8 + k]; if (j < 0) continue;
      var land = W.elev[j] > 0;
      var cost = g.nd[c * 8 + k] * (land ? WM.Civ.terrainCost(W, j) * (W.river[j] && W.river[c] ? 0.8 : 1) : 3.5);
      var ng = gs[c] + cost;
      if (ng < gs[j]) { gs[j] = ng; prev[j] = c; hp.push(ng + WM.Civ.gc(g, j, t), j); }
    }
  }
  if (prev[t] < 0) return null;
  var path = [t], cur = t;
  while (cur !== s && path.length < 5000) { cur = prev[cur]; path.push(cur); if (W.elev[cur] <= 0) sea = true; }
  return { cells: path.reverse(), sea: sea };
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
