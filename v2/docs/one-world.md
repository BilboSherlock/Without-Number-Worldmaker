# One world: a single generator at 1:1

Status: the direction, agreed 2026-11-27. The first step (towns as part of the surface) is built.

## What we are making

One generator that produces a planet at true scale, in which everything follows from what came before it, everything that is near affects everything else, and things change over time. Matching earlier seeds or earlier output does not matter.

## Rules

1. **One source of truth.** A thing exists once. The map, the globe, a town page and a report read the same thing.
2. **1:1.** Positions and sizes are true. Nothing is a symbol laid over the map once it is large enough to see.
3. **Every thing has a cause** that can be named when it is clicked.
4. **The vault constrains.** Each field the vault records changes the world in a stated way, or is listed here as not yet doing so.
5. **Our own code.** We use published methods, including those seen in World Orogen, written by us. The one adapted file (`world/belt-profiles.js`) stays credited until our own terrain synthesis replaces it.

## Layers

```
vault record ──> physical settings
history of the planet (records: plates, belts, basins) ──> terrain ──> climate, water, rock, life
        ──> land features ──> people: towns, roads, ports, trade ──> their effect back on the land
```

Each layer reads the ones before it. The last arrow is what makes the world dynamic: what people build becomes part of the ground that everything else reads.

## Step 1, built: towns are part of the surface

| Before | Now |
|---|---|
| The surface map pasted a drawing of the plan over its ground, positioned approximately | A town is placed on the surface with exact conversion between plan metres and points of the planet (`surface/towns.js`) |
| The surface knew nothing of what a town had done | Land reclaimed and berths dredged change what the surface reports; nothing wild grows on streets, roofs, yards or fields |
| Two painters with different colours | One (`render/town-paint.js`) for the surface map, the globe and the town page |
| Zoomed out, a town was a dot; zoomed in, an overlay appeared | Built ground is painted into the terrain at every zoom; streets and buildings are drawn over it as they become visible |
| A town had its own map page | "Map" opens the town on the surface map, with its fills, layers and timeline there |
| A great city was only its central 3 km | The rest of its true extent is shown as built ground |

Settlements with no planet (stations, an unsimulated world) keep their own map.

## Step 2, built: towns, roads and trade grow together

The road and sea network now grows during the history (`world/connections.js`), about every twenty years: a new town is joined to its neighbour, separate networks on a landmass reach each other, a direct road is built where demand is heavy and the way round long, and ports trade with the nearest and the greatest port in reach.

It acts back on the people:

- A town's reach of other people changes how many it can hold (from 0.65 to 1.6 times).
- Daughter towns prefer land beside a road.
- Every way carries the year it was built. The surface map has one timeline showing towns, their sizes, roads and sea routes as they stood.
- A town's own population curve is the planet's.
- The inspector says how a town is connected and since when.

Today's roads are those the history built, traced over the terrain oldest first, so later ones follow earlier ones.

Limits:

- A road shown in an early year has today's class: a railway is not first a track.
- Borders have no timeline.
- The network is worked out between simulation cells; the exact line is traced afterwards.

## Step 3, built: ways to design standards

See [ways.md](ways.md): one table of standards for every kind of way, planet roads fitted to their grade with earthworks the ground carries, and street rules in towns.

## Step 4, built: one graph of ways

Planet roads and town streets are one graph, with journeys from door to door and railways on their own right of way through towns. See [ways.md](ways.md).

## Step 5, built: one history

- A planet town's wars and disasters are the world's, and only those; its pages and its plan's damage read the same record. Wars, plagues and catastrophes name the towns they reached.
- Events are dated within the years each step of the history covers, not all on its last.
- War and disaster break bridges, viaducts, tunnels, fords and cuttings, which closes roads until repaired.
- Travel speed follows tech level, in route times and in how the history builds the network.
- Every settlement houses its people first: homes are at least 80% of the floor in places under 2,000, and 60% in larger ones.

## Step 6, built: the trade loop

- Each town records the trade it sees (`world/commerce.js`): how much against the usual town, the share only passing through, the share by sea, and its sea trade against the usual port.
- A planet town follows an industry only where there is something for it to work on (`settlement/industry.js`): a deposit in reach (40 km at TL0 to 300 km at TL4, twice that to process), fertile land, grassland, forest, water, a harbour, goods coming through, a seat of government. Each says why. The vault's trade class and trade tags decide which are favoured.
- Fields, woods and waters matter less as a town grows; manufacturing matters more.
- Harbours are longer where more cargo comes by sea, and busy towns give more of themselves to markets and warehouses.
- War and disaster take part of a town's reach until its ways are repaired, so it holds fewer people for that time. At high tech levels repairs are quick and the loss small.

## Step 7, built: ground grown from its water

The ground below the simulation level is no longer noise with rivers laid over it. It is grown from the drainage (`surface/drainage.js`): at every finer level of the lattice a point is set in each edge, between its two ends where water runs along the edge, and above the lower end elsewhere. So every point has somewhere lower to send its water, valleys branch into valleys, and rivers are the lines already at the bottom. It follows the hierarchical stream method of Kelley, Malin and Nielson (1988), written here on our hex lattice, with the edge rule of Loop subdivision to keep coarse edges from showing and a composed warp to hide the lattice. Climate, lakes, land cover and town siting are read through the same warp.

Measured on squares of country 19 km across (`tests/tools/patches.mjs`): ground that would stand in water if every hollow filled fell from 5 to 27% of a square to under 2%.

What it costs: sampling a view takes about two to four times as long, and a world takes about a quarter longer to generate, mostly in laying roads.

Limits:

- Coasts come from the same rule and have no beaches or cliffs of their own.
- Erosion is not simulated at this scale: rock, climate and ice do not yet change the shape of valleys.

## Step 8, built: water and landforms on the fine ground

One layer of water courses (`surface/water.js`) replaces the rivers alone: every hex of the simulation carrying enough water starts a stream or river, built when the ground near it is first asked about. A course with little fall winds and has a floodplain; valley sides spread with the depth of the valley; a great, slow river splits across a delta; brooks are the finest lines of the grown drainage. Over it, `surface/landforms.js` adds volcanic cones and dune fields. The surface composes these in one order, ground, then landforms, then water, then what people have built, and every reader (maps, inspector, roads, cover, town plans) asks the same surface.

## Step 9, built: the ground drawn off the page

The ground painter is a pure module (`render/ground-paint.js`) that up to four workers run, each holding a copy of only what the ground is made from. The same workers find trees, shrubs and boulders. Map projections are plain data (`kernel/projection.js`) so a view can be sent to them. A test holds a worker's picture identical to the page's.

Measured on one 16-core machine with a 430 × 570 map: a view is sharp in about 0.2 s with no stall of the page. Before, a still view close in stalled it for about 3 s on each redraw, and so did a town with farmland (its fields are now baked once into one picture).

## Not yet one

- **The outer city** beyond the central quarter is ground colour only: no streets or buildings. It needs the planner to work in tiles over the whole extent.
- **Street plans are built when first seen.** The history knows a town's size and connections, not its streets.
- **Planet roads and rivers are drawn by the surface, streets by the town.** The geometry is shared; the drawing is not.
- **Pictures of the ground are not kept.** Each view that comes to rest is painted afresh; a tile cache would make panning and returning instant.
- **Time.** Towns, roads and sea routes have dates. Borders, ruins and the land do not.

## What the vault constrains

Checked against the 23 worlds in the linked vault and the code that reads them.

| Vault field | Effect | State |
|---|---|---|
| `worldPop` | Population of the world and its towns | Applied |
| `worldWater`, `worldWater%` | Share of land and sea | Applied |
| `worldDiameter`, `worldSize` | Radius | Applied |
| `worldGravity` | How high mountains stand | Applied (new) |
| `worldAtmo`, `worldAtmoDens`, toxic and corrosive flags | Pressure, breathability, domes | Applied |
| `worldClimate` | Temperature | Applied |
| `worldBio` | Biosphere | Applied |
| `worldType` | Volcanic, arid, frozen, oceanic, metallic, arboreal, barren | Applied |
| `worldResources` | Richness of deposits | Applied |
| `worldLivingStandards` | Economy; the wealth of towns | Applied (towns new) |
| `worldPosture` | Economy; barracks and watch in towns | Partly (towns new; no fortification of the world) |
| `sociPolSystem` | Government | Applied |
| `TL`, `worldPlanetfall` | Technology, length of history | Applied (no note sets planetfall) |
| `isMoon` | Length of day | Applied |
| `worldRegionCount` | At least that many towns, the largest called regional centres | Partly: no regions exist as areas |
| `tradeClass`, `tradeTags` | Sector economy; which industries towns favour | Applied |
| `worldTags` | About 20 of the tags in use change something physical or social in the tag table | Partly: 30 do not (a few of those are read by name elsewhere) |
| `Seagoing Cities`, `Flying Cities` tags | Towns on the water or in the air | Not applied |
| `worldMoonCount` | Tides | Not applied |

## Next steps, in order

1. **Close what the loop leaves open.** Town industries feeding the sector market; river cargo as traffic; borders on the timeline.
2. **Whole cities.** Plan the full extent in tiles, built as they come into view, with the same results in any order.
3. **Shape of the land:** valleys by rock, rainfall and ice; beaches and sea cliffs; mountain courses that turn within a hex.
4. **Regions** as areas, from the vault's count, each with its capital, land and economy.
5. **A tile cache** for the ground.
6. **The rest of the vault**: the tags that do nothing, seagoing and flying cities.
