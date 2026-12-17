# Standalone HTML Publisher

Publish Markdown books, technical references and study guides as self-contained HTML. Each document opens directly from disk, works offline, and carries its own fonts, equations, highlighted code, diagrams, and reading controls. Nothing is published until the staged files pass verification in a real browser.

[Install or update](docs/development.md) · [Build the examples](#quick-start) · [Publishing guide](docs/publishing.md) · [Changelog](CHANGELOG.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/field-reference-dark.png">
  <img src="docs/media/field-reference-light.png" alt="Field measurement reference with a docked section index, a progress indicator and a ruler pointing at 125 cm.">
</picture>

[Light preview](docs/media/field-reference-light.png) · [Dark preview](docs/media/field-reference-dark.png) · [Example sources](examples/content/)

The previews show **2026.12.10 · Build 11**. [Download the latest stable examples](https://github.com/abdelrahman-hawary/standalone-html-publisher/releases/latest). Extract the example archive before opening the library.

## Two ways to read

Open any document directly for a fully offline reader. Rename it, move it, or share it by itself. The file never looks for a catalog. By default, references to other chapters stay readable as plain text until you select the related pages in the library.

For a collection, open **Library.html** and choose its folder or select published HTML files. Browse the available collections, search titles and text, then use **Contents** inside a document. **Library** restores your list. The back arrow switches between the last two documents, keeping your place and any hidden answers. Only files selected for the current session and matching this edition are included.

[Library preview](docs/media/library.png) · [How offline selection works](docs/publishing.md#offline-library)

## What you get

- **Book navigation.** Filter the outline by section title. Press Enter to jump or Escape to clear the query. Follow footnotes back to their references. The library recognizes renamed readers. For a collection that stays together on disk, [relative links](docs/publishing.md#configuration-reference) also let readers follow chapters directly. Moving a single document preserves its internal tools, but links to other files need their targets.

- **A reader for long study sessions.** Pages open on deep black with clear blue, violet and turquoise accents; a light theme and one that follows the system are a click away. The text size changes without touching the controls.
- **Navigation that folds away.** Contents list every section and its parts and follow your place. Dock them beside the page on a wide screen or put them away; on smaller screens they open from the toolbar. Fold any section, or all of them into an outline, and your place on the page holds.
- **Arabic and English.** Right-to-left documents mirror the whole page, and Arabic passages inside English ones keep their own direction, face and weight.
- **Content kept exactly.** TeX is rendered at build time and kept in the output. Code is highlighted with contrast checked in both themes and copies exactly as written. Local JPEG, PNG, WebP, GIF and SVG files are embedded. Standalone figures and Mermaid diagrams open in a zoomable viewer.
- **Layout that follows the content.** The sheet is as wide as the document's widest figure, listing, or table needs, from a 320 px phone to a 2560 px monitor. Wide material pans in place, never the page.
- **Questions that work as exercises.** Lettered choices sit in wrapping columns. Answers and worked solutions can be hidden, and the control appears only in documents that have them.
- **Fail-safe publication.** Build, verify, and publish are separate steps. Changing the source, a figure or the configuration invalidates the staged build. Publication installs exactly the bytes that passed and checks every installed file by SHA-256.

## Quick start

Build on Linux with Git, Node.js 24 or later, util-linux `flock` and a local filesystem supporting directory locks and rename. Reading the resulting HTML only requires a current browser. See the [Playwright system requirements](https://playwright.dev/docs/intro#system-requirements).

```sh
git clone https://github.com/abdelrahman-hawary/standalone-html-publisher.git &&
  cd standalone-html-publisher &&
  npm ci --ignore-scripts &&
  npx playwright-core install chromium &&
  config=examples/example.config.json &&
  npm run build -- --config "$config" &&
  npm run verify -- --config "$config" &&
  npm run library -- --config "$config" &&
  npm run publish -- --config "$config"
```

Open `examples/Library.html` and choose `examples/output/`, or open either example directly. The example configuration requires Chromium verification only. A collection's default requires Chromium, Firefox, and WebKit.

## Workflow

![Build, verify, optionally add a library, then publish.](docs/media/publishing-workflow.svg)

1. **Build** renders every Markdown source into a staging directory and records a manifest of SHA-256 digests.
2. **Verify** reconciles each document with its source and exercises it in a browser engine:
   - widths from 320 to 2560 px, both themes, three text sizes, landscape, and zoom;
   - keyboard access and the reading controls;
   - no network requests.

   The default profile runs this full matrix. The optional [collection profile](docs/publishing.md#verification-profiles) checks each page at two widths. A complete pass records a stamp for that exact build.
3. **Library** optionally builds and checks the offline entry point in a browser.
4. **Publish** installs the stage only when every required engine has stamped the same build. It checks the installed bytes and keeps an undo journal until the checks pass. If interrupted, run `npm run recover -- --config FILE`. [Recovery and storage requirements](docs/publishing.md#recovery).

## Documentation

- [Publishing guide](docs/publishing.md): configuration, authoring conventions, the build, verify, library and publish commands, and how the code is organized.
- [Reader design system](docs/design-system.md): surfaces, color roles, type, spacing, and components.
- [Publisher CI](https://github.com/abdelrahman-hawary/standalone-html-publisher/actions/workflows/ci.yml) checks the locked dependency tree, runs `npm test`, rebuilds the public examples twice, exercises the three browser engines and compares the installed bytes.
- The publisher and example content use the [MIT License](LICENSE). The output also embeds fonts ([provenance and notices](fonts/README.md)) and [Lucide](licenses/Lucide-LICENSE.txt) icons.
