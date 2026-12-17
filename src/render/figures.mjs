// Figures: SVG and bitmap files from the sources, embedded inline, and Mermaid diagrams
// pre-rendered to static SVG in headless Chromium at build time.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';
import { isWithin } from '../config.mjs';
import { escapeHtml } from './html.mjs';
import { icon } from './icons.mjs';

const require = createRequire(import.meta.url);
const MERMAID_JS = require.resolve('mermaid/dist/mermaid.min.js');


const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function lengthPx(raw) {
  const m = String(raw || '').trim().match(/^([\d.]+)\s*(px|pt)?$/i);
  if (!m) return null;
  const n = Number.parseFloat(m[1]);
  if (!(n > 0)) return null;
  return m[2]?.toLowerCase() === 'pt' ? (n * 96) / 72 : n;
}

function pngSize(buf) {
  if (buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') throw new Error('Invalid PNG header');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

// Labels in a figure should read at about this fraction of the body text size.
const LABEL_TO_TEXT = 0.98;
// …but never enlarge a figure beyond this factor of its intrinsic size (1 unit = 1px at 16px text).
const MAX_UPSCALE = 2.2;
// Inline, a figure never shrinks below the width at which its labels read at this size; a
// narrower screen pans the figure instead (and the viewer shows it whole).
const LABEL_FLOOR_PX = 11.15;

/** Median font size (in SVG user units) that the figure's labels are drawn at. */
function labelSize(svg) {
  const sizes = [...svg.matchAll(/font-size\s*(?:=\s*["']|:\s*)([\d.]+)(?:px|pt)?/gi)]
    .map((m) => Number.parseFloat(m[1]))
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  return sizes.length ? sizes[Math.floor(sizes.length / 2)] : 16;
}

/**
 * Make an SVG safe to inline: drop the XML prolog, prefix every id (several figures share a
 * page) and keep the aspect ratio through the viewBox. Returns the markup and its geometry.
 */
function inlineSvg(rawSvg, scope, labelledBy, { asImage = true } = {}) {
  const start = rawSvg.search(/<svg\b/i);
  if (start === -1) throw new Error(`No <svg> root in figure ${scope}`);
  let svg = rawSvg.slice(start).trim();

  const ids = [...new Set([...svg.matchAll(/\bid\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]))];
  for (const id of ids.sort((a, b) => b.length - a.length)) {
    const scoped = `${scope}-${id}`;
    const esc = escapeRegExp(id);
    svg = svg
      .replace(new RegExp(`\\bid\\s*=\\s*(["'])${esc}\\1`, 'g'), `id=$1${scoped}$1`)
      .replace(new RegExp(`url\\(\\s*(["']?)#${esc}\\1\\s*\\)`, 'g'), `url(#${scoped})`)
      .replace(new RegExp(`(\\b(?:xlink:)?href\\s*=\\s*["'])#${esc}(["'])`, 'g'), `$1#${scoped}$2`)
      .replace(/(\baria-(?:labelledby|describedby)\s*=\s*["'])([^"']*)(["'])/g, (_m, a, list, b) =>
        `${a}${list.split(/\s+/).map((t) => (t === id ? scoped : t)).join(' ')}${b}`)
      .replace(new RegExp(`#${esc}(?=[\\s{,:.>)])`, 'g'), `#${scoped}`);
  }

  const attrs = svg.match(/^<svg\b([^>]*)>/i)[1];
  const viewBox = attrs.match(/\bviewBox\s*=\s*["']([^"']+)["']/i)?.[1];
  const vb = viewBox?.trim().split(/[\s,]+/).map(Number);
  const hasViewBox = vb?.length === 4 && vb[2] > 0 && vb[3] > 0;
  const width = hasViewBox ? vb[2] : lengthPx(attrs.match(/\bwidth\s*=\s*["']([^"']+)["']/i)?.[1]) || 720;
  const height = hasViewBox ? vb[3] : lengthPx(attrs.match(/\bheight\s*=\s*["']([^"']+)["']/i)?.[1]) || 420;

  let cleaned = attrs.replace(/\s+\b(?:width|height|style)\s*=\s*(["'])[^"']*\1/gi, '');
  if (asImage) cleaned = `${cleaned.replace(/\s+\brole\s*=\s*(["'])[^"']*\1/gi, '')} role="img"`;
  if (!hasViewBox) cleaned += ` viewBox="0 0 ${width} ${height}"`;
  if (!/\baria-labelledby\s*=/.test(cleaned) && labelledBy) cleaned += ` aria-labelledby="${labelledBy}"`;
  cleaned = /\bclass\s*=/.test(cleaned)
    ? cleaned.replace(/\bclass\s*=\s*(["'])([^"']*)\1/i, (_m, q, cls) => `class=${q}${cls.trim()} figure-svg${q}`)
    : `${cleaned} class="figure-svg"`;
  return {
    markup: svg.replace(/^<svg\b[^>]*>/i, `<svg${cleaned}>`),
    viewBox: hasViewBox ? vb : [0, 0, width, height],
    width,
    height,
    label: labelSize(svg),
  };
}

/**
 * Wrap a figure. Its preferred width (in em of the body text) makes labels read at about
 * body size; the panel narrows to the space available and the viewer expands the drawing.
 */
function figureHtml(inner, { caption = '', captionId = '', kind, preferredEm, floorPx, number, aspect = 1, nativeWidth }) {
  const supplied = /^(?:fig(?:ure)?\.?|الشكل)\s+\p{Nd}+(?:[.-]\p{Nd}+)*[a-z]?(?![\p{L}\p{N}])/iu.exec(caption)?.[0];
  const ordinal = supplied ? '' : `<span class="fig-num">Fig. ${number}</span>`;
  const control = supplied ? escapeHtml(supplied) : `figure ${number}`;
  const label = caption ? ` <span class="figure-caption" id="${captionId}">${escapeHtml(caption)}</span>` : '';
  return [
    `<figure class="figure" data-kind="${kind}" style="--fig-w:${preferredEm.toFixed(1)}em;--fig-floor:${Math.ceil(floorPx)}px;--fig-viewport-width:${(74 / aspect).toFixed(2)}svh${nativeWidth ? `;--fig-native:${nativeWidth}px` : ''}">`,
    `<div class="figure-frame" translate="no">${inner}</div>`,
    `<figcaption>${ordinal}${label}<button type="button" class="expand-figure" data-expand aria-haspopup="dialog" aria-label="Expand ${control}">${icon('maximize-2', 15)}<span>Expand figure</span></button><span class="figure-pan-hint" aria-hidden="true">Scroll sideways to see the full figure</span></figcaption>`,
    '</figure>',
  ].join('');
}

export function svgFigure(svg, opts) {
  const preferredEm = Math.min((svg.width * LABEL_TO_TEXT) / svg.label, (svg.width * MAX_UPSCALE) / 16);
  return figureHtml(svg.markup, { ...opts, preferredEm, floorPx: (svg.width * LABEL_FLOOR_PX) / svg.label, aspect: svg.height / svg.width });
}

// The drawn extent of each matching SVG in its own user units, ignoring a background that covers
// the canvas and anything that is only a definition (markers, gradients). Runs in a browser page.
export function measureDrawing(selector) {
  const out = [];
  for (const s of document.querySelectorAll(selector)) {
    const vb = s.viewBox.baseVal;
    const sr = s.getBoundingClientRect();
    const k = vb.width / sr.width;
    // A background is judged against the original canvas, before any trimming.
    const source = (s.getAttribute('data-source-viewbox') || '').split(/\s+/).map(Number);
    const canvas = source.length === 4 ? source[2] * source[3] : vb.width * vb.height;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const el of s.querySelectorAll('path, line, polyline, polygon, rect, circle, ellipse, text, image, use, foreignObject')) {
      if (el.closest('defs, marker, clipPath, mask, pattern, symbol')) continue;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      if (r.width * k * r.height * k >= 0.8 * canvas) continue;
      x0 = Math.min(x0, (r.left - sr.left) * k + vb.x);
      y0 = Math.min(y0, (r.top - sr.top) * k + vb.y);
      x1 = Math.max(x1, (r.right - sr.left) * k + vb.x);
      y1 = Math.max(y1, (r.bottom - sr.top) * k + vb.y);
    }
    out.push(Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null);
  }
  return out;
}

/**
 * Remove empty canvas around a drawing: when the drawn extent leaves more than 10% of the width
 * or height empty, the viewBox shrinks to the drawing plus a small margin. The drawing itself is
 * untouched, and any canvas background still fills the new view.
 */
function trimToDrawing(svg, box) {
  if (!box) return svg;
  const [vx, vy, vw, vh] = svg.viewBox;
  if (box.w >= 0.9 * vw && box.h >= 0.9 * vh) return svg;
  const m = Math.max(8, 0.03 * Math.max(box.w, box.h));
  const x = Math.max(vx, box.x - m);
  const y = Math.max(vy, box.y - m);
  const w = Math.min(vx + vw, box.x + box.w + m) - x;
  const h = Math.min(vy + vh, box.y + box.h + m) - y;
  const viewBox = [x, y, w, h].map((n) => Math.round(n * 100) / 100);
  return {
    ...svg,
    viewBox,
    width: viewBox[2],
    height: viewBox[3],
    markup: svg.markup.replace(
      /^(<svg\b[^>]*?\bviewBox\s*=\s*)(["'])[^"']*\2/i,
      `$1"${viewBox.join(' ')}" data-source-viewbox="${svg.viewBox.join(' ')}"`,
    ),
  };
}

/**
 * Figures that need a browser: Mermaid diagrams are rendered, and SVG drawings are measured with
 * the same embedded fonts readers get, so text extents are exact.
 */
export class FigureRenderer {
  constructor(fontCss) {
    this.fontCss = fontCss;
    this.browser = null;
    this.page = null;
    this.mermaidLoaded = false;
  }

  async start() {
    this.browser = await chromium.launch({ headless: true });
    this.page = await this.browser.newPage({ viewport: { width: 2000, height: 1200 }, offline: true });
    await this.page.setContent(`<!doctype html><meta charset="utf-8"><style>${this.fontCss}</style><body><div id="measure"></div></body>`);
    await this.page.evaluate(() => document.fonts.ready);
  }

  // Use the same image decoder as the reader, including EXIF orientation.
  async imageSize(data) {
    if (!this.page) await this.start();
    return this.page.evaluate(async src => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return { width: image.naturalWidth, height: image.naturalHeight };
    }, data);
  }

  /** Inline an SVG and trim empty canvas around its drawing. */
  async svg(raw, scope, labelledBy, options) {
    if (!this.page) await this.start();
    const svg = inlineSvg(raw, scope, labelledBy, options);
    await this.page.evaluate(
      async ({ markup, width }) => {
        const documentSvg = new DOMParser().parseFromString(markup, 'image/svg+xml');
        if (documentSvg.querySelector('parsererror')) throw new Error('Invalid SVG XML');
        const cssIsLocal = (css) => !/@import\b/i.test(css) &&
          [...css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)].every((match) => match[1].startsWith('#'));
        for (const node of documentSvg.querySelectorAll('*')) {
          if (['script', 'foreignobject', 'iframe', 'object', 'embed', 'animate', 'set'].includes(node.localName.toLowerCase())) {
            throw new Error(`Unsupported SVG element: ${node.localName}`);
          }
          if (node.localName === 'style' && !cssIsLocal(node.textContent)) throw new Error('External SVG stylesheet resource');
          for (const attribute of node.attributes) {
            const { localName, value } = attribute;
            if (/^on/i.test(localName) || !cssIsLocal(value)) throw new Error(`Unsupported SVG attribute: ${localName}`);
            if (['href', 'src'].includes(localName) && !/^(#|data:image\/(?:png|jpeg|webp);base64,)/i.test(value.trim())) {
              throw new Error(`External SVG resource: ${localName}`);
            }
          }
        }
        const host = document.getElementById('measure');
        host.innerHTML = markup;
        host.firstElementChild.style.width = `${width}px`;
        await document.fonts.ready;
      },
      { markup: svg.markup, width: svg.width },
    );
    const [box] = await this.page.evaluate(measureDrawing, '#measure > svg');
    return trimToDrawing(svg, box);
  }

  async mermaid(code, scope, accent) {
    if (!this.page) await this.start();
    if (!this.mermaidLoaded) {
      await this.page.addScriptTag({ path: MERMAID_JS });
      this.mermaidLoaded = true;
    }
    const raw = await this.page.evaluate(
      async ({ source, id, accent: a }) => {
        window.mermaid.initialize({
          startOnLoad: false,
          theme: 'base',
          securityLevel: 'strict',
          look: 'classic',
          htmlLabels: false,
          // Classic rounded paths also use Mermaid's seeded Rough.js generator.
          handDrawnSeed: 1,
          deterministicIds: true,
          deterministicIDSeed: id,
          fontFamily: 'Inter',
          flowchart: { curve: 'basis', padding: 14, nodeSpacing: 44, rankSpacing: 48 },
          themeVariables: {
            background: '#FFFFFF',
            primaryColor: a.fill,
            primaryTextColor: '#151821',
            primaryBorderColor: a.line,
            lineColor: '#3A4152',
            secondaryColor: '#FFFFFF',
            tertiaryColor: '#FFFFFF',
            edgeLabelBackground: '#FFFFFF',
            fontFamily: 'Inter',
            fontSize: '15px',
          },
        });
        const { svg } = await window.mermaid.render(id, source);
        // Cover the connector behind each label. Paint the plate inside the SVG so the
        // document's dark-mode filter dims the canvas as well as the drawing.
        return svg.replace('</style>', `#${id}{background:#fff}#${id} .edgeLabel rect{opacity:1}</style>`);
      },
      { source: code.trim(), id: scope.replace(/-/g, '_'), accent },
    );
    return this.svg(raw, scope, null, { asImage: false });
  }

  async close() {
    await this.browser?.close();
    this.browser = null;
    this.page = null;
    this.mermaidLoaded = false;
  }
}

/** Embed an image referenced from Markdown. Paths must stay inside `sourceRoot`. */
export async function renderImage({ mdDir, sourceRoot, src, alt, index, number, renderer, inline = false }) {
  if (/^(?:[a-z][\w+.-]*:|[\\/])/i.test(src)) throw new Error('Only local figure paths are supported: ' + src);
  const abs = path.resolve(mdDir, decodeURIComponent(src.trim()));
  if (!isWithin(sourceRoot, abs)) {
    throw new Error(`Figure path leaves the source folder: ${src}`);
  }
  if (!fs.existsSync(abs)) throw new Error(`Figure not found: ${src} (${abs})`);
  if (!fs.lstatSync(abs).isFile() || !isWithin(fs.realpathSync(sourceRoot), fs.realpathSync(abs))) {
    throw new Error(`Figure must be a regular file inside the source folder: ${src}`);
  }
  const caption = (alt || '').trim();
  const captionId = `fig-${index}-caption`;
  const ext = path.extname(abs).toLowerCase();
  if (ext === '.svg') {
    const svg = await renderer.svg(fs.readFileSync(abs, 'utf8'), `fig-${index}`, caption ? captionId : null);
    if (inline) return '<span class="inline-figure" role="img" aria-label="' + escapeHtml(caption) + '">' + svg.markup + '</span>';
    return svgFigure(svg, { caption, captionId, kind: 'svg', number });
  }
  const type = new Map([['.png', 'png'], ['.jpg', 'jpeg'], ['.jpeg', 'jpeg'], ['.webp', 'webp'], ['.gif', 'gif']]).get(ext);
  if (!type) throw new Error('Unsupported figure format ' + ext + ': ' + abs);
  const buf = fs.readFileSync(abs);
  const data = 'data:image/' + type + ';base64,' + buf.toString('base64');
  const { width, height } = type === 'png' ? pngSize(buf) : await renderer.imageSize(data);
  const img = '<img src="' + data + '" width="' + width + '" height="' + height + '" alt="' + escapeHtml(caption) + '" decoding="async">';
  if (inline) return img;
  return figureHtml(img, { caption, captionId, kind: type, preferredEm: width / 1.35 / 16, floorPx: 0, number, aspect: height / width, nativeWidth: width });
}
