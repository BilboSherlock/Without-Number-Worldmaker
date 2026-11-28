/**
 * Validation: invariants every finished world must satisfy, with repairs where a repair is safe. The result is attached to
 * the world as `W.validation` so the dossier can report what was fixed and what could not be.
 */
import { MIN_VIABLE } from './history.js';

/**
 * The rules of docs/settlements.md that a finished history must keep. One copy: the dossier, the tests and
 * `npm run doctor` all report from here.
 * @returns {string[]} what is broken
 */
export function settlementFaults(W) {
  const faults = [], towns = W.aliveCities ?? [];
  if (!towns.length) return faults;
  const small = towns.filter((c) => c.total < MIN_VIABLE);
  if (small.length) faults.push(`${small.length} town(s) under ${MIN_VIABLE} people, e.g. ${small[0].name} with ${Math.round(small[0].total)}`);
  const unfed = towns.filter((c) => !(c.capacity > 0));
  if (unfed.length) faults.push(`${unfed.length} town(s) can hold nobody, e.g. ${unfed[0].name}`);
  for (const p of (W.polities ?? []).filter((x) => x.alive)) {
    const members = towns.filter((c) => c.polity === p.id);
    if (!members.length) continue;
    const seat = W.cities[p.capital], largest = Math.max(...members.map((c) => c.total));
    if (!seat?.alive || seat.total < largest * 0.3) faults.push(`${p.name} is ruled from ${seat?.name ?? 'nowhere'} (${Math.round(seat?.total ?? 0)}) though a town of ${Math.round(largest)} is its largest`);
  }
  const port = towns.find((c) => c.id === W.starport), top = Math.max(...towns.map((c) => c.total));
  if (!port) faults.push('no town has the starport'); else if (port.total * 5 < top) faults.push(`the starport, ${port.name} (${Math.round(port.total)}), is a backwater beside a town of ${Math.round(top)}`);
  if (!W.collapsed && W.targetPop > 0) {
    const sum = towns.reduce((a, c) => a + c.total, 0);
    if (Math.abs(sum - W.targetPop) > Math.max(5, W.targetPop * 0.01)) faults.push(`towns hold ${Math.round(sum)} people of the world's ${W.targetPop}`);
  }
  return faults;
}
const FIELDS = ['elev', 'tempAnn', 'precipAnn', 'discharge', 'fertility', 'npp', 'habitability', 'pop'];

export function validateWorld(W, P) {
  const g = W.grid, N = g.N, issues = [], repairs = [];
  const note = (kind, text) => (kind === 'repair' ? repairs : issues).push(text);

  for (const f of FIELDS) {
    const a = W[f];
    if (!a) { note('issue', `field ${f} is missing`); continue; }
    let bad = 0;
    for (let c = 0; c < N; c++) if (!Number.isFinite(a[c])) { a[c] = 0; bad++; }
    if (bad) note('repair', `${bad} non-finite values in ${f} were reset to 0`);
  }
  for (const m of ['tempM', 'precipM']) {
    const a = W[m];
    if (!a) continue;
    let bad = 0;
    for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) { a[i] = 0; bad++; }
    if (bad) note('repair', `${bad} non-finite values in ${m} were reset to 0`);
  }
  const cities = W.cities ?? [];
  for (const c of cities) {
    if (c.cell < 0 || c.cell >= N) { note('issue', `${c.name} stands on cell ${c.cell}, outside the grid`); continue; }
    if (c.alive && P.hasOceans && W.elev[c.cell] <= 0) {
      // nudge onto the nearest land neighbour
      const land = g.neighbours(c.cell).find((j) => j >= 0 && W.elev[j] > 0);
      if (land !== undefined) { c.cell = land; note('repair', `${c.name} stood in the sea and was moved to the adjacent shore`); } else note('issue', `${c.name} stands in the sea`);
    }
    if (c.founded > (W.endYear ?? P.year)) note('issue', `${c.name} is founded in the future (${c.founded})`);
    if (c.alive && !(c.pop > 0)) { c.pop = 1; note('repair', `${c.name} had no people and was set to 1`); }
  }
  const live = (W.polities ?? []).filter((p) => p.alive);
  for (const p of live) {
    if (!cities[p.capital]?.alive) {
      const c = cities.find((x) => x.alive && x.polity === p.id);
      if (c) { p.capital = c.id; note('repair', `${p.name} had no capital; ${c.name} now holds it`); } else { p.alive = false; note('repair', `${p.name} had no living city and was dissolved`); }
    }
  }
  const alivePop = cities.reduce((s, c) => s + (c.alive ? c.total : 0), 0);
  if (W.totalPop > 0 && Math.abs(alivePop - W.totalPop) > 0.02 * W.totalPop + 5) { W.totalPop = Math.round(alivePop); note('repair', 'total population was recomputed from the settlements'); }
  if (!P.hasOceans === false && W.stats && Math.abs(W.stats.landFrac - (P.landFracTag ?? P.landFrac)) > 0.2) note('issue', `land fraction ${W.stats.landFrac.toFixed(2)} is far from the requested ${(P.landFracTag ?? P.landFrac).toFixed(2)}`);
  let ownerBad = 0;
  if (W.owner) for (let c = 0; c < N; c++) if (W.owner[c] >= (W.polities?.length ?? 0)) { W.owner[c] = -1; ownerBad++; }
  if (ownerBad) note('repair', `${ownerBad} cells claimed by unknown polities were released`);
  for (const fault of settlementFaults(W)) note('issue', fault);
  W.validation = { ok: issues.length === 0, issues, repairs, errors: W.errors ?? [] };
}
