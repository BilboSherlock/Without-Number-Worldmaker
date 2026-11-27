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
| `src/settlement/plan.js` | Street rules in towns. |

## What a planet road is

Each stored road has: its line (stations about 120 m apart), design height at each (`z`), width, steepest grade, structures over water (bridge, ford, ferry), earthworks (cutting, embankment, tunnel, viaduct), class and year built.

The profile follows the ground exactly wherever the ground is within the grade. Elsewhere it runs midway between the lowest all-fill line and the highest all-cut line of that grade.

## Street rules in towns

- Streets take their widths from the standards.
- A street that would climb harder than its grade turns along the contour.
- A street arriving at another at a sliver turns to meet it square, or stops short as a close; none leaves a junction at a sliver.
- Streets filling a gap leave the street they spring from near square to it.
- Pieces cut off from the main network are joined to it (by a bridge where water lies between) or dropped if stubs.
- Lanes through large blocks are carried on to the streets they meet.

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

1. **One graph.** Town streets are not part of the world's network: routes stop at the town's edge, and a street has no identity outside its plan. The next step is one graph of ways from highway to lane, with the town planner adding to it.
2. **Streets have no profile.** They follow the ground, turned along contours, but are not graded; no steps, retaining walls or street bridges beyond the main ways.
3. **Open-country routes are coarse.** They are chosen on hexes about 3.4 km across, then aligned. Where the ground is rough the engine cuts and tunnels; it does not yet lengthen the route into switchbacks.
4. **Junctions are points.** Where planet roads meet there is no junction layout, and ways that cross do not know each other.
5. **Rail in towns** is still drawn as the main street it enters by, not as a line beside it.
6. **Beyond the central quarter** of a great city there are no streets.
7. **Land does not answer back.** Embankments do not dam water, and roads do not move with erosion or disaster.
8. A road shown in an early year has today's class.
