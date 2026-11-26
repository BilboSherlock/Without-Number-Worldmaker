/* Sector economy, folded into the Sector and Surface views (Suns of Gold procedure):
   - a trade overlay on the sector map (lane traffic, ships, world rings by class / Friction / balance / exchange rate)
   - an Economy section in the sector rail (headline figures, advance time, merchant houses, free traders)
   - a market block per world (trade profile, d10 trade table, trouble table, trade desk, news), shown in the
     sector's system panel and in the surface view's world overview
   - the sector news log under the sector map
   The market is built lazily, the first time anything asks for it, and rebuilt when the sector changes or a world
   is re-simulated. */
'use strict';
WM.EconUI = (function () {
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  var CLS_COL = { Agricultural: '#6cc04a', Alien: '#c070e0', Cosmopolitan: '#4fb8ff', Decadent: '#e070a0', Industrial: '#e0a040', Primitive: '#a08060', Savage: '#e05040', Tyrannical: '#9090a0' };
  var MODES = [['none', 'Systems'], ['class', 'Trade class'], ['fric', 'Friction'], ['balance', 'Balance'], ['rate', 'Exchange']];
  var E = null, sector = null, mode = 'none', sv = null, onChange = null, logFilter = 'news', deskRng = WM.RNG('desk' + Date.now());
  var G = WM.Economy.GOODS;
  function pct(m) { return m === 1 ? 'base' : (m > 1 ? '+' : '−') + Math.round(Math.abs(m - 1) * 100) + '%'; }
  // price vs base: cheap is good for buyers (green), dear is red
  function delta(m) { var c = m < 0.95 ? 'good' : m > 1.05 ? 'bad' : 'muted'; return '<span class="delta ' + c + '">' + (Math.abs(m - 1) < 0.005 ? '±0%' : pct(m)) + '</span>'; }
  function cr(n) { return WM.fmtNum(Math.round(n)) + ' cr'; }
  function bal(w) { var b = w.exports - w.imports; return '<span class="' + (b >= 0 ? 'good' : 'bad') + '">' + (b >= 0 ? '+' : '−') + WM.fmtNum(Math.abs(Math.round(b / 1e3))) + 'k</span>'; }

  function ensure() {
    var A = WM.App; if (!A || !A.sector) return false;
    if (!E || sector !== A.sector || A.sector._econDirty) {
      sector = A.sector; A.sector._econDirty = false;
      E = WM.Economy.build(sector); E.sector = sector;
      WM.Economy.run(E, 6); // let the market settle before the GM sees it
      E.events = E.events.filter(function (e) { return e.kind !== 'trade'; }).slice(0, 30);
      E.worlds.forEach(function (w) { w.exports = 0; w.imports = 0; w.exportsBy = {}; w.importsBy = {}; });
    }
    return true;
  }
  function worldOf(si, name) {
    if (!ensure()) return null;
    var ws = E.worlds.filter(function (w) { return w.sys === si; });
    return ws.filter(function (w) { return w.name === name; })[0] || null;
  }

  /* ---------- map overlay ---------- */
  function overlay(ctx, v) {
    if (mode === 'none' || !ensure()) return;
    var sc = v.dpr || 1, S = sector, TH = WM.theme(), warn = getComputedStyle(document.body).getPropertyValue('--warn').trim() || '#ffe066';
    var selSys = v.sel && v.sel.system ? S.systems.indexOf(v.sel.system) : -1;
    var maxV = 1; Object.keys(E.laneFlow).forEach(function (k) { maxV = Math.max(maxV, E.laneFlow[k].value); });
    ctx.strokeStyle = TH.fg;
    E.lanes.forEach(function (l, li) { // lane thickness is trade value
      var f = E.laneFlow[li]; if (!f || f.value < 1) return;
      var a = v.center(S.systems[l.a].col, S.systems[l.a].row), b = v.center(S.systems[l.b].col, S.systems[l.b].row), t = Math.sqrt(f.value / maxV);
      ctx.globalAlpha = 0.25 + 0.6 * t; ctx.lineWidth = (1 + 9 * t) * sc;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    });
    ctx.globalAlpha = 1;
    var bySys = {}; E.worlds.forEach(function (w) { (bySys[w.sys] = bySys[w.sys] || []).push(w); });
    S.systems.forEach(function (s, si) {
      var p = v.center(s.col, s.row), ws = bySys[si] || [];
      ws.forEach(function (w, n) {
        var col = '#888', val = '';
        if (mode === 'class') col = CLS_COL[w.cls] || '#888';
        else if (mode === 'fric') { var f = (w.fric + w.fricMod - 1) / 6; col = 'hsl(' + Math.round(120 - 120 * WM.clamp(f, 0, 1)) + ',70%,50%)'; val = 'F' + Math.round(w.fric + w.fricMod); }
        else if (mode === 'balance') { var b = w.exports - w.imports, m = Math.max(1, w.exports + w.imports); col = b >= 0 ? 'rgba(80,200,120,' + (0.3 + 0.7 * Math.min(1, b / m * 2)) + ')' : 'rgba(230,80,70,' + (0.3 + 0.7 * Math.min(1, -b / m * 2)) + ')'; }
        else if (mode === 'rate') { var r = Math.log(w.currency.rate) / Math.log(4); col = 'hsl(' + Math.round(200 + 60 * WM.clamp(r, -1, 1)) + ',60%,' + Math.round(50 + 15 * WM.clamp(r, -1, 1)) + '%)'; val = w.currency.rate.toFixed(2); }
        ctx.strokeStyle = col; ctx.lineWidth = (si === selSys ? 4 : 2.5) * sc; ctx.beginPath(); ctx.arc(p.x, p.y, v.r * (0.27 + n * 0.08), 0, Math.PI * 2); ctx.stroke();
        if (val && n === 0) { ctx.fillStyle = col; ctx.font = Math.max(9 * sc, v.r * 0.15) + 'px "IBM Plex Mono", monospace'; ctx.textAlign = 'center'; ctx.fillText(val, p.x, p.y - v.r * 0.3); }
        if (w.shocks.length && n === 0) { ctx.fillStyle = warn; ctx.font = 'bold ' + Math.max(10 * sc, v.r * 0.2) + 'px sans-serif'; ctx.fillText('!', p.x - v.r * 0.42, p.y - v.r * 0.12); }
      });
    });
    E.ships.forEach(function (sh) { // ships in transit or in port, coloured by house
      var H = E.houses[sh.house], c = sh.cargo, p;
      if (c && sh.eta > 0) {
        var A = S.systems[E.worlds[c.from].sys], B = S.systems[E.worlds[c.to].sys], pa = v.center(A.col, A.row), pb = v.center(B.col, B.row);
        var t = WM.clamp(1 - sh.eta / Math.max(30, c.days || 30), 0.15, 0.85);
        p = { x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t };
      } else { var Sy = S.systems[E.worlds[sh.at].sys], q = v.center(Sy.col, Sy.row), ang = sh.id * 2.39; p = { x: q.x + Math.cos(ang) * v.r * 0.5, y: q.y + Math.sin(ang) * v.r * 0.5 }; }
      ctx.fillStyle = H.color; ctx.beginPath(); ctx.arc(p.x, p.y, (H.free ? 2 : 3) * sc * Math.sqrt(sh.cap / 200), 0, Math.PI * 2); ctx.fill();
    });
  }
  function modeKey() {
    if (mode === 'class') return Object.keys(CLS_COL).map(function (k) { return '<span><i style="background:' + CLS_COL[k] + '"></i>' + k + '</span>'; }).join('');
    if (mode === 'fric') return '<span><i style="background:hsl(120,70%,50%)"></i>low Friction</span><span><i style="background:hsl(60,70%,50%)"></i>middling</span><span><i style="background:hsl(0,70%,50%)"></i>high</span>';
    if (mode === 'balance') return '<span><i style="background:var(--good)"></i>net exporter</span><span><i style="background:var(--bad)"></i>net importer</span>';
    if (mode === 'rate') return '<span><i style="background:hsl(140,60%,35%)"></i>weak currency</span><span><i style="background:hsl(260,60%,65%)"></i>strong currency</span>';
    return '';
  }
  // hover read-out for a system while a market layer is showing
  function tipHTML(system) {
    if (!ensure()) return '';
    var si = sector.systems.indexOf(system), ws = E.worlds.filter(function (w) { return w.sys === si; });
    return '<h4>' + esc(system.name) + ' <span class="hint">' + esc(system.hex) + '</span></h4><div class="rows">' + (ws.map(function (w) {
      return '<div><span class="l"><span style="color:' + (CLS_COL[w.cls] || '#888') + '">●</span> ' + esc(w.name) + ' <span class="muted small">' + w.cls + '</span></span><span class="v">F' + Math.round(w.fric + w.fricMod) + ' · ' + bal(w) + (w.shocks.length ? ' · <span style="color:var(--warn)">!</span>' : '') + '</span></div>';
    }).join('') || '<div class="muted">No market.</div>') + '</div>';
  }

  /* ---------- sector rail: economy section ---------- */
  function railHTML() {
    if (!ensure()) return '<p class="hint">Generate or import a sector first.</p>';
    var totV = 0; Object.keys(E.laneFlow).forEach(function (k) { totV += E.laneFlow[k].value; });
    var gdp = E.worlds.reduce(function (a, w) { return a + w.gdp; }, 0), ref = E.worlds[E.ref], laden = E.ships.filter(function (s) { return s.cargo; }).length;
    var h = '<div class="tiles two">' +
      '<div class="tile" title="' + cr(gdp) + ' a year"><small>Sector GDP</small><b>' + WM.fmtShort(gdp) + '</b><span>cr / year</span></div>' +
      '<div class="tile" title="' + cr(totV * 4) + ' a month"><small>Lane trade</small><b>' + WM.fmtShort(totV * 4) + '</b><span>cr / month</span></div>' +
      '<div class="tile"><small>Ships</small><b>' + E.ships.length + '</b><span>' + laden + ' laden</span></div>' +
      '<div class="tile"><small>Reference</small><b title="' + esc(ref.currency.name) + '">' + esc(ref.currency.name) + '</b><span>of ' + esc(ref.name) + '</span></div></div>' +
      '<div class="row" style="align-items:center"><span class="hint small" style="flex:0 0 auto">' + WM.Economy.date(E) + '</span><button class="primary" data-adv="1" title="Advance the market one month">+1 mo</button><button data-adv="6">+6 mo</button><button data-adv="12">+1 yr</button></div>' +
      '<div class="row"><button id="econReset" title="Rebuild the market from the current sector">Rebuild market</button><button id="econMd" title="Trade survey of every world as Markdown">Export .md</button></div>';
    h += '<details id="econHouses"><summary>Merchant houses (' + E.houses.filter(function (H) { return !H.free; }).length + ')</summary>' + E.houses.filter(function (H) { return !H.free; }).sort(function (a, b) { return b.wealth - a.wealth; }).map(houseHTML).join('') + '</details>';
    var ft = E.houses.filter(function (H) { return H.free; }).sort(function (a, b) { return b.profit - a.profit; });
    h += '<details id="econFree"><summary>Free traders (' + ft.length + ')</summary><div class="rows">' + ft.map(function (H) { var s = E.ships.filter(function (x) { return x.house === H.id; })[0]; return '<div><span class="l">' + esc(H.name) + ' <span class="muted small">' + esc(s ? s.name : '') + ' · at ' + esc(E.worlds[s ? s.at : H.home].name) + '</span></span><span class="v ' + (H.profit >= 0 ? 'good' : 'bad') + '">' + (H.profit >= 0 ? '+' : '') + cr(H.profit) + '</span></div>'; }).join('') + '</div></details>';
    return h;
  }
  function renderRail() {
    var el = $('secEcon'); if (!el) return;
    var open = {}; el.querySelectorAll('details[id]').forEach(function (d) { open[d.id] = d.open; });
    el.innerHTML = railHTML();
    Object.keys(open).forEach(function (id) { var d = $(id); if (d) d.open = open[id]; });
    el.querySelectorAll('[data-adv]').forEach(function (b) { b.onclick = function () { advance(+b.dataset.adv); }; });
    if ($('econReset')) $('econReset').onclick = function () { sector._econDirty = true; ensure(); refresh(); };
    if ($('econMd')) $('econMd').onclick = exportMd;
    el.querySelectorAll('[data-w]').forEach(function (a) { a.onclick = function () { var w = E.worlds[+a.dataset.w]; if (w && onSelectWorld) onSelectWorld(w.sys, w.name); }; });
  }
  function houseHTML(H) {
    var fleet = E.ships.filter(function (s) { return s.house === H.id; });
    var hq = Object.keys(H.hq).map(function (k) { return '<a class="go" data-w="' + k + '">' + esc(E.worlds[k].name) + '</a> ' + H.hq[k]; }).join(', ');
    return '<div class="house" style="border-color:' + H.color + '"><div class="top"><b>' + esc(H.name) + '</b><span class="v muted">' + esc(H.style) + '</span></div>' +
      '<div class="rows" style="margin:3px 0"><div><span class="l muted">Treasury</span><span class="v" style="color:var(--text)">' + cr(H.wealth) + '</span></div><div><span class="l muted">Profit</span><span class="v ' + (H.profit >= 0 ? 'good' : 'bad') + '">' + (H.profit >= 0 ? '+' : '') + cr(H.profit) + '</span></div><div><span class="l muted">Paid out</span><span class="v">' + cr(H.paidOut || 0) + '</span></div></div>' +
      '<div class="small"><span class="muted">Expertise</span> +' + H.expertise + ' · <span class="muted">HQ</span> ' + hq + '</div>' +
      '<div class="fleet"><span class="muted">Fleet</span> ' + fleet.map(function (s) { return '<i title="' + esc(s.hull + ', ' + s.cap + ' t, drive-' + s.drive + (s.log[0] ? '\nLast run: ' + s.log[0].text : '')) + '">' + esc(s.name) + '</i>' + (s.cargo ? ' <span class="muted">⇢ ' + esc(E.worlds[s.cargo.to].name) + '</span>' : ''); }).join(', ') + '</div></div>';
  }

  /* ---------- per-world market block ---------- */
  // one-line summary for a world card's <summary>
  function summaryHTML(si, name) {
    var w = worldOf(si, name); if (!w) return '';
    return '<span style="color:' + (CLS_COL[w.cls] || 'var(--hi)') + '">● ' + w.cls + '</span> <span class="muted">· F' + Math.round(w.fric + w.fricMod) + ' · ' + WM.fmtShort(w.gdp) + ' cr/yr · </span>' + bal(w) + (w.shocks.length ? ' <span style="color:var(--warn)" title="Market event">!</span>' : '');
  }
  function marketHTML(si, name) {
    var w = worldOf(si, name); if (!w) return '<p class="hint">This world has no market.</p>';
    var C = WM.Economy.CLASSES[w.cls], ref = E.worlds[E.ref], fricNow = Math.round(w.fric + w.fricMod);
    var h = '<p class="hint small prose" style="margin:4px 0 8px">' + esc(C.desc) + '</p>' +
      '<div class="tiles three">' +
      '<div class="tile" title="Added to buy rolls, subtracted from sell rolls"><small>Friction</small><b>' + fricNow + '</b><span>' + (Math.round(w.fricMod) ? 'base ' + w.fric + ', ' + (w.fricMod > 0 ? '+' : '') + Math.round(w.fricMod) + ' now' : 'base') + '</span></div>' +
      '<div class="tile"><small>Trouble</small><b>≤ ' + (w.trouble + Math.round(w.troubleMod)) + '</b><span>on 1d10</span></div>' +
      '<div class="tile"><small>Quota</small><b>' + WM.fmtShort(w.quota) + ' t</b><span>per cargo / mo</span></div>' +
      '<div class="tile" title="' + WM.fmtNum(w.pop) + '"><small>Population</small><b>' + WM.fmtShort(w.pop) + '</b><span>TL' + w.tl + '</span></div>' +
      '<div class="tile" title="' + cr(w.gdp) + ' a year"><small>GDP</small><b>' + WM.fmtShort(w.gdp) + '</b><span>cr / year</span></div>' +
      '<div class="tile"><small>Balance</small><b>' + bal(w) + '</b><span>since build</span></div></div>' +
      '<div class="kv"><div>Trade tags</div><div>' + w.tags.map(function (t) { return '<span class="tag" title="' + esc(WM.Economy.TAGS[t].note) + '">' + esc(t) + '</span>'; }).join(' ') + '</div>' +
      '<div>Market reach</div><div><span class="bar"><i style="width:' + Math.round(w.reach * 100) + '%"></i></span>' + Math.round(w.reach * 100) + '% <span class="muted">reach the starport (' + esc(w.reachSrc) + ')</span></div>' +
      '<div>Currency</div><div>' + esc(w.currency.name) + ' <span class="muted">backed by ' + esc(w.currency.backing) + '</span><br>1 = ' + w.currency.rate.toFixed(3) + ' ' + esc(ref.currency.name) + '</div>' +
      '<div>Trade</div><div><span class="good">↑ ' + cr(w.exports) + '</span> exports<br><span class="bad">↓ ' + cr(w.imports) + '</span> imports</div>' +
      '<div>Data</div><div>' + (w.profile.source === 'simulation' ? '<span class="good">●</span> planet simulation' : '<span class="muted">○ survey estimate — simulate the world for detail</span>') + '</div></div>';
    var mods = Object.keys(w.mods).filter(function (k) { return w.mods[k]; }).sort(function (a, b) { return w.mods[a] - w.mods[b]; });
    h += '<h3>Price modifiers</h3><div class="tags">' + (mods.map(function (k) { return '<span class="tag ' + (w.mods[k] < 0 ? 'good' : 'bad') + '">' + esc(k) + ' ' + (w.mods[k] > 0 ? '+' : '') + w.mods[k] + '</span>'; }).join('') || '<span class="hint small">None.</span>') + '</div><div class="hint small">Negative: plentiful and cheap. Positive: scarce and dear. Added to the roll when buying and when selling.</div>';
    if (w.shocks.length) h += '<h3>Market events</h3><div class="rows">' + w.shocks.map(function (s) { return '<div><span class="l" style="white-space:normal"><span style="color:var(--warn)">!</span> ' + esc(s.n) + (s.types ? ' <span class="muted small">' + s.types.join(', ') + '</span>' : '') + '</span><span class="v">' + s.months + ' mo left</span></div>'; }).join('') + '</div>';
    h += '<h3>Trade table<span class="phx">d10 · cr per ton</span></h3><table class="tt"><tr><th class="num">d10</th><th>Cargo</th><th class="num" title="Current price; hover a row for the base price">Now</th><th class="num" title="Against the base price">Δ</th><th>Trend</th></tr>' + w.table.map(function (id, i) {
      var g = G[id], m = w.price[id] / g.price;
      return '<tr title="' + esc(g.n + ' — base ' + g.price.toLocaleString('en-US') + ' cr/t, now ' + Math.round(w.price[id]).toLocaleString('en-US') + ' cr/t') + '"><td class="num muted">' + (i + 1) + '</td><td>' + esc(g.n) + (w.unique === id ? ' <span style="color:var(--warn)" title="Unique to this world">★</span>' : '') + '<br><span class="hint small">' + g.types.join(', ') + ' · ' + WM.fmtShort(Math.round(w.stock[id])) + ' t</span></td><td class="num" style="color:var(--hi)">' + Math.round(w.price[id]).toLocaleString('en-US') + '</td><td class="num">' + delta(m) + '</td><td style="width:54px">' + spark(w.hist[id]) + '</td></tr>';
    }).join('') + '</table>';
    var wants = G.map(function (g) { return { g: g, m: w.price[g.id] / g.price }; }).filter(function (o) { return o.m > 1.15 && w.demand[o.g.id] > 1; }).sort(function (a, b) { return b.m - a.m; }).slice(0, 8);
    h += '<h3>In demand here<span class="phx">sell here</span></h3>' + (wants.length ? '<div class="rows">' + wants.map(function (o) { return '<div><span class="l">' + esc(o.g.n) + '</span><span class="v bad">' + pct(o.m) + '</span></div>'; }).join('') + '</div>' : '<span class="hint small">Nothing commands a premium right now.</span>');
    var tt = WM.Economy.TROUBLE[w.cls] || WM.Economy.TROUBLE.Industrial;
    h += '<h3>Trouble table<span class="phx">d6</span></h3><div class="rows">' + tt.map(function (t, i) { return '<div><span class="l" style="white-space:normal"><span class="muted">' + (i + 1) + '.</span> ' + esc(t[1]) + '</span><span class="v">' + (t[0] === 'delay' ? t[2] + ' wk delay' : t[0] === 'loss' ? t[2] * 10 + '% lost' : '+' + t[2] + ' Friction') + '</span></div>'; }).join('') + '</div>';
    h += deskHTML(w);
    var ev = E.events.filter(function (e) { return e.world === w.id && e.kind !== 'trade'; }).slice(0, 8);
    if (ev.length) h += '<h3>Recent news</h3>' + ev.map(function (e) { return '<div class="le le-' + e.kind + '"><b>' + e.date + '</b><span>' + esc(e.text) + '</span></div>'; }).join('');
    return '<div class="market" data-w="' + w.id + '">' + h + '</div>';
  }
  function spark(hh) {
    if (!hh || hh.length < 2) return '';
    var mn = Math.min.apply(null, hh), mx = Math.max.apply(null, hh), r = mx - mn || 1, pts = hh.map(function (v, i) { return (i / (hh.length - 1) * 50).toFixed(1) + ',' + (14 - (v - mn) / r * 12).toFixed(1); }).join(' ');
    var last = hh[hh.length - 1], first = hh[0], col = last > first * 1.03 ? 'var(--bad)' : last < first * 0.97 ? 'var(--good)' : 'var(--dim)';
    return '<svg width="52" height="16" aria-hidden="true"><polyline points="' + pts + '" fill="none" stroke="' + col + '" stroke-width="1.3"/></svg>';
  }
  // sector-wide market overview (no system selected): busiest lanes, all world markets
  function overviewHTML() {
    if (!ensure()) return '';
    var keys = Object.keys(E.laneFlow).sort(function (a, b) { return E.laneFlow[b].value - E.laneFlow[a].value; }).slice(0, 8);
    var ws = E.worlds.slice().sort(function (a, b) { return (b.exports + b.imports) - (a.exports + a.imports); });
    var maxB = Math.max.apply(null, ws.map(function (w) { return Math.abs(w.exports - w.imports); }).concat([1]));
    var h = '';
    if (keys.length) {
      var maxL = E.laneFlow[keys[0]].value || 1;
      h += '<h3>Busiest spike lanes<span class="phx">value / month</span></h3><div class="rows">' + keys.map(function (k) { var l = E.lanes[k], f = E.laneFlow[k]; return '<div><span class="l">' + esc(sector.systems[l.a].name) + ' ⇄ ' + esc(sector.systems[l.b].name) + '<br><span class="muted small">' + WM.fmtNum(Math.round(f.tons)) + ' t</span></span><span class="share"><span class="bar wide"><i style="width:' + Math.max(2, Math.round(f.value / maxL * 100)) + '%"></i></span></span><span class="v num" style="min-width:76px">' + cr(f.value) + '</span></div>'; }).join('') + '</div>';
    }
    h += '<h3>World markets<span class="phx">click to open</span></h3><table class="tt"><tr><th>World</th><th>Class</th><th class="num" title="Friction now">F</th><th class="num">Balance</th><th></th></tr>' + ws.map(function (w) {
      var b = w.exports - w.imports, pw = Math.round(Math.abs(b) / maxB * 50);
      return '<tr><td><a class="go" data-go="' + w.sys + '">' + esc(w.name) + '</a>' + (w.shocks.length ? ' <span style="color:var(--warn)" title="Market event">!</span>' : '') + '</td><td style="color:' + CLS_COL[w.cls] + '">' + w.cls + '</td><td class="num">' + Math.round(w.fric + w.fricMod) + '</td><td class="num">' + bal(w) + '</td>' +
        '<td style="width:60px"><span class="bar" style="width:56px;margin:0"><i style="' + (b >= 0 ? 'left:50%' : 'left:' + (50 - pw) + '%') + ';width:' + pw + '%;background:' + (b >= 0 ? 'var(--good)' : 'var(--bad)') + '"></i></span></td></tr>';
    }).join('') + '</table><p class="hint small">Balance is exports minus imports since the market was built, in thousands of credits.</p>';
    return h;
  }

  /* ---------- trade desk (GM tool: rolls the Suns of Gold procedure) ---------- */
  function deskHTML(w) {
    var opts = G.map(function (g) { return '<option value="' + g.id + '"' + (g.id === w.table[0] ? ' selected' : '') + '>' + esc(g.n) + (w.table.indexOf(g.id) >= 0 ? ' (on table)' : '') + '</option>'; }).join('');
    return '<h3>Trade desk</h3><div class="card desk"><label>Cargo <select class="dGood">' + opts + '</select></label>' +
      '<div class="row"><label>Side <select class="dSide"><option value="buy">Buy</option><option value="sell">Sell</option></select></label><label>Tons <input class="dQty" type="number" value="20" min="1"></label></div>' +
      '<div class="row"><label title="Business + Culture skill + best of Int/Cha modifier">Expertise <input class="dExp" type="number" value="2"></label><label title="+1 per reroll on the trade table, +4 for a special order">Extra Friction <input class="dFric" type="number" value="0" min="0"></label></div>' +
      '<div class="row"><button class="primary dRoll">Roll the deal</button><button class="dTable">Roll trade table ×2</button></div><div class="dOut small"></div></div>';
  }
  // wire every market block inside root (several can be on screen at once, so everything is found by class)
  function bind(root) {
    if (!root || !E) return;
    root.querySelectorAll('.market[data-w]').forEach(function (mk) {
      var w = E.worlds[+mk.dataset.w]; if (!w) return;
      var q = function (c) { return mk.querySelector('.' + c); }, out = q('dOut');
      if (!q('dRoll')) return;
      q('dRoll').onclick = function () {
        var gid = +q('dGood').value, side = q('dSide').value, qty = Math.max(1, +q('dQty').value), exp = +q('dExp').value, xf = +q('dFric').value;
        var off = w.table.indexOf(gid) < 0 && side === 'buy';
        if (off && !xf) xf = 4;
        if (side === 'buy' && qty > w.quota) { out.innerHTML = '<span class="bad">Only ' + WM.fmtNum(w.quota) + ' t of any one cargo can be bought here per month.</span>'; return; }
        var r = WM.Economy.rollDeal(E, w, gid, side, exp, qty, xf, deskRng), tot = r.unit * qty, lines = [];
        lines.push('3d6 [' + r.dice.join(' + ') + '] = ' + r.base + (side === 'buy' ? ' − expertise ' + exp + ' + Friction ' + r.fric : ' + expertise ' + exp + ' − Friction ' + r.fric) + (r.mod ? ' ' + (r.mod > 0 ? '+' : '−') + ' world/market ' + Math.abs(r.mod) : '') + ' = <b>' + r.total + '</b>');
        lines.push('Price ' + pct(r.mult) + ' → <b>' + Math.round(r.unit).toLocaleString('en-US') + ' cr/t</b>' + (off ? ' <span class="hint">(special order, +4 Friction)</span>' : ''));
        lines.push('Trouble: d10 = ' + r.d10 + ' vs ' + r.threshold + ' → ' + (r.trouble ? '<span class="bad">' + esc(r.trouble.text) + ' — ' + (r.trouble.kind === 'delay' ? r.trouble.v + ' weeks delay' : r.trouble.kind === 'loss' ? r.trouble.v * 10 + '% of the cargo lost' : 'Friction +' + r.trouble.v + ' (roll again with it)') + '</span>' : 'none'));
        lines.push('<span class="hint">Price holds for one month. In local money: ' + Math.round(tot / w.currency.rate).toLocaleString('en-US') + ' ' + esc(w.currency.name) + '.</span>');
        out.innerHTML = '<div class="roll"><div class="big">' + (side === 'buy' ? 'Pay ' : 'Receive ') + Math.round(tot).toLocaleString('en-US') + ' cr <span class="hint small">' + Math.round(r.unit).toLocaleString('en-US') + ' cr/t × ' + qty.toLocaleString('en-US') + ' t</span></div>' + lines.map(function (l) { return '<div>' + l + '</div>'; }).join('') + '</div>';
      };
      q('dTable').onclick = function () {
        var a = deskRng.int(1, 10), b = deskRng.int(1, 10);
        out.innerHTML = '<div>Best deals this month: <b>' + a + '</b> ' + esc(G[w.table[a - 1]] ? G[w.table[a - 1]].n : '—') + ' and <b>' + b + '</b> ' + esc(G[w.table[b - 1]] ? G[w.table[b - 1]].n : '—') + '. <span class="hint">Each reroll adds +1 Friction.</span></div>';
        if (G[w.table[a - 1]]) q('dGood').value = w.table[a - 1];
      };
    });
  }

  /* ---------- news log (under the sector map) ---------- */
  function logView() {
    var el = $('secLog'); if (!el) return;
    if (!ensure()) { el.innerHTML = ''; return; }
    var ev = E.events.filter(function (e) { return logFilter === 'all' || e.kind === logFilter || (logFilter === 'news' && e.kind !== 'trade'); }).slice(0, 120);
    var min = el.classList.contains('min'), latest = E.events.filter(function (e) { return e.kind !== 'trade'; })[0];
    el.innerHTML = '<div class="logbar"><b>Sector news</b>' + (min && latest ? '<span class="hint small latest"><b>' + latest.date + '</b> ' + esc(latest.text) + '</span>' : ['news', 'all', 'trade', 'trouble', 'event', 'house'].map(function (k) { return '<button data-lf="' + k + '"' + (k === logFilter ? ' class="primary"' : '') + '>' + k + '</button>'; }).join('')) +
      '<span class="grow"></span><button class="ghost" id="logMin" title="' + (min ? 'Show' : 'Hide') + ' the news log">' + (min ? '▴' : '▾') + '</button></div>' +
      (min ? '' : (ev.map(function (e) { return '<div class="le le-' + e.kind + '"><b>' + e.date + '</b><span>' + esc(e.text) + '</span></div>'; }).join('') || '<p class="hint">Nothing yet. Advance time to see the market move.</p>'));
    el.querySelectorAll('[data-lf]').forEach(function (b) { b.onclick = function () { logFilter = b.dataset.lf; logView(); }; });
    $('logMin').onclick = function () { el.classList.toggle('min'); logView(); if (sv) setTimeout(function () { sv.resize(); }, 180); };
  }

  function advance(n) { if (!ensure()) return; WM.Economy.run(E, n); refresh(); }
  function refresh() { renderRail(); logView(); if (sv) sv.draw(); if (onChange) onChange(); }

  function exportMd() {
    var L = ['# ' + sector.name + ' — trade survey', '', 'Date ' + WM.Economy.date(E) + '. Generated by Without Number Worldmaker using the Suns of Gold trade procedure.', ''];
    E.worlds.forEach(function (w) {
      L.push('## ' + w.name, '', '- **Trade class:** ' + w.cls + '  ', '- **Trade tags:** ' + w.tags.join(', ') + '  ', '- **Friction:** ' + w.fric + ' · **Trouble:** 1d10 ≤ ' + w.trouble + ' · **Quota:** ' + WM.fmtNum(w.quota) + ' t/month  ', '- **Currency:** ' + w.currency.name + ' (backed by ' + w.currency.backing + '), ' + w.currency.rate.toFixed(3) + ' to the reference credit', '');
      L.push('| d10 | Cargo | Types | Base cr/t |', '|---|---|---|---|');
      w.table.forEach(function (id, i) { var g = G[id]; L.push('| ' + (i + 1) + ' | ' + g.n + ' | ' + g.types.join(', ') + ' | ' + g.price + ' |'); });
      L.push('');
    });
    L.push('## Merchant houses', '');
    E.houses.filter(function (H) { return !H.free; }).forEach(function (H) { L.push('- **' + H.name + '** (' + H.style + ') — home ' + E.worlds[H.home].name + ', treasury ' + cr(H.wealth) + ', fleet ' + E.ships.filter(function (s) { return s.house === H.id; }).map(function (s) { return s.name + ' (' + s.cap + ' t)'; }).join(', ')); });
    L.push('', '## Recent news', ''); E.events.filter(function (e) { return e.kind !== 'trade'; }).slice(0, 40).forEach(function (e) { L.push('- ' + e.date + ': ' + e.text); });
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([L.join('\n')], { type: 'text/markdown' })); a.download = sector.name.replace(/\s+/g, '_') + '_trade.md'; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  var onSelectWorld = null;
  // hook the economy into a sector view; opts.onChange runs after the market moves, opts.onSelectWorld(si, name)
  function attach(view, opts) {
    sv = view; opts = opts || {}; onChange = opts.onChange; onSelectWorld = opts.onSelectWorld;
    var prev = view.overlay;
    view.overlay = function (ctx, v) { if (prev) prev(ctx, v); overlay(ctx, v); };
  }
  function setMode(m) { mode = m; if (m !== 'none') ensure(); if (sv) sv.draw(); }
  // the sector changed: drop the old market so the next request rebuilds it
  function reset() { E = null; sector = null; }

  return {
    MODES: MODES, attach: attach, setMode: setMode, mode: function () { return mode; }, modeKey: modeKey, tipHTML: tipHTML,
    renderRail: renderRail, logView: logView, summaryHTML: summaryHTML, marketHTML: marketHTML, overviewHTML: overviewHTML, bind: bind,
    reset: reset, get: function () { ensure(); return E; }
  };
})();
