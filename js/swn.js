/* Stars Without Number data: world tables (2d6), world tags (names per SWN; summaries are
   original paraphrase), faction tags, and how each choice drives the physical simulation. */
'use strict';
WM.SWN = {};

WM.SWN.ATMOSPHERE = [
  { roll: [2], n: 'Corrosive', key: 'corrosive', pressure: 1.4, breathable: false, note: 'Damages unprotected gear and flesh; vacc suits needed.' },
  { roll: [3], n: 'Inert gas', key: 'inert', pressure: 1.0, breathable: false, note: 'Unbreathable but harmless; respirators or air tanks required.' },
  { roll: [4], n: 'Airless or thin', key: 'thin', pressure: 0.02, breathable: false, note: 'Vacuum or near-vacuum; full vacc suits.' },
  { roll: [5, 6, 7, 8, 9], n: 'Breathable mix', key: 'breathable', pressure: 1.0, breathable: true, note: 'Humans breathe freely.' },
  { roll: [10], n: 'Thick atmosphere', key: 'thick', pressure: 2.6, breathable: true, note: 'Breathable with filter masks; strong greenhouse.' },
  { roll: [11], n: 'Invasive, toxic', key: 'invasive', pressure: 1.2, breathable: false, note: 'Seeps through ordinary seals; hazmat-grade suits.' },
  { roll: [12], n: 'Corrosive and invasive', key: 'corrinv', pressure: 1.6, breathable: false, note: 'Worst of both; only sealed habitats survive long.' }
];
WM.SWN.TEMPERATURE = [
  { roll: [2], n: 'Frozen', key: 'frozen', base: -42, tiltMul: 1 },
  { roll: [3], n: 'Variable cold-to-temperate', key: 'varcold', base: -9, tiltMul: 1.9 },
  { roll: [4, 5], n: 'Cold', key: 'cold', base: -16, tiltMul: 1 },
  { roll: [6, 7, 8], n: 'Temperate', key: 'temperate', base: 0, tiltMul: 1 },
  { roll: [9, 10], n: 'Warm', key: 'warm', base: 9, tiltMul: 1 },
  { roll: [11], n: 'Variable temperate-to-warm', key: 'varwarm', base: 5, tiltMul: 1.9 },
  { roll: [12], n: 'Burning', key: 'burning', base: 70, tiltMul: 1 }
];
WM.SWN.BIOSPHERE = [
  { roll: [2], n: 'Remnant biosphere', key: 'remnant' },
  { roll: [3], n: 'Microbial life', key: 'microbial' },
  { roll: [4, 5], n: 'No native biosphere', key: 'none' },
  { roll: [6, 7, 8], n: 'Human-miscible biosphere', key: 'miscible' },
  { roll: [9, 10], n: 'Immiscible biosphere', key: 'immiscible' },
  { roll: [11], n: 'Hybrid biosphere', key: 'hybrid' },
  { roll: [12], n: 'Engineered biosphere', key: 'engineered' }
];
WM.SWN.POPULATION = [
  { roll: [2], n: 'Failed colony', key: 'failed', min: 0, max: 0, alien: false },
  { roll: [3], n: 'Outpost', key: 'outpost', min: 200, max: 9000 },
  { roll: [4, 5], n: 'Fewer than a million', key: 'small', min: 10000, max: 950000 },
  { roll: [6, 7, 8], n: 'Several million', key: 'millions', min: 1e6, max: 9e6 },
  { roll: [9, 10], n: 'Hundreds of millions', key: 'hundreds', min: 1e8, max: 9e8 },
  { roll: [11], n: 'Billions', key: 'billions', min: 1e9, max: 9e9 },
  { roll: [12], n: 'Alien inhabitants', key: 'alien', min: 1e6, max: 3e9, alien: true }
];
WM.SWN.TECH = [
  { roll: [2], n: 'TL0', key: 0, note: 'Neolithic' },
  { roll: [3], n: 'TL1', key: 1, note: 'Medieval / early renaissance' },
  { roll: [4, 5], n: 'TL2', key: 2, note: 'Early industrial to 20th century' },
  { roll: [6, 7, 8], n: 'TL3', key: 3, note: 'Early 21st century; no FTL' },
  { roll: [9, 10], n: 'TL4', key: 4, note: 'Baseline postech; spike drives' },
  { roll: [11], n: 'TL4+', key: 4.5, note: 'Postech with specialties' },
  { roll: [12], n: 'TL5', key: 5, note: 'Pretech, Mandate-era mastery' }
];
WM.SWN.roll = function (table, rng) {
  var r = rng.d(2, 6);
  for (var i = 0; i < table.length; i++) if (table[i].roll.indexOf(r) >= 0) return table[i];
  return table[0];
};

/* World tags. fx keys modify simulation parameters (see WM.Planet.paramsFromWorld). */
WM.SWN.TAGS = [
  ['Abandoned Colony', 'An earlier settlement failed here; its ruins remain to be explained.', { ruins: 3 }],
  ['Alien Ruins', 'Remnants of a vanished non-human civilization dot the surface.', { alienRuins: 4 }],
  ['Altered Humanity', 'The locals have been changed — by design, accident, or adaptation.', {}],
  ['Anarchists', 'No central authority; communities cooperate or feud as they please.', { gov: 'Anarchic commune' }],
  ['Anthropomorphs', 'Uplifted animal-hybrid people share or rule the world.', {}],
  ['Area 51', 'The government hides contact with offworlders from the populace.', {}],
  ['Badlands World', 'Ancient war or catastrophe left most land poisoned and wrecked.', { badlands: 1, ruins: 2 }],
  ['Battleground', 'Rival powers fight over this world; its surface is scarred.', { craters: 30, war: 2 }],
  ['Beastmasters', 'Natives bond with and command the local fauna.', {}],
  ['Bubble Cities', 'The population lives in sealed domes against a hostile surface.', { domes: 1 }],
  ['Cheap Life', 'Human life is valued little; violence and indenture are common.', {}],
  ['Civil War', 'The world is torn in a war between rival factions.', { war: 3, polities: 2 }],
  ['Cold War', 'Two or more great powers face off in tense, armed rivalry.', { polities: 2, war: 1 }],
  ['Colonized Population', 'Locals labor under a foreign power that seized their world.', {}],
  ['Cultural Power', 'The world exports art, ideas, or faith across the sector.', {}],
  ['Cybercommunists', 'A totalizing collectivist society enforced through technology.', { gov: 'Cybercommunist collective' }],
  ['Cyborgs', 'Heavy cybernetic augmentation is ordinary here.', {}],
  ['Cyclical Doom', 'A recurring cataclysm periodically wipes the slate clean.', { doom: 1 }],
  ['Desert World', 'Water is scarce; most of the surface is arid.', { landFrac: 0.92, precipMul: 0.35 }],
  ['Doomed World', 'Something will soon render the world uninhabitable.', { doom: 1 }],
  ['Dying Race', 'The natives are fading — infertility, plague, or despair.', { decline: 1 }],
  ['Eugenic Cult', 'A faction breeds or engineers people toward an ideal.', {}],
  ['Exchange Consulate', 'The banker-mediators of the Exchange keep an office here.', {}],
  ['Fallen Hegemon', 'Once the dominant power of the region, now in decline.', { decline: 1, ruins: 1 }],
  ['Feral World', 'Civilization collapsed into savagery and brutal custom.', { techLoss: 1 }],
  ['Flying Cities', 'Cities float above a dangerous or uninhabitable surface.', { flying: 1 }],
  ['Forbidden Tech', 'Someone uses technology banned by sector custom or law.', {}],
  ['Former Warriors', 'A once-martial society now struggles with peace, or vice versa.', {}],
  ['Freak Geology', 'The planet’s geology is bizarre and spectacular.', { freakGeology: 1 }],
  ['Freak Weather', 'Violent, strange, or unpredictable weather dominates life.', { freakWeather: 1 }],
  ['Friendly Foe', 'A hostile group here is oddly helpful to the PCs.', {}],
  ['Gold Rush', 'A valuable discovery has drawn a flood of prospectors.', { goldRush: 1 }],
  ['Great Work', 'The population labors on an enormous project.', {}],
  ['Hatred', 'Locals despise some group with open bigotry.', {}],
  ['Heavy Industry', 'Vast industrial capacity fuels the economy.', {}],
  ['Heavy Mining', 'Extraction dominates; the crust is rich in ore.', { heavyMining: 1 }],
  ['Hivemind', 'Minds are linked into a gestalt consciousness.', { gov: 'Hivemind' }],
  ['Holy War', 'A religious conflict drives violence and politics.', { war: 2 }],
  ['Hostile Biosphere', 'Native life is actively dangerous to humans.', { hostileBio: 1 }],
  ['Hostile Space', 'The system itself is perilous — radiation, debris, raiders.', {}],
  ['Immortals', 'Some or all inhabitants have defeated aging.', {}],
  ['Local Specialty', 'The world produces something prized and unique.', {}],
  ['Local Tech', 'Locals build a technology unavailable elsewhere.', {}],
  ['Major Spaceyard', 'One of the sector’s great shipyards orbits here.', {}],
  ['Mandarinate', 'Rule by an examined bureaucratic elite.', { gov: 'Mandarinate' }],
  ['Mandate Base', 'An old Terran Mandate base survives, perhaps still active.', { ruins: 1 }],
  ['Maneaters', 'The locals practice cannibalism, by need or custom.', {}],
  ['Megacorps', 'Corporations hold the true power on this world.', { gov: 'Corporate oligarchy' }],
  ['Mercenaries', 'The world is known for its soldiers-for-hire.', {}],
  ['Minimal Contact', 'Locals tightly restrict offworld contact.', {}],
  ['Misandry/Misogyny', 'One sex is systematically subordinated.', {}],
  ['Night World', 'The surface is perpetually dark or nearly so.', { night: 1 }],
  ['Nomads', 'Much of the population is mobile — herders, raiders, travelers.', { nomads: 1 }],
  ['Oceanic World', 'Almost the entire surface is water.', { landFrac: 0.035 }],
  ['Out of Contact', 'The world has had no contact with outsiders since the Scream.', {}],
  ['Outpost World', 'A small, specialized installation rather than a true colony.', {}],
  ['Perimeter Agency', 'Agents hunting maltech operate openly here.', {}],
  ['Pilgrimage Site', 'Holy or famous sites draw streams of pilgrims.', {}],
  ['Pleasure World', 'The world exists to entertain and indulge visitors.', {}],
  ['Police State', 'Pervasive surveillance and secret police enforce order.', { gov: 'Police state' }],
  ['Post-Scarcity', 'Material want is solved; other needs drive conflict.', {}],
  ['Preceptor Archive', 'Teachers of the Preceptor Archive maintain a center here.', {}],
  ['Pretech Cultists', 'Cultists hoard or worship Mandate-era artifacts.', {}],
  ['Primitive Aliens', 'Low-tech natives share the world with human settlers.', { primitiveAliens: 1 }],
  ['Prison Planet', 'The world is, or was, a prison.', {}],
  ['Psionics Academy', 'A school trains psychics to control their powers.', {}],
  ['Psionics Fear', 'Psychics are feared and hunted.', {}],
  ['Psionics Worship', 'Psychics are revered or rule outright.', { gov: 'Psychic theocracy' }],
  ['Quarantined World', 'Outsiders are forbidden from landing.', {}],
  ['Radioactive World', 'Radiation saturates the environment.', { radioactive: 1 }],
  ['Refugees', 'A flood of displaced people strains the world.', {}],
  ['Regional Hegemon', 'This world dominates its neighbors.', {}],
  ['Restrictive Laws', 'A thicket of laws binds daily life.', {}],
  ['Revanchists', 'The world burns to reclaim lost territory or glory.', { war: 1 }],
  ['Revolutionaries', 'A revolution is brewing, or just happened.', { war: 1 }],
  ['Rigid Culture', 'Tradition and caste fix everyone’s place.', {}],
  ['Rising Hegemon', 'A power on the rise, gathering influence.', {}],
  ['Ritual Combat', 'Disputes are settled through formal duels.', {}],
  ['Robots', 'Robots are central to the society and economy.', {}],
  ['Seagoing Cities', 'Cities float on the oceans or ride beneath them.', { seaCities: 1 }],
  ['Sealed Menace', 'Something terrible is locked away here.', {}],
  ['Secret Masters', 'Hidden rulers pull the strings.', {}],
  ['Sectarians', 'Bitter religious or ideological factions divide the world.', { polities: 1 }],
  ['Seismic Instability', 'Earthquakes and eruptions are constant hazards.', { seismic: 1 }],
  ['Shackled World', 'Something prevents the inhabitants from leaving.', {}],
  ['Societal Despair', 'A pall of hopelessness hangs over the populace.', {}],
  ['Sole Supplier', 'Only this world produces something vital.', {}],
  ['Taboo Treasure', 'A valued export is illegal or abhorrent elsewhere.', {}],
  ['Terraform Failure', 'Terraforming broke down and the world is reverting.', { terraformFail: 1 }],
  ['Theocracy', 'Religious authorities rule.', { gov: 'Theocracy' }],
  ['Tomb World', 'Everyone is dead; the cities stand empty.', { tomb: 1, ruins: 4 }],
  ['Trade Hub', 'Commerce from across the sector passes through.', {}],
  ['Tyranny', 'A brutal ruler or regime oppresses the people.', { gov: 'Autocracy' }],
  ['Unbraked AI', 'An unshackled artificial intelligence is at work.', { gov: 'AI custodianship' }],
  ['Urbanized Surface', 'A planet-spanning city covers much of the land.', { urban: 1 }],
  ['Utopia', 'An apparently perfect society — with a secret price.', {}],
  ['Warlords', 'Armed strongmen carve the world into fiefs.', { war: 2, polities: 4 }],
  ['Xenophiles', 'The locals love aliens and the alien.', {}],
  ['Xenophobes', 'The locals despise outsiders.', {}],
  ['Zombies', 'A plague of the walking dead, or something like it.', { decline: 1 }]
].map(function (t) { return { n: t[0], d: t[1], fx: t[2] }; });

WM.SWN.tagByName = function (n) { for (var i = 0; i < WM.SWN.TAGS.length; i++) if (WM.SWN.TAGS[i].n === n) return WM.SWN.TAGS[i]; return null; };

/* Faction rules (SWN faction game): attributes 1-8, HP = 4 + XP-from-ratings; assets abbreviated */
WM.SWN.FACTION_TAGS = ['Colonists', 'Deep Rooted', 'Eugenics Cult', 'Exchange Consulate', 'Fanatical', 'Imperialists', 'Machiavellian', 'Mercenary Group', 'Perimeter Agency', 'Pirates', 'Planetary Government', 'Plutocratic', 'Preceptor Archive', 'Psychic Academy', 'Savage', 'Scavengers', 'Secretive', 'Technical Expertise', 'Theocratic', 'Warlike'];
WM.SWN.FACTION_GOALS = ['Military Conquest', 'Commercial Expansion', 'Intelligence Coup', 'Planetary Seizure', 'Expand Influence', 'Blood the Enemy', 'Peaceable Kingdom', 'Destroy the Foe', 'Inside Enemy', 'Invincible Valor', 'Wealth of Worlds', 'Technological Expansion'];
WM.SWN.ASSETS = {
  Force: ['Security Personnel', 'Hitmen', 'Militia Unit', 'Heavy Drop Assets', 'Elite Skirmishers', 'Hardened Personnel', 'Guerrilla Populace', 'Zealots', 'Cunning Trap', 'Counterintel Unit', 'Beachhead Landers', 'Extended Theater', 'Strike Fleet', 'Postech Infantry', 'Blockade Fleet', 'Pretech Logistics', 'Psychic Assassins', 'Pretech Infantry', 'Planetary Defenses', 'Gravtank Formation', 'Deep Strike Landers', 'Integral Protocols', 'Space Marines', 'Capital Fleet'],
  Cunning: ['Smugglers', 'Informers', 'False Front', 'Lobbyists', 'Saboteurs', 'Blackmail', 'Seductress', 'Cyberninjas', 'Stealth', 'Covert Shipping', 'Party Machine', 'Vanguard Cadres', 'Tripwire Cells', 'Seditionists', 'Organization Moles', 'Cracked Comms', 'Boltholes', 'Transport Lockdown', 'Covert Transit Net', 'Demagogue', 'Popular Movement', 'Book of Secrets', 'Treachery', 'Panopticon Matrix'],
  Wealth: ['Franchise', 'Harvesters', 'Local Investments', 'Freighter Contract', 'Lawyers', 'Union Toughs', 'Surveyors', 'Postech Industry', 'Laboratory', 'Mercenaries', 'Shipping Combine', 'Monopoly', 'Medical Center', 'Bank', 'Marketers', 'Pretech Researchers', 'Blockade Runners', 'Venture Capital', 'R&D Department', 'Commodities Broker', 'Pretech Manufactory', 'Hostile Takeover', 'Transit Web', 'Scavenger Fleet']
};
WM.SWN.genFaction = function (rng, name, opts) {
  opts = opts || {};
  var big = opts.size || rng.pick(['minor', 'minor', 'major', 'major', 'great']);
  var spread = { minor: [[3, 1, 1], [1, 3, 1], [1, 1, 3]], major: [[4, 3, 2], [3, 4, 2], [2, 3, 4], [4, 2, 3]], great: [[6, 5, 3], [5, 6, 4], [4, 5, 6], [6, 4, 5]] }[big];
  var s = rng.pick(spread), F = { force: s[0], cunning: s[1], wealth: s[2] };
  var xpH = [0, 1, 2, 4, 6, 9, 12, 16, 20];
  F.hp = 4 + xpH[F.force] + xpH[F.cunning] + xpH[F.wealth];
  F.name = name; F.size = big;
  F.tag = opts.tag || rng.pick(WM.SWN.FACTION_TAGS);
  F.goal = rng.pick(WM.SWN.FACTION_GOALS);
  var nA = big === 'minor' ? 2 : big === 'major' ? 4 : 6, assets = [];
  for (var a = 0; a < nA; a++) {
    var stat = rng.pick(['Force', 'Cunning', 'Wealth']), lvl = F[stat.toLowerCase()];
    var list = WM.SWN.ASSETS[stat], hi = Math.min(list.length - 1, lvl * 3 + 1);
    assets.push(stat.charAt(0) + ': ' + list[rng.int(0, hi)]);
  }
  F.assets = assets;
  F.homeworld = opts.homeworld || '';
  return F;
};

/* Stars */
WM.SWN.STARS = [
  { n: 'Red dwarf (M)', w: 40, lum: 0.04, col: '#ff7a59', tidalChance: 0.55 },
  { n: 'Orange dwarf (K)', w: 20, lum: 0.35, col: '#ffb46b', tidalChance: 0.1 },
  { n: 'Yellow dwarf (G)', w: 18, lum: 1.0, col: '#fff3a8', tidalChance: 0.02 },
  { n: 'White star (F)', w: 8, lum: 3.0, col: '#f7f7ff', tidalChance: 0.0 },
  { n: 'Blue-white star (A)', w: 3, lum: 15, col: '#bcd4ff', tidalChance: 0 },
  { n: 'Red giant', w: 3, lum: 200, col: '#ff5533', tidalChance: 0 },
  { n: 'White dwarf', w: 3, lum: 0.01, col: '#e0e8ff', tidalChance: 0.6 },
  { n: 'Binary pair', w: 5, lum: 1.4, col: '#ffe6b0', tidalChance: 0.05 }
];
WM.SWN.OTHER = ['Gas giant mine', 'Asteroid belt', 'Research base', 'Deep-space station', 'Ring station', 'Derelict vessel', 'Moon base', 'Refueling station', 'Ancient orbital ruin', 'Smugglers’ asteroid', 'Brown dwarf', 'Comet cloud'];

/* Roll a complete SWN primary world */
WM.SWN.rollWorld = function (rng, name) {
  var w = {
    name: name, seed: Math.floor(rng() * 1e9).toString(36),
    atmosphere: WM.SWN.roll(WM.SWN.ATMOSPHERE, rng).key,
    temperature: WM.SWN.roll(WM.SWN.TEMPERATURE, rng).key,
    biosphere: WM.SWN.roll(WM.SWN.BIOSPHERE, rng).key,
    population: WM.SWN.roll(WM.SWN.POPULATION, rng).key,
    tech: WM.SWN.roll(WM.SWN.TECH, rng).key,
    tags: []
  };
  var t1 = rng.pick(WM.SWN.TAGS), t2 = rng.pick(WM.SWN.TAGS);
  while (t2 === t1) t2 = rng.pick(WM.SWN.TAGS);
  w.tags = [t1.n, t2.n];
  // keep a few physical tags consistent
  if (w.tags.indexOf('Oceanic World') >= 0 && w.tags.indexOf('Desert World') >= 0) w.tags[1] = rng.pick(WM.SWN.TAGS.filter(function (t) { return t.n !== 'Desert World' && t.n !== 'Oceanic World'; })).n;
  if (w.population === 'failed' && w.tags.indexOf('Abandoned Colony') < 0 && rng.chance(0.4)) w.tags[1] = 'Abandoned Colony';
  return w;
};
WM.SWN.find = function (table, key) { for (var i = 0; i < table.length; i++) if (table[i].key === key) return table[i]; return table[0]; };

/* Sector: 8 columns x 10 rows hex map, 20+1d10 systems */
WM.SWN.genSector = function (seed) {
  var rng = WM.RNG('sector:' + seed), lang = new WM.Language(rng);
  var sector = { seed: seed, name: lang.name() + ' Sector', cols: 8, rows: 10, systems: [] };
  var count = 20 + rng.d(1, 10), used = {};
  while (sector.systems.length < count) {
    var c = rng.int(0, 7), r = rng.int(0, 9), key = c + ',' + r;
    if (used[key]) continue; used[key] = 1;
    var star = rng.weighted(WM.SWN.STARS);
    var sys = { col: c, row: r, hex: ('0' + c).slice(-2) + ('0' + r).slice(-2), name: lang.name(), star: star.n, starCol: star.col, lum: star.lum, worlds: [], other: [] };
    var nW = 1 + (rng.chance(0.3) ? rng.int(1, 2) : 0);
    for (var w = 0; w < nW; w++) {
      var wn = w === 0 ? sys.name : (rng.chance(0.5) ? sys.name + ' ' + ['II', 'III', 'IV', 'V'][w - 1] : lang.name());
      var world = WM.SWN.rollWorld(rng, wn);
      world.tidalLock = rng.chance(star.tidalChance);
      world.star = star.n; world.lum = star.lum;
      sys.worlds.push(world);
    }
    var nO = rng.int(0, 3);
    for (var o = 0; o < nO; o++) sys.other.push(rng.pick(WM.SWN.OTHER));
    sector.systems.push(sys);
  }
  // spike-drive lanes: link systems within 2-3 hexes to sketch common routes
  sector.lanes = [];
  sector.systems.forEach(function (a, ia) {
    var near = sector.systems.map(function (b, ib) { return { ib: ib, d: WM.SWN.hexDist(a, b) }; }).filter(function (o) { return o.ib !== ia && o.d <= 3; }).sort(function (x, y) { return x.d - y.d; }).slice(0, 2);
    near.forEach(function (o) { if (ia < o.ib || !sector.lanes.some(function (l) { return l[0] === o.ib && l[1] === ia; })) sector.lanes.push([ia, o.ib, o.d]); });
  });
  // sector-level factions
  sector.factions = [];
  var nF = rng.int(4, 7);
  for (var f = 0; f < nF; f++) {
    var home = rng.pick(sector.systems);
    sector.factions.push(WM.SWN.genFaction(rng, lang.name() + ' ' + rng.pick(['Combine', 'Concord', 'Hegemony', 'Syndicate', 'Directorate', 'Compact', 'League', 'Brotherhood', 'Consortium', 'Covenant']), { homeworld: home.name }));
  }
  return sector;
};
WM.SWN.hexDist = function (a, b) { // odd-q offset (SWN columns)
  function cube(c, r) { var x = c, z = r - (c - (c & 1)) / 2; return [x, -x - z, z]; }
  var A = cube(a.col, a.row), B = cube(b.col, b.row);
  return Math.max(Math.abs(A[0] - B[0]), Math.abs(A[1] - B[1]), Math.abs(A[2] - B[2]));
};
