/* UI wiring: sector browser, planet form, map tools, inspector, world sheet & exports */
'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var S = { sector: null, sys: null, world: null, P: null, W: null, busy: false, cache: [] }, curTab = 'sector';
  WM.App = S;
  S.showTab = function (t) { showTab(t); };
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function setStatus(t) { $('status').textContent = t; }

  /* ---------- tabs ---------- */
  document.querySelectorAll('#views button').forEach(function (b) {
    b.onclick = function () { showTab(b.dataset.tab); };
  });
  function showTab(t) {
    curTab = t;
    document.querySelectorAll('#views button').forEach(function (x) { x.classList.toggle('active', x.dataset.tab === t); });
    document.querySelectorAll('.tab').forEach(function (x) { x.classList.toggle('active', x.id === 'tab-' + t); });
    var any = false;
    document.querySelectorAll('#rail .ctl').forEach(function (x) { var on = x.dataset.for === t; x.classList.toggle('on', on); any = any || on; });
    $('rail').classList.toggle('solo', !any);
    if (t === 'sector') sv.resize();
    if (t === 'planet') mv.resize();
    if (t === 'sheet') {
      if (S.W) buildSheet();
      else { sheetOf = null; $('sheet').innerHTML = '<p class="hint">' + (S.world ? esc(S.world.name) + ' has not been simulated yet. Press <kbd>S</kbd> to run it.' : 'Pick a world in the navigator and simulate it to produce its dossier.') + '</p>'; }
    }
    crumbs();
  }

  /* ---------- sector ---------- */
  var sv = new WM.SectorView($('sectorCanvas')); sv.keyEl = $('secKey'); sv.topEl = document.querySelector('#tab-sector .maptools');

  /* ---------- markets, folded into the sector and surface views ---------- */
  var EC = WM.EconUI, mkOpen = false; // whether world market blocks start expanded (remembers the last toggle)
  var SYS_KEY = '<span><i style="background:#4fc27a"></i>breathable</span><span><i style="background:#87c96a"></i>thick</span><span><i style="background:#999"></i>airless/thin</span><span><i style="background:#c4a46a"></i>inert gas</span><span><i style="background:#d0d040"></i>corrosive</span><span><i style="background:#c070d0"></i>invasive</span><span><i style="background:#e05050"></i>corr.+inv.</span><span><i class="ring"></i>simulated</span><span><i class="lane"></i>spike lane</span>';
  function renderMapModes() {
    var m = EC.mode();
    $('mapModes').innerHTML = EC.MODES.map(function (o) { return '<button data-mm="' + o[0] + '"' + (o[0] === m ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + '>' + o[1] + '</button>'; }).join('');
    $('mapModes').querySelectorAll('[data-mm]').forEach(function (b) { b.onclick = function () { setMapMode(b.dataset.mm); }; });
    $('secKey').innerHTML = m === 'none' ? (sv.showLanes ? SYS_KEY : SYS_KEY.replace(/<span><i class="lane"><\/i>spike lane<\/span>/, '')) :EC.modeKey() + '<span><i class="lane" style="border-top-style:solid;border-top-width:3px;border-color:var(--fg)"></i>trade volume</span><span><i style="background:var(--warn);border-radius:0;width:3px"></i>market event</span>';
  }
  function setMapMode(m) { EC.setMode(m); renderMapModes(); sv.draw(); }
  // market details for one world, as a collapsible block (body built only when opened)
  function marketBlock(si, w) {
    var sum = EC.summaryHTML(si, w.name); if (!sum) return '';
    return '<details class="mk" data-si="' + si + '" data-wn="' + esc(w.name) + '"' + (mkOpen ? ' open' : '') + '><summary>Market <span class="mksum">' + sum + '</span></summary><div class="mkbody">' + (mkOpen ? EC.marketHTML(si, w.name) : '') + '</div></details>';
  }
  function bindMarkets(root) {
    root.querySelectorAll('details.mk').forEach(function (d) {
      if (d.open) EC.bind(d);
      d.addEventListener('toggle', function () {
        mkOpen = d.open;
        var body = d.querySelector('.mkbody');
        if (d.open && !body.firstChild) { body.innerHTML = EC.marketHTML(+d.dataset.si, d.dataset.wn); EC.bind(d); bindGo(d); }
      });
    });
  }
  EC.attach(sv, {
    onChange: function () { // the market moved: refresh whatever is showing it
      if (sv.sel) sv.onSelect(sv.sel); else sysOverview();
      if (S.W && mv.selected < 0) worldOverview();
    },
    onSelectWorld: function (si, name) { var s = S.sector.systems[si]; if (s) { selectSystem(s); showTab('sector'); } }
  });
  function sysOverview() { $('sysPanel').innerHTML = '<p class="hint">Select a hex, or a system in the navigator.</p>' + EC.overviewHTML(); bindGo($('sysPanel')); }
  function econAfterSector() { EC.reset(); EC.renderRail(); EC.logView(); }
  function genSector(seed) { showSector(WM.SWN.genSector(seed)); }
  // leave the vault for a generated sector (the vault stays one click away)
  function useGeneratedSector() {
    WM.Vault.unwatch(); store('wm.source', 'generated');
    vaultMsg('Showing a generated sector. “Reload from vault” returns to your notes.');
    genSector($('secSeed').value);
  }
  function sectorSummaryHTML(sec, note) {
    var nW = sec.systems.reduce(function (a, s) { return a + s.worlds.length; }, 0);
    return '<div class="secname">' + esc(sec.name) + '</div>' + (note ? '<div class="hint small">' + esc(note) + '</div>' : '') +
      '<div class="tiles three"><div class="tile"><small>Systems</small><b>' + sec.systems.length + '</b></div><div class="tile"><small>Worlds</small><b>' + nW + '</b></div><div class="tile"><small>Lanes</small><b>' + (sec.lanes || []).length + '</b></div></div>';
  }
  // Worlds Without Number tags: points of interest, community tags per city, court tags per polity
  function worldTagsHTML(W) {
    var h = '';
    if (W.poi && W.poi.length) h += '<h2>Points of interest (Worlds Without Number tags)</h2><table><tr><th>Site</th><th>Kind</th><th>Tags</th><th>Terrain</th><th>Note</th></tr>' + W.poi.map(function (s) { return '<tr><td>' + esc(s.name) + '</td><td>' + s.kind + '</td><td>' + esc(s.tags.join(' + ')) + '</td><td>' + esc(WM.BIOMES[W.biome[s.cell]].n) + '</td><td>' + esc(s.text) + '</td></tr>'; }).join('') + '</table>';
    var cw = W.cities.filter(function (c) { return c.wwn && c.wwn.length; });
    if (cw.length) h += '<h3 style="color:var(--text)">Community tags</h3><p>' + cw.map(function (c) { return '<b>' + esc(c.name) + '</b>: ' + c.wwn.map(function (n) { var t = WM.WWN.find(n, 'community'); return esc(n) + (t ? ' <span class="hint">(' + esc(t.g) + ')</span>' : ''); }).join('; '); }).join('<br>') + '</p>';
    var pc = W.polities.filter(function (p) { return p.court && p.court.length; });
    if (pc.length) h += '<h3 style="color:var(--text)">Court tags</h3><p>' + pc.map(function (p) { return '<b>' + esc(p.name) + '</b>: ' + p.court.map(function (n) { var t = WM.WWN.find(n, 'court'); return esc(n) + (t ? ' <span class="hint">(' + esc(t.g) + ')</span>' : ''); }).join('; '); }).join('<br>') + '</p>';
    return h;
  }
  function factionHTML(f) {
    return '<div class="faction"><b>' + esc(f.name) + '</b><div class="hint small">' + esc(f.size) + ' · ' + esc(f.tag) + (f.wwn && f.wwn.length ? ' · ' + esc(f.wwn.join(', ')) : '') + (f.group ? ' · ' + esc(f.group) : '') + (!f.worlds && f.homeworld ? ' · home ' + esc(f.homeworld) : '') + '</div>' +
      '<div class="tiles" style="grid-template-columns:repeat(4,1fr);margin:5px 0"><div class="tile"><small>Force</small><b>' + f.force + '</b></div><div class="tile"><small>Cunning</small><b>' + f.cunning + '</b></div><div class="tile"><small>Wealth</small><b>' + f.wealth + '</b></div><div class="tile"><small>HP</small><b>' + f.hp + '</b></div></div>' +
      (f.worlds ? '<div class="small"><span class="muted">Present on</span> ' + f.worlds.map(esc).join(', ') + '</div>' : '') +
      '<div class="small"><span class="muted">Goal</span> ' + esc(f.goal) + (f.worlds && !f.fromVault ? ' <i class="muted">(suggested)</i>' : '') + (f.creds !== undefined ? ' <span class="muted">· FacCreds ' + f.creds + '</span>' : '') + (f.generatedStats ? ' <i class="muted">(stats not in the note: generated)</i>' : '') + '</div>' +
      '<div class="small"><span class="muted">Assets</span> ' + f.assets.map(esc).join(', ') + '</div>' + (f.boi && f.boi.length ? '<div class="small"><span class="muted">Bases of influence</span> ' + f.boi.map(esc).join(', ') + '</div>' : '') + '</div>';
  }
  // extra fields carried over from an Obsidian sector table
  function extRows(e) {
    var r = [];
    if (!e) return r;
    function add(k, v) { if (v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)) r.push([k, Array.isArray(v) ? v.join(', ') : String(v)]); }
    add('Note', e.file); add('Subsector', e.subSector);
    add('Population', (e.popLabel || '') + (e.pop >= 0 ? ' (' + Math.round(e.pop).toLocaleString() + ')' : ''));
    if (e.regions) add('Regions', e.regions + ' (avg ' + WM.fmtNum(e.pop / e.regions) + ' each)');
    add('Size', [e.size, e.diameter > 0 ? e.diameter.toLocaleString() + ' km diameter' : '', e.gravity ? e.gravity + ' gravity' : ''].filter(Boolean).join(' · '));
    add('World type', e.types); add('Climate', e.climate);
    add('Water', e.water + (e.waterPct !== null && e.waterPct !== undefined ? ' (' + e.waterPct + '%)' : ''));
    add('Atmosphere', [e.atmo, e.atmoDens, e.atmoComp, e.toxic ? 'toxic' : '', e.invasive ? 'invasive' : '', e.corrosive ? 'corrosive' : ''].filter(Boolean).join(' · '));
    add('Biosphere', e.bio);
    add('Moons', e.isMoon ? 'This world is a moon' : (e.moons || ''));
    add('Government', e.sociPol); add('Posture', e.posture);
    add('Trade class', e.tradeClass); add('Trade tags', e.tradeTags); add('Living standards', e.living); add('Resources', e.resources);
    add('Trade friction', e.tradeFric); add('Max cargo', e.maxCargo); add('BP', e.bp);
    add('Links', (e.factions || []).map(function (l) { return l.name; }));
    add('Vault note', e.vaultPath);
    return r;
  }
  function extHTML(e) {
    var r = extRows(e); if (!r.length) return '';
    return '<div class="kv">' + r.map(function (x) { return '<div>' + esc(x[0]) + '</div><div>' + esc(x[1]) + '</div>'; }).join('') + '</div>' + (e.notes ? '<div class="vnote">' + esc(e.notes) + '</div>' : '');
  }
  function showSector(sec, note) {
    S.sector = sec; sv.sector = sec; sv.sel = null; sv.resize();
    $('secSummary').innerHTML = sectorSummaryHTML(sec, note) +
      (sec.hooks && sec.hooks.length ? '<p class="small"><span class="muted">Campaign starts:</span> ' + sec.hooks.map(function (hk) { return esc(hk.name) + ' <span class="muted">(' + esc(hk.world) + ')</span>'; }).join(', ') + '</p>' : '');
    $('secFactions').innerHTML = (sec.factions || []).map(factionHTML).join('');
    $('sysPanel').innerHTML = '<p class="hint">Select a hex, or a system in the navigator.</p>';
    renderVaultPanel(sec);
    setStatus(sec.name); afterSector();
    if (WM.SettlementUI) WM.SettlementUI.onSector(sec);
  }
  function importText(text, fname) {
    var base = (fname || 'Sector').replace(/\.[^.]+$/, '');
    if (/\.csv$/i.test(fname || '') || !/^[\[{]/.test(text.replace(/^﻿/, '').trim())) {
      var sec = WM.Import.sectorFromCSV(text, base);
      if (!sec.systems.length) throw new Error('no rows with a sectorHex column were found');
      showSector(sec, 'imported from ' + fname);
    } else showSector(WM.Import.normalizeSector(JSON.parse(text)), 'imported');
  }
  // SWN profile as a compact grid; colour pip matches the sector map
  function worldLines(w) {
    var atm = WM.SWN.find(WM.SWN.ATMOSPHERE, w.atmosphere), tl = WM.SWN.find(WM.SWN.TECH, w.tech);
    return '<div class="profile">' +
      '<div><small>Atmosphere</small><span><i class="pip" style="background:' + (WM.ATM_COL[w.atmosphere] || '#aaa') + '"></i>' + esc(atm.n) + '</span></div>' +
      '<div><small>Temperature</small><span>' + esc(WM.SWN.find(WM.SWN.TEMPERATURE, w.temperature).n) + '</span></div>' +
      '<div><small>Biosphere</small><span>' + esc(WM.SWN.find(WM.SWN.BIOSPHERE, w.biosphere).n) + '</span></div>' +
      '<div><small>Population</small><span>' + esc(WM.SWN.find(WM.SWN.POPULATION, w.population).n) + '</span></div>' +
      '<div class="wide"><small>Tech level</small><span>' + esc(tl.n) + ' <em>' + esc(tl.note) + '</em>' + (w.tidalLock ? ' <em>· tidally locked</em>' : '') + '</span></div></div>';
  }
  function tagsHTML(tags) {
    return tags.length ? '<div class="taglist">' + tags.map(function (t) { var tg = WM.SWN.tagByName(t); return '<div><b>' + esc(t) + '</b>' + esc(tg ? tg.d : '') + '</div>'; }).join('') + '</div>' : '';
  }
  sv.onSelect = function (h) {
    var s = h.system;
    if (s) S.sys = s; buildNav(); crumbs();
    if (!s) { $('sysPanel').innerHTML = '<h3>Hex ' + ('0' + h.col).slice(-2) + ('0' + h.row).slice(-2) + '</h3><p class="hint">Empty space.</p>' + EC.overviewHTML(); bindGo($('sysPanel')); return; }
    var si0 = S.sector.systems.indexOf(s);
    var lanes = S.sector.lanes.filter(function (l) { return S.sector.systems[l[0]] === s || S.sector.systems[l[1]] === s; });
    var rng = WM.RNG('lane' + s.hex + S.sector.seed);
    var html = '<h3>Hex ' + esc(s.hex) + '<span class="phx">' + s.worlds.length + ' world' + (s.worlds.length > 1 ? 's' : '') + ' · ' + lanes.length + ' lane' + (lanes.length === 1 ? '' : 's') + '</span></h3>' +
      '<h4 style="font-size:18px">' + esc(s.name) + ' system</h4><div class="hint">' + esc(s.star) + '</div>' +
      (s.other.length ? '<div class="small" style="margin-top:2px"><span class="muted">Also here:</span> ' + s.other.map(esc).join(', ') + '</div>' : '') +
      (s.corps && s.corps.length ? '<div class="small" style="margin-top:2px"><span class="muted">Corporate HQ:</span> ' + s.corps.map(function (c) { return esc(c.name) + (c.group ? ' <span class="muted">(' + esc(c.group) + ')</span>' : ''); }).join(', ') + '</div>' : '') +
      (s.notes ? '<div class="vnote">' + esc(s.notes) + '</div>' : '');
    s.worlds.forEach(function (w, n) {
      html += '<div class="card world' + (S.world === w ? ' cur' : '') + '"><h4>' + esc(w.name) + (w.ext && w.ext.isMoon ? ' <span class="hint">moon</span>' : (n === 0 ? ' <span class="hint">primary</span>' : '')) + (cached(w) ? ' <span class="good small" title="Simulated, in memory">●</span>' : '') + '</h4>' + worldLines(w) +
        tagsHTML(w.tags) +
        (w.ext ? '<details><summary>Sector record</summary>' + extHTML(w.ext) + '</details>' : '') +
        marketBlock(si0, w) +
        '<div class="row"><button class="primary" data-sim="' + n + '">' + (cached(w) ? 'Open surface' : 'Simulate') + '</button><button data-reroll="' + n + '" title="Roll a new SWN profile for this world">Re-roll</button></div></div>';
    });
    if (lanes.length) {
      html += '<h3>Spike lanes<span class="phx">perilous passage</span></h3>';
      lanes.forEach(function (l) {
        var oi = S.sector.systems[l[0]] === s ? l[1] : l[0], o = S.sector.systems[oi], pl = WM.Perilous.lane(rng, l[2]);
        html += '<div class="lane"><div class="top"><a class="go" data-go="' + oi + '">→ ' + esc(o.name) + '</a><span class="v">' + esc(o.hex) + ' · ' + (+l[2]) + ' hex' + (l[2] > 1 ? 'es' : '') + ' · ~' + pl.days + ' days</span></div><div class="ev">' + pl.events.map(function (e) { return esc(WM.cap(e)); }).join(' · ') + '</div></div>';
      });
    }
    $('sysPanel').innerHTML = html; bindGo($('sysPanel')); bindMarkets($('sysPanel'));
    $('sysPanel').querySelectorAll('[data-sim]').forEach(function (b) { b.onclick = function () { S.sys = s; openWorld(s.worlds[+b.dataset.sim]); showTab('planet'); if (!S.W) simulate(); }; });
    $('sysPanel').querySelectorAll('[data-reroll]').forEach(function (b) { b.onclick = function () {
      var n = +b.dataset.reroll, old = s.worlds[n], nw = WM.SWN.rollWorld(WM.RNG(Math.random()), old.name);
      nw.star = old.star; nw.lum = old.lum; s.worlds[n] = nw; S.cache = S.cache.filter(function (c) { return c.world !== old; }); if (S.world === old) openWorld(nw); sv.draw(); sv.onSelect(h);
    }; });
  };
  // sector map hover: a quick read of the system without clicking
  function placeTip(tt, e, host) {
    var r = host.getBoundingClientRect(), x = e.clientX - r.left + 16, y = e.clientY - r.top + 16;
    tt.style.display = 'block';
    var w = tt.offsetWidth, hh = tt.offsetHeight;
    if (x + w > r.width - 8) x = e.clientX - r.left - w - 16; if (y + hh > r.height - 8) y = Math.max(8, e.clientY - r.top - hh - 16);
    tt.style.left = x + 'px'; tt.style.top = y + 'px';
  }
  WM.placeTip = placeTip;
  sv.onHover = function (h, e) {
    var tt = $('secTip');
    if (!h || !h.system) { tt.style.display = 'none'; if (h) $('hoverLine').textContent = 'hex ' + ('0' + h.col).slice(-2) + ('0' + h.row).slice(-2) + ' · empty space'; return; }
    var s = h.system, nl = sysLanes(s).length;
    if (EC.mode() !== 'none') { tt.innerHTML = EC.tipHTML(s); placeTip(tt, e, $('sectorCanvas')); $('hoverLine').textContent = s.hex + ' ' + s.name + ' — click for its markets'; return; }
    tt.innerHTML ='<h4>' + esc(s.name) + ' <span class="hint">' + esc(s.hex) + '</span></h4><div class="sub">' + esc(s.star || '') + ' · ' + nl + ' lane' + (nl === 1 ? '' : 's') + '</div>' +
      '<div class="rows">' + s.worlds.map(function (w) {
        return '<div><span class="l"><i class="pip" style="display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;background:' + (WM.ATM_COL[w.atmosphere] || '#aaa') + '"></i>' + esc(w.name) + (cached(w) || w.generated ? ' <span class="good">●</span>' : '') + '</span><span class="v">' + esc(short(WM.SWN.TECH, w.tech)) + ' · ' + esc(short(WM.SWN.POPULATION, w.population)) + '</span></div>';
      }).join('') + '</div>' +
      (s.worlds[0] && s.worlds[0].tags.length ? '<div class="small muted" style="margin-top:4px">' + s.worlds[0].tags.map(esc).join(' · ') + '</div>' : '') +
      (s.worlds[0] && s.worlds[0].ext && s.worlds[0].ext.subSector ? '<div class="small muted">Subsector ' + esc(s.worlds[0].ext.subSector) + '</div>' : '');
    placeTip(tt, e, $('sectorCanvas'));
    $('hoverLine').textContent = s.hex + ' ' + s.name + ' — click to open, then Simulate a world';
  };
  $('secGen').onclick = useGeneratedSector;
  $('secRand').onclick = function () { $('secSeed').value = Math.random().toString(36).slice(2, 8); useGeneratedSector(); };
  $('secLanes').onchange = function () { sv.showLanes = this.checked; renderMapModes(); sv.draw(); };
  $('secExport').onclick = function () { download(S.sector.name.replace(/\s+/g, '_') + '.json', JSON.stringify(S.sector, null, 1), 'application/json'); };
  $('secImport').onchange = function (e) {
    var f = e.target.files[0]; if (!f) return;
    f.text().then(function (t) { try { importText(t, f.name); } catch (err) { alert('Could not read sector: ' + err.message); } });
    e.target.value = '';
  };
  /* ---------- the Obsidian vault: the default source of the sector ---------- */
  function vaultMsg(t, bad) { var el = $('vaultStatus'); if (!el) return; el.textContent = t; el.classList.toggle('bad', !!bad); }
  function clock() { return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
  function renderVaultPanel(sec) {
    var v = sec.vault, det = $('secVault'), box = $('secVaultNotes'); if (!det) return;
    if (!v) { det.style.display = 'none'; return; }
    det.style.display = '';
    var c = v.counts, h = '<div class="small muted">' + c.systems + ' systems · ' + c.worlds + ' worlds · ' + c.blackHoles + ' black holes · ' + c.factions + ' factions · ' + c.corps + ' corporations · ' + c.hooks + ' campaign hooks' + (c.settlements ? ' · ' + c.settlements + ' settlements' : '') + (c.routes ? ' · ' + c.routes + ' routes' : ' · lanes generated (no routes in the vault)') + '</div>';
    if (v.issues.length) h += '<div class="small bad"><b>Data check</b><br>' + v.issues.map(esc).join('<br>') + '</div>';
    if (v.corps.length) {
      var gs = {}; v.corps.forEach(function (k) { (gs[k.group || k.name] = gs[k.group || k.name] || []).push(k); });
      h += '<details><summary>Corporations (' + v.corps.length + ')</summary>' + Object.keys(gs).map(function (g) { return '<div class="small"><b>' + esc(g) + '</b>: ' + gs[g].map(function (k) { return esc(k.name) + (k.hq ? ' <span class="muted">HQ ' + esc(k.hq) + '</span>' : ''); }).join(', ') + '</div>'; }).join('') + '</details>';
    }
    v.groups.forEach(function (g) {
      h += '<details><summary>' + esc(g.title) + ' (' + g.items.length + ')</summary>' + g.items.map(function (it) { return '<details class="sub"><summary>' + esc(it.title) + '</summary><div class="vnote">' + esc(it.text) + '</div></details>'; }).join('') + '</details>';
    });
    box.innerHTML = h;
  }
  function findWorld(sec, file) { var f = null; sec.systems.forEach(function (s) { s.worlds.forEach(function (w) { if (w.ext && w.ext.file === file) f = w; }); }); return f; }
  // a world is unchanged if none of the fields the simulation reads moved (backlinks and prose do not count)
  function worldSig(w) { var raw = Object.assign({}, w.ext && w.ext.raw || {}); delete raw._backlinks; delete raw['file backlinks']; return JSON.stringify([w.atmosphere, w.temperature, w.biosphere, w.population, w.tech, w.tags, raw]); }
  // read the vault and make its sector current. keep: carry over simulated worlds whose notes did not change, and the selection
  async function loadVault(opts) {
    opts = opts || {};
    var data = await WM.Vault.load(), sec = WM.Vault.sector(data);
    var old = S.sector, oldCache = S.cache.slice(), prevHex = S.sys && S.sys.hex, prevFile = S.world && S.world.ext && S.world.ext.file, reused = [];
    if (opts.keep && old && old.fromVault) sec.systems.forEach(function (s) { s.worlds.forEach(function (w, n) {
      var o = w.ext && findWorld(old, w.ext.file);
      if (o && worldSig(o) === worldSig(w)) { o.ext.factions = w.ext.factions; o.ext.notes = w.ext.notes; o.ext.vaultPath = w.ext.vaultPath; o.ext.raw = w.ext.raw; s.worlds[n] = o; reused.push(o); }
    }); });
    store('wm.source', 'vault');
    showSector(sec, 'read live from the Obsidian vault' + (WM.Vault.mode === 'server' ? '' : ' (folder access)'));
    if (opts.keep) {
      S.cache = oldCache.filter(function (c) { return reused.indexOf(c.world) >= 0; });
      var ns = prevHex && sec.systems.filter(function (s) { return s.hex === prevHex; })[0];
      if (ns) { var nw = prevFile && ns.worlds.filter(function (w) { return w.ext && w.ext.file === prevFile; })[0]; selectSystem(ns); if (nw) { S.sys = ns; openWorld(nw); } }
    }
    var c = sec.vault.counts;
    vaultMsg('Vault “' + data.name + '” · ' + c.worlds + ' worlds, ' + c.factions + ' factions, ' + c.corps + ' corporations · read ' + clock() + (sec.vault.issues.length ? ' · ' + sec.vault.issues.length + ' data issue' + (sec.vault.issues.length > 1 ? 's' : '') : ''), false);
    if ($('vaultLive') && $('vaultLive').checked) WM.Vault.watch(function () { loadVault({ keep: true }).then(function () { setStatus('Vault changed: sector reloaded ' + clock()); }).catch(function (e) { vaultMsg('Vault changed but could not be read: ' + e.message, true); }); }, 4000);
    return sec;
  }
  $('vaultReload').onclick = function () {
    WM.Vault.available().then(function (ok) { if (!ok) throw new Error('no vault found: run python serve.py, or choose the vault folder'); return loadVault({ keep: true }); }).catch(function (e) { vaultMsg(e.message, true); });
  };
  $('vaultPick').onclick = function () {
    if (typeof showDirectoryPicker !== 'function' && !WM.Vault.pending) { vaultMsg('This browser cannot open a folder; run python serve.py instead (it reads the vault for you).', true); return; }
    WM.Vault.pick().then(function () { return loadVault(); }).catch(function (e) { if (e && e.name !== 'AbortError') vaultMsg(e.message, true); });
  };
  $('vaultLive').onchange = function () { if (this.checked) { if (WM.Vault.mode) loadVault({ keep: true }).catch(function () {}); } else WM.Vault.unwatch(); };
  $('secExample').onclick = function () {
    fetch('examples/Sector%20Summary.csv').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
      .then(function (t) { importText(t, 'Sector Summary.csv'); })
      .catch(function (err) { alert('Could not load the example. Run "python serve.py" so the page is served over http. (' + err.message + ')'); });
  };

  /* ---------- planet form ---------- */
  function fillSel(id, table) { $(id).innerHTML = table.map(function (r) { return '<option value="' + r.key + '">' + r.n + '</option>'; }).join(''); }
  fillSel('pAtm', WM.SWN.ATMOSPHERE); fillSel('pTemp', WM.SWN.TEMPERATURE); fillSel('pBio', WM.SWN.BIOSPHERE); fillSel('pPop', WM.SWN.POPULATION); fillSel('pTL', WM.SWN.TECH);
  $('pTagAdd').innerHTML = WM.SWN.TAGS.map(function (t) { return '<option>' + esc(t.n) + '</option>'; }).join('');
  var sliders = { pPlates: 'plates', pSpeed: 'plateSpeed', pLand: 'landFrac', pTilt: 'tilt', pDay: 'dayLength', pEcc: 'eccentricity', pEroIt: 'erosionIters', pEroK: 'erosionStrength', pRiver: 'riverThreshold' };
  Object.keys(sliders).forEach(function (id) {
    var el = $(id); el.oninput = function () { el.nextElementSibling.textContent = el.value; };
  });
  function renderTags() {
    $('tagList').innerHTML = S.P.tags.map(function (t, n) { var tg = WM.SWN.tagByName(t); return '<span class="tag" title="' + esc(tg ? tg.d : '') + '">' + esc(t) + '<b data-rm="' + n + '">×</b></span>'; }).join('');
    $('tagList').querySelectorAll('[data-rm]').forEach(function (b) { b.onclick = function () { S.P.tags.splice(+b.dataset.rm, 1); renderTags(); }; });
  }
  // Worlds Without Number tags, forced into the world
  $('pWwnAdd').innerHTML = ['wilderness', 'ruin', 'community', 'court'].map(function (c) { return '<optgroup label="' + c.charAt(0).toUpperCase() + c.slice(1) + ' tags">' + WM.WWN.cat[c].map(function (t) { return '<option value="' + c + ':' + esc(t.n) + '">' + esc(t.n) + '</option>'; }).join('') + '</optgroup>'; }).join('');
  function renderWwn() {
    S.P.wwnTags = S.P.wwnTags || [];
    $('wwnList').innerHTML = S.P.wwnTags.map(function (k, n) { var p = k.split(':'), tg = WM.WWN.find(p[1], p[0]); return '<span class="tag" title="' + esc(tg ? tg.g : '') + '">' + esc(p[1]) + ' <small>(' + p[0] + ')</small><b data-rw="' + n + '">×</b></span>'; }).join('');
    $('wwnList').querySelectorAll('[data-rw]').forEach(function (b) { b.onclick = function () { S.P.wwnTags.splice(+b.dataset.rw, 1); renderWwn(); }; });
  }
  $('pWwnBtn').onclick = function () { var v = $('pWwnAdd').value; S.P.wwnTags = S.P.wwnTags || []; if (S.P.wwnTags.indexOf(v) < 0) S.P.wwnTags.push(v); renderWwn(); };
  $('pTagBtn').onclick = function () {
    var t = $('pTagAdd').value; if (S.P.tags.indexOf(t) < 0) S.P.tags.push(t); renderTags();
    // a tag that sets the land fraction (Desert World, Oceanic World) moves the slider with it
    WM.Planet.applyWorldRules(S.P);
    if (S.P.fx.landFrac !== undefined) { $('pLand').value = S.P.fx.landFrac; $('pLand').nextElementSibling.textContent = S.P.fx.landFrac; }
  };
  $('pSeedRand').onclick = function () { $('pSeed').value = Math.random().toString(36).slice(2, 9); };
  function loadWorld(w) {
    S.world = w; S.P = WM.Planet.paramsFromWorld(w);
    writeForm(S.P);
  }
  function writeForm(P) {
    $('pName').value = P.name; $('pSeed').value = P.seed; $('pAtm').value = P.atmosphere; $('pTemp').value = P.temperature; $('pBio').value = P.biosphere;
    $('pPop').value = P.population; $('pTL').value = String(P.tech); $('pTidal').checked = P.tidalLock; $('pRes').value = String(P.res); $('pHist').value = P.historyYears || 300;
    $('pRadius').value = P.radius; $('pYear').value = P.year; $('pCoupled').checked = P.coupled;
    var lf = P.landFracTag !== undefined ? P.landFracTag : P.landFrac;
    var vals = { pPlates: P.plates, pSpeed: P.plateSpeed, pLand: lf, pTilt: P.tilt.toFixed(1), pDay: Math.round(P.dayLength), pEcc: P.eccentricity, pEroIt: P.erosionIters, pEroK: P.erosionStrength, pRiver: P.riverThreshold };
    Object.keys(vals).forEach(function (id) { $(id).value = vals[id]; $(id).nextElementSibling.textContent = vals[id]; });
    renderTags();
  }
  function readForm() {
    var P = S.P;
    P.name = $('pName').value; P.seed = $('pSeed').value; P.atmosphere = $('pAtm').value; P.temperature = $('pTemp').value; P.biosphere = $('pBio').value;
    P.population = $('pPop').value; P.tech = parseFloat($('pTL').value); P.tidalLock = $('pTidal').checked; P.res = +$('pRes').value; P.historyYears = WM.clamp(+$('pHist').value || 300, 60, 800);
    P.radius = +$('pRadius').value; P.year = +$('pYear').value; P.coupled = $('pCoupled').checked;
    P.plates = +$('pPlates').value; P.plateSpeed = +$('pSpeed').value; P.tilt = +$('pTilt').value; P.dayLength = +$('pDay').value;
    P.eccentricity = +$('pEcc').value; P.erosionIters = +$('pEroIt').value; P.erosionStrength = +$('pEroK').value; P.riverThreshold = +$('pRiver').value;
    WM.Planet.applyWorldRules(P);
    P.landFrac = +$('pLand').value; P.landFracUserSet = true; // slider always wins (tags pre-fill it)
    if (S.world) { // keep sector entry in sync with edits
      ['name', 'atmosphere', 'temperature', 'biosphere', 'population', 'tech'].forEach(function (k) { S.world[k] = P[k]; });
      S.world.tags = P.tags.slice(); S.world.tidalLock = P.tidalLock; S.world.seed = P.seed;
    }
    return P;
  }
  async function simulate() {
    if (S.busy) return; S.busy = true;
    var P = readForm();
    // the run yields between stages, so the navigator stays live: pin the world and sector this run belongs to,
    // or a world opened mid-run would be handed this world's surface, trade profile and population
    var world = S.world, sector = S.sector;
    $('pGen').disabled = true; $('emptySim').disabled = true;
    try {
      var W = await WM.Planet.generate(P, function (stage, f) { $('pBar').style.width = (f * 100) + '%'; $('pStage').textContent = stage + '…'; });
      if (world && S.sector !== sector) world = null; // the sector was replaced mid-run; nothing left to file this under
      if (world) {
        world.generated = true; sv.draw();
        if (W.economy) { world.economy = { output: W.economy.output, demand: W.economy.demand, gdp: W.economy.gdp, access: W.economy.access }; world.simPop = Math.round(W.totalPop); if (sector) sector._econDirty = true; }
        cachePut({ world: world, P: P, W: W });
        if (WM.SettlementUI && WM.SettlementUI.onPlanet) WM.SettlementUI.onPlanet(world, W); // its towns become settlements, mapped in the background
      }
      if (S.world !== world) { // the user moved on during the run: keep the result in memory, leave their view alone
        buildNav(); crumbs();
        $('pStage').textContent = P.name + ' done in ' + (W.timings.total / 1000).toFixed(1) + ' s (in memory)';
        setStatus(P.name + ' simulated — open it from the navigator');
        EC.renderRail(); EC.logView();
        return;
      }
      S.W = W;
      mv.selected = -1; mv.route = null; mv.setWorld(W); updateLegend(); worldOverview(); $('mapEmpty').classList.add('off'); buildNav(); crumbs();
      EC.renderRail(); EC.logView(); if (sv.sel && sv.sel.system) sv.onSelect(sv.sel); // the market now uses the simulated economy
      if (curTab === 'sheet') buildSheet();
      $('pStage').textContent = 'Done in ' + (W.timings.total / 1000).toFixed(1) + ' s';
      $('pTimings').textContent = Object.keys(W.timings).filter(function (k) { return k !== 'total'; }).map(function (k) { return k + ' ' + W.timings[k] + 'ms'; }).join(' · ');
      setStatus(P.name + ' — ' + WM.fmtNum(W.totalPop) + ' inhabitants');
    } catch (e) { console.error(e); $('pStage').textContent = 'Error: ' + e.message; $('pBar').style.width = '0'; }
    finally { $('pGen').disabled = false; $('emptySim').disabled = false; S.busy = false; }
  }
  $('pGen').onclick = simulate;
  $('emptySim').onclick = function () { simulate(); };

  /* ---------- map ---------- */
  var mv = new WM.MapView($('mapCanvas'));
  WM.mapView = mv; // handy for debugging and scripted tours
  S.mv = mv;
  // a town map link in the inspector opens that settlement on the surface map
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('[data-stopen]') : null; if (!a || !WM.SettlementUI) return;
    e.preventDefault(); WM.SettlementUI.openModel(a.dataset.stopen);
  });
  $('layerSel').innerHTML = WM.Render.LAYERS.map(function (l) { return '<option value="' + l[0] + '">' + l[1] + '</option>'; }).join('');
  $('layerSel').onchange = function () { mv.layer = this.value; mv.rebake(); updateLegend(); };
  $('monthSel').oninput = function () { mv.month = +this.value; $('monthLbl').textContent = mv.month < 0 ? 'Annual' : MONTHS[mv.month]; if (/temperature|precip|satellite/.test(mv.layer)) mv.rebake(); else mv.draw(); };
  // switching projection keeps the place in view and its scale (pixels per radian at the centre)
  $('projBtn').onclick = function () {
    var toGlobe = mv.mode === 'flat', gR = Math.min(mv.cv.width, mv.cv.height) * 0.45, ppr = toGlobe ? mv.flatK().s : gR * mv.zoom;
    var la = toGlobe ? mv.lat0 : mv.rotLat, lo = toGlobe ? mv.lon0 : mv.rotLon;
    mv.mode = toGlobe ? 'globe' : 'flat'; this.textContent = mv.mode === 'flat' ? 'Globe' : 'Flat map';
    mv.lookAt(la, lo, toGlobe ? Math.max(1, ppr / gR) : ppr * 2 * Math.PI / mv.baseW); mv.draw();
  };
  $('fitBtn').onclick = function () { mv.fit(); };
  var OVS = [['rivers', 'Rivers'], ['cities', 'Cities'], ['roads', 'Roads & railways'], ['sealanes', 'Sea & river lanes'], ['airways', 'Air & shuttle links'], ['ports', 'Ports, passes & crossings'], ['borders', 'Borders'], ['labels', 'Labels'], ['wind', 'Wind'], ['ocurrents', 'Ocean currents'], ['deposits', 'Deposits'], ['ruins', 'Ruins & landmarks'], ['sites', 'Perilous & WWN sites'], ['graticule', 'Lat/long'], ['hexes', 'Hex grid']];
  $('ovBox').innerHTML = OVS.map(function (o) { return '<label><input type="checkbox" data-ov="' + o[0] + '"' + (mv.ov[o[0]] ? ' checked' : '') + '>' + o[1] + '</label>'; }).join('');
  $('ovBox').querySelectorAll('[data-ov]').forEach(function (c) { c.onchange = function () { mv.ov[c.dataset.ov] = c.checked; mv.draw(); }; });
  $('pngBtn').onclick = function () { var a = document.createElement('a'); a.href = mv.toDataURL(); a.download = (S.P ? S.P.name : 'world') + '_' + mv.layer + '.png'; a.click(); };
  window.addEventListener('resize', function () { if ($('tab-planet').classList.contains('active')) mv.resize(); if ($('tab-sector').classList.contains('active')) sv.resize(); });

  function updateLegend() {
    if (!S.W) return;
    var L = WM.Render.legend(S.W, mv.layer), h = '<b class="lt">' + WM.Render.LAYERS.filter(function (l) { return l[0] === mv.layer; })[0][1] + '</b>';
    if (L.grad) h += '<div class="grad" style="background:linear-gradient(90deg,' + L.grad.join(',') + ')"></div><div class="gl"><span>' + L.labels[0] + '</span><span>' + L.labels[1] + '</span></div>';
    if (L.items) h += L.items.slice(0, 40).map(function (it) { return '<div><span class="sw" style="background:' + it[1] + '"></span>' + esc(it[0]) + '</div>'; }).join('');
    $('legend').innerHTML = h;
    $('legend').querySelector('.lt').onclick = function () { $('legend').classList.toggle('collapsed'); };
  }

  /* ---------- inspector ---------- */
  function cellInfo(i, full) {
    var W = S.W, g = W.grid, P = W.sim;
    var lat = g.lat[i] / WM.DEG, lon = g.lon[i] / WM.DEG, h = W.elev[i];
    var Tmin = 99, Tmax = -99; for (var m = 0; m < 12; m++) { Tmin = Math.min(Tmin, W.tempM[m][i]); Tmax = Math.max(Tmax, W.tempM[m][i]); }
    var rows = [
      ['Location', Math.abs(lat).toFixed(1) + '°' + (lat >= 0 ? 'N' : 'S') + ' ' + Math.abs(lon).toFixed(1) + '°' + (lon >= 0 ? 'E' : 'W')],
      [h > 0 || !P.hasOceans ? 'Elevation' : 'Depth', Math.round(Math.abs(h)).toLocaleString() + ' m'],
      ['Biome', WM.BIOMES[W.biome[i]].n],
      ['Climate', (W.koppen[i] || '') + ' · ' + W.tempAnn[i].toFixed(1) + ' °C (' + Tmin.toFixed(0) + '…' + Tmax.toFixed(0) + ')'],
      ['Precipitation', Math.round(W.precipAnn[i]) + ' mm/yr']
    ];
    if (W.holdridge && W.holdridge[i] >= 0) rows.push(['Life zone', WM.HOLDRIDGE.names[W.holdridge[i]].n + ' (Holdridge)']);
    if (full) {
      var src = W.bSrc[i], bt = src >= 0 ? W.bType[src] : 0;
      rows.push(['Plate', W.plates[W.plate[i]].name + (W.plates[W.plate[i]].oceanic ? ' (oceanic)' : ' (continental)')]);
      rows.push(['Crust', (W.crust[i] ? 'Continental, ' + W.crustAge[i].toFixed(1) + ' Gyr' : 'Oceanic, ' + Math.round(W.crustAge[i] * 1000) + ' Myr')]);
      if (bt && W.bDist[i] < 600) rows.push(['Nearest boundary', WM.BOUNDARY[bt] + ' (' + Math.round(W.bDist[i]) + ' km)']);
      rows.push(['Bedrock', WM.ROCKS[W.rock[i]].n + ' — ' + WM.ROCKS[W.rock[i]].kind]);
      if (h > 0) { rows.push(['Soil', WM.SOILS[W.soil[i]].n]); rows.push(['Fertility', Math.round(W.fertility[i] * 100) + '%']); }
      rows.push(['NPP', Math.round(W.npp[i]) + ' g/m²/yr']);
      rows.push(['Evapotranspiration', Math.round(W.aet[i]) + ' / ' + Math.round(W.pet[i]) + ' mm (actual/potential)']);
      if (W.river[i]) rows.push(['River', 'Strahler order ' + W.river[i] + ', ~' + Math.round(W.discharge[i]).toLocaleString() + ' m³/s' + (W.navigable && W.navigable[i] ? (W.navigable[i] === 2 ? ' · navigable by sea-going ships' : ' · navigable by barges') : '')]);
      if (W.flood && W.flood[i] > 0.15) rows.push(['Floodplain', W.flood[i] > 0.6 ? 'Severe seasonal flooding' : W.flood[i] > 0.35 ? 'Regular flooding' : 'Occasional floods']);
      if (W.cyclone && W.cyclone[i] > 0.1) rows.push(['Cyclones', W.cyclone[i] > 0.6 ? 'Frequent major storms' : W.cyclone[i] > 0.3 ? 'Seasonal cyclone landfalls' : 'Occasional tropical storms']);
      if (h <= 0 && W.oceanU && P.hasOceans) { var cs = Math.sqrt(W.oceanU[i] * W.oceanU[i] + W.oceanV[i] * W.oceanV[i]); if (cs > 0.05) rows.push(['Ocean current', cs.toFixed(2) + ' m/s toward ' + ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'][Math.round(((Math.atan2(W.oceanV[i], W.oceanU[i]) / Math.PI * 4) + 8)) % 8] + ' · SST anomaly ' + (W.currents[i] > 0 ? '+' : '') + W.currents[i].toFixed(1) + ' °C']); }
      if (W.lake[i]) rows.push(['Water body', ['', 'Freshwater lake', 'Salt lake', 'Salt flat'][W.lake[i]]]);
      if (W.ice[i]) rows.push(['Ice', W.ice[i] === 1 ? 'Sea ice' : 'Glacier / ice sheet']);
      if (W.radiation) rows.push(['Radiation', Math.round(W.radiation[i] * 100) + '% of lethal-dose band']);
      var hz = WM.Hazards ? WM.Hazards.at(W, i, 0.2) : [];
      if (hz.length) rows.push(['Hazards', hz.slice(0, 3).map(function (o) { return o.name.toLowerCase() + (isFinite(o.every) && o.every < 2000 ? ' (a bad one every ~' + o.every + ' yr)' : ''); }).join(' · ')]);
      var TR = W.transport;
      if (TR && TR.terrain && TR.terrain.cls[i]) {
        var tcl = TR.terrain.cls[i], rcl = TR.roadClass[i];
        rows.push(['Going', WM.Transport.TERRAIN_NAMES[tcl] + ' · ' + (WM.Transport.TERRAIN_MPH[tcl] * (rcl ? 2 : 1)) + ' mph on foot' + (TR.terrain.snowM[i] ? ' · deep snow ' + TR.terrain.snowM[i] + ' mo' : '') + (TR.terrain.wetM[i] ? ' · mud ' + TR.terrain.wetM[i] + ' mo' : '')]);
        if (rcl) rows.push(['Road', WM.Transport.RC_NAMES[TR.tl][rcl] + (TR.trafLand[i] > 0 ? ' · ~' + WM.fmtNum(Math.round(TR.trafLand[i])) + ' t/yr' : '')]);
        rows.push(['Encounters', '1 in ' + TR.encounter(i, false) + ' per day / night']);
      } else if (TR && TR.trafWater && TR.trafWater[i] > 0) rows.push(['Shipping lane', '~' + WM.fmtNum(Math.round(TR.trafWater[i])) + ' t/yr · encounters 1 in ' + TR.encounter(i, true)]);
      var work = TR && (TR.works || []).filter(function (w) { return w.cell === i; })[0];
      if (work) rows.push([WORK_KIND[work.kind], work.name + ' · ~' + WM.fmtNum(Math.round(work.traffic)) + ' t/yr · ' + workNote(W, work)]);
      if (TR && TR.terrain && TR.terrain.iceM[i] && !TR.terrain.cls[i]) rows.push(['Ice season', 'Frozen ' + TR.terrain.iceM[i] + ' months a year']);
      if (TR && TR.access && isFinite(TR.access[i]) && (W.elev[i] > 0 || TR.trafWater[i] > 0)) rows.push(['To starport', WM.Transport.fmtTime(TR.access[i]) + ' by freight']);
      rows.push(['Habitability', Math.round(W.habitability[i] * 100) + '%' + (P.domes ? ' (sealed habitats)' : '')]);
      rows.push(['Population', W.pop[i] > 0.5 ? WM.fmtNum(W.pop[i]) + ' (' + (W.pop[i] / g.area[i]).toFixed(1) + '/km²)' : 'uninhabited']);
      if (W.landUse && W.landUse[i] > 0) rows.push(['Land use', WM.LANDUSE[W.landUse[i]].n + (W.cellValue ? ' · output ~' + WM.fmtNum(Math.round(W.cellValue[i] * 1000)) + ' cr/yr' : '')]);
      if (W.owner[i] >= 0) rows.push(['Polity', W.polities[W.owner[i]].name]);
      if (W.pop[i] > 1 && W.culture[i] >= 0) rows.push(['Culture', W.cultures[W.culture[i]].name]);
      var dep = W.deposits.filter(function (d) { return d.cell === i; })[0]; if (dep) rows.push(['Deposit', WM.RESOURCES[dep.type].n + ' (' + Math.round(dep.size * 100) + '% grade)']);
    }
    var city = W.cities.filter(function (c) { return c.cell === i; })[0];
    var html = '<div class="kv">' + rows.map(function (r) { return '<div>' + r[0] + '</div><div>' + esc(r[1]) + '</div>'; }).join('') + '</div>';
    if (city) html = '<div class="card"><h4>' + esc(city.name) + '</h4><div class="sub">' + WM.fmtNum(city.pop) + ' · ' + city.roles.map(esc).join(', ') + '</div>' + (full && city.hazards && city.hazards.length ? '<div class="small">At risk from: ' + city.hazards.map(esc).join(', ').toLowerCase() + '</div>' : '') + (full && isFinite(city.access) ? '<div class="small hint">Freight to the starport: ' + WM.Transport.fmtTime(city.access) + '</div>' : '') + '</div>' + html;
    // the settlements standing on this cell: the town's own map, or one being made
    if (full && WM.Atlas && S.world) {
      var stl = WM.Atlas.at(W, i);
      if (stl.length) html += '<div class="card"><div class="sub">Town map' + (stl.length > 1 ? 's' : '') + '</div>' + stl.map(function (M) { var m = M.ent.map; return '<div><a href="#" data-stopen="' + esc(M.id) + '">' + esc(WM.Settlement.get(M, 'name')) + '</a> <span class="hint">' + (m.W * m.cellM / 1000).toFixed(1) + ' × ' + (m.H * m.cellM / 1000).toFixed(1) + ' km at ' + m.cellM + ' m a square</span></div>'; }).join('') + '</div>';
      else if (city) html += '<div class="card"><div class="sub">Town map</div><div class="hint">' + esc(city.name) + '’s town map is being made in the background.</div></div>';
    }
    var site = W.sites.filter(function (s) { return s.cell === i; })[0];
    if (site && full) html += '<div class="faction pv ' + site.kind + '"><b>' + esc(site.name) + '</b> — ' + site.cat + (site.threat ? ' (' + site.threat + ')' : '') + '<br>' + esc(WM.cap(site.text)) + '</div>';
    var lmk = (W.landmarks || []).filter(function (m) { return m.cell === i; })[0];
    if (lmk && full) html += '<div class="faction"><b>' + esc(lmk.name) + '</b> <span class="hint">(' + esc(lmk.tag) + ')</span><br>' + esc(lmk.text) + '</div>';
    var poi = (W.poi || []).filter(function (s) { return s.cell === i; })[0];
    if (poi && full) html += '<div class="faction pv discovery"><b>' + esc(poi.name) + '</b> — ' + esc(poi.tags.join(' + ')) + '<br>' + esc(poi.text) + '</div>';
    var ruin = W.ruins.filter(function (r) { return r.cell === i; })[0];
    if (ruin && full) html += '<div class="faction"><b>Ruins of ' + esc(ruin.name) + '</b><br><span class="hint">' + (ruin.kind === 'alien ruin' ? 'Alien origin, ' + Math.abs(ruin.abandoned).toLocaleString() + ' years old' : 'Abandoned c. ' + ruin.abandoned) + '</span></div>';
    return html;
  }
  mv.onHover = function (i, e) {
    var tt = $('tooltip');
    if (i < 0 || !S.W) { tt.style.display = 'none'; return; }
    tt.innerHTML = cellInfo(i, false); $('hoverLine').textContent = shortCell(i);
    placeTip(tt, e, $('mapCanvas'));
  };
  $('mapCanvas').addEventListener('mouseleave', function () { $('tooltip').style.display = 'none'; });
  mv.onClick = function (i) {
    if (!S.W) return;
    if (i < 0) { mv.selected = -1; mv.draw(); worldOverview(); return; }
    mv.selected = i; mv.draw(); crumbs();
    $('cellPanel').innerHTML = '<div class="row"><button id="backOv">← World overview</button></div><h3>Cell inspector</h3>' + cellInfo(i, true);
    $('backOv').onclick = function () { mv.selected = -1; mv.draw(); worldOverview(); crumbs(); };
    bindGo($('cellPanel'));
  };
  function worldOverview() {
    var W = S.W, P = W.sim, st = W.stats;
    var alive = W.polities.filter(function (p) { return p.alive && p.popNow > 0; }).sort(function (a, b) { return b.popNow - a.popNow; });
    var maxPop = alive.length ? alive[0].popNow : 1, maxCity = W.cities.length ? W.cities[0].pop : 1;
    var tile = function (k, v, s) { return '<div class="tile"><small>' + k + '</small><b>' + v + '</b>' + (s ? '<span>' + s + '</span>' : '') + '</div>'; };
    var h = '<h3>' + esc(P.name) + '<span class="phx">overview</span></h3>' +
      '<div class="tiles two">' +
      tile('Population', WM.fmtNum(W.totalPop), alive.length + ' polit' + (alive.length === 1 ? 'y' : 'ies') + ' · ' + W.cities.length + ' cities') +
      tile('Mean temp.', st.meanTemp.toFixed(1) + ' °C', Math.round(st.landPrecip) + ' mm/yr on land') +
      tile('Surface', Math.round(st.landFrac * 100) + '% land', Math.round(st.iceFrac * 100) + '% under ice') +
      tile('Size', P.radius.toLocaleString() + ' km', '~' + st.gravity + ' g · day ' + Math.round(P.dayLength) + ' h') +
      '</div>' +
      '<div class="kv" style="margin:6px 0 2px"><div>Relief</div><div>' + Math.round(st.maxH).toLocaleString() + ' m to ' + Math.round(st.minH).toLocaleString() + ' m</div><div>Axial tilt</div><div>' + W.sim.tilt.toFixed(1) + '°' + (P.tidalLock ? ' · tidally locked' : '') + '</div></div>' +
      worldLines(P) + tagsHTML(P.tags) +
      (P.ext ? '<details><summary>Sector record</summary>' + extHTML(P.ext) + '</details>' : '') +
      '<h3>Polities<span class="phx">by population</span></h3>' + (alive.length ? '<div class="rows">' + alive.slice(0, 8).map(function (p) {
        return '<div title="' + esc(p.gov + ' · since ' + p.founded) + '"><span class="l"><span class="sw" style="background:' + p.color + '"></span>' + esc(p.name) + '<br><span class="muted small" style="padding-left:14px">' + esc(p.gov) + ' · since ' + p.founded + '</span></span><span class="share"><span class="bar wide"><i style="width:' + Math.max(2, Math.round(p.popNow / maxPop * 100)) + '%;background:' + p.color + '"></i></span></span><span class="v num" style="min-width:52px">' + WM.fmtNum(p.popNow) + '</span></div>';
      }).join('') + '</div>' + (alive.length > 8 ? '<div class="hint small">+ ' + (alive.length - 8) + ' more in the Dossier</div>' : '') : '<p class="hint">None — the world is empty.</p>') +
      '<h3>Largest cities</h3>' + (W.cities.length ? '<div class="rows">' + W.cities.slice(0, 8).map(function (c) {
        return '<div><span class="l">' + esc(c.name) + ' <span class="muted small">' + c.roles.slice(0, 2).map(esc).join(', ') + '</span></span><span class="share"><span class="bar wide"><i style="width:' + Math.max(2, Math.round(c.pop / maxCity * 100)) + '%"></i></span></span><span class="v num" style="min-width:52px">' + WM.fmtNum(c.pop) + '</span></div>';
      }).join('') + '</div>' : '<p class="hint">None.</p>') +
      worldMarket() + hazardsBrief(W) + plannerHTML(W) + sectorContext() +
      '<h3>Recent history</h3><div class="hist">' + W.history.slice(-5).map(function (e) { return '<div' + (e.disaster ? ' class="bad"' : '') + '><b>' + e.year + '</b><span>' + esc(e.text) + '</span></div>'; }).join('') + '</div>' +
      '<p class="hint" style="margin-top:14px">Click the map to inspect a location. The full write-up is in the Dossier <kbd>3</kbd>.</p>';
    $('cellPanel').innerHTML = h;
    bindPlanner(W); bindGo($('cellPanel')); bindMarkets($('cellPanel'));
  }
  // the current world's market, for the surface view
  function worldMarket() {
    if (!S.sys || !S.world || S.sys.worlds.indexOf(S.world) < 0) return '';
    var b = marketBlock(S.sector.systems.indexOf(S.sys), S.world);
    return b ? '<h3>Market<span class="phx">Suns of Gold</span></h3>' + b : '';
  }

  /* ---------- transport: planner and sheet ---------- */
  var MODE_N = { land: 'overland', ice: 'over the sea ice', sea: 'by sea', river: 'by river', 'grav-water': 'grav over water', transfer: 'transshipment', air: 'by air' };
  function plannerHTML(W) {
    var T = W.transport; if (!T || !W.cities.length) return '';
    var K = T.tech, opts = W.cities.slice(0, 40).map(function (c, n) { return '<option value="' + n + '">' + esc(c.name) + '</option>'; }).join('');
    var profs = [['freight', 'Bulk freight (' + K.land + ')'], ['foot', 'On foot / caravan'], ['mount', 'Riding animals']];
    if (T.tl >= 3) profs.push(['ground', 'Groundcar / ATV']); if (T.tl >= 4) profs.push(['grav', 'Gravcar']); if (T.tl >= 3) profs.push(['flyer', T.tl >= 4 ? 'Gravflyer' : 'Atmoflyer']);
    return '<h3>Transport</h3><div class="small hint">' + esc(K.land) + ' · ' + esc(K.road) + (K.trunk ? ' · ' + esc(K.trunk) : '') + ' · ' + esc(K.water) + (K.air ? ' · ' + esc(K.air) : '') + '</div>' +
      '<div class="small">' + Math.round(T.reach * 100) + '% of the population lives within ' + WM.Transport.fmtTime(T.reachH) + ' of a starport by freight.</div>' +
      '<div class="card"><div class="row"><label>From <select id="rtA">' + opts + '</select></label><label>To <select id="rtB">' + opts + '</select></label></div>' +
      '<label>Travelling <select id="rtP">' + profs.map(function (q) { return '<option value="' + q[0] + '">' + esc(q[1]) + '</option>'; }).join('') + '</select></label>' +
      '<div class="row"><button class="primary" id="rtGo">Plan route</button><button id="rtClr">Clear</button></div><div id="rtOut" class="small"></div></div>';
  }
  function routeHTML(W, r, prof) {
    if (!r) return '<span class="bad">No route for this mode.</span>';
    var legs = r.legs.map(function (l) { return (MODE_N[l.mode] || l.mode) + (l.km ? ' ' + WM.fmtNum(Math.round(l.km)) + ' km' : l.port ? ' at port' : ' over a beach') + (l.hours > 0 ? ' (' + WM.Transport.fmtTime(l.hours) + ')' : ''); }).join(' → ');
    var days = r.hours / 24, h = '<div><b>' + WM.fmtNum(Math.round(r.km)) + ' km</b> in <b>' + WM.Transport.fmtTime(r.hours) + '</b>' + (r.credits && prof === 'freight' ? ' · ~' + WM.fmtNum(Math.round(r.credits)) + ' cr per ton' : '') + (r.stops ? ' · ' + r.stops + ' refuelling stop' + (r.stops > 1 ? 's' : '') : '') + '</div><div class="hint">' + legs + '</div>';
    if (!r.direct) h += '<div>Wandering encounters: 1 in ' + r.die + ' (mostly), checked by day and by night; about <b>' + r.encounters.toFixed(1) + '</b> expected over ' + Math.max(1, Math.round(days)) + ' day' + (days >= 1.5 ? 's' : '') + '.</div>';
    if (r.climb > 300) h += '<div class="hint">Climbs ' + WM.fmtNum(Math.round(r.climb)) + ' m in all; the highest point is ' + WM.fmtNum(Math.round(r.summit)) + ' m.</div>';
    if (r.works && r.works.length) h += '<div>By way of ' + r.works.map(esc).join(', ') + '.</div>';
    if (r.snowMonths) h += '<div class="hint">Deep snow closes or slows parts of the way for up to ' + r.snowMonths + ' months a year.</div>';
    if (r.iceMonths) h += '<div class="hint">' + iceNote(W, r.iceMonths) + '</div>';
    if (r.sites && r.sites.length) h += '<div>Passes near: ' + r.sites.map(esc).join(', ') + '</div>';
    return h;
  }
  // what frozen water means for a voyage depends on whether this world's ships can break ice
  function iceNote(W, months) {
    return W.transport.tl >= WM.Transport.ICEBREAKER_TL ? 'Ice on the water for up to ' + months + ' months a year; ships follow icebreakers, slowly.' : 'The water is frozen and closed to shipping for up to ' + months + ' months a year.';
  }
  var WORK_KIND = { pass: 'Mountain pass', tunnel: 'Summit tunnel', ford: 'Ford', ferry: 'Ferry', bridge: 'Bridge', 'great bridge': 'Great bridge', strait: 'Strait' };
  function workNote(W, w) {
    if (w.kind === 'strait') return w.iceMonths ? 'frozen ' + w.iceMonths + ' months a year' : 'open all year';
    if (w.discharge) return 'river of ~' + WM.fmtNum(Math.round(w.discharge)) + ' m³/s';
    return WM.fmtNum(Math.round(w.elev)) + ' m' + (w.snowMonths ? ', under deep snow ' + w.snowMonths + ' months a year' : '');
  }
  function bindPlanner(W) {
    if (!$('rtGo')) return;
    if (W.cities.length > 1) $('rtB').value = '1';
    $('rtGo').onclick = function () {
      var a = W.cities[+$('rtA').value], b = W.cities[+$('rtB').value], prof = $('rtP').value;
      if (a === b) { $('rtOut').textContent = 'Pick two different cities.'; return; }
      var r = WM.Transport.plan(W, W.sim, a.cell, b.cell, prof);
      mv.route = r ? r.path : null; mv.draw();
      $('rtOut').innerHTML = routeHTML(W, r, prof);
    };
    $('rtClr').onclick = function () { mv.route = null; mv.draw(); $('rtOut').innerHTML = ''; };
  }
  function transportHTML(W) {
    var T = W.transport; if (!T || !W.cities.length) return '';
    var K = T.tech, RN = WM.Transport.RC_NAMES[T.tl];
    var h = '<h2>Transport &amp; routes</h2><p>Freight moves by ' + esc(K.land) + ' off the roads, along ' + esc(K.road) + (K.trunk ? ' and ' + esc(K.trunk) : '') + ', and by ' + esc(K.water) + ' on the water' + (K.air ? '; people and urgent cargo fly by ' + esc(K.air) : '') + '. ' +
      Math.round(T.reach * 100) + '% of the population lives within ' + WM.Transport.fmtTime(T.reachH) + ' of a starport by freight' + (T.fricMod ? ', so offworld traders face +' + T.fricMod + ' Friction hauling goods in from the hinterland' : '') + '.' + (T.remoteSites ? ' ' + T.remoteSites + ' of the Perilous sites lie far beyond the network, in country no route serves.' : '') + '</p>';
    h += '<div class="statblock">' + [3, 2, 1].filter(function (c) { return T.km[c] > 0; }).map(function (c) { return '<div class="stat"><small>' + esc(RN[c]) + '</small>' + WM.fmtNum(Math.round(T.km[c])) + ' km</div>'; }).join('') +
      (T.seaKm ? '<div class="stat"><small>Sea lanes</small>' + WM.fmtNum(Math.round(T.seaKm)) + ' km</div>' : '') + (T.riverKm ? '<div class="stat"><small>River routes</small>' + WM.fmtNum(Math.round(T.riverKm)) + ' km</div>' : '') +
      '<div class="stat"><small>Ports</small>' + T.ports.filter(function (q) { return q.throughput > 0; }).length + '</div></div>';
    if (T.routes.length) h += '<h3 style="color:var(--text)">Principal routes</h3><table><tr><th>Route</th><th>Distance</th><th>Freight</th><th>Cost/t</th><th>Way</th><th>Encounters</th><th>Hazards</th></tr>' + T.routes.slice(0, 14).map(function (r) {
      return '<tr><td>' + esc(W.cities[r.a].name) + ' – ' + esc(W.cities[r.b].name) + '</td><td>' + WM.fmtNum(Math.round(r.km)) + ' km</td><td>' + WM.Transport.fmtTime(r.hours) + '</td><td>' + WM.fmtNum(Math.round(r.credits)) + '</td><td>' + r.modes.map(function (m) { return MODE_N[m] || m; }).join(', ') + (r.transfers ? ' (' + r.transfers + ' transfer' + (r.transfers > 1 ? 's' : '') + ')' : '') + '</td><td>1 in ' + r.die + ' · ~' + r.encounters.toFixed(1) + '</td><td>' + r.sites.map(esc).concat(r.snowMonths ? ['snow ' + r.snowMonths + ' mo'] : [], r.iceMonths ? ['ice ' + r.iceMonths + ' mo'] : []).join('; ') + '</td></tr>';
    }).join('') + '</table><p class="hint small">Encounter odds follow the wandering-encounter checks (one roll by day and one by night): 1 in 6 in dangerous wilds or unrest, 1 in 8 on ordinary roads and wilderness, 1 in 10 on well-policed roads, 1d10 or 1d12 at sea.</p>';
    var pts = T.ports.filter(function (q) { return q.throughput > 0; }).slice(0, 10);
    if (pts.length) h += '<h3 style="color:var(--text)">Ports</h3><table><tr><th>Port</th><th>Kind</th><th>Rank</th><th>Throughput</th><th>Ice</th></tr>' + pts.map(function (q) { return '<tr><td>' + esc(q.name) + '</td><td>' + (q.kind === 'river' ? 'River port' : q.sheltered ? 'Sheltered harbour' : 'Open roadstead') + '</td><td>' + q.rank + '</td><td>' + WM.fmtNum(Math.round(q.throughput)) + ' t/yr</td><td>' + (q.iceMonths ? q.iceMonths + ' mo' : 'ice-free') + '</td></tr>'; }).join('') + '</table>';
    var wk = T.works || [];
    if (wk.length) h += '<h3 style="color:var(--text)">Passes, crossings and straits</h3><table><tr><th>Name</th><th>Kind</th><th>Traffic</th><th>Notes</th></tr>' + wk.map(function (w) { return '<tr><td>' + esc(w.name) + '</td><td>' + WORK_KIND[w.kind] + (w.way ? ' <span class="hint">(' + esc(RN[w.way].toLowerCase()) + ')</span>' : '') + '</td><td>' + WM.fmtNum(Math.round(w.traffic)) + ' t/yr</td><td>' + esc(workNote(W, w)) + '</td></tr>'; }).join('') + '</table><p class="hint small">The places the world\'s freight has to pass. A closed pass, a fallen bridge or a blockaded strait cuts the routes that use it.</p>';
    if (T.air.length) h += '<h3 style="color:var(--text)">Air &amp; shuttle links</h3><table><tr><th>Link</th><th>Craft</th><th>Distance</th><th>Time</th></tr>' + T.air.slice(0, 10).map(function (a) { return '<tr><td>' + esc(W.cities[a.a].name) + ' – ' + esc(W.cities[a.b].name) + '</td><td>' + a.mode + '</td><td>' + WM.fmtNum(Math.round(a.km)) + ' km</td><td>' + WM.Transport.fmtTime(a.hours) + (a.stops ? ' (' + a.stops + ' stop' + (a.stops > 1 ? 's' : '') + ')' : '') + '</td></tr>'; }).join('') + '</table>';
    return h;
  }
  function transportMD(W, L) {
    var T = W.transport; if (!T || !T.routes) return;
    L.push('', '## Transport & routes', '', Math.round(T.reach * 100) + '% of the population lives within ' + WM.Transport.fmtTime(T.reachH) + ' of a starport by freight.', '', '| Route | Distance | Freight time | Cost/t | Way | Encounters |', '|---|---|---|---|---|---|');
    T.routes.slice(0, 14).forEach(function (r) { L.push('| ' + W.cities[r.a].name + ' – ' + W.cities[r.b].name + ' | ' + Math.round(r.km) + ' km | ' + WM.Transport.fmtTime(r.hours) + ' | ' + Math.round(r.credits) + ' | ' + r.modes.map(function (m) { return MODE_N[m] || m; }).join(', ') + ' | 1 in ' + r.die + ' |'); });
    T.ports.filter(function (q) { return q.throughput > 0; }).slice(0, 8).forEach(function (q, n) { if (!n) L.push('', '### Ports', ''); L.push('- **' + q.name + '** — ' + q.rank + ', ' + (q.kind === 'river' ? 'river port' : 'sea port') + ', ' + Math.round(q.throughput) + ' t/yr' + (q.iceMonths ? ', ice-bound ' + q.iceMonths + ' months a year' : '')); });
    (T.works || []).forEach(function (w, n) { if (!n) L.push('', '### Passes, crossings and straits', ''); L.push('- **' + w.name + '** — ' + WORK_KIND[w.kind].toLowerCase() + ', ' + Math.round(w.traffic) + ' t/yr; ' + workNote(W, w)); });
  }

  /* ---------- world sheet ---------- */
  function snapshot(layer, w, ov) {
    var cv = document.createElement('canvas'); cv.width = w; cv.height = w / 2;
    var v = Object.create(WM.MapView.prototype);
    v.cv = cv; v.ctx = cv.getContext('2d'); v.mode = 'flat'; v.zoom = 1; v.lat0 = 0; v.lon0 = 0; v.rotLon = 0; v.rotLat = 0; v.baseW = w; v.dpr = 1; v.month = -1; v.layer = layer; v.selected = -1; v.hexSize = 8;
    v.ov = Object.assign({ rivers: false, cities: false, roads: false, sealanes: false, airways: false, ports: false, borders: false, labels: false, wind: false, deposits: false, ruins: false, sites: false, graticule: false, hexes: false }, ov || {});
    v.syncDetail = true; v.off = document.createElement('canvas'); v.W = S.W; v.rebake();
    return cv.toDataURL('image/png');
  }
  /* ---------- society & economy (sheet) ---------- */
  var STANCE_COL = { 'At war': '#e0483e', Hostile: '#e07040', Rival: '#e0b040', 'Cold war': '#c080e0', Neutral: '#8892a8', Friendly: '#7fc070', Allied: '#4fc27a' };
  function topTrade(E) {
    if (!E) return { ex: [], im: [] };
    var r = WM.TRADE_TYPES.map(function (t) { var o = E.output[t] || 0, d = E.demand[t] || 0; return { t: t, o: o, d: d, r: (o + 1) / (d + 1) }; });
    return { ex: r.filter(function (x) { return x.o > x.d * 1.15 && x.o > 0; }).sort(function (a, b) { return b.r - a.r; }).slice(0, 5), im: r.filter(function (x) { return x.d > x.o * 1.15; }).sort(function (a, b) { return a.r - b.r; }).slice(0, 5) };
  }
  function bar(v) { v = v === undefined ? 0.5 : WM.clamp(v, 0, 1); return '<span class="bar"><i style="width:' + Math.round(v * 100) + '%;background:' + (v < 0.35 ? 'var(--bad)' : v < 0.6 ? 'var(--warn)' : 'var(--good)') + '"></i></span>' + Math.round(v * 100); }
  function societyHTML(W, P, alive) {
    var E = W.economy; if (!E) return '';
    var h = '<h2>Society &amp; economy</h2>';
    var tt = topTrade(E), C = WM.Economy && WM.Economy.CLASSES[E.tradeClass];
    h += '<div class="statblock">' +
      '<div class="stat"><small>Trade class (Suns of Gold)</small>' + esc(E.tradeClass) + '</div>' +
      '<div class="stat"><small>GDP</small>' + WM.fmtNum(E.gdp) + ' cr/yr</div>' +
      '<div class="stat"><small>Per capita</small>' + WM.fmtNum(E.gdpPerCap) + ' cr/yr</div>' +
      '<div class="stat"><small>Labour</small>' + Math.round(E.labour.agriculture * 100) + '% farm · ' + Math.round(E.labour.industry * 100) + '% industry · ' + Math.round(E.labour.services * 100) + '% services</div>' +
      '<div class="stat"><small>Urbanisation</small>' + Math.round(E.urbanFrac * 100) + '%</div>' +
      '<div class="stat"><small>Food self-sufficiency</small>' + Math.round(E.selfSufficiency * 100) + '%</div></div>';
    if (C) h += '<p>' + esc(C.desc) + ' Cheap here: ' + Object.keys(C.mods).filter(function (k) { return C.mods[k] < 0; }).join(', ') + '. Dear here: ' + Object.keys(C.mods).filter(function (k) { return C.mods[k] > 0; }).join(', ') + '.</p>';
    h += '<p><b>Surplus for export:</b> ' + (tt.ex.map(function (x) { return x.t; }).join(', ') || 'none') + '. <b>Needs to import:</b> ' + (tt.im.map(function (x) { return x.t; }).join(', ') || 'nothing') + '.</p>';
    if (E.landShare && E.landShare.length) {
      var landKm = 0; for (var i = 0; i < W.grid.N; i++) if (W.elev[i] > 0) landKm += W.grid.area[i];
      h += '<table><tr><th>Land use</th><th>Area</th><th>Share of land</th></tr>' + E.landShare.map(function (l) { return '<tr><td><span style="color:rgb(' + WM.LANDUSE[l.use].c.join(',') + ')">■</span> ' + WM.LANDUSE[l.use].n + '</td><td>' + WM.fmtNum(Math.round(l.km2)) + ' km²</td><td>' + (l.use === 6 ? '<span class="hint">sea</span>' : (l.km2 / Math.max(1, landKm) * 100).toFixed(1) + '%') + '</td></tr>'; }).join('') + '</table>';
    }
    if (alive.length) {
      h += '<h3 style="color:var(--text)">Polities</h3><table><tr><th>Polity</th><th>GDP</th><th>TL</th><th>Military</th><th>Stability</th><th>Cohesion</th><th>Food</th></tr>' + alive.map(function (p) {
        return '<tr><td><span style="color:' + p.color + '">■</span> ' + esc(p.name) + '</td><td>' + WM.fmtNum(p.gdp || 0) + '</td><td>' + (p.tl !== undefined ? p.tl : '—') + '</td><td>' + WM.fmtNum(Math.round(p.military || 0)) + '</td><td>' + bar(p.stability) + '</td><td>' + bar(p.homogeneity) + '</td><td>' + Math.round((p.foodSecurity || 1) * 100) + '%</td></tr>';
      }).join('') + '</table><p class="hint small">Military is an index of fielded strength from population, tech and regime type. Cohesion is the main culture\'s share of the population.</p>';
      if (alive.length > 1) {
        var A = alive.slice(0, 8);
        h += '<h3 style="color:var(--text)">Relations</h3><table><tr><th></th>' + A.map(function (p) { return '<th style="color:' + p.color + '">' + esc(p.name.split(' ').slice(-1)[0]) + '</th>'; }).join('') + '</tr>' + A.map(function (p) {
          return '<tr><td style="color:' + p.color + '">' + esc(p.name) + '</td>' + A.map(function (q) { var s = p === q ? '' : (p.relations || {})[q.id] || '—'; return '<td style="color:' + (STANCE_COL[s] || 'inherit') + '">' + s + '</td>'; }).join('') + '</tr>';
        }).join('') + '</table>';
      }
    }
    if (W.wars && W.wars.length) h += '<h3 style="color:var(--text)">Wars</h3><p>' + W.wars.slice(-12).map(function (w) { return '<b>' + w.year + '</b> ' + esc(w.name) + (w.decisive ? ' (decisive)' : '') + (w.cause ? ' <span class="hint">(' + esc(w.cause) + (w.outcome ? ', ' + esc(w.outcome) : '') + ')</span>' : ''); }).join(' · ') + '</p>';
    if (W.religions && W.religions.length) {
      h += '<h3 style="color:var(--text)">Religion</h3><table><tr><th>Faith</th><th>Adherents</th><th>Roots</th><th>Leadership</th><th>History</th></tr>' + W.religions.map(function (r) { return '<tr><td>' + esc(r.name) + '</td><td>' + WM.fmtNum(r.adherents) + '</td><td>' + esc(r.origin) + '</td><td>' + esc(r.leadership) + '</td><td>' + esc(WM.cap(r.evolution)) + '.</td></tr>'; }).join('') + '</table>';
      if (W.religions.secular) h += '<p class="hint">About ' + WM.fmtNum(W.religions.secular) + ' people are secular or unaffiliated.</p>';
    }
    return h;
  }
  function societyMD(W, L) {
    var E = W.economy; if (!E) return;
    var tt = topTrade(E);
    L.push('', '## Society & economy', '', '- **Trade class:** ' + E.tradeClass, '- **GDP:** ' + WM.fmtNum(E.gdp) + ' cr/yr (' + WM.fmtNum(E.gdpPerCap) + ' per capita)', '- **Labour:** ' + Math.round(E.labour.agriculture * 100) + '% agriculture, ' + Math.round(E.labour.industry * 100) + '% industry, ' + Math.round(E.labour.services * 100) + '% services', '- **Urbanisation:** ' + Math.round(E.urbanFrac * 100) + '% · **Food self-sufficiency:** ' + Math.round(E.selfSufficiency * 100) + '%', '- **Exports:** ' + (tt.ex.map(function (x) { return x.t; }).join(', ') || 'none') + ' · **Imports:** ' + (tt.im.map(function (x) { return x.t; }).join(', ') || 'none'));
    if (W.religions && W.religions.length) { L.push('', '### Religion', ''); W.religions.forEach(function (r) { L.push('- **' + r.name + '** — ' + WM.fmtNum(r.adherents) + ' adherents; ' + r.origin + ' roots, led by ' + r.leadership + '; ' + r.evolution + '.'); }); }
    var alive = W.polities.filter(function (p) { return p.alive && p.popNow > 0; });
    if (alive.length > 1) { L.push('', '### Relations', ''); alive.forEach(function (p, i) { alive.slice(i + 1).forEach(function (q) { L.push('- ' + p.name + ' ↔ ' + q.name + ': ' + ((p.relations || {})[q.id] || 'Neutral')); }); }); }
  }

  // The dossier renders seven maps, so it is built once per world and kept until the world or its sector changes.
  var sheetOf = null;
  function buildSheet() {
    if (sheetOf === S.W) return;
    var W = S.W, P = W.sim, st = W.stats, g = W.grid;
    var atm = WM.SWN.find(WM.SWN.ATMOSPHERE, P.atmosphere), tmp = WM.SWN.find(WM.SWN.TEMPERATURE, P.temperature), bio = WM.SWN.find(WM.SWN.BIOSPHERE, P.biosphere), pop = WM.SWN.find(WM.SWN.POPULATION, P.population), tl = WM.SWN.find(WM.SWN.TECH, P.tech);
    var alive = W.polities.filter(function (p) { return p.alive && p.popNow > 0; }).sort(function (a, b) { return b.popNow - a.popNow; });
    var fallen = W.polities.filter(function (p) { return !p.alive; });
    var h = '<h1>' + esc(P.name) + '</h1><p class="hint">' + (S.world && S.world.star ? esc(S.world.star) + ' · ' : '') + 'Seed “' + esc(P.seed) + '” · simulated at ' + g.W + '×' + g.H + '</p>';
    h += '<div class="statblock">' + [['Atmosphere', atm.n, atm.note], ['Temperature', tmp.n, st.meanTemp.toFixed(1) + ' °C global mean'], ['Biosphere', bio.n, Math.round(st.forestFrac * 100) + '% of land forested'], ['Population', pop.n, WM.fmtNum(W.totalPop)], ['Tech level', tl.n, tl.note], ['Physical', P.radius.toLocaleString() + ' km radius', '~' + st.gravity + ' g · ' + Math.round(st.landFrac * 100) + '% land · tilt ' + W.sim.tilt.toFixed(0) + '°']].map(function (s) { return '<div class="stat"><small>' + s[0] + '</small><b>' + esc(s[1]) + '</b><br><span class="hint">' + esc(s[2]) + '</span></div>'; }).join('') + '</div>';
    h += sectorSheet();
    if (P.ext) h += '<h2>Sector record</h2><table>' + extRows(P.ext).map(function (x) { return '<tr><th style="width:180px">' + esc(x[0]) + '</th><td>' + esc(x[1]) + '</td></tr>'; }).join('') + '</table>';
    h += '<h2>World tags</h2>' + P.tags.map(function (t) { var tg = WM.SWN.tagByName(t); return '<p><b>' + esc(t) + '.</b> ' + esc(tg ? tg.d : '') + '</p>'; }).join('');
    var fig = function (layer, w, ov, cap) { return '<figure><img class="map" alt="' + cap + '" src="' + snapshot(layer, w, ov) + '"><figcaption>' + cap + '</figcaption></figure>'; };
    h += '<h2>Maps</h2>' + fig('satellite', 1600, { rivers: true, cities: true, roads: true, sealanes: true, ports: true, borders: true, labels: true }, 'Satellite view with settlements and routes') +
      '<div class="maps">' + fig('political', 800, { borders: true, cities: true }, 'Political') + fig('koppen', 800, null, 'Köppen climate') + fig('plates', 800, null, 'Tectonic plates') +
      fig('precip', 800, { rivers: true }, 'Precipitation and rivers') + fig('hazardkind', 800, { cities: true }, 'Dominant hazard') + fig('access', 800, { roads: true, sealanes: true, cities: true }, 'Travel time to the starport') + '</div>';
    // geography
    var byType = function (t) { return W.features.filter(function (f) { return f.type === t; }); };
    h += '<h2>Geography</h2><p>' + esc(P.name) + ' is ' + (P.hasOceans ? (st.landFrac < 0.1 ? 'an ocean world, its land scattered in archipelagos' : st.landFrac > 0.6 ? 'a dry, continental world' : 'a world of ' + byType('Continent').length + ' continent' + (byType('Continent').length === 1 ? '' : 's') + ' and ' + byType('Ocean').length + ' great ocean' + (byType('Ocean').length === 1 ? '' : 's')) : 'a world without open seas') + '. ' + W.plates.length + ' tectonic plates shape it. The highest summit reaches ' + Math.round(st.maxH).toLocaleString() + ' m and the deepest trench ' + Math.round(-st.minH).toLocaleString() + ' m.</p>';
    h += '<table><tr><th>Feature</th><th>Type</th><th>Notes</th></tr>' + W.features.map(function (f) {
      var note = f.area ? Math.round(f.area).toLocaleString() + ' km²' : '';
      if (f.maxH && f.type === 'Mountains') note += ' · highest peak ' + esc(f.peakName) + ', ' + Math.round(f.maxH).toLocaleString() + ' m';
      if (f.q) note += ' · discharge ~' + Math.round(f.q).toLocaleString() + ' m³/s';
      return '<tr><td>' + esc(f.name) + '</td><td>' + f.type + '</td><td>' + note + '</td></tr>';
    }).join('') + '</table>';
    // tectonics summary
    var bcount = {}; for (var i = 0; i < g.N; i++) if (W.bType[i]) bcount[W.bType[i]] = (bcount[W.bType[i]] || 0) + 1;
    h += '<h3 style="color:var(--text)">Tectonics</h3><p>Boundary settings: ' + Object.keys(bcount).sort(function (a, b) { return bcount[b] - bcount[a]; }).map(function (b) { return WM.BOUNDARY[b].toLowerCase() + 's'; }).join(', ') + '. ' + W.hotspots.length + ' mantle hotspots have built volcanic chains.' + (P.freakGeology ? ' The geology is wildly exaggerated (Freak Geology).' : '') + (P.seismic ? ' Fast-moving plates keep the crust seismically restless.' : '') + '</p>';
    // climate
    var kc = {}; for (i = 0; i < g.N; i++) if (W.elev[i] > 0 || !P.hasOceans) kc[W.koppen[i]] = (kc[W.koppen[i]] || 0) + g.area[i];
    var ktop = Object.keys(kc).sort(function (a, b) { return kc[b] - kc[a]; }).slice(0, 6);
    h += '<h2>Climate & biomes</h2><p>Mean surface temperature is ' + st.meanTemp.toFixed(1) + ' °C. Land averages ' + Math.round(st.landPrecip) + ' mm of precipitation a year, and ' + Math.round(st.iceFrac * 100) + '% of the surface is under ice. ' + (P.tidalLock ? 'Because the world is tidally locked, a permanent dayside faces the star and the far side is in eternal night. ' : '') + 'The dominant Köppen climates are ' + ktop.map(function (k) { return k + ' (' + Math.round(kc[k] / (st.landFrac * st.area) * 100) + '%)'; }).join(', ') + '.</p>';
    h += '<table><tr><th>Biome</th><th>Share of land</th></tr>' + st.biomeShare.slice(0, 12).map(function (b) { return '<tr><td>' + WM.BIOMES[b.b].n + '</td><td>' + (b.f * 100).toFixed(1) + '%</td></tr>'; }).join('') + '</table>';
    h += hazardsSheet(W);
    // resources
    var dc = {}; W.deposits.forEach(function (d) { dc[d.type] = (dc[d.type] || 0) + 1; });
    h += '<h2>Geology & resources</h2><p>' + Object.keys(dc).sort(function (a, b) { return dc[b] - dc[a]; }).map(function (k) { return WM.RESOURCES[k].n + ' (' + dc[k] + ' sites)'; }).join(', ') + (W.deposits.length ? '.' : 'No significant deposits were found.') + '</p>';
    // civilization
    var pfS = W.planetfall && (W.settlements || []).filter(function (s) { return s.cell === W.planetfall.cell; })[0], fds = (W.founders || []).filter(function (f) { return !f.planetfall; }), lastF = fds.reduce(function (a, f) { return Math.max(a, f.year); }, 0);
    h += '<h2>Civilization</h2><p>' + (pop.alien ? 'An alien civilization rose here around ' + W.founded + '.' : 'Planetfall in ' + W.founded + (pfS ? ' at ' + esc(pfS.name) : '') + '.' + (fds.length ? ' The survey opened ' + fds.length + ' more colony site' + (fds.length === 1 ? '' : 's') + ', the last in ' + lastF + '.' : '')) + ' Today ' + WM.fmtNum(W.totalPop) + ' people live here' + (P.domes ? ', almost all in sealed habitats' : '') + '. They are divided among ' + alive.length + ' polit' + (alive.length === 1 ? 'y' : 'ies') + ' and ' + W.cultures.length + ' culture' + (W.cultures.length === 1 ? '' : 's') + '.</p>';
    if (alive.length) h += '<table><tr><th>Polity</th><th>Government</th><th>Population</th><th>Capital</th><th>Founded</th></tr>' + alive.map(function (p) { return '<tr><td><span style="color:' + p.color + '">■</span> ' + esc(p.name) + '</td><td>' + esc(p.gov) + '</td><td>' + WM.fmtNum(p.popNow) + '</td><td>' + esc(p.capitalCity ? p.capitalCity.name : '—') + '</td><td>' + p.founded + '</td></tr>'; }).join('') + '</table>';
    h += societyHTML(W, P, alive);
    if (fallen.length) h += '<p class="hint">Fallen states: ' + fallen.map(function (p) { return esc(p.name) + ' (' + p.founded + '–' + (p.fell || '?') + ')'; }).join('; ') + '</p>';
    if (W.cities.length) h += '<h3 style="color:var(--text)">Cities</h3><table><tr><th>City</th><th>Population</th><th>Roles</th><th>Polity</th></tr>' + W.cities.slice(0, 25).map(function (c) { return '<tr><td>' + esc(c.name) + '</td><td>' + WM.fmtNum(c.pop) + '</td><td>' + c.roles.map(esc).join(', ') + '</td><td>' + (c.owner >= 0 ? esc(W.polities[c.owner].name) : '<span class="hint">independent</span>') + '</td></tr>'; }).join('') + '</table>';
    if (W.landmarks && W.landmarks.length) h += '<h3 style="color:var(--text)">Landmarks of the world tags</h3><p>' + W.landmarks.map(function (m) { return '<b>' + esc(m.name) + '</b> <span class="hint">(' + esc(m.tag) + ')</span>: ' + esc(m.text); }).join('<br>') + '</p>';
    if (W.ruins.length) h += '<h3 style="color:var(--text)">Ruins</h3><p>' + W.ruins.slice(0, 20).map(function (r) { return esc(r.name) + ' <span class="hint">(' + (r.kind === 'alien ruin' ? 'alien, ' + Math.abs(r.abandoned).toLocaleString() + ' yrs' : 'abandoned ' + r.abandoned) + ')</span>'; }).join(' · ') + '</p>';
    h += transportHTML(W);
    if (W.founders && W.founders.length) h += '<h2>Founding</h2><table><tr><th>Landing</th><th>Year</th><th>Patron</th><th>Purpose</th><th>First government</th></tr>' + W.founders.map(function (f) { var c = W.cities.filter(function (q) { return W.grid.gc(q.cell, f.cell) < 300; })[0]; return '<tr><td>' + esc(c ? c.name : 'near ' + WM.Civ.nearestCityName(W.cities, W.grid, f.cell)) + '</td><td>' + f.year + '</td><td>' + esc(WM.cap(f.patron)) + '</td><td>' + esc(WM.cap(f.purpose)) + '</td><td>' + esc(f.gov) + '</td></tr>'; }).join('') + '</table>';
    h += settlementHTML(W);
    h += '<h2>History</h2><div class="timeline">' + W.history.map(function (e) { return '<div' + (e.disaster ? ' class="dis"' : '') + '><b>' + e.year + '</b>' + esc(e.text) + '</div>'; }).join('') + '</div>';
    h += worldTagsHTML(W);
    h += '<h2>Factions</h2>' + W.factions.map(factionHTML).join('');
    h += '<h2>Perilous exploration</h2><p><i>' + esc(W.perilous.impression) + '</i></p><table><tr><th>#</th><th>Site</th><th>Type</th><th>Details</th><th>Where</th></tr>' + W.sites.map(function (s, n) { var la = g.lat[s.cell] / WM.DEG, lo = g.lon[s.cell] / WM.DEG; return '<tr><td>' + (n + 1) + '</td><td>' + esc(s.name) + '</td><td>' + (s.kind === 'danger' ? '⚠ ' : '✦ ') + s.cat + (s.threat ? ' (' + s.threat + ')' : '') + '</td><td>' + esc(WM.cap(s.text)) + '</td><td>' + Math.abs(la).toFixed(0) + (la >= 0 ? 'N ' : 'S ') + Math.abs(lo).toFixed(0) + (lo >= 0 ? 'E' : 'W') + ' · ' + WM.BIOMES[W.biome[s.cell]].n + '</td></tr>'; }).join('') + '</table>';
    h += '<h3 style="color:var(--text)">Questions for the GM</h3><ul>' + W.perilous.questions.map(function (q) { return '<li>' + esc(q) + '</li>'; }).join('') + '</ul>';
    $('sheet').innerHTML = h;
    var toc = [];
    $('sheet').querySelectorAll('h2').forEach(function (el, n) { el.id = 'sec' + n; toc.push('<a data-sec="' + n + '">' + esc(el.textContent) + '</a>'); });
    $('sheetToc').innerHTML = toc.join('');
    $('sheetToc').querySelectorAll('[data-sec]').forEach(function (a) { a.onclick = function () { $('sec' + a.dataset.sec).scrollIntoView({ behavior: 'smooth' }); }; });
    alignNumbers($('sheet')); tocSpy();
    sheetOf = W;
  }

  /* ---------- settlement society: towns, faiths, plagues, rulers, population curve ---------- */
  function popChartSVG(tr) {
    if (!tr || tr.length < 3) return '';
    var w = 560, h = 120, x0 = tr[0].year, x1 = tr[tr.length - 1].year, mx = 0; tr.forEach(function (p) { mx = Math.max(mx, p.pop); }); if (!mx) return '';
    var pts = tr.map(function (p) { return (8 + (p.year - x0) / Math.max(1, x1 - x0) * (w - 16)).toFixed(1) + ',' + (h - 14 - p.pop / mx * (h - 26)).toFixed(1); }).join(' ');
    return '<svg viewBox="0 0 ' + w + ' ' + h + '" style="width:100%;max-width:640px;height:auto" role="img" aria-label="Population over time"><polyline points="' + pts + '" fill="none" stroke="currentColor" stroke-width="2"/><text x="8" y="' + (h - 2) + '" font-size="10" fill="currentColor">' + x0 + '</text><text x="' + (w - 8) + '" y="' + (h - 2) + '" font-size="10" text-anchor="end" fill="currentColor">' + x1 + '</text><text x="8" y="10" font-size="10" fill="currentColor">' + WM.fmtNum(mx) + ' (simulated peak, before scaling to the SWN class)</text></svg>';
  }
  function faithShares(W) {
    var tot = 0, by = {}; (W.settlements || []).forEach(function (s) { if (!s.alive) return; var n = s.urb + s.rural; tot += n; if (s.faith >= 0) by[s.faith] = (by[s.faith] || 0) + n; });
    return { tot: tot, by: by };
  }
  function settlementHTML(W) {
    var set = (W.settlements || []).filter(function (s) { return s.alive; }), h = '';
    if (!set.length && !(W.faiths || []).length) return '';
    h += '<h2>Settlement society</h2>';
    h += popChartSVG(W.popTrace);
    var dd = W.famineDeaths;
    if (dd && typeof dd === 'object') h += '<p class="hint">Simulated deaths over the centuries (before scaling): ' + WM.fmtNum(dd.famine || 0) + ' to famine, ' + WM.fmtNum(dd.plague || 0) + ' to plague, ' + WM.fmtNum(dd.war || 0) + ' on the battlefield. Each is recorded in the history below.</p>';
    if (set.length) {
      var top = set.slice().sort(function (a, b) { return (b.urb + b.rural) - (a.urb + a.rural); }).slice(0, 15);
      h += '<h3 style="color:var(--text)">Leading towns</h3><table><tr><th>Town</th><th>Founded</th><th>Faith</th><th>Trade</th><th>Unrest</th><th>Institutions</th><th>Polity</th></tr>' + top.map(function (s) {
        var f = s.faith >= 0 && W.faiths[s.faith] ? W.faiths[s.faith].name : '—', ins = Object.keys(s.inst || {}).map(function (k) { return k; }).join(', ') || '—';
        return '<tr><td>' + esc(s.name) + (s.flags.port ? ' ⚓' : '') + (s.flags.mine ? ' ⛏' : '') + '</td><td>' + s.founded + '</td><td>' + esc(f) + '</td><td>' + Math.round(s.trade * 100) + '%</td><td>' + Math.round(s.unrest * 100) + '%</td><td>' + esc(ins) + '</td><td>' + (s.owner >= 0 && W.polities[s.owner] ? esc(W.polities[s.owner].name) : '<span class="hint">independent</span>') + '</td></tr>';
      }).join('') + '</table>';
    }
    var fs2 = faithShares(W), fl = (W.faiths || []).filter(function (f) { return fs2.by[f.id] > 0; }).sort(function (a, b) { return fs2.by[b.id] - fs2.by[a.id]; });
    if (fl.length) h += '<h3 style="color:var(--text)">Faiths</h3><table><tr><th>Faith</th><th>Kind</th><th>Founded</th><th>Holy city</th><th>Share of people</th></tr>' + fl.map(function (f) {
      var hs = W.settlements[f.holy]; return '<tr><td>' + esc(f.name) + (f.parent >= 0 && W.faiths[f.parent] ? ' <span class="hint">(schism of ' + esc(W.faiths[f.parent].name) + ')</span>' : '') + '</td><td>' + esc(f.k ? f.k.n : f.kind) + '</td><td>' + f.founded + '</td><td>' + (hs ? esc(hs.name) : '—') + '</td><td>' + Math.round(fs2.by[f.id] / Math.max(1, fs2.tot) * 100) + '%</td></tr>';
    }).join('') + '</table>';
    var ep = W.epidemics || [];
    if (ep.length) h += '<h3 style="color:var(--text)">Epidemics</h3><table><tr><th>Outbreak</th><th>Year</th><th>Origin</th><th>Towns hit</th><th>Dead (simulated)</th></tr>' + ep.map(function (e) { var o = W.settlements[e.origin]; return '<tr><td>' + esc(e.name) + '</td><td>' + e.year + '</td><td>' + (o ? esc(o.name) : '—') + '</td><td>' + (e.hit ? e.hit.length : 0) + '</td><td>' + WM.fmtNum(e.deaths) + '</td></tr>'; }).join('') + '</table>';
    var rulers = [];
    W.polities.forEach(function (p) { if (p.rulers && p.rulers.length) rulers.push('<b>' + esc(p.name) + '</b> <span class="hint">(' + p.rulers.length + ' rulers)</span>: ' + p.rulers.slice(-6).map(function (r) { return esc(r.name) + ' ' + r.from + (r.to ? '–' + r.to : '–') + (r.why && r.why !== 'succeeded' ? ' <span class="hint">(' + esc(r.why) + ')</span>' : ''); }).join(', ')); });
    if (rulers.length) h += '<h3 style="color:var(--text)">Rulers</h3><p>' + rulers.join('<br>') + '</p>';
    return h;
  }
  function settlementMD(W, L) {
    var set = (W.settlements || []).filter(function (s) { return s.alive; }); if (!set.length) return;
    L.push('', '## Settlement society', '');
    set.slice().sort(function (a, b) { return (b.urb + b.rural) - (a.urb + a.rural); }).slice(0, 15).forEach(function (s) { var f = s.faith >= 0 && W.faiths[s.faith] ? W.faiths[s.faith].name : 'no faith'; L.push('- **' + s.name + '** (founded ' + s.founded + ', ' + f + ', trade ' + Math.round(s.trade * 100) + '%, institutions: ' + (Object.keys(s.inst || {}).join(', ') || 'none') + ')'); });
    var fs2 = faithShares(W); (W.faiths || []).filter(function (f) { return fs2.by[f.id] > 0; }).forEach(function (f) { L.push('- Faith: **' + f.name + '** (' + (f.k ? f.k.n : f.kind) + ', ' + f.founded + ') ' + Math.round(fs2.by[f.id] / Math.max(1, fs2.tot) * 100) + '%'); });
    (W.epidemics || []).forEach(function (e) { L.push('- Epidemic: **' + e.name + '** ' + e.year + ', ' + (e.hit ? e.hit.length : 0) + ' towns hit'); });
  }
  // right-align table columns whose cells are mostly figures, so magnitudes line up
  var NUMCELL = /^[~≈+−\-]?\s?[\d.,]+\s?(%|k|M|B|bn|km|km²|t|t\/yr|cr|cr\/yr|m|mm|yr|years?)?$/;
  function alignNumbers(root) {
    root.querySelectorAll('table').forEach(function (t) {
      var rows = Array.prototype.slice.call(t.rows); if (rows.length < 2) return;
      var nc = rows[0].cells.length;
      for (var c = 1; c < nc; c++) {
        var n = 0, tot = 0;
        rows.slice(1).forEach(function (r) { var cell = r.cells[c]; if (!cell) return; var x = cell.textContent.trim(); if (!x || x === '—') return; tot++; if (NUMCELL.test(x)) n++; });
        if (tot && n / tot >= 0.8) rows.forEach(function (r) { if (r.cells[c]) r.cells[c].classList.add('num'); });
      }
    });
  }
  var tocBound = false;
  function tocSpy() {
    var host = $('tab-sheet');
    function upd() {
      var hs = $('sheet').querySelectorAll('h2'), cur = -1, top = host.getBoundingClientRect().top + 80;
      hs.forEach(function (el, n) { if (el.getBoundingClientRect().top <= top) cur = n; });
      $('sheetToc').querySelectorAll('[data-sec]').forEach(function (a) { var on = +a.dataset.sec === cur; a.classList.toggle('on', on); if (on && a.scrollIntoView) { var tr = $('sheetToc'); if (a.offsetLeft < tr.scrollLeft || a.offsetLeft + a.offsetWidth > tr.scrollLeft + tr.clientWidth) tr.scrollLeft = a.offsetLeft - 20; } });
    }
    if (!tocBound) { host.addEventListener('scroll', upd, { passive: true }); tocBound = true; }
    upd();
  }
  function sheetMarkdown() {
    var W = S.W, P = W.sim, st = W.stats, L = [];
    L.push('# ' + P.name, '');
    L.push('| Atmosphere | Temperature | Biosphere | Population | Tech |', '|---|---|---|---|---|');
    L.push('| ' + [WM.SWN.find(WM.SWN.ATMOSPHERE, P.atmosphere).n, WM.SWN.find(WM.SWN.TEMPERATURE, P.temperature).n, WM.SWN.find(WM.SWN.BIOSPHERE, P.biosphere).n, WM.SWN.find(WM.SWN.POPULATION, P.population).n + ' (' + WM.fmtNum(W.totalPop) + ')', WM.SWN.find(WM.SWN.TECH, P.tech).n].join(' | ') + ' |', '');
    L.push('**Tags:** ' + P.tags.join(', '), '');
    P.tags.forEach(function (t) { var tg = WM.SWN.tagByName(t); L.push('- **' + t + '** — ' + (tg ? tg.d : '')); });
    L.push('', '## Physical', '', '- Radius ' + P.radius + ' km, ~' + st.gravity + ' g, tilt ' + W.sim.tilt.toFixed(1) + '°, day ' + Math.round(P.dayLength) + ' h', '- ' + Math.round(st.landFrac * 100) + '% land, ' + Math.round(st.iceFrac * 100) + '% ice, mean ' + st.meanTemp.toFixed(1) + ' °C, land rainfall ' + Math.round(st.landPrecip) + ' mm/yr');
    L.push('', '## Geography', '');
    W.features.forEach(function (f) { L.push('- **' + f.name + '** (' + f.type + ')' + (f.maxH && f.type === 'Mountains' ? ' — ' + f.peakName + ' ' + Math.round(f.maxH) + ' m' : '')); });
    L.push('', '## Biomes', ''); st.biomeShare.slice(0, 10).forEach(function (b) { L.push('- ' + WM.BIOMES[b.b].n + ': ' + (b.f * 100).toFixed(1) + '%'); });
    L.push('', '## Polities', '', '| Polity | Government | Population | Founded |', '|---|---|---|---|');
    W.polities.filter(function (p) { return p.alive && p.popNow > 0; }).forEach(function (p) { L.push('| ' + p.name + ' | ' + p.gov + ' | ' + WM.fmtNum(p.popNow) + ' | ' + p.founded + ' |'); });
    societyMD(W, L); hazardsMD(W, L); transportMD(W, L); settlementMD(W, L);
    L.push('', '## Cities', ''); W.cities.slice(0, 20).forEach(function (c) { L.push('- **' + c.name + '** — ' + WM.fmtNum(c.pop) + '; ' + c.roles.join(', ')); });
    L.push('', '## History', ''); W.history.forEach(function (e) { L.push('- **' + e.year + '** ' + e.text); });
    L.push('', '## Factions', ''); W.factions.forEach(function (f) { L.push('- **' + f.name + '** (' + f.tag + ') F' + f.force + ' C' + f.cunning + ' W' + f.wealth + ' HP ' + f.hp + ' — Goal: ' + f.goal + '. Assets: ' + f.assets.join(', ')); });
    L.push('', '## Perilous sites', '', '_' + W.perilous.impression + '_', '');
    W.sites.forEach(function (s, n) { L.push((n + 1) + '. **' + s.name + '** — ' + s.cat + (s.threat ? ' (' + s.threat + ')' : '') + ': ' + s.text + ' [' + WM.BIOMES[W.biome[s.cell]].n + ']'); });
    L.push('', '### Questions', ''); W.perilous.questions.forEach(function (q) { L.push('- ' + q); });
    return L.join('\n');
  }
  function download(name, text, type) { var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type })); a.download = name; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000); }
  $('mdBtn').onclick = function () { if (S.W) download(S.W.sim.name + '.md', sheetMarkdown(), 'text/markdown'); };
  $('obsBtn').onclick = function () {
    if (!S.W) return;
    var e = S.W.sim.ext, md = sheetMarkdown().replace(/^# .*\n/, '');
    if (e) md = '**System:** [[' + e.system + ' (S)]]' + (e.factions.length ? ' · **Links:** ' + e.factions.map(function (l) { return '[[' + l.path.replace(/\.md$/, '') + '|' + l.name + ']]'; }).join(', ') : '') + '\n' + md;
    download((e && e.file ? e.file : S.W.sim.name) + '.md', WM.Import.obsidianNote(S.W, S.world, md), 'text/markdown');
  };
  $('jsonBtn').onclick = function () {
    if (!S.W) return; var W = S.W;
    var P = Object.assign({}, W.sim); delete P.fx;
    download(W.sim.name + '.json', JSON.stringify({ params: P, stats: W.stats, features: W.features, polities: W.polities.map(function (p) { return { name: p.name, gov: p.gov, founded: p.founded, fell: p.fell, alive: p.alive, population: p.popNow }; }), cities: W.cities.map(function (c) { return { name: c.name, pop: Math.round(c.pop), roles: c.roles, lat: W.grid.lat[c.cell] / WM.DEG, lon: W.grid.lon[c.cell] / WM.DEG }; }), history: W.history, factions: W.factions, sites: W.sites }, null, 1), 'application/json');
  };


  /* ---------- navigator ---------- */
  var navRows = [], navKb = -1;
  function cached(w) { for (var n = 0; n < S.cache.length; n++) if (S.cache[n].world === w) return S.cache[n]; return null; }
  // a full-detail world holds ~195 MB of fields, so the cache is bounded by grid cells as well as by count:
  // up to four worlds, but no more than three at 768 x 384
  var CACHE_MAX = 4, CACHE_CELLS = 3 * 768 * 384;
  function cachePut(entry) {
    var keep = [entry], cells = entry.W.grid.N;
    S.cache.forEach(function (c) {
      if (c.world === entry.world || keep.length >= CACHE_MAX || cells + c.W.grid.N > CACHE_CELLS) return;
      keep.push(c); cells += c.W.grid.N;
    });
    S.cache = keep;
  }
  function hl(t, q) { t = esc(t); if (!q) return t; var k = t.toLowerCase().indexOf(q); return k < 0 ? t : t.slice(0, k) + '<mark>' + t.slice(k, k + q.length) + '</mark>' + t.slice(k + q.length); }
  function short(table, key) { var r = WM.SWN.find(table, key); return r ? r.n : String(key); }
  function buildNav() {
    var sec = S.sector; if (!sec) return;
    var q = $('navSearch').value.trim().toLowerCase(), rows = [];
    sec.systems.slice().sort(function (a, b) { return a.hex < b.hex ? -1 : 1; }).forEach(function (s) {
      var si = sec.systems.indexOf(s), sysHit = !q || (s.name + ' ' + s.hex + ' ' + s.star).toLowerCase().indexOf(q) >= 0;
      var hits = s.worlds.map(function (w, n) { return { w: w, n: n }; }).filter(function (o) {
        if (!q || sysHit) return true;
        var w = o.w; return (w.name + ' ' + w.tags.join(' ') + ' ' + short(WM.SWN.ATMOSPHERE, w.atmosphere) + ' ' + short(WM.SWN.POPULATION, w.population) + ' ' + short(WM.SWN.TECH, w.tech) + ' ' + (w.ext ? (w.ext.tradeClass || '') + ' ' + (w.ext.subSector || '') : '')).toLowerCase().indexOf(q) >= 0;
      });
      if (q && !sysHit && !hits.length) return;
      rows.push({ kind: 'sys', s: s, si: si });
      hits.forEach(function (o, k) { rows.push({ kind: 'w', s: s, si: si, w: o.w, n: o.n, last: k === hits.length - 1 }); });
    });
    navRows = rows; if (navKb >= rows.length) navKb = rows.length - 1;
    $('navTree').innerHTML = rows.map(function (r, idx) {
      var kb = idx === navKb ? ' kb' : '';
      if (r.kind === 'sys') return '<div class="t t-sys' + (S.sys === r.s ? ' cur' : '') + kb + '" data-i="' + idx + '"><span class="hx">' + esc(r.s.hex) + '</span><span class="n">' + hl(r.s.name, q) + '</span><span class="m">' + esc(String(r.s.star || '').split(' ')[0]) + '</span></div>';
      var w = r.w, mark = cached(w) ? '<span class="sim" title="Simulated, in memory">●</span>' : (w.generated ? '<span class="sim" title="Simulated earlier this session">○</span>' : '');
      return '<div class="t t-w' + (S.world === w ? ' cur' : '') + kb + '" data-i="' + idx + '" title="' + esc(w.tags.join(', ')) + '"><span class="g">' + (r.last ? '└─' : '├─') + '</span><span class="n">' + hl(w.name, q) + '</span>' + mark + '<span class="m">' + esc(short(WM.SWN.TECH, w.tech)) + ' · ' + esc(short(WM.SWN.ATMOSPHERE, w.atmosphere).split(' ')[0].toLowerCase()) + '</span></div>';
    }).join('') || '<p class="hint">No matches.</p>';
    var nW = sec.systems.reduce(function (a, s) { return a + s.worlds.length; }, 0);
    $('navCount').textContent = sec.systems.length + ' sys · ' + nW + ' worlds';
    var curEl = $('navTree').querySelector('.t-w.cur') || $('navTree').querySelector('.t.cur'); if (curEl && !q) curEl.scrollIntoView({ block: 'nearest' });
    $('navTree').querySelectorAll('.t').forEach(function (el) {
      el.onclick = function () { navKb = +el.dataset.i; navOpen(navRows[navKb], false); };
      el.ondblclick = function () { navOpen(navRows[+el.dataset.i], true); };
    });
  }
  function moveKb(d) {
    if (!navRows.length) return;
    navKb = WM.clamp((navKb < 0 ? (d > 0 ? -1 : navRows.length) : navKb) + d, 0, navRows.length - 1);
    $('navTree').querySelectorAll('.t').forEach(function (el) { el.classList.toggle('kb', +el.dataset.i === navKb); });
    var el = $('navTree').querySelector('.t.kb'); if (el) el.scrollIntoView({ block: 'nearest' });
  }
  function selectSystem(s) { S.sys = s; var h = { col: s.col, row: s.row, system: s }; sv.sel = h; sv.draw(); sv.onSelect(h); }
  function navOpen(r, go) {
    if (!r) return;
    if (r.kind === 'sys') {
      selectSystem(r.s); if (curTab !== 'sector') showTab('sector'); return;
    }
    S.sys = r.s; openWorld(r.w);
    if (curTab === 'sheet') { showTab('sheet'); if (go && !S.W) { showTab('planet'); simulate(); } return; }
    if (curTab !== 'planet') showTab('planet');
    if (go && !S.W) simulate();
  }
  // make a world current: from memory if it was simulated, otherwise load its parameters and wait for a run
  function openWorld(w) {
    var c = cached(w); S.world = w;
    if (c) {
      S.P = c.P; writeForm(S.P); S.W = c.W;
      mv.selected = -1; mv.route = null; mv.setWorld(c.W); updateLegend(); worldOverview(); $('mapEmpty').classList.add('off');
      setStatus(c.P.name + ' — ' + WM.fmtNum(c.W.totalPop) + ' inhabitants');
    } else {
      loadWorld(w); S.W = null; $('mapEmpty').classList.remove('off');
      $('emptyWho').textContent = w.name + ' has not been simulated yet.';
      $('cellPanel').innerHTML = '<h3>' + esc(w.name) + '<span class="phx">not simulated</span></h3>' + worldLines(w) + tagsHTML(w.tags) + worldMarket() + sectorContext() + '<p class="hint" style="margin-top:12px">Press <kbd>S</kbd> or Simulate to build its surface, climate, peoples, hazards and routes. The market above is a survey estimate until then.</p>';
      bindGo($('cellPanel')); bindMarkets($('cellPanel'));
    }
    buildNav(); crumbs();
    if (WM.SettlementUI) WM.SettlementUI.onWorld();
  }
  function afterSector() {
    S.cache = []; S.sys = null; S.world = null; S.W = null; navKb = -1; sheetOf = null;
    econAfterSector();
    var sec = S.sector, first = sec.systems.filter(function (s) { return s.worlds[0] && s.worlds[0].atmosphere === 'breathable' && s.worlds[0].population !== 'failed'; })[0] || sec.systems[0];
    if (first) { S.sys = first; openWorld(first.worlds[0]); var h0 = { col: first.col, row: first.row, system: first }; sv.sel = h0; sv.onSelect(h0); }
    buildNav();
  }
  $('navSearch').oninput = function () { navKb = -1; buildNav(); };

  /* ---------- breadcrumbs, status line, themes ---------- */
  function latlon(i) { var g = S.W.grid, la = g.lat[i] / WM.DEG, lo = g.lon[i] / WM.DEG; return Math.abs(la).toFixed(1) + (la >= 0 ? 'N ' : 'S ') + Math.abs(lo).toFixed(1) + (lo >= 0 ? 'E' : 'W'); }
  function crumbs() {
    var p = [];
    if (S.sector) p.push('<a data-c="sector">' + esc(S.sector.name) + '</a>');
    if (S.sys) p.push('<a data-c="sys">' + esc(S.sys.hex + ' ' + S.sys.name) + '</a>');
    if (S.world) p.push('<a data-c="world">' + esc(S.world.name) + '</a>');
    if (S.W && mv.selected >= 0 && curTab === 'planet') p.push('<span>' + latlon(mv.selected) + '</span>');
    $('crumbs').innerHTML = p.join('<i>›</i>');
    $('crumbs').querySelectorAll('[data-c]').forEach(function (a) { a.onclick = function () {
      var c = a.dataset.c;
      if (c === 'sector') { showTab('sector'); } else if (c === 'sys') { selectSystem(S.sys); showTab('sector'); } else { if (S.W) { mv.selected = -1; mv.draw(); worldOverview(); } showTab('planet'); }
    }; });
  }
  function shortCell(i) {
    var W = S.W; if (!W) return '';
    var h = W.elev[i], t = [latlon(i), (h > 0 || !W.sim.hasOceans ? Math.round(h) + ' m' : 'depth ' + Math.round(-h) + ' m'), WM.BIOMES[W.biome[i]].n.toLowerCase(), W.tempAnn[i].toFixed(0) + '°C', Math.round(W.precipAnn[i]) + ' mm'];
    if (W.pop[i] > 0.5) t.push('pop ' + WM.fmtNum(W.pop[i]));
    if (W.owner[i] >= 0) t.push(W.polities[W.owner[i]].name);
    var hz = WM.Hazards ? WM.Hazards.at(W, i, 0.35) : []; if (hz.length) t.push('⚠ ' + hz[0].name.toLowerCase());
    return t.join('  ·  ');
  }
  var THEMES = ['amber', 'green', 'ice'];
  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function recall(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function setTheme(t) { document.body.dataset.theme = t; store('wm.theme', t); sv.draw(); }
  function cycleTheme() { setTheme(THEMES[(THEMES.indexOf(document.body.dataset.theme) + 1) % THEMES.length]); }
  function toggleCrt() { document.body.classList.toggle('crt'); store('wm.crt', document.body.classList.contains('crt') ? '1' : '0'); }
  $('themeBtn').onclick = cycleTheme; $('crtBtn').onclick = toggleCrt;
  function stepLayer(d) { var sel = $('layerSel'), n = sel.options.length; sel.selectedIndex = (sel.selectedIndex + d + n) % n; sel.onchange(); }
  $('layerPrev').onclick = function () { stepLayer(-1); }; $('layerNext').onclick = function () { stepLayer(1); };
  // [data-go] links inside panels open another world of the sector
  function bindGo(root) {
    root.querySelectorAll('[data-go]').forEach(function (a) { a.onclick = function () {
      var q = a.dataset.go.split(':'), s = S.sector.systems[+q[0]]; if (!s) return;
      if (q.length > 1) { S.sys = s; openWorld(s.worlds[+q[1]]); } else { selectSystem(s); showTab('sector'); }
    }; });
  }
  document.addEventListener('keydown', function (e) {
    var tg = (e.target.tagName || '').toLowerCase(), typing = tg === 'input' || tg === 'select' || tg === 'textarea';
    if (e.target.id === 'navSearch') {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { moveKb(e.key === 'ArrowDown' ? 1 : -1); e.preventDefault(); }
      else if (e.key === 'Enter') { var r = navRows[navKb >= 0 ? navKb : navRows.findIndex(function (x) { return x.kind === 'w'; })]; navOpen(r, e.shiftKey); }
      else if (e.key === 'Escape') { e.target.value = ''; navKb = -1; buildNav(); e.target.blur(); }
      return;
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    var k = e.key;
    if (k >= '1' && k <= '4') showTab(['sector', 'planet', 'sheet', 'about'][+k - 1]);
    else if (k === 'm' || k === 'M') { var ms = EC.MODES.map(function (o) { return o[0]; }); setMapMode(ms[(ms.indexOf(EC.mode()) + 1) % ms.length]); if (curTab !== 'sector') showTab('sector'); }
    else if (k === '/') { e.preventDefault(); $('navSearch').focus(); $('navSearch').select(); }
    else if (k === 's' || k === 'S') { if (curTab !== 'planet') showTab('planet'); simulate(); }
    else if (k === '[' || k === ']') { if (S.W) stepLayer(k === ']' ? 1 : -1); }
    else if (k === 'g' || k === 'G') { if (curTab === 'planet') $('projBtn').click(); }
    else if (k === 't' || k === 'T') cycleTheme();
    else if (k === 'c' || k === 'C') toggleCrt();
    else if (k === 'ArrowDown' || k === 'ArrowUp') { if (curTab !== 'planet' || !S.W) { moveKb(k === 'ArrowDown' ? 1 : -1); e.preventDefault(); } }
    else if (k === 'Enter') { if (navKb >= 0) navOpen(navRows[navKb], e.shiftKey); }
    else if (k === 'Escape') { if (curTab === 'planet' && WM.SettlementUI && WM.SettlementUI.cur) WM.SettlementUI.close(); else if (S.W && mv.selected >= 0) { mv.selected = -1; mv.route = null; mv.draw(); worldOverview(); crumbs(); } }
  });

  /* ---------- hazards: overview, dossier, markdown ---------- */
  function meter(v) { var n = Math.round(WM.clamp(v, 0, 1) * 10); return '<span class="meter">' + '█'.repeat(n) + '<i>' + '░'.repeat(10 - n) + '</i></span>'; }
  function hazardStats(W) {
    if (W._hzs || !W.hazards) return W._hzs || [];
    var g = W.grid, tp = 0, acc = {};
    WM.Hazards.KINDS.forEach(function (kd) { acc[kd[0]] = 0; });
    for (var i = 0; i < g.N; i++) if (W.pop[i] > 1) { tp += W.pop[i]; for (var n = 0; n < WM.Hazards.KINDS.length; n++) { var key = WM.Hazards.KINDS[n][0]; acc[key] += W.pop[i] * W.hazards[key][i]; } }
    W._hzs = WM.Hazards.KINDS.map(function (kd) {
      var v = tp ? acc[kd[0]] / tp : 0, worst = null, wv = 0.2;
      W.cities.slice(0, 30).forEach(function (c) { var x = W.hazards[kd[0]][c.cell]; if (x > wv) { wv = x; worst = c; } });
      var pr = v * v * kd[2];
      return { key: kd[0], name: kd[1], v: v, every: pr > 0 ? Math.round(1 / pr) : Infinity, worst: worst, wv: wv };
    }).sort(function (a, b) { return b.v - a.v; });
    return W._hzs;
  }
  function hazardsBrief(W) {
    var hs = hazardStats(W).filter(function (o) { return o.v > 0.04; }).slice(0, 5); if (!hs.length) return '';
    var dis = (W.disasters || []).slice(-3).reverse();
    return '<h3>Hazards<span class="phx">where people live</span></h3><div class="rows">' + hs.map(function (o) {
      return '<div title="' + esc(o.name + (o.worst ? ' — worst at ' + o.worst.name : '')) + '"><span class="l">' + esc(o.name) + '</span>' + meter(o.v * 1.6) + '<span class="v" style="min-width:74px;text-align:right">' + (isFinite(o.every) && o.every < 5000 ? '1 in ' + WM.fmtNum(o.every) + ' yr' : 'rare') + '</span></div>';
    }).join('') + '</div>' +
      (W.economy && W.economy.hazardLoss ? '<div class="small hint">Expected losses ~' + (W.economy.hazardLoss * 100).toFixed(1) + '% of output a year.</div>' : '') +
      (dis.length ? '<div class="small" style="margin-top:4px">' + dis.map(function (d) { return '<div><b style="color:var(--danger)">' + d.year + '</b> ' + esc(d.name) + ', ' + esc(d.city) + '</div>'; }).join('') + '</div>' : '');
  }
  function hazardsSheet(W) {
    var hs = hazardStats(W); if (!hs.length) return '';
    var h = '<h2>Natural hazards</h2><p>Exposure is measured where people actually live. ' + (W.economy && W.economy.hazardLoss ? 'Disasters cost the economy about ' + (W.economy.hazardLoss * 100).toFixed(1) + '% of its output in an average year' + (W.sim.tech >= 4 ? ', blunted by pretech engineering and warning systems' : W.sim.tech <= 1 ? ', made worse by fragile buildings and no early warning' : '') + '.' : '') + '</p>';
    h += '<table><tr><th>Hazard</th><th>Exposure</th><th>A bad one, where people live</th><th>Worst-placed city</th></tr>' + hs.filter(function (o) { return o.v > 0.02 || o.worst; }).map(function (o) {
      return '<tr><td>' + esc(o.name) + '</td><td>' + meter(o.v * 1.6) + '</td><td>' + (isFinite(o.every) && o.every < 5000 ? 'about every ' + WM.fmtNum(o.every) + ' years' : 'rare') + '</td><td>' + (o.worst ? esc(o.worst.name) : '<span class="hint">—</span>') + '</td></tr>';
    }).join('') + '</table>';
    if (W.disasters && W.disasters.length) h += '<h3>Remembered disasters</h3><table><tr><th>Year</th><th>Disaster</th><th>Where</th><th>Dead</th></tr>' + W.disasters.map(function (d) { return '<tr><td>' + d.year + '</td><td>' + esc(d.name) + '</td><td>' + esc(d.city) + '</td><td>' + (d.deaths ? WM.fmtNum(d.deaths) : '—') + '</td></tr>'; }).join('') + '</table>';
    return h;
  }
  function hazardsMD(W, L) {
    var hs = hazardStats(W).filter(function (o) { return o.v > 0.04; }); if (!hs.length) return;
    L.push('', '## Natural hazards', '');
    hs.forEach(function (o) { L.push('- **' + o.name + '** — exposure ' + Math.round(o.v * 100) + '%' + (isFinite(o.every) && o.every < 5000 ? ', a bad one about every ' + o.every + ' years' : '') + (o.worst ? '; worst at ' + o.worst.name : '')); });
    (W.disasters || []).forEach(function (d, n) { if (!n) L.push('', '### Remembered disasters', ''); L.push('- **' + d.year + '** ' + d.name + ', ' + d.city + (d.deaths ? ' — ' + d.deaths + ' dead' : '')); });
  }

  /* ---------- sector context ---------- */
  function sysLanes(s) {
    var sec = S.sector, si = sec.systems.indexOf(s);
    return (sec.lanes || []).filter(function (l) { return l[0] === si || l[1] === si; }).map(function (l) { var oi = l[0] === si ? l[1] : l[0]; return { s: sec.systems[oi], si: oi, d: l[2] }; });
  }
  function sectorContext() {
    var s = S.sys, sec = S.sector; if (!s || !sec) return '';
    var si = sec.systems.indexOf(s), lanes = sysLanes(s);
    var others = s.worlds.map(function (w, n) { return w === S.world ? '<b>' + esc(w.name) + '</b>' : '<a class="go" data-go="' + si + ':' + n + '">' + esc(w.name) + '</a>'; }).join(', ');
    return '<h3>In the sector</h3><div class="kv"><div>System</div><div><a class="go" data-go="' + si + '">' + esc(s.name) + '</a> · hex ' + esc(s.hex) + '</div><div>Star</div><div>' + esc(s.star || '') + '</div>' +
      (s.worlds.length > 1 ? '<div>Worlds</div><div>' + others + '</div>' : '') +
      '<div>Spike lanes</div><div>' + (lanes.length ? lanes.map(function (o) { return '<a class="go" data-go="' + o.si + '">' + esc(o.s.name) + '</a> <span class="hint">' + o.d + 'h</span>'; }).join(', ') : '<span class="hint">none: an isolated system</span>') + '</div></div>';
  }
  function sectorSheet() {
    var s = S.sys, sec = S.sector; if (!s || !sec || s.worlds.indexOf(S.world) < 0) return '';
    var lanes = sysLanes(s);
    return '<h2>In the sector</h2><p>' + esc(S.world.name) + ' lies in the ' + esc(s.name) + ' system (hex ' + esc(s.hex) + ' of ' + esc(sec.name) + '), around ' + esc(s.star || 'its star') + '. ' +
      (s.worlds.length > 1 ? 'It shares the system with ' + s.worlds.filter(function (w) { return w !== S.world; }).map(function (w) { return esc(w.name); }).join(', ') + '. ' : '') +
      (lanes.length ? 'Spike lanes run to ' + lanes.map(function (o) { return esc(o.s.name) + ' (' + o.d + ' hex' + (o.d > 1 ? 'es' : '') + ')'; }).join(', ') + '.' : 'No regular spike lanes reach it.') +
      (S.W && S.W.transport ? ' Offworld goods land at ' + (S.W.cities.filter(function (c) { return c.roles.some(function (r) { return /starport/.test(r); }); }).map(function (c) { return esc(c.name); }).join(', ') || 'improvised fields') + '; ' + Math.round(S.W.transport.reach * 100) + '% of the people live within ' + WM.Transport.fmtTime(S.W.transport.reachH) + ' of one, which sets how hard it is to trade into the hinterland.' : '') + '</p>';
  }

  /* ---------- boot ---------- */
  var th0 = recall('wm.theme'); if (th0 && THEMES.indexOf(th0) >= 0) document.body.dataset.theme = th0;
  if (recall('wm.crt') === '0') document.body.classList.remove('crt');
  renderMapModes();
  genSector($('secSeed').value); // a placeholder the app can work with at once; the vault replaces it as soon as it has been read
  showTab('sector');
  if (recall('wm.source') === 'generated') vaultMsg('Showing a generated sector. “Reload from vault” returns to your notes.');
  else WM.Vault.available().then(function (ok) {
    if (!ok) { vaultMsg('Vault not found: run python serve.py (it reads the vault), or choose the vault folder. Showing a generated sector.', true); return; }
    return loadVault();
  }).catch(function (e) { vaultMsg('Could not read the vault: ' + e.message + '. Showing a generated sector.', true); });
  window.WMUI = { loadVault: loadVault, S: S, mv: mv, sv: sv, simulate: simulate, showTab: showTab, openWorld: openWorld,
    // used by the command palette (js/shell.js)
    selectSystem: function (s) { selectSystem(s); showTab('sector'); crumbs(); }, goWorld: function (s, w) { navOpen({ kind: 'w', s: s, w: w }); }, curTab: function () { return curTab; }, cycleTheme: cycleTheme, toggleCrt: toggleCrt };
})();
