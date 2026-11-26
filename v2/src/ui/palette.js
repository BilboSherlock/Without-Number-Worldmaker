/**
 * The command palette and key sheet. Titles match by letters in order, favouring word starts; descriptions match whole words, so
 * typing a tag or a system name finds its worlds. With the box empty, recent picks come first.
 */
import { h, $, bus, clear, settings } from '../app/core.js';
import { app, allWorlds, selectWorld, selectSystem, setView } from '../app/state.js';
import { LAYERS } from '../render/layers.js';

const commands = [];
/** Register a static command: {title, desc, kind, run}. */
export function registerCommand(cmd) { commands.push(cmd); }

/** Everything the palette can currently reach. */
function collect() {
  const out = [...commands];
  for (const [id, title, key] of [['sector', 'Sector', '1'], ['world', 'Surface', '2'], ['settlement', 'Settlement', '3'], ['markets', 'Markets', '4'], ['dossier', 'Dossier', '5'], ['manual', 'Manual', '6']]) {
    out.push({ title: `Go to ${title}`, desc: `view ${key}`, kind: 'view', run: () => setView(id) });
  }
  for (const { system, world } of allWorlds()) {
    out.push({ title: world.name, desc: `${system.name} ${system.hex} ${(world.tags ?? []).join(' ')} TL${world.tech} ${world.atmosphere} ${world.biosphere}`, kind: 'world', run: () => { selectWorld(world.id); } });
  }
  for (const s of app.sector?.systems ?? []) out.push({ title: s.name, desc: `system ${s.hex} ${s.star.name}`, kind: 'system', run: () => { selectSystem(s.id); setView('sector'); } });
  for (const l of LAYERS) out.push({ title: l.name, desc: `surface layer ${l.group}`, kind: 'layer', run: () => { setView('world'); bus.emit('cmd:setlayer', l.id); } });
  for (const st of app.settlements) out.push({ title: st.S.name, desc: `settlement ${st.S.class}`, kind: 'settlement', run: () => { bus.emit('cmd:opensettlement', st.key); } });
  return out;
}

/** Fuzzy score: letters in order, bonuses for word starts and runs. */
function score(title, q) {
  const t = title.toLowerCase();
  let ti = 0, s = 0, run = 0, positions = [];
  for (const ch of q) {
    const i = t.indexOf(ch, ti);
    if (i < 0) return null;
    s += 1 + (i === 0 || /[\s\-:]/.test(t[i - 1]) ? 4 : 0) + (i === ti ? ++run : (run = 0));
    positions.push(i); ti = i + 1;
  }
  return { s: s - t.length * 0.05, positions };
}

function search(q) {
  const all = collect(), recents = settings.get('recent', []);
  if (!q.trim()) return all.filter((c) => recents.includes(`${c.kind}:${c.title}`)).sort((a, b) => recents.indexOf(`${a.kind}:${a.title}`) - recents.indexOf(`${b.kind}:${b.title}`)).slice(0, 12).concat(all.filter((c) => c.kind === 'view').slice(0, 6)).map((c) => ({ c }));
  const ql = q.toLowerCase().trim(), words = ql.split(/\s+/);
  return all.map((c) => {
    const m = score(c.title, ql.replace(/\s+/g, ''));
    const descHit = words.every((w) => (c.desc ?? '').toLowerCase().split(/\W+/).some((d) => d === w || d.startsWith(w) && w.length > 2));
    if (!m && !descHit) return null;
    return { c, s: (m?.s ?? 0) + (descHit ? 2 : 0), positions: m?.positions ?? [] };
  }).filter(Boolean).sort((a, b) => b.s - a.s).slice(0, 40);
}

export function openPalette(prefill = '') {
  const host = $('#overlayHost');
  if (host.firstChild) { closeOverlay(); return; }
  let results = [], sel = 0;
  const input = h('input', { type: 'text', placeholder: 'Type part of any view, system, world, settlement, layer or command…', autocomplete: 'off', spellcheck: 'false' });
  input.value = prefill;
  const list = h('div', { class: 'results' });
  const render = () => {
    results = search(input.value); sel = Math.min(sel, Math.max(0, results.length - 1));
    clear(list, ...results.map((r, i) => {
      const t = r.c.title, pos = new Set(r.positions ?? []);
      const label = [...t].map((ch, k) => (pos.has(k) ? h('mark', ch) : ch));
      return h('div', { class: `res${i === sel ? ' sel' : ''}`, onclick: () => run(i), onmousemove: () => { if (sel !== i) { sel = i; render(); } } }, h('span', label), r.c.desc && r.c.kind !== 'view' ? h('span', { class: 'desc' }, r.c.desc.slice(0, 52)) : null, h('span', { class: 'kind' }, r.c.kind));
    }));
    list.children[sel]?.scrollIntoView({ block: 'nearest' });
  };
  const run = (i) => {
    const r = results[i]; if (!r) return;
    const recents = settings.get('recent', []).filter((x) => x !== `${r.c.kind}:${r.c.title}`);
    settings.set('recent', [`${r.c.kind}:${r.c.title}`, ...recents].slice(0, 20));
    closeOverlay(); r.c.run();
  };
  input.addEventListener('input', () => { sel = 0; render(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(results.length - 1, sel + 1); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); render(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(sel); }
    else if (e.key === 'Escape') closeOverlay();
  });
  host.append(h('div', { class: 'overlay', onmousedown: (e) => { if (e.target.classList.contains('overlay')) closeOverlay(); } }, h('div', { class: 'dialog palette' }, input, list)));
  render(); input.focus();
}

export function closeOverlay() { const host = $('#overlayHost'); host.replaceChildren(); }
bus.on('escape', () => { if ($('#overlayHost').firstChild) closeOverlay(); });

const KEYS = [
  ['Ctrl K or K', 'Command palette'], ['?', 'This key sheet'], ['1 – 6', 'Sector, Surface, Settlement, Markets, Dossier, Manual'], ['/', 'Search the navigator'], ['↑ ↓ Enter', 'Move through the navigator and open (Shift+Enter also simulates)'],
  ['S', 'Simulate the current world'], ['M', 'Cycle the sector map’s market layer'], ['[ ]', 'Previous or next surface layer'], ['G', 'Flat map or globe'], ['N / I', 'Hide or show the navigator / the inspector'],
  ['T', 'Cycle theme'], ['C', 'Toggle scanlines'], ['Esc', 'Close a dialog, clear the search or the map selection'],
];
export function openKeySheet() {
  const host = $('#overlayHost');
  host.replaceChildren(h('div', { class: 'overlay', onmousedown: (e) => { if (e.target.classList.contains('overlay')) closeOverlay(); } },
    h('div', { class: 'dialog' }, h('div', { class: 'dhead' }, h('b', 'Keys'), h('button', { class: 'btn ghost sm', onclick: closeOverlay }, 'Close')),
      h('div', { class: 'dbody' }, h('table', { class: 't keys-table' }, KEYS.map(([k, d]) => h('tr', h('td', h('kbd', k)), h('td', d)))), h('p', { class: 'dim small', style: { marginTop: '12px' } }, 'Single-letter keys do nothing while you are typing in a field.')))));
}
export { KEYS };
