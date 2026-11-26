/* Society & economy of a simulated world (runs after the history simulation).
   - Land use: cropland is allocated to the best-yielding cells of each polity until its food need is met (plus an export
     margin). Pasture, forestry and fisheries are placed around settled land, mines on worked deposits, industry in cities.
     Sealed hydroponic farms cover any shortfall when TL allows.
   - Output by Suns of Gold cargo type (tons/month) and domestic demand. These feed the sector market.
   - Polity statistics: GDP, military strength, stability, tech level, and diplomatic stances derived from war history.
   - Religions in the SWN mould: traditions descended from Earth faiths, with leadership forms and post-Mandate evolution. */
'use strict';
WM.Society = {};

WM.LANDUSE = [
  { n: 'Wilderness', c: [0, 0, 0] }, { n: 'Cropland', c: [214, 196, 92] }, { n: 'Pasture / rangeland', c: [150, 190, 90] },
  { n: 'Managed forest', c: [40, 110, 60] }, { n: 'Mining district', c: [160, 90, 60] }, { n: 'Urban', c: [200, 70, 200] },
  { n: 'Fishery', c: [70, 160, 220] }, { n: 'Sealed hydroponics', c: [90, 220, 200] }, { n: 'Industrial belt', c: [230, 120, 40] }
];
WM.TRADE_TYPES = ['Agricultural', 'Livestock', 'Mineral', 'Rare', 'Low Tech', 'Tool', 'Consumer', 'Postech', 'Biotech', 'Medical',
  'Luxury', 'Cultural', 'Astronautic', 'Military', 'Pretech', 'Survival', 'Religious', 'Vehicle', 'Sapient', 'Alien', 'Maltech'];

WM.Society.MIL_GOV = { 'Military junta': 1.8, 'Police state': 1.5, 'Hivemind': 1.6, 'AI custodianship': 1.3, 'Alien polity': 1.2, 'Psychic theocracy': 1.2,
  'Monarchy': 1.1, 'Theocracy': 1.1, 'Autocracy': 1.3, 'Republic': 0.9, 'Corporate oligarchy': 1.0, 'Technocracy': 1.0, 'Mandarinate': 1.0,
  'Tribal confederacy': 0.8, 'City-state': 0.8, 'Anarchic commune': 0.6, 'Cybercommunist collective': 1.1 };
WM.Society.STAB_GOV = { 'Police state': 0.15, 'Military junta': -0.05, 'Hivemind': 0.3, 'AI custodianship': 0.2, 'Monarchy': 0.05, 'Theocracy': 0.08,
  'Republic': 0.05, 'Anarchic commune': -0.15, 'Tribal confederacy': -0.05, 'Corporate oligarchy': 0, 'Technocracy': 0.05, 'Mandarinate': 0.1 };
// Distant Lights outpost governments: a viceroy's rule is orderly while the patron backs it, a kleptocracy rots, a feudal one is brittle
Object.assign(WM.Society.MIL_GOV, { 'Viceregency': 1.2, 'Bureaucracy': 0.9, 'Feudal': 1.4, 'Hereditary': 1.2, 'Kleptocracy': 1.3, 'Mayoralty': 0.8, 'Native rule': 1.0 });
Object.assign(WM.Society.STAB_GOV, { 'Viceregency': 0.04, 'Bureaucracy': 0.04, 'Feudal': -0.06, 'Hereditary': 0.03, 'Kleptocracy': -0.1, 'Mayoralty': 0.02, 'Native rule': 0 });

WM.Society.ORE = { copper: { k: 'ore', v: 3 }, gold: { k: 'rare', v: 40 }, iron: { k: 'ore', v: 1 }, nickel: { k: 'rare', v: 12 }, tin: { k: 'ore', v: 4 },
  diamond: { k: 'rare', v: 60 }, coal: { k: 'fuel', v: 0.6 }, oil: { k: 'fuel', v: 1.5 }, salt: { k: 'ore', v: 0.5 }, bauxite: { k: 'ore', v: 1.5 },
  uranium: { k: 'radio', v: 20 }, geothermal: { k: 'fuel', v: 1 }, rareearth: { k: 'rare', v: 25 }, ice: { k: 'fuel', v: 0.4 }, exotic: { k: 'rare', v: 200 }, helium3: { k: 'fuel', v: 50 } };

WM.Society.run = function (W, P, rng) {
  var g = W.grid, N = g.N, i, k, m;
  var TL = WM.clamp(Math.floor(P.tech), 0, 5), pop = W.pop, owner = W.owner;
  var landUse = new Uint8Array(N), cellValue = new Float32Array(N);
  var tlF = [0.05, 0.12, 0.3, 0.6, 1, 1.6][TL];
  var bioF = { miscible: 1, hybrid: 0.75, remnant: 0.6, immiscible: 0.25, microbial: 0.12, none: 0.05, engineered: 1.2 }[P.biosphere] || 1;
  if (P.barren) bioF *= 0.5;
  var YIELD = [40, 90, 180, 350, 650, 900][TL]; // t grain-equivalent per km^2 of cropland per year
  var NEED = 0.35; // t per person per year
  var land = function (j) { return W.elev[j] > 0 || !P.hasOceans; };
  // agricultural potential per cell
  var agPot = new Float32Array(N);
  for (i = 0; i < N; i++) {
    if (!land(i) || W.lake[i] || W.ice[i] === 2 || P.pressure < 0.05) continue;
    var warm = 0; for (m = 0; m < 12; m++) if (W.tempM[m][i] > 5) warm++;
    var grow = Math.max(0, warm - 2) / 10, moist = WM.clamp(W.precipAnn[i] / Math.max(250, W.pet[i] * 0.7), 0.1, 1.2);
    if (W.river[i] && TL >= 1) moist = Math.max(moist, 0.75); // irrigation
    var slope = WM.Geology.slopeAt(W, i), slopeF = WM.clamp(1.2 - slope / 6, 0.15, 1);
    agPot[i] = WM.clamp(W.fertility[i] * grow * moist * slopeF * bioF * (P.domes ? 0.1 : 1), 0, 1.4);
  }
  // groups: each living polity, or the whole world if nobody holds territory
  var alive = W.polities.filter(function (p) { return p.alive; });
  var groups = {};
  for (i = 0; i < N; i++) { var o = owner[i] >= 0 ? owner[i] : (pop[i] > 0.5 ? -1 : -9); if (o === -9) continue; (groups[o] = groups[o] || { cells: [], pop: 0 }).cells.push(i); groups[o].pop += pop[i]; }
  var tradeClass = (P.ext && P.ext.tradeClass) || WM.Society.guessClass(W, P);
  var exportBias = 0.12 + (tradeClass === 'Agricultural' ? 0.7 : 0) + (tradeClass === 'Primitive' ? 0.1 : 0);
  var luArea = new Float32Array(N), areaBy = {}, addA = function (u, a) { areaBy[u] = (areaBy[u] || 0) + a; };
  // km2 actually under each use, per cell: a cell is ~50-150 km across, so "this cell has cropland" says little about
  // how much of it is fields. These feed the satellite map, which draws fields, pasture, plantations and towns at
  // their real extent instead of tinting whole cells.
  var cropA = new Float32Array(N), pastA = new Float32Array(N), forA = new Float32Array(N), urbA = new Float32Array(N);
  var food = { need: 0, field: 0, hydro: 0, fish: 0, livestock: 0 };
  var sumAg = 0, sumLive = 0, sumTimber = 0, sumFish = 0, sumHydro = 0;
  Object.keys(groups).forEach(function (key) {
    var G = groups[key], need = G.pop * NEED, have = 0;
    food.need += need;
    var cells = G.cells.filter(function (c) { return agPot[c] > 0.03; }).sort(function (a, b) { return agPot[b] - agPot[a]; });
    var goal = need * (1 + exportBias);
    for (var n = 0; n < cells.length && have < goal; n++) {
      var c = cells[n], cap = g.area[c] * 0.6 * YIELD * agPot[c];
      var take = Math.min(cap, goal - have), frac = take / Math.max(1, g.area[c] * YIELD * agPot[c]);
      if (frac > 0.04) landUse[c] = 1;
      luArea[c] += take / Math.max(1, YIELD * agPot[c]); addA(1, take / Math.max(1, YIELD * agPot[c])); cropA[c] += take / Math.max(1, YIELD * agPot[c]);
      have += take; cellValue[c] += take * 0.5; // kCr: 500 Cr/t grain-equivalent
    }
    sumAg += have;
    if (have < need && TL >= 3) { var short = need - have; sumHydro += short; have = need; }
    G.foodFrac = need > 0 ? have / need : 1;
  });
  food.field = sumAg; food.hydro = sumHydro;
  // pasture, forestry, fisheries: area demanded per person (km2), filled from the most densely settled land outward.
  // Anchors: modern Earth uses ~0.004 km2 of pasture and ~0.0015 km2 of production forest per person; pre-industrial herding needs more, high-tech diets less.
  var press = new Float32Array(N);
  for (i = 0; i < N; i++) if (pop[i] > 2) { var dn = pop[i] / g.area[i]; press[i] = Math.max(press[i], dn); for (k = 0; k < 8; k++) { var j = g.nbr[i * 8 + k]; if (j >= 0) press[j] = Math.max(press[j], dn * 0.5); } }
  var richF = P.ext && P.ext.living ? { Slum: 0.5, Poor: 0.75, Common: 1, Good: 1.25, Rich: 1.5 }[P.ext.living] || 1 : 1;
  var popAll = W.totalPop || 0, budget = {
    2: popAll * [0.012, 0.01, 0.008, 0.005, 0.003, 0.002][TL] * richF * (tradeClass === 'Agricultural' ? 1.8 : 1) * (exportBias > 0 ? 1 + exportBias : 1),
    3: popAll * [0.004, 0.003, 0.0025, 0.0018, 0.0012, 0.0008][TL],
    6: popAll * [0.002, 0.002, 0.003, 0.004, 0.004, 0.003][TL]
  };
  var cand = [];
  for (i = 0; i < N; i++) if (press[i] > 0 && !landUse[i]) cand.push(i);
  cand.sort(function (x1, x2) { return press[x2] - press[x1]; });
  cand.forEach(function (c) {
    var b = W.biome[c], use = 0;
    if (!land(c)) { if (W.ice[c] !== 1 && W.elev[c] > -400 && bioF > 0.2) use = 6; }
    else if (WM.BIOME_GROUP.grazing[b] && bioF > 0.2) use = 2;
    else if (WM.BIOME_GROUP.forestry[b] && bioF > 0.2) use = 3;
    if (!use || budget[use] <= 0) return;
    var take = Math.min(budget[use], g.area[c] * (use === 6 ? 0.5 : 0.6)); budget[use] -= take;
    if (take / g.area[c] > 0.12) landUse[c] = use;
    luArea[c] += take; addA(use, take); if (use === 2) pastA[c] += take; else if (use === 3) forA[c] += take;
    if (use === 6) { var fsh = W.npp[c] * take * 0.0006 * (0.4 + tlF); sumFish += fsh; cellValue[c] += fsh * 0.8; }
    else if (use === 2) { var lv = W.npp[c] * take * 0.00025 * (0.5 + tlF) * bioF; sumLive += lv; cellValue[c] += lv * 2; }
    else { var tb = W.npp[c] * take * 0.0004 * (0.4 + tlF); sumTimber += tb; cellValue[c] += tb * 0.3; }
  });
  food.fish = sumFish; food.livestock = sumLive;
  // mining
  var mined = [], sumOre = 0, sumRare = 0, sumFuel = 0, sumRadio = 0;
  var maxMines = Math.ceil(2 + 2 * Math.sqrt((W.totalPop || 0) / 1e6));
  (W.deposits || []).slice().sort(function (d1, d2) { return d2.size - d1.size; }).forEach(function (d) {
    if (mined.length >= maxMines) return;
    var worked = owner[d.cell] >= 0 || W.cities.some(function (c) { return g.gc(c.cell, d.cell) < 350; });
    if (!worked || TL < 1) return;
    var R = WM.Society.ORE[d.type] || { k: 'ore', v: 1 }, out = d.size * 8000 * (0.3 + tlF) * (P.resourceMul || 1); // t/yr
    if (R.k === 'rare') out *= 0.15;
    landUse[d.cell] = 4; cellValue[d.cell] += out * R.v; luArea[d.cell] += 15 + out / 400; addA(4, 15 + out / 400);
    var kind = R.k;
    if (/fuel|energy/.test(kind)) sumFuel += out; else if (/radio/.test(kind)) sumRadio += out; else if (/rare|precious|gem|exotic/.test(kind)) sumRare += out; else sumOre += out;
    mined.push({ cell: d.cell, type: d.type, out: out });
  });
  // cities: urban and industry
  var urbanPop = 0, indPop = 0;
  W.cities.forEach(function (c) {
    urbanPop += c.pop; landUse[c.cell] = sumHydro > 0 && c === W.cities[0] ? 7 : 5;
    var ua = c.pop * [0.0012, 0.0009, 0.0006, 0.0004, 0.0003, 0.00025][TL]; luArea[c.cell] += ua; addA(5, ua); urbA[c.cell] += ua;
    var ind = c.pop * tlF; indPop += ind; cellValue[c.cell] += ind * 0.02 * 1000;
    if (c.pop > 2e5 && TL >= 2) { for (k = 0; k < 8; k++) { var j2 = g.nbr[c.cell * 8 + k]; if (j2 >= 0 && land(j2) && !landUse[j2] && W.cities.indexOf(c) < 4) { landUse[j2] = 8; luArea[j2] += c.pop * 0.00008; addA(8, c.pop * 0.00008); urbA[j2] += c.pop * 0.00008; } } }
  });
  var total = W.totalPop || 0;
  // output by trade type, tons per month (exportable surplus is what is left after domestic demand)
  var tags = P.tagNames || [], has = function (t) { return tags.indexOf(t) >= 0; };
  var mil = alive.reduce(function (a, p) { return a + (WM.Society.MIL_GOV[p.gov] || 1) * (p.popNow || 0); }, 0) / Math.max(1, total);
  var out = {}, dem = {};
  WM.TRADE_TYPES.forEach(function (t) { out[t] = 0; dem[t] = 0; });
  var pm = function (t, v) { out[t] += Math.max(0, v) / 12; };
  var dm = function (t, v) { dem[t] += Math.max(0, v) / 12; };
  pm('Agricultural', sumAg - food.need * 0.85 + sumTimber * 0.1);
  pm('Livestock', sumLive * 0.25);
  pm('Mineral', (sumOre + sumFuel + sumRadio) * 0.25);
  pm('Rare', sumRare * 0.25);
  var indT = indPop * 0.004; // t/yr of manufactures
  pm('Low Tech', indT * (TL <= 2 ? 0.6 : 0.15) + total * 0.0005);
  pm('Tool', indT * (TL >= 2 ? 0.25 : 0.1));
  pm('Consumer', indT * (TL >= 2 ? 0.3 : 0.05));
  if (TL >= 4) { pm('Postech', indT * 0.3); pm('Medical', indT * 0.05); pm('Survival', indT * 0.04); }
  if (TL >= 4 && bioF > 0.1) pm('Biotech', indT * 0.06 * bioF);
  if (TL >= 5) pm('Pretech', indT * 0.04);
  if (TL >= 4 && (has('Major Spaceyard') || W.cities.some(function (c) { return /class A/.test(c.roles.join()); }))) pm('Astronautic', indT * (has('Major Spaceyard') ? 0.12 : 0.03));
  pm('Military', indT * 0.04 * mil * (P.war ? 2 : 1));
  pm('Cultural', total * 0.00004 * Math.min(4, W.cultures.length));
  pm('Luxury', total * 0.00002 * (has('Hedonistic World') || has('Pleasure World') ? 4 : 1) + sumRare * 0.02);
  if (W.ruins && W.ruins.length && TL >= 2) pm('Pretech', W.ruins.filter(function (r) { return r.kind !== 'alien ruin'; }).length * 15 + (has('Pretech Cultists') || has('Ancient Ruins') ? 120 : 0));
  if (W.ruins && W.ruins.some(function (r) { return r.kind === 'alien ruin'; })) pm('Alien', 40 * W.ruins.filter(function (r) { return r.kind === 'alien ruin'; }).length);
  if (has('Theocracy') || alive.some(function (p) { return /Theocracy/.test(p.gov); })) pm('Religious', total * 0.00002);
  pm('Vehicle', indT * (TL >= 3 ? 0.08 : 0.02));
  if (has('Slave World') || has('Badlands World') && P.tech <= 2) pm('Sapient', total * 0.000005);
  if (has('Maltech Research') || has('Psionics Fear')) pm('Maltech', 2);
  // domestic demand
  var richF = [0.2, 0.35, 0.6, 0.85, 1, 1.3][TL];
  dm('Agricultural', Math.max(0, food.need - sumAg - sumHydro - sumFish * 0.8) + total * 0.02);
  dm('Livestock', total * 0.004 * richF);
  dm('Mineral', indPop * 0.01 + total * 0.002);
  dm('Rare', indPop * 0.001);
  dm('Low Tech', total * 0.003);
  dm('Tool', total * 0.002 * (TL <= 3 ? 1.6 : 1));
  dm('Consumer', total * 0.003 * richF);
  dm('Postech', total * 0.0015 * (TL < 4 ? 2 : 1));
  dm('Medical', total * 0.0008 * (TL < 4 ? 2 : 1) * (bioF < 0.5 ? 1.5 : 1));
  dm('Biotech', total * 0.0004 * richF);
  dm('Luxury', total * 0.0006 * richF * richF);
  dm('Cultural', total * 0.0003 * richF);
  dm('Survival', total * 0.001 * (P.domes || !P.breathable ? 6 : 0.3));
  dm('Military', total * 0.0004 * mil * (P.war ? 3 : 1));
  dm('Astronautic', total * 0.0002 * (TL >= 4 ? 1 : 0.3));
  dm('Pretech', total * 0.0001 * richF);
  dm('Vehicle', total * 0.0005 * richF);
  dm('Religious', total * 0.0001);
  WM.TRADE_TYPES.forEach(function (t) { out[t] = Math.round(out[t]); dem[t] = Math.round(dem[t]); });
  // labour split and GDP (credits per year, abstract SWN credits)
  var agriL = WM.clamp([0.8, 0.7, 0.45, 0.2, 0.06, 0.03][TL] * (tradeClass === 'Agricultural' ? 1.6 : 1), 0.02, 0.9);
  var indL = WM.clamp([0.05, 0.1, 0.25, 0.32, 0.25, 0.2][TL] * (tradeClass === 'Industrial' ? 1.5 : 1), 0.02, 0.6);
  var gdpPC = [150, 400, 1500, 6000, 18000, 30000][TL] * (P.ext && P.ext.living ? { Slum: 0.4, Poor: 0.7, Common: 1, Good: 1.4, Rich: 2 }[P.ext.living] || 1 : 1);
  // per-polity statistics
  var polStats = {};
  for (i = 0; i < N; i++) { var oo = owner[i]; if (oo < 0) continue; var st = polStats[oo] = polStats[oo] || { pop: 0, val: 0, cult: {}, cells: 0 }; st.pop += pop[i]; st.val += cellValue[i]; st.cells++; if (W.culture[i] >= 0 && pop[i] > 1) st.cult[W.culture[i]] = (st.cult[W.culture[i]] || 0) + pop[i]; }
  var present = P.year || 3200;
  alive.forEach(function (p) {
    var st = polStats[p.id] || { pop: 0, val: 0, cult: {}, cells: 0 };
    p.gdp = st.pop * gdpPC * (0.8 + 0.4 * rng()) + st.val * 1000;
    p.tl = WM.clamp(Math.round((P.tech + (rng() < 0.25 ? -1 : 0) + (p.capital === (W.cities[0] || {}).cell ? 0.4 : 0)) * 10) / 10, 0, 5);
    p.military = Math.sqrt(Math.max(0, p.popNow || 0)) * (0.2 + tlF) * (WM.Society.MIL_GOV[p.gov] || 1);
    var main = 0, tot2 = 0; Object.keys(st.cult).forEach(function (c) { main = Math.max(main, st.cult[c]); tot2 += st.cult[c]; });
    var homog = tot2 > 0 ? main / tot2 : 1;
    var wars = (W.wars || []).filter(function (w) { return (w.a === p.id || w.b === p.id) && present - w.year < 150; }).length;
    var grp = groups[p.id];
    p.stability = WM.clamp(0.55 + (WM.Society.STAB_GOV[p.gov] || 0) + 0.25 * (homog - 0.6) - 0.08 * wars + 0.1 * Math.min(1, (grp ? grp.foodFrac : 1) - 0.9) + (p.rebelOf !== undefined || alive.some(function (q) { return q.rebelOf === p.id; }) ? -0.3 : 0) + (p.courtStab || 0) + rng.range(-0.08, 0.08), 0.05, 0.98);
    p.homogeneity = homog;
    p.foodSecurity = grp ? Math.min(1.5, grp.foodFrac) : 1;
  });
  // diplomacy
  var adj = {};
  for (i = 0; i < N; i++) { var a = owner[i]; if (a < 0) continue; for (k = 0; k < 4; k++) { var j3 = g.nbr[i * 8 + k]; if (j3 >= 0 && owner[j3] >= 0 && owner[j3] !== a) { var key2 = Math.min(a, owner[j3]) + ':' + Math.max(a, owner[j3]); adj[key2] = (adj[key2] || 0) + 1; } } }
  alive.forEach(function (p) { p.relations = {}; });
  for (var x = 0; x < alive.length; x++) for (var y = x + 1; y < alive.length; y++) {
    var A = alive[x], B = alive[y], keyAB = Math.min(A.id, B.id) + ':' + Math.max(A.id, B.id), score = 0;
    (W.wars || []).forEach(function (w) { if ((w.a === A.id && w.b === B.id) || (w.a === B.id && w.b === A.id)) score -= 1.2 * Math.exp(-(present - w.year) / 120); });
    if (A.culture === B.culture) score += 0.35; else if (W.cultures[A.culture] && W.cultures[B.culture] && (W.cultures[A.culture].parent === B.culture || W.cultures[B.culture].parent === A.culture)) score += 0.15;
    if (adj[keyAB]) score -= 0.15 + 0.05 * Math.log2(adj[keyAB]); else score += 0.15;
    if (A.gov === B.gov) score += 0.2;
    var ratio = Math.max(A.military, B.military) / Math.max(1, Math.min(A.military, B.military)); if (ratio > 3 && adj[keyAB]) score -= 0.25;
    score += rng.range(-0.35, 0.35);
    var civ = A.rebelOf === B.id || B.rebelOf === A.id;
    var stance = civ ? 'At war' : score < -0.9 ? 'Hostile' : score < -0.3 ? 'Rival' : score > 0.75 ? 'Allied' : score > 0.3 ? 'Friendly' : 'Neutral';
    if (P.tags && P.tags.indexOf('Cold War') >= 0 && x === 0 && y === 1) stance = 'Cold war';
    A.relations[B.id] = stance; B.relations[A.id] = stance;
  }
  // religions
  W.religions = WM.Society.religions(W, P, rng, alive);
  W.landUse = landUse; W.cellValue = cellValue; W.mines = mined;
  // share of each cell under crops, pasture, managed forest and built-up land (0-255)
  var luMix = new Uint8Array(N * 4), fr = function (a, ar) { return Math.round(WM.clamp(a / ar, 0, 1) * 255); };
  for (i = 0; i < N; i++) { var ar = g.area[i]; if (!(cropA[i] || pastA[i] || forA[i] || urbA[i])) continue; luMix[i * 4] = fr(cropA[i], ar); luMix[i * 4 + 1] = fr(pastA[i], ar); luMix[i * 4 + 2] = fr(forA[i], ar); luMix[i * 4 + 3] = fr(urbA[i], ar); }
  W.luMix = luMix;
  var gdp = alive.reduce(function (a, p) { return a + (p.gdp || 0); }, 0) || total * gdpPC;
  W.economy = {
    tradeClass: tradeClass, output: out, demand: dem, food: food, gdp: gdp, gdpPerCap: total > 0 ? gdp / total : 0,
    labour: { agriculture: agriL, industry: indL, services: Math.max(0, 1 - agriL - indL) }, urbanFrac: total > 0 ? Math.min(1, urbanPop / total) : 0,
    selfSufficiency: food.need > 0 ? (food.field + food.hydro + food.fish * 0.8) / food.need : 1,
    landShare: (function () { if (sumHydro > 0) addA(7, sumHydro / 20000); return Object.keys(areaBy).map(function (key) { return { use: +key, km2: areaBy[key] }; }).filter(function (o) { return o.km2 >= 1; }).sort(function (a2, b2) { return b2.km2 - a2.km2; }); })()
  };
};

// Suns of Gold trade classes guessed from world data when no record is imported
WM.Society.guessClass = function (W, P) {
  var tags = P.tagNames || [], has = function (t) { return tags.indexOf(t) >= 0; };
  if (P.population === 'alien' || has('Xenophiles') && P.tech < 3) return 'Alien';
  if (has('Tyranny') || has('Police State') || has('Theocracy') && has('Secret Police') || has('Slave World')) return 'Tyrannical';
  if (has('Hedonistic World') || has('Pleasure World') || has('Decadent')) return 'Decadent';
  if (has('Trade Hub') || has('Cosmopolitan') || has('Major Spaceyard') && P.tech >= 4) return 'Cosmopolitan';
  if (has('Civil War') || has('Warlords') || has('Badlands World') || has('Cold War') && P.tech < 3 || P.population === 'failed') return 'Savage';
  if (P.tech <= 2) return 'Primitive';
  if (P.tech >= 4 && (P.population === 'hundreds' || P.population === 'billions')) return 'Industrial';
  return 'Agricultural';
};

WM.Society.religions = function (W, P, rng, alive) {
  if (!W.cultures.length || !(W.totalPop > 0)) return [];
  var ORIG = ['Neo-Christian', 'Reformist Islamic', 'Mahayana Buddhist', 'Theravada Buddhist', 'Vedic Hindu', 'Judaic', 'Sikh', 'Neopagan revival', 'Shinto-derived',
    'Confucian ethical', 'Zoroastrian revival', 'Gaian ecological', 'Machine-gnostic', 'Ancestor-veneration', 'Mandate civic cult', 'Baha\'i-descended', 'Daoist'];
  var LEAD = ['a single supreme pontiff', 'a council of elders', 'hereditary priest-lines', 'clergy appointed by the state', 'no central authority, only local congregations',
    'a living prophet', 'an oracle machine left over from the Mandate', 'elected synods'];
  var EVO = ['a new prophet rewrote its creed after the Scream', 'it blended with the colonists\' local superstitions', 'a neo-fundamentalist revival purged its liberal wing',
    'it withdrew from politics into quiet contemplation', 'it split into bitterly rival churches', 'it raised a militant holy order', 'it now venerates the lost Mandate as a fallen heaven',
    'an apocalyptic sect claims the Silence was divine judgement', 'it adopted the planet\'s native life as sacred', 'it became a badge of ethnic identity'];
  var n = Math.min(4, 1 + Math.floor(W.cultures.length / 2) + (rng.chance(0.3) ? 1 : 0));
  var rel = [];
  for (var r = 0; r < n; r++) {
    var cu = W.cultures[Math.min(W.cultures.length - 1, r * 2)];
    var ori = rng.pick(ORIG);
    var nm = rng.pick(['The Church of ', 'The Way of ', 'The ', 'The Covenant of ', 'The Assembly of ']) + cu.lang.name() + (rng.chance(0.4) ? ' ' + rng.pick(['Reformed', 'Orthodox', 'Revealed', 'Ascendant']) : '');
    rel.push({ id: r, name: nm.replace('The  ', 'The '), origin: ori, leadership: rng.pick(LEAD), evolution: rng.pick(EVO), adherents: 0, cultures: [] });
  }
  // each culture follows the religion of its nearest founding culture; theocracies push their faith
  var g = W.grid, cultRel = W.cultures.map(function (c, i) { return rel[Math.min(rel.length - 1, Math.floor(i / 2))].id; });
  alive.forEach(function (p) { if (/Theocracy|Synod|Holy|Mindchurch/.test(p.gov + p.name)) { p.stateReligion = cultRel[Math.max(0, p.culture)]; } });
  for (var i = 0; i < g.N; i++) {
    if (W.pop[i] < 1 || W.culture[i] < 0) continue;
    var rid = cultRel[W.culture[i]];
    var o = W.owner[i]; if (o >= 0 && W.polities[o].stateReligion !== undefined && rng.chance(0.5)) rid = W.polities[o].stateReligion;
    rel[rid].adherents += W.pop[i];
  }
  W.cultures.forEach(function (c, i) { rel[cultRel[i]].cultures.push(c.name); c.religion = cultRel[i]; });
  var secular = W.totalPop * (P.tech >= 4 ? rng.range(0.1, 0.45) : rng.range(0, 0.12));
  rel.forEach(function (r2) { r2.adherents *= (W.totalPop - secular) / Math.max(1, W.totalPop); });
  rel.secular = secular;
  var outR = rel.filter(function (r2) { return r2.adherents > 0; }).sort(function (a, b) { return b.adherents - a.adherents; });
  outR.secular = secular; return outR;
};
