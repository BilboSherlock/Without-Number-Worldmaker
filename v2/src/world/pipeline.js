/**
 * The world pipeline: SWN write-up → physical parameters → tectonics → erosion ⇄ climate → hydrology → geology → biomes →
 * hazards → habitability → history → society → transport → validation. Stages after the terrain are isolated: if one throws,
 * the world still completes with that stage empty, the failure is recorded in `W.errors`, and the validator reports it.
 */
import { HexSphereGrid } from '../kernel/hexgrid.js';
import { Rng } from '../kernel/rng.js';
import { Noise } from '../kernel/noise.js';
import { runTectonics } from './tectonics.js';
import { runErosion } from './erosion.js';
import { runClimateFor } from './climate-coarse.js';
import { runHydrology } from './hydrology.js';
import { runGeology } from './geology.js';
import { runBiomes } from './biomes.js';
import { runHazards } from './hazards.js';
import { computeHabitability, runHistory } from './history.js';
import { placeSites, attachTags } from './wwn.js';
import { runSociety } from './society.js';
import { runTransport } from './transport.js';
import { nameFeatures, perilousSites, worldStats } from './features.js';
import { validateWorld } from './validate.js';
import { runIndustry } from '../settlement/industry.js';
import { BIOME } from '../data/earth.js';
import { siteTowns } from '../surface/siting.js';
import { applyWorldRules } from './params.js';

const nextTick = () => new Promise((r) => setTimeout(r, 0));

/**
 * @param {object} P parameters (see params.js)
 * @param {(label: string, fraction: number) => void} [progress]
 * @returns {Promise<object>} the world
 */
export async function generateWorld(P, progress = () => {}) {
  applyWorldRules(P);
  const t0 = performance.now();
  const rng = new Rng(`${P.seed}:planet`), noise = new Noise(new Rng(`${P.seed}:noise`));
  const W = { params: P, grid: new HexSphereGrid(P.res, P.radius), timings: {}, errors: [] };
  const SP = { ...P, plates: P.platesEff ?? P.plates, tilt: P.tiltEff ?? P.tilt };
  if (P.landFracUserSet) SP.landFracTag = undefined;
  W.sim = SP;
  let last = t0;
  const stamp = (k) => { const t = performance.now(); W.timings[k] = Math.round(t - last); last = t; };
  const safe = (label, fn, fallback) => {
    try { fn(); } catch (e) {
      W.errors.push({ stage: label, message: e.message, where: String(e.stack ?? '').split('\n').slice(1, 3).join(' | ') });
      if (typeof console !== 'undefined') console.warn(`worldmaker: stage "${label}" failed: ${e.message}`);
      try { fallback?.(); } catch { /* the fallback is best effort; the failure is already recorded */ }
    }
  };
  const step = async (label, frac) => { progress(label, frac); await nextTick(); };

  await step('Plate tectonics', 0.02);
  runTectonics(W, SP, rng.fork('tectonics'), noise);
  stamp('tectonics');
  if (!SP.hasOceans) { // a dry world has no sea level: lift everything to a datum so basins stay dry
    const low = W.grid.quantile(W.elev, 0.02);
    for (let c = 0; c < W.grid.N; c++) W.elev[c] = Math.max(1, (W.elev[c] - low) * 0.7 + 1);
  }
  const iters = SP.erosionIters, half = SP.coupled ? Math.ceil(iters / 2) : iters;
  await step('Erosion (pass 1)', 0.12);
  runErosion(W, { ...SP, erosionIters: SP.pressure < 0.05 ? Math.max(1, Math.round(iters / 5)) : half, glacial: false });
  stamp('erosion1');
  if (SP.coupled && SP.pressure >= 0.05) {
    await step('Climate (coupling pass)', 0.28);
    runClimateFor(W, SP, { quick: true });
    stamp('climate1');
    await step('Erosion (rain-weighted pass 2)', 0.4);
    runErosion(W, { ...SP, erosionIters: iters - half });
    stamp('erosion2');
  }
  await step('Climate: insolation, currents, winds, rainfall', 0.5);
  runClimateFor(W, SP);
  stamp('climate');
  await step('Hydrology: lakes, rivers, basins', 0.66);
  W.sediment ??= new Float32Array(W.grid.N);
  runHydrology(W, SP);
  stamp('hydrology');
  await step('Geology, soils and deposits', 0.72);
  runGeology(W, SP, rng.fork('geology'), noise);
  stamp('geology');
  await step('Climate classification and biomes', 0.78);
  runBiomes(W, SP, noise);
  if (SP.badlands) {
    const g = W.grid;
    W.badMask = new Uint8Array(g.N);
    for (let c = 0; c < g.N; c++) {
      const dry = [BIOME['Open ocean'], BIOME.Lake, BIOME['Ice sheet']].includes(W.biome[c]);
      if ((SP.hasOceans ? W.elev[c] > 0 : true) && !dry && noise.fbm(g.x[c] * 2.5 + 90, g.y[c] * 2.5, g.z[c] * 2.5, 4) > -0.05) {
        W.badMask[c] = 1; W.biome[c] = BIOME['Barren rock']; W.npp[c] *= 0.1;
      }
    }
  }
  stamp('biomes');
  await step('Natural hazards', 0.82);
  safe('hazards', () => runHazards(W, SP));
  stamp('hazards');
  await step('History: colonisation, polities, ruins', 0.85);
  safe('habitability', () => computeHabitability(W, SP, noise), () => { W.habitability = new Float32Array(W.grid.N); });
  safe('wwn sites', () => placeSites(W, SP, rng.fork('wwn')), () => { W.sites = []; });
  safe('history', () => runHistory(W, SP, rng.fork('history'), noise), () => emptyCivilisation(W, SP));
  safe('wwn community and court tags', () => attachTags(W, SP, rng.fork('tags')));
  stamp('history');
  await step('Naming geography', 0.93);
  safe('names', () => nameFeatures(W, SP, rng.fork('names')), () => { W.features = W.features ?? []; });
  safe('perilous', () => perilousSites(W, SP, rng.fork('perilous'), 10), () => { W.perilousSites = []; W.perilous = { impression: '', questions: [] }; });
  safe('stats', () => worldStats(W, SP));
  stamp('features');
  await step('Society and economy', 0.95);
  safe('society', () => runSociety(W, SP, rng.fork('society')));
  stamp('society');
  // towns take their exact ground before any road is laid, so roads end at the town itself
  safe('validate', () => validateWorld(W, SP));
  safe('siting', () => siteTowns(W));
  stamp('siting');
  await step('Transport: roads, sea lanes, ports, air links', 0.97);
  safe('transport', () => runTransport(W, SP, rng.fork('transport')));
  stamp('transport');
  // what each town lives by needs its trade, which the transport stage has just measured
  safe('industry', () => runIndustry(W));
  stamp('industry');
  W.timings.total = Math.round(performance.now() - t0);
  progress('Done', 1);
  return W;
}

/** An empty civilisation, used if the history stage fails: the world is still a valid, unpopulated map. */
function emptyCivilisation(W, P) {
  const N = W.grid.N;
  Object.assign(W, {
    pop: new Float32Array(N), culture: new Int16Array(N).fill(-1), owner: new Int16Array(N).fill(-1), cityOf: new Int16Array(N).fill(-1), cities: [], aliveCities: [],
    polities: [], cultures: [], ruins: [], history: [], wars: [], founded: P.year, endYear: P.year, totalPop: 0, historyYears: P.historyYears, targetPop: 0,
  });
  W.habitability ??= new Float32Array(N);
}

/**
 * Make a world safe to send between threads: drop the grid (recreated from its size on the other side), languages become
 * specs, and function-valued fields are removed.
 */
export function packWorld(W) {
  const out = { ...W };
  out.grid = W.grid.share(true);
  out.cultures = (W.cultures ?? []).map((c) => ({ ...c, lang: undefined, langSpec: c.lang?.spec?.() }));
  if (out.transport) out.transport = { ...out.transport, hours: undefined };
  return out;
}
