/**
 * The local building tradition: what a town builds with and in what manner, read from its country. Walls and roofs are
 * weighted by what is to hand (the rock beneath, forest, clay, dry earth), climate and hazards set the forms, and
 * technology, wealth, gravity and the air set the limits.
 */
import { BIOMES, KOPPEN } from '../data/earth.js';
import { byKey, ATMOSPHERE } from '../data/swn.js';
import { clamp } from '../kernel/math.js';

/** Walls: colour, the storeys they carry, and the tech levels that build in them. */
export const WALLS = {
  log: { name: 'logs', rgb: [139, 108, 76], storeys: 2, tl: [0, 3] },
  timber: { name: 'timber frame', rgb: [181, 160, 128], storeys: 4, tl: [0, 4] },
  wattle: { name: 'wattle and daub', rgb: [201, 184, 152], storeys: 2, tl: [0, 1] },
  cob: { name: 'cob', rgb: [191, 160, 118], storeys: 2, tl: [0, 2] },
  turf: { name: 'turf and stone', rgb: [128, 124, 92], storeys: 1, tl: [0, 1] },
  reed: { name: 'reed and timber', rgb: [178, 164, 112], storeys: 1, tl: [0, 1] },
  adobe: { name: 'mud brick', rgb: [205, 160, 110], storeys: 3, tl: [0, 3] },
  stone: { name: 'stone', rgb: [170, 164, 152], storeys: 5, tl: [0, 3] },
  brick: { name: 'brick', rgb: [166, 90, 66], storeys: 6, tl: [1, 4] },
  concrete: { name: 'concrete', rgb: [178, 178, 174], storeys: 16, tl: [3, 4] },
  steel: { name: 'steel and glass', rgb: [150, 172, 188], storeys: 50, tl: [3, 4] },
  composite: { name: 'composite', rgb: [196, 202, 206], storeys: 60, tl: [4, 4] },
  regolith: { name: 'sintered regolith', rgb: [150, 140, 130], storeys: 3, tl: [3, 4] },
  shell: { name: 'pressure shell', rgb: [208, 212, 214], storeys: 12, tl: [3, 4] },
};

export const ROOFS = {
  thatch: { name: 'thatch', rgb: [170, 142, 80] },
  turf: { name: 'turf', rgb: [112, 126, 76] },
  shingle: { name: 'wooden shingles', rgb: [122, 94, 70] },
  slate: { name: 'slate', rgb: [92, 100, 112] },
  slab: { name: 'stone slabs', rgb: [140, 134, 120] },
  tile: { name: 'clay tile', rgb: [168, 88, 60] },
  earth: { name: 'packed earth', rgb: [184, 150, 108] },
  lead: { name: 'lead', rgb: [128, 136, 142] },
  copper: { name: 'copper', rgb: [98, 150, 128] },
  sheet: { name: 'metal sheet', rgb: [132, 136, 140] },
  membrane: { name: 'sealed membrane', rgb: [112, 112, 114] },
  green: { name: 'planted roof', rgb: [104, 138, 82] },
  solar: { name: 'solar panels', rgb: [52, 66, 96] },
  shell: { name: 'pressure shell', rgb: [200, 206, 210] },
};

/** The colour of the stone each bedrock gives, and its name; null where the rock makes no good building stone. */
const STONE = [
  ['granite', [168, 160, 156]], ['greenstone', [118, 138, 116]], ['granite', [184, 172, 162]], ['andesite', [128, 116, 112]], ['basalt', [88, 86, 92]], ['sandstone', [201, 160, 108]],
  ['limestone', [212, 204, 182]], null, null, ['gneiss', [146, 132, 146]], ['serpentine', [104, 124, 120]],
];
/** Soils that make good brick and cob. */
const CLAY_SOILS = new Set([6, 8, 10, 11]);

const TEMPERATURE_C = { frozen: -25, cold: -2, temperate: 12, warm: 23, burning: 48 };

/**
 * What the country is like, from the planet where there is one and from the sector's words where there is not.
 * @param {object} S the settlement
 * @param {{W?:object, town?:object, world:object}} ctx
 */
export function environmentOf(S, ctx) {
  const { W, town, world } = ctx, d = S.siteDetail, cell = town?.cell;
  const planet = W && town;
  const tempC = d?.annualTempC ?? (TEMPERATURE_C[world.temperature] ?? 12) + (S.site === 'Mountain' ? -6 : S.site === 'Desert' ? 5 : 0);
  const rain = d?.rainfallMm ?? ({ Desert: 90, Marsh: 1300, Forest: 1100, Coastal: 900, Mountain: 1000, Plain: 650 }[S.site] ?? 750);
  const biome = planet ? W.biome[cell] : null;
  const code = planet && W.koppen ? KOPPEN[W.koppen[cell]]?.code ?? '' : '';
  // no timber grows where it hardly rains
  let forest = rain < 250 ? 0 : planet ? (BIOMES[biome]?.forest ? 1 : 0) : S.site === 'Forest' ? 1 : rain > 700 && tempC > -2 ? 0.45 : 0.1;
  if (planet) {
    const near = W.grid.neighbours(cell);
    forest = (forest * 2 + near.filter((c) => BIOMES[W.biome[c]]?.forest).length / Math.max(1, near.length)) / 3;
    if (forest < 0.1 && rain > 700 && tempC > 0) forest = 0.15; // there are trees along every water in a damp country
  }
  const hazards = d?.hazards ?? [];
  return {
    tempC, rain, forest,
    rock: planet ? W.rock[cell] : null,
    soil: planet ? W.soil[cell] : null,
    hotArid: code.startsWith('BW') || code === 'BSh' || (tempC > 17 && rain < 350),
    arid: rain < 300 || code.startsWith('B'),
    snowy: tempC < 5,
    frozen: tempC < -6,
    tropical: code.startsWith('A') || (tempC > 23 && rain > 1400),
    marsh: S.site === 'Marsh' || biome === 17,
    coast: S.site === 'Coastal' || S.site === 'Island' || !!town?.coastal,
    quake: hazards.includes('Earthquakes'),
    flood: hazards.includes('River floods') || hazards.includes('Tsunami'),
    storm: hazards.includes('Cyclones'),
    wildfire: hazards.includes('Wildfire'),
  };
}

/** The manner of building of one town. */
export class Fabric {
  /**
   * @param {object} S the settlement
   * @param {object} ctx {W?, town?, world}
   * @param {number} tl tech level 0 to 4
   * @param {import('../kernel/rng.js').Rng} rng
   */
  constructor(S, ctx, tl, rng) {
    const { world } = ctx;
    this.tl = tl;
    this.env = environmentOf(S, ctx);
    this.wealth = S.wealth ?? 0.5;
    this.sealed = ctx.W?.params ? !!ctx.W.params.domes : !byKey(ATMOSPHERE, world.atmosphere).breathable;
    this.gravity = ctx.W?.params?.gravity ?? ctx.world.gravity ?? 1;
    const stone = this.env.rock !== null ? STONE[this.env.rock] : STONE[0];
    this.stone = stone ? { name: stone[0], rgb: stone[1] } : null;
    /** A town's own habits, so neighbouring towns on like ground still differ. */
    this.courtly = this.env.hotArid ? 0.75 : this.env.tropical ? 0.15 : rng.next() * 0.2;
    this.roundHouses = this.tl === 0 && (this.env.tropical || this.env.hotArid) && rng.chance(0.6);
    /** The churches and temples of a people keep one plan. */
    this.templePlan = rng.pick(this.env.hotArid ? ['court', 'domed', 'domed', 'cross'] : this.env.tropical ? ['tiered', 'round', 'court'] : ['cross', 'cross', 'cross', 'round', 'tiered']);
    this.tint = (rng.next() - 0.5) * 18;
  }

  /** How much of each wall there is to be had. */
  #wallWeights(rank) {
    const e = this.env, tl = this.tl, rich = rank >= 3 ? 1 : rank <= 1 ? 0 : 0.5, w = {};
    if (this.sealed) {
      if (tl >= 3) { w.shell = 3; w.regolith = 1.5 - rich; w.composite = tl >= 4 ? 2 : 0; w.concrete = 0.5; }
      else { w.stone = 2; w.brick = 1; }
      return w;
    }
    w.log = e.forest * (e.snowy ? 4 : 0.8) * (tl <= 1 ? 1.5 : tl === 2 ? 0.2 : 0.1);
    w.timber = e.forest * 3 + 0.25 + (e.quake ? 1.5 : 0) + (tl >= 3 && rank <= 2 ? e.forest * 2 : 0);
    w.wattle = (e.rain > 450 ? 1.4 : 0.4) * (1 - rich);
    w.cob = (CLAY_SOILS.has(e.soil) ? 1.5 : 0.4) * (1 - rich);
    w.turf = e.snowy && e.forest < 0.3 ? 2.5 * (1 - rich) : 0;
    w.reed = e.marsh ? 3 * (1 - rich) : 0;
    w.adobe = e.arid ? (e.hotArid ? 6 : 3) * (tl >= 3 ? 0.3 : 1) : 0;
    w.stone = this.stone ? (0.5 + rich * 4 + (e.forest < 0.2 ? 1.5 : 0)) * (tl >= 3 ? 0.25 : 1) * (e.marsh ? 0.2 : 1) * (e.quake ? 0.5 : 1) : 0;
    w.brick = (CLAY_SOILS.has(e.soil) || e.marsh ? 2.2 : 1) * (tl === 1 ? 0.2 + rich : tl === 2 ? 4 : tl === 3 ? 2 : 0.3);
    w.concrete = tl === 3 ? 2.5 : tl >= 4 ? 2 : 0;
    w.steel = tl === 3 ? rich * 1.5 : tl >= 4 ? 2 + rich : 0;
    w.composite = tl >= 4 ? 2.5 : 0;
    if (e.quake) { w.adobe *= 0.4; w.cob *= 0.5; }
    return w;
  }

  /**
   * The walls of one building.
   * @param {number} rank 0 (poorest) to 4 (richest)
   * @param {number} storeys it must carry
   * @param {boolean} proof built to resist fire, as after one
   * @returns {string} a key of WALLS
   */
  wall(rank, storeys, rng, proof = false) {
    const weights = this.#wallWeights(rank);
    if (proof) for (const k of ['log', 'timber', 'wattle', 'reed', 'turf']) delete weights[k];
    let options = Object.entries(weights).filter(([k, v]) => v > 0 && this.tl >= WALLS[k].tl[0] && this.tl <= WALLS[k].tl[1] && WALLS[k].storeys >= storeys);
    // nothing to hand carries that high: the strongest the age has
    if (!options.length) return Object.keys(WALLS).filter((k) => this.tl >= WALLS[k].tl[0] && this.tl <= WALLS[k].tl[1]).sort((a, b) => WALLS[b].storeys - WALLS[a].storeys)[0];
    return rng.weighted(options, ([, v]) => v)[0];
  }

  /** The covering of a roof over walls of one kind, on a building of one rank. */
  roofing(rank, wall, rng, flat = false) {
    const e = this.env, tl = this.tl;
    if (this.sealed && tl >= 3) return 'shell';
    if (flat) return tl >= 4 ? rng.weighted(['membrane', 'solar', 'green'], (k) => ({ membrane: 2, solar: 1.5, green: rank >= 3 ? 1.5 : 0.4 }[k])) : tl >= 3 ? rng.weighted(['membrane', 'solar', 'green'], (k) => ({ membrane: 5, solar: 1, green: rank >= 3 ? 0.8 : 0.1 }[k])) : e.arid || wall === 'adobe' ? 'earth' : 'lead';
    const w = {
      thatch: tl <= 1 && !e.wildfire ? (rank <= 2 ? 5 : 0.4) : tl === 2 && rank <= 1 ? 0.4 : 0,
      turf: e.snowy && tl <= 1 && rank <= 2 ? 3 : 0,
      shingle: e.forest * 3 * (tl <= 2 ? 1 : 0.4),
      slate: this.env.rock === 7 || this.env.rock === 9 ? (tl >= 1 ? 1 + rank : 0) : tl >= 2 ? rank * 0.5 : 0,
      slab: this.stone && tl <= 2 && rank >= 2 ? 0.6 : 0,
      tile: tl >= 1 && !e.frozen ? (e.tempC > 8 ? 2 : 0.8) + rank * 0.6 : 0,
      sheet: tl >= 3 ? (rank <= 1 ? 3 : 0.7) : tl === 2 && rank <= 1 ? 0.5 : 0,
      solar: tl >= 3 ? (tl >= 4 ? 1.5 : 0.25) : 0,
    };
    const options = Object.entries(w).filter(([, v]) => v > 0);
    return options.length ? rng.weighted(options, ([, v]) => v)[0] : tl <= 1 ? 'thatch' : 'sheet';
  }

  /** The shape of a roof: 'gable', 'hip', 'flat', 'mono', 'dome' or 'cone'. */
  roofShape(rank, rng, deep = false) {
    const e = this.env;
    if (this.sealed && this.tl >= 3) return rng.chance(0.4) ? 'dome' : 'flat';
    if (e.hotArid && !e.snowy) return 'flat';
    if (this.tl >= 4) return rng.chance(0.75) ? 'flat' : 'mono';
    if (this.tl >= 3 && deep) return 'flat';
    if (e.storm) return 'hip';
    if (e.snowy) return 'gable';
    return rng.chance(rank >= 3 ? 0.55 : 0.2) ? 'hip' : 'gable';
  }

  /** The most storeys the age, the ground and the pull of the world allow. */
  get maxStoreys() {
    const base = [2, 4, 6, 14, 40][clamp(this.tl, 0, 4)];
    return Math.max(1, Math.round((base * (this.env.quake && this.tl < 3 ? 0.6 : 1)) / clamp(Math.sqrt(this.gravity), 0.7, 1.4)));
  }

  /** Colours as drawn: the walls' and the roof's, a little shifted town by town. */
  colour(table, key, jitter) {
    const base = table === WALLS && key === 'stone' && this.stone ? this.stone.rgb : table[key].rgb, t = this.tint + jitter;
    return [clamp(base[0] + t, 20, 235), clamp(base[1] + t, 20, 235), clamp(base[2] + t * 0.8, 20, 235)].map(Math.round);
  }

  wallName(key) { return key === 'stone' && this.stone ? this.stone.name : WALLS[key].name; }

  /** In a few words, for the record. */
  get summary() {
    const e = this.env, out = [];
    if (this.sealed) out.push('sealed against the air');
    if (e.hotArid) out.push('flat roofs and courtyards against the heat');
    if (e.snowy && !this.sealed) out.push('gabled roofs to shed the snow');
    if (e.marsh && !this.sealed) out.push('reed and brick on the soft ground');
    if (e.storm) out.push('hipped roofs against the storms');
    if (e.quake) out.push('light frames against earthquakes');
    if (this.stone && !this.sealed) out.push(`${this.stone.name} to hand`);
    if (e.forest > 0.5 && !this.sealed) out.push('timber in plenty');
    return out.join('; ') || 'plain building for a mild country';
  }
}
