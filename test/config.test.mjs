import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config.mjs';
import { checkOutputRoot, discoverDocuments, parseHeading } from '../src/library.mjs';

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
