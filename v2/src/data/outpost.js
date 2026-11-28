/**
 * The tables an outpost is made from, following the procedure of Stars Without Number's Distant Lights (the owner's copy):
 * who founded it and why, what it makes, how it is run and laid out, what has happened to it, and the facilities it runs
 * on with their population, staff, power and workspace figures. Entries are short labels in this project's own words.
 */

/**
 * Why it was founded (the book's d12, without the embassy, as planetfall worlds have no natives).
 * `founding` is the founding reason of the settlement tables; `site` is what the landing is chosen for; `patrons` which founders do such things; `w` bends the die toward a world's tags.
 */
export const REASONS = [
  { id: 'depot', founding: 'Port or transport hub', label: 'a refuelling stop and supply depot', site: 'port', patrons: ['power', 'corp', 'explorer'], product: ['trade', 'claim'] },
  { id: 'blacksite', founding: 'Research or scientific work', label: 'a hidden site for work its patron cannot do at home', site: 'shelter', patrons: ['power', 'corp', 'institution'], product: ['research', 'manufactures'] },
  { id: 'refuge', founding: 'Refuge or shelter', label: 'a refuge for a persecuted people', site: 'shelter', patrons: ['hated', 'sect'], product: ['propaganda', 'venting', 'goods'] },
  { id: 'mine', founding: 'Resource extraction', label: 'mining a local resource', site: 'resource', patrons: ['corp', 'power'], product: ['goods', 'manufactures'] },
  { id: 'faith', founding: 'Religious or cultural significance', label: 'a religious retreat', site: 'shelter', patrons: ['sect'], product: ['propaganda', 'goods'] },
  { id: 'resort', founding: 'Tourism or recreation', label: 'a resort and hunting ground', site: 'feature', patrons: ['corp', 'explorer'], product: ['trade', 'goods'] },
  { id: 'dig', founding: 'Settlement around an existing ruin or ancient structure', label: 'a base for excavation and salvage', site: 'feature', patrons: ['institution', 'explorer', 'corp'], product: ['salvage', 'research'] },
  { id: 'crash', founding: 'Refuge or shelter', label: 'a forced landing', site: 'any', patrons: ['explorer', 'corp', 'hated'], product: ['goods', 'trade'] },
  { id: 'garrison', founding: 'Military or defensive position', label: 'a military base', site: 'defence', patrons: ['power'], product: ['defence', 'claim'] },
  { id: 'pirate', founding: 'Strategic control', label: 'a base for pirates and smugglers', site: 'port', patrons: ['renegade'], product: ['trade', 'salvage'] },
  { id: 'prison', founding: 'Strategic control', label: 'a place of exile', site: 'defence', patrons: ['power'], product: ['venting', 'goods'] },
];

export const PATRONS = {
  power: { label: 'a neighbouring planetary power', names: ['Crown Office', 'League', 'Directorate'] },
  hated: { label: 'a despised people', names: ['Fellowship', 'Exiles', 'Remnant'] },
  corp: { label: 'a trader or corporation', names: ['Consortium', 'Charter Company', 'Syndicate'] },
  renegade: { label: 'a pirate, exile or renegade', names: ['Free Company', 'Brethren', 'Host'] },
  explorer: { label: 'an explorer or adventurer', names: ['Expedition', 'Venture', 'Compact'] },
  sect: { label: 'a religious or philosophical sect', names: ['Mission Society', 'Concord', 'Communion'] },
  institution: { label: 'a school or research body', names: ['Foundation', 'Survey Authority', 'Institute'] },
};

export const PRODUCTS = {
  research: 'research', trade: 'trade with passing ships', claim: 'a claim to rule here', goods: 'native goods and services', salvage: 'salvage from the past',
  propaganda: 'propaganda for its patron’s cause', defence: 'defence of its patron', venting: 'relief of a pressure at home', manufactures: 'manufactured goods',
};

export const SERVING = ['failing at its purpose', 'serving it partly, or oddly', 'doing what it was meant to', 'doing better than hoped'];

/** Forms of outpost government; `town` is the form of the settlement tables it appears as. */
export const RULES = [
  { id: 'anarchy', label: 'anarchic cooperation', town: 'No effective central authority' },
  { id: 'bureaucracy', label: 'a bureaucracy of departments', town: 'Government-appointed administrator' },
  { id: 'feudal', label: 'shares held by leading figures', town: 'Aristocratic or hereditary ruler' },
  { id: 'hereditary', label: 'a founding family', town: 'Aristocratic or hereditary ruler' },
  { id: 'kleptocracy', label: 'crime bosses', town: 'Informal power broker' },
  { id: 'mayoralty', label: 'an elected mayor', town: 'Popular assembly' },
  { id: 'technocracy', label: 'those with the vital skill', town: 'Technocracy' },
  { id: 'theocracy', label: 'religious principle', town: 'Religious authority' },
  { id: 'tribal', label: 'clans and factions', town: 'Clan or tribal leadership' },
  { id: 'tyranny', label: 'whoever commands the most force', town: 'Military commander' },
  { id: 'viceregency', label: 'a viceroy of the patron', town: 'Colonial governor' },
];

export const LAYOUTS = ['a rigid grid of streets', 'clusters of working buildings', 'random growth from a core', 'a compact, defensible knot', 'zones for living, trade and industry', 'an ordered core with a shanty fringe', 'a long line against a local feature', 'quarters by rank and role'];

export const HEIGHTS = ['single storey or half sunk', 'a few upper storeys', 'densely built up', 'one great structure'];

export const TROUBLES = [
  'the sewage system keeps failing', 'power is unreliable', 'the climate control cannot keep up', 'the weather overwhelms it', 'the technicians are not up to it', 'too few hands for the rough work',
  'water is scarce or foul', 'roads and passages keep blocking', 'parts are scavenged and lost', 'it has outgrown its works', 'gear is cannibalised to keep going', 'a local danger keeps breaking in',
];

/** What can happen to an outpost (the book's d12 without native raids). `loss` is the share of the people lost. */
export const OUTPOST_EVENTS = [
  { kind: 'Accident', loss: [0.04, 0.15], text: (t) => `An accident nearly wipes out ${t}.` },
  { kind: 'Boom', loss: [-0.2, -0.06], text: (t) => `A rich local find brings wealth and newcomers to ${t}.` },
  { kind: 'Capture', loss: [0.02, 0.08], text: (t) => `Outsiders seize ${t} and hold it for a time.` },
  { kind: 'Expansion', loss: [-0.25, -0.1], text: (t) => `The patron enlarges ${t}.` },
  { kind: 'Hazard', loss: [0.03, 0.12], text: (t) => `A natural hazard of this world nearly destroys ${t}.` },
  { kind: 'Isolation', loss: [0.0, 0.04], text: (t) => `${t} passes a long spell with no ship at all.` },
  { kind: 'Pirates', loss: [0.02, 0.1], text: (t) => `Pirates raid ${t} from orbit.` },
  { kind: 'Plague', loss: [0.05, 0.16], text: (t) => `A sickness of this world goes through ${t}.` },
  { kind: 'Privation', loss: [0.03, 0.12], text: (t) => `${t} runs short of something it cannot do without.` },
  { kind: 'Regression', loss: [0.0, 0.03], text: (t) => `${t} loses the use of some of its higher technology.` },
  { kind: 'Strife', loss: [0.02, 0.08], text: (t) => `Violent dissension splits ${t}.` },
];

/** Facilities: [name, people housed, staff, power, workspace, cost in credits, people fed]. Negative figures are consumed. */
export const WORKS = {
  residences: ['Residences, Basic', 50, 0, -2, 0, 25000],
  habBasic: ['Hab Block, Basic', 50, 10, -4, 1, 50000],
  habBarracks: ['Hab Block, Barracks', 125, 10, -6, 1, 25000],
  microGreenhouse: ['Micro-Greenhouse', 0, 3, -1, -1, 10000, 10],
  hydroponic: ['Hydroponic Garden', 0, 10, -5, -5, 100000, 100],
  roboticFarm: ['Robotic Farm', 0, 5, -5, -2, 200000, 500],
  commCenter: ['Comm Center', 0, 3, -5, -1, 100000],
  clinic: ['Medical Clinic', 0, 3, -2, -3, 50000],
  hospital: ['Hospital', 0, 30, -10, -10, 5000000],
  portMinimal: ['Starport, Minimal', 0, 3, -4, 0, 25000],
  portBasic: ['Starport, Basic', 0, 15, -10, 0, 500000],
  portAdvanced: ['Starport, Advanced', 0, 50, -25, 0, 10000000],
  extractionMinor: ['Extraction Industry, Minor', 0, 25, -2, -5, 100000],
  extractionMajor: ['Extraction Industry, Major', 0, 250, -15, -20, 500000],
  processorMinor: ['Industrial Processor, Minor', 0, 10, -2, -5, 200000],
  processorMajor: ['Industrial Processor, Major', 0, 100, -20, -20, 1000000],
  armoury: ['Colonial Guard Armory', 0, 5, -2, -2, 100000],
  utilityComplex: ['Utility Complex', 0, 5, -2, 10, 50000],
  fusionSmall: ['Fusion Plant, Small', 0, 1, 8, -3, 40000],
  fusionLarge: ['Fusion Plant, Large', 0, 3, 20, -10, 100000],
};

/** Credits a day: food and supplies for each person, pay for each staffer; yearly upkeep as a share of what was built. */
export const COSTS = { food: 5, supplies: 5, pay: 30, upkeep: 0.05, cargoCreditsPerTon: 5000 };
/** Credits a day each extraction worker digs, by how rich the find is. */
export const FINDS = [['common', 10], ['somewhat valuable', 50], ['valuable', 100], ['precious', 200]];
