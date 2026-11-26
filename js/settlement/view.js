/* Settlements, on the Surface view: the settlement generator's workspace is part of the surface map.

   Rail (under the world's parameters): the settlement notes read from the vault, session settlements and the planet's
   own towns, with the profile, mode, seed, guided choices, history mode, undo/redo and the copy-out buttons.
   Over the map: the open settlement's pages (Overview, Places, Community, Economy, History, Campaign, Data) as a sheet
   over the surface; its Map page is the surface map itself, centred on the town, with the town's view, fill, layers and
   timeline. Clicking a town on the surface opens it; clicking elsewhere closes it. Right: an inspector for whatever
   is selected (a property with its provenance, a person, faction, facility, district, block, building, problem) and
   the validation list, in place of the surface's cell inspector while a settlement is open.

   Everything here edits an in-memory model. The vault is never written; output leaves only through the clipboard. */
'use strict';
(function () {
  var ST = WM.Settlement, D = ST.D, SP = ST.SPACE, $ = function (id) { return document.getElementById(id); };
  var U = WM.SettlementUI = { models: {}, order: [], cur: null, view: 'map', sel: null, fill: 'none', layers: { terrain: 1, hazards: 0, roads: 1, facilities: 1, labels: 1, boundary: 1 }, edit: null, counter: 0 };
  function esc(s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  var cap = function (s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); };
  var ln = ST.linkName, has = ST.has, App = function () { return WM.App || {}; };
  function status(t) { var el = $('status'); if (el) el.textContent = t; }
  function show(v) { var x = Array.isArray(v) ? v.map(function (y) { return typeof y === 'object' ? (y.type || '') + (y.tonsPerMonth !== undefined ? ' ' + y.tonsPerMonth + ' t/mo' : '') : ln(y); }).join(', ') : typeof v === 'boolean' ? String(v) : typeof v === 'number' ? WM.fmtNum(v) : ln(v); return x; }
  function g(k) { return U.cur ? ST.get(U.cur, k) : undefined; }

  /* ---------- models: notes from the vault and session settlements ---------- */
  function sector() { return App().sector; }
  function resolve(M) {
    var sec = sector(), w = M.world, s = M.sys;
    if (M.note) {
      var pl = has(M.user.planet) ? M.user.planet : M.vault.planet, sy = has(M.user.system) ? M.user.system : M.vault.system;
      var hit = pl ? ST.findWorld(sec, pl) : null; w = hit ? hit.w : null; s = hit ? hit.s : (sy ? ST.findSystem(sec, sy) : null);
      if (!w && s && !pl && s.worlds.length === 1) w = s.worlds[0];
    }
    var C = ST.context(sec, s, w); C.planet = planetOf(w); C.city = cityOf(M, C.planet); C.planetYear = C.planet && C.planet.params ? C.planet.params.year : null; return C;
  }
  // the planet's town a settlement stands for: the one it was made from, else one of the same name
  function cityOf(M, P) {
    if (!P || !P.cities) return null;
    if (M.city) return P.cities.filter(function (c) { return c.cell === M.city.cell && c.name === M.city.name; })[0] || P.cities.filter(function (c) { return c.name === M.city.name; })[0] || null;
    var nm = String(has(M.user.name) ? M.user.name : has(M.vault.name) ? M.vault.name : M.note ? M.note.name : '').toLowerCase();
    return nm ? P.cities.filter(function (c) { return String(c.name || '').toLowerCase() === nm; })[0] || null : null;
  }
  // the simulated planet for a world, if this session has run it (the navigator keeps a few in memory)
  function planetOf(w) { if (!w) return null; var A = App(), hit = (A.cache || []).filter(function (e) { return e.world === w; })[0]; return hit ? hit.W : A.world === w && A.W ? A.W : null; }
  function generate(M, opts) { var C = resolve(M); M.ctx = C; if (opts && opts.stage) ST.regenerate(M, C, opts.stage, opts); else if (opts && opts.from) ST.generate(M, C, { only: ST.STAGES.slice(ST.STAGES.indexOf(opts.from)) }); else ST.generate(M, C); return M; }
  function noteModel(n) {
    var id = 'note:' + n.path, M = U.models[id];
    if (M && M._sig === JSON.stringify(n.fm)) { M.note = n; return M; }
    var M2 = ST.create({ note: n, id: id }); M2._sig = JSON.stringify(n.fm);
    if (M) { M2.user = M.user; M2.stageLocks = M.stageLocks; M2.rerolls = M.rerolls; Object.keys(M.locks).forEach(function (k) { M2.locks[k] = M.locks[k]; }); if (has(M.user.seed)) M2.seed = M.user.seed; M2.undo = M.undo; M2.redo = M.redo; M2._gen = M._gen; if (M._gen) M2.gen = M.gen; }
    U.models[id] = M2; if (U.order.indexOf(id) < 0) U.order.push(id);
    if (U.cur === M) { U.cur = M2; generate(M2); }
    return M2;
  }
  U.onSector = function (sec) {
    var notes = (sec && sec.settlementNotes) || [], keep = {};
    notes.forEach(function (n) { keep['note:' + n.path] = 1; noteModel(n); });
    U.order = U.order.filter(function (id) { if (/^note:/.test(id) && !keep[id]) { delete U.models[id]; return false; } return true; });
    // session settlements on worlds that are gone lose their world but are kept
    U.order.forEach(function (id) { var M = U.models[id]; if (!M.note && M.world && !ST.findWorld(sec, M.world.ext && M.world.ext.file || M.world.name)) { M.world = null; M.sys = null; } });
    if (U.cur && !U.models[U.cur.id]) U.cur = null;
    renderList(); U.onWorld();
    if (U.cur) { generate(U.cur); renderAll(); } else panels();
  };
  /* ---------- the planet's towns ---------- */
  // A simulated planet's towns are settlements: each gets a model tied to its town, and its town map is made in the
  // background, largest town first. The town map stands on the town's planet cell, so the surface map and the town
  // map show one place (the surface map draws the town's real extent, built area, wall and roads from it).
  function sysOfWorld(w) { var sec = sector(); return sec ? sec.systems.filter(function (s) { return s.worlds.indexOf(w) >= 0; })[0] || null : null; }
  function worldOfModel(M) { if (!M.note) return M.world; var pl = has(M.user.planet) ? M.user.planet : M.vault.planet, hit = pl ? ST.findWorld(sector(), pl) : null; return hit ? hit.w : null; }
  U.worldOf = worldOfModel;
  U.onPlanet = function (w, W) {
    if (!w || !W || !W.cities) return;
    var claimed = {}, keep = {};
    U.order.forEach(function (id) { var M = U.models[id]; if (M.city || worldOfModel(M) !== w) return; var c = cityOf(M, W); if (c) claimed[c.cell] = 1; });
    W.cities.forEach(function (c) {
      if (claimed[c.cell]) return;
      var id = 'city:' + w.name + ':' + c.cell + ':' + c.name; keep[id] = 1;
      if (U.models[id]) { U.models[id].city = { cell: c.cell, name: c.name, pop: c.pop }; return; }
      var M = ST.create({ id: id, world: w, sys: sysOfWorld(w), seed: w.name + '|' + c.name });
      M.city = { cell: c.cell, name: c.name, pop: c.pop }; M.undo = []; M.redo = [];
      U.models[id] = M; U.order.push(id);
    });
    // a planet simulated again replaces its towns
    U.order = U.order.filter(function (id) { var M = U.models[id]; if (M.city && M.world === w && !keep[id]) { if (U.cur === M) U.cur = null; delete U.models[id]; return false; } if (M.city && M.world === w && M._gen && M.ctx && M.ctx.planet !== W) M._gen = false; return true; });
    renderList(); queueTowns();
  };
  var townT = null;
  function queueTowns() {
    if (townT) return;
    var step = function () {
      townT = null;
      // the towns of the planet in view first, the nearest to the view's centre (and the larger) before the rest
      var mv = MV(), c0 = mv && mv.W && mv.cv ? mv.unproject(mv.cv.width / 2, mv.cv.height / 2) : null, gW = mv && mv.W && mv.W.grid;
      var key = function (M) {
        var W = planetOf(M.world), lp = Math.log(10 + (M.city.pop || 0)); if (!c0 || W !== mv.W) return 10 - lp * 0.01;
        var la = c0.lat !== undefined ? c0.lat : c0[0], lo = c0.lon !== undefined ? c0.lon : c0[1], cl = gW.lat[M.city.cell], co = gW.lon[M.city.cell];
        return Math.acos(WM.clamp(Math.sin(la) * Math.sin(cl) + Math.cos(la) * Math.cos(cl) * Math.cos(co - lo), -1, 1)) - lp * 0.004;
      };
      var next = U.order.map(function (id) { return U.models[id]; }).filter(function (M) { return M.city && !M._gen && planetOf(M.world); }).sort(function (a, b) { return key(a) - key(b); })[0];
      if (!next) { renderList(); if (WM.Atlas) WM.Atlas.changed(); return; }
      try { generate(next); } catch (e) { next._err = e.message; console.error('town map of ' + next.city.name, e); }
      next._gen = true; U.mapped = (U.mapped || 0) + 1;
      if (WM.Atlas) WM.Atlas.changed(next);
      if (U.mapped % 5 === 0) renderList();
      townT = setTimeout(step, 30);
    };
    townT = setTimeout(step, 150);
  }
  // open the settlement of a planet's town (from the surface map)
  U.openCity = function (w, cell) {
    var M = U.order.map(function (id) { return U.models[id]; }).filter(function (m) { var c = m.ctx && m.ctx.city; return (m.city && m.world === w && m.city.cell === cell) || (!m.city && c && c.cell === cell && worldOfModel(m) === w); })[0];
    if (!M) return false; U.open(M); return true;
  };
  U.openModel = function (id) { var M = U.models[id]; if (!M) return false; U.open(M); return true; };
  // open a settlement: on the Surface view, on its world (if that world is in the sector), on its Map page, the surface
  // map centred on it (unless opts.focus is false: it was clicked on the map, which is already where the user wants it)
  U.open = function (M, opts) {
    var w = worldOfModel(M) || (M.ctx && M.ctx.w), UI = window.WMUI || {}, s = w ? sysOfWorld(w) : null, focus = !opts || opts.focus !== false;
    if (UI.showTab && (!UI.curTab || UI.curTab() !== 'planet')) UI.showTab('planet');
    if (w && App().world !== w && s && UI.goWorld) UI.goWorld(s, w);
    if (!opts || !opts.page) U.view = 'map'; else U.view = opts.page;
    select(M);
    if (focus && onSurface(M)) setTimeout(function () { WM.Atlas.focus(M); }, 30);
  };
  U.showOnSurface = function (M) { U.open(M); };
  // close the open settlement: the surface's own inspector comes back
  U.close = function () {
    if (playT) { clearInterval(playT); playT = null; }
    U.cur = null; U.sel = null; U.year = null; U.edit = null; drag = null;
    renderList(); renderAll(); status('');
  };
  U.onWorld = function () {
    var w = App().world; if ($('stWorldName')) $('stWorldName').textContent = w ? w.name : 'no world'; if ($('stNew')) $('stNew').disabled = !w;
    var W = planetOf(w); if (W) U.onPlanet(w, W);
    // a settlement of another world closes when the surface moves on
    if (U.cur && worldOfModel(U.cur) && worldOfModel(U.cur) !== w) U.close(); else if (U.cur) renderAll();
  };
  function renderList() {
    var el = $('stList'); if (!el) return;
    var row = function (id) {
      var M = U.models[id], nm = ST.get(M, 'name') || (M.note ? M.note.name : M.city ? M.city.name : 'Unnamed'), where = M.note ? ln(M.vault.planet || M.vault.system || '') || 'no planet link' : M.city ? (M.city.pop ? WM.fmtNum(M.city.pop) : '') + (M._gen ? '' : ' · not mapped yet') : (M.world ? M.world.name : 'no world');
      var issues = (M.validation || []).filter(function (v) { return v.level === 'error' || v.level === 'conflict'; }).length;
      return '<div class="st-li' + (U.cur === M ? ' cur' : '') + '" data-id="' + esc(id) + '"><span class="n">' + esc(nm) + '</span><span class="m">' + (M.note ? '<i class="b-vault">note</i>' : M.city ? '<i class="b-inherited">planet</i>' : '<i class="b-gen">session</i>') + ' ' + esc(where) + (issues ? ' <b class="bad">!' + issues + '</b>' : '') + '</span></div>';
    };
    // the planet's own towns come after the notes and session settlements, folded under their world
    var own = U.order.filter(function (id) { return !U.models[id].city; }), towns = U.order.filter(function (id) { return U.models[id].city; }), byW = {};
    towns.forEach(function (id) { var wn = U.models[id].world ? U.models[id].world.name : '?'; (byW[wn] = byW[wn] || []).push(id); });
    var rows = own.map(row).concat(Object.keys(byW).map(function (wn) { var L = byW[wn], ready = L.filter(function (id) { return U.models[id]._gen; }).length, open = U.cur && L.indexOf(U.cur.id) >= 0;
      return '<details class="st-towns"' + (open || U.townsOpen === wn ? ' open' : '') + ' data-w="' + esc(wn) + '"><summary>Towns of ' + esc(wn) + ' <span class="m">' + L.length + (ready < L.length ? ' · mapping ' + ready + '/' + L.length : ' mapped') + '</span></summary>' + L.map(row).join('') + '</details>'; }));
    el.innerHTML = rows.join('') || '<p class="hint small">No settlement notes in the vault (notes with <code>Type: Settlement</code>, read from the Settlements folder and the other folders the app reads). Start one on the current world.</p>';
    $('stCount').textContent = U.order.length ? U.order.length + '' : '';
    el.querySelectorAll('.st-li').forEach(function (r) { r.onclick = function () { var M = U.models[r.dataset.id]; if (U.cur === M) { if (onSurface(M)) WM.Atlas.focus(M); return; } U.open(M); }; });
    el.querySelectorAll('details.st-towns').forEach(function (d) { d.ontoggle = function () { U.townsOpen = d.open ? d.dataset.w : U.townsOpen === d.dataset.w ? null : U.townsOpen; }; });
  }
  function select(M) {
    if (U.cur !== M && playT) { clearInterval(playT); playT = null; }
    U.cur = M; U.sel = null; U.year = null; M.undo = M.undo || []; M.redo = M.redo || [];
    if (!M._gen) { generate(M); M._gen = true; if (WM.Atlas) WM.Atlas.changed(M); }
    writeForm(); renderList(); renderAll();
    status('Settlement: ' + ST.get(M, 'name') + ' — ' + (M.note ? 'from ' + M.note.path : 'session only'));
  }
  $('stNew').onclick = function () {
    var A = App(), w = A.world, s = A.sys;
    var id = 'new:' + (++U.counter), M = ST.create({ id: id, world: w, sys: s, seed: Math.random().toString(36).slice(2, 8) });
    applyForm(M, true);
    U.models[id] = M; U.order.push(id); U.open(M);
  };

  /* ---------- the rail form ---------- */
  $('stProfile').innerHTML = '<option value="">Automatic (from the world)</option>' + Object.keys(D.PROFILES).map(function (k) { return '<option value="' + k + '">' + esc(D.PROFILES[k].label) + '</option>'; }).join('');
  var GUIDED = [['class', 'Class', D.CLASSES.map(function (c) { return c.n; })], ['foundingReason', 'Founding reason', D.FOUNDING.map(function (f) { return f.n; })], ['population', 'Population', null],
    ['status', 'Status', D.STATUS], ['mood', 'Mood', D.MOODS.map(function (m) { return m.n; })], ['government', 'Government', D.GOVERNMENTS.map(function (x) { return x.n; })], ['siteType', 'Site', D.SITE_TYPES],
    ['originType', 'Origin', D.ORIGINS], ['requiredFeatures', 'Required features', null, 'comma-separated, e.g. temple, walls'], ['excludedFeatures', 'Excluded features', null, 'e.g. blackmarket, port']];
  $('stGuided').innerHTML = GUIDED.map(function (f) {
    if (f[2]) return '<label>' + f[1] + ' <select data-gk="' + f[0] + '"><option value="">— generate —</option>' + f[2].map(function (o) { return '<option>' + esc(o) + '</option>'; }).join('') + '</select></label>';
    return '<label>' + f[1] + ' <input data-gk="' + f[0] + '" placeholder="' + esc(f[3] || 'generate') + '"></label>';
  }).join('');
  function modulesHTML() {
    var M = U.cur, p = $('stProfile').value || (M && ST.get(M, 'profile')) || 'SWN';
    if (p !== 'Hybrid') { $('stModules').innerHTML = '<p class="hint small">' + esc(D.profileOf(p).note) + '</p>'; return; }
    var m = M ? ST.modules(M) : D.PROFILES.Hybrid.modules;
    $('stModules').innerHTML = D.MODULES.map(function (x) { return '<label class="chk"><input type="checkbox" data-mod="' + x[0] + '"' + (m[x[0]] ? ' checked' : '') + '> ' + esc(x[1]) + '</label>'; }).join('');
  }
  $('stProfile').onchange = modulesHTML;
  $('stMode').onchange = function () { $('stGuided').style.display = $('stMode').value === 'Quick' ? 'none' : ''; };
  $('stSeedRand').onclick = function () { $('stSeed').value = Math.random().toString(36).slice(2, 8); };
  function writeForm() {
    var M = U.cur; if (!M) return;
    $('stProfile').value = has(M.user.profile) ? M.user.profile : has(M.vault.profile) ? M.vault.profile : '';
    $('stMode').value = M.user.generationMode || (has(M.vault.generationMode) && /Guided|Custom/.test(M.vault.generationMode) ? M.vault.generationMode : 'Quick');
    $('stSeed').value = M.seed; $('stHist').value = M.user.simulationInterval || '';
    document.querySelectorAll('[data-gk]').forEach(function (el) { var k = el.dataset.gk, v = M.user[k]; el.value = has(v) ? (Array.isArray(v) ? v.join(', ') : v) : ''; el.title = has(M.vault[k]) ? 'The note sets ' + ST.FIELD[k].prop + ': ' + show(M.vault[k]) : ''; el.classList.toggle('st-vaultset', has(M.vault[k])); });
    $('stSrc').textContent = M.note ? 'note' : 'session';
    $('stMode').onchange(); modulesHTML();
  }
  // the form's choices become session overrides (they never touch the note)
  function applyForm(M, fresh) {
    var mode = $('stMode').value; M.user.generationMode = mode;
    var p = $('stProfile').value; if (p) M.user.profile = p; else delete M.user.profile;
    if (p === 'Hybrid') { M.user.modules = {}; document.querySelectorAll('[data-mod]').forEach(function (c) { M.user.modules[c.dataset.mod] = c.checked; }); }
    var seed = $('stSeed').value.trim(); if (seed && seed !== M.seed) { M.seed = seed; M.user.seed = seed; } else if (fresh && seed) M.seed = seed;
    var h = $('stHist').value; if (h) M.user.simulationInterval = h; else delete M.user.simulationInterval;
    document.querySelectorAll('[data-gk]').forEach(function (el) {
      var k = el.dataset.gk, f = ST.FIELD[k], v = el.value.trim();
      if (mode === 'Quick' || !v) { if (!(mode === 'Custom' && U.customEdits && U.customEdits[k])) delete M.user[k]; return; }
      M.user[k] = f.type === 'n' ? parseFloat(v.replace(/[,_\s]/g, '')) : f.type === 'l' || f.type === 'kl' ? v.split(',').map(function (x) { return x.trim(); }).filter(Boolean) : v;
    });
  }
  function mutate(M, fn) { M.undo = M.undo || []; M.undo.push(ST.snapshot(M)); if (M.undo.length > 40) M.undo.shift(); M.redo = []; fn(); if (WM.Atlas) WM.Atlas.changed(M); renderList(); renderAll(); }
  $('stGen').onclick = function () {
    var M = U.cur; if (!M) { $('stNew').onclick(); return; }
    mutate(M, function () { applyForm(M); generate(M); M._gen = true; });
    status('Generated ' + ST.get(M, 'name') + ' (seed ' + M.seed + ')');
  };
  $('stUndo').onclick = function () { var M = U.cur; if (!M || !(M.undo || []).length) return; M.redo.push(ST.snapshot(M)); var C0 = resolve(M); M.ctx = C0; ST.restore(M, M.undo.pop(), C0); ST.check(M, C0); if (WM.Atlas) WM.Atlas.changed(M); writeForm(); renderList(); renderAll(); };
  $('stRedo').onclick = function () { var M = U.cur; if (!M || !(M.redo || []).length) return; M.undo.push(ST.snapshot(M)); var C1 = resolve(M); M.ctx = C1; ST.restore(M, M.redo.pop(), C1); ST.check(M, C1); if (WM.Atlas) WM.Atlas.changed(M); writeForm(); renderList(); renderAll(); };
  $('stReset').onclick = function () {
    var M = U.cur; if (!M) return;
    mutate(M, function () { var fresh = M.note ? ST.readNote(M.note) : { locks: {} }; M.user = {}; M.locks = fresh.locks; M.stageLocks = {}; M.rerolls = {}; M.gen = {}; M.prov = {}; M.why = {}; M.ent = {}; M.edited = false;
      if (M.note) Object.keys(M.vault).forEach(function (k) { M.prov[k] = { kind: 'vault', src: M.note.path, prop: ST.FIELD[k].prop }; });
      M.seed = String(has(M.vault.seed) ? M.vault.seed : M.note ? M.note.name : M.seed); generate(M); });
    writeForm(); status('Reset to the ' + (M.note ? 'note' : 'session') + ' state');
  };
  function copy(text, what) {
    var done = function () { status(what + ' copied to the clipboard (' + text.length + ' characters). Nothing was written to the vault.'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { fallback(); }); else fallback();
    function fallback() { U.view = 'data'; renderAll(); var ta = $('stOut'); if (ta) { ta.value = text; ta.focus(); ta.select(); } status('Clipboard unavailable: the text is selected in the Data view; press Ctrl+C.'); }
  }
  $('stCopyYaml').onclick = function () { if (U.cur) copy(ST.toYAML(U.cur), 'YAML frontmatter'); };
  $('stCopyYamlA').onclick = function () { if (U.cur) copy(ST.toYAML(U.cur, { annotate: true }), 'Annotated YAML'); };
  $('stCopyMd').onclick = function () { if (U.cur) copy(ST.toMarkdown(U.cur), 'Markdown write-up'); };

  /* ---------- views ---------- */
  var VIEWS = [['map', 'Map'], ['overview', 'Overview'], ['places', 'Places'], ['community', 'Community'], ['economy', 'Economy'], ['history', 'History'], ['campaign', 'Campaign'], ['data', 'Data']];
  U.page = function (v) { if (!U.cur) return; U.view = v; renderAll(); };
  function renderNav() {
    var M = U.cur; if (!M) { $('stNav').innerHTML = ''; return; }
    $('stNav').innerHTML = '<b class="st-name">' + esc(ST.get(M, 'name')) + '</b><span class="seg">' + VIEWS.map(function (v) { return '<button data-v="' + v[0] + '"' + (U.view === v[0] ? ' class="on"' : '') + '>' + v[1] + '</button>'; }).join('') + '</span>' +
      '<span class="sep"></span><span class="small muted">' + esc(ST.get(M, 'profile')) + ' · seed <b>' + esc(M.seed) + '</b>' + (M.edited ? ' · map edited' : '') + '</span><button class="ghost" id="stClose" title="Close the settlement: back to the surface’s own inspector [Esc]">✕</button>';
    $('stNav').querySelectorAll('[data-v]').forEach(function (b) { b.onclick = function () { U.view = b.dataset.v; renderAll(); if (U.view === 'map' && onSurface(M) && !AT().inView(M)) AT().focus(M); }; });
    $('stClose').onclick = function () { U.close(); };
  }
  // with a settlement open its pages and inspector take the place of the surface's cell inspector
  function panels() { var on = !!U.cur; $('stNav').hidden = !on; $('stInspector').hidden = !on; $('cellPanel').hidden = on; if (!on) { $('stBody').hidden = true; $('stLayers').hidden = true; } }
  function renderAll() {
    var M = U.cur, body = $('stBody');
    // the planet was simulated since this settlement was generated: stand it on the planet now
    if (M && M.ctx && M.ctx.w && !M.ctx.planet && planetOf(M.ctx.w)) { generate(M); if (WM.Atlas) WM.Atlas.changed(M); status('Placed on the simulated surface of ' + M.ctx.w.name + ': the land, climate and hazards now come from the planet.'); }
    renderNav(); panels();
    if (!M) { drawMap(); return; }
    // the Map page is the surface map (or the schematic); a settlement with no map yet says why on its sheet
    var isMap = U.view === 'map', sheet = !isMap || !M.ent.map;
    body.hidden = !sheet;
    if (sheet) body.innerHTML = '<article class="sheet st">' + (isMap ? '<h1>' + esc(g('name')) + '</h1><p class="hint">' + esc(M.ent.mapPending || 'No map: regenerate the districts and map.') + '</p>' : (VIEW_FN[U.view] || VIEW_FN.overview)(M)) + '</article>';
    if (isMap) renderLayers(); else $('stLayers').hidden = true;
    drawMap();
    bindLinks(body); inspector();
    body.querySelectorAll('.st-surf').forEach(function (a) { a.onclick = function (e) { e.preventDefault(); U.view = 'map'; renderAll(); if (onSurface(M)) AT().focus(M); }; });
  }
  // a value with its provenance badge; click opens the property in the inspector
  function src(M, k) { var s = ST.source(M, k); return '<i class="b-' + s + '" title="' + esc(srcTitle(M, k)) + '">' + { vault: 'note', user: 'override', inherited: 'linked', generated: 'gen', derived: 'derived', missing: '—' }[s] + '</i>'; }
  function srcTitle(M, k) { var p = M.prov[k] || {}, s = ST.source(M, k); return s === 'vault' ? 'From ' + (M.note ? M.note.path : 'the note') + ' (' + ST.FIELD[k].prop + ')' : s === 'user' ? 'Session override (not saved)' : s === 'inherited' ? 'Read from ' + (p.src || 'a linked note') : (p.rule || 'Generated'); }
  function fv(M, k, label) { var v = ST.get(M, k); return '<div>' + esc(label || ST.FIELD[k].prop.replace(/^settlement/, '')) + '</div><div><a class="st-f" data-f="' + k + '">' + esc(has(v) || v === false ? show(v) : '—') + '</a> ' + src(M, k) + '</div>'; }
  function chip(kind, id, text) { return '<a class="st-chip" data-' + kind + '="' + esc(id) + '">' + esc(text) + '</a>'; }
  function ent(kind, id) { var M = U.cur, E = M.ent, mp = E.map || {}, list = { npc: E.npcs, faction: E.factions, facility: E.facilities, district: E.districts, problem: E.problems, nb: E.neighbourhoods, place: mp.places, checkpoint: mp.checkpoints, region: (mp.region || {}).nodes }[kind] || []; return list.filter(function (x) { return x.id === id; })[0]; }
  function chipFor(l) { var e = ent(l.kind, l.id); return e ? chip(l.kind, l.id, e.name || e.text) : ''; }
  function links(arr) { return (arr || []).map(chipFor).join(' '); }
  function bindLinks(root) {
    root.querySelectorAll('[data-f],[data-npc],[data-faction],[data-facility],[data-district],[data-problem],[data-nb],[data-place],[data-checkpoint],[data-year]').forEach(function (a) {
      a.onclick = function (e) { e.preventDefault(); var d = a.dataset; if (d.year) { U.year = +d.year; if (U.view !== 'map') { U.view = 'map'; renderAll(); } else { renderLayers(); drawMap(); } return; } U.sel = d.f ? { kind: 'field', id: d.f } : d.npc ? { kind: 'npc', id: d.npc } : d.faction ? { kind: 'faction', id: d.faction } : d.facility ? { kind: 'facility', id: d.facility } : d.district ? { kind: 'district', id: d.district } : d.nb ? { kind: 'nb', id: d.nb } : d.place ? { kind: 'place', id: d.place } : d.checkpoint ? { kind: 'checkpoint', id: d.checkpoint } : { kind: 'problem', id: d.problem }; inspector(); drawMap(); };
    });
    root.querySelectorAll('details[data-plan]').forEach(function (dt) { dt.ontoggle = function () { var key = dt.dataset.plan.replace(':', ''); if (dt.open && U.planOpen !== key) { U.planOpen = key; inspector(); } else if (!dt.open && U.planOpen === key) U.planOpen = null; }; });
    // a neighbour that is one of the planet's own towns opens on the surface; the rest are read in the inspector
    root.querySelectorAll('[data-region]').forEach(function (a) { a.onclick = function (e) {
      e.preventDefault(); var n = ent('region', a.dataset.region), M = U.cur, w = worldOfModel(M) || (M.ctx && M.ctx.w);
      var T = n && n.from === 'planet' ? U.order.map(function (id) { return U.models[id]; }).filter(function (X) { return X.city && X.world === w && X.city.name === n.name; })[0] : null;
      if (T) { U.open(T); return; }
      U.sel = { kind: 'region', id: a.dataset.region }; inspector(); }; });
    root.querySelectorAll('[data-blockcell]').forEach(function (a) { a.onclick = function (e) { e.preventDefault(); U.sel = { kind: 'cell', id: +a.dataset.blockcell }; inspector(); drawMap(); }; });
    root.querySelectorAll('[data-pblock],[data-pbld],[data-pgate]').forEach(function (a) { a.onclick = function (e) { e.preventDefault(); var d = a.dataset; U.sel = d.pblock !== undefined ? { kind: 'block', id: +d.pblock } : d.pbld !== undefined ? { kind: 'bldg', id: d.pbld } : { kind: 'gate', id: +d.pgate }; inspector(); if (U.view === 'map') drawMap(); }; });
    root.querySelectorAll('[data-regen]').forEach(function (b) { b.onclick = function () { var M = U.cur, st = b.dataset.regen; mutate(M, function () { generate(M, { stage: st, cascade: !$('stNoCascade') || !$('stNoCascade').checked }); }); status('Regenerated ' + ST.STAGE_LABEL[st].toLowerCase()); }; });
    root.querySelectorAll('[data-slock]').forEach(function (c) { c.onchange = function () { var M = U.cur; mutate(M, function () { M.stageLocks[c.dataset.slock] = c.checked; }); }; });
    root.querySelectorAll('[data-lock]').forEach(function (c) { c.onchange = function () { var M = U.cur; mutate(M, function () { M.locks[c.dataset.lock] = c.checked; ST.check(M, M.ctx); }); }; });
    root.querySelectorAll('[data-edit]').forEach(function (b) { b.onclick = function () { editField(b.dataset.edit); }; });
    bindEvents(root);
    root.querySelectorAll('[data-clear]').forEach(function (b) { b.onclick = function () { var M = U.cur, k = b.dataset.clear; mutate(M, function () { delete M.user[k]; generate(M); }); writeForm(); }; });
  }
  // the history editor: every edit becomes the session's event list and the town is re-simulated from its history on
  function setEvents(M, lines, msg) {
    mutate(M, function () { M.user.historicalEvents = lines; generate(M, { from: 'history' }); });
    status(msg + ' — re-simulated ' + (lines.length) + ' events');
  }
  function bindEvents(root) {
    var M = U.cur; if (!M || !root.querySelector('.st-evt, #stEvAdd')) return;
    var cur = function () { return (M.ent.events || []).map(function (e) { return { year: e.year, n: e.n, cause: e.cause }; }); };
    var lines = function (arr) { return SP.eventLines(arr.sort(function (a, b) { return a.year - b.year; })); };
    root.querySelectorAll('.st-evy').forEach(function (inp) { inp.onchange = function () { var y = Math.round(+inp.value), a = cur(), k = +inp.dataset.evk; if (!isFinite(y)) return; var f0 = g('founded'), c0 = g('currentYear'); y = Math.max(f0, Math.min(c0, y)); var n = a[k].n; a[k].year = y; setEvents(M, lines(a), n + ' moved to ' + y); }; });
    root.querySelectorAll('.st-evc').forEach(function (inp) { inp.onkeydown = function (e) { if (e.key !== 'Enter') return; var a = cur(), k = +inp.dataset.evk; a[k].cause = inp.value.replace(/[()]/g, '').trim(); setEvents(M, lines(a), 'Cause of the ' + a[k].n.toLowerCase() + ' changed'); }; });
    root.querySelectorAll('[data-evdel]').forEach(function (b) { b.onclick = function () { var a = cur(), k = +b.dataset.evdel, gone = a.splice(k, 1)[0]; setEvents(M, lines(a), 'Removed the ' + gone.n.toLowerCase() + ' of ' + gone.year); }; });
    var add = root.querySelector('#stEvAdd'); if (add) add.onclick = function () {
      var y = Math.round(+$('stEvYear').value), f0 = g('founded'), c0 = g('currentYear');
      if (!$('stEvYear').value || !isFinite(y) || y < f0 || y > c0) { $('stEvYear').classList.add('bad'); status('Give a year between ' + f0 + ' and ' + c0); return; }
      var a = cur(); a.push({ year: y, n: $('stEvName').value, cause: $('stEvCause').value.replace(/[()]/g, '').trim() }); setEvents(M, lines(a), 'Added ' + $('stEvName').value.toLowerCase() + ' in ' + y);
    };
    var acc = root.querySelector('#stEvAccept'); if (acc) acc.onclick = function () { mutate(M, function () { if (ST.source(M, 'historicalEvents') !== 'vault') M.user.historicalEvents = SP.eventLines(M.ent.events); M.locks.historicalEvents = true; generate(M, { from: 'history' }); }); status('History accepted as campaign fact for this session; copy the YAML to keep it'); };
    var rv = root.querySelector('#stEvRevert'); if (rv) rv.onclick = function () { mutate(M, function () { delete M.user.historicalEvents; M.locks.historicalEvents = false; generate(M, { from: 'history' }); }); status('History returned to the simulation'); };
  }
  function regenBtn(stage, label) { return '<button class="st-regen" data-regen="' + stage + '" title="New variation of this section; later sections adapt; locked values stay">↻ ' + esc(label || 'Regenerate') + '</button>'; }
  function list(items, fn) { return items && items.length ? '<ul>' + items.map(function (x) { return '<li>' + fn(x) + '</li>'; }).join('') + '</ul>' : '<p class="hint">None.</p>'; }

  var VIEW_FN = {};
  VIEW_FN.overview = function (M) {
    var C = M.ctx || {}, E = M.ent, cls = ST.cls(M), site = E.site || {}, h = '';
    h += '<h1>' + esc(g('name')) + '</h1><p class="hint">' + esc(g('class')) + ' · ' + esc(D.profileOf(g('profile')).label) + (M.note ? ' · note <code>' + esc(M.note.path) + '</code>' : ' · session settlement (not in the vault)') + '</p>';
    h += '<div class="statblock">' + [['Population', WM.fmtNum(g('population') || 0) + ' (' + (g('populationType') || 'Estimate').toLowerCase() + ')', 'population'], ['Status', g('status') + ', ' + String(g('populationTrend') || '').toLowerCase(), 'status'], ['Founded', g('founded') + ' (' + g('age') + ' yrs)', 'founded'],
      ['Mood', g('mood'), 'mood'], ['Effective TL', 'TL' + g('effectiveTL') + (C.tl !== g('effectiveTL') ? ' (world TL' + C.tl + ')' : ''), 'effectiveTL'], ['Scale', g('scale') + ' · detail tier ' + cls.tier, 'scale'], ['Government', g('government'), 'government'], ['Actual power', ln(g('actualPower')), 'actualPower']]
      .map(function (s) { return '<div class="stat"><small>' + esc(s[0]) + ' ' + src(M, s[2]) + '</small><b><a class="st-f" data-f="' + s[2] + '">' + esc(s[1]) + '</a></b></div>'; }).join('') + '</div>';
    h += '<h2>Why it exists</h2><p><b>' + esc(g('foundingReason')) + '.</b> ' + esc(cap(g('purpose'))) + '.' + ((g('secondaryPurposes') || []).length ? ' Also: ' + esc(g('secondaryPurposes').join('; ')) + '.' : '') + ' Founded by ' + esc(show(g('founder'))) + ((g('patron') || []).length ? ' for ' + esc(show(g('patron'))) : '') + ' (' + esc(String(g('originType') || '').toLowerCase()) + ' origin).</p>';
    h += '<p class="hint"><a class="st-f" data-f="foundingReason">Why this founding reason?</a> · <a class="st-f" data-f="siteType">Why this site?</a> · <a class="st-f" data-f="class">Why this class?</a></p>';
    h += '<h2>Character</h2><div class="kv">' + fv(M, 'communityTags', 'Community tags') + (has(g('courtTags')) ? fv(M, 'courtTags', 'Court tags') : '') + fv(M, 'culture') + fv(M, 'reputation') + '</div>';
    h += tagGloss(M);
    h += '<h2>Pressing problems</h2>' + list(E.problems, function (p) { return '<a data-problem="' + p.id + '"><b>' + esc(p.text) + '</b></a> <span class="muted">(' + esc(p.cat) + ')</span> ' + links(p.links); });
    h += '<h2>World context</h2>';
    if (C.w) {
      h += '<div class="kv"><div>World</div><div>' + esc(C.w.name) + ' <span class="muted">' + esc(C.w.ext && C.w.ext.vaultPath ? C.w.ext.vaultPath : 'generated world') + '</span></div><div>System</div><div>' + esc(C.sys ? C.sys.hex + ' ' + C.sys.name : '—') + '</div>' +
        '<div>Population</div><div>' + (C.worldPop >= 0 ? WM.fmtNum(C.worldPop) : 'unknown') + '</div><div>Tech</div><div>TL' + esc(C.tl) + '</div><div>Air</div><div>' + esc(C.atm) + (C.breathable ? '' : ' (sealed living)') + '</div><div>Trade</div><div>' + esc(C.tradeClass) + ' · ' + esc((C.tradeTags || []).join(', ')) + '</div>' +
        '<div>Factions here</div><div>' + esc((C.factions || []).map(function (f) { return f.name; }).join(', ') || 'none in the vault') + '</div><div>Neighbours</div><div>' + esc((C.neighbours || []).slice(0, 5).map(function (n) { return n.name + ' (' + n.where + ')'; }).join(', ') || 'none') + '</div></div>';
      if ((C.tagFx || []).length) h += '<h3>World tags at work</h3>' + list(C.tagFx, function (t) { return '<b>' + esc(t.tag) + '</b>: themes ' + esc((t.fx.th || []).join(', ')) + (t.fx.ind ? '; industries ' + esc(t.fx.ind.join(', ')) : '') + (t.fx.found ? '; founding ' + esc(t.fx.found.join(', ')) : '') + (t.fx.hz ? '; hazard ' + esc(t.fx.hz) : '') + (t.fx.prob ? '; problems ' + esc(t.fx.prob) : ''); });
    } else h += '<p class="hint">Not linked to a planet in the sector. Values that would come from a world are assumed.</p>';
    if ((C.missing || []).length) h += '<h3>Missing context</h3>' + list(C.missing, esc);
    h += '<h2>Outlook</h2><p>' + esc(g('futureOutlook')) + '</p>';
    return h;
  };
  function tagGloss(M) {
    var tags = (g('communityTags') || []).map(function (t) { return [t, WM.WWN.find(t, 'community') || D.URBAN_TAGS.filter(function (u) { return u.n === t; })[0]]; }).concat((g('courtTags') || []).map(function (t) { return [t, WM.WWN.find(t, 'court')]; }));
    if (!tags.length) return '';
    return list(tags, function (x) { var th = x[1] ? D.themesOf(x[0], x[1].g) : []; return '<b>' + esc(x[0]) + '</b> — ' + esc(x[1] ? x[1].g : 'custom tag') + (th.length ? ' <span class="muted">→ ' + esc(th.join(', ')) + '</span>' : '') + (x[1] && x[1].cat === 'urban' ? ' <span class="muted">(application tag)</span>' : ''); }) + '<p class="hint small">Tags feed the themes that weight government, factions, problems, districts and history. Tag names follow WWN (or are this tool’s urban tags); the glosses are this tool’s own.</p>';
  }
  VIEW_FN.places = function (M) {
    var E = M.ent, h = '<h1>Places</h1><p>' + regenBtn('physical', 'Districts and map') + ' ' + regenBtn('facilities', 'Facilities') + '</p>';
    h += '<div class="kv">' + fv(M, 'siteType', 'Site') + fv(M, 'terrain') + fv(M, 'climate') + fv(M, 'waterSource') + fv(M, 'hazards') + fv(M, 'layout') + fv(M, 'density') + fv(M, 'footprint') + fv(M, 'construction') + (has(g('specialMorphology')) ? fv(M, 'specialMorphology', 'Morphology') : '') + '</div>';
    if ((E.site || {}).candidates && E.site.candidates.length) h += '<p class="hint small">Site candidates (application suitability score): ' + esc(E.site.candidates.map(function (c) { return c.type + ' ' + c.score; }).join(' · ')) + '. Terrain is synthetic.</p>';
    h += mapSummary(M);
    h += '<h2>' + (ST.cls(M).tier <= 1 ? 'Areas' : 'Districts') + '</h2><table><tr><th>Name</th><th>Type</th><th>Residents</th><th>Controlled by</th><th>Security</th><th>Since</th><th>Facilities</th></tr>' + (E.districts || []).map(function (d) {
      return '<tr><td>' + chip('district', d.id, d.name) + '</td><td>' + esc(d.type) + '</td><td>' + WM.fmtNum(d.pop) + '</td><td>' + esc(d.controllerName) + '</td><td>' + esc(d.security) + '</td><td>' + esc(d.since || '') + '</td><td>' + d.facilities.map(function (f) { return chipFor({ kind: 'facility', id: f }); }).join(' ') + '</td></tr>'; }).join('') + '</table>';
    if ((E.neighbourhoods || []).length) h += '<h3>Neighbourhoods</h3><table><tr><th>Neighbourhood</th><th>District</th><th>Residents</th><th>Standing</th><th>Issue</th></tr>' + E.neighbourhoods.map(function (n) { return '<tr><td>' + chip('nb', n.id, n.name) + '</td><td>' + esc(n.districts.map(function (id) { return (ent('district', id) || {}).name; }).join(' / ')) + '</td><td>' + WM.fmtNum(n.pop) + '</td><td>' + esc(n.standing || '—') + '</td><td>' + esc(n.issue) + '</td></tr>'; }).join('') + '</table>';
    var mp0 = E.map;
    if (mp0 && mp0.util && Object.keys(mp0.util).length) {
      h += '<h2>Utilities and dependencies</h2><table><tr><th>System</th><th>How</th><th>Served</th><th>Comes from</th><th>Left out</th></tr>' + Object.keys(mp0.util).map(function (k) { var u = mp0.util[k]; return '<tr><td><i class="st-sw" style="background:' + UCOL(u) + '"></i> ' + esc(u.label) + '</td><td>' + esc(u.how) + '</td><td>' + Math.round(u.coverage * 100) + '%</td><td>' + (u.sources.map(function (s) { return s.fid ? chip('facility', s.fid, s.name) : esc(s.name); }).join(', ') || '—') + (u.single ? ' <span class="lv-warning">single source</span>' : '') + '</td><td>' + esc(u.unserved.map(function (x) { return x.name + ' (' + x.share + '% served)'; }).join(', ') || '—') + (u.unserved.length ? '<br><span class="muted small">They ' + esc(MPsys(k).unserved) + '.</span>' : '') + '</td></tr>'; }).join('') + '</table>';
      var fails = []; Object.keys(mp0.util).forEach(function (k) { mp0.util[k].sources.forEach(function (s) { if (s.failure) fails.push(s.failure); }); });
      if (fails.length) h += '<h3>Points of failure</h3>' + list(fails, esc) + '<p class="hint small">Networks follow the mapped streets from each works (application model); turn on Utility networks in the map’s layers, or the Infrastructure view, to see them. Clicking a works shows who depends on it.</p>';
    }
    if (mp0 && mp0.region && (mp0.region.nodes || []).length) {
      h += '<h2>The region</h2><table><tr><th>Place</th><th>Kind</th><th>Where</th><th>Tie to ' + esc(g('name') || 'the town') + '</th><th>Reached</th></tr>' + mp0.region.nodes.map(function (n) { return '<tr><td><a class="st-chip" data-region="' + n.id + '">' + esc(n.name) + '</a></td><td>' + esc(n.kind) + (n.pop ? ' <span class="muted">(~' + WM.fmtNum(n.pop) + ')</span>' : '') + '</td><td>' + (n.offworld ? 'off-world' : esc(n.km + ' km ' + n.bearing)) + '</td><td>' + esc(n.rel) + '</td><td>' + esc(n.route) + '</td></tr>'; }).join('') + '</table>' + ((mp0.region.zones || []).filter(function (z) { return z.kind !== 'river'; }).length ? '<p class="small">Wild country: ' + esc(mp0.region.zones.filter(function (z) { return z.kind !== 'river'; }).map(function (z) { return z.name + (z.dir && z.dir !== 'all round' ? ' to the ' + z.dir : ' all round'); }).join('; ')) + '.</p>' : '') + '<p class="hint small">' + (mp0.region.planet ? 'Cities and ruins from the simulated planet; the rest by application rule.' : 'No simulated planet: placed by the town’s terrain and themes (application rule).') + ' Switch the map’s scale to Region to see it.</p>';
    }
    h += '<h2>Facilities</h2><table><tr><th>Facility</th><th>Category</th><th>Condition</th><th>Capacity</th><th>Access</th><th>Operator</th></tr>' + (E.facilities || []).map(function (f) {
      return '<tr><td>' + chip('facility', f.id, f.local ? cap(f.local.replace(/^the /, '')) : f.name) + (f.session ? ' <i class="b-user">added</i>' : '') + '</td><td>' + esc(f.cat) + '</td><td>' + esc(f.condition) + '</td><td>' + esc(f.capacity) + '</td><td>' + esc(f.access) + '</td><td>' + esc(f.owner || 'unknown') + '</td></tr>'; }).join('') + '</table>';
    h += '<h3>Critical systems</h3>' + list(E.critical, function (c) { return '<b>' + esc(cap(c.system)) + '</b>: ' + chip('facility', c.facility, c.name) + ' (' + esc(c.condition.toLowerCase()) + ') — ' + esc(c.failure); });
    h += '<div class="kv">' + fv(M, 'powerSource') + fv(M, 'waterInfrastructure') + fv(M, 'transport') + fv(M, 'portType') + (has(g('portCapacity')) ? fv(M, 'portCapacity') : '') + fv(M, 'defences') + '</div>';
    return h;
  };
  function mapSummary(M) {
    var map = M.ent.map; if (!map) return '';
    var km = function (v) { return v < 1 ? Math.round(v * 100) + ' ha' : v.toFixed(v < 10 ? 1 : 0) + ' km²'; }, h = '<h2>Map</h2><p class="hint small">' + (map.synthetic ? 'Synthetic: an application model built from the settlement, its site and world. ' : '') + 'Open the Map view to explore it; copy the YAML to keep it (the <code>settlementMap…</code> properties rebuild this exact map).</p><div class="kv">';
    h += '<div>Scale</div><div>' + map.cellM + ' m per cell; the map covers ' + km(map.W * map.H * map.cellM * map.cellM / 1e6) + ' ' + src(M, 'mapScale') + '</div>';
    h += '<div>Built area</div><div>' + km(map.footKm2) + (map.occupancy < 0.97 ? ', ' + Math.round(100 * (1 - map.occupancy)) + '% of it now empty (peak about ' + WM.fmtNum(map.peak) + ' people)' : '') + '</div>';
    if (map.form === 'terrain') h += '<div>Features</div><div>' + esc((g('mapFeatures') || []).join('; ') || 'none') + ' ' + src(M, 'mapFeatures') + '</div>';
    if (map.foundingWhy) h += '<div>First site</div><div>' + esc(map.foundingWhy) + '</div>';
    if ((map.rivers || []).length) h += '<div>Water</div><div>' + esc(map.rivers.map(function (r) { return r.kind + ' about ' + r.widthM + ' m wide' + (r.from ? ', flowing ' + r.from + ' to ' + r.to : ''); }).join('; ')) + '</div>';
    if (map.wind) h += '<div>Wind</div><div>Prevailing from the ' + esc(map.wind.from) + ': industry and refuse sit downwind</div>';
    var br = []; map.roads.forEach(function (r) { (r.bridges || []).forEach(function (b) { if (b.kind && b.lenM) br.push(b.kind + ' (' + b.lenM + ' m)' + (r.name ? ' on ' + r.name : '')); }); });
    var named = map.roads.filter(function (r) { return r.name && r.cls === 'main'; }).map(function (r) { return r.name + ' (' + r.kind.toLowerCase() + ')'; });
    if (named.length) h += '<div>Main roads</div><div>' + esc(named.join('; ')) + ' ' + src(M, 'mapRoads') + '</div>';
    if (br.length) h += '<div>Crossings</div><div>' + esc(br.filter(function (x, i, a) { return a.indexOf(x) === i; }).slice(0, 8).join('; ')) + '</div>';
    if ((map.rail || []).length) h += '<div>Rail</div><div>' + esc(map.rail.map(function (r) { return r.kind; }).join(', ')) + '</div>';
    if (map.walls) h += '<div>Walls</div><div>' + esc(map.walls.kind + ': ' + (map.walls.whole ? 'around the whole settlement' : 'around the old town') + ', ' + map.walls.gates.length + ' gate' + (map.walls.gates.length === 1 ? '' : 's')) + ' ' + src(M, 'mapWalls') + '</div>';
    if (map.fieldKm2) h += '<div>Fields</div><div>' + km(map.fieldKm2) + ', growing about ' + Math.round((map.fieldShare || 0) * 100) + '% of the food the settlement eats (application estimate)</div>'; else if (map.fieldNote) h += '<div>Fields</div><div>' + esc(map.fieldNote) + '</div>';
    if (map.streetSpacingM) h += '<div>Streets</div><div>' + (/Planned/.test(g('layout') || '') ? 'A grid' : 'Lanes') + ' about ' + map.streetSpacingM + ' m apart</div>';
    if (map.anchor) h += '<div>On the planet</div><div>' + esc(map.anchor.where + ' — ' + map.anchor.how + (map.anchor.biome ? '; ' + map.anchor.biome.toLowerCase() : '') + '; ' + map.anchor.alt + ' m above sea level') + ' ' + src(M, 'mapLocation') + ' <a class="st-surf" href="#">Show on the surface map</a></div>'
      + '<div>Extent</div><div>' + esc((map.W * map.cellM / 1000).toFixed(map.W * map.cellM >= 10000 ? 0 : 1) + ' × ' + (map.H * map.cellM / 1000).toFixed(map.H * map.cellM >= 10000 ? 0 : 1) + ' km, centred on the town’s planet cell (' + (map.anchor.cellKm || '?') + ' km across); the surface map draws this frame and the built area inside it') + '</div>'
      + ((map.anchor.routes || []).filter(function (r) { return r.kind === 'land'; }).length ? '<div>Planet roads</div><div>' + esc(map.anchor.routes.filter(function (r) { return r.kind === 'land'; }).map(function (r) { return r.dir + (r.to ? ' to ' + r.to : ''); }).join('; ')) + ' — the town’s main roads leave along them</div>' : '');
    if (has(g('architecture'))) h += '<div>Architecture</div><div>' + esc(g('architecture')) + ' ' + src(M, 'architecture') + '</div>';
    if (map.walls && map.walls.built) h += '<div>Walls dated</div><div>' + esc('Raised ' + map.walls.built + (map.walls.why ? ' (' + map.walls.why.toLowerCase() + ')' : '') + (map.walls.demolished ? '; pulled down ' + map.walls.demolished + ' for a boulevard' : '')) + '</div>';
    if (map.levee) h += '<div>Levees</div><div>Raised ' + map.levee.year + ' after the flood of ' + map.levee.after + '</div>';
    if (map.tripsPerDay) { var busy = map.roads.filter(function (r) { return r.name && r.flow; }).sort(function (a, b) { return b.flow - a.flow; }).slice(0, 5); h += '<div>Traffic</div><div>About ' + WM.fmtNum(map.tripsPerDay) + ' journeys a day. Busiest: ' + esc(busy.map(function (r) { return r.name; }).join(', ')) + (map.roads.some(function (r) { return r.promoted; }) ? '. ' + map.roads.filter(function (r) { return r.promoted; }).length + ' lanes grew into through-streets with the traffic' : '') + '</div>'; }
    if ((map.exitTrade || []).length) h += '<div>Ways in</div><div>' + esc(map.exitTrade.map(function (x) { return x.name + ' (about ' + WM.fmtNum(x.loads) + ' loads a day)'; }).join('; ')) + '</div>';
    h += '</div>';
    if ((map.events || []).length) h += '<h3>What happened to the streets</h3>' + list(map.events.slice().sort(function (a, b) { return a.year - b.year; }), function (e) { return '<a data-year="' + e.year + '" title="Show the map in this year">' + e.year + '</a> <b>' + esc(e.name) + '</b> — ' + esc(e.text) + (e.rebuilt ? ' (rebuilt by ' + e.rebuilt + ')' : ''); });
    var dl = (M.ent.districts || []).filter(function (d) { return d.standing; });
    if (dl.length) h += '<h3>Standing and building</h3><table><tr><th>District</th><th>Standing</th><th>Trend</th><th>Mostly built of</th><th>Borders</th></tr>' + dl.map(function (d) { return '<tr><td>' + chip('district', d.id, d.name) + '</td><td>' + esc(d.standing) + '</td><td>' + esc(d.trend) + '</td><td>' + esc(d.architecture) + '</td><td>' + esc((d.borders || []).map(function (b) { return b.level + ' with ' + b.with; }).join('; ') || '—') + '</td></tr>'; }).join('') + '</table>';
    if ((map.checkpoints || []).length) h += '<h3>Checkpoints</h3>' + list(map.checkpoints, function (c) { return chip('checkpoint', c.id, c.kind) + ' on ' + esc(c.road || 'the road') + ' between ' + esc(c.a) + ' and ' + esc(c.b) + ' <span class="muted">(' + esc(c.level) + '; held by ' + esc(c.held) + ')</span>'; });
    if ((map.places || []).length) {
      h += '<details class="st-tg"><summary><b>Named places</b> (' + map.places.length + ')</summary><table><tr><th>Place</th><th>Kind</th><th>Address</th><th>Kept by</th></tr>' + map.places.map(function (p) { var n = p.npc ? ent('npc', p.npc) : null; return '<tr><td>' + chip('place', p.id, p.name) + '</td><td>' + esc(p.kind) + '</td><td>' + esc(p.address) + '</td><td>' + (n ? chip('npc', n.id, n.name) : esc(p.owner)) + '</td></tr>'; }).join('') + '</table></details>';
      var streets = map.roads.filter(function (r) { return r.name; }), seen = {};
      h += '<details class="st-tg"><summary><b>Street directory</b> (' + streets.filter(function (r) { if (seen[r.name]) return false; seen[r.name] = 1; return true; }).length + ')</summary><table><tr><th>Street</th><th>Kind</th><th>Through</th><th>Traffic</th><th>Since</th></tr>' + (function () { var s2 = {}; return streets.filter(function (r) { if (s2[r.name]) return false; s2[r.name] = 1; return true; }).sort(function (a, b) { return a.name < b.name ? -1 : 1; }).map(function (r) { var ds = {}; r.cells.forEach(function (c) { var k = map.foot[c]; if (k >= 0 && M.ent.districts[k]) ds[M.ent.districts[k].name] = 1; }); return '<tr><td>' + esc(r.name) + '</td><td>' + esc(r.kind) + (r.promoted ? ' <span class="muted">(grew with traffic)</span>' : '') + '</td><td>' + esc(Object.keys(ds).join(', ')) + '</td><td>' + (r.flow ? WM.fmtNum(r.flow) + '/day' : 'quiet') + '</td><td>' + esc(r.since || '') + '</td></tr>'; }).join(''); })() + '</table></details>';
    }
    return h;
  }
  VIEW_FN.community = function (M) {
    var E = M.ent, h = '<h1>Community</h1><p>' + regenBtn('identity', 'Identity') + ' ' + regenBtn('power', 'Government and factions') + ' ' + regenBtn('people', 'People') + '</p>';
    h += '<h2>Formal and actual power</h2><div class="kv">' + fv(M, 'government') + fv(M, 'leader', 'Formal leader') + fv(M, 'actualPower', 'Actual power') + fv(M, 'legitimacy') + fv(M, 'security') + fv(M, 'law') + fv(M, 'authorities') + fv(M, 'externalControl', 'External control') + fv(M, 'politicalStatus', 'Status') + fv(M, 'institutions') + '</div>';
    if (M.why.actualPower) h += '<p class="hint">' + esc(M.why.actualPower) + '</p>';
    h += tagGloss(M);
    h += '<h2>Factions</h2><table><tr><th>Faction</th><th>Kind</th><th>Wants</th><th>Strength</th><th>Stance</th><th>Base</th></tr>' + (E.factions || []).map(function (f) {
      return '<tr><td>' + chip('faction', f.id, f.name) + (f.fromVault ? ' <i class="b-vault">vault</i>' : f.local ? ' <i class="b-generated">local</i>' : '') + (f.actualPower ? ' <b>★</b>' : '') + '</td><td>' + esc(f.kind) + '</td><td>' + esc(f.goal || '') + '</td><td>' + esc(f.strength) + '/5</td><td>' + esc(f.relation) + '</td><td>' + (f.base ? chipFor({ kind: 'facility', id: f.base }) : '') + '</td></tr>'; }).join('') + '</table>';
    h += '<h2>People</h2><table><tr><th>Name</th><th>Role</th><th>Public face</th><th>Influence</th><th>Wants</th><th>Attitude</th><th>Where</th></tr>' + (E.npcs || []).map(function (n) {
      return '<tr><td>' + chip('npc', n.id, n.name) + '</td><td>' + esc(n.role) + '</td><td>' + esc(n.public) + '</td><td>' + n.influence + '/5</td><td>' + esc(n.motive) + '</td><td>' + esc(n.attitude) + '</td><td>' + (n.location ? chipFor({ kind: 'facility', id: n.location }) : '') + '</td></tr>'; }).join('') + '</table>';
    h += '<h2>Social composition</h2><table><tr><th>Group</th><th>Share</th><th>About</th><th>Standing</th></tr>' + (E.groups || []).map(function (gp) { return '<tr><td>' + esc(gp.name) + '</td><td>' + gp.share + '%</td><td>' + WM.fmtNum(gp.pop) + '</td><td>' + esc(gp.standing) + '</td></tr>'; }).join('') + '</table><p class="hint small">Groups overlap; shares are an application estimate.</p>';
    h += '<div class="kv">' + fv(M, 'species') + fv(M, 'languages') + fv(M, 'foundingPopulation', 'Founders') + fv(M, 'transientPopulation', 'Transients') + '</div>';
    return h;
  };
  VIEW_FN.economy = function (M) {
    var E = M.ent, ec = E.econ || { flows: [], imports: [], exports: [] }, h = '<h1>Economy</h1><p>' + regenBtn('economy', 'Economy') + '</p>';
    h += '<div class="kv">' + fv(M, 'economicProfile', 'Profile') + fv(M, 'industries') + fv(M, 'livelihoods') + fv(M, 'majorEmployers', 'Employers') + fv(M, 'resources') + fv(M, 'ownership') + fv(M, 'taxation') + fv(M, 'markets') + fv(M, 'tradeRoutes', 'Routes') + fv(M, 'economicDependencies', 'Depends on') + '</div>';
    h += '<h2>Production and consumption</h2><p class="hint small">Tons per month by the sector economy’s cargo types (application estimate from <code>WM.Economy.survey</code>, specialised by industry). No separate commodity list is used.</p>';
    var rows = ec.flows.filter(function (f) { return f.out || f.dem; }).sort(function (a, b) { return Math.abs(b.out - b.dem) - Math.abs(a.out - a.dem); });
    var mx = rows.reduce(function (a, f) { return Math.max(a, f.out, f.dem); }, 1);
    h += '<table><tr><th>Cargo type</th><th>Output</th><th>Demand</th><th>Balance</th><th></th></tr>' + rows.map(function (f) { var b = f.out - f.dem; return '<tr><td>' + esc(f.type) + '</td><td>' + WM.fmtNum(f.out) + '</td><td>' + WM.fmtNum(f.dem) + '</td><td class="' + (b > 0 ? 'good' : b < 0 ? 'bad' : '') + '">' + (b > 0 ? '+' : '') + WM.fmtNum(b) + '</td><td><span class="st-bar"><i style="width:' + Math.round(100 * f.out / mx) + '%"></i><b style="width:' + Math.round(100 * f.dem / mx) + '%"></b></span></td></tr>'; }).join('') + '</table>';
    h += '<h3>Imports</h3>' + list(ec.imports, function (x) { return '<b>' + esc(x.type) + '</b> ' + WM.fmtNum(x.tons) + ' t/month — ' + esc(x.goods.join(', ')); });
    h += '<h3>Exports</h3>' + list(ec.exports, function (x) { return '<b>' + esc(x.type) + '</b> ' + WM.fmtNum(x.tons) + ' t/month — ' + esc(x.goods.join(', ')); });
    if (E.port) h += '<h3>Port</h3><p>' + esc(E.port.type) + ': about ' + E.port.through + ' arrivals a month <span class="muted">(application estimate; the world’s starport is a separate value)</span>.</p>';
    if (E.logistics) { var L = E.logistics; h += '<h2>Outpost supply</h2><p>Resupply every ' + L.interval + ' month(s) · interruption risk <b>' + esc(L.risk) + '</b>. ' + esc(L.ifCut) + '</p><table><tr><th>Need</th><th>Status</th><th>Source</th><th>Days of stock</th></tr>' + L.stocks.map(function (s) { return '<tr><td>' + esc(s.n) + '</td><td class="' + (s.status === 'Critical' ? 'bad' : s.status === 'Surplus' ? 'good' : '') + '">' + esc(s.status) + '</td><td>' + esc(s.source) + '</td><td>' + s.days + '</td></tr>'; }).join('') + '</table><p class="hint small">Abstract stock bands, an application model in the spirit of Distant Lights.</p>'; }
    if ((E.hinterland || []).length) h += '<h2>Hinterland</h2>' + list(E.hinterland, function (x) { return esc(x.name) + ' <span class="muted">(' + esc(x.kind) + ')</span> ' + esc(x.rel) + ' ' + esc(g('name')); }) + '<div class="kv">' + fv(M, 'urbanisation') + '</div>';
    var warn = (M.validation || []).filter(function (v) { return /Import|Trade|Port|Facilities|Industries|Patron|Population/.test(v.prop || '') && v.level !== 'info'; });
    if (warn.length) h += '<h2>Plausibility</h2>' + list(warn, function (v) { return '<span class="lv-' + v.level + '">' + v.level + '</span> ' + esc(v.text); });
    return h;
  };
  VIEW_FN.history = function (M) {
    var E = M.ent, h = '<h1>History</h1><p>' + regenBtn('history', 'History') + ' <span class="hint">Mode: ' + esc(g('simulationInterval')) + ' (change it in the rail)</span></p>';
    if (!(E.popHistory || []).length) return h + '<p class="hint">History is off for this settlement. Choose Timeline or a simulation interval in the rail and generate.</p>';
    var ph = E.popHistory, y0 = ph[0].year, y1 = ph[ph.length - 1].year, mx = ph.reduce(function (a, p) { return Math.max(a, p.pop); }, 1), Wd = 640, Ht = 120;
    var pts = ph.map(function (p) { return ((p.year - y0) / Math.max(1, y1 - y0) * Wd).toFixed(1) + ',' + (Ht - p.pop / mx * (Ht - 6)).toFixed(1); }).join(' ');
    h += '<svg class="st-spark" viewBox="0 0 ' + Wd + ' ' + (Ht + 16) + '" preserveAspectRatio="none"><polyline points="' + pts + '"/>' + (E.events || []).map(function (e) { var x = (e.year - y0) / Math.max(1, y1 - y0) * Wd; return '<line x1="' + x + '" x2="' + x + '" y1="0" y2="' + Ht + '" class="ev-' + e.cat + '"><title>' + esc(e.year + ' ' + e.n) + '</title></line>'; }).join('') + '<text x="0" y="' + (Ht + 14) + '">' + y0 + '</text><text x="' + Wd + '" y="' + (Ht + 14) + '" text-anchor="end">' + y1 + ' · ' + WM.fmtNum(ph[ph.length - 1].pop) + '</text></svg>';
    h += '<p class="hint small">Population hindcast (peak ' + WM.fmtNum(mx) + '). ' + esc(M.why.history || '') + '</p>';
    h += '<h2>Phases</h2>' + list(E.phases, function (p) { return '<b>' + esc(p.phase) + '</b> ' + p.from + (p.to !== p.from ? '–' + p.to : ''); });
    var evSrc = ST.source(M, 'historicalEvents'), derivedEv = /^(Walls raised|Walls demolished|Levees built)$/;
    h += '<h2>Events ' + src(M, 'historicalEvents') + '</h2><p class="hint small">' + (E.histFixed ? (evSrc === 'vault' ? 'The note sets this sequence; edits here are a session override and the note is not changed.' : 'This sequence has been edited in this session; the simulation follows it and adds no random events.') + (M.locks.historicalEvents ? ' <b>Accepted as campaign fact</b> (locked).' : '') : 'Simulated. Change a year, remove an event or add one: the population, the map and its scars are re-simulated around the edit.') + '</p>';
    h += '<table class="st-evt"><tr><th>Year</th><th>Event</th><th>Cause</th><th>Effect</th><th>Trace today</th><th></th></tr>' + (E.events || []).map(function (e, k) { var fixedRow = derivedEv.test(e.n);
      return '<tr' + (e.edited ? ' class="st-edited"' : '') + '><td>' + (fixedRow ? e.year : '<input type="number" class="st-evy" data-evk="' + k + '" value="' + e.year + '" min="' + (g('founded') || 0) + '" max="' + (g('currentYear') || 0) + '" title="Change the year: the town is re-simulated">') + '</td><td>' + esc(e.n) + (e.map ? ' <span class="muted" title="Caused by the ground the town stands on">(ground)</span>' : '') + '</td><td>' + (fixedRow ? esc(e.cause) : '<input class="st-evc" data-evk="' + k + '" value="' + esc(e.cause) + '" title="Edit the cause (Enter to apply)">') + '</td><td>' + esc(e.effect) + '</td><td>' + esc(e.trace) + (e.district ? ' ' + chipFor({ kind: 'district', id: e.district }) : '') + (e.where ? '<br><a class="small" data-year="' + e.year + '" title="Show the map in this year">◷ ' + esc(e.where) + '</a>' : '') + '</td><td>' + (fixedRow ? '<span class="muted small" title="Dated by the map from the town’s growth and wars">map</span>' : '<button class="ghost" data-evdel="' + k + '" title="Remove this event and re-simulate">✕</button>') + '</td></tr>'; }).join('') + '</table>';
    h += '<div class="row st-evadd"><input type="number" id="stEvYear" placeholder="year" min="' + (g('founded') || 0) + '" max="' + (g('currentYear') || 0) + '" style="width:7em"><select id="stEvName">' + SP.EVENT_NAMES.map(function (n) { return '<option>' + esc(n) + '</option>'; }).join('') + '</select><input id="stEvCause" placeholder="cause (optional)" style="flex:1;min-width:8em"><button id="stEvAdd">Add event</button></div>';
    h += '<div class="row"><button id="stEvAccept" title="Keep this sequence through regeneration (a session lock; copy the YAML to keep it in the note)">' + (M.locks.historicalEvents ? '✓ Accepted' : 'Accept as campaign fact') + '</button>' + (evSrc === 'user' ? ' <button id="stEvRevert" title="Drop the edits and let the simulation choose the events again">Return to the simulation</button>' : '') + '</div>';
    var fs = (E.factions || []).filter(function (f) { return f.since; });
    if (fs.length) h += '<h3>Where the factions came from</h3>' + list(fs, function (f) { return chip('faction', f.id, f.name) + ' since ' + f.since + ': ' + esc(f.origin); });
    h += '<p class="hint small">Edits are session-only. Accepted sequences are copied out as <code>settlementHistoricalEvents</code>, which the note can keep: a note that lists its events is always simulated around them. Walls and levees are dated by the map itself.</p>';
    return h;
  };
  VIEW_FN.campaign = function (M) {
    var A = M.ent.adv || {}, h = '<h1>Campaign</h1><p>' + regenBtn('problems', 'Problems') + ' ' + regenBtn('campaign', 'Campaign material') + '</p>';
    h += '<h2>Pressing problems</h2>' + list(M.ent.problems, function (p) { return '<a data-problem="' + p.id + '"><b>' + esc(p.text) + '</b></a> <span class="muted">(' + esc(p.cat) + (p.tagDriven ? ', from a world tag' : '') + ')</span><br><span class="small">Cause: ' + esc(p.cause) + '. If ignored: ' + esc(p.consequence) + '. Ways out: ' + esc(p.resolutions.join('; ')) + '.</span> ' + links(p.links); });
    [['Friends', 'friends'], ['Enemies', 'enemies'], ['Complications', 'complications'], ['Things', 'things'], ['Opportunities', 'opportunities'], ['Secrets', 'secrets']].forEach(function (s) { h += '<h2>' + s[0] + '</h2>' + list(A[s[1]], function (x) { return esc(x.text) + ' ' + links(x.links); }); });
    h += '<h2>Rumours</h2>' + list(A.rumours, function (r) { return esc(r.text) + ' <span class="muted">' + (r.true ? 'true' : 'false') + '</span> ' + links(r.links); });
    h += '<h2>Places</h2>' + list(A.places, function (p) { return chip('facility', p.id, p.name) + ' <span class="muted">' + esc(p.type) + (p.district ? ', ' + esc(p.district) : '') + '</span>: ' + esc(p.purpose) + '. ' + esc(p.controller) + '; ' + esc(p.access.toLowerCase()) + '. Notable: ' + esc(p.feature) + '. Now: ' + esc(p.current) + '. ' + p.npcs.map(function (id) { return chipFor({ kind: 'npc', id: id }); }).join(' '); });
    h += '<h2>If the PCs do nothing</h2><p>' + esc(A.future) + '</p>';
    var hooks = (M.ctx && M.ctx.hooks) || []; if (hooks.length) h += '<h3>Campaign starts on this world (vault)</h3>' + list(hooks, function (k) { return esc(k.name); });
    return h;
  };
  VIEW_FN.data = function (M) {
    var h = '<h1>Data</h1><p class="hint">Every property with its value and source. Overrides and locks are session-only. Locked values survive regeneration; a locked section is not regenerated at all.</p>';
    h += '<h2>Sections</h2><table><tr><th>Section</th><th></th><th>Lock section</th></tr>' + ST.STAGES.map(function (s) { return '<tr><td>' + esc(ST.STAGE_LABEL[s]) + '</td><td>' + regenBtn(s) + '</td><td><input type="checkbox" data-slock="' + s + '"' + (M.stageLocks[s] ? ' checked' : '') + '></td></tr>'; }).join('') + '</table><label class="chk"><input type="checkbox" id="stNoCascade"> Regenerate only that section (later sections keep their content, but may refer to things that changed)</label>';
    var custom = (g('generationMode') === 'Custom') || M.user.generationMode === 'Custom';
    var secs = []; ST.SCHEMA.forEach(function (f) { if (secs.indexOf(f.sec) < 0) secs.push(f.sec); });
    secs.forEach(function (s) {
      h += '<h2>' + esc(s) + '</h2><table class="st-data"><tr><th>Property</th><th>Value</th><th>Source</th><th>Lock</th><th></th></tr>';
      ST.SCHEMA.filter(function (f) { return f.sec === s; }).forEach(function (f) {
        var v = ST.get(M, f.k), srcK = ST.source(M, f.k);
        h += '<tr' + (M.empty[f.k] ? ' title="Present but empty in the note"' : '') + '><td><a class="st-f" data-f="' + f.k + '">' + esc(f.prop) + '</a></td><td id="stv-' + f.k + '">' + esc(has(v) || v === false ? show(v) : M.empty[f.k] ? '(empty in note)' : '') + '</td><td>' + src(M, f.k) + '</td><td><input type="checkbox" data-lock="' + f.k + '"' + (M.locks[f.k] ? ' checked' : '') + (srcK === 'vault' ? ' disabled title="Note values are never overwritten"' : '') + '></td><td>' + (custom || srcK === 'user' ? '<button class="ghost" data-edit="' + f.k + '" title="Set a session override">✎</button>' : '') + (srcK === 'user' ? '<button class="ghost" data-clear="' + f.k + '" title="Remove the override">×</button>' : '') + '</td></tr>';
      });
      h += '</table>';
    });
    if (!custom) h += '<p class="hint small">Switch the mode to Custom in the rail to set any property directly.</p>';
    h += '<h2>Copy out</h2><textarea id="stOut" class="st-out" spellcheck="false">' + esc(ST.toYAML(M, { annotate: true })) + '</textarea>';
    return h;
  };
  function editField(k) {
    var M = U.cur, f = ST.FIELD[k], cell = $('stv-' + k); if (!cell) return;
    var v = ST.get(M, k), cur = Array.isArray(v) ? v.map(function (x) { return typeof x === 'object' ? JSON.stringify(x) : x; }).join(', ') : has(v) ? String(v) : '';
    cell.innerHTML = '<input class="st-edit" value="' + esc(cur) + '"><div class="hint small">Enter to set (lists: comma-separated), Esc to cancel</div>';
    var inp = cell.querySelector('input'); inp.focus(); inp.select();
    inp.onkeydown = function (e) {
      if (e.key === 'Escape') { renderAll(); return; }
      if (e.key !== 'Enter') return;
      var t = inp.value.trim(), val = f.type === 'n' ? parseFloat(t.replace(/[,_\s]/g, '')) : f.type === 'b' ? /^(true|yes)$/i.test(t) : f.type === 'l' || f.type === 'kl' ? t.split(',').map(function (x) { return x.trim(); }).filter(Boolean) : t;
      if (f.type === 'n' && !isFinite(val)) { inp.classList.add('bad'); return; }
      U.customEdits = U.customEdits || {}; U.customEdits[k] = 1;
      mutate(M, function () { if (t === '') delete M.user[k]; else M.user[k] = val; if (k === 'seed') M.seed = String(val); generate(M); });
      writeForm();
    };
  }

  /* ---------- inspector ---------- */
  var plur = function (label, n) { if (n === 1) return label; if (/ with /.test(label)) return label.replace(/^(\S+)/, function (w) { return w + 's'; }); return /s$/.test(label) ? label : label.replace(/y$/, 'ie') + 's'; };
  // the floor plan of a building, one drawing per level, generated when asked for
  function planHtml(M, kind, id) {
    var map = M.ent.map; if (!map || !SP.MAP.planFor) return '';
    var open = U.planOpen === kind + id, P = open ? SP.MAP.planFor(M, map, kind, id) : null;
    if (open && !P) return '<p class="hint small">An open space: no building to plan.</p>';
    return '<details class="st-tg st-plan" data-plan="' + kind + ':' + esc(id) + '"' + (open ? ' open' : '') + '><summary>Floor plan</summary>' + (P ? planSvg(P) + '<p class="hint small">About ' + P.wM + ' × ' + P.dM + ' m' + (P.material ? ', ' + esc(P.material.toLowerCase()) : '') + '. The street is at the bottom; ▲ marks the way in. Rooms follow what such a building needs (application model, deterministic for this place).</p>' : '') + '</details>';
  }
  function planSvg(P) {
    var pad = 1.5, w = P.wM, d = P.dM, base = Math.max(w, d), fs = function (r) { return Math.max(0.7, Math.min(1.6, Math.min(r.w / 7, r.h / 2.4), base / 22)); };
    return P.levels.map(function (L) {
      var rooms = L.rooms.map(function (r) { var f = fs(r), words = r.name.split(' '), lines = r.w / f < r.name.length * 0.62 && words.length > 1 ? [words.slice(0, Math.ceil(words.length / 2)).join(' '), words.slice(Math.ceil(words.length / 2)).join(' ')] : [r.name];
        return '<rect x="' + r.x.toFixed(2) + '" y="' + r.y.toFixed(2) + '" width="' + r.w.toFixed(2) + '" height="' + r.h.toFixed(2) + '" class="st-room' + (/Yard|yard|bay|Stalls|pool/.test(r.name) ? ' open' : '') + '"/>' + lines.map(function (t, j) { return '<text x="' + (r.x + r.w / 2).toFixed(2) + '" y="' + (r.y + r.h / 2 + (j - (lines.length - 1) / 2) * f * 1.15).toFixed(2) + '" font-size="' + f.toFixed(2) + '">' + esc(t) + '</text>'; }).join(''); }).join('');
      var doors = (L.doors || []).map(function (o) { return o.v ? '<line x1="' + o.x.toFixed(2) + '" x2="' + o.x.toFixed(2) + '" y1="' + (o.y - 0.5).toFixed(2) + '" y2="' + (o.y + 0.5).toFixed(2) + '" class="st-door"/>' : '<line y1="' + o.y.toFixed(2) + '" y2="' + o.y.toFixed(2) + '" x1="' + (o.x - 0.5).toFixed(2) + '" x2="' + (o.x + 0.5).toFixed(2) + '" class="st-door"/>'; }).join('');
      var ent0 = L.entrance ? '<path d="M' + (L.entrance.x - 0.8).toFixed(2) + ' ' + (d + 1.3).toFixed(2) + ' L' + L.entrance.x.toFixed(2) + ' ' + (d + 0.2).toFixed(2) + ' L' + (L.entrance.x + 0.8).toFixed(2) + ' ' + (d + 1.3).toFixed(2) + 'Z" class="st-entry"/><line y1="' + d + '" y2="' + d + '" x1="' + (L.entrance.x - 0.6).toFixed(2) + '" x2="' + (L.entrance.x + 0.6).toFixed(2) + '" class="st-door"/>' : '';
      var stair = L.stair || L.name !== 'Ground floor' ? '<text x="' + (w - 0.6).toFixed(2) + '" y="' + (0.6 + base / 30).toFixed(2) + '" font-size="' + (base / 30).toFixed(2) + '" text-anchor="end" class="st-stair">stair ⇅</text>' : '';
      return '<div class="small muted" style="margin-top:6px">' + esc(L.name) + '</div><svg class="st-plansvg" viewBox="' + (-pad) + ' ' + (-pad) + ' ' + (w + 2 * pad) + ' ' + (d + 2 * pad + 0.5) + '" preserveAspectRatio="xMidYMid meet"><rect x="0" y="0" width="' + w + '" height="' + d + '" class="st-shell"/>' + rooms + doors + ent0 + stair + '</svg>';
    }).join('');
  }
  // one block of the map: its street, its age and scars, and the lots on it
  // the plan's blocks, buildings and gates (plan.js)
  function planSelHtml(M, sel) {
    var map = M.ent.map, MPx = SP.MAP, PL = map && MPx.planOf ? MPx.planOf(M, map) : null, gone = '<p class="hint">That is no longer on the plan (the map was regenerated).</p>';
    if (!PL) return gone;
    var dists = M.ent.districts || [], nbs = M.ent.neighbourhoods || [], WL = MPx.BLOCK_LABEL, ha = function (m2) { return m2 >= 10000 ? (m2 / 10000).toFixed(m2 >= 1e5 ? 0 : 1) + ' ha' : WM.fmtNum(Math.round(m2)) + ' m²'; };
    var how = '<p class="hint small">How the plan is made: the simulated roads, the wall and the edge of the built ground form the skeleton of a street network; local streets grow off it, square to their parent street, bending to hold a gradient the technology can climb and ending where they meet another street, the town’s edge or ground too steep to build on. The blocks are the land between the streets (an old town’s big blocks opened up by irregular lanes, a planned or modern town’s by straight streets), each inset by half its streets’ width and cut, after watabou’s Medieval Fantasy City Generator, across its street front into lots built to house the people the simulation put there. Deterministic from the map seed.</p>';
    if (sel.kind === 'gate') {
      var Wl = PL.wall, gt = Wl && Wl.gates[sel.id]; if (!gt) return gone;
      var rd = gt.road >= 0 ? map.roads[gt.road] : null;
      return '<h3>' + esc(gt.name) + '</h3><div class="kv"><div>Kind</div><div>' + esc(gt.kind === 'water' ? 'water gate, where the river passes under the wall' + (gt.river ? ' (' + gt.river + ')' : '') : PL.tl >= 3 ? 'checkpoint on the perimeter' : 'gate and gatehouse') + '</div>' +
        (rd ? '<div>Road</div><div>' + esc(rd.name || rd.kind) + ' <span class="muted">(' + esc(rd.kind.toLowerCase()) + (rd.flow ? ', about ' + WM.fmtNum(rd.flow) + ' passing a day' : '') + ')</span></div>' : '') +
        '<div>Faces</div><div>' + esc(gt.facing) + '</div><div>In the wall</div><div>' + esc(cap(Wl.build)) + ', ' + Wl.thickM + ' m thick, ' + (Wl.lenM >= 2000 ? (Wl.lenM / 1000).toFixed(1) + ' km' : Wl.lenM + ' m') + ' round, ' + Wl.towers.length + ' towers and ' + Wl.gates.length + ' gates</div>' +
        '<div>Raised</div><div>' + (Wl.built || '—') + (Wl.demolished ? '; pulled down ' + Wl.demolished : '') + '</div></div>' + how;
    }
    var pr = String(sel.id).split(':'), p = MPx.planBlock(PL, pr[0]); if (!p || !p.use) return gone;
    var B = MPx.planBuildingsOf(M, map, p) || [], d = p.kind === 'urban' ? dists[map.foot[p.cell]] : null, nbk = map.nbh && p.cell >= 0 ? map.nbh[p.cell] : -1, nb = nbk >= 0 ? nbs[nbk] : null;
    if (sel.kind === 'bldg') {
      var b = B[+pr[1]]; if (!b) return gone;
      var bc = b.cell >= 0 ? b.cell : p.cell, bd = map.foot[bc] >= 0 ? dists[map.foot[bc]] : d, bnk = map.nbh && map.nbh[bc] >= 0 ? nbs[map.nbh[bc]] : null, stl = MPx.style(M, map, bc), lab = MPx.planUseLabel(b.use);
      var pl = b.place ? ent('place', b.place) : null, fa = b.fac ? ent('facility', b.fac) : null, flr = Math.round(b.fp * Math.max(1, b.floors) * 0.8);
      var title = pl ? pl.name : fa ? (fa.local ? cap(fa.local.replace(/^the /, '')) : fa.name) : cap(lab);
      var now = b.empty ? 'standing empty' : b.occ ? 'home to about ' + b.occ + (b.occ === 1 ? ' person' : ' people') : /garden|yard|scrub/.test(b.use) ? 'open ground' : 'in use; nobody lives here';
      return '<h3>' + esc(title) + '</h3><div class="kv"><div>Use</div><div>' + esc(cap(lab)) + '</div>' +
        '<div>Address</div><div>' + (b.street ? (b.no ? 'No. ' + b.no + ' ' : '') + esc(b.street) + (b.lane ? ' <span class="muted">(down a lane off it)</span>' : '') : '<span class="muted">an unnamed lane</span>') + '</div>' +
        '<div>Block</div><div><a data-pblock="' + p.id + '">' + esc(WL[p.use] || p.use) + '</a>' + (p.inner ? ' <span class="muted">(inside the walls)</span>' : '') + '</div>' +
        '<div>District</div><div>' + (bd ? chip('district', bd.id, bd.name) : '—') + (bnk ? ' · ' + chip('nb', bnk.id, bnk.name) : '') + '</div>' +
        '<div>Footprint</div><div>' + WM.fmtNum(b.fp) + ' m²' + (b.front ? ', ' + b.front + ' m to the ' + (b.fcls && /main|arterial/.test(b.fcls) ? 'high street' : b.fcls === 'lane' ? 'lane' : /edge|shore/.test(b.fcls || '') ? 'open ground' : b.fcls === 'wall' ? 'wall walk' : b.fcls === 'river' ? 'waterside' : 'street') : '') + '</div>' +
        (b.floors ? '<div>Storeys</div><div>' + b.floors + ' <span class="muted">(about ' + WM.fmtNum(flr) + ' m² of floor)</span></div>' : '') +
        (b.floors ? '<div>Built of</div><div>' + esc(stl.material) + '; ' + esc(stl.roof.toLowerCase()) + '</div>' : '') +
        '<div>Built</div><div>' + (b.built || '—') + (map.rebuilt && map.rebuilt[bc] ? ', rebuilt ' + map.rebuilt[bc] : '') + '</div>' +
        '<div>Now</div><div>' + esc(now) + '</div>' +
        (map.wealth && map.foot[bc] >= 0 ? '<div>Standing</div><div>' + esc(MPx.WEALTH_WORD(map.wealth[bc])) + '</div>' : '') +
        (pl ? '<div>Place</div><div>' + chip('place', pl.id, pl.name) + '</div>' : '') + (fa ? '<div>Facility</div><div>' + chip('facility', fa.id, fa.local ? cap(fa.local.replace(/^the /, '')) : fa.name) + '</div>' : '') +
        '</div>' + (map.foot[bc] >= 0 ? '<p class="small"><a data-blockcell="' + bc + '">The grid square under it</a></p>' : '') + how;
    }
    var tally = {}, occ = 0, fl = []; B.forEach(function (o) { if (/garden|yard|scrub/.test(o.use)) return; tally[o.use] = (tally[o.use] || 0) + 1; occ += o.occ || 0; if (o.floors) fl.push(o.floors); }); fl.sort(function (a, z) { return a - z; });
    var streets = {}, sides = {}; Object.keys(p.eroad || {}).forEach(function (k) { var r = map.roads[p.eroad[k]]; if (r && r.name) streets[r.name] = 1; });
    if (p.raw && p.edgeCls) { var seenE = {}; p.raw.forEach(function (v) { var cl = p.edgeCls(v[2]), E0 = PL.graph.E[v[2]]; if (!cl || seenE[v[2]]) return; seenE[v[2]] = 1; var key = MPx.STREET_LABEL[cl] || cl, len = E0 ? Math.hypot(PL.graph.NX[E0.a] - PL.graph.NX[E0.b], PL.graph.NY[E0.a] - PL.graph.NY[E0.b]) * map.cellM : 0; sides[key] = (sides[key] || 0) + len; }); }
    var extra = p.use === 'market' && p.monument ? '<div>On the square</div><div>' + esc(cap(p.monument.kind)) + (tally.stall ? ' and ' + tally.stall + ' stalls on market days' : '') + '</div>'
      : p.use === 'park' ? '<div>Trees</div><div>about ' + (p.trees || []).length + '</div>'
      : p.use === 'farm' ? '<div>Fields</div><div>' + (p.strips || []).length + ' strips, ' + (PL.tl <= 1 ? 'ploughed in furlongs' : 'worked by machine') + '</div>'
      : p.use === 'civic' && p.monument ? '<div>On the square</div><div>' + esc(cap(p.monument.kind)) + ' before the hall</div>' : '';
    if (p.why) extra += '<div>Why</div><div>' + esc(cap(p.why)) + '</div>';
    if (p.enclave) extra += '<div>Enclosed</div><div>' + esc(p.enclave.kind === 'fence' ? 'security fence' : p.enclave.kind) + (p.enclave.who ? ', kept by ' + esc(p.enclave.who) : '') + '; a high-security district</div>';
    if (p.slope !== undefined && p.kind === 'urban') extra += '<div>Ground</div><div>' + Math.round(p.elev) + ' m; ' + (p.slope < 0.02 ? 'level' : 'falls 1 in ' + Math.max(1, Math.round(1 / p.slope))) + (p.flood ? '; on the floodplain' : '') + (p.piers ? '; ' + p.piers.length + ' pier' + (p.piers.length > 1 ? 's' : '') : '') + '</div>';
    var fac = p.fac ? ent('facility', p.fac) : null;
    return '<h3>' + esc(WL[p.use] || p.use) + '</h3><div class="kv">' +
      (d ? '<div>District</div><div>' + chip('district', d.id, d.name) + (nb ? ' · ' + chip('nb', nb.id, nb.name) : '') + '</div>' : '') +
      (PL.wall ? '<div>Walls</div><div>' + (p.inner ? 'inside' : 'outside') + '</div>' : '') +
      '<div>Area</div><div>' + ha(p.areaM2 || 0) + '</div>' +
      (p.kind === 'urban' ? '<div>People</div><div>about ' + WM.fmtNum(occ || p.pop || 0) + (p.landM2 ? ' <span class="muted">(' + WM.fmtNum(Math.round((p.pop || 0) / (p.landM2 / 1e6))) + ' per km²)</span>' : '') + '</div>' : '') +
      '<div>Buildings</div><div>' + esc(Object.keys(tally).sort(function (a, z) { return tally[z] - tally[a]; }).slice(0, 7).map(function (u) { return tally[u] + ' ' + MPx.planUseLabel(u); }).join(', ') || 'none') + '</div>' +
      (p.cover !== undefined && p.kind === 'urban' ? '<div>Built over</div><div>' + Math.round(p.cover * 100) + '% of the ground' + (fl.length ? ', ' + (fl[0] === fl[fl.length - 1] ? fl[0] : fl[0] + '–' + fl[fl.length - 1]) + ' storeys' : '') + '</div>' : '') +
      (Object.keys(streets).length ? '<div>Streets</div><div>' + esc(Object.keys(streets).join(', ')) + '</div>' : '') +
      (Object.keys(sides).length ? '<div>Bounded by</div><div>' + esc(Object.keys(sides).sort(function (a, z) { return sides[z] - sides[a]; }).map(function (k2) { return k2 + ' (' + Math.round(sides[k2]) + ' m)'; }).join(', ')) + '</div>' : '') +
      (p.kind === 'urban' ? '<div>Built</div><div>' + (map.built[p.cell] || '—') + '</div>' : '') + extra +
      (fac ? '<div>Holds</div><div>' + chip('facility', fac.id, fac.local ? cap(fac.local.replace(/^the /, '')) : fac.name) + '</div>' : '') + '</div>' + how;
  }
  function blockHtml(M, c, full) {
    var map = M.ent.map, MPx = SP.MAP; if (!map) return ''; var b = MPx.block(M, map, c);
    if (!b) return full ? '<h3>Open ground</h3><p class="hint">Nothing is built here.</p>' : '';
    var ad = MPx.addressOf(map, c), d = b.district, ev = map.scar && map.scar[c] ? map.events[map.scar[c] - 1] : null, tally = {}, fl = [];
    b.lots.forEach(function (l) { tally[l.use] = (tally[l.use] || 0) + 1; if (l.floors) fl.push(l.floors); });
    fl.sort(function (a, z) { return a - z; });
    var per = Math.max(1, Math.round(map.cellM / 14)), h = full ? '<h3>A block on ' + esc(ad.street || 'no named street') + '</h3>' : '<h3>The block</h3>';
    h += '<div class="kv">' + (full && d ? '<div>District</div><div>' + chip('district', d.id, d.name) + '</div>' : '') +
      '<div>Address</div><div>' + (ad.no ? 'Nos. ' + ad.no + (per > 1 ? '–' + (ad.no + 2 * (per - 1)) : '') + ' ' : '') + esc(ad.street || '—') + '</div>' +
      '<div>Built</div><div>' + (map.built[c] || '—') + (map.rebuilt[c] ? ', rebuilt ' + map.rebuilt[c] : '') + (map.lost[c] ? '; empty since ' + map.lost[c] : '') + '</div>' +
      (ev ? '<div>Scarred by</div><div><a data-year="' + ev.year + '">' + esc(ev.year + ': ' + ev.name) + '</a> — ' + esc(ev.text) + '</div>' : '') +
      '<div>Buildings</div><div>' + esc(Object.keys(tally).map(function (u) { return tally[u] + ' ' + plur(MPx.USE_LABEL[u] || u, tally[u]); }).join(', ') || 'none') + ' <span class="muted">(lots about ' + b.plotM + ' m)</span></div>' +
      (fl.length ? '<div>Height</div><div>' + (fl[0] === fl[fl.length - 1] ? fl[0] : fl[0] + '–' + fl[fl.length - 1]) + ' storey' + (fl[fl.length - 1] > 1 ? 's' : '') + '</div>' : '') +
      '<div>Built of</div><div>' + esc(b.style.material) + '; ' + esc(b.style.roof.toLowerCase()) + '</div>' +
      '<div>Standing</div><div>' + esc(MPx.WEALTH_WORD(b.wealth)) + (d && d.trend ? ' <span class="muted">(the district is ' + esc(d.trend) + ')</span>' : '') + '</div>' +
      '<div>Residents</div><div>about ' + WM.fmtNum(Math.round(map.dens[c] || 0)) + '</div>' +
      (map.flow ? '<div>Footfall</div><div>about ' + WM.fmtNum(Math.round(map.flow[c])) + ' passing a day' + (map.busiest === c ? ' — the busiest spot in town' : '') + '</div>' : '') +
      (map.contest && map.contest[c] ? '<div>Border</div><div>' + (map.contest[c] === 2 ? 'contested ground' : 'a tense border') + '</div>' : '') +
      (map.hazard[c] ? '<div>Hazard</div><div>' + esc(MPx.HAZ_LABEL[MPx.HAZ[map.hazard[c]]]) + '</div>' : '') + '</div>';
    if (b.places.length) h += '<h3>Here</h3>' + list(b.places, function (p) { return chip('place', p.id, p.name) + ' <span class="muted">' + esc(p.kind) + '</span>'; });
    var who = (M.ent.npcs || []).filter(function (n) { return n.homeCell === c; }); if (who.length) h += '<h3>Lives here</h3>' + list(who, function (n) { return chip('npc', n.id, n.name) + ' — ' + esc(n.role); });
    return h + (full ? '<p class="hint small">Lots, heights and materials are an application model: deterministic from the block, its district, density, standing, age and climate.</p>' : '');
  }
  function inspector() {
    var M = U.cur, el = $('stInspector'); if (!el) return;
    if (!M) { el.innerHTML = '<p class="hint">Pick a settlement note in the rail, or start a new one on the current world.</p>'; return; }
    var s = U.sel, h = '';
    if (s && s.kind === 'field') {
      var f = ST.FIELD[s.id], p = M.prov[s.id] || {}, v = ST.get(M, s.id);
      h += '<h3>' + esc(f.prop) + '</h3><div class="kv"><div>Value</div><div>' + esc(has(v) || v === false ? show(v) : '—') + '</div><div>Source</div><div>' + src(M, s.id) + ' ' + esc(srcTitle(M, s.id)) + '</div>' + (p.stage ? '<div>Section</div><div>' + esc(ST.STAGE_LABEL[p.stage]) + '</div>' : '') + (M.locks[s.id] ? '<div>Locked</div><div>yes (survives regeneration)</div>' : '') + '</div>';
      if (M.why[s.id]) h += '<p class="prose"><b>Why:</b> ' + esc(M.why[s.id]) + '</p>';
      if (has(M.vault[s.id]) && has(M.user[s.id])) h += '<p class="small"><span class="lv-conflict">override</span> The note says ' + esc(show(M.vault[s.id])) + '; this session uses ' + esc(show(M.user[s.id])) + '.</p>';
      if (s.id === 'siteType' && M.ent.site) h += '<p class="small muted">Weights: ' + esc(Object.keys(M.ent.site.weights).map(function (k) { return k + ' ' + (+M.ent.site.weights[k]).toFixed(1); }).join(', ')) + '</p>';
    } else if (s && (s.kind === 'bldg' || s.kind === 'block' || s.kind === 'gate')) {
      h += planSelHtml(M, s);
    } else if (s && s.kind === 'cell') {
      h += blockHtml(M, s.id, true);
    } else if (s) {
      var e = ent(s.kind, s.id);
      if (!e) h += '<p class="hint">That item no longer exists (it was regenerated or removed).</p>';
      else if (s.kind === 'place') { var pd = ent('district', e.district), pn = e.npc ? ent('npc', e.npc) : null, pnb = e.nb ? ent('nb', e.nb) : null, pf = e.faction ? ent('faction', e.faction) : null, ppr = e.problem ? ent('problem', e.problem) : null;
        h += '<h3>' + esc(e.name) + '</h3><div class="kv"><div>Kind</div><div>' + esc(cap(e.kind)) + '</div><div>Purpose</div><div>' + esc(e.purpose || '—') + '</div><div>Address</div><div><a data-blockcell="' + e.cell + '">' + esc(e.address) + '</a></div><div>District</div><div>' + (pd ? chip('district', pd.id, pd.name) : '—') + (pnb ? ' · ' + chip('nb', pnb.id, pnb.name) : '') + '</div><div>Kept by</div><div>' + (pn ? chip('npc', pn.id, pn.name) + ' (' + esc(pn.role.toLowerCase()) + ')' : esc(e.owner)) + '</div><div>Controlled by</div><div>' + (pf ? chip('faction', pf.id, pf.name) : esc(e.controller || '—')) + '</div><div>Access</div><div>' + esc(e.access || '—') + '</div><div>Notable</div><div>' + esc(cap(e.feature || '—')) + '</div><div>Now</div><div>' + esc(e.current || '—') + (ppr ? ' ' + chip('problem', ppr.id, '›') : '') + '</div><div>Building</div><div>' + esc(e.desc) + '</div><div>Block built</div><div>' + esc(e.built || '—') + '</div></div>';
        var pnp = (e.npcs || []).filter(function (id) { return id !== e.npc; }); if (pnp.length) h += '<h3>Also here</h3>' + list(pnp, function (id) { var n = ent('npc', id); return n ? chip('npc', id, n.name) + ' — ' + esc(n.role) + (n.homeCell === e.cell ? ' (lives on the block)' : '') : ''; });
        h += planHtml(M, 'place', e.id) + blockHtml(M, e.cell, false) + '<p class="hint small">Procedural generation: sited by footfall, district and standing; its purpose, access, feature and current business follow from its kind, the district, the neighbourhood’s issue and the town’s problems.</p>'; }
      else if (s.kind === 'region') h += '<h3>' + esc(e.name) + '</h3><div class="kv"><div>Kind</div><div>' + esc(cap(e.kind)) + '</div>' + (e.pop ? '<div>Population</div><div>about ' + WM.fmtNum(e.pop) + '</div>' : '') + '<div>Where</div><div>' + (e.offworld ? 'off-world' : esc(e.km + ' km ' + e.bearing)) + '</div><div>Relation</div><div>' + esc(cap(e.rel) + ' ' + (g('name') || 'the town')) + '</div><div>Reached</div><div>' + esc(e.route) + '</div><div>Source</div><div>' + esc(e.from === 'planet' ? 'the simulated planet' : e.from === 'hinterland' ? 'the hinterland (settlementHinterland)' : e.from === 'trade routes' ? 'the trade routes' : 'application rule (regional network)') + '</div></div><p class="hint small">A neighbouring place may have a note of its own; link it from settlementNeighbours in this settlement’s note.</p>';
      else if (s.kind === 'checkpoint') h += '<h3>' + esc(e.kind) + '</h3><div class="kv"><div>On</div><div>' + esc(e.road || 'the road') + '</div><div>Between</div><div>' + esc(e.a) + ' and ' + esc(e.b) + '</div><div>Held by</div><div>' + esc(e.held) + '</div><div>Border</div><div>' + esc(e.level) + '</div></div><p class="hint small">Where districts held by different powers meet, the roads across the line are watched. Application rule from district control, faction stances and security.</p>';
      else if (s.kind === 'npc') h += '<h3>' + esc(e.name) + '</h3><div class="kv"><div>Role</div><div>' + esc(e.role) + (e.title ? ' (' + esc(e.title) + ')' : '') + '</div><div>Public face</div><div>' + esc(e.public) + '</div><div>Influence</div><div>' + e.influence + '/5' + (e.hidden ? ' — hidden ruler' : '') + '</div><div>Wants</div><div>' + esc(e.motive) + '</div><div>Worried about</div><div>' + esc(e.concern) + '</div><div>Leverage</div><div>' + esc(e.resources) + '</div><div>To outsiders</div><div>' + esc(e.attitude) + '</div><div>Found at</div><div>' + (e.location ? chipFor({ kind: 'facility', id: e.location }) : '—') + (e.workplace ? '; keeps ' + esc(e.workplace) : '') + '</div>' + (e.address ? '<div>Lives at</div><div>' + (e.homeCell !== undefined ? '<a data-blockcell="' + e.homeCell + '">' + esc(e.address) + '</a>' : esc(e.address)) + '</div>' : '') + '</div><h3>Relationships</h3>' + list(e.rel, function (r) { var o = ent('npc', r.to) || ent('faction', r.to); return esc(cap(r.kind)) + ' ' + (o ? chip(ent('npc', r.to) ? 'npc' : 'faction', r.to, o.name) : '?'); }) + '<p class="hint small">Procedural generation (significant local).</p>';
      else if (s.kind === 'faction') { var mem = (M.ent.npcs || []).filter(function (n) { return n.faction === e.id; }); h += '<h3>' + esc(e.name) + '</h3><div class="kv"><div>Kind</div><div>' + esc(e.kind) + '</div><div>Source</div><div>' + (e.fromVault ? '<i class="b-vault">vault</i> ' + esc(e.link || 'faction note') : e.local ? '<i class="b-generated">gen</i> local faction from the settlement’s themes' : 'named in the note') + '</div><div>Wants</div><div>' + esc(e.goal || '—') + '</div><div>Strength</div><div>' + esc(e.strength) + '/5</div><div>Stance</div><div>' + esc(e.relation) + (e.actualPower ? ' — holds the actual power' : '') + '</div><div>Base</div><div>' + (e.base ? chipFor({ kind: 'facility', id: e.base }) : '—') + '</div>' + (e.tag ? '<div>SWN tag</div><div>' + esc(e.tag) + '</div>' : '') + (e.origin ? '<div>Origin</div><div>' + esc(e.origin) + '</div>' : '') + '</div><h3>Members</h3>' + list(mem, function (n) { return chip('npc', n.id, n.name) + ' — ' + esc(n.role); }) + '<h3>Territory</h3>' + list((M.ent.districts || []).filter(function (d) { return d.controller === e.id; }), function (d) { return chip('district', d.id, d.name); }); }
      else if (s.kind === 'facility') { var dd = ent('district', e.district); h += '<h3>' + esc(e.local ? cap(e.local.replace(/^the /, '')) : e.name) + '</h3><div class="kv"><div>Category</div><div>' + esc(e.cat) + '</div><div>Function</div><div>' + esc(e.fn) + '</div><div>District</div><div>' + (dd ? chip('district', dd.id, dd.name) : '—') + '</div><div>Condition</div><div>' + esc(e.condition) + '</div><div>Capacity</div><div>' + esc(e.capacity) + '</div><div>Access</div><div>' + esc(e.access) + '</div><div>Operator</div><div>' + (e.ownerFaction ? chipFor({ kind: 'faction', id: e.ownerFaction }) : esc(e.owner || 'unknown')) + '</div>' + (e.vulnerability ? '<div>If it fails</div><div>' + esc(e.vulnerability) + '</div>' : '') + '<div>Why it exists</div><div>' + esc(e.why || (e.session ? 'Added in this session' : '')) + '</div>' + (e.mapWhy ? '<div>Sited</div><div>' + esc(e.mapWhy) + '</div>' : '') + '</div>';
        var here = (M.ent.npcs || []).filter(function (n) { return n.location === e.id; }), pr = (M.ent.problems || []).filter(function (p) { return p.links.some(function (l) { return l.id === e.id; }); });
        if ((e.serves || []).length) h += '<h3>Who depends on it</h3>' + list(e.serves, function (sv) { return '<b>' + esc(sv.system) + '</b> (' + esc(sv.how) + '): about ' + WM.fmtNum(sv.pop) + ' people, ' + sv.share + '% of the town' + (sv.districts.length ? ', in ' + esc(sv.districts.slice(0, 4).join(', ')) : '') + (sv.single ? ' <span class="lv-warning">single source</span>' : '') + (sv.failure ? '<br><span class="small">' + esc(sv.failure) + '</span>' : ''); });
        var fmap = M.ent.map; if (fmap && e.cell !== undefined) { var rds = fmap.roads.filter(function (r) { return r.name && (r.cells || []).some(function (c) { return Math.abs(c % fmap.W - e.cell % fmap.W) <= 2 && Math.abs(((c / fmap.W) | 0) - ((e.cell / fmap.W) | 0)) <= 2; }); }).sort(function (a, b) { return (b.flow || 0) - (a.flow || 0); }).slice(0, 4);
          if (rds.length) h += '<h3>Reached by</h3>' + list(rds, function (r) { return esc(r.name) + ' <span class="muted">(' + esc(r.kind.toLowerCase()) + (r.flow ? ', about ' + WM.fmtNum(r.flow) + ' a day' : '') + ')</span>'; }); }
        h += planHtml(M, 'facility', e.id);
        h += '<h3>People here</h3>' + list(here, function (n) { return chip('npc', n.id, n.name) + ' — ' + esc(n.role); }) + (pr.length ? '<h3>Problems</h3>' + list(pr, function (p) { return chip('problem', p.id, p.text); }) : '') + '<div class="row"><button id="stRemoveFac" title="Remove this location from the session (the note is not changed)">Remove from session</button></div>'; }
      else if (s.kind === 'district') { h += '<h3>' + esc(e.name) + '</h3><div class="kv"><div>Type</div><div>' + esc(e.type) + '</div><div>Land use</div><div>' + esc(e.use) + '</div><div>Residents</div><div>' + WM.fmtNum(e.pop) + ' (estimate)</div><div>Groups</div><div>' + esc((e.groups || []).join(', ')) + '</div><div>Character</div><div>' + esc(e.character) + '</div><div>Controlled by</div><div>' + (e.controller ? chipFor({ kind: 'faction', id: e.controller }) : esc(e.controllerName)) + '</div><div>Security</div><div>' + esc(e.security) + '</div><div>Since</div><div>' + esc(e.since || '—') + '</div>' + (e.areaKm2 ? '<div>Area</div><div>' + (e.areaKm2 < 1 ? Math.round(e.areaKm2 * 100) + ' ha' : e.areaKm2.toFixed(1) + ' km²') + (e.abandoned ? ', ' + e.abandoned + '% empty' : '') + '</div>' : '') + '<div>Position</div><div>' + (e.mapDefined ? 'from the map properties' : 'sited by its needs (' + esc(e.near) + ')') + '</div></div><h3>Facilities</h3>' + list(e.facilities, function (id) { return chipFor({ kind: 'facility', id: id }); }) + (e.neighbourhoods.length ? '<h3>Neighbourhoods</h3>' + list(e.neighbourhoods, function (id) { var n = ent('nb', id); return n ? chip('nb', id, n.name) : ''; }) : '') + (e.traces.length ? '<h3>History left here</h3>' + list(e.traces, esc) : '') + '<p class="hint small">In the map’s Move mode, drag its handle to move it; the town re-plans around it and the new position goes into the copied YAML.</p>'; }
      else if (s.kind === 'nb') { var am = e.areaKm2;
        h += '<h3>' + esc(e.name) + '</h3><div class="kv"><div>District' + (e.districts.length > 1 ? 's' : '') + '</div><div>' + e.districts.map(function (id) { return chipFor({ kind: 'district', id: id }); }).join(' ') + (e.districts.length > 1 ? ' <span class="muted">(crosses the line)</span>' : '') + '</div><div>Character</div><div>' + esc(e.character) + '</div><div>Land use</div><div>' + esc(e.use) + '</div><div>Residents</div><div>about ' + WM.fmtNum(e.pop) + (am ? ' on ' + (am < 1 ? Math.round(am * 100) + ' ha' : am.toFixed(1) + ' km²') : '') + (e.emptyShare ? '; ' + e.emptyShare + '% of houses empty' : '') + '</div><div>Standing</div><div>' + esc(e.standing || '—') + '</div><div>Groups</div><div>' + esc((e.groups || [e.group]).filter(Boolean).join(', ') || '—') + '</div><div>Access</div><div>' + esc(e.access || e.security) + '</div><div>Issue</div><div>' + esc(cap(e.issue)) + '</div></div>';
        if ((e.institutions || []).length) h += '<h3>Institutions</h3>' + list(e.institutions, function (id) { return chipFor({ kind: 'facility', id: id }); });
        var oth = (e.locations || []).filter(function (id) { return (e.institutions || []).indexOf(id) < 0; }); if (oth.length) h += '<h3>Other facilities</h3><p>' + oth.map(function (id) { return chipFor({ kind: 'facility', id: id }); }).join(' ') + '</p>';
        if ((e.places || []).length) h += '<h3>Places</h3>' + list(e.places, function (id) { var p = ent('place', id); return p ? chip('place', id, p.name) + ' <span class="muted">' + esc(p.kind) + '</span>' : ''; });
        var live = (M.ent.npcs || []).filter(function (n) { return n.homeCell !== undefined && M.ent.map && M.ent.map.nbh && M.ent.map.nbh[n.homeCell] === (M.ent.neighbourhoods || []).indexOf(e); }); if (live.length) h += '<h3>Who lives here</h3>' + list(live, function (n) { return chip('npc', n.id, n.name) + ' — ' + esc(n.role); });
        if ((e.relations || []).length) h += '<h3>Neighbours</h3>' + list(e.relations, function (r) { var o = ent('nb', r.to); return o ? esc(cap(r.kind)) + ' ' + chip('nb', o.id, o.name) : ''; });
        h += '<p class="hint small">Its ground is grown from the district’s plan; residents, standing, empty houses and the issue come from the blocks themselves. Turn on Neighbourhood bounds in the map’s layers to see it.</p>'; }
      else if (s.kind === 'problem') h += '<h3>' + esc(e.cat) + ' problem</h3><p class="prose"><b>' + esc(e.text) + '</b></p><div class="kv"><div>Cause</div><div>' + esc(e.cause) + '</div><div>Stakeholders</div><div>' + esc(e.stakeholders.join(', ')) + '</div><div>If ignored</div><div>' + esc(e.consequence) + '</div><div>Ways out</div><div>' + esc(e.resolutions.join('; ')) + '</div></div><p>' + links(e.links) + '</p>';
    } else {
      h += '<h3>' + esc(g('name')) + '</h3><p class="hint small">Click any value, person, faction, facility or district to inspect it and see where it came from.</p>';
    }
    // validation
    var V = M.validation || [], order = { error: 0, conflict: 1, warning: 2, missing: 3, info: 4 };
    h += '<h3>Checks <span class="phx">' + V.filter(function (v) { return v.level !== 'info'; }).length + '</span></h3>' + (V.length ? '<ul class="st-checks">' + V.slice().sort(function (a, b) { return order[a.level] - order[b.level]; }).map(function (v) { return '<li><span class="lv-' + v.level + '">' + v.level + '</span> ' + esc(v.text) + (v.prop && ST.BYPROP[v.prop.toLowerCase()] ? ' <a class="st-f" data-f="' + ST.BYPROP[v.prop.toLowerCase()].k + '">›</a>' : '') + '</li>'; }).join('') + '</ul>' : '<p class="hint">No issues.</p>');
    el.innerHTML = h; bindLinks(el);
    var rm = $('stRemoveFac'); if (rm) rm.onclick = function () { var id = U.sel.id, lf = ent('facility', id); if (lf && lf.landmark) { mutate(M, function () { M.user.mapLandmarks = (ST.get(M, 'mapLandmarks') || []).filter(function (x) { return String(x).split('@')[0].trim().toLowerCase() !== lf.name.toLowerCase(); }); generate(M, { from: 'physical' }); }); U.sel = null; inspector(); return; } mutate(M, function () { M.ent.facilities = M.ent.facilities.filter(function (f) { return f.id !== id; }); (M.ent.districts || []).forEach(function (d) { d.facilities = d.facilities.filter(function (x) { return x !== id; }); }); M.gen.facilities = M.ent.facilities.map(function (f) { return f.name; }); M.edited = true; ST.check(M, M.ctx); }); U.sel = null; inspector(); };
  }

  /* ---------- the map ----------
     A settlement standing on a simulated planet has no map of its own: its Map page is the surface map, centred on it.
     The town as it stands is in the surface's tiles and its marks (the fill, boundaries, places, labels, the selection)
     are drawn over them (atlas.js); this panel only says what to show and answers clicks on the town. A settlement with
     a special form (a ring, a tower, a tunnel) has nothing on the surface to stand on, so it keeps a schematic, drawn by
     the same painter (paint.js) on a canvas of its own over the map. */
  var MP = SP.MAP, TP = WM.TownPaint, AT = function () { return WM.Atlas; }, MV = function () { return window.WMUI && window.WMUI.mv; };
  var FILLS = [['districts', 'Districts'], ['landuse', 'Land use'], ['density', 'Population density'], ['wealth', 'Wealth and standing'], ['traffic', 'Traffic'], ['material', 'Building materials'], ['services', 'Water, drains and power'], ['neighbourhoods', 'Neighbourhoods'], ['built', 'Built period'], ['condition', 'Condition'], ['factions', 'Faction influence'], ['security', 'Security'], ['none', 'The ground only']];
  var TOGGLES = [['terrain', 'Terrain shading (schematic)'], ['contours', 'Contours (schematic)'], ['hazards', 'Hazards'], ['fields', 'Fields'], ['buildings', 'Buildings'], ['boundary', 'District boundaries'], ['roads', 'Roads and bridges'], ['rail', 'Rail'], ['walls', 'Walls, gates and levees'], ['facilities', 'Facilities'], ['places', 'Named places'], ['nbh', 'Neighbourhood bounds'], ['utilities', 'Utility networks'], ['borders', 'Contested borders and checkpoints'], ['scars', 'Disaster scars'], ['labels', 'Labels']];
  U.layers = { terrain: 1, contours: 1, hazards: 0, fields: 1, buildings: 1, boundary: 1, roads: 1, rail: 1, walls: 1, facilities: 1, places: 1, nbh: 0, utilities: 0, borders: 1, scars: 0, labels: 1 };
  U.draw = 'plan'; U.ink = 0;
  var ALL_ON = function (o) { var x = {}; TOGGLES.forEach(function (t) { x[t[0]] = 1; }); x.scars = 0; x.nbh = 0; x.utilities = 0; Object.keys(o).forEach(function (k) { x[k] = o[k]; }); return x; };
  var PRESETS = { Overview: ['districts', ALL_ON({ hazards: 0, borders: 0 })], Ground: ['none', ALL_ON({ boundary: 0, facilities: 0, places: 0, borders: 0, labels: 0 })], Growth: ['built', ALL_ON({ facilities: 0, hazards: 0, places: 0, scars: 1 })],
    Society: ['wealth', ALL_ON({ facilities: 0, borders: 0 })], Traffic: ['traffic', ALL_ON({ fields: 0, facilities: 0, places: 0, borders: 0 })],
    Politics: ['factions', ALL_ON({ contours: 0, fields: 0, facilities: 0, places: 0 })], Hazards: ['none', ALL_ON({ hazards: 1, facilities: 0, places: 0, scars: 1 })], Infrastructure: ['services', ALL_ON({ labels: 0, places: 0, borders: 0, utilities: 1 })], Neighbourhoods: ['neighbourhoods', ALL_ON({ facilities: 0, borders: 0, nbh: 1 })] };
  var curYear = function (M) { return ST.get(M, 'currentYear'); };
  var yearNow = function (M) { var c0 = curYear(M); return U.year && U.year < c0 ? U.year : null; };
  var playT = null, drag = null, km2 = function (v) { return v < 1 ? Math.round(v * 100) + ' ha' : v.toFixed(v < 10 ? 1 : 0) + ' km²'; };
  U.mv = { z: 1, px: 0, py: 0 }; // the schematic's own zoom and pan

  // is this settlement shown on the surface map now (its planet is the one in view)?
  function onSurface(M) { var m = M && M.ent.map, mv = MV(); return !!(m && m.frame && m.form === 'terrain' && M.ctx && M.ctx.planet && mv && mv.W === M.ctx.planet); }
  U.onSurface = onSurface;
  function paintState(M) { return { layers: Object.assign({}, U.layers), fill: U.fill, ink: U.ink, year: yearNow(M), sel: U.sel, edit: U.edit, drag: drag, draw: U.draw }; }
  // show the settlement's map: hand the display state to the surface (or draw the schematic)
  function drawMap() {
    var M = U.cur, A = AT(), map = M && M.ent.map, wrap = $('stMapWrap'), isMap = U.view === 'map';
    if (!M) { if (A) A.select(null, { layers: null, year: null, sel: null }); wrap.hidden = true; $('stLegend').hidden = true; return; }
    var st = paintState(M), surf = onSurface(M);
    if (A) A.select(surf ? M : null, surf ? st : { layers: null, year: null, sel: null });
    wrap.hidden = !(isMap && map && !surf);
    $('stLegend').hidden = !(isMap && map);
    if (!isMap || !map) return;
    if (surf) { var mv = MV(), q = A.cellAt(mv, M, mv.cv.width / 2, mv.cv.height / 2); legend(M, q ? q.s / (mv.dpr || 1) : 1); return; }
    schematic(M, st);
  }
  U.redraw = drawMap;
  var sview = { s: 1, ox: 0, oy: 0 }, schT = null;
  function schematic(M, st) {
    var cv = $('stMap'), wrap = $('stMapWrap'), map = M.ent.map, dpr = window.devicePixelRatio || 1, cw = wrap.clientWidth, ch = wrap.clientHeight; if (!cw || !ch) return;
    cv.width = cw * dpr; cv.height = ch * dpr; cv.style.width = cw + 'px'; cv.style.height = ch + 'px';
    var c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = '#05070a'; c.fillRect(0, 0, cw, ch);
    var s = Math.min((cw - 16) / map.W, (ch - 16) / map.H) * U.mv.z; sview = { s: s, ox: (cw - map.W * s) / 2 + U.mv.px, oy: (ch - map.H * s) / 2 + U.mv.py };
    var r = TP.paint(c, M, map, Object.assign({ view: sview, cw: cw, ch: ch }, st)); TP.furniture(c, map, cw, ch);
    legend(M, s);
    if (r && r.pending && !schT) schT = setTimeout(function () { schT = null; if (U.cur === M && U.view === 'map') drawMap(); }, 30);
  }
  function legend(M, s) { $('stLegend').innerHTML = TP.legend(M, M.ent.map, Object.assign(paintState(M), { view: { s: s, ox: 0, oy: 0 } })); }

  function renderLayers() {
    var el = $('stLayers'), M = U.cur, map = M && M.ent.map, def = map ? map.defined : {}; if (!map) { el.hidden = true; return; }
    var feats = g('mapFeatures') || [], locked = M && M.locks.mapSeed && M.locks.mapFeatures && M.locks.mapDistricts, surf = onSurface(M);
    // villages and small towns are not split into neighbourhoods (detail tier 3 and up), so their view and fill are offered only where they exist
    var hasNb = (M.ent.neighbourhoods || []).some(function (n) { return n.cells; });
    var presetKeys = Object.keys(PRESETS).filter(function (p) { return p !== 'Neighbourhoods' || hasNb; });
    var fillList = FILLS.filter(function (f) { return f[0] !== 'neighbourhoods' || hasNb || U.fill === 'neighbourhoods'; });
    var toggles = TOGGLES.filter(function (t) { return !surf || (t[0] !== 'terrain' && t[0] !== 'contours'); }); // the surface draws its own relief
    el.innerHTML = '<div class="st-lt">View</div><div class="seg">' + presetKeys.map(function (p) { return '<button data-preset="' + p + '">' + p + '</button>'; }).join('') + '</div>' +
      (map.form === 'terrain' && !map.section && MP.planOf ? '<div class="st-lt">Drawing</div><div class="seg"><button data-draw="plan"' + (U.draw === 'plan' ? ' class="on"' : '') + ' title="A city plan: streets grown from the roads, the blocks between them, lots and buildings, walls with towers and gates">Plan</button><button data-draw="cells"' + (U.draw !== 'plan' ? ' class="on"' : '') + ' title="The simulation’s own data, square by square: what each grid square holds">Grid</button></div>' +
        (U.draw === 'plan' && !surf ? '<div class="seg"><button data-ink="0"' + (!U.ink ? ' class="on"' : '') + ' title="Wards coloured by the fill; buildings by use or material">Data</button><button data-ink="1"' + (U.ink ? ' class="on"' : '') + ' title="Ink on paper, like a surveyor’s town plan">Ink</button></div>' : '') : '') +
      '<label>Fill <select id="stFill">' + fillList.map(function (f) { return '<option value="' + f[0] + '"' + (U.fill === f[0] ? ' selected' : '') + '>' + f[1] + '</option>'; }).join('') + '</select></label>' +
      '<details class="st-tg"><summary>Layers</summary>' + toggles.map(function (t) { return '<label class="chk"><input type="checkbox" data-layer="' + t[0] + '"' + (U.layers[t[0]] ? ' checked' : '') + '> ' + t[1].replace(' (schematic)', '') + '</label>'; }).join('') + '</details>' +
      (map.form === 'terrain' || map.events ? '<div class="st-lt" style="margin-top:8px">Timeline</div><div class="row" style="align-items:center"><input type="range" id="stYear" style="flex:1;min-width:0" min="' + (g('founded') || curYear(M)) + '" max="' + curYear(M) + '" value="' + (yearNow(M) || curYear(M)) + '"><button id="stPlay" title="Play the town’s growth from its founding">' + (playT ? '❚❚' : '▶') + '</button></div><div class="small" id="stYearInfo">' + yearInfo(M) + '</div>' : '') +
      '<div class="row"><button id="stFit" title="' + (surf ? 'Centre the surface map on the town' : 'Fit the map to the window') + '">' + (surf ? 'Centre' : 'Fit') + '</button>' + (surf ? '' : '<button id="stPng" title="Save this view as a PNG image">PNG</button>') + '</div>' +
      '<div class="st-lt" style="margin-top:8px">Edit (session only)</div><div class="seg"><button data-emode=""' + (!U.edit ? ' class="on"' : '') + '>Inspect</button><button data-emode="move"' + (U.edit === 'move' ? ' class="on"' : '') + ' title="Drag a district’s handle to move it; the town re-plans around it">Move</button><button data-emode="add"' + (U.edit === 'add' ? ' class="on"' : '') + ' title="Click to add a named landmark">Add</button></div>' +
      '<label class="chk" title="Lock the map seed, features, district positions and roads so regenerating other sections keeps this map"><input type="checkbox" id="stKeepMap"' + (locked ? ' checked' : '') + '> Keep this map</label>' +
      (map.form === 'terrain' ? '<details class="st-tg"' + (U.featOpen ? ' open' : '') + ' id="stFeatBox"><summary>Site preferences ' + (def.features ? '<i class="b-vault">note</i>' : M.user.mapFeatures ? '<i class="b-user">override</i>' : '<i class="b-gen">gen</i>') + '</summary><textarea id="stFeat" class="st-feat" spellcheck="false">' + esc(feats.join('\n')) + '</textarea><div class="hint small">' + (surf ? 'On a simulated planet the ground is the planet’s own; these say what to look for when the town’s site is chosen near its place (<code>River</code>, <code>Coast</code>, <code>Hills</code>, <code>Lake</code>, <code>Forest</code>, <code>Plateau</code>).' : 'One per line: <code>River from north to south</code>, <code>Coast east</code>, <code>Hills west</code>, <code>Small lake 40% 30%</code>, <code>Forest</code>, <code>Cliff north</code>, <code>Wind from south-west</code>.') + '</div><div class="row"><button id="stFeatApply">Apply</button>' + (M.user.mapFeatures ? '<button id="stFeatClear" title="Back to the note or generated features">Reset</button>' : '') + '</div></details>' : '') +
      '<p class="hint small">' + (map.synthetic && !surf ? 'Synthetic map (an application model; no settlement-scale map in the vault). ' : '') + (surf ? 'On the surface of ' + esc(M.ctx.planet.sim.name) + ', ' + (map.W * map.cellM / 1000).toFixed(1) + ' × ' + (map.H * map.cellM / 1000).toFixed(1) + ' km at ' + map.cellM + ' m a square.' : 'Scale ' + map.cellM + ' m per cell' + (map.section ? '; a cross-section, top is up.' : '.')) + '</p>' + regenBtn('physical', 'New map');
    el.hidden = false;
    el.querySelectorAll('[data-preset]').forEach(function (b) { b.onclick = function () { var p = PRESETS[b.dataset.preset]; U.fill = p[0]; U.layers = Object.assign({}, p[1]); renderLayers(); drawMap(); }; });
    $('stFill').onchange = function () { U.fill = this.value; drawMap(); };
    el.querySelectorAll('[data-draw]').forEach(function (b) { b.onclick = function () { U.draw = b.dataset.draw; if (U.sel && /^(bldg|block|gate)$/.test(U.sel.kind) && U.draw !== 'plan') U.sel = null; renderLayers(); drawMap(); }; });
    el.querySelectorAll('[data-ink]').forEach(function (b) { b.onclick = function () { U.ink = +b.dataset.ink; renderLayers(); drawMap(); }; });
    if ($('stYear')) {
      bindLinks($('stYearInfo'));
      $('stYear').oninput = function () { var v = +this.value; U.year = v >= curYear(M) ? null : v; $('stYearInfo').innerHTML = yearInfo(M); bindLinks($('stYearInfo')); drawMap(); };
      $('stPlay').onclick = function () {
        if (playT) { clearInterval(playT); playT = null; this.textContent = '▶'; return; }
        var f0 = g('founded') || curYear(M), c0 = curYear(M), step = Math.max(1, Math.round((c0 - f0) / 60)), b = this; U.year = U.year && U.year < c0 ? U.year : f0; b.textContent = '❚❚';
        // on the surface every step re-makes the tiles over the town, so the steps are fewer and slower
        playT = setInterval(function () { if (U.cur !== M || U.view !== 'map') { clearInterval(playT); playT = null; return; } U.year += step; if (U.year >= c0) { U.year = null; clearInterval(playT); playT = null; b.textContent = '▶'; } var el = $('stYear'); if (el) el.value = U.year || c0; $('stYearInfo').innerHTML = yearInfo(M); drawMap(); }, onSurface(M) ? 160 : 90);
      };
    }
    el.querySelectorAll('[data-layer]').forEach(function (c) { c.onchange = function () { U.layers[c.dataset.layer] = c.checked ? 1 : 0; drawMap(); }; });
    el.querySelectorAll('[data-emode]').forEach(function (b) { b.onclick = function () { U.edit = b.dataset.emode || null; renderLayers(); drawMap(); }; });
    $('stFit').onclick = function () { if (onSurface(M)) AT().focus(M); else { U.mv = { z: 1, px: 0, py: 0 }; drawMap(); } };
    if ($('stPng')) $('stPng').onclick = function () { var cv = $('stMap'); cv.toBlob(function (b) { var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = (g('name') || 'settlement') + ' map.png'; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000); }); };
    $('stKeepMap').onchange = function () { var on = this.checked; mutate(M, function () { ['mapSeed', 'mapScale', 'mapFeatures', 'mapDistricts', 'mapRoads'].forEach(function (k) { if (on) M.locks[k] = true; else delete M.locks[k]; }); ST.check(M, M.ctx); }); status(on ? 'Map kept: regenerating other sections will not change it (session only; copy the YAML to keep it in the note).' : 'Map unlocked.'); };
    var fb = $('stFeatBox'); if (fb) fb.ontoggle = function () { U.featOpen = fb.open; };
    if ($('stFeatApply')) $('stFeatApply').onclick = function () { var lines = $('stFeat').value.split(/\n/).map(function (s) { return s.trim(); }).filter(Boolean); mutate(M, function () { M.user.mapFeatures = lines; generate(M, { from: 'physical' }); }); status('Map rebuilt from ' + lines.length + ' features (session override).'); };
    if ($('stFeatClear')) $('stFeatClear').onclick = function () { mutate(M, function () { delete M.user.mapFeatures; generate(M, { from: 'physical' }); }); };
    bindLinks(el);
  }
  // the year the map shows, its population then and what happened around it
  function yearInfo(M) {
    var map = M.ent.map, y = yearNow(M); if (!map) return '';
    if (!y) return 'Today (' + curYear(M) + '). Drag to see the town in an earlier year.';
    var ep = map.epochs || [], p = ep.filter(function (e) { return e.year <= y; }).pop(), n = 0; for (var i = 0; i < map.W * map.H; i++) if (MP.stateAt(map, i, y) === 1) n++;
    var span = Math.max(3, Math.round((curYear(M) - (g('founded') || y)) / 30)), evs = (map.events || []).filter(function (e) { return Math.abs(e.year - y) <= span; });
    return '<b>' + y + '</b>' + (p ? ' · about ' + WM.fmtNum(p.pop) + ' people' : '') + ' · ' + km2(n * map.cellM * map.cellM / 1e6) + ' built' + (evs.length ? '<br>' + evs.map(function (e) { return '<a data-year="' + e.year + '">' + e.year + '</a> ' + esc(e.name); }).join('; ') : '');
  }

  /* ---------- what is under the pointer ---------- */
  // p: {x, y} in town cells; s: screen pixels to the cell
  function planOn(M, map) { return U.draw === 'plan' && MP.planOf && map && map.form === 'terrain' && !map.section ? MP.planOf(M, map) : null; }
  function hit(p, s) {
    var M = U.cur, map = M.ent.map, best = null, bd = Math.max(1.2, 9 / s);
    if ((U.layers.nbh || U.fill === 'neighbourhoods') && s >= 4) (M.ent.neighbourhoods || []).forEach(function (n) { if (n.x === undefined || !n.cells) return; var d = Math.hypot(n.x - p.x, n.y + 0.6 - p.y); if (d < bd * 0.8) { bd = d; best = { kind: 'nb', id: n.id }; } });
    if (U.layers.facilities) (M.ent.facilities || []).forEach(function (f) { if (f.x === undefined) return; var d = Math.hypot(f.x - p.x, f.y - p.y); if (d < bd) { bd = d; best = { kind: 'facility', id: f.id }; } });
    if (U.layers.borders) (map.checkpoints || []).forEach(function (cp) { var d = Math.hypot(cp.x - p.x, cp.y - p.y); if (d < bd) { bd = d; best = { kind: 'checkpoint', id: cp.id }; } });
    var PL = planOn(M, map);
    if (PL && PL.wall && U.layers.walls && !(yearNow(M) && yearNow(M) < (PL.wall.built || 0))) PL.wall.gates.forEach(function (gt, gi) { var d = Math.hypot(gt.x - p.x, gt.y - p.y); if (d < bd) { bd = d; best = { kind: 'gate', id: gi }; } });
    if (best) return best;
    if (U.layers.places && s >= 5) { var pd = Math.max(0.5, 6 / s); (map.places || []).forEach(function (pl) { var d = Math.hypot(pl.x - p.x, pl.y - p.y); if (d < pd) { pd = d; best = { kind: 'place', id: pl.id }; } }); }
    if (best) return best;
    var cell = Math.floor(p.y) * map.W + Math.floor(p.x), k = map.foot[cell];
    if (PL && s >= 6) { var hp = MP.planHit(M, map, p.x, p.y, U.layers.buildings && s / map.cellM * 7 >= 2.2); if (hp && (hp.b >= 0 || s >= 10 || (MP.planBlock(PL, hp.block) || {}).kind === 'farm')) return hp.b >= 0 ? { kind: 'bldg', id: hp.block + ':' + hp.b } : { kind: 'block', id: hp.block }; }
    if (k >= 0 && s >= 10 && !map.water[cell] && MP.block && !PL) return { kind: 'cell', id: cell };
    if (k >= 0 && M.ent.districts[k]) return { kind: 'district', id: M.ent.districts[k].id };
    return null;
  }
  function planTip(M, map, h) {
    var PL = MP.planOf(M, map); if (!PL) return '';
    if (h.kind === 'gate') { var gt = PL.wall && PL.wall.gates[h.id]; return gt ? '<h4>' + esc(gt.name) + '</h4><div class="sub">' + esc((gt.kind === 'water' ? 'water gate' : PL.tl >= 3 ? 'checkpoint' : 'gatehouse') + ' · ' + PL.wall.build + ', facing ' + gt.facing) + '</div>' : ''; }
    var pr = String(h.id).split(':'), p = MP.planBlock(PL, pr[0]); if (!p) return '';
    if (h.kind === 'block') return '<h4>' + esc(MP.BLOCK_LABEL[p.use] || p.use) + '</h4><div class="sub">' + esc((p.areaM2 >= 10000 ? (p.areaM2 / 10000).toFixed(1) + ' ha' : Math.round(p.areaM2 || 0) + ' m²') + (p.inner ? ' · inside the walls' : '') + (p.bld ? ' · ' + p.bld.filter(function (b) { return b.floors; }).length + ' buildings' : '')) + ' · click for detail</div>';
    var b = (p.bld || [])[+pr[1]]; if (!b) return '';
    var pl = b.place ? ent('place', b.place) : null;
    return '<h4>' + esc(pl ? pl.name : cap(MP.planUseLabel(b.use))) + '</h4><div class="sub">' + esc((b.street ? (b.no ? 'No. ' + b.no + ' ' : '') + b.street + ' · ' : '') + WM.fmtNum(b.fp) + ' m²' + (b.floors ? ', ' + b.floors + ' storey' + (b.floors > 1 ? 's' : '') : '') + (b.occ ? ' · ' + b.occ + ' living here' : b.empty ? ' · empty' : '')) + '</div>';
  }
  // the hover card for a point of the town
  function tipHTML(M, p, s) {
    var map = M.ent.map, i = Math.floor(p.y) * map.W + Math.floor(p.x), h = hit(p, s), e = h ? ent(h.kind, h.id) : null, lines = [], k = map.foot[i];
    if (map.form === 'terrain') {
      lines.push(map.water[i] ? cap(MP.WATER_LABEL[map.water[i]]) : MP.COVER_LABEL[map.cover[i]] + ', ' + Math.round(map.elev[i]) + ' m, grade ' + Math.round(map.grade[i] * 100) + '%');
      if (map.stream[i]) lines.push('stream'); if (map.field[i]) lines.push('fields');
    }
    if (map.hazard[i]) lines.push('hazard: ' + MP.HAZ_LABEL[MP.HAZ[map.hazard[i]]]);
    if (k >= 0) {
      var cellKm2 = map.cellM * map.cellM / 1e6, yr = yearNow(M), st = yr ? MP.stateAt(map, i, yr) : -1;
      lines.push('built ' + map.built[i] + (map.rebuilt && map.rebuilt[i] ? ', rebuilt ' + map.rebuilt[i] : '') + (map.cond[i] ? ', now empty' : '') + ' · ~' + WM.fmtNum(Math.round(map.dens[i] / cellKm2)) + ' people/km²');
      if (st === 0) lines.push('not yet built in ' + yr); else if (st === 2) lines.push('wrecked in ' + yr); else if (st === 3 && yr) lines.push('standing empty in ' + yr);
      if (MP.addressOf && map.streetOf) { var ad = MP.addressOf(map, i); if (ad && ad.street) lines.push('No. ' + ad.no + ' ' + ad.street); }
      if (map.wealth && !map.cond[i]) lines.push((MP.WEALTH_WORD ? MP.WEALTH_WORD(map.wealth[i]) : '') + ' · ' + MP.style(M, map, i).material);
      if (map.flow && map.road[i] && map.flow[i] > 0) lines.push('~' + WM.fmtNum(Math.round(map.flow[i])) + ' passing a day');
      if (map.contest && map.contest[i]) lines.push(map.contest[i] === 2 ? 'on a contested border' : 'near a tense border');
      if (map.nbh && map.nbh[i] >= 0 && (M.ent.neighbourhoods || [])[map.nbh[i]]) lines.push('neighbourhood: ' + M.ent.neighbourhoods[map.nbh[i]].name);
      if (map.util && !map.cond[i]) { var miss = Object.keys(map.util).filter(function (k2) { return !map.util[k2].served[i]; }).map(function (k2) { return map.util[k2].label.toLowerCase(); }); if (miss.length) lines.push('no mains ' + miss.join(', ')); }
    }
    var head = '';
    if (e && h.kind === 'place') head = '<h4>' + esc(e.name) + '</h4><div class="sub">' + esc(e.kind + ' · ' + (e.address || '')) + '</div>';
    else if (e && h.kind === 'nb') head = '<h4>' + esc(e.name) + '</h4><div class="sub">' + esc('neighbourhood · ' + WM.fmtNum(e.pop) + ' residents · ' + (e.standing || '')) + '</div>';
    else if (e && h.kind === 'checkpoint') head = '<h4>' + esc(e.kind) + '</h4><div class="sub">' + esc((e.road || 'the road') + ' · held by ' + e.held) + '</div>';
    else if (h && /^(bldg|block|gate)$/.test(h.kind)) head = planTip(M, map, h);
    else if (h && h.kind === 'cell') { var dd = M.ent.districts[k]; head = '<h4>Grid square in ' + esc(dd ? dd.name : '') + '</h4><div class="sub">click for its lots and uses</div>'; }
    else if (e) head = '<h4>' + esc(e.local ? cap(e.local.replace(/^the /, '')) : e.name) + '</h4><div class="sub">' + esc(h.kind === 'facility' ? e.cat + (e.mapWhy ? ' — ' + e.mapWhy.toLowerCase() : '') : e.type + ' · ' + WM.fmtNum(e.pop) + ' residents · since ' + e.since) + '</div>';
    return '<div class="sub">' + esc(g('name')) + '</div>' + head + '<div class="small">' + lines.map(esc).join('<br>') + '</div>';
  }
  function placeTip(tip, host, cx, cy) {
    var r = host.getBoundingClientRect(), x = cx - r.left + 16, y = cy - r.top + 16; tip.style.display = 'block';
    var w = tip.offsetWidth, hh = tip.offsetHeight; if (x + w > r.width - 8) x = cx - r.left - w - 16; if (y + hh > r.height - 8) y = Math.max(8, cy - r.top - hh - 16);
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  // the edits that start with a press on the town: a district handle to drag, a landmark to add
  function press(M, p, s) {
    var map = M.ent.map;
    if (U.edit === 'move') { var k = (M.ent.districts || []).findIndex(function (d) { return d.x !== undefined && Math.hypot(d.x - p.x, d.y - p.y) < Math.max(2.5, 9 / s); }); if (k >= 0) { drag = { k: k, x: p.x, y: p.y }; return true; } }
    if (U.edit === 'add' && p.ok) {
      var cell = Math.floor(p.y) * map.W + Math.floor(p.x); if (map.water[cell] && map.form === 'terrain') { status('Cannot place a landmark in open water.'); return true; }
      var name = window.prompt('Name of the landmark (session only; it is added to settlementMapLandmarks in the copy-out):', 'New landmark'); if (!name) return true;
      name = name.replace(/@/g, ' at ');
      mutate(M, function () { SP.addLandmark(M, M.ctx, name, p.x, p.y); });
      var lm = (M.ent.facilities || []).filter(function (f) { return f.name === cap(name); }).pop(); if (lm) { U.sel = { kind: 'facility', id: lm.id }; inspector(); drawMap(); }
      return true;
    }
    return false;
  }
  function release() {
    if (!drag) return; var M = U.cur, d = drag; drag = null;
    var moved = false; mutate(M, function () { moved = SP.moveDistrict(M, M.ctx, d.k, d.x, d.y); });
    if (!moved) { M.undo.pop(); drawMap(); status('A district can only move onto the settlement’s built ground, off the water.'); } else status('Moved ' + M.ent.districts[d.k].name + ' (a session override of settlementMapDistricts); the town re-planned around it.');
  }

  /* ---------- the surface map's pointer, over a town (render.js asks first: MapView.townInput) ---------- */
  // x, y in canvas pixels; the town's cells there, with screen pixels to the cell
  function surfP(M, x, y) { var mv = MV(), q = AT().cellAt(mv, M, x, y); if (q) q.s /= mv.dpr || 1; return q; }
  // the settlements whose town map is under a point (the smallest first)
  function townsAt(x, y) {
    var mv = MV(), A = AT(); if (!mv || !mv.W || !A) return [];
    return A.list(mv.W).filter(function (M) { var q = A.cellAt(mv, M, x, y); return q && q.ok && q.s * Math.max(M.ent.map.W, M.ent.map.H) >= 24; }).sort(function (a, b) { return a.ent.map.W * a.ent.map.cellM - b.ent.map.W * b.ent.map.cellM; });
  }
  var townInput = {
    down: function (x, y) { var M = U.cur; if (!M || U.view !== 'map' || !onSurface(M) || !U.edit) return false; var p = surfP(M, x, y); return !!p && press(M, p, p.s); },
    move: function (x, y) { var M = U.cur, p = M && drag ? surfP(M, x, y) : null; if (p) { drag.x = p.x; drag.y = p.y; drawMap(); } },
    up: release,
    // a click inside the open town inspects what is there; inside another town's map opens that town; elsewhere the
    // town is closed and the surface inspects the place as usual
    click: function (x, y) {
      var M = U.cur, mv = MV();
      if (M && onSurface(M) && U.view === 'map') { var p = surfP(M, x, y); if (p && p.ok && p.s * Math.max(M.ent.map.W, M.ent.map.H) >= 24) { U.sel = hit(p, p.s); inspector(); drawMap(); return true; } }
      var hitT = townsAt(x, y)[0]; if (hitT) { U.open(hitT, { focus: false }); return true; }
      if (M && onSurface(M)) U.close();
      return false;
    },
    hover: function (x, y, ev) {
      var M = U.cur, tip = $('tooltip'); if (!M || U.view !== 'map' || !onSurface(M)) return false;
      var p = surfP(M, x, y); if (!p || !p.ok || p.s < 0.6) return false;
      tip.innerHTML = tipHTML(M, p, p.s); placeTip(tip, $('mapCanvas'), ev.clientX, ev.clientY); return true;
    }
  };
  function hookSurface() { var mv = MV(); if (mv && !mv.townInput) mv.townInput = townInput; else if (!mv) setTimeout(hookSurface, 200); }
  hookSurface();

  /* ---------- the schematic's own pointer ---------- */
  function schP(ev) { var r = $('stMap').getBoundingClientRect(), map = U.cur.ent.map, x = (ev.clientX - r.left - sview.ox) / sview.s, y = (ev.clientY - r.top - sview.oy) / sview.s; return { x: x, y: y, ok: x >= 0 && y >= 0 && x < map.W && y < map.H }; }
  var pan = null;
  $('stMap').addEventListener('mousemove', function (ev) {
    var M = U.cur; if (!M || !M.ent.map) return; var tip = $('stTip');
    if (pan) { U.mv.px = pan.px + ev.clientX - pan.x; U.mv.py = pan.py + ev.clientY - pan.y; pan.moved = pan.moved || Math.hypot(ev.clientX - pan.x, ev.clientY - pan.y) > 3; drawMap(); return; }
    var p = schP(ev); if (drag) { drag.x = p.x; drag.y = p.y; drawMap(); return; }
    if (!p.ok) { tip.style.display = 'none'; return; }
    tip.innerHTML = tipHTML(M, p, sview.s); placeTip(tip, $('stMap'), ev.clientX, ev.clientY);
  });
  $('stMap').addEventListener('mouseleave', function () { $('stTip').style.display = 'none'; });
  $('stMap').addEventListener('wheel', function (ev) {
    if (!U.cur || !U.cur.ent.map) return; ev.preventDefault();
    var r = $('stMap').getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top, z0 = U.mv.z, z1 = WM.clamp(z0 * (ev.deltaY < 0 ? 1.2 : 1 / 1.2), 1, 12);
    var cw = $('stMapWrap').clientWidth, ch = $('stMapWrap').clientHeight, k = z1 / z0;
    // keep the point under the cursor still: offsets are relative to the centred position
    U.mv.px = (mx - cw / 2) - (mx - cw / 2 - U.mv.px) * k; U.mv.py = (my - ch / 2) - (my - ch / 2 - U.mv.py) * k; U.mv.z = z1; if (z1 === 1) { U.mv.px = 0; U.mv.py = 0; }
    drawMap();
  }, { passive: false });
  $('stMap').addEventListener('mousedown', function (ev) {
    var M = U.cur; if (!M || !M.ent.map) return; var p = schP(ev);
    if (press(M, p, sview.s)) { ev.preventDefault(); return; }
    pan = { x: ev.clientX, y: ev.clientY, px: U.mv.px, py: U.mv.py, moved: false, p: p };
  });
  window.addEventListener('mouseup', function () {
    if (pan) { var pp = pan; pan = null; if (!pp.moved && pp.p.ok) { U.sel = hit(pp.p, sview.s); inspector(); drawMap(); } return; }
    if (drag && !$('stMapWrap').hidden) release();
  });
  window.addEventListener('resize', function () { if (U.cur && U.view === 'map' && !$('stMapWrap').hidden) drawMap(); });

  // the app may have shown a sector before this file loaded
  if (App().sector) U.onSector(App().sector);
  U.onWorld();
})();
