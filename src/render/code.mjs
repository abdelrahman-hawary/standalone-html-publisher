// Code listings: Shiki highlighting at build time. The listing keeps every character of the
// source; tokens name a role (`--syntax-*`) that each reader theme colors in theme.mjs.
import { createHighlighter } from 'shiki';
import { escapeHtml } from './html.mjs';
import { icon } from './icons.mjs';

const LANGUAGE_LABELS = { java: 'Java', sql: 'SQL', json: 'JSON' };
const role = (name, ...scope) => ({ scope, settings: { foreground: `var(--syntax-${name})` } });
const THEME = {
  name: 'reader',
  type: 'dark',
  settings: [
    { settings: { foreground: 'var(--syntax-text)', background: 'transparent' } },
    role('punctuation', 'punctuation', 'meta.brace'),
    role('comment', 'comment', 'punctuation.definition.comment'),
    role('keyword', 'keyword', 'storage', 'constant.language', 'variable.language'),
    role('punctuation', 'keyword.operator', 'storage.modifier.array', 'punctuation.bracket'),
    role('string', 'string', 'punctuation.definition.string'),
    role('number', 'constant.numeric', 'constant.character.escape'),
    role('function', 'entity.name.function', 'support.function', 'support.type.property-name', 'punctuation.support.type.property-name'),
    role('type', 'entity.name.type', 'entity.other.inherited-class', 'storage.type', 'support.type', 'support.class'),
    role('keyword', 'storage.type.primitive', 'storage.type.generic.wildcard'),
  ],
};

// Indentation columns, stored separately for soft wraps. The listing keeps the original tabs and spaces.
function indentColumns(line) {
  let column = 0;
  for (const char of line.match(/^[ \t]*/)[0]) column += char === '\t' ? 4 - column % 4 : 1;
  return column;
}
const indentStyle = (line) => {
  const column = indentColumns(line);
  return column ? `--line-indent:${column}` : '';
};
const columnsOf = (line) => [...line].reduce((n, char) => n + (char === '\t' ? 4 - n % 4 : 1), 0);

// A syntax template such as `SELECT [ALL | DISTINCT]` marks optional clauses with brackets, which the
// SQL grammar reads as a quoted identifier and leaves uncoloured. A template is tokenized with its
// brackets read as spaces, so the clauses inside are coloured as SQL; each bracket is then restored
// as an uncoloured token, and the listing keeps every original character.
const SQL_TEMPLATE = /\[(?:[^\]\n]*\||\s*[A-Z]{2,}\b)/;
const templateMask = (code, lang) => lang === 'sql' && SQL_TEMPLATE.test(code) ? code.replace(/[[\]]/g, ' ') : code;
function restoreBrackets(token, code) {
  const text = code.slice(token.offset, token.offset + token.content.length);
  const pieces = [];
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i < text.length && text[i] !== '[' && text[i] !== ']') continue;
    if (i > start) pieces.push({ ...token, content: text.slice(start, i), offset: token.offset + start });
    if (i < text.length) pieces.push({ content: text[i], offset: token.offset + i });
    start = i + 1;
  }
  return pieces;
}

/** Returns listing(code, lang) → HTML for one fenced block. */
export async function createCodeRenderer() {
  const highlighter = await createHighlighter({ themes: [THEME], langs: Object.keys(LANGUAGE_LABELS) });
  const copyIcon = icon('copy', 15);
  return function listing(code, lang) {
    const lines = code.split('\n');
    const tokenized = templateMask(code, lang);
    const body = Object.hasOwn(LANGUAGE_LABELS, lang)
      ? highlighter.codeToHtml(tokenized, {
          lang,
          theme: THEME.name,
          tabindex: false, // the reader makes a listing focusable only when it pans
          transformers: [{
            tokens(rows) {
              if (tokenized !== code) return rows.map((row) => row.flatMap((token) => restoreBrackets(token, code)));
            },
            line(node, number) {
              const indent = indentStyle(lines[number - 1]);
              if (indent) node.properties.style = indent;
            },
          }],
        })
      : `<pre class="plain"><code>${lines.map((line) => {
          const indent = indentStyle(line);
          return `<span class="line"${indent ? ` style="${indent}"` : ''}>${escapeHtml(line)}</span>`;
        }).join('\n')}</code></pre>`;
    const label = ['text', 'txt', ''].includes(lang) ? '' : LANGUAGE_LABELS[lang] || lang.toUpperCase();
    const language = label ? `<span class="code-lang">${escapeHtml(label)}</span>` : '';
    // The widest line lets the panel take the width the listing needs, no more.
    const columns = Math.max(20, ...lines.map(columnsOf));
    return [
      `<div class="code" data-lang="${escapeHtml(lang || 'text')}" style="--code-ch:${columns}" translate="no">`,
      `<div class="code-bar${label ? '' : ' bare'}">${language}`,
      `<button type="button" class="copy" data-copy aria-label="Copy code">${copyIcon}<span data-copy-label>Copy</span></button></div>`,
      `<div class="code-body">${body}</div></div>\n`,
    ].join('');
  };
}
