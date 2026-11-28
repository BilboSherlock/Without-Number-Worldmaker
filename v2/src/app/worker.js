/** Worker entry: runs the planet pipeline off the main thread and streams progress back. */
import { generateWorld, packWorld } from '../world/pipeline.js';

function transferables(obj, out = new Set(), seen = new Set()) {
  if (!obj || typeof obj !== 'object' || seen.has(obj)) return out;
  seen.add(obj);
  if (ArrayBuffer.isView(obj)) { out.add(obj.buffer); return out; }
  for (const v of Object.values(obj)) transferables(v, out, seen);
  return out;
}

self.onmessage = async (e) => {
  const { id, params } = e.data;
  try {
    const W = await generateWorld(params, (label, fraction) => self.postMessage({ id, type: 'progress', label, fraction }));
    const packed = packWorld(W);
    self.postMessage({ id, type: 'done', world: packed }, [...transferables(packed)]);
  } catch (err) {
    self.postMessage({ id, type: 'error', message: err?.message ?? String(err), stack: String(err?.stack ?? '') });
  }
};
