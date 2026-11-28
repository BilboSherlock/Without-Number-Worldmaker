# Worldmaker 2

A sector-to-surface worldbuilding tool for **Stars Without Number** and its sibling games, rebuilt from the ground up. It reads your sector from an Obsidian vault (or generates one), simulates any world in it from plate tectonics to roads and trade, writes a full dossier, runs a month-by-month sector economy, and builds settlements street by street.

Plain ES modules, no build step, no dependencies. **It never writes to your vault.**

```
python serve.py                 # then open http://localhost:8766
python serve.py 8800            # another port
python serve.py --vault "D:\Vaults\My Vault"     # another vault (or set WM_VAULT, or put the path in vault.local)
npm test                        # static check, then 130 tests (see docs/systems.md for the other tools)
```

ES modules need an HTTP origin, so open the app through `serve.py` rather than from `file://`. The server listens on this machine only, serves with caching off, and gives the page a read-only window onto the vault (`/api/vault/info|stamp|bundle`). Without it, **Choose folder…** (Chrome or Edge) grants the browser read access to the vault instead.

## What it does

| View | Key | What is there |
|---|---|---|
| **Sector** | 1 | The hex map with market layers (trade class, Friction, balance, exchange); system and world inspector with each world's market, trade desk and news; vault, import/export and sector generation in the rail |
| **Surface** | 2 | The planet map: 33 layers, month slider, flat map or globe, 14 overlays, hover/click inspector, route planner, the world form (SWN profile, WWN tags, every physical parameter) |
| **Settlement** | 3 | The planet's towns, session settlements and vault notes; generation (profile, mode, seed, history); overview, **map** with timeline, places, community, economy, history, campaign and data pages |
| **Markets** | 4 | The whole economy: worlds, merchant houses, ships, lanes, news; advance by month or year |
| **Dossier** | 5 | The write-up of the current world, exportable as Markdown, an Obsidian note, or JSON |
| **Manual** | 6 | The reference |

`K` opens the command palette, `?` the key sheet. Five themes (slate, amber, green, ice, parchment) cycle with `T`; `C` toggles scanlines.

### One hex grid, one surface

Every planetary view references the same grid: an icosahedron whose faces carry a hexagonal lattice (twelve cells are pentagons). Each level halves the spacing and keeps every coarser centre, so one address, `H07-03-045-012` (level, face, two lattice coordinates), runs from the whole planet to about a metre. On an Earth-sized world level 7 is 55 km, level 13 about 860 m, level 20 about 7 m. Hover for the address, click for the addresses at several levels, or type an address (or `lat, lon`) into **Go to**. The overlay draws the level that suits the zoom on the flat map, the globe, the region page and the town map.

Close in, the ground and what stands on it are worked out by up to four background workers (`render/ground-pool.js`), so the page stays responsive; the page lays placed towns and the light on top. Without workers the page does the same work itself, a little at a time.

The hexes reference the ground; they do not shape it.

- **Terrain** is grown from its drainage (`surface/drainage.js`): each finer level of the lattice sets a point in every edge, between its ends where water runs along it and raised into hillside elsewhere, so valleys branch all the way down to about 12 m and no ground is left without somewhere to drain, lakes apart. A smooth seeded bend hides the lattice. A coarser view omits detail and never contradicts it.
- **Water** (`surface/water.js`) runs along the valley floors of that ground, drawn through the same bend. Rivers, and streams below them, have true widths; their water only falls downstream, banks contain it, and lakes fill to their level. Where a course has little fall it winds and lays a floodplain, and a great river meeting the sea splits across a delta. Brooks appear close in. **Roads** are stored vector lines, and a stream narrower than 7 m passes under one in a culvert.
- **Landforms on the fine ground** (`surface/landforms.js`): volcanic cones with craters and gullied flanks, and dune fields lined across the wind. The inspector names the landform under the cursor.
- **Land cover** is solved hex by hex with wave function collapse: water, ice and cliffs come from the terrain; the rest must be compatible with its neighbours and leans toward its coarser parent hex. Blocks of 16 × 16 have rims fixed by position alone, so the result does not depend on where you looked first. Under 1% of neighbouring pairs break a rule (fixed rim hexes are not solved against each other).
- **Trees, shrubs, reeds and boulders** appear at true size from about 1.3 m a pixel, placed by a spacing constraint, never in water or on a road.
- **Ways are built to standards** (`src/ways/`, `docs/ways.md`): widths, grades and curves by kind and tech level; planet roads carry a profile with cuttings, embankments, tunnels, viaducts and bridges that the ground itself shows close in; town streets follow junction and contour rules and make one network.
- **One graph of every way** (`src/ways/graph.js`): planet roads and town streets joined, so a journey runs door to door (Route from here / Route to here on anything inspected), boarding trains at stations. A town's railways end at one station set back from its middle, with a road in from there, and keep their own right of way.
- **One history**: a town's wars and disasters are the world's own; they scar its blocks and break nearby bridges, viaducts and tunnels, which closes roads until repaired. Travel speed follows tech level.
- **Trade shapes towns** (`world/commerce.js`, `settlement/industry.js`): a town follows only the industries its resources and traffic support, each with its reason, favoured by the vault's trade class and tags; harbours and market quarters follow the cargo, river cargo included; what the towns make and use shapes the world's output and demand, which the sector market trades; damaged ways cost a town growth until repaired.
- **Towns, roads and trade grow together** (`world/connections.js`): the network is extended as the history runs, a town's place in it changes what it can hold, new towns favour land by a road, and every way is dated. The surface map's *Year* slider shows the world as it stood.
- **A town is part of the surface** (`surface/towns.js`, `render/town-paint.js`): it is placed with exact conversion between plan metres and points of the planet, its earthworks change what the surface reports, nothing wild grows on what it has built, and the surface map draws it at every zoom. A town's *Map* page is the surface map. The direction is set out in `docs/one-world.md`.
- **Settlements** (`docs/settlements.md`): a town can hold what its share of the farmland within reach feeds (`world/catchment.js`) plus its share of the work that is not farming, so places grow, lose people to better ones and are abandoned without anyone vanishing overnight, and seats and starports move to where the people are. The planetfall colony is a Distant Lights outpost (`world/colony.js`, `data/outpost.js`): founder, reason, product, rule, layout and mood, a site chosen for the reason, a facility roster with its people, staff, power, workspace and costs, years of dependence on supply and the events of those years. The labels are paraphrased from a copyrighted supplement: check that before publishing the repository.
- **A town covers the ground its people need** (`surface/footprint.js`): grown over the real surface, dearer uphill, cheaper along roads, stopped by water and cliffs, with no set shape or limit of size. A city past the planner's 3.6 × 2.4 km window goes on in quarters of about 700 m, made as they are looked at and planned by the town planner itself (`settlement/quarters.js` says where they lie and which avenues join them).
- **Towns** take a real spot: dry, gentle ground, on the shore if coastal, beside the river if their hex has one. The town plan samples the same surface, so its coast, river and relief are the planet's, metre for metre.
- **One river and road network** (`src/network/`) is stored with the world and read by the maps, the surface and the town planner. A river is a hex among the 7% of land hexes carrying the most water (scaled by the river density setting). Roads are routed on hexes four levels finer than the simulation, and on about 200 m hexes near towns, with bridges, fords and ferries recorded. The planet's road is the town's main street.
- **Which roads get built** is a matter of cost against use: first the links that join every town the land allows, then an extra link only where traffic is heavy and the way round costs at least 1.6 times a direct road. Class follows the traffic each link carries, steep ground costs more (more still for railways), later roads follow earlier ones, and no road is built that would need a sea crossing over 60 km.
- **Mountain belts** (`world/belts.js`) are recorded, then raised: today's along plate boundaries, old ones along the seams where pieces of a continent were welded. Each has a kind, an age, a width and a height; the older, the lower and wider. The inspector names the belt under the cursor, and the *Mountain belts by age* layer shows them.
- **The planet's older past** (`world/landforms.js`): flood-basalt plateaus, rifts within plates, table mountains, spires and collapse pits, each recorded and named. Rock hardness shapes how water cuts them.
- **Climate** is computed on level 6 at most and carried to the terrain, with the lapse rate applied from the true heights.
- **Where towns stand** is scored on what the land gives (`world/advantage.js`): sheltered coasts, river mouths and meetings, navigable water, farmland, ore and fuel within reach, against slope and height. Better sites are settled first and grow larger; daughter towns favour places that are easy to reach, on the same river or between two older towns.
- **Ports** are sized by the cargo their people move. A river carries one only if it is wide enough for the age's vessels (15 m at TL0, 25 m at TL1, 60 m at TL2, 90 m from TL3).
- **In town**, a port, field or station is joined to the nearest road by a short service road, a larger town gets avenues across its high street, and modern side streets keep square to it. No site is laid across a river.

Every world is simulated on level 8 (655,362 cells, about 29 km apart on an Earth-sized world); there is no resolution setting.

### The simulation

Every stage is a pure function of the world's seed, with its own random stream, so changing one stage never reshuffles another.

1. **Tectonics**: warped-Voronoi plates with Euler poles; boundaries classified from relative motion (collision, continental and island arcs, trenches, ridges, rifts, transforms); spreading-age ocean depth; hotspot chains; sea level chosen to hit the land fraction.
2. **Erosion**: priority-flood routing, implicit stream-power incision (Braun & Willett), sediment, talus, glacial planing; coupled to a quick climate pass so rain-weighted drainage carves harder.
3. **Climate**: 12 months of insolation (tilt, eccentricity, or a fixed substellar point), heat transport, land/ocean inertia, boundary currents, ice-albedo feedback, a three-cell circulation with a migrating ITCZ and monsoons, semi-Lagrangian moisture with orographic rain and rain shadows.
4. **Hydrology**: Budyko runoff, open and endorheic lakes (salt lakes, salt flats), discharge, Strahler-ordered rivers, basins, ice sheets, sea ice, seasonal snow.
5. **Geology and biomes**: bedrock from tectonic setting, soil orders, ore and energy deposits; Köppen–Geiger, Holdridge, Miami-model NPP, biomes, modified by the SWN biosphere (alien pigments tinted by the star).
6. **Hazards**: eight exposure fields.
7. **History**: planetfall, the survey's staggered charter colonies, daughter colonies, drifting cultures and languages, polities that secede, merge and fight, plagues, disasters, collapse and ruins; calibrated to the world's population class.
   A government named by the vault or a world tag is the leading power's today; the vault's also unites the world unless its tags divide it. The vault's region count marks that many regional centres.
8. **Society, transport, validation**: land use, output and demand by cargo type, GDP, SWN factions; roads, rail, sea lanes, air links from a gravity model; every world is checked and repaired.

The **economy** is the Suns of Gold procedure run month by month: trade class and tags, Friction, trouble, quotas, d10 trade tables, 3d6 sales, merchant houses and free traders choosing routes by expected profit per week, events, floating currencies.

The **settlement generator** gives every value a source (edited, note, inherited, derived, generated), draws each section from its own stream, and builds the town plan in layers: ground (coast, river, relief from the planet cell), network (on a planet the main roads are the planet's own roads; elsewhere they are invented; streets grow by technology; gaps fill), blocks, buildings, walls and fields. A great city's centre is planned whole; the rest is planned in tiles as the map comes to it.

**Buildings** (`docs/buildings.md`) come from the town's data. The people are divided into households by rank from the settlement's social groups, and every household gets a home; shops, crafts, temples, schools, watch and the rest are counted from the population and technology, each industry adds its works and each facility a building of its own. Plots are cut along street fronts, so every one has an address. About eighty building types give footprints, rear wings, courts, outbuildings and yards. Walls, roofs and storeys follow the country: the rock beneath, forest, clay, climate, hazards, gravity and air. The inspector gives each building's households, materials, plot and a floor plan for every storey.

## Layout

```
index.html            page shell
serve.py              static server + read-only vault API
styles/               tokens.css (themes), app.css (layout and components)
src/
  kernel/             rng, noise, hex grid (addresses, neighbours, Dijkstra), map projections, heap, point map, math, procedural languages
  surface/            the continuous surface (field), ground grown from drainage, water courses, landforms, wave function
                      collapse, land cover and objects, town siting and placing
  network/            the stored rivers and roads: building them, cutting them to a town frame, routes
  ways/               design standards and alignment for every kind of way
  data/               SWN, trade, WWN, settlement, earth and Perilous tables (…data.js are raw tables)
  sector/             hex geometry, generation, rows/CSV import, vault reader
  world/              params, tectonics, erosion, climate, hydrology, geology, biomes, hazards,
                      history (with catchment: what each town can hold; colony: the planetfall outpost), wwn, society, transport,
                      features, validate, pipeline
  economy/            profile (class, tags, survey), market (the monthly simulation)
  settlement/         generate (the social generator); plan (the physical layout), sites (ports, landing fields, runways, stations),
                      hexraster (the working hexes), graph (street graph), fabric (local materials and forms), programme (households and what serves
                      them), parcels (plots on street fronts), typology + forms (building types and shapes), build (placing and homing),
                      rooms (floor plans), validate (the soundness check), works (utilities), quarters (a great city past its centre)
  render/             layers, planet-map (flat + globe), surface-render (ground, objects, lines, hexes), ground-paint + ground-pool
                      + ground-worker (painting the ground off the page), town-paint, way-paint, gl-map, sector-map, settlement-map
  app/                core (DOM, bus, settings, toasts), state, worker + sim-client, vault-source, dossier
  ui/                 shell, palette, navigator, sector/world/settlement/region/markets/dossier views
tests/                node --test suites and fixtures
examples/             an Obsidian Bases CSV
```

Design rules the code follows:

- **Kernel and simulation never touch the DOM**, so the same modules run in the browser worker, the main thread and Node (the tests import them directly).
- **One typed array per field, indexed by cell.** Stages read what earlier stages wrote and add their own.
- **Failure is isolated.** A stage after the terrain that throws is recorded in `W.errors` and the world still completes; the validator reports it.
- **Everything deterministic.** `Rng.fork(label)` derives independent streams; the golden test hashes every field of eight fixture worlds.
- **The UI reads state and listens on a bus**; views never mutate the app state directly.

## Tests

`npm test` checks the source, makes the fixture worlds and runs the tests: golden fingerprints of eight fixture worlds (Earth-like, airless, burning, medieval, alien, failed colony, tidally locked, tomb world), invariants for each (finite fields, land fraction, population against target, settlements on land, living capitals, rivers downhill, contiguous roads), sector and vault parsing, the economy (finite stocks, determinism, scarcity and glut), and settlement plans (buildings on dry ground inside their blocks, residents add up). After a deliberate behaviour change: `npm run golden`. The tools for finding faults and drawing towns are listed in `docs/systems.md`.

## Known limits

- Zooming in on the flat surface map opens a town out of its dot into its blocks, streets and buildings over the planet's own ground; the globe does not show towns.
- The town plan works on the same hexes (`settlement/hexraster.js`): on a planet its raster cells are the planet's own hexes (about 2 to 30 m, by town size), each with an address, and roads are routed on the hexes two levels up. Streets, lots and buildings are still free vector geometry. Settlements with no planet use a plain regular hex lattice. `tests/tools/sweep.mjs` plans 148 towns and counts faults.
- A guided "Coastal" or "River" site on a planet town does not add water the planet does not have there. Invented coasts and rivers remain only for settlements with no simulated planet.
- Only coastal town hexes that touch the sea count as coastal. Lakes are drawn from the simulation's lake hexes and their shores are less detailed than sea coasts. Climate, hydrology and the other simulated fields exist at the simulation level only; finer views interpolate them.
- Hexagon areas vary by up to about 2× across a face (the grid is gnomonic, chosen so that points map to cells exactly and cheaply); every calculation uses each cell's true area and distances.
- Far out, the planet map's ground is a WebGL2 fragment shader over a hex atlas (flat map and globe); closer than a simulation hex, the satellite, elevation and land cover layers are drawn from the continuous surface by the ground workers, coarse first (sharp in about 0.2 s at 430 × 570 on a 16-core machine). The far view does not bend the hexes as the close one does, so borders and marks sit up to a tenth of a hex from the colours under them until you zoom in. Other layers stay interpolated simulation data. It falls back to the CPU renderer when WebGL2 or the shader is unavailable, or with `?cpu` in the URL.
- Streets are *grown* on a hex raster, then joined into a planar graph (`settlement/graph.js`, `geom.js`): blocks are the faces between streets, inset by the true street widths, and a town too sparse for that falls back to raster blocks (`plan.method`). Faces that pinch against themselves are inset approximately. A great city's far tiles lay their streets on one plain lattice turned to its main road, not grown like the centre's, and cannot yet be clicked to inspect; a town's footprint is its present one at every year of the timeline. There are no parcels beyond the town (fields use a nearest-seed fill of the hexes). Stepped lanes, disaster scars, neighbourhoods (cities only), utility networks with their single points of failure, and a Region page are in.
- **Nothing overlaps or clips.** A plot is refused where it would cross a street or another plot, or run into water, a precinct or steep ground, and a building stays on its plot. `plan.validation` re-derives the rules from the finished plan (overlaps, water, precincts, street clearance, streets through precincts); a sweep of 148 towns finds none broken.
- Building types are rectangles and circles: no angled or curved footprints, and a roof is drawn per rectangle, so where two ranges meet there is no valley. Buildings do not step down a slope. Trade ratios and densities are plausible orders of magnitude, not measurements. A town is planned afresh from its data: its buildings do not change with the timeline except by their dates and scars. Planning takes about 1 s for a typical town and 3 s for a great city.
- **Ports, landing fields, runways and stations take real ground** (`settlement/sites.js`), planned before the streets so the town grows round them. A sea or river port is a straight quay on the actual shore, sized by technology and traffic and capped at an eighth of the built area (a TL1 harbour is a stage and sheds, a TL2 dock has piers, sailing ships and steamers, long warehouses and a siding, a TL3–4 terminal has gantry cranes, container stacks, transit sheds, a tank farm and container ships alongside, up to a 2 km quay); the berth is dredged and the yard reclaimed. A starport is a fenced landing field of 70 m pads on a 150 m pitch with terminal, tower, hangars and fuel tanks, sized by population; a large modern city gets an airport (a runway up to 2.4 km, taxiways, apron, terminal and hangars, aligned to the prevailing wind) and a railway town a station (tracks, platforms, hall, goods and engine sheds) on the line's heading. Each site is graded level, reserved so no street, block or house crosses it, and given a service road from its gate to the town; the frame is enlarged so the largest of them fits. Site positions on the plan are not tied to the planet's own coordinates, and ships and aircraft are drawn, not simulated.
- Settlement notes are read for class, population, status, mood, government, site, founding, origin, seed, locks, historical events, required and excluded features, leader, map seed and simulation interval; the rest of the property schema is ignored.
- Streams and rivers follow one line from hex to hex of the simulation. In steep country, where they do not wind, that can show as a long straight valley.
- Coasts have no sculpted beaches or cliffs: a beach is a kind of ground cover, and a sea cliff is the name for a steep shore. Rock, rain and ice do not yet change the shape of valleys.
- World generation takes about 15 to 25 s. Existing seeds generate differently from versions before the network rebuild.
- Towns on islands or across wide water may have no road at all; sea lanes and air links serve them.
- Roads are stored lines: they are as detailed as their routing (about 3.4 km between points in open country, 200 m near towns) and gain nothing when zoomed.
- A town with no road on the planet, or only one, gets short local tracks that stop before the frame's edge.
- Sea lanes, air links and in-town utilities are not part of the network.

## Credits

*Stars Without Number*, *Worlds Without Number*, *Cities Without Number*, *Distant Lights* and *Suns of Gold* are © Kevin Crawford / Sine Nomine Publishing. *The Perilous Void* is © Jason Lutes / Lampblack & Brimstone. Gleba inspired the simulation approach and Oleg Dolya's Medieval Fantasy City Generator inspired the town plan; no code from either is included. The shapes of the mountain belts are adapted from [World Orogen](https://github.com/raguilar011095/planet_heightmap_generation), copyright (C) 2026 Robert Aguilar, GPL-3.0. Descriptions, tables and numeric effects are original except where a name follows a book.

## Licence

GPL-3.0; see [LICENSE](../LICENSE) and [NOTICE.md](../NOTICE.md).
