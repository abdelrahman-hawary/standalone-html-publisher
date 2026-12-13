import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { relativeLocation } from './config.mjs';

/**
 * Prepare every file before replacing any, then rename each into place. A failed rename leaves
 * the earlier files installed and the rest untouched; the same stage can be installed again.
 */
export function writeFiles(root, outputs) {
  fs.mkdirSync(root, { recursive: true });
  const rootPath = fs.realpathSync(root);
  const prepared = [];
  let written = 0;
  try {
    for (const [relative, content] of outputs) {
      relativeLocation(relative.split(path.sep).join('/'), 'output file');
      const file = path.join(root, relative);
      const dir = path.dirname(file);
      // Refuse output folders redirected through a symbolic link.
      let parent = root;
      for (const component of path.dirname(relative).split(path.sep)) {
        parent = path.join(parent, component);
        if (!fs.existsSync(parent)) fs.mkdirSync(parent);
        if (!fs.lstatSync(parent).isDirectory()) throw new Error(`Not an output directory: ${parent}`);
      }
      if (fs.realpathSync(dir) !== path.join(rootPath, path.dirname(relative))) {
        throw new Error(`Output directory escapes ${root}: ${dir}`);
      }
      const existing = fs.lstatSync(file, { throwIfNoEntry: false });
      if (existing && !existing.isFile()) throw new Error(`Not a regular output file: ${file}`);
      const temporary = path.join(dir, `.publisher-${randomUUID()}.partial`);
      const handle = fs.openSync(temporary, 'wx', existing ? 0o600 : 0o644);
      prepared.push({ file, temporary });
      try {
        fs.writeFileSync(handle, content);
        // Use the umask for new files and keep the permission bits of replacements.
        if (existing) fs.fchmodSync(handle, existing.mode & 0o777);
      } finally {
        fs.closeSync(handle);
      }
    }
    for (const { file, temporary } of prepared) {
      fs.renameSync(temporary, file);
      written++;
    }
  } catch (error) {
    throw new Error(`Installed ${written}/${outputs.length} files: ${error.message}`, { cause: error });
  } finally {
    for (const { temporary } of prepared.slice(written)) fs.rmSync(temporary, { force: true });
  }
}
