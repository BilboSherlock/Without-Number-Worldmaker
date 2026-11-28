/* Sector hex map (SWN 8x10, odd columns shifted down) */
'use strict';
WM.SectorView = function (canvas) {
  this.cv = canvas; this.ctx = canvas.getContext('2d'); this.sel = null; this.showLanes = true;
  var self = this;
  function at(e) { var r = canvas.getBoundingClientRect(); return self.sector ? self.hexAt((e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height) : null; }
  canvas.addEventListener('click', function (e) {
    var h = at(e); if (!h) return;
    self.sel = h; self.draw(); if (self.onSelect) self.onSelect(h);
  });
  canvas.addEventListener('mousemove', function (e) {
    var h = at(e), was = self.hover;
    self.hover = h;
    if (!was !== !h || (h && (h.col !== was.col || h.row !== was.row))) self.draw();
    canvas.style.cursor = h && h.system ? 'pointer' : 'default';
    if (self.onHover) self.onHover(h, e);
  });
  canvas.addEventListener('mouseleave', function () { self.hover = null; self.draw(); if (self.onHover) self.onHover(null); });
};
WM.ATM_COL = { breathable: '#4fc27a', thick: '#87c96a', thin: '#999', inert: '#c4a46a', corrosive: '#d0d040', invasive: '#c070d0', corrinv: '#e05050' };
// shorten text to fit a width, with an ellipsis
WM.fitText = function (ctx, t, w) {
  if (ctx.measureText(t).width <= w) return t;
  while (t.length > 1 && ctx.measureText(t + '…').width > w) t = t.slice(0, -1);
  return t + '…';
};
WM.SectorView.prototype.resize = function () {
  var r = this.cv.parentElement.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  this.cv.width = r.width * dpr; this.cv.height = r.height * dpr; this.cv.style.width = r.width + 'px'; this.cv.style.height = r.height + 'px';
  this.dpr = dpr; this.draw();
};
WM.SectorView.prototype.layout = function () {
  // keep clear of an on-map key, if the view has one
  var d = this.dpr || 1, pad = this.keyEl && this.keyEl.offsetHeight ? (this.keyEl.offsetHeight + 14) * d : 0, padT = this.topEl && this.topEl.offsetHeight ? (this.topEl.offsetHeight + 12) * d : 0;
  var cols = 8, rows = 10, w = this.cv.width, h = Math.max(1, this.cv.height - pad - padT);
  var rW = w / (1.5 * cols + 0.5), rH = h / (Math.sqrt(3) * (rows + 0.5));
  this.r = Math.max(1, Math.min(rW, rH) * 0.98);
  this.x0 = (w - this.r * (1.5 * cols + 0.5)) / 2 + this.r; this.y0 = padT + (h - this.r * Math.sqrt(3) * (rows + 0.5)) / 2 + this.r * Math.sqrt(3) / 2;
};
WM.SectorView.prototype.hexPath = function (ctx, c, r) { // adds one hex outline to the current path
  var p = this.center(c, r);
  for (var k = 0; k <= 6; k++) { var a = Math.PI / 3 * k, x = p.x + this.r * Math.cos(a), y = p.y + this.r * Math.sin(a); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
};
WM.SectorView.prototype.center = function (c, r) {
  return { x: this.x0 + c * this.r * 1.5, y: this.y0 + r * this.r * Math.sqrt(3) + (c % 2 ? this.r * Math.sqrt(3) / 2 : 0) };
};
WM.SectorView.prototype.hexAt = function (x, y) {
  var best = null, bd = 1e9;
  for (var c = 0; c < 8; c++) for (var r = 0; r < 10; r++) { var p = this.center(c, r), d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y); if (d < bd) { bd = d; best = { col: c, row: r }; } }
  if (!best || bd > this.r * this.r) return null;
  best.system = (this.sector.systems.filter(function (s) { return s.col === best.col && s.row === best.row; })[0]) || null;
  return best;
};
// colours come from the page's phosphor theme tokens so the map follows the theme toggle
WM.theme = function () {
  var cs = getComputedStyle(document.body), v = function (k, d) { return (cs.getPropertyValue(k) || '').trim() || d; };
  return { bg: v('--bg', '#0b0905'), fg: v('--fg', '#ffb33a'), hi: v('--hi', '#ffd890'), text: v('--text', '#f3d6a2'), dim: v('--dim', '#a77c3c'), faint: v('--faint', '#5e4521'), line: v('--line2', '#6b4f1c'), link: v('--link', '#8fd6ff'), ok: v('--ok', '#8cff8a') };
};
WM.SectorView.prototype.draw = function () {
  var ctx = this.ctx, S = this.sector; if (!S || this.cv.width < 40 || this.cv.height < 40) return; // hidden or collapsed: nothing to draw
  this.layout();
  var sc = this.dpr || 1, self = this, TH = WM.theme(), MONO = '"IBM Plex Mono", Consolas, monospace';
  // the starfield and the empty hex grid only change with size, theme or sector: keep them in an offscreen layer so
  // hovering (which redraws on every hex change) only repaints what moves
  var bgKey = [this.cv.width, this.cv.height, S.seed, TH.bg, TH.faint, this.r.toFixed(2), this.x0.toFixed(1), this.y0.toFixed(1)].join('|');
  if (this._bgKey !== bgKey) {
    var bgc = this._bg || (this._bg = document.createElement('canvas')); bgc.width = this.cv.width; bgc.height = this.cv.height;
    var bx = bgc.getContext('2d');
    bx.fillStyle = TH.bg; bx.fillRect(0, 0, bgc.width, bgc.height);
    var rng = WM.RNG('stars' + S.seed); bx.fillStyle = TH.faint;
    for (var i = 0; i < 400; i++) { bx.fillRect(rng() * bgc.width, rng() * bgc.height, sc * (rng() < 0.1 ? 1.5 : 0.7), sc * (rng() < 0.1 ? 1.5 : 0.7)); }
    bx.strokeStyle = TH.faint; bx.lineWidth = sc; bx.globalAlpha = 0.6; bx.beginPath();
    for (var c0 = 0; c0 < 8; c0++) for (var r0 = 0; r0 < 10; r0++) this.hexPath(bx, c0, r0);
    bx.stroke(); bx.globalAlpha = 1;
    bx.fillStyle = TH.faint; bx.font = (Math.max(9 * sc, this.r * 0.15)) + 'px ' + MONO; bx.textAlign = 'center';
    for (c0 = 0; c0 < 8; c0++) for (r0 = 0; r0 < 10; r0++) { var q0 = this.center(c0, r0); bx.fillText(('0' + c0).slice(-2) + ('0' + r0).slice(-2), q0.x, q0.y - this.r * 0.64); }
    this._bgKey = bgKey;
  }
  ctx.drawImage(this._bg, 0, 0);
  // selected and hovered hexes on top of the cached grid
  [[this.hover, false], [this.sel, true]].forEach(function (hs) {
    var hx = hs[0], isSel = hs[1]; if (!hx || (!isSel && self.sel && self.sel.col === hx.col && self.sel.row === hx.row)) return;
    var p = self.center(hx.col, hx.row);
    ctx.beginPath(); self.hexPath(ctx, hx.col, hx.row);
    ctx.globalAlpha = isSel ? 0.14 : 0.07; ctx.fillStyle = TH.fg; ctx.fill(); ctx.globalAlpha = 1;
    ctx.strokeStyle = isSel ? TH.fg : TH.dim; ctx.lineWidth = (isSel ? 2 : 1) * sc; if (isSel) { ctx.shadowColor = TH.fg; ctx.shadowBlur = 10 * sc; } ctx.stroke(); ctx.shadowBlur = 0;
    ctx.fillStyle = isSel ? TH.fg : TH.dim; ctx.font = (Math.max(9 * sc, self.r * 0.15)) + 'px ' + MONO; ctx.textAlign = 'center';
    ctx.fillText(('0' + hx.col).slice(-2) + ('0' + hx.row).slice(-2), p.x, p.y - self.r * 0.64);
  });
  // lanes: the selected system's lanes are drawn brighter
  if (this.showLanes && S.lanes) {
    var selSys = this.sel && this.sel.system ? S.systems.indexOf(this.sel.system) : -1;
    ctx.strokeStyle = TH.link; ctx.setLineDash([2 * sc, 4 * sc]);
    S.lanes.forEach(function (l) {
      var on = selSys >= 0 && (l[0] === selSys || l[1] === selSys);
      var a = S.systems[l[0]], b = S.systems[l[1]], pa = self.center(a.col, a.row), pb = self.center(b.col, b.row), lt = String(l[3] || 'spike').toLowerCase();
      ctx.strokeStyle = lt === 'trade' ? '#e6b94b' : lt === 'military' ? '#d94848' : lt === 'smuggler' ? '#8b929b' : TH.link; // route types from the vault: Spike | Trade | Military | Smuggler
      ctx.globalAlpha = on ? 0.95 : 0.35; ctx.lineWidth = (on ? 1.8 : 1.2) * sc;
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
    });
    ctx.setLineDash([]); ctx.globalAlpha = 1;
  }
  // black holes (vault notes of that type): no worlds, no lanes, a dark disc with a ring of light
  (S.hazards || []).forEach(function (hz) {
    var p = self.center(hz.col, hz.row), rr = self.r * 0.2;
    ctx.fillStyle = '#000'; ctx.strokeStyle = TH.dim; ctx.lineWidth = 1.5 * sc; ctx.beginPath(); ctx.arc(p.x, p.y, rr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.ellipse(p.x, p.y, rr * 1.7, rr * 0.5, -0.4, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
    ctx.font = '600 ' + Math.max(9 * sc, Math.min(13 * sc, self.r * 0.2)) + 'px ' + MONO; ctx.textAlign = 'center'; ctx.fillStyle = TH.dim; ctx.fillText(hz.name, p.x, p.y + self.r * 0.55);
  });
  // systems
  S.systems.forEach(function (s) {
    var p = self.center(s.col, s.row), rad = self.r * 0.16;
    var grd = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad * 2.5); grd.addColorStop(0, s.starCol); grd.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grd; ctx.beginPath(); ctx.arc(p.x, p.y, rad * 2.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = s.starCol; ctx.beginPath(); ctx.arc(p.x, p.y, rad * 0.7, 0, Math.PI * 2); ctx.fill();
    // world pips
    s.worlds.forEach(function (w, n) {
      var col = WM.ATM_COL[w.atmosphere] || '#aaa';
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(p.x + self.r * 0.38 + n * self.r * 0.16, p.y - self.r * 0.18, self.r * 0.07, 0, Math.PI * 2); ctx.fill();
      if (w.generated) { ctx.strokeStyle = TH.ok; ctx.lineWidth = 1.5 * sc; ctx.stroke(); }
    });
    var cur = self.sel && self.sel.col === s.col && self.sel.row === s.row, maxW = self.r * 2.2;
    // labels get a halo in the background colour so lanes and stars never cut through them
    ctx.textAlign = 'center'; ctx.lineJoin = 'round'; ctx.strokeStyle = TH.bg; ctx.lineWidth = 3 * sc;
    ctx.font = '600 ' + Math.max(9 * sc, Math.min(14 * sc, self.r * 0.22)) + 'px ' + MONO;
    var nm = WM.fitText(ctx, s.name, maxW);
    ctx.strokeText(nm, p.x, p.y + self.r * 0.5); ctx.fillStyle = cur ? TH.fg : TH.hi; ctx.fillText(nm, p.x, p.y + self.r * 0.5);
    var w0 = s.worlds[0];
    if (w0 && self.r / sc > 30) {
      ctx.font = Math.max(9 * sc, self.r * 0.135) + 'px ' + MONO;
      var popTxt = w0.ext && w0.ext.popLabel ? w0.ext.popLabel : WM.SWN.find(WM.SWN.POPULATION, w0.population).n.replace('Hundreds of millions', '100s of M').replace('Fewer than a million', '<1 M');
      var sub = WM.fitText(ctx, WM.SWN.find(WM.SWN.TECH, w0.tech).n + ' · ' + popTxt, maxW);
      ctx.strokeText(sub, p.x, p.y + self.r * 0.74); ctx.fillStyle = TH.dim; ctx.fillText(sub, p.x, p.y + self.r * 0.74);
    }
  });
  if (this.overlay) this.overlay(ctx, this);
};
