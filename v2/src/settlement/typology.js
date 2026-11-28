/**
 * The catalogue of building types. A type says when it exists, how its plot is shaped, whether it joins its neighbours,
 * how far it stands back, how many households it holds, how high it goes and which form (forms.js) builds it. Dimensions
 * are metres. `lot` is [least, usual, most] frontage then depth; `where` says which plots suit it.
 */

/** @typedef {{id:string, name:string|string[], use:string, form:string, lot:number[][], join?:'party'|'detached', back?:number[], storeys?:number[], homes?:number|'flats', where?:object}} BuildingType */

const T = (id, name, use, form, front, depth, more = {}) => ({ id, name, use, form, lot: [front, depth], join: 'detached', back: [0.5, 1.5], storeys: [1, 1], homes: 0, where: {}, ...more });

/* ---------- where people live ---------- */

export const DWELLINGS = Object.fromEntries([
  T('hut', 'Hut', 'Residential', 'range', [5, 8, 11], [6, 10, 16], { homes: 1, back: [0.5, 3], span: [4, 6], depth: [3.5, 5.5] }),
  T('roundhouse', 'Roundhouse', 'Residential', 'round', [8, 11, 14], [9, 13, 18], { homes: 1, back: [1, 3], span: [5.5, 8.5] }),
  T('longhouse', 'Longhouse', 'Residential', 'longhouse', [11, 15, 18], [20, 28, 36], { homes: 2, back: [1, 3], span: [5.5, 7.5], depth: [14, 24] }),
  T('cottage', 'Cottage', 'Residential', 'cottage', [8, 11, 15], [14, 24, 34], { homes: 1, storeys: [1, 2], back: [0.5, 4], span: [6, 9], depth: [4.8, 6.5] }),
  T('farmstead', 'Farmstead', 'Agricultural', 'farm', [20, 30, 42], [22, 34, 48], { homes: 1, storeys: [1, 2], back: [1, 4] }),
  T('townhouse', 'Town house', 'Residential', 'burgage', [4.6, 6.5, 9], [14, 26, 40], { homes: 1, join: 'party', storeys: [2, 3], back: [0, 0.6], depth: [7, 11] }),
  T('shophouse', 'Shop house', 'Mixed', 'burgage', [4.6, 6.5, 10], [14, 24, 38], { homes: 1, join: 'party', storeys: [2, 4], back: [0, 0.2], depth: [8, 13] }),
  T('terrace', 'Terraced house', 'Residential', 'terrace', [4.2, 5, 6.2], [14, 21, 28], { homes: 1, join: 'party', storeys: [2, 3], back: [0.8, 3], depth: [7.5, 9.5] }),
  T('tenement', 'Tenement', 'Residential', 'tenement', [9, 13, 20], [13, 20, 30], { homes: 'flats', join: 'party', storeys: [3, 6], back: [0, 0.4], depth: [10, 15] }),
  T('courtyard', 'Courtyard house', 'Residential', 'court', [9, 13, 20], [11, 16, 26], { homes: 1, join: 'party', storeys: [1, 2], back: [0, 0.4] }),
  T('villa', ['Manor house', 'Manor house', 'Villa', 'Villa', 'Villa'], 'Residential', 'villa', [18, 26, 38], [26, 36, 50], { homes: 1, storeys: [2, 3], back: [3, 8], span: [11, 18], depth: [9, 13] }),
  T('semi', 'Semi-detached house', 'Residential', 'semi', [7.5, 9, 11], [20, 28, 36], { homes: 1, storeys: [2, 2], back: [3, 6], depth: [8, 10] }),
  T('house', 'Detached house', 'Residential', 'suburban', [11, 15, 20], [22, 30, 40], { homes: 1, storeys: [1, 2], back: [4, 7], span: [8, 12], depth: [7.5, 10.5] }),
  T('apartments', 'Apartment block', 'Residential', 'slab', [16, 28, 46], [17, 26, 36], { homes: 'flats', storeys: [3, 8], back: [1, 5], depth: [11, 15] }),
  T('perimeter', 'Courtyard block', 'Residential', 'perimeter', [22, 36, 54], [22, 34, 50], { homes: 'flats', join: 'party', storeys: [4, 8], back: [0, 1] }),
  T('residence', 'Residential tower', 'Residential', 'tower', [24, 32, 44], [24, 32, 44], { homes: 'flats', storeys: [10, 30], back: [3, 6] }),
  T('module', 'Habitat module', 'Residential', 'module', [9, 13, 18], [10, 15, 22], { homes: 'flats', storeys: [1, 3], back: [1, 2] }),
  T('barrack', 'Barrack housing', 'Military', 'range', [14, 24, 36], [10, 13, 18], { homes: 'flats', storeys: [1, 3], back: [1, 3], span: [12, 30], depth: [6, 8.5] }),
].map((t) => [t.id, t]));

/**
 * Which dwellings a rank takes to, by tech level, and how strongly. `u` is how urban the spot is, 0 (country) to 1
 * (the crowded middle of a town).
 * @param {string} rank 'elite' | 'middle' | 'craft' | 'labour' | 'poor' | 'clergy' | 'farm' | 'military'
 */
export function dwellingChoices(rank, tl, u, fabric) {
  const w = {}, town = u > 0.35, dense = u > 0.65;
  const add = (id, k) => { if (k > 0) w[id] = (w[id] ?? 0) + k; };
  if (fabric.sealed && tl >= 3) {
    add('module', dense ? 1 : 3); add('apartments', 2); add('perimeter', town ? 1 : 0); if (rank === 'elite') add('villa', 0.2); if (tl >= 4) add('residence', dense ? 2 : 0.2);
    return w;
  }
  if (rank === 'farm') { if (tl >= 4) { add('farmstead', 3); add('house', 1); } else { add('farmstead', 4); if (tl === 0) { add('longhouse', 2); add('hut', 1); } else add('cottage', 1); } return w; }
  if (rank === 'military') { add('barrack', 5); if (tl >= 2) add('terrace', 1); return w; }
  if (tl === 0) {
    if (fabric.roundHouses) add('roundhouse', 5); else add('hut', 4);
    if (rank === 'elite' || rank === 'middle') add(fabric.env.hotArid ? 'courtyard' : 'longhouse', 3);
    if (fabric.env.snowy || fabric.env.forest > 0.5) add('longhouse', 1);
    if (town) add('cottage', 1);
  } else if (tl === 1) {
    if (rank === 'elite') { add('villa', town && dense ? 1 : 3); add('townhouse', town ? 2 : 0); }
    else if (rank === 'middle') { add('townhouse', town ? 4 : 0.5); add('shophouse', town ? 2 : 0); add('cottage', town ? 0.5 : 3); }
    else if (rank === 'craft') { add('shophouse', town ? 3 : 0.3); add('townhouse', town ? 3 : 0.3); add('cottage', town ? 0.7 : 4); }
    else if (rank === 'labour') { add('cottage', town ? 2 : 5); add('townhouse', town ? 2 : 0); add('tenement', dense ? 1.5 : 0); add('hut', town ? 0.3 : 1); }
    else if (rank === 'clergy') { add('townhouse', town ? 2 : 0); add('cottage', 2); }
    else { add('hut', 3); add('cottage', 1); add('tenement', dense ? 2 : 0); }
  } else if (tl === 2) {
    if (rank === 'elite') { add('villa', dense ? 1 : 4); add('townhouse', town ? 2 : 0); }
    else if (rank === 'middle') { add('townhouse', town ? 4 : 1); add('villa', town ? 0.5 : 1); add('shophouse', town ? 1 : 0); add('cottage', town ? 0 : 2); }
    else if (rank === 'craft') { add('terrace', town ? 4 : 1); add('shophouse', town ? 2 : 0); add('townhouse', town ? 2 : 0.5); add('cottage', town ? 0.3 : 3); }
    else if (rank === 'labour') { add('terrace', town ? 5 : 1); add('tenement', dense ? 4 : town ? 1 : 0); add('cottage', town ? 0.3 : 4); }
    else if (rank === 'clergy') { add('townhouse', 2); add('cottage', town ? 0 : 2); }
    else { add('tenement', town ? 5 : 1); add('terrace', town ? 2 : 0.5); add('cottage', town ? 0 : 2); add('hut', town ? 0.2 : 1); }
  } else if (tl === 3) {
    if (rank === 'elite') { add('villa', dense ? 0.5 : 3); add('apartments', dense ? 3 : 0.3); add('house', 1); }
    else if (rank === 'middle') { add('house', dense ? 0.2 : 4); add('semi', dense ? 0.3 : 2); add('apartments', dense ? 4 : town ? 1 : 0.2); }
    else if (rank === 'craft' || rank === 'clergy') { add('semi', dense ? 0.3 : 3); add('terrace', town ? 2 : 1); add('apartments', dense ? 4 : town ? 1.5 : 0.2); add('house', town ? 0.3 : 3); }
    else if (rank === 'labour') { add('terrace', dense ? 1 : 3); add('apartments', dense ? 5 : town ? 2.5 : 0.5); add('semi', dense ? 0 : 2); add('house', town ? 0 : 2); }
    else { add('apartments', town ? 5 : 1); add('terrace', 1.5); add('hut', town ? 0.3 : 1.5); add('house', town ? 0 : 1); }
  } else {
    if (rank === 'elite') { add('villa', dense ? 0.3 : 3); add('residence', dense ? 4 : 0.5); }
    else if (rank === 'middle') { add('perimeter', town ? 3 : 0.5); add('residence', dense ? 3 : 0); add('apartments', 2); add('house', town ? 0.3 : 3); }
    else if (rank === 'poor') { add('apartments', 3); add('residence', dense ? 2 : 0); add('tenement', town ? 2 : 0.5); add('module', 1); }
    else { add('apartments', 3); add('perimeter', town ? 3 : 0.5); add('residence', dense ? 3 : 0.2); add('house', town ? 0 : 2); add('semi', town ? 0.3 : 1); }
  }
  // in hot, dry country a house turns inward to a court
  if (fabric.courtly > 0.5 && tl <= 3) {
    for (const id of ['villa', 'townhouse', 'cottage', 'house', 'semi', 'longhouse', 'terrace']) if (w[id]) { add('courtyard', w[id] * fabric.courtly * (rank === 'poor' ? 0.4 : 1)); w[id] *= 1 - fabric.courtly; }
  }
  return w;
}

/* ---------- everything that serves them ---------- */

/** `where`: front 'main' | 'side', core (+1 the middle, −1 the edge), water, wind (downwind), high, square (by the market). */
const E = (id, name, use, form, front, depth, more = {}) => T(id, name, use, form, front, depth, more);

export const ESTABLISHMENTS = Object.fromEntries([
  // food and goods
  E('bakery', 'Bakery', 'Commercial', 'burgage', [5, 7, 10], [12, 22, 32], { join: 'party', storeys: [1, 3], back: [0, 0.2], depth: [8, 12], where: { front: 'main', core: 0.3 }, live: true }),
  E('butcher', 'Butcher', 'Commercial', 'burgage', [4.6, 6, 9], [10, 20, 30], { join: 'party', storeys: [1, 3], back: [0, 0.2], depth: [7, 11], where: { front: 'main' }, live: true }),
  E('shop', ['Stall', 'Shop', 'Shop', 'Shop', 'Shop'], 'Commercial', 'burgage', [4.2, 6, 10], [8, 16, 28], { join: 'party', storeys: [1, 3], back: [0, 0.2], depth: [6, 14], where: { front: 'main', core: 0.8 }, live: true }),
  E('supermarket', 'Supermarket', 'Commercial', 'hall', [24, 36, 56], [20, 32, 48], { back: [8, 16], where: { front: 'main', core: -0.1 } }),
  E('restaurant', ['Cookshop', 'Cookshop', 'Eating house', 'Restaurant', 'Restaurant'], 'Commercial', 'burgage', [5, 7, 12], [10, 18, 28], { join: 'party', storeys: [1, 3], back: [0, 0.2], depth: [8, 14], where: { front: 'main', core: 0.6 } }),
  E('tavern', ['Brew house', 'Alehouse', 'Public house', 'Bar', 'Bar'], 'Commercial', 'burgage', [5, 8, 12], [12, 22, 32], { join: 'party', storeys: [1, 3], back: [0, 0.4], depth: [8, 14], where: { front: 'main', core: 0.2 }, live: true, sign: true }),
  E('inn', ['Guest house', 'Inn', 'Hotel', 'Hotel', 'Hotel'], 'Commercial', 'inn', [14, 20, 32], [18, 28, 42], { storeys: [2, 6], back: [0, 1], where: { front: 'main', gate: 0.8 }, sign: true }),
  // crafts
  E('smithy', 'Smithy', 'Workshop', 'works', [6, 9, 13], [10, 16, 24], { back: [0.2, 1.5], where: { core: -0.1 }, chimneys: 1 }),
  E('carpenter', 'Carpenter’s shop', 'Workshop', 'works', [7, 10, 14], [10, 18, 28], { back: [0.2, 2], where: { core: -0.2 }, yard: 'timber' }),
  E('weaver', ['Hide worker', 'Weaver', 'Weaver', 'Tailor', 'Tailor'], 'Workshop', 'burgage', [5, 7, 9], [10, 20, 30], { join: 'party', storeys: [1, 3], back: [0, 0.4], depth: [7, 11], where: { core: 0.1 }, live: true }),
  E('potter', 'Pottery', 'Workshop', 'works', [8, 12, 18], [12, 18, 28], { where: { core: -0.6, wind: 0.5 }, chimneys: 1, yard: 'stock' }),
  E('workshop', ['Workshop', 'Workshop', 'Workshop', 'Repair shop', 'Fabrication shop'], 'Workshop', 'works', [8, 12, 20], [10, 18, 30], { storeys: [1, 2], where: { core: -0.2 } }),
  E('garage', 'Garage', 'Workshop', 'works', [10, 16, 24], [14, 22, 32], { back: [4, 8], where: { front: 'main', core: -0.3 } }),
  E('tannery', 'Tannery', 'Industrial', 'works', [12, 18, 28], [16, 24, 36], { where: { core: -0.9, water: 1, wind: 1 }, yard: 'vats' }),
  E('brewery', 'Brewery', 'Industrial', 'works', [10, 16, 26], [14, 24, 36], { storeys: [1, 3], where: { core: -0.4, water: 0.5 }, chimneys: 1 }),
  // movement and storage
  E('stables', 'Stables and carters’ yard', 'Transport', 'inn', [16, 22, 32], [18, 26, 38], { storeys: [1, 2], where: { front: 'main', gate: 1, core: -0.6 } }),
  E('warehouse', ['Store house', 'Warehouse', 'Warehouse', 'Warehouse', 'Logistics hall'], 'Warehouse', 'works', [10, 16, 32], [14, 26, 44], { storeys: [1, 4], back: [0.5, 4], where: { core: -0.3, water: 1, gate: 0.5 } }),
  E('granary', ['Granary', 'Granary', 'Granary', 'Grain silos', 'Food stores'], 'Warehouse', 'granary', [10, 14, 22], [12, 18, 28], { storeys: [1, 3], where: { core: -0.3 } }),
  E('fuel', 'Fuel depot', 'Utility', 'tanks', [20, 30, 44], [18, 28, 40], { where: { core: -1, wind: 0.8 } }),
  // faith, rule, learning and care
  E('shrine', 'Shrine', 'Religious', 'shrine', [6, 8, 11], [7, 10, 14], { back: [1, 2], where: { core: 0.2 } }),
  E('temple', ['Spirit house', 'Church', 'Church', 'Church', 'Temple'], 'Religious', 'temple', [16, 26, 44], [22, 36, 62], { storeys: [1, 2], back: [2, 6], where: { core: 0.6, square: 1, high: 0.5 } }),
  E('monastery', 'Monastery', 'Religious', 'cloister', [30, 44, 60], [30, 44, 60], { storeys: [1, 3], back: [2, 6], where: { core: -0.5, high: 0.6 } }),
  E('hall', ['Chief’s hall', 'Hall of the ruler', 'Town hall', 'Administration building', 'Administrative centre'], 'Civic', 'civic', [14, 28, 54], [14, 24, 44], { storeys: [1, 6], back: [1, 6], where: { core: 1, square: 1 } }),
  E('court', ['Moot hall', 'Moot hall', 'Courthouse', 'Courthouse', 'Arbitration offices'], 'Civic', 'civic', [14, 22, 40], [14, 22, 36], { storeys: [1, 4], back: [1, 5], where: { core: 0.9, square: 0.6 } }),
  E('guildhall', 'Guild hall', 'Civic', 'civic', [12, 18, 30], [12, 20, 32], { storeys: [2, 3], back: [0.5, 2], where: { core: 0.9, square: 0.8, front: 'main' } }),
  E('office', ['Counting house', 'Counting house', 'Offices', 'Office block', 'Office tower'], 'Commercial', 'office', [10, 18, 36], [12, 20, 34], { storeys: [2, 18], back: [0.5, 4], where: { core: 0.9, front: 'main' } }),
  E('school', ['Teaching house', 'Temple school', 'School', 'School', 'Education centre'], 'Civic', 'school', [16, 34, 56], [18, 36, 56], { storeys: [1, 4], back: [3, 8], where: { core: 0 } }),
  E('library', 'Scholars’ hall', 'Civic', 'civic', [14, 22, 36], [14, 22, 34], { storeys: [1, 4], back: [1, 5], where: { core: 0.5 } }),
  E('clinic', ['Healer’s house', 'Healer’s house', 'Dispensary', 'Clinic', 'Medical centre'], 'Civic', 'range', [8, 14, 24], [10, 16, 28], { storeys: [1, 3], back: [1, 4], where: { core: 0.3 } }),
  E('hospital', ['Healing house', 'Hospice', 'Infirmary', 'Hospital', 'Medical centre'], 'Civic', 'hblock', [26, 48, 72], [24, 40, 60], { storeys: [2, 8], back: [4, 10], where: { core: -0.1 } }),
  E('bathhouse', 'Bath house', 'Civic', 'baths', [10, 15, 24], [12, 18, 28], { storeys: [1, 2], where: { core: 0.4, water: 0.5 } }),
  E('theatre', ['Gathering ring', 'Fairground stage', 'Theatre', 'Theatre', 'Arena'], 'Civic', 'arena', [24, 36, 56], [24, 36, 56], { storeys: [1, 4], back: [2, 8], where: { core: 0.5 } }),
  E('lab', ['Scholars’ hall', 'Scholars’ hall', 'Laboratory', 'Research laboratory', 'Research complex'], 'Civic', 'hblock', [22, 36, 60], [20, 32, 50], { storeys: [1, 6], back: [4, 10], where: { core: -0.5 } }),
  // order and services
  E('watch', ['Watch post', 'Watchtower', 'Watch house', 'Police station', 'Security post'], 'Military', 'watch', [8, 12, 18], [9, 14, 20], { storeys: [2, 4], back: [0.5, 3], where: { front: 'main', core: 0.2, gate: 0.4 } }),
  E('fire', 'Fire station', 'Civic', 'works', [14, 20, 28], [14, 20, 30], { storeys: [2, 2], back: [4, 8], where: { front: 'main' } }),
  E('barracks', ['War house', 'Barracks', 'Barracks', 'Garrison', 'Security headquarters'], 'Military', 'parade', [32, 48, 70], [30, 44, 66], { storeys: [1, 4], back: [3, 8], where: { core: -0.7, high: 0.5 } }),
  E('keep', 'Keep', 'Military', 'keep', [24, 32, 44], [24, 32, 44], { storeys: [3, 4], back: [3, 6], where: { high: 1, core: 0.2 } }),
  E('armoury', 'Armoury', 'Military', 'range', [10, 14, 22], [10, 14, 20], { storeys: [1, 2], back: [2, 5], where: { core: -0.4 } }),
  // public works
  E('well', ['Well', 'Well', 'Pump', 'Water point', 'Water point'], 'Utility', 'well', [3.5, 4, 5], [3.5, 4, 5], { storeys: [1, 1], back: [0.3, 0.8], where: { core: 0 } }),
  E('waterworks', ['Cistern house', 'Cistern house', 'Pumping station', 'Water works', 'Water reclamation plant'], 'Utility', 'tanks', [18, 30, 48], [18, 28, 44], { where: { core: -0.8, water: 1 } }),
  E('watermill', 'Water mill', 'Industrial', 'mill', [10, 14, 20], [12, 18, 26], { storeys: [2, 3], where: { water: 3, core: -0.4 } }),
  E('windmill', 'Windmill', 'Industrial', 'windmill', [14, 16, 20], [14, 16, 20], { storeys: [3, 4], where: { core: -1, high: 1.5 } }),
  E('power', ['Fuel yard', 'Wheel house', 'Power station', 'Power station', 'Fusion plant'], 'Utility', 'plant', [34, 52, 80], [30, 46, 70], { storeys: [1, 4], where: { core: -1, water: 0.8, wind: 1 }, chimneys: 2 }),
  E('sanitation', ['Midden yard', 'Midden yard', 'Sewage works', 'Sewage works', 'Waste recycler'], 'Utility', 'tanks', [22, 32, 48], [20, 30, 44], { where: { core: -1, wind: 1, water: 0.4 } }),
  E('mast', ['Signal tower', 'Signal tower', 'Radio mast', 'Comms array', 'Comms array'], 'Utility', 'mast', [10, 14, 20], [10, 14, 20], { where: { high: 1.5, core: -0.2 } }),
  E('datacentre', ['Archive', 'Archive', 'Archive', 'Data centre', 'Data vault'], 'Utility', 'hall', [20, 32, 50], [18, 28, 44], { back: [3, 8], where: { core: -0.7 } }),
  E('lifesupport', 'Life-support plant', 'Utility', 'plant', [24, 36, 54], [22, 32, 48], { storeys: [1, 3], where: { core: -0.2 }, chimneys: 1 }),
  // industry
  E('mine', ['Mine workings', 'Mine head', 'Mine head', 'Mine complex', 'Automated extraction site'], 'Industrial', 'mine', [28, 40, 60], [28, 40, 60], { where: { core: -1, high: 0.5 } }),
  E('smelter', ['Smelting hearth', 'Smelter', 'Smelting works', 'Ore processing plant', 'Refinery'], 'Industrial', 'plant', [24, 36, 60], [24, 36, 56], { storeys: [1, 3], where: { core: -1, wind: 1 }, chimneys: 2 }),
  E('factory', ['Workshop yard', 'Manufactory', 'Factory', 'Factory', 'Automated foundry'], 'Industrial', 'factory', [24, 44, 76], [24, 40, 66], { storeys: [1, 4], back: [1, 6], where: { core: -0.8, wind: 0.8, gate: 0.4 }, chimneys: 2 }),
  E('foodworks', ['Smoke house', 'Mill and bakehouse', 'Food works', 'Food processing plant', 'Food synthesis plant'], 'Industrial', 'factory', [16, 28, 48], [16, 28, 44], { storeys: [1, 3], where: { core: -0.7, water: 0.4 }, chimneys: 1 }),
  E('sawmill', ['Saw pit', 'Saw pit', 'Sawmill', 'Sawmill', 'Bio-timber plant'], 'Industrial', 'mill', [18, 26, 40], [20, 30, 44], { where: { core: -0.8, water: 1.5 }, yard: 'timber' }),
  E('slaughter', 'Slaughter yard', 'Industrial', 'works', [14, 20, 30], [16, 24, 34], { where: { core: -0.9, wind: 1, water: 0.8 }, yard: 'pens' }),
  E('pens', ['Pens', 'Pens', 'Stockyard', 'Stockyard', 'Vat-meat tanks'], 'Agricultural', 'pens', [18, 28, 44], [20, 30, 46], { where: { core: -1, wind: 0.8 } }),
  E('fishery', ['Smoke house', 'Fish sheds', 'Fish sheds', 'Fish plant', 'Aquaculture plant'], 'Industrial', 'works', [10, 16, 26], [12, 20, 30], { where: { water: 3, core: -0.3 }, yard: 'racks' }),
  E('boatyard', ['Boat shed', 'Boatyard', 'Shipyard', 'Shipyard', 'Shipyard'], 'Industrial', 'works', [16, 28, 48], [20, 34, 56], { where: { water: 4, core: -0.4 }, yard: 'slip' }),
  E('scrapyard', ['Salvage heap', 'Salvage yard', 'Scrapyard', 'Scrapyard', 'Reclamation yard'], 'Industrial', 'scrap', [20, 32, 48], [20, 30, 46], { where: { core: -1 } }),
  E('customs', ['Toll house', 'Toll house', 'Customs house', 'Customs post', 'Customs and inspection'], 'Civic', 'range', [8, 14, 22], [9, 14, 20], { storeys: [1, 3], back: [0.5, 3], where: { water: 1, gate: 1, front: 'main' } }),
  E('ruin', 'Old ruins', 'Civic', 'ruin', [20, 34, 56], [20, 34, 56], { where: { core: -0.2 } }),
].map((t) => [t.id, t]));

/** How far apart two of a kind are kept, metres, so that each serves its own streets. */
const APART = {
  well: 80, shrine: 70, temple: 140, bakery: 50, butcher: 50, tavern: 30, inn: 40, smithy: 40, carpenter: 40, school: 220, clinic: 160, watch: 180, fire: 400,
  bathhouse: 200, guildhall: 80, mast: 200, restaurant: 25, supermarket: 250, library: 200, theatre: 200, monastery: 250,
};
for (const [id, apart] of Object.entries(APART)) ESTABLISHMENTS[id].apart = apart;

export const BUILDING_TYPES = { ...DWELLINGS, ...ESTABLISHMENTS };

/** The name of a type at a tech level. */
export const typeName = (id, tl) => { const n = BUILDING_TYPES[id]?.name ?? id; return Array.isArray(n) ? n[Math.max(0, Math.min(4, tl))] : n; };
