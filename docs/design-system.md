# Reader design system

Every generated document carries the same reader. It is built for long study sessions: a calm reading sheet floats over a dim, lit environment, and the controls float above the sheet on glass. The sources are in `src/reader/styles/`, in the order they are embedded, and in `src/render/theme.mjs`.

## Layers

| Layer | Role | Treatment |
| --- | --- | --- |
| Ground | The environment | Fixed radial light sources over a deep ground, with a vignette. Never behind text without the sheet in between. |
| Sheet | The reading surface | Nearly opaque fill, a hairline edge, a top highlight, and a long soft shadow. No blur, so text over it never shimmers. |
| Glass | Toolbar, contents, reading settings, viewer bars | Translucent fill with `backdrop-filter: blur(22px) saturate(170%)`, an inner edge, a top highlight, and an elevation shadow. Falls back to an opaque fill where blur is unsupported or reduced transparency is requested. |

## Themes

Both themes are composed separately rather than inverted. Each collection supplies one accent per theme; the other tones are mixed from it in OKLab, so tints stay on hue.

| Token | Night | Day |
| --- | --- | --- |
| Ground | blue-black `#020308`, tinted 3% toward the accent | porcelain `#E3E7EF`, tinted 5% |
| Sheet | `#0A0D14`, tinted 2% | `#FBFCFE`, tinted 1% |
| Ink, secondary, tertiary | `#E9EBF1`, `#B9BFCC`, `#9198AA` | `#11141D`, `#363D4E`, `#545C6F` |
| Headings | ink mixed 38% toward the accent | accent darkened 42% |
| Code well | a shade deeper than the sheet | a shade cooler than the sheet |
| Correct answer | `#5FD69A` | `#13703F` |

The build refuses a palette that misses its contrast floor: 7:1 for body and heading text, 4.5:1 for secondary text, accents, code, and answer labels. It also refuses a collection whose accent hue sits within 15° of the correct-answer green. Syntax-highlighting colours are moved only in lightness until they reach 4.6:1 on the code well.

Theme preference is **Auto** (follow the system), **Light**, or **Dark**. It is applied before first paint and saved per configuration.

## Type

| Role | Face | Notes |
| --- | --- | --- |
| Reading text, bold emphasis, section headings, title | Source Serif 4, 400 and 600, with italic | `line-height: 1.65`; titles balance their lines. |
| Interface, labels, question titles | Inter, 400 and 600 | Character variants `cv11` and `ss03`. |
| Code | JetBrains Mono | Ligatures off; DejaVu Sans Mono fills missing glyphs so columns stay aligned. |
| Arabic | Vazirmatn | Embedded only in documents that contain Arabic. |
| Symbols | Noto Sans Math | Fallback for symbols the text faces lack. |
| Equations | KaTeX fonts | Set at 1.07 of the surrounding text. |

Every face is subset to the characters its document uses and embedded as WOFF2. A number and its unit (`8.5 A`, `4.7 kΩ`, `45 min`) stay on one line unless the sheet is narrower than 16 units; the original space is kept.

The reading unit `--u` is `clamp(1.0625rem, 0.96rem + 0.29vw, 1.375rem)`, about 17 px on a phone and 22 px on a large monitor, times the reader's text size (80% to 150%). Prose keeps a measure of 34 units (about 70 characters). Section numbers and question numbers hang 3.25 units into the margin once the sheet has room, so headings and text share one left edge.

## Space and shape

- Sheet padding `--pad`: `clamp(1.15rem, 0.4rem + 3.4vw, 4.25rem)`. Page edge `--edge`: `clamp(0.75rem, 0.2rem + 2.4vw, 2.75rem)`. Below 36 rem the sheet becomes the screen.
- Radii: sheet 1.5 rem, panels 0.875 rem, controls 0.625 rem, chips and pills fully round.
- The toolbar and popovers are sized in rem, so the reader's text size never pushes a control off screen. Every control is at least 40 px tall.

## Width follows content

The sheet is a container sized in text units. The build measures what each document holds and writes `--sheet-em`: 40.5 units for prose, 46 when it has display maths, and up to 64 for its widest figure, listing, or table. Prose stays centred at its measure; equations, code, tables, and figures take the width they need, centred on the same axis. Figures keep a preferred width at which their labels read at about body size. On a narrower screen they pan instead of shrinking past an 11 px label floor, and the viewer shows them whole.

## Components

- **Title block**: the course code and name on one quiet line, then the title, any subtitle, and the document's place in its series as a small tag, closed by a hairline. It carries no generated counts or reading estimates.
- **Toolbar**: collection code and running section title, then Contents, Hide answers (only in documents with answers), and Reading settings. It slides away while reading downward and returns on the way back up or on focus. A hairline shows reading progress.
- **Contents**: a popover below the toolbar with the number of sections and hanging section numbers. The current section is marked with an accent bar. A link places its heading just below the toolbar, and the toolbar names that section.
- **Reading settings**: a segmented Auto/Light/Dark control and a text-size stepper.
- **Equations**: display maths breaks only after a top-level relation or operator, never inside brackets. An equation slightly too wide is set up to 12% smaller; beyond that it pans and offers **Inspect equation**, which opens it as zoomable text in the viewer, at reading size from the start of its lines.
- **Code**: a well with a language label and a Copy control that copies the listing exactly. A listing without a language keeps only the Copy control, tucked into its top corner. Highlighting colours SQL syntax templates such as `SELECT [ALL | DISTINCT]` by their keywords and leaves the brackets as written. Long lines scroll inside the block, and wrap with a hanging indent on narrow sheets.
- **Figures**: a white plate (dimmed slightly at night) with a numbered caption and **Expand figure**. The viewer zooms by wheel, pinch, buttons, or `+` and `-`, pans by drag or arrow keys, fits with `0`, and closes with Escape, returning focus to the control that opened it.
- **Questions**: questions hang their number like headings. Choices are lettered chips in equal columns sized by the longest option, wrapping to as many columns as fit. Answers and solutions are tinted panels that a reader can hide to test themselves.

## Motion and accessibility

Transitions are short and use a single ease-out curve, and they are removed under `prefers-reduced-motion`. Focus is always visible as a 2 px accent ring. The document has a skip link, landmarks, and a heading outline. Popovers and the viewer manage focus and announce their state. The layout reflows at 320 CSS pixels, at 400% zoom, and with WCAG text spacing applied without clipping or page-level horizontal scrolling. Print uses the light theme without the background, toolbar, or controls.
