// View scale (src/ui/viewScale.ts) and distance dimming (src/render/distanceFade.ts).
// Run: node --test tests/viewScale.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as scale from '../src/ui/viewScale.ts';
import { distanceFade, FADE_FLOOR } from '../src/render/distanceFade.ts';
import * as constants from '../src/core/constants.ts';

const { inUnit, niceCeil, niceFloor, tapeStep, unitFor, viewSpanKm } = scale;
const { AU_KM, LIGHT_YEAR_KM } = constants;
const close = (a, b, rel = 1e-9) => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${a} ≉ ${b}`);

test('the copied length units match core/constants', () => {
  for (const k of ['AU_KM', 'LIGHT_YEAR_KM', 'PARSEC_KM']) assert.equal(scale[k], constants[k], k);
});

test('the view span: 90° of square view at 1 km is 2 km wide; a 2:1 view is twice as wide', () => {
  close(viewSpanKm(1, 90, 1), 2);
  close(viewSpanKm(1, 90, 2), 4);
  close(viewSpanKm(1000, 90, 1), 2000);
});

test('1-2-5 rounding down and up, across decades and below 1', () => {
  assert.deepEqual([0.07, 0.3, 1, 1.9, 2, 4.99, 5, 9.9, 37].map(niceFloor), [0.05, 0.2, 1, 1, 2, 2, 5, 5, 20]);
  assert.deepEqual([0.07, 1, 1.1, 2, 2.1, 5, 5.1, 37].map(niceCeil), [0.1, 1, 2, 2, 5, 5, 10, 50]);
});

test('units step as the sky labels do: km, M km, AU, ly, kpc', () => {
  assert.equal(unitFor(0.5).label, 'm');
  assert.equal(unitFor(20_000).label, 'km');
  assert.equal(unitFor(3e6).label, 'M km');
  assert.equal(unitFor(12 * AU_KM).label, 'AU');
  assert.equal(unitFor(4 * LIGHT_YEAR_KM).label, 'ly');
  assert.equal(unitFor(50_000 * LIGHT_YEAR_KM).label, 'kpc');
  close(inUnit(12 * AU_KM).value, 12);
});

test('the tape counts in the unit of the label: km on a km scale, AU on an AU scale', () => {
  const km = tapeStep(20_000, 1440, 6);
  assert.equal(km.unit.label, 'km');
  assert.equal(km.value, 100);
  const au = tapeStep(12 * AU_KM, 1440, 6);
  assert.equal(au.unit.label, 'AU');
  close(au.value, 0.05);
  close(au.km, 0.05 * AU_KM);
  // never closer than the minimum, and less than 2.5× it (1-2-5 steps)
  for (const span of [3e3, 7.7e5, 3e8, 9e13, 4e19]) {
    const s = tapeStep(span, 1440, 6);
    assert.ok(s.px >= 6 - 1e-9 && s.px < 15 + 1e-9, `${span}: ${s.px}`);
  }
});

test('distance dimming: off, nearer than the focus and at strength 0 stay full', () => {
  assert.equal(distanceFade(1e9, 1e6, 0), 1);
  assert.equal(distanceFade(1e5, 1e6, 1), 1);
  assert.equal(distanceFade(1e9, 0, 1), 1);
});

test('distance dimming: falls on a log scale to its floor two decades beyond the focus', () => {
  close(distanceFade(10, 1, 1), 1 - (1 - FADE_FLOOR) / 2);
  close(distanceFade(100, 1, 1), FADE_FLOOR);
  close(distanceFade(1e9, 1, 1), FADE_FLOOR);
  // the same ratio dims the same at any scale
  close(distanceFade(10 * LIGHT_YEAR_KM, LIGHT_YEAR_KM, 0.5), distanceFade(10 * AU_KM, AU_KM, 0.5));
  // half strength stops halfway to the floor
  close(distanceFade(1e9, 1, 0.5), 1 - 0.5 * (1 - FADE_FLOOR));
});
