/** The application shell: tabs, breadcrumbs, themes, resizable panels, vault light and the keyboard. */
import { h, $, $$, clear, bus, settings, toast, status } from '../app/core.js';
import { app, setView, currentWorld, currentSystem, selectSystem } from '../app/state.js';
import { openPalette, openKeySheet } from './palette.js';

export const VIEWS = [
  { id: 'sector', title: 'Sector', key: '1' },
  { id: 'world', title: 'Surface', key: '2' },
  { id: 'settlement', title: 'Settlement', key: '3' },
  { id: 'markets', title: 'Markets', key: '4' },
  { id: 'dossier', title: 'Dossier', key: '5' },
  { id: 'manual', title: 'Manual', key: '6' },
];
export const THEMES = ['slate', 'amber', 'green', 'ice', 'parchment'];

/** Views that want the inspector (the document views have no use for it). */
const NO_INSPECTOR = new Set(['dossier', 'manual']);

export function initShell() {
  const tabs = $('#tabs');
  for (const v of VIEWS) tabs.append(h('button', { dataset: { view: v.id }, onclick: () => setView(v.id) }, h('kbd', v.key), v.title));
  bus.on('view', applyView);
  bus.on('select', renderCrumbs); bus.on('sector', renderCrumbs); bus.on('view', renderCrumbs);
  applyTheme(settings.get('theme', 'slate'));
  document.body.classList.toggle('crt', settings.get('crt', false));
  document.body.classList.toggle('nomotion', settings.get('nomotion', false));
  $('#themeBtn').onclick = cycleTheme;
  $('#crtBtn').onclick = toggleScanlines;
  $('#paletteBtn').onclick = () => openPalette();
  panels();
  keyboard();
  applyView(app.view);
  renderCrumbs();
}

export function applyTheme(name) {
  if (!THEMES.includes(name)) name = 'slate';
  document.body.dataset.theme = name;
  settings.set('theme', name);
  bus.emit('theme', name);
}
export function cycleTheme() {
  const next = THEMES[(THEMES.indexOf(document.body.dataset.theme) + 1) % THEMES.length];
  applyTheme(next);
  status(`theme: ${next}`);
}
export function toggleScanlines() { const on = document.body.classList.toggle('crt'); settings.set('crt', on); }
export function toggleMotion() { const off = document.body.classList.toggle('nomotion'); settings.set('nomotion', off); toast(off ? 'Motion off' : 'Motion on'); }

function applyView(view) {
  for (const v of VIEWS) $(`#view-${v.id}`)?.classList.toggle('on', v.id === view);
  for (const b of $$('#tabs button')) b.classList.toggle('active', b.dataset.view === view);
  for (const el of $$('[data-for]')) el.classList.toggle('on', el.dataset.for.split(' ').includes(view));
  const app$ = $('#app');
  app$.classList.toggle('no-insp', NO_INSPECTOR.has(view) || settings.get('hideInsp', false));
  app$.classList.toggle('no-rail', settings.get('hideRail', false));
  bus.emit('viewshown', view);
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

function renderCrumbs() {
  const el = $('#crumbs');
  const sys = currentSystem(), w = currentWorld();
  const parts = [h('a', { onclick: () => setView('sector') }, app.sector?.name ?? 'No sector')];
  if (sys) parts.push(h('a', { onclick: () => { selectSystem(sys.id); setView('sector'); } }, sys.name));
  if (w && w.name !== sys?.name) parts.push(h('a', { onclick: () => setView('world') }, w.name));
  else if (w && sys?.worlds.length > 1) parts.push(h('a', { onclick: () => setView('world') }, w.name));
  if (app.view === 'settlement' && app.settlementKey) { const s = app.settlements.find((x) => x.key === app.settlementKey); if (s) parts.push(h('span', s.S.name)); }
  clear(el, ...parts.map((p) => h('span', p)));
}

/* ---------- panels: hide, resize ---------- */

function panels() {
  const root = document.documentElement;
  const rw = settings.get('railW', 300), iw = settings.get('inspW', 360);
  root.style.setProperty('--rail-w', `${rw}px`); root.style.setProperty('--insp-w', `${iw}px`);
  const drag = (handle, prop, store, side, min, max) => {
    handle.addEventListener('pointerdown', (e) => {
      handle.setPointerCapture(e.pointerId); handle.classList.add('drag');
      const move = (ev) => { const w = Math.max(min, Math.min(max, side === 'left' ? ev.clientX : window.innerWidth - ev.clientX)); root.style.setProperty(prop, `${w}px`); window.dispatchEvent(new Event('resize')); };
      const up = () => { handle.classList.remove('drag'); handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); settings.set(store, parseInt(getComputedStyle(root).getPropertyValue(prop), 10)); };
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up);
    });
    handle.addEventListener('dblclick', () => { root.style.setProperty(prop, side === 'left' ? '300px' : '360px'); settings.set(store, side === 'left' ? 300 : 360); window.dispatchEvent(new Event('resize')); });
  };
  drag($('#railResizer'), '--rail-w', 'railW', 'left', 220, 520);
  drag($('#inspResizer'), '--insp-w', 'inspW', 'right', 260, 640);
}

export function togglePanel(which) {
  const key = which === 'rail' ? 'hideRail' : 'hideInsp';
  settings.set(key, !settings.get(key, false));
  applyView(app.view);
}

/* ---------- keyboard ---------- */

function keyboard() {
  window.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); return; }
    if (e.key === 'Escape') { bus.emit('escape'); return; }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '?') { e.preventDefault(); openKeySheet(); return; }
    const view = VIEWS.find((v) => v.key === e.key);
    if (view) { setView(view.id); return; }
    switch (e.key.toLowerCase()) {
      case 'k': e.preventDefault(); openPalette(); break;
      case '/': e.preventDefault(); $('#navSearch').focus(); break;
      case 't': cycleTheme(); break;
      case 'c': toggleScanlines(); break;
      case 'n': togglePanel('rail'); break;
      case 'i': togglePanel('insp'); break;
      case 's': bus.emit('cmd:simulate'); break;
      case 'm': bus.emit('cmd:marketlayer'); break;
      case '[': bus.emit('cmd:layer', -1); break;
      case ']': bus.emit('cmd:layer', 1); break;
      case 'g': bus.emit('cmd:globe'); break;
      default: break;
    }
  });
}

/** The vault chip: linked to notes or generated. */
export function setVaultLight(linked, label) {
  const chip = $('#vaultChip');
  chip.classList.toggle('ok', linked);
  $('#vaultLabel').textContent = label ?? (linked ? 'vault linked' : 'generated');
}
