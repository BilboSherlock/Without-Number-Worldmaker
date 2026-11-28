/** Shared test fixtures: small worlds that cover the main branches of the simulation. */
import { createHash } from 'node:crypto';
import { paramsFromWorld } from '../src/world/params.js';
import { worldFor, worldsFor } from './tools/worlds.mjs';

export const RES = 6; // draft grid level keeps the suite to a few seconds

/** Worlds covering: Earth-like, airless, burning, low-tech, alien, failed colony, tidally locked, tomb, civil-war. */
export const FIXTURES = [
  { name: 'Earthlike', seed: 'fx-earth', atmosphere: 'breathable', temperature: 'temperate', biosphere: 'miscible', population: 'millions', tech: 3, tags: [] },
  { name: 'Airless', seed: 'fx-airless', atmosphere: 'thin', temperature: 'cold', biosphere: 'none', population: 'outpost', tech: 4, tags: ['Heavy Mining'] },
  { name: 'Burning', seed: 'fx-burn', atmosphere: 'corrosive', temperature: 'burning', biosphere: 'none', population: 'small', tech: 4, tags: [] },
  { name: 'Medieval', seed: 'fx-med', atmosphere: 'breathable', temperature: 'temperate', biosphere: 'miscible', population: 'millions', tech: 1, tags: ['Warlords'] },
  { name: 'Alien', seed: 'fx-alien', atmosphere: 'breathable', temperature: 'warm', biosphere: 'immiscible', population: 'alien', tech: 2, tags: [] },
  { name: 'Failed', seed: 'fx-fail', atmosphere: 'breathable', temperature: 'temperate', biosphere: 'miscible', population: 'failed', tech: 3, tags: ['Abandoned Colony'] },
  { name: 'Locked', seed: 'fx-lock', atmosphere: 'thick', temperature: 'temperate', biosphere: 'hybrid', population: 'hundreds', tech: 4, tags: ['Civil War'], tidalLock: true },
  { name: 'Tomb', seed: 'fx-tomb', atmosphere: 'breathable', temperature: 'temperate', biosphere: 'remnant', population: 'billions', tech: 3, tags: ['Tomb World'] },
];

const cache = new Map();

/** A fixture's parameters at draft resolution. */
export function paramsOf(fixture) {
  const P = paramsFromWorld(fixture);
  P.res = RES;
  return P;
}

/** A fixture world, from the shared cache (tools/worlds.mjs). */
export async function worldOf(fixture) {
  if (!cache.has(fixture.name)) {
    const P = paramsOf(fixture);
    cache.set(fixture.name, { P, W: await worldFor(P) });
  }
  return cache.get(fixture.name);
}

/** Every fixture world, any not yet made being made side by side. */
export async function allWorlds(o) {
  const params = FIXTURES.map(paramsOf), worlds = await worldsFor(params, o);
  FIXTURES.forEach((f, i) => cache.set(f.name, { P: params[i], W: worlds[i] }));
  return worlds;
}

/** A stable digest of typed arrays and plain values. */
export function digest(...parts) {
  const h = createHash('sha1');
  for (const p of parts) {
    if (ArrayBuffer.isView(p)) h.update(Buffer.from(p.buffer, p.byteOffset, p.byteLength));
    else h.update(JSON.stringify(p));
  }
  return h.digest('hex').slice(0, 16);
}
