/**
 * Culling chunks of the deep star tiers (StarPoints).
 *
 * The star shader drops every star fainter than the magnitude limit, but only after the GPU has
 * fetched and run it: from the Solar System that was 2.6 of the 2.8 million catalogue stars, every
 * frame. So the GPU copy of a tier is reordered, stars close together in space next to each other
 * (Z-order), and cut into chunks of CHUNK stars. Each chunk keeps two bounds on how bright its stars
 * can look, and a chunk that fails either cannot draw a single star, so it is not sent to the GPU:
 *
 * - its box (moved by the epoch: every star drifts along its velocity) and its brightest absolute
 *   magnitude: that star, put at the box's nearest point, must reach the limit;
 * - its stars' distances from the Sun: no star is nearer the camera than the difference between the
 *   two distances from the Sun, so for each of a few limits the chunk keeps how far from the Sun the
 *   camera must be before any of its stars could reach it. This one is what culls nearly everything
 *   from home, where boxes around the Sun can never be culled.
 *
 * Stars bright enough to see from home are a few per cent of a tier but scattered through all of
 * it; they are sorted on their own (brightness bands), so they fill a few chunks and the rest can go.
 *
 * Both tests are conservative: a culled chunk is certain to draw nothing, a drawn one only may.
 * No imports and no DOM: the tier worker and the tests load it.
 */

/** stars per chunk: fine enough to cull, coarse enough to keep the draw calls few */
export const CHUNK = 8192;
/**
 * the magnitude limits the star shader runs at, brightest sky last: 8.5 at night down to −4.5 in a
 * full daytime sky (StarPoints.setDaylight); between two of them the bound is interpolated
 */
const LIMITS = [8.5, 7.5, 6, 4, 1, -4.5];
/** Float32 fields per chunk record */
export const CHUNK_FIELDS = 14 + LIMITS.length;
// record layout: box, velocity range (0.1 km/s), brightest absolute magnitude, fastest star, Sun-distance bound per limit
const MIN = 0, MAX = 3, VMIN = 6, VMAX = 9, BRIGHTEST = 12, VMAG = 13, NEAR = 14;

/** magnitudes of slack in the tests: the shader's float32 arithmetic must never find a star the CPU ruled out */
const MAG_SLACK = 0.05;
/** distance slack relative to the coordinates' size (float32 keeps ~7 digits) */
const FLOAT_SLACK = 1e-6;
/** at each limit, the reach (pc) of a star of absolute magnitude 0: a star of magnitude M is seen within REACH · 10^(−M/5) */
const REACH = LIMITS.map((l) => Math.pow(10, (l + MAG_SLACK + 5) / 5));
/** apparent magnitudes from the Sun splitting a tier into bands, each sorted on its own: seen at night, nearly, the rest */
const BANDS = [6.5, 8.6];
/** Morton cells per axis, over at most ±GRID_PC (a few stars with poor parallaxes lie far beyond: they share the edge cells) */
const CELLS = 1024;
const GRID_PC = 4096;
/** the packed sort key holds the star's index in its low 22 bits */
const INDEX_RANGE = 4194304;

/** the low 10 bits of v, moved to every third bit (Morton interleave) */
function spread(v: number): number {
  let x = v & 0x3ff;
  x = (x | (x << 16)) & 0x030000ff;
  x = (x | (x << 8)) & 0x0300f00f;
  x = (x | (x << 4)) & 0x030c30c3;
  x = (x | (x << 2)) & 0x09249249;
  return x;
}

/**
 * The tier's stars (indices 0 … n−1) in drawing order: by brightness band as seen from the Sun
 * (`mags`), then in Z-order through space
 */
export function spatialOrder(positions: Float32Array, mags: Float32Array, n: number): Uint32Array {
  if (n > INDEX_RANGE) throw new Error(`a tier of ${n} stars is too large for the packed sort`);
  let extent = 1e-3;
  for (let i = 0; i < n * 3; i++) extent = Math.max(extent, Math.abs(positions[i]));
  const half = Math.min(extent, GRID_PC);
  const cell = (v: number): number => Math.max(0, Math.min(CELLS - 1, Math.floor(((v + half) / (2 * half)) * CELLS)));
  const band = (m: number): number => BANDS.filter((b) => m > b).length;
  const order = new Uint32Array(n);
  let at = 0;
  for (let b = 0; b <= BANDS.length; b++) {
    let count = 0;
    for (let k = 0; k < n; k++) if (band(mags[k]) === b) count++;
    // one native sort of numbers: Morton key (30 bits) · 2²² + index, exact in a double
    const packed = new Float64Array(count);
    let i = 0;
    for (let k = 0; k < n; k++) {
      if (band(mags[k]) !== b) continue;
      const key = spread(cell(positions[k * 3])) | (spread(cell(positions[k * 3 + 1])) << 1) | (spread(cell(positions[k * 3 + 2])) << 2);
      packed[i++] = key * INDEX_RANGE + k;
    }
    packed.sort();
    for (i = 0; i < count; i++) order[at++] = packed[i] % INDEX_RANGE;
  }
  return order;
}

/** One record per CHUNK consecutive stars of `order` (the last chunk may be shorter) */
export function chunkBounds(order: Uint32Array, positions: Float32Array, velocities: Int16Array, absMags: Float32Array): Float32Array {
  const n = order.length;
  const count = Math.ceil(n / CHUNK);
  const out = new Float32Array(count * CHUNK_FIELDS);
  const near = new Float64Array(LIMITS.length);
  for (let c = 0; c < count; c++) {
    const o = c * CHUNK_FIELDS;
    for (let a = 0; a < 3; a++) {
      out[o + MIN + a] = Infinity; out[o + MAX + a] = -Infinity;
      out[o + VMIN + a] = Infinity; out[o + VMAX + a] = -Infinity;
    }
    out[o + BRIGHTEST] = Infinity;
    out[o + VMAG] = 0;
    near.fill(Infinity);
    for (let s = c * CHUNK, end = Math.min(n, s + CHUNK); s < end; s++) {
      const k = order[s];
      let r2 = 0, v2 = 0;
      for (let a = 0; a < 3; a++) {
        const p = positions[k * 3 + a], v = velocities[k * 3 + a];
        if (p < out[o + MIN + a]) out[o + MIN + a] = p;
        if (p > out[o + MAX + a]) out[o + MAX + a] = p;
        if (v < out[o + VMIN + a]) out[o + VMIN + a] = v;
        if (v > out[o + VMAX + a]) out[o + VMAX + a] = v;
        r2 += p * p; v2 += v * v;
      }
      if (absMags[k] < out[o + BRIGHTEST]) out[o + BRIGHTEST] = absMags[k];
      out[o + VMAG] = Math.max(out[o + VMAG], Math.sqrt(v2));
      // the star can only be seen from within its reach: from a camera at least r − reach from the Sun
      const r = Math.sqrt(r2), f = Math.pow(10, -absMags[k] / 5);
      for (let i = 0; i < LIMITS.length; i++) near[i] = Math.min(near[i], r - REACH[i] * f);
    }
    // rounded down into float32, so the stored bound never claims more than the exact one
    for (let i = 0; i < LIMITS.length; i++) out[o + NEAR + i] = near[i] - Math.abs(near[i]) * FLOAT_SLACK;
  }
  return out;
}

/**
 * How far from the Sun (pc) the camera must at least be for a star of the chunk to reach `magLimit`
 * (−Infinity: no bound). Between two of LIMITS it is the chord in reach scale: the exact bound is the
 * least of straight lines in that scale, a concave curve, which the chord never overshoots.
 */
function nearestCamera(chunks: Float32Array, o: number, magLimit: number): number {
  const s = Math.pow(10, (magLimit + MAG_SLACK + 5) / 5);
  if (s > REACH[0]) return -Infinity;
  const last = LIMITS.length - 1;
  // a brighter sky than the brightest sampled: the bound only grows as the reach shrinks
  if (s <= REACH[last]) return chunks[o + NEAR + last];
  let i = 0;
  while (s < REACH[i + 1]) i++;
  const t = (s - REACH[i + 1]) / (REACH[i] - REACH[i + 1]);
  return chunks[o + NEAR + i + 1] + t * (chunks[o + NEAR + i] - chunks[o + NEAR + i + 1]);
}

/**
 * Whether chunk `c` may hold a star the shader would draw, for a camera at (cx, cy, cz) pc from the
 * Sun, the epoch's `drift` (pc per 0.1 km/s, as in stars.vert) and the shader's magnitude limit.
 * Conservative: a `false` is certain, a `true` only possible.
 */
export function chunkVisible(chunks: Float32Array, c: number, cx: number, cy: number, cz: number, drift: number, magLimit: number): boolean {
  const o = c * CHUNK_FIELDS;
  let d2 = 0;
  let size = Math.max(Math.abs(cx), Math.abs(cy), Math.abs(cz));
  for (let a = 0; a < 3; a++) {
    // positions at the epoch: p + v·drift, so the box widens by the spread of the velocities
    const va = drift * chunks[o + VMIN + a], vb = drift * chunks[o + VMAX + a];
    const lo = chunks[o + MIN + a] + Math.min(va, vb), hi = chunks[o + MAX + a] + Math.max(va, vb);
    const p = a === 0 ? cx : a === 1 ? cy : cz;
    const gap = p < lo ? lo - p : p > hi ? p - hi : 0;
    d2 += gap * gap;
    size = Math.max(size, Math.abs(lo), Math.abs(hi));
  }
  const slack = size * FLOAT_SLACK;
  // 1. the brightest star at the box's nearest point (as stars.vert: m = M + 5·log10(max(d, 1e-7)) − 5)
  const d = Math.max(Math.sqrt(d2) - slack, 1e-7);
  if (chunks[o + BRIGHTEST] + 5 * Math.log10(d) - 5 > magLimit + MAG_SLACK) return false;
  // 2. the camera's distance from the Sun (each star's own may have changed by its speed · drift)
  const fromSun = Math.sqrt(cx * cx + cy * cy + cz * cz);
  return fromSun + slack + chunks[o + VMAG] * Math.abs(drift) >= nearestCamera(chunks, o, magLimit);
}
