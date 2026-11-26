/* Settlement generator: site, physical form, map geometry, history, validation and export.

   The site, terrain and map are application models. Terrain is synthetic (the vault has no settlement-scale map) and is
   labelled so. The map is built from the settlement model: districts come from its purpose, facilities and history, and
   roads are routed over the terrain (no route crosses water without a bridge or a pressurised link). History is an
   optional, event-driven hindcast that ends at the settlement's present population; it can stagnate or decline. */
'use strict';
(function () {
  var ST = WM.Settlement, D = ST.D, put = ST.put, has = ST.has, linkName = ST.linkName;
  var SP = ST.SPACE = {};
  var cap = function (s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); };

  /* ---------- site types: base factor scores (0..1), terrain features, hazards ---------- */
  // water food build shelter resource defence route coast energy hazard
  var SITE = {
    Coastal: [0.8, 0.6, 0.7, 0.5, 0.3, 0.4, 0.8, 1, 0.5, 0.4, ['Coastline', 'Beaches and dunes'], ['Storm surge']],
    River: [1, 0.8, 0.7, 0.4, 0.3, 0.4, 0.9, 0.3, 0.6, 0.45, ['River', 'Floodplain'], ['Flooding']],
    Island: [0.6, 0.4, 0.5, 0.5, 0.3, 0.9, 0.5, 1, 0.4, 0.4, ['Island', 'Coastline'], ['Storm surge']],
    Plain: [0.5, 0.8, 1, 0.2, 0.3, 0.2, 0.8, 0.1, 0.5, 0.15, ['Open plain'], ['High winds']],
    Hill: [0.5, 0.5, 0.6, 0.6, 0.5, 0.7, 0.5, 0.1, 0.5, 0.2, ['Hills', 'Springs'], ['Landslides']],
    Mountain: [0.5, 0.2, 0.3, 0.8, 0.9, 1, 0.3, 0.1, 0.6, 0.45, ['Mountains', 'Cliffs', 'Natural pass'], ['Landslides', 'Avalanches']],
    Valley: [0.8, 0.7, 0.6, 0.7, 0.5, 0.6, 0.6, 0.1, 0.7, 0.35, ['Valley floor', 'Stream'], ['Flooding']],
    Plateau: [0.4, 0.5, 0.8, 0.3, 0.5, 0.9, 0.4, 0.1, 0.6, 0.2, ['Plateau', 'Escarpment'], ['High winds']],
    Desert: [0.15, 0.1, 0.9, 0.2, 0.6, 0.4, 0.5, 0.1, 0.9, 0.3, ['Sand and rock desert'], ['Dust storms', 'Drought']],
    Forest: [0.7, 0.5, 0.5, 0.7, 0.5, 0.6, 0.4, 0.1, 0.5, 0.25, ['Forest', 'Clearings'], ['Wildfire']],
    Marsh: [0.9, 0.5, 0.2, 0.4, 0.2, 0.6, 0.3, 0.3, 0.3, 0.4, ['Wetlands', 'Channels'], ['Flooding', 'Disease']],
    Ice: [0.6, 0.05, 0.6, 0.3, 0.4, 0.5, 0.4, 0.2, 0.3, 0.4, ['Ice sheet', 'Crevasses'], ['Crevasses', 'Whiteouts']],
    Cave: [0.5, 0.1, 0.5, 1, 0.6, 1, 0.3, 0.1, 0.5, 0.25, ['Caves and subterranean spaces'], ['Cave-ins']],
    Crater: [0.3, 0.2, 0.7, 0.6, 0.8, 0.6, 0.3, 0.1, 0.6, 0.3, ['Crater floor', 'Crater rim'], ['Rockfall']],
    Underground: [0.5, 0.1, 0.5, 1, 0.6, 1, 0.3, 0, 0.5, 0.25, ['Excavated caverns'], ['Cave-ins', 'Air-system failure']],
    Orbital: [0.2, 0.1, 0.5, 0.5, 0.3, 0.5, 1, 0, 0.8, 0.3, ['Vacuum'], ['Decompression', 'Debris strikes']],
    Ocean: [0.8, 0.6, 0.2, 0.2, 0.4, 0.6, 0.6, 1, 0.6, 0.4, ['Open ocean'], ['Storms', 'Platform failure']],
    Asteroid: [0.1, 0, 0.4, 0.8, 1, 0.8, 0.5, 0, 0.6, 0.35, ['Rock and ice', 'Microgravity'], ['Decompression', 'Rock bursts']]
  };
  var FACT = ['water', 'food', 'build', 'shelter', 'resource', 'defence', 'route', 'coast', 'energy', 'hazard'];
  var FACT_LABEL = { water: 'fresh water', food: 'food potential', build: 'buildable ground', shelter: 'natural shelter', resource: 'resources', defence: 'defensibility', route: 'routes and access', coast: 'coast or landing', energy: 'energy', hazard: 'hazard exposure' };
  SP.SITE = SITE;

  var impliedSite = function (list) {
    var kinds = list.map(function (s) { var f = SP.MAP && SP.MAP.parseFeature(s); return f ? f.kind : ''; });
    return [['island', 'Island'], ['coast', 'Coastal'], ['valley', 'Valley'], ['river', 'River'], ['marsh', 'Marsh'], ['crater', 'Crater'], ['plateau', 'Plateau'], ['mountains', 'Mountain'], ['hills', 'Hill'], ['desert', 'Desert'], ['ice', 'Ice'], ['forest', 'Forest']].filter(function (p) { return kinds.indexOf(p[0]) >= 0; }).map(function (p) { return p[1]; })[0] || 'Plain';
  };
  SP.site = function (M, C, R) {
    var cls = ST.cls(M), fr = M.foundingRec, T = M.themes || {}, w = C.w;
    var forced = { ring: 'Orbital', tunnel: /Asteroid/.test(cls.n) ? 'Asteroid' : 'Underground', platform: 'Ocean' }[cls.form];
    var wt = { water: 1, food: 0.6, build: 0.8, shelter: 0.3, resource: 0.3, defence: 0.3, route: 0.6, coast: 0.2, energy: 0.3, hazard: -1 };
    Object.keys(fr.site).forEach(function (k) { wt[k] = (wt[k] || 0) + fr.site[k]; });
    var typeW = function (t) {
      var x = 1, tags = C.tags || [];
      if (/Orbital|Ocean|Asteroid|Underground/.test(t)) return 0;
      if (tags.indexOf('Desert World') >= 0) x *= t === 'Desert' ? 5 : /Marsh|Forest|River/.test(t) ? 0.2 : 1;
      if (tags.indexOf('Oceanic World') >= 0) x *= /Coastal|Island/.test(t) ? 5 : 0.4;
      if (C.temp === 'frozen') x *= t === 'Ice' ? 5 : /Forest|Marsh/.test(t) ? 0.1 : 1;
      if (C.temp === 'burning') x *= /Cave|Crater|Plateau/.test(t) ? 3 : /Forest|Marsh|Ice/.test(t) ? 0 : 1;
      if (!C.breathable) x *= /Crater|Cave|Plain|Plateau/.test(t) ? 2 : /Forest|Marsh/.test(t) ? 0.2 : 1;
      if (/none|microbial/.test(C.bio || '')) x *= /Forest|Marsh/.test(t) ? 0.05 : 1;
      if (t === 'Ice' && /warm|burning/.test(C.temp || '')) x = 0; if (t === 'Cave') x *= 0.5;
      return x;
    };
    var siteOf = function (t, noise) { var s = SITE[t] || SITE.Plain, o = {}; FACT.forEach(function (f, i) { o[f] = WM.clamp(s[i] + (noise ? (R() - 0.5) * 0.3 : 0), 0, 1); }); return o; };
    var score = function (sc) { var v = 0; FACT.forEach(function (f) { v += (wt[f] || 0) * sc[f]; }); return v; };
    var chosen, cands = [], given = ST.get(M, 'siteType'), why;
    // map features written in the note imply the site when the note does not name one
    var mfSrc = ST.source(M, 'mapFeatures'), mf = (mfSrc === 'vault' || mfSrc === 'user' || (M.locks.mapFeatures && mfSrc !== 'missing')) ? ST.get(M, 'mapFeatures') : null, implied = null;
    if (mf && !forced && !(has(given) && ST.fixed(M, 'siteType'))) {
      var kinds = mf.map(function (s) { var f = SP.MAP && SP.MAP.parseFeature(s); return f ? f.kind : ''; });
      implied = impliedSite(mf);
    }
    // a simulated planet: the settlement stands on a real cell of it, whose land gives the site and the map's features
    var A = !forced && SP.anchor ? SP.anchor(M, C, wt) : null, planetSite = A && !mf && !(has(given) && ST.fixed(M, 'siteType')) ? impliedSite(A.feats) : null;
    if (has(given) && ST.fixed(M, 'siteType')) { chosen = { type: SITE[given] ? given : 'Plain', scores: siteOf(SITE[given] ? given : 'Plain', false) }; why = 'Defined in the note.'; }
    else if (implied) { chosen = { type: implied, scores: siteOf(implied, false) }; why = 'Implied by the map features in the note (' + mf.join('; ') + ').'; }
    else if (planetSite) { chosen = { type: planetSite, scores: siteOf(planetSite, false) }; why = 'Read from the simulated planet at ' + A.where + ' (' + A.how + '): ' + A.feats.join('; ') + '.'; }
    else if (forced) { chosen = { type: forced, scores: siteOf(forced, true) }; why = 'A ' + cls.n.toLowerCase() + ' has a ' + forced.toLowerCase() + ' site.'; }
    else {
      var types = Object.keys(SITE).filter(function (t) { return typeW(t) > 0; });
      for (var i = 0; i < 7; i++) { var t = ST.pickW(R, types, typeW); var sc = siteOf(t, true); cands.push({ type: t, scores: sc, score: score(sc) }); }
      cands.sort(function (a, b) { return b.score - a.score; });
      chosen = cands[0];
      var top = FACT.map(function (f) { return { f: f, v: (wt[f] || 0) * chosen.scores[f] }; }).sort(function (a, b) { return b.v - a.v; }).slice(0, 3);
      why = 'Best of ' + cands.length + ' candidate sites for ' + fr.n.toLowerCase() + ' (score ' + chosen.score.toFixed(2) + ' against ' + (cands[1] ? cands[1].type.toLowerCase() + ' ' + cands[1].score.toFixed(2) : 'none') + '): strongest on ' + top.map(function (x) { return FACT_LABEL[x.f]; }).join(', ') + '. The founding reason raised the weight of ' + Object.keys(fr.site).filter(function (k) { return fr.site[k] > 0; }).map(function (k) { return FACT_LABEL[k]; }).join(', ') + '.';
    }
    var s = SITE[chosen.type] || SITE.Plain;
    var hz = s[11].map(function (n) { return { n: n, from: 'site (' + chosen.type.toLowerCase() + ')' }; }).concat(C.hazards || []);
    if (A) Object.keys(A.hz).forEach(function (k) { if (A.hz[k] >= 0.3 && SP.HZ_NAME[k]) hz.push({ n: SP.HZ_NAME[k], from: 'planet simulation (' + Math.round(A.hz[k] * 100) + '% exposure)' }); });
    M.ent.site = { type: chosen.type, scores: chosen.scores, candidates: cands.map(function (c) { return { type: c.type, score: +c.score.toFixed(2) }; }), weights: wt, hazards: hz, synthetic: !A, why: why, anchor: A };
    put(M, 'siteType', chosen.type, A && planetSite ? 'Planet simulation (the land at the settlement’s cell)' : 'Application rule (site suitability)', why);
    put(M, 'terrain', s[10].slice(), A ? 'Planet simulation' : 'Application rule (synthetic terrain)', A ? 'The regional land around ' + A.where + (A.biome ? ' (' + A.biome.toLowerCase() + ')' : '') + '; the map’s fine detail is simulated within it.' : 'Synthetic: generated for this site type, not read from a map.');
    if (A) {
      put(M, 'mapLocation', A.where, 'Planet simulation', 'Where the settlement stands on the simulated planet: ' + A.how + (A.city ? '' : '') + '. Write this into the note to keep the place.', 'derived');
      if (!mf) put(M, 'mapFeatures', A.feats, 'Planet simulation (the coast, river, relief, biome, wind and ore of the settlement’s cell)', 'Read from the simulated planet at ' + A.where + ': the river follows the planet’s drainage (Strahler order ' + (A.river ? A.river.order : 0) + '), the ground rises toward the higher neighbouring land, and the wind is the year’s mean. Write these into the note to keep this land.', 'derived');
    }
    var clim = { frozen: 'Frozen', cold: 'Cold', varcold: 'Cold, with wild seasonal swings', temperate: 'Temperate', warm: 'Warm', varwarm: 'Warm, with wild seasonal swings', burning: 'Searing' }[C.temp] || 'Temperate (assumed)';
    if (A && A.temp !== null) clim = (A.temp < -10 ? 'Frozen' : A.temp < 4 ? 'Cold' : A.temp < 17 ? 'Temperate' : A.temp < 26 ? 'Warm' : 'Hot') + (A.rain !== null ? (A.rain < 250 ? ' and arid' : A.rain > 1800 ? ' and very wet' : A.rain > 1000 ? ' and wet' : '') : '') + ' (mean ' + Math.round(A.temp) + ' °C' + (A.rain !== null ? ', ' + A.rain + ' mm of rain a year' : '') + (A.biome ? '; ' + A.biome.toLowerCase() : '') + ', ' + A.alt + ' m above sea level)';
    if (/ring|tunnel|tower/.test(cls.form)) clim = 'Controlled interior; outside: ' + clim.toLowerCase();
    put(M, 'climate', clim, A ? 'Planet simulation' : 'Derived value', A ? 'The simulated planet’s climate at ' + A.where + '.' : w ? 'From the world’s temperature (' + C.temp + ').' : 'No world: assumed.', 'derived');
    var etl = ST.get(M, 'effectiveTL');
    var water = chosen.type === 'River' || chosen.type === 'Valley' ? ['River'] : /Coastal|Island|Ocean/.test(chosen.type) ? (etl >= 3 ? ['Desalination'] : ['Wells', 'Rain cisterns']) : chosen.type === 'Ice' || chosen.type === 'Asteroid' ? ['Ice mining'] : chosen.type === 'Desert' ? ['Deep wells', 'Condensers'] : chosen.type === 'Orbital' ? ['Shipped water and reclamation'] : ['Wells', 'Springs'];
    put(M, 'waterSource', water, 'Application rule', 'Follows the site type.');
    put(M, 'hazards', hz.map(function (h) { return h.n; }), 'Derived value', 'Site hazards plus those from the world: ' + (C.hazards || []).map(function (h) { return h.n + ' (' + h.from + ')'; }).join(', ') + '.', 'derived');
  };

  /* ---------- physical form: districts and neighbourhoods ---------- */
  var FAC_DISTRICT = { housing: ['Residential'], farms: ['Agricultural', 'Residential'], granary: ['Agricultural', 'Market', 'Historic core'], pens: ['Agricultural'], foodplant: ['Industrial', 'Agricultural'],
    water: ['Utility and infrastructure zone'], power: ['Utility and infrastructure zone', 'Industrial'], sanitation: ['Utility and infrastructure zone'], lifesupport: ['Utility and infrastructure zone', 'Protected or restricted zone'],
    clinic: ['Residential', 'Civic', 'Historic core'], hospital: ['Civic', 'Residential'], lab: ['Academic or research', 'Protected or restricted zone'], mine: ['Industrial'], refinery: ['Industrial'], factory: ['Industrial'], fabber: ['Industrial'],
    workshop: ['Industrial', 'Warehouse and logistics', 'Market'], scrapyard: ['Industrial', 'Informal settlement'], sawmill: ['Industrial'], warehouse: ['Warehouse and logistics', 'Port or waterfront', 'Starport', 'Industrial'],
    depot: ['Warehouse and logistics', 'Starport'], admin: ['Administrative', 'Civic', 'Historic core'], court: ['Administrative', 'Civic'], office: ['Commercial', 'Corporate', 'Administrative'], school: ['Residential', 'Civic'],
    temple: ['Religious', 'Historic core'], market: ['Market', 'Commercial', 'Historic core'], blackmarket: ['Slum or neglected district', 'Informal settlement', 'Market', 'Port or waterfront'], inn: ['Market', 'Entertainment', 'Port or waterfront', 'Starport'],
    venue: ['Entertainment', 'Commercial'], barracks: ['Military'], armoury: ['Military'], walls: ['Military', 'Historic core'], watch: ['Military', 'Historic core', 'Civic'], comms: ['Utility and infrastructure zone', 'Administrative'],
    datacentre: ['Corporate', 'Protected or restricted zone'], emergency: ['Civic'], port: ['Starport', 'Port or waterfront'], pad: ['Starport', 'Port or waterfront'], docks: ['Port or waterfront'], customs: ['Starport', 'Port or waterfront'],
    shipyard: ['Port or waterfront', 'Starport', 'Industrial'], corphq: ['Corporate'], fuel: ['Starport', 'Port or waterfront', 'Utility and infrastructure zone'], ruinsite: ['Ruins or abandoned quarter', 'Protected or restricted zone', 'Academic or research'] };
  SP.physical = function (M, C, R) {
    var L = ST.lang(M, R), cls = ST.cls(M), tier = cls.tier, T = M.themes || {}, fr = M.foundingRec, facs = M.ent.facilities || [], pop = ST.get(M, 'population') || 0, etl = ST.get(M, 'effectiveTL');
    var mods = ST.modules(M), kind = ST.kindOf(cls), st = ST.get(M, 'status') || '';
    var hasF = function (k) { return facs.some(function (f) { return f.key === k; }); };
    var want = [];
    var addD = function (t) { if (want.indexOf(t) < 0 || t === 'Residential') want.push(t); };
    if (tier <= 1) { addD('Residential'); if (facs.some(function (f) { return /mine|lab|factory|refinery|ruinsite|barracks/.test(f.key || ''); })) addD(hasF('barracks') ? 'Military' : hasF('lab') ? 'Academic or research' : 'Industrial'); if (M.ent.port) addD(etl >= 4 ? 'Starport' : 'Port or waterfront'); }
    else {
      addD(ST.get(M, 'age') > 60 ? 'Historic core' : tier >= 3 ? 'Administrative' : 'Market'); addD('Residential');
      if (M.ent.port) addD(/Starport|Landing|Docking|Shuttle|Cargo/.test(M.ent.port.type) ? 'Starport' : 'Port or waterfront');
      if (facs.some(function (f) { return /mine|refinery|factory|sawmill|foodplant/.test(f.key || ''); })) addD('Industrial');
      if (hasF('farms') && C.breathable && cls.form === 'terrain' && (kind === 'rural' || /Agric/.test(fr.n) || tier <= 2)) addD('Agricultural');
      if (hasF('market') && tier >= 2) addD('Market'); if (tier >= 3) addD('Administrative');
      if (hasF('temple') && (T.religion || /Relig|Pilgrim/.test(fr.n))) addD('Religious'); if (hasF('barracks') && (T.war || /Military|Strategic/.test(fr.n))) addD('Military');
      if (hasF('lab') && /Research|unique/.test(fr.n)) addD('Academic or research'); if (hasF('corphq') || (mods.corporate && tier >= 3)) addD('Corporate');
      if (hasF('venue') && tier >= 3) addD('Entertainment'); if (tier >= 3 && (T.decline || T.crime || mods.corporate || T.outsiders)) addD(R() < 0.5 ? 'Informal settlement' : 'Slum or neglected district');
      if (/Declin|Abandon|Ruin/.test(st) || hasF('ruinsite')) addD('Ruins or abandoned quarter'); if (tier >= 3 && (T.secrets || hasF('lifesupport'))) addD('Protected or restricted zone');
      if (tier >= 3) addD('Utility and infrastructure zone'); if (tier >= 3 && M.ent.port) addD('Warehouse and logistics'); if (tier >= 3) addD('Commercial');
      var nWant = [2, 3, 4, 7, 10][tier]; while (want.length < nWant) want.push('Residential');
      want = want.slice(0, Math.max(nWant, Math.min(want.length, nWant + 2)));
    }
    var used = {}, defined = has(M.vault.districts) || has(M.user.districts) ? ST.get(M, 'districts') : null;
    var nameFor = function (t) { var pool = (D.DISTRICT_WORDS[t] || ['Quarter']).filter(function (x) { return !used[x]; }); var n = pool.length && R() < 0.65 ? R.pick(pool) : L.name() + ' ' + R.pick(t === 'Residential' ? ['Rows', 'Heights', 'End', 'Green', 'Court'] : ['Quarter', 'Side', 'Ward', 'Reach']); used[n] = 1; return cap(n); };
    var dists = (defined ? defined.map(function (nm) { var s = linkName(nm), m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(s), ty = m ? D.districtOf(m[2].trim()) || D.DISTRICTS.filter(function (d) { return d.n.toLowerCase() === m[2].trim().toLowerCase(); })[0] : null; if (ty) return { name: m[1], type: ty.n, defined: true }; var t = D.DISTRICTS.filter(function (d) { return s.toLowerCase().indexOf(d.n.toLowerCase().split(' ')[0]) >= 0; })[0]; return { name: s, type: t ? t.n : 'Residential', defined: true }; }) : want.map(function (t) { return { name: nameFor(t), type: t }; }));
    var weights = { Residential: 3, 'Informal settlement': 2, 'Slum or neglected district': 2, Agricultural: 2.5, Industrial: 1.5, 'Historic core': 1, Starport: 1.2, Commercial: 1.2, Market: 1 };
    var totW = dists.reduce(function (a, d) { return a + (weights[d.type] || 0.6); }, 0), factions = M.ent.factions || [];
    dists = dists.map(function (d, i) {
      var spec = D.districtOf(d.type) || { use: 'Mixed', near: 'any', theme: '' }, share = (weights[d.type] || 0.6) / totW, resid = /Residential|Informal|Slum|Historic|Agricultural|Market|Commercial/.test(d.type) ? 1 : 0.15;
      var ctl = factions.filter(function (f) { return (f.theme === 'crime' && /Slum|Informal|Port/.test(d.type)) || (f.theme === 'corporate' && /Corporate|Industrial|Starport/.test(d.type)) || (f.theme === 'religion' && d.type === 'Religious') || (f.theme === 'war' && d.type === 'Military'); })[0];
      return { id: 'd' + (i + 1), name: d.name, type: d.type, use: spec.use, near: spec.near, theme: spec.theme, share: share, pop: 0, residentWeight: share * resid, defined: !!d.defined,
        controller: ctl ? ctl.id : null, controllerName: ctl ? ctl.name : (/Corporate|Starport|Industrial/.test(d.type) && (ST.get(M, 'patron') || [])[0] ? linkName(ST.get(M, 'patron')[0]) : 'The ' + String(ST.get(M, 'government') || 'administration').toLowerCase()),
        security: /Military|Protected|Corporate|Administrative/.test(d.type) ? 'High' : /Slum|Informal|Ruins/.test(d.type) ? 'Low' : 'Moderate', character: R.pick(D.NB_CHARACTER), facilities: [], neighbourhoods: [], traces: [] };
    });
    var rw = dists.reduce(function (a, d) { return a + d.residentWeight; }, 0) || 1;
    dists.forEach(function (d) { d.pop = ST.roundPop(pop * d.residentWeight / rw); d.groups = (M.ent.groups || []).filter(function (g) { return (/Slum|Informal/.test(d.type) && g.standing === 'marginal') || (/Historic|Administrative|Corporate/.test(d.type) && g.standing === 'elite') || (!/Slum|Informal|Historic|Administrative|Corporate/.test(d.type) && g.standing === 'middling'); }).slice(0, 2).map(function (g) { return g.name; }); });
    facs.forEach(function (f) {
      var pref = FAC_DISTRICT[f.key] || [], d = null;
      for (var i = 0; i < pref.length && !d; i++) d = dists.filter(function (x) { return x.type === pref[i]; })[0];
      if (!d) d = dists.filter(function (x) { return x.type === 'Historic core' || x.type === 'Market' || x.type === 'Administrative'; })[0] || dists[0];
      if (d) { f.district = d.id; d.facilities.push(f.id); }
    });
    // neighbourhoods for towns and cities; a neighbourhood may span two districts
    var nbs = [];
    if (tier >= 3) dists.forEach(function (d) {
      var n = /Residential|Informal|Slum|Historic/.test(d.type) ? R.int(2, 3) : R.int(1, 2);
      for (var k = 0; k < n; k++) {
        var nb = { id: 'h' + (nbs.length + 1), name: cap(L.name() + R.pick([' Street', ' Row', ' Corner', ' Yards', ' Lanes', ' Square', ' Steps', ''])), districts: [d.id], character: R.pick(D.NB_CHARACTER), use: d.use, pop: ST.roundPop(d.pop / n * (0.6 + 0.8 * R())),
          group: (d.groups || [])[0] || ((M.ent.groups || [])[0] || {}).name, security: d.security, issue: R.pick(['rents are rising', 'a feud between two families', 'a building collapsed last month', 'patrols have stopped coming', 'a new arrival is buying up property', 'the water runs brown', 'a shrine was vandalised', 'nothing works after dark']), locations: d.facilities.slice(k, k + 2) };
        if (R() < 0.15 && dists.length > 1) { var o = R.pick(dists.filter(function (x) { return x !== d; })); nb.districts.push(o.id); o.neighbourhoods.push(nb.id); }
        d.neighbourhoods.push(nb.id); nbs.push(nb);
      }
    });
    M.ent.districts = dists; M.ent.neighbourhoods = nbs;
    var area = tier <= 1 ? 'areas' : 'districts';
    put(M, 'districts', dists.map(function (d) { return d.name + ' (' + d.type + ')'; }), 'Application rule (districts from purpose, facilities and themes)', 'The ' + area + ' a ' + cls.n.toLowerCase() + ' needs: ' + dists.map(function (d) { return d.type.toLowerCase(); }).join(', ') + '. Names are generated, not a modern template.');
    put(M, 'neighbourhoods', nbs.map(function (n) { return n.name; }), 'Procedural generation');
    put(M, 'landUse', dists.map(function (d) { return d.use; }).filter(function (x, i, a) { return a.indexOf(x) === i; }), 'Derived value', null, 'derived');
    var dens = cls.form === 'tower' ? 'Extreme' : tier >= 4 ? (mods.corporate ? 'Extreme' : 'High') : tier >= 3 ? 'High' : tier >= 2 ? 'Moderate' : 'Low';
    put(M, 'density', dens, 'Derived value', null, 'derived');
    var planned = /Planned|Corporate|Colonial|Military/.test(ST.get(M, 'originType')) && etl >= 2;
    var layout = { ring: 'Rotating ring with spokes', tunnel: 'Branching tunnels and chambers', platform: 'Linked platforms', tower: 'Stacked levels' }[cls.form] || (planned ? (tier >= 2 ? 'Planned grid around a core' : 'Planned compound') : kind === 'rural' ? 'Clustered around the centre, paths to the fields' : 'Organic, following the ground');
    put(M, 'layout', layout, 'Application rule', planned ? 'A planned origin (' + ST.get(M, 'originType') + ') gets a regular plan.' : 'Grew without a plan, so streets follow the terrain.');
    put(M, 'construction', etl >= 4 ? (C.breathable ? 'Prefab and printed composites' : 'Sealed prefab modules') : etl >= 3 ? 'Concrete, steel and glass' : etl >= 2 ? 'Brick, stone and timber' : 'Timber, wattle and stone', 'Application rule (by technology)');
    var morph = { ring: 'Orbital habitat', tunnel: /Asteroid/.test(cls.n) ? 'Asteroid settlement' : 'Underground settlement', platform: 'Floating settlement', tower: cls.n === 'Arcology' ? 'Arcology' : 'Megastructure or enclosed habitat' }[cls.form] || (!C.breathable ? 'Dome or sealed habitat' : '');
    put(M, 'specialMorphology', morph, 'Derived value', morph ? 'From the class and atmosphere; it changes the physical model, not only its look.' : null, 'derived');
    SP.buildMap(M, C);
    var fpKm2 = M.ent.map ? M.ent.map.footKm2 : 0;
    put(M, 'footprint', fpKm2 ? (fpKm2 < 1 ? Math.round(fpKm2 * 100) + ' ha' : fpKm2.toFixed(fpKm2 < 10 ? 1 : 0) + ' km²') + ' (application estimate)' : '', 'Application estimate', 'Area from population and density.', 'derived');
  };

  /* ---------- history ---------- */
  SP.history = function (M, C, R) {
    var cls = ST.cls(M), age = ST.get(M, 'age') || 0, cur = ST.get(M, 'currentYear'), founded = ST.get(M, 'founded'), P = ST.get(M, 'population') || 0, T = M.themes || {};
    var simFlag = ST.get(M, 'historicalSimulation'), iv = ST.get(M, 'simulationInterval');
    var mode = has(iv) ? iv : simFlag === true ? 'Annual' : age >= 5 ? 'Timeline' : 'None';
    put(M, 'simulationInterval', mode, 'Application default', 'Timeline for settlements older than five years; set Annual, Five Years or Decadal for a year-by-year simulation.', 'derived');
    mode = ST.get(M, 'simulationInterval');
    put(M, 'historicalSimulation', /Annual|Five|Decadal/.test(mode), 'Derived value', null, 'derived');
    M.ent.events = []; M.ent.phases = []; M.ent.popHistory = [];
    if (mode === 'None' || !(age > 0)) { put(M, 'history', [], 'Application rule', 'History is off.'); put(M, 'historicalEvents', []); SP.dateMap(M); return; }
    var dt = mode === 'Annual' ? 1 : mode === 'Five Years' ? 5 : mode === 'Decadal' ? 10 : Math.max(1, Math.round(age / 40));
    var start = has(ST.get(M, 'simulationStart')) ? Math.max(founded, ST.get(M, 'simulationStart')) : founded, end = has(ST.get(M, 'simulationEnd')) ? Math.min(cur, ST.get(M, 'simulationEnd')) : cur;
    var ind = (ST.get(M, 'industries') || []).map(function (n) { return (D.industryOf(n) || {}).theme; }).join(' '), site = M.ent.site || {}, hz = (ST.get(M, 'hazards') || []).join(' ');
    var s = { pop: Math.max(1, ST.get(M, 'foundingPopulation') || 20), prosperity: 0.45, stability: 0.6, infra: 0.25, dependence: ST.get(M, 'profile') === 'Distant Lights' ? 0.85 : (ST.get(M, 'patron') || []).length ? 0.5 : 0.25, connectivity: 0.35, security: 0.3, growth: 0 };
    var r0 = ST.get(M, 'profile') === 'Distant Lights' ? 0.08 : cls.tier >= 3 ? 0.035 : 0.025, K = Math.max(P * 1.25, s.pop * 2);
    var needOK = function (need) {
      switch (need) { case 'farming': return /farming/.test(ind); case 'water': return /River|Coastal|Island|Valley|Marsh|Ocean/.test(site.type || ''); case 'seismic': return /Earthquake|ground/.test(hz); case 'dense': return s.pop > 3000;
        case 'unstable': return s.stability < 0.45; case 'corporate': return !!(T.corporate || /Corporate/.test(ST.get(M, 'originType'))); case 'religion': return !!T.religion; case 'tech': return ST.get(M, 'effectiveTL') >= 3;
        case 'connected': return s.connectivity > 0.4; case 'extraction': return /extraction/.test(ind); case 'industry': return /industry|extraction/.test(ind); case 'ruins': return !!(M.ent.facilities || []).some(function (f) { return f.key === 'ruinsite'; });
        case 'dependent': return s.dependence > 0.5; case 'collapse': return s.stability < 0.25 || s.prosperity < 0.2; case 'prosperous': return s.prosperity > 0.6; default: return true; }
    };
    var timeline = mode === 'Timeline', nEvents = WM.clamp(Math.round(age / 25) + cls.tier, 2, 14), sched = [];
    // a sequence set in the note or edited in this session is followed as written: no random events are added
    var fixedEv = ST.fixed(M, 'historicalEvents') ? SP.parseEvents(ST.get(M, 'historicalEvents'), start, end) : null;
    M.ent.histFixed = !!fixedEv;
    if (fixedEv) timeline = false;
    if (timeline) { for (var e = 0; e < nEvents; e++) sched.push(start + 1 + Math.floor(R() * Math.max(1, end - start - 1))); sched.sort(function (a, b) { return a - b; }); }
    var lam = 0.025 + cls.tier * 0.012;
    var dists = M.ent.districts || [];
    var districtFor = function (ev) { var t = { Flood: /Port|waterfront|Residential/, Fire: /Residential|Historic|Market/, 'Arrival of migrants': /Informal|Residential/, 'New industry': /Industrial/, 'Resource exhaustion': /Ruins|Industrial/, 'Infrastructure construction': /Utility|Starport|Port/, 'New trade route': /Market|Port|Starport|Warehouse/, 'Religious schism': /Religious/, 'Corporate takeover': /Corporate|Industrial/, Contamination: /Industrial|Protected|Ruins/, War: /Military|Historic/, Raid: /Historic|Agricultural/, Earthquake: /./, 'Discovery of ruins or alien technology': /Ruins|Academic|Protected/ }[ev.n]; var c = t ? dists.filter(function (d) { return t.test(d.type); }) : []; return c.length ? R.pick(c) : null; };
    var lastPhase = null, hist = [];
    for (var yr = start, step = 0; yr <= end; yr += dt, step++) {
      var g = r0 * (0.4 + s.prosperity) * (1 - s.pop / K) * (0.6 + s.stability * 0.6) + (s.dependence > 0.6 && yr - start < 15 ? 0.03 : 0);
      s.growth = g; s.pop = Math.max(1, s.pop * Math.exp(g * dt));
      s.prosperity += (0.5 - s.prosperity) * 0.02 * dt; s.stability += (0.6 - s.stability) * 0.03 * dt; s.infra = Math.min(1, s.infra + 0.004 * dt * (0.5 + s.prosperity)); s.dependence = Math.max(0.05, s.dependence - 0.004 * dt);
      var fire = fixedEv ? fixedEv.filter(function (f) { return f.year >= yr && (f.year < yr + dt || (yr + dt > end && f.year <= end)); }) : timeline ? sched.filter(function (y) { return y >= yr && y < yr + dt; }) : (R() < 1 - Math.exp(-lam * dt) ? [yr + Math.floor(R() * dt)] : []);
      fire.forEach(function (fy) {
        if (fy && fy.map) { M.ent.events.push({ year: fy.year, n: fy.spec.n, map: true, cat: 'disaster', cause: fy.cause, trace: fy.spec.trace }); return; }
        var year = typeof fy === 'number' ? fy : fy.year;
        var ev = typeof fy === 'number' ? ST.pickW(R, D.EVENTS, function (x) { if (!needOK(x.need)) return 0; var w = x.w; if (x.cat === 'disaster') w *= 1.4 - s.infra; if (x.cat === 'economic' && x.fx.prosperity > 0) w *= 0.5 + s.prosperity; if (x.n === 'Partial evacuation' && P > s.pop * 0.5) w *= 0.1; return w; }) : fy.spec; if (!ev) return;
        var cause = typeof fy === 'number' || !fy.cause ? x2cause(ev, s) : fy.cause, before = Math.round(s.pop);
        Object.keys(ev.fx).forEach(function (k) { if (k === 'popJump') s.pop = Math.max(1, s.pop * (1 + ev.fx[k])); else if (k === 'growth') r0 += ev.fx[k] * 0.2; else s[k] = WM.clamp((s[k] || 0) + ev.fx[k], 0, 1); });
        var d = districtFor(ev), rec = { year: Math.min(end, year), n: ev.n, cat: ev.cat, cause: cause, edited: typeof fy !== 'number', effect: Object.keys(ev.fx).map(function (k) { return (k === 'popJump' ? 'population' : k) + ' ' + (ev.fx[k] > 0 ? '+' : '') + Math.round(ev.fx[k] * 100) + '%'; }).join(', '), trace: ev.trace, district: d ? d.id : null, popBefore: before };
        if (d) d.traces.push(rec.year + ': ' + ev.n.toLowerCase() + ' left ' + ev.trace);
        M.ent.events.push(rec);
      });
      var ph = step === 0 ? 'Founding' : (yr - start) < Math.max(3, age * 0.08) ? 'Survival' : s.stability < 0.3 ? 'Crisis' : s.growth > 0.02 ? 'Expansion' : s.growth < -0.004 ? 'Decline' : s.prosperity > 0.65 ? 'Prosperity' : Math.abs(s.growth) < 0.003 ? 'Stagnation' : 'Consolidation';
      if (ph !== lastPhase) { M.ent.phases.push({ phase: ph, from: yr, to: yr }); lastPhase = ph; } else M.ent.phases[M.ent.phases.length - 1].to = yr;
      hist.push({ year: yr, pop: s.pop, prosperity: +s.prosperity.toFixed(2), stability: +s.stability.toFixed(2) });
    }
    // calibrate the hindcast so it ends at the present population (application rule)
    var Pf = hist.length ? hist[hist.length - 1].pop : 1, target = Math.max(P, 0.5), span = Math.max(1, end - start);
    M.ent.popHistory = hist.map(function (h) { return { year: h.year, pop: ST.roundPop(h.pop * Math.pow(target / Pf, (h.year - start) / span)), prosperity: h.prosperity, stability: h.stability }; });
    if (P === 0 && M.ent.popHistory.length && !M.ent.events.some(function (e) { return e.n === 'Evacuation or abandonment'; })) { M.ent.popHistory[M.ent.popHistory.length - 1].pop = 0; M.ent.events.push({ year: end, n: 'Evacuation or abandonment', cat: 'disaster', cause: 'the settlement could no longer sustain itself', effect: 'population to zero', trace: 'empty buildings and what was left behind' }); }
    M.ent.events.forEach(function (ev) { var ph2 = M.ent.popHistory.filter(function (h) { return h.year <= ev.year; }).pop(); ev.pop = ph2 ? ph2.pop : null; });
    // when districts appeared: the core first, the rest as the population grew into them
    SP.dateMap(M); // blocks are dated by when the population grew into them; districts take their dates from their blocks
    (M.ent.factions || []).forEach(function (f) { if (!f.local) return; var ev = M.ent.events.filter(function (x) { return x.cat === 'political' || x.cat === 'social'; })[0]; f.since = ev && R() < 0.5 ? ev.year : founded + Math.floor(R() * Math.max(1, age)); f.origin = ev && f.since === ev.year ? 'Emerged after the ' + ev.n.toLowerCase() + ' of ' + ev.year : 'Grew up over the years'; });
    var why = fixedEv ? 'The event sequence ' + (ST.source(M, 'historicalEvents') === 'vault' ? 'from the note' : 'edited in this session') + ' (' + fixedEv.length + ' events), simulated in ' + dt + '-year steps; no random events were added.' : mode === 'Timeline' ?'A founding-to-present timeline of ' + M.ent.events.length + ' major events (coarse ' + dt + '-year steps).' : 'Simulated in ' + dt + '-year steps from ' + start + ' to ' + end + '.';
    why += ' Application model: logistic growth set by prosperity and stability, with events chosen by the settlement’s state and context; the population curve is calibrated to end at today’s figure.';
    put(M, 'history', M.ent.phases.map(function (p) { return p.phase + ' (' + p.from + (p.to !== p.from ? '–' + p.to : '') + ')'; }), 'Application rule (historical simulation)', why);
    put(M, 'historicalEvents', M.ent.events.map(function (e) { return e.year + ': ' + e.n + ' (' + e.cause + ')'; }), 'Application rule (historical simulation)', why);
    var samples = M.ent.popHistory.filter(function (h, i, a) { return i === 0 || i === a.length - 1 || i % Math.max(1, Math.floor(a.length / 7)) === 0; });
    put(M, 'historicalPopulation', samples.map(function (h) { return h.year + ': ' + h.pop; }), 'Application estimate', why);
    put(M, 'simulationStart', start, 'Derived value', null, 'derived'); put(M, 'simulationEnd', end, 'Derived value', null, 'derived');
  };
  // events the ground itself causes (the map's chronicle places them); the walls and levees it dates for itself
  var GROUND_EV = { Landslide: { fx: { infra: -0.06 }, trace: 'a raw scar on the hillside' }, Wildfire: { fx: { infra: -0.05 }, trace: 'a firebreak and charred stumps' }, 'Storm surge': { fx: { infra: -0.1 }, trace: 'a high-water mark and new sea walls' }, Tsunami: { fx: { infra: -0.18, popJump: -0.04 }, trace: 'a high-water mark and new sea walls' }, 'Evacuation or abandonment': { fx: { popJump: -0.5 }, trace: 'empty buildings and what was left behind' } };
  var DERIVED_EV = /^(Walls raised|Walls demolished|Levees built)$/i;
  // causes of the map-born events (life.js): read back, these strike the map again and leave the population curve alone, as
  // when they were first generated, so a copied note rebuilds the same town
  var MAP_CAUSE = /^(the river rose over the floodplain the town was built on|building on steep ground|low ground by the sea|woodland running up to the edge of town|a fault near the town)$/i;
  SP.EVENT_NAMES = D.EVENTS.map(function (e) { return e.n; }).concat(Object.keys(GROUND_EV)).sort();
  // "3045: Flood (the river rose)" lines, or {year, n, cause} objects, read into a schedule the simulation follows
  SP.parseEvents = function (list, start, end) {
    var out = [];
    (Array.isArray(list) ? list : String(list || '').split(/[;\n]/)).forEach(function (it) {
      var y, n, cause = '';
      if (it && typeof it === 'object') { y = +it.year; n = String(it.n || it.name || ''); cause = it.cause || ''; }
      else { var m = /^\s*(-?\d{1,6})\s*[:\-–—]?\s*([^(]+?)\s*(?:\((.*)\))?\s*$/.exec(String(it || '')); if (!m) return; y = +m[1]; n = m[2]; cause = m[3] || ''; }
      n = n.trim(); if (!n || !isFinite(y) || DERIVED_EV.test(n)) return;
      var spec = D.EVENTS.filter(function (e) { return e.n.toLowerCase() === n.toLowerCase(); })[0] || D.EVENTS.filter(function (e) { return e.n.toLowerCase().indexOf(n.toLowerCase()) === 0; })[0];
      if (!spec) { var gk = Object.keys(GROUND_EV).filter(function (k) { return k.toLowerCase() === n.toLowerCase(); })[0]; spec = gk ? { n: gk, cat: 'disaster', fx: GROUND_EV[gk].fx, trace: GROUND_EV[gk].trace } : { n: n.charAt(0).toUpperCase() + n.slice(1), cat: 'social', fx: {}, trace: 'still remembered in the town', custom: true }; }
      out.push({ year: Math.max(start, Math.min(end, Math.round(y))), spec: spec, cause: cause.trim(), map: MAP_CAUSE.test(cause.trim()) });
    });
    return out.sort(function (a, b) { return a.year - b.year; });
  };
  // the sequence as it would be written back: one "year: name (cause)" line per event
  SP.eventLines = function (events) { return (events || []).filter(function (e) { return !DERIVED_EV.test(e.n); }).map(function (e) { return e.year + ': ' + e.n + (e.cause ? ' (' + e.cause + ')' : ''); }); };
  function x2cause(ev, s) {
    if (ev.cat === 'disaster') return s.infra < 0.4 ? 'weak infrastructure (' + s.infra.toFixed(2) + ') and bad luck' : 'chance, despite defences';
    if (ev.cat === 'political') return s.stability < 0.45 ? 'low stability (' + s.stability.toFixed(2) + ')' : 'ordinary succession and ambition';
    if (ev.cat === 'economic') return s.prosperity > 0.55 ? 'prosperity (' + s.prosperity.toFixed(2) + ') attracting investment' : 'the search for a living';
    if (ev.cat === 'conflict') return 'weak security (' + s.security.toFixed(2) + ') and hostile neighbours';
    return 'social pressure';
  }

  /* ---------- validation and plausibility (warnings, not repairs) ---------- */
  ST.check = function (M, C) {
    var V = M.issues.slice(), add = function (level, text, prop) { V.push({ level: level, text: text, prop: prop }); }, g = function (k) { return ST.get(M, k); };
    var anc = M.ent.site && M.ent.site.anchor;
    (C.missing || []).forEach(function (t) { if (anc && /Local terrain is synthetic/.test(t)) return; add('missing', t); });
    if (anc) add('info', 'Stands on the simulated planet at ' + anc.where + ' (' + anc.how + '); the land, climate and hazards are the planet’s, the street-scale detail is simulated within them', 'settlementMapLocation');
    else if (M.ent.anchorNote) add('warning', M.ent.anchorNote, 'settlementMapLocation');
    var pop = g('population') || 0, cls = ST.cls(M), econ = M.ent.econ || { imports: [], exports: [], flows: [] }, routes = g('tradeRoutes') || [];
    if (ST.source(M, 'population') === 'generated') add('info', 'Population ' + WM.fmtNum(pop) + ' is a generated estimate', 'settlementPopulation');
    if (C.worldPop >= 0 && pop > C.worldPop) add('warning', 'The settlement’s population (' + WM.fmtNum(pop) + ') exceeds its world’s (' + WM.fmtNum(C.worldPop) + ', ' + C.src.worldPop + ')', 'settlementPopulation');
    if (cls && D.classOf(g('class')) && (pop > cls.hi * 3 || (pop > 0 && pop < cls.lo / 3))) add('warning', 'A population of ' + WM.fmtNum(pop) + ' is far outside the usual band for a ' + cls.n.toLowerCase() + ' (' + WM.fmtNum(cls.lo) + '–' + WM.fmtNum(cls.hi) + ', an application estimate)', 'settlementPopulation');
    var waterSrc = g('waterSource') || [], waterImp = econ.imports.some(function (x) { return x.type === 'Survival'; });
    if (!waterSrc.length && !waterImp) add('warning', 'No water source and no water or survival imports', 'settlementWaterSource');
    var ag = econ.flows.filter(function (f) { return f.type === 'Agricultural'; })[0];
    if (ag && ag.dem > 0 && ag.out < ag.dem * 0.3 && !routes.length) add('warning', 'Local food covers ' + Math.round(100 * ag.out / ag.dem) + '% of need and there is no trade route to bring the rest', 'settlementImports');
    if ((ST.kindOf(cls) === 'outpost' || ST.kindOf(cls) === 'camp') && pop > 2000) add('warning', 'A remote ' + cls.n.toLowerCase() + ' of ' + WM.fmtNum(pop) + ' needs a large, reliable supply line', 'settlementPopulation');
    if (M.ent.logistics && !(g('patron') || []).length && !routes.length) add('warning', 'The outpost has no patron and no supply route: where do its imports come from?', 'settlementPatron');
    if (econ.imports.length && !routes.length) add('warning', 'The settlement depends on imports (' + econ.imports.map(function (x) { return x.type; }).join(', ') + ') but no trade route exists', 'settlementTradeRoutes');
    if (M.ent.port && !routes.length) add('warning', 'A port (' + M.ent.port.type + ') with no route or hinterland to supply traffic', 'settlementPortType');
    if (M.ent.port && M.ent.port.through > pop / 5 && pop > 0) add('warning', 'Port throughput (' + M.ent.port.through + '/month) is extreme for the population', 'settlementPortCapacity');
    var isolated = (g('communityTags') || []).concat(g('tags') || []).some(function (t) { return /isolat|xenophob|remote/i.test(t); });
    if (isolated && routes.length >= 3) add('warning', 'Marked as isolated but has ' + routes.length + ' trade routes', 'settlementTradeRoutes');
    (g('imports') || []).concat(g('exports') || [], g('commodities') || []).forEach(function (x) { var s = typeof x === 'object' ? x.type || x.commodity : x; if (s && WM.TRADE_TYPES.indexOf(s) < 0 && !WM.Economy.GOODS.some(function (gd) { return gd.n.toLowerCase() === String(s).toLowerCase(); })) add('warning', '"' + s + '" is not a cargo type or good of the sector economy; map it to an existing commodity', 'settlementImports'); });
    (M.ent.facilities || []).forEach(function (f) { if (f.ownerFaction && !(M.ent.factions || []).some(function (x) { return x.id === f.ownerFaction; })) add('warning', f.name + ' is controlled by a faction with no presence here'); });
    (M.ent.districts || []).forEach(function (d) { if (/Ruins|Protected/.test(d.type) && d.pop > 50) add('info', d.name + ' (' + d.type.toLowerCase() + ') still has about ' + WM.fmtNum(d.pop) + ' residents'); });
    var inds = g('industries') || [];
    if (inds.some(function (n) { return /extraction/i.test(n); }) && !(M.ent.facilities || []).some(function (f) { return /mine|refinery/.test(f.key || ''); })) add('warning', 'An extraction economy with no mine or processing facility', 'settlementFacilities');
    if (inds.some(function (n) { return /manufacturing|Fabrication/.test(n); }) && pop < 500) add('warning', 'Manufacturing with only ' + WM.fmtNum(pop) + ' people to staff it', 'settlementIndustries');
    (M.ent.events || []).forEach(function (e) { if (e.year < g('founded')) add('error', 'Event "' + e.n + '" (' + e.year + ') happens before the founding (' + g('founded') + ')', 'settlementHistoricalEvents'); });
    if (has(M.vault.founded) && has(M.vault.age) && has(g('currentYear')) && Math.abs(g('currentYear') - M.vault.founded - M.vault.age) > 1) add('conflict', 'settlementFounded (' + M.vault.founded + ') and settlementAge (' + M.vault.age + ') disagree for the year ' + g('currentYear'), 'settlementAge');
    if (has(M.vault.hex) && has(M.inh.hex) && String(M.vault.hex).replace(/"/g, '') !== M.inh.hex) add('conflict', 'settlementHex ' + M.vault.hex + ' differs from its system’s hex ' + M.inh.hex, 'settlementHex');
    if (has(M.vault.worldTags) && C.tags) M.vault.worldTags.forEach(function (t) { if (C.tags.indexOf(t) < 0) add('conflict', 'World tag "' + t + '" in the note is not on the planet (' + C.tags.join(', ') + '); kept as a local override', 'settlementWorldTags'); });
    if (has(M.vault.planet) && !C.w) add('error', 'settlementPlanet ' + M.vault.planet + ' does not match a Planet note in the sector', 'settlementPlanet');
    if (has(M.vault.system) && !C.sys) add('warning', 'settlementSystem ' + M.vault.system + ' does not match a System note', 'settlementSystem');
    if (C.w && C.sys && has(M.vault.system) && ST.findSystem(C.sector, M.vault.system) && ST.findSystem(C.sector, M.vault.system) !== C.sys) add('conflict', 'settlementSystem names a different system from the planet’s own', 'settlementSystem');
    (M.vault.factions || []).forEach(function (f) { if (/^\s*\[\[/.test(f) && !(C.sector && C.sector.factions || []).some(function (x) { return x.name.toLowerCase() === linkName(f).toLowerCase(); })) add('missing', 'Faction note ' + f + ' was not found in the vault', 'settlementFactions'); });
    Object.keys(M.locks).forEach(function (k) { if (!has(ST.get(M, k))) add('info', ST.FIELD[k].prop + ' is locked but has no value yet'); });
    // the map: what the note asked for that could not be honoured, and whether every district can be reached
    var map = M.ent.map;
    if (!map && M.ent.mapPending) add('info', M.ent.mapPending);
    if (map) {
      (map.notes || []).forEach(function (n) { add(n.level, n.text, n.prop); });
      if (map.form === 'terrain' && !map.sealed) {
        var Wm = map.W, Hm = map.H, onRoad = new Uint8Array(Wm * Hm), seen = new Uint8Array(Wm * Hm), q = [map.center];
        map.roads.forEach(function (r) { (r.cells || []).forEach(function (c) { onRoad[c] = 1; }); });
        seen[map.center] = 1;
        while (q.length) { var c = q.pop(), x = c % Wm, y = (c / Wm) | 0; for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) { var nx = x + dx, ny = y + dy, j = ny * Wm + nx; if (nx < 0 || ny < 0 || nx >= Wm || ny >= Hm || seen[j] || !onRoad[j]) continue; seen[j] = 1; q.push(j); } }
        (M.ent.districts || []).forEach(function (d) { if (d.cell !== undefined && !seen[d.cell]) add('warning', d.name + ' has no road link to the centre on the map', 'settlementMapDistricts'); });
      }
      (M.ent.facilities || []).forEach(function (f) { if (f.cell !== undefined && map.water[f.cell] && map.form === 'terrain') add('warning', f.name + ' is on open water', 'settlementMapLandmarks'); });
    }
    var gen = Object.keys(M.gen).length; add('info', gen + ' values were generated or derived in this session; nothing has been written to the vault');
    M.validation = V; return V;
  };

  /* ---------- export: copyable YAML and Markdown (never written to the vault) ---------- */
  var yq = function (v) { var s = String(v); if (s === '' || /^[\s\-?:,\[\]{}#&*!|>'"%@`]|:\s|\s#|^(true|false|null|yes|no)$/i.test(s) || /^\d/.test(s) && !/^\d+(\.\d+)?$/.test(s) || /\[\[/.test(s)) return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; return s; };
  var yv = function (v) { if (typeof v === 'number' || typeof v === 'boolean') return String(v); if (v && typeof v === 'object') return '{ ' + Object.keys(v).map(function (k) { return k + ': ' + (typeof v[k] === 'number' ? v[k] : yq(v[k])); }).join(', ') + ' }'; return yq(v); };
  ST.toYAML = function (M, opts) {
    opts = opts || {}; var out = ['---', 'Type: Settlement'], sec = null, LABEL = { Generation: 'GENERATION PROFILE', Identity: 'IDENTITY', Location: 'LOCATION AND PARENT CONTEXT', Site: 'SITE', Founding: 'FOUNDING AND PURPOSE', Population: 'POPULATION AND SOCIAL COMPOSITION', Power: 'GOVERNMENT AND POWER', Economy: 'ECONOMY AND TRADE', Facilities: 'FACILITIES AND INFRASTRUCTURE', Physical: 'PHYSICAL FORM', Map: 'MAP (paste back to rebuild this map)', Campaign: 'COMMUNITY AND CAMPAIGN', History: 'HISTORY AND SIMULATION' };
    var tag = { vault: 'from note', user: 'session override', generated: 'generated', derived: 'derived', inherited: 'linked record' };
    var order = ['Generation', 'Identity', 'Location', 'Site', 'Founding', 'Population', 'Power', 'Economy', 'Facilities', 'Physical', 'Map', 'Campaign', 'History'];
    order.forEach(function (s) {
      ST.SCHEMA.filter(function (f) { return f.sec === s; }).forEach(function (f) {
        if (f.k === 'name' || f.k === 'lockedProperties') return;
        var v = f.k === 'seed' ? M.seed : ST.get(M, f.k), src = f.k === 'seed' ? 'derived' : ST.source(M, f.k);
        if (!has(v) && v !== false) return;
        if (src === 'inherited' && f.k === 'worldTags') return; // read through from the planet; not duplicated into the note
        if (opts.only && opts.only.indexOf(f.sec) < 0) return;
        if (sec !== s) { out.push(''); out.push('# ' + LABEL[s]); sec = s; }
        var c = opts.annotate ? '  # ' + tag[src] : '';
        if (Array.isArray(v)) { out.push(f.prop + ':' + c); v.forEach(function (x) { out.push('  - ' + yv(x)); }); }
        else out.push(f.prop + ': ' + yv(v) + c);
      });
    });
    var locks = Object.keys(M.locks).filter(function (k) { return M.locks[k]; });
    if (locks.length) { out.push('settlementLockedProperties:'); locks.forEach(function (k) { out.push('  - ' + ST.FIELD[k].prop); }); }
    out.push('---'); return out.join('\n');
  };
  ST.toMarkdown = function (M) {
    var g = function (k) { return ST.get(M, k); }, L = [], E = M.ent, l = function (k) { var v = g(k); return Array.isArray(v) ? v.map(function (x) { return typeof x === 'object' ? x.type + ' ' + x.tonsPerMonth + ' t/month' : linkName(x); }).join(', ') : v === undefined ? '' : linkName(v); };
    var byId = function (id) { return (E.npcs || []).concat(E.factions || [], E.facilities || [], E.districts || []).filter(function (x) { return x.id === id; })[0]; };
    L.push('# ' + g('name'), '', '*' + g('class') + ' · ' + g('profile') + ' profile · seed ' + M.seed + ' · generated in session, not written to the vault*', '');
    L.push('## Overview', '- **Status:** ' + l('status') + ' · **Population:** ' + WM.fmtNum(g('population') || 0) + ' (' + l('populationType') + ', ' + l('populationTrend') + ')', '- **Founded:** ' + l('founded') + ' (' + l('age') + ' years) for ' + l('foundingReason').toLowerCase() + ': ' + l('purpose'), '- **Patron:** ' + (l('patron') || 'none') + ' · **Origin:** ' + l('originType'), '- **Mood:** ' + l('mood') + ' · **Community tags:** ' + (l('communityTags') || '—') + (l('courtTags') ? ' · **Court tags:** ' + l('courtTags') : ''), '- **Site:** ' + l('siteType') + ' (' + l('terrain') + '); hazards: ' + (l('hazards') || 'none'), '');
    L.push('## Power', '- **Government:** ' + l('government') + ' · **Formal leader:** ' + l('leader') + ' · **Actual power:** ' + l('actualPower'), '- **Legitimacy:** ' + l('legitimacy') + ' · **Security:** ' + l('security') + ' · **Law:** ' + l('law'), '- **Factions:** ' + l('factions'), '');
    (E.factions || []).forEach(function (f) { L.push('  - **' + f.name + '** (' + f.kind + (f.fromVault ? ', vault note' : '') + '): wants to ' + (f.goal || 'endure') + (f.origin ? '. ' + f.origin : '')); });
    L.push('', '## Economy', '- **Profile:** ' + l('economicProfile') + ' · **Industries:** ' + l('industries'), '- **Imports:** ' + ((E.econ || {}).imports || []).map(function (x) { return x.type + ' (' + x.tons + ' t/month: ' + x.goods.join(', ') + ')'; }).join('; '), '- **Exports:** ' + ((E.econ || {}).exports || []).map(function (x) { return x.type + ' (' + x.tons + ' t/month)'; }).join('; '), '- **Dependencies:** ' + (l('economicDependencies') || 'none'), '- **Routes:** ' + (l('tradeRoutes') || 'none'), '');
    if (E.logistics) { L.push('### Supply', '| Need | Status | Source | Days |', '|---|---|---|---|'); E.logistics.stocks.forEach(function (s) { L.push('| ' + s.n + ' | ' + s.status + ' | ' + s.source + ' | ' + s.days + ' |'); }); L.push('', 'Resupply every ' + E.logistics.interval + ' month(s); interruption risk ' + E.logistics.risk + '. ' + E.logistics.ifCut, ''); }
    L.push('## Facilities'); (E.facilities || []).forEach(function (f) { var d = byId(f.district); L.push('- **' + (f.local ? cap(f.local.replace(/^the /, '')) : f.name) + '** (' + f.cat + (d ? ', ' + d.name : '') + '): ' + f.fn + '. ' + f.condition + ', ' + f.capacity.toLowerCase() + ' capacity, ' + f.access.toLowerCase() + ' access, run by ' + (f.owner || 'unknown') + '.' + (f.vulnerability ? ' *' + f.vulnerability + '.*' : '')); });
    L.push('', '## Districts'); (E.districts || []).forEach(function (d) { L.push('- **' + d.name + '** (' + d.type + ', since ' + (d.since || '?') + '): ' + d.character + '; ' + WM.fmtNum(d.pop) + ' residents; controlled by ' + d.controllerName + '; security ' + d.security.toLowerCase() + '.' + (d.traces.length ? ' History: ' + d.traces.join('; ') + '.' : '')); });
    L.push('', '## People'); (E.npcs || []).forEach(function (n) { L.push('- **' + n.name + '** — ' + n.public + ' (' + n.role + ', influence ' + n.influence + '/5). Wants ' + n.motive + '; worried about ' + n.concern + '. ' + cap(n.attitude) + ' to outsiders. Has ' + n.resources + '.' + (n.rel || []).map(function (r) { var o = byId(r.to); return o ? ' ' + cap(r.kind) + ' ' + o.name + '.' : ''; }).join('')); });
    L.push('', '## Pressing problems'); (E.problems || []).forEach(function (p) { L.push('- **' + p.text + '** (' + p.cat + '). Cause: ' + p.cause + '. Stakeholders: ' + p.stakeholders.join(', ') + '. If ignored: ' + p.consequence + '. Ways out: ' + p.resolutions.join('; ') + '.'); });
    var A = E.adv || {};
    [['Friends', 'friends'], ['Enemies', 'enemies'], ['Complications', 'complications'], ['Things', 'things'], ['Opportunities', 'opportunities'], ['Secrets', 'secrets']].forEach(function (s) { if ((A[s[1]] || []).length) { L.push('', '### ' + s[0]); A[s[1]].forEach(function (x) { L.push('- ' + x.text); }); } });
    if ((A.rumours || []).length) { L.push('', '### Rumours'); A.rumours.forEach(function (r) { L.push('- ' + r.text + (r.true ? '' : ' *(false)*')); }); }
    if ((A.places || []).length) { L.push('', '### Places'); A.places.forEach(function (p) { L.push('- **' + p.name + '** (' + p.type + (p.district ? ', ' + p.district : '') + '): ' + p.purpose + '. Controlled by ' + p.controller + '; ' + p.access.toLowerCase() + '. Notable: ' + p.feature + '. Now: ' + p.current + '.'); }); }
    if (A.future) L.push('', '**Outlook:** ' + A.future);
    if ((E.events || []).length) { L.push('', '## History'); (E.phases || []).forEach(function (p) { L.push('- ' + p.phase + ' (' + p.from + '–' + p.to + ')'); }); L.push(''); E.events.forEach(function (e) { L.push('- **' + e.year + '** ' + e.n + ': caused by ' + e.cause + '; left ' + e.trace + '.'); }); }
    return L.join('\n');
  };
})();
