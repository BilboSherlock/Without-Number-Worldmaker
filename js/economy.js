/* Sector economy: a time-stepped interstellar market built on the Suns of Gold trade procedure (Stars Without Number).
   Rules used: cargo types; per-world type price modifiers; Friction; trouble threshold rolled on 1d10; 3d6 sales chart;
   monthly purchase cap of 1 ton per 5,000 inhabitants per cargo; local currencies; merchant headquarters.
   Simulated on top of those rules:
   - Every world has production and demand by cargo type. These come from the detailed planet simulation when the world
     has been simulated, otherwise from a survey estimate built from its SWN profile and record.
   - Monthly markets: stocks fill from production and drain through local consumption and exports. The scarcity modifier
     moves the world's effective type modifiers, so prices respond to traffic.
   - Merchant houses and free traders fly ships along spike lanes within their drive rating. They pick the best expected
     profit per week after Friction, upkeep and travel time, then roll the actual deal (3d6) and trouble (1d10).
   - Local credits float against the sector's reference currency with the trade balance.
   - Events: harvests, strikes, plagues, piracy, discoveries, regulation swings, and wars from world posture.
   Descriptive text, trouble entries and the commodity list are original to this tool. */
'use strict';
WM.Economy = {};

// cargo: name, types, base price (credits per ton), minimum TL to manufacture, bulk
WM.Economy.GOODS = [
  ['Staple grain', ['Common', 'Agricultural'], 450, 0, 'bulky'], ['Gengineered grain', ['Agricultural', 'Biotech'], 1400, 4, 'bulky'],
  ['Preserved rations', ['Agricultural', 'Survival'], 1200, 2, 'normal'], ['Raw fibres & hides', ['Agricultural', 'Low Tech'], 900, 0, 'bulky'],
  ['Hardwoods & timber', ['Agricultural', 'Common'], 650, 0, 'bulky'], ['Spices & delicacies', ['Agricultural', 'Luxury'], 14000, 0, 'compact'],
  ['Pharmaceutical botanicals', ['Agricultural', 'Medical'], 3000, 0, 'normal'], ['Common livestock', ['Common', 'Livestock'], 1800, 0, 'normal'],
  ['Gengineered breeding stock', ['Livestock', 'Biotech'], 9500, 3, 'normal'], ['Exotic pets & mounts', ['Livestock', 'Luxury'], 23000, 0, 'normal'],
  ['Industrial metals', ['Common', 'Mineral'], 950, 1, 'bulky'], ['Rare alloys', ['Mineral', 'Rare'], 5500, 3, 'normal'],
  ['Gemstones', ['Mineral', 'Luxury', 'Rare'], 28000, 0, 'compact'], ['Fissionables', ['Mineral', 'Rare', 'Military'], 14000, 3, 'normal'],
  ['Fusion fuel isotopes', ['Mineral', 'Astronautic'], 19000, 4, 'normal'], ['Refined chemicals', ['Mineral', 'Tool'], 2600, 2, 'normal'],
  ['Clothing & textiles', ['Common', 'Low Tech', 'Cultural'], 1100, 0, 'normal'], ['Basic housewares', ['Low Tech', 'Consumer'], 1900, 1, 'normal'],
  ['Hand tools', ['Low Tech', 'Tool'], 4600, 1, 'normal'], ['Wines & spirits', ['Luxury', 'Low Tech'], 9500, 0, 'compact'],
  ['Native art & crafts', ['Cultural', 'Luxury'], 11000, 0, 'compact'], ['Postech housewares', ['Consumer', 'Postech'], 5200, 4, 'normal'],
  ['Entertainment media', ['Consumer', 'Cultural', 'Postech'], 7800, 3, 'compact'], ['Industrial machinery', ['Tool', 'Postech'], 10500, 4, 'bulky'],
  ['Prefab construction materials', ['Postech', 'Tool', 'Common'], 2300, 4, 'bulky'], ['Fusion power plants', ['Postech', 'Tool', 'Astronautic'], 65000, 4, 'bulky'],
  ['Ground vehicles', ['Vehicle', 'Low Tech'], 7000, 2, 'bulky'], ['Grav vehicles', ['Vehicle', 'Postech'], 42000, 4, 'normal'],
  ['Computing & electronics', ['Postech', 'Consumer'], 17000, 3, 'compact'], ['Industrial robotics', ['Tool', 'Postech'], 31000, 4, 'normal'],
  ['Postech medical supplies', ['Medical', 'Postech'], 24000, 4, 'compact'], ['Medical equipment', ['Medical', 'Tool', 'Postech'], 46000, 4, 'normal'],
  ['Gene therapies', ['Biotech', 'Medical'], 78000, 4, 'compact'], ['Recreational drugs', ['Luxury', 'Biotech'], 44000, 3, 'compact'],
  ['Projectile small arms', ['Military', 'Low Tech'], 5200, 2, 'normal'], ['Energy weapons', ['Military', 'Postech'], 11500, 4, 'normal'],
  ['Combat armour', ['Military', 'Postech'], 9000, 4, 'normal'], ['Military vehicles', ['Military', 'Vehicle', 'Postech'], 62000, 4, 'bulky'],
  ['Starship components', ['Astronautic', 'Postech', 'Rare'], 26000, 4, 'normal'], ['Astronautic tools', ['Tool', 'Astronautic', 'Postech'], 24000, 4, 'normal'],
  ['Spike drive assemblies', ['Astronautic', 'Rare'], 95000, 4, 'normal'], ['Colony supplies', ['Agricultural', 'Survival'], 1000, 4, 'normal'],
  ['Colony materials', ['Survival', 'Postech', 'Common'], 2000, 4, 'normal'], ['Atmosphere processors & filters', ['Survival', 'Postech'], 7200, 4, 'normal'],
  ['Pretech salvage', ['Pretech'], 50000, 5, 'normal'], ['Pretech medicines', ['Medical', 'Pretech'], 190000, 5, 'compact'],
  ['Pretech tools', ['Pretech', 'Tool'], 95000, 5, 'normal'], ['Pretech weapons', ['Military', 'Pretech'], 100000, 5, 'normal'],
  ['Sacred relics & vestments', ['Religious', 'Cultural'], 8200, 0, 'compact'], ['Alien artefacts', ['Alien', 'Luxury', 'Rare'], 70000, 0, 'compact'],
  ['Xenobiological extracts', ['Alien', 'Biotech', 'Medical'], 38000, 0, 'compact'], ['Indentured labour (illicit)', ['Sapient'], 25000, 0, 'normal'],
  ['Maltech contraband', ['Maltech'], 300000, 4, 'compact']
].map(function (r, i) { return { id: i, n: r[0], types: r[1], price: r[2], tl: r[3], bulk: r[4] }; });

// world trade classes: type modifiers (negative = plentiful and cheap, positive = scarce and dear), Friction and trouble baselines
WM.Economy.CLASSES = {
  Agricultural: { mods: { Agricultural: -2, Livestock: -1, Biotech: 1, Tool: 2 }, fric: 3, trouble: 2, desc: 'Farm worlds feeding themselves and their neighbours; plain goods, honest margins.' },
  Alien: { mods: { Alien: -2, Medical: -1, Biotech: 1, Cultural: 2 }, fric: 4, trouble: 4, desc: 'Inhuman markets with baffling customs and strange appetites.' },
  Cosmopolitan: { mods: { Cultural: -2, Military: -1, Luxury: 1, Pretech: 2 }, fric: 2, trouble: 1, desc: 'Busy trade hubs, jaded buyers and sophisticated paperwork.' },
  Decadent: { mods: { Sapient: -2, Biotech: -1, Maltech: 1, Luxury: 2 }, fric: 4, trouble: 4, desc: 'Refined, overripe societies that hunger for novelty at any price.' },
  Industrial: { mods: { Consumer: -2, Tool: -1, Agricultural: 1, Mineral: 2 }, fric: 3, trouble: 3, desc: 'Forges and foundries that eat raw materials and pour out manufactures.' },
  Primitive: { mods: { Agricultural: -2, Livestock: -1, Tool: 1, Postech: 2 }, fric: 3, trouble: 3, desc: 'Backward worlds that pay dearly for tools and offworld wonders.' },
  Savage: { mods: { Agricultural: -2, Sapient: -1, Tool: 1, Military: 2 }, fric: 4, trouble: 4, desc: 'Broken worlds of warlords and salvage, where guns buy anything.' },
  Tyrannical: { mods: { Mineral: -2, Sapient: -1, Military: 1, Medical: 2 }, fric: 4, trouble: 4, desc: 'Iron-fisted regimes whose officials take what they please.' }
};

// trade tags: effects on Friction, trouble and markets (effects are this tool's interpretation)
WM.Economy.TAGS = {
  'Alien': { trouble: 1, note: 'Strange customs complicate every deal.' },
  'Closed': { fric: 3, quota: 0.2, note: 'Trade is formally forbidden; only quiet deals happen.' },
  'Communist': { fric: 1, scarcity: 0.4, note: 'State monopolies fix prices and smother shortages and gluts alike.' },
  'Disorganized': { trouble: 1, quota: 0.6, note: 'No central authority; deals stall and goods vanish.' },
  'Dying': { demand: { Survival: 3, Astronautic: 1 }, quota: 1.3, note: 'The world is doomed; everyone sells what they cannot take with them.' },
  'Fractious': { trouble: 1, war: 0.04, note: 'Rival factions tax and raid each other\'s trade.' },
  'Kleptocratic': { fric: 1, trouble: 1, note: 'Officials steal openly.' },
  'Laissez Faire': { fric: -1, quota: 1.3, note: 'Free trade is a civic virtue.' },
  'Megacorps': { fric: 0, quota: 1.5, supply: { Postech: 1, Tool: 1 }, note: 'Corporate giants control the market and its volume.' },
  'Military': { demand: { Military: 2 }, supply: { Military: 1 }, note: 'Armies are the biggest customers.' },
  'Opened': { demand: { Consumer: 1, Cultural: 1 }, trouble: 1, note: 'Recently contacted; offworld novelties command a premium.' },
  'Panopticon': { fric: 1, trouble: -1, note: 'Everything is watched; nothing is stolen without permission.' },
  'Primitive': { demand: { Tool: 1, Postech: 1 }, note: 'Technology is precious.' },
  'Restricted': { banned: ['Military', 'Postech'], fric: 1, note: 'Whole classes of technology are controlled by an elite.' },
  'Scarcity': { scarce: true, note: 'The world desperately lacks something vital.' },
  'Secret': { fric: 2, quota: 0.4, note: 'The wider cosmos is hidden from most of the population.' },
  'Sophisticated': { demand: { Luxury: 1, Pretech: 1 }, novelty: -1, note: 'Jaded buyers who have seen it all.' },
  'Theocratic': { demand: { Religious: 2 }, banned: ['Maltech', 'Sapient'], note: 'Priest-rulers bless every contract.' },
  'Thriving': { demand: { Consumer: 1, Luxury: 1 }, quota: 1.4, note: 'A booming economy with money to spend.' },
  'Tribute': { supply: { Agricultural: 1, Mineral: 1 }, fric: 1, note: 'The populace labours to fill tribute quotas.' },
  'Tyrannical': { trouble: 1, fric: 1, note: 'A brutal ruler skims every transaction.' },
  'Usurped': { fric: 1, note: 'Outsiders take the profit from the locals\' trade.' },
  'Vendor': { unique: true, note: 'Something precious is made only here.' },
  'Xenophobic': { fric: 2, trouble: 1, quota: 0.5, note: 'Offworlders are feared and despised.' }
};

// original trouble tables: [kind, text, die]. kind: delay (weeks), loss (x10% of cargo), fric (added Friction)
WM.Economy.TROUBLE = {
  Agricultural: [['loss', 'Blight spores in the hold spoil part of the cargo', '1d4'], ['fric', 'A growers\' cooperative demands its customary cut', '1d4'], ['delay', 'Every hauler is tied up with the harvest', '1d4'], ['delay', 'Port biosecurity holds the ship for inspection', '1d6+1'], ['fric', 'Local buyers balk at offworld strains; terms worsen', '2'], ['loss', 'Vermin get into the warehouse', '1d4']],
  Alien: [['loss', 'Locals mishandle the goods out of ignorance', '1d4'], ['loss', 'A native organism devours part of the stock', '1d4'], ['delay', 'Mandatory rituals precede any exchange', '2'], ['fric', 'The goods affect native biology in unwelcome ways', '1d4+1'], ['delay', 'Native middlemen distrust the product', '1d6+1'], ['fric', 'An unforeseen custom must be honoured, at a price', '1d4']],
  Cosmopolitan: [['fric', 'An auditor discovers unpaid duties', '1d4'], ['fric', 'A petty official has taken a dislike to the crew', '1'], ['delay', 'Paperwork snarls in the port bureaucracy', '1d4'], ['fric', 'A rival just dumped the same goods on the market', '2'], ['loss', 'A slick fraud siphons off part of the shipment', '1d4'], ['fric', 'Part of the payment turns out to be counterfeit', '1d4']],
  Decadent: [['fric', 'An addicted official skims for his habit', '2'], ['delay', 'Buyers are too bored to close the deal', '1d4+1'], ['loss', 'A grandee simply helps himself to half the goods', '5'], ['delay', 'Drugged dockworkers move at a crawl', '1d6+1'], ['fric', 'Bizarre local etiquette demands expensive gifts', '1d4'], ['loss', 'Thrill-seeking thieves raid the warehouse', '1d4']],
  Industrial: [['loss', 'An accident in the yards destroys part of the cargo', '1d4'], ['fric', 'Union stewards insist on special handling fees', '1d4'], ['fric', 'Local monopolists lean on the trade', '1d6'], ['delay', 'The factories are backlogged', '1d4'], ['delay', 'The counterparty is retooling its lines', '1d6+1'], ['loss', 'Toxic runoff contaminates stored goods', '1d4']],
  Primitive: [['delay', 'Petty lords argue over who collects the tariff', '1d6+1'], ['fric', 'The locals are frightened by the strangers; prices stiffen', '1d4'], ['fric', 'Priests must be paid to bless the bargain', '1d4'], ['delay', 'Fever lays the porters low', '1d4'], ['loss', 'Beasts or bandits ruin part of the caravan', '1d4'], ['delay', 'Rains turn every road to mud', '1d4']],
  Savage: [['fric', 'A rising warlord demands recognition and taxes', '1d6'], ['loss', 'Fighting or arson destroys part of the stock', '1d6'], ['delay', 'Raiders cut the roads', '1d4'], ['loss', 'Desperate people steal to survive', '1d4'], ['fric', 'The local strongman wants a bigger share', '2'], ['loss', 'Looters strip the depot', '1d4']],
  Tyrannical: [['fric', 'A bureaucrat squeezes the crew', '1d4+1'], ['loss', 'Security officers confiscate goods "for the State"', '1d6'], ['loss', 'Rebels or common thieves raid the depot', '1d4'], ['fric', 'The secret police suspect wrongdoing', '1d6'], ['fric', 'The ruler announces a fresh tariff', '1d6'], ['fric', 'The crew is suspected of spying', '1d4+1']]
};

// 3d6 sales chart (modified roll -> price multiplier), per the Suns of Gold procedure
WM.Economy.chart = function (roll) {
  var r = Math.round(roll);
  if (r <= 2) return 0.1; if (r >= 19) return 3;
  return { 3: 0.3, 4: 0.4, 5: 0.5, 6: 0.6, 7: 0.7, 8: 0.8, 9: 0.9, 10: 1, 11: 1, 12: 1.1, 13: 1.2, 14: 1.4, 15: 1.6, 16: 1.8, 17: 2, 18: 2.5 }[r];
};
// expected multiplier of 3d6 + mod: averages the chart over the 3d6 distribution (used for market quotes)
WM.Economy.P3D6 = (function () { var p = {}, n = 0; for (var a = 1; a <= 6; a++) for (var b = 1; b <= 6; b++) for (var c = 1; c <= 6; c++) { p[a + b + c] = (p[a + b + c] || 0) + 1; n++; } Object.keys(p).forEach(function (k) { p[k] /= n; }); return p; })();
WM.Economy.expMult = function (mod) { var s = 0, P = WM.Economy.P3D6; for (var r = 3; r <= 18; r++) s += P[r] * WM.Economy.chart(r + mod); return s; };
WM.Economy.dice = function (rng, spec) { var m = /^(\d+)d(\d+)(?:\+(\d+))?$/.exec(spec); if (!m) return +spec; var s = +(m[3] || 0); for (var i = 0; i < +m[1]; i++) s += rng.int(1, +m[2]); return s; };

WM.Economy.popOf = function (w) {
  if (w.ext && w.ext.pop >= 0) return w.ext.pop;
  if (w.simPop >= 0) return w.simPop;
  var p = WM.SWN.find(WM.SWN.POPULATION, w.population);
  return p.max > 0 ? Math.round(Math.sqrt(Math.max(1, p.min) * p.max)) : 0;
};
WM.Economy.tlOf = function (w) {
  if (w.ext && w.ext.raw && /TL(\d)/.test(w.ext.raw.TL || '')) return +/TL(\d)/.exec(w.ext.raw.TL)[1] + (/\+/.test(w.ext.raw.TL) ? 0.5 : 0);
  return +w.tech;
};
WM.Economy.classOf = function (w) {
  if (w.ext && WM.Economy.CLASSES[w.ext.tradeClass]) return w.ext.tradeClass;
  var P = { tagNames: w.tags || [], population: w.population, tech: +w.tech };
  return WM.Society.guessClass({}, P);
};
WM.Economy.tradeTagsOf = function (w, rng) {
  if (w.ext && w.ext.tradeTags && w.ext.tradeTags.length) return w.ext.tradeTags.filter(function (t) { return WM.Economy.TAGS[t]; });
  // derive one or two trade tags from world tags (this tool's mapping)
  var T = w.tags || [], out = [], has = function (t) { return T.indexOf(t) >= 0; };
  var map = [['Doomed World', 'Dying'], ['Civil War', 'Fractious'], ['Cold War', 'Fractious'], ['Warlords', 'Disorganized'], ['Anarchists', 'Disorganized'], ['Theocracy', 'Theocratic'],
    ['Tyranny', 'Tyrannical'], ['Police State', 'Panopticon'], ['Megacorps', 'Megacorps'], ['Trade Hub', 'Thriving'], ['Xenophobes', 'Xenophobic'], ['Sealed Menace', 'Closed'],
    ['Quarantined World', 'Closed'], ['Secret Masters', 'Secret'], ['Oceanic World', 'Vendor'], ['Unique Product', 'Vendor'], ['Heavy Mining', 'Thriving'], ['Restrictive Laws', 'Restricted'],
    ['Tech Cultists', 'Restricted'], ['Gold Rush', 'Thriving'], ['Primitive Aliens', 'Alien'], ['Feral World', 'Primitive'], ['Out of Contact', 'Opened'], ['Hostile Space', 'Military'],
    ['Pilgrimage Site', 'Theocratic'], ['Badlands World', 'Scarcity'], ['Rigid Culture', 'Communist'], ['Freak Weather', 'Scarcity'], ['Hedonistic World', 'Sophisticated'], ['Oligarchy', 'Kleptocratic']];
  map.forEach(function (m) { if (has(m[0]) && out.indexOf(m[1]) < 0) out.push(m[1]); });
  if (!out.length) out.push(rng.pick(['Laissez Faire', 'Thriving', 'Megacorps', 'Kleptocratic', 'Sophisticated', 'Tribute', 'Usurped', 'Military']));
  return out.slice(0, 2);
};

/* Survey estimate of a world's output and demand by cargo type, in tons/month, for worlds without a detailed simulation. */
WM.Economy.survey = function (w, rng) {
  var pop = WM.Economy.popOf(w), TL = Math.floor(WM.Economy.tlOf(w)), tags = w.tags || [], has = function (t) { return tags.indexOf(t) >= 0; };
  var e = w.ext || {}, types = e.types || [];
  var resMul = { Negligible: 0.2, Poor: 0.5, Average: 1, Rich: 1.8, 'Ultra-Rich': 3 }[e.resources] || (has('Heavy Mining') ? 2 : 1);
  var bioF = { miscible: 1, hybrid: 0.75, remnant: 0.6, immiscible: 0.25, microbial: 0.12, none: 0.05, engineered: 1.2 }[w.biosphere] || 0.8;
  var tempF = { frozen: 0.15, varcold: 0.6, cold: 0.5, temperate: 1, warm: 0.9, varwarm: 0.75, burning: 0.02 }[w.temperature] || 0.7;
  var airOK = /breathable|thick/.test(w.atmosphere);
  if (types.indexOf('Arid') >= 0) tempF *= 0.5; if (types.indexOf('Arboreal') >= 0) bioF *= 1.2; if (types.indexOf('Barren') >= 0) bioF *= 0.3;
  var tlF = [0.05, 0.12, 0.3, 0.6, 1, 1.6][WM.clamp(TL, 0, 5)];
  var agri = bioF * tempF * (airOK ? 1 : 0.15), sealed = !airOK || has('Sealed Habitat');
  var out = {}, dem = {};
  WM.TRADE_TYPES.forEach(function (t) { out[t] = 0; dem[t] = 0; });
  var k = pop / 12; // per-month scale
  out.Agricultural = k * 0.4 * agri * (WM.Economy.classOf(w) === 'Agricultural' ? 2.5 : 1);
  out.Livestock = k * 0.02 * agri;
  out.Mineral = k * 0.03 * resMul * (0.3 + tlF) * (types.indexOf('Metallic') >= 0 ? 1.6 : 1) * (types.indexOf('Volcanic') >= 0 ? 1.3 : 1);
  out.Rare = k * 0.002 * resMul * (0.3 + tlF);
  var ind = k * 0.004 * tlF * (WM.Economy.classOf(w) === 'Industrial' ? 2 : 1);
  out['Low Tech'] = ind * (TL <= 2 ? 0.6 : 0.15) + k * 0.0005; out.Tool = ind * 0.25; out.Consumer = ind * 0.3; out.Vehicle = ind * 0.06;
  if (TL >= 4) { out.Postech = ind * 0.3; out.Medical = ind * 0.05; out.Survival = ind * 0.05 + (sealed ? ind * 0.1 : 0); }
  if (TL >= 4 && bioF > 0.1) out.Biotech = ind * 0.06 * bioF;
  if (TL >= 5) out.Pretech = ind * 0.04;
  if (has('Major Spaceyard')) out.Astronautic = ind * 0.15; else if (TL >= 4) out.Astronautic = ind * 0.02;
  out.Military = ind * 0.04 * (has('Warlords') || has('Civil War') || /War/.test(e.posture || '') ? 2.5 : 1);
  out.Cultural = k * 0.00004 * 2; out.Luxury = k * 0.00002 * (has('Hedonistic World') ? 4 : 1) + out.Rare * 0.05;
  if (has('Ancient Ruins') || has('Pretech Cultists') || has('Tomb World') || has('Forbidden Tech')) out.Pretech += 120;
  if (has('Alien Ruins') || has('Primitive Aliens') || w.population === 'alien') out.Alien = 60;
  if (has('Theocracy') || has('Pilgrimage Site')) out.Religious = k * 0.00004;
  if (has('Slave World')) out.Sapient = k * 0.00001;
  if (has('Maltech Research')) out.Maltech = 2;
  var rich = [0.2, 0.35, 0.6, 0.85, 1, 1.3][WM.clamp(TL, 0, 5)] * ({ Slum: 0.5, Poor: 0.75, Common: 1, Good: 1.3, Rich: 1.7 }[e.living] || 1);
  dem.Agricultural = k * 0.35 * Math.max(0.05, 1.05 - agri) + k * 0.02; dem.Livestock = k * 0.004 * rich; dem.Mineral = ind * 2.5 + k * 0.002; dem.Rare = ind * 0.25;
  dem['Low Tech'] = k * 0.003; dem.Tool = k * 0.002 * (TL <= 3 ? 1.6 : 1); dem.Consumer = k * 0.003 * rich; dem.Postech = k * 0.0015 * (TL < 4 ? 2 : 1);
  dem.Medical = k * 0.0008 * (TL < 4 ? 2 : 1) * (bioF < 0.5 ? 1.5 : 1); dem.Biotech = k * 0.0004 * rich; dem.Luxury = k * 0.0006 * rich * rich; dem.Cultural = k * 0.0003 * rich;
  dem.Survival = k * 0.001 * (sealed ? 6 : 0.3); dem.Military = k * 0.0004 * (has('Warlords') || has('Civil War') ? 3 : 1); dem.Astronautic = k * 0.0002 * (TL >= 4 ? 1 : 0.3);
  dem.Pretech = k * 0.0001 * rich; dem.Vehicle = k * 0.0005 * rich; dem.Religious = k * 0.0001;
  WM.TRADE_TYPES.forEach(function (t) { out[t] = Math.round(out[t] * (0.75 + 0.5 * rng())); dem[t] = Math.round(dem[t] * (0.8 + 0.4 * rng())); });
  return { output: out, demand: dem, source: 'survey' };
};

WM.Economy.currencyBacking = function (w, rng) { // in the spirit of the Suns of Gold backing table, chosen from world traits
  var tags = w.tags || [], has = function (t) { return tags.indexOf(t) >= 0; }, e = w.ext || {};
  if (has('Slave World')) return 'labour bonds (slaves)';
  if (has('Warlords') || has('Civil War')) return 'munitions';
  if (/thin|inert|corrosive|invasive|corrinv/.test(w.atmosphere)) return 'oxygen allotments';
  if (w.temperature === 'frozen' || w.temperature === 'cold') return 'combustibles';
  if ((e.types || []).indexOf('Arid') >= 0 || e.water === 'None' || e.water === 'Minimal') return 'water rights';
  if (w.biosphere === 'immiscible') return 'dietary supplements for native food';
  if (w.biosphere === 'none' || w.biosphere === 'microbial' || has('Barren')) return 'foodstuffs';
  if (has('Plague Cult') || has('Restrictive Laws') && rng.chance(0.3)) return 'medicine';
  if (+w.tech >= 4) return rng.pick(['power credits', 'fiat backed by the planetary government', 'corporate scrip']);
  if ((e.resources === 'Poor' || e.resources === 'Negligible')) return 'iron';
  return rng.pick(['gold and precious metals', 'salt', 'fiat backed by the planetary government']);
};

/* ---------------- build ---------------- */
WM.Economy.build = function (S) {
  var rng = WM.RNG('econ:' + S.seed + ':' + S.name), E = { month: 0, year: 3200, worlds: [], houses: [], ships: [], events: [], laneFlow: {}, history: [] };
  var G = WM.Economy.GOODS;
  S.systems.forEach(function (sys, si) {
    sys.worlds.forEach(function (w, wi) {
      var cls = WM.Economy.classOf(w), C = WM.Economy.CLASSES[cls], tags = WM.Economy.tradeTagsOf(w, rng);
      var pop = WM.Economy.popOf(w), tl = WM.Economy.tlOf(w);
      var prof = w.economy ? { output: w.economy.output, demand: w.economy.demand, source: 'simulation' } : WM.Economy.survey(w, rng);
      var fric = w.ext && +w.ext.tradeFric > 0 ? +w.ext.tradeFric : C.fric, trouble = C.trouble;
      if (!(w.ext && +w.ext.tradeFric > 0)) tags.forEach(function (t) { fric += WM.Economy.TAGS[t].fric || 0; });
      tags.forEach(function (t) { trouble += WM.Economy.TAGS[t].trouble || 0; });
      fric = WM.clamp(fric, 1, 8); trouble = WM.clamp(trouble, 1, 6);
      var quotaMul = tags.reduce(function (a, t) { return a * (WM.Economy.TAGS[t].quota || 1); }, 1);
      // market reach: how much of the population can get goods to the starport (planet transport simulation, or an estimate)
      var acc = w.economy && w.economy.access, reach;
      if (acc) { reach = acc.reach; if (!(w.ext && +w.ext.tradeFric > 0)) fric = WM.clamp(fric + acc.fricMod, 1, 8); }
      else { var tg = w.tags || []; reach = [0.25, 0.35, 0.5, 0.75, 0.9, 0.95][WM.clamp(Math.floor(tl), 0, 5)] - (tg.indexOf('Badlands World') >= 0 || tg.indexOf('Freak Weather') >= 0 || tg.indexOf('Seismic Instability') >= 0 ? 0.15 : 0) + (tg.indexOf('Urbanized Surface') >= 0 ? 0.1 : 0); }
      reach = WM.clamp(reach, 0.05, 1); quotaMul *= 0.4 + 0.6 * reach;
      var lang = new WM.Language(WM.RNG('cur:' + w.name));
      var EW = {
        id: E.worlds.length, sys: si, wi: wi, name: w.name, world: w, cls: cls, tags: tags, pop: pop, tl: tl, fric: fric, trouble: trouble, quotaMul: quotaMul,
        reach: reach, reachSrc: acc ? 'simulation' : 'estimate', quota: Math.floor(pop / 5000 * quotaMul), profile: prof, mods: {}, goods: [], stock: [], supply: [], demand: [], price: [], hist: [],
        currency: { name: (lang.name() + ' ' + rng.pick(['credit', 'mark', 'scrip', 'crown', 'thaler', 'bond'])), backing: WM.Economy.currencyBacking(w, rng), rate: 1, balance: 0 },
        fricMod: 0, troubleMod: 0, shocks: [], banned: [], unique: null, scarceType: null, gdp: 0, exports: 0, imports: 0, exportsBy: {}, importsBy: {}
      };
      // static type modifiers: class + tags
      Object.keys(C.mods).forEach(function (t) { EW.mods[t] = (EW.mods[t] || 0) + C.mods[t]; });
      tags.forEach(function (t) {
        var T = WM.Economy.TAGS[t];
        if (T.demand) Object.keys(T.demand).forEach(function (k) { EW.mods[k] = (EW.mods[k] || 0) + T.demand[k]; });
        if (T.supply) Object.keys(T.supply).forEach(function (k) { EW.mods[k] = (EW.mods[k] || 0) - T.supply[k]; });
        if (T.banned) EW.banned = EW.banned.concat(T.banned);
        if (T.scarce) { EW.scarceType = rng.pick(['Agricultural', 'Medical', 'Survival', 'Tool', 'Mineral']); EW.mods[EW.scarceType] = (EW.mods[EW.scarceType] || 0) + 3; }
      });
      // goods this world can export: rank by output strength of each good's types; tag Vendor creates a unique specialty
      var out = prof.output, dem = prof.demand;
      G.forEach(function (gd) {
        var prodTypes = gd.types.filter(function (t) { return out[t] !== undefined; });
        var sP = 1, sD = 1; prodTypes.forEach(function (t) { sP *= Math.max(0.01, out[t]); sD *= Math.max(0.01, dem[t]); });
        sP = prodTypes.length ? Math.pow(sP, 1 / prodTypes.length) : 0; sD = prodTypes.length ? Math.pow(sD, 1 / prodTypes.length) : 0;
        if (gd.tl > tl + 0.01 && gd.types.indexOf('Pretech') < 0) sP *= 0.02; // cannot manufacture above TL
        if (gd.types.indexOf('Pretech') >= 0) sP = out.Pretech > 0 ? out.Pretech * 0.4 : 0;
        if (gd.types.indexOf('Alien') >= 0) sP = out.Alien > 0 ? out.Alien * 0.5 : 0;
        if (gd.types.indexOf('Sapient') >= 0) sP = out.Sapient || 0;
        if (gd.types.indexOf('Maltech') >= 0) sP = out.Maltech || 0;
        if (gd.types.indexOf('Religious') >= 0) sP = out.Religious || 0;
        // scale real output to what reaches the interstellar market: anchored to the Suns of Gold purchase cap
        // dear goods move in far smaller tonnages than staples
        var cap = (EW.quota * 0.6 + 2) * Math.min(1, 1500 / gd.price);
        var s = cap * WM.clamp(sP / Math.max(1, sD), 0, 4) * (0.6 + 0.8 * rng());
        var d = cap * WM.clamp(sD / Math.max(1, sP + 0.3 * sD), 0.05, 4) * (0.6 + 0.8 * rng());
        if (gd.types.some(function (t) { return EW.banned.indexOf(t) >= 0; })) { s *= 0.05; d *= 0.3; }
        EW.supply[gd.id] = s; EW.demand[gd.id] = d; EW.stock[gd.id] = s * 2; EW.price[gd.id] = gd.price; EW.hist[gd.id] = [];
      });
      // trade table: five characteristic goods (strongest relative supply) + five common ones for balance
      var ranked = G.map(function (gd) { return { id: gd.id, r: EW.supply[gd.id] / Math.max(1, EW.demand[gd.id]) * (gd.types.indexOf('Common') >= 0 ? 0.6 : 1) }; }).filter(function (o) { return EW.supply[o.id] > 1; }).sort(function (a, b) { return b.r - a.r; });
      var table = ranked.slice(0, 5).map(function (o) { return o.id; });
      var cheap = ranked.slice(5).filter(function (o) { return G[o.id].price < 6000; }).slice(0, 3).map(function (o) { return o.id; });
      var dear = ranked.slice(5).filter(function (o) { return G[o.id].price >= 6000 && table.indexOf(o.id) < 0; }).slice(0, 5 - cheap.length).map(function (o) { return o.id; });
      table = table.concat(cheap, dear);
      while (table.length < 10 && ranked.length > table.length) { var nx = ranked.filter(function (o) { return table.indexOf(o.id) < 0; })[0]; if (!nx) break; table.push(nx.id); }
      EW.table = table.slice(0, 10);
      if (tags.indexOf('Vendor') >= 0 && EW.table.length) { EW.unique = EW.table[0]; EW.supply[EW.unique] *= 2.5; }
      EW.gdp = pop * [150, 400, 1500, 6000, 18000, 30000][WM.clamp(Math.floor(tl), 0, 5)] * ({ Slum: 0.4, Poor: 0.7, Common: 1, Good: 1.4, Rich: 2 }[(w.ext || {}).living] || 1);
      if (w.economy && w.economy.gdp) EW.gdp = w.economy.gdp;
      E.worlds.push(EW);
    });
  });
  // reference currency: the richest cosmopolitan (or richest) world's credit; others start at a rate set by GDP per capita and TL
  var ref = E.worlds.slice().sort(function (a, b) { return (b.cls === 'Cosmopolitan') - (a.cls === 'Cosmopolitan') || b.gdp - a.gdp; })[0];
  E.ref = ref ? ref.id : 0;
  E.worlds.forEach(function (EW) { var pc = EW.pop > 0 ? EW.gdp / EW.pop : 100; EW.currency.rate = EW === ref ? 1 : WM.clamp(Math.pow(pc / Math.max(1, ref.gdp / Math.max(1, ref.pop)), 0.35) * (0.8 + 0.4 * rng()), 0.05, 3); });
  // lane graph (hex distances); worlds in the same system are 0 hexes apart
  E.lanes = (S.lanes || []).map(function (l) { return { a: l[0], b: l[1], d: l[2] || WM.SWN.hexDist(S.systems[l[0]], S.systems[l[1]]) }; });
  E.adj = S.systems.map(function () { return []; });
  E.lanes.forEach(function (l, li) { E.adj[l.a].push({ to: l.b, d: l.d, li: li }); E.adj[l.b].push({ to: l.a, d: l.d, li: li }); });
  // merchant houses
  var lang2 = new WM.Language(WM.RNG('houses:' + S.seed));
  var nH = WM.clamp(Math.round(E.worlds.length / 4), 3, 8);
  var homes = E.worlds.filter(function (w) { return w.tl >= 4 && w.pop > 1e5; }).sort(function (a, b) { return b.gdp - a.gdp; });
  if (!homes.length) homes = E.worlds.slice();
  for (var h = 0; h < nH; h++) {
    var home = homes[h % homes.length];
    var H = { id: h, name: rng.pick(['House ', 'The ', '', '']) + lang2.name() + ' ' + rng.pick(['Mercantile', 'Combine', 'Concern', 'Trading Company', 'Consortium', 'Line', 'Factorage', 'Brothers']), home: home.id,
      wealth: rng.int(2, 12) * 1e6, expertise: rng.int(2, 5), hq: {}, profit: 0, deals: 0, color: 'hsl(' + rng.int(0, 359) + ',70%,60%)', style: rng.pick(['bulk hauler', 'luxury specialist', 'speculator', 'arms dealer', 'tramp trader']) };
    H.hq[home.id] = rng.int(3, 6);
    E.houses.push(H);
    var nS = rng.int(2, 5);
    for (var s = 0; s < nS; s++) E.ships.push(WM.Economy.newShip(E, rng, H, home.id));
  }
  // free traders
  for (var f = 0; f < Math.round(E.worlds.length / 2); f++) {
    var hw = E.worlds[rng.int(0, E.worlds.length - 1)];
    var FT = { id: E.houses.length, name: 'Free trader ' + lang2.name(), home: hw.id, wealth: rng.int(150, 900) * 1000, expertise: rng.int(1, 3), hq: {}, profit: 0, deals: 0, color: '#9aa4b8', free: true, style: 'tramp trader' };
    E.houses.push(FT); E.ships.push(WM.Economy.newShip(E, rng, FT, hw.id, true));
  }
  E.rngState = 'econ:' + S.seed;
  E.rng = rng;
  WM.Economy.updatePrices(E);
  return E;
};
WM.Economy.SHIPNAMES = ['Fortune', 'Lantern', 'Brass Gull', 'Patience', 'Wayfarer', 'Golden Hind', 'Saffron', 'Last Ledger', 'Quiet Margin', 'Coinflip', 'Meridian', 'Thrift', 'Bold Venture', 'Cormorant', 'Ninefold', 'Osprey', 'Tallyman', 'Haggler', 'Ember', 'Kestrel'];
WM.Economy.newShip = function (E, rng, H, at, small) {
  var hull = small ? rng.pick([['Free merchant', 160, 2], ['Free merchant', 200, 1], ['Patrol boat', 40, 3]]) : rng.pick([['Free merchant', 200, 2], ['Bulk freighter', 800, 1], ['Bulk freighter', 1200, 1], ['Fast courier', 60, 3], ['Merchant cruiser', 400, 2]]);
  return { id: E.ships.length, name: rng.pick(WM.Economy.SHIPNAMES) + (rng.chance(0.4) ? ' ' + ['II', 'III', 'IV', 'of ' + E.worlds[at].name][rng.int(0, 3)] : ''), house: H.id, hull: hull[0], cap: hull[1], drive: hull[2], at: at, cargo: null, eta: 0, crew: Math.max(3, Math.round(hull[1] / 40)), log: [] };
};

/* ---------------- dynamics ---------------- */
WM.Economy.goodMod = function (EW, gd) { // world modifier for a good: sum over its types (static) + dynamic scarcity of that good
  var m = 0; gd.types.forEach(function (t) { m += EW.mods[t] || 0; });
  var s = EW.stock[gd.id], d = EW.demand[gd.id], sp = EW.supply[gd.id];
  var damp = EW.tags.indexOf('Communist') >= 0 ? 0.4 : 1;
  var scar = WM.clamp(Math.log2((d * 2 + 1) / (s + sp + 1)) * 0.9 * damp, -2.5, 2.5);
  EW.shocks.forEach(function (sh) { if (sh.types && gd.types.some(function (t) { return sh.types.indexOf(t) >= 0; })) m += sh.mod; });
  return m + scar;
};
WM.Economy.updatePrices = function (E) {
  E.worlds.forEach(function (EW) {
    WM.Economy.GOODS.forEach(function (gd) {
      var mod = WM.Economy.goodMod(EW, gd);
      EW.price[gd.id] = Math.round(gd.price * WM.Economy.expMult(mod)); // median market price, no expertise or Friction
      EW.modNow = EW.modNow || []; EW.modNow[gd.id] = mod;
    });
  });
};
// price impact of a large lot on a thin market: buying drains stock (dearer), selling floods it (cheaper)
WM.Economy.depth = function (EW, gid, qty, side) {
  var deep = side === 'buy' ? EW.stock[gid] + EW.supply[gid] + 5 : EW.demand[gid] * 2 + 5;
  return (side === 'buy' ? 1 : -1) * 1.6 * Math.log2(1 + qty / deep);
};
WM.Economy.quote = function (E, EW, gd, side, expertise, qty) { // expected price for a trader under Suns of Gold rules
  var fr = EW.fric + EW.fricMod, mod = EW.modNow[gd.id] + (qty ? WM.Economy.depth(EW, gd.id, qty, side) : 0);
  var m = side === 'buy' ? mod + fr - expertise : mod - fr + expertise;
  return gd.price * WM.Economy.expMult(m);
};
// shortest lane route between systems for a ship with a given drive rating; returns {hops, days, path:[lane indices]}
WM.Economy.route = function (E, from, to, drive) {
  if (from === to) return { hops: 0, days: 2, path: [] };
  var N = E.adj.length, dist = new Array(N).fill(Infinity), prev = new Array(N).fill(-1), pl = new Array(N).fill(-1), done = new Array(N).fill(false);
  dist[from] = 0;
  for (var it = 0; it < N; it++) {
    var u = -1, bd = Infinity; for (var i = 0; i < N; i++) if (!done[i] && dist[i] < bd) { bd = dist[i]; u = i; }
    if (u < 0 || u === to) break; done[u] = true;
    E.adj[u].forEach(function (e) { if (e.d > drive) return; var nd = dist[u] + Math.ceil(e.d / drive) * 6 + 1; if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u; pl[e.to] = e.li; } });
  }
  if (!isFinite(dist[to])) return null;
  var path = [], c = to; while (c !== from) { path.push(pl[c]); c = prev[c]; }
  return { hops: path.length, days: dist[to] + 2, path: path.reverse() };
};
WM.Economy.trouble = function (E, EW, rng) {
  var table = WM.Economy.TROUBLE[EW.cls] || WM.Economy.TROUBLE.Industrial;
  if (rng.int(1, 10) > EW.trouble + EW.troubleMod) return null;
  var t = table[rng.int(0, 5)], v = WM.Economy.dice(rng, t[2]);
  return { kind: t[0], text: t[1], v: v };
};

WM.Economy.step = function (E) {
  var rng = E.rng, G = WM.Economy.GOODS;
  E.month++;
  // production, consumption, stock relaxation
  E.worlds.forEach(function (EW) {
    G.forEach(function (gd) {
      var s = EW.supply[gd.id], d = EW.demand[gd.id], st = EW.stock[gd.id];
      var shockS = 1, shockD = 1;
      EW.shocks.forEach(function (sh) { if (sh.types && gd.types.some(function (t) { return sh.types.indexOf(t) >= 0; })) { shockS *= sh.sMul || 1; shockD *= sh.dMul || 1; } });
      st += s * shockS * (0.85 + 0.3 * rng()) - Math.min(st, d * shockD * (0.85 + 0.3 * rng()) * 0.5);
      EW.stock[gd.id] = Math.max(0, Math.min(st, (s + d) * 4 + 10));
    });
    EW.shocks = EW.shocks.filter(function (sh) { return --sh.months > 0; });
    EW.fricMod *= 0.9; EW.troubleMod *= 0.9;
  });
  WM.Economy.events(E, rng);
  WM.Economy.updatePrices(E);
  // ships
  var S = E.sector;
  E.ships.forEach(function (sh) {
    var H = E.houses[sh.house];
    H.wealth -= sh.crew * 100 * 30 + sh.cap * 15; // crew pay (100 credits per crewman-day) plus berthing and maintenance
    if (sh.eta > 0) { sh.eta -= 30; if (sh.eta > 0) return; WM.Economy.arrive(E, sh, rng); }
    if (!sh.cargo) WM.Economy.plan(E, sh, rng);
  });
  // houses: owners take dividends and bribe their patrons; rich houses buy hulls and open offices
  E.houses.forEach(function (H) {
    var keep = H.free ? 3e6 : 25e6;
    if (H.wealth > keep) { var div = (H.wealth - keep) * 0.12; H.wealth -= div; H.paidOut = (H.paidOut || 0) + div; }
    var fleet = E.ships.filter(function (s) { return s.house === H.id; });
    if (!H.free && H.wealth > 18e6 && fleet.length < 10 && rng.chance(0.15)) {
      var ns = WM.Economy.newShip(E, rng, H, H.home), cost = ns.cap * 22000 + 400000;
      H.wealth -= cost; E.ships.push(ns);
      WM.Economy.log(E, H.home, H.name + ' commissions the ' + ns.hull.toLowerCase() + ' ' + ns.name + ' (' + ns.cap + ' t) for ' + WM.fmtNum(cost) + ' cr.', 'house');
    }
    if (H.free && H.wealth > 2.5e6 && !H.upgraded) { H.upgraded = true; H.expertise = Math.min(4, H.expertise + 1); }
  });
  // currencies drift with trade balance
  E.worlds.forEach(function (EW) {
    if (EW.id === E.ref) return;
    var bal = EW.balance || 0, scale = Math.max(1e5, EW.gdp / 2000);
    EW.currency.rate = WM.clamp(EW.currency.rate * (1 + WM.clamp(bal / scale, -0.04, 0.04) + (rng() - 0.5) * 0.01), 0.01, 10);
    EW.balance = bal * 0.6;
  });
  // history (keep 60 months)
  E.worlds.forEach(function (EW) { EW.table.forEach(function (id) { var h = EW.hist[id]; h.push(EW.price[id]); if (h.length > 60) h.shift(); }); });
  Object.keys(E.laneFlow).forEach(function (k) { E.laneFlow[k].tons *= 0.75; E.laneFlow[k].value *= 0.75; });
};
WM.Economy.plan = function (E, sh, rng) {
  var H = E.houses[sh.house], here = E.worlds[sh.at], G = WM.Economy.GOODS, best = null;
  // the trader's view of the market: two rolls on the trade table (best current bargains), plus a reroll or a special order if he can afford the Friction
  if (!here.table.length) { var nbs = E.adj[here.sys].filter(function (e) { return e.d <= sh.drive; }), tw = nbs.length ? E.worlds.filter(function (w) { return w.sys === rng.pick(nbs).to && w.table.length; }) : []; if (tw.length) sh.at = rng.pick(tw).id; return; }
  var cands = [];
  for (var r = 0; r < 2; r++) cands.push(here.table[rng.int(0, here.table.length - 1)]);
  if (H.expertise >= 3) cands = cands.concat(here.table.slice(0, 3));
  cands = cands.filter(function (v, i, a) { return a.indexOf(v) === i; });
  E.worlds.forEach(function (dst) {
    if (dst === here) return;
    var rt = WM.Economy.route(E, here.sys, dst.sys, sh.drive); if (!rt || rt.hops > 3) return;
    cands.forEach(function (gid) {
      var gd = G[gid]; if (gd.types.some(function (t) { return dst.banned.indexOf(t) >= 0; }) && H.style !== 'arms dealer') return;
      var buy0 = WM.Economy.quote(E, here, gd, 'buy', H.expertise);
      var qty = Math.min(sh.cap, Math.floor(here.stock[gid]), Math.max(1, here.quota), Math.floor(Math.max(0, H.wealth * 0.6) / Math.max(1, buy0)));
      if (qty < 1) return;
      // try a full and a half lot; thin markets favour the smaller one
      [qty, Math.max(1, Math.floor(qty / 2)), Math.max(1, Math.floor(qty / 5))].forEach(function (q, qi) {
        if (qi && q === qty) return;
        var buy = WM.Economy.quote(E, here, gd, 'buy', H.expertise, q), sell = WM.Economy.quote(E, dst, gd, 'sell', H.expertise, q + (dst.inbound ? dst.inbound[gid] || 0 : 0));
        consider(q, buy, sell);
      });
      function consider(qty, buy, sell) {
      var risk = (dst.trouble + here.trouble) / 20 * 0.18; // expected trouble cost as share of value
      var profit = qty * (sell * (1 - risk) - buy) - sh.crew * 100 * rt.days - (rt.hops + 1) * 500 * Math.ceil(sh.cap / 200) - (here.dues || 0) - (dst.dues || 0);
      var perWeek = profit / Math.max(1, rt.days / 7);
      if (!best || perWeek > best.perWeek) best = { dst: dst, gid: gid, qty: qty, buy: buy, sell: sell, rt: rt, perWeek: perWeek };
      }
    });
  });
  if (!best || best.perWeek <= 0) { // reposition empty toward the busiest neighbour, or wait a month
    if (rng.chance(0.35)) { var nb = E.adj[here.sys].filter(function (e) { return e.d <= sh.drive; }); if (nb.length) { var e = rng.pick(nb), sysW = E.worlds.filter(function (w) { return w.sys === e.to; }); if (sysW.length) { sh.at = rng.pick(sysW).id; } } }
    return;
  }
  // roll the purchase: 3d6 - expertise + Friction + world modifier
  var gd = G[best.gid], roll = rng.d(3, 6) - H.expertise + here.fric + Math.round(here.fricMod) + Math.round(here.modNow[best.gid] + WM.Economy.depth(here, best.gid, best.qty, 'buy'));
  var unit = Math.round(gd.price * WM.Economy.chart(roll));
  var tr = WM.Economy.trouble(E, here, rng), qty = best.qty, delay = 0;
  if (tr) { if (tr.kind === 'loss') qty = Math.max(0, Math.round(qty * (1 - tr.v / 10))); else if (tr.kind === 'delay') delay = tr.v * 7; else unit = Math.round(gd.price * WM.Economy.chart(roll + tr.v)); }
  if (unit > best.sell * 1.1 && !tr) return; // walk away from a bad roll before trouble
  var cost = unit * best.qty + (best.rt.hops + 1) * 500 * Math.ceil(sh.cap / 200); // cargo plus refuelling for each spike drill
  H.wealth -= cost; here.stock[best.gid] = Math.max(0, here.stock[best.gid] - best.qty);
  here.balance = (here.balance || 0) + cost; here.exports += cost; here.exportsBy[gd.n] = (here.exportsBy[gd.n] || 0) + cost;
  sh.cargo = { days: best.rt.days + delay, gid: best.gid, qty: qty, paid: cost, from: here.id, to: best.dst.id, path: best.rt.path };
  best.dst.inbound = best.dst.inbound || {}; best.dst.inbound[best.gid] = (best.dst.inbound[best.gid] || 0) + qty;
  sh.eta = best.rt.days + delay; sh.at = best.dst.id;
  var msg = sh.name + ' (' + H.name + ') buys ' + best.qty + ' t of ' + gd.n + ' at ' + here.name + ' for ' + WM.fmtNum(unit) + ' cr/t, bound for ' + best.dst.name + (tr ? ' — trouble: ' + tr.text.toLowerCase() + (tr.kind === 'loss' ? ' (' + tr.v * 10 + '% lost)' : tr.kind === 'delay' ? ' (' + tr.v + ' weeks)' : ' (+' + tr.v + ' Friction)') : '') + '.';
  WM.Economy.log(E, here.id, msg, tr ? 'trouble' : 'trade');
};
WM.Economy.arrive = function (E, sh, rng) {
  var H = E.houses[sh.house], dst = E.worlds[sh.at], c = sh.cargo, G = WM.Economy.GOODS; if (!c) return;
  var gd = G[c.gid];
  if (dst.inbound && dst.inbound[c.gid]) dst.inbound[c.gid] = Math.max(0, dst.inbound[c.gid] - c.qty);
  var roll = rng.d(3, 6) + H.expertise - dst.fric - Math.round(dst.fricMod) + Math.round(dst.modNow[c.gid] + WM.Economy.depth(dst, c.gid, c.qty, 'sell'));
  var unit = Math.round(gd.price * WM.Economy.chart(roll)), qty = c.qty;
  var tr = WM.Economy.trouble(E, dst, rng), delay = 0;
  if (tr) { if (tr.kind === 'loss') qty = Math.max(0, Math.round(qty * (1 - tr.v / 10))); else if (tr.kind === 'delay') delay = tr.v * 7; else unit = Math.round(gd.price * WM.Economy.chart(roll - tr.v)); }
  if (delay > 0) { sh.eta = delay; WM.Economy.log(E, dst.id, sh.name + ' is held up at ' + dst.name + ': ' + tr.text.toLowerCase() + ' (' + tr.v + ' weeks).', 'trouble'); tr = null; delay = 0; }
  var rev = unit * qty, profit = rev - c.paid;
  H.wealth += rev; H.profit += profit; H.deals++;
  dst.stock[c.gid] += qty; dst.balance = (dst.balance || 0) - rev; dst.imports += rev; dst.importsBy[gd.n] = (dst.importsBy[gd.n] || 0) + rev;
  c.path.forEach(function (li) { var f = E.laneFlow[li] = E.laneFlow[li] || { tons: 0, value: 0 }; f.tons += qty; f.value += rev; });
  if (rng.chance(0.08) && (H.hq[dst.id] || 0) < 5 && H.wealth > 4e6 && !H.free) { H.hq[dst.id] = (H.hq[dst.id] || 0) + 1; H.wealth -= [10e3, 25e3, 100e3, 250e3, 500e3][H.hq[dst.id] - 1] || 1e6; WM.Economy.log(E, dst.id, H.name + ' ' + (H.hq[dst.id] === 1 ? 'opens a factor\'s office' : 'expands its headquarters to level ' + H.hq[dst.id]) + ' on ' + dst.name + '.', 'house'); }
  WM.Economy.log(E, dst.id, sh.name + ' sells ' + qty + ' t of ' + gd.n + ' at ' + dst.name + ' for ' + WM.fmtNum(unit) + ' cr/t — ' + (profit >= 0 ? 'profit ' : 'loss ') + WM.fmtNum(Math.abs(profit)) + ' cr' + (tr ? ' (trouble: ' + tr.text.toLowerCase() + ')' : '') + '.', tr ? 'trouble' : 'trade');
  sh.log.unshift({ m: E.month, text: gd.n + ' ' + E.worlds[c.from].name + ' → ' + dst.name + ': ' + (profit >= 0 ? '+' : '−') + WM.fmtNum(Math.abs(profit)) + ' cr' }); if (sh.log.length > 8) sh.log.pop();
  sh.cargo = null; sh.eta = 0;
  if (H.wealth < 0 && !H.free) { WM.Economy.log(E, dst.id, H.name + ' is in arrears; creditors place minders aboard its ships.', 'house'); H.wealth = 2e5; }
  if (H.wealth < -2e5 && H.free) { WM.Economy.log(E, dst.id, H.name + ' goes bankrupt and sells the ' + sh.name + '.', 'house'); H.wealth = rng.int(150, 400) * 1000; H.name = 'Free trader ' + new WM.Language(rng).name(); }
};
WM.Economy.EVENTS = [
  { n: 'Bumper harvest', types: ['Agricultural', 'Livestock'], sMul: 1.8, mod: -1, months: 4, w: function (EW) { return EW.cls === 'Agricultural' ? 3 : 1; } },
  { n: 'Crop blight', types: ['Agricultural'], sMul: 0.3, dMul: 1.5, mod: 2, months: 6, w: function (EW) { return EW.cls === 'Agricultural' || EW.cls === 'Primitive' ? 2 : 0.6; } },
  { n: 'Labour strike', types: ['Tool', 'Consumer', 'Postech'], sMul: 0.4, mod: 1, months: 3, w: function (EW) { return EW.cls === 'Industrial' ? 3 : 0.5; } },
  { n: 'Plague outbreak', types: ['Medical', 'Biotech'], dMul: 3, mod: 2, months: 5, fric: 1, w: function (EW) { return EW.world.biosphere === 'immiscible' || EW.world.biosphere === 'hybrid' ? 2 : 1; } },
  { n: 'New lode discovered', types: ['Mineral', 'Rare'], sMul: 2, mod: -1, months: 8, w: function (EW) { return (EW.world.ext && /Rich/.test(EW.world.ext.resources)) ? 2 : 1; } },
  { n: 'Regulatory crackdown', fric: 2, months: 6, w: function (EW) { return EW.cls === 'Tyrannical' ? 3 : 1; } },
  { n: 'Market liberalisation', fric: -1, months: 12, w: function (EW) { return EW.tags.indexOf('Laissez Faire') >= 0 ? 2 : 0.6; } },
  { n: 'Border war', types: ['Military', 'Survival', 'Medical'], dMul: 2.5, mod: 2, months: 6, trouble: 1, fric: 1, w: function (EW) { return (EW.tags.indexOf('Fractious') >= 0 ? 3 : 0.4) + (/War|Hostile|Aggress/.test((EW.world.ext || {}).posture || '') ? 2 : 0); } },
  { n: 'Pirate raids on the approaches', trouble: 2, months: 4, w: function (EW) { return 1; } },
  { n: 'Luxury craze', types: ['Luxury', 'Cultural'], dMul: 2.2, mod: 1, months: 4, w: function (EW) { return EW.cls === 'Decadent' || EW.cls === 'Cosmopolitan' ? 2.5 : 0.5; } },
  { n: 'Pretech cache unearthed', types: ['Pretech'], sMul: 4, mod: -2, months: 6, w: function (EW) { return EW.profile.output.Pretech > 0 ? 2 : 0.15; } },
  { n: 'Colony expansion drive', types: ['Survival', 'Tool'], dMul: 2.5, mod: 1, months: 8, w: function (EW) { return EW.pop < 1e6 ? 1.5 : 0.4; } }
];
WM.Economy.events = function (E, rng) {
  E.worlds.forEach(function (EW) {
    if (!rng.chance(0.03)) return;
    var ws = WM.Economy.EVENTS.map(function (ev) { return ev.w(EW); }), tot = ws.reduce(function (a, b) { return a + b; }, 0), r = rng() * tot, ev = null;
    for (var i = 0; i < ws.length; i++) { r -= ws[i]; if (r <= 0) { ev = WM.Economy.EVENTS[i]; break; } }
    if (!ev) return;
    EW.shocks.push({ n: ev.n, types: ev.types, sMul: ev.sMul, dMul: ev.dMul, mod: ev.mod || 0, months: ev.months });
    if (ev.fric) EW.fricMod += ev.fric; if (ev.trouble) EW.troubleMod += ev.trouble;
    WM.Economy.log(E, EW.id, ev.n + ' on ' + EW.name + (ev.types ? ' — ' + ev.types.join(', ') + ' markets ' + ((ev.mod || 0) > 0 ? 'tighten' : 'flood') : (ev.fric > 0 ? ' — Friction rises' : ev.fric < 0 ? ' — Friction falls' : ' — trouble on every deal')) + '.', 'event');
  });
};
WM.Economy.log = function (E, wid, text, kind) {
  E.events.unshift({ month: E.month, date: WM.Economy.date(E), world: wid, text: text, kind: kind });
  if (E.events.length > 400) E.events.pop();
};
WM.Economy.date = function (E) { var m = E.month % 12, y = E.year + Math.floor(E.month / 12); return y + '-' + ('0' + (m + 1)).slice(-2); };
WM.Economy.run = function (E, months) { for (var i = 0; i < months; i++) WM.Economy.step(E); };

// resolve a deal for the GM, exactly per the Suns of Gold procedure
WM.Economy.rollDeal = function (E, EW, gid, side, expertise, qty, extraFric, rng) {
  var gd = WM.Economy.GOODS[gid], dice = [rng.int(1, 6), rng.int(1, 6), rng.int(1, 6)], base = dice[0] + dice[1] + dice[2];
  var fr = EW.fric + Math.round(EW.fricMod) + (extraFric || 0), mod = Math.round(EW.modNow[gid]);
  var total = side === 'buy' ? base - expertise + fr + mod : base + expertise - fr + mod;
  var mult = WM.Economy.chart(total), d10 = rng.int(1, 10), thr = EW.trouble + Math.round(EW.troubleMod), tr = null;
  if (d10 <= thr) { var t = (WM.Economy.TROUBLE[EW.cls] || WM.Economy.TROUBLE.Industrial)[rng.int(0, 5)]; tr = { kind: t[0], text: t[1], v: WM.Economy.dice(rng, t[2]), die: t[2] }; }
  return { dice: dice, base: base, fric: fr, mod: mod, expertise: expertise, total: total, mult: mult, unit: Math.round(gd.price * mult), qty: qty, d10: d10, threshold: thr, trouble: tr };
};
