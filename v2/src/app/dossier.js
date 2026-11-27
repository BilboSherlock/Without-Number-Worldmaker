/**
 * The world dossier: one structured document model (sections of paragraphs, key–value lists, tables and bullet lists) that is
 * rendered both to the page and to Markdown, so the two can never disagree. Also the Obsidian note and JSON exports.
 */
import { h } from './core.js';
import { fmtCompact, fmtInt } from '../kernel/math.js';
import { fmtLatLon } from '../kernel/hexgrid.js';
import { networkTotals, describeCrossings } from '../network/query.js';
import { byKey, ATMOSPHERE, TEMPERATURE, BIOSPHERE, POPULATION, TECH, tagByName } from '../data/swn.js';
import { BIOMES, KOPPEN, SOILS, ROCKS, DEPOSIT } from '../data/earth.js';
import { HAZARDS } from '../world/hazards.js';
import { SETTING_NAMES } from '../world/tectonics.js';
import { wwnByName } from '../world/wwn.js';
import { surfaceOf } from '../surface/field.js';

const pct = (v) => `${Math.round(v * 100)}%`;
const km2 = (v) => `${fmtCompact(v)} km²`;

/** Build the section model for a simulated world. */
export function buildDossier(W, world, sector) {
  const P = W.params, st = W.stats, g = W.grid;
  const S = [];
  const sec = (id, title, ...blocks) => S.push({ id, title, blocks: blocks.flat().filter(Boolean) });
  const p = (text) => ({ type: 'p', text });
  const kvs = (pairs) => ({ type: 'kv', pairs: pairs.filter((x) => x[1] !== undefined && x[1] !== null && x[1] !== '') });
  const table = (head, rows) => (rows.length ? { type: 'table', head, rows } : null);
  const list = (items) => (items.length ? { type: 'list', items } : null);
  const h3 = (text) => ({ type: 'h3', text });
  const atm = byKey(ATMOSPHERE, P.atmosphere), tmp = byKey(TEMPERATURE, P.temperature), bio = byKey(BIOSPHERE, P.biosphere), popRow = byKey(POPULATION, P.population), tl = byKey(TECH, P.tech);
  const live = W.polities.filter((x) => x.alive).sort((a, b) => b.pop - a.pop);
  const cities = W.aliveCities ?? [];
  const sys = sector?.systems.find((s) => s.id === world.systemId);

  sec('overview', 'Overview',
    p(`${P.name} is ${atm.breathable ? 'a world with a breathable atmosphere' : `a world whose air is ${atm.n.toLowerCase()}`}, ${tmp.n.toLowerCase()} and ${bio.n.toLowerCase()}. ${W.totalPop > 0 ? `About ${fmtCompact(W.totalPop)} people live here at ${tl.n} (${tl.note}).` : `Nobody lives here now (${W.collapsed ? `the colony collapsed in ${W.collapsed.year}: ${W.collapsed.cause}` : 'it is empty'}).`}`),
    kvs([['System', sys ? `${sys.name} (${sys.hex}), ${sys.star.name}` : ''], ['SWN profile', `${atm.n} · ${tmp.n} · ${bio.n} · ${popRow.n} · ${tl.n}`], ['World tags', P.tags.join(', ')], ['WWN tags', (P.wwnTags ?? []).join(', ')],
      ['Seed', P.seed], ['Radius', `${fmtInt(P.radius)} km (${st.gravity} × Earth's gravity, roughly)`], ['Day', `${Math.round(P.dayLength)} h`], ['Axial tilt', `${(P.tiltEff ?? P.tilt).toFixed(1)}°`], ['Tidally locked', P.tidalLock ? 'yes' : '']]),
    W.perilous?.impression ? p(W.perilous.impression) : null,
    ...(world.tags ?? []).map((t) => { const info = tagByName(t); return info ? p(`**${t}.** ${info.d}`) : null; }));
  if (world.record?.notes) sec('record', 'Sector record', p(world.record.notes));

  sec('physical', 'Physical world',
    kvs([['Land', `${pct(st.landFrac)} of the surface (${km2(st.landArea)})`], ['Highest point', `${fmtInt(st.maxH)} m`], ['Deepest point', P.hasOceans ? `${fmtInt(-st.minH)} m below sea level` : ''], ['Ice cover', pct(st.iceFrac)],
      ['Mean temperature', `${st.meanTemp.toFixed(1)} °C`], ['Land rainfall', `${fmtInt(st.landPrecip)} mm a year`], ['Forest', pct(st.forestFrac) + ' of the land'], ['Surface pressure', `${P.pressure.toFixed(2)} × Earth`],
      ['Tectonic plates', `${W.plates.length} (${W.plates.filter((x) => x.continental).length} continental)`]]),
    h3('Where the biomes lie'),
    table(['Biome', 'Share of land'], st.biomeShare.slice(0, 8).map((b) => [BIOMES[b.b].name, pct(b.f)])),
    h3('Named places'),
    table(['Feature', 'Name', 'Extent'], (W.features ?? []).filter((f) => ['Continent', 'Ocean', 'Sea', 'Mountains', 'Island'].includes(f.type)).slice(0, 14).map((f) => [f.type, f.name, f.area ? km2(f.area) : f.maxH ? `${fmtInt(f.maxH)} m` : ''])));

  sec('geology', 'Geology and resources',
    p(`Tectonic settings across the land: ${[...new Set(Array.from(W.setting).filter((_, i) => i % 7 === 0 && W.elev[i] > 0))].slice(0, 6).map((s) => SETTING_NAMES[s]).join(', ')}.`),
    h3('Deposits'),
    table(['Deposit', 'Where', 'Richness'], (W.deposits ?? []).sort((a, b) => b.richness - a.richness).slice(0, 18).map((d) => [DEPOSIT[d.type]?.name ?? d.name, fmtLatLon(...surfaceOf(W).cellLatLon(d.cell)), pct(Math.min(1, d.richness))])),
    h3('Soils'), p(`Dominant soil orders: ${topList(W.soil, SOILS, W, P).join(', ')}.`),
    h3('Bedrock'), p(`Dominant rocks: ${topList(W.rock, ROCKS, W, P).join(', ')}.`));

  sec('climate', 'Climate and life',
    p(`Köppen classes by land area: ${topList(W.koppen, KOPPEN.map((k) => ({ name: `${k.code} ${k.name}` })), W, P).join(', ')}.`),
    kvs([['Biosphere', bio.n], ['Native flora', P.biosphere === 'immiscible' || P.biosphere === 'hybrid' ? 'alien pigments, tinted by the star' : P.biosphere === 'microbial' ? 'rust-coloured microbial mats' : P.biosphere === 'none' ? 'none' : 'terran-compatible'],
      ['Climate zones', `ITCZ migrates between ${Math.min(...W.itcz).toFixed(0)}° and ${Math.max(...W.itcz).toFixed(0)}° latitude`], ['Circulation cell width', `${W.hadleyDeg.toFixed(0)}°`]]));

  sec('hazards', 'Natural hazards',
    table(['Hazard', 'Mean land exposure', 'Worst place'], HAZARDS.map((hz) => { let sum = 0, a = 0, worst = 0; for (let c = 0; c < g.N; c++) { if (!P.hasOceans || W.elev[c] > 0) { sum += W.hazard[hz.key][c] * g.area[c]; a += g.area[c]; if (W.hazard[hz.key][c] > W.hazard[hz.key][worst]) worst = c; } } return [hz.name, (sum / a).toFixed(2), fmtLatLon(...surfaceOf(W).cellLatLon(worst))]; })));

  sec('history', 'History',
    W.alienWorld ? p(`A civilisation of the ${W.cultures[0]?.name ?? 'native'} peoples has risen here over ${fmtInt(W.historyYears)} years.`) : p(`${W.patronName ? `The ${W.patronName} made planetfall in ${W.founded} as ${W.patron?.purpose}.` : ''} The survey opened ${W.survey?.sites ?? 0} charter sites; the last was founded in ${W.survey?.lastFounded ?? '—'}.`),
    h3('Chronicle'),
    list(W.history.filter((e) => !['disaster'].includes(e.type)).slice(0, 36).map((e) => `**${e.year}** — ${e.text}`)),
    W.ruins.length ? h3('Ruins') : null,
    table(['Ruin', 'Kind', 'Year', 'Cause'], W.ruins.slice(0, 12).map((r) => [r.name, r.kind, String(r.year), r.cause])));

  sec('people', 'Peoples and powers',
    h3('Polities'),
    table(['Polity', 'Government', 'Cities', 'People', 'Founded', 'Stability'], live.map((x) => [x.name, x.government, String(x.cities.length), fmtCompact(x.pop), String(x.founded), pct(x.stability)])),
    live.some((x) => x.courtTag) ? h3('Court tags') : null,
    list(live.filter((x) => x.courtTag).map((x) => `**${x.name}** — ${x.courtTag.name}: ${x.courtTag.summary}`)),
    h3('Cultures and faiths'),
    table(['Culture', 'Faith', 'Founded'], W.cultures.filter((c) => W.cities.some((x) => x.alive && x.culture === c.id)).map((c) => [c.name, `${c.religionName} (${c.religion.type})`, String(c.founded)])),
    W.wars.length ? h3('Wars') : null,
    table(['Years', 'Combatants', 'Cause', 'Outcome'], W.wars.slice(-10).map((w) => [`${w.start}–${w.end ?? 'ongoing'}`, `${W.polities[w.a]?.name} vs ${W.polities[w.b]?.name}`, w.cause, w.winner !== null && w.winner !== undefined ? `${W.polities[w.winner]?.name} won` : 'unresolved'])));

  sec('cities', 'Settlements',
    table(['Settlement', 'Polity', 'People', 'Founded', 'Roles'], cities.slice(0, 40).map((c) => [c.name, W.polities[c.polity]?.name ?? '—', fmtCompact(c.pop), String(c.founded), c.roles.join(', ')])),
    cities.length > 40 ? p(`…and ${cities.length - 40} more.`) : null);

  const E = W.economy;
  if (E) {
    sec('economy', 'Economy',
      kvs([['GDP', `${fmtCompact(E.gdp)} cr a year`], ['Per head', `${fmtInt(E.gdpPerCap)} cr`], ['Market reach', W.transport ? pct(W.transport.reach) + ' of people within three days of the starport' : ''], ['Cropland', km2(E.landUse.cropKm2)], ['Forest', km2(E.landUse.forestKm2)]]),
      h3('Output and demand by cargo type (tons a month)'),
      table(['Type', 'Output', 'Demand'], Object.keys(E.output).filter((t) => E.output[t] > 0 || E.demand[t] > 0).sort((a, b) => E.output[b] - E.output[a]).slice(0, 14).map((t) => [t, fmtCompact(E.output[t]), fmtCompact(E.demand[t])])));
  }
  const T = W.transport;
  if (T) {
    sec('transport', 'Transport',
      kvs([['Roads', `${T.roads.length} routes (${T.roads.filter((r) => r.cls >= 3).length} rail or maglev)`], ['Network', `${fmtInt(networkTotals(W).km)} km of road and rail${describeCrossings(networkTotals(W)) ? `, with ${describeCrossings(networkTotals(W))}` : ''}`], ['Ports', `${T.ports.length} (${T.ports.filter((x) => x.rank === 'Major port').length} major)`], ['Sea lanes', String(T.seaLanes.length)], ['Air and shuttle links', String(T.air.length)], ['Starport', W.cities[T.starport]?.name]]));
  }
  sec('factions', 'Factions',
    table(['Faction', 'Force', 'Cunning', 'Wealth', 'HP', 'Tag', 'Goal'], (W.factions ?? []).map((f) => [f.name, f.force, f.cunning, f.wealth, f.hp, f.tag, f.goal])));
  if (W.sites?.length || W.perilousSites?.length) {
    sec('sites', 'Sites of interest',
      table(['Site', 'Kind', 'Notes'], [...(W.sites ?? []).map((x) => [x.name, `WWN ${x.kind}`, x.summary]), ...(W.perilousSites ?? []).map((x) => [x.name, `${x.cat}${x.threat ? ` (${x.threat})` : ''}`, x.text])]),
      h3('Questions'), list(W.perilous?.questions ?? []));
  }
  sec('checks', 'Checks',
    p(W.validation?.ok ? 'Every invariant held.' : 'Some checks found problems.'),
    list([...(W.validation?.issues ?? []).map((x) => `Issue: ${x}`), ...(W.validation?.repairs ?? []).map((x) => `Repaired: ${x}`), ...(W.errors ?? []).map((x) => `Stage "${x.stage}" failed: ${x.message}`)]),
    kvs([['Simulation time', `${(W.timings.total / 1000).toFixed(1)} s`], ...Object.entries(W.timings).filter(([k]) => k !== 'total').map(([k, v]) => [k, `${v} ms`])]));
  void wwnByName;
  return S;
}

function topList(arr, names, W, P) {
  const g = W.grid, a = new Map();
  for (let c = 0; c < g.N; c++) if (!P.hasOceans || W.elev[c] > 0) a.set(arr[c], (a.get(arr[c]) ?? 0) + g.area[c]);
  const tot = [...a.values()].reduce((x, y) => x + y, 0);
  return [...a.entries()].sort((x, y) => y[1] - x[1]).slice(0, 4).map(([k, v]) => `${names[k]?.name ?? k} (${pct(v / tot)})`);
}

/* ---------- renderers ---------- */

const inline = (text) => String(text).split(/(\*\*[^*]+\*\*)/).map((s) => (s.startsWith('**') ? h('b', s.slice(2, -2)) : s));

export function renderDom(sections) {
  const root = h('div');
  for (const s of sections) {
    const el = h('section', { id: `sec-${s.id}` }, h('h2', s.title));
    for (const b of s.blocks) {
      if (b.type === 'p') el.append(h('p', ...inline(b.text)));
      else if (b.type === 'h3') el.append(h('h3', b.text));
      else if (b.type === 'kv') el.append(h('dl', { class: 'kv' }, b.pairs.flatMap(([k, v]) => [h('dt', k), h('dd', String(v))])));
      else if (b.type === 'list') el.append(h('ul', b.items.map((i) => h('li', ...inline(i)))));
      else if (b.type === 'table') el.append(h('table', { class: 't' }, h('thead', h('tr', b.head.map((x) => h('th', x)))), h('tbody', b.rows.map((r) => h('tr', r.map((c) => h('td', String(c ?? ''))))))));
    }
    root.append(el);
  }
  return root;
}

export function renderMarkdown(sections, title) {
  const out = [`# ${title}`, ''];
  for (const s of sections) {
    out.push(`## ${s.title}`, '');
    for (const b of s.blocks) {
      if (b.type === 'p') out.push(b.text, '');
      else if (b.type === 'h3') out.push(`### ${b.text}`, '');
      else if (b.type === 'kv') { for (const [k, v] of b.pairs) out.push(`- **${k}:** ${v}`); out.push(''); }
      else if (b.type === 'list') { for (const i of b.items) out.push(`- ${i}`); out.push(''); }
      else if (b.type === 'table') { out.push(`| ${b.head.join(' | ')} |`, `|${b.head.map(() => '---').join('|')}|`); for (const r of b.rows) out.push(`| ${r.map((c) => String(c ?? '').replace(/\|/g, '/')).join(' | ')} |`); out.push(''); }
    }
  }
  return out.join('\n');
}

/** An Obsidian note: the world's original frontmatter kept, simulation results added under sim* keys. */
export function obsidianNote(W, world, markdown) {
  const P = W.params, st = W.stats, e = world?.record, fm = [];
  const yv = (v) => (v === '' || v === null || v === undefined ? '' : /^\[\[/.test(v) ? `"${String(v).replace(/"/g, '\\"')}"` : /^(true|false|-?(0|[1-9]\d*)(\.\d+)?)$/i.test(v) ? v : `"${String(v).replace(/"/g, '\\"')}"`);
  const listKeys = new Set(['worldTags', 'tradeTags', 'worldType', 'tags']);
  if (e?.raw) {
    for (const [k, v] of Object.entries(e.raw)) {
      if (/^file /.test(k) || k === 'file name' || k === '_backlinks') continue;
      if (listKeys.has(k) && v) { fm.push(`${k}:`); String(v).split(',').map((x) => x.trim()).filter(Boolean).forEach((x) => fm.push(`  - ${yv(k === 'tags' ? x.replace(/^#/, '') : x)}`)); } else fm.push(`${k}: ${yv(v)}`);
    }
  } else {
    fm.push('Type: "Planet"', `worldAtmo: ${yv(byKey(ATMOSPHERE, P.atmosphere).n)}`, `worldBio: ${yv(byKey(BIOSPHERE, P.biosphere).n)}`, `TL: ${yv(byKey(TECH, P.tech).n)}`, `worldPop: ${Math.round(W.totalPop)}`, 'worldTags:');
    P.tags.forEach((t) => fm.push(`  - ${yv(t)}`));
  }
  const alive = W.polities.filter((p) => p.alive && p.pop > 0);
  fm.push(`simSeed: ${yv(P.seed)}`, `simRadiusKm: ${Math.round(P.radius)}`, `simLandPct: ${Math.round(st.landFrac * 100)}`, `simMeanTempC: ${st.meanTemp.toFixed(1)}`, `simLandRainMm: ${Math.round(st.landPrecip)}`,
    `simIcePct: ${Math.round(st.iceFrac * 100)}`, `simMaxElevM: ${Math.round(st.maxH)}`, `simAxialTilt: ${(P.tiltEff ?? P.tilt).toFixed(1)}`, `simDayLengthH: ${Math.round(P.dayLength)}`, `simPolities: ${alive.length}`,
    `simCities: ${W.aliveCities.length}`, `simCapital: ${yv(W.aliveCities[0]?.name ?? '')}`);
  return `---\n${fm.join('\n')}\n---\n\n${markdown}\n`;
}

/** The world as JSON: parameters, statistics and the lists; the per-cell fields stay out (they are re-simulated from the seed). */
export function worldJson(W) {
  const { params, stats, cities, polities, cultures, wars, ruins, history, factions, features, deposits, timings } = W;
  return JSON.stringify({ params: { ...params, record: params.record ? { ...params.record, raw: undefined } : null }, stats, timings,
    cities: (cities ?? []).map(({ id, name, cell, founded, pop, total, polity, culture, roles, facilities, alive }) => ({ id, name, cell, founded, pop, total: Math.round(total), polity, culture, roles, facilities, alive })),
    polities: (polities ?? []).map((p) => ({ ...p, cities: p.cities })), cultures: (cultures ?? []).map((c) => ({ id: c.id, name: c.name, parent: c.parent, founded: c.founded, religion: c.religionName })), wars, ruins, history, factions, features, deposits }, null, 1);
}
