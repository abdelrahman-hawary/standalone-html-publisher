// Publish: install the verified stage into the collection, byte for byte.
import { libraryOutputs } from './library/publication.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { checkOutputRoot, discoverDocuments, sourceFiles } from './collection.mjs';
import { inventory, readManifest, readStamp, sha256, writeFiles } from './stage.mjs';

export function publish(config, { prune = false } = {}) {
  const corpus = discoverDocuments(config, config.stage, sourceFiles(config));
  const expected = new Set(corpus.map((doc) => doc.outRel));
  checkOutputRoot(config, config.root);

  // 1. The stage holds exactly the current corpus, unchanged since the build.
  const manifest = readManifest(config);
  const [extra, missing] = inventory(config, config.stage, expected);
  if (!manifest.complete) {
    throw new Error('The stage is incomplete. Rebuild without --file, --pilot or --collection, then verify again.');
  }
  if (extra.length || missing.length) {
    throw new Error(`The stage does not match the sources (${missing.length} missing, ${extra.length} unexpected). Run a full build.`);
  }

  // 2. Every required engine verified these exact bytes.
  const unverified = config.requiredEngines.filter(engine => {
    const stamp = readStamp(config, engine);
    return stamp?.engine !== engine || stamp.documents !== corpus.length ||
      stamp.digest !== manifest.digest || stamp.inputs !== manifest.inputs;
  });
  if (unverified.length) {
    throw new Error(`Not verified for this build in: ${unverified.join(', ')}. Run: npm run verify -- --engine <name>`);
  }

  // 3. HTML in the collection without a source is reported, and removed only with --prune.
  const [stale] = inventory(config, config.root, expected);
  if (stale.length && !prune) {
    throw new Error(`HTML without a Markdown source in the collection:\n  ${stale.join('\n  ')}\nRerun with --prune to remove these files.`);
  }

  // 4. Install, then confirm every installed file against the manifest.
  const outputs = corpus.map(({ outRel }) => [outRel, fs.readFileSync(path.join(config.stage, outRel))]);
  for (const [relative, bytes] of outputs) {
    if (sha256(bytes) !== manifest.files[relative.split(path.sep).join('/')]) {
      throw new Error(`Stage changed before installation: ${relative}. Rebuild and verify again.`);
    }
  }
  const library = libraryOutputs(config, manifest);
  writeFiles(config.root, [...outputs, ...library]);
  for (const [name, bytes] of library) {
    if (sha256(fs.readFileSync(path.join(config.root, name))) !== sha256(bytes)) {
      throw new Error(`Installed library differs from the verified build: ${name}`);
    }
  }
  const mismatched = corpus.filter(({ outRel }) =>
    sha256(fs.readFileSync(path.join(config.root, outRel))) !== manifest.files[outRel.split(path.sep).join('/')]);
  if (mismatched.length) throw new Error(`Installed files differ from the verified build: ${mismatched.map((d) => d.outRel).join(', ')}`);
  for (const relative of stale) fs.rmSync(path.join(config.root, relative));

  const [after, absent] = inventory(config, config.root, expected);
  if (after.length || absent.length) throw new Error('The collection inventory does not match the sources after publication');
  console.log(`Published ${outputs.length} documents${library.length ? ' and Library.html' : ''} to ${config.root}`);
  if (stale.length) console.log(`Removed ${stale.length} HTML file(s) without a source:\n  ${stale.join('\n  ')}`);
  console.log(`SHA-256 confirmed for every installed file. Build digest ${manifest.digest}`);
  console.log(`Verified in: ${config.requiredEngines.join(', ')}`);
}
