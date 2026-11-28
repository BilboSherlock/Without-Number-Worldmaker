/** The tools' one way of working side by side: run a module's exported function over many items in worker threads. */
import { availableParallelism } from 'node:os';
import { pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

/** Whether this module is the program that was run (and not imported, or loaded by a worker). */
export const isProgram = (meta) => isMainThread && !!process.argv[1] && meta.url === pathToFileURL(process.argv[1]).href;

/**
 * @param {string} module URL of the module holding the function
 * @param {string} name its export
 * @param {any[]} items one call each; items and results must be plain data
 * @returns {Promise<any[]>} the results, in the order of the items
 */
export async function inWorkers(module, name, items, lanes = Math.max(1, availableParallelism() - 2)) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(lanes, items.length) }, () => new Promise((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { pool: true, module, name } });
    const feed = () => { if (next >= items.length) { worker.terminate(); done(); return; } const i = next++; worker.postMessage({ i, item: items[i] }); };
    worker.on('message', (m) => { if (m.error) { worker.terminate(); fail(new Error(m.error)); return; } out[m.i] = m.out; feed(); });
    worker.on('error', fail);
    feed();
  })));
  return out;
}

if (!isMainThread && workerData?.pool) {
  const loaded = import(workerData.module);
  parentPort.on('message', async ({ i, item }) => {
    try { parentPort.postMessage({ i, out: await (await loaded)[workerData.name](item) }); } catch (e) { parentPort.postMessage({ error: String(e.stack ?? e) }); }
  });
}
