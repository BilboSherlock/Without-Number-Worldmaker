/** Shared test fixtures: small worlds that cover the main branches of the simulation. */
import { createHash } from 'node:crypto';
import { paramsFromWorld } from '../src/world/params.js';
import { generateWorld } from '../src/world/pipeline.js';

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

/** Generate (and memoise) a fixture world at draft resolution. */
export async function worldOf(fixture) {
  if (!cache.has(fixture.name)) {
    const P = paramsFromWorld(fixture);
    P.res = RES;
    cache.set(fixture.name, { P, W: await generateWorld(P, () => {}) });
  }
  return cache.get(fixture.name);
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
