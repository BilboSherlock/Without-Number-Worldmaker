/* Sector hex map (SWN 8x10, odd columns shifted down) */
'use strict';
WM.SectorView = function (canvas) {
  this.cv = canvas; this.ctx = canvas.getContext('2d'); this.sel = null; this.showLanes = true;
  var self = this;
  canvas.addEventListener('click', function (e) {
    var r = canvas.getBoundingClientRect(), x = (e.clientX - r.left) * canvas.width / r.width, y = (e.clientY - r.top) * canvas.height / r.height;
    var h = self.hexAt(x, y); if (!h) return;
    self.sel = h; self.draw(); if (self.onSelect) self.onSelect(h);
  });
};
WM.SectorView.prototype.resize = function () {
  var r = this.cv.parentElement.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  this.cv.width = r.width * dpr; this.cv.height = r.height * dpr; this.cv.style.width = r.width + 'px'; this.cv.style.height = r.height + 'px';
  this.dpr = dpr; this.draw();
};
WM.SectorView.prototype.layout = function () {
  var cols = 8, rows = 10, w = this.cv.width, h = this.cv.height;
  var rW = w / (1.5 * cols + 0.5), rH = h / (Math.sqrt(3) * (rows + 0.5));
  this.r = Math.min(rW, rH) * 0.98;
  this.x0 = (w - this.r * (1.5 * cols + 0.5)) / 2 + this.r; this.y0 = (h - this.r * Math.sqrt(3) * (rows + 0.5)) / 2 + this.r * Math.sqrt(3) / 2;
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
  var ctx = this.ctx, S = this.sector; if (!S) return;
  this.layout();
  var sc = this.dpr || 1, self = this, TH = WM.theme(), MONO = '"IBM Plex Mono", Consolas, monospace';
  ctx.fillStyle = TH.bg; ctx.fillRect(0, 0, this.cv.width, this.cv.height);
  // starfield
  var rng = WM.RNG('stars' + S.seed); ctx.fillStyle = TH.faint;
  for (var i = 0; i < 400; i++) { ctx.fillRect(rng() * this.cv.width, rng() * this.cv.height, sc * (rng() < 0.1 ? 1.5 : 0.7), sc * (rng() < 0.1 ? 1.5 : 0.7)); }
  // hexes
  for (var c = 0; c < 8; c++) for (var r = 0; r < 10; r++) {
    var p = this.center(c, r);
    ctx.beginPath();
    for (var k = 0; k <= 6; k++) { var a = Math.PI / 3 * k; var x = p.x + this.r * Math.cos(a), y = p.y + this.r * Math.sin(a); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
    var isSel = this.sel && this.sel.col === c && this.sel.row === r;
    if (isSel) { ctx.globalAlpha = 0.14; ctx.fillStyle = TH.fg; ctx.fill(); ctx.globalAlpha = 1; }
    ctx.strokeStyle = isSel ? TH.fg : TH.faint; ctx.lineWidth = (isSel ? 2 : 1) * sc; if (isSel) { ctx.shadowColor = TH.fg; ctx.shadowBlur = 10 * sc; } ctx.stroke(); ctx.shadowBlur = 0;
    ctx.fillStyle = isSel ? TH.fg : TH.faint; ctx.font = (Math.max(8, this.r * 0.18)) + 'px ' + MONO; ctx.textAlign = 'center';
    ctx.fillText(('0' + c).slice(-2) + ('0' + r).slice(-2), p.x, p.y - this.r * 0.62);
  }
  // lanes
  if (this.showLanes) {
    ctx.strokeStyle = TH.link; ctx.globalAlpha = 0.45; ctx.lineWidth = 1.2 * sc; ctx.setLineDash([2 * sc, 4 * sc]);
    S.lanes.forEach(function (l) { var a = S.systems[l[0]], b = S.systems[l[1]], pa = self.center(a.col, a.row), pb = self.center(b.col, b.row); ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke(); });
    ctx.setLineDash([]); ctx.globalAlpha = 1;
  }
  // systems
  S.systems.forEach(function (s) {
    var p = self.center(s.col, s.row), rad = self.r * 0.16;
    var grd = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad * 2.5); grd.addColorStop(0, s.starCol); grd.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grd; ctx.beginPath(); ctx.arc(p.x, p.y, rad * 2.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = s.starCol; ctx.beginPath(); ctx.arc(p.x, p.y, rad * 0.7, 0, Math.PI * 2); ctx.fill();
    // world pips
    s.worlds.forEach(function (w, n) {
      var col = { breathable: '#4fc27a', thick: '#87c96a', thin: '#999', inert: '#c4a46a', corrosive: '#d0d040', invasive: '#c070d0', corrinv: '#e05050' }[w.atmosphere] || '#aaa';
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(p.x + self.r * 0.38 + n * self.r * 0.16, p.y - self.r * 0.18, self.r * 0.07, 0, Math.PI * 2); ctx.fill();
      if (w.generated) { ctx.strokeStyle = TH.ok; ctx.lineWidth = 1.5 * sc; ctx.stroke(); }
    });
    var cur = self.sel && self.sel.col === s.col && self.sel.row === s.row;
    ctx.fillStyle = cur ? TH.fg : TH.hi; ctx.font = '600 ' + Math.max(9, self.r * 0.2) + 'px ' + MONO; ctx.textAlign = 'center';
    ctx.fillText(s.name, p.x, p.y + self.r * 0.5);
    var w0 = s.worlds[0];
    ctx.fillStyle = TH.dim; ctx.font = Math.max(8, self.r * 0.13) + 'px ' + MONO;
    var popTxt = w0.ext && w0.ext.popLabel ? w0.ext.popLabel : WM.SWN.find(WM.SWN.POPULATION, w0.population).n.replace('Hundreds of millions', '100s of M');
    ctx.fillText(WM.SWN.find(WM.SWN.TECH, w0.tech).n + ' · ' + popTxt + (w0.ext && w0.ext.subSector ? ' · ' + w0.ext.subSector : ''), p.x, p.y + self.r * 0.72);
  });
  if (this.overlay) this.overlay(ctx, this);
};
