// Culling chunks of the deep star tiers (src/data/starChunks.ts).
// Run: node --test tests/starChunks.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { CHUNK, chunkBounds, chunkVisible, spatialOrder } from '../src/data/starChunks.ts';

/** small deterministic PRNG (mulberry32) */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** apparent magnitude of star k from the camera, as stars.vert computes it */
function apparent(stars, k, cam, drift) {
  const { positions: p, velocities: v, absMags } = stars;
  const dx = p[k * 3] + v[k * 3] * drift - cam[0];
  const dy = p[k * 3 + 1] + v[k * 3 + 1] * drift - cam[1];
  const dz = p[k * 3 + 2] + v[k * 3 + 2] * drift - cam[2];
  return absMags[k] + 5 * Math.log10(Math.max(Math.hypot(dx, dy, dz), 1e-7)) - 5;
}

function layout(stars) {
  const order = spatialOrder(stars.positions, stars.mags, stars.absMags.length);
  return { order, chunks: chunkBounds(order, stars.positions, stars.velocities, stars.absMags) };
}

/** stars the shader would draw that sit in a culled chunk, and the share of stars the CPU still draws */
function check(stars, { order, chunks }, cam, drift, magLimit) {
  let missed = 0, drawn = 0;
  for (let s = 0; s < order.length; s++) {
    const c = Math.floor(s / CHUNK);
    const shown = chunkVisible(chunks, c, cam[0], cam[1], cam[2], drift, magLimit);
    if (shown) drawn++;
    else if (apparent(stars, order[s], cam, drift) <= magLimit) missed++;
  }
  return { missed, share: drawn / order.length };
}

function synthetic(n, seed) {
  const r = rng(seed);
  const positions = new Float32Array(n * 3), velocities = new Int16Array(n * 3), absMags = new Float32Array(n), mags = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    // denser toward the centre, like a magnitude-limited catalogue around the Sun
    const radius = 1500 * r() ** 2, u = 2 * r() - 1, phi = 2 * Math.PI * r(), s = Math.sqrt(1 - u * u);
    positions[k * 3] = radius * s * Math.cos(phi); positions[k * 3 + 1] = radius * u; positions[k * 3 + 2] = radius * s * Math.sin(phi);
    for (let a = 0; a < 3; a++) velocities[k * 3 + a] = Math.round((r() - 0.5) * 1200);
    absMags[k] = -6 + 22 * r();
    mags[k] = absMags[k] + 5 * Math.log10(Math.max(radius, 1e-6)) - 5;
  }
  return { positions, velocities, absMags, mags };
}

test('spatialOrder is a permutation', () => {
  const stars = synthetic(50_000, 1);
  const seen = new Uint8Array(50_000);
  for (const k of spatialOrder(stars.positions, stars.mags, 50_000)) seen[k]++;
  assert.ok(seen.every((v) => v === 1));
});

test('never culls a star the shader would draw (random cameras, epochs and daylight)', () => {
  const stars = synthetic(120_000, 2);
  const lay = layout(stars);
  const r = rng(3);
  for (let i = 0; i < 60; i++) {
    // a third right next to a star, a third in the Solar System, where the tests are tightest
    const k = Math.floor(r() * 120_000);
    const cam = i % 3 === 0
      ? [stars.positions[k * 3] + (r() - 0.5) * 1e-3, stars.positions[k * 3 + 1] + (r() - 0.5) * 1e-3, stars.positions[k * 3 + 2] + (r() - 0.5) * 1e-3]
      : i % 3 === 1 ? [(r() - 0.5) * 1e-3, (r() - 0.5) * 1e-3, (r() - 0.5) * 1e-3]
        : [(r() - 0.5) * 3000, (r() - 0.5) * 3000, (r() - 0.5) * 3000];
    const drift = (r() - 0.5) * 0.4;
    const magLimit = 8.5 - 13 * r();
    assert.equal(check(stars, lay, cam, drift, magLimit).missed, 0, `camera ${cam}, drift ${drift}, limit ${magLimit}`);
  }
});

test('culls everything from far outside', () => {
  const stars = synthetic(60_000, 4);
  assert.equal(check(stars, layout(stars), [1e5, 0, 0], 0, 8.5).share, 0);
});

/** a tier file as StarTiers.worker parses it (positions, velocities, absolute magnitudes) */
function tier(file) {
  const b = readFileSync(file);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = dv.getUint32(8, true), rec = dv.getUint32(12, true), gaiaIds = dv.getUint32(20, true) === 2;
  const positions = new Float32Array(n * 3), velocities = new Int16Array(n * 3), absMags = new Float32Array(n), mags = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const o = 24 + k * rec;
    for (let a = 0; a < 3; a++) positions[k * 3 + a] = dv.getFloat32(o + a * 4, true);
    const q = o + 16 + (gaiaIds ? 8 : 4);
    for (let a = 0; a < 3; a++) velocities[k * 3 + a] = dv.getInt16(q + a * 2, true);
    const d = Math.hypot(positions[k * 3], positions[k * 3 + 1], positions[k * 3 + 2]);
    mags[k] = dv.getUint8(o + 12) / 10 - 5;
    absMags[k] = mags[k] - 5 * Math.log10(Math.max(d, 1e-6) / 10);
  }
  return { positions, velocities, absMags, mags };
}

for (const name of ['stars-gcns.bin', 'stars-tycho-a.bin', 'stars-tycho-b.bin', 'stars-tycho-c.bin']) {
  const file = new URL(`../public/data/${name}`, import.meta.url);
  test(`${name}: nothing visible is culled, and from home almost all of the tier is`, { skip: !existsSync(file) }, (t) => {
    const stars = tier(file);
    const lay = layout(stars);
    const cams = { home: [[1e-5, -2e-5, 1e-5], 8.5], dusk: [[0, 0, 0], 5.3], day: [[0, 0, 0], -4.5], vega: [[3, 7, 1], 8.5], far: [[200, -150, 150], 8.5] };
    const shares = {};
    for (const [label, [cam, limit]] of Object.entries(cams)) {
      const { missed, share } = check(stars, lay, cam, 0, limit);
      assert.equal(missed, 0, `${label}: ${missed} visible stars culled`);
      shares[label] = share;
    }
    t.diagnostic(`${stars.absMags.length} stars, drawn: ${Object.entries(shares).map(([k, v]) => `${k} ${(v * 100).toFixed(1)} %`).join(', ')}`);
    assert.ok(shares.home < 0.06, `home: ${(shares.home * 100).toFixed(1)} % drawn`);
    assert.equal(shares.day, 0);
  });
}
