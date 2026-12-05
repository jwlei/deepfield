/**
 * Frame pacing: the scene is drawn at the display's rate while anything on it moves, and at a lower
 * rate when nothing on it can change faster than that rate shows:
 *
 * - a phone menu over the scene, which is dimmed and blurred behind it: 20 frames a second;
 * - a still view on a phone or tablet (no touch, no flight, the clock at most at real speed, nothing
 *   sliding across the view, see App.viewStill): 30.
 *
 * The frames left out are GPU time (and battery) given back. No DOM and no three.js: the tests load it.
 */

/** frames a second while a phone menu covers the dimmed scene */
export const DIMMED_FPS = 20;
/** frames a second for a still view */
export const IDLE_FPS = 30;
/** seconds without input or motion before a view counts as still */
export const STILL_AFTER_S = 1.5;
/** screen motion (CSS px/s) a still view may have: 0.1 px a frame at IDLE_FPS, too little to see stutter */
export const STILL_PX_PER_S = 3;

export interface PaceState {
  /** programs still compiling behind the loader: draw every frame until they are ready */
  warmingUp: boolean;
  /** a phone menu covers the dimmed scene */
  dimmed: boolean;
  /** seconds the view has been still (0 where still views are not paced) */
  stillFor: number;
}

/** Frames a second to draw at; 0: every display frame */
export function paceFps(s: PaceState): number {
  if (s.warmingUp) return 0;
  if (s.dimmed) return DIMMED_FPS;
  return s.stillFor >= STILL_AFTER_S ? IDLE_FPS : 0;
}

/**
 * Picks the display frames to draw. It counts them rather than timing them: the display's frames come
 * at a fixed interval with some jitter, and a timed pace on, say, a 90 Hz display could take every
 * fourth frame one time and every fifth the next, which shows as judder. Drawn every n-th frame, the
 * cadence is even; n is the whole number of display frames nearest the pace, rounded toward drawing
 * more often.
 */
export class FramePacer {
  /** the display's frame interval (ms), measured from the frame callbacks */
  private frameMs = 1000 / 60;
  private lastCall = -Infinity;
  /** display frames since the last one drawn */
  private since = 0;

  /** Called on every display frame (rAF time, ms): whether to draw this one at `fps` (0: every frame) */
  due(now: number, fps: number): boolean {
    const gap = now - this.lastCall;
    this.lastCall = now;
    // a gap of 100 ms or more is a stall or a hidden tab, not the display
    if (gap > 0 && gap < 100) this.frameMs += (gap - this.frameMs) * 0.05;
    this.since++;
    const step = fps > 0 ? Math.max(1, Math.floor(1000 / fps / this.frameMs + 0.25)) : 1;
    if (this.since < step) return false;
    this.since = 0;
    return true;
  }
}
