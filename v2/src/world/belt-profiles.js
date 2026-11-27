/**
 * The shape of a mountain belt across its width.
 *
 * Adapted from World Orogen v3.0.1, copyright (C) 2026 Robert Aguilar, GPL-3.0,
 * https://github.com/raguilar011095/planet_heightmap_generation
 *   v2/js/terrain/profiles.js        beltProfile, stripeZone and their helpers
 *   v2/js/terrain/terrain-config.js  the crest heights, mature widths and ridge spacings per kind of belt
 * Changed for Worldmaker on 2026-11-27: belt kinds and sides are our own numbers; the split into a broad and a crest part
 * (for Orogen's evolving uplift) is left out; heights are in metres; the broken-ridge rule is taken from synthesize.js.
 *
 * Distances are km from the belt's front (the trench-side edge of a coastal range, the suture of a collision) and `reach`
 * is the belt's width. Profiles are relative: a crest is about 1, a basin below 0.
 */
import { clamp, smoothstep } from '../kernel/math.js';

export const BELT = { NONE: 0, ANDEAN: 1, LARAMIDE: 2, URAL: 3, HIMALAYAN: 4, TRANSPRESSION: 5, RIFT: 6, INTRAPLATE: 7 };
export const BELT_NAMES = ['none', 'coastal cordillera', 'high interior with block ranges', 'suture range', 'plateau collision', 'shear ridges', 'rift shoulders', 'range squeezed up inland'];
export const SIDE = { UPPER: 1, LOWER: 2 };

/** Crest height of each kind when mature and active, metres. */
export const RELIEF = [0, 3400, 1500, 1700, 3200, 1900, 1400, 3000];
/** A belt this wide counts as mature, km. */
export const REACH = [0, 450, 900, 250, 900, 80, 220, 300];
/** Spacing of the parallel ridges, km. */
export const RIDGE_SPACING = [0, 75, 190, 70, 95, 55, 90, 80];

// g: how far the belt has worn (2σ² km²): the bump smoothed by a Gaussian of std σ, exactly lower and wider, its bulk kept
const bump = (x, c, s, g = 0) => {
  if (!g) { const t = (x - c) / s; return Math.exp(-t * t); }
  const w = Math.sqrt(s * s + g), t = (x - c) / w;
  return (s / w) * Math.exp(-t * t);
};
/** 1 across u in [a, b], easing in and out over ±edge. */
const plateau = (u, a, b, edge) => smoothstep(a - edge, a + edge, u) * (1 - smoothstep(b - edge, b + edge, u));

/** A rift escarpment worn by g: its face as a worn bump is this share of its height. */
const riftWear = (c, g) => { if (!g) return 1; const s = 0.6 * c; return s / Math.sqrt(s * s + g); };

/**
 * Relative height across a belt. `jitter` (a share of the width) moves the far edge in and out, so a belt does not end
 * along a clean line.
 */
export function beltProfile(type, side, d, reach, jitter = 0, g = 0) {
  const W = Math.max(40, reach), u = d / W;
  const fade = 1 - smoothstep(0.7 + jitter, 1.05 + jitter, u);
  switch (type) {
    case BELT.ANDEAN: {
      // coastal range, fore-arc valley, the main range; in a wide belt a high plateau behind it and a back cordillera
      const s = Math.max(18, 0.04 * W), mature = smoothstep(180, 450, W);
      return fade * (0.35 * bump(d, clamp(0.07 * W, 20, 60), s, g) - 0.22 * bump(d, clamp(0.17 * W, 45, 130), s, g)
        + bump(d, clamp(0.3 * W, 70, 260), Math.max(45, 0.09 * W), g) + 0.55 * mature * plateau(u, 0.33, 0.72, 0.1)
        + 0.6 * smoothstep(200, 350, W) * bump(d, 0.76 * W, Math.max(30, 0.06 * W), g));
    }
    case BELT.LARAMIDE:
      return fade * (0.6 * bump(d, clamp(0.1 * W, 40, 150), Math.max(30, 0.05 * W), g) + 0.55 * plateau(u, 0.15, 0.86, 0.1)
        + 0.9 * bump(d, 0.88 * W, Math.max(35, 0.05 * W), g));
    case BELT.URAL:
      // one main ridge along the suture; a foreland basin on the lower plate
      return side === SIDE.LOWER
        ? fade * (0.8 * bump(d, 0, Math.max(35, 0.2 * W), g) - 0.3 * bump(d, 0.85 * W, 0.15 * W, g))
        : fade * bump(d, 0, Math.max(40, 0.25 * W), g);
    case BELT.HIMALAYAN:
      return side === SIDE.LOWER
        ? fade * (1.4 * bump(d, clamp(0.22 * W, 40, 130), Math.max(35, 0.08 * W), g) - 0.35 * bump(d, 0.86 * W, 0.12 * W, g))
        : fade * (1.0 * bump(d, clamp(0.05 * W, 20, 80), Math.max(40, 0.05 * W), g) + 0.8 * smoothstep(300, 800, W) * plateau(u, 0.1, 0.84, 0.1)
          + bump(d, 0.88 * W, Math.max(40, 0.05 * W), g));
    case BELT.TRANSPRESSION:
      return fade * bump(d, 0, Math.max(15, 0.35 * W), g);
    case BELT.RIFT: {
      // the great escarpment of a rifted margin: a steep face toward the rift, a long gentle slope inland
      const c = clamp(0.12 * W, 25, 90), k = riftWear(c, g), e = g ? c + (d - c) * k : d;
      return fade * k * (e < c ? bump(e, c, 0.6 * c) : Math.exp(-(e - c) / (0.45 * W)));
    }
    case BELT.INTRAPLATE:
      // an old weak line squeezed up far inland, its flanks thrust out over basins either side
      return fade * (0.9 * bump(d, 0, Math.max(40, 0.28 * W), g) - 0.25 * bump(d, 0.8 * W, Math.max(30, 0.15 * W), g));
    default: return 0;
  }
}

/** How strongly the belt's parallel ridges show at distance d from its front (0 to 1). */
export function stripeZone(type, side, d, reach, jitter = 0) {
  const W = Math.max(40, reach), u = d / W, edge = 1 - smoothstep(0.7 + jitter, 1 + jitter, u);
  switch (type) {
    case BELT.ANDEAN: return edge * (0.35 + 0.65 * smoothstep(0.45, 0.65, u));
    case BELT.LARAMIDE: return edge * smoothstep(0.12, 0.3, u);
    case BELT.URAL: return edge * 0.8;
    case BELT.HIMALAYAN: return side === SIDE.LOWER ? edge * (0.4 + 0.6 * smoothstep(0.25, 0.4, u) * (1 - smoothstep(0.65, 0.8, u))) : edge * 0.5;
    case BELT.TRANSPRESSION: return edge;
    case BELT.RIFT: return 0.25 * edge;
    case BELT.INTRAPLATE: return 0.7 * edge;
    default: return 0;
  }
}

/** A ridge's value (-1 valley, +1 crest) broken by a notch (0 to 1): lowered toward the valley floors, giving gaps. */
export const broken = (v, notch) => (notch > 0 && v > -0.4 ? v - notch * (v + 0.4) : v);
