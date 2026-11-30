import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_ACCENT = { light: '#1F4FCC', dark: '#8FB0FF' };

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

const list = (value, label) => {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  return value;
};

export function loadConfig({ config, library } = {}) {
  const workspaceConfig = path.resolve('publisher.json');
  const userConfig = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'standalone-html-publisher', 'publisher.json');
  const file = path.resolve(config || process.env.PUBLISHER_CONFIG || (fs.existsSync(workspaceConfig) ? workspaceConfig : userConfig));
  if (!fs.existsSync(file)) throw new Error('Configuration file missing. Use --config FILE or create publisher.json.');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const root = path.resolve(path.dirname(file), library || process.env.PUBLISHER_LIBRARY_ROOT || raw.root || '.');
  const source = relativeLocation(raw.source || 'content', 'source');
  const destination = relativeLocation(raw.destination || 'published', 'destination');
  const collections = list(raw.collections ?? [{}], 'collections').map((entry) => {
    const code = text(entry.code ?? 'DOCS', 'collection code');
    const title = text(entry.title ?? 'Documents', 'collection title');
    const directory = relativeLocation(entry.directory ?? '', 'collection directory', { empty: true });
    const accent = entry.accent ?? DEFAULT_ACCENT;
    for (const mode of ['light', 'dark']) {
      if (!/^#[\dA-F]{6}$/i.test(accent[mode])) throw new Error(`${code} ${mode} accent must be a six-digit hex color`);
    }
    const rules = list(entry.rules ?? [], 'collection rules').map((rule) => ({
      pattern: new RegExp(text(rule.match, 'rule match'), 'u'),
      folder: rule.folder ?? '',
      name: rule.name == null ? null : text(rule.name, 'rule name'),
      label: rule.label == null ? null : text(rule.label, 'rule label'),
    }));
    return { code, title, directory, accent, rules };
  });
  if (!collections.length || new Set(collections.map(c => c.code.toLowerCase())).size !== collections.length) {
    throw new Error('Provide one or more collections with unique codes');
  }
  const sources = collections.map(c => path.join(root, c.directory, source));
  const destinations = collections.map(c => path.join(root, c.directory, destination));
  if (new Set(sources).size !== sources.length || destinations.some(to => sources.some(from => isWithin(from, to) || isWithin(to, from)))) {
    throw new Error('Source directories must be distinct and must not overlap publication directories');
  }
  const mathBreaks = Object.fromEntries(['display', 'inline'].map(kind => [
    kind,
    list(raw.mathBreaks?.[kind] ?? [], `mathBreaks.${kind}`).map(({ from, to }) => ({
      from: text(from, 'math breakpoint source'),
      to: text(to, 'math breakpoint replacement'),
    })),
  ]));
  const language = raw.language ?? 'en';
  if (!/^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i.test(language)) throw new Error('Set language to a BCP 47 language tag');
  const settingsKey = raw.settingsKey ?? 'standalone-html-publisher';
  if (!/^[\w-]+$/.test(settingsKey)) throw new Error('Set settingsKey to letters, digits, hyphens, or underscores');
  return {
    root, source, destination, collections, language, settingsKey, mathBreaks,
    author: raw.author == null ? '' : text(raw.author, 'author'),
    attribution: raw.attribution == null ? '' : text(raw.attribution, 'attribution'),
    headingPattern: raw.heading ? new RegExp(text(raw.heading, 'heading'), 'u') : null,
    pilot: new Set(list(raw.pilot ?? [], 'pilot').map(name => text(name, 'pilot entry'))),
  };
}
