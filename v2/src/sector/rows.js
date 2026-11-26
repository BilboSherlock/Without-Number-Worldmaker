/**
 * Sector rows: the one shape both the vault reader and the CSV importer produce (the column names of an Obsidian Bases
 * "Sector Summary" table), and the code that turns rows into a sector.
 */
import { rng as makeRng, hash32 } from '../kernel/rng.js';
import { clamp } from '../kernel/math.js';
import { STARS, tagByName, genFaction, ATMOSPHERE, TEMPERATURE, BIOSPHERE, POPULATION, TECH, hasKey } from '../data/swn.js';
import { parseHex, hexCol, hexRow } from './hex.js';
import { buildLanes, worldId, starOf } from './generate.js';

/* ---------- small parsers ---------- */

/** RFC-4180-ish CSV: quoted fields, embedded commas and newlines, "" escapes. Returns one object per data row. */
export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  text = String(text).replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const data = rows.filter((r) => r.some((x) => x.trim() !== ''));
  if (!data.length) return [];
  const head = data.shift().map((h) => h.trim());
  return data.map((r) => Object.fromEntries(head.map((h, k) => [h, (r[k] ?? '').trim()])));
}

/** "[[Factions/Hegemons/The Compact.md|The Compact]], [[Aquila (S)]]" → [{path, name}] */
export function parseLinks(s) {
  const out = [], re = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
  let m;
  while ((m = re.exec(s ?? ''))) {
    const path = m[1].trim();
    out.push({ path, name: (m[2] ?? path.split('/').pop().replace(/\.md$/, '')).trim() });
  }
  return out;
}

/** "12.5M" "3,200" "1.2B" → number, or NaN. */
export function parseNumber(s) {
  if (s === undefined || s === null) return NaN;
  const m = /^([\d.]+)\s*([KkMmBb])?$/.exec(String(s).replace(/,/g, '').trim());
  if (!m) return NaN;
  return parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] ?? '').toLowerCase()] ?? 1);
}

export const parseList = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const parseBool = (s) => /^true$/i.test(s ?? '');
const stripSystem = (s) => s.replace(/\s*\(S\)\s*$/, '');

/* ---------- vocabulary of the vault's own tables → SWN keys ---------- */

export const SIZE_RADIUS_KM = { Tiny: 1200, Small: 2600, Medium: 5000, Large: 7400, Huge: 10000 };
export const WATER_LAND_FRACTION = { None: 1, Minimal: 0.82, Moderate: 0.5, Plentiful: 0.3, Maximal: 0.04 };
export const RESOURCE_MULTIPLIER = { Negligible: 0.3, Poor: 0.6, Average: 1, Rich: 1.6, 'Ultra-Rich': 2.5 };
const CLIMATE = { Supercold: 'frozen', Cold: 'cold', Temperate: 'temperate', Hot: 'warm', Superhot: 'burning' };
const BIO = { None: 'none', Remnant: 'remnant', Microbial: 'microbial', 'Human-Miscible': 'miscible', Immiscible: 'immiscible', Hostile: 'immiscible', Hybrid: 'hybrid', Engineered: 'engineered' };

export function populationClass(n) {
  if (!(n > 0)) return 'failed';
  if (n < 1e4) return 'outpost';
  if (n < 1e6) return 'small';
  if (n < 1e8) return 'millions';
  if (n < 1e9) return 'hundreds';
  return 'billions';
}

function atmosphereKey(r) {
  const a = (r.worldAtmo ?? '').toLowerCase();
  const corrosive = parseBool(r.worldAtmoCorrosive) || a === 'corrosive', invasive = parseBool(r.worldAtmoInvasive) || a === 'invasive';
  if (corrosive && invasive) return 'corrinv';
  if (corrosive) return 'corrosive';
  if (invasive) return 'invasive';
  if (a === 'inert') return 'inert';
  if (a === 'thick') return 'thick';
  if (a === 'airless' || a === 'vacuum') return 'thin';
  return 'breathable'; // "Thin" in these tables still supports open-air life
}

export function parseTech(s) {
  const m = /TL\s*(\d)(\+)?/i.exec(s ?? '');
  return m ? +m[1] + (m[2] ? 0.5 : 0) : 4;
}

/** One table row → a world, with a `record` of everything the notes said that the SWN tables cannot hold. */
export function worldFromRow(r) {
  const name = (r['file name'] || 'World').replace(/\s+Planet$/i, '');
  const pop = parseNumber(r.worldPop), waterPct = parseFloat((r['worldWater%'] ?? '').replace('%', ''));
  const sys = parseLinks(r.worldSystem)[0];
  const hex = parseHex(r.sectorHex);
  const tags = parseList(r.worldTags).map((t) => tagByName(t)?.n ?? t);
  const record = {
    source: 'obsidian', file: r['file name'], hex, system: sys ? stripSystem(sys.name) : name, subSector: r.subSector,
    pop: Number.isFinite(pop) ? pop : null, regions: parseInt(r.worldRegionCount, 10) || 0,
    water: r.worldWater ?? '', waterPct: Number.isFinite(waterPct) ? waterPct : null, types: parseList(r.worldType),
    size: r.worldSize, diameterKm: parseNumber(r.worldDiameter) || 0, gravity: r.worldGravity,
    atmoDensity: r.worldAtmoDens, atmoLabel: r.worldAtmo, toxic: parseBool(r.worldAtmoToxic), bio: r.worldBio,
    moons: parseInt(r.worldMoonCount, 10) || 0, isMoon: parseBool(r.isMoon), government: r.sociPolSystem, posture: r.worldPosture,
    tradeClass: r.tradeClass, tradeTags: parseList(r.tradeTags), living: r.worldLivingStandards, resources: r.worldResources,
    tradeFriction: parseFloat(r.worldTradeFric) || 0, planetfall: parseNumber(r.worldPlanetfall) || null,
    factions: r._backlinks ?? parseLinks(r['file backlinks']), raw: r,
  };
  return {
    name, seed: hash32(`${name}${hex}`).toString(36),
    atmosphere: atmosphereKey(r), temperature: CLIMATE[r.worldClimate] ?? 'temperate', biosphere: BIO[r.worldBio] ?? 'miscible',
    population: populationClass(pop), tech: parseTech(r.TL), tags, tidalLock: false, record,
  };
}

/** Faction tag guessed from the vault folder or name. */
export function guessFactionTag(group, name) {
  if (/Hegemon/i.test(group)) return 'Imperialists';
  if (/Cult/i.test(group) || /Cult/i.test(name)) return 'Fanatical';
  if (/Syndicate|Criminal/i.test(name)) return 'Machiavellian';
  if (/Rebel|Warlord/i.test(name)) return 'Warlike';
  if (/Union|Labou?r/i.test(name)) return 'Deep Rooted';
  if (/Psionic|Psychic/i.test(name)) return 'Psychic Academy';
  return 'Secretive';
}

/**
 * Group rows into systems placed by `sectorHex`; worlds sharing a system and hex are siblings.
 * @param {Record<string,string>[]} rows
 * @param {string} sectorName
 */
export function sectorFromRows(rows, sectorName) {
  const bySystem = new Map();
  for (const r of rows) {
    const hex = parseHex(r.sectorHex);
    if (!hex) continue;
    const w = worldFromRow(r);
    const key = `${w.record.system}@${hex}`;
    if (!bySystem.has(key)) bySystem.set(key, []);
    bySystem.get(key).push(w);
  }
  const sector = { name: sectorName, seed: sectorName, source: 'csv', systems: [], lanes: [], factions: [], hooks: [], hazards: [] };
  for (const [key, worlds] of bySystem) {
    const hex = worlds[0].record.hex, r = makeRng(`star:${key}`), star = r.weighted(STARS);
    worlds.sort((a, b) => Number(a.record.isMoon) - Number(b.record.isMoon));
    const sys = { id: hex, hex, col: hexCol(hex), row: hexRow(hex), name: worlds[0].record.system, star: starOf(star), worlds, other: [], subSector: worlds[0].record.subSector };
    for (const w of worlds) {
      w.id = worldId(hex, w.name); w.systemId = hex; w.star = { ...sys.star };
      w.tidalLock = !w.record.isMoon && r.chance(star.tidalChance * 0.5);
    }
    sector.systems.push(sys);
  }
  sector.systems.sort((a, b) => (a.hex < b.hex ? -1 : 1));
  sector.lanes = buildLanes(sector.systems);
  // factions come from backlinks into the Factions folder; campaign starts become hooks
  const factions = new Map();
  for (const s of sector.systems) {
    for (const w of s.worlds) {
      for (const l of w.record.factions) {
        if (/^Factions\//.test(l.path)) {
          const f = factions.get(l.name) ?? { name: l.name, path: l.path, group: l.path.split('/')[1] ?? '', worlds: [] };
          f.worlds.push(w.name); factions.set(l.name, f);
        } else if (/^Campaign Starts\//.test(l.path)) sector.hooks.push({ name: l.name, world: w.name, path: l.path });
      }
    }
  }
  sector.factions = [...factions.values()].map((f) => {
    const hegemon = /Hegemon/i.test(f.group);
    const F = genFaction(makeRng(`faction:${f.name}`), f.name, { size: hegemon ? (f.worlds.length >= 5 ? 'great' : 'major') : 'minor', tag: guessFactionTag(f.group, f.name), homeworld: f.worlds[0] });
    return { ...F, worlds: f.worlds, group: f.group, link: f.path };
  }).sort((a, b) => b.worlds.length - a.worlds.length);
  return sector;
}

export const sectorFromCSV = (text, name) => sectorFromRows(parseCSV(text), name);

/**
 * Check a sector read from JSON before anything renders it. Fields must name rows of the SWN tables (a bad key would
 * silently become the first row), and missing lanes are rebuilt. Throws one error listing the first few faults.
 */
export function normalizeSector(sec) {
  if (!sec || typeof sec !== 'object' || !Array.isArray(sec.systems)) throw new Error('not a sector file (no "systems" list)');
  const errs = [];
  sec.name = String(sec.name || 'Imported Sector');
  sec.seed = String(sec.seed ?? sec.name);
  sec.source = sec.source ?? 'file';
  sec.systems.forEach((s, si) => {
    if (!s || typeof s !== 'object') { errs.push(`system ${si + 1} is not an object`); return; }
    const hex = parseHex(s.hex ?? `${String(s.col).padStart(2, '0')}${String(s.row).padStart(2, '0')}`);
    if (!hex) { errs.push(`system ${si + 1} has no valid hex (expected four digits like 0304)`); return; }
    Object.assign(s, { id: hex, hex, col: hexCol(hex), row: hexRow(hex), name: String(s.name || `System ${hex}`), other: (s.other ?? []).map(String), worlds: s.worlds ?? [] });
    if (typeof s.star === 'string' || !s.star) s.star = starOf(STARS.find((x) => x.n === s.star) ?? STARS[2]);
    s.worlds.forEach((w, wi) => {
      const who = `${w?.name ?? `world ${wi + 1}`} (${hex})`;
      if (!w || typeof w !== 'object') { errs.push(`${who} is not an object`); return; }
      w.name = String(w.name || s.name);
      if (typeof w.tech === 'string') w.tech = parseTech(w.tech);
      for (const [f, table] of [['atmosphere', ATMOSPHERE], ['temperature', TEMPERATURE], ['biosphere', BIOSPHERE], ['population', POPULATION], ['tech', TECH]]) {
        if (!hasKey(table, w[f])) errs.push(`${who}: ${f} "${w[f]}" is not on the SWN table (expected ${table.map((r) => r.key).join(', ')})`);
      }
      w.tags = (w.tags ?? []).map(String);
      w.id = worldId(hex, w.name); w.systemId = hex;
      w.seed ??= hash32(w.name + hex).toString(36);
      w.star ??= { ...s.star };
    });
  });
  if (errs.length) throw new Error(errs.slice(0, 5).join('; ') + (errs.length > 5 ? `; and ${errs.length - 5} more` : ''));
  const have = new Set(sec.systems.map((s) => s.hex));
  sec.lanes = Array.isArray(sec.lanes)
    ? sec.lanes.map((l) => (Array.isArray(l) ? { a: sec.systems[l[0]]?.hex, b: sec.systems[l[1]]?.hex, hexes: +l[2] || 1, type: 'Spike' } : l)).filter((l) => have.has(l.a) && have.has(l.b) && l.a !== l.b)
    : buildLanes(sec.systems);
  sec.factions ??= []; sec.hooks ??= []; sec.hazards ??= [];
  return sec;
}

export const clampTech = (t) => clamp(t, 0, 5);
