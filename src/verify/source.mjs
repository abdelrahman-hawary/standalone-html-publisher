// Source facts for verification, read with simple Markdown scanning that is independent of the
// build's parser: words, code listings, TeX, figures, marked answers and correct choices.

function scanSource(markdown) {
  const code = [];
  const prose = [];
  let fence = null;
  let buf = [];
  for (const line of markdown.split('\n')) {
    const m = line.match(/^(\s*)(`{3,}|~{3,})\s*([\w-]*)\s*$/);
    if (fence) {
      if (m && m[2][0] === fence.marker[0] && m[2].length >= fence.marker.length && !m[3]) {
        code.push({ lang: fence.lang, text: buf.join('\n') });
        fence = null;
        buf = [];
      } else {
        buf.push(line.slice(Math.min(fence.indent, line.match(/^\s*/)[0].length)));
      }
      continue;
    }
    if (m && m[3] !== undefined && /^\s*(`{3,}|~{3,})/.test(line)) {
      fence = { marker: m[2], lang: m[3].toLowerCase(), indent: m[1].length };
      continue;
    }
    prose.push(line);
  }
  if (fence) throw new Error('Unclosed code fence in source');
  return { code, prose: prose.join('\n') };
}

const isEscaped = (s, i) => {
  let n = 0;
  for (let j = i - 1; j >= 0 && s[j] === '\\'; j--) n++;
  return n % 2 === 1;
};

/** Math segments in reading order, and the prose with math removed. */
function scanMath(prose) {
  const noSpans = prose.replace(/`[^`\n]*`/g, (s) => s.replace(/\$/g, '\u0000'));
  const math = [];
  let text = '';
  let i = 0;
  while (i < noSpans.length) {
    if (noSpans[i] === '$' && !isEscaped(noSpans, i)) {
      if (noSpans[i + 1] === '$') {
        const end = noSpans.indexOf('$$', i + 2);
        if (end > -1) {
          math.push(noSpans.slice(i + 2, end));
          text += ' ';
          i = end + 2;
          continue;
        }
      } else if (noSpans[i + 1] && !/\s/.test(noSpans[i + 1])) {
        let j = i + 1;
        let end = -1;
        // Inline math may wrap within a paragraph or list item, never across blocks.
        const blockEnd = (k) => noSpans[k] === '\n' && /^\n\s*(\n|[-*+] |\d+\. |#|>|$)/.test(noSpans.slice(k, k + 8));
        while (j < noSpans.length && !blockEnd(j)) {
          if (noSpans[j] === '$' && !isEscaped(noSpans, j)) {
            if (noSpans[j + 1] === '$') {
              j += 2;
              continue;
            }
            if (!/\s/.test(noSpans[j - 1])) {
              end = j;
              break;
            }
          }
          j++;
        }
        if (end > i + 1) {
          math.push(noSpans.slice(i + 1, end));
          text += ' ';
          i = end + 1;
          continue;
        }
      }
    }
    text += noSpans[i];
    i++;
  }
  return { math, text: text.replace(/\u0000/g, '$') };
}

export const normTex = (s) => s.replace(/\s+/g, ' ').trim();
export const words = (s) => s.normalize('NFC').match(/[\p{L}\p{M}\p{N}]+/gu) || [];

// Emphasis may start or end inside a word ("و**النص**"), so its marks go without leaving a gap.
// Code spans keep their asterisks.
const EMPHASIS = /`[^`\n]*`|(?<![\\*])(\*{1,3})(?=[^\s*])((?:[^*|\n]|\n(?!\s*(?:\n|[-+>#]|\d+[.)])))+?)(?<=[^\s\\])\1(?!\*)/g;

const previousLine = (lines, i) => {
  for (let j = i - 1; j >= 0; j--) if (lines[j].trim()) return lines[j].trim();
  return '';
};

export function sourceFacts(markdown) {
  const { code, prose } = scanSource(markdown);
  const { math, text } = scanMath(prose);
  const lines = prose.split('\n');
  const h1 = lines.find((l) => /^# /.test(l)).slice(2);
  const body = text
    .split('\n')
    .filter((l) => !/^# /.test(l))
    .join('\n')
    .replace(/^(\s*>)*\s*\d+[.)]\s/gm, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, ' $1 ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, ' $1 ')
    .replace(EMPHASIS, (match, marks, inner) => (marks ? inner : match))
    .replace(/\\([\\`*_{}[\]()#+\-.!$|>])/g, '$1');
  return {
    h1,
    code: code.filter((c) => c.lang !== 'mermaid'),
    diagrams: code.filter((c) => c.lang === 'mermaid').length,
    figures: (prose.match(/!\[[^\]]*\]\([^)]*\)/g) || []).length,
    math: math.map(normTex),
    words: words(body),
    correct: lines.filter((l) => /^\s*[-*] .*✓\s*$/.test(l)).length,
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
