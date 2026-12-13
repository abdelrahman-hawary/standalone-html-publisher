// Publish: install the verified stage into the collection, byte for byte.
import { install, restorePublication } from './transaction.mjs';
import { withWorkspace } from './workspace.mjs';
import { checkOutputRoot, discoverDocuments } from './collection.mjs';
import { readStagedLibrary } from './library/publication.mjs';
import { inventory, readManifest, readStagedDocument, readStamp, stampMatches } from './stage.mjs';

export function recover(config) {
  withWorkspace(config, 'recover', () => {
    checkOutputRoot(config, config.root);
    console.log(restorePublication(config) ? 'Recovery complete.' : 'No interrupted publication.');
  });
}

export function publish(config, options = {}) {
  return withWorkspace(config, 'publish', () => publishLocked(config, options));
}

function verifiedStage(config) {
  const manifest = readManifest(config);
  const unverified = config.requiredEngines.filter(engine => !stampMatches(readStamp(config, engine), manifest, engine));
  if (unverified.length) {
    throw new Error(`Not verified for this build in: ${unverified.join(', ')}. Run: npm run verify -- --engine <name>`);
  }
  return manifest;
}

function publishLocked(config, { prune = false }) {
  checkOutputRoot(config, config.root);
  restorePublication(config);
  const corpus = discoverDocuments(config, config.stage);
  const expected = new Set(corpus.map((doc) => doc.outRel));

  // The stage holds exactly the current corpus, unchanged since the build.
  const manifest = verifiedStage(config);
  const [extra, missing] = inventory(config, config.stage, expected);
  if (!manifest.complete) {
    throw new Error('The stage is incomplete. Rebuild without --file, --pilot or --collection, then verify again.');
  }
  if (extra.length || missing.length) {
    throw new Error(`The stage does not match the sources (${missing.length} missing, ${extra.length} unexpected). Run a full build.`);
  }

  // HTML in the collection without a source is reported, and removed only with --prune.
  const [stale] = inventory(config, config.root, expected);
  if (stale.length && !prune) {
    throw new Error(`HTML without a Markdown source in the collection:\n  ${stale.join('\n  ')}\nRerun with --prune to remove these files.`);
  }

  // Install, then confirm every installed file against the manifest.
  const outputs = corpus.map(({ outRel }) => ({ relative: outRel, ...readStagedDocument(config, manifest, outRel) }));
  const library = readStagedLibrary(config, manifest);
  if (library) outputs.push(library);
  for (const relative of stale) outputs.push({ relative, digest: null });

  install(config, outputs, (installed = false) => {
    const current = verifiedStage(config);
    if (!current.complete || current.digest !== manifest.digest || current.inputs !== manifest.inputs ||
        readStagedLibrary(config, current)?.digest !== library?.digest) {
      throw new Error('The verified stage changed during publication.');
    }
    if (installed) {
      const [after, absent] = inventory(config, config.root, expected);
      if (after.length || absent.length) throw new Error('The collection inventory does not match the sources after publication');
    }
  });
  console.log(`Published ${corpus.length} documents${library ? ` and ${library.relative}` : ''} to ${config.root}`);
  if (stale.length) console.log(`Removed ${stale.length} HTML file(s) without a source:\n  ${stale.join('\n  ')}`);
  console.log(`SHA-256 confirmed for every installed file. Build digest ${manifest.digest}`);
  console.log(`Verified in: ${config.requiredEngines.join(', ')}`);
}
