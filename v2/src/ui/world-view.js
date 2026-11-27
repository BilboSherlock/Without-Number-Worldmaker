/** The Surface view: the planet map with its 30-odd layers and overlays, the world form, and the cell / town / world inspector. */
import { h, $, $$, clear, bus, status, toast, download } from '../app/core.js';
import { app, currentWorld, simulated, simulateWorld, paramsFor, editParams, resetParams, setView, selectWorld, worldOf } from '../app/state.js';
import { PlanetMap, OVERLAYS } from '../render/planet-map.js';
import { availableLayers, layerById, MONTHS } from '../render/layers.js';
import { ATMOSPHERE, TEMPERATURE, BIOSPHERE, POPULATION, TECH, TAGS, tagByName } from '../data/swn.js';
import { WWN } from '../world/wwn.js';
import { planRoute } from '../world/transport.js';
import { roadRoute, describeCrossings } from '../network/query.js';
import { cellInspector, townInspector, worldOverview } from './inspect-planet.js';
import { marketBlock } from './market-blocks.js';
import { BIOMES } from '../data/earth.js';
import { fmtCompact, fmtInt, DEG } from '../kernel/math.js';
import { fmtLatLon, formatAddress, parseAddress, addressVec } from '../kernel/hexgrid.js';
import { townPosition } from '../surface/siting.js';
import { openSettlementForTown, townEntry, buildTown, inspectTownPart } from './settlement-view.js';
import { FILLS } from '../render/town-paint.js';

let map, layerSel, monthSel, monthLbl, yearSel, yearLbl, empty, legend, tip, inspEl, hoverCell = '', pinned = null;
let formEl;

export function initWorldView() {
  const view = $('#view-world');
  layerSel = h('select', { onchange: () => setLayer(layerSel.value) });
  monthSel = h('input', { type: 'range', min: -1, max: 11, value: -1, oninput: () => { monthLbl.textContent = monthSel.value < 0 ? 'Annual' : MONTHS[monthSel.value]; map.setLayer(map.layerId, +monthSel.value); renderLegend(); } });
  monthLbl = h('b', 'Annual');
  // one timeline for the whole world: towns, their sizes, their streets and the roads between them
  yearSel = h('input', { type: 'range', min: 0, max: 1, value: 1, oninput: () => { yearLbl.textContent = yearSel.value; map.setYear(+yearSel.value); } });
  yearLbl = h('b', '—');
  const overlayMenu = h('details', { class: 'ovmenu', style: { position: 'relative', margin: 0 } }, h('summary', 'Overlays ▾'),
    h('div', { class: 'floatpanel', style: { top: '28px', left: 0, width: '220px', zIndex: 20 } }, OVERLAYS.map(([k, n, on]) => h('label', { class: 'check', style: { margin: '0 0 4px' } }, h('input', { type: 'checkbox', checked: on, onchange: (e) => map.toggleOverlay(k, e.target.checked) }), n))));
  const projBtn = h('button', { class: 'btn sm', id: 'projBtn', onclick: toggleGlobe }, 'Globe');
  view.append(h('div', { class: 'toolbar' },
    h('span', { class: 'row tight', style: { margin: 0, flexWrap: 'nowrap' } }, h('button', { class: 'btn sm ghost', onclick: () => stepLayer(-1), title: 'Previous layer [' }, '‹'), layerSel, h('button', { class: 'btn sm ghost', onclick: () => stepLayer(1), title: 'Next layer ]' }, '›')),
    h('span', { class: 'dim small', style: { display: 'flex', alignItems: 'center', gap: '8px' } }, 'Month', monthSel, monthLbl),
    h('span', { class: 'dim small', style: { display: 'flex', alignItems: 'center', gap: '8px' }, title: 'The world as it stood in a year of its history' }, 'Year', yearSel, yearLbl),
    h('span', { class: 'sep' }), projBtn, h('button', { class: 'btn sm', onclick: () => map.fit() }, 'Reset view'), overlayMenu, h('button', { class: 'btn sm', onclick: savePng }, 'PNG'),
    h('input', { type: 'text', class: 'hexgo', placeholder: 'Go to hex or lat, lon', title: 'A hex address such as H12-07-0345-1120, or latitude, longitude in degrees', style: { width: '190px' }, onkeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter') goToText(e.target.value); } })));
  const canvas = h('canvas', { class: 'grab' });
  tip = h('div', { class: 'maptip' });
  legend = h('div', { class: 'legend' });
  empty = h('div', { class: 'empty' }, h('pre', ' .------------------------------.\n |  NO SURFACE DATA IN MEMORY   |\n \'------------------------------\''), h('p', { id: 'emptyWho' }, 'Pick a world in the navigator.'), h('button', { class: 'btn primary', onclick: () => simulateWorld() }, 'Simulate ', h('kbd', 'S')));
  view.append(h('div', { class: 'canvaswrap' }, canvas, tip, legend, empty));
  townPanel = h('div', { class: 'floatpanel', style: { top: '10px', right: '10px', width: '220px', display: 'none' } });
  canvas.parentElement.append(townPanel);
  map = new PlanetMap(canvas, { onHover, onClick, getTown, onTowns: showTownPanel });
  new ResizeObserver(() => map.resize()).observe(canvas);

  buildRail();
  inspEl = h('div', { id: 'insp-world' });
  $('#inspBody').append(h('div', { dataset: { for: 'world' }, id: 'insp-worldwrap' }, inspEl));

  bus.on('select', onSelect); bus.on('world', onWorld); bus.on('sector', onSelect); bus.on('running', refreshRail); bus.on('progress', progress); bus.on('params', refreshRail);
  bus.on('cmd:simulate', () => { if (['world', 'sector', 'settlement'].includes(app.view)) simulateWorld(); });
  bus.on('cmd:layer', (d) => { if (app.view === 'world') stepLayer(d); });
  bus.on('cmd:globe', () => { if (app.view === 'world') toggleGlobe(); });
  bus.on('cmd:setlayer', setLayer);
  bus.on('escape', () => { pinned = null; if (map) map.hex = null; showDefault(); map?.invalidate(); });
  bus.on('viewshown', (v) => { if (v === 'world') { map.resize(); onSelect(); } });
  bus.on('theme', () => map.invalidate());
  bus.on('cmd:gotocell', ({ worldId, cell, zoom }) => {
    selectWorld(worldId); setView('world');
    const W = simulated(worldId);
    if (W) map.goTo(cell, zoom ?? 40);
  });
  // "Map" on a town's pages comes here
  bus.on('cmd:showtown', ({ worldId, townId }) => {
    selectWorld(worldId); setView('world');
    const W = simulated(worldId), town = W?.cities[townId];
    if (!W || !town) return;
    if (map.W !== W) onSelect();
    map.projection = 'flat'; map.resize();
    const entry = buildTown(worldId, townId), [lat, lon] = townPosition(W, town);
    // frame the built town: about two and a half times its radius across the view
    const mpp = (2.6 * (entry?.plan?.R ?? 800)) / Math.max(200, map.canvas.height), R = W.grid.R * 1000;
    map.goToPoint(lat, lon, (R * Math.cos(lat) * Math.PI * 2) / (mpp * map.canvas.width));
    map.selection = townId;
  });
  window.__worldMap = map;
}

/** Towns being zoomed in on are built one at a time, between frames, as settlements of the session. */
const planPending = new Set(), planFailed = new WeakMap();
function getTown(id, mayBuild = true) {
  const W = map?.W;
  if (!W) return null;
  const entry = townEntry(app.worldId, id);
  if (entry) return entry;
  const key = `${app.worldId}#${id}`;
  if (!mayBuild || planPending.has(key) || planFailed.get(W)?.has(id)) return null;
  planPending.add(key);
  setTimeout(() => {
    try { buildTown(app.worldId, id); } catch (e) { console.warn('town plan failed', e); (planFailed.get(W) ?? planFailed.set(W, new Set()).get(W)).add(id); }
    planPending.delete(key); map.invalidate();
  }, 0);
  return null;
}

/** Controls for the town in view: how it is coloured and which year it is shown in. */
let townPanel, panelTown = null;
function showTownPanel(drawn) {
  const big = drawn.filter((t) => t.placed.plan.R * t.k * 2 > map.canvas.height * 0.3).sort((a, b) => b.k * b.placed.plan.R - a.k * a.placed.plan.R)[0];
  const placed = big?.placed ?? null;
  if ((placed?.town.id ?? null) === panelTown) return;
  panelTown = placed?.town.id ?? null;
  townPanel.style.display = placed ? '' : 'none';
  if (!placed) return;
  const S = placed.S, style = map.townStyle;
  const toggle = (k, name) => h('label', { class: 'check', style: { margin: '0 0 3px' } }, h('input', { type: 'checkbox', checked: style.layers.has(k), onchange: (ev) => { ev.target.checked ? style.layers.add(k) : style.layers.delete(k); map.invalidate(); } }), name);
  clear(townPanel, h('div', { class: 'pane-title' }, h('span', S.name), h('span', { class: 'aside' }, placed.plan.cropped ? `centre ${((placed.plan.R * 2) / 1000).toFixed(1)} km` : S.class)),
    h('label', { class: 'field' }, 'Fill', h('select', { onchange: (ev) => { style.fill = ev.target.value; map.invalidate(); } }, FILLS.map(([k, n]) => h('option', { value: k, selected: k === style.fill }, k === 'none' ? 'As built' : n)))),
    h('div', toggle('buildings', 'Buildings'), toggle('streets', 'Streets'), toggle('lots', 'Lots'), toggle('sites', 'Ports, fields and stations'), toggle('labels', 'Names'), toggle('places', 'Places')),
    h('div', { class: 'small dim', style: { marginTop: '6px' } }, `Founded ${S.founded}. The year above shows it as it was.`),
    h('button', { class: 'btn sm', style: { marginTop: '6px' }, onclick: () => openSettlementForTown(app.worldId, placed.town.id) }, 'Town pages'));
}

function setLayer(id) {
  const W = simulated(); if (!W) return;
  map.setLayer(id, map.month); layerSel.value = id;
  const layer = layerById(id);
  monthSel.disabled = !layer.monthly;
  renderLegend(); status(`layer: ${layer.name}`);
}

function stepLayer(d) {
  const W = simulated(); if (!W) return;
  const list = availableLayers(W), i = list.findIndex((l) => l.id === map.layerId);
  setLayer(list[(i + d + list.length) % list.length].id);
}

function goToText(text) {
  const W = simulated(); if (!W) return;
  const a = parseAddress(text);
  if (a) { map.goToAddress(a, addressVec(a)); status(`at hex ${formatAddress(a)}`); return; }
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text);
  if (m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180) { map.goToPoint(+m[1] * DEG, +m[2] * DEG, Math.max(map.view.zoom, 60)); return; }
  toast('Not a hex address or a position', text, 'warn');
}

function toggleGlobe() { map.setProjection(map.projection === 'flat' ? 'globe' : 'flat'); $('#projBtn').textContent = map.projection === 'flat' ? 'Globe' : 'Flat map'; }

function savePng() {
  if (!simulated()) return;
  // the ground is on the GPU canvas behind the overlays: flatten both into one image
  const flat = document.createElement('canvas');
  flat.width = map.canvas.width; flat.height = map.canvas.height;
  const fx = flat.getContext('2d');
  fx.fillStyle = '#090d12'; fx.fillRect(0, 0, flat.width, flat.height);
  if (map.glCanvas) { map.draw(); fx.drawImage(map.glCanvas, 0, 0); }
  fx.drawImage(map.canvas, 0, 0);
  flat.toBlob((b) => { const url = URL.createObjectURL(b); const a = h('a', { href: url, download: `${currentWorld().name}-${map.layerId}.png` }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000); });
}

function renderLegend() {
  const W = simulated(); if (!W) { legend.style.display = 'none'; return; }
  const layer = layerById(map.layerId), L = layer.legend?.(W);
  legend.style.display = 'block';
  if (!L) { legend.style.display = 'none'; return; }
  const parts = [h('b', layer.name + (layer.monthly && map.month >= 0 ? ` — ${MONTHS[map.month]}` : ''))];
  if (L.type === 'ramp') {
    const stops = L.stops.map(([v, c], i, a) => `${c} ${Math.round((i / (a.length - 1)) * 100)}%`).join(',');
    parts.push(h('div', { class: 'ramp', style: { background: `linear-gradient(90deg,${stops})` } }), h('div', { class: 'ticks' }, h('span', L.fmt(L.stops[0][0])), h('span', L.unit), h('span', L.fmt(L.stops.at(-1)[0]))));
  } else if (L.type === 'cat') parts.push(...L.items.slice(0, 14).map(([n, c]) => h('div', { class: 'sw' }, h('i', { style: { background: `rgb(${c.map(Math.round)})` } }), n)));
  else if (L.type === 'note') parts.push(h('div', { class: 'dim', style: { marginTop: '4px' } }, L.text));
  clear(legend, ...parts);
}

/* ---------- map events ---------- */

/** A few words for a part of a town under the pointer. */
function townPartText(entry, hit) {
  const { plan, S } = entry;
  if (hit.type === 'building') { const b = plan.buildings[hit.index]; return `${b.use} building · ${b.storeys} storey(s) · built ${b.built}`; }
  if (hit.type === 'block') { const b = plan.blocks[hit.index]; return `${S.districts[b.district].name} · ${b.use} block`; }
  if (hit.type === 'street') return plan.streets[hit.index].name;
  if (hit.type === 'place') return plan.places[hit.index].name;
  if (hit.type === 'gate') return hit.gate.name;
  return hit.water ? 'water' : 'open ground';
}

function onHover(p, e, town) {
  const W = simulated();
  if (!W || !p) { tip.style.display = 'none'; if (!p) hoverCell = ''; return; }
  if (town) {
    const text = townPartText(town.placed, town.hit);
    hoverCell = '';
    placeTip(e);
    tip.replaceChildren(h('div', h('b', town.placed.town.name)), h('div', text), h('div', { class: 'mono dim' }, formatAddress(p.hex)));
    status(`${town.placed.town.name} · ${text} · ${formatAddress(p.hex)}`);
    return;
  }
  const hex = formatAddress(p.hex);
  if (hex === hoverCell) { placeTip(e); return; }
  hoverCell = hex;
  const g = W.grid, c = p.cell, land = !W.params.hasOceans || W.elev[c] > 0;
  placeTip(e);
  tip.replaceChildren(h('div', h('b', BIOMES[W.biome[c]].name), h('span', { class: 'dim' }, ` ${fmtLatLon(p.lat, p.lon)}`)), h('div', { class: 'mono dim' }, hex), h('div', `${fmtInt(W.elev[c])} m · ${W.tempAnn[c].toFixed(0)} °C · ${fmtInt(W.precipAnn[c])} mm`), land && W.owner[c] >= 0 ? h('div', { class: 'dim' }, W.polities[W.owner[c]].name) : null);
  status(`${hex} · ${fmtLatLon(p.lat, p.lon)} · ${BIOMES[W.biome[c]].name} · ${fmtInt(W.elev[c])} m`);
  if (!pinned) showCell(c);
  void g;
}
function placeTip(e) { const r = map.canvas.getBoundingClientRect(); tip.style.display = 'block'; tip.style.left = `${Math.min(r.width - 280, e.clientX - r.left + 14)}px`; tip.style.top = `${e.clientY - r.top + 14}px`; }

function onClick(p, e, cityId, town) {
  const W = simulated(); if (!W) return;
  map.townStyle.selected = null;
  if (town) {
    const id = town.placed.town.id, entry = townEntry(app.worldId, id);
    if (entry) {
      pinned = { town: id }; app.townId = id; map.selection = id; map.hex = null;
      map.townStyle.selected = town.hit.type === 'ground' ? null : { town: id, hit: town.hit };
      inspectTownPart(town.hit, entry, inspEl);
      map.invalidate();
      return;
    }
  }
  if (cityId !== null && cityId !== undefined) { pinned = { city: cityId }; app.townId = cityId; map.selection = cityId; showTown(W.cities[cityId]); map.invalidate(); return; }
  if (!p) return;
  pinned = { cell: p.cell }; map.selection = null; showCell(p.cell, p); map.hex = p.hex; map.focus = null; map.invalidate();
}

function showCell(c, at) { const W = simulated(); if (W) clear(inspEl, cellInspector(W, c, at)); }
function showTown(town) {
  const W = simulated(); if (!W || !town) return;
  clear(inspEl, townInspector(W, town, { onOpen: () => openSettlementForTown(app.worldId, town.id), onZoom: () => map.goToPoint(...townPosition(W, town), 4000) }));
}
function showDefault() {
  const W = simulated(), w = currentWorld();
  if (!inspEl) return;
  if (!W) { clear(inspEl, h('div', { class: 'insp' }, h('h1', w?.name ?? '—'), h('p', { class: 'dim' }, 'Run a simulation, then hover or click the map.'), w ? marketBlock(w.id, { open: true }) : null)); return; }
  clear(inspEl, worldOverview(W, w, {
    onCity: (c) => { map.goToPoint(...townPosition(W, c), 60); pinned = { city: c.id }; showTown(c); map.selection = c.id; map.invalidate(); },
    onPolity: (p) => { const cap = W.cities[p.capital]; map.goTo(cap.cell, 6); },
    extra: [routePlanner(W), marketBlock(w.id)],
  }));
}

/** A route planner between two of the planet's settlements, drawn on the map. */
function routePlanner(W) {
  const opts = W.aliveCities.slice(0, 60).map((c) => h('option', { value: c.id }, c.name));
  const a = h('select', opts.map((o) => o.cloneNode(true))), b = h('select', opts.map((o) => o.cloneNode(true)));
  if (b.options.length > 1) b.selectedIndex = 1;
  const out = h('div', { class: 'small', style: { marginTop: '6px' } });
  const go = () => {
    const A = W.cities[+a.value], B = W.cities[+b.value];
    const road = roadRoute(W, A.id, B.id);
    const r = road ?? planRoute(W, W.params, A.cell, B.cell, 'any');
    // by road where there is one, along the road itself; otherwise across country, hex by hex
    map.route = road?.points ?? r?.path.map((c) => [W.grid.x[c], W.grid.y[c], W.grid.z[c]]) ?? null; map.invalidate();
    const time = (hours) => (hours < 48 ? `${hours.toFixed(1)} hours` : `${(hours / 24).toFixed(1)} days`);
    out.replaceChildren(r ? h('div', h('b', `${A.name} → ${B.name}`), h('div', road ? `${fmtInt(r.km)} km by road · ${time(r.hours)}${describeCrossings(r.crossings) ? ` · ${describeCrossings(r.crossings)}` : ''}` : `${fmtInt(r.km)} km across country · ${time(r.hours)} · about ${r.expectedEncounters} encounter(s), ${Math.round(r.encounterChancePerDay * 100)}% chance each day`)) : h('span', { class: 'down' }, 'No route.'));
  };
  return h('section', h('div', { class: 'sectitle' }, 'Route planner'), h('div', { class: 'row' }, a, b), h('div', { class: 'row tight' }, h('button', { class: 'btn sm', onclick: go }, 'Plan'), h('button', { class: 'btn sm ghost', onclick: () => { map.route = null; map.invalidate(); out.replaceChildren(); } }, 'Clear')), out);
}

/* ---------- world selection ---------- */

function onSelect() {
  if (!map) return;
  const w = currentWorld(), W = simulated(), id = w?.id;
  if (map.worldId !== id || map.W !== W) {
    map.worldId = id; map.setWorld(W); pinned = null; map.selection = null; map.focus = null; map.route = null; hoverCell = '';
    yearSel.disabled = !W?.founded;
    if (W?.founded) { yearSel.min = W.founded; yearSel.max = W.endYear; yearSel.value = W.endYear; yearLbl.textContent = W.endYear; } else yearLbl.textContent = '—';
    const list = W ? availableLayers(W) : [];
    clear(layerSel, ...groupOptions(list));
    if (W) { if (!list.some((l) => l.id === map.layerId)) map.layerId = 'satellite'; layerSel.value = map.layerId; setLayer(map.layerId); }
    empty.style.display = W ? 'none' : 'grid';
    $('#emptyWho').textContent = w ? `${w.name} has not been simulated.` : 'Pick a world in the navigator.';
    renderLegend(); showDefault();
  }
  refreshRail();
}

function groupOptions(list) {
  const groups = new Map();
  for (const l of list) (groups.get(l.group) ?? groups.set(l.group, []).get(l.group)).push(l);
  return [...groups].map(([g, ls]) => h('optgroup', { label: g }, ls.map((l) => h('option', { value: l.id }, l.name))));
}

function onWorld(id) {
  if (id === app.worldId) { map.worldId = null; onSelect(); }
}

function progress({ worldId, label, fraction }) {
  if (worldId !== app.worldId) return;
  const bar = $('#pBar'), st = $('#pStage');
  if (bar) bar.style.width = `${Math.round(fraction * 100)}%`;
  if (st) st.textContent = label;
}

/* ---------- the world form (rail) ---------- */

function buildRail() {
  formEl = h('div', { class: 'rail-ctl', dataset: { for: 'world' }, id: 'rail-world' });
  $('#railBody').append(formEl);
}

const select = (label, options, value, onChange) => h('label', { class: 'field' }, label, h('select', { onchange: (e) => onChange(e.target.value) }, options.map(([v, n]) => h('option', { value: v, selected: String(v) === String(value) }, n))));
const slider = (label, min, max, step, value, onChange, fmt = (v) => v) => {
  const out = h('output', fmt(value));
  return h('label', { class: 'field' }, label, h('div', { class: 'range-row' }, h('input', { type: 'range', min, max, step, value, oninput: (e) => { out.textContent = fmt(+e.target.value); }, onchange: (e) => onChange(+e.target.value) }), out));
};

function refreshRail() {
  if (!formEl) return;
  const w = currentWorld();
  if (!w) { clear(formEl); return; }
  const P = paramsFor(w.id), running = app.running.get(w.id), id = w.id;
  const tagRow = (list, onRemove) => h('div', { class: 'tags' }, list.map((t) => h('span', { class: 'tag x', title: `${tagByName(t)?.d ?? ''} (click to remove)`, onclick: () => onRemove(t) }, t, ' ×')));
  const tagAdd = (pool, onAdd) => { const sel = h('select', pool.map((t) => h('option', { value: t.n }, t.n))); return h('div', { class: 'row tight', style: { flexWrap: 'nowrap' } }, sel, h('button', { class: 'btn sm', onclick: () => onAdd(sel.value) }, 'Add')); };
  clear(formEl,
    h('div', { class: 'pane' }, h('div', { class: 'pane-title' }, h('span', 'World parameters'), h('button', { class: 'btn sm ghost', onclick: () => resetParams(id), title: 'Back to what the sector says' }, 'Reset')),
      h('label', { class: 'field' }, 'Seed', h('div', { class: 'row tight', style: { flexWrap: 'nowrap' } }, h('input', { type: 'text', value: P.seed, onchange: (e) => editParams(id, { seed: e.target.value }) }), h('button', { class: 'btn', title: 'New seed', onclick: () => editParams(id, { seed: Math.random().toString(36).slice(2, 9) }) }, '⟳'))),
      h('div', { class: 'row' }, h('button', { class: 'btn primary big', disabled: !!running, onclick: () => simulateWorld(id) }, running ? 'Simulating…' : 'Simulate world ', running ? null : h('kbd', 'S'))),
      h('div', { class: 'progress' }, h('div', { id: 'pBar', style: { width: running ? `${Math.round(running.fraction * 100)}%` : '0' } })), h('div', { class: 'faint small', id: 'pStage' }, running?.label ?? ''),
      simulated(id) ? h('div', { class: 'faint small mono' }, Object.entries(simulated(id).timings).map(([k, v]) => `${k} ${v}`).join(' · ')) : null),
    h('div', { class: 'pane' }, h('details', { open: true }, h('summary', 'SWN profile'), h('div', { class: 'body' },
      select('Atmosphere', ATMOSPHERE.map((x) => [x.key, x.n]), P.atmosphere, (v) => editParams(id, { atmosphere: v })),
      select('Temperature', TEMPERATURE.map((x) => [x.key, x.n]), P.temperature, (v) => editParams(id, { temperature: v })),
      select('Biosphere', BIOSPHERE.map((x) => [x.key, x.n]), P.biosphere, (v) => editParams(id, { biosphere: v })),
      select('Population', POPULATION.map((x) => [x.key, x.n]), P.population, (v) => editParams(id, { population: v })),
      select('Tech level', TECH.map((x) => [x.key, x.n]), P.tech, (v) => editParams(id, { tech: +v })),
      h('div', { class: 'field dim' }, 'World tags'), tagRow(P.tags, (t) => editParams(id, { tags: P.tags.filter((x) => x !== t) })),
      tagAdd(TAGS.filter((t) => !P.tags.includes(t.n)), (n) => editParams(id, { tags: [...P.tags, n] })),
      h('div', { class: 'field dim', title: 'Worlds Without Number Wilderness, Ruin, Community and Court tags. Each is forced into the world: sites go where their terrain fits, community tags to a city, court tags to the largest polity.' }, 'WWN tags'),
      tagRow(P.wwnTags ?? [], (t) => editParams(id, { wwnTags: (P.wwnTags ?? []).filter((x) => x !== t) })),
      tagAdd([...WWN.wilderness, ...WWN.ruin, ...WWN.community, ...WWN.court].map((t) => ({ n: t.name })), (n) => editParams(id, { wwnTags: [...(P.wwnTags ?? []), n] })),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: P.tidalLock, onchange: (e) => editParams(id, { tidalLock: e.target.checked }) }), 'Tidally locked')))),
    h('div', { class: 'pane' }, h('details', h('summary', 'Physical simulation'), h('div', { class: 'body' },
      h('label', { class: 'field' }, 'Radius (km)', h('input', { type: 'number', min: 1500, max: 15000, step: 100, value: P.radius, onchange: (e) => editParams(id, { radius: +e.target.value }) })),
      h('label', { class: 'field', title: 'Years since planetfall: one landing founds the first colony and its survey opens the other sites over the years after.' }, 'Since planetfall (years)', h('input', { type: 'number', min: 30, max: 800, step: 10, value: P.historyYears, onchange: (e) => editParams(id, { historyYears: +e.target.value }) })),
      slider('Tectonic plates', 4, 40, 1, P.plates, (v) => editParams(id, { plates: v })),
      slider('Plate speed', 0.3, 2.5, 0.1, P.plateSpeed, (v) => editParams(id, { plateSpeed: v })),
      slider('Land fraction', 0.02, 0.95, 0.01, P.landFracTag ?? P.landFrac, (v) => editParams(id, { landFrac: v, landFracTag: undefined, landFracUserSet: true }), (v) => v.toFixed(2)),
      slider('Axial tilt (°)', 0, 90, 0.5, P.tilt, (v) => editParams(id, { tilt: v })),
      slider('Day length (h)', 6, 200, 1, P.dayLength, (v) => editParams(id, { dayLength: v })),
      slider('Eccentricity', 0, 0.3, 0.005, P.eccentricity, (v) => editParams(id, { eccentricity: v }), (v) => v.toFixed(3)),
      slider('Erosion iterations', 0, 40, 1, P.erosionIters, (v) => editParams(id, { erosionIters: v })),
      slider('Erosion strength', 0.2, 3, 0.1, P.erosionStrength, (v) => editParams(id, { erosionStrength: v })),
      slider('River density', 0.3, 3, 0.1, P.riverDensity, (v) => editParams(id, { riverDensity: v })),
      h('label', { class: 'field' }, 'Present year', h('input', { type: 'number', step: 1, value: P.year, onchange: (e) => editParams(id, { year: +e.target.value }) })),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: P.coupled, onchange: (e) => editParams(id, { coupled: e.target.checked }) }), 'Couple erosion ⇄ climate')))),
  );
}

export { OVERLAYS, DEG, fmtCompact, worldOf, download, toast, $$ };
