# Standalone HTML Publisher

Turn Markdown study material into self-contained HTML. Each document opens directly from disk, works offline, and carries its own fonts, equations, highlighted code, diagrams, and reading controls. Nothing is published until the staged files pass verification in a real browser.

[Download the field reference](https://github.com/abdelrahman-hawary/standalone-html-publisher/releases/download/v2026.12.1/field-reference.html) · [Download the measurement exercises](https://github.com/abdelrahman-hawary/standalone-html-publisher/releases/download/v2026.12.1/measurement-exercises.html) · [Build the examples](#quick-start)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/field-reference-dark.png">
  <img src="docs/media/field-reference-light.png" alt="The field reference example in the reader: a glass toolbar with the section title and reading progress over a reading sheet, with a centimetre ruler figure pointing at 125 cm.">
</picture>

[Light preview](docs/media/field-reference-light.png) · [Dark preview](docs/media/field-reference-dark.png) · [Example sources](examples/content/)

## What you get

- **A reader made for long study sessions.** A calm serif reading sheet floats over a dim, lit background, with controls on a floating glass toolbar. There is a deep night theme and a separately designed day theme, adjustable text size, and contents that stay out of the way until needed.
- **Content kept exactly.** TeX is rendered at build time and kept in the output. Code is highlighted with contrast checked in both themes and copies exactly as written. SVG, PNG, and Mermaid figures stay crisp and open in a zoomable viewer.
- **Layout that follows the content.** The sheet is as wide as the document's widest figure, listing, or table needs, from a 320 px phone to a 2560 px monitor. Wide material pans in place, never the page.
- **Questions that work as exercises.** Lettered choices sit in wrapping columns. Answers and worked solutions can be hidden, and the control appears only in documents that have them.
- **Fail-safe publication.** Build, verify, and publish are separate steps. Publication installs exactly the bytes that passed and checks every installed file by SHA-256.

## Quick start

Use Git and Node.js 24 or later. The commands below use a POSIX shell. See the [Playwright system requirements](https://playwright.dev/docs/intro#system-requirements).

```sh
git clone https://github.com/abdelrahman-hawary/standalone-html-publisher.git &&
  cd standalone-html-publisher &&
  npm ci --ignore-scripts &&
  npx playwright-core install chromium &&
  config=examples/example.config.json &&
  npm run build -- --config "$config" &&
  npm run verify -- --config "$config" &&
  npm run publish -- --config "$config"
```

The two documents are ready to open in `examples/output/`. The example configuration requires Chromium verification only. A collection's default requires Chromium, Firefox, and WebKit.

## Workflow

![Build, then Verify, then Publish.](docs/media/publishing-workflow.svg)

1. **Build** renders every Markdown source into a staging directory and records a manifest of SHA-256 digests.
2. **Verify** reconciles each document with its source and exercises it in a browser engine:
   - widths from 320 to 2560 px, both themes, three text sizes, landscape, and zoom;
   - keyboard access and the reading controls;
   - no network requests.
   
   A complete pass records a stamp for that exact build.
3. **Publish** installs the stage only when every required engine has stamped the same build. It then rehashes the installed files and reports any stale HTML.

## Documentation

- [Publishing guide](docs/publishing.md): configuration, authoring conventions, the build, verify and publish commands, and how the code is organized.
- [Reader design system](docs/design-system.md): layers, themes, type, spacing, and components.
- [Version 2026.12.1 · Build 2](https://github.com/abdelrahman-hawary/standalone-html-publisher/releases/tag/v2026.12.1): release notes and downloads.
- The publisher and example content use the [MIT License](LICENSE). See [font provenance and notices](fonts/README.md) for the fonts embedded in the output.
