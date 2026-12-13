// Interface icons: Lucide, read from its data package at build time and inlined where used.
import fs from 'node:fs';
import path from 'node:path';
import lucide from '@iconify-json/lucide/icons.json' with { type: 'json' };

/** The Lucide icon `name` as a decorative inline SVG; the control around it carries the label. */
export function icon(name, size = 20) {
  const glyph = lucide.icons[name];
  if (!glyph) throw new Error(`No Lucide icon named "${name}"`);
  return `<svg class="icon" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false">${glyph.body}</svg>`;
}

export const ICON_NOTICE = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'licenses', 'Lucide-LICENSE.txt'), 'utf8').trim();
