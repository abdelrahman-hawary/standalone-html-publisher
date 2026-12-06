// Verify the staged HTML against its Markdown sources and in a real browser engine.
//
// Chromium runs every check. Firefox and WebKit skip the two that need Chromium's DevTools
// protocol or clipboard permissions: which platform font drew each glyph, and Copy. A run over
// the complete stage that passes records a stamp for the build's manifest digest; publication
// requires a stamp from every engine the configuration lists.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, firefox, webkit } from 'playwright-core';
import { discoverDocuments, parseHeading, selectDocuments } from '../collection.mjs';
import { measureDrawing } from '../render/figures.mjs';
import { readManifest, writeStamp } from '../stage.mjs';
import { checkWords, normTex, sourceFacts, staticChecks, words } from './source.mjs';

// Widths in CSS pixels; 640 and 320 are also a 1280px screen at 200% and 400% browser zoom.
const WIDTHS = [320, 360, 390, 430, 640, 768, 1024, 1280, 1440, 1920, 2560];
// The reader's smallest, default and largest text sizes.
const SCALES = [80, 100, 150];
const ENGINES = { chromium, firefox, webkit };
let ENGINE = 'chromium';
let clipboardQueue = Promise.resolve();

// ---------------------------------------------------------------- browser checks

async function readPage(page) {
  return page.evaluate(() => {
    const doc = document.querySelector('.doc');
    const clone = doc.cloneNode(true);
    clone.querySelectorAll('.katex, .code, svg, .choice-mark, .expand-figure, .math-inspect, .fig-num, .figure-pan-hint, .reveal-toggle, .reveal-choice').forEach((n) => n.replaceWith(' '));
    const svgs = [...doc.querySelectorAll('.figure-frame > svg')].map((s) => {
      const r = s.getBoundingClientRect();
      const vb = (s.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
      const want = vb.length === 4 && vb[3] > 0 ? vb[2] / vb[3] : null;
      return { w: r.width, h: r.height, distortion: want ? Math.abs(r.width / r.height - want) / want : 0 };
    });
    return {
      duplicateIds: [...document.querySelectorAll('[id]')].map((node) => node.id).filter((id, i, ids) => ids.indexOf(id) !== i),
      h1Count: document.querySelectorAll('h1').length,
      title: document.querySelector('h1').textContent,
      copyright: document.querySelector('.copyright')?.textContent.trim() ?? '',
      notices: !!document.getElementById('publisher-notices')?.textContent.includes('Standalone HTML Publisher'),
      text: clone.textContent,
      code: [...doc.querySelectorAll('.code pre code')].map((c) => c.textContent),
      tex: [...doc.querySelectorAll('.katex annotation[encoding="application/x-tex"]')].map((a) => a.textContent),
      katexErrors: doc.querySelectorAll('.katex-error').length,
      malformedMath: [...doc.querySelectorAll('msub, msup, msubsup, mfrac, munder, mover, munderover, mroot')]
        .filter((node) => node.children.length !== (['msubsup', 'munderover'].includes(node.localName) ? 3 : 2)).length,
      figures: doc.querySelectorAll('.figure[data-kind="svg"] .figure-frame > svg, .figure[data-kind="png"] img').length,
      diagrams: doc.querySelectorAll('.figure[data-kind="diagram"] .figure-frame > svg').length,
      brokenImages: [...doc.querySelectorAll('img')].filter((i) => !i.complete || i.naturalWidth === 0).length,
      svgs,
      correct: doc.querySelectorAll('.choice-correct').length,
      marked: doc.querySelectorAll('.answer, .solution, .answer-label, .solution-label').length,
      leaked: [...doc.querySelectorAll('p, li, h2, h3, h4, blockquote, figcaption')]
        .map((el) => {
          const c = el.cloneNode(true);
          c.querySelectorAll('.katex, code').forEach((n) => n.remove());
          return c.textContent;
        })
        .filter((t) => /\$\$|\$[^\s$\d][^$\n]*[^\s$\\]\$/.test(t))
        .map((t) => t.trim().slice(0, 80)),
      unselectable: [...doc.querySelectorAll('p, li, pre')].filter((e) => getComputedStyle(e).userSelect === 'none').length,
    };
  });
}

/** Fonts the browser actually used for each distinct (font, character) run on the page. */
async function systemFontUse(page) {
  await page.evaluate(() => {
    const seen = new Map();
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('.katex-mathml, script, style, title, desc')) continue;
      let own = '';
      for (const n of el.childNodes) if (n.nodeType === 3) own += n.nodeValue;
      own = own.replace(/\s+/g, '');
      if (!own) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const key = `${cs.fontFamily}|${cs.fontWeight}|${cs.fontStyle}`;
      if (!seen.has(key)) seen.set(key, new Set());
      const chars = seen.get(key);
      let adds = false;
      for (const ch of own) if (!chars.has(ch)) chars.add(ch), (adds = true);
      if (adds) el.setAttribute('data-font-probe', '');
    }
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '[data-font-probe]' });
  const system = new Map();
  for (const nodeId of nodeIds) {
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    for (const f of fonts) {
      if (!f.isCustomFont && !system.has(f.familyName)) {
        const { outerHTML } = await cdp.send('DOM.getOuterHTML', { nodeId });
        system.set(f.familyName, outerHTML.replace(/\s+/g, ' ').slice(0, 120));
      }
    }
  }
  await cdp.detach();
  await page.evaluate(() => document.querySelectorAll('[data-font-probe]').forEach((e) => e.removeAttribute('data-font-probe')));
  return [...system.entries()];
}

const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/** Measure one layout after applying a theme and text size the way the controls do. */
async function layoutMetrics(page, theme, scale) {
  await page.evaluate(([t, s]) => {
    document.documentElement.setAttribute('data-theme', t);
    document.documentElement.style.setProperty('--scale', String(s / 100));
    window.dispatchEvent(new Event('resize'));
  }, [theme, scale]);
  await frames(page);
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const bar = document.querySelector('.bar-glass');
    const buttons = [...document.querySelectorAll('.bar button, .bar a')].filter((b) => b.offsetParent !== null);
    const over = [...document.querySelectorAll('.math')].filter((m) => m.clientWidth > 0 && m.scrollWidth > m.clientWidth + 1);
    const pans = [...document.querySelectorAll('.math, .code-body, .table-scroll, .figure-frame, .doc :not(.math) > .katex')]
      .filter((m) => m.clientWidth > 0 && m.scrollWidth > m.clientWidth + 1);
    let minLabel = Infinity;
    for (const svg of document.querySelectorAll('.figure-frame > svg')) {
      const vb = svg.viewBox.baseVal;
      const k = svg.getBoundingClientRect().width / vb.width;
      const sizes = [...svg.querySelectorAll('text')].map((t) => parseFloat(getComputedStyle(t).fontSize)).filter((n) => n > 0).sort((a, b) => a - b);
      if (sizes.length) minLabel = Math.min(minLabel, sizes[Math.floor(sizes.length / 2)] * k);
    }
    return {
      pageOverflow: document.documentElement.scrollWidth - vw,
      barOverflow: bar.scrollWidth - bar.clientWidth,
      barButtonsOffscreen: buttons.filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > vw + 0.5; }).length,
      offscreenChoices: [...document.querySelectorAll('.choices > .choice')].filter((choice) => {
        const item = choice.getBoundingClientRect();
        const list = choice.parentElement.getBoundingClientRect();
        return item.width > 0 && (item.left < list.left - 1 || item.right > list.right + 1);
      }).length,
      mathOverflow: over.length,
      unmarked: pans.filter((m) => !m.hasAttribute('data-overflow') || m.getAttribute('tabindex') !== '0').length,
      minLabel,
      smallestMath:
        Math.min(Infinity, ...[...document.querySelectorAll('.math > .katex')].map((k) => parseFloat(getComputedStyle(k).fontSize))) /
        parseFloat(getComputedStyle(document.querySelector('.sheet')).fontSize),
      // The sheet never shrinks the prose measure below what the viewport allows.
      sheetOverflow: document.querySelector('.sheet').getBoundingClientRect().right - vw,
      inspectors: [...document.querySelectorAll('.math-inspect')].filter((b) => !b.hidden && b.offsetParent !== null).length,
    };
  });
}

async function codeChecks(page, theme) {
  await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
  return page.evaluate(() => {
    const lum = (c) => {
      const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map((v) => {
        const x = Number(v) / 255;
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a, b) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const ligatures = [...document.querySelectorAll('.doc code, .code pre')].filter((el) => getComputedStyle(el).fontVariantLigatures !== 'none').length;
    let worst = Infinity;
    let sample = '';
    for (const frame of document.querySelectorAll('.code')) {
      const bg = getComputedStyle(frame).backgroundColor;
      for (const span of frame.querySelectorAll('.shiki span')) {
        if (!span.textContent.trim()) continue;
        const r = ratio(getComputedStyle(span).color, bg);
        if (r < worst) [worst, sample] = [r, `${span.textContent.trim().slice(0, 20)} ${getComputedStyle(span).color}`];
      }
    }
    return { ligatures, worst, sample };
  });
}

async function textSpacingCheck(page) {
  return page.evaluate(async () => {
    const style = document.createElement('style');
    style.textContent = '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }';
    document.head.appendChild(style);
    window.dispatchEvent(new Event('resize'));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const clipped = [];
    for (const el of document.querySelectorAll('.bar *, .doc p, .doc li, .doc h2, .doc h3, figcaption, .answer, .solution, .copy, .expand-figure')) {
      const cs = getComputedStyle(el);
      if (el.clientWidth <= 1) continue; // visually hidden text
      if ((cs.overflowY === 'hidden' || cs.overflowY === 'clip') && el.scrollHeight > el.clientHeight + 1) clipped.push(el.textContent.trim().slice(0, 40));
    }
    const bar = document.querySelector('.bar-glass');
    const result = {
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
      barOverflow: bar.scrollWidth - bar.clientWidth,
      clipped,
    };
    style.remove();
    window.dispatchEvent(new Event('resize'));
    return result;
  });
}

async function viewerCheck(page) {
  const problems = [];
  const state = () => page.evaluate(() => {
    const d = document.querySelector('.viewer');
    const c = document.querySelector('.viewer-canvas');
    return { open: d.open, width: parseFloat(c.style.width) || 0, transform: c.style.transform, focus: document.activeElement?.className || '' };
  });
  await page.focus('.figure .expand-figure');
  await page.keyboard.press('Enter');
  await frames(page);
  const opened = await state();
  if (!opened.open || !opened.width) return ['did not open from the keyboard'];
  if (!opened.focus.includes('viewer-stage')) problems.push('focus did not move into the viewer');
  await page.keyboard.press('0');
  const initialFit = await state();
  const graphicIssues = await page.evaluate(() => {
    const inside = document.querySelector('.viewer-canvas svg');
    const problems = [];
    for (const node of (inside ? [inside, ...inside.querySelectorAll('[id]')] : [])) {
      if (!node.id) continue;
      if (!node.id.startsWith('viewer-') || document.querySelectorAll('#' + CSS.escape(node.id)).length !== 1) {
        problems.push('viewer SVG identifiers are not isolated');
        break;
      }
    }
    for (const match of (inside?.outerHTML || '').matchAll(/url\(\s*["']?#([^'")\s]+)/g)) {
      if (!inside.querySelector('#' + CSS.escape(match[1]))) {
        problems.push('viewer SVG local reference is missing');
        break;
      }
    }
    const stage = document.querySelector('.viewer-stage');
    for (const event of [
      new KeyboardEvent('keydown', { key: '+', ctrlKey: true, cancelable: true }),
      new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, cancelable: true }),
    ]) {
      if (!stage.dispatchEvent(event)) problems.push('browser zoom shortcut was consumed by the viewer');
    }
    return problems;
  });
  problems.push(...graphicIssues);
  await page.keyboard.press('+');
  const zoomed1 = await state();
  if (!(zoomed1.width > initialFit.width * 1.2)) problems.push('+ did not zoom in');
  for (let i = 0; i < 4; i++) await page.keyboard.press('+');
  const zoomed = await state();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  const panned = await state();
  if (panned.transform === zoomed.transform) problems.push('arrow keys did not pan');
  await page.click('[data-pan="left"]');
  const clicked = await state();
  if (clicked.transform === panned.transform) problems.push('the pan button did not move the figure');
  const box = await page.locator('.viewer-stage').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 30, { steps: 4 });
  await page.mouse.up();
  const dragged = await state();
  if (dragged.transform === clicked.transform) problems.push('dragging did not pan');
  await page.focus('.viewer-stage');
  await page.keyboard.press('0');
  const fitted = await state();
  if (Math.abs(fitted.width - initialFit.width) > 1) problems.push('0 did not return to fit');
  await page.setViewportSize({ width: 320, height: 370 });
  await frames(page);
  const narrow = await page.evaluate(() => {
    const stage = document.querySelector('.viewer-stage').getBoundingClientRect();
    const tools = [...document.querySelectorAll('.viewer button')].map(b => b.getBoundingClientRect());
    return stage.height > 0 && tools.every(r => r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight + 0.5);
  });
  if (!narrow) problems.push('figure controls fit outside the mobile viewport');
  await page.keyboard.press('Escape');
  await frames(page);
  const closed = await state();
  if (closed.open) problems.push('Escape did not close it');
  if (!closed.focus.includes('expand-figure')) problems.push('focus did not return to the Expand figure button');
  return problems;
}

// Hide-answers mode, the contents dialog and the running head, through the reader's controls.
async function readerChecks(page, dom) {
  const problems = [];
  await page.setViewportSize({ width: 1280, height: 860 });
  const reveals = await page.evaluate(() => document.querySelectorAll('details.reveal').length);
  const answered = await page.evaluate(() => document.querySelectorAll('.choices[data-answer]').length);
  if (reveals !== dom.marked) problems.push(`${reveals} reveal blocks for ${dom.marked} answers/solutions`);
  const switchCount = await page.locator('[data-answers-toggle]').count();
  if (switchCount !== Number(!!(reveals || answered))) problems.push('answer visibility control does not match available answers');
  if (reveals || answered) {
    const before = await page.evaluate(() => [...document.querySelectorAll('details.reveal')].every((d) => d.open));
    if (!before) problems.push('answers are not all visible by default');
    await page.click('[data-answers-toggle]');
    const hidden = await page.evaluate(() => ({
      open: [...document.querySelectorAll('details.reveal')].filter((d) => d.open).length,
      marks: [...document.querySelectorAll('.choice-mark')].filter((m) => m.offsetParent !== null).length,
      buttons: [...document.querySelectorAll('.reveal-choice')].filter((b) => b.offsetParent !== null).length,
      summaries: [...document.querySelectorAll('.reveal-toggle')].filter((b) => b.offsetParent !== null).length,
      pressed: document.querySelector('[data-answers-toggle]').getAttribute('aria-pressed'),
    }));
    if (hidden.open || hidden.marks || hidden.pressed !== 'true') problems.push(`hide answers: ${JSON.stringify(hidden)}`);
    if (hidden.buttons !== answered || hidden.summaries !== reveals) problems.push(`hide answers: reveal controls ${JSON.stringify(hidden)}`);
    await page.reload();
    await page.evaluate(() => document.fonts.ready);
    const kept = await page.evaluate(() => [...document.querySelectorAll('details.reveal')].filter((d) => d.open).length);
    if (kept) problems.push('hidden answers not kept after reload');
    if (answered) {
      await page.click('.reveal-choice');
      const shown = await page.evaluate(() => {
        const list = document.querySelector('.choices[data-answer]');
        return list.hasAttribute('data-shown') && list.querySelector('.choice-mark').offsetParent !== null;
      });
      if (!shown) problems.push('show answer did not reveal the marked choice');
    }
    if (reveals) {
      await page.click('details.reveal > summary');
      if (!(await page.evaluate(() => document.querySelector('details.reveal').open))) problems.push('a hidden solution did not open');
    }
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    const printing = await page.evaluate(() =>
      [...document.querySelectorAll('details.reveal')].every((d) => d.open) &&
      [...document.querySelectorAll('.choice-mark')].every((mark) => mark.offsetParent !== null));
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    if (!printing) problems.push('answers hidden when printing');
    await page.click('[data-answers-toggle]');
    const restored = await page.evaluate(() => [...document.querySelectorAll('details.reveal')].every((d) => d.open) && !document.documentElement.hasAttribute('data-answers'));
    if (!restored) problems.push('show answers did not restore every answer');
  }

  // Contents opens as a modal list, moves focus into it, closes on Escape and returns focus.
  const sections = await page.evaluate(() => document.querySelectorAll('.doc h2[id]').length);
  const hasToc = await page.evaluate(() => !!document.querySelector('[data-contents]'));
  if (sections >= 2 && !hasToc) problems.push('no contents control');
  if (hasToc) {
    await page.focus('[data-contents]');
    await page.keyboard.press('Enter');
    await frames(page);
    const opened = await page.evaluate(() => {
      const pop = document.getElementById('contents');
      const r = pop.getBoundingClientRect();
      return {
        open: pop.matches(':popover-open'),
        focus: !!document.activeElement.closest('#contents'),
        items: pop.querySelectorAll('a').length,
        inside: r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0,
        expanded: document.querySelector('[data-contents]').getAttribute('aria-expanded'),
      };
    });
    if (!opened.open || !opened.focus || opened.items !== sections || !opened.inside || opened.expanded !== 'true') {
      problems.push(`contents: ${JSON.stringify(opened)}`);
    }
    await page.keyboard.press('Escape');
    await frames(page);
    const closed = await page.evaluate(() => ({
      open: document.getElementById('contents').matches(':popover-open'),
      back: document.activeElement.hasAttribute('data-contents'),
    }));
    if (closed.open || !closed.back) problems.push(`contents did not close cleanly: ${JSON.stringify(closed)}`);
    await page.click('[data-contents]');
    await page.click('#contents li:last-child a');
    await frames(page);
    // WebKit can deliver the scroll event a few frames late; give the running title time to follow.
    await page.waitForFunction(() => {
      const h = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      return !h || document.querySelector('[data-bar-title]').textContent.trim() === (h.getAttribute('data-section-title') || h.textContent).trim();
    }, null, { timeout: 1500 }).catch(() => {});
    const jumped = await page.evaluate(() => {
      const id = decodeURIComponent(location.hash.slice(1));
      const h = document.getElementById(id);
      const bar = document.querySelector('.bar').getBoundingClientRect();
      const r = h && h.getBoundingClientRect();
      const line = (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0) + 8;
      return {
        open: document.getElementById('contents').matches(':popover-open'), top: r ? Math.round(r.top) : null, barBottom: Math.round(bar.bottom), focus: document.activeElement === h,
        // A heading the jump brought to the reading line names the section in the bar.
        named: !h || r.top > line || document.querySelector('[data-bar-title]').textContent.trim() === (h.getAttribute('data-section-title') || h.textContent).trim(),
      };
    });
    if (jumped.open || jumped.top === null || jumped.top + 1 < Math.max(0, jumped.barBottom) || !jumped.focus || !jumped.named) {
      problems.push(`contents link: ${JSON.stringify(jumped)}`);
    }
    await page.evaluate(() => history.replaceState(null, '', location.pathname));
  }

  // The running head slides away while reading down, returns on the way up and for focus.
  await page.evaluate(() => {
    document.activeElement.blur();
    window.scrollTo(0, 0);
  });
  await frames(page);
  const tall = await page.evaluate(() => document.documentElement.scrollHeight > innerHeight + 1400);
  if (tall) {
    const barAt = (shown) => page.waitForFunction((show) => {
      const top = document.querySelector('.bar').getBoundingClientRect().top;
      return show ? top >= -1 : top < -10;
    }, shown, { timeout: 2500 }).then(() => true, () => false);
    const scrollTo = async (y) => {
      await page.evaluate((v) => window.scrollTo(0, v), y);
      await frames(page);
    };
    await scrollTo(600);
    await scrollTo(1200);
    const away = await barAt(false);
    await scrollTo(900);
    const back = await barAt(true);
    await scrollTo(1300);
    await page.focus('[data-settings-open]');
    await frames(page);
    const focused = await barAt(true);
    await page.evaluate(() => document.activeElement.blur());
    if (!away || !focused || !back) problems.push(`running head: away=${away} focus=${focused} up=${back}`);
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  return problems;
}

async function verifyDocument(browser, doc, config, shotsDir) {
  const failures = [];
  const fail = (msg) => failures.push(msg);
  if (!fs.existsSync(doc.outPath)) return { failures: [`missing output ${doc.outRel}`] };

  const html = fs.readFileSync(doc.outPath, 'utf8');
  staticChecks(html).forEach(fail);
  const src = sourceFacts(fs.readFileSync(doc.srcPath, 'utf8'));

  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    reducedMotion: 'reduce',
    permissions: ENGINE === 'chromium' ? ['clipboard-read', 'clipboard-write'] : [],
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

    // Content integrity against the source.
    const dom = await readPage(page);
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

    // Every glyph must come from a font embedded in the file.
    const systemFonts = ENGINE === 'chromium' ? await systemFontUse(page) : [];
    for (const [family, sample] of systemFonts) fail(`system font "${family}" used for ${sample}`);

    // Layout at every width, theme and text size.
    const stats = { mathOverflow: {}, minLabel: {} };
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of ['light', 'dark']) {
        for (const scale of SCALES) {
          const m = await layoutMetrics(page, theme, scale);
          const at = `${width}px ${theme} ${scale}%`;
          if (m.pageOverflow > 0) fail(`${at}: page scrolls sideways by ${m.pageOverflow}px`);
          if (m.barOverflow > 0 || m.barButtonsOffscreen) fail(`${at}: toolbar does not fit (${m.barOverflow}px, ${m.barButtonsOffscreen} buttons off screen)`);
          if (m.offscreenChoices) fail(`${at}: ${m.offscreenChoices} options exceed their question width`);
          if (m.unmarked) fail(`${at}: ${m.unmarked} overflowing block(s) cannot be panned from the keyboard`);
          if (width >= 768 && scale === 100 && m.mathOverflow) fail(`${at}: ${m.mathOverflow} equation(s) need sideways scrolling`);
          if (m.sheetOverflow > 0.5) fail(`${at}: the reading sheet extends past the viewport by ${m.sheetOverflow.toFixed(1)}px`);
          if (m.minLabel < 10.9) fail(`${at}: figure labels render at ${m.minLabel.toFixed(1)}px`);
          if (m.inspectors) stats.inspect = (stats.inspect || 0) + 1;
          if (m.smallestMath < 0.85) fail(`${at}: an equation was set at ${(m.smallestMath * 100).toFixed(0)}% of the body text`);
          if (theme === 'light') {
            stats.mathOverflow[`${width}@${scale}`] = m.mathOverflow;
            if (Number.isFinite(m.minLabel)) stats.minLabel[`${width}@${scale}`] = m.minLabel;
          }
          if (shotsDir && scale === 100 && (width === 390 || width === 1440)) {
            await page.evaluate(() => window.scrollTo(0, 0));
            const stem = doc.outRel.slice(0, -5).replaceAll(path.sep, '__');
            await page.screenshot({ path: path.join(shotsDir, `${stem}__${width}_${theme}.png`) });
          }
        }
      }
    }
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

    // Code: no ligatures (== must not become one glyph) and every highlighted token readable.
    for (const theme of ['light', 'dark']) {
      const code = await codeChecks(page, theme);
      if (code.ligatures) fail(`${theme}: ${code.ligatures} code element(s) render with ligatures`);
      if (code.worst < 4.5) fail(`${theme}: syntax token contrast ${code.worst.toFixed(2)} (${code.sample}) below 4.5`);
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
    await page.click('[data-theme-choice][value="dark"]', { force: true });
    await page.click('[data-scale="up"]');
    await page.click('[data-scale="up"]');
    const scaled = await page.evaluate(() => ({
      theme: document.documentElement.getAttribute('data-theme'),
      readout: document.querySelector('[data-scale-readout]').textContent,
      bar: parseFloat(getComputedStyle(document.querySelector('.bar-id')).fontSize),
    }));
    const grown = (await sheetSize()) / base;
    if (scaled.theme !== 'dark' || scaled.readout !== '120%' || Math.abs(grown - 1.2) > 0.01 || scaled.bar !== 14) {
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
    if (kept.theme !== 'dark' || kept.pref !== 'dark' || kept.readout !== '120%' || kept.checked !== 'dark') fail(`settings not kept after reload: ${JSON.stringify(kept)}`);
    await page.click('[data-settings-open]');
    await page.click('[data-scale="reset"]');
    await page.click('[data-theme-choice][value="auto"]', { force: true });
    await page.keyboard.press('Escape');
    const auto = await page.evaluate(() => ({ theme: document.documentElement.getAttribute('data-theme'), pref: document.documentElement.getAttribute('data-theme-pref') }));
    if (auto.pref !== 'auto' || auto.theme !== 'light') fail(`auto theme does not follow the light system setting: ${JSON.stringify(auto)}`);

    // Figure viewer: opens from the keyboard, zooms, pans, fits, closes and returns focus.
    if (dom.figures + dom.diagrams) {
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
    if (dom.code.length && ENGINE === 'chromium') {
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

    if (errors.length) fail(`console errors: ${errors.slice(0, 3).join(' | ')}`);
    if (requests.length) fail(`network requests: ${requests.slice(0, 3).join(', ')}`);
    return { failures, stats, bytes: Buffer.byteLength(html), code: dom.code.length, math: tex.length, figures: dom.figures + dom.diagrams };
  } finally {
    await context.close();
  }
}

export async function verify(config, opts = {}) {
  const manifest = readManifest(config);
  const all = discoverDocuments(config, config.stage);
  const docs = selectDocuments(all, config, opts);
  if (docs.length === 0) throw new Error('No matching documents.');
  if (opts.screenshots) fs.mkdirSync(opts.screenshots, { recursive: true });
  ENGINE = opts.engine || 'chromium';
  if (!Object.hasOwn(ENGINES, ENGINE)) throw new Error(`Unknown engine: ${ENGINE}`);
  const jobs = Number(opts.jobs ?? 1);
  if (!Number.isSafeInteger(jobs) || jobs < 1 || jobs > 8) throw new Error('--jobs must be an integer from 1 to 8');
  const totals = { code: 0, math: 0, figures: 0, bytes: 0 };
  const panning = {};
  const smallestLabel = {};
  let failed = 0;
  let next = 0;
  let version = '';
  console.log(`Stage: ${config.stage} (digest ${manifest.digest.slice(0, 16)})`);
  await Promise.all(Array.from({ length: Math.min(jobs, docs.length) }, async (_, worker) => {
    // Separate windows keep a worker's navigation from stealing focus from another worker's dialog.
    let browser = await ENGINES[ENGINE].launch();
    version = browser.version();
    if (worker === 0) console.log(`Engine: ${ENGINE} ${version}`);
    const check = (doc) => verifyDocument(browser, doc, config, opts.screenshots).catch((err) => ({ failures: [`check crashed: ${err.message.split('\n')[0]}`] }));
    try {
      while (next < docs.length) {
        const doc = docs[next++];
        let r = await check(doc);
        if (!browser.isConnected()) {
          // The browser process itself exited (a crash in the engine, not a failed check):
          // start a new one and check the document once more. A second crash is a failure.
          console.log(`note ${ENGINE} exited while checking ${doc.outRel}; retrying in a new browser`);
          browser = await ENGINES[ENGINE].launch();
          r = await check(doc);
          if (!browser.isConnected()) browser = await ENGINES[ENGINE].launch();
        }
        for (const [k, v] of Object.entries(r.stats?.mathOverflow || {})) panning[k] = (panning[k] || 0) + v;
        for (const [k, v] of Object.entries(r.stats?.minLabel || {})) smallestLabel[k] = Math.min(smallestLabel[k] ?? Infinity, v);
        if (r.failures.length) {
          failed++;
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
  console.log(`\n${docs.length - failed}/${docs.length} documents passed in ${ENGINE}` +
    ` (code blocks ${totals.code}, math ${totals.math}, figures ${totals.figures}, ${(totals.bytes / 1048576).toFixed(1)} MB)`);
  const row = (label, data, fmt) =>
    `${label.padEnd(26)}${WIDTHS.map((w) => SCALES.map((sc) => fmt(data[`${w}@${sc}`])).join('/').padStart(12)).join('')}`;
  console.log(`\n${`width (${SCALES.join('/')}%)`.padEnd(26)}${WIDTHS.map((w) => `${w}px`.padStart(12)).join('')}`);
  console.log(row('equations that pan', panning, (v) => String(v ?? 0)));
  console.log(row('smallest figure label px', smallestLabel, (v) => (v === undefined ? '-' : v.toFixed(0))));

  const full = docs.length === all.length;
  if (failed) {
    process.exitCode = 1;
    return false;
  }
  if (full && manifest.complete) {
    // The stage may not change while it is being checked.
    if (readManifest(config).digest !== manifest.digest) throw new Error('The stage changed during verification');
    writeStamp(config, manifest, { engine: ENGINE, version, documents: docs.length });
    console.log(`\nRecorded ${ENGINE} verification for build ${manifest.digest.slice(0, 16)}.`);
  } else {
    console.log('\nPartial verification: no publication stamp recorded.');
  }
  return true;
}
