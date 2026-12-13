import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config.mjs';
import { checkOutputRoot, discoverDocuments, parseHeading } from '../src/collection.mjs';

function fixture(t, settings, names = ['guide.md']) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'publisher-config-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = path.join(root, 'custom.json');
  fs.writeFileSync(config, JSON.stringify(settings));
  for (const name of names) {
    const file = path.join(root, 'content', name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '# Example title\n');
  }
  return { config, root };
}

test('a portable configuration maps standalone Markdown while preserving folders', (t) => {
  const { config, root } = fixture(t, { destination: 'site' }, ['guides/example.md']);
  const options = loadConfig({ config, library: root });
  const [doc] = discoverDocuments(options);
  assert.equal(doc.outRel, path.join('site', 'guides', 'example.html'));
  assert.equal(parseHeading('Example title', doc, options.headingPattern).title, 'Example title');
  assert.throws(() => checkOutputRoot(options, path.join(root, 'content')), /overlaps a source directory/);
});

test('filename rules cannot escape the destination or conflict', (t) => {
  const { config } = fixture(t, { collections: [{ rules: [{ match: '^guide$', folder: '../elsewhere' }] }] });
  assert.throws(() => discoverDocuments(loadConfig({ config })), /mapped folder/);
  const second = fixture(t, { collections: [{ rules: [{ match: '^guide$' }, { match: '.*' }] }] });
  assert.throws(() => discoverDocuments(loadConfig(second)), /found 2/);
});

test('publication installs only a complete stage verified by every required engine', async (t) => {
  const { publish } = await import('../src/publish.mjs');
  const { writeFiles, writeManifest, writeStamp, readManifest } = await import('../src/stage.mjs');
  const { config: file, root } = fixture(t, { destination: 'site', publish: { engines: ['chromium', 'webkit'] } }, ['a.md', 'nested/b.md']);
  const stage = path.join(root, 'stage');
  const config = loadConfig({ config: file, out: stage });
  const corpus = discoverDocuments(config, stage);
  writeFiles(stage, corpus.map((doc) => [doc.outRel, `<!DOCTYPE html><title>${doc.baseName}</title>`]));
  const manifest = writeManifest(config, corpus, { generator: 'test' });
  assert.equal(manifest.complete, true);
  assert.throws(() => publish(config), /Not verified for this build in: chromium, webkit/);
  writeStamp(config, manifest, { engine: 'chromium', version: '1', documents: 2 });
  assert.throws(() => publish(config), /Not verified for this build in: webkit/);
  writeStamp(config, manifest, { engine: 'webkit', version: '1', documents: 2 });

  // HTML in the collection without a source is reported, and removed only on request.
  fs.mkdirSync(path.join(root, 'site'), { recursive: true });
  fs.writeFileSync(path.join(root, 'site', 'old.html'), 'stale');
  assert.throws(() => publish(config), /without a Markdown source[\s\S]*old\.html/);
  publish(config, { prune: true });
  assert.equal(fs.existsSync(path.join(root, 'site', 'old.html')), false);
  assert.equal(fs.readFileSync(path.join(root, 'site', 'nested', 'b.html'), 'utf8'), '<!DOCTYPE html><title>b</title>');

  // Changing a staged file after the build invalidates the stage.
  fs.appendFileSync(path.join(stage, 'site', 'a.html'), ' ');
  assert.throws(() => readManifest(config), /changed after the build/);
});

test('a verified stage expires when a source, figure or configuration changes', async t => {
  const { writeFiles, writeManifest, readManifest } = await import('../src/stage.mjs');
  const { config: file, root } = fixture(t, {});
  const stage = path.join(root, 'stage');
  const config = loadConfig({ config: file, out: stage });
  const corpus = discoverDocuments(config, stage);
  const figure = path.join(root, 'content', 'map.svg');
  fs.writeFileSync(figure, '<svg/>');
  writeFiles(stage, [[corpus[0].outRel, 'guide']]);
  writeManifest(config, corpus, { generator: 'test' });
  for (const input of [file, figure, corpus[0].srcPath]) {
    const saved = fs.readFileSync(input);
    fs.appendFileSync(input, ' ');
    assert.throws(() => readManifest(config), /inputs changed/i);
    fs.writeFileSync(input, saved);
    assert.ok(readManifest(config).complete);
  }
});

test('inventory rejects redirected output and stages inside published folders', async t => {
  const { listExistingNotes } = await import('../src/collection.mjs');
  const { config: file, root } = fixture(t, {});
  const config = loadConfig({ config: file, out: path.join(root, 'published', 'stage') });
  assert.throws(() => checkOutputRoot(config, config.stage), /publication directory/);
  fs.symlinkSync(path.join(root, 'content'), path.join(root, 'published'));
  assert.throws(() => listExistingNotes(config, root), /output directory/);
});

test('file installation rejects paths outside the destination before writing', async t => {
  const { writeFiles } = await import('../src/stage.mjs');
  const { root } = fixture(t, {});
  assert.throws(() => writeFiles(path.join(root, 'site'), [['../escape.html', 'bad']]), /relative path/);
  assert.equal(fs.existsSync(path.join(root, 'escape.html')), false);
});

test('publication rejects a stamp copied from a different browser or document count', async t => {
  const { publish } = await import('../src/publish.mjs');
  const { writeFiles, writeManifest, writeStamp } = await import('../src/stage.mjs');
  const { root, config: file } = fixture(t, { publish: { engines: ['webkit'] } });
  const stage = path.join(root, 'stage');
  const config = loadConfig({ config: file, out: stage });
  const corpus = discoverDocuments(config, stage);
  writeFiles(stage, [[corpus[0].outRel, 'guide']]);
  const manifest = writeManifest(config, corpus, { generator: 'test' });
  writeStamp(config, manifest, { engine: 'chromium', version: '1', documents: 1 });
  fs.copyFileSync(path.join(stage, 'publisher-verified-chromium.json'), path.join(stage, 'publisher-verified-webkit.json'));
  assert.throws(() => publish(config), /Not verified/);
  writeStamp(config, manifest, { engine: 'webkit', version: '1', documents: 0 });
  assert.throws(() => publish(config), /Not verified/);
  assert.equal(fs.existsSync(path.join(root, 'published')), false);
});

test('failed preparation preserves installed bytes, removes partials and permits retry', async t => {
  const { writeFiles } = await import('../src/stage.mjs');
  const { root } = fixture(t, {});
  const target = path.join(root, 'site');
  writeFiles(target, [['old.html', 'original']]);
  assert.throws(() => writeFiles(target, [['old.html', 'changed'], ['old.html/x.html', 'x']]), /Installed 0/);
  assert.deepEqual(fs.readdirSync(target), ['old.html']);
  assert.equal(fs.readFileSync(path.join(target, 'old.html'), 'utf8'), 'original');
  writeFiles(target, [['old.html', 'changed']]);
  assert.equal(fs.readFileSync(path.join(target, 'old.html'), 'utf8'), 'changed');
});
