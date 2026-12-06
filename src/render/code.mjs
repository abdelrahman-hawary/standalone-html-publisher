// Code listings: Shiki highlighting at build time with themes for both reading modes. The listing
// keeps every character of the source; tokens only change lightness until they reach 4.5:1.
import { createHighlighter } from 'shiki';
import { escapeHtml } from './html.mjs';
import { readable } from './theme.mjs';

const HIGHLIGHTED = new Set(['java', 'sql', 'json']);
const LANGUAGE_LABELS = { java: 'Java', sql: 'SQL', json: 'JSON' };
const THEMES = { light: 'github-light', dark: 'tokyo-night' };
const COPY_ICON = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false"><rect x="5.25" y="5.25" width="8" height="8.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.75 3.6V3.4a1.15 1.15 0 0 0-1.15-1.15H3.4A1.15 1.15 0 0 0 2.25 3.4v6.2a1.15 1.15 0 0 0 1.15 1.15h.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';

function readableTokens(html, surface) {
  return html.replace(/--shiki-(light|dark):(#[0-9A-Fa-f]{6})(?![0-9A-Fa-f])/g, (_m, mode, color) =>
    `--shiki-${mode}:${readable(color.toUpperCase(), surface[mode], 4.6)}`);
}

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

/** Returns listing(code, lang, surface) → HTML for one fenced block. */
export async function createCodeRenderer() {
  const highlighter = await createHighlighter({ themes: Object.values(THEMES), langs: [...HIGHLIGHTED] });
  return function listing(code, lang, surface) {
    const lines = code.split('\n');
    const tokenized = templateMask(code, lang);
    const body = HIGHLIGHTED.has(lang)
      ? readableTokens(
          highlighter.codeToHtml(tokenized, {
            lang, themes: THEMES, defaultColor: false,
            transformers: [{ tokens(rows) {
              if (tokenized !== code) return rows.map((row) => row.flatMap((token) => restoreBrackets(token, code)));
            }, line(node, number) {
              const indent = indentStyle(lines[number - 1]);
              if (indent) node.properties.style = indent;
            } }],
          }),
          surface,
        )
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
      `<button type="button" class="copy" data-copy aria-label="Copy code">${COPY_ICON}<span data-copy-label>Copy</span></button></div>`,
      `<div class="code-body">${body}</div></div>\n`,
    ].join('');
  };
}
