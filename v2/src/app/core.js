/** Application foundation: DOM helpers, a tiny event bus, persisted settings, toasts and the progress line. */

/* ---------- DOM ---------- */

/**
 * Create an element. Attributes: `class`, `style` (object), `on<Event>` handlers, `html`, `dataset`, booleans; children may be
 * strings, nodes, arrays or null.
 */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { children.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  append(el, children);
  return el;
}
export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function clear(el, ...children) { el.replaceChildren(); append(el, children); return el; }
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Definition list from [label, value] pairs (null values are skipped). */
export function kv(pairs) {
  const dl = h('dl', { class: 'kv' });
  for (const [k, v] of pairs) if (v !== null && v !== undefined && v !== '') dl.append(h('dt', k), h('dd', v));
  return dl;
}

export function bar(label, value, max = 1, text) {
  return h('div', { class: 'barrow' }, h('span', label), h('div', { class: 'bar' }, h('i', { style: { width: `${Math.max(0, Math.min(1, value / (max || 1))) * 100}%` } })), h('b', text ?? `${Math.round((value / (max || 1)) * 100)}`));
}

/** A small inline line chart. */
export function sparkline(values, { color = 'var(--accent)', height = 42, labels, fill = true } = {}) {
  const w = 240, pad = 3, mn = Math.min(...values), mx = Math.max(...values), span = mx - mn || 1;
  const pts = values.map((v, i) => [pad + (i / Math.max(1, values.length - 1)) * (w - 2 * pad), height - pad - ((v - mn) / span) * (height - 2 * pad)]);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
  const svg = h('div', { html: `<svg class="spark" viewBox="0 0 ${w} ${height}" preserveAspectRatio="none">${fill ? `<path d="${d}L${pts.at(-1)[0]},${height}L${pts[0][0]},${height}Z" fill="${color}" opacity=".14"/>` : ''}<path d="${d}" fill="none" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>` });
  if (labels) svg.append(h('div', { class: 'faint small mono', style: { display: 'flex', justifyContent: 'space-between' } }, ...labels.map((l) => h('span', l))));
  return svg;
}

export const sectionTitle = (title, aside) => h('div', { class: 'sectitle' }, h('span', title), aside ? h('span', { class: 'faint', style: { textTransform: 'none', letterSpacing: 0, fontWeight: 400 } }, aside) : null);

export async function download(filename, text, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

/* ---------- events ---------- */

const listeners = new Map();
export const bus = {
  on(event, fn) { (listeners.get(event) ?? listeners.set(event, new Set()).get(event)).add(fn); return () => listeners.get(event)?.delete(fn); },
  emit(event, data) { for (const fn of [...(listeners.get(event) ?? [])]) { try { fn(data); } catch (e) { console.error(`handler for "${event}" failed`, e); } } },
};

/* ---------- settings (browser local storage; every access is guarded) ---------- */

export const settings = {
  get(key, fallback) { try { const v = localStorage.getItem(`wm2:${key}`); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`wm2:${key}`, JSON.stringify(value)); } catch { /* storage unavailable: the app works without it */ } },
};

/* ---------- toasts and progress ---------- */

export function toast(title, text = '', kind = 'ok', ms = 4200) {
  const host = $('#toasts');
  if (!host) return;
  const t = h('div', { class: `toast ${kind}`, onclick: () => t.remove() }, h('b', title), text ? h('span', text) : null);
  host.append(t);
  setTimeout(() => t.remove(), kind === 'error' ? ms * 2 : ms);
}

export function setProgress(frac, label) {
  const line = $('#progressline');
  if (!line) return;
  line.hidden = frac === null;
  if (frac !== null) { line.firstElementChild.style.width = `${Math.round(frac * 100)}%`; line.lastElementChild.textContent = label ?? ''; }
}

export const status = (text) => { const el = $('#statusText'); if (el) el.textContent = text; };

/** Count a displayed number up to its value (instant when motion is off). */
export function countUp(el, to, fmt = (v) => Math.round(v).toLocaleString('en')) {
  if (document.body.classList.contains('nomotion') || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = fmt(to); return; }
  const t0 = performance.now(), dur = 600;
  const tick = (t) => { const k = Math.min(1, (t - t0) / dur); el.textContent = fmt(to * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(tick); else el.textContent = fmt(to); };
  requestAnimationFrame(tick);
}

export const debounce = (fn, ms = 120) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
