import fs from 'node:fs';
import path from 'node:path';
import { isWithin } from '../config.mjs';

// Discovery and rendering must resolve exactly the same regular local file.
export function imagePath(mdDir, sourceRoot, src) {
  if (/^(?:[a-z][\w+.-]*:|[\\/])/i.test(src)) throw new Error('Only local figure paths are supported: ' + src);
  const abs = path.resolve(mdDir, decodeURIComponent(src.trim()));
  if (!isWithin(sourceRoot, abs)) {
    throw new Error(`Figure path leaves the source folder: ${src}`);
  }
  if (!fs.existsSync(abs)) throw new Error(`Figure not found: ${src} (${abs})`);
  if (!fs.lstatSync(abs).isFile() || !isWithin(fs.realpathSync(sourceRoot), fs.realpathSync(abs))) {
    throw new Error(`Figure must be a regular file inside the source folder: ${src}`);
  }
  return abs;
}
