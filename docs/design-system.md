# Reader design system

The reader is built for hours of study on a dark screen: a black ground, a sheet a step above it, and three jewel colors that each have one job. It opens dark. A light theme is available from Reading settings, and print always uses it. Styles live in `src/reader/styles/` and the palettes in `src/render/theme.mjs`.

## Surfaces

| Surface | Role | Dark | Light |
| --- | --- | --- | --- |
| Ground | Margins and the docked contents | `#03040D` | `#EAEEF8` |
| Well | Code and publisher-drawn diagrams, set into the sheet | `#040611` | `#F3F4F9` |
| Sheet | Reading surface | `#0A0E1D` | `#F9FAFE` |
| Surface | Toolbar, popovers, viewer controls, choices | `#12182D` | `#F1F3F9` |
| Raised | Inline code, choice keys, the current section | `#1A2037` | `#E5E9F3` |

Each step is a small rise in lightness with a trace of indigo, separated by hairlines. All surfaces are opaque: nothing is blurred or translucent, so text keeps its contrast and scrolling stays cheap. The title field has a restrained sapphire wash that ends within 18 rem. A narrow accent rule marks the start of the reading column.

## Color roles

| Role | Dark | Light |
| --- | --- | --- |
| Text, secondary, tertiary | `#D4DBEA`, `#B7BECE`, `#97A3C0` | `#1D2337`, `#3A3F50`, `#575D71` |
| Section headings, sapphire | `#83AEFF` | `#1043A8` |
| Subheadings, section and question numbers, violet | `#C1A0FB` | `#622AA1` |
| Key terms in bold, turquoise | `#4BD4CD` | `#025956` |
| Inline code, azure | `#94CCF3` | `#194781` |
| Column headings, on indigo | `#C3C6F8` | `#36347D` |
| Correct answers, emerald | `#49D18C` | `#02633A` |

These colors are the same in every collection. The collection accent identifies the document and the reader's place in it: the code tag, progress line, links, focus ring and selected controls.

The palettes are written in OKLCH and converted to sRGB by the build (with [culori](https://culorijs.org)), which refuses a color outside sRGB. It also refuses a palette that misses its contrast floor (7:1 for body text and headings, 4.5:1 for everything smaller or secondary, measured against the surface each color sits on) and an accent within 15° of the correct-answer hue. The verifier then measures the contrast of all text as the browser paints it.

Emerald is reserved for correct answers and always comes with a check mark or the word "Answer". Listings use the same hues: violet keywords, sapphire functions, turquoise strings, azure types and orchid numbers.

Theme preference is **Auto** (follow the system), **Light**, or **Dark**, the default. It is applied before first paint and saved per configuration.

## Type

| Role | Face | Notes |
| --- | --- | --- |
| Reading text, bold emphasis, section headings, title | Source Serif 4, 400 and 600, with italic | `line-height: 1.74`, slightly tighter on narrow sheets. Titles balance their lines. |
| Interface, labels, subheadings | Inter, 400 and 600 | Character variants `cv11` and `ss03`. |
| Code | JetBrains Mono | Ligatures off; DejaVu Sans Mono fills missing glyphs so columns stay aligned. |
| Arabic | Vazirmatn, 400 and 600 | `line-height: 1.85`. Never letterspaced, slanted or synthetically bolded. Embedded only in documents that contain Arabic. |
| Symbols | Noto Sans Math | Fallback for symbols the text faces lack. |
| Equations | KaTeX fonts | Set at 1.07 of the surrounding text. |

Text faces are subset to the characters the collection uses and embedded as WOFF2. A number and its unit (`8.5 A`, `4.7 kΩ`, `45 min`) stay on one line unless the sheet is narrower than 16 units; the original space is kept.

The reading unit `--u` is `clamp(1.0625rem, 0.96rem + 0.29vw, 1.375rem)`, about 17 px on a phone and 22 px on a large monitor, times the reader's text size (80% to 150%). Prose keeps a measure of 34 units (about 70 characters). Section numbers and question numbers hang 3.25 units into the margin once the sheet has room, so headings and text share one left edge.

## Direction

The configured `language` sets the page direction, and a right-to-left page mirrors everything: contents on the right, controls on the left, progress from the right. Inside a page, a block that reads the other way carries its own direction and language. The first letter decides, skipping inline code, math, and question or choice keys; a mostly Arabic line that opens with a Latin name stays Arabic. A list or table follows its first entry. In a table, a cell in the other script keeps its column's alignment. Code, equations, and quantities such as `125 cm` always read left to right. Arabic has no italic, so emphasis there is semibold.

## Space and shape

- Sheet padding `--pad`: `clamp(1rem, 0.28rem + 3.4vw, 4rem)`. Page edge `--edge`: `clamp(0.75rem, 0.15rem + 1.9vw, 2.5rem)`. Below 36 rem the sheet becomes the screen.
- Radii: sheet, panels and blocks 0.75 rem, controls 0.5 rem.
- The toolbar and popovers are sized in rem, so the reader's text size never pushes a control off screen. Toolbar buttons are 40 px tall at the default browser font size.

## Width follows content

The sheet is a container sized in text units. The build measures what each document holds and writes `--sheet-em`: 40.5 units for prose, 46 when it has display maths, and up to 64 for its widest figure, listing, or table. Prose stays centred at its measure; equations, code, tables, and figures take the width they need, centred on the same axis. Figures keep a preferred width at which their labels read at about body size. On a narrower screen they pan instead of shrinking past an 11 px label floor, and the viewer shows them whole.

## Library and reader

Opening a lecture from disk starts the reader immediately with its own controls. Opening from the library adds a library button in the same toolbar. The previous document button appears only after opening a second document. Both controls belong to the library window and use the same icons, type and focus rings as the reader.

The library uses the same OKLCH palette as the reader. Course codes and group headings keep their collection accents. Below 54 rem the course list wraps above the search field, retaining full accessible names. Below 36 rem the document label sits above its title. Search matches the chosen course or all loaded courses. Returning to the list keeps the search, collapsed groups and scroll position.

Wide tables pan within the reading sheet. The first column stays visible when it takes up at most 40% of the viewport inside the table. Wider cells scroll normally to leave space for the values.

Reading preferences for theme and type size are shared when local storage is available. The hidden-answer preference belongs to the individual document. The return control keeps the position within a block when following a contents link. The library keeps two live readers, including their folds and scroll positions. Closing the tab ends that navigation session.

## Components

- **Title block**: the course code and name on one quiet line, then the title, any subtitle, and the document's place in its series as a small tag, closed by a hairline. The separate reading estimate assumes 220 words per minute and rounds up. It ignores link destinations and markup.
- **Toolbar**: hangs from the top edge of the window, as wide as the sheet. Contents comes first, on the side where it opens, then the collection code and running section title. Hide answers (only in documents with answers) and Reading settings sit at the other end, with a quick theme switch where space permits. It slides away while reading downward and returns on the way back up or on focus. A thin line tracks scroll position, with a percentage above 32 rem. Both pause while sections are folded. Expanding every section restores the indicator.
- **Contents**: a local search narrows the outline to matching titles without changing saved folds. The outline appears for multiple sections or one section with subsections. From 85 rem up the list docks beside the sheet, where the Contents button puts it away and brings it back; the sheet slides to the centre and the choice is saved. Below that width the same list opens as a popover. The branch being read opens by itself and closes afterwards, and a branch the reader opened or closed stays that way. The current entry uses bold text on a raised surface, and its section is bold above it. A link places its heading just below the toolbar, and the toolbar names that section. After a jump from the body, **Return to reading position** brings the original block back to the reading line even after resizing text.
- **Sections**: each section folds under its heading with a chevron at the end of the line, and the button at the top of the contents folds or opens them all, which turns the page into an outline. Folded headings close up to an even rhythm. A link to a folded heading or any of its subsections expands the section before moving focus. Browser search also reveals matches where supported. Folding lasts until the page is closed. Print always includes every section.
- **Reading settings**: a segmented Auto/Light/Dark control and a text-size stepper.
- **Equations**: display maths breaks only after a top-level relation or operator, never inside brackets. An equation slightly too wide is set up to 12% smaller; beyond that it pans and offers **Inspect equation**, which opens it as zoomable text in the viewer, at reading size from the start of its lines.
- **Code**: a well with a language label and a Copy control that copies the listing exactly. When clipboard access is blocked, the reader selects the code and announces the fallback so it can be copied manually. A listing without a language keeps only the Copy control, tucked into its top corner. Highlighting colours SQL syntax templates such as `SELECT [ALL | DISTINCT]` by their keywords and leaves the brackets as written. Long lines scroll inside the block, and wrap with a hanging indent on narrow sheets.
- **Icons**: [Lucide](https://lucide.dev), drawn inline at 15 to 20 px with the color of their label.
- **Figures**: a numbered caption and **Expand figure**. Supplied SVG and bitmap figures are drawn for white paper, so in the dark theme their white becomes a soft plate (`#DADEE6`) and their colors stay. Mermaid diagrams, which the publisher draws, turn dark with their hues kept. The viewer zooms by wheel, pinch, buttons, or `+` and `-`, pans by drag or arrow keys, fits with `0`, and closes with Escape, returning focus to the control that opened it.
- **Questions**: questions hang their number like headings. Choices are lettered cards in equal columns sized by the longest option, wrapping to as many columns as fit. Short answers are tinted panels; worked answers and solutions follow a labelled rule. A reader can hide both to test themselves.

## Motion and accessibility

Motion only confirms an action: popovers ease in from the toolbar, a change of theme or a folded section cross-fades, a contents branch grows open, and a revealed solution settles into place. It lasts at most 0.28 s, and none of it applies under `prefers-reduced-motion` or in print. Hiding answers, changing the text size, folding every section, or putting the contents away keeps the line being read where it is. Focus is always visible as a 2 px accent ring, and moving it through the toolbar never scrolls the page. The document has a skip link, landmarks, and a heading outline. Popovers and the viewer manage focus and announce their state. The layout reflows at 320 CSS pixels, at 400% zoom, and with WCAG text spacing applied without clipping or page-level horizontal scrolling. Print uses the light theme without the ground, toolbar, or controls, and shows every answer.
