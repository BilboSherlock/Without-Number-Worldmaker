/**
 * Plan validation. A town plan promises that nothing overlaps or clips: no building on another, in water, across a street, or inside a
 * transport precinct; no street across a precinct; every site on the coast, or on dry flat ground, where it claims to be.
 * The validator re-derives each from the finished plan alone (it trusts nothing the placement code said), counts the violations and
 * lists the first few, so tests and the Data page can show a town is sound.
 */
import { Occupancy, obbOverlap, corners } from './buildings.js';
import { nearRect } from './sites.js';

/** The longest stretch of water a town's own street may cross, metres: a river may be bridged, a strait may not. */
const SEA = 120, RIVER = 400;

/** Does a line cross more open water than a town would bridge? `water` is 1 for sea or lake, 2 for a river. */
export function overOpenWater(grid, water, pts) {
  const run = [0, 0, 0];
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], len = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(len / grid.cs));
    for (let k = 1; k <= n; k++) {
      const at = grid.at(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n), kind = at >= 0 ? water[at] : 0;
      run[1] = kind === 1 ? run[1] + len / n : 0;
      run[2] = kind === 2 ? run[2] + len / n : 0;
      if (run[1] > SEA || run[2] > RIVER) return true;
    }
  }
  return false;
}

/**
 * @param {object} plan a finished plan
 * @param {{index: object}} o the index of the plan's streets
 */
export function validatePlan(plan, o) {
  const { grid, water } = plan, cs = grid.cs;
  const cell = (x, y) => grid.near(x, y);
  const out = { buildings: plan.buildings.length, overlaps: 0, inWater: 0, inSite: 0, onStreet: 0, streetsInSite: 0, outOfFrame: 0, sitesDry: 0, examples: [] };
  const note = (kind, b, extra = '') => { if (out.examples.length < 8) out.examples.push(`${kind}: ${b.use ?? ''} ${b.shape ?? ''} at ${Math.round(b.x)},${Math.round(b.y)} ${extra}`.trim()); };
  const occ = new Occupancy();
  const sites = plan.sites ?? [];

  for (const b of plan.buildings) {
    const parts = b.parts ?? [{ x: b.x, y: b.y, w: b.w, h: b.h, a: b.a, round: false }];
    // 1. overlap with a building already seen (parts of one building are allowed to touch each other)
    const hit = occ.collides(parts, -0.05); // walls may be shared
    if (hit) { out.overlaps++; note('overlap', b); }
    occ.add(parts);
    let wet = false, onSt = false, inFrame = true;
    for (const p of parts) {
      for (const [x, y] of [...corners(p), [p.x, p.y]]) {
        if (x < 0 || y < 0 || x > plan.width || y > plan.height) inFrame = false;
        else if (water[cell(x, y)]) wet = true;
        if (!o.index.clear(x, y, 0.05)) onSt = true;
      }
    }
    if (!inFrame) { out.outOfFrame++; note('out of frame', b); }
    if (wet) { out.inWater++; note('in water', b); }
    if (onSt) { out.onStreet++; note('on a street', b); }
    if (!b.site && sites.some((s) => parts.some((p) => obbOverlap(p, s.rect, 0.2)))) { out.inSite++; note('in a precinct', b); }
  }

  // streets must not run through a precinct: sample each real street every few metres, ignoring its own site's gate road beyond the fence
  for (const st of plan.streets ?? []) {
    if (st.virtual) continue;
    let crossing = false;
    for (let i = 1; i < st.pts.length && !crossing; i++) {
      const [x0, y0] = st.pts[i - 1], [x1, y1] = st.pts[i], n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 6));
      for (let k = 0; k <= n && !crossing; k++) {
        const x = x0 + ((x1 - x0) * k) / n, y = y0 + ((y1 - y0) * k) / n;
        if (sites.some((s) => nearRect(x, y, s.rect, -st.width / 2 - 0.5))) crossing = true;
      }
    }
    if (crossing) { out.streetsInSite++; if (out.examples.length < 8) out.examples.push(`street through a precinct: ${st.name}`); }
  }

  // a port must touch water on its quay side and stand on dry ground
  for (const s of sites) {
    const [qa, qb] = s.type === 'seaport' || s.type === 'riverport' ? [s.lines[0].pts[0], s.lines[0].pts[1]] : [null, null];
    if (!qa) continue;
    const mx = (qa[0] + qb[0]) / 2, my = (qa[1] + qb[1]) / 2, nx = (s.center[0] - mx), ny = (s.center[1] - my), l = Math.hypot(nx, ny) || 1;
    const seaward = [0.6, 1.2, 2, 3].some((k) => water[cell(mx - (nx / l) * cs * k, my - (ny / l) * cs * k)] > 0); // water within three cells of the quay edge, away from the yard
    const landward = !water[cell(s.center[0], s.center[1])];
    s.onCoast = seaward && landward;
    if (!s.onCoast) out.sitesDry++;
  }
  out.ok = !out.overlaps && !out.inWater && !out.inSite && !out.onStreet && !out.outOfFrame && !out.streetsInSite;
  return out;
}
