# Systems: who owns what, and how to check it

Each job has one owner. Before writing anything, look for it:

```
npm run find -- <word>        # where a thing is defined, who uses it, which module speaks of it
```

## Owners

| Job | Owner |
|---|---|
| Hexes on the planet; the town plan's working hexes | `kernel/hexgrid.js`; `settlement/hexraster.js` |
| Ground at any point of a planet (height, water, what is built) | `surface/field.js` (`surfaceOf`) |
| The world pipeline | `world/pipeline.js` |
| What each town can hold; the planetfall colony | `world/catchment.js`; `world/colony.js` + `data/outpost.js` |
| Rules a finished world must keep | `world/validate.js` (dossier, tests and doctor all read it) |
| Where roads and railways run; where a town's station is | `network/roads.js` |
| Journeys over those ways and town streets | `ways/graph.js` |
| Trade a town sees; what it lives by; what the world makes and wants | `world/commerce.js`; `settlement/industry.js` |
| The ground a town covers | `surface/footprint.js` |
| A town's streets, blocks, plots and buildings, **including quarters of great cities** | `settlement/plan.js` |
| Where a great city's quarters lie (they are planned by the line above) | `settlement/quarters.js` |
| Ports, fields, airports, stations | `settlement/sites.js` |
| A town placed on the planet | `surface/towns.js` |
| Rules a finished plan must keep | `settlement/validate.js` |
| A world sent between threads | `packWorld` (`world/pipeline.js`), `unpackWorld` (`app/sim-client.js`) |

`npm run check` warns when two modules export the same name; names that are rightly shared are listed, with why, in
`tests/tools/check.mjs`.

## The tools

| Command | What it does | About |
|---|---|---|
| `npm run check` | parse errors, broken imports, layers reaching upward, mixed line endings; duplicate and unused exports, cycles | 5 s |
| `npm run test:changed` | the check, then only test files that reach what changed since the last commit | |
| `npm test` | the check, fixture worlds made side by side, every test; prints only failures and the slowest | 1–2 min |
| `npm test -- rail -t "boarded"` | only matching files and test names | |
| `npm run golden` | accept the fixture worlds as they now are; a failure first says which stage moved and by how much | |
| `npm run doctor` | fixture worlds: world rules and unjoined links, then telling towns and a great city's quarters planned and checked; `-- --vault` for your own worlds; `-- Vela` for one | 1 min; vault 10 min |
| `npm run draw -- Earthlike largest --city` | town plans as PNG, with faults printed; `--vault`, `--span`, `--px` | seconds |
| `npm run sweep` | 148 towns across every tech level and site, compared with the last run | 1 min |

Generated worlds are kept in `tests/.cache`, keyed by the source that makes them, compressed and capped at 3 GB. A world
is made again only when something the pipeline reads has changed. Set `FRESH=1` to ignore the cache.
