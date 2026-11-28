# Without Number Worldmaker

A sector-to-surface worldbuilding tool for **Stars Without Number** and its sibling games. It reads your sector from an Obsidian vault, simulates any world in it from plate tectonics up to roads and trade, writes a full dossier, and builds settlements street by street. It also covers:

- a discovery-and-danger layer for **Perilous Void**-style exploration
- a month-by-month **Suns of Gold** sector economy
- settlements shaped by **Distant Lights**, **Worlds Without Number** and **Cities Without Number** assumptions

The planet simulations take their approach from **Gleba** and **Orogen**.

It is plain HTML and JavaScript: no build step, no dependencies, nothing to install beyond Python for the small local server. **It never writes to your vault.** Anything you want to keep leaves the app only when you copy or export it yourself.

---

## Contents

1. [Quick start](#quick-start)
2. [A tour of the interface](#a-tour-of-the-interface)
3. [Keyboard reference](#keyboard-reference)
4. [The Obsidian vault](#the-obsidian-vault)
5. [Sector](#sector)
6. [Sector economy (Suns of Gold)](#sector-economy-suns-of-gold)
7. [Surface: the world simulation](#surface-the-world-simulation)
8. [Dossier and exports](#dossier-and-exports)
9. [Settlements](#settlements)
10. [What is kept, and where](#what-is-kept-and-where)
11. [Tests](#tests)
12. [Code layout](#code-layout)
13. [Troubleshooting](#troubleshooting)
14. [Credits](#credits)

---

## Quick start

**You need:** Python 3.7 or later, and a current desktop browser with WebGL2 (Chrome, Edge or Firefox). Chrome or Edge is needed only if you open the vault through the browser instead of through `serve.py`.

```
python serve.py
```

Then open **http://localhost:8765**.

```
python serve.py 8800                          # another port
python serve.py --vault "D:\Vaults\My Vault"  # another vault (or set WM_VAULT, or put the path in vault.local)
```

The server listens on this machine only. It serves the app with caching switched off, so edits show at once, and it gives the page a read-only view of the vault.

Opening `index.html` directly also works. Without the server, use **Choose folder…** in the Sector rail to give the browser read access to the vault, or work from a generated sector.

### A first session

1. The **Sector** view opens on your vault's sector. A light in the top bar reads *vault linked*; if it reads *generated*, the vault was not found (see [Troubleshooting](#troubleshooting)).
2. Pick a world in the navigator on the left, or press <kbd>K</kbd> and type its name.
3. Press <kbd>S</kbd> to simulate it. A full-detail world takes a few seconds; a line under the top bar shows progress from any view.
4. Explore the **Surface** map: step through layers with <kbd>[</kbd> <kbd>]</kbd>, and hover or click for the inspector.
5. Open the **Dossier** (<kbd>3</kbd>) for the write-up, and export it if you want it in Obsidian.
6. Open **Settlements** (<kbd>4</kbd>), choose **New on *world***, then **Generate**, and look at its **Map**.

---

## A tour of the interface

The app is a single terminal-style workspace in three columns.

- **Navigator (left rail).** It lists every system and world and stays put whichever view is open.
  - Search it with <kbd>/</kbd>: names, hexes, tags, tech levels, atmospheres and trade classes.
  - Move with the arrow keys and open with Enter. Shift+Enter or a double-click also simulates.
  - Below it sit the controls for the current view: sector and vault on the Sector view; world parameters and the settlements (with their generation controls) on the Surface view.
- **Centre.** The current view: Sector map, Surface map, Dossier, or Manual. Settlements live on the Surface map: there is no separate settlement view.
- **Inspector (right).** Details of whatever is selected: a hex, a system, a map cell, a settlement property, a person or a building.
- **Top bar.** The views, breadcrumbs (sector › system › world › location), the vault light, the **Commands** button, scanlines (≡) and phosphor colour (◐).
- **Status line (bottom).** Reads out whatever the cursor is over.

Three phosphor colours (amber, green, ice) cycle with <kbd>T</kbd>. Scanlines toggle with <kbd>C</kbd>.

### Getting around quickly

- **Command palette** (<kbd>Ctrl K</kbd> or <kbd>K</kbd>). Type part of anything and press Enter. It finds:
  - views, systems and worlds
  - settlements and their pages
  - settlement map fills, presets and scales
  - surface layers and dossier sections
  - any named button, such as *Generate sector* or *Simulate world*

  Titles match by letters in order, favouring word starts. Descriptions match whole words, so typing a tag or a system name finds its worlds. With the box empty, your recent picks come first.
- **Key sheet** (<kbd>?</kbd>) lists every shortcut.
- **Panels:**
  - Drag the edge of the navigator or the inspector to resize it; the width is remembered, and double-clicking the edge resets it.
  - <kbd>N</kbd> and <kbd>I</kbd>, or the small tabs on the map's edges, hide either panel so the map gets the whole width.
  - Inspector section headings stay pinned while you scroll.
- **Feedback:**
  - Results ("Generated…", "Simulated…") and faults appear as toasts in the corner; click one to dismiss it.
  - Plain notes stay in the top bar.
  - The vault light shows whether the sector came from your notes or was generated; click it for the vault controls.
- **Motion:**
  - Views slide in, panel contents rise in order, opened sections unfold, and headline figures count up to their exact value.
  - A short boot sequence plays once per browser session; any key skips it.
  - Everything stops for your system's reduced-motion setting, or when you choose *Turn motion off* in the palette.

Worlds you have simulated stay in memory, so switching between them is instant: the last four, or three at full detail. You can keep browsing while a world simulates; the result is filed under the world you started it on.

### Narrow screens

Below 1000 px the columns stack: navigator, then the view, then the inspector. The tab row scrolls sideways. The maps are built for a mouse (drag to pan, wheel to zoom), so a phone is fine for reading but awkward for map work.

---

## Keyboard reference

| Key | Action |
|---|---|
| <kbd>Ctrl K</kbd> or <kbd>K</kbd> | Command palette |
| <kbd>?</kbd> | Key sheet |
| <kbd>1</kbd>–<kbd>4</kbd> | Sector, Surface, Dossier, Manual |
| <kbd>/</kbd> | Search the navigator |
| <kbd>↑</kbd> <kbd>↓</kbd> <kbd>Enter</kbd> | Move through the navigator and open (Shift+Enter also simulates) |
| <kbd>S</kbd> | Simulate the current world |
| <kbd>M</kbd> | Cycle the sector map's market layer |
| <kbd>[</kbd> <kbd>]</kbd> | Previous or next surface layer |
| <kbd>G</kbd> | Flat map or globe |
| <kbd>N</kbd> / <kbd>I</kbd> | Hide or show the navigator / the inspector |
| <kbd>T</kbd> | Cycle phosphor colour |
| <kbd>C</kbd> | Toggle scanlines |
| <kbd>Esc</kbd> | Close a dialog, clear the search or the map selection |

Single-letter keys do nothing while you are typing in a field.

---

## The Obsidian vault

The vault is the app's data source. There is no export step: the app reads the notes directly and shows them as the sector.

### How it is read

`serve.py` gives the page a **read-only** API:

- `GET /api/vault/info`: vault name, note count, change stamp
- `GET /api/vault/stamp`: the change stamp only
- `GET /api/vault/bundle`: the notes themselves

Safeguards:

- It reads only `.md` files below the vault root, in the folders the app uses: Systems, Factions, Campaign Starts, Megacorps, Timeline, NPCs and Settlements.
- Folder names are checked so no request can leave the vault, and links that point outside it are not followed.
- It skips `.obsidian`, `.git`, `.trash` and notes over 600 KB.
- It never writes to the vault.

The vault path comes from `--vault`, then the `WM_VAULT` environment variable, then the default set in `serve.py`.

Without the server, **Choose folder…** asks the browser for read access to the vault folder (Chrome and Edge).

### What it reads

These are the conventions your own map scripts use:

- **System notes:**
  - `Type: System`, with a quoted four-digit `sectorHex`.
  - Black holes (`Type: Black Hole`, or the tag `Black_Hole`) are drawn on the map.
  - A `routes:` list replaces the generated spike lanes and colours them by type. Entries are links, or `{to, type}` with Spike, Trade, Military or Smuggler.
- **Planet notes:**
  - `Type: Planet`, with a `worldSystem` link. Each becomes a world of its system.
  - The SWN fields, world tags, trade data and the Bases formulas (cargo, BP, average region population) are read.
  - An optional `worldPlanetfall` (or `worldColonised`) year sets when the world was first settled. See [Colonisation history](#colonisation-history).
  - The note's prose, with the dataview machinery stripped, shows under *Sector record*.
- **Faction notes:** their own SWN stats, tags, goal, assets, homeworld and bases of influence. Any stat a note lacks is generated and marked as such.
- **Megacorps:** a `**HQ:** [[System]]` line puts the corporation on that system.
- **Campaign Starts:** a planet link makes a hook on that world.
- **Timeline** and **NPCs:** shown in the *Vault notes* panel.
- **Settlement notes** (`Type: Settlement`): see [Settlements](#settlements).
- **Wikilinks** anywhere count as backlinks, as in Obsidian.

### Live reload and data checks

With **Reload when notes change** ticked, the page checks the vault's change stamp every few seconds. When you save a note in Obsidian, the sector reloads. Worlds whose notes did not change keep their simulations, and your selection stays put.

A *Data check* list reports notes that cannot be placed, such as a bad or duplicate hex, or a Planet note with no matching System.

### Importing a CSV instead

**Import** (Sector rail) loads a CSV export of an Obsidian Bases table, one row per world note. **Load Obsidian example** loads `examples/Sector Summary.csv`. **Import** also takes a sector JSON saved with **Export**.

- **Systems:** rows are grouped by `worldSystem` and placed by `sectorHex` (CCRR).
- **SWN fields:** `worldAtmo`, `worldClimate`, `worldBio`, `worldPop` and `TL`. `worldTags` become world tags.
- **Physical parameters:**
  - `worldSize` or `worldDiameter` give the radius.
  - `worldWater` or `worldWater%` give the land fraction, or no oceans.
  - `worldAtmoDens` gives the pressure.
  - `worldType` (Volcanic, Arid, Arboreal, Metallic, Barren, Frozen) and `worldResources` (deposit richness) are read too.
  - `isMoon` gives a long day.
- **History:**
  - The exact `worldPop` is used.
  - `worldRegionCount` sets the number of major cities.
  - `worldPlanetfall` (or `worldColonised`), if present, is the planetfall year.
  - If the world's tags do not divide it, `sociPolSystem` becomes the single present-day government.
- **Factions:** `Factions/...` backlinks become sector factions with suggested SWN stats. `Campaign Starts/...` links are listed as hooks.

---

## Sector

When there is no vault, or you choose **Generate sector**, the app rolls an 8 × 10 SWN sector of 21–30 systems from the seed.

- **Worlds:** each is rolled on the SWN 2d6 tables (atmosphere, temperature, biosphere, population, tech level) and gets two world tags.
- **Spike lanes:** they carry perilous-passage events. Untick *Spike lanes* to leave them out.
- **Sector factions:** Force, Cunning and Wealth, HP, goals and assets.

Pick a system in the navigator or click a hex. The inspector shows each of its worlds with its profile, tags, market and buttons to simulate or re-roll.

The map key reads by atmosphere: breathable, thick, airless or thin, inert gas, corrosive, invasive, and corrosive plus invasive. Rings mark simulated worlds.

---

## Sector economy (Suns of Gold)

A month-by-month market simulates trade across the whole sector. It lives inside the Sector and Surface views.

### Where you see it

- **Sector map layers:** *Systems* (the default), *Trade class*, *Friction*, *Balance* and *Exchange*; cycle them with <kbd>M</kbd>.
  - The market layers draw lane traffic by value, ships coloured by house, a ring per world, and a mark on worlds with an active market event.
  - Hovering a system reads out its worlds' markets.
- **Economy (Sector rail):** sector GDP, lane trade, ships, reference currency and the date. Buttons advance one month, six months or a year. Merchant houses and free traders are listed here.
- **World markets:** every world card in the system panel, and the world overview in the Surface view, has a collapsible *Market* block:
  - trade profile and price modifiers
  - the d10 trade table with live prices and trends
  - goods in demand
  - the d6 trouble table
  - the trade desk
  - recent news

  With no system selected, the panel lists the busiest lanes and every world's market.
- **News log:** a collapsible log under the sector map.

### How it works

- **Trade profiles:**
  - Each world gets a trade class (Agricultural, Alien, Cosmopolitan, Decadent, Industrial, Primitive, Savage, Tyrannical), with its cargo price modifiers, trade tags, Friction and a trouble threshold.
  - Its monthly purchase quota is 1 t per 5,000 inhabitants.
  - Imported `tradeClass`, `tradeTags` and `worldTradeFric` values are used when present.
- **Tables:** a d10 trade table drawn from an original list of 55 cargoes, and a d6 trouble table for the world's class.
- **Production and demand:** taken from the planet simulation for simulated worlds, otherwise from a survey estimate built from the SWN profile. Simulate a world and its market updates.
- **Monthly markets:**
  - Stocks fill from production and drain through consumption and trade.
  - Scarcity shifts the effective price modifiers.
  - Large lots move thin markets: buying drives the price up, dumping drives it down.
- **Merchant houses and free traders:**
  - They fly ships (capacity and drive rating) along spike lanes, choosing routes by expected profit per week after Friction, crew pay (100 cr per crewman-day), fuel and risk.
  - Each deal rolls the real 3d6 and the 1d10 trouble.
  - Houses pay dividends, commission new hulls and open headquarters.
- **Events:** harvests, blights, strikes, plagues, new lodes, crackdowns, border wars, pirate raids, luxury crazes, pretech finds and colony drives.
- **Currencies:** each world's currency has a backing that suits the world, and its exchange rate floats with the trade balance.
- **Trade desk:** a GM tool that rolls the Suns of Gold procedure for any cargo on any world, showing the dice, Friction, modifiers, the sales-chart result and any trouble.
- **Market reach:** the share of a world's people within reach of a starport scales its purchase quota and adds Friction.
- **Export:** the sector trade survey exports as Markdown.

---

## Surface: the world simulation

Choose a world and press **Simulate world** (<kbd>S</kbd>).

### The world form (Surface rail)

- **SWN profile:** atmosphere, temperature, biosphere, population, tech level, world tags and Worlds Without Number tags, plus *Tidally locked*.
- **Physical simulation:**
  - **Resolution:** 256 × 128 draft up to 768 × 384 full detail (the default); 1024 × 512 ultra takes about a minute.
  - Radius.
  - *Since planetfall (years)*: set per world (see [Colonisation history](#colonisation-history)); a value typed here overrides it.
  - Tectonic plates, plate speed, land fraction, axial tilt, day length and eccentricity.
  - Erosion iterations and strength, and river density.
  - The present year (default 3200).
  - *Couple erosion ⇄ climate*.

### The pipeline

1. **Plate tectonics:**
   - Plates grow from seeds over a noisy, anisotropic distance field, and each rotates about its own Euler pole. Crust is continental or oceanic.
   - Boundaries are classified from relative motion (collision orogens, trenches, continental and island arcs, mid-ocean ridges, rifts, transform faults), each with its own elevation profile.
   - Ocean depth follows a spreading-age model (depth ∝ √age).
   - Hotspots leave island chains, and old cratons keep worn mountain belts.
2. **Landscape evolution:**
   - Priority-flood depression routing feeds implicit stream-power incision (Braun & Willett).
   - Sediment is carried to alluvial plains, basins and the shelf.
   - Talus relaxation and glacial scouring finish the pass.
   - Erosion can be coupled to the climate, so rain-weighted drainage area drives a second pass.
3. **Climate:**
   - Twelve months of insolation from tilt and eccentricity, or a substellar point when tidally locked.
   - Land/ocean thermal inertia, continentality, lapse rate, ice-albedo feedback, and heat transport scaled by pressure.
   - Cold and warm boundary currents.
   - A three-cell circulation with a migrating ITCZ, plus thermal monsoons, drives moisture advection: evaporation, orographic lift, convergence rain and rain shadows.
4. **Hydrology:**
   - Runoff from rainfall and evapotranspiration.
   - Open and endorheic lakes, including salt lakes and salt flats.
   - Rivers routed by discharge and given Strahler orders.
   - Drainage basins, sea ice and ice sheets.
5. **Geology:**
   - Bedrock lithology from tectonic setting.
   - USDA-style soil orders from climate, parent rock and relief.
   - Ore and energy deposits placed by setting: porphyry copper at arcs, banded iron and diamonds in cratons, coal and oil in basins, bauxite on laterites, and so on.
6. **Biomes:** see [Climate and biomes](#climate-and-biomes). The SWN biosphere then modifies them: barren regolith, microbial mats, degraded remnants, or alien pigments.
7. **Natural hazards:** eight exposure fields. See [Natural hazards](#natural-hazards).
8. **Colonisation history:** from planetfall to the present. See [Colonisation history](#colonisation-history).
9. **Society and economy:** land use, production, GDP, polities, religions.
10. **Transport:** the route network over land, water, air and orbit.
11. **Validation:** every world is checked and repaired. See [Reliability](#reliability).

### Colonisation history

Every world in the sector was settled from outside by humans (alien worlds aside, where an alien civilisation rose long before). Settlement starts from one definitive origin and spreads over the world's development cycle.

- **Planetfall** comes first: one landing, by a patron for a purpose (Distant Lights: a mine, a depot, a refuge, a garrison...), founds the first colony. The history log marks it `PLANETFALL`.
- **The survey.** The first colony's surveyors map the world for the other sites. Each is founded as a charter colony from planetfall, mostly by the same patron, with part of its founding party drawn from the first colony and a culture descended from the first colony's. A purpose the patron would not pursue goes to another party, licensed through the planetfall port.
- **Staggered founding.** The survey sites open over roughly the first half of the history: the nearer and better sites in the first decades, the far side of the world generations later (by distance from planetfall, with the luck of the survey). After that, pioneers, migration and daughter colonies fill the land between.
- **When planetfall was.** The sector was opened about three centuries ago, but not every world at once. A planet note's `worldPlanetfall` (or `worldColonised`) year is used where it is given. Otherwise the date follows from the world: about 300 years ago for a populous world, later for small outposts and hostile worlds, with a deterministic spread per world (`WM.Planet.planetfallYears`). Across the sample sector this runs from 150 to 355 years.
- Towns inherit their founding year from the simulation. A settlement generated on its own is never older than its world's planetfall.
- The world's summary names the planetfall colony, how many sites the survey opened and when the last one was founded.

### The map

The **Surface** map has 25 layers:

> Satellite (true colour) · Elevation / bathymetry · Tectonic plates & boundaries · Crust type & age · Volcanism & orogeny · Temperature · Precipitation · Sea-surface temperature anomaly · Tropical cyclone exposure · Natural hazard exposure · Dominant natural hazard · Köppen climate · Holdridge life zones · Biomes · Net primary productivity · Bedrock geology · Soil orders · Soil fertility · Habitability · Population density · Political · Land use · Travel time to starport · Cultures · Radiation (if any)

Controls:

- A **month** slider (or *Annual*) for the seasonal layers.
- **Globe** for a rotatable globe instead of the flat map.
- **Reset view**, and **PNG** to save the current view.
- **Overlays:** rivers, cities, roads, sea lanes, air links, ports, passes and crossings, borders, labels, wind, ocean currents, deposits, ruins and landmarks, Perilous and WWN sites, latitude and longitude, and a hexcrawl grid.

Hover or click a place to inspect it. The world overview carries the market, the trade desk, hazards and a route planner, and links to the system's other worlds and its spike-lane neighbours.

**Projection.** The flat map has no fixed projection: it is re-projected for wherever you look (`render.js`, `flatK`).

- The sphere is turned about the east–west axis through the view centre's meridian, then drawn as plate carrée centred on that meridian.
- With the whole world in view the turn is zero: the familiar equirectangular world map.
- Zoomed in, the turn follows the view centre's latitude, which puts the centre on the turned equator, where plate carrée has no distortion. The scale error grows only with the square of the distance from the centre (about 0.4% at 5°).
- The turn eases between the two with the zoom. So zooming in anywhere, the poles included, ends in a true local view: a town's map is drawn at its true shape and size wherever it stands.
- Dragging keeps the point you grabbed under the cursor, and the wheel keeps the point under the cursor still, whatever the projection does around them. Resizing a panel keeps the view's centre and scale.

**Map detail.** The map is re-rendered at screen resolution whenever the view settles, by a WebGL2 renderer with a tile cache, or by a CPU fallback.

- There is one ground model. `WM.Terrain` (`js/terrain.js`) is the CPU twin of the GPU shader, and it serves three uses:
  - The CPU fallback and the world-sheet snapshots draw it, at the pixel's scale.
  - Rivers and roads are placed on it.
  - Towns stand on it.

  So the coasts, hills and valleys fall in the same place with or without WebGL2, and under every town. Categorical colours are picked by the same warped cell lookup (`WM.Terrain.cellOf`) everywhere.

- Elevation is refined with fractal detail scaled to the zoom. On the flat map the view zooms in to street level on any world, whatever its size: the deepest zoom is about 8 cm of ground to a screen pixel, and the tile pyramid goes as deep as the world needs for that (13 to 22 levels). The globe stops at 4096×.
- Deep tiles stay sharp because positions are worked out as offsets from each tile's centre, and the view's position as an offset from its centre, with everything absolute done in double precision on the CPU.
- **1:1 scale.** Close in, everything is drawn at its true width: rivers by their discharge, roads by class and tech level (the town plans' own widths), streets, buildings and plots. A symbolic width (by river order or road class) is used only far out, where nothing would otherwise be a pixel wide. A town's dot gives way to its own map once that map is a few dozen pixels across.
- Coastlines, borders and categorical layers are domain-warped.
- Rivers and roads are drawn as splines, and hillshading is per pixel.
- Zooming in sharpens the map instead of pixelating it.

**Landforms.** Zoomed in, the ground between simulation cells is shaped by its kind:

- **Hills:** rolling swells cut by branching drainage valleys.
- **Mountains:** ridged crests, with banded alpine rock above the treeline.
- **Canyon country:** slot canyons with rims, stepped mesas and red and buff strata.
- **Swamps:** standing pools, meandering channels and muddy rims.
- **Tundra:** patterned-ground polygons, hummocks and thaw ponds.
- **Deserts:** dune fields whose crests curve, merge and fork.
- **Volcanic ground:** darkened basalt.

**Satellite view.** The true-colour layer is built from the simulations, not from biome swatches:

- **Ground:** bare-ground colour comes from bedrock and soil, with sand seas, salt flats, badlands and fresh lava.
- **Vegetation:** cover follows productivity, and its tone follows the vegetation type. It dims in cold or dry months, so the month slider shows the seasons turning.
- **Water and ice:** oceans darken with depth, turn turquoise over warm shallows and grey toward cold seas, and bloom with plankton. Snow, glaciers and pack ice come and go by month.
- **Biospheres:**
  - Terran-compatible life is green, and hybrid worlds are a patchwork.
  - Immiscible worlds take an alien pigment chosen for their star: violets, maroons and near-black under dim red suns; crimsons and teals under yellow ones; scarlets, golds and silvers under hot white stars.
  - Microbial worlds show rust-coloured mats, and dead worlds show bare rock. Colonists' terran crops show as green fields on alien worlds.
- **Sky:** the atmosphere adds haze, and the star tints the light. The legend names the pigments used.

**Towns on the map** (`atlas.js`, `paint.js`). The surface map and the settlements are one map. Every settlement on the land is laid out on a frame of the planet's surface (`field.js`, `WM.Field.frame`: 150 × 100 cells around the place it stands, true to scale) and built on the ground the surface draws: its coast, rivers, relief, marsh pools and roads are the surface's own. Zooming in on a town goes from its dot down to its lots and buildings without changing views.

- **Where a town stands.** A planet town stands on its *site*: the dry ground nearest its cell's centre with room for its built-up area (`WM.Field.dryPoint`). A coastal cell can be mostly sea once its coast is drawn in detail, so the town moves onto the land, and the planet's roads, the town's own map and the surface all use that one site.
- **The town as it stands** (blocks, buildings, fields, roads, bridges, walls, rail) is painted into the surface map's terrain tiles as each tile is made. Each tile maps town cells to its texels by an affine map taken at the tile's centre, and the town painter (`paint.js`) draws through it. So the town is shaded by the terrain, cached and zoomed like the rest of the surface. Built ground gets softer hillshade and no bare-rock colouring.
- **Far out,** where a town's cells are smaller than a texel, the tiles show its built-up area and main roads. The full plan (`plan.js`) is made in the background once a tile needs it, and the tiles over the town are then made again.
- **Close in,** each block's lots and buildings are laid out in the background the first time a tile shows it (about 10 ms of work at a time), and the tiles over that block are then made again. A tile is painted only with what reaches into it (padding in metres, not cells), so street level costs much the same in a city of a hundred million as in a village.
- **The marks** (the chosen data fill, district boundaries, places, facilities, labels, the selection) are drawn over the map each frame for the settlement that is open, since they follow what you pick.
- The procedural town the renderer would otherwise draw from the simulation alone stops where a town has its own map, so there is only one town in each place. The planet's land roads and rail stop at a mapped town's frame, where the town's own streets take over.
- **Neighbours and sprawl.** A town knows the planet's other towns: one whose built area reaches into its frame is part of its ground, and the region lists the planet's towns around it with their distance and bearing.
- Without WebGL2 there are no tiles; the town is drawn over the CPU map through the same painter instead.

## Settlements

Settlements are part of the **Surface** view (<kbd>2</kbd>). The generator builds them on any world: their founding, power, economy, people, problems and history, and the town itself, street by street, on the planet's surface.

- The **Settlements** list and the generation controls sit in the rail under the world's parameters.
- **Open** a settlement from the list, or click a town on the map (once its map is a couple of dozen pixels across). The map centres on it, a bar of its pages appears above the map, and the inspector on the right shows it in place of the surface's cell inspector.
- Its **Map** page is the surface map itself, with the town's view, fill, layers and timeline in a panel over it. Its other pages open as a sheet over the map.
- Click inside the open town to inspect a district, block, building, gate, place or facility. Click another town to open it. Click anywhere else, press <kbd>Esc</kbd> or ✕ to close it and inspect the surface again.

### Where values come from

Every value has a source, shown as a badge, and clicking it in the inspector says why. In order of precedence:

1. **Session edits** you make in the app.
2. **The settlement note** (`Type: Settlement`): its own `settlement…` properties.
3. **Inherited:** from the linked planet, system and faction notes (tech level, tags, factions, climate…).
4. **Derived** from other values (age from the founding year, for example).
5. **Generated** from the seed. Each section has its own random stream, so regenerating one leaves the others alone.

Properties listed in `settlementLockedProperties` are never regenerated. The *Checks* panel reports conflicts, values that cannot all be true, and missing data.

### Starting one

- **Settlement notes** in the vault appear in the rail. Pick one to open it.
- **New on *world*** starts a session-only settlement on the world selected in the navigator.
- **Towns of *world*:** every town the planet simulation founded becomes a settlement of its own, listed in a folding group under the world. It inherits its name, population, founding year, the planet's present year and its facilities (walls, temple, market, docks, school, hospital, factory, granary, starport) from the simulation, badged *Inherited*. Its class follows that population. Your edits still win.
  - Their maps are made in the background as soon as the planet is simulated, the towns nearest the view first; the group shows *mapping n/m* meanwhile.
  - A town already claimed by a settlement note, or a session settlement with the same name on the same world, is not doubled.
  - The overview's *On the planet* row gives the map's extent in km, the planet roads through the town, and **Show on the surface map**, which centres the map on the town.

### Generation controls (rail)

- **Profile:** which Without Number assumptions apply.

  | Profile | For |
  |---|---|
  | SWN Planetary Settlement | A settlement on an inhabited world, shaped by planet, tech level, tags, trade and factions |
  | Distant Lights Frontier Outpost | A remote, sponsor-dependent installation or young colony: operations, supply, staff and mood |
  | WWN Regional Community | A low-tech community with its villages and fields: community and court tags, tribute, lords |
  | CWN Urban / Cyberpunk City | A dense city divided between corporations, gangs, private security and informal economies |
  | Hybrid Custom | Tick the modules you want: trade, hinterland, community tags, court tags, corporate power, outpost logistics, outpost mood |

  *Automatic* picks one from the world.
- **Mode:**
  - **Quick:** profile and seed only; the class, site and other choices are ignored.
  - **Guided:** also uses the main choices below it: class, founding reason, population, status, mood, government, site, origin, and required or excluded features.
  - **Custom:** additionally lets you edit any property in the *Data* page.
- **Seed:** ⟳ draws a new one.
- **History:** *Automatic*, *None*, *Timeline* (major events only), or a stepped simulation (*Decadal*, *Five Years*, *Annual*).
- **Generate**, **Undo**, **Redo**, and **Reset** (drops every session change and regenerates from the note).
- **Copy out:** **YAML** (frontmatter for a settlement note), **YAML + sources** (with a comment on each line saying where the value came from), and **Markdown** (a readable write-up).

**Classes** run from temporary and work camps through hamlets, villages, towns and cities to metropolises, megacities and arcologies. They also include orbital, asteroid or moon, subterranean and floating settlements, with ring, tunnel and platform layouts, and domes on airless worlds. The class sets the population band and the **detail tier** (0–4). Higher tiers get more districts, neighbourhoods, facilities and people.

### Pages

- **Overview:** the stat block, why it exists, character, tags, site, infrastructure, hinterland and outlook.
- **Map:** the surface map, centred on the town, with its controls: view presets, Plan or Grid drawing, the data fill, layers, the timeline (drag or ▶ to watch it grow), Centre, the session edits (move a district, add a landmark), *Keep this map* and site preferences. A settlement with a special form (a ring, a tower, a tunnel, a platform) has nothing on the surface to stand on, so its Map page shows a schematic of its own, drawn by the same painter.
- **Places:**
  - districts, neighbourhoods and named places
  - utilities and their points of failure
  - the surrounding region
- **Community:** people, groups, factions and NPCs.
- **Economy:** livelihoods, trade, imports and exports, and dependencies.
- **History:** the events table (editable, see below) and the population curve.
- **Campaign:** problems, friends, enemies, complications, rumours, secrets and opportunities.
- **Data:** every property with its source; in Custom mode, editable.

Each section has a regenerate button that re-runs only that stage.

### The map

A settlement on the land needs its planet: until the planet has been simulated in this session its map waits (the checks say so), and it is built as soon as the planet is. The map is a 150 × 100 frame of the planet's surface (`map.js`), simulated in this order:

1. **Terrain:** the surface's own ground on the frame (`WM.Field.survey`): the detailed elevation, the coast, the rivers and their channels, marsh pools, lakes, the planet's roads, and the built areas of neighbouring towns. Map-feature directives such as `River`, `Coast`, `Hills` or `Forest` are site preferences on a planet: they choose where the town stands, not what the ground is.
2. **Water:** rivers that run downhill, and their floodplains.
3. **Hazards:** flood, landslide, surge, fire and crevasse.
4. **Founding point**, then the exit roads and growth. A coastal or island site, or a town with a water port, is founded at its harbour, so the town is built down to the shore.
5. **Districts**, sited by type: industry downwind and downstream, docks on navigable water.
6. **Roads, streets and rail:** bridges are limited to spans the tech level can build.
7. **Walls and gates**, then **fields** sized from the food share.
8. **Facilities**, kept off hazardous ground where possible.
9. **Built dates and decay**, from the population history.

**The town's life** (`life.js`):

- **Planet anchoring:**
  - When the planet has been simulated in this session, the settlement stands on a real cell of it.
  - The place is chosen in this order: `settlementMapLocation` (for example `12.50000°N 40.20000°W`), then a simulated city with the same name, then the best cell for its founding reason and site preferences.
  - Within that cell the town stands on dry ground with room for its built-up area. A town founded on the water looks for it: a river site starts from the nearest river the surface draws, a port or coastal site needs the sea within its built radius, and a site that wants both looks for a river mouth. A cell whose detailed ground is all sea gives way to the nearest dry land cell.
  - The location is written out to five decimals of a degree (about a metre), so a note made from the copy-out stands the town in exactly the same place.
  - That cell's climate, hazards, wind and ore come from the planet, and its ground is the surface's own.
  - The exit roads follow the planet's own land routes out of that cell, in their true directions, and are named for the town each one leads to (*Ngoakax Highway*, *Harrowgate Road*). Unrouted exits are only added for a town the planet gives no roads.
- **Chronicle:**
  - The town grows decade by decade along its population curve.
  - History events and map-born disasters (fire, flood, storm surge, earthquake, landslide, wildfire, war, raids) wreck real blocks, which are rebuilt or left empty.
  - Floods can lead to levees.
  - Walls are dated, and once outgrown they may come down for a boulevard.
- **Traffic:** trips from every home to work, market and worship are routed over the streets, and trade comes in by the roads out. The busiest lanes become through-streets.
- **Streets and places:**
  - Every street is named from its ground, destination, facilities or the local language.
  - Taverns, shops, shrines, squares, houses, baths and dens are sited by footfall, district and wealth, each with an address.
  - NPCs get workplaces and homes.
- **Borders and standing:**
  - Where rival powers' districts meet, the border is tense or contested, with checkpoints on the roads across it.
  - Block wealth comes from height, nuisance downwind of industry, floodplain, age and heritage. That gives each district a standing and a trend.
- **Blocks and architecture:**
  - Blocks divide into lots with a use, height and material.
  - Materials follow the tech level when the block was built, the climate and the local timber or stone. Blocks rebuilt after a fire avoid flammable stuff.

**Neighbourhoods, services and the region** (`works.js`):

- **Neighbourhoods:**
  - Towns and cities (detail tier 3 and up) split each district into neighbourhoods; some reach a little way into a second district.
  - Each gets its residents, area, wealth and standing, empty share, institutions and facilities, and places.
  - It also gets its openness to strangers, and a current issue drawn from what is actually happening there.
  - Relations with the neighbourhoods next to it: feuds, looks down on, resents, intermarries with, trades with.
  - Villages and small towns have none, so their Neighbourhoods view and fill are not offered.
- **Utilities and dependencies:**
  - Water, drainage, power, communications and, under a dome, air run as networks from their sources along the streets.
  - Reach and maturity follow the tech level. A low-tech town uses wells and the river and has no grid. A TL4 city's mains reach almost every lived-in block except informal and slum districts.
  - Every source lists who depends on it and what happens if it fails, and the Places page lists the single points of failure.
- **Place details and floor plans:**
  - Every tavern, shop, shrine, house and facility has a purpose, an access rule, a notable feature, something happening now, a controlling faction and its people.
  - The inspector draws a floor plan with rooms suited to the building, one per storey (cellars and upper floors included). The street side is at the bottom and the way in is marked. Plans are deterministic.
- **The region:**
  - The **Region** scale shows the country around the settlement. It includes the planet's real cities and ruins (when it has been simulated), a regional capital, rival towns, garrisons, shrines and hinterland villages suited to the world (mining camps and sealed outstations where the air is bad).
  - Forest, hills, sea, marsh and river are drawn, with routes by type.
  - Off-world ties are listed under "Beyond this world".
  - The places are written out as the derived `settlementNeighbours`.

**The city plan** (`plan.js`):

The map is drawn as a town plan by default. The approach follows Oleg Dolya's (watabou) [Medieval Fantasy City Generator](https://watabou.github.io/city-generator), but here it is bound to the simulation. The roads, districts, walls, density, wealth and dates come from the simulated map, and the plan draws them out; it never replaces them. Where the plan has to decide something, the Without Number systems decide it first:
- the tech level (TL0–4) sets road widths and surfaces, wall kinds, storeys, floor space per person, buildable slope and pier construction
- the settlement class and tier decide whether there is a civic square or park planning
- the district types, security and controlling factions from the settlement tables set block uses, enclaves and who keeps them
- the facilities place the market, temple, citadel and town hall
The plan's own rules, such as the geometry, the land-value scoring and the infill timing, are application rules layered under those.

**Design: one plan, built in layers.** A town is planned the way towns are made: ground first, then ways across it, then the blocks the ways enclose, then what each block is used for, then lots and buildings. Each layer reads only the ones beneath it.
1. **Fields:** the ground (height, slope, water) and the built area as smooth regions, not grid squares.
2. **Network:** one planar street graph. Its skeleton is the simulation's roads, the wall and the town's edge. Local streets grow from it, and every crossing is a junction.
3. **Blocks:** the spaces the network encloses. A block is bounded by real streets, so its edges are the streets you see.
4. **Use:** each block takes a use (market, temple close, citadel, park, gate block, residential and so on) from its district, facilities and land value.
5. **Lots and buildings:** each block is cut into lots and built up over the years.

Voronoi is used only where it fits, for the farm parcels beyond the town. The streets and blocks come from the network, never from a Voronoi diagram.

- **The ground** (`ground.js`): the plan reads the simulated grid as a continuous surface, so the town sits on terrain rather than over squares.
  - Elevation is taken between cell centres, with its slope, the way it falls and a hillshade lit from the north-west. The ground is drawn at four pixels to the cell, its colours and relief blended between the cells.
  - The sea and lakes are smooth shorelines, traced by marching squares over a softened water mask and rounded, with shallows along the shore. Marsh is traced the same way. Rivers and streams are smoothed centre lines at their simulated width.
  - Contours are traced and smoothed at an interval chosen from the relief, with every fifth one an index contour labelled with its height when zoomed in.
  - Nothing is built past the smoothed shore. The blocks, lots, piers and tests all use the same shoreline that is drawn.
- **Roads that grow:**
  - Each simulated road is straightened where it only stepped between cells, then rounded, while staying on its route (the tests check it stays within about a cell). Bridges run straight between their abutments, and a road's ends join the roads it meets.
  - Every point of a road carries the year it was made. A street exists from the year the first block beside it was built, and grows out from its older end as the town builds along it. A main road is a country road from the founding and becomes a town street where and when the town reaches it.
  - On the timeline, streets extend year by year, and main roads change from country road to street as the town arrives. A bridge appears in its year, with a ford or ferry drawn before it.
  - Surfaces follow the tech level: dirt and packed earth (TL0–1), setts and cobbles (TL2), asphalt with pavements and lane markings (TL3), and composite (TL4). Country roads stay narrower and rougher.
  - The local streets and lanes (the town's own network beyond the simulated roads) are paved with the same surface.
- **The street network:**
  - Local streets grow off the simulated roads generation by generation, at a spacing set by the tech level (about 62 m at TL0 to 160 m at TL4), closer where the town is dense and wider where it is rich.
  - **Character comes from the settlement's layout.** A planned layout ('Planned grid around a core') grows straight cross streets, alternating long and short blocks. An organic layout at TL2 and below, and the old core of any town, grows streets that wander and bend to the ground.
  - **Streets follow the terrain.** Each street holds a grade a cart can climb (about 1 in 7 at TL0 down to 1 in 12 at TL3–4), turning across the slope where the ground is steeper. Where no cart can climb, people still need a way up, so a **stepped lane** goes straight up the slope. It is drawn with the stairs symbol of bars across the way.
  - A street ends where it meets another street, the town's edge, water or ground too steep to build on. A street that stops short of the next one is carried on to meet it, so few true dead ends are left.
  - Any block still too big for its place is opened up by lanes grown in from its own street sides, square to them.
  - **Inner streets.** A block larger than the true street spacing allows (a great city's, whose town-wide streets are only as fine as its 150 × 100 map, or one on ground the street growth could not climb) is laid out with its own streets first: cut in two across its length again and again until each piece is a block of the true size, with a street of true width between the pieces. On a hillside the long streets follow the contours and the short ones climb, stepped where a cart could not.
  - **Great blocks.** A block of many blocks' size (some square kilometres between a great city's main roads) is first cut into parts of several blocks each. Each part (id `block.part`, such as `12.3`) is laid out when it is first drawn or asked for. Temple closes, citadels, civic squares, markets and parks are never split.
  - Every street carries the year it was cut, from the blocks it serves, so the timeline shows the network growing outward.
- **Blocks:**
  - The blocks are the spaces the street network encloses. The inspector names the streets that bound each one.
  - The fields beyond the town are cut into Voronoi parcels (about 230–420 m by tech level).
  - Each block takes its use from its district and standing: merchants', craftsmen's, patrician, slum, administrative, military, docks, college, pleasure, works yard and so on.
- **Special blocks:**
  - The **market square** stands at the market (or the town's centre), with a market cross, well or fountain and, up to TL2, stalls.
  - The **temple close** holds the great church, oriented to its longest street, in a churchyard with its cloister. If the block under the temple is too small for that, the close takes the largest block beside it.
  - A walled town at TL2 or below with a garrison or a ruler's hall has a **citadel**. It stands on the highest buildable block on the wall line, with its own curtain, corner towers and a keep.
  - A town (tier 2 and up, TL1 and up) with an administration or court has a **civic square** at it: the town hall, capitol or civic centre at the back, an open square before it facing its best street, and a statue or fountain where the square meets the street.
  - Wealthy, civic and religious blocks may be **parks** with trees and a pavilion. Ground too steep to build on at the tech level stays green as a wooded slope.
  - A city of 15,000 or more at TL2 and up is planned for parks within a walk of every street (about 600 m, or 450 m at TL3 and up). They are taken first where the land is poor for building, such as floodplain and slopes, up to about one block in eight. Open blocks (parks, squares) house no one.
  - **Enclaves:** high-security districts (garrisons, restricted zones, corporate and starport compounds, and at TL3 and up the administration) are walled or fenced as a single perimeter round the whole district. Each has a few gates on its best streets, and the inspector names who keeps them.
  - The blocks just outside a gate become **gate blocks** of inns, stables and carters' yards.
  - **Fields** are cut into strips (furlongs about 22 m wide at TL0–1, wider with machines), with a farmstead and barn by the nearest road.
- **Streets and lots:**
  - Each block is inset by its streets: half the road's true width where it fronts a road (by class and tech level), plus a kerb and, from TL3, a setback; a clear strip inside the wall; nothing along the town's edge or the shore.
  - The block is then cut again and again, roughly perpendicular to its longest street front with a little chaos, leaving alleys in big pieces, until the lots are the size the density, wealth and tech level call for.
  - In sparse districts a lot is a household's plot, up to a smallholding.
  - On a hillside the big pieces are cut along the contours first, so the lots step down the slope in terraces.
  - Lots without a street front become yards, gardens, workshops and outbuildings.
  - Lots too steep for the tech level are left as terraced gardens or scrub. The limit is about 1 in 3.5 at TL0, 1 in 3 at TL2, 1 in 2.5 at TL3 and 1 in 1.8 at TL4. Less of a steep lot can be levelled, so its building covers less of it.
- **Siting** (which lots are built, and in what order). Each lot is scored by:
  - its street front: high street, then street, then lane
  - the value of its land, highest at the market and on the busy roads (bid-rent)
  - how flat it is
  - whether it lies on undefended floodplain (at TL2 and below)
  - for mansions, its height above the town
  The best lots are built first. The rest fill in over the following decades, and none before its street reached it. The timeline shows each block filling in, not appearing whole.
- **The water's edge:** dock and port blocks have quays along their shore and river front, with piers or jetties out into open water. Their length and material follow the tech level (timber, stone, concrete). A low-tech waterside block may have a single landing stage. Dock lots on the water become warehouses, and river-front lots in craft blocks at TL1–2 may be watermills.
- **Large cities** (land value and technology):
  - At TL2 and up, a building on a high street rises a storey.
  - In a TL3+ city of more than 50,000, the dearest land near the centre becomes a business district: offices and apartment blocks rise with the land value.
- **Buildings:**
  - Each house stands at the front of its lot. Its footprint is capped by type (a cottage, a terrace, a merchant's house, a tenement block).
  - The number built, and their storeys, come from the people the simulation put in the block and the floor space each needs at that tech level and wealth. Every household has a dwelling, and towers rise where the land is too tight.
  - Residents are shared out by floor area, so a block's houses hold its simulated population (to within a few per cent; the tests check this).
  - Uses follow the district, with shops and inns on the high streets. Material and roof come from the block's era, climate and local stone or timber, and the condition comes from the block. Each building has its own built year (see *Siting*), so the timeline raises, wrecks and empties buildings one by one.
  - Named places and facilities take the building nearest them.
  - Nothing is built on a road, a stream or the wall.
- **Walls:**
  - The wall follows the outline of the walled core inside the simulated wall line, straightened into curtains between towers, and is left open where the sea or a lake guards it. The wall is part of the street network, so blocks end at it.
  - What it is depends on the tech level and the town's size: a timber palisade (small towns or TL0), a stone curtain wall with towers every 45 m (TL1), a bastioned wall (large TL2 towns), a perimeter fence (TL3) or a defence perimeter (TL4).
  - Gates stand where the main roads pass through, busiest first. Side streets get one only far from any other gate, and the total is capped by the wall's length. The other streets end at the wall.
  - Water gates stand where a river passes under the wall.
  - Gates are named from their roads or the way they face.
- **Drawing:**
  - The **Drawing** control switches between **Plan** and **Grid** (the simulation's own grid squares, as before).
  - In Plan, **Data** colours the blocks by the chosen fill and the buildings by use or material. **Ink** draws the plan as ink on paper, like a surveyor's town plan.
  - Blocks are drawn at every zoom. Lots, buildings, trees and stalls appear once a building would be a few pixels across, and big views fill in over a few frames.
- **Inspecting:** click a building for its address (odd and even numbers on either side, counted along the street), use, footprint and frontage, storeys and floor area, material, the year it was built, its residents and its standing. Click a block for its use, area, people, density, buildings, cover and the streets that bound it, or a gate for its road and the wall it stands in.

The plan is made lazily from the map, deterministically from the map seed, and per block: a block's buildings are made only when it is first drawn or inspected. Nothing of it is stored in the model or in the copy-out. Enclosed, orbital and cross-section settlements keep their own drawing.

**Map controls:**

- **Scale:** Town or Region.
- **Drawing:** Plan or Cells; in Plan, Data or Ink.
- **View presets:** Overview, Terrain, Growth, Society, Traffic, Politics, Hazards, Infrastructure, and Neighbourhoods (where neighbourhoods exist).
- **Fill:** districts, land use, density, wealth and standing, traffic, building materials, water, drains and power, neighbourhoods, built period, condition, factions, security, or terrain only.
- **Layers:** terrain, hazards, roads, facilities, labels, boundary, named places, contested borders and checkpoints, disaster scars, neighbourhood bounds, utility networks and more.
- **Timeline:** a slider with a play button shows the town in any year since its founding. You see unbuilt, wrecked and empty blocks; the roads, bridges, walls and levees as they stood; and the events of the time.
- **Edit (session only):**
  - **Inspect** clicks open anything.
  - **Move** drags districts.
  - **Add** places landmarks.
  - **Terrain features** edits the directives, and **Keep this map** locks it.
  - **New map** rerolls it.
- **Fit**, and **PNG** to save the map as an image.

Zoomed in, the plan shows every building, and clicking one gives its address, use, size, storeys, residents, material and history. In Cells, blocks show their lots, and clicking one gives the block's address, uses, height, material, standing and history. The **Layers** button folds the controls away; they fold on their own when the map is narrower than 720 px.

### Editing history

The **History** page lists every event with its year and cause.

- Change a year or a cause (Enter applies the cause), remove an event, or add one.
- You can add fire, flood, storm surge, earthquake, landslide, wildfire, tsunami, war, epidemic and the rest of the list, or any name of your own, which counts as a social event.
- Each edit re-runs the history and the map, so a fire you add burns real blocks in that year.
- **Accept** locks the edited sequence as fact for the session. **Revert** returns to the simulation.

Walls raised or demolished and levees are derived from the map, so they are not listed. A note can fix the sequence itself with `settlementHistoricalEvents`.

### Settlement note reference

Every property is `settlement` + a key. The most useful ones:

| Property | Meaning |
|---|---|
| `settlementPlanet`, `settlementSystem` | Links to the planet and system notes (the source of inherited values) |
| `settlementProfile` | SWN, Distant Lights, WWN, CWN or Hybrid |
| `settlementClass` | Camp, village, town, city… (see *Classes*) |
| `settlementSeed` | The seed; the same seed gives the same settlement |
| `settlementPopulation`, `settlementStatus`, `settlementMood`, `settlementGovernment` | Fix these to steer the rest |
| `settlementSiteType` | Coastal, River, Island, Plain, Hill, Mountain, Valley, Plateau, Desert, Forest, Marsh, Ice, Cave, Underground, Crater, Orbital, Ocean or Asteroid |
| `settlementFounded`, `settlementCurrentYear` | Dates; age is derived from them |
| `settlementFactions`, `settlementLeader`, `settlementNotableNPCs` | Links to faction and NPC notes |
| `settlementHistoricalEvents` | One `YEAR: Name (cause)` line per event; replaces the generated history |
| `settlementSimulationInterval` | Annual, Five Years, Decadal, Timeline or None |
| `settlementMapSeed`, `settlementMapScale`, `settlementMapLocation` | Fix the map's seed, scale and place on the planet |
| `settlementMapFeatures` | Terrain directives (`River north to south`, `Coast east`, `Wind from west`…) |
| `settlementMapDistricts`, `settlementMapRoads`, `settlementMapLandmarks`, `settlementMapWalls` | Map layout (districts as `Name (Type) @ x% y%`) |
| `settlementLockedProperties` | Keys that are never regenerated |
| `settlementRequiredFeatures`, `settlementExcludedFeatures` | Facilities or features that must or must not appear |

The full list (identity, location, site, founding, population, power, economy, facilities, physical form, map, campaign and history) is in `ST.SCHEMA` in `js/settlement/engine.js`. A property the generator does not know is left alone and reported as information.

A minimal note:

```yaml
---
Type: Settlement
settlementPlanet: "[[Carina]]"
settlementProfile: SWN
settlementClass: City
settlementSiteType: River
settlementSeed: harbourlight
settlementLockedProperties: [population]
settlementPopulation: 20000
---
```

To keep a generated map exactly, use **YAML** in the rail and paste the `settlementMap…` lines into the note. Any of them set in a note is respected, and the rest is simulated around it.

---

## What is kept, and where

| What | Kept |
|---|---|
| Your vault | Read only. Never written, renamed or moved |
| Simulated worlds | In memory for the session (the last four, or three at full detail) |
| Session settlements and edits | In memory for the session; lost on reload unless you copy them out |
| Theme, scanlines, motion, panel widths, recent palette picks, folded panels | In the browser's local storage |
| Exports | Only when you download or copy them |

---

## Tests

```
node tests/golden.js             # compare six fixed-seed worlds against tests/golden.json
node tests/golden.js --update    # record a new baseline after a deliberate change of behaviour
node tests/golden.js --bench     # per-stage timings only
node tests/settlement.js         # settlement generator checks (exit 1 on a failure)
node tests/settlement.js --show  # also print each settlement's summary and YAML
```

- `tests/harness.js` loads the simulation scripts into Node in `index.html` order. It skips the browser-only interface scripts, so no browser or dependencies are needed.
- `tests/golden.js` generates six worlds that cover the main branches (Earth-like, airless, burning, low-tech, alien and tidally locked, failed colony) and hashes every output field.
  - A change meant to keep behaviour must leave all six identical; a deliberate change shows as a list of the fields that moved.
  - Run it after touching `js/sim/` or `js/core.js`.
  - `WM_ROOT` points it at another copy of the app for comparison.
- `tests/settlement.js` runs the generator over very different worlds (mining outpost, farm world, megacity world, ocean world, alien world, failed colony). It checks:
  - seeded stability, locks and precedence
  - profile separation
  - map connectivity: roads touch water only on bridges, bridges stay within TL limits, rivers run downhill, every district is reached
  - neighbourhoods, utilities, places, plans and the region
  - the city plan, on a walled low-tech market town, a high-tech city and a coastal city:
    - the blocks cover the built area
    - no building stands past the smoothed shoreline or on ground steeper than its tech level builds on
    - each building dates from its block's first building to the present, and the blocks fill in over many years
    - smoothed roads stay on their simulated routes, every road point is dated within the town's life, main roads run out from the start, and streets extend over the years
    - contours are traced; a coastal city is built down to its shore, its coast is traced as closed shorelines, and its waterfront has quays or piers reaching into the water; a city has parks
    - no building stands in water or on a road, stream or the wall, and each stands inside its block
    - the buildings house the simulated people
    - storeys stay within the tech level, house sizes are believable, and slum houses are smaller than patrician ones
    - one market square, and street addresses for the buildings
    - gates on the wall with distinct names, no more than a wall can man, and the inner blocks inside the wall
    - the temple close, the citadel and keep, and fields in strips
    - determinism and timing; enclosed and orbital settlements keep their own drawing
  - history editing, and that the warnings fire
  - planet towns: a simulated city's name, population, present year and facilities are inherited; the map stands on its cell, centred on its dry site, true to scale; the town is built on dry ground; the exits follow the planet's roads; a user edit still wins; and the town knows the planet's towns around it
  - every test world is simulated first (at a draft resolution, a couple of seconds each), so the settlements stand on real planets as they do in the app; a settlement with no planet has no map until one is simulated

---

## The grid

Every cell-based map in the app is a `WM.Grid` (`js/core.js`). There are two kinds:

- **The planet:** `new WM.Grid(W, H, radiusKm)`. Equirectangular cells over the sphere that wrap east to west, with distances in km.
- **A local map:** `WM.Grid.local(w, h)`. Square cells with no wrap, distances in cells. A town's map is one. `WM.Field.frame` places it on the sphere.

Both kinds share one set of tools:

- **Neighbour tables:** `nbr` and `nd`, eight slots per cell, with the diagonals in slots 4 to 7.
- **Index helpers:** `X`, `Y`, `inb`, `step`, `cdist`, `corners`.
- **Breadth-first steps:** `bfs`.
- **Bilinear reads:** `sample`.
- **One search:** `search`. It handles Dijkstra and A\*, multi-source growth, labelled regions, capped and bounded spreads, and growths that stop once they have enough cells.

These callers all use that one search: `WM.dijkstra`, the planet's road A\*, polity territory, plate growth, boundary distances, and the town's growth, districts, fields, roads and walking trees. Each search a caller had of its own is gone.

Three searches stay separate because they solve different problems:

- **Transport** (`js/sim/transport.js`): a two-layer land-and-afloat route engine.
- **Erosion** (`js/sim/erosion.js`): a priority flood ordered by height, not distance.
- **Tsunami spread** (`js/sim/hazards.js`): spreads the largest wave across the sea, with the height decaying as it travels.

---

## Code layout

| File | Role |
|---|---|
| `index.html` | Page structure and script order |
| `serve.py` | Local server and read-only vault API |
| `css/style.css` | Phosphor themes, layout, panels, tables, maps |
| `css/shell.css` | Console chrome, motion, palette, toasts, resizable panels |
| `js/core.js` | Seeded RNG, 3D simplex noise, the grid (planet and local) and its one search, plane geometry (`WM.Geom`: polygons, clipping, insets, Douglas-Peucker, Chaikin), heap, procedural languages |
| `js/swn.js`, `js/perilous.js` | Game tables |
| `js/sim/tectonics.js` | Plates, Euler-pole motion, boundaries, hotspots, ocean-floor age, craters |
| `js/sim/erosion.js` | Priority-flood, stream-power incision, sediment, talus, glaciers |
| `js/sim/climate.js` | Insolation, thermal inertia, currents, winds and monsoons, moisture advection |
| `js/sim/hydrology.js` | Runoff, lakes, discharge, Strahler rivers, basins, ice |
| `js/sim/geology.js` | Bedrock lithology, soil orders, deposits |
| `js/sim/biomes.js` | Köppen–Geiger, NPP, biomes, biosphere modifiers |
| `js/sim/hazards.js` | Hazard exposure fields, disasters, losses |
| `js/sim/settle.js` | Town-level society inside the history run |
| `js/sim/colony.js` | Distant Lights colonisation history |
| `js/sim/civ.js` | Habitability, migration, cultures, polities, wars, the Scream, ruins, factions |
| `js/sim/society.js` | Land use, output and demand, GDP, polity stats, diplomacy, religions |
| `js/sim/tags.js` | World tags as simulation effects |
| `js/sim/validate.js` | Invariant checks, repairs, self-test |
| `js/sim/wwn.js` | Worlds Without Number tag families |
| `js/sim/regions.js` | Named terrain regions |
| `js/sim/transport.js` | Land, river, sea, air and orbital routes; ports; travel times; encounters; market reach |
| `js/sim/planet.js` | SWN profile to physical parameters, and the pipeline |
| `js/import.js` | CSV import, field mapping, Obsidian note export |
| `js/vault.js` | Reading the vault (server API or granted folder), turning notes into the sector |
| `js/surface.js` | True-colour satellite palette |
| `js/render.js` | Map layers and rendering, the view-centred flat projection, overlays (roads stop at mapped towns) |
| `js/terrain.js` | The one ground model: CPU twin of the GPU terrain shader (relief, landforms, river valleys, zoom fades, the warped colour cell), read by the CPU map, rivers, roads and towns |
| `js/field.js` | The detailed surface as data: rivers and roads splined on the ground, town sites, survey of a frame (ground, water, roads, neighbours) for a town map |
| `js/detail.js` | Screen-resolution CPU renderer (the fallback without WebGL2, and world-sheet snapshots): colours, shading and sprawl over `WM.Terrain`'s ground |
| `js/glmap.js` | WebGL2 tile-cached map renderer; mapped towns painted into the satellite tiles |
| `js/sector.js` | Sector hex map |
| `js/economy.js` | Suns of Gold market simulation |
| `js/econui.js` | Market layers, market blocks, news log |
| `js/ui.js` | Navigator, views, inspector, dossier, exports, keyboard |
| `js/settlement/data.js` | Settlement tables: profiles, classes, scales, moods, governments… |
| `js/settlement/engine.js` | Property schema, note reading, precedence, the community generator |
| `js/settlement/space.js` | Site, physical form, districts, history, validation, export |
| `js/settlement/map.js` | The settlement map simulation |
| `js/settlement/life.js` | Planet anchoring, chronicle, traffic, streets, places, borders, lots |
| `js/settlement/works.js` | Neighbourhoods, utilities, place details, floor plans, the region |
| `js/settlement/ground.js` | The ground as a surface: smooth elevation, slope and hillshade, traced shorelines, marsh, rivers and contours, smoothed roads dated point by point |
| `js/settlement/plan.js` | The city plan, in layers: a planar street network grown on the terrain, its blocks, their uses, lots, buildings sized to the population, walls, towers, gates, squares, parks, Voronoi field parcels |
| `js/settlement/paint.js` | The town painter: one drawing of a settlement's map, in town cells through any transform, as tile ground, marks or a schematic |
| `js/settlement/atlas.js` | The settlements on the surface map: frames, tile painting, marks, hit testing, focus, keeping tiles in step |
| `js/settlement/view.js` | The settlement workspace on the Surface view: list, controls, pages, inspector, the planet's towns and their background mapping |
| `js/shell.js` | Command palette, key sheet, toasts, progress, vault light, panels, motion |
| `tests/` | Harness, golden worlds, settlement checks |
| `examples/Sector Summary.csv` | Example Obsidian Bases export |

---

## Troubleshooting

- **The light reads *generated* and my notes are missing:**
  - Start the app with `python serve.py` (not by opening `index.html`).
  - Check the vault path it prints. If it says NOT FOUND, pass `--vault "path"` or set `WM_VAULT`.
  - Then press **Reload from vault**.
- **"Cannot listen on port 8765":** another copy is running. Close it, or use `python serve.py 8766`.
- **A note does not appear on the map:** see the *Data check* list in the Sector rail. A bad or duplicate `sectorHex`, or a Planet note whose `worldSystem` matches no System, is reported there.
- **My settlement choices are ignored:** in **Quick** mode only the profile and seed count. Switch to **Guided** or **Custom**.
- **History is empty:** the *History* control is set to None (or the profile's automatic choice was None). Choose *Timeline* or a stepped interval and generate again.
- **No Neighbourhoods view:** villages and small towns are not split into neighbourhoods.
- **The settlement terrain says "synthetic":** simulate its planet in the Surface view first, then generate the settlement again.
- **The map is slow or blank:** the WebGL2 renderer needs hardware acceleration. Without it the CPU renderer is used, which is slower. Lower the resolution for drafts.
- **Something looks stuck after an edit:** the server disables caching, but a browser opened on `index.html` directly may not. Reload with Ctrl+Shift+R.

---

## Credits

*Stars Without Number*, *Worlds Without Number*, *Cities Without Number*, *Distant Lights* and *Suns of Gold* are © Kevin Crawford / Sine Nomine Publishing. *The Perilous Void* is © Jason Lutes / Lampblack & Brimstone. Gleba (Calandiel) and Orogen inspired the simulation approach, and Oleg Dolya's (watabou) Medieval Fantasy City Generator inspired the city plan's wards, lots and walls; this tool contains no code from any of them.

Tag names follow the books. Their procedures are implemented here as mechanics only. The cargo list, trouble entries, Perilous tables and all descriptive text are original to this tool. Population bands, capacities and simulation coefficients are this tool's estimates, not rules from the books, and the interface labels them so.

## Licence

GPL-3.0; see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
