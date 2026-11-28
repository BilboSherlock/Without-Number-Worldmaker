/* Settlement generator: the canonical model, the world context, settlement notes, and the community generator.

   The Obsidian vault defines the world; this file only reads it. A settlement note (Type: Settlement) is parsed into the
   model's `vault` layer and never written back. Values come from, in order of precedence:
     1. user overrides made in this session (`user`)
     2. the settlement note's own properties (`vault`)
     3. values inherited from the linked planet, system and faction notes (`inh`)
     4. generated values (`gen`), each from its own seeded stream so regenerating one section leaves the others alone
   Every value carries provenance (`prov`) and, where generated, a short explanation of the inputs that produced it (`why`).
   Richer generated records (NPCs, facilities, districts, problems, events...) live in `ent`.

   The generation stages run in order: identity, site, power, economy, facilities, people, physical, problems, history,
   campaign. Physical form, districts, maps and history are in js/settlement/space.js. */
'use strict';
(function () {
  var ST = WM.Settlement, D = ST.D;
  ST.DEFAULT_YEAR = 3200; // the app's default present year (WM.Planet defaults)

  /* ---------- the property schema ---------- */
  // key (property is 'settlement' + Key) | type: s string, n number, l list, b boolean, k link, kl link list | section | enum
  ST.SCHEMA = [
    ['name', 's', 'Identity'], ['profile', 's', 'Generation', 'profile'], ['class', 's', 'Identity', 'class'], ['scale', 's', 'Identity', 'scale'], ['status', 's', 'Identity', 'status'],
    ['generationMode', 's', 'Generation', 'mode'], ['seed', 's', 'Generation'], ['tags', 'l', 'Identity'], ['communityTags', 'l', 'Identity'], ['courtTags', 'l', 'Power'], ['worldTags', 'l', 'Location'], ['mood', 's', 'Identity', 'mood'],
    ['system', 'k', 'Location'], ['planet', 'k', 'Location'], ['region', 's', 'Location'], ['subsector', 's', 'Location'], ['hex', 's', 'Location'], ['coordinates', 's', 'Location'], ['parent', 'k', 'Location'],
    ['neighbours', 'kl', 'Location'], ['hinterland', 'l', 'Location'], ['siteType', 's', 'Site'], ['terrain', 'l', 'Site'], ['climate', 's', 'Site'], ['waterSource', 'l', 'Site'], ['hazards', 'l', 'Site'],
    ['founded', 'n', 'Founding'], ['age', 'n', 'Founding'], ['foundingEra', 's', 'Founding'], ['foundingReason', 's', 'Founding', 'founding'], ['purpose', 's', 'Founding'], ['secondaryPurposes', 'l', 'Founding'],
    ['founder', 'kl', 'Founding'], ['patron', 'kl', 'Founding'], ['sponsor', 'k', 'Founding'], ['originalName', 's', 'Founding'], ['previousNames', 'l', 'Founding'], ['originType', 's', 'Founding', 'origin'],
    ['population', 'n', 'Population'], ['populationType', 's', 'Population', 'popType'], ['foundingPopulation', 'n', 'Population'], ['transientPopulation', 'n', 'Population'], ['populationTrend', 's', 'Population', 'trend'],
    ['urbanisation', 's', 'Population'], ['socialGroups', 'l', 'Population'], ['species', 'l', 'Population'], ['languages', 'l', 'Population'], ['culture', 's', 'Population'], ['reputation', 's', 'Population'],
    ['effectiveTL', 'n', 'Identity'],
    ['government', 's', 'Power', 'government'], ['leader', 'k', 'Power'], ['actualPower', 'k', 'Power'], ['institutions', 'l', 'Power'], ['authorities', 'l', 'Power'], ['factions', 'kl', 'Power'], ['security', 's', 'Power'],
    ['law', 's', 'Power'], ['legitimacy', 's', 'Power'], ['externalControl', 'k', 'Power'], ['politicalStatus', 's', 'Power'],
    ['economicProfile', 's', 'Economy'], ['industries', 'l', 'Economy'], ['livelihoods', 'l', 'Economy'], ['majorEmployers', 'l', 'Economy'], ['resources', 'l', 'Economy'], ['commodities', 'l', 'Economy'],
    ['supply', 'l', 'Economy'], ['demand', 'l', 'Economy'], ['imports', 'l', 'Economy'], ['exports', 'l', 'Economy'], ['tradeRoutes', 'l', 'Economy'], ['markets', 'l', 'Economy'], ['economicDependencies', 'l', 'Economy'],
    ['taxation', 's', 'Economy'], ['ownership', 's', 'Economy'],
    ['facilities', 'l', 'Facilities'], ['starport', 's', 'Facilities'], ['portType', 's', 'Facilities'], ['portCapacity', 's', 'Facilities'], ['transport', 'l', 'Facilities'], ['powerSource', 'l', 'Facilities'],
    ['waterInfrastructure', 'l', 'Facilities'], ['foodInfrastructure', 'l', 'Facilities'], ['medicalFacilities', 'l', 'Facilities'], ['communications', 'l', 'Facilities'], ['defences', 'l', 'Facilities'], ['utilities', 'l', 'Facilities'],
    ['footprint', 's', 'Physical'], ['districts', 'l', 'Physical'], ['neighbourhoods', 'l', 'Physical'], ['landUse', 'l', 'Physical'], ['density', 's', 'Physical'], ['layout', 's', 'Physical'], ['construction', 's', 'Physical'], ['architecture', 's', 'Physical'], ['specialMorphology', 's', 'Physical'],
    ['mapSeed', 's', 'Map'], ['mapLocation', 's', 'Map'], ['mapScale', 's', 'Map'], ['mapFeatures', 'l', 'Map'], ['mapDistricts', 'l', 'Map'], ['mapRoads', 'l', 'Map'], ['mapLandmarks', 'l', 'Map'], ['mapWalls', 's', 'Map'], ['mapImage', 'k', 'Map'],
    ['notableNPCs', 'kl', 'Campaign'], ['friends', 'l', 'Campaign'], ['enemies', 'l', 'Campaign'], ['complications', 'l', 'Campaign'], ['things', 'l', 'Campaign'], ['places', 'kl', 'Campaign'], ['pressingProblems', 'l', 'Campaign'],
    ['opportunities', 'l', 'Campaign'], ['rumours', 'l', 'Campaign'], ['secrets', 'l', 'Campaign'], ['futureOutlook', 's', 'Campaign'],
    ['history', 'l', 'History'], ['historicalEvents', 'l', 'History'], ['historicalSimulation', 'b', 'History'], ['simulationInterval', 's', 'History', 'interval'], ['simulationStart', 'n', 'History'], ['simulationEnd', 'n', 'History'],
    ['currentYear', 'n', 'History'], ['historicalPopulation', 'l', 'History'],
    ['lockedProperties', 'l', 'Generation'], ['excludedFeatures', 'l', 'Generation'], ['requiredFeatures', 'l', 'Generation'], ['customOptions', 'l', 'Generation'], ['userNotes', 's', 'Generation']
  ].map(function (r) { return { k: r[0], type: r[1], sec: r[2], en: r[3], prop: 'settlement' + r[0].charAt(0).toUpperCase() + r[0].slice(1) }; });
  ST.FIELD = {}; ST.BYPROP = {}; ST.SCHEMA.forEach(function (f) { ST.FIELD[f.k] = f; ST.BYPROP[f.prop.toLowerCase()] = f; });
  ST.ENUMS = { profile: Object.keys(D.PROFILES), class: D.CLASSES.map(function (c) { return c.n; }), scale: D.SCALES.map(function (s) { return s[0]; }), status: D.STATUS, mode: D.MODES,
    mood: D.MOODS.map(function (m) { return m.n; }), founding: D.FOUNDING.map(function (f) { return f.n; }), origin: D.ORIGINS, popType: D.POP_TYPES, trend: D.TRENDS,
    government: D.GOVERNMENTS.map(function (g) { return g.n; }), interval: ['Annual', 'Five Years', 'Decadal', 'Timeline', 'None'] };
  // which stage generates each key (keys not listed are inherited, user-only or controls)
  ST.STAGES = ['identity', 'site', 'power', 'economy', 'facilities', 'people', 'physical', 'problems', 'history', 'campaign'];
  ST.STAGE_LABEL = { identity: 'Identity and founding', site: 'Site and geography', power: 'Government and factions', economy: 'Economy and trade', facilities: 'Facilities and infrastructure', people: 'People and NPCs', physical: 'Districts and map', problems: 'Pressing problems', history: 'History', campaign: 'Campaign material' };

  /* ---------- small helpers ---------- */
  var has = ST.has = function (v) { return v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length) && !(typeof v === 'number' && !isFinite(v)); };
  var cap = function (s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); };
  var linkName = ST.linkName = function (v) { return String(v === undefined || v === null ? '' : v).replace(/^\[\[|\]\]$/g, '').split('|').pop().split('#')[0].split('/').pop().replace(/\.md$/i, '').trim(); };
  var isLink = function (v) { return /^\s*\[\[/.test(String(v)); };
  var pickW = ST.pickW = function (R, items, wf) {
    var tot = 0, ws = items.map(function (x) { var w = Math.max(0, wf(x) || 0); tot += w; return w; });
    if (tot <= 0) return null; var r = R() * tot;
    for (var i = 0; i < items.length; i++) { r -= ws[i]; if (r <= 0) return items[i]; }
    return items[items.length - 1];
  };
  var pickN = function (R, items, n, wf) { var pool = items.slice(), out = []; while (out.length < n && pool.length) { var x = pickW(R, pool, wf || function () { return 1; }); if (!x) break; out.push(x); pool.splice(pool.indexOf(x), 1); } return out; };
  var logU = function (R, lo, hi) { return Math.exp(Math.log(Math.max(1, lo)) + R() * (Math.log(Math.max(lo + 1, hi)) - Math.log(Math.max(1, lo)))); };
  var roundPop = ST.roundPop = function (p) { if (p < 100) return Math.round(p); var mag = Math.pow(10, Math.floor(Math.log10(p)) - 1); return Math.round(p / mag) * mag; };
  var fill = ST.fill = function (t, tok) { return String(t).replace(/\{(\w+)\}/g, function (m, k) { return tok[k] !== undefined && tok[k] !== '' ? tok[k] : m === '{npc2}' ? 'a rival' : 'someone'; }); };
  ST.theme = function (M, th) { return (M.themes || {})[th] || 0; };

  /* ---------- reading a settlement note ---------- */
  ST.isSettlementNote = function (n) { return WM.Vault.typeIs(n, 'Settlement'); };
  // parse the note's frontmatter into typed values: {values, empty, issues, locks}. Absent, empty and zero stay distinct.
  ST.readNote = function (note) {
    var fm = note.fm || {}, out = { values: {}, empty: {}, issues: [], locks: {}, unknown: [] };
    Object.keys(fm).forEach(function (prop) {
      if (!/^settlement/i.test(prop)) return;
      var f = ST.BYPROP[prop.toLowerCase()], raw = fm[prop];
      if (!f) { out.unknown.push(prop); out.issues.push({ level: 'info', text: prop + ' is not a property this generator reads; it was left alone', prop: prop }); return; }
      if (raw === '' || (Array.isArray(raw) && !raw.length) || (typeof raw === 'object' && !Array.isArray(raw) && !Object.keys(raw).length)) { out.empty[f.k] = true; return; }
      var v = ST.coerce(f, raw, out.issues);
      if (v === undefined) return;
      out.values[f.k] = v;
    });
    if (out.values.profile !== undefined) { var pk = D.profileKey(out.values.profile); if (pk) out.values.profile = pk; else { out.issues.push({ level: 'warning', text: 'settlementProfile "' + out.values.profile + '" is not one of SWN, Distant Lights, WWN, CWN, Hybrid; the profile will be chosen from context', prop: 'settlementProfile' }); delete out.values.profile; } }
    if (out.values['class'] !== undefined) { var cn = D.classOf(out.values['class']) || D.classOf(D.CLASS_ALIAS[String(out.values['class']).toLowerCase()]); if (cn) out.values['class'] = cn.n; else out.issues.push({ level: 'info', text: 'settlementClass "' + out.values['class'] + '" is a custom class; size and form are inferred from population', prop: 'settlementClass' }); }
    (out.values.lockedProperties || []).forEach(function (p) { var f = ST.BYPROP[String(p).toLowerCase()]; if (f) out.locks[f.k] = true; else out.issues.push({ level: 'warning', text: 'settlementLockedProperties names "' + p + '", which is not a settlement property', prop: 'settlementLockedProperties' }); });
    return out;
  };
  ST.coerce = function (f, raw, issues) {
    var one = Array.isArray(raw) ? raw[0] : raw;
    if (f.type === 'n') {
      if (typeof one === 'object') { issues.push({ level: 'error', text: f.prop + ' should be a number', prop: f.prop }); return undefined; }
      var x = parseFloat(String(one).replace(/[,_\s]/g, ''));
      if (!isFinite(x)) { issues.push({ level: 'error', text: f.prop + ' "' + one + '" is not a number; it was ignored', prop: f.prop }); return undefined; }
      if ((f.k === 'population' || f.k === 'age' || /Population$/.test(f.k)) && x < 0) { issues.push({ level: 'error', text: f.prop + ' cannot be negative', prop: f.prop }); return undefined; }
      return x;
    }
    if (f.type === 'b') { var s = String(one).toLowerCase(); if (s === 'true' || s === 'yes') return true; if (s === 'false' || s === 'no') return false; issues.push({ level: 'error', text: f.prop + ' should be true or false', prop: f.prop }); return undefined; }
    if (f.type === 'l' || f.type === 'kl') return WM.Vault.asList(raw).map(function (x) { return typeof x === 'object' ? x : String(x).trim(); }).filter(has);
    if (typeof one === 'object') return one;
    var str = String(one).trim();
    if (f.en && ST.ENUMS[f.en] && f.en !== 'class' && f.en !== 'profile') {
      var hit = ST.ENUMS[f.en].filter(function (e) { return e.toLowerCase() === str.toLowerCase(); })[0];
      if (hit) return hit;
      issues.push({ level: 'info', text: f.prop + ' "' + str + '" is not a listed value; it is kept as a custom value', prop: f.prop });
    }
    return str;
  };

  /* ---------- the model ---------- */
  ST.create = function (opts) {
    opts = opts || {};
    var M = { id: opts.id || ('s' + Date.now().toString(36)), note: opts.note || null, vault: {}, empty: {}, user: {}, inh: {}, gen: {}, locks: {}, stageLocks: {}, rerolls: {},
      prov: {}, why: {}, ent: {}, issues: [], validation: [], world: opts.world || null, sys: opts.sys || null, history: [], future: [] };
    if (M.note) {
      var r = ST.readNote(M.note); M.vault = r.values; M.empty = r.empty; M.issues = r.issues; M.locks = r.locks; M.unknown = r.unknown;
      Object.keys(M.vault).forEach(function (k) { M.prov[k] = { kind: 'vault', src: M.note.path, prop: ST.FIELD[k].prop }; });
    }
    if (opts.user) Object.keys(opts.user).forEach(function (k) { if (has(opts.user[k])) M.user[k] = opts.user[k]; });
    M.seed = String(has(M.user.seed) ? M.user.seed : has(M.vault.seed) ? M.vault.seed : opts.seed || (M.note ? M.note.name : Math.floor(Math.random() * 1e9).toString(36)));
    return M;
  };
  // the effective value of a key and where it came from
  ST.get = function (M, k) { if (has(M.user[k])) return M.user[k]; if (has(M.vault[k])) return M.vault[k]; if (has(M.inh[k])) return M.inh[k]; return M.gen[k]; };
  ST.source = function (M, k) { if (has(M.user[k])) return 'user'; if (has(M.vault[k])) return 'vault'; if (has(M.inh[k])) return 'inherited'; if (has(M.gen[k])) return M.prov[k] && M.prov[k].kind === 'derived' ? 'derived' : 'generated'; return 'missing'; };
  // a key is fixed (not to be generated) when the user or the note defines it, or it is locked and already generated
  // (a value read through from a linked record, such as the simulated city a settlement stands for, is fixed too)
  ST.fixed = function (M, k) { return has(M.user[k]) || has(M.vault[k]) || has(M.inh[k]) || (M.locks[k] && has(M.gen[k])); };
  // set a generated (or derived) value unless the key is fixed; returns the effective value either way
  function put(M, k, v, rule, why, kind) {
    if (ST.fixed(M, k)) { if (why && !M.why[k]) M.why[k] = 'Defined by the ' + ST.source(M, k) + '.'; return ST.get(M, k); }
    M.gen[k] = v; M.prov[k] = { kind: kind || 'generated', rule: rule || 'Application rule', stage: M._stage };
    if (why) M.why[k] = why;
    return ST.get(M, k);
  }
  ST.put = put;
  ST.rng = function (M, stage, sub) { return WM.RNG(M.seed + '|' + stage + '|' + (M.rerolls[stage] || 0) + (sub ? '|' + sub : '')); };
  // a fresh phonology shared by every stage, with names drawn from the stage's own stream
  ST.lang = function (M, R) { var L = new WM.Language(WM.RNG(M.seed + '|lang')); L.rng = R; return L; };
  ST.person = function (L) { return L.name() + ' ' + L.name(); };

  /* ---------- world context ---------- */
  ST.findWorld = function (sector, link) {
    var b = linkName(link).toLowerCase(), hit = null; if (!b || !sector) return null;
    sector.systems.forEach(function (s) { s.worlds.forEach(function (w) { if (hit) return; var f = w.ext && w.ext.file ? w.ext.file.toLowerCase() : ''; if (f === b || w.name.toLowerCase() === b || w.name.toLowerCase() + ' planet' === b) hit = { w: w, s: s }; }); });
    return hit;
  };
  ST.findSystem = function (sector, link) {
    var b = linkName(link).toLowerCase().replace(/\s*\(s\)$/, ''); if (!b || !sector) return null;
    return sector.systems.filter(function (s) { return s.name.toLowerCase() === b || (s.vaultPath && WM.Vault.baseOf(s.vaultPath).replace(/\s*\(s\)$/, '') === b) || s.hex === b; })[0] || null;
  };
  // the resolved context of the settlement: its world, system, factions, neighbours and economy, read-only
  ST.context = function (sector, sys, w) {
    var C = { sector: sector, sys: sys, w: w, missing: [], src: {}, themes: {}, tagFx: [], hazards: [], factions: [], neighbours: [], corps: [], hooks: [] };
    if (!w) { C.missing.push('No linked planet: generating without world context (technology, population and tags are assumed)'); C.tl = 4; C.worldPop = NaN; C.tags = []; C.types = []; C.resources = ''; C.posture = ''; C.living = ''; C.tradeClass = ''; C.tradeTags = []; C.breathable = true; C.econ = null; C.src = { tl: 'assumed (no planet)', worldPop: 'unknown', tags: 'none' }; return C; }
    var E = WM.Economy, e = w.ext || {}, rng = WM.RNG('ctx:' + w.name);
    C.tl = E.tlOf(w); C.worldPop = E.popOf(w); C.popClass = w.population; C.tags = (w.tags || []).slice(); C.atm = w.atmosphere; C.temp = w.temperature; C.bio = w.biosphere;
    C.breathable = /^(breathable|thick)$/.test(w.atmosphere); C.tradeClass = E.classOf(w); C.tradeTags = E.tradeTagsOf(w, rng); C.resources = e.resources || ''; C.posture = e.posture || ''; C.living = e.living || ''; C.types = e.types || [];
    var srcNote = e.vaultPath ? 'Planet note ' + e.vaultPath : 'generated world ' + w.name;
    C.src = { tl: srcNote + (e.raw ? ' (TL)' : ' (rolled)'), worldPop: srcNote + (e.pop >= 0 ? ' (worldPop)' : ' (population class estimate)'), tags: srcNote + ' (worldTags)', tradeClass: srcNote + (e.tradeClass ? ' (tradeClass)' : ' (derived from tags)'), atm: srcNote };
    if (!e.vaultPath) C.missing.push('The world is generated, not from a vault note');
    if (!e.resources) C.missing.push('worldResources is not recorded; resource richness assumed average');
    if (!e.tradeClass) C.missing.push('tradeClass is not recorded; derived from world tags');
    if (!(e.pop >= 0)) C.missing.push('worldPop is not recorded; population estimated from the population class');
    C.missing.push('Local terrain is synthetic: no settlement-scale map exists in the vault');
    C.tags.forEach(function (t) { var fx = D.WORLD_TAG_FX[t]; if (!fx) return; C.tagFx.push({ tag: t, fx: fx }); (fx.th || []).forEach(function (th) { C.themes[th] = (C.themes[th] || 0) + 1; }); if (fx.hz) C.hazards.push({ n: fx.hz, from: 'world tag ' + t }); });
    if (!C.breathable) C.hazards.push({ n: 'Unbreathable atmosphere outside the seals', from: 'atmosphere' });
    if (w.temperature === 'frozen') C.hazards.push({ n: 'Killing cold', from: 'temperature' }); if (w.temperature === 'burning') C.hazards.push({ n: 'Killing heat', from: 'temperature' });
    try { C.econ = E.survey(w, WM.RNG('survey:' + w.name)); C.src.econ = 'Sector economy survey of ' + w.name + ' (Suns of Gold cargo types)'; } catch (err) { C.econ = null; C.missing.push('World economy unavailable: ' + err.message); }
    (sector && sector.factions || []).forEach(function (F) {
      var on = (F.worlds || []).indexOf(w.name) >= 0 || F.homeworld === w.name || (sys && F.homeworld === sys.name);
      if (on) C.factions.push({ id: 'vf:' + F.name, name: F.name, link: F.link || '', fromVault: !!F.fromVault, home: F.homeworld === w.name, tag: F.tag, goal: F.goal, force: F.force, cunning: F.cunning, wealth: F.wealth });
    });
    C.corps = sys && sys.corps ? sys.corps.slice() : [];
    C.hooks = (sector && sector.hooks || []).filter(function (h) { return h.world === w.name; });
    if (sys) {
      sys.worlds.forEach(function (o) { if (o !== w) C.neighbours.push({ name: o.name, where: 'same system', dist: 0, link: o.ext && o.ext.file }); });
      (sector.systems || []).forEach(function (s, si) {
        if (s === sys) return; var d = WM.SWN.hexDist(sys, s); if (d > 3) return;
        var a = sector.systems.indexOf(sys), lane = (sector.lanes || []).some(function (l) { return (l[0] === a && l[1] === si) || (l[1] === a && l[0] === si); });
        C.neighbours.push({ name: s.name, where: d + ' hex' + (d > 1 ? 'es' : '') + (lane ? ', spike lane' : ''), dist: d, lane: lane, link: s.vaultPath ? WM.Vault.baseOf(s.vaultPath) : '' });
      });
      C.neighbours.sort(function (a, b) { return a.dist - b.dist || (b.lane ? 1 : 0) - (a.lane ? 1 : 0); });
    }
    return C;
  };
  // values a settlement inherits from its linked records (they are not copied into the note; they are read through)
  ST.inherit = function (M, C) {
    M.inh = {}; var w = C.w;
    if (w) {
      var e = w.ext || {};
      M.inh.planet = e.file ? '[[' + e.file + ']]' : w.name; M.prov.planet = has(M.vault.planet) ? M.prov.planet : { kind: 'inherited', src: C.src.tl };
      if (C.sys) { M.inh.system = C.sys.vaultPath ? '[[' + WM.Vault.baseOf(C.sys.vaultPath).replace(/^./, function (c) { return c; }) + ']]' : C.sys.name; M.inh.hex = C.sys.hex; }
      if (e.subSector) M.inh.subsector = e.subSector;
      M.inh.worldTags = C.tags.slice();
      ['planet', 'system', 'hex', 'subsector', 'worldTags'].forEach(function (k) { if (!has(M.vault[k]) && has(M.inh[k])) M.prov[k] = { kind: 'inherited', src: k === 'worldTags' ? C.src.tags : C.src.tl }; });
    }
    // a town of the simulated planet: the planet and the settlement are one record, so the town's name, size, age and
    // institutions are read from the planet's simulation (a note or an override still wins over them)
    var c = C.city;
    if (c) {
      var src = 'Planet simulation of ' + (w ? w.name : 'the world') + ': the town of ' + c.name, inh = {};
      inh.name = c.name; if (c.pop > 0) inh.population = roundPop(c.pop);
      if (C.planetYear) inh.currentYear = C.planetYear;
      if (c.founded !== undefined && c.founded <= (C.planetYear || c.founded)) inh.founded = c.founded;
      var IK = { walls: 'walls', temple: 'temple', market: 'market', port: 'docks', school: 'school', univ: 'school', hospital: 'hospital', foundry: 'factory', granary: 'granary', starport: 'port' };
      var req = (c.institutions || []).map(function (k) { return IK[k]; }).filter(function (k, j, a) { return k && a.indexOf(k) === j; });
      if (req.length) inh.requiredFeatures = req;
      Object.keys(inh).forEach(function (k) { if (has(M.user[k]) || has(M.vault[k])) return; M.inh[k] = inh[k]; M.prov[k] = { kind: 'inherited', src: src }; });
      M.inh.city = c.name;
    }
  };

  /* ---------- stage: identity and founding ---------- */
  function themesFrom(M, C) {
    var T = {}; Object.keys(C.themes).forEach(function (k) { T[k] = C.themes[k]; });
    var add = function (name, gloss, wt) { D.themesOf(name, gloss).forEach(function (th) { T[th] = (T[th] || 0) + (wt || 1); }); };
    (ST.get(M, 'communityTags') || []).forEach(function (t) { var tg = WM.WWN.find(t, 'community') || D.URBAN_TAGS.filter(function (u) { return u.n === t; })[0]; add(t, tg ? tg.g : '', 1.5); });
    (ST.get(M, 'courtTags') || []).forEach(function (t) { var tg = WM.WWN.find(t, 'court'); add(t, tg ? tg.g : ''); });
    (ST.get(M, 'tags') || []).forEach(function (t) { add(t, ''); });
    var mood = D.moodOf(ST.get(M, 'mood')); if (mood) T[mood.theme] = (T[mood.theme] || 0) + 1;
    M.themes = T; return T;
  }
  ST.refreshThemes = themesFrom;
  function kindOf(cls) { if (!cls) return 'town'; if (cls.tier === 0) return 'camp'; if (/outpost|station|installation|asteroid|orbital/i.test(cls.n)) return 'outpost'; if (/hamlet|village/i.test(cls.n)) return 'rural'; if (cls.tier >= 3 && !/town/i.test(cls.n)) return 'city'; return 'town'; }
  ST.kindOf = kindOf;
  // the class, with its detail tier capped by the actual population (a 300-person orbital is not a city)
  ST.popTier = function (p) { return p < 60 ? 0 : p < 600 ? 1 : p < 8000 ? 2 : p < 200000 ? 3 : 4; };
  ST.cls = function (M) {
    var c = D.classOf(ST.get(M, 'class')), p0 = ST.get(M, 'population');
    if (c) return has(p0) ? Object.assign({}, c, { tier: Math.max(c.tier === 0 ? 0 : 1, Math.min(c.tier, ST.popTier(p0))) }) : c;
    var p = ST.get(M, 'population') || 1000; // a custom class: inferred from population
    return D.CLASSES.filter(function (x) { return x.form === 'terrain' && p >= x.lo && p <= x.hi; }).sort(function (a, b) { return a.tier - b.tier; }).pop() || D.CLASSES[8];
  };
  ST.modules = function (M) {
    var p = D.profileOf(ST.get(M, 'profile')), m = {}; Object.keys(p.modules).forEach(function (k) { m[k] = p.modules[k]; });
    if (ST.get(M, 'profile') === 'Hybrid' && M.user.modules) Object.keys(M.user.modules).forEach(function (k) { m[k] = M.user.modules[k] ? 1 : 0; });
    return m;
  };
  ST.code = function (M) { return D.profileOf(ST.get(M, 'profile')).code; };
  function profW(M, w) { var code = ST.code(M); if (code === 'HY') return Math.max(w.SWN || 0, w.DL || 0, w.WWN || 0, w.CWN || 0) * 0.7 + (w.SWN || 0) * 0.3; return w[code] || 0; }

  var STAGE = ST.STAGE_FN = {};
  STAGE.identity = function (M, C, R) {
    var L = ST.lang(M, R), tl = C.tl, wp = C.worldPop;
    // profile
    var prof = has(ST.get(M, 'profile')) ? ST.get(M, 'profile') : null;
    if (!prof) {
      var ws = { SWN: 3, 'Distant Lights': C.popClass === 'outpost' || C.popClass === 'failed' ? 5 : 0.6, WWN: tl <= 2 ? 6 : tl <= 3 ? 1 : 0.1, CWN: tl >= 3 && /millions|hundreds|billions/.test(C.popClass || '') ? (C.tags.indexOf('Megacorps') >= 0 || C.tags.indexOf('Urbanized Surface') >= 0 ? 4 : 0.6) : 0 };
      prof = pickW(R, Object.keys(ws), function (k) { return ws[k]; }) || 'SWN';
      put(M, 'profile', prof, 'Derived value', 'Chosen from the world: TL' + tl + ', population ' + (C.popClass || 'unknown') + (C.tags.length ? ', tags ' + C.tags.join(', ') : '') + '.', 'derived');
    }
    put(M, 'generationMode', M.user.generationMode || 'Quick', 'Application rule', null, 'derived');
    // effective technology level: a sponsored outpost brings its patron's technology
    var etl = tl; if (ST.get(M, 'profile') === 'Distant Lights' && tl < 4) etl = 4;
    put(M, 'effectiveTL', etl, 'Derived value', etl !== tl ? 'An outpost is equipped by its sponsor at TL4 although the world is TL' + tl + '.' : 'The world’s TL (' + (C.src.tl || 'assumed') + ').', 'derived');
    etl = ST.get(M, 'effectiveTL');
    // class
    var fixedPop = ST.fixed(M, 'population') ? ST.get(M, 'population') : null, tagForm = {};
    C.tagFx.forEach(function (t) { if (t.fx.form) tagForm[t.fx.form] = 1; });
    var cls = D.classOf(ST.get(M, 'class'));
    if (!cls && !has(ST.get(M, 'class'))) {
      cls = pickW(R, D.CLASSES, function (c) {
        // a town of the planet stands on its ground, and its size is the planet's: the class is the band it falls in
        if (C.city) { if (c.form !== 'terrain') return 0; var pw = Math.max(profW(M, c.w), 0.5) * (/camp|Research|Military|outpost|Mining/i.test(c.n) ? 0.1 : 1); return fixedPop >= c.lo && fixedPop <= c.hi ? pw : pw * 1e-4; }
        var w = profW(M, c.w); if (!w) return 0;
        if (etl < c.tl[0] - 0.01 || Math.floor(etl) > c.tl[1]) w *= 0.05;
        if (wp >= 0 && c.lo > wp) w *= 0.02; if (wp >= 0 && c.lo > wp * 0.4) w *= 0.3;
        if (C.popClass === 'failed' && c.tier > 1) w *= 0.1;
        if (tagForm[c.form]) w *= 4;
        if (!C.breathable && c.form === 'terrain' && /Village|Hamlet|Market|Temporary/.test(c.n)) w *= etl >= 4 ? 0.5 : 0.1;
        if (!C.breathable && c.form !== 'terrain') w *= 2;
        if (fixedPop !== null) w *= fixedPop >= c.lo && fixedPop <= c.hi ? 4 : fixedPop >= c.lo / 3 && fixedPop <= c.hi * 3 ? 0.4 : 0.01;
        return w;
      }) || D.CLASSES[8];
      put(M, 'class', cls.n, 'Application rule (class weights by profile)', 'Weighted by the ' + ST.get(M, 'profile') + ' profile, TL' + etl + (wp >= 0 ? ', a world population of ' + WM.fmtNum(wp) : '') + (fixedPop !== null ? ' and the defined population of ' + WM.fmtNum(fixedPop) : '') + (C.breathable ? '' : ', and unbreathable air (sealed or special forms favoured)') + '.');
    }
    cls = ST.cls(M);
    // population (an estimate in the class band, never more than the world can hold)
    var pop = logU(R, cls.lo, cls.hi); if (wp >= 0 && pop > wp * 0.6) pop = Math.max(Math.min(cls.lo, wp), wp * 0.6 * (0.3 + 0.7 * R()));
    if (C.popClass === 'failed') pop = R() < 0.5 ? 0 : Math.min(pop, 60);
    put(M, 'population', roundPop(pop), 'Application estimate (class population band)', 'Drawn in the ' + cls.n.toLowerCase() + ' band of ' + WM.fmtNum(cls.lo) + '–' + WM.fmtNum(cls.hi) + (wp >= 0 ? ', capped well under the world’s ' + WM.fmtNum(wp) : '') + '. This band is an application estimate, not a book threshold.');
    put(M, 'populationType', 'Estimate', 'Application rule', null, 'derived');
    pop = ST.get(M, 'population');
    put(M, 'scale', D.scaleOf(pop, cls), 'Derived value', 'From the population of ' + WM.fmtNum(pop) + '.', 'derived');
    // name
    var nm = M.note ? M.note.name : null;
    if (!nm) { var base = L.name(); nm = cls.form === 'ring' ? base + ' Station' : /Research/.test(cls.n) ? base + ' Station' : /Military/.test(cls.n) ? 'Fort ' + base : /camp/i.test(cls.n) ? base + ' Camp' : /Remote|Asteroid/.test(cls.n) ? base + ' Outpost' : R() < 0.15 ? 'Port ' + base : base; }
    put(M, 'name', nm, 'Procedural generation', null, M.note ? 'derived' : 'generated');
    // founding reason
    var kind = kindOf(cls), foundBoost = {};
    C.tagFx.forEach(function (t) { (t.fx.found || []).forEach(function (f) { foundBoost[f] = (foundBoost[f] || 1) * 3; }); });
    var rich = /Rich|Ultra/.test(C.resources);
    var fr = D.foundingOf(ST.get(M, 'foundingReason'));
    if (!fr && !has(ST.get(M, 'foundingReason'))) {
      fr = pickW(R, D.FOUNDING, function (f) {
        var w = profW(M, f.w) * (f.kinds.indexOf(kind) >= 0 ? 2 : 0.4) * (foundBoost[f.n] || 1);
        if (f.n === 'Resource extraction' && rich) w *= 2;
        if (f.n === 'Agriculture or food production' && (!C.breathable || /none|microbial/.test(C.bio || ''))) w *= 0.15;
        if (/Mining/.test(cls.n) && f.n === 'Resource extraction') w *= 8; if (/Research/.test(cls.n) && /Research|unique/.test(f.n)) w *= 6; if (/Military/.test(cls.n) && /Military|Strategic/.test(f.n)) w *= 6;
        if (/Market/.test(cls.n) && /Trade|Agric/.test(f.n)) w *= 3; if (/Industrial/.test(cls.n) && /Industrial/.test(f.n)) w *= 6;
        return w;
      }) || D.FOUNDING[0];
      var boosted = Object.keys(foundBoost).filter(function (k) { return k === fr.n; });
      put(M, 'foundingReason', fr.n, 'Application rule (founding weights by profile and class)', 'Weighted by the ' + ST.get(M, 'profile') + ' profile and a ' + cls.n.toLowerCase() + (boosted.length ? '; raised by world tags ' + C.tagFx.filter(function (t) { return (t.fx.found || []).indexOf(fr.n) >= 0; }).map(function (t) { return t.tag; }).join(', ') : '') + (rich && fr.n === 'Resource extraction' ? '; raised by rich resources' : '') + '.');
    }
    fr = D.foundingOf(ST.get(M, 'foundingReason')) || D.FOUNDING[15];
    M.foundingRec = fr;
    // the feature / ruin / resource the purpose names
    var res = /Metallic/.test(C.types.join(' ')) ? 'metal ore' : /Volcanic/.test(C.types.join(' ')) ? 'sulphur and geothermal heat' : C.tags.indexOf('Gold Rush') >= 0 ? 'a rich strike of precious metal' : R.pick(['industrial minerals', 'rare earths', 'heavy metals', 'radioactives', 'crystalline deposits', 'hydrocarbons']);
    var feature = C.tags.indexOf('Alien Ruins') >= 0 ? 'the alien ruins' : C.tags.indexOf('Freak Geology') >= 0 ? 'a geological anomaly' : R.pick(['a unique native organism', 'a gravitational anomaly', 'an ancient signal source', 'a natural wonder', 'a pretech wreck', 'a deep fissure in the crust']);
    M.ent.feature = { resource: res, feature: feature, ruin: C.tags.indexOf('Alien Ruins') >= 0 ? 'the alien ruins' : 'a ruin from before the Scream', threat: C.tags.indexOf('Civil War') >= 0 ? 'the civil war' : R.pick(['war', 'persecution', 'raiders', 'a collapsing homeworld']), facility: 'the crossroads way-station' };
    put(M, 'purpose', fill(fr.purpose, M.ent.feature), 'Application rule', 'Follows from the founding reason (' + fr.n + ').');
    var sec = pickN(R, D.FOUNDING.filter(function (f) { return f !== fr && f.kinds.indexOf(kind) >= 0; }), cls.tier >= 3 ? 2 : cls.tier >= 1 ? 1 : 0, function (f) { return profW(M, f.w); });
    put(M, 'secondaryPurposes', sec.map(function (f) { return fill(f.purpose, M.ent.feature); }), 'Application rule');
    // age and founding
    var cur = has(ST.get(M, 'currentYear')) ? ST.get(M, 'currentYear') : ST.DEFAULT_YEAR;
    put(M, 'currentYear', cur, 'Application default (the app’s present year)', null, 'derived');
    // Distant Lights colonies are young, but a town of thousands still needs years to fill out its streets
    var ageRange = ST.get(M, 'profile') === 'Distant Lights' ? (cls.tier >= 4 ? [25, 80] : cls.tier >= 3 ? [12, 60] : cls.tier === 0 ? [0, 6] : [1, 40]) : cls.tier === 0 ? [0, 6] : ST.get(M, 'profile') === 'WWN' ? [40, 700] : cls.tier >= 4 ? [80, 600] : [10, 350];
    // no town is older than its world's planetfall: every world in the sector was settled from outside (the simulated
    // planet's own date, or the same rule the simulation uses: WM.Planet.planetfallYears)
    var Wp = C && C.planet, wd = C && C.w, pfYear = Wp && isFinite(Wp.founded) ? Wp.founded : wd && WM.Planet && WM.Planet.planetfallYears ? cur - WM.Planet.planetfallYears({ seed: wd.seed, population: wd.population, atmosphere: wd.atmosphere, temperature: wd.temperature, year: cur }, wd) : null;
    if (pfYear !== null && isFinite(pfYear)) { var aMax = Math.max(1, cur - pfYear); ageRange = [Math.min(ageRange[0], aMax * 0.5), Math.max(1, Math.min(ageRange[1], aMax))]; }
    var foundedFixed = ST.fixed(M, 'founded');
    if (foundedFixed && !ST.fixed(M, 'age')) put(M, 'age', Math.max(0, cur - ST.get(M, 'founded')), 'Derived value', 'Present year minus the founding year.', 'derived');
    else put(M, 'age', Math.round(logU(R, ageRange[0] + 1, ageRange[1])), 'Application rule (age range by profile)', 'An age typical of a ' + ST.get(M, 'profile') + ' ' + cls.n.toLowerCase() + '.');
    put(M, 'founded', cur - ST.get(M, 'age'), 'Derived value', 'Present year minus age.', 'derived');
    put(M, 'originType', R.pick(fr.origin.concat(ST.get(M, 'profile') === 'Distant Lights' ? ['Colonial', 'Corporate'] : [])), 'Application rule', 'One of the origins usual for ' + fr.n.toLowerCase() + '.');
    // patron, founder, sponsor: existing factions and corporations first, never duplicated
    var patronOpts = C.factions.map(function (f) { return { n: f.fromVault ? '[[' + f.name + ']]' : f.name, w: f.home ? 3 : 1, kind: 'faction' }; })
      .concat(C.corps.map(function (k) { return { n: '[[' + k.name + ']]', w: /Corporate/.test(ST.get(M, 'originType')) ? 4 : 1.5, kind: 'corporation' }; }));
    var needPatron = ST.get(M, 'profile') === 'Distant Lights' || /Corporate|Colonial|Military|Penal/.test(ST.get(M, 'originType')) || R() < 0.35;
    var patron = [];
    if (needPatron) {
      var po = patronOpts.length && R() < 0.75 ? pickW(R, patronOpts, function (o) { return o.w; }) : null;
      patron = [po ? po.n : L.name() + ' ' + R.pick(/Corporate/.test(ST.get(M, 'originType')) ? ['Consortium', 'Combine', 'Holdings', 'Extraction Company'] : /Military/.test(ST.get(M, 'originType')) ? ['Command', 'Expeditionary Directorate'] : ['Colonial Office', 'Foundation', 'Compact', 'Charter Society'])];
      put(M, 'patron', patron, 'Application rule (Distant Lights: an outpost has a sponsor)', po ? 'An existing ' + po.kind + ' already present at this world.' : 'No faction or corporation in the vault is present here, so a local sponsor was named.');
    } else put(M, 'patron', [], 'Application rule', 'Independent foundation: no patron.');
    patron = ST.get(M, 'patron') || [];
    put(M, 'sponsor', patron[0] || '', 'Derived value', null, 'derived');
    put(M, 'founder', patron.length && R() < 0.6 ? patron.slice(0, 1) : [ST.person(L) + ' and the first ' + (ST.get(M, 'profile') === 'WWN' ? 'families' : 'settlers')], 'Procedural generation');
    if (ST.get(M, 'age') > 80 && R() < 0.35) { var on = L.name(); put(M, 'originalName', on, 'Procedural generation'); put(M, 'previousNames', [on], 'Procedural generation'); }
    // tags and mood
    var mods = ST.modules(M), T = themesFrom(M, C), wwnOK = ST.get(M, 'profile') === 'WWN' || (ST.get(M, 'profile') === 'Hybrid' && etl <= 2);
    var fl = { big: pop > 20000, small: pop < 2000, port: /Port/.test(fr.n), old: ST.get(M, 'age') > 150, remote: kind === 'outpost' || kind === 'camp', border: !!T.war, war: !!T.war, coast: !!tagForm.platform, mount: false, ore: /extraction/i.test(fr.n), low: false, capital: /administration/i.test(fr.n) };
    M.flags = fl;
    if (mods.community) {
      var pool = WM.WWN.cat.community.filter(function (t) { return wwnOK || !D.FANTASY_RX.test(t.n + ' ' + t.g); }).map(function (t) { return { n: t.n, g: t.g, th: D.themesOf(t.n, t.g), fit: WM.WWN.fit(t, fl) }; });
      if (mods.corporate) pool = pool.concat(D.URBAN_TAGS.map(function (t) { return { n: t.n, g: t.g, th: [t.theme], fit: 1.2 }; }));
      var nTags = R() < 0.25 ? 3 : 2;
      var chosen = pickN(R, pool, nTags, function (t) { var w = t.fit; t.th.forEach(function (th) { if (C.themes[th]) w *= 1 + C.themes[th]; }); return w; });
      put(M, 'communityTags', chosen.map(function (t) { return t.n; }), 'Setting guidance (WWN community tags' + (mods.corporate ? ' plus this tool’s urban tags' : '') + ')', 'Each tag weighted by how well it fits the settlement (' + Object.keys(fl).filter(function (k) { return fl[k]; }).join(', ') + ') and by world-tag themes (' + (Object.keys(C.themes).join(', ') || 'none') + ').' + (wwnOK ? '' : ' Fantasy-only tags were left out for a non-WWN profile.'));
    }
    var moodScore = function (m) { var w = 1 + (T[m.theme] || 0); var st = ST.get(M, 'status'); if (/Declin|Abandon/.test(st || '') && m.theme === 'decline') w *= 3; return w; };
    put(M, 'mood', pickW(R, D.MOODS, moodScore).n, mods.mood ? 'Setting guidance (Distant Lights outpost mood)' : 'Application rule (the Distant Lights mood list used as a general attitude)', 'Weighted by the settlement’s themes.');
    T = themesFrom(M, C);
    var st = pickW(R, D.STATUS, function (s) { return { Active: 4, Growing: 2 + (T.growth || 0) * 2, Stable: 3, Declining: 0.8 + (T.decline || 0) * 2, Abandoned: C.popClass === 'failed' ? 4 : pop === 0 ? 50 : 0.05, Ruined: C.popClass === 'failed' ? 2 : 0, Contested: (T.war || 0) * 1.5, Occupied: (T.war || 0) * 0.4 }[s]; });
    put(M, 'status', st, 'Application rule', 'Weighted by themes: growth ' + (T.growth || 0) + ', decline ' + (T.decline || 0) + ', war ' + (T.war || 0) + '.');
    var trend = { Growing: 'Growing', Declining: 'Declining', Abandoned: 'Declining', Ruined: 'Declining', Contested: 'Volatile', Occupied: 'Volatile' }[ST.get(M, 'status')] || (R() < 0.6 ? 'Stable' : 'Growing');
    put(M, 'populationTrend', trend, 'Derived value', 'From the status.', 'derived');
    var known = M.foundingRec.ind[0].toLowerCase();
    put(M, 'reputation', 'Known for its ' + known + ((ST.get(M, 'communityTags') || [])[0] ? ' and as a place where ' + WM.WWN.lc((WM.WWN.find(ST.get(M, 'communityTags')[0], 'community') || D.URBAN_TAGS.filter(function (u) { return u.n === ST.get(M, 'communityTags')[0]; })[0] || { g: 'things are not what they seem' }).g) : ''), 'Derived value', null, 'derived');
  };

  /* ---------- stage: government, factions and institutions ---------- */
  STAGE.power = function (M, C, R) {
    var L = ST.lang(M, R), T = themesFrom(M, C), cls = ST.cls(M), kind = kindOf(cls), pop = ST.get(M, 'population'), mods = ST.modules(M), ct = ST.get(M, 'communityTags') || [], patron = (ST.get(M, 'patron') || [])[0] || '';
    var hasTag = function (t) { return ct.indexOf(t) >= 0; }, fr = M.foundingRec;
    var boosts = [];
    var g = D.govOf(ST.get(M, 'government'));
    if (!g && !has(ST.get(M, 'government'))) {
      g = pickW(R, D.GOVERNMENTS, function (x) {
        var w = profW(M, x.w), b = 1;
        if (/Military/.test(fr.n + ST.get(M, 'originType')) && x.n === 'Military commander') b = 5;
        if (/Religious|Pilgrimage/.test(fr.n) && x.n === 'Religious authority') b = 5;
        if (/Corporate/.test(ST.get(M, 'originType')) && x.n === 'Corporate management') b = 5;
        if (ST.get(M, 'profile') === 'Distant Lights' && /Colonial|Corporate|Technocracy|Military/.test(x.n)) b *= 1.5;
        if (hasTag('Theocratic Authorities') && x.n === 'Religious authority') b = 8; if (hasTag('Guild Oligarchy') && /Guild|Merchant/.test(x.n)) b = 8;
        if (hasTag('Warring Council') && /council|assembly/i.test(x.n)) b = 6; if (hasTag('Dueling Lords') && /Aristocratic/.test(x.n)) b = 6;
        if (hasTag('Seat of Rule') && /Aristocratic|administrator/.test(x.n)) b = 4; if (hasTag('Corporate Enclave') && /Corporate/.test(x.n)) b = 5;
        if (kind === 'camp' && /assembly|Aristocratic|Clan/.test(x.n)) b *= 0.2; if (pop > 1e6 && /elder|Clan/.test(x.n)) b *= 0.05;
        if (b > 1) boosts.push(x.n);
        return w * b;
      }) || D.GOVERNMENTS[7];
      put(M, 'government', g.n, 'Application rule (government weights by profile)', 'Weighted by the profile' + (boosts.indexOf(g.n) >= 0 ? ', and raised by the founding reason, origin or community tags' : '') + '.');
    }
    g = D.govOf(ST.get(M, 'government')) || { n: ST.get(M, 'government'), titles: ['Leader'], legit: 'Mixed', enforce: 'Guards' };
    var npcs = M.ent.npcs = [];
    var mkNpc = function (role, extra) { var n = { id: 'n' + (npcs.length + 1), name: ST.person(L), role: role }; Object.keys(extra || {}).forEach(function (k) { n[k] = extra[k]; }); npcs.push(n); return n; };
    var title = R.pick(g.titles), leaderName;
    if (has(ST.get(M, 'leader'))) { leaderName = linkName(ST.get(M, 'leader')); npcs.push({ id: 'n1', name: leaderName, role: 'Formal leader', title: title, fromVault: isLink(ST.get(M, 'leader')), defined: true }); }
    else if (g.n !== 'No effective central authority') { var ld = mkNpc('Formal leader', { title: title }); leaderName = ld.name; put(M, 'leader', title + ' ' + ld.name, 'Procedural generation', 'The office held under ' + g.n.toLowerCase() + '.'); }
    else put(M, 'leader', 'None', 'Derived value', 'No effective central authority.', 'derived');
    // factions: those already in the vault, then local ones the themes call for
    var facs = M.ent.factions = [];
    C.factions.slice(0, 4).forEach(function (f) { facs.push({ id: f.id, name: f.name, link: f.link, fromVault: f.fromVault, kind: 'Sector faction', tag: f.tag, goal: f.goal, strength: Math.max(1, Math.min(5, Math.round(((f.force || 1) + (f.cunning || 1) + (f.wealth || 1)) / 3))), relation: 'neutral' }); });
    var userFac = ST.get(M, 'factions');
    if (has(M.vault.factions) || has(M.user.factions)) userFac.forEach(function (x) { var nm = linkName(x); if (!facs.some(function (f) { return f.name.toLowerCase() === nm.toLowerCase(); })) facs.push({ id: 'uf:' + nm, name: nm, fromVault: isLink(x), kind: 'Defined in note', strength: 3, relation: 'neutral' }); });
    var LOCAL = [['crime', ['Syndicate', 'Brotherhood', 'Crew', 'Ring'], 'Criminal network', 'control the illicit trade'], ['religion', ['Congregation', 'Order', 'Fellowship'], 'Religious body', 'win souls and influence'],
      ['labour', ['Workers’ Union', 'Guild', 'Brotherhood of Labour'], 'Labour organisation', 'better pay and safety'], ['corporate', ['Division', 'Subsidiary', 'Holdings'], 'Corporate interest', 'raise profits and control assets'],
      ['power', ['House', 'Party', 'Circle'], 'Political faction', 'take control of the government'], ['outsiders', ['Association', 'Enclave Council', 'League'], 'Community association', 'protect their people'],
      ['war', ['Militia', 'Free Company', 'Guard'], 'Armed group', 'defend or dominate the settlement'], ['growth', ['Merchants’ Association', 'Exchange', 'Company'], 'Commercial bloc', 'expand trade'],
      ['decline', ['Old Families', 'Remnant Society'], 'Traditionalist bloc', 'restore what was lost'], ['secrets', ['Society', 'Lodge'], 'Secret society', 'pursue a hidden agenda']];
    var nLocal = [1, 2, 2, 3, 4][cls.tier] - (facs.length > 2 ? 1 : 0);
    if (mods.corporate && !T.corporate) T.corporate = 1;
    var picks = pickN(R, LOCAL, nLocal, function (x) { return 0.3 + (T[x[0]] || 0) * 2 + (x[0] === 'growth' ? 0.5 : 0); });
    picks.forEach(function (x) { facs.push({ id: 'lf' + (facs.length + 1), name: (x[0] === 'crime' || x[0] === 'secrets' || x[0] === 'power' ? L.name() + ' ' : (ST.get(M, 'name') + ' ')) + R.pick(x[1]), kind: x[2], theme: x[0], goal: x[3], local: true, strength: R.int(1, 4), relation: x[0] === 'crime' || x[0] === 'secrets' ? 'hidden' : R.pick(['ally', 'rival', 'neutral']) }); });
    if (hasTag('Criminal Bosses') && !facs.some(function (f) { return f.theme === 'crime'; })) facs.push({ id: 'lf' + (facs.length + 1), name: L.name() + ' Syndicate', kind: 'Criminal network', theme: 'crime', goal: 'control the illicit trade', local: true, strength: 4, relation: 'hidden' });
    put(M, 'factions', facs.map(function (f) { return f.fromVault ? '[[' + f.name + ']]' : f.name; }), 'Vault factions present at the world, plus local factions from the settlement’s themes', 'Sector factions already active at this world are linked, not duplicated (' + (C.factions.map(function (f) { return f.name; }).join(', ') || 'none') + '). Local factions follow the themes ' + picks.map(function (x) { return x[0]; }).join(', ') + '.');
    // actual power: who really decides
    var opts = [{ k: 'formal', w: g.legit === 'High' ? 4 : 2 }, { k: 'patron', w: patron ? (ST.get(M, 'profile') === 'Distant Lights' || /Corporate|Colonial/.test(g.n) ? 4 : 1.5) : 0 },
      { k: 'faction', w: facs.length ? 1 + (T.crime || 0) + (T.power || 0) : 0 }, { k: 'broker', w: 1 + (T.secrets || 0) }, { k: 'hidden', w: hasTag('Hidden Ruler') ? 12 : (T.secrets || 0) * 0.6 }];
    if (hasTag('Criminal Bosses')) opts[2].w += 6;
    var ap = pickW(R, opts, function (o) { return o.w; }).k, apName, apWhy;
    if (ap === 'formal') { apName = leaderName ? title + ' ' + leaderName : g.n; apWhy = 'The formal ruler’s authority is real (' + g.legit.toLowerCase() + ' legitimacy for ' + g.n.toLowerCase() + ').'; }
    else if (ap === 'patron') { apName = patron; apWhy = 'The patron controls the money and supply, so the patron decides.'; }
    else if (ap === 'faction') { var ff = pickW(R, facs, function (f) { return f.strength + (f.theme === 'crime' && hasTag('Criminal Bosses') ? 10 : 0); }); apName = ff.fromVault ? '[[' + ff.name + ']]' : ff.name; ff.actualPower = true; apWhy = ff.name + ' (' + ff.kind.toLowerCase() + ') holds the real power behind the ' + (g.n === 'No effective central authority' ? 'vacuum' : 'formal government') + '.'; }
    else { var br = mkNpc(ap === 'hidden' ? 'Power broker' : 'Power broker', { hidden: ap === 'hidden' }); apName = br.name; apWhy = ap === 'hidden' ? 'A hidden ruler: ' + br.name + ' decides through others' + (hasTag('Hidden Ruler') ? ' (community tag Hidden Ruler)' : '') + '.' : 'An informal broker, ' + br.name + ', settles what the government cannot.'; }
    put(M, 'actualPower', apName, 'Application rule (formal and actual power are modelled separately)', apWhy);
    M.ent.power = { formal: leaderName ? title + ' ' + leaderName : 'none', actual: linkName(ST.get(M, 'actualPower')), kind: ap, gov: g.n };
    if (mods.court) {
      var cfl = { monarchy: /Aristocratic|Clan/.test(g.n), old: M.flags.old, rich: pop > 20000, small: pop < 3000, war: M.flags.war };
      var cpool = WM.WWN.cat.court.filter(function (t) { return ST.get(M, 'profile') === 'WWN' || !D.FANTASY_RX.test(t.n + ' ' + t.g); });
      put(M, 'courtTags', pickN(R, cpool, cls.tier >= 3 ? 2 : 1, function (t) { return WM.WWN.fit(t, cfl); }).map(function (t) { return t.n; }), 'Setting guidance (WWN court tags)', 'Fitted to the court: ' + Object.keys(cfl).filter(function (k) { return cfl[k]; }).join(', ') + '.');
    }
    T = themesFrom(M, C);
    // institutions
    var inst = ['Administration'];
    if (cls.tier >= 2) inst.push('Courts or dispute resolution'); if (kind !== 'camp') inst.push('Trade and markets'); if (T.religion || kind === 'rural' || ST.get(M, 'profile') === 'WWN') inst.push('Religious institutions');
    if (cls.tier >= 2) inst.push('Education'); inst.push('Medical care'); if (cls.tier >= 3) inst.push('Public works'); inst.push('Security and defence');
    if (cls.tier >= 3 && /Port|Trade/.test(M.foundingRec.n)) inst.push('Transport authority'); if (T.labour) inst.push('Labour organisations'); if (T.corporate || /Corporate/.test(g.n)) inst.push('Corporate administration');
    if (facs.some(function (f) { return f.theme === 'crime'; })) inst.push('Criminal networks'); if (/Research|unique/.test(M.foundingRec.n)) inst.push('Research organisations'); if (/extraction|Agric/.test(M.foundingRec.n)) inst.push('Resource management');
    if (/Tourism|Pilgrimage|Trade/.test(M.foundingRec.n)) inst.push('Hospitality and visitor services');
    if (cls.tier <= 1) inst = ['Commander or site lead', 'Technical lead', 'Medical officer'].concat(T.religion ? ['Informal chaplain'] : []).concat(['Informal social roles']);
    put(M, 'institutions', inst, 'Application rule (institutions by size and themes)', cls.tier <= 1 ? 'A small installation has a commander, a technical lead and a few informal roles.' : 'Only institutions the size, purpose and themes call for.');
    var sec = /Corporate/.test(g.n) || T.corporate ? 'Corporate security' : /Military/.test(g.n) ? 'Professional military' : facs.some(function (f) { return f.actualPower && f.theme === 'crime'; }) ? 'Criminal control' : g.n === 'No effective central authority' ? 'Informal protection' : ST.get(M, 'profile') === 'WWN' ? (cls.tier >= 2 ? 'Walls, gates and watchtowers' : 'Patrols and militia') : cls.tier >= 3 ? 'Police or constabulary' : 'Patrols and militia';
    put(M, 'security', sec, 'Application rule', 'Follows the government (' + g.n + ') and who holds power.');
    put(M, 'authorities', [g.enforce !== 'None' ? g.enforce : 'none', cls.tier >= 2 ? (ST.get(M, 'profile') === 'WWN' ? 'Magistrate’s court' : 'Arbitration board') : 'The commander’s judgement'], 'Application rule');
    put(M, 'law', { 'Religious authority': 'Canon law', 'Military commander': 'Martial regulations', 'Corporate management': 'Company regulations', 'Colonial governor': 'Colonial charter', 'Aristocratic or hereditary ruler': 'The lord’s law and custom', 'Clan or tribal leadership': 'Customary law', 'Local elder or council': 'Customary law', 'No effective central authority': 'Whatever the strong enforce' }[g.n] || (ST.get(M, 'profile') === 'WWN' ? 'Charter and custom' : 'Planetary code with local ordinances'), 'Application rule');
    var stab = (ct.concat(ST.get(M, 'courtTags') || [])).reduce(function (a, t) { var tg = WM.WWN.find(t); return a + (tg && tg.fx.stab ? tg.fx.stab : 0); }, 0);
    var li = { High: 1, Mixed: 2, Low: 3, None: 4 }[g.legit] || 2; li += stab < -0.04 ? 1 : stab > 0.05 ? -1 : 0; if (ap !== 'formal') li += 0.5;
    put(M, 'legitimacy', D.LEGITIMACY[WM.clamp(Math.round(li), 0, 4)], 'Application rule', 'From the government’s usual standing (' + g.legit + ')' + (stab ? ', shifted by tag stability ' + stab.toFixed(2) : '') + (ap !== 'formal' ? ', and lowered because power lies elsewhere' : '') + '.');
    put(M, 'externalControl', patron && (ST.get(M, 'profile') === 'Distant Lights' || ap === 'patron' || /Corporate|Colonial/.test(g.n)) ? patron : (C.w ? 'The planetary government of ' + C.w.name : ''), 'Derived value', null, 'derived');
    put(M, 'politicalStatus', patron && /Colonial|Corporate/.test(ST.get(M, 'originType') + g.n) ? (/Corporate/.test(ST.get(M, 'originType') + g.n) ? 'Company property of ' : 'Chartered colony of ') + linkName(patron) : ST.get(M, 'profile') === 'WWN' ? R.pick(['Vassal town of the regional lord', 'Free town under charter', 'Seat of a minor lord']) : R.pick(['Self-governing municipality', 'District under the planetary government', 'Autonomous settlement']), 'Application rule');
  };

  /* ---------- stage: economy, trade and logistics ---------- */
  var OCCUPATION = { extraction: 'Miners and extractors', farming: 'Farmers and growers', trade: 'Traders and carriers', service: 'Service workers', industry: 'Factory and workshop hands', military: 'Soldiers and armourers', research: 'Researchers and technicians', religion: 'Clergy and craftsfolk', admin: 'Clerks and officials', corporate: 'Corporate staff', crime: 'Smugglers and fences' };
  STAGE.economy = function (M, C, R) {
    var cls = ST.cls(M), kind = kindOf(cls), pop = ST.get(M, 'population') || 0, etl = ST.get(M, 'effectiveTL'), T = themesFrom(M, C), mods = ST.modules(M), fr = M.foundingRec, patron = (ST.get(M, 'patron') || [])[0] || '';
    var site = M.ent.site || {}, sealed = !C.breathable || /ring|tunnel|tower/.test(cls.form);
    // industries
    var cand = {}, why = [];
    fr.ind.forEach(function (n, i) { cand[n] = (cand[n] || 0) + 6 - i; });
    C.tagFx.forEach(function (t) { (t.fx.ind || []).forEach(function (n) { cand[n] = (cand[n] || 0) + 3; why.push(t.tag + ' → ' + n); }); });
    var tc = { Agricultural: 'Grain farming', Industrial: 'Heavy manufacturing', Cosmopolitan: 'Wholesale trade', Primitive: 'Subsistence farming', Savage: 'Salvage', Decadent: 'Entertainment', Tyrannical: 'Administration', Alien: 'Research and analysis' }[C.tradeClass];
    if (tc) { cand[tc] = (cand[tc] || 0) + 2; why.push('trade class ' + C.tradeClass + ' → ' + tc); }
    if (T.crime) cand['Black market'] = (cand['Black market'] || 0) + T.crime; if (T.corporate && cls.tier >= 3) { cand['Corporate headquarters'] = (cand['Corporate headquarters'] || 0) + 2; cand['Data services'] = (cand['Data services'] || 0) + 1.5; }
    if (site.type === 'Coastal' || site.type === 'Island' || cls.form === 'platform') cand['Fishing and aquaculture'] = (cand['Fishing and aquaculture'] || 0) + 2;
    if (site.type === 'Forest') cand['Timber and forestry'] = (cand['Timber and forestry'] || 0) + 2;
    if (kind === 'rural' || (mods.hinterland && C.breathable && kind !== 'outpost')) cand['Subsistence farming'] = (cand['Subsistence farming'] || 0) + 2;
    if (cls.tier >= 3) { cand['Light manufacturing'] = (cand['Light manufacturing'] || 0) + 1.5; cand['Professional services'] = (cand['Professional services'] || 0) + 1; }
    (ST.get(M, 'excludedFeatures') || []).forEach(function (x) { Object.keys(cand).forEach(function (n) { if (n.toLowerCase().indexOf(String(x).toLowerCase()) >= 0) delete cand[n]; }); });
    if (!C.breathable || /ring|tunnel/.test(cls.form)) Object.keys(cand).forEach(function (n) { var d = D.industryOf(n); if (d && d.theme === 'farming' && !/Fishing/.test(n)) cand[n] *= /ring|tunnel/.test(cls.form) ? 0.1 : 0.3; });
    var names = Object.keys(cand).filter(function (n) { var d = D.industryOf(n); return d && etl >= d.tl[0] - 0.01 && Math.floor(etl) <= d.tl[1]; });
    var nInd = [1, 2, 3, 4, 5][cls.tier];
    var inds = names.sort(function (a, b) { return cand[b] - cand[a] || (a < b ? -1 : 1); }).slice(0, nInd + 2);
    inds = pickN(R, inds, nInd, function (n) { return cand[n] * cand[n]; });
    inds.sort(function (a, b) { return cand[b] - cand[a]; });
    put(M, 'industries', inds, 'Application rule (industries from founding reason, world tags and trade class)', 'Founding reason ' + fr.n + (why.length ? '; ' + why.join('; ') : '') + '.');
    inds = ST.get(M, 'industries') || [];
    var indRecs = inds.map(function (n) { return D.industryOf(n) || { n: n, out: {}, inp: {}, fac: [], theme: 'service' }; });
    put(M, 'livelihoods', indRecs.map(function (d) { return OCCUPATION[d.theme] || 'Workers'; }).filter(function (x, i, a) { return a.indexOf(x) === i; }), 'Derived value', null, 'derived');
    // the local quantity layer, in the sector economy's cargo types and tons per month
    var out = {}, dem = {}, k = pop / 12, base = null;
    if (C.w && pop > 0) {
      var pw = { tags: C.tags, biosphere: C.bio, temperature: C.temp, atmosphere: C.atm, population: C.popClass, tech: Math.floor(etl), ext: { pop: pop, types: C.types, resources: C.resources, living: C.living, posture: C.posture, tradeClass: C.tradeClass } };
      try { base = WM.Economy.survey(pw, WM.RNG(M.seed + '|survey')); } catch (e) { base = null; }
    }
    var div = [0.08, 0.2, 0.4, 0.65, 0.85][cls.tier];
    WM.TRADE_TYPES.forEach(function (t) { out[t] = base ? base.output[t] * div : 0; dem[t] = base ? base.demand[t] : 0; });
    if (!base && pop > 0) { dem.Agricultural = k * 0.35; dem.Tool = k * 0.002; dem.Medical = k * 0.001; dem.Consumer = k * 0.003; dem.Survival = k * (sealed ? 0.006 : 0.0003); }
    indRecs.forEach(function (d, i) {
      var share = [1, 0.6, 0.4, 0.3, 0.25][i] || 0.2;
      Object.keys(d.out).forEach(function (t) { out[t] = (out[t] || 0) + k * 0.06 * share * d.out[t]; });
      Object.keys(d.inp).forEach(function (t) { dem[t] = (dem[t] || 0) + k * 0.012 * share * d.inp[t]; });
    });
    var food = kind === 'rural' ? 1.4 : (site.scores ? site.scores.food : 0.5) * (C.breathable ? 1 : 0.15) * (/farming/.test(indRecs.map(function (d) { return d.theme; }).join()) ? 1.6 : 0.5);
    if (sealed && kind !== 'rural') food *= 0.5;
    out.Agricultural = Math.max(out.Agricultural, dem.Agricultural * food * (kind === 'camp' || kind === 'outpost' ? 0.3 : 1));
    if (sealed) dem.Survival = Math.max(dem.Survival || 0, k * 0.006);
    var flows = WM.TRADE_TYPES.map(function (t) { return { type: t, out: Math.round(out[t] || 0), dem: Math.round(dem[t] || 0) }; });
    var goodsFor = function (t, n) { return WM.Economy.GOODS.filter(function (g) { return g.types.indexOf(t) >= 0 && g.tl <= etl; }).slice(0, n || 2).map(function (g) { return g.n; }); };
    var imp = flows.filter(function (f) { return f.dem - f.out > Math.max(2, 0.15 * f.dem); }).sort(function (a, b) { return (b.dem - b.out) - (a.dem - a.out); }).slice(0, cls.tier >= 3 ? 5 : 4);
    var exp = flows.filter(function (f) { return f.out - f.dem > Math.max(2, 0.3 * f.dem); }).sort(function (a, b) { return (b.out - b.dem) - (a.out - a.dem); }).slice(0, 3);
    M.ent.econ = { flows: flows, imports: imp.map(function (f) { return { type: f.type, tons: f.dem - f.out, goods: goodsFor(f.type) }; }), exports: exp.map(function (f) { return { type: f.type, tons: f.out - f.dem, goods: goodsFor(f.type) }; }), source: base ? 'survey' : 'minimal', div: div };
    var flowWhy = 'Application estimate: the sector economy’s survey model (WM.Economy.survey) at this settlement’s population and TL, specialised by its industries (' + Math.round(div * 100) + '% of a world’s diversified output). Commodity names are the sector economy’s cargo types; no new commodity list is used.';
    put(M, 'imports', M.ent.econ.imports.map(function (x) { return x.type; }), 'Derived value (sector cargo types)', flowWhy, 'derived');
    put(M, 'exports', M.ent.econ.exports.map(function (x) { return x.type; }), 'Derived value (sector cargo types)', flowWhy, 'derived');
    put(M, 'supply', flows.filter(function (f) { return f.out > 0; }).sort(function (a, b) { return b.out - a.out; }).slice(0, 6).map(function (f) { return { type: f.type, tonsPerMonth: f.out }; }), 'Derived value (tons/month, application estimate)', flowWhy, 'derived');
    put(M, 'demand', flows.filter(function (f) { return f.dem > 0; }).sort(function (a, b) { return b.dem - a.dem; }).slice(0, 6).map(function (f) { return { type: f.type, tonsPerMonth: f.dem }; }), 'Derived value (tons/month, application estimate)', flowWhy, 'derived');
    put(M, 'commodities', exp.map(function (f) { return f.type; }).concat(flows.filter(function (f) { return f.out > 0; }).sort(function (a, b) { return b.out - a.out; }).map(function (f) { return f.type; })).filter(function (x, i, a) { return a.indexOf(x) === i; }).slice(0, 4), 'Derived value', null, 'derived');
    var resl = [];
    if (/extraction/i.test(fr.n) || indRecs.some(function (d) { return d.theme === 'extraction'; })) resl.push(cap(M.ent.feature.resource));
    if (site.scores && site.scores.water > 0.6) resl.push('Fresh water'); if (site.scores && site.scores.food > 0.6 && C.breathable) resl.push('Arable land');
    if (/Ruin|ruin/.test(fr.n) || C.tags.indexOf('Alien Ruins') >= 0) resl.push('Ancient ruins'); if (/unique|Research/.test(fr.n)) resl.push(cap(M.ent.feature.feature));
    if (site.type === 'Forest') resl.push('Timber'); if (site.type === 'Coastal' || site.type === 'Island') resl.push('Fisheries');
    put(M, 'resources', resl.length ? resl : ['None of note'], 'Derived value', 'From the founding reason, industries and site' + (C.resources ? ' (world resources: ' + C.resources + ')' : '') + '.', 'derived');
    var top = indRecs[0] ? indRecs[0].theme : 'service';
    put(M, 'economicProfile', { extraction: 'Extraction and export', farming: kind === 'rural' ? 'Subsistence agriculture with a market surplus' : 'Agricultural production', trade: 'Trade and transport services', service: 'Services and hospitality', industry: 'Manufacturing', military: 'Garrison economy', research: (patron ? 'Sponsor-funded ' : '') + 'research', religion: 'Temple economy', admin: 'Administration and services', corporate: 'Corporate services', crime: 'Grey and black markets' }[top], 'Derived value', null, 'derived');
    var emp = [];
    indRecs.slice(0, 3).forEach(function (d) { var fk = d.fac[0]; emp.push((patron && (d.theme === 'extraction' || d.theme === 'industry' || d.theme === 'research') ? linkName(patron) + ' ' : '') + D.facName(fk, etl)); });
    if (cls.tier >= 2) emp.push('The ' + (ST.get(M, 'government') || 'administration').toLowerCase().replace(/^the /, '') + ' administration');
    put(M, 'majorEmployers', emp.filter(function (x, i, a) { return a.indexOf(x) === i; }), 'Derived value', null, 'derived');
    var deps = M.ent.econ.imports.filter(function (x) { return /Agricultural|Medical|Survival|Tool|Postech|Astronautic/.test(x.type); }).map(function (x) { return 'Imported ' + x.type.toLowerCase() + ' goods (' + x.goods.join(', ') + ')'; });
    if (patron && (ST.get(M, 'profile') === 'Distant Lights' || /Corporate|Colonial/.test(ST.get(M, 'government')))) deps.unshift('Funding and resupply from ' + linkName(patron));
    put(M, 'economicDependencies', deps, 'Derived value', 'Essential imports and the sponsor.', 'derived');
    put(M, 'taxation', ST.get(M, 'profile') === 'WWN' ? R.pick(['Tithes and labour dues to the lord', 'Market tolls and a hearth tax', 'Tribute in kind to the regional power']) : ST.get(M, 'profile') === 'Distant Lights' ? 'None locally; costs carried by ' + (linkName(patron) || 'the founders') : /Corporate/.test(ST.get(M, 'government')) ? 'Payroll deductions and company fees' : mods.corporate ? 'Corporate service fees and street protection payments' : 'Planetary levy and local fees', 'Application rule');
    put(M, 'ownership', patron && /Corporate|Colonial|Military/.test(ST.get(M, 'originType')) ? 'Owned by ' + linkName(patron) : kind === 'rural' ? 'Family holdings under a lord or commune' : 'Private and municipal, mixed', 'Application rule');
    put(M, 'markets', kind === 'camp' ? ['Company store'] : kind === 'outpost' ? ['Commissary', 'Informal barter'] : kind === 'rural' ? ['Seasonal fair'] : cls.tier >= 3 ? ['Daily markets', 'Exchange', 'Informal street trade'] : ['Weekly market'], 'Application rule');
    // trade routes: from the sector map, not invented
    var routes = [];
    if (mods.trade && C.neighbours.length && etl >= 4) C.neighbours.filter(function (n) { return n.lane || n.dist === 0; }).slice(0, 3).forEach(function (n) { routes.push((n.dist === 0 ? 'In-system shipping to ' : 'Spike lane to ') + (n.link ? '[[' + n.link + ']]' : n.name)); });
    if (kind !== 'camp' && kind !== 'outpost' && C.w) routes.push(R.pick(['Overland road to the regional capital', 'River route downstream', 'Rail link to the nearest city', 'Caravan trail to the coast']));
    if (kind === 'outpost' || kind === 'camp') routes.push('Supply run from ' + (patron ? linkName(patron) : 'the nearest port'));
    put(M, 'tradeRoutes', routes, 'Derived value', 'Spike lanes and in-system neighbours from the sector map' + (mods.trade ? '' : ' (trade module off)') + '.', 'derived');
    // hinterland
    if (mods.hinterland && kind !== 'outpost' && kind !== 'camp' && cls.form === 'terrain') {
      var L = ST.lang(M, R), nV = WM.clamp(Math.round(Math.log10(Math.max(10, pop)) * 1.5 - 2), 1, 7);
      // on an airless or poisoned world the country round a sealed town holds no farms: only workings and other sealed posts
      var hk = C.breathable ? ['farming village', 'hamlet', 'herders’ steading', 'fishing village', 'mining camp', 'manor estate'] : ['mining camp', 'sealed outstation', 'relay post', 'automated extractor'];
      M.ent.hinterland = []; for (var i = 0; i < nV; i++) M.ent.hinterland.push({ name: L.name(), kind: R.pick(hk), rel: R.pick(C.breathable ? ['supplies', 'pays tribute to', 'trades with', 'depends on'] : ['supplies', 'depends on', 'trades with']) });
      put(M, 'hinterland', M.ent.hinterland.map(function (h) { return h.name + ' (' + h.kind + ')'; }), 'Application rule (WWN regional profile)', 'The rural region that feeds and supplies the settlement.');
      put(M, 'urbanisation', Math.round(100 * WM.clamp(0.15 + Math.log10(Math.max(10, pop)) * 0.08, 0.1, 0.9)) + '% of the region lives in the settlement (application estimate)', 'Application estimate', null, 'derived');
    } else M.ent.hinterland = [];
    // outpost logistics (Distant Lights)
    if (mods.logistics) {
      var need = ['Food', 'Water', 'Oxygen', 'Power', 'Fuel', 'Medicine', 'Spare parts', 'Construction materials', 'Communications', 'Waste handling', 'Specialist labour', 'Transport capacity'];
      if (C.breathable && !sealed) need.splice(need.indexOf('Oxygen'), 1);
      var remote = kind === 'camp' || kind === 'outpost', risk = (T.war || 0) + (T.crime || 0) + (C.tags.indexOf('Hostile Space') >= 0 ? 2 : 0) + (remote ? 1 : 0);
      var interval = remote ? R.pick([1, 2, 3, 3, 6]) : 1;
      M.ent.logistics = { interval: interval, risk: risk >= 3 ? 'High' : risk >= 1.5 ? 'Moderate' : 'Low', stocks: need.map(function (n) {
        var local = n === 'Food' ? food : n === 'Water' ? (site.scores ? site.scores.water : 0.5) : n === 'Power' ? 0.8 : n === 'Oxygen' ? 0.7 : n === 'Medicine' || n === 'Spare parts' ? 0.2 : n === 'Fuel' ? 0.3 : 0.5;
        local *= 0.7 + 0.6 * R();
        var status = local > 1 ? 'Surplus' : local > 0.7 ? 'Adequate' : local > 0.35 ? 'Tight' : 'Critical';
        var days = Math.round((local > 0.7 ? 120 : local > 0.35 ? 45 : 15) * (0.6 + R()) * interval);
        return { n: n, status: status, source: local > 0.7 ? 'local' : 'imported', days: days, note: local > 0.7 ? 'produced on site' : 'depends on resupply' };
      }) };
      var first = M.ent.logistics.stocks.filter(function (s) { return s.source === 'imported'; }).sort(function (a, b) { return a.days - b.days; })[0];
      M.ent.logistics.ifCut = first ? first.n + ' runs short first, in about ' + first.days + ' days; after that the settlement must ration, improvise or evacuate.' : 'The settlement can last indefinitely on local production.';
    } else M.ent.logistics = null;
  };

  /* ---------- stage: facilities, utilities and ports ---------- */
  STAGE.facilities = function (M, C, R) {
    var L = ST.lang(M, R), cls = ST.cls(M), kind = kindOf(cls), etl = ST.get(M, 'effectiveTL'), T = themesFrom(M, C), fr = M.foundingRec, pop = ST.get(M, 'population') || 0, site = M.ent.site || {};
    var sealed = !C.breathable || /ring|tunnel|tower/.test(cls.form), patron = (ST.get(M, 'patron') || [])[0] || '', tier = cls.tier;
    var excl = (ST.get(M, 'excludedFeatures') || []).map(function (x) { return String(x).toLowerCase(); }), req = (ST.get(M, 'requiredFeatures') || []).map(function (x) { return String(x).toLowerCase(); });
    var keys = [], why = {};
    var add = function (k, reason) { if (keys.indexOf(k) < 0 && D.FACILITIES[k]) { keys.push(k); why[k] = reason; } };
    add('housing', 'everyone lives somewhere'); add('water', 'water supply'); if (etl >= 2 || sealed || tier >= 2) add('power', 'power');
    if (kind === 'rural' || (C.breathable && kind !== 'camp')) add('farms', 'local food'); else if (sealed && tier >= 1) add('farms', 'hydroponics for a sealed settlement');
    if (tier >= 1) add('granary', 'food reserve'); add('clinic', 'basic medicine'); add('admin', 'government'); if (etl >= 2 || ST.get(M, 'profile') === 'Distant Lights') add('comms', 'contact with the outside');
    if (tier >= 2 || sealed) add('sanitation', 'waste'); if (sealed) add('lifesupport', 'sealed habitat'); add('workshop', 'repairs'); if (tier >= 1) add('warehouse', 'stores');
    if (kind !== 'camp') add('market', 'trade'); if (tier >= 2) add('school', 'education'); if (T.religion || ST.get(M, 'profile') === 'WWN' || (tier >= 2 && R() < 0.6)) add('temple', 'faith');
    add(tier >= 3 || /Military/.test(fr.n + cls.n) ? 'barracks' : 'watch', 'security'); if (T.war || (ST.get(M, 'profile') === 'WWN' && tier <= 3) || /Military|Strategic/.test(fr.n) || (ST.get(M, 'profile') === 'Distant Lights' && R() < 0.5)) add('walls', 'defence');
    if (/Military/.test(fr.n + cls.n) || T.war) add('armoury', 'weapons'); if (tier >= 3) { add('emergency', 'emergency response'); add('hospital', 'serious care'); add('court', 'justice'); add('office', 'business'); }
    if (ST.modules(M).corporate || (tier >= 4 && etl >= 3)) add('datacentre', 'data'); if (/Trade|Port|Tourism|Pilgrimage|Accidental/.test(fr.n) || tier >= 3) add('inn', 'visitors'); if (tier >= 3 || T.culture) add('venue', 'leisure');
    if (patron && /Corporate/.test(ST.get(M, 'originType') + ST.get(M, 'government'))) add('corphq', 'the company’s local headquarters');
    if (T.crime) add('blackmarket', 'crime themes');
    (ST.get(M, 'industries') || []).forEach(function (n) { var d = D.industryOf(n); if (d) d.fac.forEach(function (k) { add(k, 'industry: ' + n); }); });
    C.tagFx.forEach(function (t) { if (t.fx.fac) add(t.fx.fac, 'world tag ' + t.tag); });
    if (/Ruin/.test(fr.n)) add('ruinsite', 'founding reason');
    // ports: the settlement's own port, never copied from the world's starport rating
    var coast = /Coastal|Island|River|Ocean/.test(site.type || '') || cls.form === 'platform', portKey = null, portType = '', portCap = '';
    if (etl >= 4 && (/Port|Trade/.test(fr.n) || tier >= 3 || ST.get(M, 'profile') === 'Distant Lights' || cls.form === 'ring')) {
      portKey = tier >= 3 || /Port/.test(fr.n) || cls.form === 'ring' ? 'port' : 'pad';
      portType = cls.form === 'ring' ? 'Docking bays' : portKey === 'port' ? (tier >= 4 ? 'Starport with cargo and passenger terminals' : 'Landing field with cargo terminal') : (/Mining|extraction/.test(cls.n + fr.n) ? 'Cargo landing field' : 'Shuttle pad');
    } else if (coast && etl >= 1) { portKey = 'docks'; portType = /River/.test(site.type) ? 'River port' : 'Seaport'; }
    else if (etl >= 3 && tier >= 1) { portKey = 'pad'; portType = 'Landing pad'; }
    if (portKey) { add(portKey, 'port: ' + portType); if (tier >= 2) add('customs', 'cargo inspection'); add('fuel', 'fuel for craft'); if (tier >= 2) add('depot', 'vehicles'); }
    if (/Shipbuilding/.test((ST.get(M, 'industries') || []).join())) add('shipyard', 'shipbuilding');
    // the note's own constraints apply before generation
    keys = keys.filter(function (k) { var f = D.FACILITIES[k], s = (k + ' ' + f[0] + ' ' + f[1].join(' ')).toLowerCase(); return !excl.some(function (x) { return s.indexOf(x) >= 0; }); });
    req.forEach(function (x) { Object.keys(D.FACILITIES).forEach(function (k) { var f = D.FACILITIES[k], s = (k + ' ' + f[0] + ' ' + f[1].join(' ')).toLowerCase(); if (s.indexOf(x) >= 0 && keys.indexOf(k) < 0 && !keys.some(function (q) { return (q + ' ' + D.FACILITIES[q][1].join(' ')).toLowerCase().indexOf(x) >= 0; })) { keys.push(k); why[k] = 'required by settlementRequiredFeatures'; } }); });
    // facilities named in the note are kept as they are and given details; otherwise the generated set stands
    var defined = has(M.vault.facilities) || has(M.user.facilities) ? ST.get(M, 'facilities') : null;
    var list = defined ? defined.map(function (nm) { var s = linkName(nm).toLowerCase(), k = Object.keys(D.FACILITIES).filter(function (q) { return D.FACILITIES[q][1].some(function (x) { return x.toLowerCase() === s; }); })[0] || Object.keys(D.FACILITIES).filter(function (q) { var f = D.FACILITIES[q]; return s.indexOf(q) >= 0 || f[1].some(function (x) { return s.indexOf(x.toLowerCase().split(' ')[0]) >= 0; }) || s.indexOf(f[0].toLowerCase().split(' ')[0]) >= 0; })[0]; return { key: k || null, name: linkName(nm), defined: true }; })
      : keys.map(function (k) { return { key: k, name: D.facName(k, etl) }; });
    var condW = { Pristine: 1, Good: 3, Serviceable: 4, Worn: 2, Failing: 0.6, Derelict: 0.1 }, st = ST.get(M, 'status');
    if (/Declin/.test(st)) { condW.Worn = 4; condW.Failing = 2.5; } if (/Abandon|Ruin/.test(st)) { condW.Derelict = 6; condW.Failing = 4; condW.Good = 0.2; } if (ST.get(M, 'age') < 10) { condW.Pristine = 4; condW.Good = 5; }
    var facs = M.ent.facilities = list.map(function (f, i) {
      var spec = f.key ? D.FACILITIES[f.key] : ['Other', [f.name], 'As recorded in the note', null];
      var important = /mine|refinery|factory|port|corphq|lab|temple|ruinsite|shipyard|lifesupport|power/.test(f.key || '');
      var owner = (patron && /mine|refinery|factory|lab|corphq|port|pad|lifesupport|power/.test(f.key || '') && /Corporate|Colonial|Military/.test(ST.get(M, 'originType') + ST.get(M, 'government'))) ? linkName(patron)
        : /admin|court|school|watch|barracks|walls|armoury|emergency|water|sanitation|customs/.test(f.key || '') ? 'The ' + String(ST.get(M, 'government') || 'administration').toLowerCase() : f.key === 'temple' ? 'The local clergy' : f.key === 'blackmarket' ? null : R.pick(['Private owners', 'A local family', 'A cooperative', 'Municipal']);
      var cap = WM.clamp(tier + (important ? 1 : 0) - (f.key === 'housing' || f.key === 'farms' ? 0 : 1), 0, 4);
      var crit = spec[3], vuln = crit ? { water: 'Without it the settlement has days of water left', power: 'A failure stops pumps, lights and life support', food: 'Losing it means hunger within the season', air: 'A failure is lethal within hours', medicine: 'Without it injuries and illness go untreated', comms: 'Losing it cuts the settlement off', security: 'Without it the settlement is open to attack', transport: 'Losing it strands people and cargo', fuel: 'Without it nothing flies or runs', parts: 'Without it machines are not repaired', waste: 'A failure brings disease', shelter: 'Damage leaves people homeless' }[crit] : '';
      return { id: 'f' + (i + 1), key: f.key, name: f.name, local: important && R() < 0.5 && !f.defined ? (R() < 0.5 ? L.name() + ' ' : 'the ' + L.name() + ' ') + f.name.split(' ')[0] : '', cat: spec[0], fn: spec[2], crit: crit, condition: pickW(R, D.CONDITIONS, function (c) { return condW[c]; }),
        owner: owner, ownerFaction: null, access: f.key === 'blackmarket' ? 'Secret' : /admin|barracks|armoury|lab|corphq|lifesupport|power|datacentre|ruinsite|customs/.test(f.key || '') ? 'Restricted' : /housing/.test(f.key || '') ? 'Residents' : 'Public',
        capacity: D.CAPACITY[cap], vulnerability: vuln, why: f.defined ? 'Named in the settlement note' : why[f.key] || '', defined: !!f.defined };
    });
    // owners from factions where a faction's theme fits
    (M.ent.factions || []).forEach(function (fc) {
      var want = { crime: /blackmarket|warehouse|inn|docks/, religion: /temple|school|hospital/, labour: /mine|factory|workshop/, corporate: /corphq|office|datacentre|factory/, growth: /market|warehouse|inn/, war: /barracks|walls|armoury/, power: /admin|court/ }[fc.theme];
      if (!want) return; var f = facs.filter(function (x) { return want.test(x.key || '') && !x.ownerFaction; })[0]; if (f) { f.ownerFaction = fc.id; f.owner = fc.name; fc.base = f.id; }
    });
    put(M, 'facilities', facs.map(function (f) { return f.local ? cap(f.local.replace(/^the /, '')) : f.name; }), 'Application rule (facilities by size, purpose, industries and tags)', 'Core needs for a ' + cls.n.toLowerCase() + ' plus ' + keys.filter(function (k) { return /industry|tag|founding|port/.test(why[k] || ''); }).map(function (k) { return D.facName(k, etl) + ' (' + why[k] + ')'; }).join('; ') + '.');
    var nm = function (pred) { return facs.filter(pred).map(function (f) { return f.name; }); };
    put(M, 'medicalFacilities', nm(function (f) { return f.cat === 'Medical'; }), 'Derived value', null, 'derived');
    put(M, 'communications', nm(function (f) { return f.cat === 'Communications'; }), 'Derived value', null, 'derived');
    put(M, 'defences', nm(function (f) { return f.cat === 'Security and defence'; }), 'Derived value', null, 'derived');
    put(M, 'foodInfrastructure', nm(function (f) { return f.cat === 'Food production and storage'; }), 'Derived value', null, 'derived');
    var tlI = WM.clamp(Math.floor(etl), 0, 5);
    var power = sealed && etl >= 4 ? ['Fusion plant', 'Backup cells'] : (D.POWER[tlI] || []).slice(0, tier >= 3 ? 2 : 1);
    if (site.type === 'River' && etl >= 1 && etl < 4) power = ['Hydro and water mills'];
    put(M, 'powerSource', power, 'Application rule (power by technology)', 'TL' + etl + (sealed ? ', sealed habitat' : '') + '.');
    put(M, 'waterInfrastructure', sealed ? ['Closed-loop reclamation'].concat(site.water || []) : etl >= 4 ? D.WATER.high.slice(0, 1).concat(D.WATER.mid.slice(0, 1)) : etl >= 2 ? D.WATER.mid.slice(0, 2) : D.WATER.low.slice(0, 2), 'Application rule', null);
    var tr = (D.TRANSPORT[tlI] || []).slice(0, tier + 1);
    if (sealed) tr = ['Pressurised corridors'].concat(tr.slice(0, 2)); if (cls.form === 'tower') tr = ['Elevators and lifts'].concat(tr); if (cls.form === 'platform') tr = ['Bridges', 'Boats and ferries'].concat(tr.slice(0, 2));
    if (portKey && etl >= 4) tr.push(cls.form === 'ring' ? 'Docking and cargo transfer routes' : 'Spaceport access corridors'); if (kind === 'rural' && etl <= 2) tr = ['Footpaths', 'Dirt roads'];
    put(M, 'transport', tr.filter(function (x, i, a) { return a.indexOf(x) === i; }), 'Application rule (transport by technology, density and form)', 'TL' + etl + ', ' + cls.n.toLowerCase() + (sealed ? ', sealed' : '') + '. A low-tech village gets paths, not a grid.');
    put(M, 'utilities', ['Water', 'Waste', 'Power', 'Communications', sealed ? 'Atmosphere' : null, tier >= 3 ? 'Emergency response' : null, /Agric/.test(fr.n) && C.breathable ? 'Irrigation' : null].filter(Boolean), 'Derived value', null, 'derived');
    put(M, 'portType', portType || 'None', 'Application rule (local port is separate from the world’s starport)', portType ? 'From the founding reason, class, site and TL' + etl + '.' : 'No port: the settlement relies on overland links.');
    if (portKey) {
      var through = Math.max(1, Math.round(Math.pow(pop, 0.55) / 6 * (/Port|Trade/.test(fr.n) ? 2.5 : 1) * (etl >= 4 ? 1 : 0.4)));
      portCap = D.CAPACITY[WM.clamp(Math.round(Math.log10(through + 1) * 1.6), 0, 4)];
      put(M, 'portCapacity', portCap + ' (about ' + through + ' arrivals a month, application estimate)', 'Application estimate (throughput from population, purpose and TL)', 'Arrivals ≈ population^0.55 / 6, doubled and a half for ports and trade centres. This is an application model, not a book value.');
      if (/Starport|Landing field|Docking/.test(portType)) put(M, 'starport', portType, 'Derived value', 'The settlement’s own facility; the world’s starport is a separate value on the Planet note.', 'derived');
      M.ent.port = { key: portKey, type: portType, through: through };
    } else M.ent.port = null;
    // critical systems and their failure consequences
    M.ent.critical = facs.filter(function (f) { return f.crit && /water|power|air|food|comms|fuel/.test(f.crit); }).map(function (f) { return { system: f.crit, facility: f.id, name: f.name, condition: f.condition, failure: f.vulnerability }; });
  };

  /* ---------- stage: people and NPCs ---------- */
  STAGE.people = function (M, C, R) {
    var L = ST.lang(M, R), cls = ST.cls(M), kind = kindOf(cls), pop = ST.get(M, 'population') || 0, T = themesFrom(M, C), mods = ST.modules(M), fr = M.foundingRec;
    var base = (mods.corporate && kind === 'city' ? D.SOCIAL.corporate : D.SOCIAL[kind] || D.SOCIAL.town).slice();
    if (/Refuge/.test(fr.n) || C.tags.indexOf('Refugees') >= 0) base.push('Refugees');
    if (C.popClass === 'alien' || C.tags.indexOf('Primitive Aliens') >= 0 || C.tags.indexOf('Colonized Population') >= 0 || /Indigenous/.test(ST.get(M, 'originType'))) base.unshift('Local or indigenous inhabitants');
    if (T.religion && base.indexOf('Religious communities') < 0) base.push('Religious communities');
    var ws = base.map(function (g, i) { return Math.pow(0.72, i) * (0.6 + R()); }), tot = ws.reduce(function (a, b) { return a + b; }, 0);
    var stand = function (g) { return /Elite|Executive|Old families|Local elite|Officials|Professionals/.test(g) ? 'elite' : /Poor|Unregistered|Refugee|Servants|Labourers|Migrants|Contract/.test(g) ? 'marginal' : 'middling'; };
    M.ent.groups = base.map(function (g, i) { var sh = ws[i] / tot; return { name: g, share: Math.round(sh * 100), pop: roundPop(pop * sh), standing: stand(g) }; });
    put(M, 'socialGroups', M.ent.groups.map(function (g) { return g.name; }), 'Application rule (broad groups, overlapping)', 'Groups usual for a ' + kind + ' settlement' + (base.indexOf('Refugees') >= 0 ? ', with refugees from the founding or world tags' : '') + '.');
    put(M, 'species', C.popClass === 'alien' ? ['Human', 'Native species'] : C.tags.indexOf('Altered Humanity') >= 0 ? ['Human', 'Altered humans'] : ['Human'], 'Derived value', null, 'derived');
    put(M, 'languages', [ST.get(M, 'profile') === 'WWN' ? 'The common tongue' : 'Trade Standard', cap(L.word(2, 3)) + ' dialect'], 'Procedural generation');
    put(M, 'foundingPopulation', roundPop(ST.get(M, 'profile') === 'Distant Lights' ? Math.max(4, pop * (0.4 + 0.5 * R())) : Math.max(5, Math.min(pop, 20 + R() * 400))), 'Application rule');
    put(M, 'transientPopulation', roundPop(pop * (M.ent.port ? 0.04 + 0.08 * R() : /Trade|Pilgrim|Tourism/.test(fr.n) ? 0.1 : 0.01)), 'Application estimate');
    var mood = D.moodOf(ST.get(M, 'mood'));
    put(M, 'culture', 'A ' + (mood ? mood.n.toLowerCase() : 'workaday') + ' ' + (kind === 'rural' ? 'farming community' : kind === 'camp' ? 'work crew' : kind === 'outpost' ? 'outpost crew' : 'community') + ' with a strong ' + (M.ent.econ && M.ent.econ.flows ? (ST.get(M, 'livelihoods') || ['local'])[0].toLowerCase().replace(/s$/, '') : 'local') + ' identity' + (T.religion ? ' and a devout streak' : '') + (T.outsiders ? ', wary of outsiders' : ''), 'Derived value', null, 'derived');
    // NPCs: the leader and power broker from the power stage, then the people the PCs are likely to meet
    var npcs = (M.ent.npcs || []).filter(function (n) { return n.role === 'Formal leader' || n.role === 'Power broker'; });
    var facs = M.ent.facilities || [], factions = M.ent.factions || [], patron = (ST.get(M, 'patron') || [])[0];
    var roles = [];
    roles.push('Security chief'); if (patron) roles.push('Patron agent'); if (/extraction|industry|research/.test((D.industryOf((ST.get(M, 'industries') || [])[0]) || {}).theme || '') || kind === 'outpost') roles.push('Technical specialist');
    if (kind !== 'camp') roles.push('Merchant'); if (T.religion || facs.some(function (f) { return f.key === 'temple'; })) roles.push('Clergy'); if (factions.some(function (f) { return f.theme === 'crime'; })) roles.push('Crime boss');
    roles.push('Medic'); roles.push('Dissident'); if (mods.logistics) roles.push('Logistics chief'); roles.push('Community leader'); if (T.outsiders || C.neighbours.length) roles.push('Envoy'); roles.push('Outsider');
    var nMax = [4, 5, 6, 8, 10][cls.tier];
    var facFor = { 'Security chief': /barracks|watch|walls/, 'Technical specialist': /power|lifesupport|mine|refinery|factory|lab|workshop/, Merchant: /market|warehouse|inn/, Clergy: /temple/, 'Crime boss': /blackmarket|inn|warehouse/, Medic: /clinic|hospital/, 'Logistics chief': /warehouse|port|pad|docks|depot/, 'Patron agent': /corphq|admin|office/, 'Formal leader': /admin/, 'Power broker': /inn|office|market|admin/, Envoy: /admin|inn/, Dissident: /housing|workshop|market/, 'Community leader': /housing|temple|market/, Outsider: /inn|port|pad|docks/ };
    roles.forEach(function (r) { if (npcs.length < nMax) npcs.push({ id: '', name: ST.person(L), role: r }); });
    var actualName = linkName(ST.get(M, 'actualPower'));
    npcs.forEach(function (n, i) {
      n.id = 'n' + (i + 1);
      var loc = facs.filter(function (f) { return (facFor[n.role] || /housing/).test(f.key || ''); })[0] || facs[0];
      n.location = loc ? loc.id : null;
      var fac = n.role === 'Crime boss' ? factions.filter(function (f) { return f.theme === 'crime'; })[0] : n.role === 'Clergy' ? factions.filter(function (f) { return f.theme === 'religion'; })[0] : n.role === 'Patron agent' ? null : n.role === 'Dissident' ? factions.filter(function (f) { return f.relation === 'rival' || f.theme === 'labour'; })[0] : R() < 0.3 ? R.pick(factions) : null;
      n.faction = fac ? fac.id : null; if (fac && !fac.leader && /boss|Clergy|Dissident/.test(n.role)) fac.leader = n.id;
      n.public = n.title ? n.title + ' of ' + ST.get(M, 'name') : n.role === 'Patron agent' ? 'Representative of ' + linkName(patron) : cap(n.role.toLowerCase()) + (loc ? ' at the ' + loc.name.toLowerCase() : '');
      if (n.role === 'Crime boss') n.public = R.pick(['Owner of the ', 'Respected regular at the ']) + (loc ? loc.name.toLowerCase() : 'market');
      if (n.hidden) n.public = R.pick(['A quiet clerk in the administration', 'A retired trader', 'The leader’s secretary']);
      var infl = { 'Formal leader': actualName.indexOf(n.name) >= 0 ? 5 : 3, 'Power broker': 5, 'Security chief': 3, 'Patron agent': 4, 'Crime boss': 4, Merchant: 2, Clergy: 2, 'Community leader': 2 }[n.role] || 1;
      n.influence = infl; n.motive = R.pick(D.MOTIVES); n.concern = R.pick(D.CONCERNS); n.attitude = n.role === 'Dissident' ? R.pick(['curious', 'welcoming', 'suspicious']) : n.role === 'Crime boss' ? R.pick(['mercenary', 'polite but guarded']) : R.pick(D.ATTITUDES);
      n.resources = fill(R.pick(D.RESOURCES), { facility: loc ? loc.name.toLowerCase() : 'the stores', group: (R.pick(M.ent.groups) || {}).name || 'the workers' });
    });
    // relationships: a few alliances and rivalries, always to real NPCs and factions
    npcs.forEach(function (n, i) {
      n.rel = [];
      var other = npcs[(i + 1 + R.int(0, npcs.length - 2)) % npcs.length]; if (other && other !== n) n.rel.push({ to: other.id, kind: R.pick(['ally', 'rival', 'owes a favour to', 'distrusts', 'related to']) });
      if (n.faction) n.rel.push({ to: n.faction, kind: 'member of' });
      if (n.role === 'Power broker' || n.role === 'Dissident') { var ld = npcs.filter(function (x) { return x.role === 'Formal leader'; })[0]; if (ld && ld !== n) n.rel.push({ to: ld.id, kind: n.role === 'Dissident' ? 'opposes' : 'manipulates' }); }
    });
    M.ent.npcs = npcs;
    put(M, 'notableNPCs', npcs.map(function (n) { return n.fromVault ? '[[' + n.name + ']]' : n.name; }), 'Procedural generation (significant locals only)', 'The people PCs are likely to meet: leader, ' + (npcs.length > 1 ? npcs.slice(1).map(function (n) { return n.role.toLowerCase(); }).join(', ') : '') + '.');
  };

  /* ---------- stage: pressing problems ---------- */
  ST.tokens = function (M, C, R) {
    var npcs = M.ent.npcs || [], facs = M.ent.facilities || [], factions = M.ent.factions || [], districts = M.ent.districts || [], econ = M.ent.econ || { imports: [], exports: [] };
    var crit = (M.ent.critical || [])[0], marginal = (M.ent.groups || []).filter(function (g) { return g.standing === 'marginal'; })[0] || (M.ent.groups || [])[1] || { name: 'the poorer residents' };
    var nb = C.neighbours[0] ? C.neighbours[0].name : (M.ent.hinterland && M.ent.hinterland[0] ? M.ent.hinterland[0].name : 'a neighbouring settlement');
    var crime = factions.filter(function (f) { return f.theme === 'crime'; })[0] || factions[factions.length - 1];
    var bigFac = facs.filter(function (f) { return /mine|factory|refinery|port|pad|lab|power|corphq|shipyard|warehouse/.test(f.key || ''); })[0] || facs[0];
    var hz = (M.ent.site && M.ent.site.hazards || [])[0];
    return { industry: ((ST.get(M, 'industries') || [])[0] || 'local trade').toLowerCase(), import: econ.imports[0] ? (econ.imports[0].goods[0] || econ.imports[0].type).toLowerCase() : 'spare parts', export: econ.exports[0] ? (econ.exports[0].goods[0] || econ.exports[0].type).toLowerCase() : 'local goods',
      facility: bigFac ? bigFac.name.toLowerCase() : 'main works', faction: crime ? crime.name : 'a local gang', patron: linkName((ST.get(M, 'patron') || [])[0]) || 'the settlement’s creditors', district: districts.length ? R.pick(districts).name : 'the outskirts',
      resource: (M.ent.feature && M.ent.feature.resource) || 'water', group: marginal.name.toLowerCase(), neighbour: nb, hazard: hz ? hz.n.toLowerCase() : 'the weather', critical: crit ? crit.system : 'power',
      actual: linkName(ST.get(M, 'actualPower')), npc: npcs[1] ? npcs[1].name : (npcs[0] || {}).name, npc2: npcs[2] ? npcs[2].name : '', event: (M.ent.events || []).length ? M.ent.events[M.ent.events.length - 1].n.toLowerCase() : 'the last crisis',
      _ids: { facility: bigFac && bigFac.id, faction: crime && crime.id, critical: crit && crit.facility } };
  };
  STAGE.problems = function (M, C, R) {
    var cls = ST.cls(M), T = themesFrom(M, C), mods = ST.modules(M), tok = ST.tokens(M, C, R), npcs = M.ent.npcs || [];
    var tagProb = {}; C.tagFx.forEach(function (t) { if (t.fx.prob) tagProb[t.fx.prob] = (tagProb[t.fx.prob] || 0) + 1; });
    var n = [1, 1, 2, 2, 3][cls.tier], usedCat = {}, out = [];
    if (tok.actual && tok.actual.indexOf(M.ent.power && M.ent.power.formal ? M.ent.power.formal.split(' ').pop() : '~') >= 0) T._sameRuler = 1;
    for (var i = 0; i < n; i++) {
      var p = pickW(R, D.PROBLEMS, function (x) {
        if (usedCat[x.cat]) return 0; var w = 1;
        (D.PROBLEM_THEME[x.cat] || []).forEach(function (th) { w += (T[th] || 0) * 1.2; });
        if (tagProb[x.cat]) w *= 3; if (x.cat === 'Logistical' && mods.logistics && (M.ent.econ || {}).imports && M.ent.econ.imports.length) w *= 3;
        if (/formal ruler and/.test(x.t) && M.ent.power && M.ent.power.kind === 'formal') return 0; if (/\{patron\}/.test(x.t) && !(ST.get(M, 'patron') || []).length) return 0;
        if (x.cat === 'Criminal' && !(M.ent.factions || []).some(function (f) { return f.theme === 'crime'; })) w *= 0.3;
        if (/Declin/.test(ST.get(M, 'status')) && x.cat === 'Economic') w *= 2;
        return w;
      });
      if (!p) break; usedCat[p.cat] = 1;
      var links = [];
      if (/\{facility\}/.test(p.t + p.cons) && tok._ids.facility) links.push({ kind: 'facility', id: tok._ids.facility }); if (/\{critical\}/.test(p.t) && tok._ids.critical) links.push({ kind: 'facility', id: tok._ids.critical });
      if (/\{faction\}/.test(p.t) && tok._ids.faction) links.push({ kind: 'faction', id: tok._ids.faction });
      var stake = p.stake.map(function (role) { var who = npcs.filter(function (x) { return x.role === role || (role === 'Workers' && x.role === 'Dissident') || (role === 'Residents' && x.role === 'Community leader'); })[0]; if (who) links.push({ kind: 'npc', id: who.id }); return who ? who.name + ' (' + role.toLowerCase() + ')' : role; });
      out.push({ id: 'p' + (out.length + 1), cat: p.cat, text: fill(p.t, tok), cause: p.cause, stakeholders: stake, consequence: fill(p.cons, tok), resolutions: p.res.map(function (r) { return fill(r, tok); }), links: links, tagDriven: !!tagProb[p.cat] });
    }
    M.ent.problems = out;
    put(M, 'pressingProblems', out.map(function (p) { return p.text; }), 'Application rule (problem categories weighted by themes and world tags)', 'Categories weighted by themes ' + Object.keys(T).filter(function (k) { return T[k] && k[0] !== '_'; }).join(', ') + (Object.keys(tagProb).length ? ' and world tags favouring ' + Object.keys(tagProb).join(', ') : '') + '. Each problem names real people, factions and facilities.');
  };

  /* ---------- stage: campaign material ---------- */
  STAGE.campaign = function (M, C, R) {
    var tok = ST.tokens(M, C, R), npcs = M.ent.npcs || [], factions = M.ent.factions || [], facs = M.ent.facilities || [], districts = M.ent.districts || [], probs = M.ent.problems || [];
    var friendly = npcs.filter(function (n) { return /welcoming|curious|polite/.test(n.attitude); }), hostile = npcs.filter(function (n) { return /hostile|suspicious|mercenary/.test(n.attitude) || n.role === 'Crime boss'; });
    var link = function (kind, x) { return { kind: kind, id: x.id }; }, adv = M.ent.adv = {};
    adv.friends = friendly.slice(0, 3).map(function (n) { return { text: n.name + ', ' + n.public.charAt(0).toLowerCase() + n.public.slice(1) + ', will help if it serves ' + n.motive, links: [link('npc', n)] }; });
    if (!adv.friends.length && npcs[0]) adv.friends.push({ text: npcs[npcs.length - 1].name + ' needs outside help with ' + npcs[npcs.length - 1].concern, links: [link('npc', npcs[npcs.length - 1])] });
    adv.enemies = hostile.slice(0, 2).map(function (n) { return { text: n.name + ' (' + n.role.toLowerCase() + ') sees outsiders as a threat to ' + n.motive, links: [link('npc', n)] }; })
      .concat(factions.filter(function (f) { return f.relation === 'hidden' || f.relation === 'rival'; }).slice(0, 2).map(function (f) { return { text: f.name + ' (' + f.kind.toLowerCase() + ') wants to ' + f.goal + ' and will remove anyone in the way', links: [link('faction', f)] }; }));
    adv.complications = probs.map(function (p) { return { text: cap(p.consequence) + ' unless ' + p.resolutions[0], links: p.links }; })
      .concat((ST.get(M, 'communityTags') || []).concat(ST.get(M, 'courtTags') || []).slice(0, 2).map(function (t) { var tg = WM.WWN.find(t) || D.URBAN_TAGS.filter(function (u) { return u.n === t; })[0]; return { text: t + ': ' + (tg ? tg.g.toLowerCase() : 'it shapes every deal'), links: [] }; }));
    adv.things = pickN(R, D.THINGS, 3).map(function (t) { var f = R.pick(facs); return { text: cap(fill(t, Object.assign({}, tok, { facility: f ? f.name.toLowerCase() : tok.facility }))), links: f ? [link('facility', f)] : [] }; });
    // places: the facilities and districts worth a visit
    var placeFacs = facs.filter(function (f) { return /mine|refinery|factory|port|pad|docks|lab|temple|market|blackmarket|inn|corphq|ruinsite|lifesupport|power|barracks|shipyard/.test(f.key || '') || f.defined; }).slice(0, [3, 4, 5, 6, 7][ST.cls(M).tier]);
    adv.places = placeFacs.map(function (f) {
      var d = districts.filter(function (x) { return x.id === f.district; })[0], npcHere = npcs.filter(function (n) { return n.location === f.id; }), fc = factions.filter(function (x) { return x.id === f.ownerFaction; })[0];
      var prob = probs.filter(function (p) { return p.links.some(function (l) { return l.kind === 'facility' && l.id === f.id; }); })[0];
      return { id: f.id, name: f.local ? cap(f.local.replace(/^the /, '')) : f.name, type: f.cat, district: d ? d.name : '', purpose: f.fn, controller: f.owner || 'Unknown', access: f.access + (f.access === 'Restricted' ? ' (passes or escorts)' : ''), feature: R.pick(['its ' + f.condition.toLowerCase() + ' state is obvious at a glance', 'a memorial to the founders by the door', 'graffiti nobody removes', 'a constant queue outside', 'a strange smell no one explains', 'guards who look bored until they do not']),
        current: prob ? prob.text : R.pick(['a job going for anyone willing', 'an argument over who owns it', 'a delivery that never arrived', 'a regular who has gone missing']), npcs: npcHere.map(function (n) { return n.id; }), factions: fc ? [fc.id] : [], links: [link('facility', f)].concat(npcHere.map(function (n) { return link('npc', n); })) };
    });
    adv.opportunities = pickN(R, D.OPPORTUNITIES, 3).map(function (t) { return { text: cap(fill(t, tok)), links: [] }; });
    adv.rumours = pickN(R, D.RUMOURS, 4).map(function (t) { var src = R.pick(npcs); return { text: cap(fill(t, tok)), true: R() < 0.5, source: src ? src.id : null, links: src ? [link('npc', src)] : [] }; });
    adv.secrets = pickN(R, D.SECRETS, 2).map(function (t) { return { text: cap(fill(t, tok)), links: [] }; });
    var st = ST.get(M, 'status'), p0 = probs[0];
    adv.future = (st === 'Declining' ? 'If nothing changes, the settlement keeps shrinking' : st === 'Growing' ? 'If nothing changes, growth outpaces housing and supply' : 'If nothing changes, the balance holds for now') + (p0 ? ', and ' + p0.consequence + '.' : '.');
    var txt = function (a) { return a.map(function (x) { return x.text; }); };
    put(M, 'friends', txt(adv.friends), 'Procedural generation'); put(M, 'enemies', txt(adv.enemies), 'Procedural generation'); put(M, 'complications', txt(adv.complications), 'Procedural generation');
    put(M, 'things', txt(adv.things), 'Procedural generation'); put(M, 'places', adv.places.map(function (p) { return p.name; }), 'Procedural generation (linked to facilities)'); put(M, 'opportunities', txt(adv.opportunities), 'Procedural generation');
    put(M, 'rumours', adv.rumours.map(function (r) { return r.text + (r.true ? '' : ' (false)'); }), 'Procedural generation'); put(M, 'secrets', txt(adv.secrets), 'Procedural generation');
    put(M, 'futureOutlook', adv.future, 'Derived value', 'From the status and the first pressing problem.', 'derived');
  };

  /* ---------- running the stages ---------- */
  // generate everything (or a scope of stages and those after them); respects user values, note values and locks
  ST.generate = function (M, C, opts) {
    opts = opts || {}; M.ctx = C; ST.inherit(M, C);
    var stages = opts.only || ST.STAGES;
    ST.STAGES.forEach(function (stage) {
      if (stages.indexOf(stage) < 0) return;
      if (M.stageLocks[stage] && M._everDone && M._everDone[stage]) return;
      M._everDone = M._everDone || {}; M._everDone[stage] = true;
      // clear this stage's previous unlocked generated values before running it again
      Object.keys(M.gen).forEach(function (k) { if (M.prov[k] && M.prov[k].stage === stage && !M.locks[k]) { delete M.gen[k]; delete M.why[k]; } });
      M._stage = stage;
      var fn = STAGE[stage] || (ST.SPACE && ST.SPACE[stage]);
      try { if (fn) fn(M, C, ST.rng(M, stage)); }
      catch (e) { M.issues = M.issues.filter(function (x) { return x.stage !== stage; }); M.issues.push({ level: 'error', text: 'The ' + ST.STAGE_LABEL[stage] + ' stage failed: ' + e.message, stage: stage }); if (opts.throws) throw e; }
      M._done = M._done || {}; M._done[stage] = true;
    });
    M._stage = null;
    ST.check(M, C);
    return M;
  };
  // regenerate one section with a new variation, then the sections that depend on it
  ST.regenerate = function (M, C, stage, opts) {
    M.rerolls[stage] = (M.rerolls[stage] || 0) + 1;
    var i = ST.STAGES.indexOf(stage), cascade = !opts || opts.cascade !== false;
    var only = cascade ? ST.STAGES.slice(i) : [stage];
    // a cascade re-runs dependants with their own (unchanged) streams, so they adapt to the new inputs
    ST.generate(M, C, { only: only });
  };
  // the map's grids are left out of snapshots: the map is rebuilt from the model, which fixes it completely
  ST.snapshot = function (M) { return JSON.stringify({ user: M.user, gen: M.gen, locks: M.locks, stageLocks: M.stageLocks, rerolls: M.rerolls, prov: M.prov, why: M.why, ent: M.ent, seed: M.seed, themes: M.themes, flags: M.flags, foundingRec: M.foundingRec ? M.foundingRec.n : null }, function (k, v) { return k === 'map' && v && v.W ? undefined : v; }); };
  ST.restore = function (M, snap, C) { var o = JSON.parse(snap); ['user', 'gen', 'locks', 'stageLocks', 'rerolls', 'prov', 'why', 'ent', 'seed', 'themes', 'flags'].forEach(function (k) { M[k] = o[k]; }); M.foundingRec = D.foundingOf(o.foundingRec) || M.foundingRec; M.ent.map = null; if (C && ST.SPACE.rebuildMap) ST.SPACE.rebuildMap(M, C); };
})();
