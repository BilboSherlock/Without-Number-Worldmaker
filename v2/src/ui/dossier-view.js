/** The Dossier and Manual views. */
import { h, $, clear, bus, download, copyText, toast } from '../app/core.js';
import { app, simulated, currentWorld, simulateWorld } from '../app/state.js';
import { buildDossier, renderDom, renderMarkdown, obsidianNote, worldJson } from '../app/dossier.js';
import { KEYS } from './palette.js';

export function initDossierView() {
  bus.on('viewshown', (v) => { if (v === 'dossier') render(); });
  for (const ev of ['select', 'world']) bus.on(ev, () => { if (app.view === 'dossier') render(); });
  initManual();
}

function render() {
  const view = $('#view-dossier'), w = currentWorld(), W = simulated();
  if (!W || !w) {
    clear(view, h('div', { class: 'empty' }, h('p', 'Simulate a world to produce its dossier.'), w ? h('button', { class: 'btn primary', onclick: () => simulateWorld(w.id) }, `Simulate ${w.name}`) : null));
    return;
  }
  const sections = buildDossier(W, w, app.sector);
  const md = () => renderMarkdown(sections, w.name);
  const file = (ext) => `${w.name.replace(/\W+/g, '_')}.${ext}`;
  clear(view,
    h('div', { class: 'sheetbar' },
      h('button', { class: 'btn sm', onclick: async () => { (await copyText(md())) ? toast('Markdown copied') : download(file('md'), md(), 'text/markdown'); } }, 'Copy Markdown'),
      h('button', { class: 'btn sm', onclick: () => download(file('md'), md(), 'text/markdown') }, 'Markdown file'),
      h('button', { class: 'btn sm', title: 'Markdown note with your original frontmatter plus sim* results', onclick: () => download(file('md'), obsidianNote(W, w, md()), 'text/markdown') }, 'Obsidian note'),
      h('button', { class: 'btn sm', onclick: () => download(file('json'), worldJson(W), 'application/json') }, 'World JSON'),
      h('button', { class: 'btn sm', onclick: () => window.print() }, 'Print'),
      h('span', { class: 'toc' }, sections.map((s) => h('a', { href: `#sec-${s.id}`, onclick: (e) => { e.preventDefault(); document.getElementById(`sec-${s.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, s.title)))),
    h('article', { class: 'sheet' }, h('h1', w.name), h('p', { class: 'dim' }, `${app.sector.name} · dossier`), renderDom(sections)));
}

function initManual() {
  const view = $('#view-manual');
  const sec = (title, ...c) => [h('h2', title), ...c];
  clear(view, h('article', { class: 'sheet' },
    h('pre', { class: 'ascii' }, ' ░▒▓ WORLDMAKER ▓▒░\n sector-to-surface terminal'),
    h('h1', 'Using Worldmaker'),
    h('p', 'A sector-to-surface worldbuilding tool for Stars Without Number and its sibling games. It reads your sector from an Obsidian vault (or generates one), simulates any world in it from plate tectonics up to roads and trade, writes a full dossier, and builds settlements street by street. It never writes to your vault.'),
    ...sec('Keys', h('table', { class: 't keys-table' }, KEYS.map(([k, d]) => h('tr', h('td', h('kbd', k)), h('td', d))))),
    ...sec('A first session', h('ol', h('li', 'The Sector view opens on your vault’s sector (the light at the top reads “vault linked”) or a generated one.'), h('li', 'Pick a world in the navigator, or press K and type its name.'), h('li', 'Press S to simulate it. Full detail takes about twenty seconds; you can keep browsing while it runs.'),
      h('li', 'On the Surface view, step through the layers with [ and ], hover or click for the inspector, and open the overlays.'), h('li', 'Click a settlement and choose Open settlement; the Map page draws its streets, blocks and buildings.'), h('li', 'The Dossier writes it all up; export it to Markdown or as an Obsidian note.'))),
    ...sec('The simulation pipeline', h('ol',
      h('li', h('b', 'Plate tectonics. '), 'Plates grow over a warped distance field and rotate about their own Euler poles. Boundaries are classified from relative motion into collision orogens, arcs, trenches, ridges, rifts and transforms. Mountain belts are recorded along them, and old ones along the seams inside continents, each with a kind and an age, and the ground is raised from those records; ocean depth follows a spreading-age model; hotspots leave island chains.'),
      h('li', h('b', 'Landscape evolution. '), 'Priority-flood routing feeds implicit stream-power incision; sediment settles on plains and shelves; talus relaxation and glacial planing finish the pass, optionally coupled to the climate.'),
      h('li', h('b', 'Climate. '), 'Twelve months of insolation from tilt and eccentricity, thermal inertia, continentality, lapse rate, ice-albedo feedback, boundary currents, a three-cell circulation with a migrating ITCZ and thermal monsoons, and semi-Lagrangian moisture advection with orographic lift and rain shadows.'),
      h('li', h('b', 'Hydrology. '), 'A Budyko water balance gives runoff; depressions become open or endorheic lakes; discharge, Strahler-ordered rivers, basins, ice sheets and sea ice follow.'),
      h('li', h('b', 'Geology and biomes. '), 'Bedrock from tectonic setting, soil orders, ore deposits; Köppen–Geiger, Holdridge, Miami-model productivity and biomes, modified by the SWN biosphere.'),
      h('li', h('b', 'Hazards. '), 'Eight exposure fields (earthquake, eruption, tsunami, flood, cyclone, drought, wildfire, landslide).'),
      h('li', h('b', 'History. '), 'Planetfall, the survey’s staggered charter colonies, daughter colonies, drifting cultures, polities that secede, merge and fight, plagues, disasters and ruins.'),
      h('li', h('b', 'Society, transport, validation. '), 'Land use, output and demand by cargo type, GDP, factions; roads, railways, sea lanes and air links from a gravity model; every world is then checked and repaired.'))),
    ...sec('The sector economy', h('p', 'A month-by-month market built on the Suns of Gold procedure. Each world has a trade class, trade tags, Friction, a trouble threshold and a monthly purchase quota of one ton per 5,000 people. Stocks fill from production and drain through demand, scarcity moves the price modifiers, and merchant houses and free traders fly spike lanes choosing by expected profit per week, then roll the real 3d6 sale and the 1d10 trouble check. Events bend markets for a while; currencies float with the trade balance. Use the trade desk on any world to roll the procedure by hand.')),
    ...sec('Settlements', h('p', 'Every value carries a source: session edits, the settlement note, inherited from the planet, derived, or generated from the seed. Quick mode uses only the profile and seed; Guided uses the choices in the rail; Custom lets you edit any property in the Data page and lock it. The town plan is built in layers (ground, street network, blocks, buildings, walls and fields) and shows the town as it stood in any year on the timeline.')),
    ...sec('The Obsidian vault', h('p', 'With python serve.py running, the page reads System, Planet, Faction, Corporation, Campaign Start, Timeline, NPC and Settlement notes through a read-only API and reloads when you save in Obsidian. Without it, use Choose folder… (Chrome or Edge). You can also import a CSV export of an Obsidian Bases table, or a sector JSON.')),
    ...sec('Credits', h('p', { class: 'small dim' }, 'Stars Without Number, Worlds Without Number, Cities Without Number, Distant Lights and Suns of Gold are © Kevin Crawford / Sine Nomine Publishing. The Perilous Void is © Jason Lutes / Lampblack & Brimstone. Gleba inspired the simulation approach and Oleg Dolya’s Medieval Fantasy City Generator inspired the town plan; no code from either is included. The shapes of the mountain belts are adapted from World Orogen, © 2026 Robert Aguilar, GPL-3.0 (github.com/raguilar011095/planet_heightmap_generation). Worldmaker is free software under the GPL-3.0, with no warranty. All descriptions here are original.'))));
}
