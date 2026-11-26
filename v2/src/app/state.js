/** Application state and the operations on it. Views read `app` and listen on the bus; they never change it directly. */
import { bus, toast, setProgress } from './core.js';
import { paramsFromWorld, applyWorldRules } from '../world/params.js';
import { simulate } from './sim-client.js';
import { SectorEconomy } from '../economy/market.js';
import { generateSector } from '../sector/generate.js';

export const app = {
  sector: null,
  view: 'sector',
  systemId: null,
  worldId: null,
  townId: null, // the planet town (city id) being inspected on the current world
  worlds: new Map(), // worldId -> { W, P, at }
  running: new Map(), // worldId -> { label, fraction }
  edits: new Map(), // worldId -> partial parameter overrides from the world form
  economy: null,
  settlements: [], // session settlements: { key, worldId, townId, S, plan, input }
  settlementKey: null,
  vault: { linked: false, name: '', counts: null, issues: [], live: true },
};

export const KEEP_WORLDS = 4;

export const systemOf = (id) => app.sector?.systems.find((s) => s.id === id) ?? null;
export const worldOf = (id) => { for (const s of app.sector?.systems ?? []) for (const w of s.worlds) if (w.id === id) return w; return null; };
export const allWorlds = () => (app.sector?.systems ?? []).flatMap((s) => s.worlds.map((w) => ({ system: s, world: w })));
export const currentWorld = () => worldOf(app.worldId);
export const currentSystem = () => systemOf(app.systemId);
export const simulated = (id = app.worldId) => app.worlds.get(id)?.W ?? null;

/** Parameters for a world: the SWN-derived defaults plus the user's edits from the form. */
export function paramsFor(worldId) {
  const w = worldOf(worldId);
  if (!w) return null;
  const P = paramsFromWorld(w);
  Object.assign(P, app.edits.get(worldId) ?? {});
  if (app.edits.get(worldId)?.landFrac !== undefined) P.landFracUserSet = true;
  P.res = app.edits.get(worldId)?.res ?? app.defaultRes ?? 7;
  return applyWorldRules(P);
}

export function editParams(worldId, patch) {
  app.edits.set(worldId, { ...(app.edits.get(worldId) ?? {}), ...patch });
  bus.emit('params', worldId);
}

export function resetParams(worldId) { app.edits.delete(worldId); bus.emit('params', worldId); }

function rebuildEconomy({ carry = false } = {}) {
  const simulatedMap = {};
  for (const [id, rec] of app.worlds) if (rec.W.economy) simulatedMap[id] = rec.W.economy;
  const old = app.economy;
  app.economy = new SectorEconomy(app.sector, { simulated: simulatedMap, seed: app.sector.seed });
  if (carry && old) app.economy.carryOver(old);
  bus.emit('economy');
}

/**
 * Install a sector. When `preserve` is set (a live vault reload), simulated worlds whose notes did not change keep their
 * simulations and the selection stays where it was.
 */
export function setSector(sector, { preserve = false } = {}) {
  const old = app.sector;
  app.sector = sector;
  if (preserve && old) {
    for (const id of [...app.worlds.keys()]) {
      const a = worldOf(id), prev = old.systems.flatMap((s) => s.worlds).find((w) => w.id === id);
      if (!a || !prev || JSON.stringify({ ...a, record: a.record?.raw }) !== JSON.stringify({ ...prev, record: prev.record?.raw })) app.worlds.delete(id);
    }
    if (!systemOf(app.systemId)) app.systemId = null;
    if (!worldOf(app.worldId)) app.worldId = null;
  } else {
    app.worlds.clear(); app.edits.clear(); app.settlements = []; app.settlementKey = null; app.systemId = null; app.worldId = null; app.townId = null;
  }
  if (!app.systemId && sector.systems.length) { app.systemId = sector.systems[0].id; app.worldId = sector.systems[0].worlds[0]?.id ?? null; }
  app.vault.linked = sector.source === 'vault';
  app.vault.counts = sector.vault?.counts ?? null; app.vault.issues = sector.vault?.issues ?? []; app.vault.name = sector.vault?.name ?? '';
  rebuildEconomy({ carry: preserve && !!old });
  bus.emit('sector', { preserve });
}

export function newSector(seed, lanes = true) {
  setSector(generateSector(seed, { lanes }));
}

export function selectSystem(id, { quiet = false } = {}) {
  const sys = systemOf(id);
  if (!sys) return;
  app.systemId = id;
  if (!sys.worlds.some((w) => w.id === app.worldId)) { app.worldId = sys.worlds[0]?.id ?? null; app.townId = null; }
  if (!quiet) bus.emit('select');
}

export function selectWorld(id) {
  const w = worldOf(id);
  if (!w) return;
  app.systemId = w.systemId; app.worldId = id; app.townId = null;
  bus.emit('select');
}

export function setView(view) {
  app.view = view;
  bus.emit('view', view);
}

/** Simulate a world in the background. Resolves with the finished world; you can keep browsing while it runs. */
export async function simulateWorld(worldId = app.worldId) {
  const w = worldOf(worldId);
  if (!w || app.running.has(worldId)) return null;
  const P = paramsFor(worldId);
  app.running.set(worldId, { label: 'Starting…', fraction: 0 });
  bus.emit('running', worldId);
  const t0 = performance.now();
  try {
    const W = await simulate(P, (label, fraction) => {
      app.running.set(worldId, { label, fraction });
      if (worldId === app.worldId || app.running.size === 1) setProgress(fraction, `${w.name}: ${label}`);
      bus.emit('progress', { worldId, label, fraction });
    });
    app.worlds.set(worldId, { W, P, at: Date.now() });
    // keep the last few simulations in memory
    const keep = P.res >= 8 ? KEEP_WORLDS - 1 : KEEP_WORLDS;
    const order = [...app.worlds.entries()].sort((a, b) => a[1].at - b[1].at);
    while (order.length > keep) { const [id] = order.shift(); if (id !== worldId) app.worlds.delete(id); }
    app.economy?.setSimulated(worldId, W.economy);
    toast(`Simulated ${w.name}`, `${((performance.now() - t0) / 1000).toFixed(1)} s · ${W.cities?.length ?? 0} settlements${W.errors?.length ? ` · ${W.errors.length} stage fault(s)` : ''}`, W.errors?.length ? 'warn' : 'ok');
    return W;
  } catch (e) {
    toast(`Simulation of ${w.name} failed`, e.message, 'error');
    console.error(e);
    return null;
  } finally {
    app.running.delete(worldId);
    if (!app.running.size) setProgress(null);
    bus.emit('running', worldId);
    bus.emit('world', worldId);
  }
}

export { applyWorldRules };
