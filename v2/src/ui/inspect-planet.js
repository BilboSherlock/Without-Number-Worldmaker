/** Inspector content for the surface: a map cell, a settlement of the planet, and the world as a whole. */
import { resourcesOf } from '../world/commerce.js';
import { damageIn, describeDamage } from '../ways/damage.js';
import { touches } from '../world/events.js';
import { BELT_NAMES } from '../world/belt-profiles.js';
import { RURAL, WAYS } from '../ways/standards.js';
import { h, kv, bar, sparkline, sectionTitle } from '../app/core.js';
import { fmtCompact, fmtInt, DEG } from '../kernel/math.js';
import { fmtLatLon, llToVec, addressOf, formatAddress, levelForKm, spacingKm } from '../kernel/hexgrid.js';
import { surfaceOf, WATER } from '../surface/field.js';
import { coverOf, COVER } from '../surface/cover.js';
import { townPosition } from '../surface/siting.js';
import { BIOMES, KOPPEN, SOILS, ROCKS, DEPOSIT } from '../data/earth.js';
import { HAZARDS } from '../world/hazards.js';
import { SETTING_NAMES, BOUNDARY_NAMES } from '../world/tectonics.js';
import { HOLDRIDGE_REGIONS, HOLDRIDGE_PROVINCES } from '../data/earth.js';
import { LAKE } from '../world/hydrology.js';
import { MONTHS } from '../render/layers.js';

const sign = (v) => (v >= 0 ? '+' : '');

/** Everything the simulation knows about one cell. */
/** A way as built: its kind and width, the grade here, and what carries it. */
function roadText(hit, metres) {
  const { seg, d } = hit, name = WAYS[RURAL[seg.cls]].name;
  if (d > seg.wa / 2) return `${metres(d)}, ${name}`;
  const grade = seg.za === undefined || !seg.length ? null : Math.abs(seg.zb - seg.za) / seg.length;
  const on = { bridge: 'on a bridge', ford: 'at a ford', ferry: 'by ferry', tunnel: 'in a tunnel', viaduct: 'on a viaduct', cutting: `in a cutting ${Math.round(seg.depth)} m deep`, embankment: `on an embankment ${Math.round(seg.depth)} m high` }[seg.over];
  return [name, `${seg.wa} m wide`, grade === null ? null : `grade ${(grade * 100).toFixed(1)}%`, on ?? 'on the ground', `opened ${seg.edge.built}`].filter(Boolean).join(', ');
}

/** How busy a town is against the usual one, and how much of it is only passing. */
function tradeText(town) {
  const t = town.trade;
  if (!t) return '';
  const busy = t.index >= 3 ? 'a great market' : t.index >= 1.5 ? 'busy' : t.index >= 0.6 ? 'ordinary' : 'quiet';
  return [`${busy} (${t.index.toFixed(1)} times the usual)`, t.passing >= 0.1 ? `${Math.round(t.passing * 100)}% passing through` : null, t.sea >= 0.1 ? `${Math.round(t.sea * 100)}% by sea` : null].filter(Boolean).join(', ');
}

/** The deposits a town can work, and what its country is good for. */
function reachText(W, town) {
  const r = resourcesOf(W, town);
  return [...r.deposits.filter((d) => d.near).slice(0, 3).map((d) => `${d.name.toLowerCase()} ${d.km} km`), r.fertility >= 0.25 ? 'fertile land' : null, r.grass >= 0.2 ? 'grassland' : null, r.forest >= 0.25 ? 'forest' : null, r.water ? `the ${r.water}` : null].filter(Boolean).join(', ');
}

/** The ways into a town and how well it is placed for trade, in words. */
function connectionsOf(W, town) {
  const mine = (W.links ?? []).filter((l) => l.a === town.id || l.b === town.id);
  const roads = mine.filter((l) => l.mode === 'road'), sea = mine.filter((l) => l.mode === 'sea');
  if (!mine.length) return 'none: no road or sea route reaches it';
  const first = Math.min(...mine.map((l) => l.built)), r = town.reach ?? 0;
  const standing = r > 1.5 ? 'very well placed for trade' : r > 0.9 ? 'well enough placed' : r > 0.4 ? 'out of the way' : 'remote';
  return [roads.length ? `${roads.length} road${roads.length > 1 ? 's' : ''}` : null, sea.length ? `${sea.length} sea route${sea.length > 1 ? 's' : ''}` : null, `since ${first}`, standing].filter(Boolean).join(', ');
}

/** What raised the ground here, in words. */
const beltText = (belt, km) => `${BELT_NAMES[belt.type]}, ${belt.present ? 'still rising' : `quiet for ${belt.quietMyr} million years`}, ${Math.round(km)} km from its front`;

export function cellInspector(W, c, at = null) {
  const g = W.grid, P = W.params, N = g.N, land = !P.hasOceans || W.elev[c] > 0;
  const el = h('div', { class: 'insp' });
  el.append(h('h1', fmtLatLon(at?.lat ?? g.lat[c], at?.lon ?? g.lon[c])), h('div', { class: 'sub' }, `hex ${g.label(c)} · ${land ? 'land' : 'ocean'} · ${fmtInt(W.elev[c])} m mean`));
  if (at) el.append(groundHere(W, at));
  const t = (m) => W.tempM[m * N + c], p = (m) => W.precipM[m * N + c];
  const sec = h('section', sectionTitle('Place'), kv([
    ['Tectonic setting', SETTING_NAMES[W.setting[c]]], ['Plate', `${W.plates[W.plate[c]].name ?? W.plates[W.plate[c]].id} (${W.crust[c] ? 'continental' : 'oceanic'})`],
    W.beltOf?.[c] >= 0 ? ['Mountain belt', beltText(W.belts[W.beltOf[c]], W.beltDist[c])] : null,
    W.boundary.dist[c] < 400 ? ['Nearest boundary', `${BOUNDARY_NAMES[W.boundary.kind[c]]}, ${Math.round(W.boundary.dist[c])} km`] : null,
    land ? ['Bedrock', ROCKS[W.rock[c]].name] : null, land ? ['Soil', `${SOILS[W.soil[c]].name} (fertility ${W.fertility[c].toFixed(2)})`] : null, ['Slope', `${(W.slope[c] * 100).toFixed(1)}%`],
  ].filter(Boolean)));
  el.append(sec);
  el.append(h('section', sectionTitle('Climate'), kv([
    ['Köppen', `${KOPPEN[W.koppen[c]].code} — ${KOPPEN[W.koppen[c]].name}`], ['Holdridge', `${HOLDRIDGE_REGIONS[W.holdridge[c] >> 3]}, ${HOLDRIDGE_PROVINCES[W.holdridge[c] & 7].toLowerCase()}`],
    ['Mean temperature', `${W.tempAnn[c].toFixed(1)} °C (${t(0).toFixed(0)} Jan / ${t(6).toFixed(0)} Jul)`], ['Rainfall', `${fmtInt(W.precipAnn[c])} mm a year`], ['Biome', BIOMES[W.biome[c]].name], ['Productivity', `${fmtInt(W.npp[c])} g/m²/yr`],
  ]), sparkline(Array.from({ length: 12 }, (_, m) => t(m)), { labels: ['Jan', 'temperature', 'Dec'] }), sparkline(Array.from({ length: 12 }, (_, m) => p(m)), { color: 'var(--accent-2)', labels: ['Jan', 'rainfall', 'Dec'] })));
  if (land) {
    const water = [];
    if (W.riverOrder[c]) water.push(['River', `Strahler order ${W.riverOrder[c]}, about ${fmtInt(W.discharge[c])} m³/s`]);
    if (W.lake[c] >= 0) { const L = W.lakes[W.lake[c]]; water.push(['Lake', `${L.type}, ${fmtCompact(L.area)} km², ${Math.round(W.lakeDepth[c])} m deep here`]); }
    if (W.ice[c]) water.push(['Ice', 'ice sheet']);
    if (water.length) el.append(h('section', sectionTitle('Water'), kv(water)));
    const dep = (W.deposits ?? []).filter((d) => g.gc(d.cell, c) < 250);
    if (dep.length) el.append(h('section', sectionTitle('Deposits nearby'), h('ul', dep.map((d) => h('li', `${DEPOSIT[d.type]?.name ?? d.name} (${Math.round(Math.min(1, d.richness) * 100)}%, ${Math.round(g.gc(d.cell, c))} km)`)))));
  }
  el.append(h('section', sectionTitle('Hazards'), ...HAZARDS.map((hz) => bar(hz.name, W.hazard[hz.key][c], 1, W.hazard[hz.key][c].toFixed(2)))));
  if (land) {
    const o = W.owner?.[c], k = W.culture?.[c];
    el.append(h('section', sectionTitle('People'), kv([
      ['Habitability', W.habitability[c].toFixed(2)], ['Density', W.pop[c] > 0 ? `${(W.pop[c] / g.area[c]).toFixed(2)} per km²` : 'uninhabited'], o >= 0 ? ['Polity', W.polities[o].name] : null, k >= 0 ? ['Culture', `${W.cultures[k].name} (${W.cultures[k].religionName})`] : null,
      Number.isFinite(W.transport?.access?.[c]) ? ['To the starport', `${W.transport.access[c] < 48 ? `${W.transport.access[c].toFixed(1)} hours` : `${(W.transport.access[c] / 24).toFixed(1)} days`}`] : null,
    ].filter(Boolean))));
  }
  return el;
}

/** The continuous surface at the exact point, and the reference hexes that hold it. */
function groundHere(W, at) {
  const S = surfaceOf(W), p = llToVec(at.lat, at.lon), s = S.sample(p, 2);
  const fine = levelForKm(0.025, W.grid.R), cover = coverOf(W).classAt(fine, p);
  const road = S.nearestLine('road', p, 3000, 4), river = s.riverDist < Infinity ? s : null;
  const metres = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);
  const levels = [...new Set([W.grid.level, at.hex?.level ?? W.grid.level, levelForKm(1, W.grid.R), fine])].sort((a, b) => a - b);
  return h('section', sectionTitle('Ground at this point'), kv([
    ['Height', `${s.z.toFixed(1)} m`], ['Surface', s.water ? `${['', 'sea', 'lake', 'river'][s.water]}, ${s.depth.toFixed(1)} m deep` : COVER[cover][0]],
    s.water === WATER.RIVER ? ['River width', metres(s.riverWidth)] : river ? ['Nearest river', `${metres(river.riverDist)}, ${metres(river.riverWidth)} wide`] : null,
    road ? [road.d <= road.seg.wa / 2 ? 'On a way' : 'Nearest road', roadText(road, metres)] : null, s.water ? null : ['Slope', `${(S.slope(p, 30) * 100).toFixed(1)}%`],
  ].filter(Boolean)), h('table', { class: 't' }, h('tbody', levels.map((level) => h('tr', h('td', { class: 'mono' }, formatAddress(addressOf(level, p[0], p[1], p[2]))), h('td', { class: 'r dim' }, metres(spacingKm(level, W.grid.R) * 1000)))))));
}

/** A settlement of the planet: its record and its place in the world, with a button to open its full workspace. */
export function townInspector(W, town, { onOpen, onZoom }) {
  const g = W.grid, pol = W.polities[town.polity], cul = W.cultures[town.culture];
  const events = W.history.filter((e) => touches(e, town.id)).slice(-14);
  return h('div', { class: 'insp' },
    h('h1', town.name), h('div', { class: 'sub' }, `${town.alive ? `${fmtInt(town.pop)} people` : 'ruin'} · founded ${town.founded}${town.origin ? ` (${town.origin})` : ''}`),
    h('div', { class: 'row tight' }, h('button', { class: 'btn primary', onclick: onOpen }, 'Open settlement'), h('button', { class: 'btn', onclick: onZoom }, 'Show on map')),
    h('div', { class: 'statgrid' }, ...[[fmtCompact(town.pop), 'in the town'], [fmtCompact(town.total), 'in its region'], [town.rank + 1, 'rank']].map(([v, l]) => h('div', { class: 'stat' }, h('b', String(v)), h('span', l)))),
    kv([['Polity', pol ? `${pol.name} (${pol.government})` : '—'], ['Culture', cul ? `${cul.name}; ${cul.religionName}` : '—'], ['Roles', town.roles.join(', ')], ['Why here', (town.advantages ?? []).join(', ') || 'good land'], ['Connections', connectionsOf(W, town)], ['Trade', tradeText(town)], ['Within reach', reachText(W, town)], ['Roads out of use', damageIn(W).filter((d) => d.town === town.name).slice(0, 4).map(describeDamage).join('; ')], ['Facilities', (town.facilities ?? []).join(', ')], ['Location', fmtLatLon(...townPosition(W, town))], ['Hex', formatAddress(addressOf(levelForKm(1, g.R), ...llToVec(...townPosition(W, town))))],
      ['Peak', town.peak > town.total * 1.05 ? `${fmtCompact(town.peak)} in ${town.peakYear}` : ''], ['Community tag', town.communityTag ? `${town.communityTag.name}: ${town.communityTag.summary}` : ''], ['Starport access', town.access !== undefined && Number.isFinite(town.access) ? `${town.access.toFixed(0)} h` : '']]),
    events.length ? h('section', sectionTitle('Chronicle'), h('ul', { class: 'small' }, events.map((e) => h('li', h('b', String(e.year)), ` ${e.text}`)))) : null);
}

/** The world as a whole, shown when no cell is selected. */
export function worldOverview(W, world, { onCity, onPolity, extra }) {
  const P = W.params, g = W.grid, live = W.polities.filter((p) => p.alive).sort((a, b) => b.pop - a.pop);
  return h('div', { class: 'insp' },
    h('h1', P.name), h('div', { class: 'sub' }, `${fmtCompact(W.totalPop)} people · ${W.aliveCities.length} settlements · ${live.length} polities`),
    h('div', { class: 'statgrid' }, ...[[`${Math.round(W.stats.landFrac * 100)}%`, 'land'], [`${W.stats.meanTemp.toFixed(0)}°`, 'mean °C'], [`${fmtInt(W.stats.landPrecip)}`, 'mm rain']].map(([v, l]) => h('div', { class: 'stat' }, h('b', v), h('span', l)))),
    W.patron ? h('p', { class: 'small' }, `Planetfall ${W.founded}: the ${W.patron.name} came for ${W.patron.purpose}. The survey opened ${W.survey.sites} charter sites, the last in ${W.survey.lastFounded || '—'}.`) : W.alienWorld ? h('p', { class: 'small' }, `Native civilisation: ${W.historyYears} years of history.`) : null,
    W.collapsed ? h('div', { class: 'note bad' }, `Collapse in ${W.collapsed.year}: ${W.collapsed.cause}.`) : null,
    h('section', sectionTitle('Polities'), live.length ? h('table', { class: 't' }, h('tbody', live.slice(0, 10).map((p) => h('tr', { class: 'click', onclick: () => onPolity(p) }, h('td', h('i', { style: { display: 'inline-block', width: '9px', height: '9px', borderRadius: '2px', background: p.color, marginRight: '6px' } }), p.name), h('td', { class: 'r dim' }, fmtCompact(p.pop)))))) : h('p', { class: 'dim small' }, 'None.')),
    h('section', sectionTitle('Largest settlements'), h('table', { class: 't' }, h('tbody', W.aliveCities.slice(0, 10).map((c) => h('tr', { class: 'click', onclick: () => onCity(c) }, h('td', c.name), h('td', { class: 'r dim' }, fmtCompact(c.pop)), h('td', { class: 'r faint' }, c.founded)))))),
    W.perilous ? h('section', sectionTitle('First impression'), h('p', { class: 'small dim' }, W.perilous.impression)) : null,
    ...(extra ?? []),
    W.validation && !W.validation.ok ? h('div', { class: 'note warn' }, W.validation.issues.join('; ')) : null,
    W.errors?.length ? h('div', { class: 'note bad' }, W.errors.map((e) => `Stage “${e.stage}” failed: ${e.message}`).join('; ')) : null,
    h('p', { class: 'faint small mono' }, `simulated in ${(W.timings.total / 1000).toFixed(1)} s`));
}

export { DEG, MONTHS, LAKE };
