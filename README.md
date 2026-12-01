# Standalone HTML Publisher

Publish technical handbooks, reference material, and exercises from Markdown as self-contained HTML. Each file opens directly in a browser, with fonts, diagrams, equations, and reading controls available offline.

[Download the field reference](https://github.com/abdelrahman-hawary/standalone-html-publisher/releases/download/v2026.11.1/field-reference.html) · [Download the measurement exercises](https://github.com/abdelrahman-hawary/standalone-html-publisher/releases/download/v2026.11.1/measurement-exercises.html) · [Build the examples](#quick-start)

Open either saved file in a browser.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/field-reference-dark.png">
  <img src="docs/media/field-reference-light.png" width="680" height="616" alt="Field measurement reference showing a ruler at 125 centimetres and its conversion to 1.25 metres.">
</picture>

[Light preview](docs/media/field-reference-light.png) · [Dark preview](docs/media/field-reference-dark.png) · [Example sources](examples/content/)

## Quick start

Use Git and Node.js 24 or later. The commands below use a POSIX shell. [Playwright system requirements](https://playwright.dev/docs/intro#system-requirements).

```sh
git clone https://github.com/abdelrahman-hawary/standalone-html-publisher.git &&
  cd standalone-html-publisher &&
  npm ci --ignore-scripts &&
  npx playwright-core install chromium &&
  config=examples/example.config.json &&
  stage=$(mktemp -d) &&
  npm run build -- --config "$config" --out "$stage" &&
  npm run verify -- --config "$config" --out "$stage" &&
  npm run publish -- --config "$config" --out "$stage"
```

The two documents are ready to open in `examples/output/`.

## Publishing workflow

![Build, then Verify, then Publish.](docs/media/publishing-workflow.svg)

Build writes the HTML to staging. Verify checks text coverage, code, TeX, figure counts, and reading behavior for the documents and browser selected. Publish checks the staged inventory and installs those same files.

The reader supports light and dark themes, text sizing, browser zoom, and code copying. Select **Expand figure**, then **+** (Zoom in) to inspect detail using the keyboard, a pointer, or touch. Marked exercises offer a control for hiding answers.

## Documentation

- [Publishing guide](docs/publishing.md) covers collection layout, authoring conventions, verification, and distribution.
- [Version 2026.11.1 · Build 1](https://github.com/abdelrahman-hawary/standalone-html-publisher/releases/tag/v2026.11.1) provides the release notes and downloads.
- The publisher and example content use the [MIT License](LICENSE). See [font provenance and notices](fonts/README.md) for the fonts embedded in the output.
