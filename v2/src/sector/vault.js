/**
 * The Obsidian vault as the sector's source of truth. Pure functions: they take the notes (as `{path, mtime, text}`) and
 * return a sector. Nothing here touches the network or the file system, and nothing is ever written back to the vault.
 *
 * Conventions (those of the vault's own map scripts):
 *  - `Type: System` notes carry a quoted four-digit `sectorHex`; `Type: Black Hole` (or the tag Black_Hole) marks a hazard;
 *    a `routes:` list replaces generated lanes (links, or {to, type} with Spike | Trade | Military | Smuggler).
 *  - `Type: Planet` notes link their system with `worldSystem` and hold the SWN fields; each becomes a world.
 *  - Faction notes (folder Factions/) hold SWN stats; notes in Megacorps/ are corporations with an `**HQ:** [[System]]` line;
 *    notes in Campaign Starts/ that link a planet become hooks. Wikilinks anywhere count as backlinks.
 */
import { clamp } from '../kernel/math.js';
import { genFaction, hpOfRating, STARS } from '../data/swn.js';
import { rng as makeRng } from '../kernel/rng.js';
import { parseHex, hexCol, hexRow, hexDistance } from './hex.js';
import { sectorFromRows, parseNumber, guessFactionTag } from './rows.js';
import { starOf, worldId } from './generate.js';

export const VAULT_DIRS = ['Systems', 'Factions', 'Campaign Starts', 'Megacorps', 'Timeline', 'NPCs', 'Settlements'];

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/[_\-\s]+/g, ' ');

/* ---------- frontmatter ---------- */

const unquote = (s) => {
  s = String(s).trim();
  if (s.length > 1 && ((s[0] === '"' && s.at(-1) === '"') || (s[0] === "'" && s.at(-1) === "'"))) return s.slice(1, -1).replace(/\\"/g, '"');
  return s;
};

function flowList(s) {
  const out = [];
  let cur = '', quote = '', depth = 0;
  s = s.trim().replace(/^\[|\]$/g, '');
  for (const ch of s) {
    if (quote) { cur += ch; if (ch === quote) quote = ''; }
    else if (ch === '"' || ch === "'") { quote = ch; cur += ch; }
    else if (ch === '[' || ch === '{') { depth++; cur += ch; }
    else if (ch === ']' || ch === '}') { depth--; cur += ch; }
    else if (ch === ',' && depth === 0) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => (x.trim()[0] === '{' ? flowMap(x) : unquote(x))).filter((x) => x !== '');
}

function flowMap(s) {
  const o = {}, re = /([A-Za-z_][\w-]*)\s*:\s*("[^"]*"|'[^']*'|[^,}]+)/g;
  let m;
  while ((m = re.exec(s))) o[m[1]] = unquote(m[2]);
  return o;
}

/** The YAML subset the vault uses: scalars, block and flow lists, flow maps and block scalars. Values stay strings. */
export function parseFrontmatter(text) {
  text = String(text ?? '').replace(/^﻿/, '');
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { fm: {}, body: text };
  const lines = m[1].split(/\r?\n/), fm = {};
  let i = 0;
  const item = (s) => (s.trim()[0] === '{' ? flowMap(s) : unquote(s));
  while (i < lines.length) {
    const km = /^([^\s#:][^:]*?):(?:\s+(.*))?$/.exec(lines[i]);
    if (!km) { i++; continue; }
    const key = unquote(km[1]);
    const val = (km[2] ?? '').trim();
    i++;
    if (val === '' || /^[|>]-?$/.test(val)) {
      const items = [], block = [], isBlock = val !== '';
      while (i < lines.length) {
        const ln = lines[i];
        if (!isBlock && /^\s*-(\s+|$)/.test(ln)) {
          items.push(item(ln.replace(/^\s*-\s*/, ''))); i++;
          while (i < lines.length && /^\s{3,}\S/.test(lines[i]) && !/^\s*-\s/.test(lines[i])) i++; // nested detail is skipped
        } else if (isBlock && (/^\s+\S/.test(ln) || ln.trim() === '')) { block.push(ln.trim()); i++; }
        else break;
      }
      fm[key] = isBlock ? block.join(' ').trim() : items.length ? items : '';
    } else if (val[0] === '[') fm[key] = flowList(val);
    else if (val[0] === '{') fm[key] = flowMap(val);
    else fm[key] = unquote(val.replace(/\s+#.*$/, ''));
  }
  return { fm, body: text.slice(m[0].length) };
}

/** A property as a list: "a, b" splits, a real YAML list keeps its items (commas and all), brackets never split. */
export function asList(v) {
  if (v === undefined || v === null || v === '') return [];
  const arr = Array.isArray(v) ? v : [v], out = [];
  const split = (x) => {
    const parts = []; let depth = 0, cur = '';
    for (const ch of x) {
      if (ch === '(' || ch === '[') depth++;
      else if ((ch === ')' || ch === ']') && depth > 0) depth--;
      if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
    }
    parts.push(cur);
    return parts;
  };
  for (const x of arr) {
    if (typeof x === 'string') {
      if (/^\[\[/.test(x.trim()) || Array.isArray(v)) { if (x.trim()) out.push(x.trim()); }
      else split(x).forEach((p) => p.trim() && out.push(p.trim()));
    } else if (x !== null && x !== undefined) out.push(x);
  }
  return out;
}

export const baseOf = (target) => String(target ?? '').replace(/^\[\[|\]\]$/g, '').split('|')[0].split('#')[0].replace(/\.md$/i, '').trim().split('/').pop().toLowerCase();
export function linksIn(text) {
  const out = [], re = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
  let m;
  while ((m = re.exec(text ?? ''))) out.push(baseOf(m[1]));
  return out;
}

export function parseNote(f) {
  const p = parseFrontmatter(f.text);
  return { path: f.path, name: f.path.split('/').pop().replace(/\.md$/i, ''), folder: f.path.split('/').slice(0, -1).join('/'), fm: p.fm, body: p.body, links: linksIn(f.text), mtime: f.mtime ?? 0 };
}

const typeIs = (n, ...want) => {
  const w = want.map(norm);
  return [...asList(n.fm.Type), ...asList(n.fm.type)].some((v) => w.includes(norm(v)));
};
const tagIs = (n, ...want) => {
  const w = want.map(norm);
  return asList(n.fm.tags).some((v) => w.includes(norm(String(v).replace(/^#/, ''))));
};
const hasKind = (n, kind) => typeIs(n, kind) || (!asList(n.fm.Type).length && tagIs(n, kind));

/** A note's prose without the machinery: dataview/mermaid blocks, callout infoboxes, inline queries, embeds and empty headings. */
export function cleanBody(body, max = 4000) {
  let t = String(body ?? '').replace(/\r/g, '')
    .replace(/```[ \t]*(?:dataviewjs|dataview|mermaid|js|base)[\s\S]*?```/gi, '')
    .replace(/^> ?\[![^\n]*(?:\n>[^\n]*)*/gm, '')
    .split('\n').filter((ln) => !ln.includes('`=') && !ln.includes('`$=') && !/^\s*-{3,}\s*$/.test(ln)).join('\n')
    .replace(/!\[\[[^\]]*\]\]/g, '').replace(/<[^>]+>/g, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, (_, a) => a.split('#')[0].split('/').pop().replace(/\.md$/i, ''));
  const lines = t.split('\n'), out = [];
  lines.forEach((ln, i) => {
    if (/^#{1,6}\s/.test(ln)) {
      let k = i + 1;
      while (k < lines.length && lines[k].trim() === '') k++;
      if (k >= lines.length || /^#{1,6}\s/.test(lines[k])) return;
    }
    out.push(ln);
  });
  t = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return t.length > max ? `${t.slice(0, max).replace(/\s+\S*$/, '')} …` : t;
}

/* ---------- the Bases formulas, reproduced so figures match the vault's own tables ---------- */

const delim = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const popLabel = (n) => (n >= 1e9 ? `${Math.round(n / 1e7) / 100}B` : n >= 1e6 ? `${Math.round(n / 1e4) / 100}M` : delim(n));
const maxCargo = (pop, fric) => (pop ? delim(Math.round(((pop / 5000) * 3) / (fric || 1))) : '0');

/** Base points of influence from population, living standard, tech level and posture (the vault's BP formula). */
export function baseBP(pop, living, tl, posture) {
  if (!(pop >= 1e5)) return 0;
  let b = pop < 1e6 ? 10 + ((pop - 1e5) / 9e5) * 40 : pop < 1e7 ? 50 + ((pop - 1e6) / 9e6) * 50 : pop < 1e8 ? 100 + ((pop - 1e7) / 9e7) * 100 : pop < 1e9 ? 200 + ((pop - 1e8) / 9e8) * 100 : 300;
  b *= { Good: 1, Common: 50 / 90, Poor: 30 / 90, Slum: 10 / 90 }[living] ?? 0;
  b *= /TL[01]\b/.test(tl) ? 0 : /TL2/.test(tl) ? 0.125 : /TL3/.test(tl) ? 0.25 : 1;
  b *= /^(Militaristic|Dangerous)$/.test(posture) ? 2 : /^(Disorgani[sz]ed|Pacifistic|No Threats)$/.test(posture) ? 0.5 : 1;
  return Math.ceil(b);
}

export function sectorNameFromVault(vaultName) {
  const m = /'([^']+)'/.exec(vaultName ?? '');
  return `${m ? m[1] : String(vaultName ?? 'Vault').replace(/\bvault\b/i, '').trim() || 'Vault'} Sector`;
}

/** Turn a Planet note into a Bases-style row. */
function planetRow(p, sn, systemHex, backlinks) {
  const f = p.fm, j = (v) => asList(v).map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ');
  const pop = parseFloat(String(f.worldPop ?? '').replace(/,/g, '')), tl = j(f.TL), has = Number.isFinite(pop);
  return {
    'file name': p.name,
    worldSystem: sn ? `[[${sn.name}]]` : j(f.worldSystem) || `[[${p.name.replace(/\s+Planet$/i, '')} (S)]]`,
    sectorHex: systemHex, 'worldPop(D)': has ? popLabel(pop) : '', 'maxCargo/m': maxCargo(has ? pop : 0, parseFloat(f.worldTradeFric)),
    subSector: j(f.subSector) || (sn ? j(sn.fm.subSector) : ''), TL: tl, tradeClass: j(f.tradeClass), tradeTags: j(f.tradeTags),
    worldLivingStandards: j(f.worldLivingStandards), worldResources: j(f.worldResources), worldTradeFric: j(f.worldTradeFric),
    worldTags: j(f.worldTags), sociPolSystem: j(f.sociPolSystem), worldMoonCount: j(f.moonCount ?? f.worldMoonCount), isMoon: j(f.isMoon),
    worldAvgRegionPop: has && +f.worldRegionCount > 0 ? popLabel(pop / +f.worldRegionCount) : '',
    worldBP: String(baseBP(pop, j(f.worldLivingStandards), tl, j(f.worldPosture))),
    'worldWater%': j(f['worldWater%']), worldWater: j(f.worldWater), worldType: j(f.worldType), worldClimate: j(f.worldTemp ?? f.worldClimate),
    worldSize: j(f.worldSize), worldDiameter: j(f.worldDiameter), worldRegionCount: j(f.worldRegionCount), worldPosture: j(f.worldPosture),
    worldPop: j(f.worldPop), worldPlanetfall: j(f.worldPlanetfall ?? f.worldColonised ?? f.worldColonized), worldGravity: j(f.worldGravity),
    worldBio: j(f.worldBio), worldAtmoToxic: j(f.WorldAtmoToxic ?? f.worldAtmoToxic), worldAtmoInvasive: j(f.worldAtmoInvasive),
    worldAtmoCorrosive: j(f.WorldAtmoCorrosive ?? f.worldAtmoCorrosive), worldAtmo: j(f.worldAtmo), worldAtmoDens: j(f.worldAtmoDens), worldAtmoComp: j(f.worldAtmoComp),
    _backlinks: backlinks,
  };
}

/**
 * Build the sector from vault notes.
 * @param {{name: string, stamp?: string, files: {path:string, mtime?:number, text:string}[]}} data
 */
export function sectorFromVault(data) {
  const issues = [];
  const notes = data.files.map(parseNote);
  const j = (v) => asList(v).map(String).join(', ');
  const linkPath = (l) => String(l).replace(/^\[\[|\]\]$/g, '').split('|')[0].replace(/\.md$/i, '').toLowerCase();

  // systems and black holes by hex
  const sysNotes = [], holes = [], sysByKey = new Map(), usedHex = new Map();
  for (const n of notes) {
    const isHole = hasKind(n, 'Black Hole'), isSys = typeIs(n, 'System');
    if (!isHole && !isSys) continue;
    const hex = parseHex(n.fm.sectorHex);
    if (!hex) { issues.push(`${n.name}: missing or invalid sectorHex`); continue; }
    if (usedHex.has(hex)) { issues.push(`${n.name}: hex ${hex} is already used by ${usedHex.get(hex)}`); continue; }
    usedHex.set(hex, n.name); n.hex = hex;
    if (isHole) { holes.push(n); continue; }
    sysNotes.push(n); sysByKey.set(n.name.toLowerCase(), n); sysByKey.set(n.path.replace(/\.md$/i, '').toLowerCase(), n);
  }

  // planets become rows; non-planet notes that link a planet are its backlinks
  const planets = notes.filter((n) => typeIs(n, 'Planet'));
  const planetBase = new Map(planets.map((p) => [p.name.toLowerCase(), p]));
  const backlinks = new Map();
  for (const n of notes) {
    if (typeIs(n, 'Planet') || typeIs(n, 'System')) continue;
    for (const b of new Set(n.links)) if (planetBase.has(b)) (backlinks.get(b) ?? backlinks.set(b, []).get(b)).push({ path: n.path, name: n.name });
  }
  const rows = [], rowNote = new Map();
  for (const p of planets) {
    const sn = sysByKey.get(baseOf(j(p.fm.worldSystem).split(',')[0])) ?? sysByKey.get(linkPath(j(p.fm.worldSystem)));
    const hex = sn ? sn.hex : parseHex(p.fm.sectorHex);
    if (!hex) { issues.push(`${p.name}: worldSystem "${j(p.fm.worldSystem)}" does not match a System note with a valid hex`); continue; }
    rows.push(planetRow(p, sn, hex, backlinks.get(p.name.toLowerCase()) ?? []));
    rowNote.set(p.name, p);
  }
  if (!rows.length) throw new Error(`the vault has no Planet notes with a valid System (${issues.slice(0, 3).join('; ')})`);

  const name = sectorNameFromVault(data.name);
  const sector = sectorFromRows(rows, name);
  sector.source = 'vault'; sector.seed = name;

  for (const s of sector.systems) {
    const sn = sysNotes.find((n) => n.hex === s.hex);
    if (sn) {
      s.vaultPath = sn.path; s.notes = cleanBody(sn.body, 2500); s.corps = [];
      const st = asList(sn.fm.star ?? sn.fm.starType ?? sn.fm.worldStar)[0];
      if (st) {
        const q = String(st).toLowerCase();
        const star = STARS.find((x) => x.n.toLowerCase().includes(q) || q.includes(x.n.split(' ')[0].toLowerCase()));
        if (star) { s.star = starOf(star); for (const w of s.worlds) w.star = { ...s.star }; }
      }
    }
    for (const w of s.worlds) {
      const pn = rowNote.get(w.record.file);
      if (pn) { w.record.vaultPath = pn.path; w.record.notes = cleanBody(pn.body, 3000); }
    }
  }

  sector.hazards = holes.map((h) => ({ hex: h.hex, col: hexCol(h.hex), row: hexRow(h.hex), name: h.name, kind: 'Black hole', path: h.path }));

  // routes in System notes replace generated lanes
  const byHex = new Map(sector.systems.map((s) => [s.hex, s]));
  const edges = new Map();
  for (const sn of sysNotes) {
    for (const r of asList(sn.fm.routes)) {
      const isObj = r && typeof r === 'object', to = isObj ? r.to : r;
      const tgt = sysByKey.get(baseOf(to)) ?? sysByKey.get(linkPath(to));
      if (!tgt) { issues.push(`${sn.name}: route target "${to}" not found`); continue; }
      const a = byHex.get(sn.hex), b = byHex.get(tgt.hex);
      if (tgt === sn || !a || !b) continue;
      const [lo, hi] = a.hex < b.hex ? [a, b] : [b, a], key = `${lo.hex}-${hi.hex}`;
      if (!edges.has(key)) edges.set(key, { a: lo.hex, b: hi.hex, hexes: Math.max(1, hexDistance(lo, hi)), type: isObj ? String(r.type || 'Spike') : 'Spike' });
    }
  }
  if (edges.size) sector.lanes = [...edges.values()];

  // faction notes: their own stats, homeworld and bases of influence
  const worldNames = new Map();
  for (const s of sector.systems) for (const w of s.worlds) worldNames.set(w.record.file.toLowerCase(), w.name);
  const nameOf = (l) => worldNames.get(baseOf(l)) ?? String(l).replace(/^\[\[|\]\]$/g, '').split('|').pop().split('/').pop().replace(/\.md$/i, '').replace(/\s+Planet$/i, '');
  const facs = [];
  for (const n of notes) {
    if (!n.path.startsWith('Factions/') || !hasKind(n, 'Faction')) continue;
    const f = n.fm, num = (k) => { const x = parseFloat(f[k]); return Number.isFinite(x) ? x : NaN; };
    const group = n.path.split('/')[1] ?? '', home = asList(f.facHome).map(nameOf), boi = asList(f.facBoI).map(nameOf);
    const hegemon = /Hegemon/i.test(group);
    const F = { name: n.name, size: f.facSize || (hegemon ? 'Regional Hegemon' : 'faction'), fromVault: true, group, link: n.path, homeworld: home[0] ?? '' };
    const [fo, cu, we] = [num('facForce'), num('facCunning'), num('facWealth')];
    if ([fo, cu, we].some(Number.isNaN)) {
      const G = genFaction(makeRng(`faction:${n.name}`), n.name, { size: hegemon ? 'major' : 'minor', tag: guessFactionTag(group, n.name), homeworld: home[0] });
      Object.assign(F, { force: Number.isNaN(fo) ? G.force : fo, cunning: Number.isNaN(cu) ? G.cunning : cu, wealth: Number.isNaN(we) ? G.wealth : we, generatedStats: true });
    } else Object.assign(F, { force: fo, cunning: cu, wealth: we });
    F.hp = Number.isNaN(num('facHP')) ? 4 + hpOfRating(F.force) + hpOfRating(F.cunning) + hpOfRating(F.wealth) : num('facHP');
    F.tag = asList(f.facTags)[0] ?? guessFactionTag(group, n.name);
    F.goal = asList(f.facGoal)[0] ?? 'None set';
    F.assets = [...asList(f.facForceAssets).map((a) => `F: ${a}`), ...asList(f.facCunningAssets).map((a) => `C: ${a}`), ...asList(f.facWealthAssets).map((a) => `W: ${a}`)];
    if (!F.assets.length) F.assets = ['none recorded'];
    F.creds = Number.isNaN(num('facCreds')) ? undefined : num('facCreds');
    F.boi = boi;
    F.worlds = [...home, ...boi.filter((b) => !home.includes(b))];
    facs.push(F);
  }
  if (facs.length) sector.factions = facs.sort((a, b) => b.hp - a.hp || b.worlds.length - a.worlds.length);

  // corporations in Megacorps/ with an HQ line
  const corps = [];
  for (const n of notes) {
    if (!hasKind(n, 'Corporation') && !/^Megacorps\//.test(n.path)) continue;
    if (/Overview|Canvas/i.test(n.name) || n.path.includes('.canvas')) continue;
    const hq = /HQ:\*\*\s*\[\[([^\]|]+)/.exec(n.body), grp = (n.path.split('/')[1] ?? '').replace(/\.md$/i, '');
    const C = { name: n.name, group: grp === n.name ? '' : grp, path: n.path, hq: hq ? hq[1].trim() : '', notes: cleanBody(n.body, 1500) };
    corps.push(C);
    if (C.hq) sector.systems.find((s) => s.vaultPath && baseOf(s.vaultPath) === baseOf(C.hq))?.corps?.push(C);
  }

  // campaign starts that link a planet are hooks on its world
  sector.hooks = [];
  for (const n of notes) {
    if (!n.path.startsWith('Campaign Starts/')) continue;
    for (const b of new Set(n.links)) if (planetBase.has(b)) sector.hooks.push({ name: n.name, world: worldNames.get(b) ?? planetBase.get(b).name, path: n.path });
  }

  sector.settlementNotes = notes.filter((n) => typeIs(n, 'Settlement')).map((n) => ({ path: n.path, name: n.name, fm: n.fm, body: n.body }));

  const group = (title, re) => ({
    title,
    items: notes.filter((n) => re.test(n.path)).map((n) => ({ title: n.name, path: n.path, text: cleanBody(n.body, 6000) })).filter((x) => x.text),
  });
  sector.vault = {
    name: data.name, stamp: data.stamp, loadedAt: Date.now(), issues, corps,
    counts: {
      systems: sector.systems.length, worlds: sector.systems.reduce((a, s) => a + s.worlds.length, 0), blackHoles: holes.length,
      factions: facs.length, corps: corps.length, hooks: sector.hooks.length, settlements: sector.settlementNotes.length, routes: edges.size, notes: notes.length,
    },
    groups: [group('Timeline', /^Timeline\//), group('Campaign starts', /^Campaign Starts\//), group('NPCs', /^NPCs\//)].filter((g) => g.items.length),
  };
  return sector;
}

export { clamp, parseNumber, worldId };
