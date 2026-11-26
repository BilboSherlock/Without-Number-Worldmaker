/** Runs a world simulation in a worker (or on the main thread when workers are unavailable) and rebuilds the result. */
import { HexSphereGrid } from '../kernel/hexgrid.js';
import { Language } from '../kernel/lang.js';
import { generateWorld } from '../world/pipeline.js';

let seq = 0;

/** Restore what packWorld removed: the grid and the languages. */
export function unpackWorld(W) {
  W.grid = new HexSphereGrid(W.gridSpec.level, W.gridSpec.radius);
  for (const c of W.cultures ?? []) if (c.langSpec) c.lang = Language.fromSpec(c.langSpec);
  return W;
}

/**
 * @param {object} params world parameters
 * @param {(label: string, fraction: number) => void} onProgress
 * @returns {Promise<object>} the world
 */
export function simulate(params, onProgress) {
  const clean = JSON.parse(JSON.stringify(params));
  return new Promise((resolve, reject) => {
    let worker;
    try { worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); } catch (e) { worker = null; }
    if (!worker) { generateWorld(clean, onProgress).then(resolve, reject); return; }
    const id = ++seq;
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.id !== id) return;
      if (m.type === 'progress') onProgress?.(m.label, m.fraction);
      else if (m.type === 'done') { worker.terminate(); resolve(unpackWorld(m.world)); }
      else if (m.type === 'error') { worker.terminate(); reject(new Error(m.message)); }
    };
    worker.onerror = (e) => { // a module worker the browser cannot start: fall back to the main thread
      worker.terminate();
      generateWorld(clean, onProgress).then(resolve, reject);
      void e;
    };
    worker.postMessage({ id, params: clean });
  });
}
