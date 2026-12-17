import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config.mjs';
import { checkOutputRoot, discoverDocuments, parseHeading } from '../src/collection.mjs';
import { writeFiles } from '../src/output.mjs';
import { sourceFacts } from '../src/verify/source.mjs';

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
  const { MANIFEST, writeManifest, writeStamp, readManifest, readStagedDocument } = await import('../src/stage.mjs');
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
  writeFiles(stage, [[MANIFEST, JSON.stringify({ ...manifest, documents: 1 })]]);
  assert.throws(() => publish(config), /Staged files changed/);
  writeFiles(stage, [[MANIFEST, JSON.stringify(manifest)]]);

  // HTML in the collection without a source is reported, and removed only on request.
  fs.mkdirSync(path.join(root, 'site'), { recursive: true });
  fs.writeFileSync(path.join(root, 'site', 'old.html'), 'stale');
  assert.throws(() => publish(config), /without a Markdown source[\s\S]*old\.html/);
  publish(config, { prune: true });
  assert.equal(fs.existsSync(path.join(root, 'site', 'old.html')), false);
  assert.equal(fs.readFileSync(path.join(root, 'site', 'nested', 'b.html'), 'utf8'), '<!DOCTYPE html><title>b</title>');

  // Changing a staged file after the build invalidates the stage.
  fs.appendFileSync(path.join(stage, 'site', 'a.html'), ' ');
  assert.throws(() => readStagedDocument(config, manifest, corpus[0].outRel), /changed before use/);
  assert.throws(() => readManifest(config), /changed after the build/);
});

test('a verified stage expires when a source, figure or configuration changes', async t => {
  const { writeManifest, readManifest } = await import('../src/stage.mjs');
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

test('file installation rejects paths outside the destination before writing', t => {
  const { root } = fixture(t, {});
  assert.throws(() => writeFiles(path.join(root, 'site'), [['../escape.html', 'bad']]), /relative path/);
  assert.equal(fs.existsSync(path.join(root, 'escape.html')), false);
});

test('publication rejects a stamp copied from a different browser or document count', async t => {
  const { publish } = await import('../src/publish.mjs');
  const { writeManifest, writeStamp } = await import('../src/stage.mjs');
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

test('failed preparation preserves installed bytes, removes partials and permits retry', t => {
  const { root } = fixture(t, {});
  const target = path.join(root, 'site');
  const file = path.join(target, 'old.html');
  writeFiles(target, [['old.html', 'original']]);
  if (process.platform !== 'win32') fs.chmodSync(file, 0o664);
  assert.throws(() => writeFiles(target, [['old.html', 'changed'], ['old.html/x.html', 'x']]), /Installed 0/);
  assert.deepEqual(fs.readdirSync(target), ['old.html']);
  assert.equal(fs.readFileSync(file, 'utf8'), 'original');
  writeFiles(target, [['old.html', 'changed']]);
  assert.equal(fs.readFileSync(file, 'utf8'), 'changed');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o664);
});

test('the document language sets the page direction', (t) => {
  const direction = (language) => loadConfig({ config: fixture(t, { language }).config }).direction;
  assert.deepEqual(['en', 'ar', 'ar-EG', 'he'].map(direction), ['ltr', 'rtl', 'rtl', 'rtl']);
  assert.throws(() => direction('not a tag'), /BCP 47/);
});

test('a separator the heading pattern leaves in front is not part of the title', () => {
  const doc = { srcPath: 'x.md', labelOverride: '', collection: { code: 'AB101' } };
  const pattern = /^(?<code>[A-Z]{2}\d{3})\s+(?<title>.+)$/;
  assert.equal(parseHeading('AB101 · Chapter 04 — Circuits', doc, pattern).title, 'Chapter 04 — Circuits');
  assert.equal(parseHeading('AB101 -40 to 85 °C', doc, pattern).title, '-40 to 85 °C');
});

test('emphasis inside a word does not split it when the source is checked', () => {
  const read = (text) => sourceFacts(`# T\n\n${text}`).words;
  assert.deepEqual(read('و**النص** و*original* هنا'), ['والنص', 'وoriginal', 'هنا']);
  assert.deepEqual(read('`a*b*c` and 2*3'), ['a', 'b', 'c', 'and', '2', '3']);
});

test('invalid records and nested collection layouts fail before discovery', t => {
  for (const settings of [null, [], { collections: [null] }, { collections: [{ rules: [null] }] },
    { mathBreaks: { display: [null] } }, { publish: [] }]) {
    assert.throws(() => loadConfig(fixture(t, settings)), /must be an object/);
  }
  for (const directory of ['published/sub', 'content/sub']) {
    const collections = [{ code: 'A' }, { code: 'B', directory }];
    assert.throws(() => loadConfig(fixture(t, { collections })), /overlap/);
  }
});

test('a full build only retires unchanged, previously staged pages', async t => {
  const { writeBuildFiles, writeManifest } = await import('../src/stage.mjs');
  const { root, config: file } = fixture(t, {}, ['guide.md', 'retired.md']);
  const stage = path.join(root, 'stage');
  const config = loadConfig({ config: file, out: stage });
  const docs = discoverDocuments(config, stage);
  writeFiles(stage, docs.map(doc => [doc.outRel, doc.baseName]));
  writeManifest(config, docs, { generator: 'test' });
  fs.unlinkSync(docs[1].srcPath);
  const rebuild = () => writeBuildFiles(config, [[docs[0].outRel, 'current']], true);
  const stray = path.join(stage, 'published', 'private.html');
  fs.writeFileSync(stray, 'unrelated');
  // A partial build must never add someone else's files to a new manifest.
  assert.throws(() => writeBuildFiles(config, [[docs[0].outRel, 'partial']], false), /unmanaged or edited.*private.html/);
  assert.throws(rebuild, /unmanaged or edited.*private.html/);
  assert.equal(fs.readFileSync(stray, 'utf8'), 'unrelated');
  assert.equal(fs.readFileSync(docs[0].outPath, 'utf8'), 'guide');
  fs.unlinkSync(stray);
  writeBuildFiles(config, [[docs[0].outRel, 'partial']], false);
  writeManifest(config, docs, { generator: 'test', partial: true });
  assert.equal(fs.readFileSync(docs[1].outPath, 'utf8'), 'retired');
  fs.appendFileSync(docs[1].outPath, '!');
  assert.throws(rebuild, /unmanaged or edited.*retired.html/);
  fs.writeFileSync(docs[1].outPath, 'retired');
  rebuild();
  assert.equal(fs.readFileSync(docs[0].outPath, 'utf8'), 'current');
  assert.equal(fs.existsSync(docs[1].outPath), false);
});

test('a failed full verification revokes the earlier pass for that engine only', async t => {
  const { writeManifest, writeStamp, readStamp } = await import('../src/stage.mjs');
  const { verify } = await import('../src/verify/index.mjs');
  const { root, config: file } = fixture(t, {});
  const config = loadConfig({ config: file, out: path.join(root, 'stage') });
  const docs = discoverDocuments(config, config.stage);
  writeFiles(config.stage, [[docs[0].outRel, '<h1>Incomplete output</h1>']]);
  const manifest = writeManifest(config, docs, { generator: 'test' });
  for (const engine of ['chromium', 'webkit']) writeStamp(config, manifest, { engine, version: '1', documents: 1 });
  t.mock.method(console, 'log', () => {});
  assert.equal(await verify(config), false);
  assert.equal(readStamp(config, 'chromium'), null);
  assert.equal(readStamp(config, 'webkit').digest, manifest.digest);
});

test('a matching output path does not authorize overwriting an unmanaged stage file', async t => {
  const { writeBuildFiles } = await import('../src/stage.mjs');
  const { root, config: file } = fixture(t, {});
  const config = loadConfig({ config: file, out: path.join(root, 'stage') });
  const [doc] = discoverDocuments(config, config.stage);
  writeFiles(config.stage, [[doc.outRel, 'personal']]);
  assert.throws(() => writeBuildFiles(config, [[doc.outRel, 'generated']], true), /unmanaged or edited/);
  assert.equal(fs.readFileSync(doc.outPath, 'utf8'), 'personal');
});

test('stage metadata cannot replace configuration files or unrelated JSON', async t => {
  const { writeBuildFiles, MANIFEST } = await import('../src/stage.mjs');
  for (const name of [MANIFEST, 'publisher-verified-chromium.json']) {
    const { root, config: file } = fixture(t, {});
    const stage = path.join(root, 'stage');
    fs.mkdirSync(stage);
    const local = path.join(stage, name);
    fs.copyFileSync(file, local);
    const config = loadConfig({ config: local, library: root, out: stage });
    assert.throws(() => writeBuildFiles(config, [['published/a.html', 'html']], true), /unrelated stage metadata/);
    assert.equal(fs.readFileSync(local, 'utf8'), '{}');
    assert.ok(!fs.existsSync(path.join(stage, 'published')));
  }
});

test('capture paths protect source folders, existing files and symlink targets', async t => {
  const { checkCaptureDirectory } = await import('../src/collection.mjs');
  const { root, config: file } = fixture(t, {});
  const config = loadConfig({ config: file });
  const dir = path.join(root, 'shots');
  fs.mkdirSync(dir);
  checkCaptureDirectory(config, dir);
  const png = path.join(dir, 'original.png');
  fs.writeFileSync(png, 'original');
  assert.throws(() => checkCaptureDirectory(config, dir), /empty screenshot/);
  fs.symlinkSync(path.join(root, 'content'), path.join(root, 'alias'));
  assert.throws(() => checkCaptureDirectory(config, path.join(root, 'alias/new')), /outside source/);
  assert.equal(fs.readFileSync(png, 'utf8'), 'original');
});

test('an intermediate symlink cannot bring files from outside the collection into a build', t => {
  const { root, config } = fixture(t, { collections: [{ directory: 'course' }] });
  fs.symlinkSync(fixture(t, {}).root, path.join(root, 'course'));
  assert.throws(() => discoverDocuments(loadConfig({ config })), /escapes the collection/);
});

test('verification presets and extended asset types are bound to the build', async t => {
  const { inputDigest } = await import('../src/stage.mjs');
  const { root, config } = fixture(t, {}, ['a.MD', 'nested/b.markdown']);
  const defaults = loadConfig({ config });
  assert.equal(defaults.profile, 'full');
  assert.equal(discoverDocuments(defaults).length, 2);
  const prior = inputDigest(defaults);
  fs.writeFileSync(path.join(root, 'content', 'photo.JPG'), 'bitmap');
  assert.notEqual(inputDigest(defaults), prior);
  fs.writeFileSync(config, JSON.stringify({ publish: { profile: 'collection' } }));
  assert.equal(loadConfig({ config }).profile, 'collection');
  fs.writeFileSync(config, JSON.stringify({ publish: { profile: 'unchecked' } }));
  assert.throws(() => loadConfig({ config }), /profile/);
  fs.writeFileSync(config, JSON.stringify({ fallbackFonts: [{ file: '../font.ttf', license: 'license.txt' }] }));
  assert.throws(() => loadConfig({ config }), /font asset/);
});

test('listed pages include their local image assets in the build fingerprint', async t => {
  const { root, config: file } = fixture(t, {
    collections: [{ code: 'CAT', files: ['guide.md'], source: 'content', destination: 'published' }],
  });
  const image = path.join(root, 'content', 'diagram.svg');
  fs.writeFileSync(image, '<svg/>');
  fs.writeFileSync(path.join(root, 'content', 'sample.png'), 'not embedded');
  fs.writeFileSync(path.join(root, 'content', 'guide.md'),
    '# Guide\n\n![Diagram][map]\n\n[map]: diagram.svg\n\n`![Literal](sample.png)`');
  const { inputDigest } = await import('../src/stage.mjs');
  const config = loadConfig({ config: file, out: path.join(root, 'stage') });
  const entries = (await import('../src/collection.mjs')).sourceFiles(config);
  assert.deepEqual(entries.map(({ file: source }) => path.basename(source)), ['guide.md', 'diagram.svg']);
  const before = inputDigest(config, entries);
  fs.appendFileSync(image, ' ');
  assert.notEqual(inputDigest(config, entries), before);
  const unsafe = loadConfig({ config: file, out: path.join(root, 'content', 'stage') });
  assert.throws(() => checkOutputRoot(unsafe, unsafe.stage), /source directory/);
  const publishedStage = loadConfig({ config: file, out: path.join(root, 'published', 'stage') });
  assert.throws(() => checkOutputRoot(publishedStage, publishedStage.stage), /publication directory/);
});

test('listed Markdown cannot be read through a directory alias outside its source', t => {
  const { root, config } = fixture(t, { collections: [{ files: ['alias/guide.md'] }] });
  fs.symlinkSync(path.join(fixture(t, {}).root, 'content'), path.join(root, 'content', 'alias'));
  assert.throws(() => discoverDocuments(loadConfig({ config })), /outside|escapes/);
});

test('the library entry point is reserved even on case-insensitive target volumes', t => {
  for (const files of [['library.md'], ['Library.html/guide.md']]) {
    const { config } = fixture(t, { collections: [{ destination: '', files }] });
    assert.throws(() => loadConfig({ config }), /reserved for the library/);
  }
});
