import fs from 'node:fs';
import path from 'node:path';
import { isWithin, relativeLocation } from './config.mjs';

function walkFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? walkFiles(file) : [file];
  });
}

export function sourceFiles(config) {
  return config.collections.flatMap(collection => {
    const sourceRoot = path.join(config.root, collection.directory, config.source);
    if (!fs.lstatSync(sourceRoot, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`Missing regular source directory: ${sourceRoot}`);
    }
    if (!isWithin(fs.realpathSync(config.root), fs.realpathSync(sourceRoot))) {
      throw new Error(`Source directory escapes the collection: ${sourceRoot}`);
    }
    return walkFiles(sourceRoot).sort().map(file => ({ sourceRoot, collection, file }));
  });
}

function classify(collection, baseName, relativeFolder) {
  if (!collection.rules.length) return { folder: relativeFolder, outName: baseName, label: null };
  const hits = collection.rules.filter(rule => rule.pattern.test(baseName));
  if (hits.length !== 1) {
    throw new Error(`${collection.code}: expected one classification rule for "${baseName}", found ${hits.length}`);
  }
  const rule = hits[0];
  return {
    folder: baseName.replace(rule.pattern, rule.folder),
    outName: rule.name ? baseName.replace(rule.pattern, rule.name) : baseName,
    label: rule.label ? baseName.replace(rule.pattern, rule.label) : null,
  };
}

export function discoverDocuments(config, outputRoot = config.root, files = sourceFiles(config)) {
  const seen = new Map();
  return files.filter(entry => /\.(?:md|markdown)$/i.test(entry.file)).map(({ file: srcPath, collection, sourceRoot }) => {
    if (!fs.lstatSync(srcPath).isFile()) throw new Error(`Not a regular Markdown file: ${srcPath}`);
    const baseName = path.parse(srcPath).name;
    const relativeFolder = path.relative(sourceRoot, path.dirname(srcPath)).split(path.sep).join('/');
    const { folder, outName, label } = classify(collection, baseName, relativeFolder);
    relativeLocation(folder, 'mapped folder', { empty: true });
    if (outName.includes('/')) throw new Error(`Invalid mapped filename: ${outName}`);
    relativeLocation(outName, 'mapped filename');
    const outRel = path.join(collection.directory, config.destination, folder, `${outName}.html`);
    const portable = outRel.normalize('NFC').toLowerCase();
    if (seen.has(portable)) throw new Error(`Two sources map to ${outRel}: ${seen.get(portable)} and ${srcPath}`);
    seen.set(portable, srcPath);
    return { collection, srcPath, sourceRoot, baseName, outName, labelOverride: label, outRel, outPath: path.join(outputRoot, outRel) };
  });
}

export function selectDocuments(docs, config, { collection, file, pilot }) {
  if (pilot && !config.pilot.size) throw new Error('No pilot documents are configured');
  return docs.filter(doc => (
    (!collection || doc.collection.code.toLowerCase() === collection.toLowerCase()) &&
    (!file || [doc.baseName, doc.outName].some(name => name.toLowerCase().includes(file.toLowerCase()))) &&
    (!pilot || config.pilot.has(doc.baseName))
  ));
}

/** The only locations in which this tool installs or inventories generated HTML. */
export function listExistingNotes(config, root) {
  return config.collections.flatMap(collection => {
    let directory = root;
    for (const part of path.join(collection.directory, config.destination).split(path.sep)) {
      directory = path.join(directory, part);
      const entry = fs.lstatSync(directory, { throwIfNoEntry: false });
      if (!entry) return [];
      if (!entry.isDirectory()) throw new Error(`Not an output directory: ${directory}`);
    }
    return walkFiles(directory).filter(file => file.endsWith('.html')).map(file => {
      if (!fs.lstatSync(file).isFile()) throw new Error(`Not a regular output file: ${file}`);
      return path.relative(root, file);
    });
  }).sort();
}

// Resolve aliases even if the final directories do not exist yet.
function canonical(file) {
  return fs.existsSync(file) ? fs.realpathSync(file) : path.join(canonical(path.dirname(file)), path.basename(file));
}

export function checkCaptureDirectory(config, directory) {
  const base = canonical(path.resolve(directory));
  for (const { directory: course } of config.collections) {
    for (const folder of [config.source, config.destination]) {
      if (isWithin(canonical(path.join(config.root, course, folder)), base)) {
        throw new Error('Keep screenshots outside source and published directories.');
      }
    }
  }
  if (fs.existsSync(base) && fs.readdirSync(base).length) throw new Error('Use an empty screenshot directory.');
}

export function checkOutputRoot(config, root) {
  const sources = config.collections.map(c => canonical(path.join(config.root, c.directory, config.source)));
  const base = canonical(root);
  const staging = path.resolve(root) === path.resolve(config.stage);
  const published = config.collections.map(c => canonical(path.join(config.root, c.directory, config.destination)));
  for (const { directory } of config.collections) {
    const output = canonical(path.join(root, directory, config.destination));
    if (sources.some(source => (staging && isWithin(source, base)) || isWithin(source, output) || isWithin(output, source))) {
      throw new Error(`Output directory overlaps a source directory: ${output}`);
    }
    if (staging && published.some(dir => isWithin(dir, base) || isWithin(dir, output) || isWithin(output, dir))) {
      throw new Error(`Stage overlaps a publication directory: ${output}`);
    }
  }
}

/**
 * Format an optional collection-specific heading without losing its source words.
 * A plain Markdown H1 is the default.
 */
export function parseHeading(h1, doc, pattern) {
  if (!pattern) return { label: doc.labelOverride, title: h1, subtitle: '', code: '', addedLabel: doc.labelOverride };
  const match = h1.match(pattern);
  if (!match?.groups?.title || match[0] !== h1) {
    throw new Error(`Heading does not match the configured format in ${doc.srcPath}`);
  }
  const { code = '', subtitle = '', label = '' } = match.groups;
  // "BS202 · Chapter 04 — …": a separator the pattern left in front is not part of the title.
  const title = match.groups.title.replace(/^(?:[·•|:–—]\s+)+/, '');
  if (code && code !== doc.collection.code) throw new Error(`Wrong collection code in ${doc.srcPath}`);
  const words = (value) => value.match(/[\p{L}\p{M}\p{N}]+/gu)?.join(' ') ?? '';
  if (words([code, label, title, subtitle].join(' ')) !== words(h1)) {
    throw new Error(`Heading format loses source text in ${doc.srcPath}`);
  }
  return { label: label || doc.labelOverride, title, subtitle, code, addedLabel: label ? '' : doc.labelOverride };
}
