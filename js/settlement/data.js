/* Settlement generator: tables.

   Everything here is this tool's own wording. Where a list takes its shape from a book (the Distant Lights outpost moods,
   the Worlds Without Number community and court tags, which are read from js/sim/wwn.js), only names follow the book; the
   glosses, weights and effects are application rules. Population bands, capacities, throughput figures and simulation
   coefficients are application estimates, not Without Number rules, and the UI labels them so.

   Profile codes used in weight strings: SWN (planetary settlement), DL (Distant Lights frontier outpost), WWN (regional
   community), CWN (urban / cyberpunk city). A weight string 'SWN:3 DL:1' gives each profile's relative weight; a profile
   that is not named gets 0. */
'use strict';
WM.Settlement = WM.Settlement || {};
(function () {
  var D = WM.Settlement.D = {};

  // weight strings -> {SWN: 3, DL: 1}
  D.w = function (s) { var o = {}; String(s || '').split(/\s+/).forEach(function (p) { var m = /^(\w+):([\d.]+)$/.exec(p); if (m) o[m[1]] = +m[2]; }); return o; };

  /* ---------- profiles ---------- */
  // modules: trade (interstellar commodity links), hinterland (rural supporting region), court (WWN court tags),
  // community (WWN community tags), corporate (CWN power layer), logistics (Distant Lights stock and resupply), mood (outpost mood)
  D.PROFILES = {
    SWN: { label: 'SWN Planetary Settlement', basis: 'Stars Without Number', code: 'SWN', modules: { trade: 1, hinterland: 1, court: 0, community: 1, corporate: 0, logistics: 0, mood: 0 },
      note: 'A settlement on an inhabited world, shaped by its planet, tech level, world tags, trade and factions.' },
    'Distant Lights': { label: 'Distant Lights Frontier Outpost', basis: 'Distant Lights', code: 'DL', modules: { trade: 1, hinterland: 0, court: 0, community: 1, corporate: 0, logistics: 1, mood: 1 },
      note: 'A remote, sponsor-dependent installation or young colony: operations, supply lines, staff and mood come first.' },
    WWN: { label: 'WWN Regional Community', basis: 'Worlds Without Number', code: 'WWN', modules: { trade: 0, hinterland: 1, court: 1, community: 1, corporate: 0, logistics: 0, mood: 0 },
      note: 'A low-tech community among its villages and fields: community and court tags, tribute, markets and local lords.' },
    CWN: { label: 'CWN Urban / Cyberpunk City', basis: 'Cities Without Number', code: 'CWN', modules: { trade: 1, hinterland: 0, court: 0, community: 1, corporate: 1, logistics: 0, mood: 0 },
      note: 'A dense city where corporations, gangs, private security and informal economies divide the streets.' },
    Hybrid: { label: 'Hybrid Custom', basis: 'Combined modules', code: 'HY', modules: { trade: 1, hinterland: 1, court: 1, community: 1, corporate: 1, logistics: 1, mood: 1 },
      note: 'Choose the modules that apply. Conflicting defaults are switched off by unticking their module.' }
  };
  D.MODULES = [['trade', 'Interstellar trade (SWN)'], ['hinterland', 'Rural hinterland (WWN)'], ['community', 'Community tags (WWN)'], ['court', 'Court tags (WWN)'],
    ['corporate', 'Corporate and street power (CWN)'], ['logistics', 'Outpost logistics (Distant Lights)'], ['mood', 'Outpost mood (Distant Lights)']];
  D.profileOf = function (k) { return D.PROFILES[k] || D.PROFILES.SWN; };
  D.profileKey = function (s) {
    var n = String(s || '').toLowerCase().replace(/[^a-z]/g, '');
    if (!n) return '';
    if (/^swn|stars/.test(n)) return 'SWN'; if (/^dl|distant|outpost|frontier/.test(n)) return 'Distant Lights';
    if (/^wwn|worlds|regional/.test(n)) return 'WWN'; if (/^cwn|cities|cyber|urban/.test(n)) return 'CWN'; if (/hybrid|custom/.test(n)) return 'Hybrid';
    return null;
  };

  /* ---------- settlement classes (descriptive, not thresholds) ---------- */
  // name | population band (application estimate) | detail tier 0-4 | physical form | profile weights | TL window
  D.CLASSES = [
    ['Temporary camp', 8, 150, 0, 'terrain', 'DL:2 WWN:1', 0, 5],
    ['Work camp', 30, 500, 0, 'terrain', 'DL:3 SWN:1 WWN:1', 0, 5],
    ['Research station', 6, 200, 1, 'terrain', 'DL:3 SWN:1', 3, 5],
    ['Military installation', 40, 3000, 1, 'terrain', 'DL:2 SWN:1 WWN:1 CWN:0.3', 0, 5],
    ['Remote outpost', 10, 400, 1, 'terrain', 'DL:4 SWN:1', 2, 5],
    ['Mining or extraction settlement', 80, 6000, 2, 'terrain', 'DL:3 SWN:2 WWN:1', 0, 5],
    ['Hamlet', 25, 160, 1, 'terrain', 'WWN:3 SWN:1 DL:1', 0, 4],
    ['Village', 150, 1500, 2, 'terrain', 'WWN:5 SWN:2', 0, 4],
    ['Small town', 1200, 6000, 2, 'terrain', 'WWN:3 SWN:3 DL:0.5', 0, 5],
    ['Market town', 2500, 15000, 3, 'terrain', 'WWN:3 SWN:2', 0, 5],
    ['Frontier town', 600, 8000, 2, 'terrain', 'DL:2 SWN:3 WWN:1', 1, 5],
    ['Industrial town', 4000, 30000, 3, 'terrain', 'SWN:2 CWN:1 WWN:0.3', 2, 5],
    ['City', 20000, 180000, 3, 'terrain', 'SWN:3 WWN:2 CWN:2', 1, 5],
    ['Major city', 180000, 900000, 4, 'terrain', 'SWN:2 WWN:0.6 CWN:3', 1, 5],
    ['Metropolis', 900000, 6000000, 4, 'terrain', 'SWN:1 CWN:3', 3, 5],
    ['Megacity', 6000000, 45000000, 4, 'terrain', 'SWN:0.3 CWN:2', 3, 5],
    ['Arcology', 30000, 2500000, 4, 'tower', 'CWN:1.5 SWN:0.5', 4, 5],
    ['Megastructure or enclosed habitat', 5000, 600000, 3, 'tower', 'SWN:0.4 CWN:0.6 DL:0.3', 4, 5],
    ['Orbital settlement', 300, 250000, 3, 'ring', 'SWN:0.6 DL:0.8', 4, 5],
    ['Asteroid or moon settlement', 60, 60000, 2, 'tunnel', 'DL:1.2 SWN:0.5', 3, 5],
    ['Subterranean settlement', 300, 120000, 3, 'tunnel', 'SWN:0.5 DL:0.6 WWN:0.3', 0, 5],
    ['Floating or oceanic settlement', 500, 90000, 3, 'platform', 'SWN:0.4 DL:0.3 CWN:0.3', 3, 5]
  ].map(function (r) { return { n: r[0], lo: r[1], hi: r[2], tier: r[3], form: r[4], w: D.w(r[5]), tl: [r[6], r[7]] }; });
  D.classOf = function (n) { var k = String(n || '').toLowerCase(); return D.CLASSES.filter(function (c) { return c.n.toLowerCase() === k; })[0] || D.CLASSES.filter(function (c) { return k && c.n.toLowerCase().indexOf(k) === 0; })[0] || null; };
  // the brief's short names for classes used in notes
  D.CLASS_ALIAS = { outpost: 'Remote outpost', town: 'Small town', 'mining town': 'Mining or extraction settlement', 'mining settlement': 'Mining or extraction settlement', station: 'Research station', base: 'Military installation', camp: 'Work camp', orbital: 'Orbital settlement', habitat: 'Megastructure or enclosed habitat' };
  D.SCALES = [['Tiny', 0], ['Small', 500], ['Medium', 10000], ['Large', 150000], ['Major', 1500000], ['Megastructure', 2e7]];
  D.scaleOf = function (pop, cls) { if (cls && cls.form === 'tower' && pop > 2e5) return 'Megastructure'; var s = 'Tiny'; D.SCALES.forEach(function (x) { if (pop >= x[1]) s = x[0]; }); return s; };
  D.STATUS = ['Active', 'Growing', 'Stable', 'Declining', 'Abandoned', 'Ruined', 'Contested', 'Occupied'];
  D.MODES = ['Quick', 'Guided', 'Custom', 'Manual'];
  D.POP_TYPES = ['Exact', 'Estimate', 'Census', 'Approximate', 'Unknown'];
  D.TRENDS = ['Growing', 'Stable', 'Declining', 'Volatile', 'Unknown'];
  D.ORIGINS = ['Planned', 'Organic', 'Colonial', 'Indigenous', 'Military', 'Corporate', 'Religious', 'Refugee', 'Penal', 'Accidental', 'Inherited'];
  D.SITE_TYPES = ['Coastal', 'River', 'Island', 'Plain', 'Hill', 'Mountain', 'Valley', 'Plateau', 'Desert', 'Forest', 'Marsh', 'Ice', 'Cave', 'Underground', 'Crater', 'Orbital', 'Ocean', 'Asteroid'];
  D.SIM_INTERVALS = { 'None': 0, 'Timeline': -1, 'Decadal': 10, 'Five Years': 5, 'Annual': 1 };

  /* ---------- founding reasons ---------- */
  // site: weights on the site-suitability factors (water, food, build, shelter, resource, defence, route, coast, energy, hazard)
  D.FOUNDING = [
    { n: 'Resource extraction', w: 'DL:5 SWN:3 WWN:2 CWN:0.5', site: { resource: 3, route: 1.2, water: 0.6, build: 0.6 }, ind: ['Mineral extraction', 'Ore processing'], origin: ['Corporate', 'Colonial', 'Planned'], purpose: 'Extracting and shipping {resource}', kinds: 'camp outpost town' },
    { n: 'Agriculture or food production', w: 'WWN:5 SWN:2 DL:1.5', site: { food: 3, water: 2, build: 1 }, ind: ['Grain farming', 'Herding', 'Food processing'], origin: ['Organic', 'Colonial', 'Planned'], purpose: 'Feeding itself and the settlements that buy its surplus', kinds: 'rural town' },
    { n: 'Trade crossroads', w: 'WWN:3 SWN:2 CWN:1', site: { route: 3, water: 1, build: 1 }, ind: ['Wholesale trade', 'Hospitality', 'Carting and haulage'], origin: ['Organic'], purpose: 'Buying, selling and moving goods between regions', kinds: 'town city' },
    { n: 'Port or transport hub', w: 'SWN:3 WWN:2 CWN:2 DL:1', site: { coast: 3, route: 2, build: 1 }, ind: ['Port services', 'Warehousing', 'Shipbuilding and repair'], origin: ['Planned', 'Organic'], purpose: 'Moving people and cargo between land, sea and orbit', kinds: 'town city' },
    { n: 'Military or defensive position', w: 'DL:2 SWN:2 WWN:3 CWN:0.5', site: { defence: 3, route: 1.5, water: 1 }, ind: ['Garrison supply', 'Arms and repair'], origin: ['Military', 'Planned'], purpose: 'Holding ground that someone needs held', kinds: 'outpost town' },
    { n: 'Research or scientific work', w: 'DL:4 SWN:2 CWN:0.5', site: { resource: 1.5, shelter: 1, hazard: -0.5 }, ind: ['Research and analysis'], origin: ['Planned', 'Corporate'], purpose: 'Studying {feature}', kinds: 'camp outpost' },
    { n: 'Religious or cultural significance', w: 'WWN:3 SWN:1 DL:0.5', site: { defence: 0.5, water: 1, shelter: 1 }, ind: ['Temple economy', 'Crafts and relics'], origin: ['Religious', 'Organic'], purpose: 'Keeping a sacred place and the people who serve it', kinds: 'rural town' },
    { n: 'Political administration', w: 'SWN:2 WWN:2 CWN:1.5', site: { route: 2, water: 1.5, build: 1.5, defence: 1 }, ind: ['Administration', 'Professional services'], origin: ['Planned'], purpose: 'Governing the surrounding region', kinds: 'town city' },
    { n: 'Industrial production', w: 'SWN:3 CWN:3 WWN:0.6 DL:0.6', site: { energy: 2, water: 1.5, route: 1.5, resource: 1 }, ind: ['Heavy manufacturing', 'Light manufacturing', 'Fabrication'], origin: ['Corporate', 'Planned'], purpose: 'Turning raw materials into manufactured goods', kinds: 'town city' },
    { n: 'Refuge or shelter', w: 'DL:2 SWN:1.5 WWN:1.5 CWN:0.5', site: { shelter: 3, defence: 2, hazard: -1 }, ind: ['Subsistence farming', 'Salvage'], origin: ['Refugee', 'Accidental'], purpose: 'Keeping its people out of reach of {threat}', kinds: 'camp rural town' },
    { n: 'Strategic control', w: 'SWN:2 WWN:2 DL:1.5 CWN:1', site: { route: 2.5, defence: 2 }, ind: ['Garrison supply', 'Tolls and customs'], origin: ['Military', 'Colonial'], purpose: 'Controlling a passage that others must use', kinds: 'outpost town' },
    { n: 'Tourism or recreation', w: 'SWN:1.5 CWN:1 WWN:0.3', site: { coast: 1.5, hazard: -1.5, water: 1 }, ind: ['Hospitality', 'Entertainment'], origin: ['Corporate', 'Planned'], purpose: 'Selling comfort, spectacle and scenery to visitors', kinds: 'town' },
    { n: 'Pilgrimage', w: 'WWN:2 SWN:1', site: { shelter: 0.5, route: 1 }, ind: ['Hospitality', 'Temple economy'], origin: ['Religious'], purpose: 'Housing, feeding and guiding pilgrims', kinds: 'rural town' },
    { n: 'Access to a unique natural or technological feature', w: 'DL:3 SWN:2 WWN:1', site: { resource: 2, hazard: 0.5 }, ind: ['Research and analysis', 'Specialist extraction'], origin: ['Planned', 'Corporate'], purpose: 'Exploiting {feature}', kinds: 'camp outpost town' },
    { n: 'Settlement around an existing ruin or ancient structure', w: 'SWN:2 DL:2 WWN:2 CWN:0.5', site: { shelter: 2, resource: 1 }, ind: ['Salvage', 'Research and analysis'], origin: ['Inherited', 'Accidental', 'Organic'], purpose: 'Living in, studying or stripping {ruin}', kinds: 'camp outpost town' },
    { n: 'Accidental growth around a facility or route', w: 'SWN:2 WWN:2 CWN:2 DL:1', site: { route: 2.5, water: 1 }, ind: ['Hospitality', 'Carting and haulage', 'Informal trade'], origin: ['Accidental', 'Organic'], purpose: 'Serving the traffic of {facility}', kinds: 'town city' }
  ].map(function (r) { r.w = D.w(r.w); return r; });
  D.foundingOf = function (n) { var k = String(n || '').toLowerCase(); if (!k) return null; return D.FOUNDING.filter(function (f) { return f.n.toLowerCase() === k || f.n.toLowerCase().indexOf(k) === 0 || (k && k.indexOf(f.n.toLowerCase().split(' ')[0]) === 0); })[0] || null; };

  /* ---------- industries: what they make and use, by commodity type of the sector economy ---------- */
  // out/inp: WM.TRADE_TYPES weights (the economy's own cargo types; no new commodity list); fac: facility keys; tl: TL window
  D.INDUSTRIES = [
    ['Mineral extraction', { Mineral: 3, Rare: 0.4 }, { Tool: 1, Survival: 0.4 }, ['mine'], 0, 5, 'extraction'],
    ['Ore processing', { Mineral: 1.5, Rare: 0.3 }, { Tool: 0.6, Postech: 0.3 }, ['refinery'], 1, 5, 'extraction'],
    ['Specialist extraction', { Rare: 2, Alien: 0.3 }, { Tool: 1, Astronautic: 0.3 }, ['mine', 'lab'], 3, 5, 'extraction'],
    ['Grain farming', { Agricultural: 3 }, { Tool: 0.4, 'Low Tech': 0.3 }, ['farms', 'granary'], 0, 5, 'farming'],
    ['Herding', { Livestock: 2, Agricultural: 0.5 }, { 'Low Tech': 0.3 }, ['pens'], 0, 5, 'farming'],
    ['Food processing', { Agricultural: 1.2, Consumer: 0.3 }, { Agricultural: 1, Tool: 0.3 }, ['foodplant'], 2, 5, 'farming'],
    ['Subsistence farming', { Agricultural: 1 }, { Tool: 0.2 }, ['farms'], 0, 5, 'farming'],
    ['Wholesale trade', { Consumer: 0.4 }, { Consumer: 0.6, Luxury: 0.3 }, ['market', 'warehouse'], 0, 5, 'trade'],
    ['Informal trade', { Consumer: 0.2 }, { Consumer: 0.3 }, ['market'], 0, 5, 'trade'],
    ['Hospitality', { Cultural: 0.3 }, { Agricultural: 0.6, Luxury: 0.4 }, ['inn'], 0, 5, 'service'],
    ['Entertainment', { Cultural: 1 }, { Luxury: 0.6, Consumer: 0.4 }, ['venue'], 0, 5, 'service'],
    ['Carting and haulage', { Vehicle: 0.2 }, { Vehicle: 0.6, Livestock: 0.2 }, ['depot'], 0, 5, 'trade'],
    ['Port services', { Astronautic: 0.3 }, { Astronautic: 0.5, Tool: 0.3 }, ['port', 'warehouse', 'customs'], 0, 5, 'trade'],
    ['Warehousing', {}, { Tool: 0.2 }, ['warehouse'], 0, 5, 'trade'],
    ['Shipbuilding and repair', { Vehicle: 1, Astronautic: 0.6 }, { Mineral: 1, Tool: 0.6 }, ['shipyard'], 1, 5, 'industry'],
    ['Garrison supply', { Military: 0.3 }, { Military: 1, Agricultural: 0.6 }, ['barracks', 'armoury'], 0, 5, 'military'],
    ['Arms and repair', { Military: 1 }, { Mineral: 0.6, Tool: 0.4 }, ['workshop', 'armoury'], 0, 5, 'military'],
    ['Research and analysis', { Medical: 0.2, Biotech: 0.3 }, { Postech: 1, Medical: 0.3 }, ['lab'], 2, 5, 'research'],
    ['Temple economy', { Religious: 1.2, Cultural: 0.3 }, { Agricultural: 0.4, Luxury: 0.2 }, ['temple'], 0, 5, 'religion'],
    ['Crafts and relics', { Religious: 0.6, Cultural: 0.6, 'Low Tech': 0.4 }, { Mineral: 0.2 }, ['workshop'], 0, 4, 'religion'],
    ['Administration', {}, { Consumer: 0.4, Postech: 0.2 }, ['admin', 'court'], 0, 5, 'admin'],
    ['Professional services', { Cultural: 0.2 }, { Consumer: 0.4, Postech: 0.3 }, ['office'], 1, 5, 'admin'],
    ['Heavy manufacturing', { Tool: 1.5, Vehicle: 0.8, Postech: 0.6 }, { Mineral: 2, Rare: 0.3 }, ['factory', 'power'], 2, 5, 'industry'],
    ['Light manufacturing', { Consumer: 1.5, 'Low Tech': 0.6 }, { Mineral: 0.5, Agricultural: 0.3 }, ['factory'], 1, 5, 'industry'],
    ['Fabrication', { Postech: 1.2, Tool: 0.8 }, { Mineral: 0.8, Rare: 0.3 }, ['factory', 'fabber'], 4, 5, 'industry'],
    ['Salvage', { Pretech: 0.3, Tool: 0.3 }, { Tool: 0.4, Survival: 0.3 }, ['scrapyard'], 0, 5, 'extraction'],
    ['Tolls and customs', {}, { Consumer: 0.2 }, ['customs'], 0, 5, 'admin'],
    ['Data services', { Postech: 0.6, Cultural: 0.3 }, { Postech: 0.6 }, ['datacentre'], 3, 5, 'corporate'],
    ['Corporate headquarters', { Postech: 0.3 }, { Luxury: 0.6, Postech: 0.6 }, ['corphq', 'office'], 3, 5, 'corporate'],
    ['Fishing and aquaculture', { Agricultural: 2 }, { Tool: 0.3 }, ['docks'], 0, 5, 'farming'],
    ['Timber and forestry', { Agricultural: 1 }, { Tool: 0.4 }, ['sawmill'], 0, 5, 'extraction'],
    ['Biotech production', { Biotech: 1.5, Medical: 0.6 }, { Agricultural: 0.6, Postech: 0.4 }, ['lab', 'factory'], 4, 5, 'research'],
    ['Black market', { Luxury: 0.4, Maltech: 0.05 }, { Luxury: 0.4, Military: 0.2 }, ['blackmarket'], 0, 5, 'crime']
  ].map(function (r) { return { n: r[0], out: r[1], inp: r[2], fac: r[3], tl: [r[4], r[5]], theme: r[6] }; });
  D.industryOf = function (n) { var k = String(n || '').toLowerCase(); return D.INDUSTRIES.filter(function (x) { return x.n.toLowerCase() === k; })[0] || null; };

  /* ---------- facilities ---------- */
  // key: category, names for low (TL0-2) / mid (TL3) / high (TL4+) technology, function, critical system it serves
  D.FACILITIES = {
    housing: ['Habitation', ['Cottages and longhouses', 'Housing blocks', 'Residential modules'], 'Where most people sleep', 'shelter'],
    farms: ['Food production and storage', ['Fields and orchards', 'Mechanised farms', 'Hydroponic farms'], 'Grows the food the settlement eats or sells', 'food'],
    granary: ['Food production and storage', ['Granary', 'Cold store', 'Food stores'], 'Holds the food reserve', 'food'],
    pens: ['Food production and storage', ['Pastures and pens', 'Stockyards', 'Vat-meat tanks'], 'Raises animals or protein', 'food'],
    foodplant: ['Food production and storage', ['Mill and bakehouse', 'Food processing plant', 'Food synthesis plant'], 'Turns raw crops into food that keeps', 'food'],
    water: ['Water extraction and treatment', ['Wells and cisterns', 'Pumping station and reservoir', 'Water reclamation plant'], 'Supplies drinking and working water', 'water'],
    power: ['Power generation and distribution', ['Watermill and wood stores', 'Power station', 'Fusion plant'], 'Keeps the lights and machines running', 'power'],
    clinic: ['Medical', ['Healer’s house', 'Clinic', 'Medical centre'], 'Treats the sick and injured', 'medicine'],
    hospital: ['Medical', ['Hospice', 'Hospital', 'Regional medical centre'], 'Handles serious illness and surgery', 'medicine'],
    lab: ['Research', ['Scholars’ hall', 'Research laboratory', 'Research complex'], 'Studies, tests and records', null],
    mine: ['Industrial', ['Mine workings', 'Mine complex', 'Automated extraction site'], 'Takes the resource out of the ground', null],
    refinery: ['Industrial', ['Smelter', 'Ore processing plant', 'Refinery'], 'Concentrates and refines the raw product', null],
    factory: ['Industrial', ['Workshops and mills', 'Factory district', 'Automated foundry'], 'Makes goods for sale', null],
    fabber: ['Industrial', ['Master workshop', 'Machine shop', 'Fabrication bay'], 'Builds parts and tools to order', null],
    workshop: ['Workshops and repair', ['Smithy and workshops', 'Repair shops', 'Maintenance bay'], 'Keeps tools, vehicles and equipment working', 'parts'],
    scrapyard: ['Workshops and repair', ['Salvage heaps', 'Scrapyard', 'Reclamation yard'], 'Strips and sorts salvage', 'parts'],
    sawmill: ['Industrial', ['Sawpit and timber yard', 'Sawmill', 'Bio-timber plant'], 'Cuts and seasons timber', null],
    warehouse: ['Warehousing', ['Storehouses', 'Warehouses', 'Logistics depot'], 'Stores goods in transit', null],
    depot: ['Transport', ['Stables and carters’ yard', 'Vehicle depot', 'Transit depot'], 'Keeps the vehicles and draught animals', 'transport'],
    admin: ['Administration', ['Hall of the ruler', 'Administration building', 'Administrative centre'], 'Where decisions are made and recorded', null],
    court: ['Administration', ['Moot hall', 'Courthouse', 'Arbitration offices'], 'Settles disputes and passes judgement', null],
    office: ['Administration', ['Counting houses', 'Office blocks', 'Office towers'], 'Clerks, lawyers, brokers and agents work here', null],
    school: ['Education', ['Temple school', 'School', 'Education centre'], 'Teaches the young', null],
    temple: ['Religious', ['Shrine and temple', 'Church', 'Temple complex'], 'Worship, ritual and charity', null],
    market: ['Trade and market', ['Market square', 'Market hall', 'Trade exchange'], 'Where goods change hands', null],
    blackmarket: ['Trade and market', ['Thieves’ market', 'Black market', 'Grey-market exchange'], 'Sells what the law forbids', null],
    inn: ['Hospitality', ['Inns and taverns', 'Hotels and bars', 'Hospitality strip'], 'Feeds and houses visitors', null],
    venue: ['Recreation', ['Fairground', 'Theatres and arenas', 'Entertainment complex'], 'Spectacle and leisure', null],
    barracks: ['Security and defence', ['Barracks', 'Garrison', 'Security headquarters'], 'Houses the armed forces', 'security'],
    armoury: ['Security and defence', ['Armoury', 'Armoury and magazine', 'Weapons store'], 'Stores weapons and ammunition', 'security'],
    walls: ['Security and defence', ['Palisade and gates', 'Perimeter fence and checkpoints', 'Defence perimeter'], 'Keeps threats out and controls who enters', 'security'],
    watch: ['Security and defence', ['Watchtower', 'Police station', 'Security post'], 'Keeps order and watches the approaches', 'security'],
    comms: ['Communications', ['Signal tower and couriers', 'Radio mast', 'Comms array'], 'Talks to the outside world', 'comms'],
    datacentre: ['Communications', ['Archive', 'Data centre', 'Data vault'], 'Holds and moves information', 'comms'],
    sanitation: ['Waste and sanitation', ['Middens and drains', 'Sewage works', 'Waste recycler'], 'Takes waste away', 'waste'],
    lifesupport: ['Environmental control', ['Windbreaks and shelters', 'Environmental plant', 'Life-support core'], 'Keeps the inside habitable', 'air'],
    emergency: ['Emergency response', ['Fire watch', 'Fire and rescue station', 'Emergency response centre'], 'Answers fires, collapses and accidents', null],
    port: ['Transport', ['Harbour', 'Port and landing field', 'Starport terminal'], 'Moves people and cargo in and out', 'transport'],
    pad: ['Transport', ['Landing ground', 'Landing pad', 'Shuttle pad'], 'Where craft set down', 'transport'],
    docks: ['Transport', ['Jetties', 'Docks', 'Marine terminal'], 'Boats load and unload', 'transport'],
    customs: ['Transport', ['Toll house', 'Customs post', 'Customs and inspection'], 'Inspects, taxes and records cargo', null],
    shipyard: ['Industrial', ['Boatyard', 'Shipyard', 'Orbital yard tender'], 'Builds and repairs ships', null],
    corphq: ['Administration', ['Merchant house', 'Corporate offices', 'Corporate campus'], 'Headquarters of the dominant company', null],
    fuel: ['Power generation and distribution', ['Fuel stores', 'Fuel depot', 'Fuel refinery'], 'Stores and refines fuel', 'fuel'],
    ruinsite: ['Research', ['Old ruins', 'Excavation site', 'Excavation and containment'], 'The ancient structure the settlement grew around', null]
  };
  D.facName = function (key, tl) { var f = D.FACILITIES[key]; return f ? f[1][tl >= 4 ? 2 : tl >= 3 ? 1 : 0] : key; };
  D.CONDITIONS = ['Pristine', 'Good', 'Serviceable', 'Worn', 'Failing', 'Derelict'];
  D.ACCESS = ['Public', 'Residents', 'Restricted', 'Private', 'Secret'];
  D.CAPACITY = ['Minimal', 'Small', 'Medium', 'Large', 'Very large'];

  /* ---------- government ---------- */
  // name | weights | formal leader title(s) | legitimacy tendency | enforcement
  D.GOVERNMENTS = [
    ['Local elder or council', 'WWN:4 SWN:1 DL:1', ['Eldest', 'Speaker of the Council'], 'High', 'Community watch'],
    ['Clan or tribal leadership', 'WWN:2 SWN:0.5', ['Clan chief', 'Headwoman'], 'High', 'Kin-warriors'],
    ['Merchant council', 'WWN:2 SWN:2 CWN:1', ['First Merchant', 'Chair of the Exchange'], 'Mixed', 'Hired guards'],
    ['Guild or trade association', 'WWN:2 SWN:1 CWN:0.5', ['Guildmaster', 'Master of the Hall'], 'Mixed', 'Guild wardens'],
    ['Religious authority', 'WWN:2 SWN:1', ['High Priest', 'Abbess', 'Prelate'], 'High', 'Temple wardens'],
    ['Military commander', 'DL:2 SWN:1 WWN:1.5', ['Commandant', 'Garrison Captain'], 'Mixed', 'Garrison troops'],
    ['Corporate management', 'DL:3 SWN:2 CWN:4', ['Site Director', 'General Manager', 'Regional Vice-President'], 'Low', 'Corporate security'],
    ['Government-appointed administrator', 'SWN:2 DL:1 CWN:1 WWN:1', ['Administrator', 'Prefect', 'Reeve'], 'Mixed', 'Constabulary'],
    ['Colonial governor', 'DL:2 SWN:1.5', ['Governor', 'Resident-General'], 'Low', 'Colonial militia'],
    ['Technocracy', 'SWN:1 DL:1.5 CWN:0.5', ['Chief Engineer', 'Director of Operations'], 'Mixed', 'Security detail'],
    ['Popular assembly', 'SWN:1.5 WWN:1 DL:1 CWN:0.5', ['Moderator', 'Mayor'], 'High', 'Elected constables'],
    ['Aristocratic or hereditary ruler', 'WWN:4 SWN:1', ['Baron', 'Countess', 'Lord of the Manor'], 'Mixed', 'Household knights'],
    ['Collective or communal administration', 'DL:1 SWN:1 WWN:0.5', ['Coordinator', 'Rotating Chair'], 'High', 'Volunteer patrols'],
    ['Informal power broker', 'CWN:2 SWN:1 DL:1 WWN:1', ['Fixer', 'Boss'], 'Low', 'Enforcers'],
    ['No effective central authority', 'CWN:1 SWN:0.5 DL:0.5 WWN:0.5', ['(none)'], 'None', 'None']
  ].map(function (r) { return { n: r[0], w: D.w(r[1]), titles: r[2], legit: r[3], enforce: r[4] }; });
  D.govOf = function (n) { var k = String(n || '').toLowerCase(); if (!k) return null; return D.GOVERNMENTS.filter(function (g) { return g.n.toLowerCase() === k || g.n.toLowerCase().indexOf(k) >= 0 || (k && k.indexOf(g.n.toLowerCase().split(' ')[0]) >= 0); })[0] || null; };
  D.SECURITY = ['Walls, gates and watchtowers', 'Patrols and militia', 'Professional military', 'Police or constabulary', 'Private security', 'Corporate security', 'Automated defence', 'Informal protection', 'Criminal control', 'No effective security'];
  D.LEGITIMACY = ['Unquestioned', 'Accepted', 'Grudging', 'Contested', 'Rejected'];

  /* ---------- Distant Lights moods (names as the book's list; glosses are this tool's own) ---------- */
  D.MOODS = [
    ['Desperate', 'One more failure and the place goes under', 'decline'], ['Reckless', 'Shortcuts are taken and nobody counts the cost', 'growth'],
    ['Despairing', 'People have stopped believing it will get better', 'decline'], ['Excited', 'Something new has everyone talking and hoping', 'growth'],
    ['Bitter', 'Old grievances sour every exchange', 'power'], ['Contented', 'Things work well enough that nobody wants change', 'prosperity'],
    ['Ambitious', 'The leaders and many residents want more and want it soon', 'growth'], ['Secretive', 'Questions are answered with silence or a lie', 'secrets'],
    ['Nationalistic', 'Loyalty to the flag, company or people is loud and expected', 'outsiders'], ['Chaotic', 'Nobody quite knows who decides what', 'power'],
    ['Drudging', 'Long shifts, grey routine, little hope of change', 'labour'], ['Overconfident', 'Everyone is sure the hard part is over', 'growth']
  ].map(function (r) { return { n: r[0], g: r[1], theme: r[2] }; });
  D.moodOf = function (n) { var k = String(n || '').toLowerCase(); return D.MOODS.filter(function (m) { return m.n.toLowerCase() === k; })[0] || null; };

  /* ---------- CWN-style urban power tags (application tags, not book tags) ---------- */
  D.URBAN_TAGS = [
    ['Corporate Enclave', 'A walled corporate zone runs its own law', 'corporate'], ['Gang Turf', 'Street crews divide the blocks between them', 'crime'],
    ['Surveillance Grid', 'Cameras, drones and data brokers watch everything', 'corporate'], ['Black Clinics', 'Unlicensed surgeons do work no hospital will', 'crime'],
    ['Data Haven', 'Information is hidden, bought and sold here', 'tech'], ['Private Transit', 'The trains, lifts and roads belong to a company', 'corporate'],
    ['Sprawl Squats', 'Thousands live in places never meant for housing', 'poverty'], ['Protection Racket', 'Every business pays someone not to burn', 'crime'],
    ['Contested Plaza', 'A public space several powers want to own', 'power'], ['Company Scrip', 'Wages are paid in money only the company accepts', 'corporate'],
    ['Augmentation Craze', 'Cheap implants are changing the streets', 'tech'], ['Rotten Precinct', 'The police are one more gang', 'crime']
  ].map(function (r) { return { n: r[0], g: r[1], theme: r[2], cat: 'urban' }; });

  /* ---------- themes: how a tag pushes the rest of the generator ---------- */
  // regexes over a tag's name and gloss; a tag may carry several themes
  D.THEME_RX = [
    ['crime', /crim|thie|bandit|raider|lawless|corrupt|smuggl|gang|racket|black|pirat|outlaw/],
    ['power', /rul|lord|council|court|heir|inherit|succession|leader|legitima|throne|faction|dueling|contested/],
    ['religion', /faith|priest|theocra|temple|pilgrim|holy|sacred|cult|relig|prophet/],
    ['decline', /decay|fallen|faded|broken|penury|plague|dying|ruin|sinking|doom|despair|neglect|failing|poverty|squat/],
    ['growth', /boom|innovation|new industry|prosper|hub|rush|ambitio|expan|excited/],
    ['war', /war|fortif|martial|rebel|garrison|military|siege|battle|conquer/],
    ['outsiders', /foreign|enclave|xeno|alien|demihuman|neighbo|stranger|immigra|nationalis/],
    ['environment', /terrain|toxic|curse|weather|seismic|radioact|desert|ocean|ice|flood|hostile/],
    ['culture', /cultur|academy|art|caste|custom|tradition|decadent|hedon/],
    ['tech', /tech|infrastructure|working|machine|innovation|data|implant|augment|pretech|robot/],
    ['corporate', /corporat|company|megacorp|scrip|surveillance|transit/],
    ['secrets', /secret|hidden|treacher|enemy within|mask|conspir/],
    ['labour', /work|labou|guild|union|drudg|slave|indentur/]
  ];
  D.themesOf = function (name, gloss) { var s = (String(name) + ' ' + String(gloss || '')).toLowerCase(), out = []; D.THEME_RX.forEach(function (t) { if (t[1].test(s)) out.push(t[0]); }); return out; };
  // book-world tags that do not translate outside a fantasy setting
  D.FANTASY_RX = /magic|sorcer|wizard|demihuman|devil|curse|monstrous|inhuman|blight|working|outsider/i;

  /* ---------- SWN world tags -> settlement effects (application rule) ---------- */
  // themes, industries favoured, founding reasons favoured, a hazard, a facility, a problem category
  D.WORLD_TAG_FX = {
    'Abandoned Colony': { th: ['decline', 'secrets'], found: ['Settlement around an existing ruin or ancient structure'], fac: 'ruinsite', prob: 'Social' },
    'Alien Ruins': { th: ['secrets', 'tech'], found: ['Settlement around an existing ruin or ancient structure', 'Research or scientific work'], fac: 'ruinsite', ind: ['Salvage', 'Research and analysis'] },
    'Altered Humanity': { th: ['outsiders', 'culture'] }, 'Area 51': { th: ['secrets'], prob: 'Political' }, 'Badlands World': { th: ['environment'], hz: 'Toxic badlands', prob: 'Environmental' },
    'Bubble Cities': { th: ['tech', 'environment'], sealed: 1 }, 'Civil War': { th: ['war', 'power'], prob: 'Military', hz: 'Fighting nearby' }, 'Cold War': { th: ['secrets', 'war'], prob: 'Political' },
    'Colonized Population': { th: ['outsiders', 'power'], prob: 'Political' }, 'Cultural Power': { th: ['culture'], ind: ['Entertainment'] }, 'Cybercommunists': { th: ['tech', 'power'] },
    'Cyborgs': { th: ['tech'] }, 'Cyclical Doom': { th: ['decline', 'environment'], hz: 'The recurring catastrophe', prob: 'Environmental' }, 'Desert World': { th: ['environment'], hz: 'Dust storms and drought' },
    'Doomed World': { th: ['decline'], prob: 'Environmental', hz: 'The coming end' }, 'Dying Race': { th: ['decline', 'outsiders'] }, 'Eugenic Cult': { th: ['religion', 'secrets'] },
    'Exchange Consulate': { th: ['growth'], ind: ['Wholesale trade'], found: ['Trade crossroads'] }, 'Fallen Hegemon': { th: ['decline', 'power'] }, 'Feral World': { th: ['decline', 'war'], prob: 'Criminal' },
    'Flying Cities': { th: ['tech'], form: 'platform' }, 'Forbidden Tech': { th: ['tech', 'secrets'], prob: 'Technological' }, 'Former Warriors': { th: ['war'] },
    'Freak Geology': { th: ['environment'], hz: 'Unstable ground', found: ['Access to a unique natural or technological feature'] }, 'Freak Weather': { th: ['environment'], hz: 'Violent weather' },
    'Friendly Foe': { th: ['outsiders'] }, 'Gold Rush': { th: ['growth', 'crime'], found: ['Resource extraction'], ind: ['Mineral extraction'], prob: 'Criminal' },
    'Great Work': { th: ['culture', 'labour'], found: ['Access to a unique natural or technological feature'] }, 'Hatred': { th: ['outsiders', 'war'] }, 'Heavy Industry': { th: ['labour', 'growth'], ind: ['Heavy manufacturing'], found: ['Industrial production'] },
    'Heavy Mining': { th: ['labour'], ind: ['Mineral extraction', 'Ore processing'], found: ['Resource extraction'] }, 'Hedonistic World': { th: ['culture'], ind: ['Entertainment', 'Hospitality'], found: ['Tourism or recreation'] },
    'Holy War': { th: ['religion', 'war'], prob: 'Religious' }, 'Hostile Biosphere': { th: ['environment'], hz: 'Predatory or toxic wildlife', prob: 'Environmental' }, 'Hostile Space': { th: ['war'], prob: 'Military' },
    'Immortals': { th: ['power', 'culture'] }, 'Local Specialty': { th: ['growth'], prob: 'Economic' }, 'Local Tech': { th: ['tech'] }, 'Major Spaceyard': { th: ['tech', 'labour'], ind: ['Shipbuilding and repair'], found: ['Port or transport hub'] },
    'Mandarinate': { th: ['power'] }, 'Mandate Base': { th: ['tech', 'secrets'], fac: 'ruinsite' }, 'Maneaters': { th: ['secrets', 'outsiders'] }, 'Megacorps': { th: ['corporate'], ind: ['Corporate headquarters'] },
    'Mercenaries': { th: ['war'] }, 'Minimal Contact': { th: ['outsiders'], prob: 'External or diplomatic' }, 'Misandry/Misogyny': { th: ['culture', 'power'] }, 'Night World': { th: ['environment'], hz: 'Endless dark' },
    'Nomads': { th: ['culture'] }, 'Oceanic World': { th: ['environment'], form: 'platform', ind: ['Fishing and aquaculture'] }, 'Out of Contact': { th: ['outsiders'] }, 'Outpost World': { th: ['growth'], prob: 'Logistical' },
    'Perimeter Agency': { th: ['secrets', 'tech'] }, 'Pilgrimage Site': { th: ['religion'], found: ['Pilgrimage'] }, 'Pleasure World': { th: ['culture'], ind: ['Hospitality', 'Entertainment'], found: ['Tourism or recreation'] },
    'Police State': { th: ['power', 'secrets'], prob: 'Political' }, 'Post-Scarcity': { th: ['growth'] }, 'Preceptor Archive': { th: ['tech', 'culture'], fac: 'lab' }, 'Pretech Cultists': { th: ['religion', 'tech'] },
    'Primitive Aliens': { th: ['outsiders'], prob: 'External or diplomatic' }, 'Prison Planet': { th: ['power', 'crime'], found: ['Military or defensive position'] }, 'Psionics Academy': { th: ['culture', 'tech'], fac: 'school' },
    'Psionics Fear': { th: ['outsiders', 'power'] }, 'Psionics Worship': { th: ['religion'] }, 'Quarantined World': { th: ['outsiders', 'secrets'], prob: 'Medical' }, 'Radioactive World': { th: ['environment'], hz: 'Radiation hot spots', prob: 'Medical' },
    'Refugees': { th: ['outsiders', 'decline'], found: ['Refuge or shelter'], prob: 'Social' }, 'Regional Hegemon': { th: ['power'] }, 'Restrictive Laws': { th: ['power'] }, 'Revanchists': { th: ['war', 'power'] },
    'Revolutionaries': { th: ['power', 'war'], prob: 'Political' }, 'Rigid Culture': { th: ['culture'] }, 'Rising Hegemon': { th: ['power', 'growth'] }, 'Ritual Combat': { th: ['war', 'culture'] }, 'Robots': { th: ['tech', 'labour'] },
    'Seagoing Cities': { th: ['environment'], form: 'platform' }, 'Sealed Menace': { th: ['secrets'], prob: 'Technological' }, 'Secret Masters': { th: ['secrets', 'power'] }, 'Sectarians': { th: ['religion', 'power'], prob: 'Religious' },
    'Seismic Instability': { th: ['environment'], hz: 'Earthquakes', prob: 'Environmental' }, 'Shackled World': { th: ['tech', 'power'] }, 'Societal Despair': { th: ['decline'] }, 'Sole Supplier': { th: ['growth'], prob: 'Economic' },
    'Taboo Treasure': { th: ['secrets'] }, 'Terraform Failure': { th: ['environment', 'decline'], hz: 'Failing terraforming', prob: 'Environmental' }, 'Theocracy': { th: ['religion', 'power'] },
    'Tomb World': { th: ['decline', 'secrets'], fac: 'ruinsite', found: ['Settlement around an existing ruin or ancient structure'], form: 'tunnel' }, 'Trade Hub': { th: ['growth'], ind: ['Wholesale trade', 'Port services'], found: ['Trade crossroads', 'Port or transport hub'] },
    'Tyranny': { th: ['power'], prob: 'Political' }, 'Unbraked AI': { th: ['tech', 'secrets'], prob: 'Technological' }, 'Urbanized Surface': { th: ['corporate', 'growth'] }, 'Utopia': { th: ['culture', 'secrets'] },
    'Warlords': { th: ['war', 'crime'], prob: 'Military' }, 'Xenophiles': { th: ['outsiders'] }, 'Xenophobes': { th: ['outsiders'], prob: 'External or diplomatic' }, 'Zombies': { th: ['decline', 'environment'], hz: 'The infected', prob: 'Medical' }
  };

  /* ---------- people ---------- */
  D.SOCIAL = {
    camp: ['Workers', 'Specialists', 'Security personnel', 'Contractors', 'Visitors'],
    outpost: ['Staff', 'Specialists', 'Dependants', 'Security personnel', 'Contractors', 'Transient traders and visitors'],
    rural: ['Farming families', 'Labourers', 'Craftsfolk', 'Local elite', 'Clergy', 'Servants or dependent households'],
    town: ['Founding families', 'Later settlers', 'Workers', 'Merchants', 'Officials', 'Craftsfolk', 'Migrants', 'Transient traders and visitors'],
    city: ['Old families', 'Workers', 'Migrants', 'Professionals', 'Officials', 'Elites', 'Poor and informal workers', 'Religious communities', 'Transient traders and visitors'],
    corporate: ['Corporate employees', 'Contract workers', 'Executives', 'Unregistered residents', 'Private security', 'Street traders']
  };

  /* ---------- districts ---------- */
  // type | where it wants to be (centre, water, edge, resource, port, high, low, outer) | land use | themes
  D.DISTRICTS = [
    ['Historic core', 'centre', 'Mixed', ''], ['Administrative', 'centre', 'Civic', 'power'], ['Residential', 'any', 'Residential', ''], ['Commercial', 'centre', 'Commercial', 'growth'],
    ['Market', 'centre', 'Commercial', 'growth'], ['Industrial', 'resource', 'Industrial', 'labour'], ['Agricultural', 'outer', 'Agricultural', ''], ['Port or waterfront', 'water', 'Transport', 'growth'],
    ['Starport', 'port', 'Transport', 'tech'], ['Military', 'high', 'Military', 'war'], ['Religious', 'high', 'Religious', 'religion'], ['Academic or research', 'any', 'Institutional', 'tech'],
    ['Corporate', 'centre', 'Commercial', 'corporate'], ['Entertainment', 'any', 'Commercial', 'culture'], ['Civic', 'centre', 'Civic', ''], ['Warehouse and logistics', 'port', 'Industrial', ''],
    ['Informal settlement', 'edge', 'Residential', 'decline'], ['Slum or neglected district', 'low', 'Residential', 'decline'], ['Ruins or abandoned quarter', 'edge', 'Derelict', 'decline'],
    ['Protected or restricted zone', 'any', 'Restricted', 'secrets'], ['Utility and infrastructure zone', 'outer', 'Utility', 'tech']
  ].map(function (r) { return { n: r[0], near: r[1], use: r[2], theme: r[3] }; });
  D.districtOf = function (n) { return D.DISTRICTS.filter(function (d) { return d.n === n; })[0]; };
  D.DISTRICT_WORDS = {
    'Historic core': ['Old Town', 'the Founding', 'First Landing', 'the Old Yard'], Administrative: ['the Hall', 'Charter Row', 'the Precinct'], Residential: ['Hearthside', 'the Terraces', 'Lowrows', 'the Blocks', 'Greenway'],
    Commercial: ['Exchange', 'the Arcade', 'Crossing'], Market: ['Marketgate', 'the Stalls', 'Fairfield'], Industrial: ['the Works', 'Foundry Side', 'Smokeyard', 'the Pits'],
    Agricultural: ['the Fields', 'Orchard Reach', 'Furrows'], 'Port or waterfront': ['the Quays', 'Wharfside', 'the Strand'], Starport: ['the Field', 'Downport', 'the Apron'], Military: ['the Garrison', 'Barracks Hill', 'the Citadel'],
    Religious: ['Templehill', 'the Close', 'Sanctum'], 'Academic or research': ['the Institute', 'Collegeside', 'the Labs'], Corporate: ['the Campus', 'Towers', 'the Enclave'], Entertainment: ['the Strip', 'Lanterns', 'the Pleasure Quarter'],
    Civic: ['the Commons', 'Assembly Square'], 'Warehouse and logistics': ['Storeyards', 'the Depots', 'Freight Row'], 'Informal settlement': ['the Spill', 'Tin Town', 'the Edges'],
    'Slum or neglected district': ['the Sump', 'Low End', 'the Warrens'], 'Ruins or abandoned quarter': ['Deadside', 'the Hollow', 'the Old Works'], 'Protected or restricted zone': ['the Fence', 'Zone Nine', 'the Quiet Ground'],
    'Utility and infrastructure zone': ['the Plant', 'Pumpside', 'the Grid']
  };
  D.NB_CHARACTER = ['quiet and close-knit', 'crowded and loud', 'run-down but proud', 'new and half-finished', 'prosperous and guarded', 'transient and anonymous', 'tight-lipped', 'devout', 'rowdy after dark', 'tidy and watchful', 'industrious', 'faded gentility'];

  /* ---------- transport and utilities, by technology ---------- */
  D.TRANSPORT = {
    0: ['Footpaths', 'Trails'], 1: ['Footpaths', 'Dirt roads', 'River transport'], 2: ['Dirt roads', 'Paved streets', 'Railways', 'Canals'],
    3: ['Paved streets', 'Highways', 'Railways', 'Buses', 'Tramways'], 4: ['Paved streets', 'Grav vehicles and aerial routes', 'Maglev', 'Underground rail', 'Elevators and lifts'], 5: ['Grav vehicles and aerial routes', 'Maglev', 'Elevators and lifts', 'Monorails']
  };
  D.POWER = { 0: ['Firewood and dung'], 1: ['Water and wind mills', 'Firewood'], 2: ['Coal or oil generators', 'Hydroelectric dam'], 3: ['Grid power', 'Solar fields', 'Fission plant'], 4: ['Fusion plant', 'Solar arrays'], 5: ['Pretech power core', 'Fusion plant'] };
  D.WATER = { low: ['Wells', 'River intake', 'Cisterns'], mid: ['Reservoir', 'Pumped wells', 'Treatment plant'], high: ['Atmospheric condensers', 'Ice mining', 'Closed-loop reclamation'] };

  /* ---------- pressing problems ---------- */
  // category | text | cause | stakeholder roles | consequence | resolutions. Tokens: {industry} {import} {facility} {faction}
  // {patron} {district} {resource} {group} {neighbour} {hazard} {critical}
  D.PROBLEMS = [
    ['Economic', 'The {industry} that pays for everything is earning less every season', 'falling prices or a poorer yield', ['Formal leader', 'Merchant', 'Workers'], 'layoffs, debt and people leaving', ['find a new market', 'cut costs and face the workers', 'find a richer source']],
    ['Economic', 'A creditor has called in the debts of {patron}', 'years of borrowing against future output', ['Patron agent', 'Merchant'], 'the creditor may seize the {facility}', ['repay through a risky venture', 'find a rival lender', 'expose the creditor’s fraud']],
    ['Political', 'The formal ruler and {actual} are openly at odds', 'a dispute over who really decides', ['Formal leader', 'Power broker'], 'paralysis and a likely coup', ['broker a deal', 'back one side', 'expose both']],
    ['Political', '{patron} wants tighter control and has sent an inspector', 'falling returns or rumours of disloyalty', ['Patron agent', 'Formal leader'], 'a purge or a takeover', ['satisfy the inspector', 'hide the evidence', 'turn the inspector']],
    ['Environmental', '{hazard} is getting worse and threatens {district}', 'a change in conditions nobody planned for', ['Technical specialist', 'Formal leader', 'Residents'], 'loss of homes or the water supply', ['build defences', 'move people', 'find the cause']],
    ['Criminal', '{faction} has started squeezing every business in {district}', 'a power vacuum after an arrest or death', ['Crime boss', 'Security chief', 'Merchant'], 'open violence in the streets', ['strike the gang', 'pay them off', 'set rivals against them']],
    ['Criminal', 'Goods vanish between the {facility} and the market', 'organised theft with an inside helper', ['Security chief', 'Merchant'], 'shortages and blame between factions', ['catch the insider', 'follow the goods', 'set a trap']],
    ['Military', 'Raiders have hit the outlying settlements twice this season', 'hunger, a new war leader or a rival power behind them', ['Security chief', 'Formal leader'], 'the outlying producers will leave', ['hunt the raiders', 'buy them off', 'find their backer']],
    ['Social', 'Tension between {group} and their neighbours is boiling over', 'jobs, land and old insults', ['Community leader', 'Formal leader'], 'riots or expulsions', ['mediate', 'find the instigator', 'separate the groups']],
    ['Social', 'Workers in the {industry} are demanding safer conditions', 'a recent accident and a callous response', ['Workers', 'Formal leader', 'Patron agent'], 'a strike that halts production', ['negotiate', 'break the strike', 'prove who caused the accident']],
    ['Religious', 'A new preacher is pulling people away from the old faith', 'unmet needs and a charismatic voice', ['Clergy', 'Dissident'], 'a schism with armed followers', ['discredit the preacher', 'reconcile', 'find who funds them']],
    ['Technological', 'The {critical} system is failing and spare parts are not coming', 'age, sabotage or a broken supply chain', ['Technical specialist', 'Formal leader'], 'the settlement cannot live without it', ['improvise a fix', 'fetch the parts', 'find a replacement']],
    ['Medical', 'A sickness is spreading among {group}', 'contaminated water, a visitor or an old curse', ['Medic', 'Formal leader'], 'quarantine, panic and flight', ['find the source', 'bring medicine', 'contain it']],
    ['Logistical', 'The shipments of {import} are late and the reserve is running out', 'a broken route, a sponsor’s decision or a hijacking', ['Logistics chief', 'Patron agent'], 'rationing, then collapse', ['run the route', 'find a local substitute', 'learn why it stopped']],
    ['External or diplomatic', '{neighbour} is pressing claims on land or water the settlement uses', 'a growing neighbour with new needs', ['Formal leader', 'Envoy'], 'a border war', ['negotiate', 'win allies', 'prove the claim false']],
    ['External or diplomatic', 'Locals and the settlement have fallen out over {resource}', 'the settlement’s expansion into land others rely on', ['Envoy', 'Community leader'], 'raids or a blockade', ['share the resource', 'make amends', 'defend the claim']]
  ].map(function (r) { return { cat: r[0], t: r[1], cause: r[2], stake: r[3], cons: r[4], res: r[5] }; });
  D.PROBLEM_THEME = { Economic: ['decline', 'growth', 'labour'], Political: ['power', 'secrets'], Environmental: ['environment'], Criminal: ['crime'], Military: ['war'], Social: ['outsiders', 'labour', 'decline'], Religious: ['religion'], Technological: ['tech'], Medical: ['decline', 'environment'], Logistical: [], 'External or diplomatic': ['outsiders', 'war'] };

  /* ---------- NPCs ---------- */
  D.NPC_ROLES = ['Formal leader', 'Power broker', 'Security chief', 'Merchant', 'Technical specialist', 'Medic', 'Clergy', 'Dissident', 'Crime boss', 'Patron agent', 'Logistics chief', 'Community leader', 'Envoy', 'Outsider'];
  D.MOTIVES = ['wealth', 'security for their family', 'revenge for an old wrong', 'recognition', 'power over the settlement', 'faith', 'getting off this world', 'protecting the weak', 'knowledge', 'keeping a secret buried', 'the settlement’s survival', 'loyalty to the patron'];
  D.CONCERNS = ['a debt that falls due this month', 'a rival who is gaining ground', 'a missing shipment', 'a sick relative', 'an inspection coming soon', 'a lie that is about to come out', 'a stranger asking questions', 'a failing machine they are responsible for', 'a promise they cannot keep', 'a vote or decision days away'];
  D.ATTITUDES = ['welcoming', 'polite but guarded', 'suspicious', 'mercenary', 'hostile', 'curious', 'indifferent'];
  D.RESOURCES = ['their office and its staff', 'money and credit', 'armed followers', 'the keys to the {facility}', 'secrets about the leadership', 'friends off-world', 'the trust of {group}', 'access to the comms', 'control of the supplies'];

  /* ---------- adventure seeds ---------- */
  D.THINGS = ['a manifest that does not match its cargo', 'a sealed case from the founding expedition', 'a stolen survey map of {resource}', 'a prototype from the {facility}', 'a ledger of bribes', 'a crate of medicine everyone wants', 'the deed to land in {district}', 'a recording of a meeting that never officially happened', 'an artefact dug up near the {facility}', 'a key-code to the {critical} controls'];
  D.RUMOURS = ['{npc} is skimming from the {industry}', 'the {facility} is not safe and they know it', '{faction} is about to make a move in {district}', 'the patron plans to abandon the place', 'there is more {resource} than anyone admits', 'someone died in {district} and it was hushed up', 'the founders found something they buried again', '{neighbour} is arming', 'a ship is coming with something terrible aboard', 'the water is bad in {district}'];
  D.SECRETS = ['{npc} answers to {patron} in secret', 'the real founding was not as the history tells it', '{faction} controls the {facility} through a front', 'the {critical} reserve is half what the records say', 'a past disaster was caused deliberately', '{npc} is not who they claim to be', 'the {resource} is nearly gone'];
  D.OPPORTUNITIES = ['escort a convoy of {export} to market', 'investigate trouble at the {facility}', 'broker peace between {npc} and {npc2}', 'find a new source of {import}', 'survey land beyond {district}', 'recover something lost during {event}', 'take a contract from {faction}'];

  /* ---------- history ---------- */
  D.PHASES = ['Founding', 'Survival', 'Consolidation', 'Expansion', 'Prosperity', 'Specialisation', 'Stagnation', 'Crisis', 'Transformation', 'Decline', 'Abandonment', 'Reoccupation'];
  // name | category | base weight | state effects | needs (state / context test key) | trace left in the present
  D.EVENTS = [
    ['Discovery of resources', 'economic', 1, { prosperity: 0.15, growth: 0.04 }, '', 'a new working or district built on the find'],
    ['New trade route', 'economic', 1, { prosperity: 0.1, connectivity: 0.15 }, '', 'a road, landing or market that dates from it'],
    ['Arrival of migrants', 'social', 1.2, { popJump: 0.2, stability: -0.05 }, '', 'a neighbourhood the newcomers built'],
    ['Population boom', 'social', 0.8, { growth: 0.05 }, 'prosperous', 'crowded new housing'],
    ['Crop failure', 'disaster', 0.8, { popJump: -0.08, prosperity: -0.1, stability: -0.08 }, 'farming', 'a granary or store built afterwards'],
    ['Epidemic', 'disaster', 0.7, { popJump: -0.15, stability: -0.06 }, '', 'a burial ground and a clinic'],
    ['Fire', 'disaster', 0.6, { infra: -0.15 }, 'dense', 'a rebuilt quarter'],
    ['Flood', 'disaster', 0.5, { infra: -0.12 }, 'water', 'embankments and abandoned low ground'],
    ['Storm', 'disaster', 0.4, { infra: -0.08 }, '', 'stronger roofs and shelters'],
    ['Earthquake', 'disaster', 0.4, { infra: -0.2, popJump: -0.03 }, 'seismic', 'ruined buildings left as they fell'],
    ['Raid', 'conflict', 0.8, { popJump: -0.04, stability: -0.05, security: 0.1 }, '', 'walls or a watch post'],
    ['War', 'conflict', 0.4, { popJump: -0.1, prosperity: -0.15, security: 0.15 }, '', 'fortifications and a memorial'],
    ['Change of ruler', 'political', 1.2, { stability: -0.03 }, '', 'a new seat of government'],
    ['Coup or revolution', 'political', 0.4, { stability: -0.15 }, 'unstable', 'a faction that dates from it'],
    ['Corporate takeover', 'political', 0.4, { dependence: 0.15 }, 'corporate', 'company buildings in the old centre'],
    ['Religious schism', 'social', 0.4, { stability: -0.06 }, 'religion', 'a second temple and a divided quarter'],
    ['Technological breakthrough', 'economic', 0.4, { prosperity: 0.08, infra: 0.08 }, 'tech', 'a workshop or lab still in use'],
    ['Infrastructure construction', 'economic', 1, { infra: 0.15, connectivity: 0.05 }, '', 'the works that still carry the settlement'],
    ['Port or route closure', 'economic', 0.5, { prosperity: -0.15, connectivity: -0.2 }, 'connected', 'a disused landing or road'],
    ['Resource exhaustion', 'economic', 0.6, { prosperity: -0.2, growth: -0.03 }, 'extraction', 'abandoned workings'],
    ['New industry', 'economic', 0.7, { prosperity: 0.12 }, '', 'a district built for the new trade'],
    ['Contamination', 'disaster', 0.3, { popJump: -0.05, infra: -0.05 }, 'industry', 'a fenced-off zone'],
    ['Faction conflict', 'political', 0.8, { stability: -0.08 }, '', 'a feud that still divides the streets'],
    ['Discovery of ruins or alien technology', 'economic', 0.3, { prosperity: 0.06 }, 'ruins', 'an excavation that still draws visitors'],
    ['Resupply interrupted', 'disaster', 0.6, { popJump: -0.06, dependence: -0.05, stability: -0.08 }, 'dependent', 'hoarded stores and a distrust of the sponsor'],
    ['Partial evacuation', 'disaster', 0.15, { popJump: -0.35 }, 'collapse', 'empty buildings']
  ].map(function (r) { return { n: r[0], cat: r[1], w: r[2], fx: r[3], need: r[4], trace: r[5] }; });
})();
