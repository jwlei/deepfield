// Which names the overlay draws (src/render/labelRules.ts).
// Run: node --test tests/labelRules.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  INTERSTELLAR_KM, overlapsAny, skyAlpha, skyWeight, starNameLimit, SYSTEM_KM, SYSTEM_STAR_NAME_MAG,
} from '../src/render/labelRules.ts';

const AU_KM = 149_597_870.7;
const PARSEC_KM = 3.0857e13;

test('the distance constants say what their comments say', () => {
  assert.ok(Math.abs(SYSTEM_KM / AU_KM - 100) < 0.01);
  assert.ok(Math.abs(INTERSTELLAR_KM / PARSEC_KM - 0.5) < 0.001);
});

test('a name is kept off a panel it touches, and only then', () => {
  const panel = [{ x: 100, y: 100, w: 50, h: 20 }];
  assert.equal(overlapsAny({ x: 140, y: 110, w: 30, h: 14 }, panel), true);
  assert.equal(overlapsAny({ x: 150, y: 110, w: 30, h: 14 }, panel), false); // edge to edge is clear
  assert.equal(overlapsAny({ x: 0, y: 0, w: 30, h: 14 }, []), false);
});

test('the sky weight runs from the planetary system out to the stars', () => {
  assert.equal(skyWeight(AU_KM), 0);
  assert.equal(skyWeight(SYSTEM_KM), 0);
  assert.equal(skyWeight(INTERSTELLAR_KM), 1);
  assert.equal(skyWeight(10 * PARSEC_KM), 1);
  const mid = skyWeight(Math.sqrt(SYSTEM_KM * INTERSTELLAR_KM));
  assert.ok(Math.abs(mid - 0.5) < 1e-9, `${mid}`);
  assert.equal(skyWeight(NaN), 0);
});

test('only the brightest stars are named near home, all of them among the stars', () => {
  assert.equal(starNameLimit(0), SYSTEM_STAR_NAME_MAG);
  assert.ok(starNameLimit(0.5) > starNameLimit(0.25));
  assert.equal(starNameLimit(1), Infinity);
});

test('sky names step back near home and come forward among the stars', () => {
  assert.equal(skyAlpha(0, 0.5), 0.5);
  assert.equal(skyAlpha(1, 0.5), 1);
  assert.equal(skyAlpha(0.5, 0.5), 0.75);
  assert.equal(skyAlpha(2, 0.5), 1);
});
