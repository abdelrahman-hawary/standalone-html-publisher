// All renames stay on the collection filesystem. A directory rename activates
// the undo log before the first replacement and retires it after the last check.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { outputTarget } from './output.mjs';
import { listedOutputs } from './collection.mjs';
import { sha256 } from './stage.mjs';
import { ENTRY } from './library/publication.mjs';

const transaction = /^\.publisher-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(pending|[0-9a-f]{64})$/;
const hash = /^[0-9a-f]{64}$/;

function save(file, bytes, mode) {
  const fd = fs.openSync(file, 'wx', mode == null ? 0o644 : 0o600);
  try {
    fs.writeFileSync(fd, bytes);
    if (mode != null) fs.fchmodSync(fd, mode);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  if (sha256(fs.readFileSync(file)) !== sha256(bytes)) throw new Error(`Write check failed: ${file}`);
}

function inspect(directory) {
  if (!fs.lstatSync(directory).isDirectory()) throw new Error(`Unsafe transaction directory: ${directory}`);
  const names = fs.readdirSync(directory);
  for (const name of names) {
    if (!/^(?:journal|(?:old|new)-\d+)$/.test(name) || !fs.lstatSync(path.join(directory, name)).isFile()) {
      throw new Error(`Unexpected transaction entry: ${name}`);
    }
  }
  return names;
}

function discard(directory) {
  for (const name of inspect(directory)) fs.unlinkSync(path.join(directory, name));
  fs.rmdirSync(directory);
}

function target(config, relative) {
  const allowed = relative === ENTRY || (relative.endsWith('.html') && config.collections.some(c => c.files
    ? listedOutputs(c).includes(relative)
    : relative.startsWith(path.join(c.directory, c.destination) + path.sep)));
  if (!allowed) throw new Error(`Invalid publication target: ${relative}`);
  const { file, existing } = outputTarget(config.root, relative);
  const bytes = existing ? fs.readFileSync(file) : null;
  return { file, bytes, digest: bytes && sha256(bytes), mode: existing && (existing.mode & 0o777) };
}

function rollback(config, directory, checksum) {
  inspect(directory);
  const journal = fs.readFileSync(path.join(directory, 'journal'));
  if (sha256(journal) !== checksum) throw new Error('Damaged publication journal');
  const entries = JSON.parse(journal);
  // Check each destination immediately before undoing it. A crash during
  // rollback leaves restored targets at their old digest, so retries skip them.
  for (let index = entries.length - 1; index >= 0; index--) {
    const { relative, before, after } = entries[index];
    const { file, digest } = target(config, relative);
    if (digest === before) continue;
    // A replacement still in the journal never reached this destination.
    if (after !== null && fs.existsSync(path.join(directory, 'new-' + index))) continue;
    // Prunes move the original into the journal. Without that move, a live
    // file still belongs to its owner even if it changed since preparation.
    const backup = path.join(directory, 'old-' + index);
    if (after === null && digest !== null && !fs.existsSync(backup)) continue;
    if (digest !== after) throw new Error(`File changed outside publication: ${relative}`);
    if (before !== null && (!hash.test(before) || sha256(fs.readFileSync(backup)) !== before)) {
      throw new Error(`Damaged backup: ${relative}`);
    }
    if (before === null) fs.unlinkSync(file);
    else fs.renameSync(backup, file);
    if (target(config, relative).digest !== before) throw new Error(`Restore failed: ${relative}`);
  }
}

export function restorePublication(config) {
  const found = fs.readdirSync(config.root).filter(name => transaction.test(name));
  for (const name of found) {
    const [, state] = transaction.exec(name);
    const directory = path.join(config.root, name);
    if (state === 'pending') {
      discard(directory);
    } else {
      rollback(config, directory, state);
      const pending = directory.slice(0, -state.length) + 'pending';
      fs.renameSync(directory, pending);
      discard(pending);
    }
  }
  return found.length;
}

export function install(config, outputs, validate) {
  const base = path.join(config.root, '.publisher-' + randomUUID() + '.');
  const pending = base + 'pending';
  fs.mkdirSync(pending, { mode: 0o700 });
  try {
    const entries = outputs.map(({ relative, bytes, digest: after }, index) => {
      const old = target(config, relative);
      if (old.bytes && after !== null) save(path.join(pending, 'old-' + index), old.bytes, old.mode);
      if (after !== null) save(path.join(pending, 'new-' + index), bytes, old.mode);
      return { relative, before: old.digest, after };
    });
    const journal = JSON.stringify(entries);
    save(path.join(pending, 'journal'), journal);
    validate();
    const active = base + sha256(journal);
    fs.renameSync(pending, active);
    for (const [index, { relative, before, after }] of entries.entries()) {
      const { file, digest } = target(config, relative);
      if (digest !== before) throw new Error(`Target changed before installation: ${relative}`);
      if (after === null) fs.renameSync(file, path.join(active, 'old-' + index));
      else {
        const prepared = path.join(active, 'new-' + index);
        if (sha256(fs.readFileSync(prepared)) !== after) throw new Error(`Prepared file changed: ${relative}`);
        fs.renameSync(prepared, file);
      }
    }
    for (const { relative, after } of entries) {
      if (target(config, relative).digest !== after) throw new Error(`Installed file differs: ${relative}`);
    }
    validate(true);
    fs.renameSync(active, pending);
  } catch (error) {
    try {
      restorePublication(config);
    } catch (restoreError) {
      throw new Error(`${error.message}. Recovery required: ${restoreError.message}. Keep the journal and run npm run recover.`, { cause: error });
    }
    throw error;
  }
  try {
    discard(pending);
  } catch (error) {
    throw new Error(`Published successfully but cleanup failed. Run npm run recover. ${error.message}`, { cause: error });
  }
}
