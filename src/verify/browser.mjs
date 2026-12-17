// Checks that run inside the staged page: content, fonts, layout, contrast and interaction.

export async function readPage(page) {
  return page.evaluate(() => {
    const ids = new Set();
    const duplicates = [];
    for (const { id } of document.querySelectorAll('[id]')) {
      if (ids.has(id)) duplicates.push(id);
      ids.add(id);
    }
    const doc = document.querySelector('.doc');
    const title = document.querySelector('h1').cloneNode(true);
    title.querySelectorAll('.katex').forEach(node => node.replaceWith(node.querySelector('annotation').textContent));
    const clone = doc.cloneNode(true);
    clone.querySelectorAll('br').forEach(n => n.replaceWith(' '));
    clone.querySelectorAll('.katex, .code, svg, .choice-mark, .expand-figure, .math-inspect, .fig-num, .figure-pan-hint, .reveal-toggle, .reveal-choice').forEach((n) => n.replaceWith(' '));
    const svgs = [...doc.querySelectorAll('.figure-frame > svg')].map((s) => {
      const r = s.getBoundingClientRect();
      const vb = (s.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
      const want = vb.length === 4 && vb[3] > 0 ? vb[2] / vb[3] : null;
      return { w: r.width, h: r.height, distortion: want ? Math.abs(r.width / r.height - want) / want : 0 };
    });
    return {
      ids: [...ids],
      links: [...document.querySelectorAll('.doc a[href], .doc a[data-destination], #contents a[href]')].map(a => ({
        href: a.dataset.destination ?? a.getAttribute('href'),
        source: a.hasAttribute('data-source-link'),
        companion: a.dataset.companion,
        catalog: a.hasAttribute('data-catalog'),
      })),
      activeLibraryLinks: doc.querySelectorAll('a[href]:is([data-chapter], [data-catalog])').length,
      duplicateIds: duplicates,
      h1Count: document.querySelectorAll('h1').length,
      title: title.textContent,
      copyright: document.querySelector('.copyright')?.textContent.trim() ?? '',
      notices: !!document.getElementById('publisher-notices')?.textContent.includes('Standalone HTML Publisher'),
      text: clone.textContent,
      code: [...doc.querySelectorAll('.code pre code')].map((c) => c.textContent),
      tex: [...document.querySelectorAll('.sheet .katex annotation[encoding="application/x-tex"]')].map((a) => a.textContent),
      katexErrors: document.querySelectorAll('.sheet .katex-error').length,
      malformedMath: [...doc.querySelectorAll('msub, msup, msubsup, mfrac, munder, mover, munderover, mroot')]
        .filter((node) => node.children.length !== (['msubsup', 'munderover'].includes(node.localName) ? 3 : 2)).length,
      figures: doc.querySelectorAll('.figure[data-kind="svg"] .figure-frame > svg, img, .inline-figure > svg').length,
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
export async function systemFontUse(page) {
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

export const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/** Measure one layout after applying a theme and text size the way the controls do. */
export async function layoutMetrics(page, theme, scale) {
  await page.evaluate(([t, s]) => {
    document.documentElement.setAttribute('data-theme', t);
    document.documentElement.style.setProperty('--scale', String(s / 100));
    window.dispatchEvent(new Event('resize'));
  }, [theme, scale]);
  await frames(page);
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const bar = document.querySelector('.bar-inner');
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
    };
  });
}

/** Contrast of every distinct text and background pair the page paints, and ligatures in code. */
export async function contrastCheck(page, theme) {
  await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
  return page.evaluate(() => {
    const canvas = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    // Paint the stack of backgrounds, then the color, and read the composited pixel.
    const paint = (colors) => {
      canvas.clearRect(0, 0, 1, 1);
      for (const color of colors) {
        canvas.fillStyle = color;
        canvas.fillRect(0, 0, 1, 1);
      }
      const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const pairs = new Map();
    for (const el of document.querySelectorAll('.bar *, .toc *, .sheet *, #catalog *')) {
      if (el.closest('svg, .katex-mathml, .visually-hidden') || !el.checkVisibility()) continue;
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())) continue;
      const stack = [];
      for (let at = el; at; at = at.parentElement) stack.unshift(getComputedStyle(at).backgroundColor);
      const key = `${stack.join()}|${getComputedStyle(el).color}`;
      if (!pairs.has(key)) pairs.set(key, { stack, color: getComputedStyle(el).color, text: el.textContent.trim().slice(0, 24) });
    }
    let worst = Infinity;
    let sample = '';
    for (const { stack, color, text } of pairs.values()) {
      const [hi, lo] = [paint(stack), paint([...stack, color])].sort((x, y) => y - x);
      const ratio = (hi + 0.05) / (lo + 0.05);
      if (ratio < worst) [worst, sample] = [ratio, `"${text}" ${color}`];
    }
    const ligatures = [...document.querySelectorAll('.doc code, .code pre')].filter((el) => getComputedStyle(el).fontVariantLigatures !== 'none').length;
    return { ligatures, worst, sample };
  });
}

export async function textSpacingCheck(page) {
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
    const bar = document.querySelector('.bar-inner');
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

export async function viewerCheck(page) {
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
  // A tall figure can still fit across the stage, where only the vertical buttons are enabled.
  await page.click('[data-pan]:not([aria-disabled="true"])');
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

/** Let running transitions and animations finish. */
async function settled(page) {
  await frames(page);
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((a) => a.effect.getComputedTiming().iterations !== Infinity)
    .map((a) => a.finished.catch(() => {}))));
  await frames(page);
}

/**
 * Sections fold from the keyboard, one by one and all together, keep the page's width, open again
 * for a link into them, and always print.
 */
async function foldCheck(page) {
  const problems = [];
  const state = () => page.evaluate(() => {
    const bodies = [...document.querySelectorAll('.doc .section')];
    const toggles = [...document.querySelectorAll('[data-section-toggle]')];
    const content = (body) => [...body.children].some((el) => el.checkVisibility({ contentVisibilityAuto: true }) && el.getBoundingClientRect().height > 0);
    return {
      sections: bodies.length,
      shown: bodies.filter(content).length,
      expanded: toggles.filter((t) => t.getAttribute('aria-expanded') === 'true').length,
      toggles: toggles.length,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
  const start = await state();
  if (start.toggles !== start.sections || start.shown !== start.expanded || start.shown !== start.sections) {
    return [`sections do not start open: ${JSON.stringify(start)}`];
  }
  await page.focus('[data-section-toggle]');
  await page.keyboard.press('Enter');
  await settled(page);
  const one = await state();
  const focusKept = await page.evaluate(() => document.activeElement.hasAttribute('data-section-toggle'));
  if (one.shown !== start.shown - 1 || one.expanded !== one.shown || one.overflow || !focusKept) problems.push(`folding one section: ${JSON.stringify({ ...one, focusKept })}`);

  const pressFoldAll = async () => {
    await page.click('[data-contents]');
    await page.click('[data-fold-all]');
    await page.keyboard.press('Escape');
    await settled(page);
  };
  await pressFoldAll();
  const folded = await state();
  const paused = await page.evaluate(() =>
    !document.querySelector('[data-progress]').getClientRects().length && document.querySelector('[data-percent]').textContent === '—');
  if (!paused) problems.push('progress still visible for collapsed sections');
  if (folded.shown || folded.expanded || folded.overflow) problems.push(`folding every section: ${JSON.stringify(folded)}`);
  await page.emulateMedia({ media: 'print' });
  await frames(page);
  const printed = await state();
  if (printed.shown !== printed.sections) problems.push(`folded sections are missing from print: ${JSON.stringify(printed)}`);
  await page.emulateMedia({ media: 'screen' });
  await frames(page);

  // A link to something inside a folded section opens that section and lands on it.
  const target = await page.evaluate(() => {
    const el = [...document.querySelectorAll('.doc .section [id]')].find((e) => /^H[3-6]$/.test(e.tagName));
    if (el) location.hash = encodeURIComponent(el.id);
    return el?.id;
  });
  if (target) {
    await settled(page);
    const landed = await page.evaluate((id) => {
      const r = document.getElementById(id).getBoundingClientRect();
      return { height: r.height, top: Math.round(r.top), view: innerHeight, open: document.querySelectorAll('[data-section-toggle][aria-expanded="true"]').length };
    }, target);
    if (!landed.height || landed.top < 0 || landed.top >= landed.view || landed.open !== 1) problems.push(`link into a folded section: ${JSON.stringify(landed)}`);
    await page.evaluate(() => history.replaceState(null, '', location.pathname));
    await pressFoldAll(); // one section is open, so this folds it again
  }
  await pressFoldAll();
  const restored = await state();
  if (await page.locator('[data-progress]').getAttribute('hidden') !== null) problems.push('progress did not resume');
  if (restored.shown !== restored.sections || restored.expanded !== restored.sections) problems.push(`opening every section: ${JSON.stringify(restored)}`);
  return problems;
}

// Hide-answers mode, the contents dialog and the running head, through the reader's controls.
export async function readerChecks(page, dom) {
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

  // The compact contents popover moves focus inside and returns it on Escape.
  const sections = await page.evaluate(() => document.querySelectorAll('.doc h2[id]').length);
  const subsections = await page.evaluate(() => document.querySelectorAll('.doc .section h3[id]').length);
  const hasToc = await page.evaluate(() => !!document.querySelector('[data-contents]'));
  if (sections && sections + subsections > 1 && !hasToc) problems.push('no contents control');
  if (hasToc) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await frames(page);
    const docked = await page.evaluate(() => {
      const nav = document.getElementById('contents');
      const box = nav.getBoundingClientRect();
      const sheet = document.querySelector('.sheet').getBoundingClientRect();
      return !nav.hasAttribute('popover') && box.width > 0 && box.left >= 0 && box.right <= innerWidth &&
        (box.right <= sheet.left || box.left >= sheet.right) &&
        nav.querySelectorAll('a').length === document.querySelectorAll('.doc :is(h2, h3)[id]').length;
    });
    if (!docked) problems.push('desktop contents do not fit beside the document');

    // Put away, the contents leave the sheet centred; the choice is kept and can be undone.
    const sideBySide = () => page.evaluate(() => {
      const nav = document.getElementById('contents').getBoundingClientRect();
      const sheet = document.querySelector('.sheet').getBoundingClientRect();
      const bar = document.querySelector('.bar').getBoundingClientRect();
      return {
        contents: nav.width > 0,
        expanded: document.querySelector('[data-contents]').getAttribute('aria-expanded'),
        centred: Math.abs(sheet.left + sheet.right - document.documentElement.clientWidth) < 2,
        aligned: Math.abs(bar.left - sheet.left) < 1 && Math.abs(bar.right - sheet.right) < 1,
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    });
    await page.click('[data-contents]');
    await settled(page);
    const away = await sideBySide();
    await page.reload();
    await page.evaluate(() => document.fonts.ready);
    const stillAway = await sideBySide();
    await page.click('[data-contents]');
    await settled(page);
    const back = await sideBySide();
    if ([away, stillAway].some((s) => s.contents || s.expanded !== 'false' || !s.centred || !s.aligned || s.overflow) ||
      !back.contents || back.expanded !== 'true' || !back.aligned || back.overflow) {
      problems.push(`hiding the contents: ${JSON.stringify({ away, stillAway, back })}`);
    }
    await page.setViewportSize({ width: 1280, height: 860 });
    await frames(page);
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
    if (!opened.open || !opened.focus || opened.items !== sections + subsections || !opened.inside || opened.expanded !== 'true') {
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
    await page.click('#contents .toc-list > li:last-child a');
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
    problems.push(...await foldCheck(page));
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
    const before = await page.evaluate(() => window.scrollY);
    await page.evaluate(() => document.querySelector('[data-settings-open]').focus());
    await frames(page);
    const focused = await barAt(true);
    const moved = await page.evaluate((y) => window.scrollY - y, before);
    if (moved) problems.push(`focusing the toolbar scrolls the page by ${moved}px`);
    await page.evaluate(() => document.activeElement.blur());
    if (!away || !focused || !back) problems.push(`running head: away=${away} focus=${focused} up=${back}`);
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  return problems;
}
