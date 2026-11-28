/**
 * Where the vault's notes come from: serve.py's read-only API (no prompts, sees saves as they happen), or a folder the browser
 * was given read access to. Nothing here writes to the vault.
 */
import { VAULT_DIRS, sectorFromVault } from '../sector/vault.js';

const src = { mode: null, handle: null, pending: null, stamp: null, info: null, timer: null };
export const vaultState = src;

const idb = () => new Promise((res, rej) => { const rq = indexedDB.open('wm2-vault', 1); rq.onupgradeneeded = () => rq.result.createObjectStore('h'); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
const idbGet = (k) => idb().then((db) => new Promise((res) => { const rq = db.transaction('h').objectStore('h').get(k); rq.onsuccess = () => res(rq.result); rq.onerror = () => res(null); })).catch(() => null);
const idbSet = (k, v) => idb().then((db) => new Promise((res) => { const tx = db.transaction('h', 'readwrite'); tx.objectStore('h').put(v, k); tx.oncomplete = () => res(); tx.onerror = () => res(); })).catch(() => {});

async function readFolder(handle, readText) {
  const files = []; let newest = 0;
  async function walk(dir, path) {
    for await (const entry of dir.values()) {
      if (entry.kind === 'directory') { if (!/^(\.obsidian|\.git|\.trash|node_modules|__meta__)$/.test(entry.name)) await walk(entry, `${path}${entry.name}/`); }
      else if (/\.md$/i.test(entry.name)) {
        const file = await entry.getFile();
        newest = Math.max(newest, file.lastModified);
        files.push({ path: path + entry.name, mtime: Math.round(file.lastModified / 1000), text: readText ? await file.text() : '' });
      }
    }
  }
  for (const d of VAULT_DIRS) { try { await walk(await handle.getDirectoryHandle(d), `${d}/`); } catch { /* folder absent */ } }
  return { name: handle.name, stamp: `${files.length}:${newest}`, files };
}

/** Find a source: the server first, then a previously granted folder. Resolves true if one is usable. */
export async function vaultAvailable() {
  try {
    const r = await fetch('/api/vault/info', { cache: 'no-store' });
    if (r.ok) { const j = await r.json(); if (j.ok) { src.mode = 'server'; src.info = j; return true; } }
  } catch { /* no server API */ }
  if (typeof showDirectoryPicker === 'function') {
    const h = await idbGet('handle');
    if (h) {
      try { if ((await h.queryPermission({ mode: 'read' })) === 'granted') { src.mode = 'folder'; src.handle = h; return true; } src.pending = h; } catch { /* stale handle */ }
    }
  }
  return false;
}

export async function vaultPick() {
  let h = src.pending;
  if (h) { try { if ((await h.requestPermission({ mode: 'read' })) === 'granted') { src.handle = h; src.mode = 'folder'; src.pending = null; return true; } } catch { /* ask for a new one */ } }
  h = await showDirectoryPicker({ id: 'wm2-vault', mode: 'read' });
  await idbSet('handle', h);
  src.handle = h; src.mode = 'folder';
  return true;
}

export async function vaultLoad() {
  let data;
  if (src.mode === 'server') {
    const r = await fetch('/api/vault/bundle', { cache: 'no-store' });
    if (!r.ok) throw new Error(`vault server answered ${r.status}`);
    data = await r.json();
    if (!data.ok) throw new Error(data.error || 'vault unavailable');
  } else if (src.mode === 'folder' && src.handle) data = await readFolder(src.handle, true);
  else throw new Error('no vault source');
  src.stamp = data.stamp;
  return { sector: sectorFromVault(data), data };
}

async function currentStamp() {
  if (src.mode === 'server') { const r = await fetch('/api/vault/stamp', { cache: 'no-store' }); if (!r.ok) throw new Error(`vault server answered ${r.status}`); return (await r.json()).stamp; }
  if (src.mode === 'folder' && src.handle) return (await readFolder(src.handle, false)).stamp;
  return null;
}

/** Poll for edits made in Obsidian; `cb` runs when the vault's change stamp moves. */
export function vaultWatch(cb, ms = 4000) {
  vaultUnwatch();
  let busy = false;
  src.timer = setInterval(async () => {
    if (busy || document.hidden) return;
    busy = true;
    try { const s = await currentStamp(); if (s && src.stamp && s !== src.stamp) cb(s); } catch { /* server gone: keep what we have */ }
    busy = false;
  }, ms);
}
export function vaultUnwatch() { if (src.timer) { clearInterval(src.timer); src.timer = null; } }
