/* Invariants and self-repair. Every generated world is checked against the things the rest of the program quietly relies
   on; small faults are repaired in place and reported, so one bad number can not travel through the pipeline and
   surface as a blank map or a crash three screens later.

   WM.Validate.world(W, P)   -> { ok, problems: [..], repaired: n }
   WM.Validate.selfTest(opts) -> generates a spread of worlds (sizes, tags, populations, techs) and reports every problem.
                                 Run from the console: WM.Validate.selfTest({ res: 256, n: 12 }).then(console.log) */
'use strict';
WM.Validate = {};

WM.Validate.world = function (W, P) {
  var g = W.grid, N = g.N, problems = [], repaired = 0, i;
  var bad = function (msg) { problems.push(msg); };
  // numeric fields: no NaN or infinity anywhere a renderer or simulation will read
  var fields = ['elev', 'tempAnn', 'precipAnn', 'biome', 'npp', 'pop', 'discharge', 'fertility', 'habitability', 'hazard', 'distSea'];
  fields.forEach(function (f) {
    var a = W[f]; if (!a || !a.length) { if (f !== 'hazard') bad('missing field ' + f); return; }
    var n = 0; for (i = 0; i < N; i++) if (!isFinite(a[i])) { a[i] = f === 'distSea' ? 3000 : 0; n++; }
    if (n) { bad(f + ' had ' + n + ' non-finite cells (set to a neutral value)'); repaired += n; }
  });
  if (W.tempM) for (var m = 0; m < 12; m++) { var n2 = 0; for (i = 0; i < N; i++) if (!isFinite(W.tempM[m][i])) { W.tempM[m][i] = W.tempAnn[i]; n2++; } if (n2) { bad('tempM[' + m + '] had ' + n2 + ' non-finite cells'); repaired += n2; } }
  if (W.precipM) for (m = 0; m < 12; m++) { var n3 = 0; for (i = 0; i < N; i++) if (!isFinite(W.precipM[m][i]) || W.precipM[m][i] < 0) { W.precipM[m][i] = Math.max(0, isFinite(W.precipAnn[i]) ? W.precipAnn[i] / 12 : 0); n3++; } if (n3) { bad('precipM[' + m + '] had ' + n3 + ' invalid cells'); repaired += n3; } }
  // people
  var nb = 0, tot = 0; for (i = 0; i < N; i++) { if (W.pop[i] < 0) { W.pop[i] = 0; nb++; } tot += W.pop[i]; }
  if (nb) { bad(nb + ' negative populations'); repaired += nb; }
  var landPop = 0; for (i = 0; i < N; i++) if (W.pop[i] > 0 && W.elev[i] <= 0 && P.hasOceans && !P.seaCities && !P.flying) landPop += W.pop[i];
  if (tot > 0 && landPop > 0.02 * tot) bad('more than 2% of the population is at sea on a world without sea or flying cities');
  // biomes in range
  var nbm = 0; for (i = 0; i < N; i++) if (W.biome[i] >= WM.BIOMES.length) { W.biome[i] = 21; nbm++; } if (nbm) { bad(nbm + ' biome ids out of range'); repaired += nbm; }
  // ownership and polities
  var np = (W.polities || []).length, no = 0; for (i = 0; i < N; i++) if (W.owner[i] >= np) { W.owner[i] = -1; no++; } if (no) { bad(no + ' cells owned by a polity that does not exist'); repaired += no; }
  (W.polities || []).forEach(function (p) { if (p.alive && (p.capital < 0 || p.capital >= N)) { p.alive = false; bad('polity ' + p.name + ' had no valid capital'); repaired++; } });
  // cities
  (W.cities || []).forEach(function (c) {
    if (!(c.cell >= 0 && c.cell < N)) { bad('city ' + c.name + ' off the map'); return; }
    if (!isFinite(c.pop) || c.pop < 0) { c.pop = 0; bad('city ' + c.name + ' had an invalid population'); repaired++; }
    if (!c.roles) { c.roles = []; repaired++; }
    if (P.hasOceans && W.elev[c.cell] <= 0 && !c.floating) bad('city ' + c.name + ' stands in open water');
  });
  // history: ordered, inside the span, every cell reference valid
  var span = (W.history || []).length ? [W.history[0].year, W.history[W.history.length - 1].year] : [0, 0];
  (W.history || []).forEach(function (e, n4) { if (e.cell !== undefined && !(e.cell >= 0 && e.cell < N)) { delete e.cell; repaired++; } if (n4 && e.year < W.history[n4 - 1].year) bad('history out of order at entry ' + n4); });
  if (W.founded && (W.history || []).length && span[0] < W.founded - 1) bad('history entries before the founding');
  // rivers drain somewhere: every river cell must lead to the sea, a lake or a sink in a bounded number of steps
  if (W.river && W.rec) {
    var lost = 0, checked = 0;
    for (i = 0; i < N; i += 11) { if (W.river[i] <= 0) continue; checked++; var cur = i, steps = 0; while (steps++ < 4000) { var r = W.rec[cur]; if (r === cur || r < 0 || W.elev[r] <= 0) break; cur = r; } if (steps >= 4000) lost++; }
    if (lost) bad(lost + ' of ' + checked + ' sampled rivers loop or never reach a sink');
  }
  // routes and ownership consistency
  if (W.roads) W.roads.forEach(function (r, n5) { if (r.path && r.path.some(function (c) { return !(c >= 0 && c < N); })) { r.path = r.path.filter(function (c) { return c >= 0 && c < N; }); bad('road ' + n5 + ' had invalid cells'); repaired++; } });
  W.validation = { ok: problems.length === 0, problems: problems, repaired: repaired };
  return W.validation;
};

// a spread of worlds that between them touch every branch: sizes of population, tech levels, atmospheres, temperatures and tags
WM.Validate.selfTest = async function (opts) {
  opts = opts || {}; var res = opts.res || 256, n = opts.n || 10, rngT = WM.RNG('selftest' + (opts.seed || ''));
  var tagPool = WM.SWN.TAGS.map(function (t) { return t.n; }), pops = ['failed', 'outpost', 'small', 'millions', 'hundreds', 'billions', 'alien'], atm = ['breathable', 'thin', 'thick', 'corrosive', 'inert'], tmp = ['cold', 'temperate', 'warm', 'frozen', 'burning', 'varcold'], bio = ['miscible', 'miscible', 'immiscible', 'hybrid', 'microbial', 'remnant', 'none'];
  var report = { worlds: [], failures: 0, problems: 0, ms: 0 };
  for (var w = 0; w < n; w++) {
    var tags = []; for (var t = rngT.int(0, 4); t > 0; t--) { var tg = rngT.pick(tagPool); if (tags.indexOf(tg) < 0) tags.push(tg); }
    var P = Object.assign({}, WM.Planet.defaults(), { seed: 'st' + w + (opts.seed || ''), name: 'T' + w, res: res, tech: rngT.pick([0, 1, 2, 3, 3, 4, 4, 4.5, 5]), tags: tags, temperature: rngT.pick(tmp), atmosphere: rngT.pick(atm), biosphere: rngT.pick(bio), population: rngT.pick(pops), plates: rngT.int(8, 20) });
    var line = { i: w, pop: P.population, tl: P.tech, atm: P.atmosphere, tmp: P.temperature, bio: P.biosphere, tags: tags.join(', ') }, t0 = performance.now();
    try {
      WM.Planet.applyWorldRules(P);
      var W = await WM.Planet.generate(P, function () {});
      var V = W.validation || WM.Validate.world(W, P);
      line.problems = V.problems; line.errors = (W.errors || []).map(function (e) { return e.stage + ': ' + e.message; }); line.pop_ = Math.round(W.totalPop); line.cities = W.cities.length; line.polities = W.polities.filter(function (p) { return p.alive; }).length;
      report.problems += V.problems.length + line.errors.length; if (V.problems.length || line.errors.length) report.failures++;
    } catch (e) { line.fatal = e.message + ' | ' + String(e.stack || '').split('\n').slice(1, 3).join(' | '); report.failures++; report.problems++; }
    line.ms = Math.round(performance.now() - t0); report.ms += line.ms; report.worlds.push(line);
  }
  return report;
};
