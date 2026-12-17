import fs from 'node:fs';
import path from 'node:path';
import { icon, ICON_NOTICE } from '../render/icons.mjs';
import { escapeHtml, hasArabic } from '../render/html.mjs';
import { loadFonts } from '../render/fonts.mjs';
import { collectionTheme } from '../render/theme.mjs';
import { contentPolicy } from '../render/policy.mjs';
import { readStagedDocument } from '../stage.mjs';
import { SIGNATURE } from './publication.mjs';

const asset = name => fs.readFileSync(path.join(import.meta.dirname, name), 'utf8');

// No filenames, absolute paths, document bodies or reader code in the catalog. The picker
// supplies the actual pages. An exact byte match is required before parsing any of them.
export async function renderLibrary(config, docs, manifest) {
  const scripts = new Set();
  const titles = [];
  const groups = new Map();
  const entries = docs.map(doc => {
    const { bytes, digest } = readStagedDocument(config, manifest, doc.outRel);
    const html = bytes.toString('utf8');
    titles.push(html.match(/<title>(.*?)<\/title>/s)?.[1] || '');
    for (const [, code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) scripts.add(code);
    const { dark, light } = doc.collection.accent;
    // Group by output directory without shipping its name or any source paths.
    const folder = path.dirname(doc.outRel);
    if (!groups.has(folder)) groups.set(folder, groups.size);
    return [digest, bytes.length, dark, light, groups.get(folder)];
  });
  const proseText = titles.join(' ') + ' · — …';
  const fonts = await loadFonts({ fallbackFonts: config.fallbackFonts, proseText, codeText: '', figureText: '' });
  const { fontCss, notices } = fonts.forPage({ html: '', hasArabic: hasArabic(proseText) });
  const theme = collectionTheme({ code: 'Library', accent: { dark: '#9DBBFF', light: '#36569B' } });
  const script = asset('library.js');
  scripts.add(script);
  const policy = contentPolicy(scripts, { frames: true });
  return `${SIGNATURE}
<html lang="en" data-settings="${escapeHtml(config.settingsKey)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Study Library</title>
<style>
${fontCss}
:root{${theme.darkCss}}
:root[data-theme="light"]{${theme.lightCss}}
${asset('library.css')}
</style>
</head>
<body>
<main id="catalog">
<header>
  <div class="brand">${icon('library-big', 23)}Study Library</div>
  <div class="actions">
    <button hidden id="resume" class="action">${icon('book-open', 17)} Resume</button>
    <button hidden id="pick-files" class="action" aria-label="Select files" title="Select files">${icon('files', 18)}<span>Select files</span></button>
    <button hidden id="change" class="action" aria-label="Change folder" title="Change folder">${icon('folder-open', 18)}<span>Change folder</span></button>
    <button id="theme" class="action" aria-label="Switch theme">${icon('sun', 19)}${icon('moon', 19)}</button>
  </div>
</header>
<input hidden type="file" id="folder" webkitdirectory multiple>
<input hidden type="file" id="files" multiple accept=".html,text/html">
<section id="welcome" aria-labelledby="start-title">
  <div class="orbit" aria-hidden="true"><i></i><i></i>${icon('book-open', 42)}</div>
  <h1 id="start-title">Open your library</h1>
  <p>Choose a folder or select published pages to browse and search your documents offline.</p>
  <div class="choices">
    <button class="primary" id="choose">${icon('folder-open', 20)} Choose folder</button>
    <button class="secondary" id="select">${icon('files', 18)} Select files</button>
  </div>
  <small>${icon('shield-check', 16)} Files stay on this device.</small>
</section>
<p id="status" role="status" aria-live="polite"></p>
<div id="workspace" hidden>
  <aside>
    <h2 id="scope">Collections</h2>
    <nav id="courses" aria-labelledby="scope"></nav>
  </aside>
  <section id="shelf" aria-labelledby="heading">
    <div class="summary"><h1 id="heading" dir="auto" tabindex="-1"></h1><span id="count" aria-live="polite"></span></div>
    <div class="search">${icon('search', 19)}<input type="search" id="query" aria-label="Search documents" placeholder="Search titles and text" autocomplete="off" aria-keyshortcuts="Alt+/"><kbd>Alt+/</kbd></div>
    <div id="results"></div>
    <div id="empty" hidden><p>No matching documents</p><button class="secondary" id="clear">Clear search</button></div>
  </section>
</div>
</main>
<template id="reader-style">
<style>
@media (max-width: 42rem) {
  .bar-inner .tool { min-width: 36px; padding-inline: 6px; }
  .bar-inner { gap: 3px; }
  .bar-id { padding-inline: 2px; }
  .bar-code { font-size: 12px; }
  .bar-inner:has([data-previous]):has([data-return]:not([hidden])) .bar-id { display: none; }
}
</style>
</template>
<template id="back-control"><button type="button" class="tool" data-previous>${icon('arrow-left', 18)}</button></template>
<template id="library-control"><button type="button" class="tool tool-labelled" title="Browse library" aria-label="Browse library" data-library>${icon('library-big', 19)}<span class="tool-label">Library</span></button></template>
<template id="row"><button class="document"><span class="badge"></span><span class="name" dir="auto"></span>${icon('chevron-right', 17)}</button></template>
<template id="course"><button class="course"><span class="code"></span><span class="course-name" dir="auto"></span><span class="total"></span></button></template>
<template id="group"><details open><summary>${icon('chevron-down', 17)}<span dir="auto"></span><small></small></summary></details></template>
<template id="all">${icon('layers', 18)}</template>
<script type="application/json" id="editions">${JSON.stringify(entries)}</script>
<script>${script}</script>
<script type="text/plain" id="publisher-notices">${[notices, ICON_NOTICE].join('\n\n').replace(/<\/script/gi, '<\\/script')}</script>
</body>
</html>
`;
}
