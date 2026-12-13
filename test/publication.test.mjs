import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config.mjs';
import { discoverDocuments } from '../src/collection.mjs';
import { writeFiles } from '../src/output.mjs';
import { publish, recover } from '../src/publish.mjs';
import { writeManifest, writeStamp } from '../src/stage.mjs';
import { withWorkspace } from '../src/workspace.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'transaction-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ publish: { engines: ['chromium'] } }));
  const config = loadConfig({ config: file, out: path.join(root, 'stage') });
  writeFiles(root, [
    ['content/a.md', '# A'], ['content/b.md', '# B'], ['published/a.html', 'old'], ['published/c.html', 'stale'],
  ]);
  const [a, b, c] = ['a', 'b', 'c'].map(name => path.join(root, 'published', name + '.html'));
  fs.chmodSync(a, 0o640);
  const docs = discoverDocuments(config);
  writeFiles(config.stage, docs.map(doc => [doc.outRel, doc.baseName]));
  const manifest = writeManifest(config, docs, { generator: 'test' });
  writeStamp(config, manifest, { engine: 'chromium', documents: 2 });
  const clean = () => assert.deepEqual(fs.readdirSync(root).filter(name => name.startsWith('.publisher-')), []);
  const original = () => {
    assert.equal(fs.readFileSync(a, 'utf8'), 'old');
    assert.equal(fs.statSync(a).mode & 0o777, 0o640);
    assert.equal(fs.existsSync(b), false);
    assert.equal(fs.readFileSync(c, 'utf8'), 'stale');
    clean();
  };
  const retry = () => {
    publish(config, { prune: true });
    assert.equal(fs.readFileSync(a, 'utf8'), 'a');
    assert.equal(fs.statSync(a).mode & 0o777, 0o640);
    assert.equal(fs.readFileSync(b, 'utf8'), 'b');
    assert.equal(fs.existsSync(c), false);
    clean();
  };
  return { config, a, b, c, clean, original, retry };
}

function intercept(t, method, before) {
  const original = fs[method];
  return t.mock.method(fs, method, (...args) => {
    before(...args);
    return original(...args);
  });
}

for (const phase of ['prepare', 'second replacement', 'prune', 'commit']) {
  test(`failure at ${phase} restores old bytes and modes, then permits a retry`, t => {
    const { config, b, c, original, retry } = fixture(t);
    const fail = () => { throw new Error('simulated I/O failure'); };
    if (phase === 'prepare') intercept(t, 'fsyncSync', fail);
    if (phase === 'second replacement') intercept(t, 'renameSync', (_, to) => { if (to === b) fail(); });
    if (phase === 'prune') intercept(t, 'renameSync', from => { if (from === c) fail(); });
    if (phase === 'commit') {
      let once = true;
      intercept(t, 'renameSync', (_, to) => {
        if (once && to.endsWith('.pending')) {
          once = false;
          assert.ok(!fs.existsSync(c));
          fail();
        }
      });
    }
    assert.throws(() => publish(config, { prune: true }), /simulated I\/O failure/);
    t.mock.restoreAll();
    original();
    retry();
  });
}

test('a staged edit during preparation invalidates the batch before installation', t => {
  const { config, original } = fixture(t);
  intercept(t, 'fsyncSync', () => fs.appendFileSync(path.join(config.stage, 'published/a.html'), '!'));
  assert.throws(() => publish(config, { prune: true }), /Staged files changed/);
  original();
});

test('recovery resumes when rollback itself was interrupted', t => {
  const { config, a, b, original, retry } = fixture(t);
  intercept(t, 'renameSync', (from, to) => {
    if (to === b || (to === a && from.endsWith('old-0'))) throw new Error('disk unavailable');
  });
  assert.throws(() => publish(config, { prune: true }), /Recovery required/);
  t.mock.restoreAll();
  assert.equal(fs.readFileSync(a, 'utf8'), 'a');
  recover(config);
  recover(config);
  original();
  retry();
});

test('SIGKILL releases locks and leaves a recoverable journal even without a stage', t => {
  const { config, a, b, original, retry } = fixture(t);
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs';
    import { loadConfig } from './src/config.mjs';
    import { publish } from './src/publish.mjs';
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (to === process.argv[3]) process.kill(process.pid, 'SIGKILL');
      rename(from, to);
    };
    publish(loadConfig({config: process.argv[1], out: process.argv[2]}), {prune: true});
  `, config.file, config.stage, b], { encoding: 'utf8' });
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  assert.equal(fs.readFileSync(a, 'utf8'), 'a');
  fs.writeFileSync(a, 'manual edit');
  assert.throws(() => recover(config), /changed outside publication/);
  assert.equal(fs.readFileSync(a, 'utf8'), 'manual edit');
  fs.writeFileSync(a, 'a');
  recover({ ...config, stage: path.join(config.root, 'missing') });
  original();
  retry();
});

test('cleanup failure after commit never reverts a successful installation', t => {
  const { config, a, clean } = fixture(t);
  intercept(t, 'rmdirSync', () => { throw new Error('busy'); });
  assert.throws(() => publish(config, { prune: true }), /cleanup failed/);
  t.mock.restoreAll();
  recover(config);
  assert.equal(fs.readFileSync(a, 'utf8'), 'a');
  clean();
});

test('a busy collection or stage rejects writers and releases both locks on failure', async t => {
  const { config, original, retry } = fixture(t);
  const other = fixture(t).config;
  await withWorkspace(config, 'build', async () => {
    await Promise.resolve();
    for (const candidate of [config, { ...config, root: other.root }, { ...config, stage: other.stage }]) {
      assert.throws(() => publish(candidate), /Publisher busy/);
    }
    assert.throws(() => recover(config), /Publisher busy/);
  });
  original();
  retry();
});

test('a failed read-back hash rolls back even after stale files were pruned', t => {
  const { config, a, c, original } = fixture(t);
  const read = fs.readFileSync;
  let corrupt = true;
  t.mock.method(fs, 'readFileSync', (file, ...args) => {
    if (file === a && !fs.existsSync(c) && corrupt) {
      corrupt = false;
      return Buffer.from('bad read');
    }
    return read(file, ...args);
  });
  assert.throws(() => publish(config, { prune: true }), /Installed file differs/);
  original();
});

test('an outside edit to the next target is preserved while earlier replacements roll back', t => {
  const { config, a, b } = fixture(t);
  intercept(t, 'renameSync', (from, to) => {
    if (to === a && from.endsWith('new-0')) fs.writeFileSync(b, 'manual edit');
  });
  assert.throws(() => publish(config, { prune: true }), /Target changed/);
  assert.equal(fs.readFileSync(a, 'utf8'), 'old');
  assert.equal(fs.readFileSync(b, 'utf8'), 'manual edit');
});

test('a prune across devices fails before the stale file is removed', t => {
  const { config, c, original } = fixture(t);
  intercept(t, 'renameSync', from => {
    if (from === c) throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
  });
  assert.throws(() => publish(config, { prune: true }), /EXDEV/);
  original();
});

test('one verifier owns the stage, even when two commands read the same collection', t => {
  const { config } = fixture(t);
  const other = fixture(t).config;
  withWorkspace(config, 'verify', () => {
    assert.throws(() => withWorkspace(config, 'verify', () => {}), /Publisher busy/);
    withWorkspace({ ...config, stage: other.stage }, 'verify', () => {});
  });
});

test('a stale file edited before prune does not prevent rollback of installed pages', t => {
  const { config, a, b, c, clean } = fixture(t);
  intercept(t, 'renameSync', (from, to) => {
    if (to === a && from.endsWith('new-0')) fs.writeFileSync(c, 'keep me');
  });
  assert.throws(() => publish(config, { prune: true }), /Target changed/);
  assert.equal(fs.readFileSync(a, 'utf8'), 'old');
  assert.equal(fs.existsSync(b), false);
  assert.equal(fs.readFileSync(c, 'utf8'), 'keep me');
  clean();
});
