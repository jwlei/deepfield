import type { Box } from '../render/labelRules';

/** room kept clear around each block (CSS px) */
const PAD = 4;

/**
 * Where the interface sits over the scene: the screen rectangles of the elements `selector`
 * matches (CSS px, with a little room around), for the overlay to keep its names off them.
 * Read again only when one of them changes size or the window does, never every frame: reading
 * a rectangle after the HUD's numbers change forces the browser to lay the page out.
 * Elements hidden at the time take no room. Returns the live list, updated in place.
 */
export function watchScreenRects(selector: string): readonly Box[] {
  const els = Array.from(document.querySelectorAll<HTMLElement>(selector));
  const rects: Box[] = [];
  const read = (): void => {
    rects.length = 0;
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) rects.push({ x: r.left - PAD, y: r.top - PAD, w: r.width + 2 * PAD, h: r.height + 2 * PAD });
    }
  };
  // one read per frame at most, however many observers fire; every rectangle is read again, as
  // one block changing size (the target card opening) moves the others
  let queued = false;
  const schedule = (): void => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; read(); });
  };
  const ro = new ResizeObserver(schedule);
  for (const el of els) ro.observe(el);
  window.addEventListener('resize', schedule);
  schedule();
  return rects;
}
