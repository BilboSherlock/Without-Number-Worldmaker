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
  var land = function (i) { return (W.elev[i] > 0 || !P.hasOceans) && !(W.lake[i] === 1 || W.lake[i] === 2); };
  for (var i = 0; i < N; i++) {
    if (!land(i)) continue;
    var b = W.biome[i], s = WM.Geology.slope(g, W.elev, i), h = W.elev[i], c;
    slope[i] = s;
    // terrain classes: 1 plains/savanna, 2 light forest/desert, 3 dense forest/hills, 4 swamp/marsh, 5 mountains/wasteland
    if (W.ice[i] === 2 || b === 4 || b === 23 || b === 24 || s > 28 || h > 3800) c = 5;
    else if (b === 17 || b === 18 || (W.flood && W.flood[i] > 0.6)) c = 4;
    else if (b === 6 || b === 7 || b === 15 || b === 16 || s > 12) c = 3;
    else if (b === 8 || b === 14 || b === 10 || b === 11 || b === 12 || b === 20 || b === 21 || b === 22 || b === 5) c = 2;
    else c = 1;
    cls[i] = c; mph[i] = [0, 3, 2, 1.5, 1, 0.5][c];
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
  return { slope: slope, mph: mph, wFoot: wFoot, wVeh: wVeh, cls: cls, snowM: snowM, wetM: wetM, land: land };
};
WM.Transport.TERRAIN_NAMES = ['', 'Plains or savanna', 'Light forest or desert', 'Dense forest or rugged hills', 'Swamp or marsh', 'Mountains or wasteland'];

/* ---------- graph search ---------- */
// state s < N: on land at cell s; s >= N: afloat at cell s-N. Returns edge cost function bound to a profile.
WM.Transport.makeNet = function (W, P, T, rc) {
  var g = W.grid, N = g.N, TL = WM.clamp(Math.floor(P.tech), 0, 5), K = WM.Transport.TECH[TL];
  var sealed = !!P.domes && P.pressure < 0.3;
  var water = new Uint8Array(N), shore = new Uint8Array(N), port = new Uint8Array(N);
  for (var i = 0; i < N; i++) {
    var isW = !T.land(i);
    if (isW && W.ice[i] === 1 && TL < 3) isW = false; // permanent pack ice blocks pre-industrial ships
    if (isW && P.hasOceans === false && !(W.lake[i] === 1 || W.lake[i] === 2)) isW = false;
    if (isW && !K.oceanGoing && W.distSea && W.elev[i] <= 0) { var near = false; for (var k = 0; k < 8; k++) { var j = g.nbr[i * 8 + k]; if (j >= 0 && T.land(j)) near = true; } if (!near && W.elev[i] < -200) isW = false; }
    if (isW) water[i] = 1;
    else if (W.navigable && W.navigable[i] >= 1) water[i] = 2; // navigable river (a land cell carrying boats)
  }
  for (i = 0; i < N; i++) if (T.land(i)) { if (water[i] === 2) shore[i] = 1; else for (k = 0; k < 8; k++) { j = g.nbr[i * 8 + k]; if (j >= 0 && water[j] === 1) { shore[i] = 1; break; } } }
  W.cities.forEach(function (c) { if (shore[c.cell]) port[c.cell] = 1; });
  if (sealed) { water.fill(0); shore.fill(0); }
  return { g: g, N: N, TL: TL, K: K, water: water, shore: shore, port: port, rc: rc, T: T, sealed: sealed };
};
// cost of one move for a profile. Returns [hours, credits per ton] or null if impassable.
WM.Transport.landMove = function (net, W, prof, i, j, km) {
  var T = net.T, K = net.K, TL = net.TL, r = Math.max(net.rc[i], net.rc[j]), c = T.cls[j];
  if (!T.land(j)) {
    if (prof === 'grav' || (prof === 'freight' && K.grav)) { if (W.cyclone && W.cyclone[j] > 0.5) return null; return [km / (K.gravKmh || 80) * (24 / 20), km * 0.2]; } // grav vehicles cross calm water
    return null;
  }
  var mphF = T.mph[j] * 1.609, wf = T.wFoot[j], wv = T.wVeh[j];
  if (net.sealed && TL < 3) return [km / 8 * (24 / 12), km * 1.2]; // sealed crawlers between domes
  // --- the lie of the land ---
  // climb and descent between the two cells, plus the up-and-down of crossing broken ground inside the target cell
  var hi = Math.max(0, W.elev[i]), hj = Math.max(0, W.elev[j]), dh = hj - hi, und = (T.slope ? T.slope[j] : 0) * km * 0.35;
  var asc = Math.max(0, dh) + und, desc = Math.max(0, -dh) + und, grade = asc / (km * 1000);
  // Naismith-style hill allowance: every 600 m climbed costs about an hour of walking (5 km of level going); steep descents a third of that
  var hill = (asc * 5 / 600 + desc * 5 / 1800) / km;
  var thin = hj > 2500 ? 1 + (hj - 2500) / 2500 : 1; // thin air tires porters and beasts
  var rv = W.river, along = rv && rv[i] >= 2 && rv[j] >= 2, ford = 0;
  if (rv && rv[j] >= 4 && !(rv[i] >= 2)) ford = rv[j] - 3; // crossing a big river: ford, ferry or bridge
  var valley = along ? 0.9 : 1; // valley floors and towpaths are the easy way through
  var mul = function (wHill) { return (1 + hill * wHill) * valley; };
  var fordH = function (bridged) { return ford ? ford * (bridged ? 0.3 : TL <= 1 ? 3 : 1) : 0; };
  var out = function (h, cr, m) { return [h * m + fordH(r >= 2 && TL >= 1), cr * (1 + (m - 1) * 0.6) + ford * (r >= 2 ? 0.2 : 1)]; };
  if (prof === 'foot' || prof === 'mount' || (prof !== 'grav' && TL <= 1) || (prof === 'freight' && TL === 2 && r < 3)) {
    var sp = mphF * wf * (r >= 1 ? 2 : 1) * (prof === 'mount' ? 1.3 : 1); // road doubles pace
    var cost = (r >= 2 ? K.roadCost : r >= 1 ? (K.landCost + K.roadCost) / 2 : K.landCost) * km;
    // laden wagons and caravans feel every grade far more than a walker; roads ease grades a little
    var wH = prof === 'foot' ? 1 : prof === 'mount' ? 1.4 : (r >= 1 ? 1.8 : 2.4);
    return out(km / sp * (24 / 10), cost, mul(wH) * thin);
  }
  if (prof === 'grav' || (prof === 'freight' && K.grav)) {
    // grav craft skim over broken ground but still climb over ranges and slow in high, gusty passes
    var gk = r >= 3 ? K.trunkKmh : r >= 2 ? K.roadKmh : (K.gravKmh || 80) * (c === 5 ? 0.6 : c === 3 ? 0.85 : 1);
    if (prof === 'grav') gk = r >= 2 ? 160 : 120 * (c === 5 ? 0.6 : c === 3 ? 0.8 : 1);
    var hpd = r >= 3 ? K.trunkHpd : r >= 2 ? K.roadHpd : 20, gm = 1 + Math.max(0, dh) / (km * 1000) * 8 + (hj > 3000 ? 0.15 : 0);
    if (r >= 3) gm *= 1 + Math.min(2, grade / 0.04); // maglev and transit tubes are laid on gentle gradients
    return [km / gk * (24 / (prof === 'grav' ? 12 : hpd)) * gm, (r >= 3 ? K.trunkCost : r >= 2 ? K.roadCost : K.landCost) * km * (1 + (gm - 1) * 0.5)];
  }
  // TL2-3 ground transport. Railways cannot climb much more than 2%: they wind up valleys, tunnel or zig-zag
  if (r >= 3 && K.trunkKmh) {
    var rail = 1 + Math.min(5, Math.pow(grade / 0.015, 1.5)), railC = [1, 1, 1, 1.15, 1.6, 2.5][c];
    return out(km / (K.trunkKmh * wv) * (24 / K.trunkHpd), K.trunkCost * km * railC, rail * railC * valley);
  }
  var motor = mul(0.7) * [1, 1, 1, 1.15, 1.35, 2.2][c]; // paved roads climb in hairpins; swamps need causeways
  if (TL >= 3 && r >= 2) return out(km / ((prof === 'ground' ? 80 : K.roadKmh) * wv) * (24 / (prof === 'ground' ? 12 : K.roadHpd)), K.roadCost * km, motor);
  if (TL >= 3 && (c <= 2 || r >= 1) && T.wetM[j] < 6 && grade < 0.03) return out(km / ((r >= 1 ? 40 : K.offroadKmh || 15) * wv) * (24 / 12), K.landCost * km * (r >= 1 ? 0.6 : 1), mul(1.2)); // flat, dry ground or a dirt road
  if (prof === 'ground') return null; // ground vehicles cannot leave the road in rough country
  return out(km / (mphF * wf * (r >= 1 ? 2 : 1)) * (24 / 10), 0.9 * km, mul(2.2) * thin); // pack animals over rough ground
};
WM.Transport.waterMove = function (net, W, i, j, km, prof) {
  var K = net.K, wt = net.water, g = net.g;
  if (!wt[j] && !(net.shore[j] && wt[i])) return null; // boats move on water and may put in at a shore cell, but never sail shore to shore
  if (wt[j] === 2 && !(wt[i] === 2 || wt[i] === 1)) return null;
  var river = wt[j] === 2 || (wt[i] === 2 && wt[j] !== 1), sp = K.waterKmh, hpd = K.waterHpd, cost = K.waterCost;
  if (river) {
    var up = W.elev[j] > W.elev[i] + 1;
    sp = K.waterKmh * (net.TL <= 1 ? 0.55 : 0.75) * (up ? (net.TL <= 1 ? 0.5 : 0.75) : 1.15);
    hpd = net.TL <= 1 ? 12 : Math.min(hpd, 20); cost = K.waterCost * (net.TL <= 1 ? 2 : 1.6) * (up ? 1.4 : 1);
    if (W.navigable[j] === 1 && net.TL >= 2) cost *= 1.5; // barge-only reaches
  } else {
    sp = WM.Transport.seaSpeed(net, W, i, j);
    if (W.ice[j] === 1) { sp *= 0.3; cost *= 3; }
    var coastal = false; for (var k = 0; k < 8; k++) { var q = g.nbr[j * 8 + k]; if (q >= 0 && net.T.land(q)) { coastal = true; break; } }
    if (net.TL <= 1 && coastal) hpd = 12; // hug the coast by day, anchor by night
  }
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
// expected speed (km/h) of a ship moving from water cell i to j, averaged over the year's winds and the ocean currents.
// Time is what matters, so months are combined as a mean of hours per km (a becalmed month dominates).
WM.Transport.seaSpeed = function (net, W, i, j) {
  var g = net.g, K = net.K, TL = net.TL, base = K.waterKmh;
  var dl = g.lon[j] - g.lon[i]; if (dl > Math.PI) dl -= 2 * Math.PI; if (dl < -Math.PI) dl += 2 * Math.PI;
  var dx = dl * Math.cos((g.lat[i] + g.lat[j]) / 2), dy = g.lat[j] - g.lat[i], L = Math.sqrt(dx * dx + dy * dy) || 1, ex = dx / L, ey = dy / L;
  // currents carry a hull whatever drives it: the along-track part adds or subtracts directly, the cross-track part
  // forces the helmsman to crab across it, losing a share of headway
  var along = 0, cross = 0;
  if (W.oceanU) { var cu = (W.oceanU[i] + W.oceanU[j]) / 2, cv = (W.oceanV[i] + W.oceanV[j]) / 2; along = (cu * ex + cv * ey) * 3.6; cross = Math.abs(-cu * ey + cv * ex) * 3.6; }
  var wind = W.windU && W.windU.length === 12, inv = 0;
  for (var m = 0; m < 12; m++) {
    var s = base, cosT = 0, ws = 0;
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
    inv += 1 / Math.max(base * 0.12, s);
  }
  return 12 / inv;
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
  var N = net.N, g = net.g, lh = new Float32Array(N * 8).fill(Infinity), lc = new Float32Array(N * 8), wh = new Float32Array(N * 8).fill(Infinity), wc = new Float32Array(N * 8), th = new Float32Array(N).fill(Infinity), tc = new Float32Array(N);
  var allowWater = prof !== 'ground' && prof !== 'grav' && prof !== 'post';
  for (var c = 0; c < N; c++) {
    if (allowWater && net.shore[c]) { var tr = WM.Transport.transfer(net, c); if (tr) { th[c] = tr[0]; tc[c] = tr[1]; } }
    var onLand = net.T.land(c), afloatOK = allowWater && (net.water[c] || net.shore[c]);
    for (var k = 0; k < 8; k++) {
      var j = g.nbr[c * 8 + k]; if (j < 0) continue; var km = g.nd[c * 8 + k], m;
      m = WM.Transport.landEntry(net, W, prof, c, k); if (m) { lh[c * 8 + k] = m[0]; lc[c * 8 + k] = m[1]; }
      if (afloatOK) { m = WM.Transport.waterMove(net, W, c, j, km, prof); if (m) { wh[c * 8 + k] = m[0]; wc[c * 8 + k] = m[1]; } }
    }
  }
  return (net.cache[prof] = { lh: lh, lc: lc, wh: wh, wc: wc, th: th, tc: tc });
};
// Dijkstra from a source cell over 2N states (land, afloat); returns {cost, hrs, cr, prev}
WM.Transport.search = function (net, W, src, prof, targets, maxCost) {
  var N = net.N, g = net.g, S2 = 2 * N, K = net.K, C = WM.Transport.costs(net, W, prof), nbr = g.nbr;
  var lh = C.lh, lc = C.lc, wh = C.wh, wc = C.wc, th = C.th, tc = C.tc;
  var cost = new Float64Array(S2).fill(Infinity), hrs = new Float32Array(S2), cr = new Float32Array(S2), prev = new Int32Array(S2).fill(-1), done = new Uint8Array(S2);
  var vot = prof === 'freight' || prof === 'post' ? K.vot : 1e3; // passengers minimise time; freight minimises money plus the value of time
  var hp = new WM.Heap(8192), left = targets ? targets.length : 0, isT = null;
  if (targets) { isT = new Uint8Array(N); targets.forEach(function (t) { isT[t] = 1; }); }
  (Array.isArray(src) ? src : [src]).forEach(function (q) { cost[q] = 0; hp.push(0, q); });
  while (hp.n) {
    var s = hp.pop(); if (done[s]) continue; done[s] = 1;
    var cs = cost[s]; if (cs > maxCost) break;
    var afloat = s >= N, c = afloat ? s - N : s;
    if (!afloat && isT && isT[c]) { isT[c] = 0; left--; if (left <= 0) break; }
    if (th[c] !== Infinity) { var t2 = afloat ? c : c + N, nc0 = cs + tc[c] + vot * th[c]; if (nc0 < cost[t2]) { cost[t2] = nc0; hrs[t2] = hrs[s] + th[c]; cr[t2] = cr[s] + tc[c]; prev[t2] = s; hp.push(nc0, t2); } }
    var base = c * 8, H = afloat ? wh : lh, Cc = afloat ? wc : lc, off = afloat ? N : 0;
    for (var k = 0; k < 8; k++) {
      var h = H[base + k]; if (h === Infinity) continue;
      var t = nbr[base + k] + off, nc = cs + Cc[base + k] + vot * h;
      if (nc < cost[t]) { cost[t] = nc; hrs[t] = hrs[s] + h; cr[t] = cr[s] + Cc[base + k]; prev[t] = s; hp.push(nc, t); }
    }
  }
  return { cost: cost, hrs: hrs, cr: cr, prev: prev };
};
WM.Transport.pathTo = function (net, R, dst) {
  var N = net.N, s = isFinite(R.cost[dst]) ? dst : dst + N; // arrive ashore (unloading included) whenever possible
  if (!isFinite(R.cost[s])) return null;
  var path = [s], guard = 0; while (R.prev[s] >= 0 && guard++ < 20000) { s = R.prev[s]; path.push(s); }
  return path.reverse();
};
// split a state path into legs by mode
WM.Transport.legs = function (net, W, path, prof) {
  var N = net.N, g = net.g, legs = [], cur = null;
  for (var n = 1; n < path.length; n++) {
    var a = path[n - 1], b = path[n], ca = a % N, cb = b % N;
    if (ca === cb) { legs.push({ mode: 'transfer', cells: [ca], km: 0, port: !!net.port[ca] }); cur = null; continue; }
    var afloat = b >= N, river = afloat && (net.water[cb] === 2 || net.water[ca] === 2), mode = afloat ? (river ? 'river' : 'sea') : 'land';
    if (mode === 'land' && !net.T.land(cb)) mode = 'grav-water';
    var k = 0; for (; k < 8; k++) if (g.nbr[ca * 8 + k] === cb) break;
    var km = g.nd[ca * 8 + k] || 0;
    if (!cur || cur.mode !== mode) { cur = { mode: mode, cells: [ca], km: 0 }; legs.push(cur); }
    cur.cells.push(cb); cur.km += km;
  }
  return legs;
};

/* ---------- encounter odds (Worlds Without Number wandering-encounter checks) ---------- */
WM.Transport.encounterDie = function (W, P, T, rc, i, afloat) {
  var TL = Math.floor(P.tech);
  if (afloat) return W.cyclone && W.cyclone[i] > 0.45 ? 8 : (TL >= 3 ? 12 : 10);
  var o = W.owner[i], pol = o >= 0 ? W.polities[o] : null, tags = P.tagNames || P.tags || [];
  var unrest = (pol && pol.stability !== undefined && pol.stability < 0.4) || tags.indexOf('Warlords') >= 0 || tags.indexOf('Civil War') >= 0 || (pol && (pol.rebelOf !== undefined));
  var hostile = (P.biosphere === 'immiscible' || P.biosphere === 'hybrid' || tags.indexOf('Hostile Biosphere') >= 0) && !rc[i] || (W.radiation && W.radiation[i] > 0.3) || T.cls[i] === 5 && !rc[i];
  if (unrest || hostile) return 6;
  if (rc[i] >= 2 && pol && (pol.stability || 0.5) >= 0.6) return 10;
  return 8; // ordinary roads, borderlands and ordinary wilderness
};

/* ---------- full network simulation ---------- */
WM.Transport.run = function (W, P, rng) {
  var g = W.grid, N = g.N, TL = WM.clamp(Math.floor(P.tech), 0, 5), K = WM.Transport.TECH[TL];
  var out = { tl: TL, tech: K, routes: [], ports: [], air: [], km: [0, 0, 0, 0], seaKm: 0, riverKm: 0 };
  if (!W.cities || W.cities.length < 1) { W.transport = out; return out; }
  var T = WM.Transport.terrain(W, P);
  var rc = new Uint8Array(N);
  var cities = W.cities.slice(0, 40);
  var star = cities.filter(function (c) { return c.roles.some(function (r) { return /starport/.test(r); }); });
  if (!star.length) star = [cities[0]];
  var fpc = [0.3, 0.6, 2, 8, 15, 18][TL], offShare = [0, 0, 0.02, 0.05, 0.1, 0.12][TL] + (P.tagNames && P.tagNames.indexOf('Trade Hub') >= 0 ? 0.1 : 0);
  var cellsOf = cities.map(function (c) { return c.cell; });
  var maxCost = 1e9;
  var pass = function (assign) {
    var net = WM.Transport.makeNet(W, P, T, rc.slice()), trafLand = new Float32Array(N), trafWater = new Float32Array(N), xfer = new Float32Array(N), edges = new Map();
    // larger towns lay their ways first; each town's tracks to its nearest partners become the cheaper going for the next
    var order = cities.map(function (c, ci) { return ci; }).sort(function (x, y) { return cities[y].pop - cities[x].pop; }), res = [];
    order.forEach(function (ci) {
      var R = WM.Transport.search(net, W, cities[ci].cell, 'freight', cellsOf, maxCost); res[ci] = R;
      cities.map(function (b, bi) { return { bi: bi, c: Math.min(R.cost[b.cell], R.cost[b.cell + N]) }; }).filter(function (o) { return o.bi !== ci && isFinite(o.c); }).sort(function (x, y) { return x.c - y.c; }).slice(0, 3).forEach(function (o) {
        var pth = WM.Transport.pathTo(net, R, cities[o.bi].cell); if (pth) WM.Transport.wear(net, W, pth.filter(function (st) { return st < N; }));
      });
    });
    var gc = cities.map(function (a, ia) { return cities.map(function (b) { var R = res[ia]; return isFinite(R.cost[b.cell]) ? R.cost[b.cell] : R.cost[b.cell + N]; }); });
    var flows = [];
    cities.forEach(function (a, ia) {
      var F = a.pop * fpc, ws = cities.map(function (b, ib) { return ib === ia || !isFinite(gc[ia][ib]) ? 0 : Math.pow(b.pop, 0.9) / Math.pow(Math.max(5, gc[ia][ib]), 1.2); });
      var tot = ws.reduce(function (x, y) { return x + y; }, 0); if (tot <= 0) return;
      cities.forEach(function (b, ib) { if (ws[ib] > 0) flows.push([ia, ib, F * (1 - offShare) * ws[ib] / tot]); });
      var sp = star.map(function (s) { return cities.indexOf(s); }).filter(function (ib) { return ib >= 0 && ib !== ia && isFinite(gc[ia][ib]); }).sort(function (x, y) { return gc[ia][x] - gc[ia][y]; })[0];
      if (sp !== undefined) flows.push([ia, sp, F * offShare * 2]); // offworld exports and imports both pass the starport
    });
    if (assign) flows.forEach(function (f) {
      var path = WM.Transport.pathTo(net, res[f[0]], cities[f[1]].cell); if (!path) return;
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
      cities.slice(0, 25).forEach(function (a, ia) {
        var Rp = WM.Transport.search(net, W, a.cell, 'post', cellsOf, maxCost);
        cities.map(function (b, ib) { return { ib: ib, c: Rp.cost[b.cell] }; }).filter(function (o) { return o.ib !== ia && isFinite(o.c) && WM.Civ.gc(g, a.cell, cities[o.ib].cell) < 2500; }).sort(function (x, y) { return x.c - y.c; }).slice(0, 2).forEach(function (o) {
          var pth = WM.Transport.pathTo(net, Rp, cities[o.ib].cell); if (pth) addLand(pth, Math.sqrt(a.pop * cities[o.ib].pop) * fpc * 0.15);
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
  var thr2 = totF * 0.04, thr3 = totF * 0.18;
  for (i = 0; i < N; i++) { var t = p1.trafLand[i]; if (t > totF * 0.006 && T.land(i)) rc[i] = Math.min(K.maxRc, t > thr3 ? 3 : t > thr2 ? 2 : 1); } // only well-trodden ways become tracks; later travellers join them
  cities.forEach(function (c) { rc[c.cell] = Math.max(rc[c.cell], Math.min(K.maxRc, 2)); });
  // pass 2: route over the new network and record the final flows
  var p2 = pass(true);
  totF = 0; for (i = 0; i < N; i++) totF = Math.max(totF, p2.trafLand[i]);
  var rcF = new Uint8Array(N);
  for (i = 0; i < N; i++) { t = p2.trafLand[i]; if (t > 0 && T.land(i)) rcF[i] = Math.min(K.maxRc, Math.max(rc[i] > 1 ? rc[i] - 1 : 1, t > totF * 0.18 ? 3 : t > totF * 0.04 ? 2 : 1)); }
  cities.forEach(function (c) { rcF[c.cell] = Math.max(rcF[c.cell], Math.min(K.maxRc, 2)); });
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
  roads.forEach(function (r) { var km = 0; for (var n = 1; n < r.path.length; n++) km += WM.Civ.gc(g, r.path[n - 1], r.path[n]); r.km = km; if (r.sea) out.seaKm += km; else if (r.river) out.riverKm += km; else out.km[r.cls] += km; });
  // ports
  W.cities.forEach(function (c, ci) {
    if (!p2.net.shore[c.cell] || p2.net.sealed) return;
    var wn = 0; for (var k = 0; k < 8; k++) { var j = g.nbr[c.cell * 8 + k]; if (j >= 0 && p2.net.water[j] === 1) wn++; }
    var kind = p2.net.water[c.cell] === 2 && wn === 0 ? 'river' : 'sea', thru = p2.xfer[c.cell];
    out.ports.push({ city: ci, name: c.name, kind: kind, sheltered: kind === 'sea' && wn >= 1 && wn <= 2, throughput: thru });
  });
  out.ports.sort(function (a, b) { return b.throughput - a.throughput; });
  var maxT = out.ports.length ? out.ports[0].throughput : 0;
  out.ports.forEach(function (p) { p.rank = p.throughput > maxT * 0.35 ? 'Major port' : p.throughput > maxT * 0.05 ? 'Port' : p.throughput > 0 ? 'Minor port' : 'Anchorage'; });
  // routes between the leading cities (freight route plus passenger times)
  var top = cities.slice(0, Math.min(cities.length, 12)), seen = {};
  top.forEach(function (a, ia) {
    // connect each leading city to its three cheapest partners
    var order = top.map(function (b, ib) { return ib; }).filter(function (ib) { return ib !== ia && isFinite(p2.gc[ia][ib]); }).sort(function (x, y) { return p2.gc[ia][x] - p2.gc[ia][y]; }).slice(0, 3);
    order.forEach(function (ib) {
      var key = Math.min(ia, ib) + ':' + Math.max(ia, ib); if (seen[key]) return; seen[key] = 1;
      var r = WM.Transport.describe(W, P, p2.net, p2.res[ia], a.cell, top[ib].cell); if (!r) return;
      r.a = W.cities.indexOf(a); r.b = W.cities.indexOf(top[ib]); out.routes.push(r);
    });
  });
  out.routes.sort(function (x, y) { return (W.cities[x.a].pop + W.cities[x.b].pop) - (W.cities[y.a].pop + W.cities[y.b].pop); }).reverse();
  // air and orbital links (TL3+): airfields need flat ground; flyers refuel about every six hours
  if (TL >= 3) {
    var af = cities.filter(function (c, ci) { return (ci < 3 || c.pop > 20000) && (TL >= 4 || T.cls[c.cell] <= 2); }).slice(0, 10); // airfields need flat ground below TL4
    var flyK = TL >= 4 ? 400 : 600, legKm = flyK * 6;
    for (var x = 0; x < af.length; x++) for (var y = x + 1; y < af.length; y++) {
      var d = WM.Civ.gc(g, af[x].cell, af[y].cell); if (d < 300) continue;
      var grav = Math.pow(af[x].pop * af[y].pop, 0.5) / Math.pow(d, 0.8);
      var stops = Math.max(0, Math.ceil(d / legKm) - 1), orbital = TL >= 4 && d > 4000 && star.indexOf(af[x]) >= 0 && star.indexOf(af[y]) >= 0;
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
  if (W.economy) W.economy.access = { reach: out.reach, reachH: reachH, fricMod: out.fricMod };
  return out;
};

// describe one route: freight legs, hours, cost, encounters, nearby Perilous sites, and passenger times by profile
WM.Transport.describe = function (W, P, net, R, a, b) {
  var path = WM.Transport.pathTo(net, R, b); if (!path) return null;
  var g = W.grid, N = net.N, legs = WM.Transport.legs(net, W, path, 'freight'), T = net.T;
  var ashore = isFinite(R.cost[b]), hrs = ashore ? R.hrs[b] : R.hrs[b + N], cr = ashore ? R.cr[b] : R.cr[b + N];
  var km = legs.reduce(function (s, l) { return s + l.km; }, 0);
  // encounters: expected checks per day along each leg
  var exp = 0, dies = {}, cellsAll = [];
  legs.forEach(function (l) {
    if (l.mode === 'transfer') return;
    var afloat = l.mode === 'sea' || l.mode === 'river', legH = hrs * (l.km / Math.max(1, km));
    l.cells.forEach(function (c) { cellsAll.push(c); var d = WM.Transport.encounterDie(W, P, T, net.rc, c, afloat); dies[d] = (dies[d] || 0) + 1; });
    var dmean = l.cells.reduce(function (s, c) { return s + 1 / WM.Transport.encounterDie(W, P, T, net.rc, c, afloat); }, 0) / Math.max(1, l.cells.length);
    exp += Math.max(1, legH / 24) * dmean * (afloat ? 2 : 2); // one check by day and one by night
  });
  var die = +Object.keys(dies).sort(function (x, y) { return dies[y] - dies[x]; })[0] || 8;
  var near = (W.sites || []).filter(function (s) { return cellsAll.some(function (c) { return WM.Civ.gc(g, c, s.cell) < 250; }); }).map(function (s) { return s.name + ' (' + s.cat + ')'; });
  var snow = Math.max.apply(null, cellsAll.map(function (c) { return T.snowM[c] || 0; }).concat([0]));
  return {
    km: km, hours: hrs, credits: cr, legs: legs.map(function (l) { return { mode: l.mode, km: l.km, port: l.port, cells: l.cells }; }), path: path.map(function (s) { return s % N; }),
    modes: legs.filter(function (l) { return l.mode !== 'transfer'; }).map(function (l) { return l.mode; }).filter(function (m, i, A) { return A.indexOf(m) === i; }),
    die: die, encounters: exp, sites: near, snowMonths: snow, transfers: legs.filter(function (l) { return l.mode === 'transfer'; }).length
  };
};

// on-demand planner for the UI: route between two cells for a traveller profile
WM.Transport.plan = function (W, P, a, b, prof) {
  var tr = W.transport; if (!tr || !tr.net) return null;
  var net = tr.net, TL = net.TL;
  if (prof === 'flyer') {
    if (TL < 3) return null;
    var d = WM.Civ.gc(W.grid, a, b), sp = TL >= 4 ? 400 : 600, stops = Math.max(0, Math.ceil(d / (sp * 6)) - 1);
    return { km: d, hours: d / sp + stops, credits: 0, legs: [{ mode: 'air', km: d }], path: [a, b], modes: ['air'], die: 12, encounters: 0, sites: [], stops: stops, direct: true };
  }
  var R = WM.Transport.search(net, W, a, prof, [b], 1e12);
  var r = WM.Transport.describe(W, P, net, R, a, b); return r;
};
WM.Transport.fmtTime = function (h) {
  if (!isFinite(h)) return '—';
  if (h < 1) return Math.max(1, Math.round(h * 60)) + ' min';
  if (h < 36) return (h < 10 ? h.toFixed(1) : Math.round(h)) + ' h';
  var d = h / 24; return (d < 10 ? d.toFixed(1) : Math.round(d)) + ' days';
};
