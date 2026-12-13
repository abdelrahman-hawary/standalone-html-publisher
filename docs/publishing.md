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
| `stage` | Staging directory, relative to the configuration. Defaults to a directory per configuration under `$XDG_CACHE_HOME/standalone-html-publisher` or `~/.cache/standalone-html-publisher`. `--out DIR` and `PUBLISHER_STAGE` take precedence. |
| `publish.engines` | Browser engines whose verification publication requires: any of `chromium`, `firefox`, and `webkit`. Defaults to all three. |

Pass `--config FILE` or set `PUBLISHER_CONFIG` to choose a config explicitly. Without either, the CLI checks the current directory for `publisher.json`, then `standalone-html-publisher/publisher.json` under `$XDG_CONFIG_HOME` or `~/.config`. Set `--library DIR` or `PUBLISHER_LIBRARY_ROOT` to override the configured root. Keep a private collection's configuration outside the repository; nothing in the publisher depends on a particular path.

## Author the Markdown

Start each file with an H1. Use headings for sections, Markdown tables for structured data, and fenced code blocks for listings. Use `java`, `sql`, or `json` for syntax highlighting. The code copy control returns the listing as written.

Use `$…$` for inline math and `$$…$$` for display math. Reference a local SVG or PNG from its own paragraph using standard Markdown image syntax. Keep the asset inside the collection’s source tree and write alt text that identifies the figure. Use a `mermaid` fence for diagrams generated at build time.

To mark an answer, use a bold prefix such as `**Answer:** 200`, or place `**Solution**` on its own line before the worked material. Under a bold question such as `**3. What does the sender do?**`, a paragraph that starts with a bold choice letter, such as `**B.** Encodes the message`, is also an answer. Write choices as a list of `A. …`, `B. …` items and mark the correct item with a trailing `✓`. Choices sit side by side in equal columns that wrap as the width allows. Answers are visible initially. The reader offers **Hide answers** only in documents where it recognizes answers, solutions, or marked choices.

The [field reference](../examples/content/field-reference.md) shows figures, a table, and bidirectional text. The [measurement exercises](../examples/content/measurement-exercises.md) show choices, a worked equation, and a copyable code listing.

## Build, verify, publish

```sh
npm run build   -- --config FILE      # render every document into the stage
npm run verify  -- --config FILE --engine chromium --jobs 4
npm run verify  -- --config FILE --engine firefox  --jobs 4
npm run verify  -- --config FILE --engine webkit   --jobs 4
npm run publish -- --config FILE      # install the verified stage
```

**Build** renders every source into the stage and records `publisher-manifest.json`: the SHA-256 of each staged file and one digest for the whole build. A separate fingerprint covers the configuration, root, Markdown, SVG and PNG inputs. Rebuild and verify if those inputs change or the manifest predates input fingerprints. Keep the stage separate from both source and published folders. A source that cannot be rendered stops the build with its path. A complete build also removes staged HTML that no longer has a source. Building the same sources twice produces identical bytes.

**Verify** reads the manifest first and refuses a stage whose files changed after the build. It reconciles each document with its Markdown (text coverage, code listings, original TeX annotations, figure counts, marked answers) and fails on any runtime network request. It opens every document at 320, 360, 390, 430, 640, 768, 1024, 1280, 1440, 1920 and 2560 CSS pixels, in both themes, at 80%, 100% and 150% reader text size; in landscape phone and tablet viewports; at 200% browser text size; and with WCAG text spacing applied. It checks page reflow, toolbar fit, equation and figure sizing, label legibility, keyboard access to contents and the section title a contents link brings up, reading settings, answers, the figure and equation viewer, and focus return. The Chromium run also checks which embedded font drew each glyph and the exact clipboard output of every Copy control. A run over the complete stage that passes writes `publisher-verified-ENGINE.json` for that build's digest.

**Publish** requires a complete manifest, unchanged staged files, and a stamp from each engine in `publish.engines` for the same digest. It reports collection HTML that has no source and stops, unless `--prune` is given to remove those files. It installs every file by rename, hashes each installed file against the manifest, and checks the final inventory. A failed publication can be retried with the same stage; a new build discards the earlier stamps.

`build` and `verify` also take `--collection CODE`, `--file TEXT`, or `--pilot` for faster iteration; a build rendering only a subset stays incomplete even if older output files remain. Run a full build before final verification. A partial verification never records a stamp. The verifier takes `--screenshots DIR` to save captures at 390 and 1440 pixels.

Run `npm test` after installing Chromium and Firefox to check configuration, publication gating, and rendering behavior.

## Distribute

Distribute a document as a single `.html` file. It embeds its own styles, scripts, font subsets, diagrams, and figures, and makes no network requests. Readers can open it from disk in a current browser; JavaScript is needed only for the reading controls. Links that point to external sites still refer to those sites.

## How the publisher is organized

| Module | Responsibility |
| --- | --- |
| `src/cli.mjs`, `src/args.mjs` | The `build`, `verify`, and `publish` commands and their options. |
| `src/config.mjs` | Reads and validates the configuration; resolves the root, stage, and required engines. |
| `src/collection.mjs` | Discovers sources, applies filename rules and headings, and lists the expected output. |
| `src/build.mjs` | Renders the corpus into the stage and writes the manifest. |
| `src/render/markdown.mjs` | Markdown-it setup and the structural rules for questions, choices, answers, solutions, and figures. |
| `src/render/math.mjs`, `code.mjs`, `figures.mjs` | KaTeX with source TeX annotations; Shiki highlighting adjusted for contrast; SVG, PNG, and Mermaid figures. |
| `src/render/fonts.mjs`, `theme.mjs` | Per-document font subsets and notices; collection colours computed and contrast-checked in OKLab. |
| `src/render/page.mjs` | The HTML shell: toolbar, contents, reading settings, viewer, and the content-aware sheet width. |
| `src/reader/` | Reader styles, navigation, preferences and exercises. Pages with figures or math also embed the zoom viewer from `viewer.js` and its stylesheet. |
| `src/stage.mjs`, `src/publish.mjs` | Manifest, verification stamps, atomic installation, and the publication gate. |
| `src/verify/` | The runner in `index.mjs` compares the source facts from `source.mjs` with DOM and interaction checks from `browser.mjs`. |

The reader design is described in [the design system](design-system.md).

## Versions

The release version follows `YYYY.MM.N`, with `N` starting at 1 each month. The build number counts official publications across months. The Git tag is `vYYYY.MM.N`, and the release title is `YYYY.MM.N · Build B`.
