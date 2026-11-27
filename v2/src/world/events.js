/**
 * Reading the world's history: which towns an event reached, and what it did to what was built there. The world's history is
 * the only record of a planet's wars and disasters; town pages, town plans and the roads all read it from here.
 */

/** Did this event reach the town? */
export const touches = (e, id) => e.city === id || (e.towns?.includes(id) ?? false);

const HARM = { quake: 'earthquake', flood: 'flood', tsunami: 'flood', wildfire: 'fire', volcano: 'fire', landslide: 'landslide', cyclone: 'storm' };

/** The physical damage an event does: 'war', 'earthquake', 'flood', 'fire', 'landslide', 'storm', or null for none. */
export const harmOf = (e) => (e.type === 'war' ? 'war' : e.type === 'disaster' ? HARM[e.hazard] ?? null : null);
