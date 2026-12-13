// The library lives at the collection root, outside the inventory of Markdown-derived pages.
import fs from 'node:fs';
import path from 'node:path';
import { readStamp, sha256 } from '../stage.mjs';

export const ENTRY = 'Library.html';
export const SIGNATURE = '<!DOCTYPE html>\n<!-- Standalone HTML Publisher: local library -->';

export function existingLibrary(root, { ignoreUnmanaged = false } = {}) {
  const file = path.join(root, ENTRY);
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!info) return false;
  if (info.isFile()) {
    const header = Buffer.alloc(SIGNATURE.length);
    const fd = fs.openSync(file, 'r');
    try {
      fs.readSync(fd, header);
      if (header.toString() === SIGNATURE) return true;
    } finally {
      fs.closeSync(fd);
    }
  }
  if (ignoreUnmanaged) return false;
  throw new Error(`Refusing to overwrite unmanaged library path: ${file}`);
}

/** Never install a new batch of lectures next to an obsolete allowlist. */
export function libraryOutputs(config, manifest) {
  const staged = existingLibrary(config.stage);
  const installed = existingLibrary(config.root, { ignoreUnmanaged: !staged });
  const stamp = readStamp(config, 'library');
  if (!staged && !installed && !stamp) return [];
  const data = staged && fs.readFileSync(path.join(config.stage, ENTRY));
  if (!data || stamp?.engine !== 'library' || stamp.documents !== manifest.documents ||
      stamp.digest !== manifest.digest || stamp.inputs !== manifest.inputs ||
      stamp.library !== sha256(data) || !config.requiredEngines.every(engine => stamp.browsers?.[engine])) {
    throw new Error('Library is missing, changed or unverified for this build. Run npm run library before publishing.');
  }
  return [[ENTRY, data]];
}
