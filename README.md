# Standalone HTML Publisher

Build, verify, and publish one self-contained HTML document per Markdown file. Readers can
open the result from disk with its fonts, figures, math, styles, and controls already embedded.

## Quick start

Use Node.js 24 or later. Install the locked JavaScript dependencies and the Playwright
Chromium build. The full test suite also uses Firefox. Install WebKit for the third
verification engine. Playwright documents system dependencies for its supported hosts.

```bash
npm ci --ignore-scripts
npx playwright-core install chromium firefox webkit
npm test

stage=$(mktemp -d)
npm run build -- --config examples/example.config.json --out "$stage"
npm run verify -- --config examples/example.config.json --out "$stage"
npm run publish -- --config examples/example.config.json --out "$stage"
```

Open the generated files in `examples/output/`. The [two Markdown examples](examples/content/)
cover documentation, tables, Mermaid, mixed-direction text, choices, math, and code.

## Publishing your own collection

Create a `publisher.json` next to your source and output folders.

```json
{
  "source": "content",
  "destination": "published",
  "collections": [{ "code": "GUIDES", "title": "Workshop guides" }]
}
```

Each source starts with a level-one Markdown heading. Put figures below the source folder and
reference them from their own Markdown paragraph. The renderer embeds local SVG and PNG
files, along with Mermaid diagrams in fenced code blocks. The builder treats the source
folders as read-only and writes the matching filenames under the destination.

| Setting | How it is used |
| --- | --- |
| `root` | Working directory for source and publication paths. Defaults to the configuration file's directory. |
| `source`, `destination` | Relative directories under the collection root. Defaults are `content` and `published`. |
| `collections` | Optional collection definitions with `code`, `title`, a relative `directory`, and `accent` colors for `light` and `dark`. A single default collection needs no directory. |
| `collections[].rules` | Optional filename rules with a regex `match` and replacement templates for `folder`, `name`, and `label`. Templates support capture groups such as `$1`. Each source basename must match exactly one configured rule. With no rules, the relative folder and basename are kept. |
| `author`, `attribution`, `language` | Optional document metadata, footer credit, and BCP 47 language tag. The default language is English. |
| `heading` | Optional regex for the entire H1. It must capture `title`, and can capture `label`, `subtitle`, and the collection `code`. The default uses the full heading as the title. |
| `pilot` | Source basenames for a representative build or verification with `--pilot`. |
| `settingsKey` | Optional local-storage prefix for reader preferences. |
| `mathBreaks` | Optional `inline` and `display` arrays of literal `{ "from": "...", "to": "..." }` TeX line-break edits. The original TeX remains in the HTML annotation. |

Pass `--config FILE` or set `PUBLISHER_CONFIG` to use an external configuration. The CLI
otherwise checks `publisher.json` in the current directory, followed by
`$XDG_CONFIG_HOME/standalone-html-publisher/publisher.json` or the usual `~/.config` equivalent.
`--library DIR` can override the configuration's root for a build, check, or publication.

Use a separate staging directory before publication. The publish command requires the complete
expected set of HTML paths, prepares the batch, and installs the staged bytes. If installation
is interrupted, reuse the same verified staging directory to complete the publication.

## Reading and verification

The reader supports both themes, browser zoom, text-size controls, section navigation,
code copying, and a figure viewer with keyboard, pointer, and pinch controls. Multiple-choice
items wrap across a row. Answers are visible by default. A document offers answer hiding when
it has marked choices or formatted answer and solution blocks.

Use an explicit bold label such as `**Answer:** 200`, or put `**Solution**` on its own line
before the worked content. End a correct multiple-choice option with `✓`. Use Markdown
tables for structured data, fenced code for listings, and `$…$` or `$$…$$` for TeX.

`npm run verify` compares the written HTML against its source and checks resource isolation,
layout, contrast, text spacing, disclosure behavior, and viewer interaction. It tests eight
viewport widths, both themes, and three reader sizes. Run it for each installed browser before
releasing a new collection.

```bash
npm run verify -- --config publisher.json --out "$stage" --engine chromium
npm run verify -- --config publisher.json --out "$stage" --engine firefox
npm run verify -- --config publisher.json --out "$stage" --engine webkit
```

Use `--collection CODE`, `--file TEXT`, or `--pilot` for a subset, and `--jobs N` for parallel
verification. Capture matching screenshots with `--screenshots DIR` and compare them with
`npm run compare-screenshots -- BEFORE AFTER`. Source and figure checks work with the
document conventions described above. Use browser coverage on a supported operating system.

## Release numbering and licensing

Official releases use `YYYY.MM.N`. The sequence `N` starts at 1 each month. The build number
counts all official releases and advances at publication. Release titles use
`YYYY.MM.N · Build B` and Git tags use `vYYYY.MM.N`.

The publisher and original examples use the [MIT License](LICENSE). Vendored fonts retain
their [upstream licenses and attribution](fonts/README.md). Installed dependencies are
identified in the lockfile and retain their upstream licenses. Each generated file includes
applicable runtime and embedded-font notices. Use sources and graphics you have permission
to publish.
