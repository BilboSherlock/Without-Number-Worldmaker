/**
 * The worlds of your own vault, for tools: read exactly as the app reads them (sector/vault.js), from disk, and never
 * written to. The vault is the one serve.py serves: a path given, or WM_VAULT, or the path written in vault.local.
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, basename } from 'node:path';
import { VAULT_DIRS, sectorFromVault } from '../../src/sector/vault.js';
import { paramsFromWorld, applyWorldRules, SIM_LEVEL } from '../../src/world/params.js';
import { ROOT } from './modules.mjs';

export function vaultPath(given) {
  const fallback = () => { const local = join(ROOT, 'vault.local'); return existsSync(local) ? readFileSync(local, 'utf8').replace(/^\uFEFF/, '').trim() : ''; };
  return given || process.env.WM_VAULT || fallback();
}

function notes(root, dir, out) {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.') || name === '__meta__' || name === 'node_modules') continue;
    const path = join(dir, name), st = statSync(path);
    if (st.isDirectory()) notes(root, path, out);
    else if (/\.md$/i.test(name) && st.size <= 600 * 1024) out.push({ path: relative(root, path).replaceAll('\\', '/'), mtime: st.mtimeMs, text: readFileSync(path, 'utf8') });
  }
  return out;
}

/** Every world of the vault's sector as the app would simulate it: [{name, P}]. */
export function vaultWorlds(given) {
  const root = vaultPath(given);
  if (!root || !existsSync(root)) throw new Error(`no vault at ${root}`);
  const files = [];
  for (const dir of VAULT_DIRS) if (existsSync(join(root, dir))) notes(root, join(root, dir), files);
  const sector = sectorFromVault({ name: basename(root), stamp: '', files });
  return sector.systems.flatMap((s) => s.worlds).map((w) => { const P = paramsFromWorld(w); P.res = SIM_LEVEL; return { name: w.name, P: applyWorldRules(P) }; });
}
