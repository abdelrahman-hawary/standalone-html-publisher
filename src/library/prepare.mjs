import fs from 'node:fs';
import path from 'node:path';
import { ENGINES } from '../config.mjs';
import { discoverDocuments } from '../collection.mjs';
import { readManifest, sha256, writeFiles, writeStamp, invalidateStamp } from '../stage.mjs';
import { verifyLibrary } from '../verify/library.mjs';
import { ENTRY, existingLibrary } from './publication.mjs';
import { renderLibrary } from './page.mjs';

export async function prepareLibrary(config, { allEngines = false } = {}) {
  const manifest = readManifest(config);
  if (!manifest.complete) throw new Error('A library needs a complete build.');
  existingLibrary(config.stage);
  invalidateStamp(config, 'library');
  const docs = discoverDocuments(config, config.stage);
  const html = await renderLibrary(config, docs, manifest);
  writeFiles(config.stage, [[ENTRY, html]]);
  const file = path.join(config.stage, ENTRY);
  const distinct = new Set(Object.values(manifest.files)).size;
  const browsers = await verifyLibrary(file, docs, distinct, allEngines ? ENGINES : config.requiredEngines);
  const current = readManifest(config);
  if (current.digest !== manifest.digest || current.inputs !== manifest.inputs ||
      sha256(fs.readFileSync(file)) !== sha256(html)) throw new Error('Library inputs changed during verification.');
  writeStamp(config, manifest, { engine: 'library', browsers, library: sha256(html), documents: docs.length });
  console.log(`Verified ${ENTRY} with ${docs.length} documents in ${Object.keys(browsers).join(', ')}.`);
}
