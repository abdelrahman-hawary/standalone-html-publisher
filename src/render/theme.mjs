// Per-collection color tokens. Each collection supplies one accent per mode; every other tone is
// derived from it in OKLab, and text/background pairs are checked against WCAG contrast at build
// time. The two themes are composed separately: night is a deep blue-black ground with the
// reading sheet lifted just above it; day is cool porcelain with a near-white sheet.

const LIGHT = { ground: '#E3E7EF', page: '#FBFCFE', ink: '#11141D', ink2: '#363D4E', ink3: '#545C6F', correct: '#13703F' };
const DARK = { ground: '#020308', page: '#0A0D14', ink: '#E9EBF1', ink2: '#B9BFCC', ink3: '#9198AA', correct: '#5FD69A' };

function rgb(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hex([r, g, b]) {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

// OKLab (Björn Ottosson): perceptual mixing keeps a tint on its hue instead of drifting.
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function toOklab(color) {
  const [r, g, b] = rgb(color).map((v) => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, A, B]) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return hex(lin.map((c) => Math.min(255, Math.max(0, toGamma(Math.min(1, Math.max(0, c))) * 255))));
}

/** OKLCH hue in degrees. */
function hue(color) {
  const [, a, b] = toOklab(color);
  return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
}

/** Mix `b` into `a` by `t` (0–1) in OKLab. */
export function mix(a, b, t) {
  const x = toOklab(a);
  const y = toOklab(b);
  return fromOklab(x.map((v, i) => v + (y[i] - v) * t));
}

/** Move only perceived lightness until `fg` reaches `min` contrast on `bg` (hue and chroma kept). */
export function readable(fg, bg, min = 4.5) {
  if (contrast(fg, bg) >= min) return fg;
  const [L, A, B] = toOklab(fg);
  const darker = luminance(bg) > 0.18;
  for (let step = 1; step <= 100; step++) {
    const next = fromOklab([Math.min(1, Math.max(0, L + (darker ? -0.01 : 0.01) * step)), A, B]);
    if (contrast(next, bg) >= min) return next;
  }
  return darker ? '#000000' : '#FFFFFF';
}

function luminance(color) {
  const [r, g, b] = rgb(color).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

function tokens(mode, accent) {
  const base = mode === 'light' ? LIGHT : DARK;
  const page = mix(base.page, accent, mode === 'light' ? 0.012 : 0.02);
  const toward = (amount) => mix(page, mode === 'light' ? mix(base.ink, accent, 0.25) : mix('#FFFFFF', accent, 0.2), amount);
  return {
    ground: mix(base.ground, accent, mode === 'light' ? 0.05 : 0.03),
    page,
    ink: base.ink,
    ink2: base.ink2,
    ink3: base.ink3,
    accent,
    accentInk: readable(mode === 'light' ? '#FFFFFF' : '#06080D', accent, 4.5),
    heading: mode === 'light' ? mix(accent, '#000000', 0.42) : mix(base.ink, accent, 0.38),
    // Code sits in a well: a shade deeper than the sheet at night, a shade cooler by day.
    well: mode === 'light' ? toward(0.045) : mix(mix(base.page, base.ground, 0.55), accent, 0.015),
    surface: toward(mode === 'light' ? 0.035 : 0.04),
    surface2: toward(mode === 'light' ? 0.075 : 0.085),
    rule: toward(mode === 'light' ? 0.13 : 0.12),
    ruleStrong: toward(mode === 'light' ? 0.24 : 0.22),
    selection: mix(page, accent, mode === 'light' ? 0.22 : 0.34),
    correct: base.correct,
    correctSurface: mix(page, base.correct, mode === 'light' ? 0.07 : 0.1),
    correctRule: mix(page, base.correct, mode === 'light' ? 0.38 : 0.42),
    plate: '#FFFFFF',
  };
}

// Text that must stay readable: [foreground, background, minimum ratio].
const TEXT_PAIRS = [
  ['accentInk', 'accent', 4.5],
  ['ink', 'page', 7],
  ['ink2', 'page', 7],
  ['ink3', 'page', 4.5],
  ['ink', 'surface2', 7],
  ['ink', 'well', 7],
  ['ink3', 'well', 4.5],
  ['ink2', 'surface2', 4.5],
  ['accent', 'page', 4.5],
  ['accent', 'surface', 4.5],
  ['accent', 'surface2', 4.5],
  ['heading', 'page', 7],
  ['correct', 'correctSurface', 4.5],
];

function css(t) {
  const name = (k) => `--${k.replace(/[A-Z]/g, (s) => `-${s.toLowerCase()}`)}`;
  return Object.entries(t).map(([k, v]) => `${name(k)}:${v};`).join('');
}

/** CSS tokens and browser chrome colors for both themes. */
export function collectionTheme(collection) {
  const light = tokens('light', collection.accent.light);
  const dark = tokens('dark', collection.accent.dark);
  for (const [mode, t] of [['light', light], ['dark', dark]]) {
    // Keep the correct-answer hue distinct from the collection accent.
    const apart = Math.abs(((hue(t.correct) - hue(t.accent) + 540) % 360) - 180);
    if (apart < 15) throw new Error(`${collection.code} ${mode}: correct-answer hue is ${apart.toFixed(0)}° from the accent (< 15°)`);
    for (const [fg, bg, min] of TEXT_PAIRS) {
      const ratio = contrast(t[fg], t[bg]);
      if (ratio < min) {
        throw new Error(`${collection.code} ${mode}: ${fg} on ${bg} contrast ${ratio.toFixed(2)} < ${min}`);
      }
    }
  }
  return {
    lightCss: css(light),
    darkCss: css(dark),
    lightPage: light.ground,
    darkPage: dark.ground,
    codeSurface: { light: light.well, dark: dark.well },
  };
}
