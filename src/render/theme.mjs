// Reader palettes. Three jewel hues carry the reading structure in both themes: sapphire for
// headings, violet for subheadings, notes and questions, turquoise for key terms. Emerald is
// reserved for correct answers. A collection supplies only its identity accent (toolbar code,
// progress, links, focus), so every course reads the same way.
import { contrast, hueDistance, mix, oklch } from './color.mjs';

const SAPPHIRE = 262;
const VIOLET = 300;
const TURQUOISE = 190;
const EMERALD = 157;
const AZURE = 240; // inline code and types
const ORCHID = 342; // numbers in listings
const BLACK = 272; // the trace of indigo in every neutral

const DARK = {
  ground: oklch(0.089, 0.016, BLACK),
  page: oklch(0.157, 0.024, BLACK),
  well: oklch(0.123, 0.022, BLACK),
  surface: oklch(0.201, 0.035, BLACK),
  surface2: oklch(0.249, 0.046, BLACK),
  rule: oklch(0.302, 0.047, BLACK),
  ruleStrong: oklch(0.433, 0.067, BLACK),
  ink: oklch(0.897, 0.018, 268),
  ink2: oklch(0.8, 0.024, 268),
  ink3: oklch(0.716, 0.044, 268),
  title: oklch(0.944, 0.018, 268),
  heading: oklch(0.737, 0.129, SAPPHIRE),
  subheading: oklch(0.761, 0.137, VIOLET),
  marker: oklch(0.62, 0.17, SAPPHIRE),
  term: oklch(0.795, 0.117, TURQUOISE),
  codeInk: oklch(0.82, 0.08, AZURE),
  column: oklch(0.84, 0.07, 282),
  columnSurface: oklch(0.268, 0.079, 276),
  noteSurface: oklch(0.202, 0.053, 294),
  noteRule: oklch(0.34, 0.085, 296),
  correct: oklch(0.77, 0.155, EMERALD),
  correctSurface: oklch(0.212, 0.04, 165),
  correctRule: oklch(0.4, 0.075, 160),
  plate: oklch(0.9, 0.012, 268),
  syntaxText: oklch(0.87, 0.018, 268),
  syntaxPunctuation: oklch(0.73, 0.035, 268),
  syntaxComment: oklch(0.663, 0.056, 270),
  syntaxKeyword: oklch(0.761, 0.137, VIOLET),
  syntaxString: oklch(0.795, 0.117, TURQUOISE),
  syntaxNumber: oklch(0.775, 0.125, ORCHID),
  syntaxFunction: oklch(0.735, 0.135, SAPPHIRE),
  syntaxType: oklch(0.82, 0.08, AZURE),
};

const LIGHT = {
  ground: oklch(0.945, 0.007, 268),
  page: oklch(0.993, 0.002, 268),
  well: oklch(0.968, 0.006, 268),
  surface: oklch(0.965, 0.008, 268),
  surface2: oklch(0.935, 0.014, 268),
  rule: oklch(0.885, 0.014, 268),
  ruleStrong: oklch(0.75, 0.03, 268),
  ink: oklch(0.235, 0.022, BLACK),
  ink2: oklch(0.37, 0.03, BLACK),
  ink3: oklch(0.48, 0.034, BLACK),
  title: oklch(0.2, 0.035, BLACK),
  heading: oklch(0.42, 0.17, SAPPHIRE),
  subheading: oklch(0.43, 0.18, VIOLET),
  marker: oklch(0.52, 0.19, SAPPHIRE),
  term: oklch(0.42, 0.072, TURQUOISE),
  codeInk: oklch(0.4, 0.11, 256),
  column: oklch(0.37, 0.12, 280),
  columnSurface: oklch(0.93, 0.028, 280),
  noteSurface: oklch(0.965, 0.014, 300),
  noteRule: oklch(0.84, 0.055, 300),
  correct: oklch(0.44, 0.104, EMERALD),
  correctSurface: oklch(0.965, 0.024, 160),
  correctRule: oklch(0.76, 0.09, 158),
  plate: oklch(1, 0, 0),
  syntaxText: oklch(0.28, 0.024, BLACK),
  syntaxPunctuation: oklch(0.44, 0.034, BLACK),
  syntaxComment: oklch(0.5, 0.034, BLACK),
  syntaxKeyword: oklch(0.43, 0.18, VIOLET),
  syntaxString: oklch(0.43, 0.073, TURQUOISE),
  syntaxNumber: oklch(0.46, 0.17, ORCHID),
  syntaxFunction: oklch(0.44, 0.17, SAPPHIRE),
  syntaxType: oklch(0.42, 0.09, AZURE),
};

// Text that must stay readable: [foregrounds, background, minimum ratio].
const TEXT = [
  [['ink', 'ink2', 'title', 'heading', 'subheading', 'term'], 'page', 7],
  [['accent', 'correct', 'ink3'], 'page', 4.5],
  [['ink'], 'surface', 7],
  [['ink', 'codeInk'], 'surface2', 7],
  [['accent', 'ink2', 'term'], 'surface2', 4.5],
  [['column'], 'columnSurface', 7],
  [['ink'], 'noteSurface', 7],
  [['subheading', 'term', 'codeInk'], 'noteSurface', 4.5],
  [['ink'], 'correctSurface', 7],
  [['correct', 'term'], 'correctSurface', 4.5],
  [['ink2'], 'ground', 7],
  [['ink3', 'subheading'], 'ground', 4.5],
  [['syntaxText', 'syntaxPunctuation', 'syntaxComment', 'syntaxKeyword', 'syntaxString', 'syntaxNumber',
    'syntaxFunction', 'syntaxType', 'ink3'], 'well', 4.5],
  [['accentInk'], 'accent', 4.5],
  [['ink'], 'selection', 4.5],
  [['accent'], 'accentSurface', 4.5],
  [['page'], 'correct', 4.5],
];

/** One theme's tokens for an accent, checked against the contrast floors. */
function tokens(mode, accent, code) {
  const base = mode === 'dark' ? DARK : LIGHT;
  const t = {
    ...base,
    accent,
    accentSurface: mix(base.page, accent, mode === 'dark' ? 0.2 : 0.12),
    accentInk: ['#FFFFFF', DARK.ground].sort((a, b) => contrast(b, accent) - contrast(a, accent))[0],
    selection: mix(base.page, oklch(0.5, 0.19, SAPPHIRE), mode === 'dark' ? 0.62 : 0.24),
  };
  const apart = hueDistance(t.correct, accent);
  if (apart < 15) throw new Error(`${code} ${mode}: correct-answer hue is ${apart.toFixed(0)}° from the accent (< 15°)`);
  for (const [foregrounds, background, minimum] of TEXT) {
    for (const foreground of foregrounds) {
      const ratio = contrast(t[foreground], t[background]);
      if (ratio < minimum) throw new Error(`${code} ${mode}: ${foreground} on ${background} contrast ${ratio.toFixed(2)} < ${minimum}`);
    }
  }
  return t;
}

const css = (t) => Object.entries(t)
  .map(([role, value]) => `--${role.replace(/[A-Z]/g, (s) => `-${s.toLowerCase()}`)}:${value};`)
  .join('');

/** CSS tokens and browser chrome colors for both themes. */
export function collectionTheme({ code, accent }) {
  const light = tokens('light', accent.light, code);
  const dark = tokens('dark', accent.dark, code);
  return { lightCss: css(light), darkCss: css(dark), lightGround: light.ground, darkGround: dark.ground };
}
