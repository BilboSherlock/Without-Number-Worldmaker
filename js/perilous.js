/* "Perilous" procedures — a discovery/danger layer for hexcrawl-style play on generated worlds
   and space lanes. Original tables written for this tool, in the system-neutral spirit of
   The Perilous Void (Lampblack & Brimstone); none of that book's text is reproduced here. */
'use strict';
WM.Perilous = {};

WM.Perilous.T = {
  adj: ['Drowned', 'Hollow', 'Singing', 'Shattered', 'Burning', 'Silent', 'Weeping', 'Glass', 'Rusted', 'Forgotten', 'Crooked', 'Bleeding', 'Pale', 'Hungry', 'Iron', 'Sunken', 'Starless', 'Whispering', 'Broken', 'Ashen', 'Crystal', 'Black', 'Coiled', 'Last', 'Severed', 'Gilded', 'Feral', 'Nameless'],
  noun: ['Spire', 'Maw', 'Reach', 'Expanse', 'Choir', 'Wound', 'Crown', 'Garden', 'Engine', 'Vault', 'Throat', 'Cradle', 'Mirror', 'Labyrinth', 'Furnace', 'Gate', 'Shelf', 'Scar', 'Hive', 'Beacon', 'Graveyard', 'Steppe', 'Tower', 'Shallows', 'Basin', 'Anvil', 'Lantern', 'Orchard'],
  discovery: {
    Anomaly: ['gravity runs sideways across a valley floor', 'a pocket of air that replays sounds from centuries ago', 'stone that is warm to the touch and slowly pulses', 'an aurora that hangs at ground level', 'water flowing uphill into a cave mouth', 'a circle where compasses and nav-gear all point inward', 'time runs measurably slow within a ring of standing pillars', 'a lake whose surface reflects a different sky'],
    Landmark: ['a colossal skeleton half-buried in the dunes', 'a Mandate-era terraforming tower, still humming', 'a natural arch big enough to fly a frigate through', 'a crater lake ringed with basalt columns', 'a cliff carved with a thousand identical faces', 'a petrified forest of glassy trees', 'a canyon that whistles a single note in the wind', 'a geyser field that erupts in perfect sequence'],
    Salvage: ['a crashed lifeboat with a sealed cryo-pod', 'a cache of pretech medical supplies', 'a buried armory, its door code still blinking', 'the black box of a lost survey ship', 'a vein of exotic crystal exposed by a landslide', 'a derelict mining crawler with a working reactor', 'a library core in an unfamiliar format', 'a shrine piled with offerings of old credits']
  },
  danger: {
    Hazard: ['a sinkhole field hidden under a crust of salt', 'a toxic gas seep that pools at night', 'a rockfall waiting for one more footstep', 'a flash-flood channel that fills without warning', 'an unexploded orbital munition', 'a radiation hotspot around a cracked reactor', 'quicksand of fine regolith', 'a storm front that moves against the wind'],
    Creature: ['a pack hunter that mimics distress beacons', 'a swarm of metal-eating mites', 'a territorial beast the size of a grav-tank', 'an ambush predator camouflaged as rock', 'parasitic spores that seek warm bodies', 'a migrating herd that tramples all in its path', 'a burrowing worm drawn by vibration', 'a flock of razor-winged gliders'],
    Entity: ['a rogue maintenance AI that "repairs" visitors', 'a psychic echo that wears the faces of the dead', 'a hermit who claims to be the last Mandate governor', 'an alien intelligence dormant in the bedrock', 'a cult that greets strangers too warmly', 'a malfunctioning war-robot still fighting the Scream war', 'a presence felt only by psychics', 'scavenger clans who trade in captured offworlders']
  },
  voidHazard: ['micrometeoroid squall', 'drive-field resonance with a dead star', 'pirate picket at the jump point', 'navigational ghost — a false beacon', 'radiation storm from a flaring primary', 'derelict debris field', 'metadimensional riptide (+1 day)', 'nothing — an eerily quiet passage', 'customs cutter demanding papers', 'a distress call of uncertain origin'],
  impression: ['The first thing visitors notice is the {sense}.', 'Everyone who lands remembers the {sense}.', 'Orbit reveals {sight}.'],
  sense: ['smell of ozone and wet stone', 'unbroken silence of the wind', 'bruise-coloured sky at dawn', 'constant distant thunder', 'gritty taste of the air', 'oppressive weight of the gravity', 'sweet rot of alien blooms', 'chorus of things calling at dusk'],
  sight: ['glittering city-lights strung along the coasts', 'a single scar of a canyon splitting a continent', 'great white storm-spirals', 'patches of impossible colour across the land', 'dark seas veined with bioluminescence', 'a ring of debris catching the sunlight'],
  question: ['Who controlled this place before the Scream, and what did they leave behind?', 'What do the locals refuse to talk about?', 'Which faction would pay most for what lies at {site}?', 'What happens here every few years that the newcomers don’t know about?', 'Who is already exploring {site}, and why haven’t they come back?', 'What does the world need that it cannot make?']
};

WM.Perilous.placeName = function (rng) { return 'The ' + rng.pick(WM.Perilous.T.adj) + ' ' + rng.pick(WM.Perilous.T.noun); };

// Choose sites on the generated planet, biased by environment
WM.Perilous.sites = function (W, P, rng, count) {
  var g = W.grid, sites = [], tries = 0;
  var land = [];
  for (var i = 0; i < g.N; i++) if (W.elev[i] > 0 || !P.hasOceans) land.push(i);
  if (!land.length) for (i = 0; i < g.N; i++) land.push(i);
  while (sites.length < count && tries++ < count * 30) {
    var c = rng.pick(land);
    if (sites.some(function (s) { var dx = g.x[s.cell] - g.x[c], dy = g.y[s.cell] - g.y[c], dz = g.z[s.cell] - g.z[c]; return dx * dx + dy * dy + dz * dz < 0.02; })) continue;
    var isDanger = rng.chance(0.5), cat, text;
    if (isDanger) {
      cat = W.volc[c] > 0.4 || W.elev[c] > 2500 ? 'Hazard' : (P.biosphere === 'none' ? rng.pick(['Hazard', 'Entity']) : rng.pick(['Hazard', 'Creature', 'Creature', 'Entity']));
      if (P.radioactive && rng.chance(0.3)) cat = 'Hazard';
      text = rng.pick(WM.Perilous.T.danger[cat]);
    } else {
      cat = rng.pick(['Anomaly', 'Landmark', 'Salvage']);
      if (P.ruinsHint && rng.chance(0.4)) cat = 'Salvage';
      text = rng.pick(WM.Perilous.T.discovery[cat]);
    }
    sites.push({ cell: c, name: WM.Perilous.placeName(rng), kind: isDanger ? 'danger' : 'discovery', cat: cat, text: text, threat: isDanger ? rng.pick(['low', 'moderate', 'moderate', 'high', 'deadly']) : null });
  }
  return sites;
};

WM.Perilous.worldNotes = function (W, P, rng, sites) {
  var T = WM.Perilous.T;
  var imp = rng.pick(T.impression).replace('{sense}', rng.pick(T.sense)).replace('{sight}', rng.pick(T.sight));
  var qs = rng.shuffle(T.question.slice()).slice(0, 3).map(function (q) { return q.replace('{site}', sites.length ? rng.pick(sites).name : 'the ruins'); });
  return { impression: imp, questions: qs };
};

WM.Perilous.lane = function (rng, dist) {
  var T = WM.Perilous.T, n = Math.max(1, dist), out = [];
  for (var i = 0; i < n; i++) out.push(rng.pick(T.voidHazard));
  return { days: dist * 6 + rng.int(0, 3), events: out };
};
