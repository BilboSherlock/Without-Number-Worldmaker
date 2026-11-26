/** The navigator: every system and world, searchable by name, hex, tag, tech level, atmosphere or trade class. */
import { h, $, clear, bus } from '../app/core.js';
import { app, selectSystem, selectWorld, simulateWorld, setView } from '../app/state.js';
import { byKey, ATMOSPHERE } from '../data/swn.js';

let rows = [], cursor = -1;

export function initNavigator() {
  const input = $('#navSearch'), tree = $('#navTree');
  input.addEventListener('input', render);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { input.value = ''; render(); input.blur(); }
    else if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); tree.focus(); if (e.key === 'Enter') activate(e.shiftKey); else move(1); }
  });
  tree.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); } else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); } else if (e.key === 'Enter') { e.preventDefault(); activate(e.shiftKey); }
  });
  for (const ev of ['sector', 'select', 'world', 'running']) bus.on(ev, render);
  bus.on('escape', () => { if (document.activeElement === input) { input.value = ''; render(); } });
  render();
}

function matches(sys, w, q) {
  if (!q) return true;
  const E = app.economy?.byId.get(w.id);
  const hay = [sys.name, w.name, sys.hex, ...(w.tags ?? []), `TL${w.tech}`, byKey(ATMOSPHERE, w.atmosphere).n, w.biosphere, w.population, E?.cls ?? ''].join(' ').toLowerCase();
  return q.split(/\s+/).every((t) => hay.includes(t));
}

function render() {
  const tree = $('#navTree'), q = $('#navSearch').value.trim().toLowerCase();
  rows = [];
  const els = [];
  let shown = 0, total = 0;
  for (const sys of app.sector?.systems ?? []) {
    const hits = sys.worlds.filter((w) => matches(sys, w, q));
    total += sys.worlds.length;
    if (!hits.length) continue;
    shown += hits.length;
    const sysRow = h('div', { class: `sys${app.systemId === sys.id && app.view === 'sector' ? ' sel' : ''}`, onclick: () => { selectSystem(sys.id); setView('sector'); } },
      h('span', { class: 'star', style: { background: sys.star.color, boxShadow: `0 0 6px ${sys.star.color}` } }), h('span', sys.name), h('span', { class: 'hex' }, sys.hex));
    rows.push({ el: sysRow, kind: 'system', sys });
    els.push(sysRow);
    for (const w of hits) {
      const done = app.worlds.has(w.id), running = app.running.has(w.id);
      const row = h('div', { class: `wld${app.worldId === w.id ? ' sel' : ''}`, onclick: () => { selectWorld(w.id); if (app.view === 'sector') setView('world'); }, ondblclick: () => simulateWorld(w.id) },
        h('span', w.name), h('span', { class: 'wmeta' }, running ? `${Math.round((app.running.get(w.id).fraction ?? 0) * 100)}%` : `TL${w.tech}`), done ? h('span', { class: 'sim', title: 'simulated' }) : null);
      rows.push({ el: row, kind: 'world', sys, world: w });
      els.push(row);
    }
  }
  clear(tree, ...els);
  const selIdx = rows.findIndex((r) => (r.kind === 'world' && r.world.id === app.worldId));
  cursor = selIdx;
  const title = document.querySelector('#navSearch');
  title.title = `${shown} of ${total} worlds`;
}

function move(d) {
  if (!rows.length) return;
  cursor = Math.max(0, Math.min(rows.length - 1, (cursor < 0 ? 0 : cursor) + d));
  rows.forEach((r, i) => r.el.classList.toggle('sel', i === cursor));
  rows[cursor].el.scrollIntoView({ block: 'nearest' });
}

function activate(simulate) {
  const r = rows[cursor < 0 ? 0 : cursor];
  if (!r) return;
  if (r.kind === 'system') { selectSystem(r.sys.id); setView('sector'); }
  else { selectWorld(r.world.id); if (app.view === 'sector') setView('world'); if (simulate) simulateWorld(r.world.id); }
}
