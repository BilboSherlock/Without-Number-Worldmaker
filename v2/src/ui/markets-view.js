/** The Markets view: the whole sector economy at a glance (worlds, houses, ships, lanes, news) with the selected world's market in the inspector. */
import { h, $, clear, bus, sparkline, status } from '../app/core.js';
import { app, selectWorld, setView, currentWorld } from '../app/state.js';
import { marketBlock, dateOf, cr, MONTH_NAMES } from './market-blocks.js';
import { fmtCompact, fmtInt } from '../kernel/math.js';
import { CLASS_COLOR } from '../render/sector-map.js';
import { TRADE_TAGS } from '../data/trade.js';

let body, inspEl, sortKey = 'gdp', sortDir = -1;

export function initMarketsView() {
  const view = $('#view-markets');
  body = h('div', { class: 'scroll', style: { flex: 1, padding: '16px 20px 60px' } });
  view.append(h('div', { class: 'toolbar' }, h('b', 'Sector markets'), h('span', { class: 'dim', id: 'mkClock' }), h('span', { class: 'sep' }),
    ...[[1, '+1 month'], [6, '+6 months'], [12, '+1 year']].map(([n, l]) => h('button', { class: 'btn sm', onclick: () => { app.economy.advance(n); bus.emit('economy'); status(`advanced ${n} months`); } }, l))), body);
  inspEl = h('div', { class: 'insp', dataset: { for: 'markets' }, id: 'insp-markets' });
  $('#inspBody').append(inspEl);
  for (const ev of ['sector', 'economy', 'select', 'world']) bus.on(ev, () => { if (app.view === 'markets') render(); });
  bus.on('viewshown', (v) => { if (v === 'markets') render(); });
}

function th(label, key, cls = '') {
  return h('th', { class: cls, style: { cursor: 'pointer' }, onclick: () => { sortDir = sortKey === key ? -sortDir : -1; sortKey = key; render(); } }, label, sortKey === key ? (sortDir < 0 ? ' ▾' : ' ▴') : '');
}

function render() {
  const E = app.economy;
  if (!E) return;
  $('#mkClock').textContent = ` ${dateOf(E)}`;
  const sum = E.summary();
  const worlds = E.worlds.map((w) => ({ w, gdp: w.gdp * 12, pop: w.pop, fric: w.fricNow ?? w.fric, quota: w.quota, rate: w.currency.rate, bal: w.hist.at(-1) ? w.hist.at(-1).exports - w.hist.at(-1).imports : 0, name: w.name, cls: w.cls }))
    .sort((a, b) => (typeof a[sortKey] === 'string' ? a[sortKey].localeCompare(b[sortKey]) : a[sortKey] - b[sortKey]) * sortDir);
  const lanes = [...E.laneFlow.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  const name = (hex) => app.sector.systems.find((s) => s.hex === hex)?.name ?? hex;
  clear(body,
    h('div', { class: 'statgrid', style: { gridTemplateColumns: 'repeat(5, 1fr)', maxWidth: '900px' } }, ...[[cr(sum.gdp), 'sector GDP / yr'], [cr(sum.traffic), 'lane trade / mo'], [sum.ships, 'ships'], [sum.houses.length, 'merchant houses'], [sum.free, 'free traders']].map(([v, l]) => h('div', { class: 'stat' }, h('b', String(v)), h('span', l)))),
    E.history.length > 2 ? h('div', { style: { maxWidth: '900px' } }, h('div', { class: 'small dim' }, 'Sector GDP over time'), sparkline(E.history.map((x) => x.gdp), { height: 50, labels: [`${E.history.length} months`, cr(E.history.at(-1).gdp)] })) : null,
    h('h2', 'Worlds'),
    h('table', { class: 't' }, h('thead', h('tr', th('World', 'name'), th('Class', 'cls'), th('People', 'pop', 'r'), th('GDP / yr', 'gdp', 'r'), th('Friction', 'fric', 'r'), th('Quota', 'quota', 'r'), th('Balance', 'bal', 'r'), th('Rate', 'rate', 'r'), h('th', 'Now'))),
      h('tbody', worlds.map(({ w, ...r }) => h('tr', { class: 'click', onclick: () => { selectWorld(w.id); render(); } }, h('td', { style: { fontWeight: w.id === app.worldId ? 700 : 400 } }, w.name), h('td', h('i', { style: { display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', marginRight: '6px', background: CLASS_COLOR[w.cls] } }), w.cls),
        h('td', { class: 'r' }, fmtCompact(r.pop)), h('td', { class: 'r' }, cr(r.gdp)), h('td', { class: 'r' }, String(r.fric)), h('td', { class: 'r' }, fmtInt(r.quota)), h('td', { class: `r ${r.bal >= 0 ? 'up' : 'down'}` }, cr(r.bal)), h('td', { class: 'r' }, r.rate.toFixed(2)), h('td', { class: 'small dim' }, w.events.map((e) => e.def.name).join(', ')))))),
    h('h2', 'Merchant houses'),
    h('table', { class: 't' }, h('thead', h('tr', ['House', 'Seat', 'Ships', 'Fleet value', 'Cash', 'Profit', 'Dividends'].map((x, i) => h('th', { class: i > 1 ? 'r' : '' }, x)))),
      h('tbody', sum.houses.map((hs) => h('tr', h('td', h('b', hs.name)), h('td', E.byId.get(hs.hq)?.name ?? ''), h('td', { class: 'r' }, String(hs.fleet)), h('td', { class: 'r' }, cr(hs.value)), h('td', { class: 'r' }, cr(hs.cash)), h('td', { class: `r ${hs.profit >= 0 ? 'up' : 'down'}` }, cr(hs.profit)), h('td', { class: 'r' }, cr(hs.dividends)))))),
    h('h2', 'Busiest lanes'),
    h('table', { class: 't', style: { maxWidth: '560px' } }, h('tbody', lanes.map(([k, v]) => { const [a, b] = k.split('-'); return h('tr', h('td', `${name(a)} ↔ ${name(b)}`), h('td', { class: 'r' }, cr(v))); }))),
    h('h2', 'Ships'),
    h('table', { class: 't' }, h('thead', h('tr', ['Ship', 'House', 'Tons', 'Drive', 'Where', 'Last run', 'Profit'].map((x, i) => h('th', { class: i === 2 || i === 3 || i === 6 ? 'r' : '' }, x)))),
      h('tbody', E.ships.filter((s) => !s.sold).slice(0, 60).map((s) => h('tr', h('td', s.name), h('td', { class: 'dim' }, E.houses[s.house].name), h('td', { class: 'r' }, fmtInt(s.cap)), h('td', { class: 'r' }, s.drive), h('td', s.to ? `→ ${name(s.to)}` : `in ${name(s.at)}`), h('td', { class: 'small dim' }, s.last ? `${s.last.tons} t ${s.last.good} (${s.last.roll})` : ''), h('td', { class: `r ${s.profit >= 0 ? 'up' : 'down'}` }, cr(s.profit)))))),
    h('h2', 'News'),
    h('ul', E.news.slice(0, 30).map((n) => h('li', h('span', { class: 'faint mono' }, `${MONTH_NAMES[n.month % 12]} `), n.text))),
    h('h2', 'Trade tags in use'),
    h('div', { class: 'tags' }, [...new Set(E.worlds.flatMap((w) => w.tags))].map((t) => h('span', { class: 'tag', title: TRADE_TAGS[t]?.note }, t))));
  const w = currentWorld();
  clear(inspEl, w ? h('div', h('h1', w.name), h('div', { class: 'sub' }, 'Market'), marketBlock(w.id, { open: true })) : h('p', { class: 'dim' }, 'Select a world.'));
}

export { setView };
