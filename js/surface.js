/* True-colour surface appearance for the Satellite view.
   Each pixel is built up the way a real surface would be seen from orbit:
   bare ground (bedrock and soil) → plant or microbial cover (pigment set by the biosphere and the star it grows under,
   amount set by productivity, seasons dimming it) → snow and ice → water (depth, temperature, plankton, brines) →
   human land use → atmospheric haze and starlight tint. */
'use strict';
(function () {
  WM.Surface = {};

  // bedrock and soil as they look in daylight (the geology layer's legend colours are not natural colours)
  WM.Surface.ROCK = [[58, 60, 64], [72, 72, 76], [176, 162, 150], [160, 150, 140], [120, 104, 92], [196, 184, 166], [70, 62, 58], [150, 146, 140],
    [140, 138, 134], [222, 218, 210], [92, 98, 88], [196, 150, 104], [120, 112, 100], [206, 200, 180], [236, 232, 220], [150, 128, 100], [160, 156, 148],
    [78, 92, 80], [70, 80, 64], [128, 124, 120]];
  WM.Surface.SOIL = [null, [120, 116, 108], [62, 50, 38], [150, 136, 118], [78, 66, 60], [168, 82, 50], [176, 116, 72], [150, 116, 80], [70, 56, 42],
    [96, 86, 74], [214, 186, 142], [184, 170, 146], [134, 120, 92], [134, 126, 120]];
  // what grows in each biome: [vegetation type, cover at full productivity]
  WM.Surface.VEG = { 5: ['tundra', 0.6], 6: ['conifer', 0.92], 7: ['conifer', 0.97], 8: ['broadleaf', 0.92], 9: ['grass', 0.8], 10: ['scrub', 0.6], 11: ['desert', 0.14],
    12: ['desert', 0.06], 13: ['savanna', 0.65], 14: ['tropdry', 0.88], 15: ['rain', 0.98], 16: ['alpine', 0.35], 17: ['wetland', 0.9], 18: ['mangrove', 0.95], 22: ['mats', 0.8],
    26: ['scrub', 0.42], 27: ['tropdry', 0.7], 28: ['rain', 0.95], 29: ['tundra', 0.5], 30: ['broadleaf', 0.7] };
  // how each vegetation type sits relative to the biosphere's base pigment: [hue shift, saturation, lightness, seasonal (0 evergreen … 1 fully dormant in cold or dry months)]
  WM.Surface.VTYPE = { conifer: [-8, 0.42, 0.17, 0.1], broadleaf: [0, 0.5, 0.25, 0.85], rain: [4, 0.62, 0.18, 0], tropdry: [-6, 0.5, 0.27, 0.7], grass: [-22, 0.45, 0.42, 1],
    savanna: [-34, 0.44, 0.44, 1], scrub: [-26, 0.26, 0.34, 0.4], tundra: [-30, 0.2, 0.38, 1], alpine: [-24, 0.16, 0.42, 1], desert: [-40, 0.25, 0.48, 1], wetland: [10, 0.4, 0.22, 0.6],
    mangrove: [6, 0.5, 0.2, 0], mats: [0, 0.65, 0.42, 0.5] };

  WM.Surface.FIELD_MEAN = [158, 156, 92]; // a patchwork of green crops, ripening grain and fallow, seen from far off
  function hsl(h, s, l) { h = ((h % 360) + 360) % 360 / 360; var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; var f = function (t) { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }; return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255]; }
  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

  // alien pigment families. Plants under dim red stars drink every photon they can and look near-black; under bright
  // white and blue stars they reflect the harsh blue end and run to reds, golds and pale silvers; sun-like stars allow anything
  WM.Surface.PIGMENTS = {
    dim: [['Near-black photosynthesis', 285, 0.35, 0.55], ['Charcoal violet', 270, 0.4, 0.6], ['Deep maroon', 345, 0.5, 0.6]],
    warm: [['Crimson leaf', 350, 0.62, 0.85], ['Violet retinal', 285, 0.5, 0.8], ['Rust and umber', 18, 0.55, 0.85], ['Wine-dark', 330, 0.45, 0.7]],
    sun: [['Violet retinal', 280, 0.5, 0.95], ['Crimson leaf', 352, 0.6, 1], ['Teal canopy', 178, 0.55, 0.95], ['Golden leaf', 44, 0.65, 1.15], ['Blue-black', 225, 0.5, 0.7], ['Magenta bloom', 315, 0.55, 1]],
    hot: [['Scarlet', 2, 0.7, 1.05], ['Gold and amber', 40, 0.7, 1.2], ['Silver-white reflectors', 200, 0.12, 1.55], ['Orange', 25, 0.7, 1.1]]
  };
  WM.Surface.palette = function (W, P) {
    if (W._pal) return W._pal;
    var rng = WM.RNG((P.seed || '') + ':pigment'), bios = P.biosphere || 'miscible', star = String(P.star || '');
    var fam = /Red dwarf|White dwarf|Red giant/.test(star) ? 'dim' : /Orange/.test(star) ? 'warm' : /White star|Blue/.test(star) ? 'hot' : 'sun';
    var alien = rng.pick(WM.Surface.PIGMENTS[fam]);
    var terran = ['Terran green', 108, 0.55, 1];
    var pal = { bios: bios, star: star, fam: fam, noise: new WM.Noise(WM.RNG((P.seed || '') + ':surface')) };
    pal.native = bios === 'immiscible' || bios === 'hybrid' ? alien : bios === 'engineered' ? rng.pick([['Engineered emerald', 140, 0.75, 1.05], ['Engineered blue-green', 168, 0.7, 1], ['Engineered gold', 52, 0.75, 1.15]]) : terran;
    pal.terran = terran;
    pal.microbe = rng.pick([['Ochre mats', 32, 0.65, 1.1], ['Purple mats', 295, 0.45, 0.9], ['Blue-green mats', 165, 0.5, 0.95], ['Rust-red mats', 12, 0.6, 1]]);
    // pigment for each vegetation type, from a base [name, hue, saturation scale, lightness scale]
    var make = function (pg) {
      var o = {};
      Object.keys(WM.Surface.VTYPE).forEach(function (k) {
        var v = WM.Surface.VTYPE[k], hueShift = pg === terran ? v[0] : v[0] * 0.5, s = WM.clamp(v[1] * pg[2] * (bios === 'engineered' ? 1.2 : 1), 0, 1), l = WM.clamp(v[2] * pg[3], 0.04, 0.8);
        o[k] = hsl(pg[1] + hueShift, s, l);
        // dormant season colour: straw and bare twigs for terran plants, a faded, browned version of alien pigments
        o[k + '_d'] = pg === terran ? hsl(36 + v[0] * 0.2, 0.32, 0.4 + v[2] * 0.25) : hsl(pg[1] + 25, s * 0.35, l * 0.9 + 0.12);
      });
      return o;
    };
    pal.nat = make(pal.native); pal.ter = make(terran); pal.mic = hsl(pal.microbe[1], 0.5 * pal.microbe[2], 0.4 * pal.microbe[3]);
    // atmosphere: haze colour and strength, and the tint of the starlight
    pal.haze = { breathable: [[150, 180, 220], 0.05], thick: [[200, 210, 225], 0.16], thin: [[0, 0, 0], 0], inert: [[180, 175, 170], 0.07],
      corrosive: [[214, 190, 120], 0.26], invasive: [[180, 196, 120], 0.22], corrinv: [[200, 160, 90], 0.34] }[P.atmosphere] || [[150, 180, 220], 0.05];
    pal.light = fam === 'dim' ? [1.08, 0.94, 0.8] : fam === 'warm' ? [1.05, 0.98, 0.9] : fam === 'hot' ? [0.95, 0.99, 1.07] : [1, 1, 1];
    pal.names = { native: pal.native[0], microbe: pal.microbe[0] };
    return (W._pal = pal);
  };
  // hybrid worlds: native and terran life interpenetrate in broad, ragged regions
  WM.Surface.terranShare = function (W, P, pal, i) {
    if (pal.bios === 'miscible' || pal.bios === 'remnant') return 1;
    if (pal.bios !== 'hybrid') return 0;
    var g = W.grid; return WM.clamp(0.5 + 1.6 * pal.noise.fbm(g.x[i] * 2.2, g.y[i] * 2.2, g.z[i] * 2.2, 3), 0, 1);
  };
  WM.Surface.ocean = function (W, P, pal, i, e) {
    var d = Math.max(0, -e), t = W.tempAnn[i];
    var c = d > 3000 ? [8, 22, 50] : d > 1200 ? mix([14, 40, 82], [8, 22, 50], (d - 1200) / 1800) : d > 200 ? mix([22, 70, 118], [14, 40, 82], (d - 200) / 1000) : mix([46, 128, 156], [22, 70, 118], d / 200);
    if (d < 60 && t > 20) c = mix(c, [70, 190, 196], (1 - d / 60) * 0.7); // bright tropical shallows over sand and reef
    if (t < 5) c = mix(c, [40, 52, 64], WM.clamp((5 - t) / 12, 0, 0.45)); // cold, grey high-latitude seas
    // plankton blooms in cold upwelling and shelf water, coloured by whatever lives there
    var up = W.currents ? WM.clamp(-W.currents[i] / 4, 0, 1) : 0, shelf = d < 200 ? 0.4 : 0;
    if (pal.bios !== 'none' && P.hasOceans) {
      var amt = (up * 0.5 + shelf * 0.5) * (pal.bios === 'remnant' ? 0.3 : 0.45);
      var pc = pal.bios === 'microbial' ? hsl(pal.microbe[1], 0.55, 0.32) : WM.Surface.terranShare(W, P, pal, i) > 0.5 ? [40, 110, 90] : hsl(pal.native[1], 0.5, 0.3);
      c = mix(c, pc, amt * (pal.bios === 'microbial' ? 1.4 : 1));
    }
    return c;
  };
  // colour of one cell; month -1 = an average year. natural: leave out human land use (the GPU map draws fields, towns
  // and mines per pixel at their real extent, on top of the natural cover)
  WM.Surface.color = function (W, P, i, month, natural) {
    var pal = WM.Surface.palette(W, P), g = W.grid, h = W.elev[i], land = h > 0 || !P.hasOceans, c;
    var tex = 1 + 0.07 * pal.noise.n3(g.x[i] * 60, g.y[i] * 60, g.z[i] * 60);
    if (!land) {
      c = W.ice[i] === 1 ? [222, 230, 238] : WM.Surface.ocean(W, P, pal, i, h);
      if (month >= 0 && W.ice[i] !== 1 && W.tempM[month][i] < -1.8 && P.hasOceans) c = mix(c, [222, 230, 238], WM.clamp((-1.8 - W.tempM[month][i]) / 4, 0, 1)); // winter pack ice
      return WM.Surface.finish(pal, c, 1);
    }
    if (W.ice[i] === 2 || W.biome[i] === 4) return WM.Surface.finish(pal, [234, 240, 247], 1);
    if (W.lake[i] === 1) return WM.Surface.finish(pal, mix([26, 64, 104], [60, 120, 150], W.tempAnn[i] > 18 ? 0.3 : 0), 1);
    if (W.lake[i] === 2) { // brine lakes: halophile microbes stain them pink or rust where there is any life at all
      var br = pal.bios === 'none' ? [92, 168, 170] : pal.bios === 'immiscible' ? hsl(pal.native[1], 0.35, 0.5) : [176, 132, 130];
      return WM.Surface.finish(pal, br, 1);
    }
    // 1. bare ground: bedrock showing through its soil
    var rk = WM.Surface.ROCK[W.rock[i]] || [128, 124, 120], sl = W.soil ? WM.Surface.SOIL[W.soil[i]] : null, b = W.biome[i];
    var ground = sl ? mix(rk, sl, 0.6) : rk.slice();
    if (b === 12 || b === 11) ground = mix(ground, b === 12 ? [222, 184, 128] : [190, 172, 146], 0.45); // wind-sorted sand and gravel
    if (b === 20 || W.lake[i] === 3) ground = [238, 234, 224];
    if (b === 24) ground = [60, 30, 24];
    if (W.badMask && W.badMask[i]) ground = mix(ground, [150, 110, 90], 0.4);
    // 2. living cover
    var vg = WM.Surface.VEG[b], col = ground;
    if (vg && pal.bios !== 'none') {
      var cover = vg[1] * WM.smooth(40, 900, W.npp[i] || 0);
      if (b === 22) { cover = vg[1] * WM.clamp((W.precipAnn[i] - 250) / 900, 0.1, 1); col = mix(ground, pal.mic, cover); }
      else {
        if (pal.bios === 'remnant') cover *= 0.55;
        var ts = WM.Surface.terranShare(W, P, pal, i), type = vg[0], vt = WM.Surface.VTYPE[type];
        var live = mix(pal.nat[type], pal.ter[type], ts), dorm = mix(pal.nat[type + '_d'], pal.ter[type + '_d'], ts);
        // how much of the period the plants are dormant (cold or drought)
        var dz = 0, m0 = month >= 0 ? month : 0, m1 = month >= 0 ? month : 11;
        for (var mm = m0; mm <= m1; mm++) { var tm = W.tempM[mm][i], pm = W.precipM[mm][i]; dz += tm < 4 ? 1 : (pm < 25 && tm > 12) ? 0.8 : tm < 8 ? 0.4 : 0; }
        dz = dz / (m1 - m0 + 1) * vt[3];
        var vc = mix(live, dorm, month >= 0 ? dz : dz * 0.6);
        if (pal.bios === 'remnant') { var gy = (vc[0] + vc[1] + vc[2]) / 3; vc = mix(vc, [gy * 1.05, gy, gy * 0.9], 0.5); }
        col = mix(ground, vc, cover);
        if (b === 17 || b === 18) col = mix(col, [40, 70, 80], 0.18); // standing water glints through marsh and mangrove
      }
    }
    // 3. human land use, blended by the share of the cell it really covers (a city of a million is a few hundred km2
    // of a cell thousands of km2 across; the rest is farmland and country). Terran crops look terran green and gold
    // even on an alien world.
    var lu = W.landUse ? W.landUse[i] : 0, M = W.luMix;
    if (natural) { /* drawn per pixel by the GPU map */ }
    else if (M) {
      var o4 = i * 4, cF = M[o4] / 255, pF = M[o4 + 1] / 255, uF = M[o4 + 3] / 255;
      if (cF) col = mix(col, WM.Surface.FIELD_MEAN, cF * 0.9);
      if (pF) col = mix(col, [150, 160, 90], pF * 0.35);
      if (uF) col = mix(col, P.tech >= 4 ? [158, 156, 162] : [148, 128, 108], Math.min(1, uF * 1.2));
      if (lu === 4) col = mix(col, [120, 104, 92], 0.12); // open pits are a small part of a mining district
    } else { // worlds simulated before land-use shares were kept
      if (lu === 1) col = mix(col, WM.Surface.FIELD_MEAN, 0.45);
      else if (lu === 2) col = mix(col, [138, 150, 84], 0.25);
      else if (lu === 4) col = mix(col, [120, 104, 92], 0.15);
    }
    // 4. snow: seasonal cover where it is cold and wet enough to settle
    var sn = 0;
    if (P.pressure > 0.02) {
      if (month >= 0) sn = W.tempM[month][i] < -1 && W.precipM[month][i] > 5 ? WM.clamp((-1 - W.tempM[month][i]) / 6, 0.3, 1) : 0;
      else { for (var m = 0; m < 12; m++) if (W.tempM[m][i] < -1 && W.precipM[m][i] > 5) sn += 1 / 12; sn = WM.clamp(sn * 1.1 - 0.15, 0, 1); }
      if (b === 6 || b === 7) sn *= 0.55; // conifers hold the snow off the ground and stay dark
    }
    col = mix(col, [238, 242, 248], sn * 0.9);
    return WM.Surface.finish(pal, [col[0] * tex, col[1] * tex, col[2] * tex], 1);
  };
  // atmosphere haze and starlight
  WM.Surface.finish = function (pal, c, k) {
    var hz = pal.haze, L = pal.light;
    c = mix(c, hz[0], hz[1] * k);
    return [c[0] * L[0], c[1] * L[1], c[2] * L[2]];
  };
  // legend: what the colours mean on this world
  WM.Surface.legend = function (W, P) {
    var pal = WM.Surface.palette(W, P), it = [], sw = function (c) { c = WM.Surface.finish(pal, c, 1); return 'rgb(' + c.map(function (x) { return Math.round(WM.clamp(x, 0, 255)); }).join(',') + ')'; };
    var src = pal.bios === 'hybrid' || pal.bios === 'immiscible' || pal.bios === 'engineered' ? pal.nat : pal.ter;
    if (pal.bios === 'none') it.push(['No life: bare rock and soil', sw([140, 128, 116])]);
    else if (pal.bios === 'microbial') it.push([pal.names.microbe + ' on wet ground', sw(pal.mic)]);
    else {
      if (pal.bios !== 'miscible' && pal.bios !== 'remnant') it.push(['Native pigment: ' + pal.names.native, sw(src.broadleaf)]);
      [['Forest', 'broadleaf'], ['Conifers', 'conifer'], ['Rainforest', 'rain'], ['Grassland', 'grass'], ['Savanna', 'savanna'], ['Scrub', 'scrub'], ['Tundra', 'tundra'], ['Wetland', 'wetland']].forEach(function (x) { it.push([x[0], sw(src[x[1]])]); });
      if (pal.bios === 'hybrid') it.push(['Terran life (hybrid regions)', sw(pal.ter.broadleaf)]);
      it.push(['Dormant / dry season', sw(src.grass_d)]);
    }
    it.push(['Desert sand', sw([214, 180, 128])], ['Farmland', sw([170, 168, 92])], ['Snow and ice', sw([238, 242, 248])], ['Shallow sea', sw([46, 128, 156])], ['Deep ocean', sw([8, 22, 50])]);
    return { items: it };
  };
})();
