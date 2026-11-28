/**
 * The town's workings, read off its plan: neighbourhoods (districts split into places people think of as home, with their
 * standing, institutions, current issue and relations with the neighbours) and utility networks (water, drains, power,
 * communications) that run from their sources along the streets. Reach and maturity follow the tech level: a low-tech town draws
 * from wells and the river and has no grid; a TL3–4 city's mains reach almost every lived-in block except informal and slum
 * districts. Every source lists who depends on it and what happens if it fails.
 */
import { Rng } from '../kernel/rng.js';
import { Language } from '../kernel/lang.js';
import { clamp } from '../kernel/math.js';
import { MinHeap } from '../kernel/heap.js';
import { TABLES as D } from './generate.js';

const RELATIONS = [['feuds with', -2], ['resents', -1], ['looks down on', -1], ['trades with', 1], ['intermarries with', 2], ['shares a market with', 1]];
const NB_WORDS = ['Row', 'Green', 'Steps', 'Hill', 'Cross', 'Yard', 'Side', 'Gate', 'End', 'Fields', 'Quay', 'Rise'];

/** @returns {{neighbourhoods: object[], utilities: object[]}} and tags every block with `nb` and `util` */
export function buildWorks(plan, S) {
  const rng = new Rng(`${S.seed}:works`), lang = new Language(rng.fork('lang'));
  const out = { neighbourhoods: [], utilities: [] };
  if (plan.schematic || !plan.blocks.length) return out;
  neighbourhoods(plan, S, rng, lang, out);
  utilities(plan, S, rng, out);
  return out;
}

function neighbourhoods(plan, S, rng, lang, out) {
  const { blocks, buildings, grid, blockId } = plan;
  if (S.tier < 3) { for (const b of blocks) b.nb = -1; return; } // villages and small towns have none
  const byDistrict = new Map();
  for (const b of blocks) (byDistrict.get(b.district) ?? byDistrict.set(b.district, []).get(b.district)).push(b);
  let id = 0;
  const nbs = [];
  for (const [did, list] of byDistrict) {
    const d = S.districts[did], k = clamp(Math.round(d.share * S.tier * 2.2), 1, 5), seeds = rng.sample(list, Math.min(k, list.length));
    const mine = seeds.map((s) => ({ id: id++, district: did, seed: s, blocks: [] }));
    for (const b of list) {
      let best = mine[0], bd = Infinity;
      for (const m of mine) { const dd = Math.hypot(b.cx - m.seed.cx, b.cy - m.seed.cy); if (dd < bd) { bd = dd; best = m; } }
      best.blocks.push(b); b.nb = best.id;
    }
    nbs.push(...mine);
  }
  const people = new Map(), floorBy = new Map();
  for (const bd of buildings) { const nb = blocks[bd.block]?.nb; if (nb === undefined) continue; people.set(nb, (people.get(nb) ?? 0) + bd.residents); floorBy.set(nb, (floorBy.get(nb) ?? 0) + bd.w * bd.h * bd.storeys); }
  const meanWealth = blocks.reduce((a, b) => a + b.wealth, 0) / blocks.length;
  const issues = S.problems.map((p) => p.text);
  const places = plan.places ?? [];
  // adjacency from the block raster
  const adj = new Map(nbs.map((n) => [n.id, new Set()]));
  const reach = plan.method === 'graph' ? 4 : 1; // graph blocks are separated by a street's width, raster blocks touch
  for (let i = 0; i < grid.n; i++) {
    const a = blockId[i];
    if (a < 0) continue;
    grid.within(grid.x[i], grid.y[i], grid.d * reach * 1.05, (j) => {
      const b = blockId[j];
      if (b < 0 || b === a) return;
      const na = blocks[a].nb, nb = blocks[b].nb;
      if (na !== nb) { adj.get(na)?.add(nb); adj.get(nb)?.add(na); }
    });
  }
  for (const n of nbs) {
    const area = n.blocks.reduce((a, b) => a + b.area, 0), wealth = n.blocks.reduce((a, b) => a + b.wealth * b.area, 0) / area;
    const cx = n.blocks.reduce((a, b) => a + b.cx * b.area, 0) / area, cy = n.blocks.reduce((a, b) => a + b.cy * b.area, 0) / area;
    const inst = places.filter((p) => n.blocks.some((b) => Math.hypot(p.x - b.cx, p.y - b.cy) < Math.sqrt(b.area))).map((p) => p.name);
    const built = n.blocks.filter((b) => b.built <= S.year), empty = 1 - clamp(built.length / n.blocks.length, 0, 1) * clamp(n.blocks.reduce((a, b) => a + b.density, 0) / n.blocks.length + 0.15, 0, 1);
    Object.assign(n, {
      name: `${lang.name()} ${rng.pick(NB_WORDS)}`, x: cx, y: cy, area, wealth, residents: people.get(n.id) ?? 0, floorArea: Math.round(floorBy.get(n.id) ?? 0),
      standing: wealth > meanWealth + 0.15 ? 'rising' : wealth < meanWealth - 0.15 ? 'sinking' : 'steady', emptyShare: +empty.toFixed(2), institutions: inst.slice(0, 4),
      character: rng.pick(D.NB_CHARACTER), openness: rng.pick(['welcoming to strangers', 'wary of strangers', 'closed to strangers', 'indifferent to strangers']),
      issue: rng.pick(issues) ?? 'nothing in particular', relations: [], blocks: n.blocks.map((b) => b.id),
    });
  }
  for (const n of nbs) {
    for (const other of adj.get(n.id)) {
      if (other < n.id) continue;
      const o = nbs[other], gap = n.wealth - o.wealth;
      const pool = RELATIONS.filter(([, v]) => (gap > 0.2 ? v <= 1 : Math.abs(gap) < 0.1 ? v >= 0 : true));
      const [label] = rng.pick(pool.length ? pool : RELATIONS);
      n.relations.push({ with: o.id, text: `${label} ${o.name}` });
      o.relations.push({ with: n.id, text: gap > 0.2 ? `is looked down on by ${n.name}` : `${label} ${n.name}` });
    }
  }
  out.neighbourhoods = nbs.map(({ seed, blocks: _b, ...rest }) => rest);
}

const UTILITY_DEFS = [
  { key: 'water', name: 'Water', maturity: [0.18, 0.3, 0.75, 0.97, 1], fails: 'people sicken within days and fires cannot be fought', needs: 'water' },
  { key: 'drains', name: 'Drainage', maturity: [0.1, 0.25, 0.65, 0.95, 1], fails: 'the streets flood and disease follows', needs: 'waste' },
  { key: 'power', name: 'Power', maturity: [0, 0, 0.35, 0.95, 1], fails: 'the machines stop and the nights are dark', needs: 'power' },
  { key: 'comms', name: 'Communications', maturity: [0.05, 0.12, 0.4, 0.95, 1], fails: 'the town goes deaf and blind to the outside', needs: 'comms' },
];

function utilities(plan, S, rng, out) {
  const living = new Map(); // block → the people who live in it
  for (const x of plan.buildings) if (x.residents) living.set(x.block, (living.get(x.block) ?? 0) + x.residents);
  const { blocks, street, grid, cs, water, elev, tl } = plan;
  const sealed = S.facilities.some((f) => f.key === 'lifesupport');
  const defs = sealed ? [...UTILITY_DEFS, { key: 'air', name: 'Air', maturity: [1, 1, 1, 1, 1], fails: 'the habitat is lethal within hours', needs: 'air' }] : UTILITY_DEFS;
  const nearestStreet = (x, y) => {
    let best = -1, bd = Infinity;
    grid.within(x, y, grid.cs * 12, (i) => { if (!street[i]) return; const d = (grid.x[i] - x) ** 2 + (grid.y[i] - y) ** 2; if (d < bd) { bd = d; best = i; } });
    return best;
  };
  const pick = {
    water: () => { // the river or sea front if there is one, else the core
      let best = null, bd = Infinity;
      for (const b of blocks) {
        const d = Math.hypot(b.cx - plan.core.x, b.cy - plan.core.y);
        if (d < bd && grid.within(b.cx, b.cy, grid.cs * 2.3, (i) => water[i] > 0)) { bd = d; best = b; }
      }
      return { block: best ?? blocks[0], what: best ? (tl >= 2 ? 'river or sea intake and pumping station' : 'river landing and wells') : 'wells and cisterns' };
    },
    drains: () => ({ block: blocks.slice().sort((a, b) => a.elev - b.elev)[0], what: 'outfall at the lowest ground' }),
    power: () => ({ block: blocks.find((b) => b.use === 'Industrial') ?? blocks.slice().sort((a, b) => Math.hypot(b.cx - plan.core.x, b.cy - plan.core.y) - Math.hypot(a.cx - plan.core.x, a.cy - plan.core.y))[0], what: tl >= 4 ? 'fusion plant' : tl >= 3 ? 'power station' : tl === 2 ? 'mill and generator' : 'watermill' }),
    comms: () => ({ block: blocks.slice().sort((a, b) => b.elev - a.elev)[0], what: tl >= 3 ? 'mast and exchange' : 'signal tower' }),
    air: () => ({ block: blocks.find((b) => b.use === 'Utility') ?? blocks[0], what: 'life-support core' }),
  };
  // pipes and cables hop a gap of a hex or two (a street ending at a precinct, a lane across a block)
  const hops = [];
  for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) if ((di || dj) && Math.abs(di + dj) <= 2) hops.push([di, dj]);
  for (const def of defs) {
    const src = pick[def.key]();
    const start = nearestStreet(src.block.cx, src.block.cy);
    const reached = new Float64Array(grid.n).fill(Infinity), heap = new MinHeap(1024); // metres along the streets
    if (start >= 0 && def.maturity[clamp(tl, 0, 4)] > 0) { reached[start] = 0; heap.push(0, start); } // no grid, nobody served
    while (heap.length) {
      const c = heap.pop();
      if (heap.lastKey > reached[c] + 1e-9) continue;
      for (const [di, dj] of hops) {
        const j = grid.cell(grid.qi[c] + di, grid.qj[c] + dj);
        if (j < 0 || !street[j]) continue;
        const d = reached[c] + Math.hypot(grid.x[j] - grid.x[c], grid.y[j] - grid.y[c]);
        if (d < reached[j]) { reached[j] = d; heap.push(d, j); }
      }
    }
    const maxM = plan.R * 2.2 * def.maturity[clamp(tl, 0, 4)];
    let served = 0, total = 0, people = 0, peopleTotal = 0;
    const dependants = new Map();
    for (const b of blocks) {
      b.util ??= {};
      const informal = /Informal|Slum/.test(S.districts[b.district]?.type ?? '');
      const rr = clamp(Math.ceil((Math.sqrt(b.area) * 0.5) / cs) + 1, 2, 6); // a block is served if a served street runs along it, whatever the grid's cell size
      let ok = grid.within(b.cx, b.cy, rr * cs * 1.2, (i) => reached[i] <= maxM);
      if (informal && tl >= 3 && def.key !== 'comms') ok = false;
      if (b.open) ok = ok && def.key !== 'drains';
      b.util[def.key] = ok;
      const pop = living.get(b.id) ?? 0;
      total += b.area; peopleTotal += pop;
      if (ok) { served += b.area; people += pop; }
      const dn = S.districts[b.district]?.name;
      if (ok && dn) dependants.set(dn, (dependants.get(dn) ?? 0) + pop);
    }
    out.utilities.push({
      key: def.key, name: def.name, source: src.what, x: src.block.cx, y: src.block.cy, coverage: total ? served / total : 0, peopleServed: people, peopleShare: peopleTotal ? people / peopleTotal : 0,
      dependants: [...dependants].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n, p]) => ({ district: n, people: p })), ifItFails: def.fails, singlePoint: true,
      note: def.maturity[clamp(tl, 0, 4)] === 0 ? 'No grid at this tech level.' : '',
    });
  }
  void rng; void elev;
}
