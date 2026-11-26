/* Settlement generator checks (brief section 28): runs the generator headless over deliberately different cases and
   verifies seeded stability, lock and precedence behaviour, profile separation, map connectivity and that warnings fire.
   Each test world is simulated first (a draft resolution, a couple of seconds each): a settlement on the land stands on
   its planet's surface and is built on it, as in the app.

     node tests/settlement.js           run every case (exit 1 on a failure)
     node tests/settlement.js --show    also print each settlement's summary and YAML */
'use strict';
const { loadSim } = require('./harness');
const WM = loadSim(), ST = WM.Settlement, show = process.argv.includes('--show');
let fails = 0, passes = 0;
const ok = (cond, msg) => { if (cond) passes++; else { fails++; console.log('  FAIL ' + msg); } };

// a small sector with worlds of very different kinds
function world(name, o) {
  return Object.assign({ name, seed: name, atmosphere: 'breathable', temperature: 'temperate', biosphere: 'miscible', population: 'millions', tech: 4, tags: [], ext: undefined }, o);
}
const worlds = {
  mining: world('Rockhold', { atmosphere: 'thin', biosphere: 'none', population: 'outpost', tech: 4, tags: ['Heavy Mining', 'Hostile Space'] }),
  farm: world('Greenvale', { tech: 1, population: 'millions', tags: ['Pilgrimage Site', 'Feral World'] }),
  city: world('Corvane', { tech: 4, population: 'billions', tags: ['Megacorps', 'Urbanized Surface'] }),
  ocean: world('Thalass', { tech: 4, population: 'small', tags: ['Oceanic World', 'Trade Hub'] }),
  alien: world('Ixil', { tech: 4, population: 'alien', tags: ['Primitive Aliens', 'Colonized Population'] }),
  failed: world('Ashfall', { atmosphere: 'corrosive', population: 'failed', tech: 0, tags: ['Tomb World', 'Abandoned Colony'] })
};
const sys = Object.keys(worlds).map((k, i) => ({ name: worlds[k].name + ' System', hex: '0' + i + '0' + (i + 1), col: i, row: i + 1, worlds: [worlds[k]], corps: [] }));
const sector = { name: 'Test Sector', systems: sys, lanes: [[0, 1, 1], [2, 3, 1]], factions: [{ name: 'Iron Combine', worlds: ['Rockhold'], homeworld: 'Rockhold', fromVault: true, tag: 'Mercenary Group', goal: 'Commercial Expansion', force: 3, cunning: 2, wealth: 4 }], hooks: [] };
const planets = {}; // the simulated surfaces of the test worlds
const ctxOf = k => { const s = sys.find(x => x.worlds[0] === worlds[k]), C = ST.context(sector, s, worlds[k]), W = planets[k]; if (W) { C.planet = W; C.planetYear = W.params.year; } return C; };
const note = (name, fm) => ({ name, path: 'Settlements/' + name + '.md', fm: Object.assign({ Type: 'Settlement' }, fm), body: '', links: [] });
const run = (k, opts) => { const M = ST.create(opts || {}); ST.generate(M, ctxOf(k), { throws: true }); return M; };

(async () => {
for (const k of Object.keys(worlds)) { const P = WM.Planet.paramsFromWorld(worlds[k]); P.res = 192; planets[k] = await WM.Planet.generate(P); }

// the map must make physical sense whatever the settlement
const LIMIT = [10, 45, 150, 600, 2500, 5000];
function mapChecks(M, label) {
  const map = M.ent.map, W = map.W, H = map.H, N = W * H, tl = Math.max(0, Math.min(5, Math.floor(ST.get(M, 'effectiveTL') || 0)));
  if (map.form === 'terrain') {
    // every water cell a road uses belongs to one of its bridges, and no bridge is longer than the technology allows
    ok(map.roads.every(r => !r.cells || r.cells.every(c => !map.water[c] || r.bridges.some(b => b.cells.indexOf(c) >= 0))), label + ': roads touch water only on bridges');
    ok(map.roads.every(r => (r.bridges || []).every(b => b.lenM <= LIMIT[tl] || b.kind === 'Causeway' || map.sealed)), label + ': bridges within TL' + tl + ' limits (causeways over marsh pools are embankments)');
    ok(map.roads.filter(r => r.cls === 'grid').every(r => r.pts.every(p => !map.water[Math.floor(p[1]) * W + Math.floor(p[0])])), label + ': grid streets stay on land');
    // rivers run downhill
    ok(map.rivers.every(rv => { let last = Infinity; return rv.pts.every(p => { const c = Math.floor(p[1]) * W + Math.floor(p[0]); if (map.water[c] !== 2) return true; const ok2 = map.elev[c] <= last + 0.05; last = Math.min(last, map.elev[c]); return ok2; }); }), label + ': rivers run downhill');
    ok(!M.validation.some(v => /no road link/.test(v.text)), label + ': every district is reached by road');
    ok((M.ent.facilities || []).every(f => f.cell === undefined || !map.water[f.cell]), label + ': no facility on open water');
    ok(!M.validation.some(v => /intake is downstream/.test(v.text)), label + ': water intake is not downstream of the sewage');
  }
  // each district is one connected piece (water crossed by a road counts as joined)
  ok((M.ent.districts || []).every((d, k) => {
    const cells = []; for (let i = 0; i < N; i++) if (map.foot[i] === k) cells.push(i);
    if (!cells.length) return true; if (map.form !== 'terrain' || map.sealed) return true;
    const seen = new Set([cells[0]]), q = [cells[0]];
    while (q.length) { const c = q.pop(), x = c % W, y = (c / W) | 0; [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => { const nx = x + dx, ny = y + dy, j = ny * W + nx; if (nx < 0 || ny < 0 || nx >= W || ny >= H || seen.has(j)) return; if (map.foot[j] === k || (map.water[j] && map.road[j])) { seen.add(j); q.push(j); } }); }
    return cells.every(c => seen.has(c));
  }), label + ': districts are contiguous');
  const f0 = ST.get(M, 'founded'), cy = ST.get(M, 'currentYear');
  ok(Array.prototype.every.call(map.built, (y, i) => map.foot[i] < 0 || (y >= f0 && y <= cy)), label + ': blocks are dated between the founding and today');
  ok(map.footN > 0 && (M.ent.districts || []).every(d => d.cell !== undefined && map.foot[d.cell] >= 0), label + ': every district sits on the built area');
}

const CASES = [
  ['1 tiny remote mining outpost', 'mining', { user: { profile: 'Distant Lights', class: 'Remote outpost', foundingReason: 'Resource extraction' } }],
  ['2 low-tech agricultural village', 'farm', { user: { profile: 'WWN', class: 'Village', foundingReason: 'Agriculture or food production' } }],
  ['3 market town on a river crossing', 'farm', { user: { profile: 'WWN', class: 'Market town', siteType: 'River', foundingReason: 'Trade crossroads' } }],
  ['4 fortified settlement in difficult terrain', 'farm', { user: { profile: 'WWN', class: 'Small town', siteType: 'Mountain', foundingReason: 'Military or defensive position' } }],
  ['5 high-tech industrial city with a port', 'city', { user: { profile: 'SWN', class: 'City', foundingReason: 'Port or transport hub' } }],
  ['6 corporate CWN metropolis', 'city', { user: { profile: 'CWN', class: 'Metropolis' } }],
  ['7 indigenous inhabitants and a colonial sponsor', 'alien', { user: { profile: 'SWN', originType: 'Colonial' } }],
  ['8 sealed habitat with life-support limits', 'mining', { user: { profile: 'SWN', class: 'Megastructure or enclosed habitat' } }],
  ['9 abandoned settlement', 'failed', { user: { status: 'Abandoned' } }],
  ['10 contradictory or incomplete frontmatter', 'farm', { note: note('Broken Town', { settlementPopulation: 'lots', settlementFounded: 3000, settlementAge: 50, settlementCurrentYear: 3200, settlementProfile: 'Space Opera', settlementWidgets: 'x', settlementLockedProperties: ['settlementNope'] }) }],
  ['11 missing planet and faction notes', null, { note: note('Lost Camp', { settlementPlanet: '[[Nowhere]]', settlementFactions: ['[[Ghost Guild]]'] }) }],
  ['12 deliberate violation of assumptions', 'mining', { user: { profile: 'Distant Lights', class: 'Remote outpost', population: 250000 } }]
];

for (const [label, k, opts] of CASES) {
  console.log(label);
  const C = k ? ctxOf(k) : ST.context(sector, null, null), M = ST.create(Object.assign({ seed: 'case-' + label }, opts));
  ST.generate(M, C, { throws: true });
  const g = key => ST.get(M, key), V = M.validation;
  ok(g('name') && g('class') && g('population') >= 0 && g('purpose'), label + ': core identity present');
  ok((M.ent.problems || []).length >= 1, label + ': at least one pressing problem');
  ok((M.ent.npcs || []).length >= 3, label + ': significant NPCs');
  // without a simulated planet a settlement on the land has no ground to stand on: its map waits for the planet
  if (!k) ok(!M.ent.map && /not been simulated/.test(M.ent.mapPending || ''), label + ': with no planet, the map waits for one');
  else ok(M.ent.map && M.ent.map.foot.some(v => v >= 0), label + ': a map footprint exists');
  // campaign content links to real entities
  const ids = new Set([].concat(M.ent.npcs, M.ent.factions, M.ent.facilities, M.ent.districts).map(x => x.id));
  const links = [].concat(...Object.values(M.ent.adv || {}).filter(Array.isArray).map(a => [].concat(...a.map(x => x.links || []))), ...(M.ent.problems || []).map(p => p.links));
  ok(links.every(l => ids.has(l.id)), label + ': every campaign link resolves');
  ok(links.length > 0, label + ': campaign material is linked to entities');
  if (M.ent.map) mapChecks(M, label);
  // seeded stability
  const M2 = ST.create(Object.assign({ seed: 'case-' + label }, opts)); ST.generate(M2, k ? ctxOf(k) : ST.context(sector, null, null), { throws: true });
  ok(ST.toYAML(M) === ST.toYAML(M2), label + ': same seed gives the same result');
  ok(!V.some(v => v.level === 'error' && /stage failed/.test(v.text)), label + ': no stage failed');
  if (show) { console.log(ST.toMarkdown(M).split('\n').slice(0, 14).join('\n')); console.log(V.filter(v => v.level !== 'info').map(v => '  [' + v.level + '] ' + v.text).join('\n')); }
}

// profile separation: WWN gets no corporate layer, Distant Lights gets logistics, CWN gets urban tags
{
  const W = run('farm', { seed: 'p1', user: { profile: 'WWN' } }), Dl = run('mining', { seed: 'p2', user: { profile: 'Distant Lights' } }), Cw = run('city', { seed: 'p3', user: { profile: 'CWN', class: 'Metropolis' } });
  ok(!W.ent.logistics && (ST.get(W, 'courtTags') || []).length > 0, 'WWN has court tags and no outpost logistics');
  ok(Dl.ent.logistics && Dl.ent.logistics.stocks.length > 5, 'Distant Lights tracks supplies');
  ok(!(ST.get(W, 'communityTags') || []).some(t => ST.D.URBAN_TAGS.some(u => u.n === t)), 'WWN gets no CWN urban tags');
  ok((ST.get(Cw, 'factions') || []).length > 0 && Cw.ent.districts.length >= 7, 'CWN metropolis has factions and many districts');
  const S = run('city', { seed: 'p4', user: { profile: 'SWN', class: 'City' } });
  ok(!(ST.get(S, 'communityTags') || []).some(t => ST.D.FANTASY_RX.test(t)), 'SWN leaves out fantasy-only community tags');
}
// precedence and locks: a note value is never overwritten; a locked value survives regeneration; scoped regeneration
{
  const n = note('Fixed Town', { settlementPopulation: 18400, settlementGovernment: 'Merchant council', settlementLockedProperties: ['settlementMood'] });
  const M = ST.create({ note: n, seed: 'lock' }), C = ctxOf('city'); ST.generate(M, C, { throws: true });
  const mood = ST.get(M, 'mood'), reason = ST.get(M, 'foundingReason'), name0 = (M.ent.npcs || []).map(x => x.name).join();
  ok(ST.get(M, 'population') === 18400 && ST.source(M, 'population') === 'vault', 'note population is kept as vault data');
  ok(ST.get(M, 'government') === 'Merchant council', 'note government is kept');
  for (let i = 0; i < 4; i++) ST.regenerate(M, C, 'identity');
  ok(ST.get(M, 'mood') === mood, 'locked mood survives regeneration');
  ok(ST.get(M, 'population') === 18400, 'note population survives regeneration');
  const before = ST.get(M, 'foundingReason'); ST.regenerate(M, C, 'physical');
  ok(ST.get(M, 'foundingReason') === before, 'regenerating districts leaves the founding reason alone');
  M.user.population = 999; ST.generate(M, C);
  ok(ST.get(M, 'population') === 999 && ST.source(M, 'population') === 'user', 'a session override wins over the note');
  ok(n.fm.settlementPopulation === 18400, 'the note object is untouched');
  ok(/settlementPopulation: 999/.test(ST.toYAML(M)) && !/settlementWorldTags/.test(ST.toYAML(M)), 'YAML carries overrides and does not duplicate inherited world tags');
  void reason; void name0;
}
// warnings fire for the brief's contradictions
{
  const M = run('mining', { seed: 'v', user: { profile: 'Distant Lights', class: 'Remote outpost', population: 250000 } });
  ok(M.validation.some(v => v.level === 'warning' && /exceeds its world|far outside/.test(v.text)), 'population beyond world or class is a warning');
  const B = ST.create({ note: note('Broken', { settlementPopulation: 'lots', settlementFounded: 3000, settlementAge: 50, settlementCurrentYear: 3200 }) }); ST.generate(B, ctxOf('farm'));
  ok(B.validation.some(v => v.level === 'error' && /not a number/.test(v.text)), 'malformed number is reported');
  ok(B.validation.some(v => v.level === 'conflict' && /disagree/.test(v.text)), 'founded/age conflict is reported');
  const L = ST.create({ note: note('Lost', { settlementPlanet: '[[Nowhere]]' }) }); ST.generate(L, ST.context(sector, null, null));
  ok(L.validation.some(v => /does not match a Planet note/.test(v.text)), 'a missing planet note is reported, not fatal');
  const H = run('farm', { seed: 'h', user: { profile: 'WWN', class: 'City', simulationInterval: 'Annual' } });
  ok(H.ent.popHistory.length > 30 && H.ent.popHistory[H.ent.popHistory.length - 1].pop === ST.get(H, 'population'), 'annual history ends at the present population');
  ok(H.ent.events.every(e => e.year >= ST.get(H, 'founded')), 'no event before the founding');
}
// a map the note defines is honoured: its features, its district positions and its landmarks
{
  const n = note('River Town', { settlementPopulation: 6000, settlementClass: 'Town', settlementMapFeatures: ['River from north to south', 'Coast east', 'Hills west', 'Wind from west'], settlementDistricts: ['Old Quay (Historic core)', 'Millside (Industrial)', 'Hearth (Residential)'], settlementMapDistricts: ['Old Quay @ 45% 50%', 'Millside @ south'], settlementMapLandmarks: ['Drowned Bell @ 40% 40%'] });
  const M = ST.create({ note: n, seed: 'def' }), C = ctxOf('farm'); ST.generate(M, C, { throws: true });
  const map = M.ent.map, W = map.W;
  // on a simulated planet the ground is the planet's: the note's features choose where the town stands
  const af = (map.anchor && map.anchor.feats) || [];
  ok(af.some(f => /^(River|Stream)/.test(f)) && af.some(f => /Coast/.test(f)), 'note-defined features choose a site by a river on the coast (' + af.join('; ') + ')');
  let sea = 0, riv = 0; for (let i = 0; i < map.W * map.H; i++) { if (map.water[i] === 1) sea++; if (map.water[i] === 2) riv++; }
  // (a river is sought first, and its mouth if one meets the sea within reach)
  ok(riv > 0 || map.rivers.length > 0, 'the town stands on a river (' + sea + ' sea, ' + riv + ' river squares)');
  const oq = M.ent.districts.find(d => d.name === 'Old Quay');
  ok(oq && Math.abs(oq.x - 0.45 * W) < 8 && Math.abs(oq.y - 50) < 8, 'note-defined core district is where the note puts it');
  const ms = M.ent.districts.find(d => d.name === 'Millside');
  ok(ms && ms.y > oq.y, 'a district placed "south" lies south of the core');
  ok(M.ent.facilities.some(f => f.name === 'Drowned Bell' && f.landmark && Math.abs(f.x - 0.4 * W) < 6), 'note landmark is on the map');
  ok(ST.source(M, 'mapFeatures') === 'vault' && n.fm.settlementMapFeatures.length === 4, 'map features stay note data; the note is untouched');
  // a generated map, copied out as YAML and read back as a note, rebuilds the same land, districts and roads
  const G = ST.create({ seed: 'roundtrip', user: { profile: 'WWN', class: 'Market town' } }); ST.generate(G, C, { throws: true });
  const fm = WM.Vault.parseFrontmatter(ST.toYAML(G)).fm, R2 = ST.create({ note: { name: 'Copied', path: 'Settlements/Copied.md', fm, body: '', links: [] } }); ST.generate(R2, C, { throws: true });
  const a = G.ent.map, b = R2.ent.map, same = (x, y) => x.length === y.length && Array.prototype.every.call(x, (v, i) => v === y[i]);
  ok(same(a.elev, b.elev) && same(a.water, b.water), 'round trip: the same terrain');
  ok(same(a.foot, b.foot), 'round trip: the same districts');
  ok(JSON.stringify(a.roads.filter(r => r.cls === 'main').map(r => r.cells)) === JSON.stringify(b.roads.filter(r => r.cls === 'main').map(r => r.cells)), 'round trip: the same main roads');
  // undo snapshots leave the grids out and rebuild them identically
  const snap = ST.snapshot(G); ok(snap.length < 400000, 'snapshot leaves the map grids out (' + Math.round(snap.length / 1024) + ' KB)');
  const before = Array.from(G.ent.map.foot); ST.restore(G, snap, C); ok(same(before, G.ent.map.foot), 'restoring a snapshot rebuilds the same map');
  // session edit: moving a district is an override of settlementMapDistricts and survives regeneration of later sections
  const k = G.ent.districts.length - 1, gm = G.ent.map, d0 = G.ent.districts[k];
  let tc = -1; for (let i = 0; i < gm.W * gm.H; i++) if (gm.foot[i] >= 0 && !gm.water[i] && Math.hypot(i % gm.W + 0.5 - d0.x, ((i / gm.W) | 0) + 0.5 - d0.y) > 8 && G.ent.districts.every(d => Math.hypot(i % gm.W + 0.5 - d.x, ((i / gm.W) | 0) + 0.5 - d.y) > 3)) { tc = i; break; }
  const tx = tc % gm.W + 0.5, ty = ((tc / gm.W) | 0) + 0.5, moved = ST.SPACE.moveDistrict(G, C, k, tx, ty);
  ok(moved && ST.source(G, 'mapDistricts') === 'user' && Math.hypot(G.ent.districts[k].x - tx, G.ent.districts[k].y - ty) < 2, 'moving a district records an override and moves it');
  ok(ST.toYAML(G).indexOf(G.ent.districts[k].name + ' @ ' + ST.SPACE.MAP.pctOf(tc)) >= 0, 'the moved position is in the copy-out');
}
// physical logic: abandoned places have empty blocks; walled towns have gates; floodplains follow the river
{
  const A = run('failed', { seed: 'ab', user: { status: 'Abandoned', class: 'Small town', population: 40 } });
  ok(Array.prototype.some.call(A.ent.map.cond, v => v === 1), 'an abandoned settlement has empty blocks');
  const F = run('farm', { seed: 'wall', user: { profile: 'WWN', class: 'Small town', requiredFeatures: ['walls'] } });
  ok(F.ent.map.walls && F.ent.map.walls.edges.length > 10 && F.ent.map.walls.gates.length >= 1, 'walls enclose the town with gates on the roads');
  const Rv = run('farm', { seed: 'rv', user: { profile: 'WWN', class: 'Market town', siteType: 'River' } });
  ok(Rv.ent.map.rivers.length >= 1 && Array.prototype.some.call(Rv.ent.map.hazard, h => h === 1), 'a river town has a floodplain');
  const sealed = run('mining', { seed: 'dome', user: { profile: 'SWN', class: 'Small town' } });
  ok(sealed.ent.map.sealed && (sealed.ent.map.domes || []).length === sealed.ent.districts.length, 'an airless town is built as linked domes');
}
// settlement life: standing on a simulated planet, the chronicle, traffic, streets, places, borders and blocks
{
  const P = planets.farm, g = P.grid, det = WM.Field.prep(P), big = P.cities[0], R = g.R;
  const dKm = (la, lo, la2, lo2) => Math.acos(Math.min(1, Math.sin(la) * Math.sin(la2) + Math.cos(la) * Math.cos(la2) * Math.cos(lo - lo2))) * R;
  // a note named for one of the planet's towns stands on that town
  const A = ST.create({ note: note(big.name, { settlementClass: 'Market town', settlementProfile: 'WWN' }), seed: 'anchor' }); ST.generate(A, ctxOf('farm'), { throws: true });
  const an = A.ent.site && A.ent.site.anchor;
  ok(an && an.city === big.name && an.cell === big.cell, 'a settlement stands on the simulated town of its name');
  ok(/°[NS] .*°[EW]/.test(ST.get(A, 'mapLocation') || ''), 'its latitude and longitude are recorded (' + ST.get(A, 'mapLocation') + ')');
  ok(ST.source(A, 'mapFeatures') !== 'vault' && !A.issues.some(x => /synthetic/i.test(x.text)), 'anchored terrain is derived, not synthetic');
  ok(A.ent.map && A.ent.map.frame && A.ent.map.form === 'terrain', 'its town map is a frame on the planet’s surface');

  // one record: a town of the planet is a settlement, its values read from the planet, its roads the planet's roads,
  // and its town map framed on the dry ground of its site
  {
    const C2 = ctxOf('farm'); C2.city = big;
    const T = ST.create({ seed: 'planet-town' }); ST.generate(T, C2, { throws: true });
    ok(ST.get(T, 'name') === big.name && ST.source(T, 'name') === 'inherited', 'a planet town keeps its planet name, read through from the planet');
    ok(ST.get(T, 'population') === ST.roundPop(big.pop) && ST.get(T, 'currentYear') === P.params.year, 'its population and present year are the planet’s (' + ST.get(T, 'population') + ', ' + ST.get(T, 'currentYear') + ')');
    const fk = (T.ent.facilities || []).map(f => f.key), inst = (big.institutions || []).filter(k => k === 'market' || k === 'temple' || k === 'walls');
    ok(inst.every(k => fk.includes(k)), 'the institutions the planet built are its facilities (' + inst.join(', ') + ' in ' + fk.join(', ') + ')');
    const tm = T.ent.map, an2 = tm.anchor; ok(an2 && an2.cell === big.cell, 'it stands on its own planet cell');
    const site = det.sites[0], F = WM.Atlas.frame(T), c0 = F.toLL(tm.W / 2, tm.H / 2);
    ok(dKm(c0.lat, c0.lon, site[0], site[1]) < tm.cellM / 1000 * 2, 'the town map is centred on the town’s site (' + dKm(c0.lat, c0.lon, site[0], site[1]).toFixed(2) + ' km off)');
    const c1 = F.toLL(tm.W, tm.H / 2); ok(Math.abs(dKm(c0.lat, c0.lon, c1.lat, c1.lon) - tm.W / 2 * tm.cellM / 1000) < 0.01 && c1.lon > c0.lon, 'its frame is true to scale, east to the right');
    let dry = 0, built = 0; for (let i = 0; i < tm.W * tm.H; i++) if (tm.foot[i] >= 0) { built++; if (!tm.water[i]) dry++; }
    ok(built > 0 && dry / built > 0.9, 'the town is built on dry ground (' + dry + ' of ' + built + ' blocks)');
    const roads = (P.roads || []).filter(r => !r.sea && !r.river && r.path && (r.path[0] === big.cell || r.path[r.path.length - 1] === big.cell));
    const ex = tm.roads.filter(r => r.exit && r.planet);
    ok(!roads.length || ex.length >= 1, 'its main roads leave along the planet’s roads (' + ex.map(r => r.dir + ':' + r.name).join('; ') + ')');
    const T2 = ST.create({ seed: 'planet-town', user: { population: 9000, name: 'Renamed' } }); ST.generate(T2, C2, { throws: true });
    ok(ST.get(T2, 'population') === 9000 && ST.get(T2, 'name') === 'Renamed', 'an override still wins over the planet');
    // its neighbours on the planet are known to it
    const near = ((tm.region || {}).nodes || []).filter(n => n.from === 'planet').map(n => n.name + ' ' + n.km + ' km');
    ok(P.cities.length < 2 || near.length >= 1, 'it knows the planet’s towns around it (' + near.join(', ') + ')');
  }

  // the town's life on an ordinary river town with walls
  const L = run('city', { seed: 'life', user: { profile: 'SWN', class: 'Small city', siteType: 'River', requiredFeatures: ['walls'], age: 300 } }), map = L.ent.map, MPx = ST.SPACE.MAP, NN = map.W * map.H;
  const cur = ST.get(L, 'currentYear'), f0 = ST.get(L, 'founded');
  ok((map.events || []).every(ev => { for (let c = 0; c < NN; c++) if (map.scar[c] && map.events[map.scar[c] - 1] === ev && map.built[c] > ev.year) return false; return true; }), 'disasters only wreck blocks already built');
  ok(Array.prototype.every.call(map.rebuilt, (y, c) => !y || (map.scar[c] && y > map.events[map.scar[c] - 1].year && y <= cur)), 'rebuilt blocks are rebuilt after their disaster, by now');
  ok(Array.prototype.every.call(map.lost, (y, c) => !y || y >= map.built[c]), 'blocks are lost only after they were built');
  let early = 0, now = 0; const mid = Math.round(f0 + (cur - f0) * 0.3); for (let c = 0; c < NN; c++) { if (MPx.stateAt(map, c, mid) > 0) early++; if (MPx.stateAt(map, c, cur) > 0) now++; }
  ok(early > 0 && early < now, 'the town is smaller early in its history (' + early + ' blocks in ' + mid + ', ' + now + ' now)');
  ok(!map.walls || !map.walls.demolished || (map.walls.demolished > map.walls.built && map.roads.some(r => r.chron)), 'demolished walls leave a boulevard on their line');
  const avg = cls => { const rs = map.roads.filter(r => r.cls === cls && !r.chron); return rs.length ? rs.reduce((a, r) => a + (r.flow || 0), 0) / rs.length : 0; };
  ok(avg('main') > avg('street') && avg('main') > avg('track'), 'main roads carry more traffic than side streets');
  const named = map.roads.filter(r => r.name), names = named.map(r => r.name);
  ok(named.length === map.roads.length && new Set(names).size === names.length, 'every street has a name of its own');
  ok(map.places.length > 10 && map.places.every(p => map.foot[p.cell] >= 0 && !map.water[p.cell] && p.address && p.name), 'named places stand on built land with addresses');
  ok((L.ent.npcs || []).every(n => !n.address || /No\. \d+/.test(n.address)), 'people are given street addresses');
  ok((map.checkpoints || []).every(cp => map.contest[cp.cell] > 0), 'checkpoints stand on contested borders');
  const bc = map.places[0].cell, B = MPx.block(L, map, bc), bx = bc % map.W, by = (bc / map.W) | 0;
  ok(B.lots.length > 0 && B.lots.every(l => l.x >= bx - 1e-6 && l.y >= by - 1e-6 && l.x + l.w <= bx + 1 + 1e-6 && l.y + l.h <= by + 1 + 1e-6), 'a block’s lots lie within it');
  ok(/./.test(ST.get(L, 'architecture') || '') && L.ent.districts.every(d => d.standing && d.trend), 'architecture and district standing are described');
  const L2 = run('city', { seed: 'life', user: { profile: 'SWN', class: 'Small city', siteType: 'River', requiredFeatures: ['walls'], age: 300 } });
  ok(JSON.stringify(L2.ent.map.roads.map(r => r.name)) === JSON.stringify(names) && JSON.stringify(L2.ent.map.places.map(p => p.name + p.address)) === JSON.stringify(map.places.map(p => p.name + p.address)), 'streets and places are the same for the same seed');
  const snap = ST.snapshot(L); ST.restore(L, snap, ctxOf('city'));
  ok(JSON.stringify(L.ent.map.roads.map(r => r.name)) === JSON.stringify(names) && L.ent.map.events.length === map.events.length, 'restoring a snapshot gives the same streets and history');
}
// the works: neighbourhoods on the ground, utilities and who depends on them, place details, floor plans, the region
{
  const K = run('city', { seed: 'works', user: { profile: 'SWN', class: 'City', siteType: 'River', age: 200 } }), map = K.ent.map, NN = map.W * map.H, MPx = ST.SPACE.MAP, nbs = K.ent.neighbourhoods;
  ok(nbs.length > 3, 'a city has neighbourhoods (' + nbs.length + ')');
  let stray = 0, wrongD = 0; for (let i = 0; i < NN; i++) { if (map.foot[i] >= 0 && !map.water[i] && map.nbh[i] < 0) stray++; const k = map.nbh[i]; if (k >= 0 && nbs[k].districts.indexOf(K.ent.districts[map.foot[i]].id) < 0) wrongD++; }
  ok(stray === 0 && wrongD === 0, 'every built block lies in a neighbourhood of its own district (or one that crosses into it)');
  ok(nbs.filter(n => n.cells).every(n => n.pop >= 0 && n.standing && n.access && n.issue && Array.isArray(n.relations)), 'neighbourhoods carry residents, standing, access, an issue and their neighbours');
  ok(nbs.some(n => n.relations.length), 'neighbourhoods have dealings with the ones next door');
  const u = map.util || {};
  ok(u.water && u.drain && u.water.edges.length > 10 && u.water.coverage > 0.5, 'a TL4 city has water mains along its streets reaching most people (' + Math.round((u.water || {}).coverage * 100) + '%)');
  ok(Object.keys(u).every(k => u[k].edges.every(e => Math.abs(e[0] % map.W - e[1] % map.W) <= 1 && Math.abs(((e[0] / map.W) | 0) - ((e[1] / map.W) | 0)) <= 1)), 'utility networks join neighbouring cells only');
  const works = K.ent.facilities.filter(f => (f.serves || []).length);
  ok(works.length && works.every(f => f.serves.every(s => s.pop >= 0 && s.failure)), 'each works knows who depends on it and what failure means');
  const low = run('farm', { seed: 'works-low', user: { profile: 'WWN', class: 'Market town', siteType: 'River' } });
  ok(!low.ent.map.util.power && low.ent.map.util.water && low.ent.map.util.water.mode === 'local', 'a low-tech town has no power grid and draws water locally');
  ok(map.places.every(p => p.purpose && p.access && p.feature && p.current), 'every named place has a purpose, access, feature and current business');
  const pl = map.places.find(p => p.kind !== 'square' && p.kind !== 'well'), plan = MPx.planFor(K, map, 'place', pl.id);
  ok(plan && plan.levels.length >= 1 && plan.levels.every(l => l.rooms.every(r => r.x >= -1e-6 && r.y >= -1e-6 && r.x + r.w <= plan.wM + 1e-6 && r.y + r.h <= plan.dM + 1e-6)), 'a floor plan’s rooms fit inside the building');
  ok(plan.levels.every(l => Math.abs(l.rooms.reduce((a, r) => a + r.w * r.h, 0) - plan.wM * plan.dM) < 0.5), 'a floor plan’s rooms fill each level without overlap');
  ok(JSON.stringify(MPx.planFor(K, map, 'place', pl.id)) === JSON.stringify(plan), 'a floor plan is the same each time it is drawn');
  ok(map.region && map.region.nodes.length > 2 && map.region.nodes.every(n => n.name && n.kind && n.rel && n.route), 'the region has its settlements, each with a tie and a route');
  ok((ST.get(K, 'neighbours') || []).length > 0, 'the regional network is written out as settlementNeighbours');
  const sealedR = run('mining', { seed: 'dome-r', user: { profile: 'SWN', class: 'Small town' } });
  ok(!(sealedR.ent.map.region && sealedR.ent.map.region.nodes.some(n => /farming|herders|fishing|manor|hamlet/.test(n.kind))), 'an airless town is not given farming villages');
  ok(sealedR.ent.map.util && sealedR.ent.map.util.air, 'a sealed town has an air network');
}
// the event sequence can be edited, and the simulation follows a written one
{
  const E = run('farm', { seed: 'hist-edit', user: { profile: 'WWN', class: 'Market town', siteType: 'River', age: 200 } }), f0 = ST.get(E, 'founded');
  const lines = ST.SPACE.eventLines(E.ent.events).slice(1).concat([(f0 + 30) + ': Fire (a lamp in the tannery)']);
  E.user.historicalEvents = lines; ST.generate(E, ctxOf('farm'), { only: ST.STAGES.slice(ST.STAGES.indexOf('history')) });
  const fire = E.ent.events.find(e => e.n === 'Fire' && e.year === f0 + 30);
  ok(E.ent.histFixed && fire && fire.cause === 'a lamp in the tannery', 'an added event happens in the year given, with its cause');
  ok(E.ent.events.filter(e => !/^(Walls raised|Walls demolished|Levees built)$/.test(e.n)).length === lines.length, 'no random events are added to an edited sequence');
  ok(E.ent.map.events.some(m => m.year === f0 + 30 && /Fire/.test(m.kind)), 'the added fire burns blocks on the map');
  const fromNote = ST.create({ note: note('Written', { settlementClass: 'Market town', settlementProfile: 'WWN', settlementAge: 200, settlementHistoricalEvents: lines }), seed: 'hist-edit' }); ST.generate(fromNote, ctxOf('farm'), { throws: true });
  ok(ST.source(fromNote, 'historicalEvents') === 'vault' && fromNote.ent.histFixed && fromNote.ent.events.some(e => e.n === 'Fire' && e.cause === 'a lamp in the tannery'), 'a note that lists its events is simulated around them');
}
// the city plan (plan.js): streets grown from the roads, blocks between them, lots and buildings that house the simulated people, walls and gates
{
  const MPx = ST.SPACE.MAP, G = WM.Geom;
  const planChecks = (M, label) => {
    const map = M.ent.map, W = map.W, cellOf = (x, y) => Math.floor(y) * W + Math.floor(x), t0 = Date.now(), P = MPx.planOf(M, map), tPlan = Date.now() - t0;
    ok(P && P.blocks.length > 10, label + ': a plan is drawn for a terrain map');
    if (!P) return null;
    const urban = P.blocks.filter(p => p.kind === 'urban' && p.poly && p.poly.length);
    ok(urban.every(p => p.poly.every(q => q[0] >= -1e-6 && q[1] >= -1e-6 && q[0] <= W + 1e-6 && q[1] <= map.H + 1e-6)), label + ': every block lies on the map');
    // the blocks cover the built area: each built cell lies in (or beside) a town block
    let built = 0, covered = 0; for (let i = 0; i < W * map.H; i++) if (map.foot[i] >= 0 && !map.water[i]) { built++; const q = P.blockAt(i % W + 0.5, ((i / W) | 0) + 0.5); if (q && q.kind === 'urban') covered++; }
    ok(covered / built >= 0.95, label + ': the blocks cover the built area (' + Math.round(100 * covered / built) + '%)');
    const t1 = Date.now(); let all = [], pop = 0, occ = 0;
    P.blocks.forEach(p => { const B = MPx.planBuildings(M, map, p.id); if (!B) return; if (p.kind === 'urban') pop += p.pop || 0; B.forEach(b => { all.push([p, b]); occ += b.occ || 0; }); });
    const tB = Date.now() - t1, solid = all.filter(([, b]) => b.floors > 0);
    ok(solid.length > 30, label + ': buildings are drawn (' + solid.length + ')');
    ok(solid.every(([, b]) => b.pts.every(q => !map.water[cellOf(q[0], q[1])])), label + ': no building stands in water');
    ok(solid.every(([p, b]) => G.inPoly(p.poly, b.x, b.y) || (p.shape && G.inPoly(p.shape, b.x, b.y))), label + ': each building stands inside its block');
    ok(solid.every(([, b]) => b.pts.every(q => P.clear(q[0], q[1], 0)) && b.pts.every((q, k) => { const r = b.pts[(k + 1) % b.pts.length]; return !P.crosses(q[0], q[1], r[0], r[1]); })), label + ': no building stands on a road, stream or the wall');
    ok(pop > 0 && Math.abs(occ - pop) / pop < 0.12, label + ': the buildings house the simulated people (' + occ + ' of ' + Math.round(pop) + ')');
    const tl = P.tl, maxF = tl >= 4 ? 120 : tl >= 3 ? 14 : tl >= 2 ? 5 : 3;
    ok(solid.every(([, b]) => b.floors <= maxF + 1 && b.fp > 0), label + ': storeys stay within what TL' + tl + ' can build');
    const med = a => a.slice().sort((x, y) => x - y)[a.length >> 1], houses = solid.filter(([, b]) => /^(house|cottage|terrace|tenement|shack|mansion)$/.test(b.use)).map(([, b]) => b.fp);
    if (houses.length > 10) ok(med(houses) >= 15 && med(houses) <= 450, label + ': a typical house is a believable size (' + med(houses) + ' m²)');
    const slum = solid.filter(([p]) => p.use === 'slum').map(([, b]) => b.fp), rich = solid.filter(([p]) => p.use === 'patrician').map(([, b]) => b.fp);
    if (slum.length > 10 && rich.length > 10) ok(med(slum) < med(rich), label + ': slum houses are smaller than patrician ones');
    ok(P.blocks.filter(p => p.use === 'market').length === 1, label + ': one market square');
    const addr = solid.filter(([, b]) => b.street).length / solid.length; ok(addr > 0.8, label + ': buildings have street addresses (' + Math.round(addr * 100) + '%)');
    // the ground: nothing on the water past the smoothed shore, nothing on ground too steep for the technology
    ok(solid.every(([, b]) => b.pts.every(q => !P.G.wet(q[0], q[1]))), label + ': no building stands past the smoothed shoreline');
    ok(solid.every(([, b]) => P.G.slopeAt(b.x, b.y) <= P.maxGrade + 0.02), label + ': no building stands on ground steeper than TL' + tl + ' builds on (1 in ' + Math.round(1 / P.maxGrade) + ')');
    // when the buildings went up: after their block was first built on and their street reached them, before now
    const f0 = ST.get(M, 'founded'), cy = ST.get(M, 'currentYear'), urbanB = solid.filter(([, b]) => b.cell >= 0 && map.foot[b.cell] >= 0);
    ok(urbanB.every(([, b]) => b.built >= map.built[b.cell] && b.built <= cy && b.built >= f0), label + ': each building dates from its block’s first building to the present');
    ok(new Set(urbanB.map(([, b]) => b.built)).size > Math.min(6, urbanB.length / 20), label + ': the blocks fill in over the years (' + new Set(urbanB.map(([, b]) => b.built)).size + ' building years)');
    // the roads: smoothed close to the routes the simulation made, each point dated, main roads as old as the town
    const RL = MPx.roadLines(M, map), segDp = (q, pts) => { let d = 1e9; for (let k = 1; k < pts.length; k++) d = Math.min(d, G.segD(q[0], q[1], pts[k - 1][0], pts[k - 1][1], pts[k][0], pts[k][1])); return d; };
    // (a main road or a road of the planet's network rounds the square corners of its grid route into wider curves)
    ok(map.roads.every((r, ri) => !r.pts || r.pts.length < 2 || (RL[ri] && RL[ri].pts.every(q => segDp(q, r.pts) < (r.planet || r.cls === 'main' ? 2.5 : 1.3)))), label + ': each smoothed road stays on its simulated route');
    ok(RL.every(l => !l || Array.prototype.every.call(l.ex, v => v >= f0 && v <= cy)), label + ': every point of every road is dated within the town’s life');
    ok(map.roads.every((r, ri) => !RL[ri] || !(r.cls === 'main' || r.exit) || Array.prototype.every.call(RL[ri].ex, v => v <= (r.since || f0))), label + ': the main roads run out from the start');
    ok(RL.some(l => l && l.cls !== 'main' && Math.max.apply(null, l.ex) > Math.min.apply(null, l.ex)), label + ': streets extend over the years, not all at once');
    ok(P.G.contours(10).every(L => L.length >= 3 && L.every(q => isFinite(q[0]) && isFinite(q[1]))), label + ': contours are traced');
    ok(tPlan < 2500 && tB / Math.max(1, P.blocks.length) < 25, label + ': the plan is quick (' + tPlan + ' ms, ' + (tB / P.blocks.length).toFixed(1) + ' ms a block)');
    // the same map always gives the same plan
    const sig = () => JSON.stringify(P.blocks.slice(0, 40).map(p => [p.use, p.poly && p.poly.length, (MPx.planBuildings(M, map, p.id) || []).map(b => [b.use, b.fp, b.floors, b.no])]));
    const a = sig(); MPx.planReset(map); const P2 = MPx.planOf(M, map); ok(P2 !== P && JSON.stringify(P2.blocks.slice(0, 40).map(p => [p.use, p.poly && p.poly.length, (MPx.planBuildings(M, map, p.id) || []).map(b => [b.use, b.fp, b.floors, b.no])])) === a, label + ': the plan is deterministic');
    return P2;
  };
  const T = run('farm', { seed: 'plan-walls', user: { profile: 'WWN', class: 'Market town', siteType: 'River' } }), PT = planChecks(T, 'walled market town');
  if (PT) {
    const Wl = PT.wall;
    ok(Wl && Wl.lines.length && Wl.towers.length > 4 && Wl.gates.length >= 2, 'the walled town has a wall with towers and gates');
    if (Wl) {
      const onWall = g => Wl.lines.some(L => L.some((q, k) => { const r = L[(k + 1) % L.length]; return (k < L.length - 1 || L.closed) && G.segD(g.x, g.y, q[0], q[1], r[0], r[1]) < 1e-6; }));
      ok(Wl.gates.every(onWall), 'every gate stands on the wall');
      ok(Wl.gates.every(g => g.name && (g.kind === 'water' || /Gate$/.test(g.name))) && new Set(Wl.gates.map(g => g.name)).size === Wl.gates.length, 'the gates have distinct names');
      ok(Wl.gates.filter(g => g.kind === 'gate').length <= 12, 'a wall has no more gates than it can man');
      const closed = Wl.lines.filter(L => L.closed), inner = PT.blocks.filter(p => p.inner);
      if (closed.length) ok(inner.filter(p => closed.some(L => G.inPoly(L, p.x, p.y))).length / inner.length > 0.9, 'the blocks inside the wall line are inside the wall');
    }
    const facs = T.ent.facilities || [];
    if (facs.some(f => f.key === 'temple' && f.x !== undefined)) ok(PT.blocks.some(p => p.use === 'temple' && (MPx.planBuildings(T, T.ent.map, p.id) || []).some(b => b.use === 'temple')), 'the temple stands in its close');
    if (Wl && facs.some(f => /barracks|admin/.test(f.key) && f.x !== undefined)) ok(PT.citadel !== undefined && (MPx.planBuildings(T, T.ent.map, PT.citadel) || []).some(b => b.use === 'keep'), 'a walled low-technology town has a citadel with a keep');
    ok(PT.blocks.some(p => p.use === 'farm' && (MPx.planBuildings(T, T.ent.map, p.id), (p.strips || []).length)), 'the fields are cut into strips');
  }
  const C = run('city', { seed: 'plan-hi', user: { profile: 'SWN', class: 'City', siteType: 'River' } }), PC = planChecks(C, 'high-tech city');
  if (PC) ok(!PC.blocks.some(p => p.use === 'citadel') && (!PC.wall || PC.wall.fence || /perimeter/.test(PC.wall.build)), 'a high-tech city has no citadel, and a fence or perimeter for a wall');
  // a port is founded at its harbour; the shore is a closed smooth line; the docks get quays and piers
  const H = run('farm', { seed: 'plan-port', user: { profile: 'WWN', class: 'City', siteType: 'Coastal' } }), PH = planChecks(H, 'coastal city');
  if (PH) {
    const m = H.ent.map, W = m.W; let shore = 0; for (let i = 0; i < W * m.H; i++) if (m.foot[i] >= 0 && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(o => { const x = i % W + o[0], y = ((i / W) | 0) + o[1]; return x >= 0 && y >= 0 && x < W && y < m.H && m.water[y * W + x] === 1; })) shore++;
    ok(shore >= 10, 'a coastal city is built down to its shore (' + shore + ' blocks on the water)');
    const WLs = PH.G.waterLoops(); ok(WLs.length && WLs.every(L => L.closed), 'the coast is traced as closed smooth shorelines');
    // (piers and quays are made with a block's buildings, when it is first drawn or asked for)
    ok(PH.blocks.some(p => { MPx.planBuildings(H, m, p.id); return (p.piers && p.piers.length) || (p.quay && p.quay.length); }), 'the waterfront has quays or piers');
    ok(PH.blocks.every(p => !p.piers || p.piers.every(q => PH.G.wet(q[2][0], q[2][1]))), 'piers reach out into the water');
    const pop = ST.get(H, 'population'), parks = PH.blocks.filter(p => p.use === 'park');
    if (pop >= 15000) ok(parks.length >= 3, 'a city has parks among its streets (' + parks.length + ')');
  }
  const odd = Object.keys(worlds).map(k => run(k, { seed: 'plan-odd-' + k })).filter(M => M.ent.map && (M.ent.map.form !== 'terrain' || M.ent.map.section));
  ok(odd.every(M => MPx.planOf(M, M.ent.map) === null), 'enclosed, orbital and sectional settlements keep their own drawing (no plan)');
}
console.log((fails ? 'FAILED ' : 'ok ') + passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
