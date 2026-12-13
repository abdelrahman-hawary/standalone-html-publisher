// Staging and publication. A build writes HTML to the staging directory with a manifest of
// SHA-256 digests; each browser engine that verifies the complete stage records a stamp for that
// manifest; publication installs exactly the stamped bytes and checks them again in place.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { relativeLocation } from './config.mjs';
import { checkOutputRoot, listExistingNotes, sourceFiles } from './collection.mjs';

export const MANIFEST = 'publisher-manifest.json';
const stampFile = (engine) => `publisher-verified-${engine}.json`;

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Digest of a file list: changes when any path or content changes. */
function digestOf(files) {
  return sha256(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)).map(([file, hash]) => `${hash}  ${file}\n`).join(''));
}

// Include assets as well as Markdown so a revised diagram invalidates a verified build.
export function inputDigest(config, entries = sourceFiles(config)) {
  const hash = createHash('sha256');
  hash.update(JSON.stringify([config.root, config.file, sha256(fs.readFileSync(config.file))]));
  for (const { file } of entries) {
    if (!/\.(md|svg|png)$/i.test(file)) continue;
    if (!fs.lstatSync(file).isFile()) throw new Error(`Not a regular input file: ${file}`);
    hash.update(JSON.stringify([path.relative(config.root, file), sha256(fs.readFileSync(file))]));
  }
  return hash.digest('hex');
}

/** Hash every HTML file the stage holds for this configuration. */
function hashStage(config, stage = config.stage) {
  const files = {};
  for (const relative of listExistingNotes(config, stage)) {
    files[relative.split(path.sep).join('/')] = sha256(fs.readFileSync(path.join(stage, relative)));
  }
  return files;
}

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
      const handle = fs.openSync(temporary, 'wx', existing ? existing.mode & 0o777 : 0o644);
      prepared.push({ file, temporary });
      try {
        fs.writeFileSync(handle, content);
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

/** Files that differ from the expected inventory: [unexpected, missing]. */
export function inventory(config, root, expected) {
  const found = new Set(listExistingNotes(config, root));
  return [[...found].filter((file) => !expected.has(file)).sort(), [...expected].filter((file) => !found.has(file)).sort()];
}

/** Record the staged files after a build. Verification stamps from earlier builds are removed. */
export function writeManifest(config, corpus, meta) {
  for (const name of fs.readdirSync(config.stage)) {
    if (/^publisher-verified-\w+\.json$/.test(name)) fs.rmSync(path.join(config.stage, name));
  }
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
  if (!manifest?.files) throw new Error(`No build manifest in ${config.stage}. Run the build first.`);
  if (manifest.inputs !== inputDigest(config)) {
    throw new Error('Build inputs changed or the manifest is outdated. Run a full build and verify again.');
  }
  const current = hashStage(config);
  if (digestOf(current) !== manifest.digest || digestOf(manifest.files) !== manifest.digest) {
    throw new Error(`Staged files changed after the build in ${config.stage}. Rebuild before verifying or publishing.`);
  }
  return manifest;
}

export function writeStamp(config, manifest, { engine, version, documents }) {
  const stamp = { engine, version, digest: manifest.digest, inputs: manifest.inputs, documents };
  writeFiles(config.stage, [[stampFile(engine), `${JSON.stringify(stamp, null, 2)}\n`]]);
}

export function readStamp(config, engine) {
  return readJson(path.join(config.stage, stampFile(engine)));
}
