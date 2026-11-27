/**
 * The region page: the country round a town, drawn from the planet's continuous surface in a true-scale local projection,
 * referenced by the same hex grid as the planet map. Drag to pan, scroll to zoom from hundreds of kilometres to single trees.
 */
import { h, bus, clear, status } from '../app/core.js';
import { fmtInt, clamp } from '../kernel/math.js';
import { tangentFrame, addressOf, formatAddress, levelForKm, spacingKm, vecToLl, fmtLatLon } from '../kernel/hexgrid.js';
import { unprojector } from '../kernel/projection.js';
import { surfaceOf } from '../surface/field.js';
import { coverOf, COVER } from '../surface/cover.js';
import { townVector } from '../surface/siting.js';
import { GroundRenderer, drawLines, ObjectLayer, drawHexGrid, drawScaleBar, hexLevelFor } from '../render/surface-render.js';

const RANGE = 350; // km

export function regionPage(content, inspEl, e, S) {
  const { W, town } = e.ctx;
  const surface = surfaceOf(W), g = W.grid, home = townVector(W, town);
  const km = (v) => g.R * Math.acos(clamp(v[0] * home[0] + v[1] * home[1] + v[2] * home[2], -1, 1));
  const near = W.aliveCities.filter((c) => c.id !== town.id).map((c) => ({ c, v: townVector(W, c) })).map((o) => ({ ...o, km: km(o.v) })).filter((o) => o.km < RANGE * 1.3).sort((a, b) => a.km - b.km);
  const ruins = (W.ruins ?? []).map((r) => ({ r, v: surface.cellPoint(r.cell) })).filter((o) => km(o.v) < RANGE);
  const frame0 = tangentFrame(home);
  const bearing = (v) => {
    const d = [v[0] - home[0], v[1] - home[1], v[2] - home[2]];
    const a = Math.atan2(d[0] * frame0.north[0] + d[1] * frame0.north[1] + d[2] * frame0.north[2], d[0] * frame0.east[0] + d[1] * frame0.east[1] + d[2] * frame0.east[2]);
    return ['east', 'north-east', 'north', 'north-west', 'west', 'south-west', 'south', 'south-east'][(Math.round((a * 4) / Math.PI) + 8) % 8];
  };

  const canvas = h('canvas', { class: 'grab', style: { position: 'absolute', inset: 0, width: '100%', height: '100%' } });
  let centre = home, mpp = 0, moving = false, idle = 0, pending = false, grid = true;
  const objects = new ObjectLayer(() => invalidate());
  const ground = new GroundRenderer(() => invalidate());
  const dpr = Math.min(2, window.devicePixelRatio || 1);

  const proj = () => {
    const frame = tangentFrame(centre), width = canvas.width, height = canvas.height, Rm = surface.Rm, c = centre;
    const view = { kind: 'local', width, height, centre: c, mpp, Rm };
    return {
      view, width, height, mpp, centre: c,
      project: (v) => {
        const d = v[0] * c[0] + v[1] * c[1] + v[2] * c[2];
        if (d < 0.5) return [0, 0, false];
        const k = Rm / (d * mpp);
        return [width / 2 + (v[0] * frame.east[0] + v[1] * frame.east[1] + v[2] * frame.east[2]) * k, height / 2 - (v[0] * frame.north[0] + v[1] * frame.north[1] + v[2] * frame.north[2]) * k, true];
      },
    };
  };

  const draw = () => {
    if (!canvas.isConnected) { ground.cancel(); return; }
    const ctx = canvas.getContext('2d'), P = proj();
    ctx.fillStyle = '#0a0f15'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!moving) ground.request([canvas.width, canvas.height, ...centre, mpp].join(), W, P, 'satellite', -1);
    ground.draw(ctx, P, 'satellite', -1); // while moving, the last picture stands in
    drawLines(ctx, W, P, 'river', dpr);
    objects.draw(ctx, W, P, !moving);
    drawLines(ctx, W, P, 'road', dpr);
    if (grid) drawHexGrid(ctx, W, P, dpr);
    ctx.font = `${11 * dpr}px sans-serif`; ctx.textBaseline = 'middle';
    const mark = (v, name, r, fill, square) => {
      const [x, y, vis] = P.project(v);
      if (!vis || x < -60 || y < -20 || x > canvas.width + 60 || y > canvas.height + 20) return;
      ctx.fillStyle = fill; ctx.strokeStyle = '#000'; ctx.lineWidth = dpr; ctx.beginPath();
      square ? ctx.rect(x - r, y - r, r * 2, r * 2) : ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.lineWidth = 3 * dpr; ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.strokeText(name, x + r + 5 * dpr, y); ctx.fillStyle = '#fff'; ctx.fillText(name, x + r + 5 * dpr, y);
    };
    for (const { c, v } of near) mark(v, c.name, (3 + Math.log10(c.pop + 10) * 0.7) * dpr, '#fff');
    for (const { r, v } of ruins) mark(v, r.name, 3 * dpr, '#d9c9a0', true);
    mark(home, town.name, 5 * dpr, '#ff5a5a');
    drawScaleBar(ctx, P, dpr, ` · ${spacingKm(hexLevelFor(W, P, 34 * dpr), g.R) >= 1 ? `hexes ${spacingKm(hexLevelFor(W, P, 34 * dpr), g.R).toFixed(1)} km` : `hexes ${fmtInt(spacingKm(hexLevelFor(W, P, 34 * dpr), g.R) * 1000)} m`}`);
  };
  const invalidate = () => { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; draw(); }); } };
  const nudge = () => { moving = true; invalidate(); clearTimeout(idle); idle = setTimeout(() => { moving = false; invalidate(); }, 160); };

  const resize = () => {
    const r = canvas.getBoundingClientRect(), w = Math.max(10, Math.round(r.width * dpr)), h2 = Math.max(10, Math.round(r.height * dpr));
    if (canvas.width === w && canvas.height === h2 && mpp) return;
    canvas.width = w; canvas.height = h2;
    mpp ||= (RANGE * 2000) / Math.min(w, h2);
    draw(); // resizing empties a canvas: paint before it is shown
  };

  const at = (ev) => {
    const r = canvas.getBoundingClientRect(), k = canvas.width / r.width;
    return unprojector(proj().view)((ev.clientX - r.left) * k, (ev.clientY - r.top) * k);
  };
  let drag = null;
  canvas.addEventListener('pointerdown', (ev) => { canvas.setPointerCapture(ev.pointerId); drag = { x: ev.clientX, y: ev.clientY, centre, moved: false }; });
  canvas.addEventListener('pointermove', (ev) => {
    if (drag) {
      const k = canvas.width / canvas.getBoundingClientRect().width, dx = (ev.clientX - drag.x) * k, dy = (ev.clientY - drag.y) * k;
      if (Math.hypot(dx, dy) > 3) drag.moved = true;
      if (drag.moved) { centre = surface.offset(drag.centre, -dx * mpp, dy * mpp); nudge(); }
      return;
    }
    const p = at(ev), level = hexLevelFor(W, proj(), 34 * dpr);
    status(`${formatAddress(addressOf(level, p[0], p[1], p[2]))} · ${fmtLatLon(...vecToLl(...p))} · ${km(p).toFixed(km(p) < 10 ? 2 : 0)} km from ${town.name}`);
  });
  canvas.addEventListener('pointerup', (ev) => { if (drag && !drag.moved) inspect(at(ev)); drag = null; });
  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const r = canvas.getBoundingClientRect(), k = canvas.width / r.width, sx = (ev.clientX - r.left) * k - canvas.width / 2, sy = (ev.clientY - r.top) * k - canvas.height / 2;
    const next = clamp(mpp * Math.exp(ev.deltaY * 0.0016), 0.15, 4000), shift = mpp - next;
    centre = surface.offset(centre, sx * shift, -sy * shift); mpp = next;
    nudge();
  }, { passive: false });

  function inspect(p) {
    const s = surface.sample(p, 2), cls = coverOf(W).classAt(levelForKm(0.025, g.R), p);
    clear(inspEl, h('h1', s.water ? ['', 'Sea', 'Lake', 'River'][s.water] : COVER[cls][0]), h('div', { class: 'sub' }, fmtLatLon(...vecToLl(...p))),
      h('p', { class: 'small' }, `${s.z.toFixed(1)} m${s.water ? `, ${s.depth.toFixed(1)} m of water` : ''}`),
      h('p', { class: 'small mono' }, [g.level, 10, 13, levelForKm(0.025, g.R)].map((l) => h('div', formatAddress(addressOf(l, p[0], p[1], p[2]))))));
  }

  const list = h('div', { class: 'floatpanel', style: { top: '10px', right: '10px', width: '260px', maxHeight: '60%', overflow: 'auto' } }, h('div', { class: 'pane-title' }, h('span', 'Around'), h('span', { class: 'aside' }, `${RANGE} km`)),
    h('table', { class: 't' }, h('tbody', near.slice(0, 14).map((o) => h('tr', { class: 'click', onclick: () => { centre = o.v; mpp = Math.min(mpp, 60); nudge(); } }, h('td', o.c.name), h('td', { class: 'r dim' }, `${Math.round(o.km)} km ${bearing(o.v)}`))))),
    ruins.length ? h('div', { class: 'small dim', style: { marginTop: '6px' } }, `Ruins: ${ruins.map((o) => o.r.name).join(', ')}`) : null,
    h('label', { class: 'check', style: { marginTop: '8px' } }, h('input', { type: 'checkbox', checked: true, onchange: (ev) => { grid = ev.target.checked; invalidate(); } }), 'Hex grid'),
    h('div', { class: 'row tight', style: { marginTop: '8px' } },
      h('button', { class: 'btn sm', onclick: () => { centre = home; mpp = (RANGE * 2000) / Math.min(canvas.width, canvas.height); nudge(); } }, 'Whole region'),
      h('button', { class: 'btn sm', onclick: () => { centre = home; mpp = 4; nudge(); } }, 'The town'),
      h('button', { class: 'btn sm', onclick: () => bus.emit('cmd:gotocell', { worldId: e.worldId, cell: town.cell, zoom: 30 }) }, 'On the surface map')));
  content.append(canvas, list);
  new ResizeObserver(resize).observe(canvas);
  resize();
  clear(inspEl, h('p', { class: 'dim' }, `The country round ${S.name}, from the planet's own surface. Drag to pan, scroll to zoom, click for the ground at a point.`));
}
