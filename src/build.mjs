// Build self-contained HTML documents from Markdown sources.
//
// Build to --out DIR, then use --publish --out DIR to install the verified bytes.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from './cli.mjs';
import { loadConfig } from './config.mjs';
import { checkOutputRoot, discoverDocuments, listExistingNotes, parseHeading, selectDocuments, sourceFiles } from './library.mjs';
import { loadFonts } from './fonts.mjs';
import { FigureRenderer } from './figures.mjs';
import { createRenderer } from './markdown.mjs';
import { renderPage } from './template.mjs';
import { collectionTheme } from './palette.mjs';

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

/** Prepare every file before replacing any output. A failed rename can be retried from staging. */
function writeOutputs(root, outputs) {
  fs.mkdirSync(root, { recursive: true });
  const rootPath = fs.realpathSync(root);
  const prepared = [];
  let written = 0;
  try {
    for (const [relative, content] of outputs) {
      const file = path.join(root, relative);
      const dir = path.dirname(file);
      // Refuse collection or output folders redirected through a symbolic link.
      let parent = root;
      for (const component of path.dirname(relative).split(path.sep)) {
        parent = path.join(parent, component);
        if (!fs.existsSync(parent)) fs.mkdirSync(parent);
        if (!fs.lstatSync(parent).isDirectory()) throw new Error(`Not an output directory: ${parent}`);
      }
      if (fs.realpathSync(dir) !== path.join(rootPath, path.dirname(relative))) {
        throw new Error(`Output directory escapes ${root}: ${dir}`);
      }
      const existing = fs.lstatSync(file, { throwIfNoEntry: false });
      if (existing && !existing.isFile()) throw new Error(`Not a regular output file: ${file}`);
      const temporary = path.join(dir, `.notes-${randomUUID()}.partial`);
      const handle = fs.openSync(temporary, 'wx', existing ? existing.mode & 0o777 : 0o666);
      prepared.push({ file, temporary });
      try {
        fs.writeFileSync(handle, content);
      } finally {
        fs.closeSync(handle);
      }
    }
    for (const { file, temporary } of prepared) {
      fs.renameSync(temporary, file);
      written++;
    }
  } catch (error) {
    throw new Error(`Installed ${written}/${outputs.length} files: ${error.message}`, { cause: error });
  } finally {
    for (const { temporary } of prepared.slice(written)) fs.unlinkSync(temporary);
  }
}

function checkInventory(config, root, paths, { requireAll = false } = {}) {
  const found = new Set(listExistingNotes(config, root));
  const stale = [...found].filter((file) => !paths.has(file));
  const missing = requireAll ? [...paths].filter((file) => !found.has(file)) : [];
  if (stale.length || missing.length) {
    const details = [...stale.map((file) => `unexpected: ${file}`), ...missing.map((file) => `missing: ${file}`)];
    throw new Error(`Output inventory mismatch in ${root}\n  ${details.join('\n  ')}`);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2), { switches: ['pilot', 'publish'], values: ['config', 'library', 'out', 'collection', 'file'] });
  const config = loadConfig(opts);
  const full = !opts.collection && !opts.file && !opts.pilot;
  const outputRoot = opts.out || config.root;
  const files = sourceFiles(config);
  const corpus = discoverDocuments(config, outputRoot, files);
  if (!corpus.length) throw new Error('No Markdown sources found');
  const paths = new Set(corpus.map((doc) => doc.outRel));
  checkOutputRoot(config, outputRoot);
  if (opts.publish) {
    if (!full || !opts.out || fs.realpathSync(opts.out) === fs.realpathSync(config.root)) {
      throw new Error('--publish requires a separate staging directory and the full library');
    }
    checkOutputRoot(config, config.root);
    checkInventory(config, opts.out, paths, { requireAll: true });
    checkInventory(config, config.root, paths);
    const outputs = corpus.map(({ outRel }) => {
      const file = path.join(opts.out, outRel);
      if (!fs.lstatSync(file).isFile()) throw new Error(`Not a regular staged output: ${file}`);
      return [outRel, fs.readFileSync(file)];
    });
    writeOutputs(config.root, outputs);
    console.log(`Published ${outputs.length} staged documents to ${config.root}`);
    return;
  }
  if (full) checkInventory(config, outputRoot, paths);
  const targets = selectDocuments(corpus, config, opts);
  if (targets.length === 0) throw new Error('No matching Markdown sources.');
  console.log(`Building ${targets.length} of ${corpus.length} document(s) from ${config.root}`);
  if (outputRoot !== config.root) console.log(`Output: ${outputRoot}`);

  const parts = corpus.map((d) => splitCode(fs.readFileSync(d.srcPath, 'utf8')));
  const fonts = await loadFonts({
    proseText: [
      config.attribution, ...config.collections.flatMap(({ code, title }) => [code, title]),
      ...parts.map(p => p.prose), ...corpus.map(doc => doc.labelOverride),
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
      const markdown = fs.readFileSync(doc.srcPath, 'utf8');
      const theme = collectionTheme(doc.collection);
      const out = await render({
        markdown,
        srcPath: doc.srcPath,
        sourceRoot: doc.sourceRoot,
        accent: doc.collection.accent.light,
        codeSurface: theme.codeSurface,
      });
      const parts = parseHeading(out.heading, doc, config.headingPattern);
      const html = renderPage({ collection: doc.collection, config, parts, page: out, ...fonts.forPage(out), theme });
      bytes += Buffer.byteLength(html);
      outputs.push([doc.outRel, html]);
      console.log(`  ${doc.outRel}  ${(Buffer.byteLength(html) / 1024).toFixed(0)} KB`);
    }
  } finally {
    await figures.close();
  }
  writeOutputs(outputRoot, outputs);
  console.log(`\n${targets.length} document(s), ${(bytes / 1048576).toFixed(1)} MB`);
}

main().catch((err) => {
  console.error(`\nBuild failed: ${err.message}`);
  process.exitCode = 1;
});
