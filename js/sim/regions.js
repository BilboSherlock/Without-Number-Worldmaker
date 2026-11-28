/* Named geographic regions, following the "Significant Terrain Features" idea of Worlds Without Number (jagged and weathered
   mountains, rocky and rolling hills, sand and scrub desert, dense forest, rain forest, jungle, grasslands, swamp, tundra).
   Unlike the book's one-roll table these are read off the simulated terrain, so a "jagged range" really is young, high
   orogen and a "scrub desert" really lies in dry country. Each is a connected block of cells of one kind, named in the local
   language and drawn as a faint label when zoomed in. */
'use strict';
WM.Regions = {};

WM.Regions.KINDS = [
  // id, label, suffixes, class test(W, P, i, he, slope)
  ['jagged', 'Jagged mountains', ['Peaks', 'Teeth', 'Spires', 'Crown'], function (W, P, i, he) { return he > 2200 && W.orog[i] > 0.45; }],
  ['weathered', 'Weathered mountains', ['Uplands', 'Hills', 'Highlands', 'Downs'], function (W, P, i, he) { return he > 800 && he <= 2200 && W.orog[i] > 0.2; }],
  ['rocky', 'Rocky hills', ['Crags', 'Fells', 'Tors', 'Barrens'], function (W, P, i, he, s) { return he > 250 && he <= 1500 && s > 6 && W.fertility[i] < 0.5; }],
  ['rolling', 'Rolling hills', ['Wolds', 'Downs', 'Vale', 'Leas'], function (W, P, i, he, s) { return he > 100 && he <= 900 && s > 3 && s <= 6 && W.fertility[i] >= 0.5; }],
  ['sand', 'Sand desert', ['Sands', 'Dunes', 'Erg', 'Waste'], function (W, P, i) { return W.biome[i] === 12; }],
  ['scrub', 'Scrub desert', ['Scrub', 'Steppe-Waste', 'Badlands', 'Barrens'], function (W, P, i) { return W.biome[i] === 11 || W.biome[i] === 21 || W.biome[i] === 26; }],
  ['jungle', 'Jungle', ['Jungle', 'Green Hell', 'Canopy'], function (W, P, i) { return W.biome[i] === 15 || W.biome[i] === 14 || W.biome[i] === 27; }],
  ['rainforest', 'Rain forest', ['Rainwood', 'Wet Forest', 'Cloudwood'], function (W, P, i) { return W.biome[i] === 7 || W.biome[i] === 28; }],
  ['forest', 'Dense forest', ['Forest', 'Wood', 'Weald', 'Deepwood'], function (W, P, i) { return W.biome[i] === 6 || W.biome[i] === 8 || W.biome[i] === 29; }],
  ['grass', 'Grasslands', ['Steppe', 'Plains', 'Savanna', 'Prairie'], function (W, P, i) { return W.biome[i] === 9 || W.biome[i] === 13 || W.biome[i] === 30; }],
  ['swamp', 'Swamp', ['Fens', 'Marshes', 'Mire', 'Bog'], function (W, P, i) { return W.biome[i] === 17 || W.biome[i] === 18; }],
  ['tundra', 'Tundra', ['Tundra', 'Barrens', 'Waste'], function (W, P, i) { return W.biome[i] === 5; }]
];

WM.Regions.run = function (W, P, rng, lang) {
  var g = W.grid, N = g.N, i, k, out = [], datum = W.datum || 0, tot = g.totalArea;
  if (!W.orog || !W.fertility || !W.biome) return out;
  var cls = new Int8Array(N).fill(-1);
  for (i = 0; i < N; i++) {
    if (!(W.elev[i] > 0 || !P.hasOceans) || WM.isLake(W.lake[i]) || W.ice[i] === 2) continue;
    var he = W.elev[i] - datum, s = WM.Geology.slopeAt(W, i);
    for (k = 0; k < WM.Regions.KINDS.length; k++) if (WM.Regions.KINDS[k][3](W, P, i, he, s)) { cls[i] = k; break; }
  }
  var lab = new Int32Array(N).fill(-1), comps = [];
  for (i = 0; i < N; i++) {
    if (cls[i] < 0 || lab[i] >= 0) continue;
    var id = comps.length, st = [i], area = 0, sx = 0, sy = 0, sz = 0, cells = [];
    lab[i] = id;
    while (st.length) {
      var c = st.pop(); area += g.area[c]; sx += g.x[c]; sy += g.y[c]; sz += g.z[c]; cells.push(c);
      for (k = 0; k < 8; k++) { var j = g.nbr[c * 8 + k]; if (j >= 0 && lab[j] < 0 && cls[j] === cls[i]) { lab[j] = id; st.push(j); } }
    }
    var l = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1, ctr = g.cellOfVec([sx / l, sy / l, sz / l]);
    if (lab[ctr] !== id) { // the centroid of a crescent can fall outside it: use the member nearest the centroid
      var bd = 1e9; cells.forEach(function (c2) { var d = (g.x[c2] - sx / l) * (g.x[c2] - sx / l) + (g.y[c2] - sy / l) * (g.y[c2] - sy / l) + (g.z[c2] - sz / l) * (g.z[c2] - sz / l); if (d < bd) { bd = d; ctr = c2; } });
    }
    comps.push({ kind: cls[i], area: area, cell: ctr, cells: cells.length });
  }
  var per = { jagged: 3, weathered: 2, rocky: 2, rolling: 2, sand: 2, scrub: 2, jungle: 2, rainforest: 2, forest: 3, grass: 3, swamp: 2, tundra: 2 };
  var oldRng = lang ? lang.rng : null; if (lang) lang.rng = rng;
  WM.Regions.KINDS.forEach(function (K, ki) {
    comps.filter(function (c) { return c.kind === ki && c.area / tot > 0.0012 && c.cells >= 6; }).sort(function (a, b) { return b.area - a.area; }).slice(0, per[K[0]] || 2).forEach(function (c) {
      var nm = (lang ? lang.name() : WM.Perilous.placeName(rng)) + ' ' + rng.pick(K[2]);
      out.push({ type: 'Region', kind: K[1], name: nm, cell: c.cell, area: c.area });
    });
  });
  if (lang) lang.rng = oldRng;
  return out;
};
