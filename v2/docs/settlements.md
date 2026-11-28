# Settlements: where they stand, how they grow, how far they reach

## The fault that led here

Vela's planetfall colony, starport, capital and crossroads ended with 2 people. Its carrying capacity came from blocks
208 km across, each given whole to the nearest town. A daughter town founded 154 km away in 3158 left it nearest to no
block, so its capacity became zero, and the model shrank 50,000 people to 3 in forty years. It kept every title.

Four things allowed it: all-or-nothing catchments; no floor under capacity; decline that could be any speed; and titles
that never followed the people. Each is replaced below.

## What a town can hold

A town's capacity is what its land feeds plus the work it offers.

- **Land.** The planet is cut into land blocks about 50 km across. Each block's farmland is shared among every town within
  reach, by how near each is over the ground and how large it is. Reach grows with technology. A town always has a share
  of its own ground, so neighbours take part of a catchment, never all of it.
- **Work.** A share of the people, larger in later ages, do not farm. Their places go to towns by what each offers:
  government (a capital), the port, offworld trade (the starport), roads that meet (junctions), the sea, ore and fuel
  within reach, and the pull of size itself. This gives a hierarchy of towns without any being scripted.

## How it grows and shrinks

- Below capacity a town grows by births and by newcomers. Above it, people leave at no more than 1.5% a year for towns
  with room, and none are lost on the way. Only disasters, plague, war and collapse kill quickly.
- A town too small to carry on is abandoned and becomes a ruin; its people move to the nearest town.
- Titles follow the people. A seat of government that has fallen far behind moves to the largest town of its realm. A
  starport moves when another town has grown far past the old one. The planetfall site keeps only its history.

## Planetfall, after Distant Lights

The first colony is built the way the supplement builds an outpost (worked from the owner's copy; tables are held as short
labels of our own in `data/outpost.js`).

- **Context:** why it was founded (which the world's tags lean), the kind of patron that does such things, what it makes
  now, how well it serves that purpose, and its mood. The embassy to natives is left out: planetfall worlds have none.
- **Government and site:** its form of rule, which the town keeps as its government while it is an outpost; its layout
  (which the planner follows), height of building and chronic trouble.
- **Works:** the facility list its people need, with the supplement's figures: everyone housed, everyone fed (open farms
  where air and soil allow), medicine, communications, a starport graded to its traffic, extraction or processing for
  its product, a guard where danger asks, and enough power and workspace to run them all; with staff, upkeep, payroll,
  cargo to ship in and what it digs out. Kept for the landing, and for today while it is still an outpost.
- The landing site is chosen for the reason: ore for a mine, a harbour for a depot, high ground for a garrison.
- It leans on its patron for at least a generation, until its own farmland feeds it with room to spare or it has grown past 20,000 people; a patron it
  serves badly looks away sooner. Meanwhile the supplement's events befall it (without native raids).

Not used: the supplement's tables of leaders, rivals, local relations, plot hooks and defence combat figures, and its
twists. The facility list is not yet laid out building by building on the town plan: the plan has the town's facilities
of those kinds and, when small, a minimal starport.

## How far a town reaches

A town's **footprint** is the ground it has built on or would build on, grown outward from its centre over the real
surface until it holds the town's people at the town's density. Cost of growth rises with slope and marsh and falls along
roads, so towns stretch along their roads, stop at water and cliffs, and flow round hills. There is no circle and no size
limit. The planner, the planet map, land cover and the roads all read the same footprint.

The planner draws up to 3.6 × 2.4 km about the centre street by street. A city larger than that goes on in
**quarters** about 700 m across, each planned only when it is looked at, **by the same planner as the centre**: its
ground is that nearer its middle than any other's, its main roads are the planet's roads and railways running on and the
avenues that join neighbouring middles, and its streets, blocks, plots and buildings are grown from them as a town's are.
A quarter keeps off the town's port, fields and station where they reach past the centre, and one that no way crosses is led a road in from the nearest. A corner of ground at the city's edge may front too few homes at the usual street spacing: it is laid again with its streets closer, until its people have homes, and leaves none of its ground open where it has little. No avenue of its own runs out across open water. Each takes about 0.3 s. Quarters join the route graph as they are planned.

Not yet done: quarter disasters are not scarred, and the footprint is the present one at every year of the timeline.

## Invariants

- No living town is below the size that can carry on, and none has zero capacity.
- A realm's seat is not a fraction of its largest town; the starport town is not a village beside a city.
- The people of a world are conserved: towns' totals add up to the world's population.
- A town's footprint is on dry, buildable ground, connected to its centre, and holds its people.
- The same world gives the same towns, footprints and quarters, in any order.
