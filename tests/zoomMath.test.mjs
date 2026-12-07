// Zoom toward a point (src/camera/zoomMath.ts).
// Run: node --test tests/zoomMath.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { clampOutsideSphere, clampToDistance, scaleAbout } from '../src/camera/zoomMath.ts';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);
const nearV = (a, b, eps = 1e-9) => { near(a.x, b.x, eps); near(a.y, b.y, eps); near(a.z, b.z, eps); };

test('zooming about P keeps P in place on screen and the pivot at the centre', () => {
  const cam = new Vector3(0, 0, 10), pivot = new Vector3(0, 0, 0), p = new Vector3(10, 0, 0);
  const toP = p.clone().sub(cam).normalize(), toPivot = pivot.clone().sub(cam).normalize();
  scaleAbout(cam, p, 0.5);
  scaleAbout(pivot, p, 0.5);
  nearV(p.clone().sub(cam).normalize(), toP);
  nearV(pivot.clone().sub(cam).normalize(), toPivot);
  // the pivot slid sideways toward P, at half the distance
  nearV(pivot, new Vector3(5, 0, 0));
  near(cam.distanceTo(pivot), 5);
});

test('the camera stops at the minimum distance, and zooming out is never limited', () => {
  near(clampToDistance(100, 0.5, 10), 0.5);
  near(clampToDistance(100, 0.01, 10), 0.1);
  assert.equal(clampToDistance(5, 0.5, 10), 1);
  assert.equal(clampToDistance(5, 2, 10), 2);
});

test('zooming toward a spot behind the followed body stops at its surface', () => {
  const centre = new Vector3(0, 0, 0), r = 1;
  const cam = new Vector3(0, 0, 10), p = new Vector3(0, 0, -5);
  const k = clampOutsideSphere(cam, p, centre, r, 0.01);
  near(scaleAbout(cam.clone(), p, k).distanceTo(centre), r);
  // straight at the centre this is the old zoom: radius / distance
  near(clampOutsideSphere(new Vector3(0, 0, 10), centre, centre, r, 0.01), 0.1);
  // a path that passes beside the body is not limited
  near(clampOutsideSphere(new Vector3(5, 0, 10), new Vector3(5, 0, -5), centre, r, 0.01), 0.01);
});
