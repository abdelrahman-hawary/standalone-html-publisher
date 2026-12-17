// Mathematics: $…$ and $$…$$ parsing for markdown-it, rendered by KaTeX at build time. The MathML
// annotation always carries the source TeX, even where a configured layout break was applied.
import katex from 'katex';
import { escapeHtml } from './html.mjs';

// KaTeX may break a line between any two top-level boxes after a relation or operator. A break
// inside an open parenthesis or bracket, as in "(x > ⏎ 0, n ≠ −1)", splits a side condition, so
// consecutive boxes are joined while a bracket is open.
function keepBracketsTogether(html) {
  const start = html.indexOf('<span class="katex-html"');
  if (start < 0) return html;
  const bodyStart = html.indexOf('>', start) + 1;
  const children = [];
  let depth = 0;
  let from = bodyStart;
  let i = bodyStart;
  for (; i < html.length; i++) {
    if (html.startsWith('<span', i)) {
      if (depth === 0) from = i;
      depth++;
    } else if (html.startsWith('</span>', i)) {
      if (depth === 0) break;
      depth--;
      if (depth === 0) children.push(html.slice(from, i + 7));
      i += 6;
    }
  }
  const visible = (h) => h.replace(/<span class="katex-mathml">[\s\S]*?<\/span>/, '').replace(/<[^>]+>/g, '');
  const out = [];
  let group = [];
  let open = 0;
  for (const child of children) {
    group.push(child);
    for (const ch of visible(child)) {
      if ('([{⟨'.includes(ch)) open++;
      else if (')]}⟩'.includes(ch)) open = Math.max(0, open - 1);
    }
    if (open === 0) {
      out.push(group.length > 1 ? `<span class="nobreak">${group.join('')}</span>` : group[0]);
      group = [];
    }
  }
  if (group.length) out.push(group.length > 1 ? `<span class="nobreak">${group.join('')}</span>` : group[0]);
  return html.slice(0, bodyStart) + out.join('') + html.slice(i);
}

function isEscaped(src, pos) {
  let n = 0;
  for (let i = pos - 1; i >= 0 && src.charCodeAt(i) === 0x5c; i--) n++;
  return n % 2 === 1;
}

// $$ … $$ display math, single- or multi-line; runs before indented code and paragraphs.
function mathBlockRule(state, startLine, endLine, silent) {
  const startPos = state.bMarks[startLine] + state.tShift[startLine];
  const maxPos = state.eMarks[startLine];
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  if (startPos + 2 > maxPos || state.src.slice(startPos, startPos + 2) !== '$$') return false;

  const firstRest = state.src.slice(startPos + 2, maxPos);
  if (firstRest.trim().endsWith('$$') && firstRest.trim().length > 2) {
    if (silent) return true;
    state.line = startLine + 1;
    const token = state.push('math_block', 'math', 0);
    token.block = true;
    token.content = firstRest.trim().slice(0, -2).trim();
    token.map = [startLine, state.line];
    return true;
  }

  let next = startLine;
  let closed = false;
  let lastContent = '';
  while (next + 1 < endLine) {
    next++;
    const lineStart = state.bMarks[next] + state.tShift[next];
    const lineMax = state.eMarks[next];
    if (lineStart < lineMax && state.sCount[next] < state.blkIndent) break;
    const raw = state.src.slice(state.bMarks[next], lineMax);
    const trimmed = raw.trim();
    if (trimmed === '$$') {
      closed = true;
      break;
    }
    if (trimmed.endsWith('$$')) {
      lastContent = raw.slice(0, raw.lastIndexOf('$$'));
      closed = true;
      break;
    }
  }
  if (!closed) return false;
  if (silent) return true;

  const lines = [];
  if (firstRest.trim()) lines.push(firstRest);
  for (let ln = startLine + 1; ln < next; ln++) lines.push(state.src.slice(state.bMarks[ln], state.eMarks[ln]));
  if (lastContent.trim()) lines.push(lastContent);
  state.line = next + 1;
  const token = state.push('math_block', 'math', 0);
  token.block = true;
  token.content = lines.join('\n').trim();
  token.map = [startLine, state.line];
  return true;
}

// $ … $ inline math; runs after code spans (which win) and before emphasis and links.
function mathInlineRule(state, silent) {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x24 || isEscaped(state.src, start)) return false;
  if (start + 1 >= state.posMax || state.src.charCodeAt(start + 1) === 0x24) return false;
  if (/\s/.test(state.src.charAt(start + 1))) return false;

  let pos = start + 1;
  let end = -1;
  while (pos < state.posMax) {
    if (state.src.charCodeAt(pos) === 0x24 && !isEscaped(state.src, pos)) {
      if (pos + 1 < state.posMax && state.src.charCodeAt(pos + 1) === 0x24) {
        pos += 2;
        continue;
      }
      // A dollar before a price or following whitespace starts a new candidate.
      // Never consume the opening delimiter of a later expression to close this one.
      if (/\s/.test(state.src.charAt(pos - 1)) || /\d/.test(state.src.charAt(pos + 1))) return false;
      end = pos;
      break;
    }
    pos++;
  }
  if (end === -1 || end === start + 1) return false;
  if (!silent) {
    const token = state.push('math_inline', 'math', 0);
    token.markup = '$';
    token.content = state.src.slice(start + 1, end);
  }
  state.pos = end + 1;
  return true;
}

// MathML Core represents bold variables with mathematical alphanumeric symbols.
// Only change the semantic identifiers. KaTeX's visible HTML and TeX stay intact.
function boldIdentifier(_match, letters) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const text = letters.replace(/[A-Za-z]/g, letter => String.fromCodePoint(0x1d400 + alphabet.indexOf(letter)));
  return `<mi>${text}</mi>`;
}

/** Install the math syntax and renderers. `mathBreaks` holds literal TeX layout substitutions. */
export function installMath(md, mathBreaks = { display: [], inline: [] }) {
  md.block.ruler.before('code', 'math_block', mathBlockRule, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
  md.inline.ruler.after('backticks', 'math_inline', mathInlineRule);
  const tex = (content) => katex
    .renderToString(content, { displayMode: false, throwOnError: true, strict: false })
    .replace(/<mi mathvariant="bold">([A-Za-z]+)<\/mi>/g, boldIdentifier)
    // KaTeX can emit an operator name and ApplyFunction as separate children.
    // Group them into one subscript so the MathML has the required two operands.
    .replace(/(<msub><mi>[^<]+<\/mi>)(<mi>[^<]+<\/mi><mo>⁡<\/mo>)(<\/msub>)/g, '$1<mrow>$2</mrow>$3');
  const withSourceTex = (html, source) => html.replace(
    /(<annotation encoding="application\/x-tex">)[\s\S]*?(<\/annotation>)/,
    (_match, open, close) => open + escapeHtml(source) + close,
  );
  const layoutFor = (source, kind) => mathBreaks[kind].reduce(
    (layout, { from, to }) => layout.replace(from, () => to), source,
  );
  // Display math is typeset in display style but in KaTeX's inline mode, which may break the
  // line after a top-level relation or operator when the column is too narrow. The MathML keeps
  // the source TeX and is marked as display math.
  md.renderer.rules.math_block = (tokens, idx, _o, env) => {
    env.hasMath = true;
    const source = tokens[idx].content;
    const layout = layoutFor(source, 'display');
    const html = withSourceTex(keepBracketsTogether(tex(`\\displaystyle ${layout}`)), source)
      .replace('<math xmlns="http://www.w3.org/1998/Math/MathML">', '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">');
    return `<div class="math" translate="no">${html}</div>\n`;
  };
  md.renderer.rules.math_inline = (tokens, idx, _o, env) => {
    env.hasMath = true;
    const source = tokens[idx].content;
    const short = source.length <= 28 ? ' nowrap' : '';
    const layout = layoutFor(source, 'inline');
    const html = tex(layout);
    return (layout === source ? html : withSourceTex(html, source))
      .replace(/^<span class="katex"/, `<span class="katex${short}" translate="no"`);
  };
}
