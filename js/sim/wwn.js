/* Worlds Without Number tag layer (Kevin Crawford / Sine Nomine). The tag NAMES follow the book's Wilderness, Ruin,
   Community, Court and Faction tag lists; the one-line summaries, placement rules and numeric effects below are this
   tool's own wording and modelling, not book text.

   How the tags enter generation:
   - Wilderness and Ruin tags are points of interest. Each gets two tags (as the book does) and a place on the map chosen
     by habitat (mountain, marsh, desert, coast...). Before the history runs, they change the ground: cursed land and
     toxic ruins cut habitability, healing springs raise it, motherlodes and old mines add deposits, treacherous terrain
     slows travel, remnant roads become tracks the transport model builds on.
   - Community tags attach to cities, after the cities exist: trade pull, size, roles and the owner's stability.
   - Court tags attach to polities and feed their stability.
   - Faction tags attach to the sector factions.
   Tags can also be forced from the world form (P.wwnTags). */
'use strict';
WM.WWN = { cat: {} };

/* Row format:  Name | summary | habitat spec | effects
   spec: space-separated flags; plain = favoured, !x = excluded, ^x = required.
   effects: key:value pairs. hab = habitability multiplier and habAdd = flat bonus around the site (rad km), move = travel
   pace multiplier, dep = deposit type, road = remnant road, att = freight attraction, pop = population multiplier,
   role = city role, stab = polity stability change. */
WM.WWN.RAW = {
  wilderness: [
    'Abandoned Village|A frontier village emptied by raiders, plague or something worse|plain forest hill !remote|',
    'Ancient Monument|A vast monument to a vanished polity dominates the hex|plain hill desert|',
    'Ancient Guardians|Sentinels of a dead realm still keep their post|mount desert hill|',
    'Arratu Land|A pocket of alien waste where the world has curdled|remote desert tundra|hab:0.15,rad:250',
    'Bandit Lair|Outlaws raid the settled lands from a hideout here|forest hill mount near|hab:0.8',
    'Blighted Tribe|A tribe twisted by blight or curse haunts the area|swamp forest remote|hab:0.7',
    'Beast Swarm|Packs or swarms of beasts infest the land|forest plain swamp|hab:0.75',
    'Broken Infrastructure|The wreck of an old road, canal or bridge system|plain river|road:1',
    'Chokepoint|A narrow pass or ford that all traffic must use|mount river coast|',
    'Criminal Meet|Neutral ground where smugglers and thieves deal|near coast river|',
    'Collapsed Deep|A cave-in has opened a way into the underworld|mount hill|hab:0.8',
    'Cryptic Art|Carvings or earthworks whose purpose nobody knows|plain desert hill|',
    'Cursed Land|A haunted tract where nothing prospers|swamp forest remote|hab:0.4,rad:200',
    'Demihuman Community|A settlement of non-human folk keeps to itself|forest mount hill|habAdd:0.05',
    'Decayed Working|A failing magical project leaks power|remote|hab:0.7',
    'Devil Grove|A grove given over to dark powers|forest|hab:0.6',
    'Disused Mine|An abandoned mine, perhaps not empty|mount hill|dep:iron',
    'Hermitage|A hermit or small order has withdrawn from the world|mount forest remote|',
    'Healing Terrain|Land whose air, water or growth mends the sick|forest wet|habAdd:0.12',
    'Historical Survival|A pocket where an earlier age lives on|remote|',
    'Isolated Academy|A school of lore far from any city|mount remote|',
    'Lost Battlefield|Where a great battle was fought and still unquiet|plain|',
    'Labyrinthine Tangle|Gorges, thickets or bogs that swallow travellers|mount swamp forest|move:0.5',
    'Lost City|A forgotten city waits under the growth|jungle desert forest|',
    'Magical Springs|Springs with strange properties|mount hill volc|habAdd:0.1',
    'Migration Path|Great herds or flocks pass through each year|plain|',
    'Military Outpost|A garrison holds the frontier here|near hill mount|',
    'Motherlode|An unusually rich seam of ore or gems|mount|dep:gold',
    'Monstrous Beast|One huge creature rules the area|forest mount remote|hab:0.8',
    'Nomad Camp|Herders or raiders camp here for the season|plain desert tundra|',
    'Outsider Enclave|Beings from beyond hold a foothold on the land|remote|hab:0.6',
    'Perilous Path|The only way through is dangerous|mount|move:0.75',
    'Overgrown Tomb|A tomb swallowed by the wilds|forest jungle|',
    'Pilgrimage Site|A holy place draws travellers from far away|mount hill|',
    'Precious Game|Prized animals make the hunting rich and contested|forest tundra|habAdd:0.06',
    'Refugee Camp|Displaced people shelter in makeshift huts|near|',
    'Rampant Experiment|A wizard’s experiment has gotten loose|remote|hab:0.7',
    'Remnant Road|A well-built ancient road still carries traffic|plain|road:1',
    'Remote Monastery|A cloister keeps its secrets in the wilds|mount remote|',
    'Savage Hamlet|A brutal little community follows harsh custom|forest swamp|',
    'Ruined Fortification|A broken fort with a bad history|hill mount|',
    'Sculpted Terrain|The land itself was shaped by great labour or power|plain hill|',
    'Seductive Peril|A beautiful place that kills the unwary|forest swamp coast|',
    'Toxic Ruins|Ruins that poison those who linger|desert remote|hab:0.3',
    'Taboo Territory|Locals refuse to enter, for reasons they will not give|remote|hab:0.5',
    'Treacherous Terrain|Sinkholes, quicksand or crevasses make travel deadly|swamp mount tundra|move:0.6',
    'Twisted Fauna|Local animals have been warped into something wrong|remote|hab:0.8',
    'Working Wreckage|The remains of a once-great magical work|remote|',
    'Uncanny Weather|Weather here follows no natural pattern|mount coast|hab:0.85,move:0.85',
    'Zealot Colony|Fanatics have founded a colony away from the world|remote|'
  ],
  ruin: [
    'Ancient Archives|Records of a lost age survive intact|desert mount hill|',
    'Automaton Servants|Constructs still tend the halls|desert hill|',
    'Aspiring Conqueror|A would-be warlord gathers strength in the ruin|hill mount|hab:0.85',
    'Birthing Cyst|Something is growing in the depths and will soon emerge|swamp remote|hab:0.6',
    'Bitter Remnants|Descendants of the builders cling to a grudge|remote|',
    'Cyclical Doom|A disaster recurs on a schedule the builders could not stop|remote|',
    'Civil War|Factions inside the ruin are at each other’s throats|hill mount|',
    'Decrepit Structure|The place is failing and may collapse|plain hill|',
    'Desperate Hunger|Starving inhabitants will do anything for food|desert tundra|',
    'Distant Gate|A portal leads somewhere far away|remote|',
    'Dire Tombs|The dead of a great house rest here, uneasily|hill desert forest|',
    'Dungeon Heart|A living core powers and shapes the ruin|mount|',
    'Experimental Lab|Failed research left dangers behind|remote|hab:0.8',
    'Fallen Sanctuary|A holy place defiled and abandoned|hill mount forest|',
    'Failed Intrusion|An earlier expedition went in and did not come out|remote|',
    'False Front|The visible ruin hides what is really going on|plain hill|',
    'Feral Magic|Raw sorcery runs wild in the walls|remote|hab:0.7',
    'Freshly Looted|Someone has just stripped the place|near|',
    'Flooded Halls|Water has taken the lower levels|swamp coast river lake|',
    'Friendly Foes|Inhabitants who look like enemies prove open to talk|forest hill|',
    'Hidden Within|Something secret is concealed inside|mount hill|',
    'Hiveminded Natives|The residents act as one mind|remote|hab:0.8',
    'Hospitable Natives|Residents welcome visitors, for their own reasons|forest hill|habAdd:0.05',
    'Infectious Miasma|Disease or fume saturates the site|swamp jungle|hab:0.4,rad:150',
    'Hostile Environment|The setting itself is deadly|desert tundra volc mount|hab:0.5',
    'Invincible Delusion|A ruler sure of victory leads doomed followers|hill|',
    'Lethal Treasure|The rewards here are traps in themselves|desert hill|',
    'Lingering Curse|An old curse still works on all who enter|swamp forest remote|hab:0.5',
    'Limited Access|The place can only be entered in a particular way|mount coast|',
    'Living Dungeon|The ruin behaves like a creature|remote|',
    'Lost Colony|A colony cut off long ago still survives|remote island coast|',
    'Monster Forge|Creatures are bred or made here|remote volc mount|hab:0.7',
    'Magical Wonder|A marvel of sorcery still works|hill mount|habAdd:0.06',
    'Outsider Domain|Beings from beyond have claimed the ruin|remote|hab:0.4',
    'Precious Resource|The ruin sits on something valuable|mount hill desert|dep:copper',
    'Recruiting Drive|Those inside are gathering followers|near hill|',
    'Raider Lair|Marauders base themselves in the ruin|hill mount desert|hab:0.8',
    'Religious Zealots|A fervent sect holds the place|hill desert|',
    'Rigid Hierarchy|A strict order governs every room|hill|',
    'Sacrificial Bargain|The ruin’s power demands regular payment|remote|',
    'Royal Refuge|A fallen royal line hides here|mount forest|',
    'Sealed Evil|A great evil was locked away, and the seals are weakening|mount remote|hab:0.4',
    'Secret Alliance|Unlikely allies meet in secret|near|',
    'Spatial Flux|Distances and directions inside cannot be trusted|remote|',
    'Shifting Interior|The layout changes between visits|remote|',
    'Surfacer Hideout|Underground folk keep a way to the surface here|mount hill|',
    'Taboo Place|Even the inhabitants avoid its worst parts|remote|',
    'Useless Treasure|The prize is worthless to everyone but a few|desert|',
    'Things Below|Something ancient lies in the lowest levels|mount|hab:0.7',
    'Wizard’s Lair|A sorcerer has made the ruin a home|mount forest remote|'
  ],
  community: [
    'Ancient Infrastructure|Old roads, aqueducts or walls still serve the people|old|att:1.15,role:ancient infrastructure',
    'Blood Feud|Two families’ feud divides the streets|big|stab:-0.03',
    'Bad Neighbors|A hostile power sits uncomfortably close|border|stab:-0.03',
    'Brilliant Innovation|A local invention is changing how people live|big|att:1.3,role:innovation centre',
    'Broken Spirits|Hopelessness has drained the place of initiative|war|pop:0.95,att:0.9',
    'Criminal Bosses|Organised crime runs much of the town|big port|att:1.1,stab:-0.03',
    'Corrupt Laws|Law is for sale and the poor pay for it|big|att:0.95,stab:-0.03',
    'Cultural Center|Art, learning and fashion spread outward from here|big|att:1.4,role:cultural centre',
    'Cursed Circumstances|A lingering curse blights its fortunes|small|pop:0.9,att:0.9',
    'Decaying Working|An old magical engine that sustains the place is failing|old|att:0.95',
    'Decadent Locals|Comfort has softened the people|big|stab:-0.02',
    'Demihuman Populace|Non-human folk make up much of the population|!big|role:demihuman quarter',
    'Dueling Lords|Rival nobles split authority|-|stab:-0.04',
    'Faded Remnant|A shrunken remnant of something greater|old|pop:0.85',
    'Enemy Within|A hidden hostile faction operates in the city|big|stab:-0.03',
    'Fallen Prosperity|Wealth collapsed within living memory|-|pop:0.9,att:0.85',
    'Foreign Enclave|A foreign community holds a protected quarter|port|att:1.15,role:foreign enclave',
    'Heavy Fortification|Massive walls and garrisons dominate|border war mount|role:fortress',
    'Guild Oligarchy|The guilds govern in all but name|big port|att:1.15',
    'Hidden Ruler|The real ruler is never seen|big|',
    'Hostile Terrain|The surroundings make every day a struggle|mount remote|pop:0.9',
    'Inherited Architecture|Built in and around structures far older than the town|old|',
    'Incompetent Leaders|Those in charge bungle everything they touch|-|stab:-0.04',
    'Inhuman Cooperation|Humans and non-human neighbours work together|small|',
    'Lawless Class|One class stands above the law|big|stab:-0.02',
    'Magical Academy|A school of sorcery shapes the town|big|att:1.2,role:magical academy',
    'Martial Tradition|Warrior culture runs deep|border war|role:martial tradition',
    'Mistreated Blighted|A despised afflicted group lives on the margins|-|',
    'Miserable Penury|Poverty is the norm|small|att:0.85,pop:0.95',
    'Monstrous Tribute|The town pays tribute to something fearsome|remote small|att:0.9',
    'Neglectful Ruler|The ruler has stopped paying attention|remote|stab:-0.03',
    'Pilgrimage Site|Pilgrims arrive all year to visit a holy place|-|att:2,role:pilgrimage site',
    'New Industry|A new trade is booming|-|att:1.35,pop:1.1',
    'Plagued City|Disease is endemic and feared|big|pop:0.85,att:0.85',
    'Population Boom|Newcomers are flooding in|-|pop:1.25',
    'Rebel Stronghold|Rebels hold the town or its hinterland|remote mount|stab:-0.04',
    'Raider Scourge|Raiders strike from land or sea|border coast|att:0.9',
    'Rigid Castes|Birth fixes everyone’s place|-|',
    'Scars of War|The wounds of a recent war are still fresh|war|pop:0.92',
    'Secret Treachery|A plot is brewing in the shadows|big|stab:-0.03',
    'Seat of Rule|The ruler’s court and government sit here|^capital|att:1.3,role:seat of rule',
    'Sinking City|The ground is subsiding or the sea is rising|^coast low|pop:0.9',
    'Theocratic Authorities|Priests hold the real power|-|',
    'Trade Hub|Commerce from all around passes through|port big|att:2.5,role:trade hub',
    'Toxic Economy|The main industry poisons its surroundings|ore|att:1.1,pop:0.95',
    'Unique Product|The town makes something nobody else can|-|att:1.6,role:unique product',
    'Upstart Faith|A new religion is spreading fast|-|',
    'Widespread Prosperity|Most residents live comfortably|-|att:1.2,pop:1.1',
    'Warring Council|The ruling council is split into hostile blocs|-|stab:-0.03',
    'Xenophobic Locals|Strangers are barely tolerated|remote|att:0.85'
  ],
  court: [
    'Affliction’s Mark|The ruling line carries a visible curse or illness|-|stab:-0.03',
    'Awesome Legitimacy|No one questions their right to rule|old|stab:0.1',
    'Ancestral Obligation|An old oath binds the rulers’ choices|old|',
    'Awkward Birth|The heir’s parentage is in doubt|monarchy|stab:-0.03',
    'Blandished Leadership|The ruler is steered by flatterers|-|stab:-0.02',
    'Capricious Orders|Commands change with the ruler’s mood|monarchy|stab:-0.04',
    'Cadet Branches|Younger branches hold power of their own|monarchy|',
    'Cultural Insignia|Symbols and ritual hold the court together|old|stab:0.03',
    'Daring Ambition|A bold plan could make or break the realm|-|',
    'Decadent Court|Excess and display consume the treasury|rich|stab:-0.03',
    'Dark Secret|Something shameful, if revealed, would topple the rulers|-|stab:-0.02',
    'Devil’s Bargain|The rulers owe a terrible debt|-|stab:-0.03',
    'Diplomatic Demands|A powerful neighbour demands concessions|small|stab:-0.02',
    'Excess Heirs|Too many claimants crowd the succession|monarchy|stab:-0.03',
    'Disputed Inheritance|Who rules next is far from settled|monarchy|stab:-0.05',
    'False Prize|The court chases something that is not what it seems|-|',
    'Fatal Extravagance|Spending is driving the realm to ruin|rich|stab:-0.04',
    'Foreign Ties|The court is bound to a foreign power|-|',
    'Forbidden Romance|A love affair threatens the court’s plans|monarchy|',
    'Gate Keeper|The court controls a vital crossing or passage|-|stab:0.03',
    'Hidden Blight|A secret rot is spreading through the realm|-|stab:-0.03',
    'Impure Blood|The rulers’ pedigree is questioned|monarchy|stab:-0.02',
    'Hopeless Rival|A rival with no chance refuses to give up|-|',
    'Inadequate Tools|The realm lacks the means for what it must do|small|stab:-0.02',
    'Inept Ruler|The one at the top is unequal to the job|-|stab:-0.05',
    'Lost Purpose|The institution has forgotten why it exists|old|stab:-0.02',
    'Iron Law|Rigid law binds ruler and subject alike|theo|stab:0.05',
    'Magical Subversion|Sorcery is quietly bending the court|-|stab:-0.02',
    'Ministerial Capture|Officials rule in the ruler’s name|rich|stab:-0.02',
    'New Opportunity|Fortune has just opened a door|-|stab:0.03',
    'New Generation|A younger cohort is displacing the old guard|-|',
    'Outside Debts|Foreign lenders hold the realm’s debts|rich|stab:-0.03',
    'Overextended Grasp|The realm claims more than it can hold|big|stab:-0.03',
    'Poisonous Cliques|Factions at court trade in secret blows|-|stab:-0.03',
    'Priestly Influence|The clergy shapes policy|theo|',
    'Rampant Corruption|Offices are bought and sold|rich|stab:-0.04',
    'Proxy Speaker|The ruler speaks only through an intermediary|-|',
    'Recent Brutality|A harsh crackdown has left bitterness|-|stab:-0.02',
    'Regency Council|A council rules for a ruler who cannot|-|',
    'Rival Dreams|Court members chase incompatible goals|-|stab:-0.02',
    'Restive Lessers|Lesser nobles and towns chafe under the crown|big|stab:-0.03',
    'Rival Power|A strong neighbour seeks the realm’s position|-|stab:-0.02',
    'Ruling Regalia|A famed relic confirms the right to rule|old|stab:0.04',
    'Shining Successor|A beloved heir inspires hope|monarchy|stab:0.05',
    'Runaway Rule|The ruler has fled or vanished|-|stab:-0.05',
    'Splendid Seat|The court sits in remarkable surroundings|rich|',
    'Sublime Skill|A master of some art serves the court|-|',
    'Threatened Violence|An armed move against the court is expected|-|stab:-0.03',
    'Sudden Strength|The realm has just gained unexpected power|-|stab:0.03',
    'Waning Wealth|The treasury is draining away|rich|stab:-0.03'
  ]
};

// Faction tags: summary and the kind of polity or faction each fits
WM.WWN.FACTION = [
  ['Antimagical', 'Skilled at countering sorcery and its works', 'small'],
  ['Concealed', 'Everything it fields works unseen', 'Police state'],
  ['Imperialist', 'Quick to extend its holdings into new places', 'Autocracy Military junta'],
  ['Innovative', 'Fields assets beyond its means through clever design', 'Technocracy'],
  ['Machiavellian', 'Cunning above all other strengths', 'Mandarinate Autocracy'],
  ['Martial', 'Devoted to war; force is its strength', 'Military junta Tribal confederacy'],
  ['Massive', 'An empire or institution of vast scale', 'big'],
  ['Mobile', 'Moves far faster than its rivals', 'Tribal confederacy Anarchic commune'],
  ['Populist', 'Backed by wide popular support', 'Republic Anarchic commune City-state'],
  ['Rich', 'Rich and commercially skilled', 'Corporate oligarchy City-state'],
  ['Rooted', 'Deeply embedded in its home territory', 'Monarchy Theocracy Mandarinate'],
  ['Scavenger', 'Loots what it defeats', 'war'],
  ['Supported', 'Backed by excellent logistics', 'Republic Technocracy'],
  ['Tenacious', 'Hard to dislodge once it holds a place', 'Monarchy Hivemind'],
  ['Zealot', 'Its followers fight with fanatical resolve', 'Theocracy Psychic theocracy']
];

// parse the rows once
WM.WWN.parse = function () {
  var P = WM.WWN, byName = {};
  Object.keys(P.RAW).forEach(function (cat) {
    P.cat[cat] = P.RAW[cat].map(function (row) {
      var f = row.split('|'), pos = [], neg = [], req = [], fx = {};
      f[2].split(' ').forEach(function (t) { if (!t || t === '-') return; if (t.charAt(0) === '!') neg.push(t.slice(1)); else if (t.charAt(0) === '^') req.push(t.slice(1)); else pos.push(t); });
      (f[3] || '').split(',').forEach(function (kv) { if (!kv) return; var p = kv.split(':'); fx[p[0]] = isNaN(+p[1]) ? p[1] : +p[1]; });
      var tag = { n: f[0], g: f[1], cat: cat, pos: pos, neg: neg, req: req, fx: fx };
      (byName[f[0]] = byName[f[0]] || []).push(tag);
      return tag;
    });
  });
  P.byName = byName;
};
WM.WWN.parse();
// find a tag by name; where Wilderness and Community share a name (Pilgrimage Site, Trade Hub...) the category decides
WM.WWN.find = function (name, cat) { var l = WM.WWN.byName[name] || []; return l.filter(function (t) { return !cat || t.cat === cat; })[0] || l[0] || null; };
WM.WWN.lc = function (s) { return s.charAt(0).toLowerCase() + s.slice(1); };

// match score of a flag set against a tag spec: 0 if excluded or a requirement fails, 1 if a favoured flag holds, else a small base
WM.WWN.fit = function (tag, fl) {
  var i;
  for (i = 0; i < tag.neg.length; i++) if (fl[tag.neg[i]]) return 0;
  for (i = 0; i < tag.req.length; i++) if (!fl[tag.req[i]]) return 0;
  if (!tag.pos.length) return 0.5;
  for (i = 0; i < tag.pos.length; i++) if (fl[tag.pos[i]]) return 1;
  return 0.05;
};
WM.WWN.weighted = function (list, score, rng, avoid) {
  var tot = 0, ws = list.map(function (t) { var w = avoid && avoid.indexOf(t.n) >= 0 ? 0 : score(t); tot += w; return w; });
  if (tot <= 0) return null;
  var r = rng() * tot; for (var i = 0; i < list.length; i++) { r -= ws[i]; if (r <= 0) return list[i]; }
  return list[list.length - 1];
};

/* ---------- phase 1: points of interest on the ground, before the history runs ---------- */
WM.WWN.placeSites = function (W, P, rng) {
  var g = W.grid, N = g.N, i, datum = W.datum || 0, cellKm = Math.sqrt(g.totalArea / N), W0 = WM.WWN;
  var hab = W.habitability || WM.Civ.habitability(W, P);
  var landIdx = []; for (i = 0; i < N; i++) if ((W.elev[i] > 0 || !P.hasOceans) && !WM.isLake(W.lake[i]) && W.ice[i] !== 2 && W.biome[i] !== 4) landIdx.push(i); // ice sheets hold no sites
  W.poi = [];
  if (!landIdx.length) return W.poi;
  var landArea = 0; landIdx.forEach(function (c) { landArea += g.area[c]; });
  var flags = function (c) {
    var hi = W.elev[c] - datum, sl = WM.Geology.slopeAt(W, c), b = W.biome[c], f = {}, k, j;
    f.mount = hi > 1800 || (W.orog && W.orog[c] > 0.8); f.hill = !f.mount && (sl > 6 || hi > 500);
    f.forest = b === 6 || b === 7 || b === 8 || b === 14 || b === 15; f.jungle = b === 7 || b === 14 || b === 15;
    f.swamp = b === 17 || b === 18; f.desert = b === 11 || b === 12 || b === 21; f.arid = W.precipAnn[c] < 450; f.tundra = b === 5 || b === 23 || b === 4;
    f.cold = W.tempAnn[c] < 3; f.hot = W.tempAnn[c] > 24; f.coast = W.distSea[c] < cellKm * 1.6; f.river = W.river[c] > 0; f.wet = W.precipAnn[c] > 1400;
    f.plain = b === 9 || b === 10 || b === 13 || (sl < 4 && !f.forest && !f.swamp); f.volc = W.volc && W.volc[c] > 0.4; f.low = hi < 40;
    for (k = 0; k < 8; k++) { j = g.nbr[c * 8 + k]; if (j >= 0 && (WM.isLake(W.lake[j]))) f.lake = true; }
    f.island = f.coast && W.distSea[c] < cellKm && hab[c] > 0 && false; // placeholder: islands are found by size elsewhere
    f.near = hab[c] > 0.3; f.remote = hab[c] < 0.15; f.old = false; f.border = f.near;
    return f;
  };
  var nW = WM.clamp(Math.round(landArea / 6e6), 6, 36), nR = WM.clamp(Math.round(nW * 0.5), 3, 18);
  var sep = 0.5 * Math.sqrt(landArea / (nW + nR)), used = [];
  var apply = [];
  var seed = function (kind, forced) {
    var list = W0.cat[kind], A = forced || list[Math.floor(rng() * list.length)], bestC = -1, bestS = 0;
    for (var t = 0; t < 140; t++) {
      var c = landIdx[Math.floor(rng() * landIdx.length)];
      if (used.some(function (u) { return g.gc(u, c) < sep; })) continue;
      var s = W0.fit(A, flags(c)) * (0.7 + 0.6 * rng());
      if (s > bestS) { bestS = s; bestC = c; }
    }
    if (bestC < 0) return;
    var fl = flags(bestC), B = W0.weighted(list, function (tg) { return W0.fit(tg, fl); }, rng, [A.n]);
    used.push(bestC);
    var name = WM.Perilous.placeName(rng);
    var poi = { cell: bestC, kind: kind, tags: B ? [A.n, B.n] : [A.n], name: name, text: A.g + (B ? '. Also: ' + W0.lc(B.g) : '') + '.' };
    W.poi.push(poi); apply.push([poi, A, B]);
  };
  var forced = (P.wwnTags || []).map(function (n) { return W0.find(n); }).filter(function (t) { return t && (t.cat === 'wilderness' || t.cat === 'ruin'); });
  forced.forEach(function (t) { seed(t.cat, t); });
  for (i = 0; i < nW; i++) seed('wilderness');
  for (i = 0; i < nR; i++) seed('ruin');

  // effects on the ground
  var needMod = apply.some(function (a) { return [a[1], a[2]].some(function (t) { return t && (t.fx.hab || t.fx.habAdd || t.fx.move); }); });
  if (needMod) { W.habMod = new Float32Array(N).fill(1); W.habAdd = new Float32Array(N); W.poiMove = new Float32Array(N).fill(1); }
  apply.forEach(function (a) {
    var poi = a[0];
    [a[1], a[2]].forEach(function (t) {
      if (!t) return; var fx = t.fx, rad = fx.rad || 150;
      if (fx.hab || fx.habAdd || fx.move) WM.Tectonics.stamp(g, poi.cell, rad, function (q, u) {
        var w = WM.smooth(1, 0.3, u);
        if (fx.hab) W.habMod[q] *= 1 + (fx.hab - 1) * w;
        if (fx.habAdd) W.habAdd[q] += fx.habAdd * w;
        if (fx.move) W.poiMove[q] *= 1 + (fx.move - 1) * w;
      });
      if (fx.dep && W.deposits) W.deposits.push({ type: fx.dep, cell: poi.cell, size: 0.5 + 0.5 * rng(), wwn: true });
      if (fx.road) { // a remnant road: a footpath-class track between this place and the nearest good country
        var best = -1, bd = 1e9;
        for (var q2 = 0; q2 < 900; q2++) { var c2 = landIdx[Math.floor(rng() * landIdx.length)], d2 = g.gc(poi.cell, c2); if (d2 > 120 && d2 < 1500 && hab[c2] > 0.2 && d2 < bd) { bd = d2; best = c2; } }
        if (best >= 0) { var pth = WM.Civ.astar(W, poi.cell, best); if (pth && !pth.sea) { W.fixedRc = W.fixedRc || new Uint8Array(N); pth.cells.forEach(function (c3) { if (!W.fixedRc[c3]) W.fixedRc[c3] = 1; }); poi.road = pth.cells.length; poi.text += ' A track of the old road survives, about ' + Math.round(bd) + ' km long.'; } }
      }
    });
  });
  return W.poi;
};

/* ---------- phase 2: communities, courts and factions, once the cities and polities exist ---------- */
WM.WWN.attach = function (W, P, rng) {
  var g = W.grid, W0 = WM.WWN, cities = W.cities || [], polities = W.polities || [], datum = W.datum || 0;
  var forced = (P.wwnTags || []).map(function (n) { return W0.find(n); }).filter(Boolean);
  // communities: the larger cities get two tags each
  var nC = Math.min(cities.length, 18), cat = W0.cat.community;
  cities.slice(0, nC).forEach(function (c, rank) {
    var cl = c.cell, border = false, k, j;
    for (k = 0; k < 8; k++) { j = g.nbr[cl * 8 + k]; if (j >= 0 && W.owner[j] !== W.owner[cl] && W.owner[j] >= -1) border = true; }
    var fl = { coast: !!c.coastal, port: c.roles.some(function (r) { return /port/.test(r) && !/starport/.test(r); }), river: !!c.river, big: rank < 5, small: rank >= 10, capital: c.roles.indexOf('capital') >= 0,
      mount: W.elev[cl] - datum > 1500, low: W.elev[cl] - datum < 40, remote: isFinite(c.access) && c.access > 72, dome: !!c.dome, float: !!c.floating, war: !!P.war, border: border,
      ore: (W.deposits || []).some(function (d) { return g.gc(d.cell, cl) < 300; }), old: (c.founded || 3000) < 2400 };
    c.wwn = [];
    var mine = forced.filter(function (t) { return t.cat === 'community'; });
    var pickT = function () { return W0.weighted(cat, function (t) { return W0.fit(t, fl); }, rng, c.wwn); };
    if (rank === Math.min(1, nC - 1) && mine.length) { var ft = mine.shift(); if (c.wwn.indexOf(ft.n) < 0) c.wwn.push(ft.n); } // forced tags go to the best-placed cities, largest first
    while (c.wwn.length < 2) { var t = pickT(); if (!t) break; c.wwn.push(t.n); }
    c.wwn.forEach(function (n) {
      var t = W0.find(n, 'community'), fx = t.fx, pl = c.owner >= 0 ? polities[c.owner] : null;
      if (fx.att) c.attract = (c.attract || 1) * fx.att;
      if (fx.pop) c.pop *= fx.pop;
      if (fx.role && c.roles.indexOf(fx.role) < 0) c.roles.push(fx.role);
      if (fx.stab && pl) pl.courtStab = (pl.courtStab || 0) + fx.stab * (c.roles.indexOf('capital') >= 0 ? 1.5 : 0.5);
    });
  });
  // courts: each live polity, largest first, gets two
  var live = polities.filter(function (p) { return p.alive && p.popNow > 0; }).sort(function (a, b) { return b.popNow - a.popNow; }), cc = W0.cat.court;
  live.slice(0, 10).forEach(function (p, rank) {
    var gv = p.gov || '', fl = { monarchy: /Monarchy|Autocracy/.test(gv), theo: /Theocracy/.test(gv), rich: /Corporate|Republic|City-state/.test(gv), big: rank < 3, small: rank >= 6, old: p.founded < 2400, war: !!P.war };
    p.court = [];
    var mine = forced.filter(function (t) { return t.cat === 'court'; });
    if (rank === 0 && mine.length) p.court.push(mine.shift().n);
    while (p.court.length < 2) { var t = W0.weighted(cc, function (tg) { return W0.fit(tg, fl); }, rng, p.court); if (!t) break; p.court.push(t.n); }
    p.court.forEach(function (n) { var t = W0.find(n, 'court'); if (t.fx.stab) p.courtStab = (p.courtStab || 0) + t.fx.stab; });
  });
  // factions: one tag by government, the biggest is Massive, and wartime worlds add scavengers
  var used = {};
  (W.factions || []).forEach(function (f, n) {
    var pl = f.polity !== undefined ? polities[f.polity] : null, gv = pl ? pl.gov : '', pick = null;
    if (n === 0 && polities.length > 1) pick = 'Massive';
    else { var cand = W0.FACTION.filter(function (x) { return x[2].indexOf(gv) >= 0 && gv && !used[x[0]]; }); if (cand.length) pick = rng.pick(cand)[0]; }
    if (!pick) { var rest = W0.FACTION.filter(function (x) { return !used[x[0]] && x[2] !== 'big'; }); pick = rng.pick(rest)[0]; }
    used[pick] = 1; f.wwn = [pick];
    if (P.war && !used.Scavenger && rng.chance(0.4)) { f.wwn.push('Scavenger'); used.Scavenger = 1; }
  });
};
