// Configuration: locate and validate a collection's publisher.json. Every path the publisher
// touches is derived here, relative to the configuration file unless overridden.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

const DEFAULT_ACCENT = { light: '#006965', dark: '#4BD0C9' };

export function isWithin(parent, file) {
  const relative = path.relative(parent, file);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
}

export function relativeLocation(value, label, { empty = false } = {}) {
  if (empty && value === '') return value;
  if (typeof value !== 'string' || !value || value.split('/').some((part) =>
    part === '' || part === '..' || part === '.' || /[<>:"\\|?*\u0000-\u001f]/.test(part))) {
    throw new Error(`${label} must be a relative path without parent directories`);
  }
  return value;
}

const text = (value, label) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} must be nonempty text`);
  return value;
};

function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return value;
}

const list = (value, label) => {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  return value;
};

const records = (value, label) => list(value, label).map((item, i) => record(item, `${label}[${i}]`));

export const ENGINES = ['chromium', 'firefox', 'webkit'];

/** The library entry point at the collection root, outside the inventory of Markdown pages. */
export const ENTRY = 'Library.html';

/** The published name of a listed Markdown file. */
export const htmlName = (name) => name.replace(/\.(?:md|markdown)$/i, '.html');

/** The configuration file: --config, $PUBLISHER_CONFIG, ./publisher.json, then the user config. */
function configPath(explicit) {
  const workspaceConfig = path.resolve('publisher.json');
  const userConfig = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'standalone-html-publisher', 'publisher.json');
  return path.resolve(explicit || process.env.PUBLISHER_CONFIG || (fs.existsSync(workspaceConfig) ? workspaceConfig : userConfig));
}

/** Default staging directory: one per configuration file, in the user cache, never in the collection. */
function defaultStage(file) {
  const cache = process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  const id = createHash('sha256').update(file).digest('hex').slice(0, 12);
  return path.join(cache, 'standalone-html-publisher', `stage-${id}`);
}

export function loadConfig({ config, library, out } = {}) {
  const file = configPath(config);
  if (!fs.existsSync(file)) throw new Error(`Configuration file missing: ${file}. Use --config FILE or create publisher.json.`);
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Configuration is not valid JSON (${file}): ${error.message}`);
  }
  record(raw, 'Configuration');
  if (raw.publish !== undefined) record(raw.publish, 'publish');
  if (raw.mathBreaks !== undefined) record(raw.mathBreaks, 'mathBreaks');
  const root = path.resolve(path.dirname(file), library || process.env.PUBLISHER_LIBRARY_ROOT || raw.root || '.');
  const source = relativeLocation(raw.source || 'content', 'source');
  const destination = relativeLocation(raw.destination || 'published', 'destination');
  const collections = records(raw.collections ?? [{}], 'collections').map((entry) => {
    const code = text(entry.code ?? 'DOCS', 'collection code');
    const title = text(entry.title ?? 'Documents', 'collection title');
    const directory = relativeLocation(entry.directory ?? '', 'collection directory', { empty: true });
    const accent = entry.accent ?? DEFAULT_ACCENT;
    for (const mode of ['light', 'dark']) {
      if (!/^#[\dA-F]{6}$/i.test(accent[mode])) throw new Error(`${code} ${mode} accent must be a six-digit hex color`);
    }
    // A file list names single pages, such as a catalog beside nested collections. Only
    // those files are read and installed, so their folders may hold other collections.
    const files = entry.files == null ? null : list(entry.files, 'collection files').map((name) => {
      relativeLocation(name, 'collection file');
      if (!/\.(?:md|markdown)$/i.test(name)) throw new Error(`${code}: list Markdown files only`);
      return name;
    });
    if (files && !files.length) throw new Error(`${code}: list one or more files`);
    const location = (key, fallback) => entry[key] === undefined ? fallback
      : relativeLocation(entry[key], `${code} ${key}`, { empty: Boolean(files) });
    // Without a folder, a rule keeps the source subfolder; "" places pages at the top.
    const rules = records(entry.rules ?? [], 'collection rules').map((rule) => ({
      pattern: new RegExp(text(rule.match, 'rule match'), 'u'),
      folder: rule.folder ?? null,
      name: rule.name == null ? null : text(rule.name, 'rule name'),
      label: rule.label == null ? null : text(rule.label, 'rule label'),
    }));
    if (files && rules.some(rule => rule.folder !== null || rule.name !== null)) {
      throw new Error(`${code}: listed files keep their names; rules may only add labels`);
    }
    const sourceLinks = entry.sourceLinks ?? false;
    if (typeof sourceLinks !== 'boolean') throw new Error(`${code}: sourceLinks must be true or false`);
    return { code, title, directory, accent, rules, files, sourceLinks, source: location('source', source), destination: location('destination', destination) };
  });
  if (!collections.length || new Set(collections.map(c => c.code.toLowerCase())).size !== collections.length) {
    throw new Error('Provide one or more collections with unique codes');
  }
  // Directory collections own whole trees; file collections own exactly their files.
  const areas = collections.flatMap(c => c.files
    ? c.files.flatMap(name => [path.join(root, c.directory, c.source, name),
      path.join(root, c.directory, c.destination, htmlName(name))]).map(file => ({ file, tree: false }))
    : [c.source, c.destination].map(dir => ({ file: path.join(root, c.directory, dir), tree: true })));
  if (areas.some((a, i) => areas.some((b, j) => i !== j && (a.tree ? isWithin(a.file, b.file) : a.file === b.file)))) {
    throw new Error('Source and publication directories must not overlap');
  }
  if (areas.some(({ file }) => path.relative(root, file).split(path.sep)[0].toLowerCase() === ENTRY.toLowerCase())) {
    throw new Error(`${ENTRY} is reserved for the library`);
  }
  const mathBreaks = Object.fromEntries(['display', 'inline'].map(kind => [
    kind,
    records(raw.mathBreaks?.[kind] ?? [], `mathBreaks.${kind}`).map(point => ({
      from: text(point.from, 'math breakpoint source'),
      to: text(point.to, 'math breakpoint replacement'),
    })),
  ]));
  const language = raw.language ?? 'en';
  let direction;
  try {
    direction = new Intl.Locale(language).getTextInfo().direction;
  } catch {
    throw new Error('Set language to a BCP 47 language tag');
  }
  const settingsKey = raw.settingsKey ?? 'standalone-html-publisher';
  if (!/^[\w-]+$/.test(settingsKey)) throw new Error('Set settingsKey to letters, digits, hyphens, or underscores');
  const required = list(raw.publish?.engines ?? ENGINES, 'publish.engines');
  if (!required.length || required.some((engine) => !ENGINES.includes(engine))) {
    throw new Error(`publish.engines must list one or more of: ${ENGINES.join(', ')}`);
  }
  const companions = raw.publish?.companions ?? 'relative';
  if (!['relative', 'collection'].includes(companions)) throw new Error('Unknown publish.companions');
  const chapterLinks = raw.publish?.chapterLinks ?? 'library';
  if (!['library', 'relative'].includes(chapterLinks)) throw new Error('Unknown publish.chapterLinks');
  const profile = raw.publish?.profile ?? 'full';
  if (!['full', 'collection'].includes(profile)) throw new Error('Unknown publish.profile');
  const asset = (name, ext) => {
    const dir = path.dirname(file);
    const target = path.join(dir, relativeLocation(name, 'font asset'));
    if (!name.endsWith(ext) || !fs.lstatSync(target).isFile() || !isWithin(fs.realpathSync(dir), fs.realpathSync(target))) {
      throw new Error('Expected a local ' + ext + ' font asset inside the configuration directory');
    }
    return target;
  };
  const fallbackFonts = records(raw.fallbackFonts ?? [], 'fallbackFonts').map(font => ({
    file: asset(font.file, '.ttf'), license: asset(font.license, '.txt'),
  }));
  const stage = path.resolve(out || process.env.PUBLISHER_STAGE || (raw.stage ? path.resolve(path.dirname(file), raw.stage) : defaultStage(file)));
  return {
    file, root, source, destination, collections, language, direction, settingsKey, mathBreaks, stage,
    profile, companions, chapterLinks, fallbackFonts,
    requiredEngines: [...new Set(required)],
    author: raw.author == null ? '' : text(raw.author, 'author'),
    attribution: raw.attribution == null ? '' : text(raw.attribution, 'attribution'),
    headingPattern: raw.heading ? new RegExp(text(raw.heading, 'heading'), 'u') : null,
    pilot: new Set(list(raw.pilot ?? [], 'pilot').map(name => text(name, 'pilot entry'))),
  };
}
