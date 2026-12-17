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

`content/field-guide.md` becomes `published/field-guide.html`. The publisher creates the destination and retains nested source folders by default. Keep the source and destination trees separate across all collections. A nested tree could make the publisher process a file twice.

### Configuration reference

| Setting | Behavior |
| --- | --- |
| `root` | Base directory for collection paths. Defaults to the directory containing the configuration. |
| `source`, `destination` | Relative directories within each collection. Defaults are `content` and `published`. |
| `collections` | Collection definitions with an optional relative `directory`, a unique `code`, and a `title`. Set `accent.light` and `accent.dark` to six-digit hex colors. Without a collection list, the root is treated as one collection. |
| `collections[].files` | Optional list of Markdown files relative to the collection source. Only these files and their local images are tracked. Listed pages keep their names and folders. Use `"source": "", "destination": "", "files": ["README.md"]` on a collection for a root catalog beside other collections. Rules can add labels only. |
| `collections[].sourceLinks` | Defaults to false. Set true for a source catalog that links to both Markdown originals and published HTML. Links naming Markdown then open the sources. Use explicit HTML links to open the readers. |
| `collections[].rules` | Optional filename rules. Every Markdown basename must match exactly one `match` regular expression. `folder`, `name`, and `label` can use replacement groups such as `$1`. Names are assigned before the `.html` extension is added. |
| `heading` | Regular expression for the full H1. Capture `title`, with optional `code`, `label`, and `subtitle` groups. Keep the words of the source heading in order. |
| `author`, `attribution`, `language` | Optional author metadata, visible footer credit, and document language as a BCP 47 tag. Language defaults to `en` and also sets the page direction, so `ar` gives a right-to-left page. Interface labels stay in English. |
| `settingsKey` | Prefix for saved reading preferences. Set a distinct key for each publisher configuration that needs its own preferences where the browser supports local storage. |
| `pilot` | Source basenames, without `.md`, selected by `--pilot`. |
| `mathBreaks` | `inline` and `display` arrays of literal `{ "from": "…", "to": "…" }` TeX substitutions for layout. The generated math annotation keeps the original expression. |
| `stage` | Staging directory, relative to the configuration. Defaults to a directory per configuration under `$XDG_CACHE_HOME/standalone-html-publisher` or `~/.cache/standalone-html-publisher`. `--out DIR` and `PUBLISHER_STAGE` take precedence. |
| `fallbackFonts` | Optional array of `{"file":"extra.ttf","license":"OFL.txt"}` entries. Supply regular files inside the configuration folder, with permission to subset and embed each font. The license text travels with the pages. |
| `publish.companions` | `relative` keeps file and directory links as written. Use `collection` when HTML lives in a nested tree alongside the original books and media. Relative non-document links then resolve from the collection root, retaining the source-relative paths. The source and destination must still be separate. This option does not copy companion files. |
| `publish.chapterLinks` | `library` is the default. It activates cross-document links when the matching pages are selected in the library. Use `relative` when readers open the installed collection directly from disk and need links between its pages. Keep the relative layout intact. |
| `publish.profile` | `full` or `collection`. See [verification profiles](#verification-profiles). |
| `publish.engines` | Browser engines whose verification publication requires: any of `chromium`, `firefox`, and `webkit`. Defaults to all three. |

Pass `--config FILE` or set `PUBLISHER_CONFIG` to choose a config explicitly. Without either, the CLI checks the current directory for `publisher.json`, then `standalone-html-publisher/publisher.json` under `$XDG_CONFIG_HOME` or `~/.config`. Set `--library DIR` or `PUBLISHER_LIBRARY_ROOT` to override the configured root. Keep a private collection's configuration outside the repository; nothing in the publisher depends on a particular path.

## Author the Markdown

Use UTF-8 `.md` or `.markdown` files. The first top-level H1 becomes the title, even after an epigraph or cover. Further H1s become sections. Without an H1, the filename supplies the title. Put cover images on their own line outside the title. An optional structured heading pattern uses plain text.

Markdown-it handles headings, tables, lists, quotes, inline formatting, links and code. Use `[^note]` and a separate `[^note]: Explanation` paragraph for a footnote. A four-space continuation extends the same paragraph. Task markers `- [ ]` and `- [x]` are read-only. Arbitrary HTML is escaped. The limited inline forms `<kbd>`, `<sub>`, `<sup>`, `<br>` and empty `<span id="page12"></span>` anchors are supported.

Use `java`, `sql`, `json`, `javascript`, `typescript`, `python`, `html`, `css`, `bash`, `cpp`, `c` or `yaml` for syntax highlighting. The first word of the fence identifies the language. Unrecognized languages and indented blocks keep their text. Lines of 16,384 UTF-16 code units or more keep their text without syntax coloring. Highlighting shorter lines does not depend on build speed. Use a `mermaid` fence for diagrams.

Put SVG, PNG, JPEG, WebP and GIF files inside the source tree. Write a Markdown image with descriptive alt text on its own line for a numbered, expandable figure or inline for a small illustration. An empty alt marks decoration and leaves it without a figure number. Remote images are rejected. Use relative Markdown links between chapters. The publisher maps them to the final HTML paths. Keep those pages together for cross-file navigation. A single file still renders all its own content when moved. URLs and companion downloads remain links, never automatic downloads.

To mark an answer, use a bold prefix such as `**Answer:** 200`, or place `**Solution**` on its own line before the worked material. Under a bold question such as `**3. What does the sender do?**`, a paragraph that starts with a bold choice letter, such as `**B.** Encodes the message`, is also an answer. Write choices as a list of `A. …`, `B. …` items and mark the correct item with a trailing `✓`. The keys may also be written `A)` or `(A)`, and may be bold. Lowercase brackets such as `(a)` number the parts of one question, so those lists stay ordinary lists. Choices sit side by side in equal columns that wrap as the width allows. Answers are visible initially. The reader offers **Hide answers** only in documents where it recognizes answers, solutions, or marked choices.

Arabic and English can share a document. A paragraph, list, table or quote follows the direction of its text, and a phrase in the other script inside a line is isolated so punctuation and numbers stay in place. Headings in Arabic and other scripts get links made of their own letters.

Use `##` for sections and `###` for the parts inside them: readers can fold each section, and the contents list both levels.

Use `$…$` for inline mathematics and `$$…$$` for display equations. KaTeX renders the visible equation, and the embedded annotation keeps the original TeX. For assistive tools, bold Latin identifiers use the mathematical alphabet specified by [MathML Core](https://www.w3.org/TR/mathml-core/).

The [field reference](../examples/content/field-reference.md) shows figures, a table, and bidirectional text. The [measurement exercises](../examples/content/measurement-exercises.md) show choices, a worked equation, and a copyable code listing.

## Build, verify, publish

```sh
npm run build   -- --config FILE      # render every document into the stage
npm run verify  -- --config FILE --engine chromium --jobs 4
npm run verify  -- --config FILE --engine firefox  --jobs 4
npm run verify  -- --config FILE --engine webkit   --jobs 4
npm run library -- --config FILE      # include or update the optional offline entry point
npm run publish -- --config FILE      # install the verified stage
```

**Build** renders every source into the stage and records `publisher-manifest.json`: the SHA-256 of each staged file and one digest for the whole build. A separate fingerprint covers the generator version, configuration, root, Markdown, images and supplemental font assets. Rebuild and verify if those inputs change or the manifest predates input fingerprints. Keep the stage separate from both source and published folders. A source that cannot be rendered stops the build with its path. A complete build removes obsolete staged pages only if their bytes still match the previous manifest for this configuration. If the stage contains an unrelated or edited extra page, the build stops before installing any output. Choose a fresh directory with `--out DIR` for each command. Building the same sources twice produces identical bytes.

**Verify** reads the manifest first and refuses a stage whose files changed after the build. It reconciles each document with its Markdown (text coverage, code listings, original TeX annotations, figure counts, marked answers) and fails on any runtime network request. It opens every document at 320, 360, 390, 430, 640, 768, 1024, 1280, 1440, 1920 and 2560 CSS pixels, in both themes, at 80%, 100% and 150% reader text size; in landscape phone and tablet viewports; at 200% browser text size; and with WCAG text spacing applied. It checks the contrast of all text on the page, page reflow, toolbar fit, equation and figure sizing, label legibility, keyboard access to contents and the section title a contents link brings up, hiding the docked contents, folding sections one by one and together, links into folded sections, folded sections in print, reading settings, answers, the figure and equation viewer, and focus return. The Chromium run also checks which embedded font drew each glyph and the exact clipboard output of the first listing on each page with code. Starting a full verification revokes the previous result for that engine. A successful run writes `publisher-verified-ENGINE.json` for that build's digest.

**Publish** requires a complete manifest, unchanged staged files, and a stamp from each engine in `publish.engines` for the same digest. It reports collection HTML that has no source and stops, unless `--prune` is given to remove those files. It installs every file by rename, hashes each installed file against the manifest, and checks the final inventory. A failed publication can be retried with the same stage; a new build discards the earlier stamps.

`build` and `verify` also take `--collection CODE`, `--file TEXT`, or `--pilot` for faster iteration; a build rendering only a subset stays incomplete even if older output files remain. Run a full build before final verification. A partial verification never records a stamp. Use `--screenshots DIR` with a new or empty folder outside the source and publication directories for captures at 390 and 1440 pixels.

## Recovery

Keep the configuration, stage and collection private and writable only by trusted users. The checksums detect changed bytes. They cannot authenticate a stage or journal supplied by someone else. Reserve the destination folders for generated pages. Review the stale list before using `--prune`, which includes **all** unmatched HTML there.

On Linux, util-linux `flock` locks open directory handles. Each stage has one writer, including the verifier that updates its stamp. Separate stages can verify the same collection concurrently. A conflicting operation stops immediately. Closing the process releases its locks. Keep the collection and its outputs on one filesystem and pause other editors and sync clients during publication.

1. Publication prepares and hashes the new files and snapshots of replaced files in a private directory under the collection root. Allow space for both versions. It checks the verified stage again before activating a SHA-256 protected journal.
2. Each replacement uses rename. Pruning moves obsolete pages into the journal. The publisher reads back all installed files and checks the inventory, inputs, library and verification stamps before retiring the journal.
3. A failure triggers rollback. After a crash, run the command below with the same configuration and collection root. It works without the staging directory. The next publication also checks for unfinished work before installing a new batch.

```sh
npm run recover -- --config FILE
```

Recovery skips already restored files. If a backup is damaged or a replaced file has been independently edited, recovery stops and retains the journal. Preserve both versions and resolve the conflict before retrying. A cleanup error after commit leaves the new version installed. Recovery then finishes cleanup. Never delete a pending journal by hand.

Only individual renames are atomic. Readers can see a mixed set during installation or until recovery completes. The guarantee covers process interruption on a cooperating local filesystem. Power loss, disk failure, hostile writers, network filesystems, ACLs, extended attributes, hard-link identity and ownership preservation are outside it. Replacements retain the original Unix permission bits. Newly created empty parent directories may remain after a rollback.

## Release checks

Install browsers with `npx --no-install playwright-core install chromium firefox webkit`. Run `npm test` for configuration, rendering, permissions, source isolation, concurrent commands, injected I/O failures, interrupted rollback and a real SIGKILL in a child process. Run the full commands above for each target collection and use `--all-engines` for the library. Compare independent builds of the same inputs byte for byte. Inspect representative desktop and narrow captures against the previous reader, including both themes, keyboard focus and touch controls. Browser viewports and simulated touch do not establish physical device compatibility.

CI runs on pushes and pull requests with read-only repository permission. It uses the public examples exclusively. Keep private configs, generated files, browser captures and transaction directories out of commits and release archives.

## Offline library

Use the same configuration and stage for every command. Run `npm run library -- --config FILE` after a full build to include **Library.html** at the collection root. Add `--all-engines` to check it in Chromium, Firefox and WebKit even for a collection with a smaller required set. Existing workflows that publish only individual documents can skip this step. Once a collection includes a library, refresh it with each new build. The publisher stops if the entry point is stale, unverified or would overwrite an unrelated file.

1. Open **Library.html** directly in a browser. Choose the semester folder, one course, or individual HTML files. A browser may label local folder selection as an upload. The page has no server and sends no files anywhere.
2. The library checks selected HTML against the sizes and SHA-256 digests of this build before parsing any document. Missing, modified, unrelated and duplicate copies produce no extra rows. Renaming files or moving the folder preserves recognition. Select the folder again after changes on disk. Newly published editions need their corresponding entry point.
3. Select a collection, search with **Alt+/**, or expand a group. Open a document and use **Contents** as usual. Return through **Library**, then use **Resume** or open another result. The back arrow returns to the other open document with its exercise state intact.
4. Close the library tab to release the session. The next visit requires a new selection. If folder selection is unavailable, use **Select files**. A directly opened lecture always has its own reader and makes no attempt to access other files.

Links to other published pages can use a Markdown path or the corresponding HTML path relative to the source. A link to the root `Library.html` returns to the catalog. In the default library mode, direct readers preserve the link text without offering unavailable navigation. With `publish.chapterLinks` set to `relative`, chapter links work from disk and require the corresponding files at their published locations. Include the catalog when linking to it in this mode. Self-links and local headings work independently. Links to companion files still need the files in their original relative locations.

Repeated titles within a collection include the first selected heading in the same output folder when it distinguishes them. Otherwise the library adds a document number. These hints also work in search and do not change the reader's heading.

The entry point contains authorized byte hashes, sizes, collection colors, numeric group identifiers and the library interface. The browser retains selected, validated bytes in memory for the session and keeps at most two readers mounted at rest. No source paths, extra copies of the lectures or private configuration are published in the entry point. The browser must support local HTML scripts and Web Crypto. A file preview that blocks scripts can still show the body of a standalone lecture.

The library check exercises a full selection, course switching, search, a partial selection with duplicate and altered bytes, and a renamed standalone page while offline. Its result is bound to the library hash, stage digest and input fingerprint. Publication installs those checked bytes and verifies them on disk. Library failures cannot be bypassed by an earlier verification stamp.

## Distribute

Distribute a document as a single `.html` file. It embeds its own styles, scripts, font subsets, diagrams, and figures, and makes no network requests. A content security policy in the page allows only its own two scripts and embedded data. Readers can open it from disk in a current browser; JavaScript is needed only for the reading controls; without it every section and answer is visible. Links that point to external sites still refer to those sites.

## Verification profiles

The default `full` profile checks 11 widths, three scales, both themes, embedded glyph coverage in Chromium, contrast, reflow, keyboard interactions and settings persistence. Use it for release fixtures and design changes.

Set `publish.profile` to `collection` for bulk runs after testing the reader itself. Every document still opens in each required engine, in both themes at 390 and 1440 CSS pixels. The verifier checks CSP, network activity, console errors, prose words, code text, TeX annotations, images, duplicate IDs, chapter links and local fragments, as well as horizontal page overflow and keyboard access to wide blocks. It skips the full interaction, contrast and font-probe matrix. A new configuration requires a new build. Neither profile checks the availability of external websites or validates the author's factual claims.

## How the publisher is organized

| Module | Responsibility |
| --- | --- |
| `src/cli.mjs`, `src/args.mjs` | The `build`, `verify`, `library`, `publish` and `recover` commands and their options. |
| `src/config.mjs` | Reads and validates the configuration; resolves the root, stage, and required engines. |
| `src/collection.mjs` | Discovers sources, applies filename rules and headings, and lists the expected output. |
| `src/build.mjs` | Renders the corpus into the stage and writes the manifest. |
| `src/render/parser.mjs`, `navigation.mjs` | Markdown dialect, page anchors, heading IDs and output-aware document links. |
| `src/render/markdown.mjs` | The structural rules for questions, choices, answers, solutions, and figures. |
| `src/render/math.mjs`, `code.mjs`, `figures.mjs` | KaTeX with source TeX annotations; Shiki highlighting in the reader's own syntax colors; embedded vector and bitmap figures and Mermaid diagrams. |
| `src/render/fonts.mjs` | Font subsets, the faces each document needs, and their notices. |
| `src/render/theme.mjs`, `color.mjs` | The light and dark palettes by role, written in OKLCH and contrast-checked for each collection; the OKLCH conversion and contrast behind them, on culori. |
| `src/render/icons.mjs` | Interface icons from the Lucide data package, inlined where they are used, and their notice in `licenses/`. |
| `src/render/page.mjs` | The document shell, reader controls, and content-aware sheet width. |
| `src/render/policy.mjs` | The shared browser policy for embedded scripts and resources. |
| `src/reader/` | Navigation, folding, preferences and exercises in `reader.js`, and one stylesheet per part of the page in `styles/`, joined in the order `page.mjs` lists. Pages with figures or math also embed the zoom viewer from `viewer.js` and its styles. |
| `src/library/` | Build and validate the separate offline entry point, select verified files and navigate the local collection. |
| `src/verify/library.mjs` | Check library selection, layout, contrast, reader isolation and navigation in browsers. |
| `src/stage.mjs` | Manifest, verification stamps and digest checks for staged documents. |
| `src/output.mjs`, `src/publish.mjs` | Output path checks, staging writes and publication gates. |
| `src/workspace.mjs`, `src/transaction.mjs` | Directory locks, verified installation, journal recovery and cleanup. |
| `src/verify/` | The runner in `index.mjs` compares the source facts from `source.mjs` with DOM and interaction checks from `browser.mjs`. |

The reader design is described in [the design system](design-system.md).

## Versions

The release version follows `YYYY.MM.N`, with `N` starting at 1 each month. Build numbers advance across months and include intervening builds on main. A stable release receives its own tag. The Git tag is `vYYYY.MM.N`, and the release title is `YYYY.MM.N · Build B`.
