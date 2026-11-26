/** Reference tables for the physical world: biomes, Köppen classes, soils, bedrock and ore deposits. Colours are map colours. */

/** Biome ids are stored in a Uint8Array per cell. `veg` tints the satellite layer; `forest` marks tree cover. */
export const BIOMES = [
  { id: 0, name: 'Open ocean', color: '#1c3f6e', veg: 0 },
  { id: 1, name: 'Ice sheet', color: '#eef4f8', veg: 0 },
  { id: 2, name: 'Polar desert', color: '#c9d3d8', veg: 0 },
  { id: 3, name: 'Tundra', color: '#9fb59b', veg: 0.25 },
  { id: 4, name: 'Alpine tundra', color: '#aeb7a3', veg: 0.2 },
  { id: 5, name: 'Boreal forest (taiga)', color: '#3f6b55', veg: 0.7, forest: true },
  { id: 6, name: 'Temperate conifer forest', color: '#3d7a4f', veg: 0.8, forest: true },
  { id: 7, name: 'Temperate broadleaf forest', color: '#5b9b4a', veg: 0.85, forest: true },
  { id: 8, name: 'Temperate rainforest', color: '#2f8a58', veg: 0.95, forest: true },
  { id: 9, name: 'Mediterranean woodland', color: '#9aa54a', veg: 0.5 },
  { id: 10, name: 'Temperate grassland', color: '#b6c35c', veg: 0.55 },
  { id: 11, name: 'Cold desert and steppe', color: '#c8b98d', veg: 0.2 },
  { id: 12, name: 'Hot desert', color: '#e0c27a', veg: 0.04 },
  { id: 13, name: 'Semi-arid shrubland', color: '#cfae6b', veg: 0.25 },
  { id: 14, name: 'Tropical savanna', color: '#c9b04c', veg: 0.5 },
  { id: 15, name: 'Tropical seasonal forest', color: '#4f9a3a', veg: 0.85, forest: true },
  { id: 16, name: 'Tropical rainforest', color: '#1f7a35', veg: 1, forest: true },
  { id: 17, name: 'Wetland and swamp', color: '#5f8f7a', veg: 0.7 },
  { id: 18, name: 'Montane forest', color: '#3a6d49', veg: 0.7, forest: true },
  { id: 19, name: 'Barren rock', color: '#8d8478', veg: 0 },
  { id: 20, name: 'Salt flat', color: '#ece6d6', veg: 0 },
  { id: 21, name: 'Volcanic field', color: '#4a4440', veg: 0.02 },
  { id: 22, name: 'Microbial mats', color: '#9a5f45', veg: 0.15 },
  { id: 23, name: 'Lake', color: '#3b78b0', veg: 0 },
];
export const BIOME = Object.fromEntries(BIOMES.map((b) => [b.name, b.id]));
export const isForest = (id) => !!BIOMES[id]?.forest;

/** Köppen–Geiger classes; index = code stored per cell. */
export const KOPPEN = [
  ['Af', 'Tropical rainforest', '#0000fe'], ['Am', 'Tropical monsoon', '#0077ff'], ['Aw', 'Tropical savanna', '#46a9fa'],
  ['BWh', 'Hot desert', '#fe0000'], ['BWk', 'Cold desert', '#fe9695'], ['BSh', 'Hot semi-arid', '#f5a301'], ['BSk', 'Cold semi-arid', '#ffdb63'],
  ['Csa', 'Hot-summer Mediterranean', '#ffff00'], ['Csb', 'Warm-summer Mediterranean', '#c6c700'], ['Csc', 'Cold-summer Mediterranean', '#969600'],
  ['Cwa', 'Humid subtropical, dry winter', '#96ff96'], ['Cwb', 'Subtropical highland', '#63c764'], ['Cwc', 'Cold subtropical highland', '#329633'],
  ['Cfa', 'Humid subtropical', '#c8ff50'], ['Cfb', 'Oceanic', '#64ff50'], ['Cfc', 'Subpolar oceanic', '#32c800'],
  ['Dsa', 'Hot dry-summer continental', '#ff00fe'], ['Dsb', 'Warm dry-summer continental', '#c600c7'], ['Dsc', 'Dry-summer subarctic', '#963295'], ['Dsd', 'Extreme dry-summer subarctic', '#966495'],
  ['Dwa', 'Hot dry-winter continental', '#abb1ff'], ['Dwb', 'Warm dry-winter continental', '#5a77db'], ['Dwc', 'Dry-winter subarctic', '#4b50b4'], ['Dwd', 'Extreme dry-winter subarctic', '#320087'],
  ['Dfa', 'Hot humid continental', '#00ffff'], ['Dfb', 'Warm humid continental', '#38c7ff'], ['Dfc', 'Subarctic', '#007e7d'], ['Dfd', 'Extreme subarctic', '#00455e'],
  ['ET', 'Tundra', '#b2b2b2'], ['EF', 'Ice cap', '#666666'],
].map(([code, name, color], id) => ({ id, code, name, color }));
export const koppenIndex = (code) => KOPPEN.findIndex((k) => k.code === code);

export const HOLDRIDGE_REGIONS = ['Polar', 'Subpolar', 'Boreal', 'Cool temperate', 'Warm temperate', 'Subtropical', 'Tropical'];
export const HOLDRIDGE_PROVINCES = ['Superarid', 'Perarid', 'Arid', 'Semiarid', 'Subhumid', 'Humid', 'Perhumid', 'Superhumid'];

/** USDA soil orders. `fert` is the baseline fertility before slope, wetness and alluvium adjustments. */
export const SOILS = [
  { id: 0, name: 'Bare rock and ice', color: '#b9b4ab', fert: 0 },
  { id: 1, name: 'Gelisol', color: '#9db4c0', fert: 0.1 },
  { id: 2, name: 'Histosol', color: '#4c3f38', fert: 0.45 },
  { id: 3, name: 'Spodosol', color: '#8c8f8a', fert: 0.3 },
  { id: 4, name: 'Andisol', color: '#5a4a52', fert: 0.85 },
  { id: 5, name: 'Oxisol', color: '#b5473a', fert: 0.4 },
  { id: 6, name: 'Vertisol', color: '#3d3a40', fert: 0.8 },
  { id: 7, name: 'Aridisol', color: '#d9b97a', fert: 0.25 },
  { id: 8, name: 'Ultisol', color: '#c97b4d', fert: 0.45 },
  { id: 9, name: 'Mollisol', color: '#4d3b2c', fert: 0.95 },
  { id: 10, name: 'Alfisol', color: '#a9805c', fert: 0.75 },
  { id: 11, name: 'Inceptisol', color: '#8f7e64', fert: 0.55 },
  { id: 12, name: 'Entisol', color: '#c9bfa3', fert: 0.35 },
];

/** Bedrock lithologies. `hue` is the bare-ground colour used by the satellite layer. */
export const ROCKS = [
  { id: 0, name: 'Shield gneiss and granite', color: '#a89d94' },
  { id: 1, name: 'Greenstone belt', color: '#6c8a6a' },
  { id: 2, name: 'Batholith granite', color: '#b8aca3' },
  { id: 3, name: 'Andesitic volcanics', color: '#7a6d6a' },
  { id: 4, name: 'Flood basalt', color: '#4b4a52' },
  { id: 5, name: 'Sandstone', color: '#c99a62' },
  { id: 6, name: 'Limestone', color: '#d9d2bf' },
  { id: 7, name: 'Shale and mudstone', color: '#7d7468' },
  { id: 8, name: 'Evaporites', color: '#e6dfd0' },
  { id: 9, name: 'Metamorphic belt', color: '#8d7f8e' },
  { id: 10, name: 'Ophiolite', color: '#5d7270' },
  { id: 11, name: 'Alluvium', color: '#b49a74' },
];

/**
 * Ore and energy deposits. `trade` names the sector-economy cargo type the deposit feeds (Mineral, Rare, Agricultural...).
 * `value` is relative worth per tonne for ranking.
 */
export const DEPOSITS = [
  { id: 'iron', name: 'Banded iron ore', trade: 'Mineral', value: 1, abundance: 5 },
  { id: 'copper', name: 'Porphyry copper', trade: 'Mineral', value: 2, abundance: 4 },
  { id: 'tin', name: 'Tin and tungsten', trade: 'Mineral', value: 3, abundance: 2 },
  { id: 'nickel', name: 'Nickel and platinum-group metals', trade: 'Rare', value: 6, abundance: 2 },
  { id: 'gold', name: 'Gold', trade: 'Rare', value: 10, abundance: 2 },
  { id: 'gems', name: 'Gemstones', trade: 'Rare', value: 12, abundance: 1 },
  { id: 'diamond', name: 'Diamonds', trade: 'Rare', value: 14, abundance: 1 },
  { id: 'coal', name: 'Coal', trade: 'Mineral', value: 1, abundance: 4 },
  { id: 'oil', name: 'Oil and gas', trade: 'Mineral', value: 3, abundance: 3 },
  { id: 'bauxite', name: 'Bauxite', trade: 'Mineral', value: 1.5, abundance: 3 },
  { id: 'uranium', name: 'Uranium and thorium', trade: 'Rare', value: 8, abundance: 2 },
  { id: 'salt', name: 'Salt and potash', trade: 'Mineral', value: 0.8, abundance: 3 },
  { id: 'lithium', name: 'Lithium brines', trade: 'Rare', value: 5, abundance: 1 },
  { id: 'sulfur', name: 'Sulphur', trade: 'Mineral', value: 1, abundance: 2 },
  { id: 'rareearth', name: 'Rare earths', trade: 'Rare', value: 7, abundance: 1 },
  { id: 'geothermal', name: 'Geothermal field', trade: 'Mineral', value: 2, abundance: 2 },
  { id: 'ice', name: 'Water ice', trade: 'Survival', value: 1, abundance: 0 },
];
export const DEPOSIT = Object.fromEntries(DEPOSITS.map((d) => [d.id, d]));

/** Alien pigments for non-miscible biospheres, chosen by stellar colour class. */
export const PIGMENTS = {
  red: [['violet', '#6b3f86'], ['maroon', '#6e2a3c'], ['near-black', '#2a2330']],
  orange: [['purple', '#7a3c7e'], ['rust', '#8a4a2e'], ['umber', '#4d3a2c']],
  yellow: [['crimson', '#9a2a3a'], ['teal', '#1f7f80'], ['indigo', '#3a3d8a']],
  white: [['scarlet', '#c4352f'], ['gold', '#c8a23a'], ['silver', '#a9b3bb']],
};
