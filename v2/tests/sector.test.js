import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateSector, buildLanes } from '../src/sector/generate.js';
import { hexDistance, hexId, parseHex, hexAt, hexCentre } from '../src/sector/hex.js';
import { parseFrontmatter, asList, sectorFromVault, cleanBody, baseBP } from '../src/sector/vault.js';
import { sectorFromCSV, parseCSV, normalizeSector, parseNumber } from '../src/sector/rows.js';
import { Rng } from '../src/kernel/rng.js';

const EXAMPLE = fileURLToPath(new URL('../examples/Sector Summary.csv', import.meta.url));

test('hex geometry: distances, parsing and picking', () => {
  assert.equal(hexDistance({ col: 0, row: 0 }, { col: 0, row: 3 }), 3);
  assert.equal(hexDistance({ col: 0, row: 0 }, { col: 1, row: 0 }), 1);
  assert.equal(parseHex('306'), '0306'); assert.equal(parseHex('abcd'), '');
  const c = hexCentre(3, 4, 40);
  assert.deepEqual(hexAt(c.x, c.y, 40), { col: 3, row: 4 });
});

test('a generated sector is 21–30 systems on distinct hexes, all joined by lanes', () => {
  const s = generateSector('unit');
  assert.ok(s.systems.length >= 21 && s.systems.length <= 30);
  assert.equal(new Set(s.systems.map((x) => x.hex)).size, s.systems.length);
  // lanes connect everything that is reachable at all
  const adj = new Map(s.systems.map((x) => [x.hex, []]));
  for (const l of s.lanes) { adj.get(l.a).push(l.b); adj.get(l.b).push(l.a); }
  const seen = new Set([s.systems[0].hex]), stack = [s.systems[0].hex];
  while (stack.length) for (const n of adj.get(stack.pop())) if (!seen.has(n)) { seen.add(n); stack.push(n); }
  const far = s.systems.filter((x) => !seen.has(x.hex) && s.systems.every((y) => seen.has(y.hex) ? hexDistance(x, y) > 6 : true));
  assert.equal(seen.size + far.length, s.systems.length, 'only systems more than six jumps from everything may be stranded');
  assert.deepEqual(generateSector('unit'), s, 'sector generation is deterministic');
  assert.ok(buildLanes(s.systems).length >= s.systems.length - 2);
  for (const sys of s.systems) for (const w of sys.worlds) assert.equal(w.tags.length, 2);
});

test('frontmatter: scalars, lists, flow maps and block lists', () => {
  const { fm, body } = parseFrontmatter(`---\nType: Planet\nworldSystem: "[[Aquila (S)]]"\nworldTags:\n  - Robots\n  - "Dying Race"\nroutes: [{to: "[[A]]", type: Trade}, "[[B]]"]\nsectorHex: "0407"\n---\nProse here.`);
  assert.equal(fm.Type, 'Planet'); assert.deepEqual(asList(fm.worldTags), ['Robots', 'Dying Race']);
  assert.equal(fm.routes[0].type, 'Trade'); assert.equal(fm.sectorHex, '0407'); assert.equal(body, 'Prose here.');
  assert.deepEqual(asList('a, b (c, d), e'), ['a', 'b (c, d)', 'e']);
});

test('note prose is cleaned of dataview machinery', () => {
  const t = cleanBody('# Title\n\n```dataview\nTABLE x\n```\nText with [[Link|label]] and [[Other]].\n\n## Empty\n');
  assert.ok(t.includes('Text with label and Other.') && !t.includes('dataview') && !t.includes('Empty'));
});

test('the Bases CSV example imports into a sector', () => {
  const csv = readFileSync(EXAMPLE, 'utf8');
  const rows = parseCSV(csv);
  assert.ok(rows.length > 5);
  const s = sectorFromCSV(csv, 'Example');
  assert.ok(s.systems.length > 5 && s.lanes.length > 5);
  const aquila = s.systems.flatMap((x) => x.worlds).find((w) => w.name === 'Aquila');
  assert.equal(aquila.record.pop, 280e6); assert.equal(aquila.tech, 4); assert.ok(aquila.tags.includes('Robots'));
  assert.equal(parseNumber('12.5M'), 12.5e6);
});

test('the vault builds a sector: systems by hex, planets as worlds, faction stats, routes and hooks', () => {
  const files = [
    { path: 'Systems/Aquila (S).md', text: '---\nType: System\nsectorHex: "0407"\nroutes:\n  - "[[Ara (S)]]"\n---\nA system.' },
    { path: 'Systems/Ara (S).md', text: '---\nType: System\nsectorHex: "0504"\n---\n' },
    { path: 'Systems/Aquila Planet.md', text: '---\nType: Planet\nworldSystem: "[[Aquila (S)]]"\nTL: TL4\nworldPop: 280000000\nworldAtmo: Breathable\nworldTags:\n  - Robots\n---\nPlanet text.' },
    { path: 'Systems/Ara Planet.md', text: '---\nType: Planet\nworldSystem: "[[Ara (S)]]"\nTL: TL3\nworldPop: 1000\n---\n' },
    { path: 'Systems/Void.md', text: '---\nType: Black Hole\nsectorHex: "0101"\n---\n' },
    { path: 'Systems/Bad.md', text: '---\nType: System\nsectorHex: "0407"\n---\n' },
    { path: 'Factions/Hegemons/The Compact.md', text: '---\nType: Faction\nfacForce: 5\nfacCunning: 3\nfacWealth: 4\nfacHome: "[[Aquila Planet]]"\n---\n' },
    { path: 'Campaign Starts/Start.md', text: '---\nType: Campaign Start\n---\nBegins on [[Aquila Planet]].' },
    { path: 'Megacorps/Group/Corp.md', text: '---\nType: Corporation\n---\n**HQ:** [[Aquila (S)]]' },
  ];
  const s = sectorFromVault({ name: "Project 'Test' Vault", stamp: 'x', files });
  assert.equal(s.name, 'Test Sector'); assert.equal(s.source, 'vault');
  assert.equal(s.systems.length, 2); assert.equal(s.hazards.length, 1);
  assert.equal(s.lanes.length, 1, 'the routes list replaces generated lanes');
  const w = s.systems.find((x) => x.hex === '0407').worlds[0];
  assert.equal(w.record.pop, 280e6); assert.equal(w.population, 'hundreds'); assert.deepEqual(w.tags, ['Robots']);
  assert.equal(s.factions[0].hp, 4 + 9 + 4 + 6); // SWN HP by rating: force 5 → 9, cunning 3 → 4, wealth 4 → 6
  assert.equal(s.hooks.length, 1);
  assert.ok(s.vault.issues.some((i) => /already used/.test(i)), 'a duplicate hex is reported');
  assert.equal(s.systems.find((x) => x.hex === '0407').corps.length, 1);
});

test('normalizeSector rejects fields that are not on the SWN tables', () => {
  const s = JSON.parse(JSON.stringify(generateSector('norm')));
  s.systems[0].worlds[0].atmosphere = 'nonsense';
  assert.throws(() => normalizeSector(s), /not on the SWN table/);
  assert.throws(() => normalizeSector({}), /not a sector file/);
});

test('the Bases base-point formula matches the vault table', () => {
  assert.equal(baseBP(50000, 'Good', 'TL4', ''), 0); assert.equal(baseBP(1e6, 'Good', 'TL4', ''), 50);
  assert.equal(baseBP(1e6, 'Common', 'TL4', 'Militaristic'), Math.ceil(50 * (50 / 90) * 2));
});

test('the rng: streams are independent and reproducible', () => {
  const a = new Rng('s'), b = new Rng('s');
  assert.equal(a.next(), b.next());
  assert.notEqual(new Rng('s').fork('x').next(), new Rng('s').fork('y').next());
  const dice = Array.from({ length: 500 }, () => a.d(2, 6));
  assert.ok(Math.min(...dice) >= 2 && Math.max(...dice) <= 12);
  assert.equal(hexId(3, 7), '0307');
});
