// Build: render every selected Markdown source to a self-contained HTML document in the stage.
import fs from 'node:fs';
import path from 'node:path';
import { withWorkspace } from './workspace.mjs';
import { discoverDocuments, parseHeading, selectDocuments, sourceFiles } from './collection.mjs';
import { loadFonts } from './render/fonts.mjs';
import { FigureRenderer } from './render/figures.mjs';
import { createRenderer } from './render/markdown.mjs';
import { hasArabic } from './render/html.mjs';
import { renderPage } from './render/page.mjs';
import { collectionTheme } from './render/theme.mjs';
import { inputDigest, writeBuildFiles, writeManifest, MANIFEST } from './stage.mjs';
import { GENERATOR } from './version.mjs';

/** Split Markdown into prose and code (fenced blocks and inline spans), which use different fonts. */
function splitCode(markdown) {
  let code = '';
  const prose = markdown
    .replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)^[ \t]*\1[ \t]*$/gm, (_m, _f, body) => {
      code += body;
      return '';
    })
    .replace(/`([^`\n]+)`/g, (_m, body) => {
      code += body;
      return body;
    });
  return { prose, code };
}

export async function build(config, options = {}) {
  return withWorkspace(config, 'build', () => buildLocked(config, options));
}

async function buildLocked(config, options) {
  const files = sourceFiles(config);
  const corpus = discoverDocuments(config, config.stage, files);
  if (!corpus.length) throw new Error('No Markdown sources found');
  const full = !options.collection && !options.file && !options.pilot;
  const targets = selectDocuments(corpus, config, options);
  if (!targets.length) throw new Error('No matching Markdown sources.');
  const inputs = inputDigest(config, files);
  console.log(`Building ${targets.length} of ${corpus.length} document(s) from ${config.root}`);
  console.log(`Stage: ${config.stage}`);

  // Fonts are subset once from the whole corpus, so partial builds embed identical glyph sets.
  const parts = corpus.map((doc) => splitCode(fs.readFileSync(doc.srcPath, 'utf8')));
  const fonts = await loadFonts({
    fallbackFonts: config.fallbackFonts,
    proseText: [
      config.attribution, ...config.collections.flatMap(({ code, title }) => [code, title]),
      ...parts.map((p) => p.prose), ...corpus.map((doc) => doc.labelOverride),
    ].join('\n'),
    codeText: parts.map((p) => p.code).join('\n'),
    figureText: files
      .filter(({ file }) => /\.svg$/i.test(file) && fs.lstatSync(file).isFile())
      .map(({ file }) => fs.readFileSync(file, 'utf8').replace(/<[^>]+>/g, ' ')).join(' '),
  });
  const figures = new FigureRenderer(fonts.figureCss);
  const outputs = [];
  const destinations = new Map(corpus.map(doc => [doc.srcPath, doc.outRel]));
  let bytes = 0;
  try {
    const render = await createRenderer({ figures, outputs: destinations, mathBreaks: config.mathBreaks, language: config.language, direction: config.direction });
    for (const doc of targets) {
      const theme = collectionTheme(doc.collection);
      let page;
      try {
        page = await render({
          markdown: fs.readFileSync(doc.srcPath, 'utf8'),
          srcPath: doc.srcPath,
          sourceRoot: doc.sourceRoot,
          companionRoot: config.companions === 'collection' ? doc.collection.directory || '.' : null,
          root: config.root,
          chapterLinks: config.chapterLinks,
          sourceLinks: doc.collection.sourceLinks,
          accent: doc.collection.accent.light,
        });
      } catch (error) {
        throw new Error(`${path.relative(config.root, doc.srcPath)}: ${error.message}`, { cause: error });
      }
      const heading = parseHeading(page.heading, doc, config.headingPattern);
      const usesArabic = page.hasArabic || hasArabic(config.attribution + doc.collection.code + doc.collection.title);
      const html = renderPage({
        collection: doc.collection, config, heading, page, theme, generator: GENERATOR,
        ...fonts.forPage({ ...page, hasArabic: usesArabic, hasItalic: Boolean(heading.subtitle) || page.html.includes('<em>') }),
      });
      bytes += Buffer.byteLength(html);
      outputs.push([doc.outRel, html]);
      console.log(`  ${doc.outRel}  ${(Buffer.byteLength(html) / 1024).toFixed(0)} KB`);
    }
  } finally {
    await figures.close();
  }
  if (inputDigest(config) !== inputs) throw new Error('Sources changed during rendering. Run the build again.');
  writeBuildFiles(config, outputs, full);
  const manifest = writeManifest(config, corpus, { generator: GENERATOR, inputs, partial: targets.length !== corpus.length });
  console.log(`\n${targets.length} document(s), ${(bytes / 1048576).toFixed(1)} MB`);
  console.log(manifest.complete
    ? `Stage complete: ${manifest.documents} documents, digest ${manifest.digest.slice(0, 16)} (${MANIFEST})`
    : `Rendered ${targets.length} of ${corpus.length} documents in this run. Run a full build before publishing.`);
  return manifest;
}
