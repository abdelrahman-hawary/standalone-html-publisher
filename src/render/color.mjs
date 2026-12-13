// Palettes are written in OKLCH, where lightness and hue behave as they look, and emitted as sRGB
// hex, so the value that was measured for contrast is the value the page paints.
import { converter, displayable, formatHex, interpolate, wcagContrast } from 'culori';

const toOklch = converter('oklch');
const hex = (color) => formatHex(color).toUpperCase();

/** An sRGB color from OKLCH. Chroma outside sRGB is an error: clipping would shift the hue. */
export function oklch(l, c, h) {
  const color = { mode: 'oklch', l, c, h };
  if (!displayable(color)) throw new Error(`oklch(${l} ${c} ${h}) is outside sRGB`);
  return hex(color);
}

/** Smallest angle between two hues in OKLCH, 0–180. */
export const hueDistance = (a, b) => Math.abs(((toOklch(a).h - toOklch(b).h + 540) % 360) - 180);

/** Mix `b` into `a` by `t` (0–1) in OKLab. */
export const mix = (a, b, t) => hex(interpolate([a, b], 'oklab')(t));

/** WCAG contrast ratio, 1–21. */
export const contrast = wcagContrast;
