// One self-contained HTML page per document: inline fonts, styles, figures and the reader script.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { escapeHtml as esc, textDirection } from './html.mjs';
import { icon, ICON_NOTICE } from './icons.mjs';
import { contentPolicy } from './policy.mjs';

const readerFile = (...name) => fs.readFileSync(path.join(import.meta.dirname, '..', 'reader', ...name), 'utf8');
const stylesheets = (...names) => names.map((name) => readerFile('styles', `${name}.css`)).join('\n');
// In cascade order.
const STYLES = stylesheets('tokens', 'base', 'layout', 'toolbar', 'panels', 'prose', 'blocks', 'questions');
const VIEWER_STYLES = stylesheets('figures', 'viewer');
const MEDIA_STYLES = stylesheets('high-contrast', 'print');
const READER = readerFile('reader.js');
const VIEWER = readerFile('viewer.js');
// Gecko can lay out MathML while the parser is between operands. This marker sits after all
// source expressions, so the MathML stays hidden until the document has been parsed.
const MATH_READY = '@supports (-moz-appearance:none){html:not(:has([data-status])) .katex-mathml{display:none}}';

// Runs before first paint, so a saved theme and text size never flash. Dark is the default.
const EARLY = `(function(){var d=document.documentElement,k=d.dataset.settings,p,s;try{p=localStorage.getItem(k+'-theme');s=Number(localStorage.getItem(k+'-scale'));if(d.dataset.answerKey&&localStorage.getItem(d.dataset.answerKey)==='hidden')d.dataset.answers='hidden'}catch(e){}if(p!=='light'&&p!=='auto')p='dark';d.dataset.themePref=p;d.dataset.theme=p==='auto'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):p;if(s>=80&&s<=150)d.style.setProperty('--scale',String(s/100))})();`;

// Numbered subsections open under their section; the branch being read opens by itself.
function contentsList(contents) {
  const link = ({ id, html }, attrs = '') => `<a href="#${esc(id)}" dir="auto"${attrs}>${html}</a>`;
  return contents.map((section) => {
    if (!section.children.length) return `<li>${link(section)}</li>`;
    const key = `${esc(section.id)}:contents`;
    return `<li><div class="toc-row">${link(section, ` id="${key}"`)}<button type="button" class="toc-toggle" data-toc-toggle aria-expanded="false" aria-controls="${key}:list" aria-labelledby="${key}" title="Show or hide subsections">${icon('chevron-down', 18)}</button></div>
<div class="toc-branch" id="${key}:list"><ol>${section.children.map((child) => `<li>${link(child)}</li>`).join('')}</ol></div></li>`;
  }).join('\n');
}

function contentsPanel(contents) {
  if (contents.length < 2 && !contents[0]?.children.length) return '';
  return `<nav id="contents" class="pop toc" popover aria-labelledby="contents-title">
<div class="pop-head"><p class="pop-title" id="contents-title">Contents</p><span class="pop-meta" dir="ltr">${contents.length} ${contents.length === 1 ? 'section' : 'sections'}</span>
<button type="button" class="fold-all" data-fold-all aria-label="Collapse all sections" title="Collapse all sections">${icon('chevrons-down-up', 18)}${icon('chevrons-up-down', 18)}</button></div>
<label class="toc-search">${icon('search', 16)}<input type="search" autocomplete="off" dir="auto" placeholder="Find a section" aria-label="Find a section" data-find></label>
<p class="toc-empty" hidden role="status">No matching sections</p>
<ol class="toc-list">${contentsList(contents)}</ol>
</nav>`;
}

const THEME_CHOICES = [['auto', 'Auto', 'sun-moon'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']];
const SETTINGS = `<div id="reading-settings" class="pop settings" lang="en" dir="ltr" popover aria-labelledby="settings-title">
<div class="pop-head"><p class="pop-title" id="settings-title">Reading settings</p></div>
<fieldset class="setting">
<legend>Theme</legend>
<div class="segmented">${THEME_CHOICES.map(([value, label, glyph]) =>
  `<label><input type="radio" name="theme" value="${value}" data-theme-choice>${icon(glyph, 18)}<span>${label}</span></label>`).join('')}</div>
</fieldset>
<div class="setting" role="group" aria-labelledby="size-label">
<p class="setting-label" id="size-label">Text size</p>
<div class="stepper">
<button type="button" data-scale="down" aria-label="Smaller text">${icon('minus')}</button>
<button type="button" class="stepper-value" data-scale="reset" data-scale-readout aria-label="Reset text size, now 100%">100%</button>
<button type="button" data-scale="up" aria-label="Larger text">${icon('plus')}</button>
</div>
</div>
</div>`;

const VIEWER_DIALOG = `<dialog class="viewer" lang="en" dir="ltr" aria-labelledby="viewer-title">
<div class="viewer-bar">
<p class="viewer-title" id="viewer-title"></p>
<div class="viewer-tools" role="group" aria-label="Zoom">
<button type="button" data-zoom="out" aria-label="Zoom out" title="Zoom out (−)">${icon('minus')}</button>
<output class="viewer-zoom" data-zoom-readout aria-live="off">100%</output>
<button type="button" data-zoom="in" aria-label="Zoom in" title="Zoom in (+)">${icon('plus')}</button>
<button type="button" data-zoom="fit" aria-label="Fit to screen" title="Fit to screen (0)">${icon('maximize')}<span class="viewer-fit-label">Fit</span></button>
<button type="button" class="viewer-close" data-viewer-close aria-label="Close" title="Close (Esc)">${icon('x')}</button>
</div>
</div>
<div class="viewer-stage" role="region" tabindex="0" aria-roledescription="zoomable view" aria-label="Drag or use the arrow keys to move. Plus and minus zoom. Zero fits to the screen."><div class="viewer-canvas"></div></div>
<div class="viewer-pan" role="group" aria-label="Move">
<button type="button" data-pan="left" aria-label="Move left" title="Move left">${icon('chevron-left')}</button>
<button type="button" data-pan="up" aria-label="Move up" title="Move up">${icon('chevron-up')}</button>
<button type="button" data-pan="down" aria-label="Move down" title="Move down">${icon('chevron-down')}</button>
<button type="button" data-pan="right" aria-label="Move right" title="Move right">${icon('chevron-right')}</button>
</div>
</dialog>`;

// Offered by the reader script below an equation too wide for the sheet.
const INSPECT_TEMPLATE = `<template data-inspect-template><button type="button" class="math-inspect" data-inspect-math aria-haspopup="dialog">${icon('maximize-2', 15)}<span>Inspect equation</span></button></template>`;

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

export function renderPage({ collection, config, heading, page, fontCss, notices, theme, generator }) {
  const { html: body, contents, hasMath, hasFigures, hasAnswers } = page;
  const { author, attribution, language, direction, settingsKey } = config;
  const tokens = [
    `:root{${theme.lightCss}}`,
    `@media screen{:root:not([data-theme="light"]){${theme.darkCss}}}`,
  ].join('\n');
  const subtitle = heading.subtitle ? `<span class="title-sub">${esc(heading.subtitle)}</span>` : '';
  const label = heading.label ? `<span class="title-label">${esc(heading.label)}</span>` : '';
  const pageTitle = `${heading.label ? heading.label + ': ' : ''}${heading.title} – ${collection.code} ${collection.title}`;
  const answerKey = hasAnswers
    ? settingsKey + '-answers-' + createHash('sha256').update(JSON.stringify([collection.code, heading, body])).digest('hex')
    : '';
  const toc = contentsPanel(contents);
  const minutes = Math.max(1, Math.ceil((page.wordCount ?? 0) / 220));
  const needsViewer = hasFigures || hasMath;
  const script = `\n${READER}(${needsViewer ? VIEWER : 'null'});\n`;
  const tools = [
    toc ? `<button type="button" class="tool" data-return hidden aria-label="Return to reading position" title="Return to reading position">${icon('corner-up-left')}</button>` : '',
    hasAnswers ? `<button type="button" class="tool tool-labelled" data-answers-toggle aria-pressed="false">${icon('eye')}${icon('eye-off')}<span class="tool-label">Hide answers</span></button>` : '',
    `<button type="button" class="tool" data-switch-theme aria-label="Switch to light theme" title="Switch to light theme">${icon('sun', 18)}${icon('moon', 18)}</button>`,
    `<button type="button" class="tool" popovertarget="reading-settings" aria-expanded="false" aria-label="Reading settings" title="Reading settings" data-settings-open>${icon('a-large-small')}</button>`,
  ].join('');
  const contentsButton = toc
    ? `<button type="button" class="tool tool-labelled" popovertarget="contents" aria-controls="contents" data-contents>${icon('table-of-contents')}<span class="tool-label">Contents</span></button>`
    : '';

  return `<!DOCTYPE html>
<html lang="${esc(language)}"${direction === 'rtl' ? ' dir="rtl"' : ''} data-settings="${esc(settingsKey)}"${answerKey ? ` data-answer-key="${esc(answerKey)}"` : ''}>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${contentPolicy([EARLY, script])}">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark light">
<meta name="theme-color" content="${theme.darkGround}" data-light="${theme.lightGround}" data-dark="${theme.darkGround}">
<meta name="generator" content="${esc(generator)}">
${author ? `<meta name="author" content="${esc(author)}">\n` : ''}<title>${esc(pageTitle)}</title>
<script>${EARLY}</script>
<style>
${fontCss}
${tokens}
${STYLES}
${needsViewer ? VIEWER_STYLES : ''}
${MEDIA_STYLES}
${hasMath ? MATH_READY : ''}
</style>
</head>
<body>
<a class="skip" href="#content">Skip to content</a>
<div class="page" style="--sheet-em:${sheetWidth(page)}">
<header class="bar">
<div class="bar-inner">
${contentsButton}<a class="bar-id" href="#top" aria-label="Back to the top: ${esc(collection.code)} ${esc(collection.title)}"><span class="bar-code" translate="no">${esc(collection.code)}</span><span class="bar-title" data-bar-title data-collection="${esc(collection.title)}">${esc(collection.title)}</span></a>
<div class="bar-tools"><span class="percent" data-percent aria-hidden="true">0%</span>${tools}</div>
<div class="bar-progress" aria-hidden="true"><span data-progress></span></div>
</div>
</header>
${toc}
<article class="sheet" id="top"${page.chapter ? ` data-page-key="${page.chapter}"` : ''}>
<header class="doc-head">
<p class="doc-course"><span class="doc-code" translate="no">${icon('book-open', 17)}${esc(collection.code)}</span> <span>${esc(collection.title)}</span></p>
<h1 class="title">${label ? label + ' ' : ''}<span class="title-text"${textDirection(heading.title) === 'rtl' && direction !== 'rtl' ? ' lang="ar" dir="rtl"' : ' dir="auto"'}>${!config.headingPattern && page.titleHtml || esc(heading.title)}</span>${subtitle ? ' ' + subtitle : ''}</h1>
<p class="reading-time" lang="en" dir="ltr">${icon('clock', 15)}About ${minutes} min read</p>
</header>
<main class="doc flow" id="content" tabindex="-1">
${body}
</main>
<footer class="colophon">
<p>${esc(collection.code)} ${esc(collection.title)}</p>
${attribution ? `<p class="copyright">${esc(attribution)}</p>` : ''}
</footer>
</article>
</div>
${SETTINGS}
${needsViewer ? VIEWER_DIALOG : ''}
${hasMath ? INSPECT_TEMPLATE : ''}
<p class="visually-hidden" role="status" aria-live="polite" data-status></p>
<script>${script}</script>
<script type="text/plain" id="publisher-notices">
${[notices, ICON_NOTICE].filter(Boolean).join('\n\n').replace(/<\/script/gi, '<\\/script')}
</script>
</body>
</html>
`;
}
