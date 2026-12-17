import test from 'node:test';
import assert from 'node:assert/strict';
import { createRenderer } from '../src/render/markdown.mjs';
import { sourceFacts } from '../src/verify/source.mjs';

const render = await createRenderer({});
const page = (markdown, options) => render({ markdown, sourceRoot: '/docs', srcPath: '/docs/one.md', ...options });

test('book chapters preserve front matter, page anchors and repeated headings', async () => {
  const markdown = '<span id="pg12"></span>\n\n# First *chapter*\n\n# Two\n\n## Two\n\n#### More';
  const { heading, html } = await page(markdown);
  assert.equal(heading, 'First chapter');
  assert.match(html, /id="pg12"/);
  assert.match(html, /<h2 id="two"/);
  assert.match(html, /id="two-2"/);
  assert.match(html, /id="more"/);
  assert.equal(sourceFacts(markdown).h1, heading);
});

test('notes, task lists and limited typography work without permitting arbitrary HTML', async () => {
  const markdown = '# Title\n\n- [x] H<sub>2</sub>O[^1]\n\n[^1]: Water <kbd>W</kbd><br>note\n\n<script>alert(1)</script>';
  const { html } = await page(markdown);
  assert.match(html, /type="checkbox" disabled checked/);
  assert.match(html, /H<sub>2<\/sub>O/);
  assert.match(html, /href="#fn-1"/);
  assert.match(html, /href="#ref-1-1"/);
  assert.doesNotMatch(html, /<script>/);
  assert.ok(sourceFacts(markdown).words.includes('Water'));
});

test('inline remote images fail closed, just like block images', async () => {
  await assert.rejects(page('# T\n\nSee ![image](https://example.org/test.png).'), /local|not found/i);
});

test('reference links follow the output mapping and preserve fragments', async () => {
  const outputs = new Map([['/docs/one.md', 'A/one.html'], ['/docs/ch 2.md', 'B/Part 2.html']]);
  const { html } = await page('# T\n\n[Next][chapter]\n\n[chapter]: ch%202.md#part', { outputs });
  assert.match(html, /data-destination="..\/B\/Part%202.html#part"/);
});

test('indented listings and fenced info strings retain source code', async () => {
  const markdown = '# T\n\n    a < b\n\n~~~python linenos\nprint(42)\n~~~';
  const { html } = await page(markdown);
  assert.match(html, /data-lang="python"/);
  assert.equal((html.match(/data-copy aria/g) || []).length, 2);
  assert.deepEqual(sourceFacts(markdown).code.map(c => c.text), ['a < b', 'print(42)']);
});

test('rich titles preserve emphasis and mathematical notation', async () => {
  const result = await page('# *Energy* and $E=mc^2$\n\nParagraph.');
  assert.match(result.titleHtml, /<em>Energy<\/em>/);
  assert.match(result.titleHtml, /<annotation encoding="application\/x-tex">E=mc\^2/);
  assert.equal(result.hasMath, true);
  assert.deepEqual(sourceFacts('# *Energy* and $E=mc^2$').math, ['E=mc^2']);
  assert.equal((await page('No explicit title.')).heading, 'one');
});

test('notes are scoped to a single document and never interpreted inside code', async () => {
  const { html } = await page('# T\n\nSee [^a] and [^a].\n\n[^a]: First note.\n    Extra line.');
  assert.match(html, /id="ref-a-2"/);
  assert.match(html, /Extra line/);
  const next = await page('# T\n\n[^a]\n\n~~~text\n[^a]: Literal\n~~~');
  assert.doesNotMatch(next.html, /role="doc-noteref"/);
  await assert.rejects(page('# T\n\n[^a]: first\n\n[^a]: second'), /Duplicate footnote/);
});

test('raw HTML cannot add arbitrary attributes or replace a reader control', async () => {
  const { html } = await page('# Title\n\n<kbd onclick="bad()">X</kbd> <img src="x"><script>bad()</script>');
  assert.doesNotMatch(html, /<(?:img|script|kbd )/);
  await assert.rejects(page('# Title\n\n<span id="content"></span>'), /reserved/);
});

test('inline and block bitmap images retain alt text and decode locally', async () => {
  const { FigureRenderer } = await import('../src/render/figures.mjs');
  const figures = new FigureRenderer('');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-picture-'));
  try {
    await figures.start();
    const render = await createRenderer({ figures });
    for (const type of ['jpeg', 'webp', 'png']) {
      const bytes = await figures.page.evaluate(mime => document.createElement('canvas').toDataURL('image/' + mime).split(',')[1], type);
      fs.writeFileSync(path.join(root, 'photo.' + type), Buffer.from(bytes, 'base64'));
      const photo = '![A & B](photo.' + type + ')';
      const { html } = await render({ markdown: '# Photos\n\n' + photo + '\n\nInline ' + photo, srcPath: path.join(root, 'index.md'), sourceRoot: root });
      assert.equal(html.split('data:image/' + type + ';base64,').length, 3);
      assert.equal(html.split('alt="A &amp; B"').length, 3);
      const decorative = await render({
        markdown: '# Photos\n\n![](photo.' + type + ')\n\n' + photo,
        srcPath: path.join(root, 'index.md'), sourceRoot: root,
      });
      assert.match(decorative.html, /alt=""/);
      assert.equal((decorative.html.match(/<figure /g) ?? []).length, 1);
      assert.match(decorative.html, /Fig\. 1</);
    }
  } finally {
    await figures.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('currency in prose and an inline expression can share a paragraph', async () => {
  const { html } = await page('# Costs\n\nPay $5–$10, then compute $a+b$ or $c$.');
  assert.match(html, /Pay \$5–\$10, then compute/);
  assert.equal((html.match(/<annotation /g) || []).length, 2);
});

test('a nested HTML tree can keep companion media at the collection root', async () => {
  const outputs = new Map([['/docs/one.md', 'HTML/Guides/one.html']]);
  const markdown = '# T\n\n[Book](books/my%20book.pdf#page=4) [Audio](Audio) [Web](https://example.org/a)';
  const direct = await page(markdown, { outputs });
  assert.match(direct.html, /href="books\/my%20book.pdf#page=4"/);
  const adjusted = await page(markdown, { outputs, companionRoot: '.' });
  assert.match(adjusted.html, /href="..\/..\/books\/my%20book.pdf#page=4"/);
  assert.match(adjusted.html, /href="..\/..\/Audio"/);
  assert.match(adjusted.html, /href="https:\/\/example.org\/a"/);
  await assert.rejects(page('# T\n\n[Other](../elsewhere.pdf)', { outputs, companionRoot: '.' }), /outside/);
});

test('published paths resolve fragments against the source and keep the catalog optional', async () => {
  const outputs = new Map([['/docs/one.md', 'one.html'], ['/docs/source/two.md', 'pages/two.html']]);
  const book = await createRenderer({ outputs });
  const options = { root: '/docs', sourceRoot: '/docs' };
  await book({ ...options, srcPath: '/docs/source/two.md', markdown: '# Two\n\n## More + Details' });
  const { html } = await book({ ...options, srcPath: '/docs/one.md',
    markdown: '# One\n\n[Browse](Library.html) [Next](pages/two.html#more--details) [Missing](other.html)' });
  assert.match(html, /<a data-catalog="">Browse<\/a>/);
  assert.match(html, /data-destination="pages\/two.html#more-details"/);
  assert.match(html, /href="other.html"/);
});

test('a directly readable collection can also link to its Markdown sources', async () => {
  const outputs = new Map([['/docs/README.md', 'README.html'], ['/docs/book/Markdown/Contents.md', 'book/HTML/Contents.html']]);
  const render = await createRenderer({ outputs });
  const options = { root: '/docs', sourceRoot: '/docs', chapterLinks: 'relative' };
  await render({ ...options, srcPath: '/docs/book/Markdown/Contents.md', markdown: '# Book\n\n## A + B' });
  const { html } = await render({ ...options, srcPath: '/docs/README.md', sourceLinks: true, markdown:
    '# Catalog\n\n[Reader](Library.html) [Chapter](book/HTML/Contents.html#a--b) [Source](book/Markdown/Contents.md) [Audio](book/Audio)' });
  assert.match(html, /<a href="Library.html" data-catalog="">Reader<\/a>/);
  assert.match(html, /href="book\/HTML\/Contents.html#a-b" data-chapter="/);
  assert.match(html, /href="book\/Markdown\/Contents.md" data-source-link="" data-companion="book\/Markdown\/Contents.md"/);
  assert.match(html, /href="book\/Audio" data-companion="book\/Audio"/);
});

test('layout tables omit entirely empty headers and retain populated ones', async () => {
  const { html } = await page('# Tables\n\n| | |\n| - | - |\n| One | Two |\n\n| Name | Value |\n| - | - |\n| Three | Four |');
  assert.equal((html.match(/<thead>/g) || []).length, 1);
  assert.match(html, /<td>One<\/td>/);
  assert.match(html, /<th>Name<\/th>/);
});

test('a slow build preserves complete Java highlighting and identical output', async t => {
  const listing = '# Example\n\n```java\ndouble firstSection = 125 / 100.0;\n```';
  const normal = await page(listing);
  let clock = Date.now();
  t.mock.method(Date, 'now', () => (clock += 600));
  const slow = await page(listing);
  assert.match(slow.html, /--syntax-number/);
  assert.equal(slow.html, normal.html);
});

test('a long generated line stays intact without suppressing highlighting on the next line', async () => {
  const long = 'int n = 0; // ' + 'a'.repeat(16384);
  const { html } = await page('# Example\n\n```java\n' + long + '\nint value = 3;\n```');
  assert.ok(html.includes(long));
  assert.match(html, /--syntax-number/);
});
