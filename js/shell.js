/* Shell: the console around the data.
   Command palette (Ctrl+K or K), key sheet (?), toasts from the status line,
   simulation progress under the top bar, vault link light, sliding tab rail,
   resizable side panels, collapsible settlement map layers, panel entry
   motion with count-up numbers, and a short boot sequence once per session.
   It only reads the DOM and calls what ui.js exposes on window.WMUI, so the
   rest of the app does not depend on it. */
'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var body = document.body, root = document.documentElement;
  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function recall(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; }
  var reduce = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  function calm() { return reduce || body.classList.contains('calm'); }
  if (recall('wm.calm') === '1') body.classList.add('calm');
  var UI = function () { return window.WMUI || {}; };
  function tab() { return UI().curTab ? UI().curTab() : ((document.querySelector('#views button.active') || {}).dataset || {}).tab; }
  function go(t) { if (UI().showTab && tab() !== t) UI().showTab(t); }

  /* ---------- top bar: emblem, tab rail, link light, palette button, progress ---------- */
  var brand = document.querySelector('.brand');
  if (brand) brand.insertAdjacentHTML('afterbegin', '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="hx" d="M12 2.5 20.2 7.25v9.5L12 21.5 3.8 16.75v-9.5z"/><circle class="orbit" cx="12" cy="12" r="6.2"/><circle class="core" cx="12" cy="12" r="2.4"/></svg>');
  var views = $('views'), slide = el('span', 'wm-slide');
  views.appendChild(slide); views.classList.add('has-slide');
  function placeSlide() {
    var b = views.querySelector('button.active'); if (!b) return;
    slide.style.width = b.offsetWidth + 'px'; slide.style.transform = 'translateX(' + b.offsetLeft + 'px)';
  }
  new MutationObserver(placeSlide).observe(views, { attributes: true, subtree: true, attributeFilter: ['class'] });
  window.addEventListener('resize', placeSlide); (document.fonts && document.fonts.ready || Promise.resolve()).then(placeSlide); placeSlide();

  var topbar = document.querySelector('.topbar'), statusEl = $('status');
  var link = el('span', 'wm-link wait', '<i></i><b>vault</b>'); link.title = 'Where the sector comes from. Click for the vault controls.';
  var kbtn = el('button', 'wm-kbtn', '<span>Commands</span><kbd>Ctrl K</kbd>'); kbtn.title = 'Jump to any view, world, settlement, layer or action';
  topbar.insertBefore(link, statusEl); topbar.insertBefore(kbtn, statusEl.nextSibling);
  kbtn.onclick = function () { palette(); };
  link.onclick = function () { go('sector'); var v = $('vaultStatus'); if (v) { v.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' }); flash(v); } };
  function readVault() {
    var v = $('vaultStatus'); if (!v) return; var t = v.textContent || '';
    var wait = /Looking|Reading|Loading/i.test(t), bad = v.classList.contains('bad') || /generated sector|not found|could not/i.test(t);
    link.className = 'wm-link ' + (wait ? 'wait' : bad ? 'off' : 'ok');
    link.querySelector('b').textContent = wait ? 'linking…' : bad ? 'generated' : 'vault linked';
    link.title = t;
  }
  if ($('vaultStatus')) new MutationObserver(readVault).observe($('vaultStatus'), { childList: true, characterData: true, subtree: true, attributes: true }); readVault();

  var busy = el('div', 'wm-busy'); topbar.appendChild(busy);
  var pBar = $('pBar'), busyT = 0;
  if (pBar) new MutationObserver(function () {
    var w = parseFloat(pBar.style.width) || 0; clearTimeout(busyT);
    if (w > 0 && w < 100) { busy.classList.add('on'); busy.style.width = w + '%'; }
    else if (w >= 100) { busy.style.width = '100%'; busyT = setTimeout(function () { busy.classList.remove('on'); busyT = setTimeout(function () { busy.style.width = '0'; }, 320); }, 380); }
    else busy.classList.remove('on');
  }).observe(pBar, { attributes: true, attributeFilter: ['style'] });

  function flash(e) { if (calm() || !e.animate) return; e.animate([{ boxShadow: '0 0 0 1px var(--fg), var(--glow)' }, { boxShadow: '0 0 0 1px transparent' }], { duration: 900, easing: 'ease-out' }); }

  /* ---------- toasts from the status line ---------- */
  var toasts = el('div', 'wm-toasts'); toasts.setAttribute('aria-live', 'polite'); body.appendChild(toasts);
  var lastToast = null, lastText = '', lastAt = 0;
  function kindOf(t) { return /could not|failed|error|not found|cannot|invalid|refused|unavailable|give a year|can only/i.test(t) ? 'bad' : /\b(generated|regenerated|simulated|copied|loaded|reloaded|saved|done|complete|accepted|returned|reset|rebuilt|placed|moved|restored)\b/i.test(t) ? 'ok' : 'info'; }
  function toast(text, kind) {
    text = String(text || '').trim(); if (!text) return; kind = kind || kindOf(text);
    var now = Date.now();
    if (text === lastText && now - lastAt < 1500) return;
    // a burst of progress messages updates one toast instead of stacking many
    if (lastToast && lastToast.isConnected && now - lastAt < 1200 && !lastToast.classList.contains('out')) { setToast(lastToast, text, kind); lastText = text; lastAt = now; return; }
    var t = el('div', 'wm-toast'); setToast(t, text, kind); t.onclick = function () { dismiss(t); };
    toasts.appendChild(t); while (toasts.children.length > 4) toasts.removeChild(toasts.firstChild);
    lastToast = t; lastText = text; lastAt = now;
  }
  function setToast(t, text, kind) {
    var life = kind === 'bad' ? 8000 : 3800;
    t.className = 'wm-toast ' + kind; t.title = 'Click to dismiss';
    t.innerHTML = '<b>' + (kind === 'bad' ? 'fault' : kind === 'ok' ? 'done' : 'note') + '</b><span>' + esc(text) + '</span><i style="animation-duration:' + life + 'ms"></i>';
    clearTimeout(t._t); t._t = setTimeout(function () { dismiss(t); }, life);
  }
  function dismiss(t) { if (!t.isConnected) return; t.classList.add('out'); setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, calm() ? 0 : 230); }
  // the status line already shows plain notes; only results and faults pop up
  if (statusEl) new MutationObserver(function () { var t = statusEl.textContent || ''; if (kindOf(t) !== 'info') toast(t); }).observe(statusEl, { childList: true, characterData: true, subtree: true });
  WM.toast = toast;

  /* ---------- panels: entry motion and count-up figures ---------- */
  var sigs = new WeakMap(), when = new WeakMap();
  function sig(c) { var t = ''; for (var i = 0; i < c.children.length && i < 3; i++) t += (c.children[i].textContent || '').slice(0, 80); return t; }
  function enter(c) {
    var s = sig(c), now = performance.now();
    if (sigs.get(c) === s || now - (when.get(c) || 0) < 260) { sigs.set(c, s); return; } // same subject refreshed: leave it still
    sigs.set(c, s); when.set(c, now);
    if (calm() || !c.animate) return;
    var kids = c.children, n = Math.min(kids.length, 14);
    for (var i = 0; i < n; i++) if (kids[i].animate && kids[i].offsetParent !== null) kids[i].animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 240, delay: i * 22, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
    countUp(c);
  }
  // figures run up to their value; the final text is the original string, character for character
  function countUp(c) {
    c.querySelectorAll('.tile b, .stat b, .statblock .stat > b, .profile span').forEach(function (b) {
      if (b.children.length || b.dataset.wmc) return;
      var txt = b.textContent, m = txt.match(/^(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(\D.*)?$/); if (!m) return;
      var target = parseFloat((m[1] + (m[2] || '')).replace(/,/g, '')), dec = m[2] ? m[2].length - 1 : 0, commas = m[1].indexOf(',') >= 0, rest = m[3] || '';
      if (!isFinite(target) || target < 10) return;
      b.dataset.wmc = '1';
      var t0 = performance.now(), dur = 520;
      (function step(now) {
        var k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3), v = target * e;
        if (k >= 1) { b.textContent = txt; return; }
        var s = v.toFixed(dec); if (commas) { var p = s.split('.'); p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ','); s = p.join('.'); }
        b.textContent = s + rest; requestAnimationFrame(step);
      })(t0);
    });
  }
  ['sysPanel', 'cellPanel', 'stInspector', 'sheet', 'stBody', 'secSummary'].forEach(function (id) {
    var c = $(id); if (!c) return;
    var q = 0; new MutationObserver(function () { if (q) return; q = requestAnimationFrame(function () { q = 0; enter(c); }); }).observe(c, { childList: true });
  });

  /* ---------- resizable rail and right panels ---------- */
  var LIM = { rail: [220, 460], right: [300, 620] };
  function setW(k, px) { px = Math.round(Math.max(LIM[k][0], Math.min(LIM[k][1], px))); root.style.setProperty('--' + k, px + 'px'); return px; }
  ['rail', 'right'].forEach(function (k) { var v = +recall('wm.w.' + k); if (v) setW(k, v); });
  var rz = 0; function relayout() { if (rz) return; rz = requestAnimationFrame(function () { rz = 0; window.dispatchEvent(new Event('resize')); }); }
  function grip(after, k, sign) {
    var g = el('div', 'wm-grip'); g.title = 'Drag to resize · double-click to reset'; g.setAttribute('role', 'separator'); g.setAttribute('aria-orientation', 'vertical');
    after.parentNode.insertBefore(g, sign > 0 ? after.nextSibling : after);
    g.addEventListener('pointerdown', function (e) {
      var start = e.clientX, w0 = (k === 'rail' ? $('rail') : after).getBoundingClientRect().width - (after.classList.contains('wide') ? 40 : 0);
      g.setPointerCapture(e.pointerId); g.classList.add('drag'); body.classList.add('wm-dragging');
      function mv(ev) { var px = setW(k, w0 + sign * (ev.clientX - start)); store('wm.w.' + k, px); relayout(); }
      function up() { g.classList.remove('drag'); body.classList.remove('wm-dragging'); g.removeEventListener('pointermove', mv); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); relayout(); placeSlide(); }
      g.addEventListener('pointermove', mv); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up); e.preventDefault();
    });
    g.ondblclick = function () { root.style.removeProperty('--' + k); store('wm.w.' + k, ''); relayout(); };
  }
  grip($('rail'), 'rail', 1);
  document.querySelectorAll('aside.right').forEach(function (a) { grip(a, 'right', -1); });
  // fold the navigator (N) or the inspector (I) away to give the map the whole width
  function fold(which, on) {
    var cls = which === 'rail' ? 'rail-off' : 'insp-off';
    if (on === undefined) on = !body.classList.contains(cls);
    body.classList.toggle(cls, on); store('wm.' + cls, on ? '1' : '0');
    document.querySelectorAll('.wm-fold.' + which).forEach(function (b) { b.setAttribute('aria-pressed', on); b.title = (on ? 'Show the ' : 'Hide the ') + (which === 'rail' ? 'navigator [N]' : 'inspector [I]'); });
    relayout(); setTimeout(placeSlide, 50);
  }
  function foldBtn(which, host, side) {
    var b = el('button', 'wm-fold ' + which + ' ' + side); b.type = 'button'; b.onclick = function (e) { e.stopPropagation(); fold(which); }; host.appendChild(b); return b;
  }
  document.querySelectorAll('.tab .center').forEach(function (c) { foldBtn('rail', c, 'l'); if (c.parentNode.querySelector('aside.right')) foldBtn('insp', c, 'r'); });
  if (recall('wm.rail-off') === '1') fold('rail', true); else fold('rail', false);
  if (recall('wm.insp-off') === '1') fold('insp', true); else fold('insp', false);
  WM.fold = fold;
  function resetWidths() { ['rail', 'right'].forEach(function (k) { root.style.removeProperty('--' + k); store('wm.w.' + k, ''); }); relayout(); }

  /* ---------- the open settlement's map controls, over the surface map: fold them away ---------- */
  var smw = $('surfWrap');
  if (smw) {
    var lb = el('button', 'wm-lyrbtn', 'Layers'); lb.title = 'Show or hide the view, fill and layer controls';
    smw.appendChild(lb);
    // remembered choice; with none, fold it away whenever the map is too narrow to share with it
    var pref = recall('wm.lyrmin');
    function autoLyr() { if (pref === '1' || pref === '0') { smw.classList.toggle('lyr-min', pref === '1'); return; } if (smw.clientWidth) smw.classList.toggle('lyr-min', smw.clientWidth < 720); }
    lb.onclick = function () { smw.classList.toggle('lyr-min'); pref = smw.classList.contains('lyr-min') ? '1' : '0'; store('wm.lyrmin', pref); };
    if (window.ResizeObserver) new ResizeObserver(autoLyr).observe(smw); autoLyr();
    window.addEventListener('resize', autoLyr);
    var nav = $('stNav'); if (nav) nav.addEventListener('click', function () { setTimeout(autoLyr, 0); });
  }

  /* ---------- command palette ---------- */
  var TABS = [['sector', 'Sector map', '1'], ['planet', 'Surface', '2'], ['sheet', 'Dossier', '3'], ['about', 'Manual', '4']];
  var recent = []; try { recent = JSON.parse(recall('wm.recent') || '[]') || []; } catch (e) { recent = []; }
  function clean(t) { return String(t || '').replace(/\s+/g, ' ').trim(); }
  function btnText(b) { var c = b.cloneNode(true); c.querySelectorAll('kbd').forEach(function (k) { k.remove(); }); return clean(c.textContent); }
  function settleView(v) { go('planet'); var U = WM.SettlementUI; if (U && U.cur && U.view !== v) U.page(v); }
  function items() {
    var L = [], A = UI(), S = A.S || {};
    TABS.forEach(function (t) { L.push({ id: 'tab:' + t[0], k: 'view', t: t[1], s: 'key ' + t[2], run: function () { go(t[0]); } }); });
    // sector: systems and their worlds
    ((S.sector || {}).systems || []).forEach(function (s) {
      L.push({ id: 'sys:' + s.name, k: 'system', t: s.name, s: 'hex ' + (s.hex || '') + ' · ' + s.worlds.length + ' world' + (s.worlds.length === 1 ? '' : 's'), run: function () { A.selectSystem(s); } });
      s.worlds.forEach(function (w) {
        var tags = (w.tags || []).map(function (x) { return typeof x === 'string' ? x : x.name || ''; }).join(', ');
        L.push({ id: 'world:' + s.name + '/' + w.name, k: 'world', t: w.name, s: s.name + (w.tech !== undefined ? ' · TL' + w.tech : '') + (tags ? ' · ' + tags : ''), extra: tags + ' ' + (w.atmosphere || '') + ' ' + (w.biosphere || ''), run: function () { A.goWorld(s, w); } });
      });
    });
    // settlements in the rail, and the pages of the current one
    document.querySelectorAll('#stList .st-li').forEach(function (li) {
      var id = li.dataset.id, n = clean((li.querySelector('.n') || li).textContent), m = clean((li.querySelector('.m') || {}).textContent);
      L.push({ id: 'st:' + id, k: 'settlement', t: n, s: m, run: function () { go('planet'); var x = document.querySelector('#stList .st-li[data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]'); if (x) x.click(); } });
    });
    document.querySelectorAll('#stNav [data-v]').forEach(function (b) { var v = b.dataset.v; L.push({ id: 'stv:' + v, k: 'page', t: 'Settlement · ' + btnText(b), s: 'current settlement', run: function () { settleView(v); } }); });
    var fill = $('stFill');
    if (fill) [].forEach.call(fill.options, function (o) { L.push({ id: 'stfill:' + o.value, k: 'map fill', t: 'Fill · ' + clean(o.textContent), s: 'settlement map', run: function () { settleView('map'); var f = $('stFill'); if (f) { f.value = o.value; f.dispatchEvent(new Event('change', { bubbles: true })); } } }); });
    document.querySelectorAll('#stLayers [data-preset]').forEach(function (b) { var p = b.dataset.preset; L.push({ id: 'stpre:' + p, k: 'map view', t: 'Settlement map · ' + p, s: 'preset', run: function () { settleView('map'); var x = document.querySelector('#stLayers [data-preset="' + p + '"]'); if (x) x.click(); } }); });
    // surface layers and dossier sections
    var ls = $('layerSel');
    if (ls && S.W) [].forEach.call(ls.options, function (o, n) { L.push({ id: 'layer:' + o.value, k: 'layer', t: 'Surface · ' + clean(o.textContent), s: (S.world || {}).name || '', run: function () { go('planet'); var x = $('layerSel'); x.selectedIndex = n; if (x.onchange) x.onchange(); else x.dispatchEvent(new Event('change')); } }); });
    document.querySelectorAll('#sheetToc a').forEach(function (a, n) { var t = clean(a.textContent); L.push({ id: 'doc:' + t, k: 'dossier', t: 'Dossier · ' + t, s: (S.world || {}).name || '', run: function () { go('sheet'); var x = document.querySelectorAll('#sheetToc a')[n]; if (x) x.click(); } }); });
    // every named button in the rails and toolbars is an action
    var seen = {};
    document.querySelectorAll('#rail button[id], .toolbar button[id], .sheetbar button[id], #stLayers button[id]').forEach(function (b) {
      var t = btnText(b); if (!t || t.length < 2 || /^[⟳‹›]$/.test(t)) return;
      var pane = b.closest('[data-for]'), tb = b.closest('.tab'), where = pane ? pane.dataset.for : tb ? tb.id.replace('tab-', '') : null;
      var label = (where ? (TABS.filter(function (x) { return x[0] === where; })[0] || [0, where])[1] + ' · ' : '') + t;
      if (seen[label]) return; seen[label] = 1;
      L.push({ id: 'btn:' + b.id, k: 'action', t: label, s: clean(b.title), run: function () { if (where) go(where); var x = $(b.id); if (x && !x.disabled) x.click(); } });
    });
    L.push({ id: 'pref:theme', k: 'display', t: 'Cycle phosphor colour', s: 'amber · green · ice   [T]', run: function () { A.cycleTheme && A.cycleTheme(); } });
    L.push({ id: 'pref:crt', k: 'display', t: 'Toggle scanlines', s: '[C]', run: function () { A.toggleCrt && A.toggleCrt(); } });
    L.push({ id: 'pref:calm', k: 'display', t: body.classList.contains('calm') ? 'Turn motion back on' : 'Turn motion off (calm)', s: reduce ? 'your system asks for reduced motion' : 'animations and transitions', run: function () { body.classList.toggle('calm'); store('wm.calm', body.classList.contains('calm') ? '1' : '0'); toast(body.classList.contains('calm') ? 'Motion off.' : 'Motion on.', 'info'); } });
    L.push({ id: 'pref:widths', k: 'display', t: 'Reset panel widths', s: 'navigator and inspector', run: resetWidths });
    L.push({ id: 'pref:rail', k: 'display', t: (body.classList.contains('rail-off') ? 'Show' : 'Hide') + ' the navigator', s: '[N]', run: function () { fold('rail'); } });
    L.push({ id: 'pref:insp', k: 'display', t: (body.classList.contains('insp-off') ? 'Show' : 'Hide') + ' the inspector', s: '[I]', run: function () { fold('insp'); } });
    L.push({ id: 'pref:keys', k: 'help', t: 'Keyboard shortcuts', s: '[?]', run: function () { setTimeout(keys, 0); } });
    return L;
  }
  // subsequence match: word starts and runs score higher; returns null when the query does not fit
  function score(q, s) {
    var t = s.toLowerCase(), qi = 0, sc = 0, run = 0, hits = [], prev = -2;
    for (var i = 0; i < t.length && qi < q.length; i++) {
      if (t[i] === q[qi]) { var start = i === 0 || /[\s·\-\/(,]/.test(t[i - 1]); sc += 1 + (start ? 4 : 0) + (prev === i - 1 ? (run += 2) : (run = 0)); hits.push(i); prev = i; qi++; }
    }
    if (qi < q.length) return null;
    if (hits[hits.length - 1] - hits[0] > Math.max(q.length * 3, q.length + 8)) return null; // letters strewn across a long label are not a match
    if (t.indexOf(q) === 0) sc += 12; else if (t.indexOf(q) > 0) sc += 6;
    return { sc: sc - t.length * 0.02, hits: hits };
  }
  function mark(s, hits) { var o = '', h = {}; hits.forEach(function (i) { h[i] = 1; }); for (var i = 0; i < s.length; i++) o += h[i] ? '<mark>' + esc(s[i]) + '</mark>' : esc(s[i]); return o; }
  var open = null;
  function close() { if (!open) return; open.remove(); open = null; if (open0 && open0.focus) try { open0.focus({ preventScroll: true }); } catch (e) {} }
  var open0 = null;
  function palette() {
    if (open) { close(); return; }
    open0 = document.activeElement;
    var all = items(), veil = el('div', 'wm-veil'), box = el('div', 'wm-pal');
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Command palette');
    box.innerHTML = '<div class="q"><span>&gt;</span><input placeholder="Jump to a view, world, settlement, layer or action…" spellcheck="false" autocomplete="off" aria-label="Command"><small>' + all.length + ' entries</small></div><ul role="listbox"></ul><div class="foot"><span>↑↓ move</span><span>Enter open</span><span>Esc close</span><span style="margin-left:auto">recent first when empty</span></div>';
    veil.appendChild(box); body.appendChild(veil); open = veil;
    var inp = box.querySelector('input'), ul = box.querySelector('ul'), shown = [], at = 0;
    function render() {
      var q = inp.value.toLowerCase().trim();
      if (!q) {
        var byId = {}; all.forEach(function (x) { byId[x.id] = x; });
        var rec = recent.map(function (id) { return byId[id]; }).filter(Boolean);
        shown = rec.concat(all.filter(function (x) { return rec.indexOf(x) < 0 && (x.k === 'view' || x.k === 'world' || x.k === 'settlement' || x.k === 'page'); })).slice(0, 60).map(function (x) { return { x: x, hits: [] }; });
      } else {
        var words = q.split(/\s+/);
        shown = all.map(function (x) {
          var r = score(q, x.t); if (r) return { x: x, sc: r.sc + 20, hits: r.hits };
          // otherwise every word must appear, whole, in the label or its description (a tag, a system, a TL)
          var hay = (x.t + ' ' + (x.s || '') + ' ' + (x.extra || '')).toLowerCase();
          return words.every(function (w) { return hay.indexOf(w) >= 0; }) ? { x: x, sc: 1 + words.length, hits: [] } : null;
        })
          .filter(Boolean).sort(function (a, b) { return b.sc - a.sc + (recent.indexOf(b.x.id) >= 0 ? 3 : 0) - (recent.indexOf(a.x.id) >= 0 ? 3 : 0); }).slice(0, 60);
      }
      at = Math.min(at, Math.max(0, shown.length - 1));
      ul.innerHTML = shown.length ? shown.map(function (r, i) { return '<li role="option" data-i="' + i + '"' + (i === at ? ' class="on" aria-selected="true"' : '') + '><span class="k">' + esc(r.x.k) + '</span><span class="t">' + mark(r.x.t, r.hits) + '</span><span class="s">' + esc(r.x.s || '') + '</span></li>'; }).join('') : '<div class="none">Nothing matches “' + esc(inp.value) + '”.</div>';
    }
    function hi(i) { var lis = ul.querySelectorAll('li'); if (!lis.length) return; at = (i + lis.length) % lis.length; lis.forEach(function (li, n) { li.classList.toggle('on', n === at); li.setAttribute('aria-selected', n === at); }); lis[at].scrollIntoView({ block: 'nearest' }); }
    function run(i) {
      var r = shown[i]; if (!r) return; close();
      recent = [r.x.id].concat(recent.filter(function (id) { return id !== r.x.id; })).slice(0, 8); store('wm.recent', JSON.stringify(recent));
      try { r.x.run(); } catch (e) { toast('Could not run “' + r.x.t + '”: ' + e.message, 'bad'); }
    }
    inp.oninput = function () { at = 0; render(); };
    inp.onkeydown = function (e) {
      if (e.key === 'ArrowDown') { hi(at + 1); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { hi(at - 1); e.preventDefault(); }
      else if (e.key === 'PageDown') { hi(Math.min(shown.length - 1, at + 8)); e.preventDefault(); }
      else if (e.key === 'PageUp') { hi(Math.max(0, at - 8)); e.preventDefault(); }
      else if (e.key === 'Enter') { run(at); e.preventDefault(); }
      else if (e.key === 'Escape') { close(); e.preventDefault(); }
      e.stopPropagation();
    };
    ul.onmousemove = function (e) { var li = e.target.closest('li'); if (li && +li.dataset.i !== at) hi(+li.dataset.i); };
    ul.onclick = function (e) { var li = e.target.closest('li'); if (li) run(+li.dataset.i); };
    veil.onmousedown = function (e) { if (e.target === veil) close(); };
    render(); inp.focus();
  }

  /* ---------- key sheet ---------- */
  function keys() {
    if (open) close();
    var K = [['Anywhere', [['Ctrl K', 'K'], 'Command palette: jump to anything'], [['?'], 'This sheet'], [['1–4'], 'Sector, Surface (with its settlements), Dossier, Manual'], [['/'], 'Search the navigator'], [['↑', '↓', 'Enter'], 'Move through the navigator and open'], [['T'], 'Cycle phosphor colour'], [['C'], 'Toggle scanlines'], [['Esc'], 'Close, clear the search or the selection']],
      ['Sector and surface', [['M'], 'Cycle the market layer on the sector map'], [['S'], 'Simulate the current world'], [['[', ']'], 'Previous or next surface layer'], [['G'], 'Flat map or globe']],
      ['Panels', [['N'], 'Hide or show the navigator'], [['I'], 'Hide or show the inspector'], [['drag'], 'Drag the edge of the navigator or inspector to resize it'], [['dbl-click'], 'Double-click that edge to reset its width'], [['Layers'], 'Fold the settlement map controls away']]];
    var veil = el('div', 'wm-veil'), box = el('div', 'wm-keys');
    box.innerHTML = '<h2>Console keys</h2><div class="cols">' + K.map(function (g) { return '<div><h5>' + g[0] + '</h5>' + g.slice(1).map(function (r) { return '<div class="r"><span>' + r[0].map(function (k) { return '<kbd>' + esc(k) + '</kbd>'; }).join('') + '</span><span>' + esc(r[1]) + '</span></div>'; }).join('') + '</div>'; }).join('') + '</div><p class="hint small" style="margin:14px 0 0">Motion: ' + (reduce ? 'reduced by your system setting.' : body.classList.contains('calm') ? 'off (calm). Turn it back on from the command palette.' : 'on. Turn it off from the command palette (“motion”).') + '</p>';
    veil.appendChild(box); body.appendChild(veil); open = veil;
    veil.onmousedown = function (e) { if (e.target === veil) close(); };
  }

  document.addEventListener('keydown', function (e) {
    if (open && e.key === 'Escape') { close(); e.preventDefault(); e.stopImmediatePropagation(); return; }
    var tg = (e.target.tagName || '').toLowerCase(), typing = tg === 'input' || tg === 'select' || tg === 'textarea' || e.target.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); e.stopImmediatePropagation(); palette(); return; }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (open) { e.stopImmediatePropagation(); return; }
    if (e.key === 'k' || e.key === 'K') { e.preventDefault(); e.stopImmediatePropagation(); palette(); }
    else if (e.key === '?') { e.preventDefault(); e.stopImmediatePropagation(); keys(); }
    else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); fold('rail'); }
    else if (e.key === 'i' || e.key === 'I') { e.preventDefault(); fold('insp'); }
  }, true);

  /* ---------- boot, once per browser session ---------- */
  var booted = false; try { booted = sessionStorage.getItem('wm.booted') === '1'; sessionStorage.setItem('wm.booted', '1'); } catch (e) { booted = true; }
  if (!booted && !calm()) {
    var lines = ['<span class="a">WN//WORLDMAKER</span>  <span class="d">sector-to-surface terminal</span>', '',
      'phosphor ................ <span class="o">' + esc(body.dataset.theme || 'amber') + '</span>',
      'planetary engines ....... <span class="o">tectonics · climate · hydrology · biomes · history</span>',
      'settlement engines ...... <span class="o">chronicle · traffic · works · region</span>',
      'sector registry ......... <span class="o">online</span>',
      'vault ................... <span class="o">read-only: nothing is ever written to it</span>', '', '<span class="a">READY.</span> <span class="cur"></span>'];
    var boot = el('div', 'wm-boot', '<pre></pre><small>any key to skip</small>'), pre = boot.querySelector('pre'), n = 0, done = false;
    body.appendChild(boot);
    var tick = setInterval(function () { pre.innerHTML = lines.slice(0, ++n).join('\n'); if (n >= lines.length) { clearInterval(tick); setTimeout(end, 420); } }, 95);
    function end() { if (done) return; done = true; clearInterval(tick); boot.classList.add('out'); setTimeout(function () { boot.remove(); placeSlide(); }, 480); document.removeEventListener('keydown', end, true); }
    document.addEventListener('keydown', end, true); boot.onclick = end;
  }
})();
