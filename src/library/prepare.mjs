import fs from 'node:fs';
import path from 'node:path';
import { withWorkspace } from '../workspace.mjs';
import { ENGINES } from '../config.mjs';
import { discoverDocuments } from '../collection.mjs';
import { writeFiles } from '../output.mjs';
import { invalidateStamp, readManifest, sha256, writeStamp } from '../stage.mjs';
import { verifyLibrary } from '../verify/library.mjs';
import { ENTRY, existingLibrary } from './publication.mjs';
import { renderLibrary } from './page.mjs';

export async function prepareLibrary(config, options = {}) {
  return withWorkspace(config, 'library', () => prepareLibraryLocked(config, options));
}

async function prepareLibraryLocked(config, { allEngines = false }) {
  const manifest = readManifest(config);
  if (!manifest.complete) throw new Error('A library needs a complete build.');
  existingLibrary(config.stage);
  invalidateStamp(config, 'library');
  const docs = discoverDocuments(config, config.stage);
  const html = await renderLibrary(config, docs, manifest);
  const digest = sha256(html);
  writeFiles(config.stage, [[ENTRY, html]]);
  const file = path.join(config.stage, ENTRY);
  const distinct = new Set(Object.values(manifest.files)).size;
  const browsers = await verifyLibrary(file, docs, distinct, allEngines ? ENGINES : config.requiredEngines, config.chapterLinks);
  const current = readManifest(config);
  if (current.digest !== manifest.digest || current.inputs !== manifest.inputs ||
      sha256(fs.readFileSync(file)) !== digest) throw new Error('Library inputs changed during verification.');
  writeStamp(config, manifest, { engine: 'library', browsers, library: digest, documents: docs.length });
  console.log(`Verified ${ENTRY} with ${docs.length} documents in ${Object.keys(browsers).join(', ')}.`);
}
