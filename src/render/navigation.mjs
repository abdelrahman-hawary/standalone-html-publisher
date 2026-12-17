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

// A link may name the Markdown source or, from a page that sits beside the published
// tree (a catalog), the published HTML itself. Both become the same chapter link.
function documentLink(link, { srcPath, outputs, getAnchors, sourceRoot, companionRoot, root }) {
  const href = link.attrGet('href');
  if (/^(?:[a-z][\w+.-]*:|\/)/i.test(href)) return href;
  const [, file, query, fragment] = href.match(/^([^?#]*)(\?[^#]*)?(#.*)?$/);
  let target = file ? path.resolve(path.dirname(srcPath), decodeURIComponent(file)) : srcPath;
  let result = '';
  if (file) {
    if (!outputs?.has(srcPath)) return href;
    const page = root && /\.html$/i.test(target) ? path.relative(root, target) : null;
    if (page === ENTRY && !query && !fragment) {
      link.attrSet('data-catalog', '');
      return null;
    }
    if (page) target = publishedPages(outputs).get(page) ?? target;
    if (target === srcPath && !query) return documentLinkFragment(fragment || '#top', getAnchors(target));
    let destination = outputs.get(target);
    if (destination) {
      link.attrSet('data-chapter', chapterKey(destination));
    } else {
      if (!companionRoot || /\.(?:md|markdown|html)$/i.test(target)) return href;
      if (!isWithin(sourceRoot, target)) throw new Error('Companion link outside source folder: ' + href);
      destination = path.join(companionRoot, path.relative(sourceRoot, target));
    }
    result = path.relative(path.dirname(outputs.get(srcPath)), destination)
      .split(path.sep).map(encodeURIComponent).join('/') || '.';
  }
  const hash = fragment ? documentLinkFragment(fragment, getAnchors(target)) : '';
  return result + (query ?? '') + hash;
}

function documentLinkFragment(fragment, anchors) {
  let hash = fragment;
  if (hash.length > 1) {
    const key = decodeURIComponent(hash.slice(1));
    if (anchors && !anchors.ids.has(key) && anchors.aliases.has(key)) hash = '#' + encodeURIComponent(anchors.aliases.get(key));
  }
  return hash;
}

// Anchors without href preserve the author's words even with scripts disabled.
// Only the library can activate them after matching a verified edition.
export function resolveLink(link, context) {
  const href = documentLink(link, context);
  if (href === null || link.attrGet('data-chapter')) {
    link.attrs.splice(link.attrIndex('href'), 1);
    if (href !== null) link.attrSet('data-destination', href);
  } else link.attrSet('href', href);
}
