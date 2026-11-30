# Fonts

Fonts are vendored so that every build embeds the same glyphs, whatever is installed on the
machine. The build subsets each face to the characters the corpus uses and inlines it as WOFF2.

| File | Family as embedded | Version | License | Source |
| --- | --- | --- | --- | --- |
| `Inter-Regular.ttf`, `Inter-Italic.ttf`, `Inter-SemiBold.ttf` | Inter 400, 400 italic, 600 (text) | 4.001 | SIL OFL 1.1 (`licenses/Inter-OFL.txt`) | rsms/inter 4.001 (git 9221beed3), from the local font install |
| `JetBrainsMono-Regular.otf` | JetBrains Mono 400 (code) | 2.304 | SIL OFL 1.1 (`licenses/JetBrainsMono-OFL.txt`) | Fedora `jetbrains-mono-fonts` |
| `NotoSansMath-Regular.ttf` | Notes Symbols (symbols Inter lacks) | 3.000 | SIL OFL 1.1 (`licenses/Noto-LICENSE.txt`) | Fedora `google-noto-sans-math-fonts` |
| `DejaVuSansMono.ttf` | Notes Mono Fallback (symbols JetBrains Mono lacks) | 2.37 | Bitstream Vera / public domain (`licenses/DejaVu-LICENSE.txt`) | freedesktop.org runtime 25.08 |
| `DejaVuSans.ttf`, `DejaVuSans-Bold.ttf` | DejaVu Sans (figures) and gap fill for other figure families | 2.37 | as above | freedesktop.org runtime 25.08 |
| `LiberationSans-Regular.ttf`, `-Bold.ttf`, `-BoldItalic.ttf` | Liberation Sans and Helvetica (figures; metric-compatible with Arial/Helvetica) | 2.1.5 | SIL OFL 1.1 (`licenses/LiberationSans-LICENSE.txt`) | Fedora `liberation-sans-fonts` |
| `OpenSans-Semibold.ttf`, `OpenSans-Bold.ttf` | Open Sans (figures) | 1.10 | Apache 2.0 (`licenses/OpenSans-LICENSE.txt`) | Fedora `open-sans-fonts` |

Source Serif 4 400, 600 and 400 italic (prose and headings), Vazirmatn (Arabic) and the KaTeX
math fonts come from their npm packages, pinned with registry integrity hashes in
`package-lock.json`. The build uses the static Source Serif 4 instances. An optical-size
variable candidate showed inconsistent spacing in Chromium on Linux during visual trials.

Figure faces are registered under the family names the SVG figures already request, so the
figures render with the metrics they were drawn with and the SVG files stay untouched. Where a
figure family lacks a glyph (Liberation Sans has no `∠` or `⇒`), DejaVu Sans supplies exactly
those characters through `unicode-range`. The build stops if any character in the corpus has
no embedded glyph.
