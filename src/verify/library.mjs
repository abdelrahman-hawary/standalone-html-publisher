// Exercise the actual local entry point. No server, extra permissions or mocked file reads.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, firefox, webkit } from 'playwright-core';
import { contrastCheck } from './browser.mjs';

const engines = { chromium, firefox, webkit };

async function openOffline(browser, file, issues) {
  const page = await browser.newPage({ offline: true, reducedMotion: 'reduce' });
  const url = pathToFileURL(file).href;
  page.on('pageerror', error => issues.push(error.message));
  page.on('console', message => {
    if (['error', 'warning'].includes(message.type())) issues.push(message.text().slice(0, 200));
  });
  page.on('request', request => {
    if (request.url() !== url && !/^(data:|about:)/.test(request.url())) issues.push(request.url().slice(0, 100));
  });
  await page.goto(url);
  return page;
}

async function fits(page, reader = false) {
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 840 });
    const scope = reader ? page.frameLocator('iframe.visible') : page;
    const overflow = await scope.locator('html').evaluate(async root => {
      const view = root.ownerDocument.defaultView;
      await root.ownerDocument.fonts.ready;
      await new Promise(resolve => view.requestAnimationFrame(() => view.requestAnimationFrame(resolve)));
      const bar = root.querySelector('.bar-inner');
      return Math.max(root.scrollWidth - root.clientWidth, bar ? bar.scrollWidth - bar.clientWidth : 0);
    });
    assert.equal(overflow, 0, `${width}px: ${overflow}px horizontal overflow`);
  }
}

async function colors(page) {
  for (const theme of ['light', 'dark']) {
    const { worst, sample } = await contrastCheck(page, theme);
    assert.ok(Number.isFinite(worst) && worst >= 4.5, `${theme} library: contrast ${worst} for ${sample}`);
  }
}

// A frame can reflow before its reader gets the media-query change event. Measure
// that first layout as well as the settled layouts exercised by fits().
async function checkNarrowTransition(page) {
  const overflow = await page.locator('iframe.visible').evaluate(frame => {
    const doc = frame.contentDocument;
    const root = doc.documentElement;
    const bar = doc.querySelector('.bar-inner');
    const original = frame.style.width;
    try {
      frame.style.width = '320px';
      frame.getBoundingClientRect();
      return Math.max(root.scrollWidth - root.clientWidth, bar.scrollWidth - bar.clientWidth);
    } finally {
      frame.style.width = original;
    }
  });
  assert.equal(overflow, 0, `reader at first 320px layout: ${overflow}px horizontal overflow`);
}

async function checkReturnPoint(page, frame) {
  if (!await frame.locator('[data-contents]').count()) return;
  // WebKit can acknowledge the outer resize before srcdoc has switched to
  // its compact layout. Sample the frame only once that layout has painted.
  const viewport = { width: 320, height: 570 };
  await page.setViewportSize(viewport);
  await page.waitForFunction(({ width, height }) => {
    const view = document.querySelector('iframe.visible').contentWindow;
    return view.innerWidth === width && view.innerHeight === height &&
      view.document.querySelector('#contents').hasAttribute('popover');
  }, viewport);
  const position = (toEnd = false) => frame.locator('html').evaluate(async (el, scroll) => {
    const view = el.ownerDocument.defaultView;
    const paint = () => new Promise(resolve => view.requestAnimationFrame(resolve));
    await el.ownerDocument.fonts.ready;
    await paint();
    if (scroll) view.scrollTo({ top: el.scrollHeight, behavior: 'instant' });
    await paint();
    await paint();
    return view.scrollY;
  }, toEnd);
  const start = await position(true);
  if (start > 0) {
    await frame.locator('[data-contents]').press('Enter');
    await frame.locator('#contents a').first().click();
    const back = frame.locator('[data-return]');
    await back.waitFor({ state: 'visible', timeout: 5000 });
    const jump = await position();
    await back.press('Enter');
    await back.waitFor({ state: 'hidden', timeout: 5000 });
    const end = await position();
    assert.ok(Math.abs(end - start) < 2, `Contents lost the reading position: ${start} → ${jump} → ${end}`);
  }
  await frame.locator('.bar-id').press('Enter');
  await page.setViewportSize({ width: 1440, height: 840 });
}

async function checkLibrary(browser, file, docs, expected, isolated, partial, chapterLinks) {
  const issues = [];
  const page = await openOffline(browser, file, issues);
  await fits(page);
  await colors(page);
  // Include the whole stage: unrelated documents and the entry point must stay out.
  await page.locator('#folder').setInputFiles(path.dirname(file));
  await page.locator('#workspace').waitFor({ timeout: 90000 });
  const rows = page.locator('.document');
  assert.equal(await rows.count(), expected);
  const distinct = await page.locator('details').evaluateAll(groups => groups.every(group => {
    const names = Array.from(group.querySelectorAll('.document'), row => row.textContent);
    return new Set(names).size === names.length;
  }));
  assert.ok(distinct, 'Ambiguous document rows in a collection');
  const courseCount = new Set(docs.map(doc => doc.collection.code)).size;
  assert.equal(await page.locator('details').count(), courseCount);
  await fits(page);
  await colors(page);
  if (courseCount > 1) {
    await page.locator('.course').nth(1).click();
    assert.equal(await page.locator('details').count(), 1);
    await page.locator('.course').first().click();
  }
  const query = page.locator('#query');
  await query.fill('no-result-39417d44');
  assert.equal(await rows.count(), 0);
  await page.click('#clear');
  const firstTitle = await rows.first().locator('.name').textContent();
  await rows.first().focus();
  await page.keyboard.press('Alt+/');
  assert.equal(await query.evaluate(input => input === document.activeElement), true);
  await query.fill(firstTitle);
  assert.ok(await rows.count());
  await query.fill('');
  await rows.first().click();
  const frame = page.frameLocator('iframe.visible');
  const library = frame.locator('[data-library]');
  await library.waitFor();
  await checkNarrowTransition(page);
  await fits(page, true);
  assert.equal(await frame.locator('html[data-reader]').count(), 1);
  // Fragment links in srcdoc can resolve against Library.html and replace the reader.
  await frame.locator('.skip').press('Enter');
  await frame.locator('#content:focus').waitFor({ state: 'attached' });
  await frame.locator('.bar-id').press('Enter');
  await page.waitForFunction(() => {
    const reader = document.querySelector('iframe.visible')?.contentDocument;
    return reader?.querySelector('[data-library]') && reader.defaultView.scrollY === 0;
  });
  await checkReturnPoint(page, frame);
  const companions = await frame.locator('a[data-companion]').evaluateAll(links =>
    links.every(link => link.getAttribute('href') === link.dataset.companion && link.target === '_blank'));
  assert.ok(companions, 'Companion links should open beside the library');
  const currentKey = await frame.locator('article').getAttribute('data-page-key');
  const chapter = frame.locator(`.doc a[data-chapter]:not([data-chapter="${currentKey}"])`).first();
  if (await chapter.count() && expected > 1) {
    const target = await chapter.evaluate(link => ({ key: link.dataset.chapter, hash: link.hash }));
    await chapter.click();
    await page.waitForFunction(({ key, hash }) => {
      const reader = document.querySelector('iframe.visible').contentDocument;
      return reader.querySelector('article')?.dataset.pageKey === key && reader.location.hash === hash;
    }, target);
    await frame.locator('[data-previous]').click();
    await frame.locator('.title-text').filter({ hasText: firstTitle.split(' — ')[0] }).waitFor();
  }
  const catalog = frame.locator('a[data-catalog]').first();
  if (await catalog.count()) {
    await catalog.click();
    await page.locator('#resume').click();
    await library.waitFor();
  }
  const hide = frame.locator('[data-answers-toggle]');
  const exercise = await hide.count();
  if (exercise) await hide.click();
  await library.click();
  assert.equal(await rows.first().evaluate(row => row === document.activeElement), true);
  if (expected > 1) {
    await rows.nth(1).click();
    await frame.locator('[data-previous]').waitFor();
    assert.equal(await frame.locator('html').getAttribute('data-answers'), null);
    await fits(page, true);
    await frame.locator('[data-previous]').click();
    await frame.locator('.title-text').filter({ hasText: firstTitle.split(' — ')[0] }).waitFor();
    if (exercise) assert.equal(await frame.locator('html').getAttribute('data-answers'), 'hidden');
    await library.click();
  }
  await page.click('#resume');
  await library.click();

  // A partial course: one valid renamed file, a duplicate and a modified file of the same size.
  await page.evaluate(() => {
    document.querySelector('#files').addEventListener('change', () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    }, { once: true });
  });
  await page.locator('#files').setInputFiles(fs.readdirSync(partial).map(name => path.join(partial, name)));
  await page.waitForFunction(() => !document.querySelector('#catalog').hasAttribute('aria-busy'));
  assert.equal(await rows.first().isVisible(), true);
  assert.equal(await rows.count(), 1);
  assert.equal(await page.locator('.course,iframe').count(), 0);
  assert.equal(await page.locator('#resume').isVisible(), false);
  await rows.first().click();
  await library.waitFor();
  assert.equal(await frame.locator('[data-previous]').count(), 0);
  const only = await frame.locator('article').getAttribute('data-page-key');
  assert.equal(await frame.locator(`a[data-chapter]:not([data-chapter="${only}"])`).count(), 0);
  await page.close();

  const direct = await openOffline(browser, isolated, issues);
  assert.equal(await direct.locator('html[data-reader]').count(), 1);
  assert.equal(await direct.locator('iframe, [data-library], [data-previous], #catalog, input[type=file]').count(), 0);
  const references = await direct.locator('a[data-chapter], a[data-catalog]').evaluateAll(links =>
    links.map(link => ({ href: link.getAttribute('href'), visible: !link.hidden })));
  for (const { href, visible } of references) {
    assert.ok(visible, 'A standalone reference lost its label');
    if (chapterLinks === 'relative') assert.match(href, /^(?![a-z][\w+.-]*:|\/).*\.html(?:[?#]|$)/i);
    else assert.equal(href, null, 'A library-only reference became active outside the library');
  }
  await fits(direct);
  await direct.click('[data-settings-open]');
  await direct.click('[data-scale="up"]');
  assert.equal(await direct.textContent('[data-scale-readout]'), '110%');
  await direct.keyboard.press('Escape');
  await direct.close();
  assert.deepEqual(issues, []);
}

export async function verifyLibrary(file, docs, expected, names, chapterLinks) {
  const versions = {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publisher-library-check-'));
  try {
    const copy = path.join(dir, 'Renamed #1.html');
    fs.copyFileSync(docs[0].outPath, copy);
    const partial = path.join(dir, 'subset');
    fs.mkdirSync(partial);
    fs.copyFileSync(copy, path.join(partial, 'Copy.html'));
    fs.copyFileSync(copy, path.join(partial, 'Another.html'));
    const altered = fs.readFileSync(copy);
    altered[0] = 32;
    fs.writeFileSync(path.join(partial, 'Modified.html'), altered);
    for (const name of names) {
      const browser = await engines[name].launch();
      try {
        await checkLibrary(browser, file, docs, expected, copy, partial, chapterLinks);
        versions[name] = browser.version();
        console.log(`ok   ${name}: library, partial selection, renamed standalone reader`);
      } catch (error) {
        throw new Error(`${name}: ${error.message}`, { cause: error });
      } finally {
        await browser.close();
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return versions;
}
