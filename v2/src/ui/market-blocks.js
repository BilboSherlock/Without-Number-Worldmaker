/** Reusable market panels: a world's trade profile, d10 table, desk and news, shared by the sector, surface and markets views. */
import { h, sparkline, kv, toast, append } from '../app/core.js';
import { app } from '../app/state.js';
import { fmtCompact, fmtInt } from '../kernel/math.js';
import { GOODS, TRADE_CLASSES } from '../data/trade.js';
import { Rng } from '../kernel/rng.js';

export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dateOf = (E) => `${MONTH_NAMES[E.month % 12]} ${E.year}`;
export const cr = (v) => `${fmtCompact(v)} cr`;
const arrow = (t) => (t === 'up' ? h('span', { class: 'up' }, '▲') : t === 'down' ? h('span', { class: 'down' }, '▼') : h('span', { class: 'faint' }, '–'));

/** The collapsible Market block for a world. */
export function marketBlock(worldId, { open = false } = {}) {
  const E = app.economy, M = E?.worldMarket(worldId);
  if (!M) return h('p', { class: 'dim' }, 'No market data.');
  const w = M.world, C = M.class;
  const body = h('div', { class: 'body' });
  const add = (...c) => append(body, c);
  add(
    h('p', { class: 'dim small' }, C?.desc ?? ''),
    kv([['Trade class', `${w.cls}${w.world.record?.tradeClass ? ' (from the vault)' : ''}`], ['Trade tags', w.tags.join(', ')], ['Friction', `${w.fricNow ?? w.fric}${(w.fricNow ?? w.fric) !== w.fric ? ` (base ${w.fric})` : ''}`], ['Trouble on', `1–${w.troubleNow ?? w.trouble} of 1d10`],
      ['Monthly quota', `${fmtInt(w.quota)} t per cargo (1 t per 5,000 people)`], ['Market reach', `${Math.round(w.reach * 100)}% (${w.profile.source})`], ['Currency', `${w.currency.name}, backed by ${w.currency.backing}; ${w.currency.rate.toFixed(2)} cr`]]),
    M.tagInfo.map((t) => h('p', { class: 'small dim' }, h('b', t.name), ` — ${t.note}`)),
  );
  if (M.events.length) add(h('div', { class: 'note warn' }, M.events.map((e) => h('div', h('b', e.def.name), ` — until ${MONTH_NAMES[e.until % 12]}`))));
  add(h('h3', 'Trade table (d10)'),
    h('table', { class: 't' }, h('thead', h('tr', ['d10', 'Cargo', 'Mod', 'Buy', 'Sell', ''].map((x, i) => h('th', { class: i > 1 ? 'r' : '' }, x)))), h('tbody', M.table.map((r) => h('tr', { style: { opacity: r.banned ? 0.4 : 1 }, title: r.good.types.join(', ') },
      h('td', String(r.roll)), h('td', r.good.n, r.banned ? ' (banned)' : ''), h('td', { class: 'r' }, (r.mod >= 0 ? '+' : '') + r.mod.toFixed(1)), h('td', { class: 'r' }, fmtCompact(r.buy)), h('td', { class: 'r' }, fmtCompact(r.sell)), h('td', arrow(r.trend)))))));
  add(h('h3', 'In demand'), h('p', { class: 'small' }, M.wanted.map((x) => `${x.type} (${x.z > 0 ? '+' : ''}${x.z.toFixed(2)})`).join(' · ') || 'nothing in particular'));
  add(h('h3', 'Trouble (d6)'), h('table', { class: 't' }, h('tbody', M.trouble.map((t) => h('tr', h('td', String(t.roll)), h('td', t.text), h('td', { class: 'r faint' }, `${t.kind} ${t.amount}`))))));
  add(h('h3', 'Trade desk'), desk(worldId));
  if (w.hist.length > 2) add(h('h3', 'Exchange rate'), sparkline(w.hist.map((x) => x.rate), { labels: [`${w.hist.length} months`, `${w.currency.rate.toFixed(2)} cr`] }));
  if (M.news.length) add(h('h3', 'Recent news'), h('ul', { class: 'small' }, M.news.slice(0, 5).map((n) => h('li', `${MONTH_NAMES[n.month % 12]}: ${n.text}`))));
  return h('details', { open, class: 'marketblock' }, h('summary', 'Market'), body);
}

/** Roll the Suns of Gold procedure for any cargo at a world. */
export function desk(worldId) {
  const E = app.economy;
  const select = h('select', GOODS.map((g) => h('option', { value: g.id }, `${g.n} (${fmtCompact(g.price)} cr/t)`)));
  const tons = h('input', { type: 'number', min: 1, max: 5000, value: 20, style: { width: '80px' } });
  const out = h('div', { class: 'small', style: { marginTop: '8px' } });
  const roll = () => {
    const r = E.tradeDesk(worldId, +select.value, { tons: +tons.value || 20, rng: new Rng(`desk:${Date.now()}:${Math.random()}`) });
    if (!r) return;
    out.replaceChildren(h('div', h('b', `${r.good}`), ` × ${r.tons} t at ${r.world}`),
      h('div', `3d6: ${r.dice.join(' + ')} = ${r.roll}, modifier ${r.mod >= 0 ? '+' : ''}${r.mod} → chart ${r.roll + Math.round(r.mod)} → ×${r.multiplier}`),
      h('div', `Friction ${r.friction} takes ${r.friction * 4}%: gross ${cr(r.gross)} → net ${cr(r.net)}`),
      h('div', r.banned ? { class: 'down' } : null, r.banned ? 'This cargo is banned here.' : `Trouble check: d10 = ${r.troubleRoll} against ${r.troubleThreshold}: ${r.trouble ? '' : 'clear.'}`),
      r.trouble ? h('div', { class: 'note warn' }, `${r.trouble.kind} ${r.trouble.amount}: ${r.trouble.text}`) : null);
  };
  return h('div', h('div', { class: 'row tight' }, select, tons, h('button', { class: 'btn sm primary', onclick: roll }, 'Roll')), out);
}

export { toast, TRADE_CLASSES };
