// Frame pacing (src/app/framePacing.ts).
// Run: node --test tests/framePacing.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DIMMED_FPS, FramePacer, IDLE_FPS, STILL_AFTER_S, paceFps } from '../src/app/framePacing.ts';

/**
 * Frames drawn per second on a display of `hz`, its frame times jittered by up to ±`jitter` ms, and
 * the gaps between them in display frames. The first two seconds are left out: the pacer is still
 * learning the display's interval (it starts from 60 Hz).
 */
function drawnPerSecond(hz, fps, jitter = 0) {
  const pacer = new FramePacer();
  let last = null, drawn = 0, seed = 7;
  const steps = new Set();
  for (let k = 0; k < hz * 12; k++) {
    seed = (seed * 16807) % 2147483647;
    const now = (k * 1000) / hz + ((seed / 2147483647) * 2 - 1) * jitter;
    if (!pacer.due(now, fps)) continue;
    if (k >= hz * 2) {
      if (last !== null) steps.add(k - last);
      drawn++;
    }
    last = k;
  }
  return { rate: drawn / 10, steps };
}

test('the pace: full while warming up, then the dimmed menu, then a still view', () => {
  assert.equal(paceFps({ warmingUp: true, dimmed: true, stillFor: 10 }), 0);
  assert.equal(paceFps({ warmingUp: false, dimmed: true, stillFor: 0 }), DIMMED_FPS);
  assert.equal(paceFps({ warmingUp: false, dimmed: false, stillFor: STILL_AFTER_S - 0.01 }), 0);
  assert.equal(paceFps({ warmingUp: false, dimmed: false, stillFor: STILL_AFTER_S }), IDLE_FPS);
});

test('every display frame is drawn at full pace', () => {
  assert.equal(drawnPerSecond(60, 0, 1).rate, 60);
});

for (const hz of [60, 90, 120]) {
  test(`${hz} Hz display: an even cadence near the pace, despite jitter`, () => {
    for (const fps of [IDLE_FPS, DIMMED_FPS]) {
      const { rate, steps } = drawnPerSecond(hz, fps, 1.5);
      // one fixed step of display frames: never a mix of short and long gaps (judder)
      assert.equal(steps.size, 1, `${fps} fps: steps of ${[...steps].join(', ')} frames`);
      // the nearest whole step, rounded toward drawing more often: never slower than the pace
      assert.ok(rate >= fps - 0.5 && rate <= fps * 1.2, `${fps} fps: ${rate} drawn`);
    }
  });
}
