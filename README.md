# Without Number Worldmaker

A sector-to-surface worldbuilding tool for **Stars Without Number**, with a discovery-and-danger layer for **Perilous Void**-style exploration. The planet simulations take their approach from **Gleba** and **Orogen**. The sector economy uses the **Suns of Gold** merchant-campaign rules.

## Run it

```
python serve.py
```

Then open http://localhost:8765. The app is plain HTML/JS with no build step and no dependencies. Opening `index.html` directly also works in most browsers.

## Interface

The app is a single terminal-style workspace. A **navigator** on the left lists every system and world in the sector and stays put whichever view is open. Search it with `/` (names, hexes, tags, tech levels, atmospheres, trade classes), move with the arrow keys and open with Enter (Shift+Enter, or a double-click, also simulates). Breadcrumbs across the top (sector › system › world › location) jump back up, and the status line along the bottom reads out whatever the cursor is over. The last four simulated worlds stay in memory, so switching between them is instant. Three phosphor colours (amber, green, ice) cycle with `T`, and scanlines toggle with `C`.

Keys: `1`–`5` switch views, `S` simulates the current world, `[` and `]` step through map layers, `G` flips between flat map and globe, and `Esc` clears the selection. The Manual view lists them all.

## Workflow

1. **Sector**: generate an 8×10 SWN sector with 21–30 systems. Each world is rolled on the SWN 2d6 tables (atmosphere, temperature, biosphere, population, tech level) and gets two world tags. The view also shows spike lanes with perilous-passage events, plus sector factions with Force/Cunning/Wealth, HP, goals and assets. Pick a system in the navigator or click a hex.
2. **Surface**: edit any SWN field or tag, or change the physical parameters (plates, land fraction, tilt, day length, eccentricity, erosion, resolution), then simulate. Worlds simulate at the full 768 × 384 resolution by default (about 25 seconds); lower resolutions are there for quick drafts. There are 25 map layers, a monthly climate slider, and a flat map or rotatable globe. Overlays cover rivers, cities, roads, sea lanes, air links, ports, borders, labels, wind, ocean currents, deposits, ruins, Perilous sites, lat/long and a hexcrawl grid. Hover or click any location to inspect it; the inspector links to the other worlds of the system and its spike-lane neighbours.
3. **Markets**: a month-by-month interstellar market built on the *Suns of Gold* trade procedure (see below). It follows the world picked in the navigator.
4. **Dossier**: a complete write-up with maps, the world's place in the sector, geography, climate, biomes, natural hazards and remembered disasters, resources, polities, society and economy, cities, ruins, transport, a history timeline, SWN factions, Perilous sites and GM questions, with a jump-to-section bar. You can export it as Markdown, an Obsidian note or JSON, or print it.

## Natural hazards

After biomes, `hazards.js` maps eight hazards as exposure fields from the physical simulations: earthquakes (plate-boundary type, motion and distance, with wider belts behind subduction zones), volcanic eruptions (live arc, rift and hotspot volcanism), tsunamis (raised at trenches and island arcs, carried across open water and run up onto low coasts), river floods, tropical cyclones (weakening inland), droughts (semi-arid country with seasonal or erratic rain), wildfires (a wet season to grow fuel and a dry one to burn it) and landslides and avalanches (slope, rain, snow and shaking).

They tie into the rest of the world:

- **Settlement:** colonists avoid the worst-exposed country.
- **History:** notable disasters strike the cities over the recorded centuries, are written into the timeline, and are listed in the dossier.
- **Economy:** expected yearly losses come off GDP; low-tech worlds suffer more, pretech engineering blunts them.
- **Politics:** recent disasters and chronic losses lower polity stability.
- **Travel:** slides, washouts and floods close overland routes for part of the year.

The *Natural hazard exposure* and *Dominant natural hazard* layers map them, and the inspector shows each place's main risks with rough return periods.

## Satellite view

The *Satellite (true colour)* layer paints the world as it would look from orbit, built up from the simulations rather than from biome swatches:

- **Ground:** bare-ground colour comes from the bedrock and soil maps, with sand seas, salt flats, badlands and fresh lava where the simulations put them.
- **Vegetation:** cover follows plant productivity. Its tone depends on the vegetation type (conifer, broadleaf, grass, scrub, rainforest, wetland and so on), and it dims in cold or dry months, so the month slider shows the seasons turning.
- **Water and ice:** oceans darken with depth, turn turquoise over warm shallows, grey toward cold seas and bloom with plankton. Snow, glaciers and winter pack ice come and go with the month. Brine lakes are stained by halophile life.
- **Biospheres:** the colour of life follows the SWN biosphere. Terran-compatible worlds are green. Hybrid worlds are a patchwork of green and native colour. Immiscible worlds take an alien pigment chosen for their star: deep violets, maroons and near-black under dim red suns, through crimsons and teals under yellow ones, to scarlets, golds and silvers under hot white stars. Engineered biospheres get a cultivated variant. Microbial worlds show only rust-coloured mats, and dead worlds show bare rock. Colonists' terran crops appear as green fields on alien worlds.
- **Sky and light:** the atmosphere adds a haze, and the star tints the light. The legend names the pigments used on the current world.

## Map detail

The map is re-rendered at screen resolution whenever the view settles. Elevation is refined with fractal detail scaled to the zoom (up to 256×), and coastlines, borders and categorical layers are domain-warped. Rivers and roads are drawn as splines, and hillshading is computed per pixel. Zooming in sharpens the map instead of pixelating it.

## Society and economy (per world)

After the history simulation, `society.js` works out what each world actually produces:

- **Land use:** cropland is allocated to the best soils until each polity is fed, with yields set by TL and hydroponics covering any shortfall. Pasture, managed forest and fisheries are sized by population on Earth-like per-capita ratios. Mining districts sit on the deposits that are actually worked, and cities get urban cores and industrial belts.
- **Output and demand:** these are tallied per Suns of Gold cargo type in tons per month.
- **Economy statistics:** GDP, labour split, urbanisation and food self-sufficiency.
- **Polities:** each gets a GDP, TL, military index, stability, cultural cohesion, food security and relations with the others (allied to hostile; civil-war rebels are at war with the state they rose against).
- **Religions:** each has an origin, a form of leadership, a post-Scream evolution and an adherent count.
- **Where to see it:** the *Land use* map layer, the cell inspector and the *Society & economy* section of the world sheet.

## Planetary transport

After history and society, `transport.js` builds each world's route network:

- **Rules followed:** *Worlds Without Number* overland travel (ten travel hours a day; terrain pace from plains to mountains; a road doubles pace, foul weather halves it, deep snow cuts it to a tenth), sail speeds, and wandering-encounter odds (1 in 6 in dangerous wilds or unrest, 1 in 8 on ordinary roads and wilderness, 1 in 10 on policed roads, 1d10–1d12 at sea). Trade goes by water whenever it can. *Stars Without Number* vehicle limits by tech level: ground vehicles need flat, dry ground, grav vehicles ignore rough terrain and calm water, atmoflyers need airfields, gravflyers handle long distance, and flyers refuel about every six hours.
- **Freight by TL:** porters and canoes, then wagons and sailing ships, railways and steamships, trucks, motorways and motor freighters, and finally grav freighters, maglev trunks and orbital shuttles. Each has its own speed and cost per ton-km. The speeds and costs are this tool's estimates, set so that bulk goods are far cheaper to move by water.
- **Routing:** least-cost routes run over a two-layer graph (land and water). Boats load and unload only at shores, cheaply at ports and expensively over a beach. Rivers are slower going upstream, and pack ice blocks pre-industrial shipping.
- **Terrain:** every overland step pays for the climb and descent between cells plus the up-and-down of broken ground, using a Naismith-style hill allowance. Laden wagons feel grades more than walkers do. Railways and maglevs are held to gentle gradients, so they wind up valleys or pay heavily to cross ranges. Valley floors along rivers are easier going, big rivers cost a ford, ferry or bridge to cross, and thin air at altitude slows porters and beasts.
- **Winds and currents:** each sea step is timed over all twelve months of the climate model's winds. Sailing ships (TL0–1) use a polar curve: slow beating to windward, fastest on a broad reach, and slack in the doldrums. Galleys and canoes can row when becalmed. Steam and motor ships feel the wind only slightly. Ocean currents add or subtract along the track for every hull, and cross-currents cost headway. Voyages out and back therefore often take different tracks and times, with sailing ships looping to catch the trade winds and westerlies.
- **Feedback:** once the network exists, cities take on roles from their place in it (major port, crossroads, railhead or rail junction, trunk terminus), and the world economy is adjusted for how well its hinterland reaches the markets and starports.
- **Network growth:** larger towns lay their ways first, and each route's track makes the ground cheaper for the routes after it, so traffic joins existing roads instead of running parallel. Rural produce goes only to a market within a realistic haul for the tech level.
- **Demand:** a gravity model between cities, each city's offworld trade through the nearest starport, overland post between neighbouring cities, and rural feeder traffic to market towns.
- **Two passes:** pass-one traffic decides where tracks, roads and railways or maglevs are built, and pass two re-routes over them so trunk lines consolidate.
- **Outputs:** road classes, sea and river lanes (straightened only where a straighter line costs no more, so lanes keep their wind and current bends and roads keep to valleys and passes), ranked ports, air and shuttle links, and freight hours to the starport for every cell (*Travel time to starport* layer). A route planner on the world overview gives distance, time, cost per ton, legs, encounter odds and Perilous sites along the way for freight, foot, riding animals, groundcars, gravcars and flyers. The world sheet gets a *Transport & routes* section.
- **Market reach:** the share of the population within reach of a starport scales the world's Suns of Gold purchase quota and adds Friction in the Sector Economy.

## Sector economy (Suns of Gold)

The **Markets** view simulates trade across the whole sector:

- **World trade profiles:** each world gets a trade class (Agricultural, Alien, Cosmopolitan, Decadent, Industrial, Primitive, Savage, Tyrannical) with its cargo-type price modifiers, trade tags, Friction, a trouble threshold, and a monthly purchase quota of 1 t per 5,000 inhabitants. Imported `tradeClass`, `tradeTags` and `worldTradeFric` values are used when present.
- **Trade and trouble tables:** each world has a d10 trade table drawn from an original list of 55 cargoes, plus a d6 trouble table for its class.
- **Production and demand:** these come from the planet simulation for simulated worlds, or from a survey estimate built from the SWN profile otherwise. Simulate a world and its market updates.
- **Monthly markets:** stocks fill from production and drain through consumption and trade. Scarcity shifts the effective price modifiers. Large lots move thin markets, so buying drives the price up and dumping drives it down.
- **Merchant houses and free traders:** they fly ships (capacity and drive rating) along spike lanes. They pick routes by expected profit per week after Friction, crew pay (100 cr per crewman-day), fuel and risk, then roll the real 3d6 deal and 1d10 trouble. Houses pay dividends, commission new hulls and open headquarters.
- **Events:** harvests, blights, strikes, plagues, new lodes, crackdowns, border wars, pirate raids, luxury crazes, pretech finds and colony drives.
- **Local currencies:** each world's currency has a backing that suits the world, and its exchange rate floats with the trade balance.
- **Trade desk:** a GM tool that rolls the Suns of Gold procedure for any cargo on any world. It shows the dice, Friction, modifiers, the sales-chart result and any trouble.
- **Export:** the sector trade survey can be exported as Markdown.

## Importing an Obsidian sector

In the Sector view, use **Import** to load a CSV export of an Obsidian Bases table, one row per world note. **Load Obsidian example** loads `examples/Sector Summary.csv`.

- **Systems:** rows are grouped into systems by `worldSystem` and placed by `sectorHex` (CCRR).
- **SWN fields:** `worldAtmo`, `worldClimate`, `worldBio`, `worldPop` and `TL` become the SWN fields. `worldTags` become world tags.
- **Physical parameters:** these come from `worldSize`/`worldDiameter` (radius), `worldWater`/`worldWater%` (land fraction or no oceans), `worldAtmoDens` (pressure), `worldType` (Volcanic, Arid, Arboreal, Metallic, Barren, Frozen), `worldResources` (deposit richness) and `isMoon` (long day).
- **History:** the exact `worldPop` is used. `worldRegionCount` sets the number of major cities. If the world isn't divided by its tags, `sociPolSystem` becomes the single present-day government.
- **Factions:** `Factions/...` backlinks become sector factions with suggested SWN stats. `Campaign Starts/...` links are listed as hooks.

On the World Sheet, **Export Obsidian note** writes `<note name>.md`. It keeps your original frontmatter, adds `sim*` result properties, and the body links back to the system and factions.

## Code layout

| File | Role |
|---|---|
| `js/core.js` | Seeded RNG, 3D simplex noise, equirectangular sphere grid, heap, Dijkstra, procedural languages |
| `js/sim/tectonics.js` | Plate growth, Euler-pole motion, boundary classification and profiles, hotspots, ocean-floor age, craters |
| `js/sim/erosion.js` | Priority-flood, implicit stream-power incision, sediment routing and deposition, talus, glaciers |
| `js/surface.js` | True-colour satellite palette: ground, vegetation, alien pigments, water, ice, haze |
| `js/sim/climate.js` | 12-month insolation, thermal inertia, currents, 3-cell winds plus monsoons, moisture advection |
| `js/sim/hydrology.js` | Runoff, open and endorheic lakes, discharge, Strahler rivers, basins, ice |
| `js/sim/geology.js` | Bedrock lithology, USDA soil orders, ore and energy deposits |
| `js/sim/biomes.js` | Köppen–Geiger, Miami NPP, biomes, biosphere modifiers |
| `js/sim/civ.js` | Habitability, colonization, migration, cultures, polities, wars, the Scream, ruins, roads, factions |
| `js/sim/society.js` | Land use, food balance, output and demand by cargo type, GDP, polity stats, diplomacy, religions |
| `js/sim/hazards.js` | Earthquake, eruption, tsunami, flood, cyclone, drought, wildfire and landslide exposure; disasters; losses |
| `js/sim/transport.js` | Land, river, sea, air and orbital routes; ports; travel times; encounter odds; market reach |
| `js/sim/planet.js` | SWN → physics parameter mapping and the pipeline |
| `js/import.js` | Obsidian CSV import, field mapping, Obsidian note export |
| `js/swn.js` / `js/perilous.js` | Game tables |
| `js/economy.js` | Sector market simulation (Suns of Gold procedure, merchant houses, currencies, events) |
| `js/render.js`, `js/detail.js` | Map rendering; screen-resolution detail renderer |
| `js/sector.js`, `js/ui.js`, `js/econui.js` | Sector map; navigator, views, inspector, dossier and keyboard control; Markets view |

*Stars Without Number* © Kevin Crawford / Sine Nomine Publishing. *The Perilous Void* © Jason Lutes / Lampblack & Brimstone. *Suns of Gold* © Kevin Crawford / Sine Nomine Publishing; its trade procedure is implemented here as mechanics only. Tag names follow SWN. The cargo list, trouble entries and all descriptive text and the Perilous tables are original to this tool.
