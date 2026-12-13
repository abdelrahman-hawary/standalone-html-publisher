// Build: render every selected Markdown source to a self-contained HTML document in the stage.
import fs from 'node:fs';
import path from 'node:path';
import { discoverDocuments, parseHeading, selectDocuments, sourceFiles, checkOutputRoot } from './collection.mjs';
import { loadFonts } from './render/fonts.mjs';
import { FigureRenderer } from './render/figures.mjs';
import { createRenderer } from './render/markdown.mjs';
import { renderPage } from './render/page.mjs';
import { collectionTheme } from './render/theme.mjs';
import { inputDigest, writeFiles, writeManifest, inventory, MANIFEST } from './stage.mjs';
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
  const files = sourceFiles(config);
  const corpus = discoverDocuments(config, config.stage, files);
  if (!corpus.length) throw new Error('No Markdown sources found');
  if (fs.existsSync(config.stage) && fs.realpathSync(config.stage) === fs.realpathSync(config.root)) {
    throw new Error('The stage must be separate from the collection. Publish installs verified files there.');
  }
  checkOutputRoot(config, config.stage);
  const full = !options.collection && !options.file && !options.pilot;
  const targets = selectDocuments(corpus, config, options);
  if (!targets.length) throw new Error('No matching Markdown sources.');
  fs.mkdirSync(config.stage, { recursive: true });
  const inputs = inputDigest(config, files);
  console.log(`Building ${targets.length} of ${corpus.length} document(s) from ${config.root}`);
  console.log(`Stage: ${config.stage}`);

  // Fonts are subset once from the whole corpus, so partial builds embed identical glyph sets.
  const parts = corpus.map((doc) => splitCode(fs.readFileSync(doc.srcPath, 'utf8')));
  const fonts = await loadFonts({
    proseText: [
      config.attribution, ...config.collections.flatMap(({ code, title }) => [code, title]),
      ...parts.map((p) => p.prose), ...corpus.map((doc) => doc.labelOverride),
    ].join('\n'),
    codeText: parts.map((p) => p.code).join('\n'),
    figureText: files
      .filter(({ file }) => file.endsWith('.svg') && fs.lstatSync(file).isFile())
      .map(({ file }) => fs.readFileSync(file, 'utf8').replace(/<[^>]+>/g, ' ')).join(' '),
  });
  const figures = new FigureRenderer(fonts.figureCss);
  const outputs = [];
  let bytes = 0;
  try {
    const render = await createRenderer({ figures, mathBreaks: config.mathBreaks });
    for (const doc of targets) {
      const theme = collectionTheme(doc.collection);
      let page;
      try {
        page = await render({
          markdown: fs.readFileSync(doc.srcPath, 'utf8'),
          srcPath: doc.srcPath,
          sourceRoot: doc.sourceRoot,
          accent: doc.collection.accent.light,
          codeSurface: theme.codeSurface,
        });
      } catch (error) {
        throw new Error(`${path.relative(config.root, doc.srcPath)}: ${error.message}`, { cause: error });
      }
      const heading = parseHeading(page.heading, doc, config.headingPattern);
      const html = renderPage({ collection: doc.collection, config, heading, page, ...fonts.forPage(page), theme, generator: GENERATOR });
      bytes += Buffer.byteLength(html);
      outputs.push([doc.outRel, html]);
      console.log(`  ${doc.outRel}  ${(Buffer.byteLength(html) / 1024).toFixed(0)} KB`);
    }
  } finally {
    await figures.close();
  }
  if (inputDigest(config) !== inputs) throw new Error('Sources changed during rendering. Run the build again.');
  writeFiles(config.stage, outputs);
  // A full build owns the stage: HTML without a source is removed, so the stage mirrors the corpus.
  if (full) {
    const [unexpected] = inventory(config, config.stage, new Set(corpus.map((doc) => doc.outRel)));
    for (const relative of unexpected) fs.rmSync(path.join(config.stage, relative));
  }
  const manifest = writeManifest(config, corpus, { generator: GENERATOR, inputs, partial: targets.length !== corpus.length });
  console.log(`\n${targets.length} document(s), ${(bytes / 1048576).toFixed(1)} MB`);
  console.log(manifest.complete
    ? `Stage complete: ${manifest.documents} documents, digest ${manifest.digest.slice(0, 16)} (${MANIFEST})`
    : `Rendered ${targets.length} of ${corpus.length} documents in this run. Run a full build before publishing.`);
  return manifest;
}
