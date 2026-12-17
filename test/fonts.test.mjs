import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadFonts } from '../src/render/fonts.mjs';

test('uncovered symbols stop the build with actionable guidance', async () => {
  await assert.rejects(loadFonts({ proseText: '年', codeText: '🍺', figureText: '' }), /fallbackFonts.*年.*🍺/);
});

test('replacing a local fallback refreshes the glyph coverage for the next build', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publisher-font-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'fallback.ttf');
  const fonts = path.join(import.meta.dirname, '..', 'fonts');
  const input = {
    proseText: 'ℹ', codeText: '', figureText: '',
    fallbackFonts: [{ file, license: path.join(fonts, 'licenses', 'DejaVu-LICENSE.txt') }],
  };
  fs.copyFileSync(path.join(fonts, 'DejaVuSans.ttf'), file);
  const result = await loadFonts(input);
  assert.match(result.forPage({ html: '' }).fontCss, /font-family:'Reader Fallback'/);
  fs.copyFileSync(path.join(fonts, 'Inter-Regular.ttf'), file);
  await assert.rejects(loadFonts(input), /fallbackFonts.*ℹ/);
});
