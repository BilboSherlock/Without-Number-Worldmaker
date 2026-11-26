/* The Obsidian vault as the app's data source.

   The vault is the single source of truth for the sector: its System, Planet, Faction, Corporation, Campaign Start,
   Timeline and NPC notes are read live (through serve.py's read-only API, or a folder the browser was given access to) and
   turned into the sector the app shows. Nothing is exported to CSV and nothing is written back to the vault.

   Vault conventions, as the vault's own map scripts read them (__meta__/__Scripts__/--swnLib.js):
   - a System note has `Type: System` and a quoted four-digit `sectorHex`; a black hole has `Type: Black Hole` (or the tag
     Black_Hole) and a hex; `routes:` in a System note lists links or {to, type} (Spike | Trade | Military | Smuggler);
   - a Planet note has `Type: Planet`, a `worldSystem` link to its System note, and the SWN fields (worldAtmo, worldTemp,
     worldBio, worldPop, TL, worldTags, tradeClass...); it becomes one world of that system;
   - a Faction note has Type or tag Faction, SWN faction stats (facForce, facCunning, facWealth, facHP, facTags, facGoal, the
     asset lists) and links its homeworld (facHome) and bases of influence (facBoI);
   - notes under Megacorps are corporations, with an `**HQ:** [[System]]` line; notes under Campaign Starts that link a
     planet become campaign hooks on it.
   Wikilinks anywhere in a note count as backlinks of the notes they name, as in Obsidian. */
'use strict';
// mode: 'server' | 'folder' | null; handle: the granted folder; pending: a remembered folder whose permission must be
// renewed; stamp: change stamp of the data last loaded; info: what serve.py reported; _timer: the change poll
WM.Vault = { mode: null, handle: null, pending: null, stamp: null, info: null, _timer: null };

WM.Vault.norm = function (s) { return String(s === undefined || s === null ? '' : s).trim().toLowerCase().replace(/[_\-\s]+/g, ' '); };
WM.Vault.DIRS = ['Systems', 'Factions', 'Campaign Starts', 'Megacorps', 'Timeline', 'NPCs', 'Settlements'];

/* ---------- notes: frontmatter, body, links ---------- */
// the YAML the vault uses: scalars, block lists, flow lists and flow maps, block scalars. Values stay strings (or arrays of them).
WM.Vault.parseFrontmatter = function (text) {
  text = String(text || '').replace(/^﻿/, '');
  var m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { fm: {}, body: text };
  var lines = m[1].split(/\r?\n/), fm = {}, i = 0;
  var unq = function (s) { s = String(s).trim(); if (s.length > 1 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'"))) return s.slice(1, -1).replace(/\\"/g, '"'); return s; };
  var flowList = function (s) { // [a, "b, c", [[x]]] -> ['a', 'b, c', '[[x]]']
    var out = [], cur = '', q = '', depth = 0, k, ch;
    s = s.trim().replace(/^\[|\]$/g, '');
    for (k = 0; k < s.length; k++) { ch = s[k];
      if (q) { cur += ch; if (ch === q) q = ''; } else if (ch === '"' || ch === "'") { q = ch; cur += ch; } else if (ch === '[') { depth++; cur += ch; } else if (ch === ']') { depth--; cur += ch; } else if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch; }
    if (cur.trim()) out.push(cur);
    return out.map(unq).filter(function (x) { return x !== ''; });
  };
  var flowMap = function (s) { var o = {}, re = /([A-Za-z_][\w-]*)\s*:\s*("[^"]*"|'[^']*'|[^,}]+)/g, mm; while ((mm = re.exec(s))) o[mm[1]] = unq(mm[2]); return o; };
  var item = function (s) { s = s.trim(); if (s[0] === '{') return flowMap(s); return unq(s); };
  while (i < lines.length) {
    var km = /^([^\s#:][^:]*?):(?:\s+(.*))?$/.exec(lines[i]);
    if (!km) { i++; continue; }
    var key = unq(km[1]), val = (km[2] || '').trim(); i++;
    if (val === '' || val === '|' || val === '>' || val === '|-' || val === '>-') {
      var items = [], block = [], isBlock = val !== '';
      while (i < lines.length) {
        var ln = lines[i];
        if (!isBlock && /^\s*-(\s+|$)/.test(ln)) { items.push(item(ln.replace(/^\s*-\s*/, ''))); i++; while (i < lines.length && /^\s{3,}\S/.test(lines[i]) && !/^\s*-\s/.test(lines[i])) i++; } // keep the item, skip nested detail
        else if (isBlock && (/^\s+\S/.test(ln) || ln.trim() === '')) { block.push(ln.trim()); i++; }
        else break;
      }
      fm[key] = isBlock ? block.join(' ').trim() : (items.length ? items : '');
    } else if (val[0] === '[') fm[key] = flowList(val);
    else if (val[0] === '{') fm[key] = flowMap(val);
    else fm[key] = unq(val.replace(/\s+#.*$/, ''));
  }
  return { fm: fm, body: text.slice(m[0].length) };
};
WM.Vault.asList = function (v) {
  if (v === undefined || v === null || v === '') return [];
  var a = Array.isArray(v) ? v : [v], out = [];
  // a single "a, b, c" value is a list written inline; an item of a real YAML list is one item, commas and all (an event
  // like "2555: Flood (chance, despite defences)" must come back whole). Commas inside brackets never split.
  var split = function (x) { var parts = [], depth = 0, cur = ''; for (var i = 0; i < x.length; i++) { var ch = x[i]; if (ch === '(' || ch === '[') depth++; else if ((ch === ')' || ch === ']') && depth > 0) depth--; if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch; } parts.push(cur); return parts; };
  a.forEach(function (x) { if (typeof x === 'string') { if (/^\[\[/.test(x.trim()) || Array.isArray(v)) { if (x.trim()) out.push(x.trim()); } else split(x).forEach(function (p) { if (p.trim()) out.push(p.trim()); }); } else if (x !== null && x !== undefined) out.push(x); });
  return out;
};
WM.Vault.baseOf = function (target) { return String(target || '').replace(/^\[\[|\]\]$/g, '').split('|')[0].split('#')[0].replace(/\.md$/i, '').trim().split('/').pop().toLowerCase(); };
WM.Vault.linksIn = function (text) { var out = [], re = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g, m; while ((m = re.exec(text || ''))) out.push(WM.Vault.baseOf(m[1])); return out; };

// the note as read from a file: frontmatter, body, name, folder, and every note name it links to
WM.Vault.parseNote = function (f) {
  var p = WM.Vault.parseFrontmatter(f.text), name = f.path.split('/').pop().replace(/\.md$/i, '');
  return { path: f.path, name: name, folder: f.path.split('/').slice(0, -1).join('/'), fm: p.fm, body: p.body, links: WM.Vault.linksIn(f.text), mtime: f.mtime || 0 };
};
// the note's kind, from its `Type` property, as the vault's own scripts read it. `tags` is a separate, looser label (a Planet note
// is also tagged System, for example), so tagIs is used only for kinds the vault marks by tag alone.
WM.Vault.typeIs = function (n) {
  var want = Array.prototype.slice.call(arguments, 1).map(WM.Vault.norm), N = WM.Vault.norm;
  return WM.Vault.asList(n.fm.Type).concat(WM.Vault.asList(n.fm.type)).some(function (v) { return want.indexOf(N(v)) >= 0; });
};
WM.Vault.tagIs = function (n) {
  var want = Array.prototype.slice.call(arguments, 1).map(WM.Vault.norm), N = WM.Vault.norm;
  return WM.Vault.asList(n.fm.tags).some(function (v) { return want.indexOf(N(String(v).replace(/^#/, ''))) >= 0; });
};
WM.Vault.hasKind = function (n, kind) { return WM.Vault.typeIs(n, kind) || (!WM.Vault.asList(n.fm.Type).length && WM.Vault.tagIs(n, kind)); };
// a note's text without the machinery: dataview and mermaid blocks, callout infoboxes (which are only templates over the
// frontmatter), any line built on an inline query, embeds, HTML, and headings left with nothing under them
WM.Vault.cleanBody = function (body, max) {
  var t = String(body || '').replace(/\r/g, '').replace(/```[ \t]*(?:dataviewjs|dataview|mermaid|js|base)[\s\S]*?```/gi, '')
    .replace(/^> ?\[![^\n]*(?:\n>[^\n]*)*/gm, '').split('\n').filter(function (ln) { return ln.indexOf('`=') < 0 && ln.indexOf('`$=') < 0 && !/^\s*-{3,}\s*$/.test(ln); }).join('\n')
    .replace(/!\[\[[^\]]*\]\]/g, '').replace(/<[^>]+>/g, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, function (m0, a) { return a.split('#')[0].split('/').pop().replace(/\.md$/i, ''); });
  var lines = t.split('\n'), out = [];
  lines.forEach(function (ln, i) { // drop a heading when nothing but headings or blanks follow it before the next heading
    if (/^#{1,6}\s/.test(ln)) { var k = i + 1; while (k < lines.length && lines[k].trim() === '') k++; if (k >= lines.length || /^#{1,6}\s/.test(lines[k])) return; }
    out.push(ln);
  });
  t = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return t.length > (max || 4000) ? t.slice(0, max || 4000).replace(/\s+\S*$/, '') + ' …' : t;
};

/* ---------- the Bases formulas, reproduced so figures match the vault's own tables ---------- */
WM.Vault.delim = function (n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
WM.Vault.popLabel = function (n) { return n >= 1e9 ? String(Math.round(n / 1e7) / 100) + 'B' : n >= 1e6 ? String(Math.round(n / 1e4) / 100) + 'M' : WM.Vault.delim(n); };
WM.Vault.maxCargo = function (pop, fric) { return pop ? WM.Vault.delim(Math.round(((pop / 5000) * 3) / (fric || 1))) : '0'; };
WM.Vault.bp = function (pop, living, tl, posture) {
  if (!(pop >= 100000)) return 0;
  var b = pop < 1e6 ? 10 + (pop - 1e5) / 9e5 * 40 : pop < 1e7 ? 50 + (pop - 1e6) / 9e6 * 50 : pop < 1e8 ? 100 + (pop - 1e7) / 9e7 * 100 : pop < 1e9 ? 200 + (pop - 1e8) / 9e8 * 100 : 300;
  b *= { Good: 1, Common: 50 / 90, Poor: 30 / 90, Slum: 10 / 90 }[living] || 0;
  b *= /TL[01]\b/.test(tl) ? 0 : /TL2/.test(tl) ? 0.125 : /TL3/.test(tl) ? 0.25 : 1;
  b *= /^(Militaristic|Dangerous)$/.test(posture) ? 2 : /^(Disorgani[sz]ed|Pacifistic|No Threats)$/.test(posture) ? 0.5 : 1;
  return Math.ceil(b);
};

/* ---------- the sector ---------- */
WM.Vault.sectorName = function (vaultName) { var m = /'([^']+)'/.exec(vaultName || ''); return (m ? m[1] : String(vaultName || 'Vault').replace(/\bvault\b/i, '').trim() || 'Vault') + ' Sector'; };
WM.Vault.hex = WM.Import.hex;

WM.Vault.sector = function (data) {
  var V = WM.Vault, I = WM.Import, issues = [], notes = data.files.map(V.parseNote), j = function (v) { return V.asList(v).map(function (x) { return typeof x === 'object' ? JSON.stringify(x) : String(x); }).join(', '); };
  var byBase = {}; notes.forEach(function (n) { (byBase[n.name.toLowerCase()] = byBase[n.name.toLowerCase()] || []).push(n); });
  // systems and black holes, by hex
  var sysNotes = [], holes = [], sysByKey = {}, usedHex = {};
  notes.forEach(function (n) {
    var isHole = V.hasKind(n, 'Black Hole'), isSys = V.typeIs(n, 'System');
    if (!isHole && !isSys) return;
    var hex = V.hex(n.fm.sectorHex);
    if (!hex) { issues.push(n.name + ': missing or invalid sectorHex'); return; }
    if (usedHex[hex]) { issues.push(n.name + ': hex ' + hex + ' is already used by ' + usedHex[hex]); return; }
    usedHex[hex] = n.name; n.hex = hex;
    if (isHole) { holes.push(n); return; }
    sysNotes.push(n); sysByKey[n.name.toLowerCase()] = n; sysByKey[n.path.replace(/\.md$/i, '').toLowerCase()] = n;
  });
  // a link (or bare vault path) reduced to the key System notes are filed under by path; they are also filed by note name
  var linkPath = function (l) { return String(l).replace(/^\[\[|\]\]$/g, '').split('|')[0].replace(/\.md$/i, '').toLowerCase(); };
  // planets -> rows (the same shape a Bases CSV export has), grouped into systems by the importer
  var planets = notes.filter(function (n) { return V.typeIs(n, 'Planet'); }), planetBase = {};
  planets.forEach(function (p) { planetBase[p.name.toLowerCase()] = p; });
  var backlinks = {}; // planet name -> [{path, name}]
  notes.forEach(function (n) {
    if (V.typeIs(n, 'Planet') || V.typeIs(n, 'System')) return;
    n.links.forEach(function (b) { if (planetBase[b] && backlinks[b + '|' + n.path] === undefined) { backlinks[b + '|' + n.path] = 1; (backlinks[b] = backlinks[b] || []).push({ path: n.path, name: n.name }); } });
  });
  var rows = [], rowNote = {};
  planets.forEach(function (p) {
    var f = p.fm, sn = sysByKey[V.baseOf(j(f.worldSystem).split(',')[0])] || sysByKey[linkPath(j(f.worldSystem))];
    var hex = sn ? sn.hex : V.hex(f.sectorHex);
    if (!hex) { issues.push(p.name + ': worldSystem "' + j(f.worldSystem) + '" does not match a System note with a valid hex'); return; }
    var pop = parseFloat(String(f.worldPop || '').replace(/,/g, '')), tlS = j(f.TL), r = {};
    r['file name'] = p.name; r.worldSystem = sn ? '[[' + sn.name + ']]' : (j(f.worldSystem) || '[[' + p.name.replace(/\s+Planet$/i, '') + ' (S)]]'); r.sectorHex = hex;
    r['worldPop(D)'] = isFinite(pop) ? V.popLabel(pop) : ''; r['maxCargo/m'] = V.maxCargo(isFinite(pop) ? pop : 0, parseFloat(f.worldTradeFric));
    r.subSector = j(f.subSector) || (sn ? j(sn.fm.subSector) : ''); r.TL = tlS; r.tradeClass = j(f.tradeClass); r.tradeTags = j(f.tradeTags); r.worldLivingStandards = j(f.worldLivingStandards);
    r.worldResources = j(f.worldResources); r.worldTradeFric = j(f.worldTradeFric); r.worldTags = j(f.worldTags); r.sociPolSystem = j(f.sociPolSystem);
    r.worldMoonCount = j(f.moonCount !== undefined ? f.moonCount : f.worldMoonCount); r.isMoon = j(f.isMoon);
    r.worldAvgRegionPop = isFinite(pop) && +f.worldRegionCount > 0 ? V.popLabel(pop / +f.worldRegionCount) : ''; r.worldBP = String(V.bp(pop, j(f.worldLivingStandards), tlS, j(f.worldPosture)));
    r['worldWater%'] = j(f['worldWater%']); r.worldWater = j(f.worldWater); r.worldType = j(f.worldType); r.worldClimate = j(f.worldTemp !== undefined ? f.worldTemp : f.worldClimate);
    r.worldSize = j(f.worldSize); r.worldDiameter = j(f.worldDiameter); r.worldRegionCount = j(f.worldRegionCount); r.worldPosture = j(f.worldPosture); r.worldPop = j(f.worldPop); r.worldPlanetfall = j(f.worldPlanetfall !== undefined ? f.worldPlanetfall : f.worldColonised !== undefined ? f.worldColonised : f.worldColonized);
    r.worldGravity = j(f.worldGravity); r.worldBio = j(f.worldBio); r.worldAtmoToxic = j(f.WorldAtmoToxic !== undefined ? f.WorldAtmoToxic : f.worldAtmoToxic); r.worldAtmoInvasive = j(f.worldAtmoInvasive);
    r.worldAtmoCorrosive = j(f.WorldAtmoCorrosive !== undefined ? f.WorldAtmoCorrosive : f.worldAtmoCorrosive); r.worldAtmo = j(f.worldAtmo); r.worldAtmoDens = j(f.worldAtmoDens); r.worldAtmoComp = j(f.worldAtmoComp);
    r._backlinks = (backlinks[p.name.toLowerCase()] || []).map(function (b) { return { path: b.path, name: b.name }; });
    rows.push(r); rowNote[p.name] = p;
  });
  if (!rows.length) throw new Error('the vault has no Planet notes with a valid System (' + issues.slice(0, 3).join('; ') + ')');
  var name = V.sectorName(data.name), sector = I.sectorFromRows(rows, name);
  sector.imported = true; sector.fromVault = true; sector.seed = name;

  // system notes: description text, star override
  sector.systems.forEach(function (s) {
    var sn = sysNotes.filter(function (n) { return n.hex === s.hex; })[0]; if (!sn) return;
    s.vaultPath = sn.path; s.notes = V.cleanBody(sn.body, 2500); s.corps = [];
    var st = V.asList(sn.fm.star || sn.fm.starType || sn.fm.worldStar)[0];
    if (st) { var star = WM.SWN.STARS.filter(function (x) { return x.n.toLowerCase().indexOf(String(st).toLowerCase()) >= 0 || String(st).toLowerCase().indexOf(x.n.split(' ')[0].toLowerCase()) >= 0; })[0]; if (star) { s.star = star.n; s.starCol = star.col; s.lum = star.lum; s.worlds.forEach(function (w) { w.star = star.n; w.lum = star.lum; }); } }
  });
  // each world carries its note's path and prose
  sector.systems.forEach(function (s) { s.worlds.forEach(function (w) { var pn = rowNote[w.ext.file]; if (pn) { w.ext.vaultPath = pn.path; w.ext.notes = V.cleanBody(pn.body, 3000); } }); });

  // black holes
  sector.hazards = holes.map(function (h) { return { col: parseInt(h.hex.slice(0, 2), 10), row: parseInt(h.hex.slice(2, 4), 10), hex: h.hex, name: h.name, kind: 'Black hole', path: h.path }; });

  // routes written in System notes replace the generated spike lanes
  var byHex = {}; sector.systems.forEach(function (s, si) { byHex[s.hex] = si; });
  var edges = {}, nEdges = 0;
  sysNotes.forEach(function (sn) {
    V.asList(sn.fm.routes).forEach(function (r) {
      var obj = r && typeof r === 'object', to = obj ? r.to : r, tgt = sysByKey[V.baseOf(to)] || sysByKey[linkPath(to)];
      if (!tgt) { issues.push(sn.name + ': route target "' + to + '" not found'); return; }
      if (tgt === sn || byHex[sn.hex] === undefined || byHex[tgt.hex] === undefined) return;
      var a = Math.min(byHex[sn.hex], byHex[tgt.hex]), b = Math.max(byHex[sn.hex], byHex[tgt.hex]), key = a + '|' + b;
      if (!edges[key]) { edges[key] = [a, b, Math.max(1, WM.SWN.hexDist(sector.systems[a], sector.systems[b])), obj ? String(r.type || 'Spike') : 'Spike']; nEdges++; }
    });
  });
  if (nEdges) sector.lanes = Object.keys(edges).map(function (k) { return edges[k]; }); // otherwise the generated lanes from the importer stand

  // factions: the notes' own SWN stats, homeworld and bases of influence
  var worldNames = {}; sector.systems.forEach(function (s) { s.worlds.forEach(function (w) { worldNames[w.ext.file.toLowerCase()] = w.name; }); });
  var nameOf = function (l) { var b = V.baseOf(l), w = worldNames[b]; return w || String(l).replace(/^\[\[|\]\]$/g, '').split('|').pop().split('/').pop().replace(/\.md$/i, '').replace(/\s+Planet$/i, ''); };
  var xpH = [0, 1, 2, 4, 6, 9, 12, 16, 20], facs = []; // SWN faction hit points contributed by an attribute rating of 0..8
  var hpOf = function (rating) { return xpH[WM.clamp(Math.round(rating) || 0, 0, 8)]; }; // a note may hold a fractional or out-of-range rating
  notes.forEach(function (n) {
    // factions live in the Factions folder (the vault's index notes elsewhere may carry a faction Type but are not factions)
    if (n.path.indexOf('Factions/') !== 0 || !V.hasKind(n, 'Faction')) return;
    var f = n.fm, num = function (k) { var x = parseFloat(f[k]); return isFinite(x) ? x : NaN; }, group = n.path.split('/')[1] || '';
    var home = V.asList(f.facHome).map(nameOf), boi = V.asList(f.facBoI).map(nameOf), size = f.facSize || (/Hegemon/i.test(group) ? 'Regional Hegemon' : '');
    var F = { name: n.name, size: size || 'faction', fromVault: true, group: group, link: n.path, homeworld: home[0] || '' };
    var fo = num('facForce'), cu = num('facCunning'), we = num('facWealth');
    if (isNaN(fo) || isNaN(cu) || isNaN(we)) { var G = WM.SWN.genFaction(WM.RNG('faction:' + n.name), n.name, { size: /Hegemon/i.test(group) ? 'major' : 'minor', tag: WM.Import.factionTag(group, n.name), homeworld: home[0] }); F.force = isNaN(fo) ? G.force : fo; F.cunning = isNaN(cu) ? G.cunning : cu; F.wealth = isNaN(we) ? G.wealth : we; F.generatedStats = true; }
    else { F.force = fo; F.cunning = cu; F.wealth = we; }
    F.hp = isNaN(num('facHP')) ? 4 + hpOf(F.force) + hpOf(F.cunning) + hpOf(F.wealth) : num('facHP');
    F.tag = V.asList(f.facTags)[0] || WM.Import.factionTag(group, n.name); F.goal = V.asList(f.facGoal)[0] || 'None set';
    F.assets = [].concat(V.asList(f.facForceAssets).map(function (a) { return 'F: ' + a; }), V.asList(f.facCunningAssets).map(function (a) { return 'C: ' + a; }), V.asList(f.facWealthAssets).map(function (a) { return 'W: ' + a; }));
    if (!F.assets.length) F.assets = ['none recorded'];
    F.creds = isNaN(num('facCreds')) ? undefined : num('facCreds'); F.boi = boi; F.worlds = home.concat(boi.filter(function (b) { return home.indexOf(b) < 0; }));
    if (!F.worlds.length) F.worlds = undefined;
    facs.push(F);
  });
  sector.factions = facs.sort(function (a, b) { return (b.hp - a.hp) || ((b.worlds || []).length - (a.worlds || []).length); });

  // corporations: Megacorps/<group>/<name>.md with an HQ line
  var corps = [];
  notes.forEach(function (n) {
    if (!V.hasKind(n, 'Corporation') && !/^Megacorps\//.test(n.path)) return;
    if (/Overview|Canvas/i.test(n.name) || n.path.indexOf('.canvas') >= 0) return;
    var hq = /HQ:\*\*\s*\[\[([^\]|]+)/.exec(n.body), grp = (n.path.split('/')[1] || '').replace(/\.md$/i, '');
    var C = { name: n.name, group: grp === n.name ? '' : grp, path: n.path, hq: hq ? hq[1].trim() : '', notes: V.cleanBody(n.body, 1500) };
    corps.push(C);
    if (C.hq) { var hs = sector.systems.filter(function (s) { return s.vaultPath && V.baseOf(s.vaultPath) === V.baseOf(C.hq); })[0]; if (hs) hs.corps.push(C); }
  });

  // campaign starts that name a planet become hooks on its world
  sector.hooks = [];
  notes.forEach(function (n) {
    if (!/^Campaign Starts\//.test(n.path)) return;
    var seen = {}; n.links.forEach(function (b) { if (planetBase[b] && !seen[b]) { seen[b] = 1; sector.hooks.push({ name: n.name, world: worldNames[b] || planetBase[b].name, path: n.path }); } });
  });

  // settlement notes are read (never written) by the settlement workspace on the Surface view
  sector.settlementNotes = notes.filter(function (n) { return V.typeIs(n, 'Settlement'); });

  // prose notes, for the Vault panel
  var group = function (title, re) { var items = notes.filter(function (n) { return re.test(n.path) && !/^(Timeline|NPCs|Campaign Starts)\/\1\.md$/.test(n.path); }).map(function (n) { return { title: n.name, path: n.path, text: V.cleanBody(n.body, 6000) }; }).filter(function (x) { return x.text; }); return { title: title, items: items }; };
  sector.vault = { name: data.name, stamp: data.stamp, loadedAt: Date.now(), issues: issues, corps: corps,
    counts: { systems: sector.systems.length, worlds: sector.systems.reduce(function (a, s) { return a + s.worlds.length; }, 0), blackHoles: holes.length, factions: facs.length, corps: corps.length, hooks: sector.hooks.length, settlements: sector.settlementNotes.length, routes: nEdges, notes: notes.length },
    groups: [group('Timeline', /^Timeline\//), group('Campaign starts', /^Campaign Starts\//), group('NPCs', /^NPCs\//)].filter(function (g) { return g.items.length; }) };
  return sector;
};

/* ---------- reading the vault ---------- */
// 1. through serve.py (the default: works with no permission prompts and sees changes as they are saved)
// 2. a folder the browser was granted (showDirectoryPicker), for pages opened without serve.py
WM.Vault.idb = function () {
  return new Promise(function (res, rej) { var rq = indexedDB.open('wm-vault', 1); rq.onupgradeneeded = function () { rq.result.createObjectStore('h'); }; rq.onsuccess = function () { res(rq.result); }; rq.onerror = function () { rej(rq.error); }; });
};
WM.Vault.idbGet = function (k) { return WM.Vault.idb().then(function (db) { return new Promise(function (res) { var rq = db.transaction('h').objectStore('h').get(k); rq.onsuccess = function () { res(rq.result); }; rq.onerror = function () { res(null); }; }); }).catch(function () { return null; }); };
WM.Vault.idbSet = function (k, v) { return WM.Vault.idb().then(function (db) { return new Promise(function (res) { var tx = db.transaction('h', 'readwrite'); tx.objectStore('h').put(v, k); tx.oncomplete = function () { res(); }; tx.onerror = function () { res(); }; }); }).catch(function () {}); };

WM.Vault.readFolder = async function (handle, readText) {
  var files = [], newest = 0;
  async function walk(dir, path) {
    for await (var entry of dir.values()) {
      if (entry.kind === 'directory') { if (!/^(\.obsidian|\.git|\.trash|node_modules|__meta__)$/.test(entry.name)) await walk(entry, path + entry.name + '/'); }
      else if (/\.md$/i.test(entry.name)) { var file = await entry.getFile(); newest = Math.max(newest, file.lastModified); files.push({ path: path + entry.name, mtime: Math.round(file.lastModified / 1000), text: readText ? await file.text() : '' }); }
    }
  }
  for (var d of WM.Vault.DIRS) { try { await walk(await handle.getDirectoryHandle(d), d + '/'); } catch (e) { /* folder absent */ } }
  return { name: handle.name, stamp: files.length + ':' + newest, files: files };
};

// finds a source: serve.py first, then a previously granted folder. Resolves true if one is usable.
WM.Vault.available = async function () {
  try { var r = await fetch('/api/vault/info', { cache: 'no-store' }); if (r.ok) { var j = await r.json(); if (j.ok) { WM.Vault.mode = 'server'; WM.Vault.info = j; return true; } } } catch (e) { /* no server API */ }
  if (typeof showDirectoryPicker === 'function') {
    var h = await WM.Vault.idbGet('handle');
    if (h) { try { if ((await h.queryPermission({ mode: 'read' })) === 'granted') { WM.Vault.mode = 'folder'; WM.Vault.handle = h; return true; } WM.Vault.pending = h; } catch (e) { /* stale handle */ } }
  }
  return false;
};
WM.Vault.pick = async function () {
  var h = WM.Vault.pending;
  if (h) { try { if ((await h.requestPermission({ mode: 'read' })) === 'granted') { WM.Vault.handle = h; WM.Vault.mode = 'folder'; WM.Vault.pending = null; return true; } } catch (e) { /* ask for a new one */ } }
  h = await showDirectoryPicker({ id: 'wm-vault', mode: 'read' });
  await WM.Vault.idbSet('handle', h); WM.Vault.handle = h; WM.Vault.mode = 'folder'; return true;
};
WM.Vault.load = async function () {
  if (WM.Vault.mode === 'server') {
    var r = await fetch('/api/vault/bundle', { cache: 'no-store' });
    if (!r.ok) throw new Error('vault server answered ' + r.status);
    var d = await r.json(); if (!d.ok) throw new Error(d.error || 'vault unavailable');
    WM.Vault.stamp = d.stamp; return d;
  }
  if (WM.Vault.mode === 'folder' && WM.Vault.handle) { var d2 = await WM.Vault.readFolder(WM.Vault.handle, true); WM.Vault.stamp = d2.stamp; return d2; }
  throw new Error('no vault source');
};
WM.Vault.currentStamp = async function () {
  if (WM.Vault.mode === 'server') { var r = await fetch('/api/vault/stamp', { cache: 'no-store' }); if (!r.ok) throw new Error('vault server answered ' + r.status); return (await r.json()).stamp; }
  if (WM.Vault.mode === 'folder' && WM.Vault.handle) return (await WM.Vault.readFolder(WM.Vault.handle, false)).stamp;
  return null;
};
// poll for edits made in Obsidian; cb runs when the vault's stamp changes
WM.Vault.watch = function (cb, ms) {
  WM.Vault.unwatch(); var busy = false;
  WM.Vault._timer = setInterval(async function () {
    if (busy || document.hidden) return; busy = true;
    try { var s = await WM.Vault.currentStamp(); if (s && WM.Vault.stamp && s !== WM.Vault.stamp) cb(s); } catch (e) { /* server gone: keep what we have */ }
    busy = false;
  }, ms || 4000);
};
WM.Vault.unwatch = function () { if (WM.Vault._timer) { clearInterval(WM.Vault._timer); WM.Vault._timer = null; } };
