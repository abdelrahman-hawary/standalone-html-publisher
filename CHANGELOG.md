# Changelog

## 2026.12.9 · Build 10

- Keep isolated CJK and Emoji characters readable through the reader's local system fallback when no bundled face covers them.
- Rebuild the complete 351-document personal library without rejecting otherwise valid sources for a missing optional glyph.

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
- Refresh the dark indigo and light pearl palettes. Filter the outline by heading, switch themes from the toolbar and see a reading estimate separate from the title.
- Verify large collections with an explicit two-width profile. The full interaction, contrast, font and reflow checks remain the default. Check local font additions and image changes against the staged manifest.
- Ship a source archive with locked dependencies and public examples. CI installs it in a fresh directory and compares the generated documents byte for byte.

## 2026.12.5 · Build 6

Introduced the verified offline study library, independent readers with collapsible sections and recoverable publication. See the [release history](https://github.com/abdelrahman-hawary/standalone-html-publisher/releases) for earlier builds.
