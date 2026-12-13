// Publish: install the verified stage into the collection, byte for byte.
import fs from 'node:fs';
import path from 'node:path';
import { checkOutputRoot, discoverDocuments } from './collection.mjs';
import { readStagedLibrary } from './library/publication.mjs';
import { writeFiles } from './output.mjs';
import { inventory, readManifest, readStagedDocument, readStamp, sha256, stampMatches } from './stage.mjs';

export function publish(config, { prune = false } = {}) {
  const corpus = discoverDocuments(config, config.stage);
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
  const unverified = config.requiredEngines.filter(engine => !stampMatches(readStamp(config, engine), manifest, engine));
  if (unverified.length) {
    throw new Error(`Not verified for this build in: ${unverified.join(', ')}. Run: npm run verify -- --engine <name>`);
  }

  // 3. HTML in the collection without a source is reported, and removed only with --prune.
  const [stale] = inventory(config, config.root, expected);
  if (stale.length && !prune) {
    throw new Error(`HTML without a Markdown source in the collection:\n  ${stale.join('\n  ')}\nRerun with --prune to remove these files.`);
  }

  // 4. Install, then confirm every installed file against the manifest.
  const outputs = corpus.map(({ outRel }) => ({ relative: outRel, ...readStagedDocument(config, manifest, outRel) }));
  const library = readStagedLibrary(config, manifest);
  if (library) outputs.push(library);
  writeFiles(config.root, outputs.map(({ relative, bytes }) => [relative, bytes]));
  const mismatched = outputs.filter(({ relative, digest }) => sha256(fs.readFileSync(path.join(config.root, relative))) !== digest);
  if (mismatched.length) throw new Error(`Installed files differ from the verified build: ${mismatched.map(({ relative }) => relative).join(', ')}`);
  for (const relative of stale) fs.rmSync(path.join(config.root, relative));

  const [after, absent] = inventory(config, config.root, expected);
  if (after.length || absent.length) throw new Error('The collection inventory does not match the sources after publication');
  console.log(`Published ${corpus.length} documents${library ? ` and ${library.relative}` : ''} to ${config.root}`);
  if (stale.length) console.log(`Removed ${stale.length} HTML file(s) without a source:\n  ${stale.join('\n  ')}`);
  console.log(`SHA-256 confirmed for every installed file. Build digest ${manifest.digest}`);
  console.log(`Verified in: ${config.requiredEngines.join(', ')}`);
}
