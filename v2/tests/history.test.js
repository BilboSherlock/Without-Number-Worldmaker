/** One history for a world: what happens to it reaches its towns, their buildings and its roads; and people live in towns. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES, worldOf } from './helpers.js';
import { generateSettlement } from '../src/settlement/generate.js';
import { generatePlan } from '../src/settlement/plan.js';
import { touches, harmOf } from '../src/world/events.js';
import { roadDamage, damageIn } from '../src/ways/damage.js';
import { WayGraph } from '../src/ways/graph.js';
import { pace, daysFactor } from '../src/ways/standards.js';

const base = FIXTURES[0];
const town = (f, W, t, k, overrides = {}) => generateSettlement({ world: f, planet: W, town: t, seed: `history-${k}`, overrides });

test('a planet town takes its wars and disasters from the world, and from nowhere else', async () => {
  for (const f of [FIXTURES[0], FIXTURES[3]]) {
    const { W } = await worldOf(f);
    for (const [k, t] of W.aliveCities.slice(0, 20).entries()) {
      const S = town(f, W, t, k);
      const known = new Set(W.history.filter((e) => touches(e, t.id)).map((e) => `${e.year} ${e.text}`));
      for (const e of S.events) {
        if (e.cat !== 'disaster' && e.cat !== 'conflict') continue;
        assert.ok(e.source === 'planet' && known.has(`${e.year} ${e.name}`), `${t.name}: ${e.year} ${e.name} is not in the world's history`);
      }
    }
  }
});

test('every war names the towns it was fought over, and the history runs in order', async () => {
  const { W } = await worldOf(FIXTURES[3]);
  assert.ok(W.wars.some((w) => w.taken.length), 'a world with a war in it');
  for (const e of W.history.filter((x) => x.type === 'war')) assert.ok(Array.isArray(e.towns), e.text);
  for (const w of W.wars) for (const id of w.taken) assert.ok(W.history.some((e) => e.type === 'war' && e.towns.includes(id)), `${W.cities[id].name} was taken and the chronicle does not say so`);
  W.history.forEach((e, i) => assert.ok(!i || e.year >= W.history[i - 1].year));
});

test('a settlement houses its people before it gets other buildings', async () => {
  const { W } = await worldOf(base);
  for (const [k, [cls, pop]] of [['Hamlet', 80], ['Village', 600], ['Town', 6000]].entries()) {
    for (let i = 0; i < 4; i++) {
      const planet = i % 2 === 0, world = planet ? base : { ...base, tech: 1 + i % 3 };
      const t = planet ? W.aliveCities[k * 5 + i] : undefined;
      const S = generateSettlement({ world, ...(planet ? { planet: W, town: t } : {}), seed: `homes-${k}-${i}`, overrides: { class: cls, population: pop, ...(planet ? {} : { site: 'Plain' }) } });
      const plan = generatePlan(S, planet ? { W, town: t, world } : { world });
      if (plan.schematic) continue;
      let homes = 0, all = 0;
      for (const b of plan.buildings) {
        if (b.site) continue;
        const floor = b.area * b.storeys;
        all += floor;
        if (b.use === 'Residential' || b.use === 'Mixed') homes += floor;
      }
      assert.ok(homes >= 0.59 * all && homes > 0, `${cls} ${i}: ${((100 * homes) / all).toFixed(0)}% of its floor is homes`);
    }
  }
});

test('travel is faster in a later age, and nights count against those who halt for them', () => {
  for (const mode of ['road', 'track', 'sea', 'railway']) for (let tl = 1; tl <= 4; tl++) assert.ok(pace(mode, tl) >= pace(mode, tl - 1), mode);
  assert.ok(pace('road', 4) > 10 * pace('road', 0));
  assert.equal(pace('road', 0) * 8, 33.6, 'a day on foot is the 30 to 40 km of the rules');
  assert.equal(daysFactor('road', 0), 3);
  assert.equal(daysFactor('maglev', 4), 1);
});

test('war and disaster break what can be broken near where they strike, until it is repaired', async () => {
  let seen = 0;
  for (const f of [FIXTURES[0], FIXTURES[3], FIXTURES[6]]) {
    const { W } = await worldOf(f), breaks = roadDamage(W);
    seen += breaks.length;
    for (const d of breaks) {
      assert.ok(d.until > d.from && d.road < W.network.roads.length && W.network.roads[d.road].built <= d.from);
      assert.ok(W.history.some((e) => harmOf(e) && e.year === d.from), 'each break has an event behind it');
      assert.ok(damageIn(W, d.from).includes(d) && !damageIn(W, d.until).includes(d), 'broken from the event until repaired');
    }
  }
  assert.ok(seen > 0, 'some world of these has had something broken');
});

test('a broken way is closed: the journey goes round it, or says what stands in the way', async () => {
  const { W } = await worldOf(base), net = W.network;
  const road = net.roads.find((e) => net.roadNodes[e.a].city >= 0 && net.roadNodes[e.b].city >= 0);
  const a = net.roadNodes[road.a].city, b = net.roadNodes[road.b].city, graph = new WayGraph(W), now = W.endYear;
  const whole = graph.route({ town: a }, { town: b });
  assert.ok(whole);
  const broken = { road: 0, at: 0, type: 'bridge', from: now, until: now + 2, cause: 'flood', town: W.cities[a].name };
  for (const e of graph.edges) e.shut = [broken];
  assert.equal(graph.route({ town: a }, { town: b }), null);
  assert.ok(graph.inTheWay({ town: a }, { town: b }).includes(broken));
  assert.ok(graph.route({ town: a }, { town: b }, { year: now + 2 }), 'open again once repaired');
});
