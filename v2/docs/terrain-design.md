# Design: terrain first, hexes over it

Status: licence settled (GPL-3.0, option B). Steps are being built in order.

## Progress

| Step | State |
|---|---|
| 0 Reference pictures | v2's own pictures only (`tests/tools/maps.mjs`). Legacy and Orogen pictures are not made yet. |
| 1 Climate on level 6 | Done. Land temperature differs by under 0.2 degrees on average; annual rain correlates 0.91 to 0.97 with the full-grid result. |
| 2 Finer mesh | Partly. The whole pipeline runs on level 8 (655,362 cells); worlds take 15 to 25 s. Coasts and uplands are roughened and continents are mostly dry. The mesh is not jittered, and hexes still equal cells at level 8 rather than summarising a finer mesh. |
| 3 Records and synthesis | First version done (`world/belts.js`): mountain belts, today's and old, recorded with kind and age and raised from the records, with cross-sections adapted from Orogen. Legacy extras and rock hardness restored. Not yet recorded: basins, shields, margins and hotspot tracks as their own records; the ridges are simple bands, not Orogen's. |
| 4, 5, 6 | Not started. |

## What was asked

Bring back the complexity, detail, accuracy and immersion of the legacy planet generation, learning from World Orogen. Build the planet realistically, then lay the hex grid over it as a reference, and have colonisation work from the terrain that is already there, so that the world reacts to itself.

## Where v2 stands

### The terrain is tied to the simulation hexes

Plates, heights, rivers and coasts are computed once per hex of level 7: 163,842 cells, about 55 km apart on an Earth-sized world and 22 km on Circinus. Below that, `surface/field.js` interpolates between three hex values and adds noise. Nothing smaller than a hex has a cause: no valley, ridge line, estuary or bay is made by anything.

### Lost since the legacy app

Checked against the code in `js/` and `v2/src/`:

| Legacy has | v2 |
|---|---|
| Flood basalts, table mountains, spires, collapse pits, rifts inside plates (`js/sim/tectonics.js`) | None, apart from craters |
| Rock hardness that shapes erosion: ridges stand, soft basins open | None |
| Ancient worn mountain belts with their own noise field | Plain noise on continental crust |
| Landforms drawn up close: branching hill valleys, canyons and mesas, dunes, swamp pools, tundra polygons (`js/terrain.js`) | One ridged-noise rule for all ground |
| River valleys cut into the close-up ground | A bank profile round the river line |
| Named terrain regions: jagged peaks, sand desert, fens and so on (`js/sim/regions.js`) | None |
| Landmarks and the Works of world tags (`js/sim/tags.js`) | Partly (`world/wwn.js`) |

This list covers terrain and geography. I have not compared the settlement, economy or society simulations.

## What World Orogen does that we should learn from

[World Orogen](https://github.com/raguilar011095/planet_heightmap_generation) (v3.0.1, read on 2026-11-26). I have read its README, vision, guides and engine overview, not its code in depth.

1. **A planet has a past.** Plates move for hundreds of millions of years: oceans open and close, continents collide and weld. Evolution simulates this; Generate writes the same past in closed form in seconds.
2. **The past is kept as records:** each mountain belt with its kind, age and line; cratons; seams; failed rifts; basins; hotspot tracks; flood basalts.
3. **Terrain is synthesised from the records,** on a mesh independent of any reporting grid, so detail has a cause. Old ranges are low and rounded, young ones sharp.
4. **Rivers carve it,** driven by the climate's runoff, then sediment, hillslopes and an ice age finish it.
5. **Rocks, ores and food follow from the same records,** so an ore body is where the history put it.

## Design

Four layers, each reading only the ones before it.

```
1. History    vector records: plates, belts, cratons, basins, rifts, hotspots, with ages. No grid.
2. Terrain    a fine mesh: heights synthesised from the records, then carved by water and ice.
3. Land       what the terrain implies, found on the mesh and stored as things: river reaches, valleys, passes,
              fords, bays, estuaries, plains, deposits, named regions.
4. People     settlement, roads, ports and trade, reading layer 3 and changing it.
```

**The hex grid is a view.** It samples and summarises layers 2 to 4 at any level. Nothing is shaped by it.

### History

Start with the closed-form past (seconds, and enough for believable ages and belts). Simulating the history over time is a later, optional step behind the same records.

### Terrain mesh

Our icosahedral lattice with its points jittered, so no direction of the lattice shows, at a finer level than the hexes the simulation reports on. This keeps the project free of dependencies. Synthesis reads the records, with domain warping; carving is stream power with the rock's hardness, then sediment, talus and ice.

### Climate stays coarse

Measured today on Circinus, in Node:

| Level | Cells | Whole world | Climate (both passes) | Tectonics | Erosion (both) |
|---|---|---|---|---|---|
| 7 | 163,842 | 11.7 s | 8.2 s | 0.6 s | 0.3 s |
| 8 | 655,362 | 37.4 s | 28.2 s | 2.2 s | 0.9 s |

Climate is three quarters of the time and varies smoothly. Run it on level 6 and interpolate it, with the lapse rate and rain shadow applied from the fine heights. Terrain can then be four to sixteen times finer for little more time. Level 9 (2.6 million cells, about 14 km on Earth) is the aim; its time and memory are estimates until tried.

Detail finer than the mesh is made on demand from the records and the carved heights, as now, but by landform: each kind of ground gets its own shapes.

### People

- Siting reads real features: a harbour is a bay found on the mesh, not a hex with water on three sides.
- Growth runs in rounds. Settle, build roads and ports, work out trade and access, then grow, shrink or found towns, and repeat. A town can grow because of a road, and a road can appear because of a town.
- Every change is a dated event on the records, so a later play action (a bridge lost, a mine opened) can rerun only what depends on it.

## Licence: decide before any code is copied

World Orogen is under **GPL-3.0**. Maps made with it are free to use; its code is not free to copy into a project under another licence. Our repository has no licence file yet.

| Option | What it means |
|---|---|
| A. Learn the techniques, write our own code | We choose any licence later. Slower for the hardest parts (carving, synthesis). |
| B. Copy or adapt Orogen's code | Faster. Anyone we give the app to must get the whole of it under GPL-3.0, with its source, and Orogen credited. |

Techniques are free to use under either. Our own legacy code can be ported under either. I recommend **A**, because B cannot be undone once code is mixed in. If you are happy for Worldmaker to be GPL-3.0, B is a sound choice. This is not legal advice.

Option B was chosen. Code adapted from Orogen is listed in [NOTICE.md](../../NOTICE.md); the legacy app contains none.

## Order of work

Each step ends with tests green, a town sweep, drawn maps looked at by eye, and a commit.

| Step | What | Check |
|---|---|---|
| 0 | Reference pictures: the same seeds drawn by legacy, v2 and World Orogen | Agreed by eye as the target |
| 1 | Climate on level 6, interpolated | Climate maps match today's within a stated tolerance; time falls |
| 2 | Jittered fine mesh; the pipeline runs on it; hexes summarise it | No lattice direction visible; hex values equal the mesh's averages |
| 3 | Records of the past; terrain synthesised from them | Belts of different ages look different; port the legacy extras and rock hardness |
| 4 | Carving, sediment and ice on the fine mesh; rivers and lakes from it | Rivers never run uphill; the existing network tests pass |
| 5 | Land features as objects; landforms in close-up; named regions | Each feature can be clicked and says why it is there |
| 6 | Siting on features; rounds of growth, roads and trade | Towns and roads change when the terrain or each other do |

Steps 3 and 4 are the largest. Step 6 replaces much of `world/history.js`.

## What changes for you

- Every existing seed will give a different planet.
- Generation will take longer than today's 12 s; the target is under 30 s in Node.
- The browser pane has measured about twice as slow as Node.

## Open questions

1. **Licence: option A or B?** Recommended: A.
2. **Is under 30 s acceptable** for a much finer planet?
3. **Closed-form past first, simulated history later?** Recommended: yes.
