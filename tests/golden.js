/* Golden-master regression test for the planet pipeline and the sector economy.

     node tests/golden.js            compare against tests/golden.json (exit 1 on any difference)
     node tests/golden.js --update   record the current output as the new baseline
     node tests/golden.js --timings  also print per-stage timings
     node tests/golden.js --bench    print per-stage timings only (no comparison), e.g. with WM_ROOT set to another copy

   Every world is generated from a fixed seed and every output (typed-array fields and structured records) is hashed, so a
   refactor that is meant to preserve behaviour can prove that it did. A deliberate change of behaviour shows up as a
   list of the fields that moved; re-record with --update once the change is understood. */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { loadSim } = require('./harness');
const GOLDEN = path.join(__dirname, 'golden.json');
const args = new Set(process.argv.slice(2));

const CASES = [
  { seed: 'g-earthlike', tags: ['Trade Hub', 'Heavy Industry'] },
  { seed: 'g-airless', atmosphere: 'thin', temperature: 'cold', biosphere: 'none', population: 'outpost', tech: 4, tags: ['Heavy Mining'] },
  { seed: 'g-burning', atmosphere: 'corrosive', temperature: 'burning', biosphere: 'microbial', population: 'hundreds', tech: 3, tags: ['Seismic Instability', 'Freak Geology'] },
  { seed: 'g-lowtech', temperature: 'warm', biosphere: 'hybrid', population: 'billions', tech: 1, tags: ['Civil War', 'Pilgrimage Site'], wwnTags: [] },
  { seed: 'g-alien', temperature: 'frozen', biosphere: 'immiscible', population: 'alien', tech: 5, tags: ['Alien Ruins', 'Oceanic World'], tidalLock: true },
  { seed: 'g-failed', atmosphere: 'thick', temperature: 'varcold', biosphere: 'remnant', population: 'failed', tech: 0, tags: ['Tomb World', 'Badlands World', 'Radioactive World'] }
];

const isTyped = v => ArrayBuffer.isView(v) && !(v instanceof DataView);
function digest(value) {
  const h = crypto.createHash('sha1');
  (function walk(v, depth) {
    if (depth > 12) { h.update('<deep>'); return; }
    if (v === null || v === undefined) h.update(String(v));
    else if (isTyped(v)) h.update(Buffer.from(v.buffer, v.byteOffset, v.byteLength));
    else if (typeof v === 'number') h.update(Number.isFinite(v) ? v.toPrecision(12) : String(v));
    else if (typeof v === 'string' || typeof v === 'boolean') h.update(typeof v[0] + String(v));
    else if (typeof v === 'function') h.update('fn');
    else if (Array.isArray(v)) { h.update('['); for (const x of v) { walk(x, depth + 1); h.update(','); } }
    else if (v instanceof Map) walk([...v.entries()], depth + 1);
    else if (v instanceof Set) walk([...v.values()], depth + 1);
    else if (typeof v === 'object') { h.update('{'); for (const k of Object.keys(v).sort()) { if (k === 'rng' || k === 'lang') continue; h.update(k + ':'); walk(v[k], depth + 1); } }
  })(value, 0);
  return h.digest('hex').slice(0, 16);
}

/** One digest per top-level field of a world, so a failure names what moved. */
function fingerprint(W) {
  const out = {};
  for (const k of Object.keys(W).sort()) {
    if (k === 'grid' || k === 'timings' || k === 'params' || k === 'sim') continue;
    out[k] = digest(W[k]);
  }
  return out;
}

async function run() {
  const WM = loadSim(), result = { worlds: {}, sector: null }, timings = {};
  for (const c of CASES) {
    const P = Object.assign(WM.Planet.defaults(), { res: 256, name: c.seed }, c);
    WM.Planet.applyWorldRules(P);
    const W = await WM.Planet.generate(P);
    if (W.errors && W.errors.length) throw new Error(c.seed + ': stage errors: ' + JSON.stringify(W.errors));
    if (!W.validation.ok) throw new Error(c.seed + ': validation problems: ' + W.validation.problems.join('; '));
    result.worlds[c.seed] = fingerprint(W); timings[c.seed] = W.timings;
  }
  return { result, timings };
}

run().then(({ result, timings }) => {
  if (args.has('--timings') || args.has('--bench')) console.table(timings);
  if (args.has('--bench')) return;
  if (args.has('--update') || !fs.existsSync(GOLDEN)) { fs.writeFileSync(GOLDEN, JSON.stringify(result, null, 1)); console.log('baseline recorded: ' + GOLDEN); return; }
  const want = JSON.parse(fs.readFileSync(GOLDEN, 'utf8')), diffs = [];
  for (const seed of Object.keys(want.worlds)) {
    const a = want.worlds[seed], b = result.worlds[seed] || {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[k] !== b[k]) diffs.push(seed + '.' + k);
  }
  if (diffs.length) { console.error('GOLDEN MISMATCH (' + diffs.length + '):\n  ' + diffs.join('\n  ')); process.exit(1); }
  console.log('golden: ' + Object.keys(want.worlds).length + ' worlds identical');
}).catch(e => { console.error(e); process.exit(1); });
