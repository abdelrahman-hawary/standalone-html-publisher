import fs from 'node:fs';
import path from 'node:path';

const pkg = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8'));

/** Release name, e.g. "2026.12.2 · Build 3". */
export const VERSION = `${pkg.version} · Build ${pkg.release.build}`;
export const GENERATOR = `Standalone HTML Publisher ${pkg.version}`;
