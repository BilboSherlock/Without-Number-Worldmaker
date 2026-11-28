/** The source tree as a graph of modules, shared by the static check and the test runner. */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const rel = (p) => relative(ROOT, p).replaceAll('\\', '/');

const walk = (dir, out = []) => {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out); else if (/\.m?js$/.test(name)) out.push(p);
  }
  return out;
};

/** Source with comments and the text of strings blanked, so that words in prose are not taken for code. */
export function bare(src) {
  return src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, (m) => (m[0] === '/' ? m.replace(/[^\n]/g, ' ') : `${m[0]}${' '.repeat(Math.max(0, m.length - 2))}${m[0]}`));
}

const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(?:([\w*{}\s,$]+?)\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|new URL\(\s*['"]([^'"]+\.js)['"]\s*,\s*import\.meta\.url\s*\)/g;

/** One module: what it imports (resolved), and what it exports. */
function read(path) {
  const src = readFileSync(path, 'utf8'), code = bare(src), imports = [];
  for (const m of src.matchAll(IMPORT)) {
    const spec = m[2] ?? m[3] ?? m[4];
    if (!spec.startsWith('.')) continue;
    const to = resolve(dirname(path), spec), names = [], clause = m[1] ?? '';
    const braces = /\{([^}]*)\}/.exec(clause);
    if (braces) for (const part of braces[1].split(',')) { const name = part.trim().split(/\s+as\s+/)[0]; if (name) names.push(name); }
    imports.push({ spec, to, names, all: clause.includes('*') || !m[1] });
  }
  const exports = [];
  for (const m of code.matchAll(/(?:^|\n)export\s+(?:async\s+)?(?:function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) exports.push(m[1]);
  for (const m of code.matchAll(/(?:^|\n)export\s+(?:const|let|var)\s*\{([^}]*)\}/g)) for (const part of m[1].split(',')) { const name = part.trim().split(/\s*:\s*/).at(-1); if (name) exports.push(name); }
  for (const m of code.matchAll(/(?:^|\n)export\s*\{([^}]*)\}/g)) for (const part of m[1].split(',')) { const name = part.trim().split(/\s+as\s+/).at(-1); if (name) exports.push(name); }
  return { path, name: rel(path), src, code, imports, exports };
}

/** Every module of the given folders, by absolute path. */
export function modules(...folders) {
  const out = new Map();
  for (const folder of folders) {
    const dir = join(ROOT, folder);
    if (existsSync(dir)) for (const p of walk(dir)) out.set(p, read(p));
  }
  return out;
}

/** Everything a module reaches through its imports, itself included. */
export function reach(graph, from, seen = new Set()) {
  if (seen.has(from) || !graph.has(from)) return seen;
  seen.add(from);
  for (const i of graph.get(from).imports) reach(graph, i.to, seen);
  return seen;
}
