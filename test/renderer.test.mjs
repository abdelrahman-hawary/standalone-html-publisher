import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { firefox } from 'playwright-core';
import { FigureRenderer, svgFigure } from '../src/render/figures.mjs';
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

test('standalone chapter labels stay readable without active library links', async (t) => {
  const source = path.join(sourceRoot, 'one.md');
  const target = path.join(sourceRoot, 'two.md');
  const standalone = await createRenderer({ outputs: new Map([[source, 'one.html'], [target, 'two.html']]) });
  const result = await standalone({
    srcPath: source,
    sourceRoot,
    root: sourceRoot,
    markdown: '# One\n\nRead [**Next**](two.md) or [Browse](Library.html). [Here](one.md#one)',
  });
  const browser = await firefox.launch();
  t.after(() => browser.close());
  const tab = await browser.newPage();
  await tab.setContent(page({ page: result, heading: { title: 'One' }, collection, config: templateConfig, theme: collectionTheme(collection) }));
  const link = tab.locator('a[data-chapter]');
  assert.equal(await link.count(), 1);
  assert.equal(await link.isVisible(), true);
  assert.equal(await link.getAttribute('href'), null);
  assert.equal(await tab.locator('.doc p').innerText(), 'Read Next or Browse. Here');
  assert.deepEqual(await tab.locator('.doc a[href]').evaluateAll(links => links.map(a => a.getAttribute('href'))), ['#top']);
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
  assert.match(exercise, /<div class="reveal-content flow">[\s\S]*?<div class="math"/);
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

test('bold Latin identifiers use MathML Core characters and preserve the original TeX', async () => {
  const tex = String.raw`\mathbf{V}=\mathbf{I}\mathbf{aZ}`;
  const { html } = await render({
    srcPath: path.join(sourceRoot, 'input.md'),
    sourceRoot,
    markdown: '# Title\n\n$' + tex + '$\n\n$$\n' + tex + '\n$$',
  });
  assert.doesNotMatch(html, /mathvariant="bold"/);
  assert.equal(html.split('<mi>𝐕</mi>').length, 3);
  assert.ok(html.includes('𝐈') && html.includes('𝐚') && html.includes('𝐙'));
  assert.equal(html.split('<annotation encoding="application/x-tex">' + tex + '</annotation>').length, 3);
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
  const none = { figure: 0, code: 0, table: 0 };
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

test('the document header names the course and the title without a reading estimate', async () => {
  const markdown = '# Example\n\n## One\n\nText.\n\n## Two\n\nMore text.';
  const html = page({
    collection, config: templateConfig, heading: { title: 'Example', label: 'Lecture 01' },
    theme: collectionTheme(collection),
    page: await render({ markdown, srcPath: path.join(sourceRoot, 'input.md'), sourceRoot }),
  });
  const head = html.match(/<header class="doc-head">([\s\S]*?)<\/header>/)[1];
  assert.match(head, /<p class="doc-course"><span class="doc-code" translate="no"><svg[^>]*>[\s\S]*?<\/svg>TEST<\/span> <span>Test collection<\/span><\/p>\s*<h1 class="title">/);
  assert.doesNotMatch(head, /About \d+ min read|reading estimate/i);
  assert.doesNotMatch(html, /About \d+ min read|reading estimate/i);
  assert.doesNotMatch(head, /sections/);
  assert.match(html, /<span class="pop-meta"[^>]*>2 sections<\/span>/);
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

test('reading colors stay the same across collections; only the identity accent changes', () => {
  const palette = (css) => Object.fromEntries([...css.matchAll(/--([\w-]+):(#[A-F0-9]{6});/g)].map(([, role, value]) => [role, value]));
  const other = { ...collection, accent: { light: '#B83D13', dark: '#FF9A78' } };
  for (const mode of ['lightCss', 'darkCss']) {
    const [a, b] = [collection, other].map((c) => palette(collectionTheme(c)[mode]));
    const changed = Object.keys(a).filter((role) => a[role] !== b[role]);
    assert.ok(changed.includes('accent'));
    assert.ok(changed.every((role) => role.startsWith('accent')), `${mode}: ${changed}`);
    assert.equal(new Set([a.heading, a.subheading, a.term, a.correct]).size, 4);
  }
});

test('an accent that cannot be read or could be taken for a correct answer stops the build', () => {
  const themed = (accent) => () => collectionTheme({ ...collection, accent: { ...collection.accent, ...accent } });
  assert.throws(themed({ dark: '#20304A' }), /TEST dark: accent on page contrast/);
  assert.throws(themed({ light: '#0B6B3A' }), /correct-answer hue/);
});

test('OKLCH colors outside sRGB are refused instead of clipped', async () => {
  const { oklch, contrast, hueDistance } = await import('../src/render/color.mjs');
  assert.equal(oklch(1, 0, 0), '#FFFFFF');
  assert.throws(() => oklch(0.7, 0.3, 262), /outside sRGB/);
  assert.equal(contrast('#000000', '#FFFFFF').toFixed(2), '21.00');
  assert.ok(hueDistance('#FF0000', '#00FF00') > 100);
});

test('bracketed and bold choice keys become one set of choices', async () => {
  const options = ['- **(A)** Several issues', '- **(B)** Trust ✓', '- (C) One *main* issue'].join('\n');
  const { html, hasAnswers } = await render({
    markdown: `# Title\n\n**7. Negotiation aims to:**\n\n${options}\n\n- (see below) plain\n- **(A), (B)** together`,
    srcPath: path.join(sourceRoot, 'input.md'), sourceRoot,
  });
  assert.ok(hasAnswers);
  assert.match(html, /<p class="question"><strong><span class="qnum">7\.<\/span>/);
  assert.equal((html.match(/class="choice(?: choice-correct)?"/g) || []).length, 3);
  assert.match(html, /<span class="choice-key"><span class="choice-punct">\(<\/span>A<span class="choice-punct">\) <\/span><\/span>Several issues/);
  assert.match(html, /<li>\s*<p>\(see below\) plain<\/p>\s*<\/li>\s*<li>\s*<p><strong>\(A\), \(B\)<\/strong> together<\/p>/);
  const list = html.match(/<ul class="choices"[\s\S]*?<\/ul>/)[0].replace(/<[^>]+>/g, '');
  assert.match(list, /\(A\) Several issues\s+\(B\) Trust ✓\s+\(C\) One main issue/);
});

test('lowercase bracketed parts of a question stay an ordinary list', async () => {
  const { html, hasAnswers } = await render({
    markdown: '# Title\n\n**Q1. Two resistors.**\n\n- **(a)** Find $I$.\n- **(b)** Find the power.\n\nPlain:\n\n- (a) Series\n- (b) Parallel',
    srcPath: path.join(sourceRoot, 'input.md'), sourceRoot,
  });
  assert.ok(!hasAnswers);
  assert.doesNotMatch(html, /choice/);
});

test('blocks, lists and tables take the direction of their text', async () => {
  const markdown = '# Title\n\n- أول\n- Second\n\n| الوحدة | Symbol |\n| --- | --- |\n| متر | m |\n\n> ملاحظة';
  const { html } = await render({ markdown, srcPath: path.join(sourceRoot, 'input.md'), sourceRoot });
  assert.match(html, /<ul lang="ar" dir="rtl">\s*<li><bdi[^>]*>أول<\/bdi><\/li>\s*<li lang="en" dir="ltr">Second<\/li>/);
  assert.match(html, /<table lang="ar" dir="rtl">[\s\S]*<th><bdi lang="en" dir="ltr">Symbol<\/bdi><\/th>/);
  assert.match(html, /<blockquote lang="ar" dir="rtl">\s*<p>/);

  const arabic = await createRenderer({ figures: null, language: 'ar', direction: 'rtl' });
  const rtl = await arabic({ markdown: '# عنوان\n\nنص عربي.\n\nEnglish text.', srcPath: path.join(sourceRoot, 'input.md'), sourceRoot });
  assert.match(rtl.html, /<p>نص عربي\.<\/p>\s*<p dir="ltr">English text\.<\/p>/);
  const html2 = page({ collection, config: { ...templateConfig, language: 'ar', direction: 'rtl' }, heading: { title: 'عنوان' }, theme: collectionTheme(collection), page: rtl });
  assert.match(html2, /<html lang="ar" dir="rtl"/);
});

test('the content policy admits the page scripts, refuses injected ones and prints revealed answers', async (t) => {
  const result = await render({
    markdown: '# Guide\n\n**Q1. Which?**\n\n- A. One\n- B. Two ✓\n\n**Q2. Why?**\n\n**Solution**\n\nBecause.',
    sourceRoot, srcPath: path.join(sourceRoot, 'guide.md'),
  });
  const html = page({ page: result, heading: { title: 'Guide' }, collection, config: templateConfig, theme: collectionTheme(collection) })
    .replace('</body>', '<script>window.injected = true</script></body>');
  const browser = await firefox.launch();
  t.after(() => browser.close());
  const tab = await browser.newPage({ colorScheme: 'light' });
  await tab.setContent(html);
  assert.equal(await tab.evaluate(() => window.injected), undefined);
  assert.equal(await tab.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await tab.click('[data-answers-toggle]');
  assert.equal(await tab.locator('.reveal-content').isVisible(), false);
  await tab.emulateMedia({ media: 'print' });
  const printed = await tab.evaluate(() => {
    window.dispatchEvent(new Event('beforeprint'));
    const solution = document.querySelector('.reveal-content');
    return {
      visible: solution.checkVisibility(), opacity: getComputedStyle(solution).opacity,
      animations: document.getAnimations().length,
      ground: getComputedStyle(document.documentElement).backgroundColor, ink: getComputedStyle(document.querySelector('.doc')).color,
    };
  });
  assert.deepEqual(printed, { visible: true, opacity: '1', animations: 0, ground: 'rgb(255, 255, 255)', ink: 'rgb(0, 0, 0)' });
});

test('Arabic keeps its direction past numbers, keys, code and math, and names its own anchors', async () => {
  const arabic = await createRenderer({ figures: null, language: 'ar', direction: 'rtl' });
  const markdown = [
    '# عنوان', '## 1. قراءة المقياس', '`SELECT` تعيد الصفوف.', '$V$ هو فرق الجهد.', 'Java هي لغة برمجة مستخدمة.',
    '## 2. الأسئلة', '**Q1. ما الوحدة؟**', '- A. المتر\n- B. الثانية', '**Solution**', 'المتر هو الوحدة.',
  ].join('\n\n');
  const { html, contents } = await arabic({ markdown, srcPath: path.join(sourceRoot, 'input.md'), sourceRoot });
  assert.doesNotMatch(html, /<(?:p|h2|h3|ul|li)\b[^>]*\bdir="ltr"/);
  assert.deepEqual(contents.map(({ id }) => id), ['1-قراءة-المقياس', '2-الأسئلة']);
});

test('sections wrap their content and the contents list their subsections', async () => {
  const source = { sourceRoot, srcPath: path.join(sourceRoot, 'input.md') };
  const { html, contents } = await render({ ...source, markdown: '# T\n\nIntro.\n\n## One\n\n### Part\n\nText.\n\n## Two\n\nEnd.' });
  assert.deepEqual(contents.map(({ id, children }) => [id, children.map((child) => child.id)]), [['one', ['part']], ['two', []]]);
  assert.match(html, /<p>Intro\.<\/p>\s*<div class="section-head">\s*<h2 id="one"[^>]*>One<\/h2>\s*<button[^>]+aria-controls="one:body"/);
  assert.match(html, /<div class="section flow" id="one:body">\s*<h3[\s\S]*?<p>Text\.<\/p>\s*<\/div>\s*<div class="section-head">\s*<h2 id="two"/);
  const single = await render({ ...source, markdown: '# T\n\n## Only\n\nText.' });
  assert.doesNotMatch(single.html, /data-section-toggle/);
});

test('folded sections stay reachable by link and the contents can be put away', async (t) => {
  const markdown = '# Guide\n\n## First\n\n### Detail\n\nText.\n\n## Second\n\n' + 'More.\n\n'.repeat(60);
  const result = await render({ markdown, sourceRoot, srcPath: path.join(sourceRoot, 'guide.md') });
  const html = page({ page: result, heading: { title: 'Guide' }, collection, config: templateConfig, theme: collectionTheme(collection) });
  const browser = await firefox.launch();
  t.after(() => browser.close());
  const tab = await browser.newPage({ viewport: { width: 1440, height: 800 }, reducedMotion: 'reduce' });
  await tab.setContent(html);
  const detail = tab.locator('#detail');
  const search = tab.locator('[data-find]');
  await search.fill('no such section');
  assert.equal(await tab.locator('.toc-empty').isVisible(), true);
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
  await search.fill('detail');
  assert.equal(await tab.locator('#contents a[href="#detail"]').isVisible(), true);
  await search.press('Enter');
  assert.equal(await tab.evaluate(() => document.activeElement.id), 'detail');
  await tab.click('[data-switch-theme]');
  assert.equal(await tab.getAttribute('html', 'data-theme'), 'light');
  await tab.click('[data-fold-all]');
  assert.equal(await detail.isVisible(), false);
  assert.equal(await tab.getAttribute('[data-fold-all]', 'aria-label'), 'Expand all sections');
  await tab.click('[data-toc-toggle]');
  await tab.click('#contents a[href="#detail"]');
  assert.equal(await detail.isVisible(), true);
  assert.equal(await tab.evaluate(() => document.activeElement.id), 'detail');
  assert.equal(await tab.locator('[data-section-toggle][aria-expanded="true"]').count(), 1);
  await tab.click('#contents a[href="#second"]');
  assert.equal(await tab.locator('[data-section-toggle][aria-expanded="true"]').count(), 2);
  assert.equal(await tab.evaluate(() => document.activeElement.id), 'second');
  await tab.click('[data-contents]');
  assert.equal(await tab.locator('#contents').isVisible(), false);
  assert.equal(await tab.getAttribute('[data-contents]', 'aria-expanded'), 'false');
});

test('blocked clipboard leaves source selected for manual copying', async t => {
  const markdown = '# Example\n\n```text\nHello, study group!\n```';
  const result = await render({ markdown, sourceRoot, srcPath: path.join(sourceRoot, 'sample.md') });
  const browser = await firefox.launch();
  t.after(() => browser.close());
  const tab = await browser.newPage();
  await tab.setContent(page({ page: result, heading: { title: 'Example' }, collection, config: templateConfig, theme: collectionTheme(collection) }));
  await tab.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
    document.execCommand = () => false;
  });
  await tab.click('[data-copy]');
  assert.equal(await tab.evaluate(() => getSelection().toString().trim()), 'Hello, study group!');
  assert.match(await tab.textContent('[data-status]'), /selected/i);
  assert.equal(await tab.locator('textarea').count(), 0);
});

test('a single chapter with subsections is navigable and a reference jump can be reversed after resizing', async t => {
  const markdown = ['# Example', '## Chapter', '### Exercises', ...Array(28).fill('Read the example carefully.'), '**12. How many units?**', '**Answer:** 42', ...Array(30).fill('Another example.'), '### Reference', 'Units'].join('\n\n');
  const result = await render({ markdown, sourceRoot, srcPath: path.join(sourceRoot, 'sample.md') });
  const html = page({ page: result, heading: { title: 'Example' }, collection, config: templateConfig, theme: collectionTheme(collection) });
  assert.ok(html.includes('id="contents"'));
  const browser = await firefox.launch();
  t.after(() => browser.close());
  const tab = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1440, height: 870 } });
  await tab.setContent(html);
  await tab.click('[data-answers-toggle]');
  await tab.locator('.question').evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - 72));
  await tab.click('#contents a[href="#reference"]');
  await tab.click('[data-settings-open]');
  await tab.click('[data-scale="up"]');
  await tab.keyboard.press('Escape');
  await tab.click('[data-return]');
  const box = await tab.locator('.question').boundingBox();
  assert.ok(box.y >= 50 && box.y < 150, String(box.y));
  assert.equal(await tab.getAttribute('html', 'data-answers'), 'hidden');
  assert.equal(await tab.locator('[data-return]').isVisible(), false);
});

test('an authored figure identifier replaces the automatic number in both caption and control', () => {
  const box = { width: 220, height: 80, label: 16, markup: '<svg></svg>' };
  const figure = caption => svgFigure(box, { kind: 'svg', caption, captionId: 'label', number: 2 });
  for (const id of ['Figure 3.12', 'Fig. 9b', 'الشكل ٢.٣']) {
    const html = figure(id + ' — Map & legend');
    assert.doesNotMatch(html, /class="fig-num"/);
    assert.ok(html.includes('aria-label="Expand ' + id + '"'));
    assert.ok(html.includes('>' + id + ' — Map &amp; legend</span>'));
  }
  for (const caption of ['', 'Map', 'Figure out the next step']) {
    assert.match(figure(caption), /class="fig-num">Fig\. 2<\/span>/);
  }
});

test('narrow tables keep page numbers intact without widening the reader', async (t) => {
  const result = await render({
    markdown: '# Guide\n\n| Section | Page |\n| --- | ---: |\n| ' + 'long section '.repeat(10) + '| 529 |',
    sourceRoot, srcPath: path.join(sourceRoot, 'guide.md'),
  });
  const browser = await firefox.launch();
  t.after(() => browser.close());
  const tab = await browser.newPage({ viewport: { width: 320, height: 600 } });
  await tab.setContent(page({ page: result, heading: { title: 'Guide' }, collection, config: templateConfig, theme: collectionTheme(collection) }));
  assert.deepEqual(await tab.locator('main tr > :last-child').evaluateAll(cells => cells.map(cell => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    return range.getClientRects().length;
  })), [1, 1]);
  assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth), 320);
});
