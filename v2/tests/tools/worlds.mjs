/**
 * Worlds for tests and tools, made once and shared. A world is kept on disk (tests/.cache) under a key of everything that
 * could change it: the parameters, and the text of every source file the pipeline reaches. Change any of those and it is
 * made again; change the planner or the views and it is not. What comes back is what the app's own worker hands the page
 * (packWorld, then unpackWorld), so tests see the world the app sees.
 *
 * Set FRESH=1 to ignore the cache. It holds only what the current code made, compressed, and never more than a few GB.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync, readdirSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import v8 from 'node:v8';
import { deflateSync, inflateSync } from 'node:zlib';
import { generateWorld, packWorld } from '../../src/world/pipeline.js';
import { unpackWorld } from '../../src/app/sim-client.js';
import { modules, reach, ROOT } from './modules.mjs';
import { inWorkers } from './pool.mjs';

const CACHE = join(ROOT, 'tests/.cache');
/** The most the cached worlds may take on disk; the least recently used go first. */
const CAP = 3 * 2 ** 30;

let source = null;
/** A digest of everything the pipeline is made of. */
function sourceKey() {
  if (source) return source;
  const graph = modules('src'), files = [...reach(graph, join(ROOT, 'src', 'app', 'sim-client.js'))].sort();
  const h = createHash('sha1').update(process.versions.v8);
  for (const f of files) h.update(graph.get(f).name).update(graph.get(f).src);
  return (source = h.digest('hex').slice(0, 10));
}

/** A world's file: named by the source that made it, so worlds made by older code are known and thrown away. */
const fileFor = (P) => join(CACHE, `${sourceKey()}-${createHash('sha1').update(JSON.stringify(P)).digest('hex').slice(0, 16)}.world`);

// compressed lightly: a world at the app's own level is hundreds of megabytes raw
const make = async (P) => v8.serialize(packWorld(await generateWorld(structuredClone(P), () => {})));
const read = (file) => unpackWorld(v8.deserialize(inflateSync(readFileSync(file))));

function keep(file, bytes) {
  mkdirSync(CACHE, { recursive: true });
  const part = `${file}.${process.pid}.part`;
  writeFileSync(part, deflateSync(bytes, { level: 1 }));
  try { renameSync(part, file); } catch { rmSync(part, { force: true }); } // another process got there first
}

/** The world of these parameters. */
export async function worldFor(P) {
  const file = fileFor(P);
  if (!process.env.FRESH && existsSync(file)) {
    try { return read(file); } catch { rmSync(file, { force: true }); } // half written or from another Node
  }
  const bytes = await make(P);
  keep(file, bytes);
  return unpackWorld(v8.deserialize(bytes));
}

/** One world made and kept; what a worker does for `worldsFor`. */
export async function makeAndKeep(P) { keep(fileFor(P), await make(P)); }

/**
 * Make many worlds at once, in worker threads, and keep them.
 * @param {object[]} list parameters
 * @param {{fresh?: boolean, load?: boolean}} [o] `fresh` makes them anew whatever is cached; `load: false` only makes them
 * @returns {Promise<object[]>} the worlds, in the order asked (none when not loaded)
 */
export async function worldsFor(list, o = {}) {
  tidy();
  await inWorkers(import.meta.url, 'makeAndKeep', list.filter((P) => o.fresh || process.env.FRESH || !existsSync(fileFor(P))));
  return o.load === false ? [] : list.map((P) => read(fileFor(P)));
}

/** Throw away worlds made by older code, abandoned part files, and the least recently used beyond the cap. */
export function tidy() {
  if (!existsSync(CACHE)) return;
  const kept = [];
  for (const name of readdirSync(CACHE)) {
    const path = join(CACHE, name);
    try {
      const st = statSync(path);
      if (!st.isFile()) continue;
      if (name.endsWith('.part')) { if (Date.now() - st.mtimeMs > 3600e3) rmSync(path, { force: true }); }
      else if (name.endsWith('.world')) { if (!name.startsWith(`${sourceKey()}-`)) rmSync(path, { force: true }); else kept.push({ path, size: st.size, used: Math.max(st.atimeMs, st.mtimeMs) }); }
    } catch { /* gone already */ }
  }
  let total = 0;
  for (const f of kept.sort((a, b) => b.used - a.used)) { total += f.size; if (total > CAP) rmSync(f.path, { force: true }); }
}
