/* Import / export for Obsidian "Bases" sector tables (CSV export of world notes).
   Each row is one world note; worlds are grouped into systems by their worldSystem link.
   Unknown columns are preserved on world.ext.raw and written back on note export. */
'use strict';
WM.Import = {};

/* RFC-4180-ish CSV parser (quoted fields, embedded commas/newlines, "" escapes) */
WM.Import.parseCSV = function (text) {
  var rows = [], row = [], f = '', q = false, i = 0, c;
  text = text.replace(/^﻿/, '');
  for (; i < text.length; i++) {
    c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f.length || row.length) { row.push(f); rows.push(row); }
  rows = rows.filter(function (r) { return r.some(function (x) { return x.trim() !== ''; }); });
  if (!rows.length) return [];
  var head = rows.shift().map(function (h) { return h.trim(); });
  return rows.map(function (r) { var o = {}; head.forEach(function (h, k) { o[h] = (r[k] || '').trim(); }); return o; });
};

// "[[Factions/Regional Hegemons/The Nebula Compact.md|The Nebula Compact]], [[Aquila (S)]]" -> [{path,name}]
WM.Import.links = function (s) {
  var out = [], re = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, m;
  while ((m = re.exec(s || ''))) {
    var path = m[1].trim(), name = (m[2] || path.split('/').pop().replace(/\.md$/, '')).trim();
    out.push({ path: path, name: name });
  }
  return out;
};
WM.Import.num = function (s) {
  if (s === undefined || s === null) return NaN;
  s = String(s).replace(/,/g, '').trim();
  var m = /^([\d.]+)\s*([KkMmBb])?$/.exec(s); if (!m) return NaN;
  return parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1);
};
// a sector hex as four digits ("0602"), or '' if it is not one. Spreadsheets drop leading zeros, so 1-3 digits are padded.
WM.Import.hex = function (v) { var h = String(v === undefined || v === null ? '' : v).trim(); if (/^\d{1,4}$/.test(h)) h = ('0000' + h).slice(-4); return /^\d{4}$/.test(h) ? h : ''; };
WM.Import.list = function (s) { return (s || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); };
WM.Import.bool = function (s) { return /^true$/i.test(s || ''); };

WM.Import.SIZE_RADIUS = { Tiny: 1200, Small: 2600, Medium: 5000, Large: 7400, Huge: 10000 };
WM.Import.WATER_LAND = { None: 1, Minimal: 0.82, Moderate: 0.5, Plentiful: 0.3, Maximal: 0.04 };
WM.Import.RES_MUL = { Negligible: 0.3, Poor: 0.6, Average: 1, Rich: 1.6, 'Ultra-Rich': 2.5 };
WM.Import.CLIMATE = { Supercold: 'frozen', Cold: 'cold', Temperate: 'temperate', Hot: 'warm', Superhot: 'burning' };
WM.Import.BIO = { None: 'none', Remnant: 'remnant', Microbial: 'microbial', 'Human-Miscible': 'miscible', Immiscible: 'immiscible', Hostile: 'immiscible', Hybrid: 'hybrid', Engineered: 'engineered' };

WM.Import.popClass = function (n) {
  if (!(n > 0)) return 'failed';
  if (n < 10000) return 'outpost';
  if (n < 1e6) return 'small';
  if (n < 1e8) return 'millions';
  if (n < 1e9) return 'hundreds';
  return 'billions';
};
WM.Import.atmKey = function (r) {
  var a = (r.worldAtmo || '').toLowerCase(), cor = WM.Import.bool(r.worldAtmoCorrosive) || a === 'corrosive', inv = WM.Import.bool(r.worldAtmoInvasive) || a === 'invasive';
  if (cor && inv) return 'corrinv';
  if (cor) return 'corrosive';
  if (inv) return 'invasive';
  if (a === 'inert') return 'inert';
  if (a === 'thick') return 'thick';
  if (a === 'airless' || a === 'vacuum') return 'thin';
  // "Thin" in these tables still supports open-air life (e.g. TL2 nomads), so treat it as thin breathable air
  return 'breathable';
};
WM.Import.tl = function (s) { var m = /TL\s*(\d)(\+)?/i.exec(s || ''); return m ? (+m[1] + (m[2] ? 0.5 : 0)) : 4; };

// one CSV row -> SWN world with an `ext` record of the extra Obsidian fields
WM.Import.worldFromRow = function (r) {
  var I = WM.Import, name = (r['file name'] || 'World').replace(/\s+Planet$/i, '');
  var popN = I.num(r.worldPop);
  var tags = I.list(r.worldTags).map(function (t) { var tg = WM.SWN.tagByName(t); return tg ? tg.n : t; });
  var factions = I.links(r['file backlinks']);
  var sys = I.links(r.worldSystem)[0];
  var waterPct = parseFloat((r['worldWater%'] || '').replace('%', ''));
  var ext = {
    source: 'obsidian', file: r['file name'], hex: r.sectorHex, subSector: r.subSector, system: sys ? sys.name.replace(/\s*\(S\)\s*$/, '') : name,
    pop: popN, regions: parseInt(r.worldRegionCount, 10) || 0, water: r.worldWater || '', waterPct: isFinite(waterPct) ? waterPct : null,
    types: I.list(r.worldType), climate: r.worldClimate, size: r.worldSize, diameter: I.num(r.worldDiameter), gravity: r.worldGravity,
    atmoDens: r.worldAtmoDens, atmoComp: r.worldAtmoComp, atmo: r.worldAtmo, toxic: I.bool(r.worldAtmoToxic), invasive: I.bool(r.worldAtmoInvasive), corrosive: I.bool(r.worldAtmoCorrosive),
    bio: r.worldBio, moons: parseInt(r.worldMoonCount, 10) || 0, isMoon: I.bool(r.isMoon), sociPol: r.sociPolSystem, posture: r.worldPosture,
    tradeClass: r.tradeClass, tradeTags: I.list(r.tradeTags), living: r.worldLivingStandards, resources: r.worldResources, tradeFric: r.worldTradeFric,
    maxCargo: r['maxCargo/m'], bp: r.worldBP, planetfall: I.num(r.worldPlanetfall), popLabel: r['worldPop(D)'], factions: factions, raw: r
  };
  var w = {
    name: name, seed: WM.hashSeed(name + (r.sectorHex || ''))[0].toString(36),
    atmosphere: I.atmKey(r), temperature: I.CLIMATE[r.worldClimate] || 'temperate', biosphere: I.BIO[r.worldBio] || 'miscible',
    population: I.popClass(popN), tech: I.tl(r.TL), tags: tags, tidalLock: false, ext: ext
  };
  ext.atmKey = w.atmosphere;
  return w;
};

// spike lanes as in generated sectors: each system links to its two nearest neighbours within 3 hexes.
// Each lane is [systemA, systemB, hexes]; the Perilous passage events are rolled from it.
WM.Import.spikeLanes = function (systems) {
  var lanes = [];
  systems.forEach(function (a, ia) {
    systems.map(function (b, ib) { return { ib: ib, d: WM.SWN.hexDist(a, b) }; }).filter(function (o) { return o.ib !== ia && o.d <= 3; }).sort(function (x, y) { return x.d - y.d; }).slice(0, 2)
      .forEach(function (o) { if (!lanes.some(function (l) { return (l[0] === ia && l[1] === o.ib) || (l[0] === o.ib && l[1] === ia); })) lanes.push([ia, o.ib, o.d]); });
  });
  return lanes;
};

// check and repair a sector read from JSON before anything renders it. SWN fields must name a row of the
// SWN tables (WM.SWN.find would otherwise fall back to the first row and quietly change the world); missing
// lanes are rebuilt the way generated sectors build them, so Perilous passage still works.
WM.Import.normalizeSector = function (sec) {
  if (!sec || typeof sec !== 'object' || !Array.isArray(sec.systems)) throw new Error('not a sector file (no "systems" list)');
  var T = WM.SWN, errs = [];
  var keyIn = function (table, v) { return table.some(function (r) { return r.key === v; }); };
  sec.name = String(sec.name || 'Imported Sector'); sec.seed = sec.seed !== undefined ? sec.seed : sec.name;
  sec.cols = +sec.cols || 8; sec.rows = +sec.rows || 10;
  sec.systems.forEach(function (s, si) {
    if (!s || typeof s !== 'object') { errs.push('system ' + (si + 1) + ' is not an object'); return; }
    var hex = String(s.hex !== undefined ? s.hex : ('0' + s.col).slice(-2) + ('0' + s.row).slice(-2));
    if (!/^\d{4}$/.test(hex)) { errs.push('system ' + (si + 1) + ' has no valid hex (expected four digits like 0304)'); return; }
    s.hex = hex; s.col = parseInt(hex.slice(0, 2), 10); s.row = parseInt(hex.slice(2, 4), 10);
    s.name = String(s.name || 'System ' + hex); s.star = String(s.star || ''); s.other = Array.isArray(s.other) ? s.other.map(String) : [];
    s.worlds = Array.isArray(s.worlds) ? s.worlds : [];
    s.worlds.forEach(function (w, wi) {
      var who = (w && w.name ? w.name : 'world ' + (wi + 1)) + ' (' + hex + ')';
      if (!w || typeof w !== 'object') { errs.push(who + ' is not an object'); return; }
      w.name = String(w.name || s.name);
      if (typeof w.tech === 'string') w.tech = /TL/i.test(w.tech) ? WM.Import.tl(w.tech) : parseFloat(w.tech);
      [['atmosphere', T.ATMOSPHERE], ['temperature', T.TEMPERATURE], ['biosphere', T.BIOSPHERE], ['population', T.POPULATION], ['tech', T.TECH]].forEach(function (f) {
        if (!keyIn(f[1], w[f[0]])) errs.push(who + ': ' + f[0] + ' "' + w[f[0]] + '" is not on the SWN table (expected ' + f[1].map(function (r) { return r.key; }).join(', ') + ')');
      });
      w.tags = Array.isArray(w.tags) ? w.tags.map(String) : [];
      if (w.seed === undefined) w.seed = WM.hashSeed(w.name + hex)[0].toString(36);
      if (w.star === undefined) { w.star = s.star; w.lum = s.lum; }
    });
  });
  if (errs.length) throw new Error(errs.slice(0, 5).join('; ') + (errs.length > 5 ? '; and ' + (errs.length - 5) + ' more' : ''));
  var n = sec.systems.length;
  sec.lanes = Array.isArray(sec.lanes) ? sec.lanes.filter(function (l) { return Array.isArray(l) && l[0] >= 0 && l[0] < n && l[1] >= 0 && l[1] < n && l[0] !== l[1] && +l[2] > 0; }) : WM.Import.spikeLanes(sec.systems);
  sec.factions = Array.isArray(sec.factions) ? sec.factions : [];
  return sec;
};

WM.Import.sectorFromCSV = function (text, sectorName) { return WM.Import.sectorFromRows(WM.Import.parseCSV(text), sectorName); };
// rows: one object per world note, keyed by the Bases column names (a CSV export or the vault reader produce the same shape)
WM.Import.sectorFromRows = function (rows, sectorName) {
  var bySys = {}, order = [];
  rows.forEach(function (r) {
    var hex = WM.Import.hex(r.sectorHex); if (!hex) return; // a world with no usable hex cannot be placed
    var w = WM.Import.worldFromRow(r), key = w.ext.system + '@' + hex;
    w.ext.hex = hex;
    if (r._backlinks) w.ext.factions = r._backlinks; // the vault reader resolves backlinks itself
    if (!bySys[key]) { bySys[key] = []; order.push(key); }
    bySys[key].push(w);
  });
  var sector = { seed: sectorName, name: sectorName, cols: 8, rows: 10, systems: [], imported: true };
  order.forEach(function (key) {
    var ws = bySys[key], hex = ws[0].ext.hex, c = parseInt(hex.slice(0, 2), 10), rr = parseInt(hex.slice(2, 4), 10);
    var srng = WM.RNG('star:' + key), star = srng.weighted(WM.SWN.STARS);
    ws.sort(function (a, b) { return (a.ext.isMoon ? 1 : 0) - (b.ext.isMoon ? 1 : 0); });
    ws.forEach(function (w) { w.star = star.n; w.lum = star.lum; w.tidalLock = !w.ext.isMoon && srng.chance(star.tidalChance * 0.5); });
    sector.systems.push({ col: c, row: rr, hex: hex, name: ws[0].ext.system, star: star.n, starCol: star.col, lum: star.lum, worlds: ws, other: [], subSector: ws[0].ext.subSector });
  });
  sector.lanes = WM.Import.spikeLanes(sector.systems);
  // sector factions from backlinks (Factions/... paths); campaign starts kept as hooks
  var fmap = {};
  sector.systems.forEach(function (s) { s.worlds.forEach(function (w) { w.ext.factions.forEach(function (l) {
    if (!/^Factions\//.test(l.path)) return;
    var f = fmap[l.name] || (fmap[l.name] = { name: l.name, path: l.path, group: l.path.split('/')[1] || '', worlds: [] });
    f.worlds.push(w.name);
  }); }); });
  sector.factions = Object.keys(fmap).map(function (n) {
    var f = fmap[n], hege = /Hegemon/i.test(f.group);
    var F = WM.SWN.genFaction(WM.RNG('faction:' + n), n, { size: hege ? (f.worlds.length >= 5 ? 'great' : 'major') : 'minor', tag: WM.Import.factionTag(f.group, n), homeworld: f.worlds[0] });
    F.worlds = f.worlds; F.group = f.group; F.link = f.path; return F;
  }).sort(function (a, b) { return b.worlds.length - a.worlds.length; });
  sector.hooks = [];
  sector.systems.forEach(function (s) { s.worlds.forEach(function (w) { w.ext.factions.forEach(function (l) { if (/^Campaign Starts\//.test(l.path)) sector.hooks.push({ name: l.name, world: w.name }); }); }); });
  return sector;
};
WM.Import.factionTag = function (group, name) {
  if (/Hegemon/i.test(group)) return 'Imperialists';
  if (/Cult/i.test(group) || /Cult/i.test(name)) return 'Fanatical';
  if (/Syndicate|Criminal/i.test(name)) return 'Machiavellian';
  if (/Rebellion|Rebel/i.test(name)) return 'Warlike';
  if (/Warlord/i.test(name)) return 'Warlike';
  if (/Union|Labour|Labor/i.test(name)) return 'Deep Rooted';
  if (/Psionic|Psychic/i.test(name)) return 'Psychic Academy';
  return 'Secretive';
};

/* Physical parameters implied by the Obsidian record; applied after the SWN rules */
WM.Import.applyExt = function (P) {
  var e = P.ext; if (!e) return;
  // atmosphere density refines pressure (only while the user keeps the imported atmosphere)
  if (P.atmosphere === e.atmKey && P.atmosphere !== 'thin' && P.atmosphere !== 'thick') {
    var dm = /^thin$/i.test(e.atmo || '') ? 0.5 : { Thin: 0.55, Medium: 1, Dense: 1.7 }[e.atmoDens];
    if (dm) { P.pressure *= dm; P.baseTemp += (dm - 1) * 4; }
  }
  if (e.toxic) P.breathable = false;
  P.domes = P.domes || !P.breathable || P.temperature === 'burning' || P.temperature === 'frozen' && e.water === 'None';
  // water
  if (e.water === 'None' || e.waterPct === 0) { P.hasOceans = false; P.landWater = P.atmosphere === 'thin' ? 0 : 0.08; P.needWater = true; }
  else if (P.atmosphere !== 'thin' && P.temperature !== 'burning') P.hasOceans = true;
  // world type
  var T = e.types || [];
  P.volcanic = T.indexOf('Volcanic') >= 0;
  if (P.volcanic) P.plateSpeed = Math.max(P.plateSpeed, 1.4);
  if (T.indexOf('Arid') >= 0) P.precipMul *= 0.45;
  if (T.indexOf('Arboreal') >= 0) P.precipMul *= 1.3;
  if (T.indexOf('Frozen') >= 0) P.baseTemp -= 6;
  P.barren = T.indexOf('Barren') >= 0;
  P.resourceMul = (WM.Import.RES_MUL[e.resources] || 1) * (T.indexOf('Metallic') >= 0 ? 1.5 : 1);
  if (T.indexOf('Metallic') >= 0) P.heavyMining = true;
  if (e.sociPol) P.gov = e.sociPol;
  if (e.pop >= 0) P.popTarget = e.pop;
  P.regionTarget = e.regions || 0;
  if (e.bio === 'Hostile') P.hostileBio = true;
};

// slider defaults implied by the record (run once when a world is loaded)
WM.Import.initialPhysical = function (P, w) {
  var e = w.ext; if (!e) return;
  var rs = WM.Import.SIZE_RADIUS[e.size], rd = e.diameter > 0 ? e.diameter / 2 : 0;
  // trust the diameter unless it disagrees wildly with the size class (likely a typo)
  P.radius = Math.round(rd && (!rs || (rd > rs / 2.5 && rd < rs * 2.5)) ? rd : (rs || P.radius));
  var lf = e.waterPct !== null && e.waterPct !== undefined ? 1 - e.waterPct / 100 : WM.Import.WATER_LAND[e.water];
  if (T(e, 'Oceanic')) lf = Math.min(lf === undefined ? 0.05 : lf, 0.06);
  if (lf !== undefined) { P.landFrac = WM.clamp(lf, 0.02, 1); P.landFracTag = P.landFrac; }
  if (e.isMoon) { P.dayLength = 40 + (WM.RNG('moon' + w.name)() * 300); }
  if (T(e, 'Volcanic')) P.plates = Math.max(P.plates, 16);
  function T(x, t) { return (x.types || []).indexOf(t) >= 0; }
};

/* Obsidian note export: original frontmatter preserved, simulation results added under sim* keys */
WM.Import.obsidianNote = function (W, world, md) {
  var P = W.sim, st = W.stats, e = world && world.ext, fm = [];
  function yv(v) {
    if (v === '' || v === null || v === undefined) return '';
    if (/^\[\[/.test(v)) return '"' + v.replace(/"/g, '\\"') + '"';
    if (/^(true|false|-?(0|[1-9]\d*)(\.\d+)?)$/i.test(v)) return v; // leading-zero values like hex "0602" stay quoted strings
    return '"' + String(v).replace(/"/g, '\\"') + '"';
  }
  var listKeys = { worldTags: 1, tradeTags: 1, worldType: 1, tags: 1 };
  if (e && e.raw) {
    Object.keys(e.raw).forEach(function (k) {
      if (/^file /.test(k) || k === 'file name') return;
      var v = e.raw[k];
      if (listKeys[k] && v) { fm.push(k + ':'); WM.Import.list(v).forEach(function (x) { fm.push('  - ' + yv(k === 'tags' ? x.replace(/^#/, '') : x)); }); }
      else fm.push(k + ': ' + yv(v));
    });
  } else {
    fm.push('Type: "Planet"', 'worldAtmo: ' + yv(WM.SWN.find(WM.SWN.ATMOSPHERE, P.atmosphere).n), 'worldBio: ' + yv(WM.SWN.find(WM.SWN.BIOSPHERE, P.biosphere).n), 'TL: ' + yv(WM.SWN.find(WM.SWN.TECH, P.tech).n), 'worldPop: ' + Math.round(W.totalPop));
    fm.push('worldTags:'); P.tags.forEach(function (t) { fm.push('  - ' + yv(t)); });
  }
  var alive = W.polities.filter(function (p) { return p.alive && p.popNow > 0; });
  fm.push('simSeed: ' + yv(P.seed), 'simRadiusKm: ' + Math.round(P.radius), 'simLandPct: ' + Math.round(st.landFrac * 100), 'simMeanTempC: ' + st.meanTemp.toFixed(1),
    'simLandRainMm: ' + Math.round(st.landPrecip), 'simIcePct: ' + Math.round(st.iceFrac * 100), 'simMaxElevM: ' + Math.round(st.maxH), 'simAxialTilt: ' + W.sim.tilt.toFixed(1),
    'simDayLengthH: ' + Math.round(P.dayLength), 'simPolities: ' + alive.length, 'simCities: ' + W.cities.length, 'simCapital: ' + yv(W.cities[0] ? W.cities[0].name : ''));
  return '---\n' + fm.join('\n') + '\n---\n\n' + md + '\n';
};
