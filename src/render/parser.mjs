// Both the renderer and the fidelity check need the same Markdown dialect.
// No general HTML parser: only these literal, attribute-free forms and empty anchors.
import MarkdownIt from 'markdown-it';
import { installMath } from './math.mjs';

export const fenceLanguage = (token) => token.info.trim().toLowerCase().split(/\s+/, 1)[0];
export const plainText = (inline) => (inline?.children || []).map(c =>
  c.type === 'softbreak' || c.type === 'hardbreak' ? ' ' : c.type === 'html_inline' ? '' : c.content || '').join('');

function typography(state, silent) {
  if (state.src[state.pos] !== '<') return false;
  const match = /^(?:<\/?(?:kbd|sub|sup)>|<br\s*\/?>|<span id="([\w][\w.:-]*)"><\/span>)/i.exec(state.src.slice(state.pos));
  if (!match) return false;
  if (!silent) {
    const token = state.push(match[1] ? 'anchor' : 'html_inline', '', 0);
    if (match[1]) token.meta = match[1];
    else token.content = match[0];
  }
  state.pos += match[0].length;
  return true;
}

// Identify definitions in block context so code examples remain literal. Keep notes in
// the position the author chose and let markdown-it parse the text of each note.
function definition(state, start, end, silent) {
  if (state.sCount[start] - state.blkIndent >= 4) return false;
  const line = state.src.slice(state.bMarks[start] + state.tShift[start], state.eMarks[start]);
  const found = /^\[\^([\w-]+)\]:\s*(.*)$/.exec(line);
  if (!found) return false;
  if (silent) return true;
  const notes = state.env.notes ??= new Map();
  const key = found[1];
  if (notes.has(key)) throw new Error('Duplicate footnote: ' + key);
  notes.set(key, 0);
  let next = start + 1;
  while (next < end && state.sCount[next] >= state.blkIndent + 4) next++;
  const open = state.push('paragraph_open', 'p', 1);
  open.map = [start, next];
  open.attrSet('id', 'fn-' + key);
  open.attrSet('class', 'footnote');
  const label = state.push('note_label', '', 0);
  label.content = key;
  const body = state.push('inline', '', 0);
  body.content = (found[2] + '\n' + state.getLines(start + 1, next, state.blkIndent + 4, false)).trim();
  body.map = open.map;
  body.children = [];
  state.push('paragraph_close', 'p', -1);
  state.line = next;
  return true;
}

function noteLink(state, silent) {
  if (state.src[state.pos] !== '[' || state.linkLevel) return false;
  const key = /^\[\^([\w-]+)\]/.exec(state.src.slice(state.pos))?.[1];
  if (!key || !state.env.notes?.has(key)) return false;
  if (!silent) {
    const token = state.push('note_ref', '', 0);
    token.content = key;
    token.meta = state.env.notes.get(key) + 1;
    state.env.notes.set(key, token.meta);
  }
  state.pos += key.length + 3;
  return true;
}

export function markdownParser(mathBreaks) {
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
  installMath(md, mathBreaks);
  md.inline.ruler.before('html_inline', 'typography', typography);
  md.inline.ruler.before('link', 'note_link', noteLink);
  md.block.ruler.before('reference', 'note', definition, { alt: ['paragraph', 'reference'] });
  md.renderer.rules.anchor = (tokens, i) => '<span id="' + tokens[i].meta + '"></span>';
  md.renderer.rules.note_ref = (tokens, i) => {
    const { content: key, meta } = tokens[i];
    return '<sup><a id="ref-' + key + '-' + meta + '" href="#fn-' + key + '" role="doc-noteref">' + key + '</a></sup>';
  };
  md.renderer.rules.note_label = (tokens, i, options, env) => {
    const key = tokens[i].content;
    if (!env.notes.get(key)) return '<sup>' + key + '</sup> ';
    return '<a href="#ref-' + key + '-1" role="doc-backlink" aria-label="Back to reference ' + key + '">' + key + '</a> ';
  };
  md.core.ruler.after('inline', 'tasks', state => {
    const tokens = state.tokens;
    for (let i = 2; i < tokens.length; i++) {
      if (tokens[i - 2].type !== 'list_item_open' || tokens[i - 1].type !== 'paragraph_open') continue;
      const first = tokens[i].children?.[0];
      const mark = first?.type === 'text' && /^\[([ xX])\]\s+/.exec(first.content);
      if (!mark) continue;
      first.content = first.content.slice(mark[0].length);
      const box = new state.Token('html_inline', '', 0);
      box.content = '<input type="checkbox" disabled' + (mark[1] === ' ' ? '' : ' checked') + ' aria-label="Task"> ';
      tokens[i].children.unshift(box);
      tokens[i - 2].attrJoin('class', 'task');
    }
  });
  return md;
}
