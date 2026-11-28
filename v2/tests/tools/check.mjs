/**
 * Faults that can be found without running the app, in about a second: `node tests/tools/check.mjs` (`npm run check`).
 *
 * Errors (these fail): a file that does not parse; an import of a file or a name that does not exist; a layer reaching up
 * into one above it; a file whose line endings are mixed. Warnings (read them before adding code): the same name exported
 * by two modules, which is usually one job done twice; exports nothing uses; import cycles.
 *
 * `node tests/tools/check.mjs --find <word>` lists where a thing is defined and who uses it: look before writing.
 */
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { modules, rel, ROOT } from './modules.mjs';

const graph = modules('src', 'tests'), errors = [], warnings = [];
const source = [...graph.values()].filter((m) => m.name.startsWith('src/'));

const find = process.argv.indexOf('--find');
if (find >= 0) {
  const word = process.argv[find + 1] ?? '', rx = new RegExp(word, 'i');
  for (const m of graph.values()) {
    for (const name of m.exports) {
      if (!rx.test(name)) continue;
      const users = [...graph.values()].filter((u) => u.imports.some((i) => i.to === m.path && i.names.includes(name))).map((u) => u.name);
      console.log(`${name}  defined in ${m.name}\n  used by ${users.join(', ') || 'nobody'}`);
    }
    // the first line of the module's own description, when it speaks of the thing
    const about = /^\/\*\*\s*\n?\s*\*?\s*([^\n]*)/.exec(m.src)?.[1] ?? '';
    if (rx.test(about)) console.log(`module ${m.name}: ${about}`);
  }
  process.exit(0);
}

/* ---------- parsing ---------- */
const broken = [];
for (const m of graph.values()) {
  try { execFileSync(process.execPath, ['--check', m.path], { stdio: 'pipe' }); } catch (e) { broken.push(`${m.name}: ${String(e.stderr).split('\n').slice(0, 5).join(' | ')}`); }
  if (process.env.CHECK_ONLY_FIRST && broken.length) break;
}
errors.push(...broken);

/* ---------- imports ---------- */
for (const m of graph.values()) {
  for (const i of m.imports) {
    if (!existsSync(i.to)) { errors.push(`${m.name}: imports ${i.spec}, which does not exist`); continue; }
    const target = graph.get(i.to);
    if (!target || /export\s*\*/.test(target.code)) continue;
    for (const name of i.names) if (name !== 'default' && !target.exports.includes(name)) errors.push(`${m.name}: imports { ${name} } from ${target.name}, which does not export it`);
  }
}

/* ---------- layers: each folder may import only itself and what is under it ---------- */
const LAYER = { kernel: 0, data: 0, world: 2, network: 2, surface: 2, ways: 2, settlement: 2, sector: 2, economy: 2, render: 3, app: 4, ui: 5 };
const layer = (name) => (name === 'src/main.js' ? 6 : LAYER[name.split('/')[1]] ?? 2);
for (const m of source) {
  for (const i of m.imports) {
    const to = rel(i.to);
    if (to.startsWith('src/') && layer(to) > layer(m.name) && !(m.name.startsWith('src/render/') && to.startsWith('src/app/core'))) errors.push(`${m.name}: reaches up into ${to}`);
  }
}

/* ---------- line endings ---------- */
for (const m of graph.values()) {
  const crlf = (m.src.match(/\r\n/g) ?? []).length, lf = (m.src.match(/\n/g) ?? []).length;
  if (crlf && crlf !== lf) errors.push(`${m.name}: ${crlf} CRLF and ${lf - crlf} LF lines`);
}

/* ---------- one job, one place ---------- */
// the same name for two different things, and why that is right
const DISTINCT = {
  GOVERNMENTS: 'forms of a polity (data/civ) and of a town (settlement tables)',
  TAGS: 'world tags (swn) and trade tags (trade)',
  CLASSES: 'settlement classes (settlement tables) and trade classes (trade)',
  WATER: 'a town’s water supply (settlement tables) and the surface’s kinds of water',
};
const owners = new Map();
for (const m of source) for (const name of m.exports) (owners.get(name) ?? owners.set(name, []).get(name)).push(m.name);
// names that are meant to be the same in two places: raw tables and the module that reads them
const twins = (list) => list.length === 2 && list.some((n) => n.replace('.data.js', '.js') === list.find((o) => o !== n));
for (const [name, list] of owners) if (list.length > 1 && !twins(list) && !DISTINCT[name]) warnings.push(`${name} is exported by ${list.join(' and ')}`);

const used = new Map();
for (const m of graph.values()) for (const i of m.imports) { const set = used.get(i.to) ?? used.set(i.to, new Set()).get(i.to); if (i.all) set.add('*'); for (const n of i.names) set.add(n); }
for (const m of source) {
  const set = used.get(m.path) ?? new Set();
  if (set.has('*')) continue;
  const idle = m.exports.filter((name) => !set.has(name) && (m.code.match(new RegExp(`\\b${name.replace('$', '\\$')}\\b`, 'g')) ?? []).length < 2);
  if (idle.length) warnings.push(`${m.name}: nothing uses ${idle.join(', ')}`);
}

const state = new Map(), cycles = [];
const visit = (path, trail) => {
  if (state.get(path) === 2) return;
  if (state.get(path) === 1) { cycles.push([...trail.slice(trail.indexOf(path)), path].map(rel).join(' → ')); return; }
  state.set(path, 1);
  for (const i of graph.get(path)?.imports ?? []) if (graph.has(i.to)) visit(i.to, [...trail, path]);
  state.set(path, 2);
};
for (const m of source) visit(m.path, []);
for (const c of cycles) warnings.push(`cycle: ${c}`);

for (const w of warnings) console.log(`warning  ${w}`);
for (const e of errors) console.log(`ERROR    ${e}`);
console.log(`${graph.size} modules: ${errors.length} errors, ${warnings.length} warnings (${rel(ROOT) || '.'})`);
process.exit(errors.length ? 1 : 0);
