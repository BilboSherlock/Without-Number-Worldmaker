/** A ground worker: holds its own surface of the world and does the ground work it is sent. */
import { HexSphereGrid } from '../kernel/hexgrid.js';
import { surfaceOf } from '../surface/field.js';
import { coverOf } from '../surface/cover.js';
import { paintRows } from './ground-paint.js';

let surface = null;
const bases = new Map();

self.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === 'world') {
      const W = m.world;
      W.grid = HexSphereGrid.restore(W.grid);
      surface = surfaceOf(W);
      bases.clear();
    } else if (m.type === 'base') bases.set(m.key, m.colors);
    else if (m.type === 'cleared') surface.cleared = m.towns;
    else if (m.type === 'rows') {
      const out = paintRows(surface, m.job, bases.get(m.base), m.y0, m.y1);
      self.postMessage({ ticket: m.ticket, y0: m.y0, ...out }, [out.px.buffer, out.z.buffer, out.water.buffer]);
    } else if (m.type === 'objects') {
      self.postMessage({ ticket: m.ticket, part: m.part, found: coverOf(surface.W).objectsOn(m.level, m.hexes) });
    }
  } catch (err) {
    self.postMessage({ ticket: m.ticket, error: String(err?.stack ?? err) });
  }
};
