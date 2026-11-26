/* Planetary transport networks: land, river, sea, air and orbital routes.
   Rules used (paraphrased):
   - Worlds Without Number overland travel: about ten travel hours a day; walking or wagon pace by terrain
     (plains fastest, then light forest or desert, dense forest or hills, swamp, mountains slowest); a road doubles pace;
     foul weather halves it; deep snow cuts it to a tenth.
   - Worlds Without Number sea travel: about six miles an hour under sail, around the clock when away from coasts;
     oared craft can only work part of the day.
   - Worlds Without Number wandering-encounter odds per day of travel: 1 in 6 in dangerous wilds or areas of unrest,
     1 in 8 on ordinary roads and in ordinary wilds, 1 in 10 on well-policed roads, and 1d10 or 1d12 at sea.
   - Worlds Without Number nation building: trade goes by water wherever possible and overland only where it must;
     big cities need water access because bulk food is too costly to haul far over land. The gaps between routes are
     where ruins and badlands belong.
   - Stars Without Number vehicles: ground vehicles need reasonably flat, dry ground; grav vehicles ignore rough terrain
     and calm water; gravflyers are the long-distance transport of TL4 worlds and some can reach orbit; fixed-wing
     atmoflyers need airfields; vehicles refuel or swap power cells about every six hours; TL4 worlds run transit grids.
   Simulated here:
   - Freight demand between cities by a gravity model plus each city's share of offworld trade through its starport.
   - Least generalised-cost routing (money per ton plus time) over a two-layer graph (land, water). Boats can only
     load and unload at shores, cheaply at ports and expensively anywhere else.
   - Two passes: the first pass's traffic decides where roads, highways and railways are built, and the second pass
     routes over them, so trunk lines consolidate the way real networks do.
   - Ports ranked by throughput, air and shuttle links, travel times by mode, encounter odds, accessibility to the
     starport and the resulting market reach. Speeds and freight costs not given by the books are this tool's estimates. */
'use strict';
WM.Transport = {};

// freight technology by TL: land off-road / road / trunk, water, transfer, value of time (credits per ton-hour)
WM.Transport.TECH = [
  { n: 'TL0', land: 'porters and pack animals', road: 'footpaths', trunk: null, water: 'canoes and rafts', air: null, landCost: 1.6, roadCost: 0.9, trunkCost: 0.9, waterCost: 0.2, waterKmh: 6.4, waterHpd: 10, oceanGoing: false, xferH: 24, xferCost: 40, vot: 0.05, maxRc: 1 },
  { n: 'TL1', land: 'wagons and caravans', road: 'roads', trunk: null, water: 'sailing ships and river barges', air: null, landCost: 0.9, roadCost: 0.5, trunkCost: 0.5, waterCost: 0.04, waterKmh: 9.7, waterHpd: 24, oceanGoing: true, xferH: 24, xferCost: 25, vot: 0.1, maxRc: 2 },
  { n: 'TL2', land: 'wagons', road: 'macadam roads', trunk: 'railways', water: 'steamships', air: null, landCost: 0.9, roadCost: 0.45, trunkCost: 0.07, trunkKmh: 35, trunkHpd: 20, waterCost: 0.025, waterKmh: 18, waterHpd: 24, oceanGoing: true, xferH: 12, xferCost: 10, vot: 0.3, maxRc: 3 },
  { n: 'TL3', land: 'all-terrain trucks', road: 'paved highways', trunk: 'railways and motorways', water: 'motor freighters', air: 'atmoflyers and helicopters', landCost: 0.5, roadCost: 0.12, roadKmh: 60, roadHpd: 16, trunkCost: 0.04, trunkKmh: 60, trunkHpd: 20, waterCost: 0.01, waterKmh: 30, waterHpd: 24, oceanGoing: true, xferH: 8, xferCost: 5, vot: 1, maxRc: 3, offroadKmh: 15 },
  { n: 'TL4', land: 'grav freighters', road: 'grav highways', trunk: 'maglev trunks', water: 'grav-assisted freighters', air: 'gravflyers and orbital shuttles', landCost: 0.15, roadCost: 0.08, roadKmh: 150, roadHpd: 20, trunkCost: 0.03, trunkKmh: 300, trunkHpd: 22, waterCost: 0.008, waterKmh: 40, waterHpd: 24, oceanGoing: true, xferH: 4, xferCost: 3, vot: 3, maxRc: 3, gravKmh: 80, grav: true },
  { n: 'TL5', land: 'pretech grav haulers', road: 'grav highways', trunk: 'pretech transit tubes', water: 'grav-assisted freighters', air: 'gravflyers and orbital shuttles', landCost: 0.1, roadCost: 0.06, roadKmh: 200, roadHpd: 22, trunkCost: 0.02, trunkKmh: 450, trunkHpd: 23, waterCost: 0.006, waterKmh: 50, waterHpd: 24, oceanGoing: true, xferH: 3, xferCost: 2, vot: 4, maxRc: 3, gravKmh: 110, grav: true }
];
WM.Transport.RC_NAMES = [
  ['', 'Footpath', 'Trail', 'Trail'],
  ['', 'Cart track', 'Road', 'Road'],
  ['', 'Cart track', 'Macadam road', 'Railway'],
  ['', 'Dirt road', 'Paved highway', 'Railway & motorway'],
  ['', 'Grav lane', 'Grav highway', 'Maglev trunk'],
  ['', 'Grav lane', 'Grav highway', 'Transit tube']
];
// traveller profiles for the route planner (passenger speeds are this tool's estimates; terrain rules as above)
WM.Transport.PROFILES = {
  foot: { n: 'On foot / caravan', minTL: 0 },
  mount: { n: 'Riding animals', minTL: 0 },
  ground: { n: 'Groundcar / ATV', minTL: 3 },
  grav: { n: 'Gravcar', minTL: 4 },
  freight: { n: 'Bulk freight', minTL: 0 }
};

/* ---------- per-cell terrain ---------- */
WM.Transport.terrain = function (W, P) {
  var g = W.grid, N = g.N, slope = new Float32Array(N), mph = new Float32Array(N), wFoot = new Float32Array(N), wVeh = new Float32Array(N), cls = new Uint8Array(N), snowM = new Uint8Array(N), wetM = new Uint8Array(N);
  var la = new Uint8Array(N); // land mask, looked up rather than recomputed in the hot loops
  for (var i = 0; i < N; i++) la[i] = (W.elev[i] > 0 || !P.hasOceans) && !(WM.isLake(W.lake[i])) ? 1 : 0;
  var land = function (i) { return la[i] === 1; };
  // Permanent pack ice is a barrier to ships that cannot break it (below TL3), but it is ground to a sledge: for
  // those worlds it is crossed overland, slowly, and frozen seas join lands instead of sealing them off for ever.
  var iceIsGround = Math.floor(P.tech) < WM.Transport.ICEBREAKER_TL && P.hasOceans;
  for (i = 0; i < N; i++) {
    if (!la[i] && iceIsGround && W.ice[i] === 1 && W.elev[i] <= 0) { la[i] = 1; cls[i] = WM.Transport.SEA_ICE; mph[i] = WM.Transport.TERRAIN_MPH[cls[i]]; wFoot[i] = wVeh[i] = 0.6; continue; } // pressure ridges, leads and weather
    if (!la[i]) continue;
    var b = W.biome[i], s = WM.Geology.slopeAt(W, i), h = W.elev[i], c;
    slope[i] = s;
    // terrain classes: 1 plains/savanna, 2 light forest/desert, 3 dense forest/hills, 4 swamp/marsh, 5 mountains/wasteland
    if (W.ice[i] === 2 || b === 4 || b === 23 || b === 24 || s > 28 || h > 3800) c = 5;
    else if (b === 17 || b === 18 || (W.flood && W.flood[i] > 0.6)) c = 4;
    else if (b === 6 || b === 7 || b === 15 || b === 16 || b === 28 || s > 12) c = 3;
    else if (b === 8 || b === 14 || b === 10 || b === 11 || b === 12 || b === 20 || b === 21 || b === 22 || b === 5 || b === 26 || b === 27 || b === 29 || b === 30) c = 2;
    else c = 1;
    cls[i] = c; mph[i] = WM.Transport.TERRAIN_MPH[c];
    if (W.poiMove && W.poiMove[i] !== 1) mph[i] *= W.poiMove[i]; // labyrinthine tangles, perilous paths and the like
    // seasonal weather: wet months halve pace, deep-snow months cut it to a tenth (annual harmonic mean)
    var tF = 0, tV = 0, sn = 0, wt = 0;
    for (var m = 0; m < 12; m++) {
      var snow = W.tempM[m][i] < -3 && W.precipM[m][i] > 8, wet = !snow && W.precipM[m][i] > 160;
      if (snow) sn++; if (wet) wt++;
      tF += snow ? 10 : wet ? 2 : 1; tV += snow ? 2.5 : wet ? 1.3 : 1;
    }
    snowM[i] = sn; wetM[i] = wt; wFoot[i] = 12 / tF; wVeh[i] = 12 / tV;
    if (W.hazards) { var hz = W.hazards.landslide[i] * 0.3 + W.hazards.flood[i] * 0.15; wFoot[i] *= 1 - hz; wVeh[i] *= 1 - hz * 1.3; } // slides, washouts and floods close the way for part of the year
  }
  // months of the year the water is frozen: sea water at about -1.8 C, rivers a little sooner than the air around them
  var iceM = new Uint8Array(N), nav = W.navigable;
  for (i = 0; i < N; i++) {
    var river = la[i] && nav && nav[i] >= 1;
    if (la[i] && !river) continue;
    var lim = river ? WM.Transport.RIVER_FREEZE_C : WM.Transport.SEA_FREEZE_C, fm = 0;
    for (m = 0; m < 12; m++) if (W.tempM[m][i] < lim) fm++;
    iceM[i] = fm;
  }
  return { slope: slope, mph: mph, wFoot: wFoot, wVeh: wVeh, cls: cls, snowM: snowM, wetM: wetM, iceM: iceM, land: land, la: la, seaSp: new Float32Array(N * 8) };
};
WM.Transport.SEA_FREEZE_C = -1.8;
WM.Transport.RIVER_FREEZE_C = -2;
// Ships without engines (TL0-1) and early steamers (TL2) cannot work ice at all: a frozen month is a closed month, and a
// water needs at least this many open months a year to be worth sailing. From TL3, ice-strengthened hulls and
// icebreakers keep lanes open at a fraction of normal speed.
WM.Transport.MIN_OPEN_MONTHS = 3;
WM.Transport.ICEBREAK_SPEED = 0.35;
// what a closed season costs the trade that uses the water (idle hulls, warehousing until the thaw), and what breaking
// ice costs, as a share added to freight rates when the water is frozen all year
WM.Transport.ICE_IDLE_COST = 0.6;
WM.Transport.ICEBREAK_COST = 2;
// loss and insurance on stormy seas, as a share added to freight rates where cyclones are most frequent: wooden and
// early iron ships founder, later ships route around the weather
WM.Transport.STORM_COST = [0.6, 0.6, 0.35, 0.12, 0.05, 0.03];
WM.Transport.TERRAIN_NAMES = ['', 'Plains or savanna', 'Light forest or desert', 'Dense forest or rugged hills', 'Swamp or marsh', 'Mountains or wasteland', 'Sea ice'];
WM.Transport.TERRAIN_MPH = [0, 3, 2, 1.5, 1, 0.5, 2]; // walking pace by terrain class; sea ice is flat going for sledges
WM.Transport.SEA_ICE = 6;
WM.Transport.ICEBREAKER_TL = 3;

/* ---------- graph search ---------- */
// state s < N: on land at cell s; s >= N: afloat at cell s-N. Returns edge cost function bound to a profile.
WM.Transport.makeNet = function (W, P, T, rc) {
  var g = W.grid, N = g.N, TL = WM.clamp(Math.floor(P.tech), 0, 5), K = WM.Transport.TECH[TL];
  var sealed = !!P.domes && P.pressure < 0.3;
  var water = new Uint8Array(N), shore = new Uint8Array(N), port = new Uint8Array(N);
  for (var i = 0; i < N; i++) {
    var isW = !T.land(i);
    if (isW && W.ice[i] === 1 && TL < WM.Transport.ICEBREAKER_TL) isW = false; // permanent pack ice blocks ships that cannot break it
    if (isW && P.hasOceans === false && !(WM.isLake(W.lake[i]))) isW = false;
    if (isW && !K.oceanGoing && W.distSea && W.elev[i] <= 0) { var near = false; for (var k = 0; k < 8; k++) { var j = g.nbr[i * 8 + k]; if (j >= 0 && T.land(j)) near = true; } if (!near && W.elev[i] < -200) isW = false; }
    if (isW) water[i] = 1;
    else if (W.navigable && W.navigable[i] >= 1) water[i] = 2; // navigable river (a land cell carrying boats)
  }
  for (i = 0; i < N; i++) if (T.land(i)) { if (water[i] === 2) shore[i] = 1; else for (k = 0; k < 8; k++) { j = g.nbr[i * 8 + k]; if (j >= 0 && water[j] === 1) { shore[i] = 1; break; } } }
  W.cities.forEach(function (c) { if (shore[c.cell]) port[c.cell] = 1; });
  if (sealed) { water.fill(0); shore.fill(0); }
  return { g: g, N: N, TL: TL, K: K, water: water, shore: shore, port: port, rc: rc, T: T, sealed: sealed };
};
// how much harder each terrain class (see TERRAIN_NAMES) makes laying and running a railway, and driving a paved road
WM.Transport.RAIL_TERRAIN = [1, 1, 1, 1.15, 1.6, 2.5, 2.5];
WM.Transport.ROAD_TERRAIN = [1, 1, 1, 1.15, 1.35, 2.2, 2.2];
// cost of one move for a profile. Returns [hours, credits per ton] or null if impassable.
// The returned pair is a shared scratch slot (this runs millions of times while building cost tables): read it
// before the next call.
WM.Transport._mv = [0, 0];
WM.Transport.landMove = function (net, W, prof, i, j, km) {
  var T = net.T, K = net.K, TL = net.TL, r = Math.max(net.rc[i], net.rc[j]), c = T.cls[j], RES = WM.Transport._mv;
  if (!T.la[j]) {
    if (prof === 'grav' || (prof === 'freight' && K.grav)) { if (W.cyclone && W.cyclone[j] > 0.5) return null; RES[0] = km / (K.gravKmh || 80) * (24 / 20); RES[1] = km * 0.2; return RES; } // grav vehicles cross calm water
    return null;
  }
  var mphF = T.mph[j] * 1.609, wf = T.wFoot[j], wv = T.wVeh[j];
  if (net.sealed && TL < 3) { RES[0] = km / 8 * (24 / 12); RES[1] = km * 1.2; return RES; } // sealed crawlers between domes
  // --- the lie of the land ---
  // climb and descent between the two cells, plus the up-and-down of crossing broken ground inside the target cell
  var hi = Math.max(0, W.elev[i]), hj = Math.max(0, W.elev[j]), dh = hj - hi, und = (T.slope ? T.slope[j] : 0) * km * 0.35;
  var asc = Math.max(0, dh) + und, desc = Math.max(0, -dh) + und, grade = asc / (km * 1000);
  // Naismith-style hill allowance: every 600 m climbed costs about an hour of walking (5 km of level going); steep descents a third of that
  var hill = (asc * 5 / 600 + desc * 5 / 1800) / km;
  var thin = hj > 2500 ? 1 + (hj - 2500) / 2500 : 1; // thin air tires porters and beasts
  var rv = W.river, along = rv && rv[i] >= 2 && rv[j] >= 2, ford = 0;
  if (rv && rv[j] >= 1 && !(rv[i] >= 2) && W.discharge && W.discharge[j] > 150) ford = WM.clamp(Math.log10(W.discharge[j] / 150) * 1.15, 0, 3.4); // crossing a river: a ford on small ones, a ferry or bridge on big ones, by discharge
  var valley = along ? 0.9 : 1; // valley floors and towpaths are the easy way through
  // ford/ferry/bridge time and toll for crossing a big river (added to every land mode below)
  var fh = ford ? ford * ((r >= 2 && TL >= 1) ? 0.3 : TL <= 1 ? 3 : 1) : 0, fc = ford * (r >= 2 ? 0.2 : 1), h0, c0, m0;
  if (prof === 'foot' || prof === 'mount' || (prof !== 'grav' && TL <= 1) || (prof === 'freight' && TL === 2 && r < 3)) {
    var sp = mphF * wf * (r >= 1 ? 2 : 1) * (prof === 'mount' ? 1.3 : 1); // road doubles pace
    c0 = (r >= 2 ? K.roadCost : r >= 1 ? (K.landCost + K.roadCost) / 2 : K.landCost) * km;
    // laden wagons and caravans feel every grade far more than a walker; roads ease grades a little
    var wH = prof === 'foot' ? 1 : prof === 'mount' ? 1.4 : (r >= 1 ? 1.8 : 2.4);
    h0 = km / sp * (24 / 10); m0 = (1 + hill * wH) * valley * thin;
  } else if (prof === 'grav' || (prof === 'freight' && K.grav)) {
    // grav craft skim over broken ground but still climb over ranges and slow in high, gusty passes
    var gk = r >= 3 ? K.trunkKmh : r >= 2 ? K.roadKmh : (K.gravKmh || 80) * (c === 5 ? 0.6 : c === 3 ? 0.85 : 1);
    if (prof === 'grav') gk = r >= 2 ? 160 : 120 * (c === 5 ? 0.6 : c === 3 ? 0.8 : 1);
    var hpd = r >= 3 ? K.trunkHpd : r >= 2 ? K.roadHpd : 20, gm = 1 + Math.max(0, dh) / (km * 1000) * 8 + (hj > 3000 ? 0.15 : 0);
    if (r >= 3) gm *= 1 + Math.min(2, grade / 0.04); // maglev and transit tubes are laid on gentle gradients
    RES[0] = km / gk * (24 / (prof === 'grav' ? 12 : hpd)) * gm; RES[1] = (r >= 3 ? K.trunkCost : r >= 2 ? K.roadCost : K.landCost) * km * (1 + (gm - 1) * 0.5);
    return RES;
  } else if (r >= 3 && K.trunkKmh) {
    // TL2-3 ground transport. Railways cannot climb much more than 2%: they wind up valleys, tunnel or zig-zag
    var railC = WM.Transport.RAIL_TERRAIN[c];
    h0 = km / (K.trunkKmh * wv) * (24 / K.trunkHpd); c0 = K.trunkCost * km * railC; m0 = (1 + Math.min(5, Math.pow(grade / 0.015, 1.5))) * railC * valley;
  } else if (TL >= 3 && r >= 2) { // paved roads climb in hairpins; swamps need causeways
    h0 = km / ((prof === 'ground' ? 80 : K.roadKmh) * wv) * (24 / (prof === 'ground' ? 12 : K.roadHpd)); c0 = K.roadCost * km; m0 = (1 + hill * 0.7) * valley * WM.Transport.ROAD_TERRAIN[c];
  } else if (TL >= 3 && (c <= 2 || r >= 1) && T.wetM[j] < 6 && grade < 0.03) { // flat, dry ground or a dirt road
    h0 = km / ((r >= 1 ? 40 : K.offroadKmh || 15) * wv) * (24 / 12); c0 = K.landCost * km * (r >= 1 ? 0.6 : 1); m0 = (1 + hill * 1.2) * valley;
  } else if (prof === 'ground') return null; // ground vehicles cannot leave the road in rough country
  else { h0 = km / (mphF * wf * (r >= 1 ? 2 : 1)) * (24 / 10); c0 = 0.9 * km; m0 = (1 + hill * 2.2) * valley * thin; } // pack animals over rough ground
  RES[0] = h0 * m0 + fh; RES[1] = c0 * (1 + (m0 - 1) * 0.6) + fc;
  return RES;
};
WM.Transport.waterMove = function (net, W, i, j, km, prof, slot) {
  var K = net.K, wt = net.water, g = net.g;
  if (!wt[j] && !(net.shore[j] && wt[i])) return null; // boats move on water and may put in at a shore cell, but never sail shore to shore
  if (wt[j] === 2 && !(wt[i] === 2 || wt[i] === 1)) return null;
  var river = wt[j] === 2 || (wt[i] === 2 && wt[j] !== 1), sp = K.waterKmh, hpd = K.waterHpd, cost = K.waterCost, TR = WM.Transport;
  var iceM = net.T.iceM, frozen = Math.max(iceM[i], iceM[j]), breaks = net.TL >= 3;
  if (river) {
    if (!breaks && 12 - frozen < TR.MIN_OPEN_MONTHS) return null; // a river frozen most of the year carries sledges, not boats
    var up = W.elev[j] > W.elev[i] + 1;
    sp = K.waterKmh * (net.TL <= 1 ? 0.55 : 0.75) * (up ? (net.TL <= 1 ? 0.5 : 0.75) : 1.15);
    if (breaks) sp *= 1 - (1 - TR.ICEBREAK_SPEED) * frozen / 12;
    hpd = net.TL <= 1 ? 12 : Math.min(hpd, 20); cost = K.waterCost * (net.TL <= 1 ? 2 : 1.6) * (up ? 1.4 : 1);
    if (W.navigable[j] === 1 && net.TL >= 2) cost *= 1.5; // barge-only reaches
  } else {
    // sailing speed depends on winds, currents and ice only, not on roads, so it is kept across routing passes
    // (0 = not yet worked out, negative = closed by ice)
    var SS = net.T.seaSp;
    if (slot !== undefined && SS) { sp = SS[slot]; if (sp === 0) sp = SS[slot] = WM.Transport.seaSpeed(net, W, i, j) || -1; }
    else sp = WM.Transport.seaSpeed(net, W, i, j);
    if (!(sp > 0)) return null;
    var coastal = false; for (var k = 0; k < 8; k++) { var q = g.nbr[j * 8 + k]; if (q >= 0 && net.T.land(q)) { coastal = true; break; } }
    if (net.TL <= 1 && coastal) hpd = 12; // hug the coast by day, anchor by night
    if (W.cyclone) cost *= 1 + TR.STORM_COST[net.TL] * W.cyclone[j];
  }
  cost *= 1 + (breaks ? TR.ICEBREAK_COST : TR.ICE_IDLE_COST) * frozen / 12;
  return [km / sp * (24 / hpd), cost * km];
};
// sailing performance by angle off the wind (degrees; 0 = sailing straight into it). Square and lateen rigs beat to
// windward slowly (this is the made-good speed while tacking), are fastest on a broad reach and a little slower dead downwind.
WM.Transport.polar = function (a) {
  if (a < 45) return 0.15;
  if (a < 80) return 0.15 + (a - 45) / 35 * 0.55;
  if (a < 110) return 0.7 + (a - 80) / 30 * 0.25;
  if (a < 150) return 0.95 + (a - 110) / 40 * 0.05;
  return 1 - (a - 150) / 30 * 0.12;
};
// expected speed (km/h) of a ship moving from water cell i to j, averaged over the year's winds, the ocean currents
// and the ice. Time is what matters, so months are combined as a mean of hours per km (a becalmed month dominates).
// Months when either cell is frozen are closed to ships that cannot break ice and are left out of their average;
// returns 0 if too little of the year is open.
WM.Transport.seaSpeed = function (net, W, i, j) {
  var g = net.g, K = net.K, TL = net.TL, base = K.waterKmh, TR = WM.Transport, open = 12;
  var Ti = W.tempM, freeze = TR.SEA_FREEZE_C, icy = net.T.iceM[i] > 0 || net.T.iceM[j] > 0;
  var dl = g.lon[j] - g.lon[i]; if (dl > Math.PI) dl -= 2 * Math.PI; if (dl < -Math.PI) dl += 2 * Math.PI;
  var dx = dl * Math.cos((g.lat[i] + g.lat[j]) / 2), dy = g.lat[j] - g.lat[i], L = Math.sqrt(dx * dx + dy * dy) || 1, ex = dx / L, ey = dy / L;
  // currents carry a hull whatever drives it: the along-track part adds or subtracts directly, the cross-track part
  // forces the helmsman to crab across it, losing a share of headway
  var along = 0, cross = 0;
  if (W.oceanU) { var cu = (W.oceanU[i] + W.oceanU[j]) / 2, cv = (W.oceanV[i] + W.oceanV[j]) / 2; along = (cu * ex + cv * ey) * 3.6; cross = Math.abs(-cu * ey + cv * ex) * 3.6; }
  var wind = W.windU && W.windU.length === 12, inv = 0;
  for (var m = 0; m < 12; m++) {
    var s = base, cosT = 0, ws = 0, ice = icy && (Ti[m][i] < freeze || Ti[m][j] < freeze);
    if (ice && TL < 3) { open--; continue; }
    if (wind) {
      var u = (W.windU[m][i] + W.windU[m][j]) / 2, v = (W.windV[m][i] + W.windV[m][j]) / 2; ws = Math.sqrt(u * u + v * v);
      cosT = ws > 1e-4 ? (u * ex + v * ey) / ws : 0; // +1 running before the wind, -1 heading straight into it
    }
    if (TL <= 1) {
      if (wind) {
        var off = Math.acos(WM.clamp(-cosT, -1, 1)) * 180 / Math.PI; // angle between heading and where the wind comes from
        var str = WM.clamp(ws / 0.8, 0.12, 1.25); // doldrums and horse latitudes leave sails slack
        s = base * 1.5 * WM.Transport.polar(off) * str;
      }
      s = Math.max(s, TL === 0 ? 4.5 : 1.8); // paddles and oars, or sweeps and kedging when becalmed
    } else s = base * (1 + (TL === 2 ? 0.12 : 0.04) * cosT * Math.min(1, ws)); // steam and motor ships feel a head sea only a little
    s += along - 0.35 * cross;
    if (ice) s *= TR.ICEBREAK_SPEED;
    inv += 1 / Math.max(base * 0.12, s);
  }
  return open >= TR.MIN_OPEN_MONTHS ? open / inv : 0;
};
WM.Transport.transfer = function (net, c) {
  var K = net.K; if (!net.shore[c]) return null;
  return net.port[c] ? [K.xferH, K.xferCost] : [K.xferH * 3, K.xferCost * 4]; // ports vs lightering over a beach
};
WM.Transport.landEntry = function (net, W, prof, c, k) {
  var g = net.g, j = g.nbr[c * 8 + k]; if (j < 0) return null;
  if (!(net.T.land(c) || (net.K.grav && prof !== 'foot' && prof !== 'mount' && prof !== 'ground' && prof !== 'post'))) return null;
  var m = WM.Transport.landMove(net, W, prof === 'post' ? 'freight' : prof, c, j, g.nd[c * 8 + k]);
  if (m && prof === 'post' && !net.T.land(j)) m = null;
  return m;
};
// lay provisional tracks along cells a route has used, and refresh the cached move costs around them, so that later
// routes find the trodden way cheaper and join it instead of running a parallel path a cell over
WM.Transport.wear = function (net, W, cells) {
  var g = net.g, nbr = g.nbr, touched = [];
  cells.forEach(function (c) { if (!net.rc[c] && net.T.land(c)) { net.rc[c] = 1; touched.push(c); } });
  if (!touched.length || !net.cache) return;
  Object.keys(net.cache).forEach(function (prof) {
    var C = net.cache[prof], set = function (c, k) { var m = WM.Transport.landEntry(net, W, prof, c, k); C.lh[c * 8 + k] = m ? m[0] : Infinity; C.lc[c * 8 + k] = m ? m[1] : 0; };
    touched.forEach(function (c) { for (var k = 0; k < 8; k++) { var j = nbr[c * 8 + k]; if (j < 0) continue; set(c, k); for (var k2 = 0; k2 < 8; k2++) if (nbr[j * 8 + k2] === c) { set(j, k2); break; } } });
  });
};
// precomputed move costs for a profile: hours and credits per neighbour slot (Infinity = impassable)
WM.Transport.costs = function (net, W, prof) {
  net.cache = net.cache || {};
  if (net.cache[prof]) return net.cache[prof];
  var N = net.N, g = net.g;
  // overland post moves exactly like freight, but only from land to land and never by boat: derive it from the freight
  // table when that exists instead of costing every edge again
  if (prof === 'post' && net.cache.freight && !net.sealed) {
    var F = net.cache.freight, la = net.T.la, plh = new Float32Array(N * 8).fill(Infinity), plc = new Float32Array(N * 8), nb = g.nbr;
    for (var c1 = 0; c1 < N; c1++) {
      if (!la[c1]) continue;
      for (var k1 = 0; k1 < 8; k1++) { var s1 = c1 * 8 + k1, j1 = nb[s1]; if (j1 >= 0 && la[j1] && F.lh[s1] !== Infinity) { plh[s1] = F.lh[s1]; plc[s1] = F.lc[s1]; } }
    }
    return (net.cache[prof] = { lh: plh, lc: plc, wh: new Float32Array(N * 8).fill(Infinity), wc: new Float32Array(N * 8), th: new Float32Array(N).fill(Infinity), tc: new Float32Array(N) });
  }
  var lh = new Float32Array(N * 8).fill(Infinity), lc = new Float32Array(N * 8), wh = new Float32Array(N * 8).fill(Infinity), wc = new Float32Array(N * 8), th = new Float32Array(N).fill(Infinity), tc = new Float32Array(N);
  var allowWater = prof !== 'ground' && prof !== 'grav' && prof !== 'post';
  for (var c = 0; c < N; c++) {
    if (allowWater && net.shore[c]) { var tr = WM.Transport.transfer(net, c); if (tr) { th[c] = tr[0]; tc[c] = tr[1]; } }
    var afloatOK = allowWater && (net.water[c] || net.shore[c]);
    for (var k = 0; k < 8; k++) {
      var j = g.nbr[c * 8 + k]; if (j < 0) continue; var km = g.nd[c * 8 + k], m;
      m = WM.Transport.landEntry(net, W, prof, c, k); if (m) { lh[c * 8 + k] = m[0]; lc[c * 8 + k] = m[1]; }
      if (afloatOK) { m = WM.Transport.waterMove(net, W, c, j, km, prof, c * 8 + k); if (m) { wh[c * 8 + k] = m[0]; wc[c * 8 + k] = m[1]; } }
    }
  }
  return (net.cache[prof] = { lh: lh, lc: lc, wh: wh, wc: wc, th: th, tc: tc });
};
// Dijkstra from a source cell over 2N states (land, afloat); returns {cost, hrs, cr, prev}.
// The arrays are shared scratch, reused by the next search (only the states a search touched are reset, so a
// search that stops early costs only what it explored): copy out what you need before searching again.
// opt.stopAfter / opt.accept: stop once that many accepted target cells have been settled; opt.found collects them
// in the order settled, which is cheapest first.
WM.Transport.search = function (net, W, src, prof, targets, maxCost, opt) {
  var N = net.N, g = net.g, S2 = 2 * N, K = net.K, C = WM.Transport.costs(net, W, prof), nbr = g.nbr;
  var lh = C.lh, lc = C.lc, wh = C.wh, wc = C.wc, th = C.th, tc = C.tc;
  var B = WM.Transport._buf;
  if (!B || B.S2 !== S2) {
    B = WM.Transport._buf = { S2: S2, cost: new Float64Array(S2).fill(Infinity), hrs: new Float32Array(S2), cr: new Float32Array(S2), prev: new Int32Array(S2).fill(-1), done: new Uint8Array(S2), touched: new Int32Array(S2), nt: 0, isT: new Uint8Array(N), hp: new WM.Heap(8192) };
  } else { // undo the previous search
    for (var z = 0; z < B.nt; z++) { var q0 = B.touched[z]; B.cost[q0] = Infinity; B.prev[q0] = -1; B.done[q0] = 0; }
  }
  B.nt = 0;
  var cost = B.cost, hrs = B.hrs, cr = B.cr, prev = B.prev, done = B.done, touched = B.touched, nt = 0;
  var vot = prof === 'freight' || prof === 'post' ? K.vot : 1e3; // passengers minimise time; freight minimises money plus the value of time
  var hp = B.hp; hp.n = 0;
  var left = targets ? targets.length : 0, isT = null, stopAfter = opt && opt.stopAfter, accept = opt && opt.accept, found = opt && opt.found, got = 0;
  if (targets) { isT = B.isT; isT.fill(0); targets.forEach(function (t) { isT[t] = 1; }); }
  (Array.isArray(src) ? src : [src]).forEach(function (q) { if (cost[q] === Infinity) touched[nt++] = q; cost[q] = 0; hrs[q] = 0; cr[q] = 0; hp.push(0, q); });
  while (hp.n) {
    var s = hp.pop(); if (done[s]) continue; done[s] = 1;
    var cs = cost[s]; if (cs > maxCost) break;
    var afloat = s >= N, c = afloat ? s - N : s;
    if (!afloat && isT && isT[c]) {
      isT[c] = 0; left--;
      if (stopAfter && (!accept || accept(c))) { if (found) found.push(c); if (++got >= stopAfter) break; }
      if (left <= 0) break;
    }
    if (th[c] !== Infinity) { var t2 = afloat ? c : c + N, nc0 = cs + tc[c] + vot * th[c]; if (nc0 < cost[t2]) { if (cost[t2] === Infinity) touched[nt++] = t2; cost[t2] = nc0; hrs[t2] = hrs[s] + th[c]; cr[t2] = cr[s] + tc[c]; prev[t2] = s; hp.push(nc0, t2); } }
    var base = c * 8, H = afloat ? wh : lh, Cc = afloat ? wc : lc, off = afloat ? N : 0;
    for (var k = 0; k < 8; k++) {
      var h = H[base + k]; if (h === Infinity) continue;
      var t = nbr[base + k] + off, nc = cs + Cc[base + k] + vot * h;
      if (nc < cost[t]) { if (cost[t] === Infinity) touched[nt++] = t; cost[t] = nc; hrs[t] = hrs[s] + h; cr[t] = cr[s] + Cc[base + k]; prev[t] = s; hp.push(nc, t); }
    }
  }
  B.nt = nt;
  return { cost: cost, hrs: hrs, cr: cr, prev: prev };
};
// what a search found on the way to one cell, copied out of the shared scratch: arrival cost, hours, credits, path
WM.Transport.leg = function (net, R, dst) {
  var N = net.N, a1 = R.cost[dst], a2 = R.cost[dst + N], ashore = isFinite(a1), s = ashore ? dst : dst + N;
  var p = WM.Transport.pathTo(net, R, dst);
  return { gc: ashore ? a1 : a2, minc: Math.min(a1, a2), hrs: R.hrs[s], cr: R.cr[s], ashore: ashore, path: p ? Int32Array.from(p) : null };
};
WM.Transport.pathTo = function (net, R, dst) {
  var N = net.N, s = isFinite(R.cost[dst]) ? dst : dst + N; // arrive ashore (unloading included) whenever possible
  if (!isFinite(R.cost[s])) return null;
  var path = [s], guard = 0; while (R.prev[s] >= 0 && guard++ < 20000) { s = R.prev[s]; path.push(s); }
  return path.reverse();
};
// split a state path into legs by mode. Each leg carries its own distance, hours and credits per ton, read from the
// same cost tables the search used, so a slow mountain leg and a fast sea leg are each timed as they were travelled.
WM.Transport.legs = function (net, W, path, prof) {
  var N = net.N, g = net.g, legs = [], cur = null, C = WM.Transport.costs(net, W, prof);
  for (var n = 1; n < path.length; n++) {
    var a = path[n - 1], b = path[n], ca = a % N, cb = b % N;
    if (ca === cb) { legs.push({ mode: 'transfer', cells: [ca], km: 0, hours: C.th[ca], credits: C.tc[ca], port: !!net.port[ca] }); cur = null; continue; }
    var afloat = b >= N, river = afloat && (net.water[cb] === 2 || net.water[ca] === 2), mode = afloat ? (river ? 'river' : 'sea') : 'land';
    if (mode === 'land' && !net.T.land(cb)) mode = 'grav-water';
    else if (mode === 'land' && net.T.cls[cb] === WM.Transport.SEA_ICE) mode = 'ice';
    var k = 0; for (; k < 8; k++) if (g.nbr[ca * 8 + k] === cb) break;
    var s = ca * 8 + k, km = g.nd[s] || 0, h = afloat ? C.wh[s] : C.lh[s], cr = afloat ? C.wc[s] : C.lc[s];
    if (!cur || cur.mode !== mode) { cur = { mode: mode, cells: [ca], km: 0, hours: 0, credits: 0 }; legs.push(cur); }
    cur.cells.push(cb); cur.km += km; if (isFinite(h)) { cur.hours += h; cur.credits += cr; }
  }
  return legs;
};

/* ---------- encounter odds (Worlds Without Number wandering-encounter checks) ---------- */
WM.Transport.encounterDie = function (W, P, T, rc, i, afloat) {
  var TL = Math.floor(P.tech);
  if (afloat) return W.cyclone && W.cyclone[i] > 0.45 ? 8 : (TL >= 3 ? 12 : 10);
  var o = W.owner[i], pol = o >= 0 ? W.polities[o] : null, tags = P.tagNames || P.tags || [];
  var unrest = (pol && pol.stability !== undefined && pol.stability < 0.4) || tags.indexOf('Warlords') >= 0 || tags.indexOf('Civil War') >= 0 || (pol && (pol.rebelOf !== undefined));
  var hostile = (P.biosphere === 'immiscible' || P.biosphere === 'hybrid' || tags.indexOf('Hostile Biosphere') >= 0) && !rc[i] || (W.radiation && W.radiation[i] > 0.3) || T.cls[i] >= 5 && !rc[i];
  if (unrest || hostile) return 6;
  if (rc[i] >= 2 && pol && (pol.stability || 0.5) >= 0.6) return 10;
  return 8; // ordinary roads, borderlands and ordinary wilderness
};

/* ---------- how much moves ---------- */
// Generalised cost of a haul (credits per ton, time included) at which half of the trade that would otherwise pass
// between two towns is no longer worth carrying: about the margin on ordinary bulk goods. Cheap hauls are barely
// affected; a journey of months over ice or mountains carries only what is precious.
WM.Transport.TRADE_HALF_COST = 500;
WM.Transport.tradeShare = function (cost) { return 1 / (1 + Math.pow(cost / WM.Transport.TRADE_HALF_COST, 1.5)); };

/* ---------- what gets built ---------- */
// Freight a way must carry in a year (tons) before it is worth building, by tech level: [made road, trunk line].
// A railway, motorway or maglev is a large fixed investment that only heavy, steady traffic repays, so a thinly
// peopled world keeps tracks and roads however advanced it is. Any trodden way is at least a path.
WM.Transport.BUILD = [[3000, Infinity], [5000, Infinity], [8000, 60000], [20000, 250000], [30000, 500000], [30000, 600000]];
// Class of way (1 track, 2 road, 3 trunk) for a cell carrying t tons a year, where the world's busiest cell carries peak.
// Both tests must pass: enough traffic in absolute terms to pay for the works, and enough relative to the busiest
// corridor that it is one of this world's main lines rather than every road on a crowded planet. Nothing is built
// on sea ice but a marked track.
WM.Transport.wayClass = function (t, peak, TL, terrainClass) {
  if (terrainClass === WM.Transport.SEA_ICE) return 1;
  var B = WM.Transport.BUILD[TL], c = t > peak * 0.18 && t >= B[1] ? 3 : t > peak * 0.04 && t >= B[0] ? 2 : 1;
  return Math.min(WM.Transport.TECH[TL].maxRc, c);
};
// A trunk line runs between places. A stretch of trunk-class cells is kept if it joins two towns, or runs a long way
// out of one (the line from a port to the mines and farms of its hinterland); anything less is only a busy piece
// of road, and is put back to road class. rc is edited in place.
WM.Transport.BRANCH_LINE_KM = 250;
WM.Transport.pruneTrunks = function (g, rc, cities) {
  var N = g.N, town = new Uint8Array(N), seen = new Uint8Array(N), cellKm = Math.sqrt(g.totalArea / N), i, k;
  cities.forEach(function (c) { town[c.cell] = 1; });
  for (i = 0; i < N; i++) {
    if (rc[i] < 3 || seen[i]) continue;
    var comp = [i], served = {}, n = 0; seen[i] = 1;
    while (n < comp.length) {
      var c = comp[n++]; if (town[c]) served[c] = 1;
      for (k = 0; k < 8; k++) { var j = g.nbr[c * 8 + k]; if (j < 0) continue; if (town[j]) served[j] = 1; if (rc[j] >= 3 && !seen[j]) { seen[j] = 1; comp.push(j); } }
    }
    var towns = Object.keys(served).length;
    if (towns < 2 && !(towns === 1 && comp.length * cellKm >= WM.Transport.BRANCH_LINE_KM)) comp.forEach(function (q) { rc[q] = 2; });
  }
};

/* ---------- passes, crossings and straits ---------- */
WM.Transport.PASS_PROMINENCE_M = 500; // a pass is a climb of at least this much over the low ground on both sides
WM.Transport.RIVER_CROSSING_Q = 150;  // m3/s: below this a river is stepped across without ceremony
// how a way crosses a river, matching what landMove charges: a made road at TL1+ has a bridge, anything else fords
// a small river and takes a ferry over a large one
WM.Transport.crossingKind = function (Q, way, TL) {
  if (way >= 2 && TL >= 1) return Q > 3000 ? 'great bridge' : 'bridge';
  return Q < 400 ? 'ford' : 'ferry';
};
// Reads the works off the routed freight (pr: the final routing pass). Each is { kind, name, cell, traffic (t/yr) }
// plus elev and snowMonths for a pass or tunnel, discharge for a crossing, iceMonths for a strait.
WM.Transport.works = function (W, P, pr, rng) {
  var TR = WM.Transport, g = W.grid, N = g.N, net = pr.net, T = net.T, TL = net.TL, rc = net.rc, elev = W.elev, rv = W.river, Q = W.discharge;
  var passT = {}, crossT = {};
  var add = function (map, cell, tons) { map[cell] = (map[cell] || 0) + tons; };
  // the highest point of a stretch of road, if it stands well above the low ground on both sides; then the same
  // on either side of it, so a road over two ranges yields two passes
  var summits = function (cells, lo, hi, tons, depth) {
    if (hi - lo < 2 || depth > 3) return;
    var m = lo, n; for (n = lo + 1; n <= hi; n++) if (elev[cells[n]] > elev[cells[m]]) m = n;
    var a = m, b = m; for (n = lo; n < m; n++) if (elev[cells[n]] < elev[cells[a]]) a = n; for (n = m + 1; n <= hi; n++) if (elev[cells[n]] < elev[cells[b]]) b = n;
    if (m === lo || m === hi || elev[cells[m]] - Math.max(elev[cells[a]], elev[cells[b]]) < TR.PASS_PROMINENCE_M) return;
    add(passT, cells[m], tons);
    summits(cells, lo, a, tons, depth + 1); summits(cells, b, hi, tons, depth + 1);
  };
  pr.flows.forEach(function (f) {
    var path = pr.res[f[0]][f[1]].path; if (!path) return;
    var run = [];
    for (var n = 0; n <= path.length; n++) {
      var s = n < path.length ? path[n] : -1, onLand = s >= 0 && s < N && T.la[s];
      if (onLand) {
        if (run.length) { var i = run[run.length - 1]; if (rv && rv[s] >= 1 && !(rv[i] >= 2) && Q && Q[s] > TR.RIVER_CROSSING_Q) add(crossT, s, f[2]); }
        run.push(s);
      } else { if (run.length > 2) summits(run, 0, run.length - 1, f[2], 0); run = []; }
    }
  });
  // keep the busiest of each kind, no two of them close together
  var pick = function (map, max, apartKm) {
    var out = [];
    Object.keys(map).map(Number).sort(function (x, y) { return map[y] - map[x] || x - y; }).forEach(function (c) {
      if (out.length < max && !out.some(function (o) { return g.gc(o, c) < apartKm; })) out.push(c);
    });
    return out;
  };
  var cellKm = Math.sqrt(g.totalArea / N), lang = W.cultures && W.cultures[0] ? W.cultures[0].lang : new WM.Language(rng), langRng = lang.rng, works = [];
  lang.rng = rng; // names are drawn from the transport stream so they do not disturb any other stage
  pick(passT, 10, 150).forEach(function (c) {
    var tunnel = TL >= 3 && rc[c] >= 3 && T.cls[c] === 5; // a TL3+ trunk line goes under a mountain summit, not over it
    works.push({ kind: tunnel ? 'tunnel' : 'pass', name: lang.name() + (tunnel ? ' Tunnel' : ' ' + rng.pick(['Pass', 'Pass', 'Gap', 'Saddle', 'Gate'])), cell: c, traffic: passT[c],
      elev: elev[c] - (W.datum || 0), way: rc[c], snowMonths: tunnel ? 0 : T.snowM[c] });
  });
  var named = {};
  pick(crossT, 8, Math.max(100, cellKm * 2)).forEach(function (c) {
    var kind = TR.crossingKind(Q[c], rc[c], TL), near = null, nd = cellKm * 1.6;
    W.cities.forEach(function (ct) { var d = g.gc(ct.cell, c); if (d < nd) { nd = d; near = ct; } });
    // a crossing takes its town's name; a second one by the same town, or one out in the country, gets its own
    var name = (near && !named[near.name] ? near.name : lang.name()) + ' ' + { ford: 'Ford', ferry: 'Ferry', bridge: 'Bridge', 'great bridge': 'Bridge' }[kind];
    if (near) named[near.name] = 1;
    works.push({ kind: kind, name: name, cell: c, traffic: crossT[c], discharge: Q[c], way: rc[c] });
  });
  // straits: busy sea cells with land close by on opposite sides
  var water = net.water, reach = Math.max(1, Math.round(150 / cellKm)), peak = 0, straitT = {}, i2;
  for (i2 = 0; i2 < N; i2++) if (water[i2] === 1) peak = Math.max(peak, pr.trafWater[i2]);
  var landWithin = function (c, k) { for (var n = 0; n < reach; n++) { c = g.nbr[c * 8 + k]; if (c < 0) return false; if (T.la[c]) return true; } return false; };
  var OPPOSITE = [[0, 1], [2, 3], [4, 7], [5, 6]]; // neighbour slots that face each other (see WM.Grid)
  if (peak > 0) for (i2 = 0; i2 < N; i2++) {
    if (water[i2] !== 1 || pr.trafWater[i2] < peak * 0.2) continue;
    if (OPPOSITE.some(function (o) { return landWithin(i2, o[0]) && landWithin(i2, o[1]); })) straitT[i2] = pr.trafWater[i2];
  }
  pick(straitT, 6, 500).forEach(function (c) {
    works.push({ kind: 'strait', name: (rng.chance(0.3) ? 'The ' : '') + lang.name() + ' ' + rng.pick(['Strait', 'Strait', 'Narrows', 'Sound', 'Passage']), cell: c, traffic: straitT[c], iceMonths: T.iceM[c] });
  });
  lang.rng = langRng;
  return works;
};

/* ---------- full network simulation ---------- */
WM.Transport.run = function (W, P, rng) {
  var g = W.grid, N = g.N, TL = WM.clamp(Math.floor(P.tech), 0, 5), K = WM.Transport.TECH[TL];
  var out = { tl: TL, tech: K, routes: [], ports: [], air: [], km: [0, 0, 0, 0], seaKm: 0, riverKm: 0 };
  if (!W.cities || W.cities.length < 1) { W.transport = out; return out; }
  var T = WM.Transport.terrain(W, P);
  var rc = new Uint8Array(N), fixed = W.fixedRc || null, noOff = !!(P.tx && P.tx.flags && P.tx.flags.noOffworld); // fixed: a Great Work's road or railway
  if (fixed) for (var fi = 0; fi < N; fi++) if (fixed[fi] && T.la[fi]) rc[fi] = Math.min(K.maxRc, fixed[fi]);
  var cities = W.cities.slice(0, 40);
  var star = cities.filter(function (c) { return c.roles.some(function (r) { return /starport/.test(r); }); });
  if (!star.length) star = [cities[0]];
  var fpc = [0.3, 0.6, 2, 8, 15, 18][TL], offShare = ([0, 0, 0.02, 0.05, 0.1, 0.12][TL] + (P.tagNames && P.tagNames.indexOf('Trade Hub') >= 0 ? 0.1 : 0)) * (noOff ? 0 : 1);
  var cellsOf = cities.map(function (c) { return c.cell; });
  var maxCost = 1e9;
  var pass = function (assign) {
    var net = WM.Transport.makeNet(W, P, T, rc.slice()), trafLand = new Float32Array(N), trafWater = new Float32Array(N), xfer = new Float32Array(N), edges = new Map();
    // larger towns lay their ways first; each town's tracks to its nearest partners become the cheaper going for the next
    // res[ci][bi]: the freight leg from city ci to city bi (cost, hours, credits, path), copied out of each search
    var order = cities.map(function (c, ci) { return ci; }).sort(function (x, y) { return cities[y].pop - cities[x].pop; }), res = [];
    order.forEach(function (ci) {
      var R = WM.Transport.search(net, W, cities[ci].cell, 'freight', cellsOf, maxCost);
      var row = res[ci] = cities.map(function (b) { return WM.Transport.leg(net, R, b.cell); });
      row.map(function (L, bi) { return { bi: bi, c: L.minc }; }).filter(function (o) { return o.bi !== ci && isFinite(o.c); }).sort(function (x, y) { return x.c - y.c; }).slice(0, 3).forEach(function (o) {
        var pth = row[o.bi].path; if (pth) WM.Transport.wear(net, W, Array.prototype.filter.call(pth, function (st) { return st < N; }));
      });
    });
    var gc = cities.map(function (a, ia) { return res[ia].map(function (L) { return L.gc; }); });
    var flows = [];
    cities.forEach(function (a, ia) {
      var F = a.pop * fpc, ws = cities.map(function (b, ib) { return ib === ia || !isFinite(gc[ia][ib]) ? 0 : Math.pow(b.pop * (b.attract || 1), 0.9) / Math.pow(Math.max(5, gc[ia][ib]), 1.2); });
      var tot = ws.reduce(function (x, y) { return x + y; }, 0); if (tot <= 0) return;
      // the gravity weights share a town's trade out among its partners; how much of that trade happens at all
      // depends on what the haul costs against what the goods are worth
      cities.forEach(function (b, ib) { if (ws[ib] > 0) flows.push([ia, ib, F * (1 - offShare) * ws[ib] / tot * WM.Transport.tradeShare(gc[ia][ib])]); });
      var sp = star.map(function (s) { return cities.indexOf(s); }).filter(function (ib) { return ib >= 0 && ib !== ia && isFinite(gc[ia][ib]); }).sort(function (x, y) { return gc[ia][x] - gc[ia][y]; })[0];
      if (sp !== undefined) flows.push([ia, sp, F * offShare * 2 * WM.Transport.tradeShare(gc[ia][sp])]); // offworld exports and imports both pass the starport
    });
    if (assign) flows.forEach(function (f) {
      var path = res[f[0]][f[1]].path; if (!path) return;
      for (var n = 1; n < path.length; n++) {
        var a = path[n - 1], b = path[n], ca = a % N, cb = b % N;
        if (ca === cb) { xfer[ca] += f[2]; continue; }
        var wl = b >= N ? 1 : 0;
        if (wl) trafWater[cb] += f[2]; else trafLand[cb] += f[2];
        var key = (Math.min(ca, cb) * N + Math.max(ca, cb)) * 2 + wl; edges.set(key, (edges.get(key) || 0) + f[2]);
      }
    });
    if (assign) {
      var addLand = function (path, f) { for (var n = 1; n < path.length; n++) { var ca = path[n - 1] % N, cb = path[n] % N; if (ca === cb || path[n] >= N) continue; trafLand[cb] += f; var key = (Math.min(ca, cb) * N + Math.max(ca, cb)) * 2; edges.set(key, (edges.get(key) || 0) + f); } };
      // overland post and passengers between neighbouring cities on the same landmass, even where boats carry the bulk
      // only the two nearest neighbours are wanted, so each search stops as soon as it has settled them
      var cityAt = {}; cities.forEach(function (c, ci) { (cityAt[c.cell] = cityAt[c.cell] || []).push(ci); });
      cities.slice(0, 25).forEach(function (a, ia) {
        var found = [];
        var Rp = WM.Transport.search(net, W, a.cell, 'post', cellsOf, maxCost, { stopAfter: 2, found: found, accept: function (c) { return cityAt[c].some(function (ib) { return ib !== ia; }) && g.gc(a.cell, c) < 2500; } });
        found.forEach(function (c) {
          var ib = cityAt[c].filter(function (q) { return q !== ia; })[0];
          var pth = WM.Transport.pathTo(net, Rp, c); if (pth) addLand(pth, Math.sqrt(a.pop * cities[ib].pop) * fpc * 0.15);
        });
      });
      // rural feeders: farm produce and supplies move between the countryside and the nearest market town
      var Rf = WM.Transport.search(net, W, cellsOf, 'post', null, maxCost), rural = [];
      var feedH = [240, 240, 120, 36, 24, 24][net.TL]; // farm carts go to a market within a fortnight's (or a day's) haul, not across a continent
      for (var q = 0; q < N; q++) if (W.pop[q] > 400 && isFinite(Rf.cost[q]) && Rf.hrs[q] <= feedH) rural.push(q);
      rural.sort(function (x, y) { return W.pop[y] - W.pop[x]; });
      rural.slice(0, Math.min(700, Math.ceil(rural.length * 0.35))).forEach(function (q) {
        var f = W.pop[q] * fpc * 0.25, cur = q, guard = 0;
        while (Rf.prev[cur] >= 0 && guard++ < 400) { var pv = Rf.prev[cur]; var ca = pv % N, cb = cur % N; if (ca !== cb && cur < N) { trafLand[cb] += f; trafLand[ca] += 0; var key = (Math.min(ca, cb) * N + Math.max(ca, cb)) * 2; edges.set(key, (edges.get(key) || 0) + f); } cur = pv; }
      });
    }
    return { net: net, res: res, gc: gc, flows: flows, trafLand: trafLand, trafWater: trafWater, xfer: xfer, edges: edges };
  };
  // pass 1: no infrastructure; traffic decides where roads are built
  var p1 = pass(true), totF = 0;
  for (var i = 0; i < N; i++) totF = Math.max(totF, p1.trafLand[i]);
  for (i = 0; i < N; i++) { var t = p1.trafLand[i]; if (t > totF * 0.006 && T.land(i)) rc[i] = WM.Transport.wayClass(t, totF, TL, T.cls[i]); } // only well-trodden ways become tracks; later travellers join them
  cities.forEach(function (c) { rc[c.cell] = Math.max(rc[c.cell], Math.min(K.maxRc, 2)); });
  if (fixed) for (i = 0; i < N; i++) if (fixed[i] && T.la[i]) rc[i] = Math.max(rc[i], Math.min(K.maxRc, fixed[i]));
  // pass 2: route over the new network and record the final flows
  var p2 = pass(true);
  totF = 0; for (i = 0; i < N; i++) totF = Math.max(totF, p2.trafLand[i]);
  var rcF = new Uint8Array(N);
  for (i = 0; i < N; i++) { t = p2.trafLand[i]; if (t > 0 && T.land(i)) rcF[i] = Math.max(rc[i] > 1 ? rc[i] - 1 : 1, WM.Transport.wayClass(t, totF, TL, T.cls[i])); }
  cities.forEach(function (c) { rcF[c.cell] = Math.max(rcF[c.cell], Math.min(K.maxRc, 2)); });
  WM.Transport.pruneTrunks(g, rcF, W.cities);
  if (fixed) for (i = 0; i < N; i++) if (fixed[i] && T.la[i]) rcF[i] = Math.max(rcF[i], Math.min(K.maxRc, fixed[i]));
  rc = rcF; p2.net.rc = rc; p2.net.cache = {}; // move costs depend on road class
  out.roadClass = rc; out.trafLand = p2.trafLand; out.trafWater = p2.trafWater; out.terrain = T; out.net = p2.net;
  // polylines for drawing: chains of edges with equal layer and class
  var adj = {}, EK = [], maxW = 0;
  p2.edges.forEach(function (v, key) { if (key % 2) maxW = Math.max(maxW, v); });
  p2.edges.forEach(function (v, key) {
    if (key % 2 && v < maxW * 0.01) return; // drop faint parallel sea paths from the drawn network
    var wl = key % 2, pair = (key - wl) / 2, a = Math.floor(pair / N), b = pair % N;
    var cl = wl ? (p2.net.water[a] === 2 || p2.net.water[b] === 2 ? 'river' : 'sea') : 'land', lvl = wl ? 0 : Math.max(1, Math.min(rc[a] || 1, rc[b] || 1));
    var e = { a: a, b: b, cl: cl, lvl: lvl, t: v, used: false }; EK.push(e);
    (adj[a] = adj[a] || []).push(e); (adj[b] = adj[b] || []).push(e);
  });
  var roads = [];
  var deg = function (c, e) { return (adj[c] || []).filter(function (x) { return x.cl === e.cl && x.lvl === e.lvl; }).length; };
  EK.forEach(function (e0) {
    if (e0.used) return;
    var walk = function (start, e) { var pts = [start], cur = start, ee = e, tsum = 0, n = 0; while (ee && !ee.used) { ee.used = true; tsum += ee.t; n++; var nx = ee.a === cur ? ee.b : ee.a; pts.push(nx); cur = nx; if (deg(cur, ee) !== 2 || W.cities.some(function (c) { return c.cell === cur; })) break; var ne = (adj[cur] || []).filter(function (x) { return !x.used && x.cl === ee.cl && x.lvl === ee.lvl; })[0]; ee = ne; } return { pts: pts, t: tsum / Math.max(1, n) }; };
    var f = walk(e0.a, e0);
    roads.push({ path: f.pts, sea: e0.cl === 'sea', river: e0.cl === 'river', cls: e0.lvl, traffic: f.t });
  });
  // straighten the grid's zig-zags, but only where a straighter line costs no more than the routed one in either
  // direction: lanes keep bending with winds and currents, roads keep to valleys and passes
  var CF = WM.Transport.costs(p2.net, W, 'freight'), vF = K.vot;
  var slot = function (a, b) { for (var k = 0; k < 8; k++) if (g.nbr[a * 8 + k] === b) return a * 8 + k; return -1; };
  var stepCost = function (a, b, sea) { var q = slot(a, b); if (q < 0) return Infinity; return sea ? CF.wc[q] + vF * CF.wh[q] : CF.lc[q] + vF * CF.lh[q]; };
  var sightOK = function (a, b, ok) {
    var ax = g.x[a], ay = g.y[a], az = g.z[a], bx = g.x[b], by = g.y[b], bz = g.z[b], om = Math.acos(WM.clamp(ax * bx + ay * by + az * bz, -1, 1));
    var steps = Math.ceil(om * g.R / (g.dyKm * 0.5)), so = Math.sin(om) || 1, cellsOn = [];
    for (var n = 0; n <= steps; n++) { var t = n / Math.max(1, steps), fa = Math.sin((1 - t) * om) / so, fb = Math.sin(t * om) / so; var x = fa * ax + fb * bx, y = fa * ay + fb * by, z = fa * az + fb * bz; var c = g.cellAt(Math.asin(WM.clamp(z, -1, 1)), Math.atan2(y, x)); if (c !== a && c !== b && !ok(c)) return null; if (cellsOn[cellsOn.length - 1] !== c) cellsOn.push(c); }
    return cellsOn;
  };
  var pull = function (path, ok, sea) {
    if (path.length < 4) return path;
    var tol = sea ? 1.06 : 1.03, n = path.length, fw = new Float64Array(n), bw = new Float64Array(n);
    for (var q = 1; q < n; q++) { fw[q] = fw[q - 1] + stepCost(path[q - 1], path[q], sea); bw[q] = bw[q - 1] + stepCost(path[q], path[q - 1], sea); }
    if (!isFinite(fw[n - 1]) && !isFinite(bw[n - 1])) return path;
    var res = [path[0]], i0 = 0;
    while (i0 < n - 1) {
      var best = i0 + 1, seg = null;
      for (var j = Math.min(n - 1, i0 + (sea ? 40 : 18)); j > i0 + 1; j--) {
        var sc = sightOK(path[i0], path[j], ok); if (!sc) continue;
        var cf = 0, cb = 0; for (var m = 1; m < sc.length; m++) { cf += stepCost(sc[m - 1], sc[m], sea); cb += stepCost(sc[m], sc[m - 1], sea); }
        var rf = fw[j] - fw[i0], rb = bw[j] - bw[i0];
        if ((isFinite(rf) ? cf <= rf * tol + 1e-9 : true) && (isFinite(rb) ? cb <= rb * tol + 1e-9 : true) && (isFinite(cf) || isFinite(cb))) { best = j; seg = sc; break; }
      }
      if (seg) for (var m2 = 1; m2 < seg.length; m2++) res.push(seg[m2]); else res.push(path[best]);
      i0 = best;
    }
    return res;
  };
  roads.forEach(function (r) {
    if (r.sea) r.path = pull(r.path, function (c) { return p2.net.water[c] === 1; }, true);
    else if (!r.river) r.path = pull(r.path, function (c) { return T.land(c); }, false);
  });
  out.roads = roads;
  roads.forEach(function (r) { var km = 0; for (var n = 1; n < r.path.length; n++) km += g.gc(r.path[n - 1], r.path[n]); r.km = km; if (r.sea) out.seaKm += km; else if (r.river) out.riverKm += km; else out.km[r.cls] += km; });
  // ports
  W.cities.forEach(function (c, ci) {
    if (!p2.net.shore[c.cell] || p2.net.sealed) return;
    var wn = 0; for (var k = 0; k < 8; k++) { var j = g.nbr[c.cell * 8 + k]; if (j >= 0 && p2.net.water[j] === 1) wn++; }
    var kind = p2.net.water[c.cell] === 2 && wn === 0 ? 'river' : 'sea', thru = p2.xfer[c.cell];
    // a sea port is ice-bound while every approach is frozen; a river port while its river is
    var iceMonths = T.iceM[c.cell];
    if (kind === 'sea') { iceMonths = 12; for (k = 0; k < 8; k++) { j = g.nbr[c.cell * 8 + k]; if (j >= 0 && p2.net.water[j] === 1) iceMonths = Math.min(iceMonths, T.iceM[j]); } }
    out.ports.push({ city: ci, name: c.name, kind: kind, sheltered: kind === 'sea' && wn >= 1 && wn <= 2, throughput: thru, iceMonths: iceMonths });
  });
  out.ports.sort(function (a, b) { return b.throughput - a.throughput; });
  var maxT = out.ports.length ? out.ports[0].throughput : 0;
  out.ports.forEach(function (p) { p.rank = p.throughput > maxT * 0.35 ? 'Major port' : p.throughput > maxT * 0.05 ? 'Port' : p.throughput > 0 ? 'Minor port' : 'Anchorage'; });
  // passes, river crossings and straits the traffic depends on; the routes below name the ones they use
  out.works = WM.Transport.works(W, P, p2, rng);
  W.transport = out;
  // routes between the leading cities (freight route plus passenger times)
  // They are routed afresh over the finished network: the second pass ran before the last roads were classed, and a
  // route's quoted time must be the time over the roads that were actually built.
  var top = cities.slice(0, Math.min(cities.length, 12)), topCells = top.map(function (c) { return c.cell; }), seen = {};
  top.forEach(function (a, ia) {
    // connect each leading city to its three cheapest partners
    var order = top.map(function (b, ib) { return ib; }).filter(function (ib) { return ib !== ia && isFinite(p2.gc[ia][ib]); }).sort(function (x, y) { return p2.gc[ia][x] - p2.gc[ia][y]; }).slice(0, 3)
      .filter(function (ib) { var key = Math.min(ia, ib) + ':' + Math.max(ia, ib); if (seen[key]) return false; seen[key] = 1; return true; });
    if (!order.length) return;
    var R = WM.Transport.search(p2.net, W, a.cell, 'freight', topCells, maxCost);
    order.forEach(function (ib) {
      var r = WM.Transport.describe(W, P, p2.net, R, a.cell, top[ib].cell, 'freight'); if (!r) return;
      r.a = W.cities.indexOf(a); r.b = W.cities.indexOf(top[ib]); out.routes.push(r);
    });
  });
  out.routes.sort(function (x, y) { return (W.cities[x.a].pop + W.cities[x.b].pop) - (W.cities[y.a].pop + W.cities[y.b].pop); }).reverse();
  // air and orbital links (TL3+): airfields need flat ground; flyers refuel about every six hours
  if (TL >= 3) {
    var af = cities.filter(function (c, ci) { return (ci < 3 || c.pop > 20000) && (TL >= 4 || T.cls[c.cell] <= 2); }).slice(0, 10); // airfields need flat ground below TL4
    var flyK = TL >= 4 ? 400 : 600, legKm = flyK * 6;
    for (var x = 0; x < af.length; x++) for (var y = x + 1; y < af.length; y++) {
      var d = g.gc(af[x].cell, af[y].cell); if (d < 300) continue;
      var grav = Math.pow(af[x].pop * af[y].pop, 0.5) / Math.pow(d, 0.8);
      var stops = Math.max(0, Math.ceil(d / legKm) - 1), orbital = TL >= 4 && !noOff && d > 4000 && star.indexOf(af[x]) >= 0 && star.indexOf(af[y]) >= 0;
      out.air.push({ a: W.cities.indexOf(af[x]), b: W.cities.indexOf(af[y]), km: d, w: grav, mode: orbital ? 'orbital shuttle' : (TL >= 4 ? 'gravflyer' : 'atmoflyer'), hours: orbital ? 1.5 + d / 20000 : d / flyK + stops * 1, stops: orbital ? 0 : stops });
    }
    out.air.sort(function (a, b) { return b.w - a.w; }); out.air = out.air.slice(0, 14);
  }
  // accessibility: freight hours from the nearest starport, by multi-source search
  var acc = new Float32Array(N).fill(Infinity);
  star.forEach(function (s) { var R = WM.Transport.search(p2.net, W, s.cell, 'freight', null, maxCost); for (var q = 0; q < N; q++) { var h = Math.min(R.cost[q] < R.cost[q + N] ? R.hrs[q] : R.hrs[q + N], acc[q]); acc[q] = h; } });
  out.access = acc;
  var reachH = TL >= 3 ? 72 : TL === 2 ? 240 : 480, inReach = 0, totP = 0;
  for (i = 0; i < N; i++) if (W.pop[i] > 0) { totP += W.pop[i]; if (acc[i] <= reachH) inReach += W.pop[i]; }
  out.reachH = reachH; out.reach = totP > 0 ? inReach / totP : 1;
  out.fricMod = out.reach < 0.2 ? 2 : out.reach < 0.5 ? 1 : 0;
  out.remoteSites = (W.sites || []).filter(function (s) { return acc[s.cell] > reachH * 2; }).length;
  // encounter die per cell for the inspector
  out.encounter = function (i, afloat) { return WM.Transport.encounterDie(W, P, T, rc, i, afloat); };
  W.roads = roads; W.transport = out;
  T.seaSp = null; // the sailing-speed cache is only needed while the network is built
  // the per-edge cost tables (~38 MB at full detail) are rebuilt on demand by the route planner, so a world kept in
  // memory does not carry them
  p2.net.cache = {};
  if (W.economy) W.economy.access = { reach: out.reach, reachH: reachH, fricMod: out.fricMod };
  return out;
};

// describe one route: freight legs, hours, cost, encounters, nearby Perilous sites, and passenger times by profile
WM.Transport.describe = function (W, P, net, R, a, b, prof) {
  var path = WM.Transport.pathTo(net, R, b); if (!path) return null;
  var N = net.N, ashore = isFinite(R.cost[b]);
  return WM.Transport.describePath(W, P, net, path, ashore ? R.hrs[b] : R.hrs[b + N], ashore ? R.cr[b] : R.cr[b + N], prof);
};
WM.Transport.CHECKS_PER_DAY = 2; // one wandering-encounter check by day and one by night
WM.Transport.describePath = function (W, P, net, path, hrs, cr, prof) {
  var g = W.grid, N = net.N, legs = WM.Transport.legs(net, W, path, prof || 'freight'), T = net.T, works = (W.transport && W.transport.works) || [];
  var km = legs.reduce(function (s, l) { return s + l.km; }, 0);
  // encounters: expected checks over the time actually spent on each leg, at the odds of the country it crosses
  var exp = 0, dies = {}, cellsAll = [], oddsSum = 0, snow = 0, ice = 0, climb = 0, top = -Infinity, onWay = {};
  legs.forEach(function (l) {
    if (l.mode === 'transfer') return;
    var afloat = l.mode === 'sea' || l.mode === 'river', odds = 0;
    l.cells.forEach(function (c, n) {
      cellsAll.push(c); onWay[c] = 1;
      var d = WM.Transport.encounterDie(W, P, T, net.rc, c, afloat); dies[d] = (dies[d] || 0) + 1; odds += 1 / d;
      if (afloat) ice = Math.max(ice, T.iceM[c]);
      else if (T.la[c]) { snow = Math.max(snow, T.snowM[c]); top = Math.max(top, W.elev[c]); if (n) climb += Math.max(0, W.elev[c] - Math.max(0, W.elev[l.cells[n - 1]])); }
    });
    odds /= Math.max(1, l.cells.length); oddsSum += odds * l.cells.length;
    exp += l.hours / 24 * WM.Transport.CHECKS_PER_DAY * odds;
  });
  if (cellsAll.length) exp = Math.max(exp, oddsSum / cellsAll.length); // even a short hop is worth one check
  var die = +Object.keys(dies).sort(function (x, y) { return dies[y] - dies[x]; })[0] || 8;
  var near = (W.sites || []).filter(function (s) { return cellsAll.some(function (c) { return g.gc(c, s.cell) < 250; }); }).map(function (s) { return s.name + ' (' + s.cat + ')'; });
  return {
    km: km, hours: hrs, credits: cr, legs: legs.map(function (l) { return { mode: l.mode, km: l.km, hours: l.hours, credits: l.credits, port: l.port, cells: l.cells }; }), path: path.map(function (s) { return s % N; }),
    modes: legs.filter(function (l) { return l.mode !== 'transfer'; }).map(function (l) { return l.mode; }).filter(function (m, i, A) { return A.indexOf(m) === i; }),
    die: die, encounters: exp, sites: near, snowMonths: snow, iceMonths: ice, climb: climb, summit: isFinite(top) ? top - (W.datum || 0) : 0,
    works: works.filter(function (w) { return onWay[w.cell]; }).map(function (w) { return w.name; }),
    transfers: legs.filter(function (l) { return l.mode === 'transfer'; }).length
  };
};

// on-demand planner for the UI: route between two cells for a traveller profile
WM.Transport.plan = function (W, P, a, b, prof) {
  var tr = W.transport; if (!tr || !tr.net) return null;
  var net = tr.net, TL = net.TL;
  if (prof === 'flyer') {
    if (TL < 3) return null;
    var d = W.grid.gc(a, b), sp = TL >= 4 ? 400 : 600, stops = Math.max(0, Math.ceil(d / (sp * 6)) - 1);
    return { km: d, hours: d / sp + stops, credits: 0, legs: [{ mode: 'air', km: d }], path: [a, b], modes: ['air'], die: 12, encounters: 0, sites: [], stops: stops, direct: true };
  }
  var R = WM.Transport.search(net, W, a, prof, [b], 1e12);
  return WM.Transport.describe(W, P, net, R, a, b, prof);
};
WM.Transport.fmtTime = function (h) {
  if (!isFinite(h)) return '—';
  if (h < 1) return Math.max(1, Math.round(h * 60)) + ' min';
  if (h < 36) return (h < 10 ? h.toFixed(1) : Math.round(h)) + ' h';
  var d = h / 24; return (d < 10 ? d.toFixed(1) : Math.round(d)) + ' days';
};
