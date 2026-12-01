# Publishing guide

## Configure a collection

Put `publisher.json` beside the content and publication directories. A single collection can use this layout.

```text
publisher.json
content/
  field-guide.md
  figures/
    measurement.svg
published/
```

```json
{
  "source": "content",
  "destination": "published",
  "collections": [{ "code": "FIELD", "title": "Field guides" }]
}
```

`content/field-guide.md` becomes `published/field-guide.html`. The publisher creates the destination and retains nested source folders by default. Keep the source and destination trees separate.

### Configuration reference

| Setting | Behavior |
| --- | --- |
| `root` | Base directory for collection paths. Defaults to the directory containing the configuration. |
| `source`, `destination` | Relative directories within each collection. Defaults are `content` and `published`. |
| `collections` | Collection definitions with an optional relative `directory`, a unique `code`, and a `title`. Set `accent.light` and `accent.dark` to six-digit hex colors. Without a collection list, the root is treated as one collection. |
| `collections[].rules` | Optional filename rules. Every Markdown basename must match exactly one `match` regular expression. `folder`, `name`, and `label` can use replacement groups such as `$1`. Names are assigned before the `.html` extension is added. |
| `heading` | Regular expression for the full H1. Capture `title`, with optional `code`, `label`, and `subtitle` groups. Keep the words of the source heading in order. |
| `author`, `attribution`, `language` | Optional author metadata, visible footer credit, and document language as a BCP 47 tag. Language defaults to `en`. |
| `settingsKey` | Prefix for saved reading preferences. Set a distinct key for each publisher configuration that needs its own preferences where the browser supports local storage. |
| `pilot` | Source basenames, without `.md`, selected by `--pilot`. |
| `mathBreaks` | `inline` and `display` arrays of literal `{ "from": "…", "to": "…" }` TeX substitutions for layout. The generated math annotation keeps the original expression. |

Pass `--config FILE` or set `PUBLISHER_CONFIG` to choose a config explicitly. Without either, the CLI checks the current directory for `publisher.json`, then `standalone-html-publisher/publisher.json` under `$XDG_CONFIG_HOME` or `~/.config`. Set `--library DIR` or `PUBLISHER_LIBRARY_ROOT` to override the configured root.

## Author the Markdown

Start each file with an H1. Use headings for sections, Markdown tables for structured data, and fenced code blocks for listings. Use `java`, `sql`, or `json` for syntax highlighting. The code copy control returns the listing as written.

Use `$…$` for inline math and `$$…$$` for display math. Reference a local SVG or PNG from its own paragraph using standard Markdown image syntax. Keep the asset inside the collection’s source tree and write alt text that identifies the figure. Use a `mermaid` fence for diagrams generated at build time.

To mark an answer, use a bold prefix such as `**Answer:** 200`, or place `**Solution**` on its own line before the worked material. Mark the correct item in a list of choices with a trailing `✓`. Answers are visible initially. The reader exposes answer hiding only when it recognizes answers, solutions, or marked choices.

The [field reference](../examples/content/field-reference.md) shows figures, a table, and bidirectional text. The [measurement exercises](../examples/content/measurement-exercises.md) show choices, a worked equation, and a copyable code listing.

## Verify a staged build

The [quick start](../README.md#quick-start) shows a complete build and publication using the examples. For your own collection, pass its config to the same three commands. Keep the staging directory until publication completes so you can recheck or retry the same files.

`npm run verify` reconciles the HTML with the Markdown, including text coverage, code, original TeX annotations, and figure counts. It checks for runtime resource requests and opens every document at 320, 390, 640, 768, 1024, 1440, 1920, and 2560 CSS pixels, in both themes, at 85%, 100%, and 135% reader text size. It covers toolbar fit, page reflow, text spacing, and keyboard interaction with the reading controls. The Chromium run also checks embedded font use and exact clipboard output where applicable.

Run this block from an installed checkout to build the examples and verify that stage in all three engines. Set `config` to your own configuration file to verify a different collection. [Playwright browser installation and system dependencies](https://playwright.dev/docs/browsers#install-system-dependencies)

```sh
config=examples/example.config.json
stage=$(mktemp -d) &&
  npx playwright-core install chromium firefox webkit &&
  npm run build -- --config "$config" --out "$stage" &&
  npm run verify -- --config "$config" --out "$stage" --engine chromium &&
  npm run verify -- --config "$config" --out "$stage" --engine firefox &&
  npm run verify -- --config "$config" --out "$stage" --engine webkit
```

For faster checks, both `build` and `verify` take `--collection CODE`, `--file TEXT`, or `--pilot`. The verifier also takes `--jobs N` and `--screenshots DIR`. Compare two sets captured from the same sources and settings with `npm run compare-screenshots -- BEFORE AFTER`.

Run `npm test` after installing Chromium and Firefox to check configuration, publishing, and rendering behavior.

## Publish and distribute

`publish` expects the complete staged collection. It validates the expected HTML paths, prepares replacement files, then installs each file by rename. Run the browser verifier separately before publication. If a publication stops midway, run it again with the same checked stage.

Distribute a document as a single `.html` file. It embeds its own styles, scripts, font subsets, diagrams, and figures. Readers can open it from disk in a current browser with JavaScript available for the controls. Links that point to external sites still refer to those sites.

## How the build is assembled

- `src/config.mjs` and `src/library.mjs` resolve the collection, classify source paths, and validate the output inventory.
- `src/build.mjs` assembles the document with Markdown-it, KaTeX, Shiki, and Mermaid. Rendering happens at build time. Font subsets, static diagrams, and applicable notices travel with the HTML.
- `src/template.mjs` embeds the reader. `src/verify.mjs` uses Playwright to compare source and output and exercise the result. Publication reads the stage without rerendering the Markdown.

The release version follows `YYYY.MM.N`, with `N` starting at 1 each month. The build number counts official publications across months. The Git tag is `vYYYY.MM.N`, and the release title is `YYYY.MM.N · Build B`.
