import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { firefox } from 'playwright-core';
import { FigureRenderer } from '../src/render/figures.mjs';
import { createRenderer } from '../src/render/markdown.mjs';
import { collectionTheme } from '../src/render/theme.mjs';
import { renderPage } from '../src/render/page.mjs';

const sourceRoot = import.meta.dirname;
const render = await createRenderer({ figures: null });
const figures = new FigureRenderer('');
const collection = { code: 'TEST', title: 'Test collection', accent: { light: '#1F4FCC', dark: '#8FB0FF' } };
const templateConfig = { language: 'en', settingsKey: 'publisher-test' };
const page = (args) => renderPage({ generator: 'test', fontCss: '', ...args });
after(() => figures.close());

test('section links remain unique and use non-interactive labels', async () => {
  const { html, contents } = await render({
    srcPath: path.join(sourceRoot, 'input.md'),
    sourceRoot,
    markdown: ['# Title', '## Content', '## Foo', '## Foo', '## Foo 2', '## [Link](#foo) $x+1$'].join('\n\n'),
  });
  assert.deepEqual(contents.map(({ id }) => id), ['content-2', 'foo', 'foo-2', 'foo-2-2', 'link-x-1']);
  assert.match(html, /data-section-title="Link x\+1"/);
  assert.match(html, /<a href="#foo">Link<\/a>/);
  assert.doesNotMatch(contents.at(-1).html, /<a\b/);
});

test('Arabic blocks and runs retain their characters and reading direction', async () => {
  const { html } = await render({
    srcPath: path.join(sourceRoot, 'input.md'),
    sourceRoot,
    markdown: '# Title\n\nعَلَم أحمر uses Java.\n\nSay سَلَام in Arabic.',
  });
  assert.match(html, /<p lang="ar" dir="rtl"><bdi lang="ar" dir="rtl">عَلَم أحمر<\/bdi> uses Java\.<\/p>/);
  assert.match(html, /<p>Say <bdi lang="ar" dir="rtl">سَلَام<\/bdi> in Arabic\.<\/p>/);
});

test('the answer control follows actual answers and solved exercises', async () => {
  const title = { title: 'Example' };
  const shell = async (markdown) => page({
    collection, config: templateConfig, heading: title,
    theme: collectionTheme(collection),
    page: await render({ markdown: '# Example\n\n' + markdown, srcPath: path.join(sourceRoot, 'input.md'), sourceRoot }),
  });
  const prose = await shell([
    '**Solution** is a word with several meanings.',
    '```text\ndata-answer=\n```',
    '- A. North\n- B. South',
  ].join('\n\n'));
  assert.doesNotMatch(prose, /<button[^>]+data-answers-toggle|<details class="reveal"/);
  const exercise = await shell([
    '**Q1. Choose a direction.**',
    '- A. North\n- B. South ✓',
    '**Solution**',
    '$$x = 1$$',
  ].join('\n\n'));
  assert.match(exercise, /<button[^>]+data-answers-toggle/);
  assert.match(exercise, /<span class="choice-key">B<span class="choice-punct">\. <\/span><\/span>South/);
  assert.match(exercise, /<details class="reveal" data-reveal="solution" open>/);
  assert.match(exercise, /<ul class="choices" style="--choice-min:[\d.]+em" data-answer="">/);
  assert.match(exercise, /<div class="reveal-content">[\s\S]*?<div class="math"/);
});

test('numbered steps stay inside a worked solution', async () => {
  const { html } = await render({
    srcPath: path.join(sourceRoot, 'input.md'),
    sourceRoot,
    markdown: [
      '# Example', '**Q1. Convert a value.**', '**Solution**',
      '**1. Convert the unit**', '```text\n1 m = 100 cm\n```', '**2. Record the result**',
      'Record the value with its unit.', '**Q2. What is the result?**', '**Answer:** One metre.',
    ].join('\n\n'),
  });
  assert.match(html, /<details[^>]+data-reveal="solution"[\s\S]*?Convert the unit[\s\S]*?class="code"[\s\S]*?Record the result[\s\S]*?<\/details>\s*<p class="question"><strong><span class="qnum">Q2/);
});

test('listing indentation survives in highlighted and plain code', async () => {
  const code = 'int value = 1;\n\n\t  value++;';
  for (const language of ['java', 'text']) {
    const { html } = await render({
      markdown: ['# Example', '', '```' + language, code, '```'].join('\n'),
      srcPath: path.join(sourceRoot, 'input.md'),
      sourceRoot,
      codeSurface: collectionTheme(collection).codeSurface,
    });
    const listing = html.match(/<code>([\s\S]*?)<\/code>/)[1];
    assert.match(listing, /class="line" style="--line-indent:6">/);
    assert.equal(listing.replace(/<[^>]+>/g, ''), code);
  }
});

test('SVG style resources outside the document are rejected before insertion', async () => {
  const svg = (inside) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20">${inside}<path d="M0 0L20 20" /></svg>`;
  await assert.rejects(figures.svg(svg('<style>@import "theme.css";</style>'), 'external'), /External SVG stylesheet resource/);
  const safe = await figures.svg(svg('<defs><clipPath id="axis.tick"><rect width="20" height="20" /></clipPath></defs><path clip-path="url(#axis.tick)" d="M1 1L19 19" />'), 'local');
  assert.match(safe.markup, /id="local-axis\.tick"/);
  assert.match(safe.markup, /url\(#local-axis\.tick\)/);
});

test('Firefox lays out a streamed MathML fraction after both operands arrive', async () => {
  const rendered = await render({
    srcPath: path.join(sourceRoot, 'input.md'),
    sourceRoot,
    markdown: String.raw`# Title

$$
\frac{a}{b}
$$`,
  });
  const html = page({
    collection, config: templateConfig, theme: collectionTheme(collection),
    heading: { title: 'Title', label: 'Example' },
    page: rendered,
  });
  const fraction = html.indexOf('<mfrac>');
  assert.ok(fraction > 0);
  const boundary = html.indexOf('</mi>', fraction) + '</mi>'.length;
  let response;
  const server = http.createServer((request, res) => {
    if (request.url !== '/') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.write(html.slice(0, boundary));
    response = res;
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await firefox.launch();
    const tab = await browser.newPage();
    const warnings = [];
    tab.on('console', (message) => {
      if (message.text().includes('Incorrect number of children')) warnings.push(message.text());
    });
    await tab.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'commit' });
    await tab.waitForFunction(() => !!document.querySelector('mfrac'), null, { timeout: 10000 });
    const fractionState = () => tab.locator('mfrac').evaluate((node) => ({
      count: node.children.length,
      height: node.getBoundingClientRect().height,
    }));
    assert.deepEqual(await fractionState(), { count: 1, height: 0 });
    response.end(html.slice(boundary));
    await tab.waitForLoadState();
    const complete = await fractionState();
    assert.equal(complete.count, 2);
    assert.ok(complete.height > 0);
    assert.deepEqual(warnings, []);
  } finally {
    response?.end();
    await browser?.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('a lettered answer under a bold question stem is an answer', async () => {
  const { html, hasAnswers } = await render({
    srcPath: path.join(sourceRoot, 'input.md'),
    sourceRoot,
    markdown: ['# Example', '**3. What does the sender do?**', '**B.** Encodes the message', '**B.** is not an answer here'].join('\n\n'),
  });
  assert.ok(hasAnswers);
  assert.match(html, /<p class="question"><strong><span class="qnum">3\.<\/span>/);
  assert.equal((html.match(/data-reveal="answer"/g) || []).length, 1);
});

test('the reading sheet widens only for content that needs it', async () => {
  const { sheetWidth } = await import('../src/render/page.mjs');
  const none = { figure: 0, margin: 0, code: 0, table: 0 };
  assert.equal(sheetWidth({ layout: none }), 40.5);
  assert.equal(sheetWidth({ layout: { ...none, code: 100 } }), 54);
  assert.equal(sheetWidth({ layout: { ...none, figure: 200 } }), 64);
  assert.equal(sheetWidth({ layout: none, hasMath: true }), 46);
});

test('a quantity keeps its unit on the same line without changing the text', async () => {
  const { html } = await render({
    srcPath: path.join(sourceRoot, 'input.md'),
    sourceRoot,
    markdown: '# Title\n\nA current of 8.5 A through 4.7 kΩ for 45–60 min.\n\n5. A list item, and 10 % 2 stay as written.',
  });
  assert.match(html, /<span class="qty">8\.5 A<\/span> through <span class="qty">4\.7 kΩ<\/span> for 45–<span class="qty">60 min<\/span>\./);
  assert.doesNotMatch(html, /qty">5\. A|qty">10 %/);
});

test('SQL syntax templates are highlighted and keep their brackets', async () => {
  const code = 'SELECT [ALL | DISTINCT] *\nFROM t\n[WHERE condition];';
  const { html } = await render({
    srcPath: path.join(sourceRoot, 'input.md'),
    sourceRoot,
    markdown: '# Title\n\n```sql\n' + code + '\n```\n\n```text\nplain\n```',
    codeSurface: collectionTheme(collection).codeSurface,
  });
  const listing = html.match(/<pre class="shiki[\s\S]*?<\/pre>/)[0];
  assert.equal(listing.replace(/<[^>]+>/g, '').replace(/&#x27;|&#39;/g, "'"), code);
  const keyword = (word) => new RegExp(`<span style="[^"]*">${word}</span>`);
  assert.match(listing, keyword('WHERE'));
  assert.match(listing, keyword('DISTINCT'));
  assert.match(listing, keyword('ALL'));
  assert.match(listing, /<span>\[<\/span>/);
  assert.match(html, /<div class="code-bar bare"><button[^>]*data-copy/);
  assert.match(html, /<div class="code-bar"><span class="code-lang">SQL<\/span>/);
});

test('the document header names the course and the title, without counts or reading time', async () => {
  const markdown = '# Example\n\n## One\n\nText.\n\n## Two\n\nMore text.';
  const html = page({
    collection, config: templateConfig, heading: { title: 'Example', label: 'Lecture 01' },
    theme: collectionTheme(collection),
    page: await render({ markdown, srcPath: path.join(sourceRoot, 'input.md'), sourceRoot }),
  });
  const head = html.match(/<header class="doc-head">([\s\S]*?)<\/header>/)[1];
  assert.match(head, /<p class="doc-course"><span class="doc-code" translate="no">TEST<\/span> <span>Test collection<\/span><\/p>\s*<h1 class="title">/);
  assert.doesNotMatch(head, /min read|sections/);
  assert.match(html, /<span class="pop-meta">2 sections<\/span>/);
});

test('plain documents omit the viewer and desktop navigation tracks keyboard jumps', async t => {
  const markdown = '# Guide\n\n## First\n\nIntro\n\n## Second\n\n' + 'Detail.\n\n'.repeat(40);
  const result = await render({ markdown, sourceRoot, srcPath: path.join(sourceRoot, 'guide.md') });
  const html = page({ page: result, heading: { title: 'Guide' }, collection, config: templateConfig, theme: collectionTheme(collection) });
  assert.equal(html.includes('function openFigure('), false);
  const browser = await firefox.launch();
  t.after(() => browser.close());
  const tab = await browser.newPage({ viewport: { width: 1440, height: 800 } });
  await tab.setContent(html);
  const link = tab.locator('#contents a').last();
  await link.waitFor({ timeout: 3000 });
  await link.press('Enter');
  await tab.waitForSelector('#contents a[aria-current="true"]', { timeout: 3000 });
  assert.equal(await link.getAttribute('aria-current'), 'true');
  assert.equal(await tab.evaluate(() => document.activeElement.id), 'second');
  await tab.setViewportSize({ width: 390, height: 780 });
  await tab.waitForSelector('#contents[popover]', { state: 'attached', timeout: 3000 });
  assert.equal(await link.isVisible(), false);
});

test('section ids cannot shadow reader controls', async () => {
  const { contents } = await render({
    markdown: '# Guide\n\n## Contents\n\n## Reading settings\n\n## Top',
    sourceRoot, srcPath: path.join(sourceRoot, 'guide.md'),
  });
  assert.deepEqual(contents.map(item => item.id), ['contents-2', 'reading-settings-2', 'top-2']);
});
