# Buildings

How a town's buildings are decided, placed and shaped. The street network, blocks, ports and walls are decided before this
(`settlement/plan.js`, `sites.js`); this is everything that stands on the plots between them.

## The faults this replaces

Measured on six towns of different ages and sizes before the change:

- Plots were cut by halving each block again and again, so many had no street frontage and houses floated in their middles.
- Plots and gardens ran into rivers.
- A district's use was given to every building in it: a city of 90,000 had 884 military buildings, 228 of them keeps.
- The number of buildings had nothing to do with the number of people: some homes held 130 to 190.
- A temple, a school or a market was a label put on a house.
- Materials were drawn at random, whatever the country round the town.

## Five layers, each from data

```
what is here          fabric.js      climate, rock, soil, forest, hazards, technology, wealth, air, gravity
who lives and works   programme.js   households by rank; every trade, service, works and public building
where plots can be    parcels.js     frontage plots along every street
what stands on them   typology.js    the catalogue of building types
                      forms.js       the footprint, roofs, yard and outbuildings of one type on one plot
fitting it together   build.js       places the programme, homes the people, dates, names and numbers
inside                rooms.js       floor plans
```

### Fabric: the local building tradition

A town builds with what its country gives. Walls and roofs are chosen by weight from what is available: stone of the rock
beneath it, timber where there is forest, brick where there is clay, earth where it is dry. Climate sets the forms: flat
roofs and courtyards in hot dry country, gables where snow lies, hips where storms come, low timber frames where the earth
shakes, pressure shells where the air cannot be breathed. Technology and gravity cap the height.

### Programme: what must be built

People first. The population is divided into households of a size that falls with technology, and into ranks from the
settlement's own social groups. Every household needs a home.

Then everything that serves them, counted from the population by technology: a baker to so many households, a smith, an inn
for travellers, a temple for a parish, a school, a clinic, a watch. The settlement's industries each add their works, and
each of its facilities gets a building of its own kind and size. A district's character draws them to it; it never turns every
house into a barracks. A small place has small forms of these: its waterworks is a well, its clerk works from a house.

### Parcels: every plot fronts a street

Plots are cut along streets, busiest first, as frontage and depth. A plot is refused where it would cross another street, a
plot already cut, water, a transport precinct or ground too steep. The corner goes to the busier street. What is left in the
middle of a block is garden and back land.

Frontage and depth come from the building type wanted there: narrow deep strips in a crowded old town (a burgage plot), a
cottage plot in a village, a wide suburban lot, a yard for a farm.

### Types and forms

Each type says when it exists (technology), whom it is for, how its plot is shaped, whether it joins its neighbours, how
far it stands back, how many households or workers it holds, how high it goes and which climates favour it. A form turns a
type and a plot into parts (main range, wing, rear range, outbuilding, tower, chimney), each with its roof, and a yard.

### Fitting

Public buildings and works are placed first, in the plots that suit them (a market and temple at the centre, tanneries and
smelters downwind at the edge, warehouses by quay or gate, farms outside). Shops and workshops take the main streets. Homes
fill outward from the centre until every household has one; where the frontage runs out, houses grow upward as far as the
tradition allows, and any shortfall is reported, never hidden.

## What each building records

Type, trade, use, storeys, households and residents, walls, roof, floor area, rank, year built, condition, name where it has
one, address, plot, and its parts. The inspector shows these and a floor plan for each storey.

## Invariants

- Nothing overlaps or clips: no building on another, in water, across a street or inside a precinct (`validate.js`).
- Every plot fronts a street, and no two plots share ground.
- Residents add up to the town's population, less those the sites and the shortfall account for.
- The same seed gives the same town.

## Sources

Plot shapes follow the narrow-frontage burgage plots of medieval chartered towns; frontage-first parcelling follows the
street-access aim of Vanegas et al., *Procedural Generation of Parcels in Urban Modeling* (2012), in our own code. Trade
ratios are order-of-magnitude figures chosen to give plausible streets, not measurements of any one town.
