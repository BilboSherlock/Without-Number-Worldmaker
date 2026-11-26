/** Tables for the history simulation: why worlds were settled, how polities are governed, what people believe. */

/** Reasons a patron founded the first colony, with the sort of world each prefers. Weights are application estimates. */
export const PURPOSES = [
  { id: 'mine', label: 'a mining charter', needs: 'deposits', w: 3, site: 'resource' },
  { id: 'farm', label: 'an agricultural colony', needs: 'fertile', w: 3, site: 'food' },
  { id: 'depot', label: 'a trade depot and refuelling stop', needs: 'port', w: 2.5, site: 'port' },
  { id: 'research', label: 'a research station', needs: 'feature', w: 1.5, site: 'feature' },
  { id: 'garrison', label: 'a military garrison', needs: 'defence', w: 1.5, site: 'defence' },
  { id: 'refuge', label: 'a refuge for exiles', needs: 'remote', w: 1.5, site: 'shelter' },
  { id: 'faith', label: 'a pilgrim settlement', needs: 'sacred', w: 1, site: 'shelter' },
  { id: 'prison', label: 'a penal colony', needs: 'remote', w: 0.6, site: 'defence' },
  { id: 'corp', label: 'a corporate holding', needs: 'deposits', w: 1.5, site: 'port' },
];

export const PATRON_KINDS = ['Consortium', 'Compact', 'Crown Office', 'Mission Society', 'Survey Authority', 'Syndicate', 'Concord', 'Charter Company', 'Foundation', 'League'];

/** Polity governments. `tl` is the lowest tech level the form is common at; `stab` shifts baseline stability. */
export const GOVERNMENTS = [
  { n: 'Colonial administration', w: 0, tl: 0, stab: 0.05, noun: 'Colony of' },
  { n: 'Hereditary monarchy', w: 3, tl: 0, stab: 0.0, noun: 'Kingdom of' },
  { n: 'Feudal confederation', w: 2, tl: 0, stab: -0.05, noun: 'Marches of' },
  { n: 'Tribal confederacy', w: 2, tl: 0, stab: -0.02, noun: 'Peoples of' },
  { n: 'Theocracy', w: 2, tl: 0, stab: 0.05, noun: 'Holy See of' },
  { n: 'Merchant republic', w: 2.5, tl: 1, stab: 0.02, noun: 'Republic of' },
  { n: 'Parliamentary republic', w: 2, tl: 2, stab: 0.05, noun: 'Commonwealth of' },
  { n: 'Military junta', w: 1.2, tl: 1, stab: -0.08, noun: 'Directorate of' },
  { n: 'Technocracy', w: 1, tl: 3, stab: 0.04, noun: 'Authority of' },
  { n: 'Corporate oligarchy', w: 1.5, tl: 3, stab: -0.02, noun: 'Holdings of' },
  { n: 'One-party state', w: 1, tl: 2, stab: 0.02, noun: 'People’s State of' },
  { n: 'Anarchic commune', w: 0.6, tl: 0, stab: -0.1, noun: 'Free Communes of' },
];

/** Forms only a world tag names. They are never rolled at random; `like` is the nearest common form, for rules keyed on one. */
const TAG_GOVERNMENTS = [
  { n: 'Autocracy', noun: 'Autarchy of', like: 'Hereditary monarchy', stab: -0.02 },
  { n: 'Police state', noun: 'Protectorate of', like: 'One-party state', stab: 0.03 },
  { n: 'Mandarinate', noun: 'Mandarinate of', like: 'Technocracy', stab: 0.05 },
  { n: 'Cybercommunist collective', noun: 'Collective of', like: 'One-party state', stab: 0.02 },
  { n: 'Hivemind', noun: 'Unity of', like: 'Anarchic commune', stab: 0.1 },
  { n: 'Psychic theocracy', noun: 'Communion of', like: 'Theocracy', stab: 0.03 },
  { n: 'AI custodianship', noun: 'Custodianship of', like: 'Technocracy', stab: 0.06 },
];

/** First match wins, so the more telling word is listed first ("Nomadic Confederation" is nomadic). */
const LIKE_BY_WORD = [
  [/nomad|tribal|clan|elder/i, 'Tribal confederacy'], [/theocra|church|holy/i, 'Theocracy'], [/corporat|plutocra/i, 'Corporate oligarchy'],
  [/guild|merchant|trade/i, 'Merchant republic'], [/totalitarian|police|party|fascis/i, 'One-party state'], [/meritocra|technocra/i, 'Technocracy'],
  [/commune|anarch/i, 'Anarchic commune'], [/junta|military|martial/i, 'Military junta'], [/monarch|kingdom|empire|autocra/i, 'Hereditary monarchy'],
  [/feudal/i, 'Feudal confederation'],
];

/** The form a government name stands for: a table entry, or for the vault's own wording a new one resembling a common form. */
export function governmentForm(name) {
  const wanted = String(name).trim();
  const known = [...GOVERNMENTS, ...TAG_GOVERNMENTS].find((g) => g.n.toLowerCase() === wanted.toLowerCase());
  if (known) return known;
  return { n: wanted, noun: `${wanted} of`, like: LIKE_BY_WORD.find(([re]) => re.test(wanted))?.[1] ?? 'Parliamentary republic', stab: 0 };
}

/** World tags that mean no single regime rules, whatever the vault names. */
export const DIVIDED_TAGS = ['Civil War', 'Cold War', 'Warlords', 'Sectarians', 'Anarchists', 'Nomads'];

export const RELIGIONS = [
  { type: 'polytheism', gods: 'a pantheon', suffix: ['Rite', 'Pantheon', 'Cult of Many'] },
  { type: 'monotheism', gods: 'a single creator', suffix: ['Church', 'Communion', 'Covenant'] },
  { type: 'animism', gods: 'the spirits of place', suffix: ['Circle', 'Way', 'Kinship'] },
  { type: 'ancestor veneration', gods: 'the honoured dead', suffix: ['Hearth', 'Lineage', 'House of Ancestors'] },
  { type: 'philosophy', gods: 'no gods, but a doctrine of order', suffix: ['School', 'Path', 'Accord'] },
  { type: 'mystery cult', gods: 'a hidden truth', suffix: ['Mystery', 'Initiates', 'Veil'] },
  { type: 'machine faith', gods: 'the engines of the founders', suffix: ['Order of the Works', 'Servants of the Core'] },
];

export const WAR_CAUSES = ['a border dispute', 'a failed marriage alliance', 'a trade embargo', 'a religious quarrel', 'a succession crisis', 'control of a river crossing', 'a rich mine', 'raiding across the frontier', 'a broken treaty', 'ambition'];
export const COLLAPSE_CAUSES = ['crop blights and famine', 'a plague that outran the doctors', 'a supply line cut at the source', 'the hostile native life', 'a war nobody could end', 'quakes and eruptions', 'the failure of the sealed habitats', 'a charter withdrawn by the patron'];

/** Facility keys (see settlement data) a settlement tends to have, with the tests that decide it. */
export const FACILITY_RULES = [
  { key: 'market', test: (c) => c.pop >= 250 },
  { key: 'temple', test: (c) => c.pop >= 400 },
  { key: 'docks', test: (c) => c.coastal && c.pop >= 500 },
  { key: 'walls', test: (c, tl, w) => tl <= 2.5 && c.pop >= 1500 && (w.war > 0 || c.pop >= 8000) },
  { key: 'school', test: (c) => c.pop >= 4000 },
  { key: 'hospital', test: (c, tl) => tl >= 2 && c.pop >= 20000 },
  { key: 'granary', test: (c) => c.pop >= 1200 },
  { key: 'factory', test: (c, tl) => tl >= 2 && c.pop >= 6000 },
  { key: 'port', test: (c, tl) => tl >= 3 && c.roles.includes('major port') },
  { key: 'barracks', test: (c) => c.roles.includes('fortress') || c.roles.includes('capital') },
  { key: 'mine', test: (c) => c.roles.includes('mining town') },
  { key: 'admin', test: (c) => c.roles.includes('capital') },
];
