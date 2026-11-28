# Design: one network for rivers, roads and streets

Status: implemented on branch `network-rebuild`. Baseline: commit `1305d7f`. Where the code differs from this plan: the per-hex river fields are still computed by hydrology and the network is built from them (not the reverse); `roadRouter` was removed entirely, with one new router (`settlement/streetroute.js`) for invented and service roads; and the fixed river discharge of decision 3 was dropped, because it left small island worlds almost riverless (12 river hexes where there had been 465). Rivers are again a share of land hexes.

## The problem

Rivers, planet roads, town streets and the simulation's own paths are built separately and only loosely agree.

| Today | Where |
|---|---|
| Rivers are per-hex flow (`flowTo`), turned into wiggly lines when drawn | `world/hydrology.js`, `surface/field.js` |
| Roads are per-hex paths, turned into a second set of wiggly lines | `world/transport.js`, `surface/field.js` |
| A town copies only the *direction* a road leaves in, then routes its own main roads | `exitHeadings` and `roadRouter` in `settlement/plan.js` |
| Towns are sited after roads exist, and the drawn road is then moved to pass through them | `surface/siting.js` |
| Ports and stations are placed, then roads are bent round them | `avoidSites` in `settlement/plan.js` |

Measured on one test world (seed `fx-earth`):

- **Roads and town streets do not meet.** 600 m from town centres, the planet road was a median 155 m from the town's main road, with 7% within 20 m. The sample was 15 points, so treat the figures as indicative; the mismatch itself follows from the code.
- **Resolution replaces the world.** Levels 5, 6 and 7 gave 71, 58 and 110 settlements with different names, and river length of 40k, 79k and 159k km.
- **A physical river threshold alone would not fix that.** River length above 1,000 m³/s is 112k, 85k and 68k km at levels 5, 6 and 7, and above 100 m³/s it is 469k, 654k and 719k km. Flow routing itself depends on the cell size.

## What must be true afterwards

Each of these becomes a test.

1. A road entering a town frame **is** the town's main street there (within 1 m, by construction).
2. No road is in water except on a marked bridge, ford or ferry.
3. River water never rises downstream.
4. A coarser drawing of a line uses a subset of the finer drawing's points.
5. The network is the same whatever was viewed first, in the worker, the page and Node.
6. A seed gives one world. Zooming or drawing detail never changes it.

## Decisions

### 1. Simulate on one fixed level

Physics, rivers, history and roads run at **level 7** (164k hexes, about 55 km, about 10 s today). Finer detail comes from the surface layer, which refines and never re-simulates. The Resolution setting is removed from the UI. The level stays an internal parameter so tests can run at level 6.

Cost: the 655k-hex "ultra" option and the quick draft options go away.

### 2. One data structure

A plain, serialisable object built by the pipeline and stored on the world (`W.network`):

```js
{
  nodes: [{ id, p: [x, y, z], height, kind }],   // source, confluence, mouth, lake, town, junction, bridge
  edges: [{
    id, kind,          // 'river' | 'road' | 'rail'
    a, b,              // node ids
    points,            // Float64Array of unit vectors, the stored geometry
    width, cls,        // metres; road class
    flow,              // rivers: m³/s
    structures,        // roads: [{ from, to, type: 'bridge' | 'ford' | 'ferry' }]
    key                // seed for fine detail
  }]
}
```

Everything that draws, samples or plans reads this. The per-hex fields the simulation already uses (`riverOrder`, `discharge`, `roadClass`) are **derived from it**, so history, geology, hazards and economy need little or no change.

### 3. Rivers: anchors plus deterministic meanders

- Built straight after hydrology from the flow routing, as a graph split at confluences, lakes and mouths.
- A river exists where flow passes a fixed discharge (scaled by the river density setting), not a percentile of cells.
- Heights are set at nodes and interpolated along the length, so water can only fall.
- Meanders stay a pure function of the edge key and a tolerance (the current midpoint displacement), with size taken from flow and slope.

### 4. Roads: routed in two passes, then stored

- **Which towns connect, and at what class:** as today (spanning tree plus extra links by traffic).
- **Where the road actually runs:** A* on hexes four levels finer (about 3.4 km), restricted to a corridor round the coarse path, with costs from true ground slope, water and river crossings. Within about 20 km of a town it is routed once more on much finer hexes.
- Roads are routed in order of importance with a discount for reusing earlier ones, so they merge into real junctions.
- Where a road crosses a river, a bridge, ford or ferry node is recorded.
- The result is **stored** and drawn as a smooth curve. Roads get no random wiggle at fine scales.

A rough estimate is about a million ground samples for a world, which should add a few seconds at most. This is not yet measured.

### 5. Town sites come before roads

Order: terrain → climate → hydrology → **river network** → geology, biomes, hazards → history → society → **siting** → **road network** → validation.

Siting needs only coast, rivers and slope. Roads then end at the town's real position, which becomes the plan's centre.

### 6. The town planner takes the network as input

`network.clip(townPosition, width, height)` returns the rivers and roads inside the frame, in plan metres.

- Clipped roads **are** the main streets. The planner no longer invents exits or routes mains.
- Road corridors are reserved **before** ports, fields and stations are placed, so a precinct cannot cover one. Stations sit alongside the actual rail line.
- Only service roads are still routed inside the town, with precincts as obstacles.
- A settlement with no planet gets a small invented network in the same format, so the planner has one input path.

## What gets deleted

`exitHeadings`, `railHeading`, the main-road use of `roadRouter`, `avoidSites`, `headingTo`, and `riverNode`, `roadNode`, `rivers` and `roads` in `surface/field.js`.

## Who reads rivers or roads today

All of these must still work: `history`, `geology`, `hazards`, `features`, `wwn`, `transport` (access times, route planner), `settlement/generate` (site type), `settlement/sites`, `surface/field`, `surface/cover`, `surface/siting`, the planet map, the inspectors and the dossier.

## Order of work

Each step ends with the tests green, a town soundness sweep and a commit.

| Step | What | Worlds change? |
|---|---|---|
| 0 | Write the six tests above (failing ones marked `todo`) and move the town sweep into `tests/` | No |
| 1 | Fix the simulation level; remove the setting | Only for worlds not on level 7 |
| 2 | `network.js` with rivers; the surface and map read it | Yes |
| 3 | Siting before roads; two-pass road routing and crossings | Yes |
| 4 | Town planner consumes the clipped network; delete the old code | Town layouts change |
| 5 | Route planner, inspectors and dossier use the network | No |

Steps 3 and 4 are the largest and riskiest.

## Targets

- All six tests pass, none left as `todo`.
- Town sweep: no more unsound plans than today (1 of 148), aiming for none.
- World generation at level 7 stays under 15 s (about 10 s today).

## Risks

- Corridor routing may fail where the coarse path crosses a strait or gorge the fine terrain blocks. It needs a stated fallback (widen the corridor, then ferry), counted and reported.
- A main road fixed by the planet may suit a town's layout badly: through the harbour yard, or along a shore. The planner has to cope instead of moving it.
- Several town tests assume invented exits and will need rewriting, not just new golden values.
- Fixing the level does not make the physics more accurate; it only makes it consistent.

## Not in scope

Sea lanes, air links, utilities, one renderer for all ground drawing, and splitting `runHistory` or `generateSettlement`.

## Open questions

1. **Is a single level 7 acceptable**, losing the draft and ultra options? Recommended: yes.
2. **May existing seeds produce different worlds again?** Steps 2 to 4 require it.
3. **Should tech level limit river crossings** (fords and ferries below TL2, bridges above)? Recommended: yes.
