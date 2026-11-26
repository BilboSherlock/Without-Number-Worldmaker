/**
 * Validation: invariants every finished world must satisfy, with repairs where a repair is safe. The result is attached to
 * the world as `W.validation` so the dossier can report what was fixed and what could not be.
 */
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
  W.validation = { ok: issues.length === 0, issues, repairs, errors: W.errors ?? [] };
}
