import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadFonts } from '../src/render/fonts.mjs';

test('isolated CJK and Emoji characters use the local fallback without aborting the build', async () => {
  const fonts = await loadFonts({
    proseText: 'A date 年 月 日 and a drink 🍺',
    codeText: '年/月/日 🍺',
    figureText: '',
  });
  const page = fonts.forPage({ html: '', hasMath: false, hasArabic: false, hasItalic: false });
  assert.match(page.fontCss, /font-family:'Inter'/);
  assert.match(page.fontCss, /font-family:'Notes Symbols'/);
});
