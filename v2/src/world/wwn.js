/**
 * Worlds Without Number tag layer. Wilderness and ruin tags are points of interest placed by habitat before history runs
 * (cursed land cuts habitability, healing springs raise it, motherlodes add deposits, bad terrain slows travel, old roads
 * seed the route network). Community tags attach to cities and court tags to polities after history, feeding trade pull,
 * size and stability. Tag names follow the book; summaries and numeric effects are this tool's own.
 */
import { RAW } from '../data/wwn.data.js';
import { clamp, DEG } from '../kernel/math.js';
import { BIOME } from '../data/earth.js';

/** "Name|summary|habitat spec|k:v,k:v" → record. Spec flags: plain = favoured, !x = excluded, ^x = required. */
function parse(row) {
  const [name, summary, spec, fx] = row.split('|');
  const flags = { fav: [], not: [], need: [] };
  for (const f of (spec ?? '').split(/\s+/).filter((x) => x && x !== '-')) {
    if (f[0] === '!') flags.not.push(f.slice(1)); else if (f[0] === '^') flags.need.push(f.slice(1)); else flags.fav.push(f);
  }
  const effects = {};
  for (const kv of (fx ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split(':');
    effects[k] = Number.isNaN(+v) ? v : +v;
  }
  return { name, summary, flags, fx: effects };
}

export const WWN = Object.fromEntries(Object.entries(RAW).map(([k, rows]) => [k, rows.map(parse)]));
export const wwnByName = (name) => Object.values(WWN).flat().find((t) => t.name.toLowerCase() === String(name).toLowerCase()) ?? null;

const FOREST = [BIOME['Boreal forest (taiga)'], BIOME['Temperate conifer forest'], BIOME['Temperate broadleaf forest'], BIOME['Temperate rainforest'], BIOME['Montane forest']];
const JUNGLE = [BIOME['Tropical seasonal forest'], BIOME['Tropical rainforest']];
const DESERT = [BIOME['Hot desert'], BIOME['Cold desert and steppe'], BIOME['Semi-arid shrubland']];

/** Does a cell offer the habitat a flag names? */
function habitat(W, P, c, flag) {
  const b = W.biome[c], e = W.elev[c], sl = W.slope[c];
  switch (flag) {
    case 'plain': return sl < 0.015 && e < 900;
    case 'hill': return e > 300 && e < 1700 && sl >= 0.008;
    case 'mount': return e > 1500 || sl > 0.05;
    case 'forest': return FOREST.includes(b);
    case 'jungle': return JUNGLE.includes(b);
    case 'desert': return DESERT.includes(b);
    case 'swamp': return b === BIOME['Wetland and swamp'];
    case 'coast': return (W.oceanDist?.[c] ?? 1e9) < 160;
    case 'river': return (W.discharge?.[c] ?? 0) > (W.riverThreshold ?? 1e9);
    case 'tundra': return b === BIOME.Tundra || b === BIOME['Alpine tundra'];
    case 'volc': return W.volc[c] > 0.3;
    case 'wet': return W.precipAnn[c] > 1200;
    case 'remote': return W.habitability[c] < 0.3;
    case 'near': return W.habitability[c] > 0.45;
    default: return true;
  }
}

const SITE_COUNT = { wilderness: 6, ruin: 4 };

/** Place wilderness and ruin tags on the map. Called after habitability exists and before history runs. */
export function placeSites(W, P, rng) {
  const g = W.grid, sites = [];
  const land = [];
  for (let c = 0; c < g.N; c++) if ((!P.hasOceans || W.elev[c] > 0) && !W.ice?.[c] && W.biome[c] !== BIOME.Lake) land.push(c);
  if (!land.length) { W.sites = []; return; }
  const forced = (P.wwnTags ?? []).map(wwnByName).filter(Boolean);
  const jobs = [];
  for (const [kind, n] of Object.entries(SITE_COUNT)) {
    const pool = WWN[kind];
    const extra = P.ruins > 0 && kind === 'ruin' ? P.ruins : 0;
    const count = n + extra + (P.tomb && kind === 'ruin' ? 4 : 0);
    const picks = rng.sample(pool, Math.min(count, pool.length));
    for (const t of picks) jobs.push({ kind, tag: t });
  }
  for (const t of forced) if (!jobs.some((j) => j.tag === t)) jobs.push({ kind: WWN.ruin.includes(t) ? 'ruin' : 'wilderness', tag: t, forced: true });
  for (const { kind, tag, forced: isForced } of jobs) {
    if (!WWN.wilderness.includes(tag) && !WWN.ruin.includes(tag)) continue;
    let best = -1, bestScore = -1;
    for (let tries = 0; tries < 240; tries++) {
      const c = rng.pick(land);
      if (tag.flags.need.some((f) => !habitat(W, P, c, f)) || tag.flags.not.some((f) => habitat(W, P, c, f))) continue;
      if (sites.some((s) => g.gc(s.cell, c) < 450)) continue;
      const score = 1 + tag.flags.fav.filter((f) => habitat(W, P, c, f)).length * 3 + rng.next();
      if (score > bestScore) { bestScore = score; best = c; }
    }
    if (best < 0) { if (!isForced) continue; best = rng.pick(land); }
    const site = { kind, name: tag.name, summary: tag.summary, cell: best, fx: tag.fx, forced: !!isForced };
    sites.push(site);
    // effects on the ground before history
    const rad = tag.fx.rad ?? 180;
    if (tag.fx.hab !== undefined || tag.fx.habAdd !== undefined) {
      for (let c = 0; c < g.N; c++) {
        const d = g.gc(best, c);
        if (d > rad * 1.6) continue;
        const f = Math.exp(-((d / rad) ** 2));
        if (tag.fx.hab !== undefined) W.habitability[c] *= 1 - f * (1 - tag.fx.hab);
        if (tag.fx.habAdd !== undefined) W.habitability[c] = clamp(W.habitability[c] + tag.fx.habAdd * f, 0, 1);
      }
    }
    if (tag.fx.dep) W.deposits.push({ type: tag.fx.dep, name: `${tag.name} (${tag.fx.dep})`, cell: best, richness: 0.9 });
  }
  W.sites = sites;
}

const DEG_ = DEG;
export { DEG_ };

/** Attach community tags to cities and court tags to polities. */
export function attachTags(W, P, rng) {
  const cities = W.cities ?? [], polities = (W.polities ?? []).filter((p) => p.alive);
  const forced = (P.wwnTags ?? []).map(wwnByName).filter(Boolean);
  const ok = (t, city) => {
    const spec = t.flags.fav.concat(t.flags.need);
    if (spec.includes('old') && city.founded > W.founded + W.historyYears * 0.5) return false;
    if (spec.includes('big') && city.rank > 6) return false;
    if (spec.includes('port') && !city.roles.includes('major port') && !city.coastal) return false;
    return true;
  };
  const pool = WWN.community;
  cities.slice(0, Math.min(cities.length, 14)).forEach((city, i) => {
    if (i > 2 && !rng.chance(0.55)) return;
    const t = (forced[i] && WWN.community.includes(forced[i]) ? forced[i] : null) ?? rng.sample(pool.filter((x) => ok(x, city)), 1)[0];
    if (!t) return;
    city.communityTag = { name: t.name, summary: t.summary };
    if (t.fx.att) city.attraction = t.fx.att;
    if (t.fx.pop) city.pop = Math.min(Math.max(1, Math.floor(city.total)), Math.round(city.pop * t.fx.pop));
    if (t.fx.role && !city.roles.includes(t.fx.role)) city.roles.push(t.fx.role);
    if (t.fx.stab) city.stability = clamp((city.stability ?? 0.6) + t.fx.stab, 0, 1);
  });
  for (const pol of polities) {
    const forcedCourt = forced.find((t) => WWN.court.includes(t) && !polities.some((q) => q.courtTag?.name === t.name));
    const t = forcedCourt ?? rng.pick(WWN.court);
    pol.courtTag = { name: t.name, summary: t.summary };
    if (t.fx.stab) pol.stability = clamp((pol.stability ?? 0.6) + t.fx.stab, 0.05, 1);
  }
}
