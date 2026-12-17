// Embedded fonts. Every face is subset once from the whole corpus (so partial builds embed
// identical glyph sets) and included in a document only when that document uses it.
// Glyph coverage is computed, not assumed: each font stack gets fallback faces for exactly
// the characters its primary face lacks, and a character no embedded font can draw stops
// the build.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import subsetFont from 'subset-font';
import * as hb from 'harfbuzzjs';

const require = createRequire(import.meta.url);
const FONT_DIR = path.resolve(import.meta.dirname, '..', '..', 'fonts');
const vendored = (file) => path.join(FONT_DIR, file);
const fontsource = (pkg, file) => path.join(path.dirname(require.resolve(`${pkg}/package.json`)), 'files', file);
const KATEX_CSS = require.resolve('katex/dist/katex.min.css');

// `whole` embeds the file as it is: KaTeX positions glyphs by the metrics of its complete fonts.
const face = (family, weight, style, file, { whole = false } = {}) => ({ family, weight, style, file, whole });

// Reading faces. The stylesheet uses Inter 400/600 (+ italic), Source Serif 4 400/600 (+ italic) and JetBrains Mono 400.
const INTER = [
  face('Inter', 400, 'normal', vendored('Inter-Regular.ttf')),
  face('Inter', 400, 'italic', vendored('Inter-Italic.ttf')),
  face('Inter', 600, 'normal', vendored('Inter-SemiBold.ttf')),
];
// Running text and section headings: Source Serif 4 static instances (hinted). The variable
// TTF renders with uneven letter spacing in Chromium on Linux, so it is not used.
const SERIF_SCRIPTS = ['latin', 'latin-ext', 'greek'];
const serif = (weight, style) =>
  SERIF_SCRIPTS.map((script) =>
    face('Source Serif 4', weight, style, fontsource('@fontsource/source-serif-4', `source-serif-4-${script}-${weight}-${style}.woff2`)));
const SERIF = [serif(400, 'normal'), serif(600, 'normal')];
const SERIF_ITALIC = serif(400, 'italic');
const MONO = face('JetBrains Mono', 400, 'normal', vendored('JetBrainsMono-Regular.otf'));
// Arabic has its own bold: a synthesized one smears the joined letters.
const ARABIC = [400, 600].map((weight) =>
  face('Vazirmatn', weight, 'normal', fontsource('@fontsource/vazirmatn', `vazirmatn-arabic-${weight}-normal.woff2`)));
// Symbols Inter lacks, and a monospaced fallback so traces and tables in code stay aligned.
const SYMBOLS = face('Notes Symbols', 400, 'normal', vendored('NotoSansMath-Regular.ttf'));
const MONO_FALLBACK = face('Notes Mono Fallback', 400, 'normal', vendored('DejaVuSansMono.ttf'));

// Figure faces are registered under the family names the SVG figures request, so diagrams
// render with the metrics they were drawn with on every device. Liberation Sans is
// metric-compatible with Arial and Helvetica; DejaVu Sans fills glyphs a family lacks.
const FIGURE_FAMILIES = {
  'DejaVu Sans': { 400: 'DejaVuSans.ttf', 700: 'DejaVuSans-Bold.ttf' },
  'Liberation Sans': { 400: 'LiberationSans-Regular.ttf', 700: 'LiberationSans-Bold.ttf', '700i': 'LiberationSans-BoldItalic.ttf' },
  Helvetica: { 400: 'LiberationSans-Regular.ttf', 700: 'LiberationSans-Bold.ttf' },
  'Open Sans': { 600: 'OpenSans-Semibold.ttf', 700: 'OpenSans-Bold.ttf' },
};
const FIGURE_FILL = { 400: 'DejaVuSans.ttf', 600: 'DejaVuSans-Bold.ttf', 700: 'DejaVuSans-Bold.ttf' };

// Interface strings that do not come from the sources.
const UI_TEXT = 'Contents sections Reading settings Theme Auto Light Dark Text size Smaller Larger Hide answers Show answer solution Show solution Copy Copied Selected Code Expand figure Inspect Fit Zoom Equation Back to the top Scroll sideways to see the full figure 0123456789%·–−+ ✓ Aa';
const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFC]/;
const license = (file) => path.join(FONT_DIR, 'licenses', file);
const packageLicense = (name) => path.join(path.dirname(require.resolve(`${name}/package.json`)), 'LICENSE');

// One face split by script into several files: each file draws the characters the earlier
// ones lack, declared through unicode-range. Characters none of them has fall back to Inter.
async function embedSplit(files, chars) {
  const rules = [];
  let rest = chars;
  for (const f of files) {
    const has = await coverageOf(f.file, rest);
    const mine = rest.filter((ch) => has.has(ch.codePointAt(0)));
    if (!mine.length) continue;
    rules.push(await embed(f, mine, mine));
    rest = rest.filter((ch) => !mine.includes(ch));
  }
  return rules;
}

// harfbuzzjs reads TrueType/OpenType only; a WOFF2 file is first subset to TrueType, which
// keeps exactly the requested characters the font can draw.
async function coverageOf(file, chars) {
  if (!file.endsWith('.woff2')) return coverage(file);
  const ttf = await subsetFont(fs.readFileSync(file), chars.join(''), { targetFormat: 'truetype' });
  return new Set(new hb.Face(new hb.Blob(ttf), 0).collectUnicodes());
}

const coverageCache = new Map();
function coverage(file) {
  if (!coverageCache.has(file)) {
    const f = new hb.Face(new hb.Blob(fs.readFileSync(file)), 0);
    coverageCache.set(file, new Set(f.collectUnicodes()));
  }
  return coverageCache.get(file);
}

const missingFrom = (file, chars) => chars.filter((ch) => !coverage(file).has(ch.codePointAt(0)));
const unicodeRange = (chars) => chars.map((ch) => `U+${ch.codePointAt(0).toString(16).toUpperCase()}`).join(',');

async function embed(f, chars, range = null) {
  const buf = fs.readFileSync(f.file);
  const woff2 = f.whole ? buf : await subsetFont(buf, chars.join(''), { targetFormat: 'woff2' });
  // Color-only fonts can advertise a codepoint yet leave an empty outline after
  // subsetting. Check the actual embedded result for visible standalone glyphs.
  if (f.family === 'Reader Fallback') {
    const ttf = await subsetFont(woff2, chars.join(''), { targetFormat: 'truetype' });
    const font = new hb.Font(new hb.Face(new hb.Blob(ttf), 0));
    for (const ch of chars) {
      if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(ch) || /\p{Default_Ignorable_Code_Point}/u.test(ch)) continue;
      const glyph = font.nominalGlyph(ch.codePointAt(0));
      if (!glyph || !font.glyphToPath(glyph)) throw new Error(`Provide an outline fallback font for "${ch}"`);
    }
  }
  const src = `url('data:font/woff2;base64,${woff2.toString('base64')}') format('woff2')`;
  const ur = range ? `unicode-range:${unicodeRange(range)};` : '';
  return `@font-face{font-family:'${f.family}';font-style:${f.style};font-weight:${f.weight};font-display:block;src:${src};${ur}}`;
}

/** Families an SVG's `font-family` lists start with, e.g. "DejaVu Sans" or "Helvetica". */
function figureFamiliesIn(html) {
  const families = new Set();
  for (const m of html.matchAll(/font-family\s*[=:]\s*(?:"|'|&quot;)?\s*['"]?([A-Za-z][A-Za-z ]*?)['"]?\s*[,;"'&]/g)) {
    families.add(m[1].trim());
  }
  return families;
}

// KaTeX: a family is needed when the classes of a selector that sets it occur in the page.
function parseKatexCss() {
  const raw = fs.readFileSync(KATEX_CSS, 'utf8');
  const faces = new Map();
  for (const m of raw.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const block = m[1];
    const family = block.match(/font-family:\s*([^;}]+)/)[1].replace(/['"]/g, '').trim();
    const f = face(
      family,
      block.match(/font-weight:\s*([^;}]+)/)?.[1].trim() || '400',
      block.match(/font-style:\s*([^;}]+)/)?.[1].trim() || 'normal',
      path.join(path.dirname(KATEX_CSS), block.match(/url\((fonts\/[^)]+\.woff2)\)/)[1]),
      { whole: true },
    );
    faces.set(family, [...(faces.get(family) || []), f]);
  }
  const triggers = [];
  const rules = raw.replace(/@font-face\s*\{[^}]*\}/g, '');
  for (const m of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const family = m[2].match(/font-family:\s*(KaTeX_\w+)/)?.[1];
    if (!family) continue;
    for (const selector of m[1].split(',')) {
      const classes = [...selector.trim().split(/\s+/).pop().matchAll(/\.([\w-]+)/g)].map((c) => c[1]);
      if (classes.length) triggers.push({ family, classes });
    }
  }
  if (/url\(/.test(rules)) throw new Error('KaTeX CSS still references external files');
  return { faces, triggers, baseCss: rules };
}

function classTokens(html) {
  const tokens = new Set();
  for (const m of html.matchAll(/class="([^"]*)"/g)) for (const t of m[1].split(/\s+/)) if (t) tokens.add(t);
  return tokens;
}

function charset(...texts) {
  const set = new Set(texts.join(''));
  for (let c = 32; c < 127; c++) set.add(String.fromCharCode(c));
  return [...set].filter((ch) => ch.codePointAt(0) >= 32 && !ARABIC_RE.test(ch));
}

/**
 * Prepare every face once from the whole corpus: `proseText` is read in Inter, `codeText`
 * (code blocks and inline code) in JetBrains Mono, `figureText` in the figures' own faces.
 */
export async function loadFonts({ fallbackFonts = [], proseText, codeText, figureText }) {
  const text = charset(UI_TEXT, proseText);
  const code = charset(codeText);
  const figure = charset(figureText.replace(/\s+/g, ' '));

  // Reading text: Inter, then symbols; code: JetBrains Mono, then the monospaced fallback.
  const symbolChars = missingFrom(INTER[0].file, text);
  const monoChars = missingFrom(MONO.file, code);
  // A new build may reuse a filename after its local fallback changed.
  for (const { file } of fallbackFonts) coverageCache.delete(file);
  const extra = fallbackFonts.map(font => face('Reader Fallback', 400, 'normal', font.file));
  const unsupported = ch => !/[\u200c\u200d\ufe0e\ufe0f]/u.test(ch) &&
    !extra.some(font => coverage(font.file).has(ch.codePointAt(0)));
  const unprintable = [
    ...missingFrom(SYMBOLS.file, symbolChars).filter(unsupported).map((ch) => `text "${ch}"`),
    ...missingFrom(MONO_FALLBACK.file, monoChars).filter(unsupported).map((ch) => `code "${ch}"`),
  ];

  if (unprintable.length) throw new Error('Provide fallbackFonts for missing glyphs: ' + unprintable.join(', '));

  const css = { text: [], italic: [], arabic: [], figures: new Map() };
  for (const f of INTER) (f.style === 'italic' ? css.italic : css.text).push(await embed(f, text));
  for (const files of SERIF) css.text.push(...(await embedSplit(files, text)));
  css.italic.push(...(await embedSplit(SERIF_ITALIC, text)));
  css.text.push(await embed(MONO, code));
  if (symbolChars.length) css.text.push(await embed(SYMBOLS, symbolChars));
  if (monoChars.length) css.text.push(await embed(MONO_FALLBACK, monoChars));
  if (extra.length) css.text.push(...await embedSplit(extra, [...new Set([...symbolChars, ...monoChars])]));
  const arabic = [...new Set(proseText + codeText)].filter((ch) => ARABIC_RE.test(ch));
  if (arabic.length) {
    const drawn = await coverageOf(ARABIC[0].file, arabic);
    unprintable.push(...arabic.filter((ch) => !drawn.has(ch.codePointAt(0))).map((ch) => `Arabic "${ch}"`));
    for (const f of ARABIC) css.arabic.push(await embed(f, arabic));
  }

  for (const [family, files] of Object.entries(FIGURE_FAMILIES)) {
    const rules = [];
    for (const [key, file] of Object.entries(files)) {
      const weight = Number.parseInt(key, 10);
      const style = key.endsWith('i') ? 'italic' : 'normal';
      const primary = face(family, weight, style, vendored(file));
      rules.push(await embed(primary, figure));
      // Defined after the primary, so browsers consult it first, but only for the
      // characters in its unicode-range: exactly those the primary face lacks.
      const lacking = missingFrom(primary.file, figure);
      if (lacking.length) {
        const fill = face(family, weight, style, vendored(FIGURE_FILL[weight]));
        unprintable.push(...missingFrom(fill.file, lacking).map((ch) => `figure "${ch}" in ${family}`));
        rules.push(await embed(fill, lacking, lacking));
      }
    }
    css.figures.set(family, rules.join('\n'));
  }
  if (unprintable.length) throw new Error(`No embedded font can draw: ${[...new Set(unprintable)].join(', ')}`);

  const katex = parseKatexCss();
  const katexCss = new Map();
  for (const [family, faces] of katex.faces) {
    katexCss.set(family, (await Promise.all(faces.map((f) => embed(f, [])))).join('\n'));
  }

  const notice = (file) => fs.readFileSync(file, 'utf8').trim();
  const common = [
    'Standalone HTML Publisher and embedded components',
    'Font data is embedded for use in this document. The publisher prepares font subsets for this output.',
    notice(path.join(FONT_DIR, '..', 'LICENSE')),
    notice(license('Inter-OFL.txt')),
    notice(license('JetBrainsMono-OFL.txt')),
    notice(packageLicense('@fontsource/source-serif-4')),
    ...fallbackFonts.map(font => notice(font.license)),
  ];
  if (symbolChars.length) common.push(notice(license('Noto-LICENSE.txt')));
  const dejavu = notice(license('DejaVu-LICENSE.txt'));
  const liberation = notice(license('LiberationSans-LICENSE.txt'));
  const openSans = notice(license('OpenSans-LICENSE.txt'));
  const arabicNotice = notice(packageLicense('@fontsource/vazirmatn'));
  const math = notice(packageLicense('katex'));

  return {
    /** Include only the relevant runtime license texts with each standalone page. */
    forPage({ html, titleHtml = '', hasMath, hasArabic, hasItalic }) {
      const parts = [...css.text];
      const notices = [...common];
      if (hasItalic) parts.push(...css.italic);
      if (hasArabic) parts.push(...css.arabic);
      const familiesInFigures = [...figureFamiliesIn(html)].filter(family => css.figures.has(family));
      for (const family of familiesInFigures) parts.push(css.figures.get(family));
      if (monoChars.length || familiesInFigures.length) notices.push(dejavu);
      if (familiesInFigures.some(family => family === 'Liberation Sans' || family === 'Helvetica')) notices.push(liberation);
      if (familiesInFigures.includes('Open Sans')) notices.push(openSans);
      if (hasArabic) notices.push(arabicNotice);
      if (hasMath) {
        const tokens = classTokens(titleHtml + html);
        const families = new Set(['KaTeX_Main', 'KaTeX_Math']);
        for (const t of katex.triggers) if (t.classes.every((c) => tokens.has(c))) families.add(t.family);
        for (const family of [...families].sort()) parts.push(katexCss.get(family));
        parts.push(katex.baseCss);
        notices.push(math);
      }
      return { fontCss: parts.join('\n'), notices: notices.join('\n\n') };
    },
    /** Inter and every figure face, so diagrams are laid out and measured with readers' metrics. */
    figureCss: [css.text[0], ...css.figures.values()].join('\n'),
  };
}
