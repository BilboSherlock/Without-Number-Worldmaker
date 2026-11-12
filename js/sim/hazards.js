/* Natural hazards: earthquakes, eruptions, tsunamis, floods, cyclones, droughts, wildfires and landslides.
   Each is a 0..1 exposure field built from the physical simulations (plate boundaries and their motion, volcanism,
   coastline and trench geometry, river discharge, storm tracks, monthly rain and temperature, fuel load and slope).
   The fields feed settlement (habitability), history (dated disasters), the economy (expected losses), polity
   stability, overland travel (seasonal closures) and the map, inspector and world sheet. */
'use strict';
WM.Hazards = {};
// [key, name, annual chance of a notable event at full exposure, typical severity]
WM.Hazards.KINDS = [
  ['quake', 'Earthquake', 0.035, 0.5],
  ['volcano', 'Volcanic eruption', 0.012, 0.6],
  ['tsunami', 'Tsunami', 0.006, 0.7],
  ['flood', 'River flood', 0.12, 0.25],
  ['cyclone', 'Tropical cyclone', 0.15, 0.3],
  ['drought', 'Drought and crop failure', 0.08, 0.3],
  ['wildfire', 'Wildfire', 0.1, 0.15],
  ['landslide', 'Landslides and avalanches', 0.06, 0.15]
];
// how strongly each boundary type shakes the ground (index = WM.BOUNDARY)
WM.Hazards.SEISMIC = [0, 1, 1, 0.9, 0.85, 0.3, 0.55, 0.95];

WM.Hazards.run = function (W, P) {
  var g = W.grid, N = g.N, i, k, m;
  var cellKm = Math.sqrt(g.totalArea / N), H = {};
  WM.Hazards.KINDS.forEach(function (kd) { H[kd[0]] = new Float32Array(N); });
  var seisMul = P.seismic ? 1.5 : 1, ocean = P.hasOceans !== false;
  for (i = 0; i < N; i++) {
    var land = W.elev[i] > 0 || !ocean, src = W.bSrc[i], bt = src >= 0 ? W.bType[src] : 0, bd = W.bDist[i];
    // earthquakes: strongest on converging and transform boundaries, reaching further inland behind subduction zones
    var reach = bt === 2 || bt === 3 || bt === 4 ? 260 : bt === 1 ? 240 : 130;
    var q = bt ? WM.Hazards.SEISMIC[bt] * Math.exp(-bd / reach) * WM.clamp(0.45 + 0.4 * (W.bMag[src] || 0.6), 0.4, 1.2) : 0;
    H.quake[i] = WM.clamp(Math.max(q * seisMul, 0.03), 0, 1);
    // eruptions: live volcanism from arcs, rifts and hotspots
    H.volcano[i] = WM.clamp((W.volc ? W.volc[i] : 0) / 1.1 * (P.volcanic ? 1.4 : 1), 0, 1);
    if (!land) continue;
    var Pa = W.precipAnn[i], s = WM.Geology.slope(g, W.elev, i);
    H.flood[i] = W.flood ? W.flood[i] : 0;
    H.cyclone[i] = W.cyclone ? WM.clamp(W.cyclone[i] * (W.distSea[i] < cellKm * 2 ? 1 : Math.exp(-(W.distSea[i] - cellKm * 2) / 400)), 0, 1) : 0;
    // drought: worst in semi-arid farming country with a strongly seasonal or erratic rainfall
    var mx = 0, mn = 1e9, dry = 0, wet = 0;
    for (m = 0; m < 12; m++) { var pm = W.precipM[m][i]; mx = Math.max(mx, pm); mn = Math.min(mn, pm); if (pm < 25 && W.tempM[m][i] > 8) dry++; if (pm > 60) wet++; }
    var seas = mx > 0 ? (mx - mn) / (mx + mn + 1) : 0, band = Pa > 60 ? Math.max(0, 1 - Math.abs(Math.log(Pa / 450)) / 1.3) : 0;
    H.drought[i] = WM.clamp(band * (0.45 + 0.55 * seas), 0, 1);
    // wildfire: fuel from plant growth plus a warm dry season to cure it
    var fuel = WM.smooth(150, 900, W.npp[i]);
    H.wildfire[i] = W.ice[i] ? 0 : WM.clamp(fuel * WM.smooth(1, 5, dry) * WM.smooth(1, 4, wet) * 0.9 + (W.biome[i] === 6 ? 0.12 * fuel : 0), 0, 1); // grows in the wet season, burns in the dry
    // landslides and avalanches: steep ground, heavy rain or snow, shaken by earthquakes
    var snowy = 0; for (m = 0; m < 12; m++) if (W.tempM[m][i] < -2 && W.precipM[m][i] > 20) snowy++;
    H.landslide[i] = WM.clamp(WM.smooth(6, 30, s) * (0.35 + 0.65 * WM.smooth(400, 2200, Pa) + 0.08 * snowy) * (0.8 + 0.6 * H.quake[i]), 0, 1);
  }
  // tsunamis: waves raised by subduction quakes and island-arc eruptions spread across open water, then run up
  // onto low coasts
  if (ocean) {
    var wave = new Float32Array(N), done = new Uint8Array(N), hp = new WM.Heap(4096), dist = new Float32Array(N).fill(Infinity);
    for (i = 0; i < N; i++) if (W.elev[i] <= 0) { var s0 = W.bSrc[i], b0 = s0 >= 0 ? W.bType[s0] : 0; if ((b0 === 2 || b0 === 4 || b0 === 3) && W.bDist[i] < 250) { wave[i] = H.quake[i]; dist[i] = 0; hp.push(-wave[i], i); } }
    while (hp.n) {
      var c = hp.pop(); if (done[c]) continue; done[c] = 1;
      for (k = 0; k < 8; k++) {
        var j = g.nbr[c * 8 + k]; if (j < 0 || done[j]) continue;
        var nv = wave[c] * Math.exp(-g.nd[c * 8 + k] / 2500);
        if (W.elev[j] > 0) { if (nv > wave[j]) wave[j] = nv; continue; } // reaches the shore; no further inland
        if (nv > wave[j] + 1e-4) { wave[j] = nv; hp.push(-nv, j); }
      }
    }
    for (i = 0; i < N; i++) if (W.elev[i] > 0 && wave[i] > 0) H.tsunami[i] = WM.clamp(wave[i] * 1.3 * (1 - WM.smooth(10, 120, W.elev[i])), 0, 1);
  }
  // composite exposure: chance-weighted, so that frequent small hazards and rare great ones both count
  var tot = new Float32Array(N);
  for (i = 0; i < N; i++) {
    var keep = 1;
    WM.Hazards.KINDS.forEach(function (kd) { var v = H[kd[0]][i]; keep *= 1 - Math.min(0.95, v * v * kd[2] * kd[3] * 25); });
    tot[i] = 1 - keep;
  }
  W.hazards = H; W.hazard = tot;
};

// the dominant hazards at a cell, strongest first: [{key, name, v, every}] where every is a rough return period in years
WM.Hazards.at = function (W, i, min) {
  if (!W.hazards) return [];
  return WM.Hazards.KINDS.map(function (kd) {
    var v = W.hazards[kd[0]][i], p = v * v * kd[2];
    return { key: kd[0], name: kd[1], v: v, every: p > 0 ? Math.max(1, Math.round(1 / p)) : Infinity };
  }).filter(function (o) { return o.v >= (min || 0.25); }).sort(function (a, b) { return b.v - a.v; });
};

/* After history: notable disasters in the colony's recorded past, losses to the economy and stability, and each
   city's main risks. Lower tech and denser, poorer cities suffer more. */
WM.Hazards.history = function (W, P, rng) {
  if (!W.hazards || !W.cities) return;
  var present = P.year || 3200, start = Math.max((W.founded || present - 400) + 10, present - 700), TL = WM.clamp(Math.floor(P.tech), 0, 5);
  var vuln = [1.6, 1.3, 1, 0.6, 0.35, 0.25][TL], events = [];
  var VERB = {
    quake: ['A great earthquake levels much of ', 'The ground splits beneath ', 'A night-time quake brings down the towers of '],
    volcano: ['The mountain above %C erupts; ash and pyroclastic flows bury its outskirts', 'Lava and ashfall drive the people of %C from their homes', 'A caldera eruption darkens the skies over %C for a year'],
    tsunami: ['A tsunami raised by a distant trench quake sweeps over the waterfront of ', 'The sea draws back, then a wall of water strikes '],
    flood: ['The river bursts its banks and floods ', 'A hundred-year flood drowns the low quarters of '],
    cyclone: ['A great cyclone makes landfall at ', 'Storm surge and hurricane winds wreck '],
    drought: ['Years of failed rains bring famine to the country around ', 'A long drought empties the granaries of '],
    wildfire: ['Firestorms sweep the hills around ', 'A wildfire season of unheard-of fury burns to the edge of '],
    landslide: ['Mudslides after torrential rain bury villages near ', 'An avalanche cuts the passes and buries part of ']
  };
  W.cities.slice(0, 30).forEach(function (c) {
    var hz = WM.Hazards.at(W, c.cell, 0.15);
    c.hazards = hz.slice(0, 3).map(function (o) { return o.name; });
    hz.forEach(function (o) {
      var kd = WM.Hazards.KINDS.filter(function (x) { return x[0] === o.key; })[0], p = o.v * o.v * kd[2];
      // sample the great events only (the top tenth of severities) over the recorded centuries
      for (var y = start; y < present; y += 10) {
        if (!rng.chance(Math.min(0.9, p * 10 * 0.12))) continue;
        var sev = kd[3] * (0.7 + rng() * 0.9) * (0.6 + 0.6 * o.v), deaths = Math.round(c.pop * WM.clamp(sev * vuln * 0.03 * (0.4 + rng()), 0, 0.4));
        var yr = y + rng.int(0, 9); if (yr >= present) continue;
        events.push({ year: yr, cell: c.cell, kind: o.key, name: kd[1], city: c.name, deaths: deaths, sev: sev });
      }
    });
  });
  events.sort(function (a, b) { return b.deaths - a.deaths; });
  W.disasters = events.slice(0, 14).sort(function (a, b) { return a.year - b.year; });
  W.disasters.forEach(function (e) {
    var v = rng.pick(VERB[e.kind]), t = v.indexOf('%C') >= 0 ? v.replace('%C', e.city) + '.' : v + e.city + '.';
    W.history.push({ year: e.year, cell: e.cell, text: t + (e.deaths > 50 ? ' About ' + WM.fmtNum(e.deaths) + ' die.' : ''), disaster: true });
  });
  W.history.sort(function (a, b) { return a.year - b.year; });
  // expected yearly losses, weighted by where people live
  var loss = 0, popT = 0, g = W.grid;
  for (var i = 0; i < g.N; i++) if (W.pop[i] > 1) {
    var l = 0; WM.Hazards.KINDS.forEach(function (kd) { var v = W.hazards[kd[0]][i]; l += v * v * kd[2] * kd[3]; });
    loss += W.pop[i] * l * vuln; popT += W.pop[i];
  }
  var lossFrac = popT ? WM.clamp(loss / popT * 0.25, 0, 0.12) : 0;
  if (W.economy) { W.economy.hazardLoss = lossFrac; W.economy.gdp *= 1 - lossFrac; W.economy.gdpPerCap *= 1 - lossFrac; }
  (W.polities || []).forEach(function (p) {
    if (!p.alive || p.stability === undefined) return;
    var recent = W.disasters.filter(function (e) { return e.year > present - 40 && W.owner[e.cell] === p.id; }).length;
    p.gdp = (p.gdp || 0) * (1 - lossFrac); p.stability = WM.clamp(p.stability - 0.06 * recent - lossFrac, 0.05, 0.98);
  });
};
