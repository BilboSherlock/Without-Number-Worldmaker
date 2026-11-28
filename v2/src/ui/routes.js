/**
 * Journeys on the surface map: between towns, or from any door, street or spot to any other, over the one graph of ways.
 * The ends are chosen from the route planner or with the buttons under whatever is being inspected.
 */
import { h, clear } from '../app/core.js';
import { app, simulated } from '../app/state.js';
import { waysOf } from '../ways/graph.js';
import { planRoute } from '../world/transport.js';
import { describeCrossings } from '../network/query.js';
import { describeDamage } from '../ways/damage.js';
import { surfaceOf } from '../surface/field.js';
import { placeTown } from '../surface/towns.js';
import { planWayTo } from '../settlement/quarters.js';
import { fmtInt } from '../kernel/math.js';
import { makeTown } from './settlement-view.js';

const distance = (m) => (m < 950 ? `${Math.round(m / 10) * 10} m` : m < 20000 ? `${(m / 1000).toFixed(1)} km` : `${fmtInt(m / 1000)} km`);
// a journey short enough to be done at a stretch is told by the hours under way, a longer one by the days it takes
const duration = (hours, days = hours / 24) => (hours < 1 ? `${Math.max(1, Math.round(hours * 60))} min` : hours < 10 ? `${hours.toFixed(1)} hours` : days < 2 ? `${(days * 24).toFixed(0)} hours` : `${days.toFixed(1)} days`);

let map = null, world = null, ends = {};
const out = h('div', { class: 'small', style: { marginTop: '6px' } });

export function initRoutes(planetMap) { map = planetMap; }

export function clearRoute() {
  ends = {};
  clear(out);
  if (map) { map.route = null; map.invalidate(); }
}

/** A town's streets, planned and put on the ground, so a journey can end at the door and not at the town's name. */
function ready(W, id) {
  try {
    const entry = makeTown(app.worldId, id);
    if (entry) placeTown(surfaceOf(W), W.cities[id], entry.plan, entry.S);
  } catch (e) { console.warn('town plan failed', e); }
}

/** An end out in a great city's quarters needs the quarters on the way to it. */
function streetsTo(W, point) {
  for (const placed of surfaceOf(W).towns.values()) {
    const q = placed.plan.cropped && placed.ctx && placed.toPlan(point);
    if (q && placed.covers(q[0], q[1])) planWayTo(placed.S, placed.ctx, placed.plan, q[0], q[1]);
  }
}

function legList(legs) {
  return h('ol', { style: { maxHeight: '220px', overflowY: 'auto', margin: '6px 0 0', paddingLeft: '22px' } }, legs.map((l) => h('li', `${l.name} `, h('span', { class: 'dim' }, distance(l.metres)))));
}

function run() {
  const W = simulated();
  if (!W || !ends.from || !ends.to) return;
  if (world !== W) { world = W; }
  const { from, to } = ends;
  for (const end of [from, to]) { if (end.town !== undefined) ready(W, end.town); else streetsTo(W, end.point); }
  const year = map.townStyle.year, graph = waysOf(W);
  const way = graph.route(from, to, { year });
  const title = h('b', `${from.name} → ${to.name}`);
  const cut = way ? [] : graph.inTheWay(from, to, { year });
  // where the road is cut, the way across country is one that does not use it
  const across = !way && from.town !== undefined && to.town !== undefined ? planRoute(W, W.params, W.cities[from.town].cell, W.cities[to.town].cell, cut.length ? 'country' : 'any') : null;
  map.route = way?.points ?? across?.path.map((c) => surfaceOf(W).cellPoint(c)) ?? null;
  map.invalidate();
  const why = cut.length ? h('div', { class: 'down' }, `The road is cut: ${cut.slice(0, 3).map(describeDamage).join('; ')}.`) : null;
  if (way) clear(out, title, h('div', `${distance(way.metres)} · ${duration(way.hours, way.days)}${describeCrossings(way.crossings) ? ` · ${describeCrossings(way.crossings)}` : ''}`), way.detour.length ? h('div', { class: 'down' }, `Going round: ${way.detour.slice(0, 3).map(describeDamage).join('; ')}${way.detour.length > 3 ? ` and ${way.detour.length - 3} more` : ''}.`) : null, legList(way.legs));
  else if (across) clear(out, title, why ?? '', h('div', `${fmtInt(across.km)} km across country · ${duration(across.hours)} · about ${across.expectedEncounters} encounter(s), ${Math.round(across.encounterChancePerDay * 100)}% chance each day`));
  else clear(out, title, why ?? '', h('div', { class: 'down' }, year < Infinity ? `No way between them in ${year}.` : 'No way between them.'));
}

/** Choose one end of a journey: `{town: id, name}` or `{point: unit vector, name}`. */
function choose(which, end) {
  ends[which] = end;
  if (ends.from && ends.to) run();
  else clear(out, h('div', { class: 'dim' }, `${which === 'from' ? 'From' : 'To'} ${end.name}. Now choose the other end.`));
}

/** The buttons that make what is being looked at one end of a journey, and the journey itself. */
export function routeEnds(end) {
  return h('section',
    h('div', { class: 'row tight' }, h('button', { class: 'btn sm', onclick: () => choose('from', end) }, 'Route from here'), h('button', { class: 'btn sm', onclick: () => choose('to', end) }, 'Route to here')),
    out);
}

/** A route planner between two of the planet's settlements. */
export function routePlanner(W) {
  if (world !== W) { world = W; clearRoute(); }
  const opts = W.aliveCities.slice(0, 60).map((c) => h('option', { value: c.id }, c.name));
  const a = h('select', opts.map((o) => o.cloneNode(true))), b = h('select', opts.map((o) => o.cloneNode(true)));
  if (b.options.length > 1) b.selectedIndex = 1;
  const go = () => {
    const town = (select) => ({ town: +select.value, name: W.cities[+select.value].name });
    ends = { from: town(a), to: town(b) };
    run();
  };
  return h('section', h('div', { class: 'sectitle' }, 'Route planner'), h('div', { class: 'row' }, a, b), h('div', { class: 'row tight' }, h('button', { class: 'btn sm', onclick: go }, 'Plan'), h('button', { class: 'btn sm ghost', onclick: clearRoute }, 'Clear')), out);
}
