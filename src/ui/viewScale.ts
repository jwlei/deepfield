/**
 * The scale of the view, for the scale ruler in the top bar: how wide the view is from edge to edge
 * at the distance being looked at, written in a unit that suits it, and round tick spacings.
 *
 * No imports (the tests load it with plain Node, which wants file extensions the app's imports do
 * not carry).
 */

/** the values of core/constants (a test keeps them equal) */
export const AU_KM = 149_597_870.7;
export const LIGHT_YEAR_KM = 9.4607e12;
export const PARSEC_KM = 3.0857e13;

/** Width of the view (km) edge to edge at `focusKm`, for a vertical field of view and an aspect ratio */
export function viewSpanKm(focusKm: number, vFovDeg: number, aspect: number): number {
  return 2 * focusKm * Math.tan((vFovDeg * Math.PI) / 360) * aspect;
}

/** The largest 1-2-5 number (…, 0.5, 1, 2, 5, 10, …) at or below `x` (x > 0) */
export function niceFloor(x: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  const m = x / p;
  // the small slack keeps 5 from landing on 2 when floating point gives 4.9999…
  return (m >= 5 - 1e-9 ? 5 : m >= 2 - 1e-9 ? 2 : 1) * p;
}

/** The smallest 1-2-5 number at or above `x` (x > 0) */
export function niceCeil(x: number): number {
  const f = niceFloor(x);
  if (f >= x * (1 - 1e-9)) return f;
  const p = Math.pow(10, Math.floor(Math.log10(f)));
  const m = Math.round(f / p);
  return (m === 1 ? 2 : m === 2 ? 5 : 10) * p;
}

export interface ScaleUnit {
  label: string;
  km: number;
  /** this unit is used from here up (km) */
  from: number;
}

/** One unit per scale, the same steps as the sky labels (fmtScaleDistance), with metres and km below */
export const SCALE_UNITS: readonly ScaleUnit[] = [
  { label: 'm', km: 1e-3, from: 0 },
  { label: 'km', km: 1, from: 1 },
  { label: 'M km', km: 1e6, from: 1e6 },
  { label: 'AU', km: AU_KM, from: 0.5 * AU_KM },
  { label: 'ly', km: LIGHT_YEAR_KM, from: 0.1 * LIGHT_YEAR_KM },
  { label: 'kpc', km: 1e3 * PARSEC_KM, from: 1e3 * LIGHT_YEAR_KM },
  { label: 'Mpc', km: 1e6 * PARSEC_KM, from: 1e6 * PARSEC_KM },
  { label: 'Gly', km: 1e9 * LIGHT_YEAR_KM, from: 1e9 * PARSEC_KM },
];

export function unitFor(km: number): ScaleUnit {
  let u = SCALE_UNITS[0];
  for (const c of SCALE_UNITS) if (km >= c.from) u = c;
  return u;
}

/** A length as a value in its unit: 1.8e9 km → { value: 12.03…, unit: AU } */
export function inUnit(km: number): { value: number; unit: ScaleUnit } {
  const unit = unitFor(km);
  return { value: km / unit.km, unit };
}

/**
 * The tape's tick spacing: a 1-2-5 step of the unit the view's width is written in, no closer than
 * `minPx` on screen. On a kilometre scale the ticks count kilometres, on an AU scale AU, so the
 * long ticks land on round values of the unit the label shows.
 */
export function tapeStep(spanKm: number, widthPx: number, minPx: number): { unit: ScaleUnit; value: number; km: number; px: number } {
  const unit = unitFor(spanKm);
  const value = niceCeil(((spanKm / unit.km) * minPx) / widthPx);
  const km = value * unit.km;
  return { unit, value, km, px: (km / spanKm) * widthPx };
}
