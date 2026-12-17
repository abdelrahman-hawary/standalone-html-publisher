import fs from 'node:fs';
import path from 'node:path';
import { htmlName, isWithin, relativeLocation } from './config.mjs';

function walkFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? walkFiles(file) : [file];
  });
}

const ASSET_EXTENSIONS = /\.(?:svg|png|jpe?g|gif|webp)$/i;
const MARKDOWN_IMAGE = /!\[[^\]]*\]\(\s*<?([^\s)>]+)>?(?:\s+["'][^"']*["'])?\s*\)/gi;
const HTML_IMAGE = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;

/**
 * A file collection owns selected Markdown pages, but their embedded local images are still
 * build inputs. Include those assets without accidentally publishing every sibling document.
 */
function referencedAssets(sourceRoot, markdownFiles) {
  const root = fs.realpathSync(sourceRoot);
  const assets = new Set();
  for (const markdown of markdownFiles) {
    const source = fs.readFileSync(markdown, 'utf8');
    const references = [];
    for (const pattern of [MARKDOWN_IMAGE, HTML_IMAGE]) {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(source))) references.push(match[1]);
    }
    for (const reference of references) {
      if (!reference || reference.startsWith('#') || reference.startsWith('/') || reference.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(reference)) continue;
      const raw = reference.split(/[?#]/, 1)[0];
      let decoded;
      try {
        decoded = decodeURIComponent(raw);
      } catch {
        throw new Error(`Invalid local asset reference in ${markdown}: ${reference}`);
      }
      const candidate = path.resolve(path.dirname(markdown), decoded);
      if (!ASSET_EXTENSIONS.test(candidate)) continue;
      const entry = fs.lstatSync(candidate, { throwIfNoEntry: false });
      if (!entry) continue;
      if (!entry.isFile()) throw new Error(`Not a regular image asset: ${candidate}`);
      const real = fs.realpathSync(candidate);
      if (!isWithin(root, real)) throw new Error(`Image asset escapes the collection: ${candidate}`);
      assets.add(candidate);
    }
  }
  return [...assets].sort();
}

function selectedFiles(sourceRoot, names) {
  const files = names.map(name => path.join(sourceRoot, name));
  for (const file of files) {
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`Not a regular Markdown file: ${file}`);
    }
  }
  return files;
}

const sourceDir = (config, c) => path.join(config.root, c.directory, c.source);
const outputDir = (root, c) => path.join(root, c.directory, c.destination);

/** Published paths, relative to the output root, that a file collection may hold. */
export const listedOutputs = (c) => c.files.map(name => path.join(c.directory, c.destination, htmlName(name)));

export function sourceFiles(config) {
  return config.collections.flatMap(collection => {
    const sourceRoot = sourceDir(config, collection);
    if (!fs.lstatSync(sourceRoot, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`Missing regular source directory: ${sourceRoot}`);
    }
    if (!isWithin(fs.realpathSync(config.root), fs.realpathSync(sourceRoot))) {
      throw new Error(`Source directory escapes the collection: ${sourceRoot}`);
    }
    const selected = collection.files ? selectedFiles(sourceRoot, collection.files) : null;
    const files = selected ? [...selected, ...referencedAssets(sourceRoot, selected)] : walkFiles(sourceRoot).sort();
    return files.map(file => ({ sourceRoot, collection, file }));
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
    folder: rule.folder === null ? relativeFolder : baseName.replace(rule.pattern, rule.folder),
    outName: rule.name ? baseName.replace(rule.pattern, rule.name) : baseName,
    label: rule.label ? baseName.replace(rule.pattern, rule.label) : null,
  };
}

export function discoverDocuments(config, outputRoot = config.root, files = sourceFiles(config)) {
  const seen = new Map();
  return files.filter(entry => /\.(?:md|markdown)$/i.test(entry.file)).map(({ file: srcPath, collection, sourceRoot }) => {
    if (!fs.lstatSync(srcPath, { throwIfNoEntry: false })?.isFile()) throw new Error(`Not a regular Markdown file: ${srcPath}`);
    const baseName = path.parse(srcPath).name;
    const relativeFolder = path.relative(sourceRoot, path.dirname(srcPath)).split(path.sep).join('/');
    const { folder, outName, label } = classify(collection, baseName, relativeFolder);
    relativeLocation(folder, 'mapped folder', { empty: true });
    if (outName.includes('/')) throw new Error(`Invalid mapped filename: ${outName}`);
    relativeLocation(outName, 'mapped filename');
    const outRel = path.join(collection.directory, collection.destination, folder, `${outName}.html`);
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
  // Every folder on the way must be a real directory, never a link to somewhere else.
  const directoryAt = (relative) => {
    let directory = root;
    for (const part of relative.split(path.sep).filter(Boolean)) {
      directory = path.join(directory, part);
      const entry = fs.lstatSync(directory, { throwIfNoEntry: false });
      if (!entry) return null;
      if (!entry.isDirectory()) throw new Error(`Not an output directory: ${directory}`);
    }
    return directory;
  };
  return config.collections.flatMap(collection => {
    if (collection.files) {
      return listedOutputs(collection).filter(relative => {
        if (!directoryAt(path.dirname(relative))) return false;
        const entry = fs.lstatSync(path.join(root, relative), { throwIfNoEntry: false });
        if (entry && !entry.isFile()) throw new Error(`Not a regular output file: ${path.join(root, relative)}`);
        return Boolean(entry);
      });
    }
    const directory = directoryAt(path.join(collection.directory, collection.destination));
    if (!directory) return [];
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
  for (const collection of config.collections) {
    if (collection.files) continue;
    for (const folder of [sourceDir(config, collection), outputDir(config.root, collection)]) {
      if (isWithin(canonical(folder), base)) {
        throw new Error('Keep screenshots outside source and published directories.');
      }
    }
  }
  if (fs.existsSync(base) && fs.readdirSync(base).length) throw new Error('Use an empty screenshot directory.');
}

export function checkOutputRoot(config, root) {
  const trees = config.collections.filter(c => !c.files);
  const sources = trees.map(c => canonical(sourceDir(config, c)));
  const listedSources = config.collections.filter(c => c.files).map(c => canonical(sourceDir(config, c)));
  const base = canonical(root);
  const staging = path.resolve(root) === path.resolve(config.stage);
  const published = config.collections.map(c => canonical(outputDir(config.root, c)));
  if (staging && listedSources.some(source => isWithin(source, base) || isWithin(base, source))) {
    throw new Error(`Stage overlaps a source directory: ${base}`);
  }
  const outputs = config.collections.flatMap(c => c.files
    ? listedOutputs(c).map(relative => canonical(path.join(root, relative)))
    : [canonical(outputDir(root, c))]);
  for (const output of outputs) {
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
