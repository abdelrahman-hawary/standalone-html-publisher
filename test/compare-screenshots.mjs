import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [before, after] = process.argv.slice(2);
if (!before || !after) throw new Error('Expected the before and after screenshot directories');
const namesIn = (folder) => fs.readdirSync(folder).filter((name) => name.endsWith('.png')).sort();
const names = namesIn(before);
if (!names.length || names.join('\n') !== namesIn(after).join('\n')) {
  throw new Error('Screenshot filenames must match in both directories');
}
const png = (folder, name) => `data:image/png;base64,${fs.readFileSync(path.join(folder, name)).toString('base64')}`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ offline: true });
  let identical = 0;
  for (const name of names) {
    const result = await page.evaluate(async ([first, second]) => {
      async function pixels(src) {
        const image = new Image();
        image.src = src;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, canvas.width, canvas.height);
      }
      const a = await pixels(first);
      const b = await pixels(second);
      if (a.width !== b.width || a.height !== b.height) return null;
      let changed = 0;
      for (let i = 0; i < a.data.length; i += 4) {
        for (let channel = i; channel < i + 4; channel++) {
          if (Math.abs(a.data[channel] - b.data[channel]) <= 4) continue;
          changed++;
          break;
        }
      }
      return 100 * changed / (a.width * a.height);
    }, [png(before, name), png(after, name)]);
    if (result === null) throw new Error(`Screenshot dimensions changed: ${name}`);
    if (!result) identical++;
    else console.log(`${name}  ${result.toFixed(2)}% changed pixels`);
  }
  console.log(`${names.length} pairs compared. ${identical} identical within a 4/255 channel tolerance.`);
} finally {
  await browser.close();
}
