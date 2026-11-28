/* Settlement-level society, run inside the colonisation history (colony.js) every five years.

   The cell grid carries the people (rural and urban alike); this layer adds the things that make a history out of a
   population curve, each driven by the state of the world rather than by dice alone:

   WEATHER      yearly harvest anomalies, spatially correlated, scaled by each region's drought and flood exposure. A bad year
                meets a buffer (granaries, trade, technology); what the buffer cannot cover is famine, which kills, drives
                migration and breeds unrest.
   SETTLEMENTS  persistent towns with a founding, a catchment of farms, an urban share, a trade index, a wealth account, a
                faith, an owner, a tech level and a list of institutions (market, granary, walls, temple, harbour works,
                school, hospital, university, foundry, starport) built when wealth and size allow. Ore towns work a finite lode
                (Distant Lights' extraction values) and go bust when it plays out. Wealth and trade raise a town's carrying
                capacity, so ports and mining camps outgrow their fields.
   TRADE        a gravity network among the larger towns: sea and river legs are cheap, land legs dear and slowed by war.
                It carries money, faith, disease and technology.
   DISEASE      outbreaks are introduced through the busiest ports, spread along trade links and between neighbours, kill by
                density and the state of medicine, and leave their survivors immune to that strain for a generation.
   FAITH        each culture starts with a faith; faiths spread along trade and by state pressure, split into schisms, and
                throw up prophets. A dominant devout faith can turn a state into a theocracy, and difference of faith is a
                cause of war.
   STATES       rulers die and are succeeded (with disputes by government type); taxes feed an army and a treasury; unrest
                that taxes, famine, plague and war weariness build can end in a revolt that founds a new state; governments
                change under pressure.
   WAR          declared for a reason (faith, border, rivalry, reconquest, wealth), fought over several years, with sieges that
                walls can hold off; ended by exhaustion, cession, tribute or conquest.
   Everything leaves a record: the log says what happened and why. */
'use strict';
WM.Settle = {};

WM.Settle.INST = [
  { k: 'granary', n: 'granary', tl: 0, pop: 250, cost: 0.8 }, { k: 'market', n: 'market', tl: 0, pop: 450, cost: 1 }, { k: 'temple', n: 'temple', tl: 0, pop: 350, cost: 1.2 },
  { k: 'walls', n: 'walls', tl: 0, pop: 1500, cost: 2 }, { k: 'port', n: 'harbour works', tl: 0.5, pop: 1500, cost: 2.5, needs: 'port' }, { k: 'school', n: 'school', tl: 1, pop: 3000, cost: 3 },
  { k: 'foundry', n: 'foundry and workshops', tl: 1.5, pop: 12000, cost: 4 }, { k: 'univ', n: 'university', tl: 1.5, pop: 25000, cost: 6 }, { k: 'hospital', n: 'hospital', tl: 2.5, pop: 20000, cost: 4 },
  { k: 'starport', n: 'starport', tl: 3, pop: 100000, cost: 12 }
];
WM.Settle.FAITH_KINDS = {
  covenant: { n: 'prophetic faith', spread: 1.5, zeal: 1.4, tech: 0, stab: 0.05 }, ancestral: { n: 'ancestral rites', spread: 0.6, zeal: 0.5, tech: 0, stab: 0.1 },
  state: { n: 'state cult', spread: 0.9, zeal: 0.7, tech: 0, stab: 0.06 }, creed: { n: 'company creed', spread: 1.0, zeal: 0.3, tech: 0.05, stab: 0 },
  rational: { n: 'rationalist school', spread: 0.8, zeal: 0.2, tech: 0.15, stab: -0.02 }, mystery: { n: 'mystery cult', spread: 0.5, zeal: 0.9, tech: 0, stab: 0 },
  xeno: { n: 'xeno-reverence', spread: 0.6, zeal: 0.8, tech: 0.05, stab: 0 }, wayfarer: { n: 'wayfarers’ rites', spread: 0.9, zeal: 0.4, tech: 0, stab: 0.02 }
};
WM.Settle.TAX = { 'Monarchy': 0.18, 'Republic': 0.12, 'Theocracy': 0.2, 'Corporate oligarchy': 0.2, 'Technocracy': 0.15, 'Military junta': 0.22, 'Tribal confederacy': 0.06, 'Anarchic commune': 0.03, 'Mandarinate': 0.17, 'Police state': 0.24, 'Autocracy': 0.24,
  'Kleptocracy': 0.3, 'Viceregency': 0.15, 'Bureaucracy': 0.18, 'Feudal': 0.12, 'Hereditary': 0.18, 'Mayoralty': 0.1, 'City-state': 0.13, 'Alien polity': 0.12, 'Hivemind': 0.3 };
WM.Settle.DISPUTE = { 'Monarchy': 0.1, 'Hereditary': 0.12, 'Feudal': 0.18, 'Military junta': 0.2, 'Kleptocracy': 0.25, 'Republic': 0.03, 'Theocracy': 0.06, 'Corporate oligarchy': 0.05, 'Autocracy': 0.22, 'Tribal confederacy': 0.12 };
WM.Settle.TITLE = { 'Monarchy': ['King', 'Queen'], 'Hereditary': ['Lord', 'Lady'], 'Feudal': ['High Lord', 'High Lady'], 'Republic': ['Consul', 'Consul'], 'Theocracy': ['High Priest', 'High Priestess'], 'Corporate oligarchy': ['Chairman', 'Chairwoman'],
  'Technocracy': ['Director', 'Director'], 'Military junta': ['General', 'General'], 'Tribal confederacy': ['Chief', 'Chieftess'], 'Autocracy': ['Autarch', 'Autarch'], 'Kleptocracy': ['Boss', 'Boss'], 'Viceregency': ['Viceroy', 'Vicereine'],
  'Bureaucracy': ['Director-General', 'Director-General'], 'Mayoralty': ['Mayor', 'Mayor'], 'City-state': ['Doge', 'Doge'], 'Mandarinate': ['First Minister', 'First Minister'], 'Police state': ['Marshal', 'Marshal'] };
WM.Settle.FEVERS = ['the grey fever', 'the sweating sickness', 'the red pox', 'the bloody flux', 'the wasting', 'the rattling cough', 'the blue death', 'the crawling rot', 'the yellow plague', 'the dancing sickness'];

WM.Settle.create = function (S, X) {
  // X: shared state from colony.js
  var W = S.W, P = S.P, rng = S.rng, g = W.grid, N = g.N, Wd = g.W, H = g.H, cultures = S.cultures, polities = S.polities, cult = S.cult, owner = S.owner;
  var Z = { S: S, X: X, set: [], at: new Int32Array(N).fill(-1), catchId: new Int32Array(N).fill(-1), stress: new Float32Array(N), kmul: new Float32Array(N).fill(1), buf: new Float32Array(N).fill(1),
    faiths: [], links: {}, epis: [], wars: [], truce: {}, firsts: {}, deaths: { famine: 0, plague: 0, war: 0 }, nextId: 0, yf: null, lastTL: 0 };
  var cellKm = X.cellKm;
  // ----- coarse weather grid -----
  var CW = 64, CH = 32, CN = CW * CH, cc = new Int16Array(N), sig = new Float32Array(CN), cnt = new Float32Array(CN), HZ = W.hazards || {}, x, y, i;
  for (i = 0; i < N; i++) { y = (i / Wd) | 0; x = i - y * Wd; var c = Math.min(CH - 1, (y * CH / H) | 0) * CW + Math.min(CW - 1, (x * CW / Wd) | 0); cc[i] = c; if (W.elev[i] > 0 || !P.hasOceans) { cnt[c]++; sig[c] += 0.06 + 0.35 * (HZ.drought ? HZ.drought[i] : 0.15) + 0.1 * (W.precipAnn[i] < 500 ? 1 : 0) + 0.05 * (W.distSea[i] > 1500 ? 1 : 0); } }
  for (i = 0; i < CN; i++) sig[i] = cnt[i] ? WM.clamp(sig[i] / cnt[i], 0.07, 0.32) : 0.1;
  Z.cc = cc; Z.anom = new Float32Array(CN); Z.fWorst = new Float32Array(CN).fill(1); Z.fMean = new Float32Array(CN).fill(1); Z.worstKind = new Uint8Array(CN);
  Z.nextFaithId = 0;

  Z.say = function (year, cell, text, extra) { var e = { year: year, text: text }; if (cell !== undefined && cell >= 0) e.cell = cell; if (extra) for (var k in extra) e[k] = extra[k]; S.log.push(e); return e; };
  Z.first = function (key) { if (Z.firsts[key]) return false; Z.firsts[key] = true; return true; };
  Z.cname = function (cu) { var c = cultures[Math.max(0, cu)]; return c ? c.lang.name() : WM.Perilous.placeName(rng); };
  Z.within = function (cell, R, fn) { var cy = (cell / Wd) | 0, cx = cell - cy * Wd; for (var yy = cy - R; yy <= cy + R; yy++) { if (yy < 0 || yy >= H) continue; for (var xx = cx - R; xx <= cx + R; xx++) fn(g.idx(xx, yy), Math.max(Math.abs(yy - cy), Math.abs(xx - cx))); } };
  Z.sName = function (id) { var s = Z.set[id]; return s ? s.name : 'the frontier'; };
  Z.pol = function (id) { return id >= 0 ? polities[id] : null; };

  /* ---------- faiths ---------- */
  Z.newFaith = function (cell, year, kind, cu, label) {
    var K = WM.Settle.FAITH_KINDS[kind] || WM.Settle.FAITH_KINDS.ancestral, nm = Z.cname(cu), form = rng.pick(['The Faith of {X}', 'The Way of {X}', '{X} Communion', 'The {X} Rite', 'Children of {X}', 'The {X} Covenant']);
    var f = { id: Z.faiths.length, name: label || form.replace('{X}', nm), kind: kind, k: K, founded: year, origin: cell, culture: cu, holy: -1, parent: -1, adherents: 0, settlements: 0 };
    Z.faiths.push(f); return f;
  };
  Z.faithFor = function (patronK, cu, cell, year) {
    var kind = { sect: 'covenant', power: 'state', corp: 'creed', despised: 'covenant', exile: 'ancestral', explorer: 'wayfarer', institute: 'rational', alien: 'xeno' }[patronK] || 'ancestral';
    return Z.newFaith(cell, year, kind, cu);
  };

  /* ---------- settlements ---------- */
  Z.found = function (cell, year, cu, faith, pop0, opts) {
    opts = opts || {};
    var s = { id: Z.set.length, name: Z.cname(cu), cell: cell, cult: cu, faith: faith, owner: owner[cell], founded: year, urb: pop0 || 0, rural: 0, wealth: 0, income: 0, trade: 0, tech: X.TL(), unrest: 0.1, inst: {}, hist: [], alive: true, peak: 0, lode: X.ore[cell] > 0 ? 1 : 0, immune: {}, infected: -1, flags: {} };
    s.flags.coast = !!X.coast[cell]; s.flags.river = W.river[cell] > 0; s.flags.port = !!(X.coast[cell] || (W.navigable && W.navigable[cell] > 0)); s.flags.mine = X.ore[cell] > 0; s.flags.capital = false;
    s.site = !!opts.site; s.purpose = opts.purpose || ''; s.tradeIncome = 0;
    Z.set.push(s); Z.at[cell] = s.id; if (faith >= 0 && Z.faiths[faith] && Z.faiths[faith].holy < 0) Z.faiths[faith].holy = s.id;
    return s;
  };
  Z.living = function () { return Z.set.filter(function (s) { return s.alive; }); };
  Z.maxSettlements = function (total) { return Math.max(1, Math.min(Math.round(10 + 14 * Math.log10(X.simTarget + 10)), 170, Math.round(total / 25))); };
  // new towns grow where the people are: local maxima of cell population, spaced apart, owned by whoever holds the ground
  Z.spawn = function (year, total) {
    var live = Z.living(), cap = Z.maxSettlements(total), made = 0, populated = 0, sum = 0, i2, k;
    if (live.length >= cap) return;
    for (i2 = 0; i2 < N; i2++) if (S.pop[i2] > 0) { populated++; sum += S.pop[i2]; }
    var thr = Math.max(30, 1.0 * sum / Math.max(1, populated)), pop = S.pop, cand = [];
    for (i2 = 0; i2 < N; i2++) {
      if (pop[i2] < thr || Z.at[i2] >= 0) continue; var best = true;
      for (k = 0; k < 8; k++) { var j = g.nbr[i2 * 8 + k]; if (j >= 0 && (pop[j] > pop[i2] || Z.at[j] >= 0)) { best = false; break; } }
      if (best) cand.push(i2);
    }
    cand.sort(function (a, b) { return pop[b] - pop[a]; });
    for (var n = 0; n < cand.length && made < 6 && live.length + made < cap; n++) {
      var cl = cand[n], near = false; for (k = 0; k < live.length; k++) if (g.gc(live[k].cell, cl) < 1.9 * cellKm) { near = true; break; }
      if (near) continue;
      var nearest = null, nd = 1e9; live.forEach(function (s) { var d = g.gc(s.cell, cl); if (d < nd) { nd = d; nearest = s; } });
      var cu = cult[cl] >= 0 ? cult[cl] : (nearest ? nearest.cult : 0), fa = nearest && nd < 1500 ? nearest.faith : (Z.faiths[0] ? Z.faiths[0].id : -1);
      Z.found(cl, year, cu, fa, 0, {}); made++;
    }
  };

  /* ---------- catchments: each populated cell belongs to its nearest town within a few cells ---------- */
  Z.catchments = function () {
    Z.catchId.fill(-1); var best = {}, live = Z.living();
    live.forEach(function (s) { s.rural = 0; var R = s.urb > 4000 ? 4 : s.urb > 800 ? 3 : 2; Z.within(s.cell, R, function (c, d) { if (S.pop[c] <= 0) return; var key = c, prev = best[key]; if (prev === undefined || d < prev.d || (d === prev.d && s.urb > Z.set[prev.id].urb)) best[key] = { id: s.id, d: d }; }); });
    Object.keys(best).forEach(function (c) { var b = best[c]; Z.catchId[+c] = b.id; });
  };

  /* ---------- weather and harvest ---------- */
  Z.weather = function (year, dt) {
    var worst = Z.fWorst, mean = Z.fMean, k, yr, a = Z.anom, rho = 0.45; worst.fill(9); mean.fill(0);
    for (yr = 0; yr < dt; yr++) {
      var raw = new Float32Array(CN); for (k = 0; k < CN; k++) raw[k] = rng.normal();
      var sm = new Float32Array(CN); // blur twice so droughts are regional, not cell-sized
      for (var pass = 0; pass < 2; pass++) { for (k = 0; k < CN; k++) { var cy = (k / CW) | 0, cx = k - cy * CW, s2 = raw[k] * 2, nn = 2; if (cy > 0) { s2 += raw[k - CW]; nn++; } if (cy < CH - 1) { s2 += raw[k + CW]; nn++; } s2 += raw[cy * CW + (cx + 1) % CW] + raw[cy * CW + (cx + CW - 1) % CW]; nn += 2; sm[k] = s2 / nn * 1.55; } raw.set(sm); }
      for (k = 0; k < CN; k++) { a[k] = rho * a[k] + Math.sqrt(1 - rho * rho) * sig[k] * raw[k]; var f = WM.clamp(1 + a[k], 0.2, 1.35); mean[k] += f / dt; if (f < worst[k]) { worst[k] = f; Z.worstKind[k] = a[k] < 0 ? 0 : 1; } }
    }
    for (k = 0; k < CN; k++) if (worst[k] > 5) worst[k] = 1;
  };
  // the buffer a place has against a bad year: technology, the nearest town's granary and trade
  Z.buffers = function (TL) {
    var tlN = WM.smooth(0, 4, TL), pop = S.pop, i2;
    for (i2 = 0; i2 < N; i2++) { if (pop[i2] <= 0) continue; var s = Z.catchId[i2] >= 0 ? Z.set[Z.catchId[i2]] : null; Z.buf[i2] = 1 + 0.25 * tlN + (s ? 0.3 * (s.inst.granary ? 1 : 0) + 0.25 * s.trade + 0.1 * (s.inst.market ? 1 : 0) : 0) + (X.dev[i2] * 0.15); }
  };
  Z.famine = function (year, dt, total) {
    var pop = S.pop, fw = Z.fWorst, i2, loss = new Float64Array(CN), tot = new Float64Array(CN), stress = Z.stress; stress.fill(0);
    for (i2 = 0; i2 < N; i2++) {
      if (pop[i2] < 20) continue; var c = cc[i2], fe = fw[c] * Z.buf[i2];
      tot[c] += pop[i2]; if (fe >= 0.64) continue;
      var L = Math.min(0.4, (0.64 - fe) * 0.9); stress[i2] = L; loss[c] += pop[i2] * L; pop[i2] *= 1 - L;
    }
    for (var pass = 0; pass < 2; pass++) { // report at most the two worst-hit regions
      var bc = -1, bl = 0; for (var k = 0; k < CN; k++) if (loss[k] > bl) { bl = loss[k]; bc = k; }
      if (bc < 0 || bl < Math.max(30, total * 0.004) || bl / Math.max(1, tot[bc]) < 0.04) break;
      Z.deaths.famine += bl; var cell = -1, bp = 0; for (i2 = 0; i2 < N; i2++) if (cc[i2] === bc && stress[i2] > 0 && pop[i2] > bp) { bp = pop[i2]; cell = i2; }
      var share = bl / Math.max(1, tot[bc]), cause = Z.worstKind[bc] ? 'floods that drowned the fields' : (W.tempAnn[cell >= 0 ? cell : 0] < 6 ? 'killing frosts and a short summer' : 'years of failed rains');
      if (X.atWarNear && X.atWarNear(cell)) cause += ' and an army eating the countryside';
      if (cell >= 0) { Z.say(year, cell, 'FAMINE: ' + cause + ' leave the country around ' + X.nameNear(cell) + ' short of grain. About ' + Math.round(share * 100) + '% of the people there starve or flee' + (share > 0.2 ? '; whole villages are left empty.' : '.'), { disaster: true, famine: true }); Z.set.forEach(function (s) { if (s.alive && Z.catchId[s.cell] === s.id && cc[s.cell] === bc) { s.unrest = Math.min(1, s.unrest + 0.3); s.famineYear = year; } }); }
      loss[bc] = 0;
    }
  };

  /* ---------- economy of the towns ---------- */
  Z.economy = function (year, dt, TL, total) {
    var pop = S.pop, live = Z.living(), tlN = WM.smooth(0, 4, TL), urbBase = 0.1 + 0.12 * TL;
    live.forEach(function (s) {
      var cp = pop[s.cell] || 0; s.tech = WM.clamp(TL + (s.inst.school ? 0.25 : 0) + (s.inst.univ ? 0.35 : 0) + 0.3 * s.trade - 0.35 * (1 - s.trade) * (s.flags.port ? 0 : 1) - (S.isolated ? 0.3 : 0), 0, 5.2);
      var uf = WM.clamp(urbBase + 0.35 * s.trade + 0.05 * (s.inst.market ? 1 : 0), 0.08, 0.88);
      s.urb = cp * uf; if (s.urb > s.peak) s.peak = s.urb;
      var workers = s.urb * 0.3, I = 0.02 * s.rural * (0.55 + 0.35 * WM.clamp(W.fertility[s.cell] + 0.2, 0, 1.2)) * (0.6 + 0.5 * tlN);
      if (s.lode > 0.02) { I += (X.ore[s.cell] / 100) * workers * 0.35; s.lode = Math.max(0, s.lode - workers * dt * (0.5 + tlN) / (40000 * (0.5 + X.ore[s.cell] / 100))); } // a lode holds about forty thousand worker-years
      I += 0.015 * s.urb * (0.6 + 0.7 * tlN) * (0.5 + s.trade) + s.tradeIncome; s.tradeIncome = 0;
      var pl = Z.pol(s.owner), tau = pl ? (WM.Settle.TAX[pl.gov] || 0.15) * (pl.warTax || 1) : 0, tax = I * tau;
      if (pl) { pl.revenue = (pl.revenue || 0) + tax * dt; }
      s.income = I - tax; s.wealth = Math.max(0, s.wealth * Math.pow(0.97, dt) + (s.income - 0.012 * s.urb) * dt);
      s.taxBurden = tau;
      // a worked-out lode ends the boom
      if (s.flags.mine && s.lode <= 0.02 && !s.playedOut && s.urb > 300) { s.playedOut = true; Z.say(year, s.cell, 'The lode at ' + s.name + ' plays out. The mine-owners leave first, and the town that grew around the diggings must find another living.', { bust: true }); s.flags.mine = false; }
      // institutions, when wealth and size allow
      WM.Settle.INST.forEach(function (I2) {
        if (s.inst[I2.k] || TL < I2.tl - 0.2 || s.urb < I2.pop || (I2.needs && !s.flags[I2.needs])) return;
        if (I2.k === 'walls' && !(Z.warRisk(s) > 0.15 || s.urb > 6000)) return;
        var cost = I2.cost * 30 * Math.sqrt(s.urb);
        if (s.wealth >= cost) {
          s.wealth -= cost; s.inst[I2.k] = year;
          var worldFirst = Z.first('inst|' + I2.k), capFirst = pl && pl.capital === s.cell && Z.first('instcap|' + I2.k + '|' + pl.id);
          if (I2.cost >= 2 && ((worldFirst && s.urb > 1500) || capFirst)) Z.say(year, s.cell, s.name + ' ' + (I2.k === 'walls' ? 'raises walls' : I2.k === 'univ' ? 'founds a university' : I2.k === 'starport' ? 'opens a starport' : 'builds a ' + I2.n) + (worldFirst ? ', the first in the land' : '') + (pl ? ' under the ' + pl.name + '.' : '.'), { institution: true });
        }
      });
    });
    // wealth and trade lift a town's carrying capacity; harbours and ore camps most of all
    var urbF = X.urbF();
    for (var i2 = 0; i2 < N; i2++) if (Z.at[i2] < 0 && Z.kmul[i2] !== 1 + X.urb[i2] * urbF) Z.kmul[i2] = 1 + X.urb[i2] * urbF;
    live.forEach(function (s) { Z.kmul[s.cell] = 1 + (X.urb[s.cell] + 1.6 * s.trade + (s.inst.granary ? 0.25 : 0) + (s.inst.port ? 0.4 : 0) + (s.inst.foundry ? 0.3 : 0)) * urbF; });
  };
  Z.warRisk = function (s) { var p = Z.pol(s.owner); return p && p.atWar ? 0.5 : (S.war || 0) * 0.1 + 0.05; };

  /* ---------- trade ---------- */
  Z.trade = function (year, dt, TL) {
    var live = Z.living().filter(function (s) { return s.urb > 120; }).sort(function (a, b) { return b.urb - a.urb; }).slice(0, 48), seaTL = TL >= 0.3;
    var flow = {}, sums = new Float64Array(Z.set.length), maxS = 1e-9;
    Object.keys(Z.links).forEach(function (k) { Z.links[k].v *= 0.85; }); // links that are not refreshed this step fade
    for (var a = 0; a < live.length; a++) for (var b = a + 1; b < live.length; b++) {
      var A = live[a], B = live[b], d = g.gc(A.cell, B.cell), pa = Z.pol(A.owner), pb = Z.pol(B.owner);
      var both = A.flags.port && B.flags.port, reach = (600 + 450 * TL) * (both && seaTL ? 3.5 + TL : 1) * (A.flags.river && B.flags.river ? 1.3 : 1); if (d > reach) continue;
      var f = Math.sqrt(A.urb * B.urb) / (1 + Math.pow(d / 350, 1.4)) * (both && seaTL ? 2.6 : 1) * (A.flags.river && B.flags.river ? 1.4 : 1) * (0.7 + 0.3 * ((A.inst.market ? 1 : 0) + (B.inst.market ? 1 : 0)) / 2 + 0.2);
      if (pa && pb && pa !== pb && (pa.warWith && pa.warWith[pb.id])) f *= 0.05;
      flow[a + '|' + b] = f; sums[A.id] += f; sums[B.id] += f;
    }
    live.forEach(function (s) { if (sums[s.id] > maxS) maxS = sums[s.id]; });
    Object.keys(flow).forEach(function (k) { var ab = k.split('|'), A = live[+ab[0]], B = live[+ab[1]], key = A.id + '|' + B.id, f = flow[k] / maxS;
      var prev = Z.links[key] || { a: A.id, b: B.id, v: 0, sea: A.flags.port && B.flags.port }; prev.v = prev.v * 0.6 + f * 0.4; Z.links[key] = prev;
      A.tradeIncome = (A.tradeIncome || 0) + f * 0.4 * (A.urb + B.urb) * 0.01; B.tradeIncome = (B.tradeIncome || 0) + f * 0.4 * (A.urb + B.urb) * 0.01; });
    var tot = new Float64Array(Z.set.length); Object.keys(Z.links).forEach(function (k) { var l = Z.links[k]; if (l.v < 0.002) { delete Z.links[k]; return; } tot[l.a] += l.v; tot[l.b] += l.v; });
    Z.set.forEach(function (s) { s.trade = s.alive ? WM.clamp(Math.sqrt(tot[s.id]) * 0.9, 0, 1) : 0; });
  };
  Z.partners = function (s) { var out = []; Object.keys(Z.links).forEach(function (k) { var l = Z.links[k]; if (l.a === s.id) out.push([l.b, l.v]); else if (l.b === s.id) out.push([l.a, l.v]); }); return out; };

  /* ---------- disease ---------- */
  Z.disease = function (year, dt, TL, supplied, total) {
    var live = Z.living(), med = WM.smooth(1.5, 4, TL), hostile = (P.biosphere === 'immiscible' || P.hostileBio) ? 1.6 : 1;
    // introduction: ships bring it in; the tropics and wet lowlands breed it
    var meanTrade = live.length ? live.reduce(function (a, s) { return a + s.trade; }, 0) / live.length : 0, rate = 0.014 * (supplied ? 1 : 0.35) * hostile * (1 + 2 * meanTrade) * (live.length > 2 ? 1 : 0.3);
    if (live.length && rng() < 1 - Math.pow(1 - rate, dt)) {
      var ports = live.filter(function (s) { return s.flags.port; }), pool = ports.length && rng() < 0.7 ? ports : live, origin = pool.sort(function (a, b) { return b.urb * (1 + b.trade) - a.urb * (1 + a.trade); })[Math.floor(Math.pow(rng(), 2) * Math.min(pool.length, 6))];
      if (origin && origin.infected < 0) { var name = rng.pick(WM.Settle.FEVERS), epi = { id: Z.epis.length, name: name, year: year, origin: origin.id, vir: rng.range(0.03, 0.17), rr: rng.range(0.35, 0.9), immun: rng.int(25, 60), infected: [origin.id], hit: [origin.id], deaths: 0, ended: false, spread: 0 };
        Z.epis.push(epi); origin.infected = epi.id; Z.say(year, origin.cell, 'PLAGUE: ' + name + ' breaks out at ' + origin.name + (origin.flags.port ? ', brought in from the harbour' : '') + '. It follows the roads and sea-lanes.', { disaster: true, epidemic: epi.id }); }
    }
    Z.epis.forEach(function (epi) {
      if (epi.ended) return;
      var now = epi.infected.slice(), next = [];
      now.forEach(function (id) {
        var s = Z.set[id]; if (!s.alive) return;
        var dens = WM.clamp(s.urb / 40000, 0.1, 1), mort = epi.vir * (0.4 + 0.6 * dens) * (1 - 0.65 * med) * (s.inst.hospital ? 0.7 : 1), pr = S.pop;
        var lost = 0; Z.within(s.cell, 3, function (c, d) { if (pr[c] <= 0) return; var mine = c === s.cell || Z.catchId[c] === s.id; if (!mine) return; var m = mort * (c === s.cell ? 1 : 0.55), l = pr[c] * m; pr[c] -= l; lost += l; });
        epi.deaths += lost; Z.deaths.plague += lost; s.unrest = Math.min(1, s.unrest + 0.2); s.immune[epi.id] = year + epi.immun; s.infected = -1;
        // spread: along trade links, to near neighbours; quarantine helps with technology
        var quarantine = TL >= 1.5 ? 0.5 : 1;
        Z.partners(s).concat(Z.set.filter(function (q) { return q.alive && q.id !== s.id && g.gc(q.cell, s.cell) < 2.4 * cellKm; }).map(function (q) { return [q.id, 0.5]; })).forEach(function (pq) {
          var q = Z.set[pq[0]]; if (!q.alive || (q.immune[epi.id] || 0) > year || q.infected >= 0) return;
          if (rng() < WM.clamp(epi.rr * (0.25 + pq[1]) * quarantine, 0, 0.9)) { q.infected = epi.id; next.push(q.id); epi.hit.push(q.id); epi.spread++; }
        });
      });
      epi.infected = next;
      if (!next.length) { epi.ended = true; epi.yearEnd = year; var hit = epi.hit.length; if (hit >= 3 || epi.deaths > total * 0.01) Z.say(year, Z.set[epi.origin].cell, name2(epi) + ' burns out after reaching ' + hit + ' settlement' + (hit > 1 ? 's' : '') + (epi.deaths > total * 0.03 ? ', and has killed one person in ' + Math.max(2, Math.round(total / Math.max(1, epi.deaths))) + ' in the world.' : '.'), { disaster: true, epidemic: epi.id }); }
    });
    function name2(e) { return e.name.charAt(0).toUpperCase() + e.name.slice(1); }
  };

  /* ---------- faith ---------- */
  Z.faith = function (year, dt, TL) {
    var live = Z.living(), cnt = {};
    // spread along trade, and the pressure of the state church
    Object.keys(Z.links).forEach(function (k) {
      var l = Z.links[k], A = Z.set[l.a], B = Z.set[l.b]; if (!A.alive || !B.alive || A.faith === B.faith) return;
      var FA = Z.faiths[A.faith], FB = Z.faiths[B.faith]; if (!FA || !FB) return;
      var pa = 0.04 * l.v * FA.k.spread * FA.k.zeal * (1 + 0.5 * WM.clamp(A.wealth / (B.wealth + 1), 0, 2)) * dt / 5, pb = 0.04 * l.v * FB.k.spread * FB.k.zeal * (1 + 0.5 * WM.clamp(B.wealth / (A.wealth + 1), 0, 2)) * dt / 5;
      if (rng() < pa) B.faith = A.faith; else if (rng() < pb) A.faith = B.faith;
    });
    polities.forEach(function (p) {
      if (!p.alive) return; var cap = Z.set[Z.at[p.capital]]; if (!cap) return;
      live.forEach(function (s) { if (s.owner === p.id && s.faith !== cap.faith && rng() < 0.025 * dt / 5) { var old = Z.faiths[s.faith]; s.faith = cap.faith; s.unrest = Math.min(1, s.unrest + 0.08); if (old && Z.set.filter(function (q) { return q.alive && q.faith === old.id; }).length === 0 && Z.first('extinct' + old.id)) Z.say(year, s.cell, old.name + ' dies out with the conversion of ' + s.name + ', its last stronghold.', {}); } });
    });
    live.forEach(function (s) { cnt[s.faith] = (cnt[s.faith] || 0) + 1; });
    // schism in a large, old faith; prophets where people are restless
    Z.faiths.forEach(function (f) {
      f.settlements = cnt[f.id] || 0;
      if (f.settlements >= 6 && year - f.founded > 40 && rng() < 0.03 * dt / 5) {
        var cand = live.filter(function (s) { return s.faith === f.id && Z.set[Z.at[(Z.pol(s.owner) || {}).capital]] !== s; }).sort(function (a, b) { return b.unrest - a.unrest; })[0];
        if (cand) { var nf = Z.newFaith(cand.cell, year, f.kind, cand.cult, rng.pick(['Reformed ', 'Orthodox ', 'The Pure ', 'Free ']) + f.name.replace(/^The /, '')); nf.parent = f.id; nf.holy = cand.id; live.filter(function (q) { return q.faith === f.id && g.gc(q.cell, cand.cell) < 1200 && rng() < 0.7; }).forEach(function (q) { q.faith = nf.id; }); Z.say(year, cand.cell, 'SCHISM: a dispute over doctrine splits ' + f.name + '. The breakaway ' + nf.name + ' takes root at ' + cand.name + ' and its neighbours.', { faith: nf.id }); }
      }
    });
    if (rng() < 0.012 * dt / 5 && live.length > 3) {
      var rest = live.slice().sort(function (a, b) { return b.unrest - a.unrest; })[0];
      if (rest && rest.unrest > 0.35) { var kind = rng.pick(['covenant', 'covenant', 'mystery', 'rational']), pf = Z.newFaith(rest.cell, year, kind, rest.cult); rest.faith = pf.id; pf.holy = rest.id;
        Z.say(year, rest.cell, 'A PROPHET arises at ' + rest.name + ' preaching ' + pf.name + ', and the poor and the angry gather to hear.', { faith: pf.id }); }
    }
  };

  /* ---------- states ---------- */
  Z.polStat = function (p) { if (p.treasury === undefined) { p.treasury = 0; p.stab = 0.6; p.army = 0; p.rulers = []; p.revenue = 0; p.warTax = 1; p.legit = 0.6; p.warWith = {}; p.grudge = {}; p.lastRuler = p.founded; } return p; };
  Z.newRuler = function (p, year, why) {
    var cu = cultures[Math.max(0, p.culture)], t = WM.Settle.TITLE[p.gov], fem = rng() < 0.5, nm = cu.lang.name();
    var prev = p.rulers[p.rulers.length - 1]; if (prev && !prev.to) prev.to = year;
    var r = { name: (t ? t[fem ? 1 : 0] + ' ' : '') + nm + (p.rulers.filter(function (x) { return x.base === nm; }).length ? ' ' + ['II', 'III', 'IV', 'V'][Math.min(3, p.rulers.filter(function (x) { return x.base === nm; }).length - 1)] : ''), base: nm, from: year, to: 0, why: why || 'succeeded' };
    p.rulers.push(r); return r;
  };
  Z.politics = function (year, dt, TL, total) {
    var pop = S.pop, live = Z.living(), pols = polities.filter(function (p) { return p.alive; }), adj = {}, pp = {}, k, i2;
    pols.forEach(function (p) { Z.polStat(p); pp[p.id] = 0; p.revenue = p.revenue || 0; if (!p.rulers.length) Z.newRuler(p, p.founded, 'founder'); });
    for (i2 = 0; i2 < N; i2++) { var o = owner[i2]; if (o < 0 || pop[i2] <= 0) continue; pp[o] = (pp[o] || 0) + pop[i2]; for (k = 0; k < 4; k++) { var j = g.nbr[i2 * 8 + k]; if (j < 0) continue; var o2 = owner[j]; if (o2 >= 0 && o2 !== o) { var key = Math.min(o, o2) + ':' + Math.max(o, o2); adj[key] = (adj[key] || 0) + 1; } } }
    // states that meet only across water still have dealings: trade links between their towns count as contact
    Object.keys(Z.links).forEach(function (lk) { var l = Z.links[lk], sa = Z.set[l.a], sb = Z.set[l.b]; if (!sa.alive || !sb.alive || sa.owner < 0 || sb.owner < 0 || sa.owner === sb.owner || l.v < 0.03) return; var key = Math.min(sa.owner, sb.owner) + ':' + Math.max(sa.owner, sb.owner); if (!adj[key]) adj[key] = 3; });
    pols.forEach(function (p) {
      p.popNow2 = pp[p.id] || 0; var ethos = (cultures[Math.max(0, p.culture)] || {}).ethos;
      p.army = Math.sqrt(p.popNow2 + 1) * (0.3 + 0.5 * TL) * ((WM.Society && WM.Society.MIL_GOV[p.gov]) || 1) * (ethos === 'martial' ? 1.25 : 1) * (0.6 + 0.4 * Math.min(1, (p.treasury + p.revenue) / (p.popNow2 * 0.3 + 1)));
      p.treasury = WM.clamp(p.treasury * 0.98 + p.revenue - p.army * 0.02 * dt * (p.atWar ? 3 : 1) * 5, -p.popNow2, p.popNow2 * 2); p.revenue = 0;
      // legitimacy and stability drift with how the state is doing
      var famine = 0, cnt = 0; live.forEach(function (s) { if (s.owner === p.id) { famine += s.unrest; cnt++; } });
      var unrestMean = cnt ? famine / cnt : 0, target = 0.7 - 0.5 * unrestMean + (p.atWar ? -0.05 : 0) + (WM.Society && WM.Society.STAB_GOV[p.gov] || 0) + (p.courtStab || 0) * 0.5;
      p.stab = WM.clamp(p.stab + (target - p.stab) * 0.35, 0.05, 0.98); p.unrestMean = unrestMean;
      p.warTax = p.atWar ? 1.4 : 1;
      // succession
      var rl = p.rulers[p.rulers.length - 1], age = year - rl.from;
      if (rng() < 1 - Math.pow(1 - 1 / Math.max(12, 26 - 3 * Math.log10(p.popNow2 + 10)), dt) && age >= 5) {
        var dis = rng() < (WM.Settle.DISPUTE[p.gov] || 0.08) * (1.4 - p.stab);
        var nr = Z.newRuler(p, year, dis ? 'disputed succession' : 'succeeded');
        if (dis) { p.stab = Math.max(0.05, p.stab - 0.25); live.forEach(function (s) { if (s.owner === p.id) s.unrest = Math.min(1, s.unrest + 0.1); }); Z.say(year, p.capital, 'SUCCESSION CRISIS in the ' + p.name + ': on the death of ' + rl.name + ' rival claimants take the field, and ' + nr.name + ' prevails only after a bitter struggle.', { politics: true }); }
        else if (p.rulers.length % 7 === 0 || (rl.to === 0 && year - rl.from >= 45)) Z.say(year, p.capital, nr.name + ' succeeds ' + rl.name + (year - rl.from >= 30 ? ', after a reign of ' + (year - rl.from) + ' years,' : '') + ' as ruler of the ' + p.name + ' (' + p.gov.toLowerCase() + ').', { politics: true });
      }
    });
    // unrest ripens into revolt
    live.forEach(function (s) {
      var p = Z.pol(s.owner), cap = p && Z.at[p.capital] >= 0 ? Z.set[Z.at[p.capital]] : null, diff = (cap && cap !== s) ? ((cap.faith !== s.faith ? 0.08 : 0) + (cap.cult !== s.cult ? 0.06 : 0)) : 0;
      var target = WM.clamp(0.1 + 0.55 * (s.famineYear && year - s.famineYear < 15 ? 1 : 0) * 0.5 + (s.taxBurden || 0.15) * 0.8 + diff * 2 - (s.inst.temple ? 0.07 : 0) - (s.inst.walls && p && p.atWar ? 0.03 : 0) + (p ? (1 - p.stab) * 0.35 : 0.2) + (s.infected >= 0 ? 0.1 : 0), 0, 1);
      s.unrest += (target - s.unrest) * 0.3;
      if (p && cap && cap !== s && s.unrest > 0.82 && s.urb > Math.max(150, total * 0.01) && rng() < 0.35 * dt / 5) Z.revolt(s, p, year);
    });
    // governments change under pressure
    pols.forEach(function (p) { if (rng() > 0.04 * dt / 5) return; var old = p.gov, next = null, cap = Z.set[Z.at[p.capital]], F = cap && Z.faiths[cap.faith];
      if (F && F.kind === 'covenant' && live.filter(function (s) { return s.owner === p.id; }).every(function (s) { return s.faith === cap.faith; }) && !/Theocracy|Psychic/.test(old) && p.popNow2 > 0) next = 'Theocracy';
      else if (p.stab < 0.3 && old !== 'Military junta' && old !== 'Autocracy') next = rng.pick(['Military junta', 'Autocracy']);
      else if (cap && cap.trade > 0.6 && p.stab > 0.55 && /Monarchy|Hereditary|Feudal|Viceregency|Bureaucracy/.test(old)) next = rng.pick(['Republic', 'City-state', 'Corporate oligarchy']);
      if (next && next !== old && !(P.gov && polities.indexOf(p) === 0)) { p.gov = next; p.name = rng.pick(WM.GOV_FORMS[next] || ['{X} ' + next]).replace('{X}', cultures[Math.max(0, p.culture)].lang.name()); Z.newRuler(p, year, 'new constitution');
        Z.say(year, p.capital, 'The ' + old.toLowerCase() + ' gives way: ' + (next === 'Theocracy' ? 'the temple eclipses the throne' : next === 'Military junta' || next === 'Autocracy' ? 'a strongman seizes power amid disorder' : 'the merchants of the capital win a new constitution') + '. The state is now the ' + p.name + '.', { politics: true }); } });
    Z.wars(year, dt, TL, adj, pp, pols, live, total);
  };
  Z.revolt = function (s, p, year) {
    var np = X.newPolity(s.cell, Math.max(0, s.cult), year, s.trade > 0.5 ? 'Republic' : rng.pick(['Military junta', 'Mayoralty', 'Theocracy', 'Monarchy'])); Z.polStat(np); np.revolted = p.id; Z.newRuler(np, year, 'founder');
    owner[s.cell] = np.id; Z.within(s.cell, 2, function (c, d) { if (owner[c] === p.id && Z.catchId[c] === s.id) owner[c] = np.id; }); s.owner = np.id; s.unrest = 0.3; np.grudge[p.id] = 1; p.grudge[np.id] = 0.7;
    S.polities.forEach(function () {}); Z.say(year, s.cell, 'REVOLT: ' + s.name + ' rises against the ' + p.name + ' (' + rng.pick(['over taxes', 'in the famine', 'for its own faith', 'against the governor']) + ') and proclaims the ' + np.name + '.', { politics: true, revolt: true });
  };

  /* ---------- war ---------- */
  Z.hostility = function (A, B, n, adjN) {
    var ca = Z.set[Z.at[A.capital]], cb = Z.set[Z.at[B.capital]], fa = ca ? Z.faiths[ca.faith] : null, hs = 0.08, cause = 'a border dispute';
    var ethA = (cultures[Math.max(0, A.culture)] || {}).ethos, g1 = (A.grudge && A.grudge[B.id]) || 0;
    if (ca && cb && ca.faith !== cb.faith) { hs += 0.1 * (fa ? fa.k.zeal : 0.5); cause = fa && fa.k.zeal > 0.9 ? 'a holy war against the ' + Z.faiths[cb.faith].name : 'a dispute between faiths'; }
    if (g1 > 0.2) { hs += 0.22 * g1; cause = A.revolted === B.id ? 'the reconquest of a rebel province' : 'an old grievance'; }
    if (A.army > B.army * 1.5) { hs += 0.12; if (!g1 && !(ca && cb && ca.faith !== cb.faith)) cause = 'the taking of a weaker neighbour’s land'; }
    if (A.army < B.army * 0.55) hs -= 0.15;
    if (ethA === 'martial') hs += 0.07; if (ethA === 'mercantile') hs -= 0.05;
    var link = 0; Object.keys(Z.links).forEach(function (k) { var l = Z.links[k], sa = Z.set[l.a], sb = Z.set[l.b]; if ((sa.owner === A.id && sb.owner === B.id) || (sa.owner === B.id && sb.owner === A.id)) link += l.v; });
    if (link > 0.3) { hs -= 0.1 * Math.min(1.5, link); } else if (link < 0.05 && A.army > B.army) { hs += 0.03; }
    hs += (S.war || 0) * 0.04 + (A.stab < 0.35 ? 0.08 : 0); // a shaky regime looks for a war
    return { p: WM.clamp(hs * (adjN > 6 ? 1 : 0.7), 0, 0.5), cause: cause };
  };
  Z.wars = function (year, dt, TL, adj, pp, pols, live, total) {
    var warsNow = Z.wars.active || (Z.wars.active = []);
    // declarations
    Object.keys(adj).forEach(function (key) {
      var ab = key.split(':').map(Number), A = polities[ab[0]], B = polities[ab[1]]; if (!A || !B || !A.alive || !B.alive || A.warWith[B.id] || (Z.truce[key] && Z.truce[key] > year)) return;
      var first = rng() < 0.5 ? A : B, second = first === A ? B : A, h = Z.hostility(first, second, 0, adj[key]);
      if (rng() < h.p * dt / 5 * 0.5) {
        var w = { id: Z.nextId++, a: first.id, b: second.id, start: year, cause: h.cause, steps: 0, dur: rng.int(1, 4), captured: [], casualties: 0, name: '' };
        w.name = rng.pick(['War of the ', 'The ', 'The Long ', 'The Bitter ', 'The Grey ']) + rng.pick(['Rivers', 'Crowns', 'Salt', 'Iron', 'Succession', 'Passes', 'Ash', 'Harvest', 'Lanterns', 'Two Faiths', 'Marches', 'Borders']) + (rng() < 0.5 ? ' War' : '');
        first.warWith[second.id] = w.id; second.warWith[first.id] = w.id; first.atWar = true; second.atWar = true; warsNow.push(w);
        Z.say(year, first.capital, 'WAR: the ' + first.name + ' goes to war with the ' + second.name + ' over ' + h.cause + '. (' + w.name + ')', { war: w.id, politics: true });
      }
    });
    // battles, sieges, endings
    warsNow.slice().forEach(function (w) {
      var A = polities[w.a], B = polities[w.b]; if (!A.alive || !B.alive) { end(w, 'collapse'); return; }
      w.steps++; var sa = A.army * rng.range(0.7, 1.3), sb = B.army * rng.range(0.7, 1.3), ratio = sa / Math.max(1e-6, sb);
      // devastation along the front
      var frontLoss = 0; live.forEach(function (s) { if ((s.owner === A.id || s.owner === B.id)) { var other = s.owner === A.id ? B : A, near = (s.flags.port && Z.set.some(function (q) { return q.alive && q.flags.port && q.owner === other.id; })) || Z.set.some(function (q) { return q.alive && q.owner === other.id && g.gc(q.cell, s.cell) < 3.4 * cellKm; }); if (near) { var c = S.pop[s.cell], l = c * rng.range(0.01, 0.05); S.pop[s.cell] -= l; frontLoss += l; s.unrest = Math.min(1, s.unrest + 0.08); } } });
      w.casualties += frontLoss; Z.deaths.war += frontLoss;
      // sieges
      var attacker = ratio >= 1 ? A : B, defender = attacker === A ? B : A, str = attacker === A ? ratio : 1 / ratio;
      var targets = live.filter(function (s) { return s.owner === defender.id; }).map(function (s) { var cap = Z.set[Z.at[attacker.capital]]; return { s: s, d: cap ? g.gc(cap.cell, s.cell) : 0 }; }).sort(function (x, y) { return x.d - y.d; });
      if (targets.length && rng() < WM.clamp(0.3 * str, 0.05, 0.85)) {
        var t = targets[Math.min(targets.length - 1, Math.floor(rng() * Math.min(3, targets.length)))].s, isCap = defender.capital === t.cell, hold = (t.inst.walls ? 0.5 : 1) * (isCap ? 0.6 : 1);
        if (rng() < WM.clamp(0.4 * str * hold, 0.03, 0.8)) {
          S.pop[t.cell] *= 0.85; t.wealth = 0; t.owner = attacker.id; w.captured.push(t.id); Z.within(t.cell, 2, function (c) { if (owner[c] === defender.id && Z.catchId[c] === t.id) owner[c] = attacker.id; }); t.unrest = Math.min(1, t.unrest + 0.25);
          Z.say(year, t.cell, (isCap ? 'The capital falls: ' : '') + t.name + ' is ' + (t.inst.walls ? 'stormed despite its walls' : 'taken') + ' by the ' + attacker.name + ' in the ' + w.name + '.', { war: w.id });
          if (isCap) w.capitalTaken = defender.id;
        } else if (t.inst.walls && Z.first('siege|' + t.id)) Z.say(year, t.cell, t.name + ' holds out behind its walls against the army of the ' + attacker.name + '.', { war: w.id });
      }
      attacker.treasury -= attacker.army * 0.2; defender.treasury -= defender.army * 0.2;
      var broke = A.treasury < -A.popNow2 * 0.5 || B.treasury < -B.popNow2 * 0.5;
      if (w.capitalTaken !== undefined || w.steps >= w.dur || broke) end(w, w.capitalTaken !== undefined ? 'conquest' : broke ? 'exhaustion' : 'peace');
    });
    function end(w, how) {
      var A = polities[w.a], B = polities[w.b], key = Math.min(w.a, w.b) + ':' + Math.max(w.a, w.b), winner = w.capitalTaken === w.b ? A : w.capitalTaken === w.a ? B : (w.captured.length ? polities[Z.set[w.captured[0]].owner] : null);
      delete A.warWith[B.id]; delete B.warWith[A.id]; A.atWar = Object.keys(A.warWith).length > 0; B.atWar = Object.keys(B.warWith).length > 0; warsNow.splice(warsNow.indexOf(w), 1); Z.truce[key] = year + rng.int(15, 35);
      var rec = { year: w.start, end: year, name: w.name, a: w.a, b: w.b, winner: winner ? winner.id : -1, decisive: how === 'conquest', cause: w.cause, captured: w.captured.length, outcome: how, casualtyShare: Math.round(100 * w.casualties / Math.max(1, (A.popNow2 || 0) + (B.popNow2 || 0)) * 10) / 10 };
      (W._wars = W._wars || []).push(rec);
      if (how === 'conquest' && winner) {
        var loser = winner === A ? B : A; loser.alive = false; loser.fell = year; loser.conqueredBy = winner.id;
        for (var q = 0; q < N; q++) if (owner[q] === loser.id) owner[q] = winner.id; Z.set.forEach(function (s) { if (s.owner === loser.id) { s.owner = winner.id; s.unrest = Math.min(1, s.unrest + 0.2); } });
        Z.say(year, loser.capital, w.name + ' ends with the fall of the ' + loser.name + ': the ' + winner.name + ' annexes its lands. (' + rec.casualtyShare + '% of the people of both states died in the war.)', { war: w.id, politics: true });
      } else if (winner && w.captured.length) { winner.grudge[(winner === A ? B : A).id] = 0; (winner === A ? B : A).grudge[winner.id] = 0.8; Z.say(year, winner.capital, w.name + ' ends in ' + how + ': the ' + winner.name + ' keeps ' + w.captured.length + ' captured town' + (w.captured.length > 1 ? 's' : '') + ' and the loser nurses a grudge.', { war: w.id }); }
      else { A.grudge[B.id] = (A.grudge[B.id] || 0) + 0.3; B.grudge[A.id] = (B.grudge[A.id] || 0) + 0.3; Z.say(year, A.capital, w.name + ' between the ' + A.name + ' and the ' + B.name + ' ends in ' + (how === 'exhaustion' ? 'mutual exhaustion' : rng.pick(['a bloody stalemate', 'a negotiated border', 'an uneasy truce'])) + '.', { war: w.id }); }
    }
  };

  /* ---------- the five-year step ---------- */
  Z.step = function (year, dt, TL, supplied, total) {
    cultures.forEach(Z.ethos);
    Z.weather(year, dt);
    Z.spawn(year, total); Z.catchments();
    Z.live = Z.living(); Z.live.forEach(function (s) { if (s.owner < 0 || !polities[s.owner] || !polities[s.owner].alive) s.owner = owner[s.cell]; });
    Z.rural(); Z.buffers(TL); Z.famine(year, dt, total);
    Z.trade(year, dt, TL); Z.economy(year, dt, TL, total);
    Z.disease(year, dt, TL, supplied, total);
    Z.faith(year, dt, TL);
    Z.politics(year, dt, TL, total);
    // towns whose people have gone are abandoned
    Z.living().forEach(function (s) { if (S.pop[s.cell] < Math.max(6, s.peak * 0.06) && year - s.founded > 12 && !s.site) { s.alive = false; Z.at[s.cell] = -1; if (s.peak > 150) { S.ruins.push({ cell: s.cell, name: s.name, abandoned: year, peak: s.peak, culture: s.cult, kind: s.playedOut ? 'mining ghost town' : 'abandoned town' }); Z.say(year, s.cell, s.name + ' is abandoned' + (s.playedOut ? ' after the lode failed' : (s.famineYear && year - s.famineYear < 20 ? ' after the famine' : '')) + '.', { ruin: true }); } } });
  };
  // helpers for the history loop
  Z.nearestName = function (c) { var best = null, bd = 1e9; Z.set.forEach(function (s) { if (!s.alive) return; var d = g.gc(s.cell, c); if (d < bd) { bd = d; best = s; } }); return best ? best.name : 'the frontier'; };
  Z.syncOwners = function () { Z.set.forEach(function (s) { if (s.alive && owner[s.cell] >= 0) s.owner = owner[s.cell]; }); Z.set.forEach(function (s) { s.flags.capital = false; }); polities.forEach(function (p) { if (p.alive && Z.at[p.capital] >= 0) Z.set[Z.at[p.capital]].flags.capital = true; }); };
  Z.cityList = function (max) { return Z.living().filter(function (s) { return S.pop[s.cell] > 0; }).sort(function (a, b) { return b.urb - a.urb; }).slice(0, max || 50).map(function (s) { return { cell: s.cell, pop: Math.max(1, s.urb), name: s.name, culture: s.cult, founded: s.founded }; }); };
  Z.rural = function () { Z.set.forEach(function (s) { s.rural = 0; }); for (var c = 0; c < N; c++) { var id = Z.catchId[c]; if (id >= 0 && S.pop[c] > 0) { var s = Z.set[id]; s.rural += S.pop[c] * (c === s.cell ? 0.3 : 1); } } };

  /* ---------- cultures get an ethos from the land they grew up in ---------- */
  Z.ethos = function (cu) { if (cu.ethos) return; var o = cu.origin, e = 'agrarian'; if (o >= 0) { if (X.coast[o]) e = 'mercantile'; else if (W.elev[o] > 900 || (W.orog && W.orog[o] > 0.5)) e = 'martial'; else if (W.precipAnn[o] < 500) e = 'pastoral'; else if (W.river[o] > 0) e = 'agrarian'; } cu.ethos = e; };

  /* ---------- hand-over to civ.js ---------- */
  Z.finish = function () {
    var live = Z.living(); Z.faiths.forEach(function (f) { f.adherents = 0; f.settlements = 0; });
    live.forEach(function (s) { var f = Z.faiths[s.faith]; if (f) { f.adherents += s.urb + s.rural; f.settlements++; } });
    S.settlements = Z.set; S.faiths = Z.faiths; S.epidemics = Z.epis; S.tradeLinks = Object.keys(Z.links).map(function (k) { return Z.links[k]; }); S.deaths = Z.deaths;
  };
  return Z;
};
