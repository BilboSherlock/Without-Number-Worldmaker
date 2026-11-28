# The way engine

Roads, tracks, railways, guideways and streets, built to stated rules. This is the base to extend.

## Parts

| File | What it holds |
|---|---|
| `src/ways/standards.js` | The design standards: width, steepest grade, tightest curve, deepest cutting and highest embankment, by kind and tech level; the least junction angle. Add or change a kind of way here. |
| `src/ways/alignment.js` | Pure geometry: round corners to a radius, set stations, fit a profile to a grade, read off earthworks. |
| `src/world/connections.js` | Which places are joined, and from what year. |
| `src/network/roads.js` | Where each planet road runs: routed over the terrain, then aligned to its standard. |
| `src/surface/field.js` | The ground carries the road: formation, cuttings and embankments close in; decks over bridges and viaducts. |
| `src/render/way-paint.js` | Drawing planet ways at any scale, in the colours town streets use. |
| `src/settlement/plan.js` | Street and railway rules in towns. |
| `src/ways/graph.js` | One graph of every way, and journeys over it. |
| `src/ways/damage.js` | What the world's wars and disasters break, and until when. |
| `src/world/events.js` | Reading the history: which towns an event reached and what it did. |
| `src/ui/routes.js` | Choosing journeys on the surface map. |

## What a planet road is

Each stored road has: its line (stations about 120 m apart), design height at each (`z`), width, steepest grade, structures over water (bridge, ford, ferry), earthworks (cutting, embankment, tunnel, viaduct), class and year built.

The profile follows the ground exactly wherever the ground is within the grade. Elsewhere it runs midway between the lowest all-fill line and the highest all-cut line of that grade.

## Street rules in towns

- Streets take their widths from the standards.
- A street that would climb harder than its grade turns along the contour.
- A street arriving at another at a sliver turns to meet it square, or stops short as a close; none leaves a junction at a sliver.
- Streets filling a gap leave the street they spring from near square to it.
- Pieces cut off from the main network are joined to it (by a bridge where water lies between, never across open water: over 120 m of sea or lake, or 400 m of river) or dropped if stubs.
- Lanes through large blocks are carried on to the streets they meet.

## Railways in towns

A railway or guideway keeps its own right of way. It is not a street: nothing fronts it, no street branches off it, runs along it or ends on it, and no building stands within its corridor. Streets that meet it well off its direction cross it on the level; others stop short. A town with only a railway still gets its own local roads.

## One graph

`waysOf(W)` gives the graph of a world as it stands; `route(from, to, {year})` takes `{town}` or `{point}` at each end.

- Planet roads are its edges and junctions.
- A planned town is spliced in. Each of its main streets that is a planet road says which stretch of which road it is (`street.link`), so the planet edge is replaced by that very line, broken where streets meet it.
- A town not yet planned is crossed on the planet road. Planning it later refines the graph without moving the way through.
- A town's railways meet at one **station**, set back along its greatest line (`network/roads.js`): no line runs into the middle. No other railway crosses that ring either: junctions inside it move out and passing lines go round. A road takes people from the station into town, and the station yard of the plan starts where the lines end.
- Trains are boarded only at stations: in the graph each station's rails end on a platform reached on foot from its road.
- Time: speeds by tech level from the standards (below). Journeys are chosen by the time that passes, nights included; the hours under way are told too. Climbing costs an hour for every 600 m on foot or by cart (Naismith's rule); fords delay only those.
- A way is closed before the year it was built, and while it is broken.

To extend it, add edges with a length, a class, times each way and a year: bus lines or canals need no other change.

## Speeds

Km/h while under way, stops included. Road travellers halt for the night (8 hours a day on foot or by cart, 10 to 12 with motors); trains, guideways, ships and aircraft do not.

| Tech level | 0 | 1 | 2 | 3 | 4 |
|---|---|---|---|---|---|
| Road | 4.2 | 5 | 15 | 60 | 90 |
| Track | 2.6 | 3.2 | 8 | 25 | 30 |
| Railway | | | 35 | 90 | 120 |
| Maglev | | | | | 300 |
| Sea | 4.5 | 6 | 14 | 22 | 30 |

The same figures set the access field (hours to the starport), how much each class of way eases travel while the history builds the network, and how far trade reaches in each age.

## War and disaster

The history's wars and disasters name the towns they reached. Each kind can break only what it plausibly would, near those towns, more often the more severe it was: floods take bridges and fords; earthquakes bridges, viaducts and tunnels; landslides deep cuttings and tunnels; wars bridges and viaducts. Repairs take about 8 years at TL0 and 1 at TL4. A broken way is closed, crossed out on the map and named in the town's panel; a journey goes round it and says so, or says the road is cut. Nothing is decided by dice at view time, so a world always has the same damage in the same year.

## Measured

Over 16 towns on each of two worlds, before and after:

| | Before | After |
|---|---|---|
| Planet railway over 2.5% grade | 3 to 24% of its length | none |
| Town junctions with ways under 45 degrees apart | 24 to 26% | 5 to 7% |
| Separate street networks per town | 3.4 | 1.2 to 1.3 |
| Street length cut off from the main network | 3 to 4% | 0.1% or less |

Over the sweep's 148 towns the same rules leave 15 to 20% less street in towns and cities (crossing and loose pieces are gone), with the same people housed and 3 to 6% more buildings. Some large blocks in cities are left less filled.

## Not yet integrated

In rough order of what they would unlock:

1. **No traffic loads the graph.** The trade towns record comes from the demand between them, not from journeys over these edges.
2. **One corridor, one way.** A road link that shares a railway's line has no road beside the rails, except from a town's station into town.
3. **Open-country routes are coarse.** They are chosen on hexes about 3.4 km across, then aligned. Where the ground is rough the engine cuts and tunnels; it does not yet lengthen the route into switchbacks.
4. **Junctions are points.** Where planet roads meet there is no junction layout, and ways that cross do not know each other.
5. **A great city's far quarters** are in the graph once planned; a journey to a point in one plans the quarters on the way. Quarters off that way stay unplanned and are not crossed.
6. **Land does not answer back.** Embankments do not dam water, and roads do not move with erosion.
7. A road shown in an early year has today's class.

Streets have no height profile of their own. It was measured: they exceed their grade on under 0.1% of their length, because towns stand on gentle ground and streets turn along contours.
