/* Climate classification (Köppen–Geiger, full 30-class scheme), net primary productivity
   (Miami model) and biome assignment, modified by SWN biosphere type. */
'use strict';
WM.Biomes = {};

WM.KOPPEN = {
  Af: [0, 0, 255], Am: [0, 120, 255], Aw: [70, 170, 250], As: [70, 170, 250],
  BWh: [255, 0, 0], BWk: [255, 150, 150], BSh: [245, 165, 0], BSk: [255, 220, 100],
  Csa: [255, 255, 0], Csb: [200, 200, 0], Csc: [150, 150, 0],
  Cwa: [150, 255, 150], Cwb: [100, 200, 100], Cwc: [50, 150, 50],
  Cfa: [200, 255, 80], Cfb: [100, 255, 80], Cfc: [50, 200, 0],
  Dsa: [255, 0, 255], Dsb: [200, 0, 200], Dsc: [150, 50, 150], Dsd: [150, 100, 150],
  Dwa: [170, 175, 255], Dwb: [90, 120, 220], Dwc: [75, 80, 180], Dwd: [50, 0, 135],
  Dfa: [0, 255, 255], Dfb: [55, 200, 255], Dfc: [0, 125, 125], Dfd: [0, 70, 95],
  ET: [178, 178, 178], EF: [102, 102, 102], Ocean: [20, 40, 80], None: [80, 80, 80]
};

WM.BIOMES = [
  { n: 'Deep ocean', c: [18, 38, 78] },                      // 0
  { n: 'Shallow sea / shelf', c: [40, 90, 140] },            // 1
  { n: 'Sea ice', c: [215, 230, 240] },                       // 2
  { n: 'Coral reef / warm shallows', c: [60, 170, 190] },    // 3
  { n: 'Ice sheet', c: [240, 245, 250] },                     // 4
  { n: 'Tundra', c: [150, 160, 135] },                        // 5
  { n: 'Boreal forest (taiga)', c: [50, 90, 60] },            // 6
  { n: 'Temperate rainforest', c: [30, 100, 60] },            // 7
  { n: 'Temperate broadleaf forest', c: [70, 130, 50] },      // 8
  { n: 'Temperate grassland / steppe', c: [170, 170, 90] },   // 9
  { n: 'Mediterranean shrubland', c: [150, 140, 70] },        // 10
  { n: 'Cold desert', c: [190, 175, 145] },                   // 11
  { n: 'Hot desert', c: [225, 195, 130] },                    // 12
  { n: 'Savanna', c: [180, 160, 70] },                        // 13
  { n: 'Tropical seasonal forest', c: [90, 140, 40] },        // 14
  { n: 'Tropical rainforest', c: [20, 100, 30] },             // 15
  { n: 'Alpine / montane', c: [140, 130, 120] },              // 16
  { n: 'Wetland / marsh', c: [70, 110, 90] },                 // 17
  { n: 'Mangrove', c: [40, 110, 70] },                        // 18
  { n: 'Lake', c: [50, 110, 170] },                           // 19
  { n: 'Salt flat', c: [240, 235, 225] },                     // 20
  { n: 'Barren rock / regolith', c: [130, 120, 112] },        // 21
  { n: 'Microbial mats', c: [120, 95, 80] },                  // 22
  { n: 'Frozen waste', c: [200, 205, 215] },                  // 23
  { n: 'Magma / scorched rock', c: [70, 35, 30] },            // 24
  { n: 'Urban sprawl', c: [120, 120, 130] }                   // 25
];
// alternative pigments for immiscible / alien biospheres
WM.ALIEN_TINT = { 6: [70, 50, 100], 7: [40, 70, 110], 8: [110, 60, 120], 9: [170, 120, 150], 10: [150, 90, 110], 13: [190, 120, 90], 14: [120, 60, 120], 15: [60, 30, 100], 5: [140, 120, 150], 17: [80, 70, 120], 18: [70, 40, 110] };

WM.Biomes.koppen = function (Tm, Pm, south) {
  var Tann = 0, Pann = 0, Tmax = -999, Tmin = 999, Pmin = 1e9, i;
  for (i = 0; i < 12; i++) { Tann += Tm[i] / 12; Pann += Pm[i]; Tmax = Math.max(Tmax, Tm[i]); Tmin = Math.min(Tmin, Tm[i]); Pmin = Math.min(Pmin, Pm[i]); }
  var sm = south ? [9, 10, 11, 0, 1, 2] : [3, 4, 5, 6, 7, 8], wm = south ? [3, 4, 5, 6, 7, 8] : [9, 10, 11, 0, 1, 2];
  var Ps = 0, Pw = 0, Psmin = 1e9, Psmax = 0, Pwmin = 1e9, Pwmax = 0;
  sm.forEach(function (m) { Ps += Pm[m]; Psmin = Math.min(Psmin, Pm[m]); Psmax = Math.max(Psmax, Pm[m]); });
  wm.forEach(function (m) { Pw += Pm[m]; Pwmin = Math.min(Pwmin, Pm[m]); Pwmax = Math.max(Pwmax, Pm[m]); });
  if (Tmax < 10) return Tmax < 0 ? 'EF' : 'ET';
  var pth = 20 * Tann + (Ps >= 0.7 * Pann ? 280 : Pw >= 0.7 * Pann ? 0 : 140);
  if (Pann < pth) return (Pann < pth / 2 ? 'BW' : 'BS') + (Tann >= 18 ? 'h' : 'k');
  if (Tmin >= 18) {
    if (Pmin >= 60) return 'Af';
    if (Pmin >= 100 - Pann / 25) return 'Am';
    return Psmin < Pwmin ? 'As' : 'Aw';
  }
  var L = Tmin > -3 ? 'C' : 'D', s2;
  if (Psmin < 40 && Psmin < Pwmax / 3) s2 = 's';
  else if (Pwmin < Psmax / 10) s2 = 'w';
  else s2 = 'f';
  var warm = 0; for (i = 0; i < 12; i++) if (Tm[i] >= 10) warm++;
  var t3 = Tmax >= 22 ? 'a' : warm >= 4 ? 'b' : (L === 'D' && Tmin < -38) ? 'd' : 'c';
  return L + s2 + t3;
};

WM.Biomes.run = function (W, P) {
  var g = W.grid, N = g.N, i, m;
  var kop = new Array(N), biome = new Uint8Array(N), npp = new Float32Array(N);
  var Tm = new Array(12), Pm = new Array(12);
  var bios = P.biosphere || 'miscible';
  var lifeless = bios === 'none';
  for (i = 0; i < N; i++) {
    for (m = 0; m < 12; m++) { Tm[m] = W.tempM[m][i]; Pm[m] = W.precipM[m][i]; }
    var h = W.elev[i], T = W.tempAnn[i], Pp = W.precipAnn[i];
    // Miami model NPP (g dry matter / m2 / yr)
    var nT = 3000 / (1 + Math.exp(1.315 - 0.119 * T)), nP = 3000 * (1 - Math.exp(-0.000664 * Pp));
    var n = Math.min(nT, nP);
    if (bios === 'remnant') n *= 0.35; else if (bios === 'microbial') n *= 0.08; else if (lifeless) n = 0; else if (bios === 'engineered') n *= 1.15;
    if (!P.breathable && bios !== 'immiscible' && bios !== 'hybrid' && bios !== 'engineered') n *= 0.7;
    if (h <= 0 && P.hasOceans) {
      kop[i] = 'Ocean';
      var b = h > -200 ? 1 : 0;
      if (W.ice[i] === 1) b = 2;
      else if (h > -60 && T > 21 && !lifeless && bios !== 'microbial') b = 3;
      biome[i] = b; npp[i] = n * 0.4;
      continue;
    }
    var k = P.pressure < 0.05 ? 'None' : WM.Biomes.koppen(Tm, Pm, g.lat[i] < 0);
    kop[i] = k;
    var bb;
    if (W.lake[i] === 1 || W.lake[i] === 2) { biome[i] = 19; npp[i] = n * 0.5; continue; }
    if (W.lake[i] === 3) { biome[i] = 20; npp[i] = 0; continue; }
    if (T > 120) { biome[i] = 24; continue; }
    if (W.ice[i] === 2 || k === 'EF') bb = 4;
    else if (k === 'ET') bb = h - (W.datum || 0) > 2500 && Math.abs(g.lat[i]) < 55 * WM.DEG ? 16 : 5;
    else if (k.charAt(0) === 'B') bb = k.charAt(1) === 'W' ? (k.charAt(2) === 'h' ? 12 : 11) : (k.charAt(2) === 'h' ? 13 : 9);
    else if (k === 'Af') bb = 15;
    else if (k === 'Am') bb = 15;
    else if (k === 'Aw' || k === 'As') bb = Pp > 1300 ? 14 : 13;
    else if (k.charAt(0) === 'C') {
      if (k.charAt(1) === 's') bb = 10;
      else if (k === 'Cfb' || k === 'Cfc') bb = Pp > 1600 ? 7 : 8;
      else if (k.charAt(1) === 'w') bb = Pp > 1000 ? 14 : 9;
      else bb = Pp > 2000 ? 7 : 8;
    } else if (k.charAt(0) === 'D') {
      var t3 = k.charAt(2);
      if (t3 === 'c' || t3 === 'd') bb = 6;
      else bb = Pp < 450 ? 9 : (t3 === 'a' ? 8 : (Pp > 700 ? 6 : 8));
      if (k.charAt(1) === 's' && Pp < 500) bb = 9;
    } else bb = 21;
    // montane belts
    if (h - (W.datum || 0) > 3200 && bb !== 4) bb = 16;
    // wetlands & mangroves: flat, wet, poorly drained
    var slope = WM.Geology.slope(g, W.elev, i);
    if (bb !== 4 && bb !== 16 && slope < 1.2 && W.runoff[i] > 500 && h < 300 && T > -2) bb = 17;
    if ((bb === 15 || bb === 14 || bb === 17) && W.distSea[i] < 120 && h < 30) bb = 18;
    // biosphere overrides
    if (lifeless || P.pressure < 0.05) bb = (T < -10 || bb === 4) ? (bb === 4 ? 4 : 23) : (T > 80 ? 24 : 21);
    else if (bios === 'microbial') bb = bb === 4 ? 4 : (Pp > 300 && T > 0 ? 22 : (T < -5 ? 23 : 21));
    else if (bios === 'remnant' && (bb === 15 || bb === 14 || bb === 8 || bb === 7)) bb = 13;
    if (P.barren && bios !== 'engineered' && [6, 7, 8, 14, 15, 17, 18].indexOf(bb) >= 0) bb = T > 18 ? 13 : (Pp < 400 ? 11 : 9);
    if (P.barren) n *= 0.35;
    biome[i] = bb; npp[i] = (bb === 4 || bb === 21 || bb === 23 || bb === 24) ? 0 : n;
  }
  W.koppen = kop; W.biome = biome; W.npp = npp;
  WM.Biomes.holdridge(W, P);
};

// Holdridge life zones: biotemperature (monthly means clamped 0-30 C), annual precipitation, potential evapotranspiration ratio
WM.HOLDRIDGE = (function () {
  var R = [['Polar', ['desert', 'ice']], ['Subpolar', ['dry tundra', 'dry tundra', 'moist tundra', 'wet tundra', 'rain tundra']],
    ['Boreal', ['desert', 'desert', 'dry scrub', 'moist forest', 'wet forest', 'rain forest']],
    ['Cool temperate', ['desert', 'desert', 'desert scrub', 'steppe', 'moist forest', 'wet forest', 'rain forest']],
    ['Warm temperate', ['desert', 'desert', 'desert scrub', 'thorn steppe', 'dry forest', 'moist forest', 'wet forest', 'rain forest']],
    ['Subtropical', ['desert', 'desert', 'desert scrub', 'thorn woodland', 'dry forest', 'moist forest', 'wet forest', 'rain forest']],
    ['Tropical', ['desert', 'desert', 'desert scrub', 'thorn woodland', 'very dry forest', 'dry forest', 'moist forest', 'wet forest', 'rain forest']]];
  var names = []; R.forEach(function (r, ri) { r[1].forEach(function (z, zi) { names.push({ region: ri, idx: zi, n: r[0] + ' ' + z }); }); });
  return { regions: R, names: names };
})();
WM.Biomes.holdridge = function (W, P) {
  var g = W.grid, N = g.N, out = new Int16Array(N).fill(-1), i, m, H = WM.HOLDRIDGE;
  var bounds = [62.5, 125, 250, 500, 1000, 2000, 4000, 8000];
  for (i = 0; i < N; i++) {
    if ((W.elev[i] <= 0 && P.hasOceans) || P.pressure < 0.05) continue;
    var bt = 0, frost = false;
    for (m = 0; m < 12; m++) { var t = W.tempM[m][i]; bt += WM.clamp(t, 0, 30) / 12; if (t < 0) frost = true; }
    var ri = bt < 1.5 ? 0 : bt < 3 ? 1 : bt < 6 ? 2 : bt < 12 ? 3 : bt < 24 ? (frost || bt < 17 ? 4 : 5) : 6;
    var zones = H.regions[ri][1], pp = W.precipAnn[i], pi = 0;
    while (pi < bounds.length && pp > bounds[pi]) pi++;
    var zi = ri === 0 ? (W.ice[i] === 2 ? 1 : 0) : Math.min(zones.length - 1, Math.max(0, pi - (ri === 1 ? 1 : 0)));
    var k = 0; for (var r = 0; r < ri; r++) k += H.regions[r][1].length;
    out[i] = k + zi;
  }
  W.holdridge = out;
};

WM.Biomes.color = function (W, i, P) {
  var b = W.biome[i], c = WM.BIOMES[b].c;
  if ((P.biosphere === 'immiscible' || (P.biosphere === 'hybrid' && W.grid.x[i] + W.grid.z[i] * 0.5 > 0.1)) && WM.ALIEN_TINT[b]) c = WM.ALIEN_TINT[b];
  return c;
};
