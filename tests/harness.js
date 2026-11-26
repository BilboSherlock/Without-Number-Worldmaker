/* Headless harness: loads the app's scripts, in index.html order, into this Node process so the simulation can run
   without a browser. Used by tests/golden.js.

   The scripts are evaluated in the real global scope (as a browser would), not in a vm sandbox: a sandbox routes
   every global lookup (Math, WM) through an interceptor, which makes timings several times worse than the browser's
   and useless for profiling. One process therefore holds one copy of the app.

   WM_ROOT may point at another checkout of the app (for example a copy of an older version) to compare against. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = process.env.WM_ROOT ? path.resolve(process.env.WM_ROOT) : path.join(__dirname, '..');

/** Script paths in the order index.html loads them. */
function scriptOrder() {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), out = [];
  for (const m of html.matchAll(/<script src="([^"?]+)/g)) out.push(m[1]);
  return out;
}

/** Load the scripts `filter` accepts (all of them by default) and return the WM namespace. */
function load(filter) {
  if (globalThis.WM) throw new Error('the app is already loaded in this process');
  globalThis.window = globalThis;
  for (const rel of scriptOrder()) {
    if (filter && !filter(rel)) continue;
    vm.runInThisContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), { filename: path.join(ROOT, rel) });
  }
  return globalThis.WM;
}

// everything that needs a DOM or a canvas
const UI_SCRIPTS = /^js\/(render|detail|glmap|sector|econui|ui|shell|settlement\/view)\.js$/;
const loadSim = () => load(rel => !UI_SCRIPTS.test(rel));

module.exports = { load, loadSim, scriptOrder, ROOT };
