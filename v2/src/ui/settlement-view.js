/**
 * The Settlement workspace: a list of the planet's towns, session settlements and vault notes; generation controls (profile, mode,
 * seed, history); and pages for overview, map, places, community, economy, history, campaign and data, each backed by one
 * generated settlement whose values all carry a source.
 */
import { h, $, clear, bus, kv, bar, sparkline, toast, copyText, download, status } from '../app/core.js';
import { app, setView, simulated, currentWorld, worldOf, selectWorld, simulateWorld } from '../app/state.js';
import { generateSettlement, toYaml, toMarkdown, TABLES as D } from '../settlement/generate.js';
import { generatePlan, popAt } from '../settlement/plan.js';
import { SettlementMap } from '../render/settlement-map.js';
import { FILLS, districtColor } from '../render/town-paint.js';
import { asList, baseOf } from '../sector/vault.js';
import { fmtCompact, fmtInt } from '../kernel/math.js';
import { TRADE_TYPES } from '../data/trade.js';
import { regionPage } from './region-view.js';
import { floorPlans } from '../settlement/rooms.js';

/** The planetfall colony as an outpost record: who sent it, what it is like, what it runs on and what befell it. */
function colonySection(c) {
  const works = c.works ?? c.landing, b = works.budget;
  return [h('h2', 'Planetfall colony'), kv([
    ['Patron', `${c.patron}, ${c.patronKind}`], ['Founded for', c.purpose], ['Makes', `${c.product}; ${c.serving}`], ['Landing', `${c.founded}, ${fmtInt(c.size.founders)} people${c.location.biome ? `, ${c.location.biome.toLowerCase()} at ${c.location.elevationM} m` : ''}`],
    ['Mood', c.mood.toLowerCase()], ['Rule', c.ruleLabel], ['Layout', `${c.layout}; ${c.height}`], ['Chronic trouble', c.trouble], ['Security', c.security], ['Technology', `TL${c.technology.landing} at landing, TL${c.technology.today} now`],
    ['Supply', c.economy.selfSufficient ? `self-sufficient since ${c.economy.selfSufficient}` : c.economy.dependsOnPatron ? 'still depends on its patron’s shipments' : ''],
    ['What happened', c.events.length ? c.events.map((e) => `${e.year} ${e.kind.toLowerCase()}`).join('; ') : 'nothing recorded'],
  ]),
  h('h3', c.works ? `Outpost record, ${fmtInt(b.people)} people` : `Outpost record at landing, ${fmtInt(b.people)} people`),
  kv(works.facilities.map((f) => [f.name, f.count > 1 ? `× ${f.count}` : '1'])),
  kv([['Housing', `${fmtInt(b.housing)} places`], ['Fed from its own gardens and fields', `${fmtInt(b.fed)} people`], ['Staff', fmtInt(b.staff)], ['Power', `${b.powerSupply} supplied, ${b.powerUse} used`],
    ['Workspace to spare', b.workspace], ['Built at', `${fmtCompact(b.built)} cr`], ['Upkeep', `${fmtCompact(b.upkeepPerYear)} cr a year`], ['Payroll', `${fmtCompact(b.payrollPerMonth)} cr a month`],
    ['Cargo to ship in', `${b.cargoTonsPerMonth} t a month`], ['Earns', b.find ? `${fmtCompact(b.earnsPerMonth)} cr a month from ${b.find} finds` : 'nothing to sell from the ground']])];
}

/** The ground a town covers, for a caption. */
export const cityArea = (plan) => { const km2 = plan.footprint.area / 1e6; return `${km2 < 10 ? km2.toFixed(1) : fmtInt(km2)} km²`; };

const PAGES = ['Overview', 'Map', 'Places', 'Region', 'Community', 'Economy', 'History', 'Campaign', 'Data'];
let page = 'Overview', map, view, content, railEl, inspEl, nav, playTimer = null;
const ui = { profile: '', mode: 'Quick', history: '', seed: '', guided: {}, modules: {} };

export function initSettlementView() {
  view = $('#view-settlement');
  nav = h('div', { class: 'toolbar', id: 'stNav' });
  content = h('div', { style: { flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden' } });
  view.append(nav, content);
  railEl = h('div', { class: 'rail-ctl', dataset: { for: 'settlement' }, id: 'rail-settlement' });
  $('#railBody').append(railEl);
  inspEl = h('div', { class: 'insp', dataset: { for: 'settlement' }, id: 'insp-settlement' });
  $('#inspBody').append(inspEl);
  for (const ev of ['select', 'world', 'sector']) bus.on(ev, () => { renderRail(); if (app.view === 'settlement') render(); });
  bus.on('viewshown', (v) => { if (v === 'settlement') { renderRail(); render(); } });
  bus.on('cmd:opensettlement', (key) => { app.settlementKey = key; setView('settlement'); });
  bus.on('theme', () => map?.invalidate());
  renderRail(); render();
}

/* ---------- entries ---------- */

const current = () => app.settlements.find((s) => s.key === app.settlementKey) ?? null;

function build(entry) {
  const world = worldOf(entry.worldId), W = simulated(entry.worldId);
  if (!world) throw new Error('that settlement\'s world is no longer in the sector');
  const town = entry.townId !== null && entry.townId !== undefined && W ? W.cities[entry.townId] : null;
  entry.S = generateSettlement({ world, planet: W, town, seed: entry.input.seed, planSeed: entry.input.planSeed, profile: entry.input.profile, overrides: entry.input.overrides, locked: entry.input.locked, modules: entry.input.modules, history: entry.input.history });
  entry.plan = null;
  entry.ctx = { W, town, world };
  return entry;
}

function ensurePlan(entry) {
  if (!entry.plan) {
    const t = performance.now();
    entry.plan = generatePlan(entry.S, entry.ctx);
    status(`plan built in ${Math.round(performance.now() - t)} ms`);
  }
  return entry.plan;
}

/** The settlement standing for a planet town, if it has been made on the world as now simulated. */
export function townEntry(worldId, townId) {
  const entry = app.settlements.find((s) => s.worldId === worldId && s.townId === townId);
  return entry?.plan && entry.ctx.W === simulated(worldId) ? entry : null;
}

/** Make a planet town's settlement and plan, without changing view (the surface map builds the towns it comes to). */
export function makeTown(worldId, townId) {
  let entry = app.settlements.find((s) => s.worldId === worldId && s.townId === townId);
  const W = simulated(worldId), town = W?.cities[townId];
  if (!town) return null;
  if (!entry) {
    entry = { key: `${worldId}#${townId}`, worldId, townId, input: { seed: `${W.params.seed}:${town.name}`, overrides: {}, locked: [], history: '' }, undo: [], redo: [] };
    app.settlements.push(build(entry));
  } else if (entry.ctx.W !== W) build(entry); // the world has been simulated again since
  ensurePlan(entry);
  return entry;
}

export function openSettlementForTown(worldId, townId) {
  let entry = app.settlements.find((s) => s.worldId === worldId && s.townId === townId);
  if (!entry) {
    const W = simulated(worldId), town = W.cities[townId];
    entry = { key: `${worldId}#${townId}`, worldId, townId, input: { seed: `${W.params.seed}:${town.name}`, overrides: {}, locked: [], history: '' }, undo: [], redo: [] };
    app.settlements.push(build(entry));
  }
  app.settlementKey = entry.key; page = 'Overview';
  selectWorld(worldId);
  setView('settlement');
  bus.emit('select');
}

function newSession() {
  const w = currentWorld(); if (!w) return;
  const key = `${w.id}#new${Date.now() % 100000}`;
  const seed = ui.seed || Math.random().toString(36).slice(2, 8);
  const entry = { key, worldId: w.id, townId: null, input: { seed, profile: ui.profile || undefined, overrides: guidedOverrides(), locked: [], modules: ui.modules, history: ui.history }, undo: [], redo: [] };
  app.settlements.push(build(entry));
  app.settlementKey = key; page = 'Overview';
  renderRail(); render();
}

function regenerate(push = true) {
  const e = current(); if (!e) return;
  if (push) { e.undo.push(JSON.stringify(e.input)); e.redo = []; }
  build(e); renderRail(); render();
}

function guidedOverrides() {
  if (ui.mode === 'Quick') return {};
  const o = {};
  for (const [k, v] of Object.entries(ui.guided)) if (v !== '' && v !== undefined) o[k] = v;
  return o;
}

/** Read a vault Settlement note into generator input. */
function noteInput(note) {
  const fm = note.fm, get = (k) => asList(fm[`settlement${k}`])[0];
  const worldName = baseOf(asList(fm.settlementPlanet)[0] ?? '');
  const w = (app.sector.systems.flatMap((s) => s.worlds)).find((x) => x.name.toLowerCase() === worldName.replace(/ planet$/, '') || x.record?.file?.toLowerCase() === worldName);
  if (!w) return null;
  const o = { __source: {} }, map = { Class: 'class', Population: 'population', Status: 'status', Mood: 'mood', Government: 'government', SiteType: 'site', Founded: 'founded', FoundingReason: 'foundingReason', Origin: 'origin' };
  for (const [k, prop] of Object.entries(map)) { const v = get(k); if (v !== undefined && v !== '') { o[prop] = k === 'Population' || k === 'Founded' ? +String(v).replace(/,/g, '') : v; o.__source[prop] = 'note'; } }
  // a note can fix the history itself ("YEAR: Name (cause)" per line), require or forbid features, and name the leader
  const events = asList(fm.settlementHistoricalEvents).map((x) => /^\s*(\d{1,5})\s*:\s*(.+?)(?:\s*\((.*)\))?\s*$/.exec(String(x))).filter(Boolean)
    .map((m) => ({ year: +m[1], name: m[2], cat: 'note', cause: m[3] ?? '', source: 'note' }));
  if (events.length) { o.events = events; o.__source.events = 'note'; }
  for (const [k, prop] of [['RequiredFeatures', 'requiredFeatures'], ['ExcludedFeatures', 'excludedFeatures'], ['Leader', 'leader']]) {
    const v = asList(fm[`settlement${k}`]).map((x) => baseOf(x) || String(x));
    if (v.length) { o[prop] = prop === 'leader' ? v[0] : v; o.__source[prop] = 'note'; }
  }
  const input = { seed: get('Seed') ?? note.name, profile: get('Profile'), overrides: o, locked: asList(fm.settlementLockedProperties), history: get('SimulationInterval') ?? '' };
  if (get('MapSeed')) input.planSeed = get('MapSeed');
  return { worldId: w.id, input, name: note.name };
}

function openNote(note) {
  const ni = noteInput(note);
  if (!ni) { toast('That note\'s planet is not in the sector', note.name, 'warn'); return; }
  let entry = app.settlements.find((s) => s.key === `note:${note.path}`);
  if (!entry) { entry = { key: `note:${note.path}`, worldId: ni.worldId, townId: null, input: ni.input, undo: [], redo: [] }; app.settlements.push(build(entry)); }
  app.settlementKey = entry.key; selectWorld(ni.worldId); setView('settlement');
}

/* ---------- rail ---------- */

function renderRail() {
  const w = currentWorld(), W = w ? simulated(w.id) : null, e = current();
  const towns = W ? W.aliveCities : [];
  const list = [];
  if (W) {
    list.push(h('details', { open: true }, h('summary', `Towns of ${w.name} (${towns.length})`), h('div', { class: 'body' }, towns.slice(0, 80).map((c) => h('div', { class: `wld${app.settlementKey === `${w.id}#${c.id}` ? ' sel' : ''}`, style: { padding: '3px 4px', cursor: 'pointer', display: 'flex', gap: '8px' }, onclick: () => openSettlementForTown(w.id, c.id) }, h('span', c.name), h('span', { class: 'faint mono', style: { marginLeft: 'auto' } }, fmtCompact(c.pop)))))));
  } else if (w) list.push(h('p', { class: 'small dim' }, `Simulate ${w.name} to list its towns. A settlement on an unsimulated planet has no real ground.`), h('button', { class: 'btn sm', onclick: () => simulateWorld(w.id) }, 'Simulate'));
  const mine = app.settlements.filter((s) => !s.key.includes('#') || s.key.includes('#new') || s.key.startsWith('note:'));
  if (mine.length) list.push(h('details', { open: true }, h('summary', `Session and note settlements (${mine.length})`), h('div', { class: 'body' }, mine.map((s) => h('div', { class: `wld${app.settlementKey === s.key ? ' sel' : ''}`, style: { padding: '3px 4px', cursor: 'pointer' }, onclick: () => { app.settlementKey = s.key; renderRail(); render(); } }, `${s.S.name} `, h('span', { class: 'faint small' }, s.S.class))))));
  const notes = app.sector?.settlementNotes ?? [];
  if (notes.length) list.push(h('details', h('summary', `Vault settlement notes (${notes.length})`), h('div', { class: 'body' }, notes.map((n) => h('div', { style: { padding: '3px 4px', cursor: 'pointer' }, onclick: () => openNote(n) }, n.name)))));

  const sel = (opts, value, on) => h('select', { onchange: (ev) => on(ev.target.value) }, opts.map(([v, n]) => h('option', { value: v, selected: v === value }, n)));
  const guidedField = (label, key, opts) => h('label', { class: 'field' }, label, sel([['', 'Automatic'], ...opts.map((o) => [o, o])], ui.guided[key] ?? '', (v) => { ui.guided[key] = v; }));
  clear(railEl,
    h('div', { class: 'pane' }, h('div', { class: 'pane-title' }, h('span', 'Settlements'), h('span', { class: 'aside' }, w?.name ?? '')), ...list,
      h('div', { class: 'row', style: { marginTop: '8px' } }, h('button', { class: 'btn primary', onclick: newSession, disabled: !w }, `New on ${w?.name ?? 'a world'}`))),
    h('div', { class: 'pane' }, h('div', { class: 'pane-title' }, h('span', 'Generation')),
      h('label', { class: 'field', title: 'Which Without Number assumptions apply' }, 'Profile', sel([['', 'Automatic'], ...Object.entries(D.PROFILES).map(([k, p]) => [k, p.label])], ui.profile, (v) => { ui.profile = v; renderRail(); })),
      ui.profile === 'Hybrid' ? h('div', { class: 'tags' }, D.MODULES.map(([k, n]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: ui.modules[k] ?? D.PROFILES.Hybrid.modules[k], onchange: (ev) => { ui.modules[k] = ev.target.checked; } }), n))) : null,
      h('label', { class: 'field', title: 'Quick: profile and seed only. Guided: also the choices below. Custom: also edit any property in the Data page.' }, 'Mode', sel(['Quick', 'Guided', 'Custom'].map((m) => [m, m]), ui.mode, (v) => { ui.mode = v; renderRail(); })),
      h('label', { class: 'field' }, 'Seed', h('div', { class: 'row tight', style: { flexWrap: 'nowrap' } }, h('input', { type: 'text', value: ui.seed, placeholder: e?.input.seed ?? 'random', onchange: (ev) => { ui.seed = ev.target.value; } }), h('button', { class: 'btn', onclick: () => { ui.seed = Math.random().toString(36).slice(2, 8); renderRail(); } }, '⟳'))),
      ui.mode !== 'Quick' ? h('div', guidedField('Class', 'class', D.CLASSES.map((c) => c.n)), guidedField('Founding reason', 'foundingReason', D.FOUNDING.map((f) => f.n)), guidedField('Government', 'government', D.GOVERNMENTS.map((g) => g.n)), guidedField('Site', 'site', D.SITE_TYPES), guidedField('Mood', 'mood', D.MOODS.map((m) => m.n)), guidedField('Status', 'status', D.STATUS), guidedField('Origin', 'origin', D.ORIGINS)) : null,
      h('label', { class: 'field' }, 'History', sel([['', 'Automatic'], ...Object.keys(D.SIM_INTERVALS).map((k) => [k, k])], ui.history, (v) => { ui.history = v; })),
      h('div', { class: 'row' }, h('button', { class: 'btn primary big', disabled: !w, onclick: () => { if (e && e.worldId === w.id) { e.input.seed = ui.seed || e.input.seed; e.input.profile = ui.profile || undefined; e.input.history = ui.history; e.input.modules = ui.modules; e.input.overrides = { ...e.input.overrides, ...guidedOverrides() }; regenerate(); } else newSession(); } }, 'Generate')),
      h('div', { class: 'row' }, h('button', { class: 'btn sm', disabled: !e?.undo.length, onclick: () => stepHistory(-1) }, 'Undo'), h('button', { class: 'btn sm', disabled: !e?.redo.length, onclick: () => stepHistory(1) }, 'Redo'), h('button', { class: 'btn sm', disabled: !e, onclick: () => { e.input.overrides = {}; e.input.locked = []; regenerate(); } }, 'Reset'))),
    h('div', { class: 'pane' }, h('div', { class: 'pane-title' }, h('span', 'Copy out')),
      h('div', { class: 'row' }, ...[['YAML', () => toYaml(e.S)], ['YAML + sources', () => toYaml(e.S, true)], ['Markdown', () => toMarkdown(e.S)]].map(([l, f]) => h('button', { class: 'btn sm', disabled: !e, onclick: async () => { (await copyText(f())) ? toast(`Copied ${l}`) : download(`${e.S.name}.${l === 'Markdown' ? 'md' : 'yaml'}`, f()); } }, l))),
      h('p', { class: 'faint small' }, 'Read-only: nothing is written to the vault. Copy what you want to keep and paste it into Obsidian yourself.')));
}

function stepHistory(dir) {
  const e = current(); if (!e) return;
  if (dir < 0 && e.undo.length) { e.redo.push(JSON.stringify(e.input)); e.input = JSON.parse(e.undo.pop()); }
  else if (dir > 0 && e.redo.length) { e.undo.push(JSON.stringify(e.input)); e.input = JSON.parse(e.redo.pop()); }
  regenerate(false);
}

/* ---------- pages ---------- */

function render() {
  clearInterval(playTimer); playTimer = null;
  const e = current();
  clear(nav, ...PAGES.map((p) => h('button', { class: `btn sm${p === page ? ' primary' : ''}`, disabled: !e, onclick: () => { page = p; render(); } }, p)), h('span', { class: 'sep' }), e ? h('span', { class: 'dim' }, `${e.S.name} · ${e.S.class} · ${fmtInt(e.S.pop)} people`) : null);
  clear(content);
  clear(inspEl);
  if (!e) {
    content.append(h('div', { class: 'empty' }, h('pre', ' .------------------------------.\n |   NO SETTLEMENT SELECTED     |\n \'------------------------------\''), h('p', 'Open a town of the simulated planet, or start a new settlement.'), h('button', { class: 'btn primary', onclick: newSession }, 'New settlement')));
    inspEl.append(h('p', { class: 'dim', style: { padding: '14px' } }, 'Click the map once a settlement is open to inspect a district, block, building, gate or place.'));
    return;
  }
  const S = e.S;
  if (page !== 'Map') summaryInspector(S);
  ({ Overview: overview, Map: mapPage, Places: places, Region: region, Community: community, Economy: economy, History: history, Campaign: campaign, Data: data })[page](e, S);
}

const sheet = (...c) => h('div', { class: 'doc', style: { position: 'absolute', inset: 0, overflow: 'auto' } }, h('div', { class: 'sheet', style: { maxWidth: '860px' } }, ...c));
const src = (S, k) => (S.src[k] && S.src[k] !== 'generated' ? h('span', { class: `badge ${S.src[k]}`, title: sourceText(S.src[k]) }, S.src[k]) : null);
const sourceText = (s) => ({ edited: 'You changed this in the session', note: 'From the settlement note', inherited: 'Inherited from the planet, system or faction notes', derived: 'Derived from other values', generated: 'Generated from the seed' }[s] ?? s);

/** The inspector's default content for the pages that are not the map: the settlement at a glance. */
function summaryInspector(S) {
  clear(inspEl,
    h('h1', S.name), h('div', { class: 'sub' }, `${S.class} · ${fmtInt(S.pop)} people`),
    kv([['Government', S.government], ['Site', S.site], ['Founded', String(S.founded)], ['Trend', S.trend ?? ''], ['Mood', S.mood], ['Exports', S.exports.join(', ')], ['Imports', S.imports.join(', ')]]),
    h('div', { class: 'tags' }, S.themes.slice(0, 8).map((t) => h('span', { class: 'tag' }, t))),
    S.checks.map((c) => h('div', { class: `note ${c.level === 'warning' ? 'warn' : ''}` }, c.text)),
    h('p', { class: 'faint small' }, 'Open the Map page and click to inspect a district, block, building, gate or place.'));
}

function overview(e, S) {
  const W = e.ctx.W;
  content.append(sheet(
    h('h1', S.name), h('p', { class: 'dim' }, `${S.class} on ${S.world}${S.culture ? ` · ${S.culture}` : ''} · ${D.PROFILES[S.profile]?.label ?? S.profile}`),
    h('div', { class: 'statgrid' }, ...[[fmtCompact(S.pop), 'people'], [S.age, 'years old'], [S.districts.length, 'districts'], [S.facilities.length, 'facilities'], [S.trend ?? '—', 'trend'], [S.scale, 'scale']].map(([v, l]) => h('div', { class: 'stat' }, h('b', String(v)), h('span', l)))),
    S.checks.map((c) => h('div', { class: `note ${c.level === 'warning' ? 'warn' : ''}` }, c.text)),
    h('h2', 'Why it exists'), h('p', S.purpose, ' ', src(S, 'foundingReason')), kv([['Founding reason', S.foundingReason], ['Origin', S.origin], ['Patron', S.patron], ['Founded', `${S.founded} (${S.age} years ago)`]]),
    h('h2', 'Character'), kv([['Government', h('span', S.government, ' ', src(S, 'government'))], ['Leader', S.leaderTitle], ['Legitimacy', S.legitimacy], ['Enforcement', S.enforcement], ['Mood', S.mood], ['Status', h('span', S.status, ' ', src(S, 'status'))], ['Wealth', `${Math.round(S.wealth * 100)}%`], ['Dependence on outside', `${Math.round(S.dependence * 100)}%`]]),
    h('div', { class: 'tags' }, S.tags.map((t) => h('span', { class: `tag`, title: t.summary }, t.name))),
    h('h2', 'Site'), kv([['Type', h('span', S.site, ' ', src(S, 'site'))], S.siteDetail ? ['Ground', `${S.siteDetail.elevation} m, ${S.siteDetail.annualTempC} °C, ${S.siteDetail.rainfallMm} mm rain a year`] : ['Ground', 'not simulated'], S.siteDetail?.hazards?.length ? ['Hazards', S.siteDetail.hazards.join(', ')] : null].filter(Boolean)),
    h('h2', 'Infrastructure'), kv([['Transport', S.infrastructure.transport.join(', ')], ['Power', S.infrastructure.power.join(', ')], ['Water', S.infrastructure.water.join(', ')], ['Critical systems', S.critical.join(', ')]]),
    S.colony ? colonySection(S.colony) : null,
    // known once the town has been planned
    e.plan?.homes ? [h('h2', 'Buildings'), kv([['Built with', e.plan.fabric.summary], ['Homes', `${fmtInt(e.plan.homes.households)} households of about ${e.plan.homes.size} people`], ['Doubled up', e.plan.homes.crowded ? `${fmtInt(e.plan.homes.crowded)} households, for want of room` : ''], ['Without a home', e.plan.homes.unhoused ? `${fmtInt(e.plan.homes.unhoused)} households` : '']])] : null,
    h('h2', 'Outlook'), h('p', `The settlement is ${S.trend?.toLowerCase() ?? 'stable'}. ${S.problems[0] ? `The most pressing trouble: ${S.problems[0].text.toLowerCase()}.` : ''}`),
    W ? null : h('div', { class: 'note' }, 'The planet has not been simulated, so the map and the site details are synthetic until it is.')));
}

function mapPage(e, S) {
  const plan = ensurePlan(e);
  // a town that stands on a planet has no map of its own: it is shown where it is, on the surface map
  if (e.ctx.W && e.ctx.town && !plan.schematic) {
    page = 'Overview';
    bus.emit('cmd:showtown', { worldId: e.worldId, townId: e.ctx.town.id });
    return;
  }
  const canvas = h('canvas', { class: 'grab', style: { position: 'absolute', inset: 0, width: '100%', height: '100%' } });
  const ctl = h('div', { class: 'floatpanel', style: { top: '10px', left: '10px', width: '230px' } });
  const tl = S.founded, now = S.year;
  const yearOut = h('b', String(now));
  const slider = h('input', { type: 'range', style: { flex: 1, minWidth: 0 }, min: tl, max: now, step: 1, value: now, oninput: () => { map.year = +slider.value; yearOut.textContent = slider.value; map.invalidate(); renderPop(); } });
  const popOut = h('div', { class: 'small dim' });
  const renderPop = () => { popOut.textContent = `${fmtInt(popAt(S, +slider.value))} people`; };
  const play = h('button', { class: 'btn sm', onclick: () => { if (playTimer) { clearInterval(playTimer); playTimer = null; play.textContent = '▶'; return; } play.textContent = '❚❚'; if (+slider.value >= now) slider.value = tl; playTimer = setInterval(() => { slider.value = Math.min(now, +slider.value + Math.max(1, Math.round((now - tl) / 140))); slider.dispatchEvent(new Event('input')); if (+slider.value >= now) { clearInterval(playTimer); playTimer = null; play.textContent = '▶'; } }, 60); } }, '▶');
  const layerToggle = (k, n) => h('label', { class: 'check', style: { margin: '0 0 3px' } }, h('input', { type: 'checkbox', checked: map?.layers.has(k) ?? true, onchange: (ev) => { ev.target.checked ? map.layers.add(k) : map.layers.delete(k); map.invalidate(); } }), n);
  content.append(canvas);
  map = new SettlementMap(canvas, { onHover: (hit) => hover(hit, e), onClick: (hit) => { map.selected = hit?.type && hit.type !== 'ground' ? hit : null; map.invalidate(); inspect(hit, e); } });
  new ResizeObserver(() => map.resize()).observe(canvas);
  map.setPlan(plan, S, e.ctx.W && e.ctx.town ? { W: e.ctx.W, town: e.ctx.town } : null); map.resize();
  ctl.append(h('div', { class: 'pane-title' }, h('span', 'Map'), h('span', { class: 'aside' }, plan.cropped ? `centre of ${cityArea(plan)}` : `${(plan.width / 1000).toFixed(1)} km wide`)),
    h('label', { class: 'field' }, 'Fill', h('select', { onchange: (ev) => { map.fill = ev.target.value; map.invalidate(); renderKey(); } }, FILLS.map(([k, n]) => h('option', { value: k }, n)))),
    h('div', layerToggle('buildings', 'Buildings'), layerToggle('streets', 'Streets'), layerToggle('lots', 'Lots'), layerToggle('sites', 'Ports, fields and stations'), layerToggle('wall', 'Walls'), layerToggle('fields', 'Fields'), layerToggle('labels', 'Labels'), layerToggle('places', 'Places'), e.ctx.W && e.ctx.town ? layerToggle('hexes', 'Hex grid') : null),
    h('div', { class: 'small dim', style: { margin: '6px 0 2px' } }, 'Timeline ', yearOut), h('div', { class: 'row tight', style: { flexWrap: 'nowrap' } }, play, slider), popOut,
    h('div', { class: 'row tight' }, h('button', { class: 'btn sm', onclick: () => map.fit() }, 'Fit'), h('button', { class: 'btn sm', onclick: () => canvas.toBlob((b) => { const u = URL.createObjectURL(b); const a = h('a', { href: u, download: `${S.name}.png` }); document.body.append(a); a.click(); a.remove(); }) }, 'PNG'), h('button', { class: 'btn sm', onclick: () => { e.input.seed = `${e.input.seed.split('~')[0]}~${Math.random().toString(36).slice(2, 5)}`; regenerate(); } }, 'New map')));
  const key = h('div', { class: 'legend' });
  const renderKey = () => { clear(key, h('b', FILLS.find(([k]) => k === map.fill)?.[1] ?? ''), ...(map.fill === 'district' ? S.districts.map((d) => h('div', { class: 'sw' }, h('i', { style: { background: districtColor(d.id) } }), d.name)) : []), plan.cropped ? h('div', { class: 'faint small' }, `The centre of a city covering ${cityArea(plan)}.`) : null); };
  content.append(ctl, key); renderKey(); renderPop();
  clear(inspEl, h('p', { class: 'dim' }, 'Click the map to inspect a district, block, building, gate or place.'));
}

function hover(hit, e) {
  if (!hit) return;
  const p = e.plan, S = e.S;
  if (hit.type === 'building') { const b = p.buildings[hit.index]; status(`${b.name ?? b.shape ?? b.use} · ${b.storeys} storey(s) · ${b.mat} · built ${b.built}`); }
  else if (hit.type === 'block') { const b = p.blocks[hit.index]; status(`${S.districts[b.district].name} · ${b.use} block · ${fmtInt(b.area)} m²`); }
  else if (hit.type === 'street') status(p.streets[hit.index].name);
  else if (hit.type === 'ground') status(`${hit.water ? 'water' : 'ground'} · ${Math.round(hit.elev)} m above the water${hit.hex ? ` · ${hit.hex}` : ''}`);
}

/** Describe a part of a town (a building, block, street, gate or place) in an inspector panel. */
export function inspectTownPart(hit, e, target) { inspect(hit, e, target); }

function inspect(hit, e, target = inspEl) {
  const p = e.plan, S = e.S;
  clear(target);
  const inspEl = target; // the surface map's inspector or this view's
  if (!hit) { inspEl.append(h('p', { class: 'dim' }, 'Click the map to inspect a district, block, building, gate or place.')); return; }
  if (hit.type === 'building') {
    const b = p.buildings[hit.index], d = S.districts[b.district], site = b.site ? p.sites?.[b.siteId] : null, area = b.area ?? b.w * b.h;
    const facility = b.facility ? S.facilities.find((f) => f.key === b.facility) : null;
    const type = b.shape ? b.shape.charAt(0).toUpperCase() + b.shape.slice(1) : `${b.use} building`;
    const roof = b.roof ? `${b.roofShape === 'flat' ? 'flat' : b.roofShape === 'dome' ? 'domed' : b.roofShape === 'hip' ? 'hipped' : b.roofShape === 'mono' ? 'single-pitch' : 'gabled'}, ${b.roof}` : '';
    const lot = b.lot !== undefined ? p.lots[b.lot] : null;
    inspEl.append(h('h1', b.name ?? type), h('div', { class: 'sub' }, `${site ? site.name : d?.name ?? ''} · ${b.storeys} storey${b.storeys > 1 ? 's' : ''}`),
      kv([['Address', b.number && b.street >= 0 ? `${b.number} ${p.streets[b.street]?.name ?? ''}` : ''], ['Type', type], ['Use', b.use],
        ['Lived in by', b.households ? `${fmtInt(b.households)} household${b.households > 1 ? 's' : ''}, ${fmtInt(b.residents)} people` : site ? 'workplace' : ''],
        ['Built for', b.households && b.rank ? RANK_NAMES[b.rank] : ''], ['Walls', b.mat], ['Roof', roof], ['Condition', b.condition], ['Built', String(b.built)],
        ['Footprint', `${fmtInt(area)} m²`], ['Floor area', `${fmtInt(b.floor ?? area * b.storeys)} m²`], ['Plot', lot ? `${Math.round(lot.w)} m of front, ${Math.round(lot.h)} m deep` : ''],
        ['Purpose', facility?.purpose ?? (b.business ? b.why : '')], ['Part of', site?.name ?? '']]),
      ...(site || !b.type || NO_ROOMS.has(b.type) ? [] : [floorPlanOf(b)]));
  } else if (hit.type === 'block') {
    const b = p.blocks[hit.index], d = S.districts[b.district], n = p.buildings.filter((x) => x.block === b.id);
    inspEl.append(h('h1', `${d.name} block ${b.id}`), h('div', { class: 'sub' }, `${b.use} · ${d.type}`), kv([['Bounded by', (b.streets ?? []).map((id) => p.streets[id]?.name).filter(Boolean).slice(0, 6).join(', ')], ['Area', `${fmtInt(b.area)} m²`], ['Buildings', String(n.length)], ['People', fmtInt(n.reduce((a, x) => a + x.residents, 0))], ['Built from', String(b.firstBuilt ?? b.built)], b.scar ? ['Scar', `${b.scar.kind} in ${b.scar.year}${b.ruined ? ', still empty' : `, rebuilt ${b.built}`}`] : null, ['Wealth', `${Math.round(b.wealth * 100)}%`], ['Density', `${Math.round(b.density * 100)}%`], ['Open ground', b.open ? 'yes (square, close or park)' : '']].filter(Boolean)));
  } else if (hit.type === 'street') {
    const s = p.streets[hit.index];
    inspEl.append(h('h1', s.name), h('div', { class: 'sub' }, s.rail ? (s.rail === 'maglev' ? 'maglev guideway' : 'railway, on its own right of way') : ['', 'lane', 'street', 'road'][s.cls]), kv([['Kind', s.stepped ? 'stepped lane (too steep for carts)' : ''], ['Width', `${s.width.toFixed(1)} m`], ['Length', `${fmtInt(s.pts.reduce((a, q, i) => a + (i ? Math.hypot(q[0] - s.pts[i - 1][0], q[1] - s.pts[i - 1][1]) : 0), 0))} m`], ['First cut', String(Math.round(s.built))], ['Leads', s.label ?? '']]));
  } else if (hit.type === 'gate') inspEl.append(h('h1', hit.gate.name), h('div', { class: 'sub' }, `in the ${p.wall.kind}`), kv([['Road', hit.gate.road]]));
  else if (hit.type === 'place') { const pl = p.places[hit.index], f = S.facilities.find((x) => x.key === pl.key), site = pl.site !== undefined ? p.sites?.[pl.site] : null; inspEl.append(h('h1', pl.name), h('div', { class: 'sub' }, site ? `${site.name} · ${site.type}` : f?.category ?? ''), kv([['Purpose', f?.purpose], ['Condition', f?.condition], ['Access', f?.access], ['Critical for', f?.critical], ...Object.entries(site?.stats ?? {}).map(([k, v]) => [k.replace(/([A-Z])/g, ' $1').toLowerCase(), fmtInt(v)])])); }
  else if (hit.type === 'district') { const d = S.districts[hit.district]; inspEl.append(h('h1', d.name), kv([['Type', d.type], ['People', fmtInt(d.pop)], ['Wealth', `${Math.round(d.wealth * 100)}%`]])); }
  else inspEl.append(h('h1', hit.water ? 'Water' : 'Open ground'), h('div', { class: 'sub' }, `${Math.round(hit.elev)} m above the datum`));
}

const RANK_NAMES = { elite: 'the leading families', middle: 'merchants and officials', craft: 'craft households', labour: 'working households', poor: 'the poor', clergy: 'clergy', farm: 'farming households', military: 'soldiers' };
/** What has no rooms to show. */
const NO_ROOMS = new Set(['well', 'ruin', 'mast', 'pens', 'scrapyard', 'fuel', 'windmill', 'arena']);

/** The floor plans of a building, storey by storey, the street at the foot of each. */
function floorPlanOf(b) {
  const plan = floorPlans(b), W = 240, k = Math.min(W / plan.w, 200 / plan.h), w = plan.w * k, h2 = plan.h * k;
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const draw = (storey, i) => {
    const rooms = storey.rooms.map((r) => {
      const x = r.x * k, y = h2 - (r.y + r.h) * k, fits = r.w * k > r.name.length * 4.6 + 4 && r.h * k > 12;
      return `<rect x="${x}" y="${y}" width="${r.w * k}" height="${r.h * k}" fill="none" stroke="currentColor" stroke-width="1"><title>${esc(r.name)}: ${(r.w * r.h).toFixed(1)} m²</title></rect>${fits ? `<text x="${x + 4}" y="${y + 11}" font-size="8.5" fill="currentColor">${esc(r.name)}</text>` : ''}`;
    }).join('');
    const door = i === 0 ? `<path d="M${w / 2 - 8} ${h2} h16" stroke="var(--panel)" stroke-width="4"/><path d="M${w / 2 - 8} ${h2} a16 16 0 0 1 16 -16 v16" fill="none" stroke="var(--accent)"/>` : '';
    return `<div class="faint small" style="margin-top:8px">${esc(storey.name)}</div><svg viewBox="-3 -3 ${w + 6} ${h2 + 6}" style="width:100%;max-width:${W + 20}px;color:var(--text-dim)"><rect x="0" y="0" width="${w}" height="${h2}" fill="none" stroke="var(--accent)" stroke-width="2.5"/>${rooms}${door}</svg>`;
  };
  return h('div', { html: `<div class="faint small" style="margin-top:10px">Main range, ${plan.w.toFixed(1)} × ${plan.h.toFixed(1)} m; the street is at the foot.</div>${plan.storeys.map(draw).join('')}` });
}

/** The country around the settlement: the planet's own towns, ruins, roads and rivers within reach, with distance and bearing. */
function region(e, S) {
  const { W, town } = e.ctx;
  if (!W || !town) { content.append(sheet(h('h1', 'Region'), h('div', { class: 'note' }, 'The region is drawn from a simulated planet and one of its towns. Simulate the planet and open one of its towns.'))); return; }
  regionPage(content, inspEl, e, S);
}

function places(e, S) {
  const works = ensurePlan(e).works ?? { neighbourhoods: [], utilities: [] };
  content.append(sheet(h('h1', 'Places'),
    works.neighbourhoods.length ? [h('h2', 'Neighbourhoods'), h('p', { class: 'small dim' }, 'Districts split into the places people call home. Click a row’s block colours on the map with the Neighbourhoods fill.'),
      h('table', { class: 't' }, h('thead', h('tr', ['Neighbourhood', 'District', 'People', 'Standing', 'Empty', 'Character and current issue'].map((x, i) => h('th', { class: i === 2 || i === 4 ? 'r' : '' }, x)))), h('tbody', works.neighbourhoods.map((n) => h('tr', h('td', h('b', n.name)), h('td', S.districts[n.district].name), h('td', { class: 'r' }, fmtInt(n.residents)), h('td', n.standing), h('td', { class: 'r' }, `${Math.round(n.emptyShare * 100)}%`), h('td', { class: 'small' }, `${n.character}; ${n.openness}. Now: ${n.issue}.${n.relations.length ? ` It ${n.relations.map((r) => r.text).join('; ')}.` : ''}`)))))] : null,
    works.utilities.length ? [h('h2', 'Utilities'),
      h('table', { class: 't' }, h('thead', h('tr', ['Network', 'Source', 'Reach', 'Depends on it', 'If it fails'].map((x) => h('th', x)))), h('tbody', works.utilities.map((u) => h('tr', h('td', h('b', u.name)), h('td', u.source), h('td', `${Math.round(u.peopleShare * 100)}% of people${u.note ? ` — ${u.note}` : ''}`), h('td', { class: 'small' }, u.dependants.map((d) => d.district).join(', ') || '—'), h('td', { class: 'small' }, u.ifItFails)))))] : null,
    h('h2', 'Districts'),
    h('table', { class: 't' }, h('thead', h('tr', ['District', 'Type', 'People', 'Wealth'].map((x) => h('th', x)))), h('tbody', S.districts.map((d) => h('tr', h('td', h('i', { style: { display: 'inline-block', width: '10px', height: '10px', borderRadius: '2px', marginRight: '7px', background: districtColor(d.id) } }), d.name), h('td', d.type), h('td', { class: 'r' }, fmtInt(d.pop)), h('td', { class: 'r' }, `${Math.round(d.wealth * 100)}%`))))),
    h('h2', 'Facilities and what depends on them'),
    h('table', { class: 't' }, h('thead', h('tr', ['Facility', 'Category', 'Condition', 'Critical for'].map((x) => h('th', x)))), h('tbody', S.facilities.map((f) => h('tr', h('td', f.name), h('td', f.category), h('td', f.condition), h('td', f.critical ?? '—'))))),
    h('h2', 'Single points of failure'), h('ul', S.critical.map((c) => h('li', `${c}: ${S.facilities.filter((f) => f.critical === c).map((f) => f.name).join(', ')} — if it fails, ${c === 'water' ? 'people sicken within days' : c === 'power' ? 'the machines stop and the nights are dark' : c === 'food' ? 'hunger follows within weeks' : c === 'air' ? 'the habitat is lethal within hours' : 'the settlement loses its ' + c}.`)))));
}

function community(e, S) {
  content.append(sheet(h('h1', 'Community'), h('h2', 'People'), S.people.map((p) => bar(p.group, p.share, 0.4, `${Math.round(p.share * 100)}%`)),
    h('h2', 'Factions'), h('table', { class: 't' }, h('tbody', S.factions.map((f) => h('tr', h('td', h('b', f.name)), h('td', f.kind), h('td', { class: 'r' }, `influence ${f.influence}`), h('td', { class: 'dim' }, `wants ${f.wants}`))))),
    S.externalFactions.length ? h('p', { class: 'small dim' }, `Beyond the settlement: ${S.externalFactions.join(', ')}.`) : null,
    h('h2', 'Notable people'), S.npcs.map((n) => h('div', { class: 'worldcard' }, h('h3', { style: { marginTop: 0 } }, n.name), h('div', { class: 'small dim' }, `${n.role}${n.faction ? ` · ${n.faction}` : ''}`), kv([['Wants', n.motive], ['Worried about', n.concern], ['Toward strangers', n.attitude], ['Has', n.resource]])))));
}

function economy(e, S) {
  content.append(sheet(h('h1', 'Economy'), h('h2', 'Livelihoods'), h('ul', S.industries.map((i) => h('li', i, S.industryWhy?.[i] ? h('span', { class: 'dim' }, ` · ${S.industryWhy[i]}`) : null))),
    h('h2', 'Trade'), kv([['Exports', S.exports.join(', ')], ['Imports', S.imports.join(', ')], ['Dependence', `${Math.round(S.dependence * 100)}% on supplies from outside`]]),
    h('p', { class: 'small dim' }, `Cargo types are the sector economy's own (${TRADE_TYPES.slice(0, 6).join(', ')}…), so these figures can be traded on the Markets view.`),
    h('h2', 'Dependencies'), h('ul', S.critical.map((c) => h('li', `${c}`)))));
}

function history(e, S) {
  content.append(sheet(h('h1', 'History'), S.popCurve ? sparkline(S.popCurve.map((p) => p[1]), { labels: [String(S.popCurve[0][0]), 'population', String(S.popCurve.at(-1)[0])], height: 70 }) : null,
    S.phases ? h('p', { class: 'small dim' }, S.phases.map((p) => `${p.from}: ${p.phase}`).join(' → ')) : null,
    h('table', { class: 't' }, h('thead', h('tr', ['Year', 'Event', 'Kind', 'Source'].map((x) => h('th', x)))), h('tbody', (S.events ?? []).map((ev) => h('tr', h('td', String(ev.year)), h('td', ev.name), h('td', { class: 'dim' }, ev.cat), h('td', { class: 'faint' }, ev.source ?? ''))))),
    h('p', { class: 'faint small' }, `History mode: ${S.historyMode}. Walls, bridges and levees are derived from the map, so they are not listed.`)));
}

function campaign(e, S) {
  content.append(sheet(h('h1', 'Campaign'), h('h2', 'Problems'), S.problems.map((p) => h('div', { class: 'worldcard' }, h('h3', { style: { marginTop: 0 } }, p.category), h('p', p.text), kv([['Likely cause', p.cause], ['Who is involved', p.stakeholders.join(', ')], ['If it goes wrong', p.consequence], ['Ways out', p.resolutions.join('; ')]]))),
    h('h2', 'Rumours'), h('ul', S.rumours.map((r) => h('li', r))), h('h2', 'Secrets'), h('ul', S.secrets.map((r) => h('li', r))),
    h('h2', 'Opportunities'), h('ul', S.opportunities.map((r) => h('li', r))), h('h2', 'Things worth having'), h('ul', S.things.map((r) => h('li', r)))));
}

function data(e, S) {
  const editable = ui.mode === 'Custom';
  const rows = [['name', 'Name'], ['class', 'Class'], ['population', 'Population'], ['founded', 'Founded'], ['status', 'Status'], ['mood', 'Mood'], ['government', 'Government'], ['site', 'Site'], ['foundingReason', 'Founding reason'], ['origin', 'Origin'], ['profile', 'Profile']];
  const opts = { class: D.CLASSES.map((c) => c.n), status: D.STATUS, mood: D.MOODS.map((m) => m.n), government: D.GOVERNMENTS.map((g) => g.n), site: D.SITE_TYPES, foundingReason: D.FOUNDING.map((f) => f.n), origin: D.ORIGINS, profile: Object.keys(D.PROFILES) };
  const cell = (k) => {
    if (!editable) return h('span', String(S[k] ?? ''));
    const apply = (v) => { e.input.overrides[k] = (k === 'population' || k === 'founded') ? +v : v; if (!e.input.locked.includes(k)) e.input.locked.push(k); regenerate(); };
    return opts[k] ? h('select', { onchange: (ev) => apply(ev.target.value) }, opts[k].map((o) => h('option', { value: o, selected: o === S[k] }, o))) : h('input', { type: k === 'population' || k === 'founded' ? 'number' : 'text', value: S[k], onchange: (ev) => apply(ev.target.value) });
  };
  content.append(sheet(h('h1', 'Data'), h('p', { class: 'dim' }, editable ? 'Custom mode: edit a value and it stays put when you regenerate.' : 'Switch the mode to Custom in the rail to edit values.'),
    h('table', { class: 't' }, h('thead', h('tr', ['Property', 'Value', 'Source', 'Locked'].map((x) => h('th', x)))), h('tbody', rows.map(([k, n]) => h('tr', h('td', n), h('td', cell(k)), h('td', h('span', { class: `badge ${S.src[k] ?? 'generated'}`, title: sourceText(S.src[k] ?? 'generated') }, S.src[k] ?? 'generated')), h('td', e.input.locked.includes(k) ? '🔒' : ''))))),
    h('h2', 'Checks'), S.checks.length ? S.checks.map((c) => h('div', { class: `note ${c.level === 'warning' ? 'warn' : ''}` }, c.text)) : h('p', 'No warnings.'),
    h('h2', 'YAML'), h('pre', { class: 'mono small', style: { overflow: 'auto', background: 'var(--bg-3)', padding: '10px', borderRadius: '6px' } }, toYaml(S, true))));
}
