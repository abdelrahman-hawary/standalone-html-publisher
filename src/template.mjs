// One self-contained HTML page per document: inline fonts, styles, figures and script.
import fs from 'node:fs';
import path from 'node:path';
import { escapeHtml as esc } from './figures.mjs';

// Stylesheets in src/styles/ are joined in name order: base, chrome, layout, components, print.
const STYLE_DIR = path.join(import.meta.dirname, 'styles');
const STYLES = fs
  .readdirSync(STYLE_DIR)
  .filter((f) => f.endsWith('.css'))
  .sort()
  .map((f) => fs.readFileSync(path.join(STYLE_DIR, f), 'utf8'))
  .join('\n');
const CLIENT = fs.readFileSync(path.join(import.meta.dirname, 'client.js'), 'utf8');
// Gecko can lay out MathML while the parser is between operands. This marker sits after
// all source expressions and their copies in the contents dialog, including without JS.
const MATH_READY = '@supports (-moz-appearance:none){html:not(:has([data-status])) .katex-mathml{display:none}}';

// Runs before first paint so a saved or system dark theme never flashes light.
const EARLY = `(function(){var d=document.documentElement,k=d.dataset.settings,t,s;try{t=localStorage.getItem(k+'-theme');s=Number(localStorage.getItem(k+'-scale'));if(d.hasAttribute('data-has-answers')&&localStorage.getItem(k+'-answers')==='hidden')d.dataset.answers='hidden'}catch(e){}if(t!=='light'&&t!=='dark')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';d.setAttribute('data-theme',t);if(s>=85&&s<=135)d.style.setProperty('--scale',String(s/100))})();`;

const icon = (paths) =>
  `<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false"><path d="${paths}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const MOON = icon('M16 12.2A6.5 6.5 0 0 1 7.8 4a6.5 6.5 0 1 0 8.2 8.2Z');
const PLUS = icon('M10 4.5v11M4.5 10h11');
const MINUS = icon('M4.5 10h11');
const FIT = icon('M3.5 7.5v-4h4M16.5 7.5v-4h-4M3.5 12.5v4h4M16.5 12.5v4h-4');
const CLOSE = icon('M5 5l10 10M15 5 5 15');
const LIST = icon('M7.5 5.5h9M7.5 10h9M7.5 14.5h9M3.5 5.5h.01M3.5 10h.01M3.5 14.5h.01');
const EYE = icon('M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5Z M10 12.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z');

function contentsDialog(contents) {
  if (contents.length < 2) return '';
  const items = contents.map((c) => `<li><a href="#${esc(c.id)}">${c.html}</a></li>`).join('');
  return `<dialog class="toc" aria-labelledby="toc-title"><div class="toc-bar"><p class="toc-title" id="toc-title">Contents</p><button type="button" data-toc-close aria-label="Close contents" title="Close (Esc)">${CLOSE}</button></div><ol>${items}</ol></dialog>`;
}

const VIEWER = `<dialog class="viewer" aria-labelledby="viewer-title">
<div class="viewer-bar">
<p class="viewer-title" id="viewer-title"></p>
<div class="viewer-tools" role="group" aria-label="Figure controls">
<button type="button" data-zoom="out" aria-label="Zoom out" title="Zoom out (−)">${MINUS}</button>
<button type="button" data-zoom="in" aria-label="Zoom in" title="Zoom in (+)">${PLUS}</button>
<button type="button" data-zoom="fit" aria-label="Fit to view" title="Fit to view (0)">${FIT}<span>Fit<span class="viewer-fit-rest"> to view</span></span></button>
<button type="button" data-viewer-close aria-label="Close figure" title="Close figure (Esc)">${CLOSE}</button>
</div>
</div>
<div class="viewer-stage" role="region" tabindex="0" aria-label="Figure. Drag or use the arrow keys to move. Plus and minus zoom. Zero fits to view."><div class="viewer-canvas"></div></div>
<div class="viewer-pan" role="group" aria-label="Pan figure">
<button type="button" data-pan="left" aria-label="Pan left">${icon('M13 4L7 10L13 16')}</button>
<button type="button" data-pan="up" aria-label="Pan up">${icon('M4 13L10 7L16 13')}</button>
<button type="button" data-pan="down" aria-label="Pan down">${icon('M4 7L10 13L16 7')}</button>
<button type="button" data-pan="right" aria-label="Pan right">${icon('M7 4L13 10L7 16')}</button>
</div>
</dialog>`;

export function renderPage({ collection, config, parts, page, fontCss, notices, theme }) {
  const { html: body, contents, hasMath, hasMargin, hasFigures, hasAnswers } = page;
  const { author, attribution, language, settingsKey } = config;
  const tokens = [
    `:root{${theme.lightCss}}`,
    `:root[data-theme="dark"]{${theme.darkCss}}`,
    `@media (prefers-color-scheme: dark){:root:not([data-theme]){${theme.darkCss}}}`,
  ].join('\n');
  const subtitle = parts.subtitle ? ` <span class="title-sub">${esc(parts.subtitle)}</span>` : '';
  const label = parts.label ? `<span class="title-label">${esc(parts.label)}</span> ` : '';
  const pageTitle = `${parts.label ? parts.label + ': ' : ''}${parts.title} – ${collection.code} ${collection.title}`;
  const toc = contentsDialog(contents);
  const bodyClass = hasMargin ? ' class="has-margin"' : '';
  const tools = [
    toc ? `<button type="button" class="tool" data-contents aria-label="Contents" title="Contents">${LIST}</button>` : '',
    hasAnswers ? `<button type="button" class="tool" data-answers-toggle aria-pressed="false" aria-label="Hide answers" title="Hide answers to test yourself">${EYE}</button>` : '',
  ].join('');

  return `<!DOCTYPE html>
<html lang="${esc(language)}" data-settings="${esc(settingsKey)}"${hasAnswers ? ' data-has-answers' : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="${theme.lightPage}" data-light="${theme.lightPage}" data-dark="${theme.darkPage}">
${author ? `<meta name="author" content="${esc(author)}">` : ''}
<title>${esc(pageTitle)}</title>
<script>${EARLY}</script>
<style>
${fontCss}
${tokens}
${STYLES}
${hasMath ? MATH_READY : ''}
</style>
</head>
<body${bodyClass}>
<a class="skip" href="#content">Skip to content</a>
<header class="bar">
<div class="bar-inner">
<p class="bar-collection"><span class="bar-code" translate="no">${esc(collection.code)}</span><span class="bar-title" data-bar-title data-collection="${esc(collection.title)}">${esc(collection.title)}</span></p>
<div class="bar-tools">
${tools}
<div class="size" role="group" aria-label="Text size">
<button type="button" data-scale="down" aria-label="Smaller text" title="Smaller text">A−</button>
<button type="button" class="size-value" data-scale="reset" data-scale-readout aria-label="Reset text size, now 100%" title="Reset text size">100%</button>
<button type="button" data-scale="up" aria-label="Larger text" title="Larger text">A+</button>
</div>
<button type="button" class="theme" data-theme-toggle aria-pressed="false" aria-label="Dark theme" title="Dark theme">${MOON}</button>
</div>
</div>
</header>
<div class="page">
<main class="doc" id="content" tabindex="-1">
<header class="doc-head">
<h1 class="title">${label}<span class="title-text">${esc(parts.title)}</span>${subtitle}</h1>
</header>
${body}
</main>
<footer class="colophon">
<p>${esc(collection.code)} ${esc(collection.title)}</p>
${attribution ? `<p class="copyright">${esc(attribution)}</p>` : ''}
</footer>
</div>
${toc}
${hasFigures ? VIEWER : ''}
<p class="visually-hidden" role="status" aria-live="polite" data-status></p>
<script>
${CLIENT}
</script>
${notices ? `<script type="text/plain" id="publisher-notices">\n${notices.replace(/<\/script/gi, '<\\/script')}\n</script>` : ''}
</body>
</html>
`;
}
