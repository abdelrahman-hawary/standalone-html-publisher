import { createHash } from 'node:crypto';

/** Offline pages trust only their embedded scripts and data. The library also hosts readers. */
export function contentPolicy(scripts, { frames = false } = {}) {
  const hashes = Array.from(scripts, script => `'sha256-${createHash('sha256').update(script).digest('base64')}'`);
  const frameSource = frames ? " frame-src 'self';" : '';
  return `default-src 'none'; script-src ${hashes.join(' ')};${frameSource} style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'`;
}
