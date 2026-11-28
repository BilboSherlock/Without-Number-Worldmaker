/**
 * Towns as part of the ground.
 *
 * A town plan is drawn up in metres on the plane that touches the planet at the town's position (x east, y south). Placing it
 * here makes it part of the surface: any point of the planet can be asked what the town has made of it, the town's
 * earthworks (land reclaimed for a quay, a berth dredged) change what the surface says is there, nothing wild grows on its
 * streets and roofs, and the renderers draw it with the same projection as the ground round it. The conversion between a
 * plan point and a point of the planet is exact both ways, so a town is 1:1 and never merely laid over the map.
 */
import { tangentFrame } from '../kernel/hexgrid.js';
import { townVector } from './siting.js';
import { WINDOW } from './footprint.js';

/** What a point of a town is. */
export const TOWN = { STREET: 1, BUILDING: 2, LOT: 3, PARK: 4, SITE: 5, FIELD: 6, SUBURB: 7, VERGE: 8 };

const BUCKET = 32; // metres: the building index

function inPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const inPart = (x, y, p) => {
  const c = Math.cos(p.a), s = Math.sin(p.a), dx = x - p.x, dy = y - p.y, u = dx * c + dy * s, v = -dx * s + dy * c;
  return p.round ? (u / (p.w / 2)) ** 2 + (v / (p.h / 2)) ** 2 <= 1 : Math.abs(u) <= p.w / 2 && Math.abs(v) <= p.h / 2;
};

export class PlacedTown {
  /**
   * @param {object} surface the planet's continuous surface
   * @param {object} town the planet's settlement
   * @param {object} plan its street plan (not a schematic one)
   * @param {object} S the generated settlement
   */
  constructor(surface, town, plan, S) {
    this.surface = surface; this.town = town; this.plan = plan; this.S = S;
    this.centre = townVector(surface.W, town);
    this.frame = tangentFrame(this.centre);
    this.Rm = surface.Rm;
    // the ground its people cover, and how far from the centre anything of this town can be
    this.footprint = plan.footprint;
    const box = this.footprint.box;
    this.reach = Math.max(Math.hypot(plan.width, plan.height) / 2, Math.hypot(Math.max(-box[0], box[2]), Math.max(-box[1], box[3])) + this.footprint.s);
    this.cosReach = Math.cos(Math.min(1, (this.reach + 50) / this.Rm));
    this.buildings = new Map();
    plan.buildings.forEach((b, i) => {
      for (const p of b.parts ?? [b]) {
        const r = Math.hypot(p.w, p.h) / 2;
        for (let gy = Math.floor((p.y - r) / BUCKET); gy <= Math.floor((p.y + r) / BUCKET); gy++) {
          for (let gx = Math.floor((p.x - r) / BUCKET); gx <= Math.floor((p.x + r) / BUCKET); gx++) {
            const key = gy * 100003 + gx, list = this.buildings.get(key);
            if (list) list.push(i); else this.buildings.set(key, [i]);
          }
        }
      }
    });
    this.lots = new Map();
    for (const lot of plan.lots ?? []) {
      const xs = lot.poly.map((p) => p[0]), ys = lot.poly.map((p) => p[1]);
      for (let gy = Math.floor(Math.min(...ys) / BUCKET); gy <= Math.floor(Math.max(...ys) / BUCKET); gy++) {
        for (let gx = Math.floor(Math.min(...xs) / BUCKET); gx <= Math.floor(Math.max(...xs) / BUCKET); gx++) {
          const key = gy * 100003 + gx, list = this.lots.get(key);
          if (list) list.push(lot); else this.lots.set(key, [lot]);
        }
      }
    }
  }

  /** The plot holding a plan point in `year`, or undefined. */
  lotAt(x, y, year = Infinity) {
    return this.lots.get(Math.floor(y / BUCKET) * 100003 + Math.floor(x / BUCKET))?.find((l) => l.built <= year && inPoly(x, y, l.poly));
  }

  /** The plan point of a point of the planet, or null when it is nowhere near the town. */
  toPlan(p) {
    const c = this.centre, d = p[0] * c[0] + p[1] * c[1] + p[2] * c[2];
    if (d < this.cosReach) return null;
    const k = this.Rm / d, { east, north } = this.frame;
    return [this.plan.width / 2 + (p[0] * east[0] + p[1] * east[1] + p[2] * east[2]) * k, this.plan.height / 2 - (p[0] * north[0] + p[1] * north[1] + p[2] * north[2]) * k];
  }

  /** Whether a plan point is on the ground the town covers. */
  covers(x, y) { return this.footprint.contains(x - this.plan.width / 2, y - this.plan.height / 2); }

  /** The point of the planet at a plan point. */
  toVec(x, y) { return this.surface.offset(this.centre, x - this.plan.width / 2, this.plan.height / 2 - y, this.frame); }

  /** The building standing at a plan point in `year`, or -1. */
  buildingAt(x, y, year = Infinity) {
    const list = this.buildings.get(Math.floor(y / BUCKET) * 100003 + Math.floor(x / BUCKET));
    if (!list) return -1;
    for (let k = list.length - 1; k >= 0; k--) {
      const b = this.plan.buildings[list[k]];
      if (b.built <= year && (b.parts ?? [b]).some((q) => inPart(x, y, q))) return list[k];
    }
    return -1;
  }

  /**
   * What the town makes of a plan point.
   * @returns {{kind:number, at:number, building:number, block:number, x:number, y:number}|null}
   */
  at(x, y, year = Infinity) {
    const plan = this.plan, at = x >= 0 && y >= 0 && x <= plan.width && y <= plan.height ? plan.grid.at(x, y) : -1;
    const hit = (kind, building = -1, block = -1) => ({ kind, at, building, block, x, y });
    if (at >= 0) {
      if (plan.reserved?.[at] && plan.sites.some((s) => inPoly(x, y, s.poly))) return hit(TOWN.SITE, this.buildingAt(x, y, year));
      const building = this.buildingAt(x, y, year);
      if (building >= 0) return hit(TOWN.BUILDING, building, plan.buildings[building].block);
      if (plan.water[at]) return null; // water is the surface's to describe
      if (plan.street[at]) return hit(TOWN.STREET);
      const id = plan.blockId[at];
      if (id >= 0 && plan.blocks[id].open && (plan.blocks[id].firstBuilt ?? plan.blocks[id].built) <= year) return hit(TOWN.PARK, -1, id);
      const lot = this.lotAt(x, y, year);
      if (lot) return hit(TOWN.LOT, -1, lot.block);
      if (plan.parcels?.parcel[at] >= 0) return hit(TOWN.FIELD);
    }
    // the rest of the town's ground is back land and verges near the centre, and the outer city past what is drawn
    const fx = x - plan.width / 2, fy = y - plan.height / 2;
    if (!this.footprint.contains(fx, fy)) return null;
    if (Math.abs(fx) <= WINDOW[0] && Math.abs(fy) <= WINDOW[1]) return at >= 0 && plan.water[at] ? null : hit(TOWN.VERGE);
    return hit(TOWN.SUBURB);
  }

  /** The footprint as plain data, for the ground workers: they lay no road earthworks inside it. */
  ground() {
    return { centre: this.centre, east: this.frame.east, north: this.frame.north, cosReach: this.cosReach, s: this.footprint.s, cells: this.footprint.cells };
  }

  /**
   * The town's earthworks at a plan point: where it has filled water or dug it, the height above its datum and whether it
   * is now wet; null where the ground is as nature left it.
   */
  earthwork(x, y) {
    const plan = this.plan;
    if (!plan.naturalWater || x < 0 || y < 0 || x > plan.width || y > plan.height) return null;
    const at = plan.grid.at(x, y);
    if (at < 0 || !plan.water[at] === !plan.naturalWater[at]) return null;
    return { wet: plan.water[at], z: plan.datum + plan.elev[at] };
  }
}

/** Put a town on its planet's surface (again, if its plan has changed). Returns the placed town, or null for a schematic. */
export function placeTown(surface, town, plan, S) {
  const placed = surface.towns.get(town.id);
  if (placed?.plan === plan) return placed;
  if (!plan || plan.schematic) {
    if (surface.towns.delete(town.id)) surface.townVersion++;
    return null;
  }
  const next = new PlacedTown(surface, town, plan, S);
  surface.towns.set(town.id, next);
  surface.townVersion++;
  return next;
}

/** The town at a point of the planet: the placed town and what it makes of the point, or null. */
export function townAt(surface, p, year = Infinity) {
  for (const placed of surface.towns.values()) {
    const q = placed.toPlan(p);
    if (!q) continue;
    if (placed.town.founded > year) continue;
    const hit = placed.at(q[0], q[1], year);
    if (hit) return { placed, ...hit };
  }
  return null;
}
