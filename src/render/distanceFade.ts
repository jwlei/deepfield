/**
 * Distance dimming (Settings › Display): markers and names of things far beyond the one being
 * looked at fade, so the neighbourhood of the focus reads first and the rest of the sky steps back.
 *
 * No DOM and no three.js: the tests load it.
 */

/** decades of distance beyond the focus over which a marker fades down to its floor */
export const FADE_DECADES = 2;
/** the faintest a marker gets at full strength: still there when looked for */
export const FADE_FLOOR = 0.15;

/**
 * Alpha multiplier (FADE_FLOOR … 1) for something `distKm` from the camera while the focus is
 * `focusKm` away. Nothing nearer than the focus dims; beyond it the fade runs on a log scale, so
 * a planet ten times farther is dimmed as much at the scale of moons as at the scale of galaxies.
 * `strength` 0 is off, 1 is the full fade.
 */
export function distanceFade(distKm: number, focusKm: number, strength: number): number {
  if (!(strength > 0) || !(focusKm > 0) || !(distKm > focusKm)) return 1;
  const t = Math.min(1, Math.log10(distKm / focusKm) / FADE_DECADES);
  return 1 - Math.min(strength, 1) * (1 - FADE_FLOOR) * t;
}
