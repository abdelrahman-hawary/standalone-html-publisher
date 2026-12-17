// Code listings: Shiki highlighting at build time. The listing keeps every character of the
// source; tokens name a role (`--syntax-*`) that each reader theme colors in theme.mjs.
import { createHighlighter } from 'shiki';
import { escapeHtml } from './html.mjs';
import { icon } from './icons.mjs';

const LANGUAGE_LABELS = {
  java: 'Java', sql: 'SQL', json: 'JSON', javascript: 'JavaScript', typescript: 'TypeScript',
  python: 'Python', html: 'HTML', css: 'CSS', bash: 'Bash', cpp: 'C++', c: 'C', yaml: 'YAML',
};
const aliases = new Map(Object.entries({ js: 'javascript', ts: 'typescript', py: 'python', sh: 'bash', shell: 'bash', 'c++': 'cpp', yml: 'yaml' }));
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
  const highlighter = await createHighlighter({ themes: [THEME], langs: [] });
  const copyIcon = icon('copy', 15);
  return async function listing(code, lang) {
    lang = aliases.get(lang) ?? lang;
    const highlight = Object.hasOwn(LANGUAGE_LABELS, lang);
    if (highlight && !highlighter.getLoadedLanguages().includes(lang)) await highlighter.loadLanguage(lang);
    const lines = code.split('\n');
    const tokenized = templateMask(code, lang);
    const body = highlight
      ? highlighter.codeToHtml(tokenized, {
          lang,
          theme: THEME.name,
          // A wall-clock cutoff can silently drop tokens on a busy build host.
          // Bound the input instead. Oversized lines retain their original text.
          tokenizeTimeLimit: 0,
          tokenizeMaxLineLength: 16384,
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
    const label = ['text', 'txt', ''].includes(lang) ? '' : highlight ? LANGUAGE_LABELS[lang] : lang.toUpperCase();
    const language = label ? `<span class="code-lang">${escapeHtml(label)}</span>` : '';
    // The widest line lets the panel take the width the listing needs, no more.
    const columns = lines.reduce((max, line) => Math.max(max, columnsOf(line)), 20);
    return [
      `<div class="code" data-lang="${escapeHtml(lang || 'text')}" style="--code-ch:${columns}" translate="no">`,
      `<div class="code-bar${label ? '' : ' bare'}">${language}`,
      `<button type="button" class="copy" data-copy aria-label="Copy code">${copyIcon}<span data-copy-label>Copy</span></button></div>`,
      `<div class="code-body">${body}</div></div>\n`,
    ].join('');
  };
}
