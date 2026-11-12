/* Sector Economy tab: market map, merchant houses, world trade profiles, Suns of Gold trade desk, event log */
'use strict';
WM.EconUI = (function () {
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  var CLS_COL = { Agricultural: '#6cc04a', Alien: '#c070e0', Cosmopolitan: '#4fb8ff', Decadent: '#e070a0', Industrial: '#e0a040', Primitive: '#a08060', Savage: '#e05040', Tyrannical: '#9090a0' };
  var E = null, sector = null, selW = -1, mode = 'class', sv = null, logFilter = 'all', deskRng = WM.RNG('desk' + Date.now());
  var G = WM.Economy.GOODS;
  function pct(m) { return m === 1 ? 'base' : (m > 1 ? '+' : '−') + Math.round(Math.abs(m - 1) * 100) + '%'; }
  function cr(n) { return WM.fmtNum(Math.round(n)) + ' cr'; }

  function ensure() {
    var A = WM.App; if (!A || !A.sector) return false;
    if (!E || sector !== A.sector || A.sector._econDirty) {
      sector = A.sector; A.sector._econDirty = false;
      E = WM.Economy.build(sector); E.sector = sector; selW = -1;
      WM.Economy.run(E, 6); // let the market settle before the GM sees it
      E.events = E.events.filter(function (e) { return e.kind !== 'trade'; }).slice(0, 30);
      E.worlds.forEach(function (w) { w.exports = 0; w.imports = 0; w.exportsBy = {}; w.importsBy = {}; });
    }
    return true;
  }
  function show() {
    if (!sv) {
      sv = new WM.SectorView($('econCanvas'));
      sv.overlay = overlay;
      sv.onSelect = function (h) { if (!h.system) return; var si = sector.systems.indexOf(h.system), ws = E.worlds.filter(function (w) { return w.sys === si; }); if (!ws.length) return; var cur = ws.indexOf(E.worlds[selW]); selW = ws[(cur + 1) % ws.length].id; refresh(); };
    }
    if (!ensure()) { $('econLeft').innerHTML = '<p class="hint">Generate or import a sector first.</p>'; return; }
    sv.sector = sector; sv.resize(); refresh();
  }
  function refresh() { left(); right(); logView(); sv.sel = selW >= 0 ? { col: sector.systems[E.worlds[selW].sys].col, row: sector.systems[E.worlds[selW].sys].row } : null; sv.draw(); }

  /* ---------- map overlay ---------- */
  function overlay(ctx, v) {
    var sc = v.dpr || 1, S = sector;
    // lane traffic
    var maxV = 1; Object.keys(E.laneFlow).forEach(function (k) { maxV = Math.max(maxV, E.laneFlow[k].value); });
    E.lanes.forEach(function (l, li) {
      var f = E.laneFlow[li]; if (!f || f.value < 1) return;
      var a = v.center(S.systems[l.a].col, S.systems[l.a].row), b = v.center(S.systems[l.b].col, S.systems[l.b].row), t = Math.sqrt(f.value / maxV);
      ctx.strokeStyle = 'rgba(255,184,77,' + (0.25 + 0.6 * t) + ')'; ctx.lineWidth = (1 + 9 * t) * sc;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    });
    // world rings
    S.systems.forEach(function (s, si) {
      var p = v.center(s.col, s.row), ws = E.worlds.filter(function (w) { return w.sys === si; });
      ws.forEach(function (w, n) {
        var col = '#888', val = '';
        if (mode === 'class') col = CLS_COL[w.cls] || '#888';
        else if (mode === 'fric') { var f = (w.fric + w.fricMod - 1) / 6; col = 'hsl(' + Math.round(120 - 120 * WM.clamp(f, 0, 1)) + ',70%,50%)'; val = 'F' + Math.round(w.fric + w.fricMod); }
        else if (mode === 'balance') { var b = w.exports - w.imports, m = Math.max(1, w.exports + w.imports); col = b >= 0 ? 'rgba(80,200,120,' + (0.3 + 0.7 * Math.min(1, b / m * 2)) + ')' : 'rgba(230,80,70,' + (0.3 + 0.7 * Math.min(1, -b / m * 2)) + ')'; }
        else if (mode === 'rate') { var r = Math.log(w.currency.rate) / Math.log(4); col = 'hsl(' + Math.round(200 + 60 * WM.clamp(r, -1, 1)) + ',60%,' + Math.round(50 + 15 * WM.clamp(r, -1, 1)) + '%)'; val = w.currency.rate.toFixed(2); }
        var rr = v.r * (0.27 + n * 0.08);
        ctx.strokeStyle = col; ctx.lineWidth = (w.id === selW ? 4 : 2.5) * sc; ctx.beginPath(); ctx.arc(p.x, p.y, rr, 0, Math.PI * 2); ctx.stroke();
        if (val && n === 0) { ctx.fillStyle = col; ctx.font = Math.max(8, v.r * 0.15) + 'px monospace'; ctx.textAlign = 'center'; ctx.fillText(val, p.x, p.y - v.r * 0.3); }
        if (w.shocks.length && n === 0) { ctx.fillStyle = '#ffb84d'; ctx.font = 'bold ' + Math.max(9, v.r * 0.2) + 'px sans-serif'; ctx.fillText('!', p.x - v.r * 0.42, p.y - v.r * 0.12); }
      });
    });
    // ships in transit
    E.ships.forEach(function (sh) {
      var H = E.houses[sh.house], c = sh.cargo, p;
      if (c && sh.eta > 0) {
        var A = S.systems[E.worlds[c.from].sys], B = S.systems[E.worlds[c.to].sys], pa = v.center(A.col, A.row), pb = v.center(B.col, B.row);
        var tot = c.days || 30, t = WM.clamp(1 - sh.eta / Math.max(30, tot), 0.15, 0.85);
        p = { x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t };
      } else { var Sy = S.systems[E.worlds[sh.at].sys], q = v.center(Sy.col, Sy.row), ang = sh.id * 2.39; p = { x: q.x + Math.cos(ang) * v.r * 0.5, y: q.y + Math.sin(ang) * v.r * 0.5 }; }
      ctx.fillStyle = H.color; ctx.beginPath(); ctx.arc(p.x, p.y, (H.free ? 2 : 3) * sc * Math.sqrt(sh.cap / 200), 0, Math.PI * 2); ctx.fill();
    });
  }

  /* ---------- left panel ---------- */
  function left() {
    var totV = 0; Object.keys(E.laneFlow).forEach(function (k) { totV += E.laneFlow[k].value; });
    var gdp = E.worlds.reduce(function (a, w) { return a + w.gdp; }, 0), ref = E.worlds[E.ref];
    var h = '<h3>Sector economy</h3><div class="kv"><div>Date</div><div>' + WM.Economy.date(E) + ' (month ' + E.month + ')</div>' +
      '<div>Sector GDP</div><div>' + cr(gdp) + '/yr</div><div>Lane trade</div><div>' + cr(totV * 4) + '/month (smoothed)</div>' +
      '<div>Reference currency</div><div>' + esc(ref.currency.name) + ' of ' + esc(ref.name) + '</div><div>Ships</div><div>' + E.ships.length + ' (' + E.ships.filter(function (s) { return s.cargo; }).length + ' laden)</div></div>' +
      '<div class="row"><button class="primary" data-adv="1">+1 month</button><button data-adv="6">+6 mo</button><button data-adv="12">+1 yr</button></div>' +
      '<div class="row"><button id="econReset" title="Rebuild the market from the current sector">Rebuild market</button><button id="econMd">Export Markdown</button></div>' +
      '<label>Map shows <select id="econMode"><option value="class">Trade class</option><option value="fric">Friction</option><option value="balance">Trade balance</option><option value="rate">Exchange rate</option></select></label>' +
      '<div class="small hint">Orange lanes: trade value. Dots: ships, coloured by house. <b style="color:#ffb84d">!</b> marks an active market event.</div>';
    if (mode === 'class') h += '<div class="small" style="margin-top:6px">' + Object.keys(CLS_COL).map(function (k) { return '<span style="color:' + CLS_COL[k] + '">●</span> ' + k; }).join(' &nbsp;') + '</div>';
    h += '<h3>Merchant houses</h3>' + E.houses.filter(function (H) { return !H.free; }).sort(function (a, b) { return b.wealth - a.wealth; }).map(houseHTML).join('');
    var ft = E.houses.filter(function (H) { return H.free; }).sort(function (a, b) { return b.profit - a.profit; });
    h += '<details><summary>Free traders (' + ft.length + ')</summary>' + ft.map(function (H) { var s = E.ships.filter(function (x) { return x.house === H.id; })[0]; return '<div class="small">' + esc(H.name) + ' · <i>' + esc(s ? s.name : '') + '</i> · ' + (H.profit >= 0 ? '+' : '') + cr(H.profit) + ' · at ' + esc(E.worlds[s ? s.at : H.home].name) + '</div>'; }).join('') + '</details>';
    $('econLeft').innerHTML = h;
    $('econMode').value = mode; $('econMode').onchange = function () { mode = this.value; refresh(); };
    $('econLeft').querySelectorAll('[data-adv]').forEach(function (b) { b.onclick = function () { WM.Economy.run(E, +b.dataset.adv); refresh(); }; });
    $('econReset').onclick = function () { sector._econDirty = true; ensure(); refresh(); };
    $('econMd').onclick = exportMd;
    $('econLeft').querySelectorAll('[data-w]').forEach(function (a) { a.onclick = function () { selW = +a.dataset.w; refresh(); }; });
  }
  function houseHTML(H) {
    var fleet = E.ships.filter(function (s) { return s.house === H.id; });
    var hq = Object.keys(H.hq).map(function (k) { return '<a data-w="' + k + '">' + esc(E.worlds[k].name) + '</a> ' + H.hq[k]; }).join(', ');
    return '<div class="faction" style="border-color:' + H.color + '"><b>' + esc(H.name) + '</b> <span class="hint">· ' + H.style + '</span><br>' +
      '<span class="hint">Treasury ' + cr(H.wealth) + ' · profit ' + cr(H.profit) + ' · paid out ' + cr(H.paidOut || 0) + '<br>Expertise +' + H.expertise + ' · HQ: ' + hq + '<br>Fleet: ' +
      fleet.map(function (s) { return '<i title="' + esc(s.hull + ', ' + s.cap + ' t, drive-' + s.drive + (s.log[0] ? '\nLast run: ' + s.log[0].text : '')) + '">' + esc(s.name) + '</i>' + (s.cargo ? ' ⇢ ' + esc(E.worlds[s.cargo.to].name) : ''); }).join(', ') + '</span></div>';
  }

  /* ---------- right panel: world trade profile & desk ---------- */
  function right() {
    if (selW < 0) { $('econRight').innerHTML = '<p class="hint">Click a system to open its world\'s trade profile. Click again to cycle through the worlds in the system.</p>' + topRoutes(); bindW($('econRight')); return; }
    var w = E.worlds[selW], C = WM.Economy.CLASSES[w.cls], ref = E.worlds[E.ref];
    var h = '<h3>' + esc(w.name) + '</h3><div class="sub" style="color:' + (CLS_COL[w.cls] || '#fff') + '">' + w.cls + ' world</div><p class="hint small">' + esc(C.desc) + '</p>' +
      '<div class="kv"><div>Trade tags</div><div>' + w.tags.map(function (t) { return '<span title="' + esc(WM.Economy.TAGS[t].note) + '">' + esc(t) + '</span>'; }).join(', ') + '</div>' +
      '<div>Friction</div><div>' + w.fric + (Math.round(w.fricMod) ? ' (' + (w.fricMod > 0 ? '+' : '') + Math.round(w.fricMod) + ' now)' : '') + '</div>' +
      '<div>Trouble</div><div>1d10 ≤ ' + (w.trouble + Math.round(w.troubleMod)) + '</div>' +
      '<div>Monthly quota</div><div>' + WM.fmtNum(w.quota) + ' t of each cargo</div>' +
      '<div>Market reach</div><div>' + Math.round(w.reach * 100) + '% of people can reach the starport (' + w.reachSrc + ')</div>' +
      '<div>Population</div><div>' + WM.fmtNum(w.pop) + ' · TL' + w.tl + '</div><div>GDP</div><div>' + cr(w.gdp) + '/yr</div>' +
      '<div>Currency</div><div>' + esc(w.currency.name) + ' (backed by ' + esc(w.currency.backing) + ')<br>1 = ' + w.currency.rate.toFixed(3) + ' ' + esc(ref.currency.name) + '</div>' +
      '<div>Trade since build</div><div>exports ' + cr(w.exports) + '<br>imports ' + cr(w.imports) + '</div>' +
      '<div>Data source</div><div>' + (w.profile.source === 'simulation' ? 'planet simulation' : 'survey estimate (simulate the world for detail)') + '</div></div>';
    var mods = Object.keys(w.mods).filter(function (k) { return w.mods[k]; }).sort(function (a, b) { return w.mods[a] - w.mods[b]; });
    h += '<h3>Price modifiers</h3><div class="small">' + mods.map(function (k) { return '<span style="color:' + (w.mods[k] < 0 ? '#4fc27a' : '#e0784a') + '">' + k + ' ' + (w.mods[k] > 0 ? '+' : '') + w.mods[k] + '</span>'; }).join(' · ') + '</div><div class="hint small">Negative means plentiful and cheap; positive means scarce and dear. The roll adds this modifier when buying and when selling.</div>';
    if (w.shocks.length) h += '<h3>Market events</h3>' + w.shocks.map(function (s) { return '<div class="small">• ' + esc(s.n) + ' — ' + s.months + ' mo left' + (s.types ? ' (' + s.types.join(', ') + ')' : '') + '</div>'; }).join('');
    h += '<h3>Trade table (d10)</h3><table class="tt"><tr><th>d10</th><th>Cargo</th><th>Base</th><th>Market</th><th></th></tr>' + w.table.map(function (id, i) {
      var g = G[id], m = w.price[id] / g.price;
      return '<tr><td>' + (i + 1) + '</td><td title="' + esc(g.types.join(', ')) + '">' + esc(g.n) + (w.unique === id ? ' ★' : '') + '<br><span class="hint small">' + g.types.join(', ') + ' · stock ' + WM.fmtNum(Math.round(w.stock[id])) + ' t</span></td><td>' + WM.fmtNum(g.price) + '</td><td style="color:' + (m < 0.95 ? '#4fc27a' : m > 1.05 ? '#e0784a' : 'inherit') + '">' + WM.fmtNum(w.price[id]) + '</td><td>' + spark(w.hist[id]) + '</td></tr>';
    }).join('') + '</table>';
    // best markets to sell to from here
    var wants = G.map(function (g) { return { g: g, m: w.price[g.id] / g.price }; }).filter(function (o) { return o.m > 1.15 && w.demand[o.g.id] > 1; }).sort(function (a, b) { return b.m - a.m; }).slice(0, 8);
    h += '<h3>In demand here</h3><div class="small">' + (wants.map(function (o) { return esc(o.g.n) + ' <span style="color:#e0784a">' + pct(o.m) + '</span>'; }).join(' · ') || '<span class="hint">Nothing commands a premium right now.</span>') + '</div>';
    var tt = WM.Economy.TROUBLE[w.cls] || WM.Economy.TROUBLE.Industrial;
    h += '<h3>Trouble table (d6)</h3>' + tt.map(function (t, i) { return '<div class="small">' + (i + 1) + '. ' + esc(t[1]) + ' — <i>' + (t[0] === 'delay' ? t[2] + ' weeks delay' : t[0] === 'loss' ? t[2] + '×10% of cargo lost' : '+' + t[2] + ' Friction') + '</i></div>'; }).join('');
    h += deskHTML(w);
    var ev = E.events.filter(function (e) { return e.world === w.id && e.kind !== 'trade'; }).slice(0, 8);
    if (ev.length) h += '<h3>Recent news</h3>' + ev.map(function (e) { return '<div class="small"><b>' + e.date + '</b> ' + esc(e.text) + '</div>'; }).join('');
    $('econRight').innerHTML = h; bindDesk(w); bindW($('econRight'));
  }
  function bindW(el) { el.querySelectorAll('[data-w]').forEach(function (a) { a.onclick = function () { selW = +a.dataset.w; refresh(); }; }); }
  function spark(hh) {
    if (!hh || hh.length < 2) return '';
    var mn = Math.min.apply(null, hh), mx = Math.max.apply(null, hh), r = mx - mn || 1, pts = hh.map(function (v, i) { return (i / (hh.length - 1) * 50).toFixed(1) + ',' + (14 - (v - mn) / r * 12).toFixed(1); }).join(' ');
    return '<svg width="52" height="16"><polyline points="' + pts + '" fill="none" stroke="#5b9dff" stroke-width="1.2"/></svg>';
  }
  function topRoutes() {
    var keys = Object.keys(E.laneFlow).sort(function (a, b) { return E.laneFlow[b].value - E.laneFlow[a].value; }).slice(0, 8);
    if (!keys.length) return '';
    return '<h3>Busiest spike lanes</h3>' + keys.map(function (k) { var l = E.lanes[k]; return '<div class="small">' + esc(sector.systems[l.a].name) + ' ⇄ ' + esc(sector.systems[l.b].name) + ' — ' + WM.fmtNum(Math.round(E.laneFlow[k].tons)) + ' t, ' + cr(E.laneFlow[k].value) + '</div>'; }).join('') +
      '<h3>World markets</h3><table class="tt"><tr><th>World</th><th>Class</th><th>F</th><th>Balance</th></tr>' + E.worlds.slice().sort(function (a, b) { return (b.exports + b.imports) - (a.exports + a.imports); }).map(function (w) { var b = w.exports - w.imports; return '<tr><td><a data-w="' + w.id + '">' + esc(w.name) + '</a></td><td style="color:' + CLS_COL[w.cls] + '">' + w.cls + '</td><td>' + Math.round(w.fric + w.fricMod) + '</td><td style="color:' + (b >= 0 ? '#4fc27a' : '#e0784a') + '">' + (b >= 0 ? '+' : '−') + WM.fmtNum(Math.abs(Math.round(b / 1e3))) + 'k</td></tr>'; }).join('') + '</table>';
  }

  /* ---------- trade desk (GM tool: rolls the Suns of Gold procedure) ---------- */
  function deskHTML(w) {
    var opts = G.map(function (g) { return '<option value="' + g.id + '"' + (g.id === w.table[0] ? ' selected' : '') + '>' + esc(g.n) + (w.table.indexOf(g.id) >= 0 ? ' (on table)' : '') + '</option>'; }).join('');
    return '<h3>Trade desk</h3><div class="card"><label>Cargo <select id="dGood">' + opts + '</select></label>' +
      '<div class="row"><label>Side <select id="dSide"><option value="buy">Buy</option><option value="sell">Sell</option></select></label><label>Tons <input id="dQty" type="number" value="20" min="1"></label></div>' +
      '<div class="row"><label title="Business + Culture skill + best of Int/Cha modifier">Expertise <input id="dExp" type="number" value="2"></label><label title="+1 per reroll on the trade table, +4 for a special order">Extra Friction <input id="dFric" type="number" value="0" min="0"></label></div>' +
      '<div class="row"><button class="primary" id="dRoll">Roll the deal</button><button id="dTable">Roll trade table ×2</button></div><div id="dOut" class="small"></div></div>';
  }
  function bindDesk(w) {
    $('dRoll').onclick = function () {
      var gid = +$('dGood').value, side = $('dSide').value, qty = Math.max(1, +$('dQty').value), exp = +$('dExp').value, xf = +$('dFric').value;
      var off = w.table.indexOf(gid) < 0 && side === 'buy';
      if (off && !xf) xf = 4;
      if (side === 'buy' && qty > w.quota) { $('dOut').innerHTML = '<span style="color:#e0784a">Only ' + WM.fmtNum(w.quota) + ' t of any one cargo can be bought here per month.</span>'; return; }
      var r = WM.Economy.rollDeal(E, w, gid, side, exp, qty, xf, deskRng), g = G[gid];
      var tot = r.unit * qty, lines = [];
      lines.push('3d6 [' + r.dice.join(' + ') + '] = ' + r.base + (side === 'buy' ? ' − expertise ' + exp + ' + Friction ' + r.fric : ' + expertise ' + exp + ' − Friction ' + r.fric) + (r.mod ? ' ' + (r.mod > 0 ? '+' : '−') + ' world/market ' + Math.abs(r.mod) : '') + ' = <b>' + r.total + '</b>');
      lines.push('Price ' + pct(r.mult) + ' → <b>' + WM.fmtNum(r.unit) + ' cr/t</b>, ' + WM.fmtNum(qty) + ' t = <b>' + cr(tot) + '</b>' + (off ? ' <span class="hint">(special order, +4 Friction)</span>' : ''));
      lines.push('Trouble: d10 = ' + r.d10 + ' vs ' + r.threshold + ' → ' + (r.trouble ? '<span style="color:#e0784a">' + esc(r.trouble.text) + ' — ' + (r.trouble.kind === 'delay' ? r.trouble.v + ' weeks delay' : r.trouble.kind === 'loss' ? r.trouble.v * 10 + '% of the cargo lost' : 'Friction +' + r.trouble.v + ' (roll again with it)') + '</span>' : 'none'));
      lines.push('<span class="hint">Price holds for one month. In local money: ' + WM.fmtNum(Math.round(tot / w.currency.rate)) + ' ' + esc(w.currency.name) + '.</span>');
      $('dOut').innerHTML = lines.map(function (l) { return '<div>' + l + '</div>'; }).join('');
    };
    $('dTable').onclick = function () {
      var a = deskRng.int(1, 10), b = deskRng.int(1, 10);
      $('dOut').innerHTML = '<div>Best deals this month: <b>' + a + '</b> ' + esc(G[w.table[a - 1]] ? G[w.table[a - 1]].n : '—') + ' and <b>' + b + '</b> ' + esc(G[w.table[b - 1]] ? G[w.table[b - 1]].n : '—') + '. <span class="hint">Each reroll adds +1 Friction.</span></div>';
      if (G[w.table[a - 1]]) $('dGood').value = w.table[a - 1];
    };
  }

  /* ---------- event log ---------- */
  function logView() {
    var ev = E.events.filter(function (e) { return logFilter === 'all' || e.kind === logFilter || (logFilter === 'news' && e.kind !== 'trade'); }).slice(0, 120);
    $('econLog').innerHTML = '<div class="logbar"><b>Sector news</b> ' + ['news', 'all', 'trade', 'trouble', 'event', 'house'].map(function (k) { return '<button data-lf="' + k + '"' + (k === logFilter ? ' class="primary"' : '') + '>' + k + '</button>'; }).join('') + '</div>' +
      ev.map(function (e) { return '<div class="le le-' + e.kind + '"><b>' + e.date + '</b> ' + esc(e.text) + '</div>'; }).join('');
    $('econLog').querySelectorAll('[data-lf]').forEach(function (b) { b.onclick = function () { logFilter = b.dataset.lf; logView(); }; });
  }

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
  }

  window.addEventListener('resize', function () { if (sv && $('tab-economy').classList.contains('active')) sv.resize(); });
  // select a world from outside (the navigator); si = system index, name = world name
  function select(si, name) {
    if (!ensure()) return; var ws = E.worlds.filter(function (w) { return w.sys === si; }), t = ws.filter(function (w) { return w.name === name; })[0] || ws[0];
    if (t) { selW = t.id; if (sv) refresh(); }
  }
  return { show: show, select: select, get: function () { ensure(); return E; } };
})();
