/* Planet pipeline: translate an SWN world write-up into physical parameters, then run
   tectonics → erosion ⇄ climate coupling → hydrology → geology → biomes → history → features. */
'use strict';
WM.Planet = {};

WM.Planet.defaults = function () {
  return {
    seed: 'world', name: 'Unnamed', res: 768, radius: 6371, plates: 14, plateSpeed: 1, landFrac: 0.3,
    tilt: 23.4, dayLength: 24, eccentricity: 0.017, baseTemp: 0, pressure: 1, breathable: true,
    hasOceans: true, landWater: 1, precipMul: 1, erosionIters: 10, erosionStrength: 1, coupled: true,
    biosphere: 'miscible', population: 'millions', tech: 4, year: 3200, screamYear: 2600, tidalLock: false,
    atmosphere: 'breathable', temperature: 'temperate', tags: [], wwnTags: [], historyYears: 300, riverThreshold: 1, perilous: true
  };
};

WM.Planet.paramsFromWorld = function (w) {
  var P = WM.Planet.defaults(), rng = WM.RNG('params:' + w.seed);
  P.seed = w.seed; P.name = w.name;
  P.atmosphere = w.atmosphere; P.temperature = w.temperature; P.biosphere = w.biosphere;
  P.star = w.star || ''; P.population = w.population; P.tech = w.tech; P.tags = (w.tags || []).slice(); P.tidalLock = !!w.tidalLock;
  P.plates = rng.int(9, 20); P.landFrac = WM.clamp(0.18 + rng() * 0.3, 0.05, 0.6);
  P.tilt = WM.clamp(Math.abs(rng.normal() * 12 + 22), 0, 60); P.dayLength = WM.clamp(10 + Math.abs(rng.normal()) * 18, 8, 80);
  P.radius = Math.round(4200 + rng() * 4000);
  if (w.ext) { P.ext = w.ext; WM.Import.initialPhysical(P, w); }
  P.historyYears = WM.Planet.planetfallYears(P, w);
  WM.Planet.applyWorldRules(P);
  return P;
};

// Years since planetfall: every world in the sector was settled from outside, by one landing that founded the first
// colony and surveyed for the rest. The sector was opened about three centuries ago, but not every world at once: a
// planetfall year from the world's note (worldPlanetfall, or worldColonised) is used where given; otherwise the date
// follows from the world, so small outposts and hostile worlds tend to be the latecomers (a separate stream of the
// world's seed, so nothing else about the world changes with it)
WM.Planet.planetfallYears = function (P, w) {
  var now = P.year || 3200, pf = w && w.ext && w.ext.planetfall;
  if (pf > 0 && pf < now) return WM.clamp(Math.round(now - pf), 30, 800);
  var r = WM.RNG('planetfall:' + P.seed), pop = P.population, base = pop === 'outpost' || pop === 'failed' ? 170 : pop === 'small' ? 250 : 300;
  var harsh = (P.atmosphere && P.atmosphere !== 'breathable' ? 25 : 0) + (P.temperature === 'burning' || P.temperature === 'frozen' ? 20 : 0);
  return WM.clamp(Math.round((base - harsh + 30 * r.normal()) / 5) * 5, 60, 420);
};

// Derived settings that follow from SWN choices; called again whenever the user edits the form
WM.Planet.applyWorldRules = function (P) {
  var atm = WM.SWN.find(WM.SWN.ATMOSPHERE, P.atmosphere), tmp = WM.SWN.find(WM.SWN.TEMPERATURE, P.temperature);
  P.pressure = atm.pressure; P.breathable = atm.breathable;
  P.baseTemp = tmp.base + (P.pressure > 2 ? 6 : 0);
  P.tiltEff = Math.min(80, P.tilt * tmp.tiltMul);
  P.hasOceans = !(P.atmosphere === 'thin' || P.temperature === 'burning');
  P.landWater = P.hasOceans ? 1 : (P.atmosphere === 'thin' || P.temperature === 'burning' ? 0 : 0.15);
  P.craters = P.atmosphere === 'thin';
  P.needWater = !P.hasOceans || P.temperature === 'frozen';
  P.domes = !P.breathable;
  P.precipMul = 1;
  var fx = WM.Tags.mergeFx(P.tags); WM.Tags.compile(P);
  if (fx.landFrac !== undefined && !P.ext) P.landFracTag = fx.landFrac;
  P.fx = fx;
  P.freakGeology = !!fx.freakGeology; P.freakWeather = !!fx.freakWeather; P.heavyMining = !!fx.heavyMining; P.goldRush = !!fx.goldRush;
  P.seismic = !!fx.seismic; P.radioactive = !!fx.radioactive; P.badlands = !!fx.badlands || !!fx.terraformFail; P.hostileBio = !!fx.hostileBio;
  P.domes = P.domes || !!fx.domes; P.flying = !!fx.flying; P.seaCities = !!fx.seaCities; P.urban = !!fx.urban; P.tomb = !!fx.tomb;
  P.doom = !!fx.doom; P.decline = !!fx.decline; P.war = fx.war || 0; P.ruins = fx.ruins || 0; P.alienRuins = fx.alienRuins || 0;
  P.civilWar = !!fx.polities && (P.tags.indexOf('Civil War') >= 0); P.gov = fx.gov || null;
  P.exotic = P.tags.indexOf('Sole Supplier') >= 0 || P.tags.indexOf('Local Specialty') >= 0 || P.tags.indexOf('Gold Rush') >= 0 || P.tech >= 5;
  if (fx.precipMul) P.precipMul = fx.precipMul;
  if (fx.night) P.baseTemp -= 22;
  if (fx.freakGeology) P.platesEff = Math.round(P.plates * 1.4); else P.platesEff = P.plates;
  if (fx.seismic) P.plateSpeed = 1.6;
  if (fx.freakWeather) P.precipMul *= 1.5;
  P.glacial = true;
  P.tagNames = P.tags.slice();
  P.ruinsHint = P.ruins > 0 || P.alienRuins > 0;
  P.night = !!fx.night;
  P.resourceMul = 1; P.volcanic = false; P.barren = false; P.popTarget = undefined; P.regionTarget = 0;
  if (P.ext) WM.Import.applyExt(P);
  return P;
};

WM.Planet.generate = async function (P, progress) {
  progress = progress || function () {};
  var t0 = performance.now();
  var Wd = P.res, H = Wd / 2;
  var rng = WM.RNG(P.seed + ':planet'), noise = new WM.Noise(WM.RNG(P.seed + ':noise'));
  var W = { params: P, grid: new WM.Grid(Wd, H, P.radius), timings: {} };
  var landFrac = P.landFracTag !== undefined && !P.landFracUserSet ? P.landFracTag : P.landFrac;
  if (!P.hasOceans) landFrac = 0.62; // datum only; basins stay dry
  var SP = Object.assign({}, P, { landFrac: landFrac, plates: P.platesEff || P.plates, tilt: P.tiltEff !== undefined ? P.tiltEff : P.tilt });
  W.sim = SP;
  // Stages after the terrain are isolated: if one throws, the world still completes with that stage empty, the failure is
  // recorded in W.errors, and the validator reports it. The terrain stages are not wrapped: without them there is no world.
  var safe = function (label, fn, fallback) {
    try { return fn(); } catch (e) {
      (W.errors = W.errors || []).push({ stage: label, message: e.message, where: String(e.stack || '').split('\n').slice(1, 3).join(' | ') });
      if (typeof console !== 'undefined') console.warn('worldmaker: stage "' + label + '" failed: ' + e.message);
      if (fallback) { try { fallback(); } catch (ignored) { /* the fallback is best effort; the stage error is already recorded */ } }
    }
  };
  var stamp = function (k) { var t = performance.now(); W.timings[k] = Math.round(t - (stamp.last || t0)); stamp.last = t; };

  progress('Plate tectonics', 0.02); await WM.yieldFrame();
  WM.Tectonics.run(W, SP, rng, noise); stamp('tectonics');
  if (SP.craters) WM.Tectonics.craters(W, rng, 260);
  if (P.fx && P.fx.craters) WM.Tectonics.craters(W, rng, P.fx.craters);
  if (!SP.hasOceans) { var mn = Infinity, i; for (i = 0; i < W.grid.N; i++) mn = Math.min(mn, W.elev[i]); for (i = 0; i < W.grid.N; i++) W.elev[i] = W.elev[i] - mn + 1; W.datum = -mn + 1; } // datum = old "sea level" for lapse rate

  var iters = SP.erosionIters, half = SP.coupled ? Math.ceil(iters / 2) : iters;
  if (SP.pressure < 0.05) { half = Math.max(1, Math.round(iters / 5)); }
  progress('Erosion (pass 1)', 0.12); await WM.yieldFrame();
  WM.Erosion.run(W, Object.assign({}, SP, { erosionIters: half, glacial: false })); stamp('erosion1');
  if (SP.coupled && SP.pressure >= 0.05) {
    progress('Climate (coupling pass)', 0.28); await WM.yieldFrame();
    WM.Climate.run(W, Object.assign({}, SP, { quick: true })); stamp('climate1');
    progress('Erosion (rain-weighted pass 2)', 0.4); await WM.yieldFrame();
    WM.Erosion.run(W, Object.assign({}, SP, { erosionIters: iters - half })); stamp('erosion2');
  }
  progress('Climate: insolation, currents, winds, rainfall', 0.5); await WM.yieldFrame();
  WM.Climate.run(W, SP); stamp('climate');
  progress('Hydrology: lakes, rivers, basins', 0.66); await WM.yieldFrame();
  WM.Hydrology.run(W, SP); stamp('hydrology');
  progress('Geology, soils & deposits', 0.72); await WM.yieldFrame();
  WM.Geology.run(W, SP, rng, noise); stamp('geology');
  progress('Climate classification & biomes', 0.78); await WM.yieldFrame();
  WM.Biomes.run(W, SP); stamp('biomes');
  WM.Planet.hazardMasks(W, SP, noise);
  if (WM.Hazards) { progress('Natural hazards', 0.82); safe('hazards', function () { WM.Hazards.run(W, SP); }); stamp('hazards'); }
  if (WM.WWN) safe('wwn sites', function () { WM.WWN.placeSites(W, SP, WM.RNG(P.seed + ':wwn')); }); // Worlds Without Number wilderness and ruin sites reshape habitability and travel before history runs
  progress('History: colonisation, polities, the Scream', 0.84); await WM.yieldFrame();
  safe('history', function () { WM.Civ.run(W, SP, WM.RNG(P.seed + ':history')); }, function () { WM.Planet.emptyCiv(W, SP); });
  if (WM.Hazards) safe('disasters', function () { WM.Hazards.history(W, SP, WM.RNG(P.seed + ':disasters')); });
  stamp('history');
  progress('Naming geography', 0.95); await WM.yieldFrame();
  safe('names', function () { WM.Planet.features(W, SP, WM.RNG(P.seed + ':names')); }, function () { W.features = W.features || []; });
  safe('perilous', function () { W.sites = WM.Perilous.sites(W, SP, WM.RNG(P.seed + ':perilous'), 10); W.perilous = WM.Perilous.worldNotes(W, SP, WM.RNG(P.seed + ':pv'), W.sites); }, function () { W.sites = W.sites || []; W.perilous = W.perilous || { impression: '', questions: [] }; });
  safe('tags', function () { WM.Tags.place(W, SP, WM.RNG(P.seed + ':tags')); }, function () { W.landmarks = W.landmarks || []; }); // tag landmarks, city roles, contact rules and Great Works, before routes are built
  safe('stats', function () { WM.Planet.stats(W, SP); });
  stamp('features');
  if (WM.Transport) { progress('Transport: roads, sea lanes, ports, air links', 0.97); await WM.yieldFrame(); safe('transport', function () { WM.Transport.run(W, SP, WM.RNG(P.seed + ':transport')); WM.Planet.couple(W, SP); }); stamp('transport'); }
  if (WM.Validate) safe('validate', function () { WM.Validate.world(W, SP); });
  W.timings.total = Math.round(performance.now() - t0);
  progress('Done', 1);
  return W;
};

// an empty civilisation, used if the history stage fails: the world is still a valid, unpopulated map
WM.Planet.emptyCiv = function (W, P) {
  var N = W.grid.N;
  W.pop = new Float32Array(N); W.culture = new Int16Array(N).fill(-1); W.owner = new Int16Array(N).fill(-1);
  W.cities = []; W.polities = []; W.cultures = []; W.ruins = []; W.history = []; W.founded = P.year || 3200; W.factions = []; W.wars = []; W.totalPop = 0;
  W.habitability = W.habitability || new Float32Array(N); W.roads = [];
  if (!W.sites) W.sites = [];
};

// feedback once the route network exists: cities take on the roles their position in it gives them, and the
// economy pays for how well (or badly) the hinterland is tied to its markets and starports
WM.Planet.couple = function (W, P) {
  var T = W.transport, g = W.grid; if (!T || !W.cities) return;
  W.cities.forEach(function (c, ci) {
    var pt = T.ports.filter(function (q) { return q.city === ci; })[0];
    if (pt && pt.rank === 'Major port' && c.roles.indexOf('major port') < 0) c.roles.push('major port');
    var ways = 0; for (var k = 0; k < 8; k++) { var j = g.nbr[c.cell * 8 + k]; if (j >= 0 && T.roadClass[j] >= 2) ways++; }
    if (ways >= 4 && c.roles.indexOf('crossroads') < 0) c.roles.push('crossroads');
    var rails = 0; for (k = 0; k < 8; k++) { j = g.nbr[c.cell * 8 + k]; if (j >= 0 && T.roadClass[j] >= 3) rails++; }
    if (T.tl >= 2 && T.roadClass[c.cell] >= 3) { if (rails === 1) c.roles.push(T.tl >= 4 ? 'trunk terminus' : 'railhead'); else if (rails >= 3) c.roles.push(T.tl >= 4 ? 'trunk junction' : 'rail junction'); }
    c.access = T.access ? T.access[c.cell] : Infinity;
  });
  if (W.economy) {
    var integ = WM.clamp(0.88 + 0.2 * (T.reach || 0), 0.85, 1.08);
    W.economy.integration = T.reach; W.economy.gdp *= integ; W.economy.gdpPerCap *= integ;
    (W.polities || []).forEach(function (p) { if (p.gdp) p.gdp *= integ; });
  }
};

WM.Planet.hazardMasks = function (W, P, noise) {
  var g = W.grid, N = g.N, i;
  if (P.radioactive) {
    W.radiation = new Float32Array(N);
    for (i = 0; i < N; i++) W.radiation[i] = WM.clamp(noise.fbm(g.x[i] * 3 + 70, g.y[i] * 3, g.z[i] * 3, 4) * 1.2 + 0.4, 0, 1);
  }
  if (P.badlands) {
    W.badMask = new Uint8Array(N);
    for (i = 0; i < N; i++) if (W.elev[i] > 0 && noise.fbm(g.x[i] * 2.5 + 90, g.y[i] * 2.5, g.z[i] * 2.5, 4) > -0.05) {
      W.badMask[i] = 1;
      if ((W.biome[i] >= 5 && W.biome[i] <= 18) || W.biome[i] >= 26) { W.biome[i] = 21; W.npp[i] *= 0.1; } // Badlands World: living land poisoned to barren rock; ice sheets (4) are left alone
    }
  }
};

// Name continents, oceans, mountain ranges, rivers and lakes
WM.Planet.features = function (W, P, rng) {
  var g = W.grid, N = g.N, i, k;
  var lang = W.cultures && W.cultures[0] ? W.cultures[0].lang : new WM.Language(rng);
  lang.rng = rng;
  function components(test) {
    var lab = new Int32Array(N).fill(-1), comps = [];
    for (i = 0; i < N; i++) {
      if (lab[i] >= 0 || !test(i)) continue;
      var id = comps.length, st = [i], area = 0, sx = 0, sy = 0, sz = 0, cells = 0, maxH = -1e9, peak = i; lab[i] = id;
      while (st.length) {
        var c = st.pop(); area += g.area[c]; sx += g.x[c]; sy += g.y[c]; sz += g.z[c]; cells++;
        if (W.elev[c] > maxH) { maxH = W.elev[c]; peak = c; }
        for (k = 0; k < 8; k++) { var j = g.nbr[c * 8 + k]; if (j >= 0 && lab[j] < 0 && test(j)) { lab[j] = id; st.push(j); } }
      }
      var l = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
      comps.push({ id: id, area: area, cells: cells, center: g.cellOfVec([sx / l, sy / l, sz / l]), peak: peak, maxH: maxH });
    }
    return { lab: lab, comps: comps };
  }
  var features = [];
  var tot = g.totalArea;
  if (P.hasOceans) {
    var land = components(function (c) { return W.elev[c] > 0; });
    land.comps.sort(function (a, b) { return b.area - a.area; }).forEach(function (cp, n) {
      if (cp.area / tot < 0.0015 && n > 6) return;
      var kind = cp.area / tot > 0.03 ? 'Continent' : cp.area / tot > 0.004 ? 'Island' : 'Isle';
      features.push({ type: kind, name: kind === 'Continent' ? lang.name() : (kind === 'Island' ? lang.name() + ' Island' : 'Isle of ' + lang.name()), cell: cp.center, area: cp.area, peak: cp.peak, maxH: cp.maxH });
    });
    W.landLabel = land.lab;
    var sea = components(function (c) { return W.elev[c] <= 0; });
    sea.comps.sort(function (a, b) { return b.area - a.area; }).slice(0, 6).forEach(function (cp, n) {
      if (cp.area / tot < 0.002) return;
      features.push({ type: cp.area / tot > 0.08 ? 'Ocean' : 'Sea', name: (cp.area / tot > 0.08 ? rng.pick(['The ', '']) + lang.name() + ' Ocean' : lang.name() + ' Sea'), cell: cp.center, area: cp.area });
    });
    // if one world ocean, name ocean basins by quadrant via sample points
    if (sea.comps.length && sea.comps[0].area / tot > 0.4) {
      for (var b = 0; b < 3; b++) {
        var c2 = -1; for (var t = 0; t < 200; t++) { var q = rng.int(0, N - 1); if (W.elev[q] < -3000 && Math.abs(g.lat[q]) < 1) { c2 = q; break; } }
        if (c2 >= 0 && !features.some(function (f) { return (f.type === 'Ocean' || f.type === 'Sea') && g.gc(f.cell, c2) < 4000; })) features.push({ type: 'Ocean', name: lang.name() + ' Ocean', cell: c2, area: 0 });
      }
    }
  }
  var mtn = components(function (c) { return W.elev[c] > 1800; });
  mtn.comps.sort(function (a, b) { return b.area - a.area; }).slice(0, 10).forEach(function (cp) {
    if (cp.cells < 3) return;
    features.push({ type: 'Mountains', name: rng.pick(['The ', '']) + lang.name() + ' ' + rng.pick(['Mountains', 'Range', 'Spine', 'Heights', 'Teeth', 'Crags']), cell: cp.peak, area: cp.area, maxH: cp.maxH, peakName: 'Mount ' + lang.name() });
  });
  (W.basins || []).slice(0, 8).forEach(function (bs) {
    // river mouth upstream: follow highest discharge cell near outlet
    var best = -1, bq = 0;
    for (var kk = 0; kk < 8; kk++) { var j = g.nbr[bs.outlet * 8 + kk]; if (j >= 0 && W.elev[j] > 0 && W.discharge[j] > bq) { bq = W.discharge[j]; best = j; } }
    if (best < 0 || bq < 50) return;
    features.push({ type: 'River', name: lang.name() + ' River', cell: best, area: bs.area, q: bq });
  });
  (W.lakes || []).slice().sort(function (a, b) { return b.area - a.area; }).slice(0, 6).forEach(function (L) {
    features.push({ type: L.type === 'open' ? 'Lake' : (L.type === 'salt lake' ? 'Salt lake' : 'Salt flat'), name: 'Lake ' + lang.name(), cell: L.cells[0], area: L.area });
  });
  if (WM.Regions) WM.Regions.run(W, P, rng, lang).forEach(function (f) { features.push(f); }); // WWN-style terrain regions read off the simulated terrain
  W.features = features;
  // name plates
  W.plates.forEach(function (pl) { pl.name = lang.name() + ' Plate'; });
};

WM.Planet.stats = function (W, P) {
  var g = W.grid, N = g.N, i, land = 0, tA = 0, ta = 0, pA = 0, maxH = -1e9, minH = 1e9, iceA = 0, forest = 0;
  for (i = 0; i < N; i++) {
    var a = g.area[i]; ta += a; tA += W.tempAnn[i] * a;
    if (W.elev[i] > 0 || !P.hasOceans) { land += a; pA += W.precipAnn[i] * a; if (W.biome[i] >= 6 && W.biome[i] <= 8 || W.biome[i] === 14 || W.biome[i] === 15 || W.biome[i] === 27 || W.biome[i] === 28) forest += a; }
    if (W.ice[i]) iceA += a;
    maxH = Math.max(maxH, W.elev[i]); minH = Math.min(minH, W.elev[i]);
  }
  var bc = {};
  for (i = 0; i < N; i++) if (W.elev[i] > 0 || !P.hasOceans) bc[W.biome[i]] = (bc[W.biome[i]] || 0) + g.area[i];
  W.stats = {
    landFrac: land / ta, meanTemp: tA / ta, landPrecip: land ? pA / land : 0, maxH: maxH, minH: minH, iceFrac: iceA / ta,
    forestFrac: land ? forest / land : 0, area: ta, biomeShare: Object.keys(bc).map(function (b) { return { b: +b, f: bc[b] / land }; }).sort(function (a, b) { return b.f - a.f; }),
    gravity: (P.radius / 6371).toFixed(2)
  };
};
