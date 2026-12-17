// Verify the staged HTML against its Markdown sources and in a real browser engine.
//
// Chromium runs every check. Firefox and WebKit skip the two that need Chromium's DevTools
// protocol or clipboard permissions: which platform font drew each glyph, and Copy. A run over
// the complete stage that passes records a stamp for the build's manifest digest; publication
// requires a stamp from every engine the configuration lists.
import fs from 'node:fs';
import path from 'node:path';
import { withWorkspace } from '../workspace.mjs';
import { pathToFileURL } from 'node:url';
import { chromium, firefox, webkit } from 'playwright-core';
import { checkCaptureDirectory, discoverDocuments, parseHeading, selectDocuments } from '../collection.mjs';
import { ENTRY, isWithin } from '../config.mjs';
import {
  readPage, systemFontUse, frames, layoutMetrics, contrastCheck, textSpacingCheck, viewerCheck, readerChecks,
} from './browser.mjs';
import { measureDrawing } from '../render/figures.mjs';
import { invalidateStamp, readManifest, writeStamp } from '../stage.mjs';
import { checkWords, normTex, sourceFacts, staticChecks, words } from './source.mjs';

// Widths in CSS pixels; 640 and 320 are also a 1280px screen at 200% and 400% browser zoom.
const WIDTHS = [320, 360, 390, 430, 640, 768, 1024, 1280, 1440, 1920, 2560];
// The reader's smallest, default and largest text sizes.
const SCALES = [80, 100, 150];
const ENGINES = { chromium, firefox, webkit };
let clipboardQueue = Promise.resolve();

/** What failed and, for a Playwright timeout, the element it waited for and what got in the way. */
function crashReason(err) {
  const lines = err.message.replace(/\x1b\[[0-9;]*m/g, '').split('\n').map((line) => line.trim().replace(/^- /, ''));
  const detail = [/^waiting for /, /^element is |intercepts pointer events/].map((pattern) => lines.find((line) => pattern.test(line)));
  return [lines[0], ...detail.filter(Boolean)].join('; ').slice(0, 400);
}

async function verifyDocument(browser, doc, config, shotsDir, engine) {
  const failures = [];
  const captures = [];
  const fail = (msg) => failures.push(msg);
  if (!fs.existsSync(doc.outPath)) return { failures: [`missing output ${doc.outRel}`] };

  const html = fs.readFileSync(doc.outPath, 'utf8');
  staticChecks(html).forEach(fail);
  const src = sourceFacts(fs.readFileSync(doc.srcPath, 'utf8'), doc.baseName);

  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    reducedMotion: 'reduce',
    permissions: engine === 'chromium' ? ['clipboard-read', 'clipboard-write'] : [],
  });
  try {
    const page = await context.newPage();
    const errors = [];
    const requests = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    const url = pathToFileURL(doc.outPath).href;
    await page.route('**/*', (route) => {
      const requested = route.request().url();
      if (requested === url || requested.startsWith('data:')) return route.continue();
      requests.push(requested);
      return route.abort();
    });
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);

    // The reader opens dark until a theme is chosen, whatever the system prefers.
    const initial = await page.evaluate(() => ({ ...document.documentElement.dataset }));
    if (initial.theme !== 'dark' || initial.themePref !== 'dark') fail(`first visit does not open dark: ${JSON.stringify(initial)}`);

    // Content integrity against the source.
    const dom = await readPage(page);
    if (dom.activeLibraryLinks && config.chapterLinks !== 'relative') fail('Standalone reader contains active library-only links');
    if (dom.malformedMath) fail(`${dom.malformedMath} MathML elements have an invalid number of operands`);
    if (dom.h1Count !== 1) fail(`${dom.h1Count} h1 elements`);
    if (dom.duplicateIds.length) fail(`duplicate page IDs: ${dom.duplicateIds.slice(0, 3).join(', ')}`);
    if (dom.copyright !== config.attribution) fail('Attribution differs from the configuration');
    if (!dom.notices) fail('Embedded component notices are missing');
    const heading = parseHeading(src.h1, doc, config.headingPattern);
    const sourceTitle = [...words(heading.addedLabel || ''), ...words(src.h1).slice(words(heading.code).length)];
    const titleDiff = checkWords(sourceTitle, words(dom.title));
    if (titleDiff) fail(`title words differ: ${titleDiff}`);
    if (dom.code.length !== src.code.length) fail(`code blocks: ${dom.code.length} rendered, ${src.code.length} in source`);
    else dom.code.forEach((c, i) => c !== src.code[i].text && fail(`code block ${i + 1} differs from source`));
    const tex = dom.tex.map(normTex);
    if (tex.length !== src.math.length) fail(`math: ${tex.length} rendered, ${src.math.length} in source`);
    else {
      const k = tex.findIndex((t, i) => t !== src.math[i]);
      if (k > -1) fail(`math ${k + 1} differs: "${tex[k].slice(0, 60)}" vs "${src.math[k].slice(0, 60)}"`);
    }
    const textDiff = checkWords(src.words, words(dom.text));
    if (textDiff) fail(`text differs from source: ${textDiff}`);
    if (dom.figures !== src.figures) fail(`figures: ${dom.figures} rendered, ${src.figures} in source`);
    if (dom.diagrams !== src.diagrams) fail(`diagrams: ${dom.diagrams} rendered, ${src.diagrams} in source`);
    if (dom.correct !== src.correct) fail(`correct choices: ${dom.correct} marked, ${src.correct} in source`);
    if (dom.marked !== src.marked) fail(`answer/solution blocks: ${dom.marked} styled, ${src.marked} in source`);
    if (dom.katexErrors) fail(`${dom.katexErrors} KaTeX errors`);
    if (dom.brokenImages) fail(`${dom.brokenImages} images failed to decode`);
    dom.svgs.forEach((s, i) => {
      if (s.w < 10 || s.h < 10) fail(`figure ${i + 1} renders at ${s.w}×${s.h}`);
      else if (s.distortion > 0.02) fail(`figure ${i + 1} aspect ratio off by ${(s.distortion * 100).toFixed(1)}%`);
    });
    if (dom.leaked.length) fail(`unrendered math delimiters: ${JSON.stringify(dom.leaked.slice(0, 3))}`);

    // Trimming empty canvas must never cut into a drawing.
    const boxes = await page.evaluate(measureDrawing, '.figure-frame > svg');
    const views = await page.evaluate(() =>
      [...document.querySelectorAll('.figure-frame > svg')].map((s) => [s.getAttribute('viewBox'), s.getAttribute('data-source-viewbox')]));
    views.forEach(([view, source], i) => {
      const box = boxes[i];
      if (!source || !box) return;
      const [vx, vy, vw, vh] = view.split(/\s+/).map(Number);
      const [sx, sy, sw, sh] = source.split(/\s+/).map(Number);
      // Only drawing that was visible in the source canvas counts.
      const x0 = Math.max(box.x, sx);
      const y0 = Math.max(box.y, sy);
      const x1 = Math.min(box.x + box.w, sx + sw);
      const y1 = Math.min(box.y + box.h, sy + sh);
      if (x0 < vx - 1 || y0 < vy - 1 || x1 > vx + vw + 1 || y1 > vy + vh + 1) fail(`figure ${i + 1}: trimming cut into the drawing`);
    });
    if (dom.unselectable) fail(`${dom.unselectable} text elements cannot be selected`);

    // The full release profile probes glyphs through the Chromium DevTools protocol.
    const collection = config.profile === 'collection';
    const systemFonts = engine === 'chromium' && !collection ? await systemFontUse(page) : [];
    for (const [family, sample] of systemFonts) fail(`system font "${family}" used for ${sample}`);

    // Layout at every width, theme and text size.
    const stats = { mathOverflow: {}, minLabel: {} };
    for (const width of widths(config)) {
      await page.setViewportSize({ width, height: 900 });
      // Keep the same text geometry while comparing both themes.
      for (const scale of scales(config)) {
        for (const theme of ['light', 'dark']) {
          const m = await layoutMetrics(page, theme, scale);
          const at = `${width}px ${theme} ${scale}%`;
          if (m.pageOverflow > 0) fail(`${at}: page scrolls sideways by ${m.pageOverflow}px`);
          if (m.barOverflow > 0 || m.barButtonsOffscreen) fail(`${at}: toolbar does not fit (${m.barOverflow}px, ${m.barButtonsOffscreen} buttons off screen)`);
          if (m.offscreenChoices) fail(`${at}: ${m.offscreenChoices} options exceed their question width`);
          if (m.unmarked) fail(`${at}: ${m.unmarked} overflowing block(s) cannot be panned from the keyboard`);
          if (!collection && width >= 768 && scale === 100 && m.mathOverflow) fail(`${at}: ${m.mathOverflow} equation(s) need sideways scrolling`);
          if (m.sheetOverflow > 0.5) fail(`${at}: the reading sheet extends past the viewport by ${m.sheetOverflow.toFixed(1)}px`);
          if (m.minLabel < 10.9) fail(`${at}: figure labels render at ${m.minLabel.toFixed(1)}px`);
          if (m.smallestMath < 0.85) fail(`${at}: an equation was set at ${(m.smallestMath * 100).toFixed(0)}% of the body text`);
          if (theme === 'light') {
            stats.mathOverflow[`${width}@${scale}`] = m.mathOverflow;
            if (Number.isFinite(m.minLabel)) stats.minLabel[`${width}@${scale}`] = m.minLabel;
          }
          if (shotsDir && scale === 100 && (width === 390 || width === 1440)) {
            await page.evaluate(() => window.scrollTo(0, 0));
            const stem = doc.outRel.slice(0, -5).replaceAll(path.sep, '__');
            const file = path.join(shotsDir, `${stem}__${width}_${theme}.png`);
            captures.push([file, await page.screenshot()]);
          }
        }
      }
    }
    if (!collection) await exerciseReader(page, engine, dom, fail);

    if (errors.length) fail(`console errors: ${errors.slice(0, 3).join(' | ')}`);
    if (requests.length) fail(`network requests: ${requests.slice(0, 3).join(', ')}`);
    return { failures, stats, captures, links: dom.links, ids: new Set(dom.ids), bytes: Buffer.byteLength(html), code: dom.code.length, math: tex.length, figures: dom.figures + dom.diagrams };
  } finally {
    await context.close();
  }
}

// The full matrix exercises reader controls and zoom for release candidates. The
// collection profile still checks every document in both themes at both widths.
const widths = config => config.profile === 'collection' ? [390, 1440] : WIDTHS;
const scales = config => config.profile === 'collection' ? [100] : SCALES;

async function exerciseReader(page, engine, dom, fail) {
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--scale', '1');
    document.documentElement.setAttribute('data-theme', 'light');
  });
  await page.setViewportSize({ width: 1280, height: 860 });

  // Default browser font sizing changes rem-based chrome independently of the reading control.
  await page.setViewportSize({ width: 320, height: 568 });
  const fontPreference = await page.addStyleTag({ content: 'html{font-size:200%}' });
  const enlarged = await layoutMetrics(page, 'light', 150);
  if (enlarged.pageOverflow > 0 || enlarged.barOverflow > 0 || enlarged.barButtonsOffscreen) {
    fail(`320px with 200% default font: overflow (page ${enlarged.pageOverflow}, toolbar ${enlarged.barOverflow}, offscreen buttons ${enlarged.barButtonsOffscreen})`);
  }
  await fontPreference.evaluate((style) => style.remove());
  await page.evaluate(() => document.documentElement.style.setProperty('--scale', '1'));
  await page.setViewportSize({ width: 1280, height: 860 });

  // Every text color readable on what is painted behind it, and no ligatures in code (== must
  // not become one glyph).
  for (const theme of ['light', 'dark']) {
    const text = await contrastCheck(page, theme);
    if (text.ligatures) fail(`${theme}: ${text.ligatures} code element(s) render with ligatures`);
    if (text.worst < 4.5) fail(`${theme}: text contrast ${text.worst.toFixed(2)} (${text.sample}) below 4.5`);
  }
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));

  // WCAG 1.4.12: user text-spacing overrides must not clip or break anything.
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const spaced = await textSpacingCheck(page);
    if (spaced.pageOverflow > 0 || spaced.barOverflow > 0) fail(`${width}px text spacing: overflow (page ${spaced.pageOverflow}px, toolbar ${spaced.barOverflow}px)`);
    if (spaced.clipped.length) fail(`${width}px text spacing: clipped text ${JSON.stringify(spaced.clipped.slice(0, 2))}`);
  }
  await page.setViewportSize({ width: 1280, height: 860 });

  // Theme and text size, set from the reading settings, persist across a reload and apply
  // before first paint.
  const sheetSize = () => page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.sheet')).fontSize));
  const base = await sheetSize();
  await page.click('[data-settings-open]');
  const settingsBox = await page.evaluate(() => {
    const r = document.getElementById('reading-settings').getBoundingClientRect();
    return document.getElementById('reading-settings').matches(':popover-open') && r.left >= 0 && r.right <= innerWidth + 0.5;
  });
  if (!settingsBox) fail('reading settings did not open inside the viewport');
  await page.click('[data-theme-choice][value="light"]', { force: true });
  await page.click('[data-scale="up"]');
  await page.click('[data-scale="up"]');
  const scaled = await page.evaluate(() => ({
    theme: document.documentElement.getAttribute('data-theme'),
    readout: document.querySelector('[data-scale-readout]').textContent,
    bar: parseFloat(getComputedStyle(document.querySelector('.bar-id')).fontSize),
  }));
  const grown = (await sheetSize()) / base;
  if (scaled.theme !== 'light' || scaled.readout !== '120%' || Math.abs(grown - 1.2) > 0.01 || scaled.bar !== 14) {
    fail(`reading settings: ${JSON.stringify({ base, grown, ...scaled })}`);
  }
  await page.keyboard.press('Escape');
  await page.reload();
  await page.evaluate(() => document.fonts.ready);
  const kept = await page.evaluate(() => ({
    theme: document.documentElement.getAttribute('data-theme'),
    pref: document.documentElement.getAttribute('data-theme-pref'),
    readout: document.querySelector('[data-scale-readout]').textContent,
    checked: document.querySelector('[data-theme-choice]:checked')?.value,
  }));
  if (kept.theme !== 'light' || kept.pref !== 'light' || kept.readout !== '120%' || kept.checked !== 'light') fail(`settings not kept after reload: ${JSON.stringify(kept)}`);
  await page.click('[data-settings-open]');
  await page.click('[data-scale="reset"]');
  await page.click('[data-theme-choice][value="auto"]', { force: true });
  await page.keyboard.press('Escape');
  const auto = await page.evaluate(() => ({ theme: document.documentElement.getAttribute('data-theme'), pref: document.documentElement.getAttribute('data-theme-pref') }));
  if (auto.pref !== 'auto' || auto.theme !== 'light') fail(`auto theme does not follow the light system setting: ${JSON.stringify(auto)}`);
  await page.click('[data-settings-open]');
  await page.click('[data-theme-choice][value="dark"]', { force: true });
  await page.keyboard.press('Escape');
  if (await page.evaluate(() => document.documentElement.dataset.theme) !== 'dark') fail('the dark theme could not be chosen again');

  // Figure viewer: opens from the keyboard, zooms, pans, fits, closes and returns focus.
  if (await page.locator('.figure').count()) {
    const problems = await viewerCheck(page);
    problems.forEach((p) => fail(`figure viewer: ${p}`));
  }

  // Equations that still pan open in the viewer, zoom as text, and return focus on close.
  await page.setViewportSize({ width: 390, height: 844 });
  await frames(page);
  if (await page.locator('.math-inspect:not([hidden])').count()) {
    const button = page.locator('.math-inspect:not([hidden])').first();
    await button.scrollIntoViewIfNeeded();
    await button.focus();
    await page.keyboard.press('Enter');
    await frames(page);
    const before = await page.evaluate(() => ({
      open: document.querySelector('.viewer').open,
      kind: document.querySelector('.viewer-canvas').getAttribute('data-kind'),
      size: parseFloat(document.querySelector('.viewer-canvas').style.fontSize),
      katex: !!document.querySelector('.viewer-canvas .katex'),
      // The equation sits inside its plate, opens at the start of its lines, and is either
      // shown whole or at no less than its size in the text.
      whole: (() => {
        const canvas = document.querySelector('.viewer-canvas').getBoundingClientRect();
        const tex = document.querySelector('.viewer-canvas .katex').getBoundingClientRect();
        const stage = document.querySelector('.viewer-stage').getBoundingClientRect();
        const inside = tex.left >= canvas.left - 1 && tex.right <= canvas.right + 1;
        const fits = canvas.left >= stage.left - 1 && canvas.right <= stage.right + 1;
        const textSize = parseFloat(getComputedStyle(document.querySelector('.math-inspect').previousElementSibling.querySelector('.katex')).fontSize);
        const readable = parseFloat(getComputedStyle(document.querySelector('.viewer-canvas .katex')).fontSize) >= textSize * 0.95;
        return inside && canvas.left >= stage.left - 1 && (fits || readable);
      })(),
    }));
    await page.keyboard.press('+');
    const grown = await page.evaluate(() => parseFloat(document.querySelector('.viewer-canvas').style.fontSize));
    await page.keyboard.press('Escape');
    await frames(page);
    const back = await page.evaluate(() => !document.querySelector('.viewer').open && document.activeElement.classList.contains('math-inspect'));
    if (!before.open || before.kind !== 'math' || !before.katex || !before.whole || !(grown > before.size) || !back) {
      fail(`equation inspector: ${JSON.stringify({ ...before, grown, back })}`);
    }
  }

  // Landscape phones and tablets.
  for (const [width, height] of [[667, 375], [844, 390], [1024, 768], [1366, 1024]]) {
    await page.setViewportSize({ width, height });
    const m = await layoutMetrics(page, 'dark', 100);
    if (m.pageOverflow > 0 || m.barOverflow > 0 || m.barButtonsOffscreen) fail(`${width}x${height}: overflow (page ${m.pageOverflow}, toolbar ${m.barOverflow})`);
  }
  await page.setViewportSize({ width: 1280, height: 860 });

  (await readerChecks(page, dom)).forEach(fail);

  // Copy puts the exact code text on the clipboard.
  if (dom.code.length && engine === 'chromium') {
    const check = clipboardQueue.then(async () => {
      await page.click('.code .copy');
      await page.waitForFunction(() => document.querySelector('.code .copy').textContent === 'Copied', null, { timeout: 2000 });
      const copied = await page.evaluate(async () =>
        (await navigator.clipboard.readText()) === document.querySelector('.code pre code').textContent);
      if (!copied) fail('copy button did not copy the code');
    });
    clipboardQueue = check.catch(() => {});
    await check;
  }
}

export async function verify(config, opts = {}) {
  return withWorkspace(config, 'verify', () => verifyLocked(config, opts));
}

async function verifyLocked(config, opts) {
  const manifest = readManifest(config);
  const all = discoverDocuments(config, config.stage);
  const docs = selectDocuments(all, config, opts);
  if (docs.length === 0) throw new Error('No matching documents.');
  if (opts.screenshots) {
    checkCaptureDirectory(config, opts.screenshots);
    fs.mkdirSync(opts.screenshots, { recursive: true });
  }
  const engine = opts.engine || 'chromium';
  if (!Object.hasOwn(ENGINES, engine)) throw new Error(`Unknown engine: ${engine}`);
  const jobs = Number(opts.jobs ?? 1);
  if (!Number.isSafeInteger(jobs) || jobs < 1 || jobs > 8) throw new Error('--jobs must be an integer from 1 to 8');
  const full = docs.length === all.length;
  if (full) invalidateStamp(config, engine);
  const totals = { code: 0, math: 0, figures: 0, bytes: 0 };
  const panning = {};
  const smallestLabel = {};
  const navigation = new Map();
  const failed = new Set();
  let next = 0;
  let version = '';
  console.log(`Stage: ${config.stage} (digest ${manifest.digest.slice(0, 16)})`);
  const workers = await Promise.allSettled(Array.from({ length: Math.min(jobs, docs.length) }, async (_, worker) => {
    // Separate windows keep a worker's navigation from stealing focus from another worker's dialog.
    let browser = await ENGINES[engine].launch();
    version = browser.version();
    if (worker === 0) console.log(`Engine: ${engine} ${version}`);
    const check = (doc) => verifyDocument(browser, doc, config, opts.screenshots, engine)
      .catch((err) => ({ failures: [`check crashed: ${crashReason(err)}`] }));
    try {
      while (next < docs.length) {
        const doc = docs[next++];
        let r = await check(doc);
        if (!browser.isConnected()) {
          // The browser process itself exited (a crash in the engine, not a failed check):
          // start a new one and check the document once more. A second crash is a failure.
          console.log(`note ${engine} exited while checking ${doc.outRel}; retrying in a new browser`);
          browser = await ENGINES[engine].launch();
          r = await check(doc);
          if (!browser.isConnected()) browser = await ENGINES[engine].launch();
        }
        for (const [file, bytes] of r.captures ?? []) fs.writeFileSync(file, bytes, { flag: 'wx' });
        if (r.ids) navigation.set(doc.outRel, { ids: r.ids, links: r.links });
        for (const [k, v] of Object.entries(r.stats?.mathOverflow || {})) panning[k] = (panning[k] || 0) + v;
        for (const [k, v] of Object.entries(r.stats?.minLabel || {})) smallestLabel[k] = Math.min(smallestLabel[k] ?? Infinity, v);
        if (r.failures.length) {
          failed.add(doc.outRel);
          console.log(`FAIL ${doc.outRel}\n${r.failures.map((f) => `     - ${f}`).join('\n')}`);
        } else {
          for (const k of Object.keys(totals)) totals[k] += r[k];
          console.log(`ok   ${doc.outRel}  code=${r.code} math=${r.math} figures=${r.figures}`);
        }
      }
    } finally {
      await browser.close();
    }
  }));
  const stopped = workers.find(worker => worker.status === 'rejected');
  if (stopped) throw stopped.reason;
  for (const [file, { links }] of navigation) {
    const invalid = links.filter(({ href, source, companion, catalog }) => {
      if (/^(?:[a-z][\w+.-]*:|\/)/i.test(href)) return false;
      const [relative, hash] = href.split('#', 2);
      const name = relative.split('?')[0];
      const target = name ? path.join(path.dirname(file), decodeURIComponent(name)) : file;
      if (catalog) return target !== ENTRY;
      if (/\.(?:md|markdown)$/i.test(target) && !source) return true;
      if (!/\.html$/i.test(target)) {
        return Boolean(companion) && (!isWithin('.', target) || !fs.existsSync(path.join(config.root, target)));
      }
      const entry = navigation.get(target);
      return entry ? hash && !entry.ids.has(decodeURIComponent(hash)) : full;
    }).map(link => link.href);
    if (invalid.length) {
      console.error('Broken references in ' + file + ': ' + invalid.slice(0, 4).join(', ') + ' (' + invalid.length + ')');
      failed.add(file);
    }
  }
  console.log(`\n${docs.length - failed.size}/${docs.length} documents passed in ${engine}` +
    ` (code blocks ${totals.code}, math ${totals.math}, figures ${totals.figures}, ${(totals.bytes / 1048576).toFixed(1)} MB)`);
  const screenWidths = widths(config);
  const sizes = scales(config);
  const row = (label, data, fmt) =>
    `${label.padEnd(26)}${screenWidths.map((w) => sizes.map((sc) => fmt(data[`${w}@${sc}`])).join('/').padStart(12)).join('')}`;
  console.log(`\n${`width (${sizes.join('/')}%)`.padEnd(26)}${screenWidths.map((w) => `${w}px`.padStart(12)).join('')}`);
  console.log(row('equations that pan', panning, (v) => String(v ?? 0)));
  console.log(row('smallest figure label px', smallestLabel, (v) => (v === undefined ? '-' : v.toFixed(0))));

  if (failed.size) return false;
  if (full && manifest.complete) {
    // The stage may not change while it is being checked.
    const current = readManifest(config);
    if (current.digest !== manifest.digest || current.inputs !== manifest.inputs) throw new Error('The stage changed during verification');
    writeStamp(config, manifest, { engine, version, documents: docs.length });
    console.log(`\nRecorded ${engine} verification for build ${manifest.digest.slice(0, 16)}.`);
  } else {
    console.log('\nPartial verification: no publication stamp recorded.');
  }
  return true;
}
