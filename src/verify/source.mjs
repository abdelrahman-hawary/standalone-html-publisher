// Verify body content from a fresh token stream, without running the renderer,
// question styling, link resolver or HTML serialization.
import { markdownParser, plainText, fenceLanguage } from '../render/parser.mjs';

const parser = markdownParser();
export const normTex = (s) => s.replace(/\s+/g, ' ').trim();
export const words = (s) => s.normalize('NFC').match(/[\p{L}\p{M}\p{N}]+/gu) || [];

const previousLine = (lines, i) => {
  for (let j = i - 1; j >= 0; j--) if (lines[j].trim()) return lines[j].trim();
  return '';
};

export function sourceFacts(markdown, fallback = '') {
  const tokens = parser.parse(markdown, {});
  const code = [];
  const math = [];
  const titleMath = [];
  const body = [];
  const lines = [];
  let figures = 0;
  let h1;
  for (const [i, t] of tokens.entries()) {
    if (t.type === 'fence' || t.type === 'code_block') {
      code.push({ lang: fenceLanguage(t), text: t.content.replace(/\n$/, '') });
    } else if (t.type === 'math_block') {
      math.push(t.content);
    } else if (t.type === 'note_label') {
      body.push(t.content);
    } else if (t.type === 'inline') {
      if (tokens[i - 1]?.tag === 'h1' && !tokens[i - 1].level && h1 === undefined) {
        h1 = plainText(t).trim();
        for (const child of t.children) if (child.type === 'math_inline') titleMath.push(child.content);
        continue;
      }
      if (tokens[i - 1]?.type === 'paragraph_open' && !tokens[i - 1].hidden) lines.push(t.content);
      const kids = t.children.filter(c => c.type !== 'softbreak' && !(c.type === 'text' && !c.content.trim()));
      const caption = kids.length === 1 && tokens[i - 1]?.type === 'paragraph_open';
      body.push(t.children.map(c => {
        if (c.type === 'image') {
          figures++;
          return caption ? plainText(c) : '';
        }
        if (c.type === 'math_inline') math.push(c.content);
        if (['softbreak', 'hardbreak', 'math_inline'].includes(c.type) || /^<br/i.test(c.content) && c.type === 'html_inline') return ' ';
        return ['text', 'code_inline', 'note_ref'].includes(c.type) ? c.content : '';
      }).join(''));
    }
  }
  return {
    h1: h1 || fallback,
    code: code.filter(c => c.lang !== 'mermaid'),
    diagrams: code.filter(c => c.lang === 'mermaid').length,
    figures,
    math: [...titleMath, ...math].map(normTex),
    words: words(body.join(' ')),
    correct: tokens.filter((t, i) => t.type === 'inline' && tokens[i - 2]?.type === 'list_item_open' && /✓\s*$/.test(t.content)).length,
    marked: lines.filter((line, i) =>
      /^\*\*(?:Answer|Solution)s?(?:\s*(?:\([^)]*\)|[—–-]\s+[^*]+))?(?::\*\*|\*\*(?:\s*$|\s*[:·]))/i.test(line) ||
      (/^\*\*[A-H]\.\*\*\s+\S/.test(line) && /^\*\*(?:Q\d{1,3}|\d{1,3}\.)\s[^*]*\*\*\s*$/.test(previousLine(lines, i)))).length,
  };
}

export function checkWords(expected, actual) {
  const index = expected.findIndex((word, i) => word !== actual[i]);
  if (index >= 0) return `word ${index + 1}: expected "${expected[index]}", got "${actual[index] || '(end)'}"`;
  if (expected.length !== actual.length) return `expected ${expected.length} words, got ${actual.length}`;
  return null;
}

/** Checks on the file itself, before a browser opens it. */
export function staticChecks(html) {
  const problems = [];
  if (!/<meta http-equiv="Content-Security-Policy" content="default-src 'none';/.test(html)) problems.push('missing content security policy');
  const resource = /<(?:script|img|iframe|link|source|video|audio|object|embed)\b[^>]*\b(?:src|href|data)\s*=\s*["'](?!data:|#)[^"']+/gi;
  const hits = html.match(resource);
  if (hits) problems.push(`external resource reference: ${hits[0].slice(0, 80)}`);
  const styles = [
    ...[...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((match) => match[1]),
    ...[...html.matchAll(/<[^>]+\sstyle=(["'])(.*?)\1/gis)].map((match) => match[2]),
  ];
  if (styles.some((style) => /url\(\s*['"]?(?!data:|#)[^'")]+/i.test(style))) problems.push('CSS url() to a non-embedded resource');
  if (styles.some((style) => /@import\b/i.test(style))) problems.push('CSS @import');
  if (/xlink:href\s*=\s*["'](?!#|data:)/i.test(html)) problems.push('SVG link to an external resource');
  return problems;
}
