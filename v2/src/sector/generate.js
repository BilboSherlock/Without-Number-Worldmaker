/** Generate a Stars Without Number sector: 8 × 10 hexes holding 21–30 systems, spike lanes and factions. */
import { rng as makeRng } from '../kernel/rng.js';
import { Language } from '../kernel/lang.js';
import { roman } from '../kernel/math.js';
import { STARS, OTHER_SITES, rollWorld, genFaction } from '../data/swn.js';
import { COLS, ROWS, hexId, hexDistance } from './hex.js';
import { VOIDHAZARD } from '../data/perilous.data.js';

const FACTION_SUFFIX = ['Combine', 'Concord', 'Hegemony', 'Syndicate', 'Directorate', 'Compact', 'League', 'Brotherhood', 'Consortium', 'Covenant'];

export const worldId = (hex, name) => `${hex}/${name}`;

/** Wrap a star row in the shape the sector stores. */
export const starOf = (row) => ({ name: row.n, color: row.col, lum: row.lum });

/**
 * Spike lanes: every system links to its two nearest neighbours within three jumps, then any disconnected cluster is
 * stitched to the rest by its shortest gap, so merchants can reach everywhere that is reachable at all.
 */
export function buildLanes(systems) {
  const lanes = [], seen = new Set();
  const add = (a, b, type = 'Spike') => {
    const key = a.hex < b.hex ? `${a.hex}-${b.hex}` : `${b.hex}-${a.hex}`;
    if (seen.has(key)) return;
    seen.add(key);
    lanes.push({ a: a.hex, b: b.hex, hexes: Math.max(1, hexDistance(a, b)), type });
  };
  for (const a of systems) {
    systems
      .filter((b) => b !== a)
      .map((b) => ({ b, d: hexDistance(a, b) }))
      .filter((o) => o.d <= 3)
      .sort((x, y) => x.d - y.d || (x.b.hex < y.b.hex ? -1 : 1))
      .slice(0, 2)
      .forEach((o) => add(a, o.b));
  }
  stitchLanes(systems, lanes, add);
  return lanes;
}

/** Join disconnected lane clusters by the shortest hex gap between them (capped at 6 jumps: beyond that, space is empty). */
export function stitchLanes(systems, lanes, add) {
  const parent = new Map(systems.map((s) => [s.hex, s.hex]));
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  for (const l of lanes) parent.set(find(l.a), find(l.b));
  for (;;) {
    let best = null;
    for (const a of systems) {
      for (const b of systems) {
        if (find(a.hex) === find(b.hex)) continue;
        const d = hexDistance(a, b);
        if (d <= 6 && (!best || d < best.d)) best = { a, b, d };
      }
    }
    if (!best) break;
    add(best.a, best.b);
    parent.set(find(best.a.hex), find(best.b.hex));
  }
}

/** Perilous-passage events for a lane, rolled deterministically from the sector seed. */
export function laneEvents(sectorSeed, lane) {
  const r = makeRng(`lane:${sectorSeed}:${lane.a}:${lane.b}`);
  const events = [];
  for (let i = 0; i < Math.max(1, lane.hexes); i++) events.push(r.pick(VOIDHAZARD));
  return { days: lane.hexes * 6 + r.int(0, 3), events };
}

/**
 * @param {string} seed
 * @param {{lanes?: boolean}} [opts]
 */
export function generateSector(seed, opts = {}) {
  const rng = makeRng(`sector:${seed}`);
  const lang = new Language(rng);
  const sector = { name: `${lang.name()} Sector`, seed: String(seed), source: 'generated', systems: [], lanes: [], factions: [], hooks: [], hazards: [] };
  const count = 20 + rng.d(1, 10), used = new Set();
  while (sector.systems.length < count) {
    const col = rng.int(0, COLS - 1), row = rng.int(0, ROWS - 1), key = `${col},${row}`;
    if (used.has(key)) continue;
    used.add(key);
    const star = rng.weighted(STARS);
    const hex = hexId(col, row);
    const name = lang.name();
    const sys = { id: hex, hex, col, row, name, star: starOf(star), worlds: [], other: [] };
    const nWorlds = 1 + (rng.chance(0.3) ? rng.int(1, 2) : 0);
    for (let w = 0; w < nWorlds; w++) {
      const wname = w === 0 ? name : rng.chance(0.5) ? `${name} ${roman(w + 1)}` : lang.name();
      const world = rollWorld(rng, wname);
      world.id = worldId(hex, wname);
      world.systemId = hex;
      world.tidalLock = rng.chance(star.tidalChance);
      world.star = { ...sys.star };
      sys.worlds.push(world);
    }
    const nOther = rng.int(0, 3);
    for (let o = 0; o < nOther; o++) sys.other.push(rng.pick(OTHER_SITES));
    sector.systems.push(sys);
  }
  sector.systems.sort((a, b) => (a.hex < b.hex ? -1 : 1));
  if (opts.lanes !== false) sector.lanes = buildLanes(sector.systems);
  const nFactions = rng.int(4, 7);
  for (let f = 0; f < nFactions; f++) {
    const home = rng.pick(sector.systems);
    sector.factions.push(genFaction(rng, `${lang.name()} ${rng.pick(FACTION_SUFFIX)}`, { homeworld: home.worlds[0].name }));
  }
  return sector;
}
