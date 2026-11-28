/**
 * What is inside a building: the rooms of each storey, laid out in its main range. Rooms follow the type of building and
 * the number of households; the same building always gives the same plan.
 */

const r = (name, share) => [name, share];

/** Ground floor and the floors above it, by what the building is. */
const PLANS = {
  home: [[r('Hall', 4), r('Kitchen', 3), r('Store', 1.5)], [r('Bedchamber', 3), r('Bedchamber', 3), r('Solar', 2)]],
  cottage: [[r('Living room', 5), r('Hearth', 2), r('Sleeping end', 3)], [r('Loft', 1)]],
  hut: [[r('Hearth room', 7), r('Store', 2)], [r('Loft', 1)]],
  shop: [[r('Shop', 5), r('Workroom', 3), r('Store', 2)], [r('Parlour', 3), r('Bedchamber', 3), r('Kitchen', 2)]],
  tavern: [[r('Common room', 6), r('Taproom', 2), r('Kitchen', 2)], [r('Guest room', 2), r('Guest room', 2), r('Keeper’s room', 2)]],
  inn: [[r('Common room', 5), r('Dining room', 3), r('Kitchen', 2), r('Office', 1)], [r('Guest room', 2), r('Guest room', 2), r('Guest room', 2), r('Guest room', 2), r('Landing', 1)]],
  temple: [[r('Nave', 6), r('Chancel', 2), r('Vestry', 1), r('Porch', 1)], [r('Gallery', 1)]],
  civic: [[r('Great hall', 5), r('Clerks’ room', 2), r('Records', 2), r('Porch', 1)], [r('Council chamber', 4), r('Offices', 3), r('Strong room', 1)]],
  school: [[r('Schoolroom', 4), r('Schoolroom', 4), r('Master’s room', 1), r('Cloakroom', 1)], [r('Schoolroom', 4), r('Library', 3)]],
  care: [[r('Reception', 2), r('Consulting room', 3), r('Dispensary', 2), r('Ward', 4)], [r('Ward', 5), r('Ward', 5), r('Store', 1)]],
  works: [[r('Workfloor', 7), r('Store', 2), r('Office', 1)], [r('Loft', 3), r('Store', 2)]],
  warehouse: [[r('Loading bay', 3), r('Bay', 6), r('Counting room', 1)], [r('Loft', 4), r('Loft', 4)]],
  office: [[r('Lobby', 2), r('Offices', 5), r('Meeting room', 2), r('Stair', 1)], [r('Offices', 4), r('Offices', 4), r('Stair', 1)]],
  military: [[r('Guardroom', 2), r('Mess', 3), r('Armoury', 2), r('Barrack room', 4)], [r('Barrack room', 5), r('Officers’ rooms', 3)]],
  farm: [[r('Kitchen', 4), r('Parlour', 3), r('Dairy', 2)], [r('Bedchamber', 3), r('Bedchamber', 3), r('Grain loft', 2)]],
};

const PLAN_OF = {
  hut: 'hut', roundhouse: 'hut', cottage: 'cottage', longhouse: 'cottage', farmstead: 'farm',
  shophouse: 'shop', shop: 'shop', bakery: 'shop', butcher: 'shop', weaver: 'shop', restaurant: 'tavern', tavern: 'tavern', inn: 'inn', supermarket: 'warehouse',
  temple: 'temple', shrine: 'temple', monastery: 'temple', hall: 'civic', court: 'civic', guildhall: 'civic', library: 'civic', theatre: 'civic', bathhouse: 'civic', markethall: 'civic',
  school: 'school', lab: 'office', office: 'office', datacentre: 'office', clinic: 'care', hospital: 'care',
  warehouse: 'warehouse', granary: 'warehouse', barracks: 'military', watch: 'military', keep: 'military', armoury: 'military', barrack: 'military',
};

/** The names and shares of the rooms of one storey. */
export function storeyRooms(b, storey) {
  const key = PLAN_OF[b.type] ?? (b.households ? 'home' : 'works');
  const flats = b.households > 2 && !['farm', 'military'].includes(key);
  if (flats) {
    // a block of flats: the households shared out over its floors round a stair
    const per = Math.max(1, Math.ceil(b.households / b.storeys)), first = storey * per + 1;
    const rooms = Array.from({ length: Math.max(1, Math.min(per, b.households - storey * per)) }, (_, i) => r(`Flat ${first + i}`, 4));
    return [...rooms, r(storey ? 'Stair' : 'Entrance and stair', 1.2)];
  }
  return PLANS[key][storey === 0 ? 0 : 1];
}

/** Cut a rectangle among rooms by their shares, always across its longer side. */
function divide(list, x, y, w, h, out) {
  if (list.length === 1) { out.push({ name: list[0][0], x, y, w, h }); return out; }
  const total = list.reduce((a, [, s]) => a + s, 0);
  let k = 0, first = 0;
  while (k < list.length - 1 && first + list[k][1] / 2 < total / 2) first += list[k++][1];
  if (!k) first = list[k++][1];
  const t = first / total;
  if (w >= h) { divide(list.slice(0, k), x, y, w * t, h, out); divide(list.slice(k), x + w * t, y, w * (1 - t), h, out); } else { divide(list.slice(0, k), x, y, w, h * t, out); divide(list.slice(k), x, y + h * t, w, h * (1 - t), out); }
  return out;
}

/**
 * The floor plans of a building, in metres of its main range: x along the street, y in from it.
 * @returns {{w:number, h:number, storeys:{name:string, rooms:{name:string,x:number,y:number,w:number,h:number}[]}[]}}
 */
export function floorPlans(b, most = 6) {
  const main = b.parts?.find((p) => p.role === 'main') ?? b.parts?.[0] ?? b;
  const w = main.w, h = main.h, storeys = [];
  const count = Math.max(1, Math.min(most, b.storeys ?? 1));
  for (let k = 0; k < count; k++) storeys.push({ name: k === 0 ? 'Ground floor' : count < (b.storeys ?? 1) && k === count - 1 ? `Floors ${k} to ${b.storeys - 1}` : `Floor ${k}`, rooms: divide(storeyRooms(b, k), 0, 0, w, h, []) });
  return { w, h, storeys };
}
