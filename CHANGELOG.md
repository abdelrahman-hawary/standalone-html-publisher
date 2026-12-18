# Changelog

## 2026.12.11 · Build 12

- Remove the reading-duration presentation, calculation, styles and related references from generated pages.
- Keep the page data model focused on content, layout and reader navigation.

## 2026.12.10 · Build 11

- Keep syntax highlighting reproducible under CPU load. Preserve very long lines as plain code.
- Support direct offline chapter navigation and separate links to Markdown sources in a catalog.
- Resolve companion links from the library folder and keep them from replacing the reader.
- Drop empty table headers from imported layouts and leave decorative images unnumbered.
- Verify local contents links and companion paths before publication.

## 2026.12.9 · Build 10

- Preserve chapter and catalog text in standalone readers. Activate links only inside a library with matching pages, including links to published HTML headings.
- Track reference-style images in listed documents using the same Markdown parser and local path checks as rendering. Ignore image examples inside code.
- Check configured fallback fonts again after replacement and report uncovered glyphs before creating an incomplete offline edition.
- Distinguish repeated titles in search results with a selected heading or document number, without exposing folder names.
- Exercise chapter identity, catalog return and renamed standalone pages during library verification.

## 2026.12.8 · Build 9

- Track local image assets referenced by listed pages so staged builds expire when a diagram changes.
- Keep library-only chapter links out of independent readers until the library verifies their targets.
- Harden selected-file validation and refuse staging inside source or publication trees.
- Preserve nested collection folders and support direct links to published HTML pages beside a catalog.

## 2026.12.7 · Build 8

- Keep the author’s figure number in the caption, accessible control and expanded view. Unnumbered figures retain automatic labels.
- Keep short table headings and page numbers together on phones. Wide tables scroll inside the reading column.

## 2026.12.6 · Build 7

- Publish linked books and reference material. Resolve Markdown destinations after filename mapping, retain page anchors, keep companion files in their existing folders and check chapter and section targets in the browser.
- Read footnotes in place, follow backlinks, display task lists, and render inline keyboard keys, subscripts and superscripts. Preserve formatted titles and opening material.
- Embed JPEG, WebP and GIF images alongside PNG and SVG, including inside paragraphs. Load additional Shiki grammars on demand. Accept indented listings and fence metadata.
- Refresh the dark indigo and light pearl palettes. Filter the outline by heading and switch themes from the toolbar.
- Verify large collections with an explicit two-width profile. The full interaction, contrast, font and reflow checks remain the default. Check local font additions and image changes against the staged manifest.
- Ship a source archive with locked dependencies and public examples. CI installs it in a fresh directory and compares the generated documents byte for byte.

## 2026.12.5 · Build 6

Introduced the verified offline study library, independent readers with collapsible sections and recoverable publication. See the [release history](https://github.com/abdelrahman-hawary/standalone-html-publisher/releases) for earlier builds.
