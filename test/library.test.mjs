import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { loadConfig } from '../src/config.mjs';
import { build } from '../src/build.mjs';
import { publish } from '../src/publish.mjs';
import { readManifest, writeStamp } from '../src/stage.mjs';
import { prepareLibrary } from '../src/library/prepare.mjs';
import { readStagedLibrary } from '../src/library/publication.mjs';

for (const mode of ['library', 'relative']) {
  test(`verified selection and publication with ${mode} chapter links`, t => checkPublication(t, mode));
}

async function checkPublication(t, chapterLinks) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'publisher-library-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'config.json');
  const collections = ['AA', 'BB'].map(code => ({ code, title: 'Course ' + code, directory: code }));
  fs.writeFileSync(file, JSON.stringify({
    collections,
    publish: { engines: ['chromium'], chapterLinks, companions: 'collection' },
  }));
  for (const course of collections) {
    const folder = path.join(root, course.code, 'content');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'companion.txt'), 'Companion text');
    // Collection mode resolves companions from the published collection directory.
    fs.copyFileSync(path.join(folder, 'companion.txt'), path.join(root, course.code, 'companion.txt'));
    fs.mkdirSync(path.join(folder, 'part'));
    fs.writeFileSync(path.join(folder, 'part', '1.md'), '# Part Two');
    fs.writeFileSync(path.join(folder, 'part', '2.md'), '# Topic 2');
    for (const n of ['1', '2']) {
      fs.writeFileSync(path.join(folder, n + '.md'), '# Topic ' + n + '\n\n## Exercise\n\n**12. Solve this**\n\n**Answer:** Done\n\n## Notes\n\n' + course.code + n + ' searchable.' +
        (n === '1' ? '\n\n[Next](2.md#notes) · [Catalog](../../Library.html) · [Companion](companion.txt)' : ''));
    }
  }
  const config = loadConfig({ config: file, out: path.join(root, 'stage') });
  await build(config);
  const manifest = readManifest(config);
  writeStamp(config, manifest, { engine: 'chromium', version: 'test', documents: 8 });
  const staged = path.join(config.stage, 'Library.html');
  const live = path.join(root, 'Library.html');
  // A standalone-only publication must not take ownership of an unrelated file.
  fs.writeFileSync(live, 'personal');
  assert.equal(readStagedLibrary(config, manifest), null);
  fs.writeFileSync(staged, 'unrelated');
  await assert.rejects(prepareLibrary(config), /unmanaged/);
  assert.equal(fs.readFileSync(staged, 'utf8'), 'unrelated');
  fs.unlinkSync(staged);
  await prepareLibrary(config);
  const verified = fs.readFileSync(staged);
  assert.throws(() => publish(config), /unmanaged/);
  assert.equal(fs.readFileSync(live, 'utf8'), 'personal');
  assert.ok(!fs.existsSync(path.join(root, 'AA', 'published')));
  fs.unlinkSync(live);
  fs.appendFileSync(staged, 'edits');
  assert.throws(() => publish(config), /unverified/);
  assert.ok(!fs.existsSync(live));
  fs.writeFileSync(staged, verified);
  publish(config);
  assert.deepEqual(fs.readFileSync(live), verified);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const direct = await browser.newPage({ offline: true });
  await direct.goto(pathToFileURL(path.join(root, 'AA', 'published', '1.html')).href);
  if (chapterLinks === 'relative') {
    await direct.getByRole('link', { name: 'Next' }).click();
    assert.match(direct.url(), /\/AA\/published\/2\.html#notes$/);
    await direct.goBack();
    await direct.getByRole('link', { name: 'Catalog' }).click();
    assert.equal(direct.url(), pathToFileURL(live).href);
  } else {
    assert.equal(await direct.locator('a[data-chapter][href], a[data-catalog][href]').count(), 0);
    assert.equal(await direct.locator('a[data-chapter]').innerText(), 'Next');
    assert.ok(await direct.locator('a[data-catalog]').isVisible());
  }
  fs.unlinkSync(staged);
  fs.unlinkSync(path.join(config.stage, 'publisher-verified-library.json'));
  assert.throws(() => publish(config), /library/i);
}
