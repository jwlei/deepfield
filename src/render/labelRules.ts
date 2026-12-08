/**
 * Which names the overlay draws, and how strongly: what keeps the scene's labels off the
 * interface, and what ranks them by where the camera is. In the planetary system the bodies
 * carry the names; stars and deep-sky objects step back (fainter, only the brightest stars)
 * and come forward as the camera leaves for interstellar space.
 *
 * No imports: the tests load it with plain Node.
 */

/** A screen rectangle (CSS px) */
export interface Box { x: number; y: number; w: number; h: number }

/** `true` when `b` overlaps any of `rects` */
export function overlapsAny(b: Box, rects: readonly Box[]): boolean {
  for (const o of rects) {
    if (b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y) return true;
  }
  return false;
}

/** within this distance of the system's star (km, 100 AU) the camera is in the planetary system */
export const SYSTEM_KM = 1.496e10;
/** from this distance (km, about half a parsec) it is among the stars */
export const INTERSTELLAR_KM = 1.543e13;

/**
 * How far out among the stars the camera is: 0 inside the planetary system, 1 in interstellar
 * space, on a log scale between (three decades: the change is gradual as you pull away).
 */
export function skyWeight(kmFromStar: number): number {
  if (!(kmFromStar > SYSTEM_KM)) return 0;
  if (kmFromStar >= INTERSTELLAR_KM) return 1;
  return Math.log(kmFromStar / SYSTEM_KM) / Math.log(INTERSTELLAR_KM / SYSTEM_KM);
}

/** magnitude limit of star names in the planetary system: the dozen or so brightest */
export const SYSTEM_STAR_NAME_MAG = 1;

/** Star names fainter than this magnitude are left out at `weight`; no limit once among the stars */
export function starNameLimit(weight: number): number {
  return weight >= 1 ? Infinity : SYSTEM_STAR_NAME_MAG + 5 * weight;
}

/** opacity of star names, and of deep-sky names and rings, in the planetary system */
export const SYSTEM_STAR_ALPHA = 0.55;
export const SYSTEM_DEEP_SKY_ALPHA = 0.5;

/** opacity factor of a kind of sky label at `weight`, from its in-system `floor` up to 1 */
export function skyAlpha(weight: number, floor: number): number {
  return floor + (1 - floor) * Math.min(1, Math.max(0, weight));
}

/** a sky label this close to the selection (CSS px) marks the same object */
export const SAME_SPOT_PX = 6;

/**
 * `true` when a sky label (`name` at x, y) is the selection again, listed in another catalogue:
 * the same name, or drawn on the selection's spot (`selX`, `selY`; NaN when off screen). The
 * reticle names the selection; a second name and ring beside it read as a second object.
 */
export function isSelectionSpot(name: string, x: number, y: number, selName: string | null, selX: number, selY: number): boolean {
  return name === selName || Math.hypot(x - selX, y - selY) < SAME_SPOT_PX;
}
