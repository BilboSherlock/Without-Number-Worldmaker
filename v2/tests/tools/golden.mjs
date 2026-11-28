/**
 * What a world's behaviour boils down to, and what it means when that moves. Fields are listed in the order the pipeline
 * makes them, so the first one to differ points at the stage that changed; later ones usually only follow from it.
 */
import { createHash } from 'node:crypto';

/** [name, the stage that writes it] */
const FIELDS = [
  ['elev', 'tectonics and erosion'], ['tempAnn', 'climate'], ['precipAnn', 'climate'], ['discharge', 'hydrology'], ['biome', 'biomes'],
  ['pop', 'history'], ['owner', 'history'],
];

const hash = (v) => createHash('sha1').update(ArrayBuffer.isView(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : JSON.stringify(v)).digest('hex').slice(0, 16);
const round = (v) => Number(v.toPrecision(4));

function summary(a) {
  let min = Infinity, max = -Infinity, sum = 0, set = 0;
  for (let i = 0; i < a.length; i++) { const v = a[i]; if (v < min) min = v; if (v > max) max = v; sum += v; if (v) set++; }
  return { hash: hash(a), mean: round(sum / a.length), min: round(min), max: round(max), set };
}

export function fingerprint(W) {
  const out = {};
  for (const [name] of FIELDS) if (W[name]) out[name] = summary(W[name]);
  const towns = (W.cities ?? []).filter((c) => c.alive), events = {};
  for (const e of W.history ?? []) events[e.type] = (events[e.type] ?? 0) + 1;
  out.towns = { hash: hash((W.cities ?? []).map((c) => [c.name, c.cell, Math.round(c.total), c.founded])), count: towns.length, largest: [...towns].sort((a, b) => b.total - a.total).slice(0, 5).map((c) => `${c.name} ${Math.round(c.total)}`) };
  out.history = { hash: hash(W.history ?? []), events };
  out.totalPop = W.totalPop ?? 0;
  return out;
}

const say = (v) => (Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? Object.entries(v).map(([k, n]) => `${k} ${n}`).join(', ') : v);

/** How two sets of fingerprints differ, as lines a person can act on; empty when they do not. */
export function explain(then, now) {
  const lines = [];
  for (const [world, a] of Object.entries(now)) {
    const b = then[world];
    if (!b) { lines.push(`${world}: not recorded`); continue; }
    const parts = [];
    for (const key of Object.keys(a)) {
      const x = b[key], y = a[key];
      if (typeof y !== 'object') { if (x !== y) parts.push(`  ${key} ${x} → ${y}`); continue; }
      if (x?.hash === y.hash) continue;
      const diffs = Object.keys(y).filter((k) => k !== 'hash' && JSON.stringify(x?.[k]) !== JSON.stringify(y[k])).map((k) => `${k} ${say(x?.[k] ?? '?')} → ${say(y[k])}`);
      parts.push(`  ${key}: ${diffs.join('; ') || 'values moved within the same range'}`);
    }
    if (!parts.length) continue;
    const first = FIELDS.find(([name]) => then[world]?.[name]?.hash !== a[name]?.hash);
    lines.push(`${world}: first differs at ${first ? `${first[0]} (${first[1]})` : 'towns or history'}`, ...parts);
  }
  return lines;
}
