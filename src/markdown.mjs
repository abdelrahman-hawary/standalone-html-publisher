// Markdown → HTML body: markdown-it with KaTeX math, Shiki highlighting, embedded figures,
// and light semantic markup for multiple-choice options and answer/solution blocks.
import path from 'node:path';
import MarkdownIt from 'markdown-it';
import katex from 'katex';
import { createHighlighter } from 'shiki';
import { escapeHtml, renderImage, svgFigure } from './figures.mjs';
import { mix, readable } from './palette.mjs';

const HIGHLIGHTED = new Set(['java', 'sql', 'json']);

// Shiki's GitHub themes assume their own backgrounds; on the document's code surface some tokens
// fall below AA. Each token keeps its hue and only moves in lightness until it reads at 4.5:1.
function readableTokens(html, surface) {
  return html.replace(/--shiki-(light|dark):(#[0-9A-Fa-f]{6})(?![0-9A-Fa-f])/g, (_m, mode, color) =>
    `--shiki-${mode}:${readable(color.toUpperCase(), surface[mode], 4.5)}`);
}
const LANGUAGE_LABELS = { java: 'Java', sql: 'SQL', json: 'JSON' };
const ANSWER_LABEL = /^(Answer|Solution)s?(?:\s*(?:\([^)]*\)|[—–-]\s+.+))?:?$/i;
const CORRECT_MARK = /\s*✓\s*$/;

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
      if (!/\s/.test(state.src.charAt(pos - 1))) {
        end = pos;
        break;
      }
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

const plainText = (inline) => (inline?.children || []).map((c) => c.type === 'softbreak' ? ' ' : c.content || '').join('');
const hasArabic = (text) => /\p{Script=Arabic}/u.test(text);
const startsInArabic = (text) => hasArabic(text.match(/\p{L}/u)?.[0] || '');

// "Q01 — …" headings and bold question stems ("**Q01. …**", "**1. …**") get a styled number.
const QUESTION_RE = /^(Q\d{1,3})(?=[\s.:—–-])/;
const NUMBERED_RE = /^(\d{1,3}\.)(?=\s)/;
// Section headings such as "1. Java Type Casting" or "01. Formula": the number hangs in the margin.
const SECTION_RE = /^(\d{1,2}\.)(?=\s)/;

/** The whole paragraph is one bold run (it may contain inline math). */
function isBoldOnly(kids) {
  const k = kids.filter((c) => !(c.type === 'text' && !c.content.trim()) && c.type !== 'softbreak');
  return k[0]?.type === 'strong_open' && k.at(-1)?.type === 'strong_close' && k.filter((c) => c.type === 'strong_open').length === 1;
}

function markQuestionNumber(state, inline, pattern, cls = 'qnum') {
  const kids = inline.children || [];
  const i = kids.findIndex((c) => c.type === 'text' && c.content !== '');
  const m = i > -1 && kids[i].content.match(pattern);
  if (!m) return false;
  const open = new state.Token('html_inline', '', 0);
  open.content = `<span class="${cls}">`;
  const num = new state.Token('text', '', 0);
  num.content = m[1];
  const close = new state.Token('html_inline', '', 0);
  close.content = '</span>';
  let rest = kids[i].content.slice(m[1].length);
  // "Q1. Text": the full stop belongs with the number.
  if (rest.startsWith('.')) {
    num.content += '.';
    rest = rest.slice(1);
  }
  const added = [open, num, close];
  // The separator after the number (" — ", ": ", " ") is kept as text but marked, so a number
  // hung in the margin does not leave a dash or a space at the start of the line.
  const sep = rest.match(/^(?:\s*[—–:]\s+|\s+)/);
  if (sep) {
    const so = new state.Token('html_inline', '', 0);
    so.content = '<span class="qsep">';
    const st = new state.Token('text', '', 0);
    st.content = sep[0];
    const sc = new state.Token('html_inline', '', 0);
    sc.content = '</span>';
    added.push(so, st, sc);
    rest = rest.slice(sep[0].length);
  }
  kids[i].content = rest;
  kids.splice(i, 0, ...added);
  return true;
}

function slugify(text) {
  return (
    text
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'section'
  );
}

// Core rule: lift the H1 into the document header, give figures and sections their own
// tokens, and mark multiple-choice lists and answer/solution paragraphs.
function enrich(state) {
  const tokens = state.tokens;
  if (tokens[0]?.type === 'heading_open' && tokens[0].tag === 'h1' && tokens[2]?.type === 'heading_close') {
    state.env.heading = plainText(tokens[1]).trim();
    tokens.splice(0, 3);
  }
  if (tokens.some((t) => t.type === 'heading_open' && t.tag === 'h1')) {
    throw new Error(`More than one H1 in ${state.env.srcPath}`);
  }

  const slugs = new Set(['content', 'toc-title', 'viewer-title']);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];

    if (t.type === 'heading_open' && (t.tag === 'h2' || t.tag === 'h3')) {
      const label = plainText(tokens[i + 1]);
      const slug = slugify(label);
      const base = /^(fig|mmd)-\d+(?:-|$)/.test(slug) ? `section-${slug}` : slug;
      let id = base;
      for (let n = 2; slugs.has(id); n++) id = `${base}-${n}`;
      slugs.add(id);
      t.attrSet('id', id);
      if (t.tag === 'h2' && tokens[i + 1].children.some((child) => child.type === 'math_inline')) {
        t.attrSet('data-section-title', label);
      }
    }
    if (t.type === 'heading_open' || t.type === 'paragraph_open') {
      if (startsInArabic(plainText(tokens[i + 1])) && !t.hidden) {
        t.attrSet('lang', 'ar');
        t.attrSet('dir', 'rtl');
      }
    }
    if (t.type === 'heading_open' && (t.tag === 'h3' || t.tag === 'h4')) markQuestionNumber(state, tokens[i + 1], QUESTION_RE);
    if (t.type === 'heading_open' && t.tag === 'h2') markQuestionNumber(state, tokens[i + 1], SECTION_RE, 'hnum');

    if (t.type === 'paragraph_open' && tokens[i + 1]?.type === 'inline' && tokens[i + 2]?.type === 'paragraph_close') {
      const kids = tokens[i + 1].children.filter((c) => c.type !== 'softbreak' && !(c.type === 'text' && !c.content.trim()));
      if (kids.length === 1 && kids[0].type === 'image') {
        const fig = new state.Token('figure', '', 0);
        fig.meta = { src: kids[0].attrGet('src') || '', alt: plainText(kids[0]) || kids[0].content || '' };
        tokens.splice(i, 3, fig);
        continue;
      }
    }

    if (t.type === 'bullet_list_open') markChoices(state, i);

    if (t.type === 'paragraph_open' && tokens[i + 1]?.type === 'inline') {
      // markdown-it emits empty text tokens around emphasis; they carry no content.
      const kids = (tokens[i + 1].children || []).filter((c) => !(c.type === 'text' && c.content === ''));
      if (kids.length >= 3 && kids[0].type === 'strong_open' && kids[1].type === 'text') {
        // "**Answer:** B" is an answer; "**Solution**" alone labels the worked steps that follow.
        const label = kids[1].content.trim();
        const kind = label.match(ANSWER_LABEL)?.[1].toLowerCase();
        const hasBody = kids.slice(3).some((c) => c.type !== 'softbreak' && !(c.type === 'text' && !c.content.trim()));
        const inlineAnswer = hasBody && (label.endsWith(':') || /^\s*[:·]/.test(kids[3]?.content));
        if (kind && !t.hidden && (!hasBody || inlineAnswer)) {
          t.attrJoin('class', hasBody ? kind : `${kind}-label`);
        } else if (isBoldOnly(kids) && markQuestionNumber(state, tokens[i + 1], QUESTION_RE)) {
          t.attrJoin('class', 'question');
        }
      }
    }
  }
  for (let i = 0; i < tokens.length; i++) {
    const paragraph = tokens[i];
    const inline = tokens[i + 1];
    if (paragraph.type !== 'paragraph_open' || paragraph.hidden || inline?.type !== 'inline') continue;
    const stem = plainText(inline).trim();
    if (!NUMBERED_RE.test(stem) || !isBoldOnly(inline.children)) continue;
    const next = classOf(tokens[i + 3]);
    // Numbered steps inside a worked solution are prose. A question mark or an
    // immediately following option or answer block identifies a numbered question.
    if (stem.endsWith('?') || /\b(choices|answer|answer-label|solution|solution-label)\b/.test(next)) {
      markQuestionNumber(state, inline, NUMBERED_RE);
      paragraph.attrJoin('class', 'question');
    }
  }
  wrapReveals(state);
}

const classOf = (t) => t?.attrGet?.('class') || '';
const isStop = (t) =>
  t.type === 'heading_open' ||
  t.type === 'hr' ||
  (t.type === 'paragraph_open' && /\b(question|answer|answer-label|solution|solution-label)\b/.test(classOf(t)));

// Answers and worked solutions sit in native <details> so a reader can hide them to test
// themselves. They are open by default; the summary is interface text, shown only in that mode.
function wrapReveals(state) {
  const tokens = state.tokens;
  const ranges = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const cls = classOf(t);
    if (t.type !== 'paragraph_open' || !/\b(answer|answer-label|solution|solution-label)\b/.test(cls)) continue;
    let end = i + 3; // paragraph_open, inline, paragraph_close
    if (/-label\b/.test(cls)) {
      while (end < tokens.length && tokens[end].level >= t.level && !(tokens[end].level === t.level && isStop(tokens[end]))) end++;
      if (end === i + 3) {
        t.attrs = t.attrs.filter(([name]) => name !== 'class');
        continue;
      }
    }
    ranges.push([i, end, /^answer/.test(cls) ? 'answer' : 'solution']);
    i = end - 1;
  }
  for (const [start, end, kind] of ranges.reverse()) {
    const open = new state.Token('html_block', '', 0);
    open.content = `<details class="reveal" data-reveal="${kind}" open><summary class="reveal-toggle">Show ${kind}</summary>\n<div class="reveal-content">\n`;
    const close = new state.Token('html_block', '', 0);
    close.content = '</div>\n</details>\n';
    tokens.splice(end, 0, close);
    tokens.splice(start, 0, open);
  }
  state.env.hasAnswers ||= ranges.length > 0;
}

// A bullet list whose items all start "a) … d)", "A. … D.", True or False is a set of choices;
// an item ending in ✓ is the correct one.
const CHOICE_RE = /^([a-z][).]\s|True\b|False\b)/i;

function markChoices(state, open) {
  const tokens = state.tokens;
  const items = [];
  let depth = 1;
  for (let j = open + 1; j < tokens.length && depth > 0; j++) {
    const type = tokens[j].type;
    if (type === 'bullet_list_open' || type === 'ordered_list_open') depth++;
    else if (type === 'bullet_list_close' || type === 'ordered_list_close') depth--;
    else if (depth === 1 && type === 'list_item_open') items.push(j);
  }
  const texts = items.map((j) =>
    tokens[j + 1]?.type === 'paragraph_open' && tokens[j + 2]?.type === 'inline' ? plainText(tokens[j + 2]).trim() : '');
  let n = 0;
  while (n < texts.length && CHOICE_RE.test(texts[n])) n++;
  if (n < 2) return;
  if (n < items.length) {
    // Options followed, after a blank line, by ordinary bullets: CommonMark joins the two into
    // one list. Split it where the source leaves the blank line so the options read as choices.
    const start = tokens[items[n]].map?.[0];
    if (start === undefined || state.src.split('\n')[start - 1]?.trim() !== '' || texts.slice(n).some((s) => CHOICE_RE.test(s))) return;
    const close = new state.Token('bullet_list_close', 'ul', -1);
    const reopen = new state.Token('bullet_list_open', 'ul', 1);
    close.markup = reopen.markup = tokens[open].markup;
    close.block = reopen.block = true;
    tokens.splice(items[n], 0, close, reopen);
    items.length = n;
    texts.length = n;
  }

  tokens[open].attrJoin('class', 'choices');
  if (texts.some((x) => CORRECT_MARK.test(x))) {
    tokens[open].attrSet('data-answer', '');
    state.env.hasAnswers = true;
  }
  items.forEach((j, k) => {
    tokens[j].attrJoin('class', 'choice');
    if (!CORRECT_MARK.test(texts[k])) return;
    tokens[j].attrJoin('class', 'choice-correct');
    const inline = tokens[j + 2];
    for (let c = inline.children.length - 1; c >= 0; c--) {
      const child = inline.children[c];
      if (child.type === 'text' && CORRECT_MARK.test(child.content)) {
        child.content = child.content.replace(CORRECT_MARK, '');
        const mark = new state.Token('html_inline', '', 0);
        mark.content = ' <span class="choice-mark" title="Correct answer">✓</span>';
        inline.children.push(mark);
        break;
      }
    }
  });
}

// Store the indentation separately for soft wraps. The listing itself keeps the original tabs and spaces.
function codeIndent(line) {
  let column = 0;
  for (const char of line.match(/^[ \t]*/)[0]) column += char === '\t' ? 4 - column % 4 : 1;
  return column ? `--line-indent:${column}` : '';
}

export async function createRenderer({ figures, mathBreaks = { display: [], inline: [] } }) {
  const highlighter = await createHighlighter({ themes: ['github-light', 'github-dark-default'], langs: [...HIGHLIGHTED] });
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: false });
  md.block.ruler.before('code', 'math_block', mathBlockRule, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
  md.inline.ruler.after('backticks', 'math_inline', mathInlineRule);
  md.core.ruler.after('inline', 'enrich', enrich);
  md.renderer.rules.text = (tokens, index) => escapeHtml(tokens[index].content)
    .replace(/\p{Script=Arabic}[\p{Script=Arabic}\p{M}]*(?:[ \u00a0]+\p{Script=Arabic}[\p{Script=Arabic}\p{M}]*)*/gu,
      (run) => `<bdi lang="ar" dir="rtl">${run}</bdi>`);

  const tex = (content) => katex
    .renderToString(content, { displayMode: false, throwOnError: true, strict: false })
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
  md.renderer.rules.code_inline = (tokens, idx) => `<code translate="no">${escapeHtml(tokens[idx].content)}</code>`;
  md.renderer.rules.figure = (tokens, idx, _o, env) => `${env.figureHtml.get(idx)}\n`;
  md.renderer.rules.table_open = () => '<div class="table-scroll"><table>\n';
  md.renderer.rules.table_close = () => '</table></div>\n';
  md.renderer.rules.fence = (tokens, idx, _o, env) => {
    const lang = tokens[idx].info.trim().toLowerCase();
    const code = tokens[idx].content.replace(/\n$/, '');
    if (lang === 'mermaid') return `${env.figureHtml.get(idx)}\n`;
    const lines = code.split('\n');
    const body = HIGHLIGHTED.has(lang)
      ? readableTokens(
          highlighter.codeToHtml(code, {
            lang, themes: { light: 'github-light', dark: 'github-dark-default' }, defaultColor: false,
            transformers: [{ line(node, number) {
              const indent = codeIndent(lines[number - 1]);
              if (indent) node.properties.style = indent;
            } }],
          }),
          env.codeSurface,
        )
      : `<pre class="plain"><code>${lines.map(line => {
          const indent = codeIndent(line);
          return `<span class="line"${indent ? ` style="${indent}"` : ''}>${escapeHtml(line)}</span>`;
        }).join('\n')}</code></pre>`;
    const label = ['text', 'txt', ''].includes(lang) ? '' : LANGUAGE_LABELS[lang] || lang.toUpperCase();
    const language = label ? `<span class="code-lang">${escapeHtml(label)}</span>` : '';
    return [
      `<div class="code" data-lang="${escapeHtml(lang || 'text')}" translate="no">`,
      `<div class="code-bar">${language}`,
      `<button type="button" class="copy" data-copy>Copy</button></div>`,
      `<div class="code-body">${body}</div></div>\n`,
    ].join('');
  };

  /** Render one Markdown document. The collection accent tints Mermaid diagrams. */
  return async function render({ markdown, srcPath, sourceRoot, accent, codeSurface }) {
    const env = {
      srcPath,
      mdDir: path.dirname(srcPath),
      sourceRoot,
      heading: '',
      hasMath: false,
      hasAnswers: false,
      codeSurface,
      figureHtml: new Map(),
    };
    const tokens = md.parse(markdown, env);
    // Figures need a browser (Mermaid rendering, drawing measurement), so they are prepared first.
    let images = 0;
    let diagrams = 0;
    let number = 0;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.type === 'figure') {
        images += 1;
        number += 1;
        const { src, alt } = t.meta;
        env.figureHtml.set(i, await renderImage({ mdDir: env.mdDir, sourceRoot, src, alt, index: images, number, renderer: figures }));
      } else if (t.type === 'fence' && t.info.trim().toLowerCase() === 'mermaid') {
        diagrams += 1;
        number += 1;
        const colors = { fill: mix('#FFFFFF', accent, 0.08), line: accent };
        env.figureHtml.set(i, svgFigure(await figures.mermaid(t.content, `mmd-${diagrams}`, colors), { kind: 'diagram', number }));
      }
    }
    const html = md.renderer.render(tokens, md.options, env);

    const visible = html
      .replace(/<pre\b[\s\S]*?<\/pre>/gi, '')
      .replace(/<code\b[\s\S]*?<\/code>/gi, '')
      .replace(/<svg\b[\s\S]*?<\/svg>/gi, '');
    if (visible.includes('$$')) throw new Error(`Unrendered $$ math delimiter in ${srcPath}`);
    if (!env.heading) throw new Error(`Missing H1 in ${srcPath}`);

    const contents = [...html.matchAll(/<h2 id="([^"]+)"[^>]*>([\s\S]*?)<\/h2>/g)]
      .map((m) => ({ id: m[1], html: m[2].replace(/<\/?a\b[^>]*>/g, '') }));
    return {
      heading: env.heading, html, contents, hasMath: env.hasMath, hasAnswers: env.hasAnswers,
      hasArabic: hasArabic(markdown), hasFigures: number > 0,
      hasMargin: [...env.figureHtml.values()].some(figure => figure.startsWith('<figure class="figure fig-margin"')),
    };
  };
}
