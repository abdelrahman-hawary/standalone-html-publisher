// One self-contained HTML page per document: inline fonts, styles, figures and the reader script.
import fs from 'node:fs';
import path from 'node:path';
import { escapeHtml as esc } from './html.mjs';

// Reader stylesheets are joined in name order: tokens, base, ambient, chrome, layout, prose,
// blocks, figures, questions, overlays, print.
const READER_DIR = path.join(import.meta.dirname, '..', 'reader');
const STYLE_DIR = path.join(READER_DIR, 'styles');
const STYLES = fs.readdirSync(STYLE_DIR).filter((f) => f.endsWith('.css')).sort()
  .map((f) => fs.readFileSync(path.join(STYLE_DIR, f), 'utf8')).join('\n');
const READER = fs.readFileSync(path.join(READER_DIR, 'reader.js'), 'utf8');
// Gecko can lay out MathML while the parser is between operands. This marker sits after all
// source expressions, so the MathML stays hidden until the document has been parsed.
const MATH_READY = '@supports (-moz-appearance:none){html:not(:has([data-status])) .katex-mathml{display:none}}';

// Runs before first paint, so a saved or system theme and text size never flash.
const EARLY = `(function(){var d=document.documentElement,k=d.dataset.settings,p,s;try{p=localStorage.getItem(k+'-theme');s=Number(localStorage.getItem(k+'-scale'));if(d.hasAttribute('data-has-answers')&&localStorage.getItem(k+'-answers')==='hidden')d.dataset.answers='hidden'}catch(e){}if(p!=='light'&&p!=='dark')p='auto';d.dataset.themePref=p;d.dataset.theme=p==='auto'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):p;if(s>=80&&s<=150)d.style.setProperty('--scale',String(s/100))})();`;

const icon = (paths, size = 20) =>
  `<svg viewBox="0 0 20 20" width="${size}" height="${size}" aria-hidden="true" focusable="false"><path d="${paths}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICONS = {
  contents: icon('M7.5 5.5h9M7.5 10h9M7.5 14.5h6M3.6 5.5h.01M3.6 10h.01M3.6 14.5h.01'),
  answers: icon('M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5Z M10 12.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z'),
  hidden: icon('M3 3l14 14M8.2 5.3A7.6 7.6 0 0 1 10 5c4.7 0 7.5 5 7.5 5a13 13 0 0 1-2.1 2.7M12 14.6a7 7 0 0 1-2 .4c-4.7 0-7.5-5-7.5-5a13.4 13.4 0 0 1 2.6-3.1M8.4 8.5a2.2 2.2 0 0 0 3.1 3.1'),
  settings: '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false"><text x="1.2" y="15" font-family="Source Serif 4, serif" font-size="13.5" font-weight="600" fill="currentColor">A</text><text x="10.6" y="15" font-family="Source Serif 4, serif" font-size="9.5" font-weight="600" fill="currentColor">a</text></svg>',
  plus: icon('M10 4.5v11M4.5 10h11'),
  minus: icon('M4.5 10h11'),
  fit: icon('M3.5 7.5v-4h4M16.5 7.5v-4h-4M3.5 12.5v4h4M16.5 12.5v4h-4'),
  close: icon('M5 5l10 10M15 5 5 15'),
  // Half light, half dark: follows the system.
  auto: '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="6.8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 3.2a6.8 6.8 0 0 0 0 13.6Z" fill="currentColor"/></svg>',
  sun: icon('M10 6.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8ZM10 2.5v1.4M10 16.1v1.4M17.5 10h-1.4M3.9 10H2.5M15.3 4.7l-1 1M5.7 14.3l-1 1M15.3 15.3l-1-1M5.7 5.7l-1-1', 18),
  moon: icon('M16 12.2A6.5 6.5 0 0 1 7.8 4a6.5 6.5 0 1 0 8.2 8.2Z', 18),
  top: icon('M5 12l5-5 5 5'),
};

function contentsPopover(contents) {
  if (contents.length < 2) return '';
  const items = contents.map((c) => `<li><a href="#${esc(c.id)}">${c.html}</a></li>`).join('');
  return `<nav id="contents" class="pop toc" popover aria-labelledby="contents-title">
<div class="pop-head"><p class="pop-title" id="contents-title">Contents</p><span class="pop-meta">${contents.length} sections</span></div>
<ol class="toc-list">${items}</ol>
</nav>`;
}

const THEME_CHOICES = [['auto', 'Auto', ICONS.auto], ['light', 'Light', ICONS.sun], ['dark', 'Dark', ICONS.moon]];
const SETTINGS = `<div id="reading-settings" class="pop settings" popover aria-labelledby="settings-title">
<div class="pop-head"><p class="pop-title" id="settings-title">Reading settings</p></div>
<fieldset class="setting">
<legend>Theme</legend>
<div class="segmented">${THEME_CHOICES.map(([value, label, glyph]) =>
  `<label><input type="radio" name="theme" value="${value}" data-theme-choice>${glyph}<span>${label}</span></label>`).join('')}</div>
</fieldset>
<div class="setting" role="group" aria-labelledby="size-label">
<p class="setting-label" id="size-label">Text size</p>
<div class="stepper">
<button type="button" data-scale="down" aria-label="Smaller text">${ICONS.minus}</button>
<button type="button" class="stepper-value" data-scale="reset" data-scale-readout aria-label="Reset text size, now 100%">100%</button>
<button type="button" data-scale="up" aria-label="Larger text">${ICONS.plus}</button>
</div>
</div>
</div>`;

const VIEWER = `<dialog class="viewer" aria-labelledby="viewer-title">
<div class="viewer-bar">
<p class="viewer-title" id="viewer-title"></p>
<div class="viewer-tools" role="group" aria-label="Zoom">
<button type="button" data-zoom="out" aria-label="Zoom out" title="Zoom out (−)">${ICONS.minus}</button>
<output class="viewer-zoom" data-zoom-readout aria-live="off">100%</output>
<button type="button" data-zoom="in" aria-label="Zoom in" title="Zoom in (+)">${ICONS.plus}</button>
<button type="button" data-zoom="fit" aria-label="Fit to screen" title="Fit to screen (0)">${ICONS.fit}<span class="viewer-fit-label">Fit</span></button>
<button type="button" class="viewer-close" data-viewer-close aria-label="Close" title="Close (Esc)">${ICONS.close}</button>
</div>
</div>
<div class="viewer-stage" role="region" tabindex="0" aria-roledescription="zoomable view" aria-label="Drag or use the arrow keys to move. Plus and minus zoom. Zero fits to the screen."><div class="viewer-canvas"></div></div>
<div class="viewer-pan" role="group" aria-label="Move">
<button type="button" data-pan="left" aria-label="Move left" title="Move left">${icon('M13 4L7 10L13 16')}</button>
<button type="button" data-pan="up" aria-label="Move up" title="Move up">${icon('M4 13L10 7L16 13')}</button>
<button type="button" data-pan="down" aria-label="Move down" title="Move down">${icon('M4 7L10 13L16 7')}</button>
<button type="button" data-pan="right" aria-label="Move right" title="Move right">${icon('M7 4L13 10L7 16')}</button>
</div>
</dialog>`;

/**
 * Width of the reading sheet in body-text ems: the prose measure plus the margin for hanging
 * numbers, widened only as far as the document's widest figure, listing or table needs.
 */
export function sheetWidth({ layout, hasMath }) {
  const prose = 34 + 2 * 3.25;
  const needs = [
    prose,
    hasMath ? 46 : 0,
    layout.figure ? Math.min(layout.figure + 2, 64) : 0,
    layout.code ? Math.min(layout.code * 0.505 + 3.2, 64) : 0,
    layout.table ? Math.min(layout.table + 2, 64) : 0,
  ];
  return Math.ceil(Math.max(...needs) * 2) / 2;
}

const words = (html) => html.replace(/<span class="katex-mathml">[\s\S]*?<\/span>/g, ' ').replace(/<svg\b[\s\S]*?<\/svg>/g, ' ')
  .replace(/<[^>]+>/g, ' ').match(/[\p{L}\p{N}]+/gu)?.length ?? 0;

export function renderPage({ collection, config, heading, page, fontCss, notices, theme, generator }) {
  const { html: body, contents, hasMath, hasFigures, hasAnswers } = page;
  const { author, attribution, language, settingsKey } = config;
  const tokens = [
    `:root{${theme.lightCss}}`,
    `:root[data-theme="dark"]{${theme.darkCss}}`,
  ].join('\n');
  const subtitle = heading.subtitle ? `<span class="title-sub">${esc(heading.subtitle)}</span>` : '';
  const label = heading.label ? `<span class="title-label">${esc(heading.label)}</span>` : '';
  const pageTitle = `${heading.label ? heading.label + ': ' : ''}${heading.title} – ${collection.code} ${collection.title}`;
  const minutes = Math.max(1, Math.round(words(body) / 200));
  const meta = [
    `<span class="meta-collection"><span class="meta-code" translate="no">${esc(collection.code)}</span> ${esc(collection.title)}</span>`,
    contents.length > 1 ? `<span>${contents.length} sections</span>` : '',
    `<span>About ${minutes} min read</span>`,
  ].filter(Boolean).join(' ');
  const toc = contentsPopover(contents);
  const classes = hasAnswers ? 'has-answers' : '';
  const tools = [
    toc ? `<button type="button" class="tool tool-labelled" popovertarget="contents" aria-expanded="false" data-contents>${ICONS.contents}<span class="tool-label">Contents</span></button>` : '',
    hasAnswers ? `<button type="button" class="tool tool-labelled" data-answers-toggle aria-pressed="false">${ICONS.answers}${ICONS.hidden}<span class="tool-label" data-answers-label>Hide answers</span></button>` : '',
    `<button type="button" class="tool" popovertarget="reading-settings" aria-expanded="false" aria-label="Reading settings" title="Reading settings" data-settings-open>${ICONS.settings}</button>`,
  ].join('');

  return `<!DOCTYPE html>
<html lang="${esc(language)}" data-settings="${esc(settingsKey)}"${hasAnswers ? ' data-has-answers' : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark light">
<meta name="theme-color" content="${theme.darkPage}" data-light="${theme.lightPage}" data-dark="${theme.darkPage}">
<meta name="generator" content="${esc(generator)}">
${author ? `<meta name="author" content="${esc(author)}">\n` : ''}<title>${esc(pageTitle)}</title>
<script>${EARLY}</script>
<style>
${fontCss}
${tokens}
${STYLES}
${hasMath ? MATH_READY : ''}
</style>
</head>
<body${classes ? ` class="${classes}"` : ''}>
<a class="skip" href="#content">Skip to content</a>
<div class="ambient" aria-hidden="true"></div>
<div class="page" style="--sheet-em:${sheetWidth(page)}">
<header class="bar">
<div class="bar-glass">
<a class="bar-id" href="#top" aria-label="Back to the top: ${esc(collection.code)} ${esc(collection.title)}"><span class="bar-code" translate="no">${esc(collection.code)}</span><span class="bar-title" data-bar-title data-collection="${esc(collection.title)}">${esc(collection.title)}</span></a>
<div class="bar-tools">${tools}</div>
<div class="bar-progress" aria-hidden="true"><span data-progress></span></div>
</div>
</header>
<article class="sheet" id="top">
<header class="doc-head">
<h1 class="title">${label ? label + ' ' : ''}<span class="title-text">${esc(heading.title)}</span>${subtitle ? ' ' + subtitle : ''}</h1>
<p class="doc-meta">${meta}</p>
</header>
<main class="doc" id="content" tabindex="-1">
${body}
</main>
<footer class="colophon">
<p>${esc(collection.code)} ${esc(collection.title)}</p>
${attribution ? `<p class="copyright">${esc(attribution)}</p>` : ''}
</footer>
</article>
</div>
${toc}
${SETTINGS}
${hasFigures || hasMath ? VIEWER : ''}
<p class="visually-hidden" role="status" aria-live="polite" data-status></p>
<script>
${READER}
</script>
${notices ? `<script type="text/plain" id="publisher-notices">\n${notices.replace(/<\/script/gi, '<\\/script')}\n</script>` : ''}
</body>
</html>
`;
}
