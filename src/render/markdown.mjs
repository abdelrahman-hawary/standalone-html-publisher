// Markdown → HTML body: markdown-it with KaTeX math, Shiki highlighting, embedded figures,
// and light semantic markup for multiple-choice options and answer/solution blocks.
import path from 'node:path';
import fs from 'node:fs';
import { markdownParser, plainText, fenceLanguage } from './parser.mjs';
import { chapterKey, resolveLink, outline } from './navigation.mjs';
import { renderImage, svgFigure } from './figures.mjs';
import { escapeHtml, hasArabic, textDirection } from './html.mjs';
import { icon } from './icons.mjs';
import { createCodeRenderer } from './code.mjs';
import { mix } from './color.mjs';

const ANSWER_LABEL = /^(Answer|Solution)s?(?:\s*(?:\([^)]*\)|[—–-]\s+.+))?:?$/i;
const CORRECT_MARK = /\s*✓\s*$/;
const LETTER_ANSWER = /^[A-H]\.$/;
// A quantity and its unit ("8.5 A", "4.7 kΩ", "45 min") stay on one line; the space is kept.
const QUANTITY = /(?<![\p{L}\p{N}_.,])\d(?:[\d.,]*\d)? (?:[kMGmµμnp]?(?:V|A|Ω|W|Hz|F|H|J|C|s)|°C|K|kg|g|cm|mm|km|m|dB|[kKMGT]B|bits?|bytes?|h|min|EGP)(?![\p{L}\p{N}_])/gu;

const ARABIC_RUN = /\p{Script=Arabic}[\p{Script=Arabic}\p{M}]*(?:[ \u00a0]+\p{Script=Arabic}[\p{Script=Arabic}\p{M}]*)*/gu;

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

/** The block before paragraph `i` is a bold question stem ("**Q1. …**", "**5. … can be:**"). */
function followsQuestion(tokens, i) {
  const inline = tokens[i - 2];
  if (tokens[i - 1]?.type !== 'paragraph_close' || inline?.type !== 'inline' || tokens[i - 3]?.hidden) return false;
  const stem = plainText(inline).trim();
  return isBoldOnly(inline.children) && (QUESTION_RE.test(stem) || NUMBERED_RE.test(stem));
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

// The words that decide a block's direction: not its code, math, question number or choice key.
const directionText = (inline) => (inline.children ?? [])
  .filter((c) => c.type === 'text').map((c) => c.content).join(' ')
  .replace(/^\s*(?:Q\d{1,3}\b|\(?[A-Za-z][.)](?=\s))/, '');
const DIRECTIONAL = new Set(['paragraph_open', 'heading_open', 'bullet_list_open', 'ordered_list_open',
  'list_item_open', 'blockquote_open', 'table_open', 'th_open', 'td_open']);

/**
 * Mark every block that reads against its container's direction. A list or table takes the
 * direction of its first entry, so its markers and columns follow; entries that differ are marked
 * on their own.
 */
function markDirection(tokens, { language, direction }) {
  const context = [direction];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.nesting === -1) context.pop();
    if (t.nesting !== 1) continue;
    const inherited = context.at(-1);
    let first = i + 1;
    while (tokens[first]?.nesting === 1) first++;
    // "Solution" on its own line labels what follows and stays on the side of the page.
    const own = DIRECTIONAL.has(t.type) && !t.hidden && !/-label\b/.test(classOf(t)) && tokens[first]?.type === 'inline'
      ? textDirection(directionText(tokens[first])) : null;
    if (own && own !== inherited) {
      const lang = own === direction ? language : own === 'rtl' ? 'ar' : null;
      if (t.type === 'th_open' || t.type === 'td_open') {
        // The cell keeps its column's side and rules; only its text turns.
        const [open, close] = [new t.constructor('html_inline', '', 0), new t.constructor('html_inline', '', 0)];
        open.content = `<bdi${lang ? ` lang="${escapeHtml(lang)}"` : ''} dir="${own}">`;
        close.content = '</bdi>';
        tokens[first].children = [open, ...tokens[first].children, close];
      } else {
        if (lang) t.attrSet('lang', lang);
        t.attrSet('dir', own);
      }
    }
    context.push(own ?? inherited);
  }
}

// Core rule: lift the H1 into the document header, give figures and sections their own
// tokens, and mark multiple-choice lists and answer/solution paragraphs.
function enrich(state) {
  const tokens = state.tokens;
  outline(tokens, state.env);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'thead_open') {
      let end = i + 1;
      while (end < tokens.length && tokens[end].type !== 'thead_close') end++;
      // Imported books can use a Markdown table for aligned text or illustrations.
      // An entirely empty header is syntax for these layouts and carries no content.
      const header = tokens.slice(i + 1, end);
      if (end < tokens.length && !header.some(token => token.type === 'inline' && token.content.trim())) {
        tokens.splice(i, end - i + 1);
        i--;
        continue;
      }
    }
    if (t.type === 'heading_open' && (t.tag === 'h3' || t.tag === 'h4')) markQuestionNumber(state, tokens[i + 1], QUESTION_RE);
    if (t.type === 'heading_open' && t.tag === 'h2') markQuestionNumber(state, tokens[i + 1], SECTION_RE, 'hnum');

    if (t.type === 'paragraph_open' && tokens[i + 1]?.type === 'inline' && tokens[i + 2]?.type === 'paragraph_close') {
      const kids = tokens[i + 1].children.filter((c) => c.type !== 'softbreak' && !(c.type === 'text' && !c.content.trim()));
      if (kids.length === 1 && kids[0].type === 'image' && plainText(kids[0]).trim()) {
        const fig = new state.Token('figure', '', 0);
        fig.level = t.level;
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
        } else if (LETTER_ANSWER.test(label) && hasBody && !t.hidden && followsQuestion(tokens, i)) {
          // "**B.** Encodes the message" directly under a bold question stem: the chosen option.
          t.attrJoin('class', 'answer');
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
  // Any other bold-only paragraph ("Step 1 — Entities") is a run-in heading for what follows.
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'paragraph_open' && !t.hidden && !classOf(t) && tokens[i + 1]?.type === 'inline' && isBoldOnly(tokens[i + 1].children || [])) {
      t.attrJoin('class', 'lead');
    }
  }
  markDirection(tokens, state.env);
  wrapReveals(state);
  wrapSections(state);
}

// Even a single chapter can have a substantial outline.
function wrapSections(state) {
  const starts = state.tokens.flatMap((t, i) => (t.type === 'heading_open' && t.tag === 'h2' && t.level === 0 ? [i] : []));
  const foldable = starts.length > 1 || state.tokens.slice(starts[0]).some(t => t.type === 'heading_open' && t.tag === 'h3');
  const block = (content) => Object.assign(new state.Token('html_block', '', 0), { content });
  // Last first, so the starts still to come keep their positions.
  for (const [n, start] of [...starts.entries()].reverse()) {
    const id = escapeHtml(state.tokens[start].attrGet('id'));
    const toggle = !foldable ? '' : `<button type="button" class="section-toggle" data-section-toggle aria-expanded="true" aria-controls="${id}:body" aria-labelledby="${id}" title="Collapse section">${icon('chevron-down')}</button>`;
    state.tokens.splice(starts[n + 1] ?? state.tokens.length, 0, block('</div>\n'));
    state.tokens.splice(start + 3, 0, block(`${toggle}</div>\n<div class="section flow" id="${id}:body">\n`));
    state.tokens.splice(start, 0, block('<div class="section-head">\n'));
  }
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
    open.content = `<details class="reveal" data-reveal="${kind}" open><summary class="reveal-toggle">Show ${kind}</summary>\n<div class="reveal-content flow">\n`;
    const close = new state.Token('html_block', '', 0);
    close.content = '</div>\n</details>\n';
    tokens.splice(end, 0, close);
    tokens.splice(start, 0, open);
  }
  state.env.hasAnswers ||= ranges.length > 0;
}

// A bullet list whose items all start "a) … d)", "A. … D.", "(A) … (D)" (the key may be bold),
// True or False is a set of choices; an item ending in ✓ is the correct one. Lowercase brackets,
// "(a) … (c)", number the parts of one question, so those lists stay lists.
const CHOICE_KEY = /^(\(?)([a-z])([).])(\s+)/i;
const isChoice = (text) => /^(?:True|False)\b/i.test(text) || choiceKey(text) !== null;

function choiceKey(text) {
  const m = text.match(CHOICE_KEY);
  // "(A)" closes the bracket it opens; "(A." is prose.
  return m && (!m[1] || (m[3] === ')' && m[2] === m[2].toUpperCase())) ? m : null;
}

// "A. North" → a key badge "A" and the option text. The punctuation and space stay in the text
// (visually hidden) so copying and screen readers get the source wording.
function markChoiceKey(state, inline) {
  const kids = inline?.children ?? [];
  const at = kids.findIndex((c) => !(c.type === 'text' && c.content === ''));
  const bold = kids[at]?.type === 'strong_open' && kids[at + 2]?.type === 'strong_close';
  const text = bold ? kids[at + 1].content + (kids[at + 3]?.type === 'text' ? kids[at + 3].content : '') : kids[at]?.content;
  const m = text && choiceKey(text);
  if (!m || (bold && kids[at + 1].content !== m[0].trimEnd())) return;
  const hidden = (value) => (value ? `<span class="choice-punct">${value}</span>` : '');
  const key = new state.Token('html_inline', '', 0);
  key.content = `<span class="choice-key">${hidden(m[1])}${m[2]}${hidden(m[3] + m[4])}</span>`;
  const rest = new state.Token('text', '', 0);
  rest.content = text.slice(m[0].length);
  const consumed = bold ? (kids[at + 3]?.type === 'text' ? 4 : 3) : 1;
  kids.splice(0, at + consumed, key, rest);
}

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
  while (n < texts.length && isChoice(texts[n])) n++;
  if (n < 2) return;
  if (n < items.length) {
    // Options followed, after a blank line, by ordinary bullets: CommonMark joins the two into
    // one list. Split it where the source leaves the blank line so the options read as choices.
    const start = tokens[items[n]].map?.[0];
    if (start === undefined || state.src.split('\n')[start - 1]?.trim() !== '' || texts.slice(n).some(isChoice)) return;
    const close = new state.Token('bullet_list_close', 'ul', -1);
    const reopen = new state.Token('bullet_list_open', 'ul', 1);
    close.markup = reopen.markup = tokens[open].markup;
    close.block = reopen.block = true;
    tokens.splice(items[n], 0, close, reopen);
    items.length = n;
    texts.length = n;
  }

  tokens[open].attrJoin('class', 'choices');
  // Options share one column width per question, sized by the longest, so a set of short options
  // sits on one line and longer ones wrap to as many equal columns as fit.
  const longest = Math.max(...texts.map((x) => x.replace(CORRECT_MARK, '').replace(CHOICE_KEY, '').length));
  tokens[open].attrSet('style', `--choice-min:${Math.min(26, Math.max(7, 3.6 + longest * 0.4)).toFixed(1)}em`);
  if (texts.some((x) => CORRECT_MARK.test(x))) {
    tokens[open].attrSet('data-answer', '');
    state.env.hasAnswers = true;
  }
  items.forEach((j, k) => {
    tokens[j].attrJoin('class', 'choice');
    markChoiceKey(state, tokens[j + 2]);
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

export async function createRenderer({ figures, outputs: destinations, mathBreaks = { display: [], inline: [] }, language = 'en', direction = 'ltr' }) {
  const listing = await createCodeRenderer();
  const md = markdownParser(mathBreaks);
  const outlines = new Map();
  md.core.ruler.after('inline', 'enrich', enrich);
  md.renderer.rules.text = (tokens, index, _options, env) => {
    const html = escapeHtml(tokens[index].content).replace(QUANTITY, (quantity) => `<span class="qty">${quantity}</span>`);
    return env.direction === 'rtl' ? html : html.replace(ARABIC_RUN, (run) => `<bdi lang="ar" dir="rtl">${run}</bdi>`);
  };

  md.renderer.rules.code_inline = (tokens, idx) => `<code translate="no">${escapeHtml(tokens[idx].content)}</code>`;
  md.renderer.rules.figure = (tokens, idx, _o, env) => `${env.blocks.get(idx)}\n`;
  md.renderer.rules.table_open = (tokens, idx, _o, _env, self) => `<div class="table-scroll"><table${self.renderAttrs(tokens[idx])}>\n`;
  md.renderer.rules.table_close = () => '</table></div>\n';
  md.renderer.rules.code_block = md.renderer.rules.fence = (tokens, idx, _o, env) => env.blocks.get(idx);

  /** Render one Markdown document. The collection accent tints Mermaid diagrams. */
  return async function render({ markdown, srcPath, sourceRoot, accent, outputs = destinations, companionRoot, root, chapterLinks, sourceLinks }) {
    const mdDir = path.dirname(srcPath);
    const env = {
      srcPath,
      heading: '',
      language,
      direction,
      hasMath: false,
      hasAnswers: false,
      blocks: new Map(),
    };
    const tokens = md.parse(markdown, env);
    const titleHtml = env.title ? md.renderer.renderInline(env.title, md.options, env) : '';
    outlines.set(srcPath, env.anchors);
    function getAnchors(file) {
      if (!outlines.has(file) && destinations?.has(file)) {
        const context = { srcPath: file, language, direction };
        md.parse(fs.readFileSync(file, 'utf8'), context);
        outlines.set(file, context.anchors);
      }
      return outlines.get(file);
    }
    let wordCount = 0;
    // Figures need a browser (Mermaid rendering, drawing measurement), so they are prepared first.
    let images = 0;
    let diagrams = 0;
    let number = 0;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      // Count visible prose and listings, never URLs, markup or encoded image bytes.
      const text = t.type === 'inline' ? plainText(t) : ['fence', 'code_block'].includes(t.type) ? t.content : '';
      wordCount += text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
      for (const child of t.children ?? []) {
        if (child.type === 'link_open') {
          resolveLink(child, { srcPath, outputs, getAnchors, sourceRoot, companionRoot, root, chapterLinks, sourceLinks });
        } else if (child.type === 'image') {
          const src = child.attrGet('src');
          const alt = plainText(child);
          child.type = 'html_inline';
          child.content = await renderImage({ mdDir, sourceRoot, src, alt, index: ++images, renderer: figures, inline: true });
        }
      }
      if (t.type === 'figure') {
        images += 1;
        number += 1;
        const { src, alt } = t.meta;
        env.blocks.set(i, await renderImage({ mdDir, sourceRoot, src, alt, index: images, number, renderer: figures }));
      } else if (t.type === 'fence' && fenceLanguage(t) === 'mermaid') {
        diagrams += 1;
        number += 1;
        const colors = { fill: mix('#FFFFFF', accent, 0.08), line: accent };
        env.blocks.set(i, svgFigure(await figures.mermaid(t.content, `mmd-${diagrams}`, colors), { kind: 'diagram', number }));
      } else if (t.type === 'fence' || t.type === 'code_block') {
        env.blocks.set(i, await listing(t.content.replace(/\n$/, ''), fenceLanguage(t)));
      }
    }
    const html = md.renderer.render(tokens, md.options, env);

    const visible = html
      .replace(/<pre\b[\s\S]*?<\/pre>/gi, '')
      .replace(/<code\b[\s\S]*?<\/code>/gi, '')
      .replace(/<svg\b[\s\S]*?<\/svg>/gi, '');
    if (visible.includes('$$')) throw new Error(`Unrendered $$ math delimiter in ${srcPath}`);
    if (!env.heading) throw new Error(`Missing H1 in ${srcPath}`);

    // What the widest content needs, so the reading surface can size itself to the document.
    const figureEms = [...env.blocks.values()].map((f) => Number(f.match(/--fig-w:([\d.]+)em/)?.[1] || 0));
    const tableEms = [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(([, row]) => {
      const cells = [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map(([, cell]) => cell.replace(/<span class="katex-mathml">[\s\S]*?<\/span>/g, '').replace(/<[^>]+>/g, '').trim());
      return cells.reduce((sum, cell) => sum + Math.min(cell.length, 34) * 0.5 + 1.7, 0);
    });
    const layout = {
      figure: Math.max(0, ...figureEms),
      code: Math.max(0, ...[...html.matchAll(/--code-ch:(\d+)/g)].map((m) => Number(m[1]))),
      table: Math.max(0, ...tableEms),
    };
    // Sections with their subsections, for the contents.
    const contents = [];
    for (const [, tag, id, text] of html.matchAll(/<(h2|h3) id="([^"]+)"[^>]*>([\s\S]*?)<\/\1>/g)) {
      const entry = { id, html: text.replace(/<\/?a\b[^>]*>|<span id="[^"]+"><\/span>|<img\b[^>]*>/g, ''), children: [] };
      if (tag === 'h2' || !contents.length) contents.push(entry);
      else contents.at(-1).children.push(entry);
    }
    return {
      wordCount, chapter: outputs?.has(srcPath) ? chapterKey(outputs.get(srcPath)) : '',
      heading: env.heading, titleHtml, html, contents, layout, hasMath: env.hasMath, hasAnswers: env.hasAnswers,
      hasArabic: hasArabic(markdown), hasFigures: images + diagrams > 0,
    };
  };
}
