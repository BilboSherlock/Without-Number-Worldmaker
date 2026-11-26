/** The Sector view: the hex map with its market layers, the system inspector, and the rail's economy, vault and generation controls. */
import { h, $, clear, bus, kv, toast, download, status, debounce, append } from '../app/core.js';
import { app, setSector, newSector, selectSystem, selectWorld, setView, simulateWorld, currentSystem, worldOf } from '../app/state.js';
import { SectorMap, SECTOR_MODES, mapKey, ATMO_COLOR } from '../render/sector-map.js';
import { marketBlock, dateOf, cr } from './market-blocks.js';
import { profileLabels, tagByName, rollWorld, techLabel } from '../data/swn.js';
import { fmtCompact, fmtInt } from '../kernel/math.js';
import { Rng } from '../kernel/rng.js';
import { normalizeSector, sectorFromCSV } from '../sector/rows.js';
import { laneEvents } from '../sector/generate.js';
import { vaultAvailable, vaultLoad, vaultPick, vaultWatch, vaultUnwatch, vaultState } from '../app/vault-source.js';
import { setVaultLight } from './shell.js';
import { LANE_COLOR } from '../render/sector-map.js';

let map, mode = 'systems', hoverTip;

export function initSectorView() {
  const view = $('#view-sector');
  const modes = h('span', { class: 'seg', id: 'mapModes' }, SECTOR_MODES.map(([k, n]) => h('button', { dataset: { mode: k }, class: k === mode ? 'on' : '', onclick: () => setMode(k) }, n)));
  const canvas = h('canvas');
  hoverTip = h('div', { class: 'maptip' });
  const key = h('div', { class: 'legend', id: 'secKey' });
  const log = h('details', { class: 'floatpanel', id: 'secLog', style: { left: '12px', top: '12px', width: '340px', maxHeight: '38%', overflow: 'auto', padding: '6px 10px' } }, h('summary', 'News'), h('div', { id: 'secLogBody' }));
  view.append(h('div', { class: 'toolbar' }, h('span', { class: 'dim' }, 'Map'), modes, h('span', { class: 'sep' }), h('span', { id: 'secClock', class: 'dim mono' })), h('div', { class: 'canvaswrap' }, canvas, hoverTip, key, log));

  map = new SectorMap(canvas, {
    onHover: (hx, e) => hover(hx, e),
    onClick: (hx) => { if (!hx) return; const sys = app.sector.systems.find((s) => s.col === hx.col && s.row === hx.row); if (sys) { selectSystem(sys.id); } },
  });
  new ResizeObserver(() => map.resize()).observe(canvas);

  buildRail();
  const inspector = h('div', { class: 'insp', dataset: { for: 'sector' }, id: 'insp-sector' });
  $('#inspBody').append(inspector);

  for (const ev of ['sector', 'select', 'world', 'economy']) bus.on(ev, refresh);
  bus.on('cmd:marketlayer', () => { if (app.view !== 'sector') return; const i = SECTOR_MODES.findIndex(([k]) => k === mode); setMode(SECTOR_MODES[(i + 1) % SECTOR_MODES.length][0]); });
  bus.on('viewshown', (v) => { if (v === 'sector') { map.resize(); refresh(); } });
  bus.on('theme', () => map.invalidate());
  refresh();
}

function setMode(m) {
  mode = m;
  for (const b of $('#mapModes').children) b.classList.toggle('on', b.dataset.mode === m);
  map.setMode(m); renderKey(); status(`map layer: ${SECTOR_MODES.find(([k]) => k === m)[1]}`);
}

function renderKey() {
  const el = $('#secKey');
  clear(el, ...mapKey(mode).map(([n, c]) => h('div', { class: 'sw' }, h('i', { style: { background: c } }), n)), h('div', { class: 'faint small', style: { marginTop: '4px' } }, 'Rings mark simulated worlds'));
}

function hover(hx, e) {
  if (!hx) { hoverTip.style.display = 'none'; return; }
  const sys = app.sector.systems.find((s) => s.col === hx.col && s.row === hx.row);
  const rect = e.currentTarget.getBoundingClientRect();
  hoverTip.style.display = 'block';
  hoverTip.style.left = `${Math.min(rect.width - 300, e.clientX - rect.left + 14)}px`; hoverTip.style.top = `${e.clientY - rect.top + 14}px`;
  if (!sys) { hoverTip.replaceChildren(h('span', { class: 'dim' }, `Hex ${String(hx.col).padStart(2, '0')}${String(hx.row).padStart(2, '0')} — empty space`)); return; }
  const lines = sys.worlds.map((w) => {
    const E = app.economy?.byId.get(w.id);
    return h('div', h('b', w.name), ` TL${w.tech} · ${E ? `${E.cls}, Friction ${E.fricNow ?? E.fric}, ${E.currency.rate.toFixed(2)} cr` : ''}`);
  });
  hoverTip.replaceChildren(h('div', h('b', sys.name), h('span', { class: 'dim' }, ` ${sys.hex} · ${sys.star.name}`)), ...lines);
  status(`${sys.name} ${sys.hex}`);
}

function refresh() {
  if (!map || !app.sector) return;
  map.simulated = new Set([...app.worlds.keys()]);
  map.selected = app.systemId;
  map.set(app.sector, app.economy);
  renderKey();
  renderInspector();
  renderRail();
  const E = app.economy;
  $('#secClock').textContent = E ? `${dateOf(E)} · ${cr(E.gdp())} GDP/yr` : '';
  const log = $('#secLogBody');
  if (log && E) clear(log, ...(E.news.slice(0, 20).map((n) => h('div', { class: 'small', style: { padding: '2px 0' } }, h('span', { class: 'faint mono' }, `${dateOf({ month: n.month, year: E.year - Math.floor((E.month - n.month) / 12) })} `), n.text))));
}

/* ---------- inspector ---------- */

function renderInspector() {
  const el = $('#insp-sector'), sys = currentSystem();
  if (!sys) { clear(el, h('p', { class: 'dim', style: { padding: '14px' } }, 'Select a hex, or a system in the navigator.')); return; }
  const lanes = app.sector.lanes.filter((l) => l.a === sys.hex || l.b === sys.hex);
  clear(el,
    h('h1', sys.name), h('div', { class: 'sub' }, `Hex ${sys.hex} · ${sys.star.name}${sys.subSector ? ` · subsector ${sys.subSector}` : ''}`),
    sys.other.length ? h('p', { class: 'small dim' }, `Also in the system: ${sys.other.join(', ')}.`) : null,
    sys.corps?.length ? h('p', { class: 'small' }, h('b', 'Corporations: '), sys.corps.map((c) => c.name).join(', ')) : null,
    sys.notes ? h('details', h('summary', 'Sector record'), h('div', { class: 'body prose' }, sys.notes)) : null,
    ...sys.worlds.map((w) => worldCard(w)),
    lanes.length ? h('section', h('div', { class: 'sectitle' }, 'Spike lanes'), h('table', { class: 't' }, h('tbody', lanes.map((l) => {
      const other = app.sector.systems.find((s) => s.hex === (l.a === sys.hex ? l.b : l.a)), ev = laneEvents(app.sector.seed, l);
      return h('tr', { class: 'click', onclick: () => selectSystem(other.id), title: ev.events.join('; ') }, h('td', h('span', { style: { color: LANE_COLOR[l.type] } }, '━'), ` ${other.name}`), h('td', { class: 'r dim' }, `${l.hexes} hex · ${ev.days} d`));
    })))) : null,
    app.sector.hooks?.some((x) => sys.worlds.some((w) => w.name === x.world)) ? h('section', h('div', { class: 'sectitle' }, 'Campaign hooks'), h('ul', app.sector.hooks.filter((x) => sys.worlds.some((w) => w.name === x.world)).map((x) => h('li', x.name)))) : null);
}

function worldCard(w) {
  const L = profileLabels(w), sim = app.worlds.get(w.id)?.W;
  const card = h('div', { class: `worldcard${w.id === app.worldId ? ' sel' : ''}` }, h('h3', w.name));
  append(card, [
    kv([['Atmosphere', L.atmosphere], ['Temperature', L.temperature], ['Biosphere', L.biosphere], ['Population', w.record?.pop ? fmtInt(w.record.pop) : L.population], ['Tech level', L.tech], ['Tidally locked', w.tidalLock ? 'yes' : '']]),
    h('div', { class: 'tags' }, (w.tags ?? []).map((t) => { const info = tagByName(t); return h('span', { class: 'tag', title: info?.d ?? '' }, t); })),
    sim ? h('p', { class: 'small dim' }, `Simulated: ${fmtCompact(sim.totalPop)} people in ${sim.aliveCities.length} settlements, ${sim.polities.filter((p) => p.alive).length} polities.`) : null,
    h('div', { class: 'row tight' },
      h('button', { class: 'btn sm primary', onclick: () => { selectWorld(w.id); setView('world'); } }, 'Open surface'),
      h('button', { class: 'btn sm', disabled: app.running.has(w.id), onclick: () => simulateWorld(w.id) }, app.running.has(w.id) ? 'Simulating…' : sim ? 'Re-simulate' : 'Simulate'),
      app.sector.source === 'generated' ? h('button', { class: 'btn sm ghost', title: 'Roll this world again', onclick: () => reroll(w) }, 'Re-roll') : null),
    marketBlock(w.id)]);
  return card;
}

function reroll(w) {
  const rng = new Rng(`reroll:${w.id}:${Date.now()}`), fresh = rollWorld(rng, w.name);
  Object.assign(w, { ...fresh, id: w.id, systemId: w.systemId, star: w.star, tidalLock: w.tidalLock, record: w.record });
  app.worlds.delete(w.id);
  setSector(app.sector, { preserve: true });
  toast(`Re-rolled ${w.name}`, `${techLabel(w.tech)} · ${w.tags.join(', ')}`);
}

/* ---------- rail ---------- */

let rail;
function buildRail() {
  rail = h('div', { class: 'rail-ctl', dataset: { for: 'sector' }, id: 'rail-sector' });
  $('#railBody').append(rail);
  renderRail();
}

function renderRail() {
  if (!rail) return;
  const S = app.sector, E = app.economy;
  if (!S) return;
  const seed = h('input', { type: 'text', value: S.source === 'generated' ? S.seed : 'perilous', id: 'secSeed' });
  const lanes = h('input', { type: 'checkbox', checked: true, id: 'secLanes' });
  const file = h('input', { type: 'file', accept: '.json,.csv', hidden: true, onchange: importFile });
  const live = h('input', { type: 'checkbox', checked: app.vault.live, onchange: (e) => { app.vault.live = e.target.checked; liveWatch(); } });
  const sum = summary(S);
  clear(rail,
    h('div', { class: 'pane' }, h('div', { class: 'pane-title' }, h('span', 'Sector'), h('span', { class: 'aside' }, S.source)), sum,
      h('details', h('summary', `Sector factions (${S.factions.length})`), h('div', { class: 'body' }, S.factions.map((f) => h('div', { style: { margin: '0 0 8px' } }, h('b', f.name), h('div', { class: 'small dim' }, `${f.size ?? ''} · F${f.force} C${f.cunning} W${f.wealth} · ${f.hp} HP · ${f.tag}`), h('div', { class: 'small dim' }, `Goal: ${f.goal}${f.homeworld ? ` · home ${f.homeworld}` : ''}`)))))),
    E ? h('div', { class: 'pane' }, h('div', { class: 'pane-title' }, h('span', 'Economy'), h('span', { class: 'aside' }, 'Suns of Gold')),
      kv([['Date', dateOf(E)], ['Sector GDP', `${cr(E.gdp())} a year`], ['Lane trade', `${cr(E.laneTraffic())} a month`], ['Ships', `${E.summary().ships} (${E.summary().inTransit} under way)`], ['Reference', 'Stellar credit (cr)']]),
      h('div', { class: 'row tight' }, ...[[1, '+1 month'], [6, '+6'], [12, '+1 year']].map(([n, l]) => h('button', { class: 'btn sm', onclick: () => { E.advance(n); bus.emit('economy'); status(`advanced ${n} month(s)`); } }, l))),
      h('details', h('summary', 'Merchant houses'), h('div', { class: 'body' }, E.summary().houses.map((hs) => h('div', { class: 'small', style: { margin: '0 0 6px' } }, h('b', hs.name), h('div', { class: 'dim' }, `${hs.fleet} ships · cash ${cr(hs.cash)} · profit ${cr(hs.profit)}`)))))) : null,
    h('div', { class: 'pane' }, h('div', { class: 'pane-title' }, h('span', 'Obsidian vault')), h('div', { class: 'small dim', id: 'vaultStatus' }, vaultText()),
      h('div', { class: 'row', style: { marginTop: '8px' } }, h('button', { class: 'btn primary', onclick: () => loadVault(true) }, 'Reload from vault'), h('button', { class: 'btn', onclick: pickFolder, title: 'Only needed when the page is opened without serve.py' }, 'Choose folder…')),
      h('label', { class: 'check' }, live, 'Reload when notes change'),
      S.vault?.issues?.length ? h('details', h('summary', `Data check (${S.vault.issues.length})`), h('ul', { class: 'small' }, S.vault.issues.slice(0, 40).map((i) => h('li', i)))) : null,
      S.vault?.groups?.length ? h('details', h('summary', 'Vault notes'), h('div', { class: 'body' }, S.vault.groups.map((g) => h('div', h('b', g.title), h('ul', { class: 'small' }, g.items.slice(0, 20).map((i) => h('li', { title: i.text.slice(0, 400) }, i.title))))))) : null),
    h('div', { class: 'pane' }, h('div', { class: 'pane-title' }, h('span', 'Generate')),
      h('label', { class: 'field' }, 'Seed', h('div', { class: 'row tight', style: { flexWrap: 'nowrap' } }, seed, h('button', { class: 'btn', title: 'Random seed', onclick: () => { seed.value = Math.random().toString(36).slice(2, 8); } }, '⟳'))),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', id: 'secGen', onclick: () => { newSector(seed.value || 'perilous', lanes.checked); toast('Generated sector', S.name); } }, 'Generate sector')),
      h('label', { class: 'check' }, lanes, 'Spike lanes'),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: exportSector }, 'Export'), h('button', { class: 'btn', onclick: () => file.click(), title: 'Sector JSON, or a CSV export of an Obsidian Bases sector table' }, 'Import'), file),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: loadExample }, 'Load Obsidian example'), h('button', { class: 'btn', onclick: exportEconomy }, 'Trade survey (MD)'))));
}

function summary(S) {
  const worlds = S.systems.reduce((a, s) => a + s.worlds.length, 0), sim = app.worlds.size;
  return kv([['Name', S.name], ['Systems', `${S.systems.length} (${worlds} worlds)`], ['Spike lanes', String(S.lanes.length)], ['Simulated', `${sim} of ${worlds}`], S.source === 'vault' ? ['Hooks', String(S.hooks.length)] : null].filter(Boolean));
}

const vaultText = () => (app.vault.linked ? `Linked to “${app.vault.name}” — ${app.vault.counts?.notes ?? 0} notes read.` : vaultState.mode ? 'Vault found but not loaded.' : 'No vault: the sector is generated. Start with python serve.py, or choose a folder.');

/* ---------- vault, import, export ---------- */

export async function loadVault(announce = false, quiet = false) {
  try {
    if (!(await vaultAvailable())) { if (announce) toast('No vault', 'Start the app with python serve.py, or use Choose folder…', 'warn'); return false; }
    const { sector } = await vaultLoad();
    const preserve = app.sector?.source === 'vault';
    setSector(sector, { preserve });
    setVaultLight(true, 'vault linked');
    if (!quiet) toast('Vault loaded', `${sector.vault.counts.systems} systems, ${sector.vault.counts.worlds} worlds`);
    liveWatch();
    return true;
  } catch (e) { if (announce || !quiet) toast('Vault problem', e.message, 'error'); setVaultLight(false); return false; }
}

async function pickFolder() {
  try { await vaultPick(); await loadVault(true); } catch (e) { if (e.name !== 'AbortError') toast('Could not read that folder', e.message, 'error'); }
}

function liveWatch() {
  vaultUnwatch();
  if (app.vault.live && vaultState.mode) vaultWatch(debounce(async () => { await loadVault(false, true); status('vault changed: sector reloaded'); }, 500));
}

async function importFile(e) {
  const f = e.target.files?.[0]; if (!f) return;
  try {
    const text = await f.text();
    const sec = /\.csv$/i.test(f.name) ? sectorFromCSV(text, f.name.replace(/\.csv$/i, '')) : normalizeSector(JSON.parse(text));
    setSector(sec); toast('Imported', `${sec.systems.length} systems`);
  } catch (err) { toast('Import failed', err.message, 'error'); }
  e.target.value = '';
}

async function loadExample() {
  try { const r = await fetch('examples/Sector Summary.csv'); if (!r.ok) throw new Error(`HTTP ${r.status}`); setSector(sectorFromCSV(await r.text(), 'Obsidian example sector')); toast('Loaded the example sector'); } catch (err) { toast('Could not load the example', err.message, 'error'); }
}

function exportSector() {
  const copy = JSON.parse(JSON.stringify(app.sector, (k, v) => (k === 'raw' ? undefined : v)));
  download(`${app.sector.name.replace(/\W+/g, '_')}.json`, JSON.stringify(copy, null, 1), 'application/json');
}

function exportEconomy() {
  const E = app.economy; if (!E) return;
  const lines = [`# ${app.sector.name}: trade survey`, '', `Date ${dateOf(E)} · sector GDP ${cr(E.gdp())}`, '', '| World | Class | Tags | Friction | Quota | Currency |', '|---|---|---|---|---|---|'];
  for (const w of E.worlds) lines.push(`| ${w.name} | ${w.cls} | ${w.tags.join(', ')} | ${w.fricNow ?? w.fric} | ${w.quota} | ${w.currency.name} (${w.currency.backing}) |`);
  download(`${app.sector.name.replace(/\W+/g, '_')}-trade.md`, lines.join('\n'), 'text/markdown');
}

export { worldOf, ATMO_COLOR };
