// Staging and publication. A build writes HTML to the staging directory with a manifest of
// SHA-256 digests; each browser engine that verifies the complete stage records a stamp for that
// manifest; publication installs exactly the stamped bytes and checks them again in place.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { GENERATOR } from './version.mjs';
import { ENGINES } from './config.mjs';
import { checkOutputRoot, listExistingNotes, sourceFiles } from './collection.mjs';
import { writeFiles } from './output.mjs';

export const MANIFEST = 'publisher-manifest.json';
const checks = [...ENGINES, 'library'];
function stampFile(name) {
  if (!checks.includes(name)) throw new Error(`Unknown check: ${name}`);
  return `publisher-verified-${name}.json`;
}

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const manifestPath = relative => relative.split(path.sep).join('/');

function readJson(file) {
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// These names can also be chosen for a personal JSON file or the config itself.
function checkMetadata(config, name) {
  const file = path.join(config.stage, name);
  const entry = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!entry) return;
  const data = readJson(file);
  const owned = name === MANIFEST ? data?.files && data.config === config.file :
    data?.engine && name === stampFile(data.engine);
  if (!owned || !data.digest || fs.realpathSync(file) === fs.realpathSync(config.file)) {
    throw new Error(`Refusing to replace unrelated stage metadata: ${file}`);
  }
}

/** Digest of a file list: changes when any path or content changes. */
function digestOf(files) {
  return sha256(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)).map(([file, hash]) => `${hash}  ${file}\n`).join(''));
}

// Include assets as well as Markdown so a revised diagram invalidates a verified build.
export function inputDigest(config, entries = sourceFiles(config)) {
  const hash = createHash('sha256');
  hash.update(JSON.stringify([GENERATOR, config.root, config.file, sha256(fs.readFileSync(config.file))]));
  for (const { file, license } of config.fallbackFonts ?? []) {
    for (const asset of [file, license]) hash.update(sha256(fs.readFileSync(asset)));
  }
  for (const { file } of entries) {
    if (!/\.(md|markdown|svg|png|jpe?g|gif|webp)$/i.test(file)) continue;
    if (!fs.lstatSync(file).isFile()) throw new Error(`Not a regular input file: ${file}`);
    hash.update(JSON.stringify([path.relative(config.root, file), sha256(fs.readFileSync(file))]));
  }
  return hash.digest('hex');
}

/** Hash every HTML file the stage holds for this configuration. */
function hashStage(config) {
  const { stage } = config;
  const files = {};
  for (const relative of listExistingNotes(config, stage)) {
    files[manifestPath(relative)] = sha256(fs.readFileSync(path.join(stage, relative)));
  }
  return files;
}

/** Check the exact bytes a caller will use, even if the file changed after readManifest. */
export function readStagedDocument(config, manifest, relative) {
  const bytes = fs.readFileSync(path.join(config.stage, relative));
  const digest = sha256(bytes);
  if (digest !== manifest.files[manifestPath(relative)]) {
    throw new Error(`Stage changed before use: ${relative}. Rebuild and verify again.`);
  }
  return { bytes, digest };
}

/** Files that differ from the expected inventory: [unexpected, missing]. */
export function inventory(config, root, expected) {
  const found = new Set(listExistingNotes(config, root));
  return [[...found].filter((file) => !expected.has(file)).sort(), [...expected].filter((file) => !found.has(file)).sort()];
}

/** Remove only unchanged pages from the previous build of this collection. */
export function writeBuildFiles(config, outputs, full) {
  const { stage } = config;
  // A matching filename alone does not establish ownership of an existing page.
  for (const name of [MANIFEST, ...checks.map(stampFile)]) checkMetadata(config, name);
  const planned = new Map(outputs);
  const existing = listExistingNotes(config, stage);
  if (existing.length) {
    const previous = readJson(path.join(stage, MANIFEST));
    for (const relative of existing) {
      const key = manifestPath(relative);
      const digest = sha256(fs.readFileSync(path.join(stage, relative)));
      if (previous?.config !== config.file || previous.files?.[key] !== digest) {
        if (planned.has(relative) && sha256(planned.get(relative)) === digest) continue;
        throw new Error(`Found unmanaged or edited file: ${relative}. Use a separate --out directory.`);
      }
    }
  }
  writeFiles(stage, outputs);
  if (full) {
    for (const relative of existing) if (!planned.has(relative)) fs.unlinkSync(path.join(stage, relative));
  }
}

export function invalidateStamp(config, engine) {
  checkMetadata(config, stampFile(engine));
  fs.rmSync(path.join(config.stage, stampFile(engine)), { force: true });
}

/** Record the staged files after a build. Verification stamps from earlier builds are removed. */
export function writeManifest(config, corpus, meta) {
  for (const engine of checks) invalidateStamp(config, engine);
  const files = hashStage(config);
  const [unexpected, missing] = inventory(config, config.stage, new Set(corpus.map((doc) => doc.outRel)));
  const manifest = {
    generator: meta.generator,
    inputs: meta.inputs ?? inputDigest(config),
    config: config.file,
    complete: !meta.partial && !unexpected.length && !missing.length,
    documents: Object.keys(files).length,
    digest: digestOf(files),
    files,
  };
  writeFiles(config.stage, [[MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`]]);
  return manifest;
}

/** The manifest, checked against the bytes currently in the stage. */
export function readManifest(config) {
  checkOutputRoot(config, config.stage);
  const manifest = readJson(path.join(config.stage, MANIFEST));
  if (!manifest?.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)) {
    throw new Error(`No build manifest in ${config.stage}. Run the build first.`);
  }
  if (manifest.inputs !== inputDigest(config)) {
    throw new Error('Build inputs changed or the manifest is outdated. Run a full build and verify again.');
  }
  const current = hashStage(config);
  if (manifest.documents !== Object.keys(current).length ||
      digestOf(current) !== manifest.digest || digestOf(manifest.files) !== manifest.digest) {
    throw new Error(`Staged files changed after the build in ${config.stage}. Rebuild before verifying or publishing.`);
  }
  return manifest;
}

export function writeStamp(config, manifest, result) {
  const { engine } = result;
  const stamp = { ...result, digest: manifest.digest, inputs: manifest.inputs };
  writeFiles(config.stage, [[stampFile(engine), `${JSON.stringify(stamp, null, 2)}\n`]]);
}

export function readStamp(config, engine) {
  return readJson(path.join(config.stage, stampFile(engine)));
}

export function stampMatches(stamp, manifest, engine) {
  return stamp?.engine === engine && stamp.documents === manifest.documents &&
    stamp.digest === manifest.digest && stamp.inputs === manifest.inputs;
}
