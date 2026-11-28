/**
 * The test runner.
 *
 *   npm test                    the static check, then every test
 *   npm run test:changed        only the test files that reach something changed since the last commit
 *   npm test -- rail starport   only the files whose names hold one of these words
 *   npm test -- -t "golden"     only the tests whose names match
 *   npm run golden              accept the fixture worlds as they are now
 *
 * The check runs first, so a broken import fails in seconds and not after a minute. The fixture worlds are then made side
 * by side, once, and shared by every file (tools/worlds.mjs).
 */
import { spawnSync, execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { modules, reach, rel, ROOT } from './modules.mjs';
import { allWorlds } from '../helpers.js';

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const option = (name) => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1]; };
const changed = flag('--changed'), golden = flag('--golden'), pattern = option('-t'), words = args;

const all = readdirSync(join(ROOT, 'tests')).filter((f) => f.endsWith('.test.js')).map((f) => join(ROOT, 'tests', f));

/** Files changed since the last commit, tracked or not. */
function dirty() {
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  const top = git('rev-parse', '--show-toplevel')[0];
  return [...git('diff', '--name-only', 'HEAD'), ...git('ls-files', '--others', '--exclude-standard', '--full-name', '.')].map((p) => join(top, p));
}

function chosen() {
  let files = all;
  if (golden) files = all.filter((f) => f.endsWith('world.test.js'));
  if (words.length) files = files.filter((f) => words.some((w) => rel(f).includes(w)));
  if (changed) {
    const graph = modules('src', 'tests'), touched = dirty(), code = new Set(touched.filter((p) => graph.has(p)));
    if (touched.some((p) => /helpers\.js|package\.json|tools[\\/](worlds|modules|test|report)\.mjs/.test(p))) return files;
    const hit = files.filter((f) => [...reach(graph, f)].some((p) => code.has(p)) || (f.endsWith('world.test.js') && touched.some((p) => p.endsWith('golden.json'))));
    console.log(`${code.size} changed modules reach ${hit.length} of ${files.length} test files`);
    return hit;
  }
  return files;
}

if (spawnSync(process.execPath, [join(ROOT, 'tests/tools/check.mjs')], { stdio: 'inherit' }).status) process.exit(1);
const files = chosen();
if (!files.length) { console.log('nothing to test'); process.exit(0); }
let began = Date.now();
await allWorlds();
console.log(`fixture worlds ready in ${((Date.now() - began) / 1000).toFixed(1)} s; testing ${files.length} files`);

const run = spawnSync(process.execPath, ['--test', `--test-reporter=${new URL('./report.mjs', import.meta.url).href}`, '--test-reporter-destination=stdout',
  ...(pattern ? [`--test-name-pattern=${pattern}`] : []), ...files], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...(golden ? { GOLDEN_UPDATE: '1' } : {}) } });
process.exit(run.status ?? 1);
