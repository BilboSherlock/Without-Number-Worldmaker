/** The sector hex map: systems, spike lanes, hazards, ships, and the market layers of the economy. */
import { COLS, ROWS, hexCentre, hexAt, hexCorners, sectorExtent } from '../sector/hex.js';
import { clamp, TAU } from '../kernel/math.js';
import { byKey, ATMOSPHERE } from '../data/swn.js';
import { TRADE_CLASSES } from '../data/trade.js';

export const ATMO_COLOR = { breathable: '#5fd18a', thick: '#3cb8b0', thin: '#9aa3ad', inert: '#6f9ad8', corrosive: '#e6c34d', invasive: '#b36be0', corrinv: '#ef6b6b' };
export const CLASS_COLOR = { Agricultural: '#7ccf6a', Alien: '#c06bf0', Cosmopolitan: '#4fb8f0', Decadent: '#f06bb4', Industrial: '#f0a24f', Primitive: '#b8a070', Savage: '#e8604a', Tyrannical: '#a0a8c0' };
export const LANE_COLOR = { Spike: '#6e8caa', Trade: '#e6b450', Military: '#ef6b6b', Smuggler: '#b36be0' };
export const SECTOR_MODES = [['systems', 'Systems'], ['class', 'Trade class'], ['friction', 'Friction'], ['balance', 'Balance'], ['exchange', 'Exchange']];

const css = (el, name, fallback) => getComputedStyle(el).getPropertyValue(name).trim() || fallback;

export class SectorMap {
  constructor(canvas, hooks = {}) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d'); this.hooks = hooks;
    this.sector = null; this.economy = null; this.mode = 'systems'; this.selected = null; this.hover = null; this.simulated = new Set();
    this.pending = false;
    canvas.addEventListener('pointermove', (e) => { const h = this.pick(e); const key = h ? `${h.col},${h.row}` : null; if (key !== this.hoverKey) { this.hoverKey = key; this.hover = h; this.invalidate(); } this.hooks.onHover?.(h, e); });
    canvas.addEventListener('pointerleave', () => { this.hover = null; this.hoverKey = null; this.invalidate(); this.hooks.onHover?.(null); });
    canvas.addEventListener('click', (e) => this.hooks.onClick?.(this.pick(e)));
  }

  set(sector, economy) { this.sector = sector; this.economy = economy; this.invalidate(); }
  setMode(mode) { this.mode = mode; this.invalidate(); }
  invalidate() { if (!this.pending) { this.pending = true; requestAnimationFrame(() => { this.pending = false; this.draw(); }); } }

  resize() {
    const r = this.canvas.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(10, Math.round(r.width * dpr)); this.canvas.height = Math.max(10, Math.round(r.height * dpr)); this.dpr = dpr;
    this.invalidate();
  }

  layout() {
    const { width: w, height: h } = this.canvas;
    const size = Math.min((w * 0.96) / (2 + (COLS - 1) * 1.5), (h * 0.96) / (Math.sqrt(3) * (ROWS + 0.5)));
    const ext = sectorExtent(size);
    return { size, ox: (w - ext.width) / 2, oy: (h - ext.height) / 2 + 4 };
  }

  centre(col, row) { const L = this.layout(), c = hexCentre(col, row, L.size); return { x: c.x + L.ox, y: c.y + L.oy, size: L.size }; }

  pick(e) {
    const rect = this.canvas.getBoundingClientRect(), k = this.canvas.width / rect.width, L = this.layout();
    const h = hexAt((e.clientX - rect.left) * k - L.ox, (e.clientY - rect.top) * k - L.oy, L.size);
    return h;
  }

  valueOf(world, mode) {
    const E = this.economy?.byId.get(world.id);
    if (!E) return null;
    if (mode === 'friction') return E.fricNow ?? E.fric;
    if (mode === 'balance') return E.hist.length ? E.hist.at(-1).exports - E.hist.at(-1).imports : 0;
    if (mode === 'exchange') return E.currency.rate;
    return null;
  }

  draw() {
    const { ctx, canvas, sector } = this;
    if (!canvas.width) return;
    const dpr = this.dpr ?? 1, L = this.layout(), size = L.size;
    ctx.fillStyle = css(canvas, '--map-bg', '#090d12'); ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!sector) return;
    const line = css(canvas, '--line', '#263241'), dim = css(canvas, '--text-dim', '#8b9bb0'), text = css(canvas, '--text', '#dbe4ee'), accent = css(canvas, '--accent', '#4fc1b0'), faint = css(canvas, '--text-faint', '#5d6d82');
    // hexes
    ctx.lineWidth = dpr; ctx.font = `${Math.round(size * 0.2)}px ${css(canvas, '--font-mono', 'monospace')}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let col = 0; col < COLS; col++) for (let row = 0; row < ROWS; row++) {
      const c = this.centre(col, row), pts = hexCorners(c.x, c.y, size);
      ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath();
      const sel = this.selected === `${String(col).padStart(2, '0')}${String(row).padStart(2, '0')}`, hov = this.hover && this.hover.col === col && this.hover.row === row;
      ctx.fillStyle = sel ? 'rgba(79,193,176,.14)' : hov ? 'rgba(255,255,255,.05)' : 'rgba(255,255,255,.012)'; ctx.fill();
      ctx.strokeStyle = sel ? accent : line; ctx.lineWidth = sel ? dpr * 2 : dpr; ctx.stroke();
      ctx.fillStyle = faint; ctx.fillText(`${String(col).padStart(2, '0')}${String(row).padStart(2, '0')}`, c.x, c.y - size * 0.72);
    }
    // lanes
    const byHex = new Map(sector.systems.map((s) => [s.hex, s]));
    const flowMax = Math.max(1, ...(this.economy?.laneFlow?.values() ?? [1]));
    const market = this.mode !== 'systems' && this.economy;
    for (const l of sector.lanes) {
      const a = byHex.get(l.a), b = byHex.get(l.b);
      if (!a || !b) continue;
      const pa = this.centre(a.col, a.row), pb = this.centre(b.col, b.row);
      const key = l.a < l.b ? `${l.a}-${l.b}` : `${l.b}-${l.a}`;
      const flow = (this.economy?.laneFlow?.get(key) ?? 0) / flowMax;
      ctx.strokeStyle = LANE_COLOR[l.type] ?? LANE_COLOR.Spike;
      ctx.globalAlpha = market ? 0.25 + 0.75 * Math.sqrt(flow) : 0.7;
      ctx.lineWidth = dpr * (market ? 1 + 5 * Math.sqrt(flow) : 1.4);
      if (l.type !== 'Spike' && !market) ctx.setLineDash([6 * dpr, 4 * dpr]);
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
    // black holes and other hazards
    for (const hz of sector.hazards ?? []) {
      const c = this.centre(hz.col, hz.row);
      const g = ctx.createRadialGradient(c.x, c.y, size * 0.05, c.x, c.y, size * 0.45);
      g.addColorStop(0, '#000'); g.addColorStop(0.55, '#000'); g.addColorStop(0.62, 'rgba(255,170,60,.9)'); g.addColorStop(1, 'rgba(255,170,60,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c.x, c.y, size * 0.45, 0, TAU); ctx.fill();
      ctx.fillStyle = dim; ctx.fillText(hz.name, c.x, c.y + size * 0.58);
    }
    // ships in transit
    if (this.economy && market) {
      for (const s of this.economy.ships) {
        if (!s.to || !s.from) continue;
        const a = byHex.get(s.from), b = byHex.get(s.to);
        if (!a || !b) continue;
        const t = clamp(1 - s.eta / Math.max(1, s.legsDays ?? 1), 0, 1), pa = this.centre(a.col, a.row), pb = this.centre(b.col, b.row);
        const house = this.economy.houses[s.house];
        ctx.fillStyle = house.free ? '#cfd8e3' : `hsl(${(s.house * 67) % 360} 70% 62%)`;
        ctx.beginPath(); ctx.arc(pa.x + (pb.x - pa.x) * t, pa.y + (pb.y - pa.y) * t, 2.6 * dpr, 0, TAU); ctx.fill();
      }
    }
    // systems
    for (const sys of sector.systems) {
      const c = this.centre(sys.col, sys.row), world = sys.worlds[0];
      const pop = Math.max(...sys.worlds.map((w) => w.record?.pop ?? 1e5), 1);
      const r = size * (0.14 + 0.05 * Math.log10(Math.max(10, pop)) / 3);
      // the ring says what the market layer is showing
      let ring = ATMO_COLOR[world.atmosphere] ?? '#999';
      if (this.mode === 'class' && this.economy) ring = CLASS_COLOR[this.economy.byId.get(world.id)?.cls] ?? ring;
      else if (this.mode === 'friction') ring = ramp3(clamp(((this.valueOf(world, 'friction') ?? 3) - 1) / 7, 0, 1));
      else if (this.mode === 'balance') { const v = this.valueOf(world, 'balance') ?? 0, e = this.economy.byId.get(world.id); const k = clamp(v / ((e?.gdp ?? 1) * 0.03 + 1), -1, 1); ring = k >= 0 ? `rgb(${80 - 40 * k}, ${150 + 90 * k}, ${110})` : `rgb(${150 - 100 * k}, ${80 + 60 * k}, 90)`; }
      else if (this.mode === 'exchange') { const v = clamp((this.valueOf(world, 'exchange') ?? 1) - 1, -0.7, 0.7); ring = v >= 0 ? `rgb(${120 + 100 * v}, 200, ${140})` : `rgb(230, ${190 + 150 * v}, ${120 + 120 * v})`; }
      ctx.beginPath(); ctx.arc(c.x, c.y, r * 1.5, 0, TAU); ctx.strokeStyle = ring; ctx.lineWidth = dpr * 2.2; ctx.stroke();
      ctx.fillStyle = sys.star.color; ctx.shadowColor = sys.star.color; ctx.shadowBlur = 8 * dpr; ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, TAU); ctx.fill(); ctx.shadowBlur = 0;
      sys.worlds.forEach((w, i) => { ctx.fillStyle = this.simulated.has(w.id) ? '#fff' : ATMO_COLOR[w.atmosphere] ?? '#999'; ctx.beginPath(); ctx.arc(c.x - (sys.worlds.length - 1) * size * 0.07 + i * size * 0.14, c.y + size * 0.4, size * 0.045, 0, TAU); ctx.fill(); if (this.simulated.has(w.id)) { ctx.strokeStyle = accent; ctx.lineWidth = dpr; ctx.stroke(); } });
      if (sys.worlds.some((w) => this.economy?.byId.get(w.id)?.events.length)) { ctx.fillStyle = '#ffb454'; ctx.font = `700 ${Math.round(size * 0.26)}px sans-serif`; ctx.fillText('!', c.x + size * 0.45, c.y - size * 0.2); ctx.font = `${Math.round(size * 0.2)}px ${css(canvas, '--font-mono', 'monospace')}`; }
      ctx.fillStyle = this.selected === sys.hex ? text : dim; ctx.font = `${this.selected === sys.hex ? '600 ' : ''}${Math.round(size * 0.24)}px ${css(canvas, '--font-ui', 'sans-serif')}`; ctx.fillText(sys.name, c.x, c.y + size * 0.66);
    }
    ctx.textAlign = 'start';
  }
}

const ramp3 = (t) => `rgb(${Math.round(80 + 160 * t)}, ${Math.round(200 - 120 * t)}, ${Math.round(120 - 40 * t)})`;

export function mapKey(mode) {
  if (mode === 'class') return Object.entries(CLASS_COLOR).map(([k, c]) => [k, c]);
  if (mode === 'friction') return [['low Friction', ramp3(0)], ['high Friction', ramp3(1)]];
  if (mode === 'balance') return [['net exporter', '#50ee6e'], ['net importer', '#ee5a5a']];
  if (mode === 'exchange') return [['strong currency', '#c8c88c'], ['weak currency', '#e6bea0']];
  return ATMOSPHERE.map((a) => [a.n, ATMO_COLOR[a.key]]);
}
export { byKey, TRADE_CLASSES };
