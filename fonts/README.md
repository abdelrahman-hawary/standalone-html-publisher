# Embedded fonts

The publisher embeds WOFF2 subsets of the typefaces used by the documents. Keeping the font files and their layout metrics with the build makes rendering independent of the reader’s system fonts.

## Vendored faces

| Typeface | Version | Use in the publisher | License |
| --- | --- | --- | --- |
| [Inter](https://github.com/rsms/inter) | 4.001 | Controls, labels, and Latin fallback | [SIL Open Font License 1.1](licenses/Inter-OFL.txt) |
| [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) | 2.304 | Code listings and inline code | [SIL Open Font License 1.1](licenses/JetBrainsMono-OFL.txt) |
| [Noto Sans Math](https://github.com/notofonts/math) | 3.000 | Additional technical symbols, embedded as Notes Symbols | [SIL Open Font License 1.1](licenses/Noto-LICENSE.txt) |
| [DejaVu](https://dejavu-fonts.github.io/) | 2.37 | DejaVu Sans for figures and missing figure glyphs. DejaVu Sans Mono is embedded as Notes Mono Fallback. | [Bitstream Vera and public-domain notices](licenses/DejaVu-LICENSE.txt) |
| [Liberation Sans](https://github.com/liberationfonts/liberation-fonts) | 2.1.5 | Figure text, including SVGs that request Helvetica | [SIL Open Font License 1.1](licenses/LiberationSans-LICENSE.txt) |
| [Open Sans](https://github.com/googlefonts/opensans) | 1.10 | Figure text in semibold and bold | [Apache License 2.0](licenses/OpenSans-LICENSE.txt) |

## Package fonts

Static Source Serif 4 supplies the prose and main headings, Vazirmatn supplies Arabic text, and KaTeX supplies its math faces. Their npm packages and integrity hashes are recorded in [`package-lock.json`](../package-lock.json).

SVG figures keep the family names specified in their source. The build assigns the required fallback glyphs with `unicode-range`. If a character is missing, supply a licensed outline font with the required glyphs using [fallbackFonts](../docs/publishing.md#configuration-reference). The build reports uncovered characters. For emoji use an outline face that retains its drawings when subset to WOFF2. Generated HTML includes the applicable font notices.
