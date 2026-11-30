import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { firefox } from 'playwright-core';
import { FigureRenderer } from '../src/figures.mjs';
import { createRenderer } from '../src/markdown.mjs';
import { collectionTheme } from '../src/palette.mjs';
import { renderPage } from '../src/template.mjs';

const sourceRoot = import.meta.dirname;
const render = await createRenderer({ figures: null });
const figures = new FigureRenderer('');
const collection = { code: 'TEST', title: 'Test collection', accent: { light: '#1F4FCC', dark: '#8FB0FF' } };
const templateConfig = { language: 'en', settingsKey: 'publisher-test' };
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
  const shell = async (markdown) => renderPage({
    collection, config: templateConfig, parts: title, fontCss: '',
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
  assert.match(exercise, /<details class="reveal" data-reveal="solution" open>/);
  assert.match(exercise, /<ul class="choices" data-answer="">/);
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
  const page = await render({
    srcPath: path.join(sourceRoot, 'input.md'),
    sourceRoot,
    markdown: String.raw`# Title

$$
\frac{a}{b}
$$`,
  });
  const html = renderPage({
    collection, config: templateConfig, theme: collectionTheme(collection),
    parts: { title: 'Title', label: 'Example' },
    page, fontCss: '',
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
    const page = await browser.newPage();
    const warnings = [];
    page.on('console', (message) => {
      if (message.text().includes('Incorrect number of children')) warnings.push(message.text());
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'commit' });
    await page.waitForFunction(() => !!document.querySelector('mfrac'), null, { timeout: 10000 });
    const fractionState = () => page.locator('mfrac').evaluate((node) => ({
      count: node.children.length,
      height: node.getBoundingClientRect().height,
    }));
    assert.deepEqual(await fractionState(), { count: 1, height: 0 });
    response.end(html.slice(boundary));
    await page.waitForLoadState();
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
