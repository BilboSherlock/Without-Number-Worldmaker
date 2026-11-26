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
  { n: 'Urban sprawl', c: [120, 120, 130] },                  // 25
  { n: 'Thorn scrub / semi-arid steppe', c: [176, 158, 96] }, // 26
  { n: 'Dry woodland (savanna woodland)', c: [128, 140, 62] }, // 27
  { n: 'Montane / cloud forest', c: [44, 112, 84] },           // 28
  { n: 'Forest-tundra', c: [104, 124, 100] },                   // 29
  { n: 'Forest-steppe / woodland', c: [112, 138, 66] }          // 30
];
// named groups of the biome ids above, as lookup tables: WM.BIOME_GROUP.wooded[b] is 1 when biome b is in the group
WM.BIOME_GROUP = (function () {
  var groups = {
    wooded: [6, 7, 8, 14, 15, 17, 18, 27, 28, 29, 30],    // anything with tree or marsh cover: what a barren world lacks
    grazing: [5, 9, 10, 11, 13, 26, 27, 29, 30],          // open or lightly wooded country that supports herds
    forestry: [6, 7, 8, 14, 15, 18, 28]                   // closed forest worth felling
  }, out = {};
  Object.keys(groups).forEach(function (k) { var t = new Uint8Array(WM.BIOMES.length); groups[k].forEach(function (b) { t[b] = 1; }); out[k] = t; });
  return out;
})();
// alternative pigments for immiscible / alien biospheres
WM.ALIEN_TINT = { 6: [70, 50, 100], 7: [40, 70, 110], 8: [110, 60, 120], 9: [170, 120, 150], 10: [150, 90, 110], 13: [190, 120, 90], 14: [120, 60, 120], 15: [60, 30, 100], 5: [140, 120, 150], 17: [80, 70, 120], 18: [70, 40, 110], 26: [160, 110, 130], 27: [140, 80, 110], 28: [50, 50, 120], 29: [90, 80, 120], 30: [130, 80, 130] };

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

/* Biome assignment from physical climate rather than a Koppen lookup. The inputs are the monthly temperature and rainfall,
   a potential-evapotranspiration estimate calibrated on Earth (Amazon about 1500 mm a year, Europe about 500), and the
   terrain: slope, drainage, soil and elevation. Per cell:
     moisture index  AI = rainfall / PET         (1.5 and over: forest weather; 0.2 and under: desert)
     dry months      months of the growing season in which rain covers under 45% of PET (or under 25 mm)
     biotemperature  mean of the monthly temperatures clamped to 0-30 C
     warmest / coldest month, frost, elevation (the lapse rate is already in the temperatures, so treelines emerge)
   Rules follow the standard ecology of each belt: rain forest needs a wet year with at most a month's drought; seasonal
   forest tolerates three; savanna needs a real dry season (four to seven months) and a rainfall that fire and grazing
   can keep open; thorn scrub holds the semi-arid margin; deserts take the rest. Temperate land is forest where AI is
   high, forest-steppe and prairie where it is middling, steppe and cold desert where it is low; Mediterranean shrub
   takes the winter-wet, summer-dry west coasts; taiga, forest-tundra and tundra follow the warmest-month isotherms.
   Edaphic overrides (wetland, mangrove, bare rock, salt) come last, then the SWN biosphere type. */
WM.Biomes.pet = function (T) { var t = T > 0 ? T : 0; return 3.7 * t + 0.04 * t * t; }; // mm per month

WM.Biomes.classify = function (c) {
  // c: { T:[12], Pm:[12], lat, he, slope, fert, south, coastal, riverNear, flood, delta, runoff, tidal }
  var T = c.T, Pm = c.Pm, m, Tann = 0, Pann = 0, Tmax = -99, Tmin = 99, Tb = 0, pet = 0, warm = 0, dry = 0;
  for (m = 0; m < 12; m++) {
    var t = T[m], pe = WM.Biomes.pet(t);
    Tann += t / 12; Pann += Pm[m]; Tmax = Math.max(Tmax, t); Tmin = Math.min(Tmin, t); Tb += WM.clamp(t, 0, 30) / 12; pet += pe;
    if (t >= 10) warm++;
    if (t > 5 && (Pm[m] < 0.45 * pe || Pm[m] < 25)) dry++; // a dry month of the growing season
  }
  var AI = Pann / Math.max(60, pet), he = c.he, lat = Math.abs(c.lat);
  // summer-dry winter-wet (Mediterranean) pattern
  var sm = c.south ? [9, 10, 11, 0, 1, 2] : [3, 4, 5, 6, 7, 8], wm = c.south ? [3, 4, 5, 6, 7, 8] : [9, 10, 11, 0, 1, 2], Ps = 0, Pw = 0;
  sm.forEach(function (k) { Ps += Pm[k]; }); wm.forEach(function (k) { Pw += Pm[k]; });
  var medi = Ps < 0.35 * Pw && Ps < 180 && Tmin > -2 && Tmin < 14 && AI > 0.22 && AI < 1.1;
  var b;
  // ---- polar, alpine and boreal belts: set by the warm season ----
  if (Tmax < 0) return { b: 4, AI: AI, Tann: Tann };
  if (Tmax < 10) {
    if (AI < 0.18) return { b: he > 1500 ? 21 : 11, AI: AI, Tann: Tann };
    return { b: (he > 1500 && lat < 60) ? 16 : 5, AI: AI, Tann: Tann };
  }
  if (Tb < 7 && warm <= 4) { // cold-winter lands
    if (Tmax < 13 && Tmin < -8) b = 29; // forest-tundra: trees thin out toward the 10 C isotherm
    else if (AI < 0.18) b = 11;
    else if (AI < 0.5) b = 9; // cold steppe
    else b = 6; // taiga
    if (he > 1500 && b === 6 && Tmax < 14) b = 16;
    return { b: b, AI: AI, Tann: Tann };
  }
  var tropical = Tmin >= 16 && Tann >= 20;
  if (tropical) {
    if (AI >= 1.35 && dry <= 1) b = 15; // rain forest
    else if (AI >= 0.95 && dry <= 3) b = 14; // seasonal forest
    else if (AI >= 0.55 && dry >= 3 && dry <= 7) b = (AI > 0.78 && dry <= 5) ? 27 : 13; // dry woodland, then open savanna
    else if (AI >= 0.2) b = 26; // thorn scrub / semi-arid steppe
    else b = 12;
    if (he > 1100 && AI > 1.0 && (b === 15 || b === 14)) b = 28; // cloud forest
    return { b: b, AI: AI, Tann: Tann, trop: true };
  }
  var warmTemp = Tmin >= 2 && Tann >= 15; // frost-free to light frost: subtropical and warm temperate
  if (medi) return { b: 10, AI: AI, Tann: Tann };
  var hot = Tmax >= 25 || Tann >= 17; // hot deserts have a scorching summer even where the year is mild
  if (AI < 0.2) return { b: hot ? 12 : 11, AI: AI, Tann: Tann };
  if (AI < 0.4) return { b: hot ? 26 : 9, AI: AI, Tann: Tann };
  if (warmTemp) {
    if (AI >= 1.05 && dry <= 3) b = 8; // humid subtropical forest
    else if (AI >= 0.6) b = dry >= 4 ? 27 : 30; // dry woodland / forest-steppe
    else b = hot ? 26 : 9;
    if (he > 1100 && AI > 1.2 && b === 8) b = 28;
    return { b: b, AI: AI, Tann: Tann };
  }
  // cool temperate
  if (AI >= 1.1) b = (Pann > 1800 && Tmin > -3 && Tmax < 24 && dry === 0) ? 7 : (Tb < 9.5 ? 6 : 8);
  else if (AI >= 0.62) b = 30; // forest-steppe and woodland
  else if (AI >= 0.4) b = 9; // prairie
  else b = 9;
  return { b: b, AI: AI, Tann: Tann };
};

WM.Biomes.run = function (W, P) {
  var g = W.grid, N = g.N, i, m;
  var kop = new Array(N), biome = new Uint8Array(N), npp = new Float32Array(N), AIa = new Float32Array(N);
  var Tm = new Array(12), Pm = new Array(12), bios = P.biosphere || 'miscible', lifeless = bios === 'none', cellKm = Math.sqrt(g.totalArea / N);
  var datum = W.datum || 0;
  var c = { T: Tm, Pm: Pm };
  for (i = 0; i < N; i++) {
    for (m = 0; m < 12; m++) { Tm[m] = W.tempM[m][i]; Pm[m] = W.precipM[m][i]; }
    var h = W.elev[i], T = W.tempAnn[i], Pp = W.precipAnn[i];
    // Miami model NPP (g dry matter / m2 / yr)
    var nT = 3000 / (1 + Math.exp(1.315 - 0.119 * T)), nP = 3000 * (1 - Math.exp(-0.000664 * Pp)), n = Math.min(nT, nP);
    if (bios === 'remnant') n *= 0.35; else if (bios === 'microbial') n *= 0.08; else if (lifeless) n = 0; else if (bios === 'engineered') n *= 1.15;
    if (!P.breathable && bios !== 'immiscible' && bios !== 'hybrid' && bios !== 'engineered') n *= 0.7;
    if (h <= 0 && P.hasOceans) {
      kop[i] = 'Ocean';
      var b0 = h > -200 ? 1 : 0;
      if (W.ice[i] === 1) b0 = 2; else if (h > -60 && T > 21 && !lifeless && bios !== 'microbial') b0 = 3;
      biome[i] = b0; npp[i] = n * 0.4; continue;
    }
    var k = P.pressure < 0.05 ? 'None' : WM.Biomes.koppen(Tm, Pm, g.lat[i] < 0);
    kop[i] = k;
    if (WM.isLake(W.lake[i])) { biome[i] = 19; npp[i] = n * 0.5; continue; }
    if (W.lake[i] === 3) { biome[i] = 20; npp[i] = 0; continue; }
    if (T > 120) { biome[i] = 24; continue; }
    var slope = WM.Geology.slopeAt(W, i), he = h - datum, bb;
    if (W.ice[i] === 2 || k === 'EF') bb = 4;
    else if (P.pressure < 0.05) bb = 21;
    else {
      c.lat = g.lat[i] / WM.DEG; c.he = he; c.slope = slope; c.south = g.lat[i] < 0;
      var cl = WM.Biomes.classify(c); bb = cl.b; AIa[i] = cl.AI;
      var coast = W.distSea[i] < cellKm * 1.2;
      // ---- edaphic overrides ----
      var flood = W.flood ? W.flood[i] : 0, dlt = W.deltaMask ? W.deltaMask[i] : 0;
      if (bb !== 4 && bb !== 16 && bb !== 21 && slope < 0.9 && T > -4) {
        var peat = bb === 6 && cl.AI > 1.4 && slope < 0.5; // boreal muskeg
        if (dlt >= 2 || flood > 0.4 || peat || (W.runoff[i] > 600 && h < 200 && cl.AI > 1.3 && W.river[i] > 0 && slope < 0.6)) bb = 17;
      }
      if (cl.trop && coast && slope < 1.2 && h < 15 && Tm.reduce(function (a, v) { return Math.min(a, v); }, 99) > 18 && (dlt >= 1 || W.river[i] > 0 || flood > 0.2) && cl.AI > 0.55) bb = 18; // mangrove: warm, sheltered, river-fed
      if (bb !== 17 && bb !== 18 && bb !== 4 && (slope > 30 || (W.volc && W.volc[i] > 0.92 && he > 800 && cl.AI < 0.9))) bb = 21; // bare rock on cliffs and fresh lava
    }
    // ---- biosphere overrides ----
    if (lifeless || P.pressure < 0.05) bb = (T < -10 || bb === 4) ? (bb === 4 ? 4 : 23) : (T > 80 ? 24 : 21);
    else if (bios === 'microbial') bb = bb === 4 ? 4 : (Pp > 300 && T > 0 ? 22 : (T < -5 ? 23 : 21));
    else if (bios === 'remnant' && (bb === 15 || bb === 14 || bb === 8 || bb === 7 || bb === 28 || bb === 27)) bb = 13;
    if (P.barren && bios !== 'engineered' && WM.BIOME_GROUP.wooded[bb]) bb = T > 18 ? 26 : (Pp < 400 ? 11 : 9);
    if (P.barren) n *= 0.35;
    biome[i] = bb; npp[i] = (bb === 4 || bb === 21 || bb === 23 || bb === 24) ? 0 : n;
  }
  W.koppen = kop; W.biome = biome; W.npp = npp; W.aridity = AIa;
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
