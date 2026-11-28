/* Geology: bedrock lithology from tectonic setting & magma cooling, surface deposits,
   soil orders (USDA-style) from climate x parent rock x relief, and mineral/energy deposits. */
'use strict';
WM.Geology = {};

WM.ROCKS = [
  { n: 'Basalt (oceanic crust)', c: [52, 58, 70], kind: 'igneous extrusive' },      // 0
  { n: 'Gabbro', c: [70, 70, 80], kind: 'igneous intrusive' },                       // 1
  { n: 'Granite', c: [214, 160, 150], kind: 'igneous intrusive' },                   // 2
  { n: 'Granodiorite batholith', c: [196, 150, 140], kind: 'igneous intrusive' },    // 3
  { n: 'Andesite / volcanic arc', c: [150, 90, 80], kind: 'igneous extrusive' },     // 4
  { n: 'Rhyolite / tuff', c: [230, 190, 170], kind: 'igneous extrusive' },           // 5
  { n: 'Flood basalt', c: [80, 60, 60], kind: 'igneous extrusive' },                 // 6
  { n: 'Gneiss (shield)', c: [200, 120, 160], kind: 'metamorphic' },                 // 7
  { n: 'Schist', c: [170, 120, 190], kind: 'metamorphic' },                          // 8
  { n: 'Marble / quartzite', c: [235, 225, 235], kind: 'metamorphic' },              // 9
  { n: 'Greenstone belt', c: [90, 140, 100], kind: 'metamorphic' },                  // 10
  { n: 'Sandstone', c: [230, 200, 130], kind: 'sedimentary' },                       // 11
  { n: 'Shale / mudstone', c: [140, 130, 110], kind: 'sedimentary' },                // 12
  { n: 'Limestone / carbonate', c: [200, 215, 190], kind: 'sedimentary' },           // 13
  { n: 'Evaporites', c: [245, 240, 220], kind: 'sedimentary' },                      // 14
  { n: 'Alluvium (unconsolidated)', c: [190, 170, 120], kind: 'surficial' },         // 15
  { n: 'Glacial till', c: [170, 180, 190], kind: 'surficial' },                      // 16
  { n: 'Ophiolite / serpentinite', c: [60, 110, 90], kind: 'igneous intrusive' },    // 17
  { n: 'Peridotite (mantle)', c: [40, 90, 60], kind: 'ultramafic' },                 // 18
  { n: 'Impact breccia / regolith', c: [150, 145, 140], kind: 'impactite' }          // 19
];

WM.SOILS = [
  { n: 'None (rock / ice)', c: [120, 120, 120], fert: 0 },
  { n: 'Gelisol (permafrost)', c: [160, 190, 210], fert: 0.1 },
  { n: 'Histosol (peat)', c: [70, 60, 40], fert: 0.35 },
  { n: 'Spodosol (podzol)', c: [180, 160, 140], fert: 0.3 },
  { n: 'Andisol (volcanic ash)', c: [90, 70, 70], fert: 0.85 },
  { n: 'Oxisol (laterite)', c: [190, 70, 40], fert: 0.3 },
  { n: 'Ultisol', c: [200, 120, 60], fert: 0.4 },
  { n: 'Alfisol', c: [170, 130, 80], fert: 0.7 },
  { n: 'Mollisol (chernozem)', c: [60, 45, 30], fert: 1.0 },
  { n: 'Vertisol (shrink-swell clay)', c: [100, 90, 80], fert: 0.65 },
  { n: 'Aridisol', c: [230, 200, 150], fert: 0.15 },
  { n: 'Entisol (young / thin)', c: [200, 190, 170], fert: 0.3 },
  { n: 'Inceptisol', c: [150, 140, 100], fert: 0.55 },
  { n: 'Regolith (abiotic)', c: [140, 130, 125], fert: 0.0 }
];

WM.RESOURCES = {
  copper: { n: 'Porphyry copper-gold', sym: 'Cu', c: '#e07b39' },
  gold: { n: 'Lode / placer gold', sym: 'Au', c: '#f2d24b' },
  iron: { n: 'Banded iron formation', sym: 'Fe', c: '#b5524a' },
  nickel: { n: 'Nickel-PGM (ultramafic)', sym: 'Ni', c: '#9fb8a0' },
  tin: { n: 'Tin-tungsten greisen', sym: 'Sn', c: '#bfc6cc' },
  diamond: { n: 'Kimberlite diamonds', sym: '◆', c: '#e9f6ff' },
  coal: { n: 'Coal measures', sym: 'C', c: '#333333' },
  oil: { n: 'Petroleum & gas', sym: '⛽', c: '#7a3fa0' },
  salt: { n: 'Salt & potash', sym: 'NaCl', c: '#ffffff' },
  bauxite: { n: 'Bauxite (aluminium)', sym: 'Al', c: '#d98d6b' },
  uranium: { n: 'Uranium', sym: 'U', c: '#9bf06b' },
  geothermal: { n: 'Geothermal field', sym: '♨', c: '#ff5a3c' },
  rareearth: { n: 'Rare-earth carbonatite', sym: 'REE', c: '#ff7ad9' },
  ice: { n: 'Water-ice reserves', sym: 'H₂O', c: '#9ee7ff' },
  exotic: { n: 'Exotic pretech-grade matter', sym: '✷', c: '#5cf2d0' },
  helium3: { n: 'Helium-3 regolith', sym: '³He', c: '#c8b6ff' }
};

WM.Geology.run = function (W, P, rng, noise) {
  var g = W.grid, N = g.N, i;
  var rock = new Uint8Array(N), soil = new Uint8Array(N), fert = new Float32Array(N);
  for (i = 0; i < N; i++) {
    var X = g.x[i], Y = g.y[i], Z = g.z[i], h = W.elev[i];
    var n1 = noise.fbm(X * 8 + 31, Y * 8, Z * 8, 3), n2 = noise.fbm(X * 5, Y * 5 + 17, Z * 5, 3);
    var src = W.bSrc[i], bt = src >= 0 ? W.bType[src] : 0, bd = W.bDist[i];
    var r;
    if (!W.crust[i]) {
      r = (n1 > 0.55) ? 1 : 0;
      if (bt === 2 && bd < 150 && n2 > 0.3) r = 17; // accreted ophiolite near trenches
      if (bt === 5 && bd < 40 && n1 > 0.4) r = 18;
      if (h > -200 && W.sediment[i] > 30) r = W.tempAnn && W.tempAnn[i] > 18 ? 13 : 12;
    } else {
      var age = W.crustAge[i];
      if (age > 2.6) r = n1 > 0.25 ? 10 : 7; // ancient shields & greenstone belts
      else r = n2 > 0.15 ? 12 : n2 > -0.2 ? 11 : 13; // sedimentary platform cover
      if (W.orog[i] > 0.55) r = n1 > 0.2 ? 8 : (n1 < -0.35 ? 9 : 2);
      if (bt === 1 && bd < 300) r = n1 > 0.0 ? 8 : 7;
      if (bt === 3 && bd < 350) r = W.volc[i] > 0.5 ? (n1 > 0.3 ? 5 : 4) : 3;
      if (bt === 6 && bd < 160) r = n2 > 0 ? 6 : 15;
      if (W.volc[i] > 0.7) r = n1 > 0.5 ? 5 : 4;
      if (W.sediment[i] > 60 && h < 600) r = 15;
      if (W.lake && W.lake[i] >= 2) r = 14;
    }
    if (h > 0 && W.ice && W.tempAnn[i] < -2 && n2 > -0.3 && W.crust[i] && h < 1500) r = W.ice[i] === 2 ? r : 16;
    if (P.craters && h > -100 && n1 > -0.1) r = 19;
    rock[i] = r;
  }
  W.rock = rock;

  // soils
  for (i = 0; i < N; i++) {
    var hh = W.elev[i], s = 0;
    if (hh <= 0 || (W.lake && (WM.isLake(W.lake[i])))) { soil[i] = 0; continue; }
    var T = W.tempAnn[i], Pp = W.precipAnn[i], pet = W.pet[i], rr = rock[i];
    var slope = WM.Geology.slopeAt(W, i);
    var mi = Pp / Math.max(1, pet); // moisture index
    if (!P.biosphere || P.biosphere === 'none') s = 13;
    else if (W.ice && W.ice[i] === 2) s = 0;
    else if (slope > 25) s = 11;
    else if (T < -4) s = 1;
    else if (rr === 4 || rr === 5 || (W.volc[i] > 0.5)) s = 4;
    else if (mi < 0.35) s = 10;
    else if (W.lake && W.lake[i] === 3) s = 10;
    else if (T < 4 && mi > 1.2 && slope < 3) s = 2;
    else if (T < 6) s = 3;
    else if (T > 20 && Pp > 1500) s = (WM.Geology.dryMonths(W, i) <= 1) ? 5 : 6;
    else if ((rr === 6 || rr === 0 || rr === 12) && WM.Geology.dryMonths(W, i) >= 4 && mi < 1.2) s = 9;
    else if (mi < 0.8) s = 8;
    else if (rr === 15) s = 12;
    else if (T > 14 && mi > 1.1) s = 6;
    else s = 7;
    soil[i] = s;
    var bios = P.biosphere;
    var f = WM.SOILS[s].fert;
    if (bios === 'microbial') f *= 0.3; else if (bios === 'remnant') f *= 0.5; else if (bios === 'engineered') f = Math.min(1, f * 1.3 + 0.15);
    fert[i] = f;
  }
  W.soil = soil; W.fertility = fert;

  // mineral & energy deposits
  var deps = [], seen = new Uint8Array(N);
  var rich = Math.min(3, (P.heavyMining ? 1.8 : 1) * (P.goldRush ? 1.4 : 1) * (P.resourceMul || 1));
  function add(type, i2, size) { if (seen[i2]) return; seen[i2] = 1; deps.push({ type: type, cell: i2, size: size }); }
  for (i = 0; i < N; i++) {
    if (W.elev[i] < -1500) continue;
    var rr2 = rock[i], rv = rng(), src2 = W.bSrc[i], bt2 = src2 >= 0 ? W.bType[src2] : 0;
    var p = 0.004 * rich;
    if ((bt2 === 3 || bt2 === 4) && W.volc[i] > 0.3 && rv < p * 6) add(rng() < 0.7 ? 'copper' : 'gold', i, rng.range(0.4, 1));
    else if ((rr2 === 7 || rr2 === 10) && rv < p * 3) add(rr2 === 10 ? (rng() < 0.5 ? 'gold' : 'nickel') : (rng() < 0.6 ? 'iron' : 'diamond'), i, rng.range(0.3, 1));
    else if ((rr2 === 2 || rr2 === 3) && rv < p * 2.5) add(rng() < 0.6 ? 'tin' : 'uranium', i, rng.range(0.3, 0.9));
    else if ((rr2 === 11 || rr2 === 12 || rr2 === 15) && W.elev[i] > 0 && rv < p * 2.5) add(P.biosphere === 'none' || P.biosphere === 'microbial' ? 'uranium' : (rng() < 0.55 ? 'coal' : 'oil'), i, rng.range(0.3, 1));
    else if (W.elev[i] <= 0 && W.elev[i] > -300 && W.sediment[i] > 20 && rv < p * 2 && P.biosphere !== 'none') add('oil', i, rng.range(0.5, 1));
    else if (rr2 === 14 && rv < p * 6) add('salt', i, rng.range(0.4, 1));
    else if (soil[i] === 5 && rv < p * 4) add('bauxite', i, rng.range(0.4, 1));
    else if ((rr2 === 17 || rr2 === 18) && rv < p * 5) add('nickel', i, rng.range(0.4, 1));
    else if (W.volc[i] > 0.6 && W.elev[i] > 0 && rv < p * 4) add('geothermal', i, rng.range(0.4, 1));
    else if (rr2 === 6 && rv < p * 2) add('rareearth', i, rng.range(0.4, 1));
    else if (W.ice && W.ice[i] && rv < p * 0.8 && P.needWater) add('ice', i, 1);
    else if (P.craters && rr2 === 19 && rv < p * 1.5) add('helium3', i, rng.range(0.3, 1));
    if (P.exotic && rng() < 0.0006 * rich && W.elev[i] > -500) add('exotic', i, rng.range(0.5, 1));
  }
  W.deposits = deps;
};

WM.Geology.slope = function (g, h, i) { // m per km, max to neighbours
  var s = 0;
  for (var k = 0; k < 8; k++) { var j = g.nbr[i * 8 + k]; if (j < 0) continue; s = Math.max(s, Math.abs(h[i] - Math.max(0, h[j])) / g.nd[i * 8 + k]); }
  return s;
};
// Slope of the finished terrain at cell i. Every stage after erosion asks for it, so the field is computed once and kept
// on the world (W.slope); WM.Erosion.run clears it whenever it reshapes the ground.
WM.Geology.slopeAt = function (W, i) {
  var f = W.slope;
  if (!f) { var g = W.grid, N = g.N; f = W.slope = new Float64Array(N); for (var c = 0; c < N; c++) f[c] = WM.Geology.slope(g, W.elev, c); }
  return f[i];
};
WM.Geology.dryMonths = function (W, i) { var d = 0; for (var m = 0; m < 12; m++) if (W.precipM[m][i] < 40) d++; return d; };
