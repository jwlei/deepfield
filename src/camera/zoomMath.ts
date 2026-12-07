/**
 * Zoom toward a spot: the geometry behind wheel and pinch in orbit mode. The camera and the orbit
 * pivot are scaled together about the point P under the pointer. Every direction from the camera
 * is kept, so the pivot stays at the centre of the screen and P stays under the fingers, as on a map.
 *
 * Only three.js (the tests load it with plain Node, which resolves bare package names).
 */
import { Vector3, type Quaternion } from 'three';

const _d = new Vector3();
const _w = new Vector3();

/**
 * The unit ray (current frame) from the camera through screen point (x, y), CSS px, for a camera
 * looking down its -Z with vertical field of view `fovRad`.
 */
export function screenRay(x: number, y: number, w: number, h: number, fovRad: number, q: Quaternion, out: Vector3): Vector3 {
  const t = Math.tan(fovRad / 2);
  return out.set(((2 * x) / w - 1) * t * (w / h), (1 - (2 * y) / h) * t, -1).normalize().applyQuaternion(q);
}

/**
 * Where `ray` (unit, from `cam`) meets the plane through the pivot that faces the camera (normal
 * `forward`): the spot under the pointer at the pivot's depth. Null when the ray does not reach it.
 */
export function pointOnPivotPlane(cam: Vector3, ray: Vector3, forward: Vector3, pivot: Vector3, out: Vector3): Vector3 | null {
  const cos = ray.dot(forward);
  if (cos < 1e-3) return null;
  const depth = _d.copy(pivot).sub(cam).dot(forward) / cos;
  if (!(depth > 0)) return null;
  return out.copy(ray).multiplyScalar(depth).add(cam);
}

/** Scale `v` by `f` about `p`, in place: v' = p + (v − p)·f */
export function scaleAbout(v: Vector3, p: Vector3, f: number): Vector3 {
  return v.sub(p).multiplyScalar(f).add(p);
}

/** Zoom factor `f` limited so the camera, `distKm` from P, ends no nearer to it than `minKm` */
export function clampToDistance(distKm: number, f: number, minKm: number): number {
  if (f >= 1) return f;
  return Math.min(1, Math.max(f, minKm / distKm));
}

/**
 * Zoom factor `f` limited so the camera, moving from `cam` toward `p`, stays outside the sphere
 * (`centre`, `radius`): the followed body, when the spot zoomed toward lies beside or behind it.
 * The camera at factor k is p + (cam − p)·k; it touches the sphere at the larger root of
 * |p − centre + (cam − p)·k|² = radius².
 */
export function clampOutsideSphere(cam: Vector3, p: Vector3, centre: Vector3, radius: number, f: number): number {
  if (f >= 1) return f;
  const d = _d.copy(cam).sub(p);
  const w = _w.copy(p).sub(centre);
  const a = d.dot(d);
  if (a === 0) return f;
  const b = 2 * w.dot(d);
  const c = w.dot(w) - radius * radius;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return f;
  const k = (-b + Math.sqrt(disc)) / (2 * a);
  return k < 1 && f < k ? k : f;
}
