import path from 'node:path';
import { createHash } from 'node:crypto';
import { ENTRY, isWithin } from '../config.mjs';
import { plainText } from './parser.mjs';

const reserved = ['top', 'content', 'contents', 'contents-title', 'reading-settings',
  'settings-title', 'size-label', 'viewer-title', 'publisher-notices'];

function slugify(text) {
  const slug = (form, separators) => text.normalize(form).replace(/\p{M}+/gu, '').toLowerCase()
    .replace(separators, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  const latin = slug('NFKD', /[^a-z0-9]+/g);
  return (/[a-z]/.test(latin) && latin) || slug('NFC', /[^\p{L}\p{N}]+/gu) || 'section';
}

// Allocate IDs before embellishing headings. Retain explicit page anchors and recognize
// both the publisher's historically short IDs and long punctuation-free Markdown links.
export function outline(tokens, env) {
  const ids = new Set(reserved);
  const aliases = new Map();
  for (const token of tokens) {
    for (const child of token.children ?? []) {
      if (child.type === 'anchor') {
        if (ids.has(child.meta)) throw new Error('Duplicate or reserved page anchor: ' + child.meta);
        ids.add(child.meta);
      }
    }
  }
  const first = tokens.findIndex(t => t.type === 'heading_open' && t.tag === 'h1' && !t.level);
  if (first >= 0) {
    const title = tokens[first + 1];
    env.heading = plainText(title).trim();
    env.title = title.children.filter(child => !['link_open', 'link_close'].includes(child.type));
    if (env.title.some(child => child.type === 'image')) {
      throw new Error('Place the cover image before or after the document title');
    }
    tokens.splice(first, 3);
  }
  env.heading ||= path.parse(env.srcPath).name;
  const register = (label, id) => {
    const github = label.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    if (github && !aliases.has(github)) aliases.set(github, id);
  };
  register(env.heading, 'top');
  for (const [i, t] of tokens.entries()) {
    if (t.type === 'heading_close' && t.tag === 'h1') t.tag = 'h2';
    if (t.type !== 'heading_open') continue;
    if (t.tag === 'h1') t.tag = 'h2';
    const label = plainText(tokens[i + 1]);
    const slug = slugify(label);
    const base = /^(fig|mmd)-\d+(?:-|$)/.test(slug) ? 'section-' + slug : slug;
    let id = base;
    for (let n = 2; ids.has(id); n++) id = base + '-' + n;
    ids.add(id);
    t.attrSet('id', id);
    register(label, id);
    if (t.tag === 'h2' && tokens[i + 1].children.some(child => child.type === 'math_inline')) {
      t.attrSet('data-section-title', label);
    }
  }
  env.anchors = { ids, aliases };
}

// The optional library matches selected, verified editions even when files were renamed.
// Match opaque keys inside the verified pages. The standalone reader needs no lookup.
export const chapterKey = file => createHash('sha256').update(file.split(path.sep).join('/')).digest('hex');

const published = new WeakMap();
const publishedPages = (outputs) => {
  if (!published.has(outputs)) published.set(outputs, new Map(Array.from(outputs, ([source, page]) => [page, source])));
  return published.get(outputs);
};

const encodePath = name => name.split(path.sep).map(encodeURIComponent).join('/');
const relativeHref = (from, to) => encodePath(path.relative(path.dirname(from), to)) || '.';

function markCompanion(link, destination, suffix) {
  if (isWithin('.', destination)) link.attrSet('data-companion', (encodePath(destination) || '.') + suffix);
}

// The library opens a document in a frame with a different base URL. Give companion
// links a path from the collection root, keeping the standalone href relative.
function companionHref(link, output, destination, suffix) {
  markCompanion(link, destination, suffix);
  return relativeHref(output, destination) + suffix;
}

function documentLink(link, { srcPath, outputs, getAnchors, sourceRoot, companionRoot, root, sourceLinks }) {
  const href = link.attrGet('href');
  if (/^(?:[a-z][\w+.-]*:|\/)/i.test(href)) return href;
  const [, file, query = '', fragment = ''] = href.match(/^([^?#]*)(\?[^#]*)?(#.*)?$/);
  if (!file) return query + documentLinkFragment(fragment, getAnchors(srcPath));
  const output = outputs?.get(srcPath);
  if (!output) return href;
  const local = decodeURIComponent(file);
  const target = path.resolve(path.dirname(srcPath), local);
  const relative = root && path.relative(root, target);
  const outputTarget = path.join(path.dirname(output), local);
  if ((relative === ENTRY || outputTarget === ENTRY) && !query && !fragment) {
    link.attrSet('data-catalog', '');
    return relativeHref(output, ENTRY);
  }
  if (sourceLinks && relative && outputs.has(target)) {
    link.attrSet('data-source-link', '');
    return companionHref(link, output, relative, query + fragment);
  }
  const pages = /\.html$/i.test(target) ? publishedPages(outputs) : null;
  const source = pages?.get(relative) ?? pages?.get(outputTarget) ?? target;
  if (source === srcPath && !query) return documentLinkFragment(fragment || '#top', getAnchors(source));
  const destination = outputs.get(source);
  if (destination) {
    link.attrSet('data-chapter', chapterKey(destination));
    const hash = fragment.length > 1 ? documentLinkFragment(fragment, getAnchors(source)) : fragment;
    return relativeHref(output, destination) + query + hash;
  }
  if (companionRoot && !/\.(?:md|markdown|html)$/i.test(target)) {
    if (!isWithin(sourceRoot, target)) throw new Error('Companion link outside source folder: ' + href);
    return companionHref(link, output, path.join(companionRoot, path.relative(sourceRoot, target)), query + fragment);
  }
  // With relative companions the author writes paths from the output directory.
  markCompanion(link, outputTarget, query + fragment);
  return href;
}

function documentLinkFragment(fragment, anchors) {
  let hash = fragment;
  if (hash.length > 1) {
    const key = decodeURIComponent(hash.slice(1));
    if (anchors && !anchors.ids.has(key) && anchors.aliases.has(key)) hash = '#' + encodeURIComponent(anchors.aliases.get(key));
  }
  return hash;
}

// A standalone reader can follow relative links when the collection is installed
// alongside it. Library-only links keep their labels and let the picker resolve them.
export function resolveLink(link, context) {
  const href = documentLink(link, context);
  const chapter = link.attrGet('data-chapter') !== null;
  const catalog = link.attrGet('data-catalog') !== null;
  if ((chapter || catalog) && context.chapterLinks !== 'relative') {
    link.attrs.splice(link.attrIndex('href'), 1);
    if (chapter) link.attrSet('data-destination', href);
  } else link.attrSet('href', href);
}
