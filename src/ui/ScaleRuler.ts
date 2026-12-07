import { _, localeTag } from '../i18n';
import { inUnit, tapeStep } from './viewScale';

const SVG = 'http://www.w3.org/2000/svg';

/** the tape's length (CSS px; on phones a share of the screen's width) and the closest its ticks may get */
const TAPE_PX = 104;
const PHONE_TAPE_SHARE = 0.6;
const TICK_MIN_PX = 6;
/** the phone layout's breakpoint (style.css) */
const phone = window.matchMedia('(max-width: 700px)');

/** two significant figures in the UI language; one formatter per language, as building one per call costs more than the formatting */
const twoFigures = new Map<string, Intl.NumberFormat>();
function fmt2(v: number): string {
  const tag = localeTag();
  let f = twoFigures.get(tag);
  if (!f) twoFigures.set(tag, (f = new Intl.NumberFormat(tag, { maximumSignificantDigits: 2 })));
  return f.format(v);
}

/** "12 AU", "0.5 ly", "1,200 km": two significant figures, in the unit that suits the length */
export function fmtSpan(km: number): string {
  const { value, unit } = inUnit(km);
  return `${fmt2(value)} ${unit.label}`;
}

/**
 * The scale ruler just above the target card: the width of the view from edge to edge, at the
 * distance being looked at (CameraController.focusDistance), beside a tape measure drawn to the
 * scene's own scale. The tape's zero is at its right end; its ticks spread as you zoom in until
 * each gap splits in two. Updated every frame, so it writes to the DOM only when the view changed.
 */
export class ScaleRuler {
  private readonly label = document.createElement('span');
  private readonly svg: SVGSVGElement;
  private tapePx = 0;
  private readonly minor: SVGPathElement;
  private readonly major: SVGPathElement;
  /** the view last drawn: a still view costs one comparison a frame */
  private lastSpan = 0;
  private lastWidth = 0;
  private lastKey = '';

  constructor(private readonly el: HTMLElement) {
    const svg = (this.svg = document.createElementNS(SVG, 'svg'));
    svg.setAttribute('height', '10');
    svg.setAttribute('aria-hidden', 'true');
    this.minor = document.createElementNS(SVG, 'path');
    this.major = document.createElementNS(SVG, 'path');
    this.major.setAttribute('class', 'sr-major');
    svg.append(this.minor, this.major);
    this.label.className = 'sr-label';
    el.append(this.label, svg);
  }

  /** `spanKm` null: no single depth in view (on foot), the ruler hides */
  update(on: boolean, spanKm: number | null, widthPx: number): void {
    const show = on && spanKm !== null && spanKm > 0 && widthPx > 0;
    if (this.el.hidden === show) this.el.hidden = !show;
    if (!show) { this.lastSpan = 0; return; }
    if (spanKm === this.lastSpan && widthPx === this.lastWidth) return;
    this.lastSpan = spanKm;
    this.lastWidth = widthPx;
    const tape = phone.matches ? Math.round(widthPx * PHONE_TAPE_SHARE) : TAPE_PX;
    if (tape !== this.tapePx) {
      this.tapePx = tape;
      this.svg.setAttribute('width', String(tape + 1));
      this.svg.setAttribute('viewBox', `0 0 ${tape + 1} 10`);
      this.lastKey = '';
    }

    // the ticks count in the label's unit: kilometres on a kilometre scale, never slivers of an AU
    const step = tapeStep(spanKm, widthPx, TICK_MIN_PX);
    const stepPx = step.px;
    const text = fmtSpan(spanKm);
    const key = `${stepPx.toFixed(1)}|${text}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    // majors on round values: every 5th tick of a 1- or 2-step (5, 10), every 2nd of a 5-step (10)
    const lead = Math.round(step.value / Math.pow(10, Math.floor(Math.log10(step.value))));
    const every = lead === 5 ? 2 : 5;
    let dMinor = '', dMajor = `M0 9.5h${tape + 1}`;
    for (let i = 0, x = tape + 0.5; x >= 0; i++, x = tape + 0.5 - i * stepPx) {
      const xs = x.toFixed(1);
      if (i % every === 0) dMajor += `M${xs} 9.5V2`;
      else dMinor += `M${xs} 9.5V6`;
    }
    this.minor.setAttribute('d', dMinor);
    this.major.setAttribute('d', dMajor);
    if (this.label.textContent !== text) this.label.textContent = text;
    const said = _('The view is about {span} from edge to edge; one tick is {step}', { span: text, step: `${fmt2(step.value)} ${step.unit.label}` });
    this.el.title = said;
    this.el.setAttribute('aria-label', said);
  }
}
