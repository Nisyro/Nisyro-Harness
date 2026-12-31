---
name: pptx
description: Create, read, inspect, edit, combine, or split PowerPoint presentations (.pptx) and templates (.potx), including pitch decks, slide layouts, charts, tables, icons, speaker notes, and comments. Trigger whenever deck, slides, presentation, .pptx, or .potx is involved.
---

# PPTX in Nisyro

- **Privacy vs share:** Never save previews, rendered slide images, thumbnails, preview PDFs, unpacked directories, or temporary scripts in `chat-share` (shared deliverables). Put all previews and scratch files in `chat-sessions` (private working directory). Put only finished deliverables in `chat-share` or the project directory.
- **Built-in local tools:** Prefer `nisyro` `office_read` (outline, `slide`/`slides`/`slideRange`, `part`, `partPath` XML, `regex`/`maxChars`), `office_check` (bounds, `overlaps`, `smallFonts`, `placeholderLeftovers`, `chartIssues`, `slidesWithAnimations`), and `office_render` (up to 16 slides, `pageRange`, `includeNotes`, `region` crop, `media` images). `.pptx`/`.potx`/`.ppsx`/`.pptm` up to 512 MiB.
- **Environment & shell:** Run code via `command` matching the active shell (PowerShell 5.1, cmd, or Bash). Third-party packages and CLIs (`pptxgenjs`, `python-pptx`, `defusedxml`, `react-icons`, `sharp`, LibreOffice) are NOT preinstalled — check availability before use. On Windows, use Python `zipfile` instead of POSIX `zip`/`unzip`.
- **Starter files, co-editing & uploads:** Before creating a new file in `chat-share`, check whether a starter or referenced `.pptx` already exists there (e.g. `新演示文稿.pptx` / `New presentation.pptx`). Update or overwrite it in place (atomically) instead of creating a second file, and if it still has a default placeholder name, you may rename it in place to a fitting `.pptx` name. Preserve untouched XML parts when editing an existing deck so Nisyro's live Office editor merges cleanly. Copy read-only uploads before editing.
- **Navigation:** Use `read_skill` with `outline: true`, then `section` to jump straight to a section below.

# PPTX creation, editing, and analysis

A `.pptx` is a ZIP archive of XML parts. Choose your approach by task:

| Task                                     | Approach                                                                                                                                                                                                                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Read & diagnose**                      | `nisyro` `office_read` + `office_check` (or `document-reading` / `prepare_document` for local Markdown + image extraction)                                                                                                                                                                 |
| **Visual QA / pick template layouts**    | `nisyro` `office_render` (up to 16 one-based slides per call, `pageRange`, `includeNotes`, `region` crop, `media` images, returns `totalPages`) — skip PDF/`pdftoppm`/`thumbnail.py`                                                                                                       |
| **Create new deck / fill blank starter** | Write a `pptxgenjs` script (check `node -e "require('pptxgenjs')"` first) and build as a [Structured deck](#structured-decks) unless the user asks for a quick throwaway; overwrite an existing blank starter `.pptx` in `chat-share` in place (and rename if it still has a default name) |
| **Edit existing deck / template**        | Unpack to `chat-sessions/unpacked/` with Python `zipfile` → structural slide ops → edit `ppt/slides/slideN.xml` → clean orphans → repack                                                                                                                                                   |

## Creating with pptxgenjs — gotchas

Check availability first (`node -e "require('pptxgenjs')"`). If missing, install it inside a scratch directory under `chat-sessions` (or the workspace when appropriate) with npm.

- **Set `pres.layout` before adding slides.** The default canvas is `LAYOUT_16x9` = **10" × 5.625"**, not 13.3" wide. Coordinates past the edge are written, not clamped — the shape simply sits off the slide. (`LAYOUT_WIDE` is 13.3" × 7.5".)
- **Hex colors: never `#`, never 8 digits.** Use `color: "FF0000"`. Both `"#FF0000"` and alpha baked into hex (`"00000020"`) **corrupt the file**. For translucency: `transparency: 0-100` on fills and images, `opacity: 0.0-1.0` on shadows — each is silently ignored on the other.
- **Option objects are mutated in place** (values converted to EMU on first use). Never share one `shadow` or options object across two `add*` calls — construct a fresh object each time.
- **Shadow `offset` must be ≥ 0** — a negative offset corrupts the file. To cast a shadow upward, use `angle: 270` with a positive offset.
- **`letterSpacing` is silently ignored** — the real option is `charSpacing`.
- **Lists:** set `bullet: true` on each item, never a literal `•` (causes double bullets). Set `breakLine: true` on every array item except the last. Space bulleted paragraphs with `paraSpaceAfter`, not `lineSpacing` (creates huge gaps).
- **One `new pptxgen()` per output file** — never reuse an instance.
- **`rectRadius` only works on `ROUNDED_RECTANGLE`**, not `RECTANGLE`.
- **Gradient fills are not supported** — render a gradient PNG image in `chat-sessions` and use it as the background instead.
- **Every `addText` without a `placeholder` needs `isTextBox: true`** — without it the shape lacks `txBox="1"`, so screen readers announce text as a "graphic" instead of a text box. No visual change.
- **Text boxes have built-in internal padding** — set `margin: 0` whenever text must align with a shape, line, or icon at the same `x`.
- **Speaker notes go in `slide.addNotes("...")`** (plain text, once per slide), never in a text box on the slide.
- **Keep charts native.** Use `addChart()` for everything PowerPoint can chart (pass an array of `{ type, data, options }` for combos). For features the library does not expose (trendlines, error bars), compute the extra series yourself or post-process the generated OOXML — do not fall back to a rendered image. Only chart types PowerPoint has no native form for (Sankey, network, chord) go in as images.
- **Default charts render bare** — no title, no data labels, dated palette. Set `showTitle` + `title`, `showValue: true` + `dataLabelPosition`, `chartColors: [...]` from your palette, and quiet the frame (`catAxisLabelColor`/`valAxisLabelColor`, `valGridLine: { color, size }`, `catGridLine: { style: "none" }`, `showLegend: false` for a single series).
- **On a stacked bar or column chart, `dataLabelPosition` must be `ctr`, `inEnd`, or `inBase`.** `outEnd` **corrupts the file**.
- **A combo series using `secondaryValAxis`/`secondaryCatAxis` needs BOTH `valAxes` and `catAxes` on the chart options, two entries each.** Without both, pptxgenjs writes axis IDs it never declares, and PowerPoint **discards that chart** and reports the file as corrupt. Supplying only `valAxes` is not enough.
- **Never reorder the children of `<p:presentation>`.** pptxgenjs writes `<p:notesMasterIdLst>` right after `<p:sldIdLst>` and points both masters at one theme part. PowerPoint reads that happily — moving the element makes the deck unopenable.
- **Icons:** if `react-icons`, `react`, `react-dom`, and `sharp` are installed (check first), render SVG via `ReactDOMServer.renderToStaticMarkup`, rasterize with `sharp` at ≥ 256px, and pass `addImage({ data: "image/png;base64," + buf.toString("base64") })` — the `image/png;base64,` prefix is required.
- **`defineSlideMaster()` creates a slide _layout_, not a master** — one `slideLayoutN.xml` per call, under a single master you cannot change. Refer to them as layouts when talking to the user.
- **`pres.company` and `defineSlideMaster()` `title` are written into XML unescaped** — an `&` in either (e.g. `"Harrow & Sons"`) leaves `docProps/app.xml` or the layout unparsable. Write `&amp;` there, and in the matching `masterName`. `title`, `subject`, `author`, section titles, `objectName`, notes, and slide text are escaped automatically.

## Structured decks

A deck built on a theme, layouts, placeholders, and sections can be restyled in one place and edited cleanly in PowerPoint. Build every new deck this way unless the user asks for a quick throwaway:

1. **Theme first:** define `const THEME = { name, headFontFace, bodyFontFace, colors: { dk1, lt1, dk2, lt2, accent1, accent2, accent3, accent4, accent5, accent6, hlink, folHlink } }` with 6-digit hex colors (no `#`). `pres.theme` accepts `headFontFace` and `bodyFontFace` and nothing else. Name no font afterward — titles get the heading font, other text the body font — except on chart text (hard-coded Arial unless given `"+mn-lt"` for theme body font or `"+mj-lt"` for heading font).
2. **`const C = pres.SchemeColor` for every color** — `C.text1`/`C.text2` map to `dk1`/`dk2`, `C.background1`/`C.background2` map to `lt1`/`lt2`. **Hex-only exceptions** (read from `THEME`): `valGridLine.color`, `catGridLine.color`, `shadow.color`, and on a one-series bar chart `invertedColors` or more than one `chartColors`. Passing a scheme color there writes `<a:srgbClr val="bg2"/>` silently, which stops following theme changes.
3. **Sections:** call `pres.addSection({ title })` just before that section's first slide, then pass `sectionTitle` on every `addSlide`. Omitting it — or declaring all sections up front with auto-paged table continuations — drops slides into a stray `"Default-N"` section.
4. **One layout per slide frame** (`defineSlideMaster()`): title, section divider, title only, chart + commentary, table; add dark and light variants if the design alternates. Text regions are named placeholders carrying position, size, weight, and `color` — chart, image, and table placeholders need a `color` too, or prompt text and run arrays come out hard-coded `000000`. Footer text, logo, and `slideNumber` belong on the layout, never on individual slides.
5. **Fill by name:** call `addSlide({ masterName, sectionTitle })`, then `addText("…", { placeholder: "title" })` with no position, size, or color — placeholder options win, and unset properties (`italic`, `align`, `fontFace`) still apply; style one run with `[{ text, options }]`. A misspelled `placeholder` or `masterName` fails silently (stray box at 0,0 or blank layout). Only `title`, `body`, and `chart` fill by name alone:
   - `addImage({ placeholder })` inherits `x`/`y` only — always pass `w` and `h`.
   - `addTable({ placeholder })` inherits `x`/`y` only — always pass `w`. When it auto-pages, it ignores the placeholder and runs off the slide: also pass `x`, `y`, and `autoPageSlideStartY` (equal to `y`), give the layout a bottom `margin` clearing the footer, and fill continuation titles through `slide.newAutoPagedSlides`.
6. **A layout is the frame, not the visual composition.** Cards, icons, stat callouts, and images are still composed slide by slide on top of it, using scheme colors and an `objectName` on each element — most content slides sit on the title-only layout.
7. **Write, then patch the theme XML:** after `await pres.writeFile({ fileName: "deck.pptx" })`, pptxgenjs has NOT written your palette colors — scheme colors still resolve to Office's stock palette. Open the `.pptx` with Python `zipfile` (unpacking in `chat-sessions`), patch `ppt/theme/theme1.xml`'s `<a:clrScheme name="...">` (`<a:dk1>`, `<a:lt1>`, `<a:dk2>`, `<a:lt2>`, `<a:accent1>`…`<a:accent6>`, `<a:hlink>`, `<a:folHlink>` using `<a:srgbClr val="RRGGBB"/>`, XML-escaping `&` in the theme name), verify no scheme-color name leaked into `<a:srgbClr val="...">` in any slide/chart XML (replace with the actual hex or fix your generator and rebuild), then atomically repack without directory entries.

## Editing existing decks and templates (OOXML)

1. **Inspect layouts first:** call `nisyro` `office_read` (`outline: true`) and `nisyro` `office_render` in batches of up to 16 slides (or `pageRange`) to map content sections onto varied template slides. Never put every section on the same title-and-bullets layout.
2. **Safe unpack & repack (cross-platform Python):** unpack into `chat-sessions/unpacked/` with Python `zipfile` (skip directory entries and reject path traversal) and repack atomically without directory entries. Never use POSIX `unzip` (symlinks) and never pretty-print untouched XML parts.
3. **Do ALL structural work — add, delete, reorder — before editing any slide's content:**
   - **Reorder / delete:** edit `<p:sldIdLst>` in `ppt/presentation.xml`.
   - **Duplicate a slide properly:** copy `ppt/slides/slideX.xml` and `ppt/slides/_rels/slideX.xml.rels` to the next unused `slideN.xml` (do not overwrite existing parts); add `<Override PartName="/ppt/slides/slideN.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>` in `[Content_Types].xml`; add a `<Relationship>` with a new unique `Id` pointing to `slides/slideN.xml` in `ppt/_rels/presentation.xml.rels`; insert `<p:sldId id="<maxId+1>" r:id="..."/>` in `<p:sldIdLst>`. **Warning:** a duplicated slide still references its source's chart, SmartArt, and embedded-object parts — editing one slide's chart changes the other's unless you clone those parts and update the rels.
   - **Clean orphans after deletions:** remove slide XMLs, rels, and `ppt/media/*` files no longer referenced by `<p:sldIdLst>`, layouts, masters, or notes, along with their `[Content_Types].xml` overrides and `.rels` entries.
   - **Animations:** when deleting an animated shape from a template slide, also delete that slide's `<p:timing>` element so PowerPoint does not prompt to repair the deck.
4. **Known `python-pptx` limits:** it cannot duplicate a slide (only `add_slide(layout)`), assigning `text_frame.text = "..."` destroys run formatting (assign `run.text` instead), and it cannot read SVG/EMF art common in templates (`add_picture` raises `UnidentifiedImageError`).
5. **Legacy `.ppt` & templates:** legacy `.ppt` requires LibreOffice conversion into `chat-sessions` (check availability first). `.potx` templates unpack and repack identically — keep the `.potx` extension on output. To reuse a template icon or image, duplicate a slide or layout that already contains it.
6. **Template filling XML rules:**
   - Use `defusedxml.minidom` (or `lxml.etree`) when scripting XML transforms — stdlib `xml.etree.ElementTree` rewrites namespace prefixes and corrupts decks.
   - **Template slots ≠ source items:** if the template has 4 team cards and you have 3, delete the entire 4th group (image + text boxes), not just its text.
   - One `<a:p>` per list item — never concatenate items into one paragraph. Copy the sibling `<a:pPr>` to preserve spacing, and set `b="1"` on `<a:rPr>` for titles, section headers, and inline labels (`Status:`, `Owner:`).
   - Let bullets inherit from the layout; only add `<a:buChar>`, `<a:buAutoNum>`, or `<a:buNone>` to override — never insert a literal `•`.
   - Text with leading or trailing spaces requires `xml:space="preserve"` on `<a:t>`.

## Deck content and flow

- **One message per slide.** Move theme by theme, message by message.
- **Pyramid structure:** main message up front, executive summary previewing sections, the sections themselves, then conclusion with concrete next steps.
- **Match structure to deck size:** short decks may skip intro/conclusion; long decks benefit from section dividers.
- **Build toward the purpose:** a decision, consensus, celebration, resolving disagreement, or opening discussion.
- **Match density to use:** live decks get narration (few words, highly visual); pre-reads carry the full narrative themselves; expert/offline/analytical decks lean on charts and tables.
- **Time a live deck:** roughly 1.5–2 minutes per slide, leaving time for Q&A.

## Design Ideas

**Do not create boring slides.** Plain bullets on a white background fail to communicate hierarchy.

### Before Starting

- **Pick a bold, content-informed palette:** if swapping colors into a completely different topic would still feel generic, make more specific choices.
- **Dominance over equality:** one color dominates (60–70% visual weight), with 1–2 supporting tones and one sharp accent. Never weight all colors equally.
- **Dark/light contrast:** dark backgrounds for title and conclusion slides with light content slides ("sandwich" structure), or commit to dark throughout.
- **Commit to ONE visual motif:** repeat one distinctive element across every slide (rounded image frames, icons in colored circles). **Never** use a color bar or accent stripe as your motif.

### Color Palettes

| Theme                  | Primary               | Secondary             | Accent              |
| ---------------------- | --------------------- | --------------------- | ------------------- |
| **Midnight Executive** | `1E2761` (navy)       | `CADCFC` (ice blue)   | `FFFFFF` (white)    |
| **Forest & Moss**      | `2C5F2D` (forest)     | `97BC62` (moss)       | `F5F5F5` (cream)    |
| **Coral Energy**       | `F96167` (coral)      | `F9E795` (gold)       | `2F3C7E` (navy)     |
| **Warm Terracotta**    | `B85042` (terracotta) | `E7E8D1` (sand)       | `A7BEAE` (sage)     |
| **Ocean Gradient**     | `065A82` (deep blue)  | `1C7293` (teal)       | `21295C` (midnight) |
| **Charcoal Minimal**   | `36454F` (charcoal)   | `F2F2F2` (off-white)  | `212121` (black)    |
| **Teal Trust**         | `028090` (teal)       | `00A896` (seafoam)    | `02C39A` (mint)     |
| **Berry & Cream**      | `6D2E46` (berry)      | `A26769` (dusty rose) | `ECE2D0` (cream)    |
| **Sage Calm**          | `84B59F` (sage)       | `69A297` (eucalyptus) | `50808E` (slate)    |
| **Cherry Bold**        | `990011` (cherry)     | `FCF6F5` (off-white)  | `2F3C7E` (navy)     |

### For Each Slide

**Every slide needs a visual element** — image, chart, icon, or shape.

- **Layout options:** two-column (text left, visual right); icon + text rows (icon in colored circle, bold header, description below); 2×2 or 2×3 grid paired with an image; half-bleed image with content overlay.
- **Data display:** large stat callouts (60–72pt numbers with small labels); comparison columns (before/after, pros/cons, side-by-side options); timeline or process flow (numbered steps, arrows).
- **Visual polish:** icons in small colored circles next to section headers; italic accent text for key stats or taglines.

### Typography

Font metrics affect wrapping and overflow. Check which fonts are installed locally and note any font warning from `nisyro office_render`:

- **Safe fonts** (consistent width across Office and previewers): **Arial, Calibri, Cambria, Times New Roman, Courier New, Bookman Old Style, Century Schoolbook**.
- **Serif header + sans body at low QA risk:** pair Cambria, Bookman Old Style, or Century Schoolbook titles with Calibri or Arial body.
- **Custom / QA-unreliable fonts:** Georgia, Trebuchet MS, Impact, Arial Black, Garamond, Consolas, Palatino Linotype, Calibri Light. When requested, leave ~10% extra container slack and avoid trusting preview text-fit tightly.
- **Never default to Aptos** (missing on older Office installs and lacks metric-compatible substitutes elsewhere).

| Element        | Size          |
| -------------- | ------------- |
| Slide title    | 36–44pt bold  |
| Section header | 20–24pt bold  |
| Body text      | 14–16pt       |
| Captions       | 10–12pt muted |

### Spacing

- 0.5" minimum margins from slide edges
- 0.3–0.5" between content blocks
- Preserve breathing room — do not fill every inch

### Avoid (Common Mistakes)

- **Do not repeat the same layout** — vary columns, cards, and callouts across slides
- **Do not end a slide title with a period**
- **Do not let titles drift between slides of the same type** — same position, font, size, and alignment on every content slide (section dividers may place titles differently)
- **Do not change chart label styling from chart to chart** — consistent color, font, and size across the deck (vary only when a chart genuinely needs a second axis, highlighted series, or dark-bar label)
- **Do not center body text** — left-align paragraphs and lists; center only titles
- **Do not skimp on size contrast** — titles need 36pt+ vs 14–16pt body
- **Do not default to blue** — pick colors matching the topic
- **Do not mix spacing randomly** — pick 0.3" or 0.5" gaps consistently
- **Do not style one slide and leave the rest plain** — commit throughout
- **Do not create text-only slides** — avoid plain title + bullets
- **Do not forget text box padding** — set `margin: 0` or offset shapes when aligning edges
- **Do not use low-contrast elements** — both text and icons need strong contrast against their background
- **NEVER use accent lines under titles** — use whitespace or background color instead
- **NEVER add decorative color bars or accent stripes** — no full-width header/footer bars, vertical sidebar stripes, card edge stripes, or single-side borders on rectangles. Use a subtle background tint, drop shadow, or icon instead
- **Do not default to cream/beige backgrounds** — use white (`FFFFFF`) or the brand palette unless requested (avoid `F5F5DC`, `FAF0E6`, `FAEBD7`, `FFF8E1`)
- **Do not ship overflowing text** — reduce copy, enlarge containers, or split across slides. **Never shrink below 14pt body / 10pt caption floors** in a newly created deck; when editing an existing deck or template, match its sizes

## QA (Required)

Fix defects you find, re-render changed slides, and stop once clean.

### Content QA

Run `nisyro` `office_read` across the deck to check missing content, typos, slide order, chart summaries, speaker notes, and comments. For template-derived decks, also run `office_read` with `query` checks for leftover placeholder text: `xxx`, `lorem`, `ipsum`, `TODO`, `[insert`, `this slide layout`.

### File QA

Run `nisyro` `office_check` with `{"path":"file.pptx"}` (omitting `slide`) to verify ZIP/OPC/XML validity, `slidesWithOutsideObjects`, `overlaps`, `smallFonts`, `placeholderLeftovers`, `chartIssues` (stacked `outEnd`, undeclared combo axes), `slidesWithAnimations`, `notesCoverage`, and `brokenRefs`. Inspect any flagged slide specifically with `{"path":"file.pptx","slide":N}` or `slideRange`.

### Visual QA

Inspect every slide with `nisyro` `office_render` (batches of up to 16 one-based slides or `pageRange`, plus `includeNotes: true` or `region` zoom crops as needed, using `totalPages` from the result). Look fresh for user-visible defects:

- **Text overflow or cut-off at a box or slide boundary — check this first.** (For QA-unreliable fonts, trust your ~10% slack.)
- Overlapping elements (text through shapes, lines through words, stacked elements)
- Source citations or footers colliding with content above
- Elements too close (< 0.3" gaps) or cards/sections nearly touching
- Uneven gaps (large empty area beside cramped content)
- Insufficient margin from slide edges (< 0.5")
- Misaligned columns or similar elements
- Low-contrast text or dark icons on dark backgrounds without a contrasting circle
- Template decorations mispositioned after text replacement (e.g. wrapped title hitting a divider)
- Narrow text boxes causing excessive wrapping
- Titles at different heights or inconsistent chart labels across slides
- Words split mid-word or numbers separated from units (`"26"` / `"M"`)
- Leftover placeholder content

Report any verification gaps honestly (for example, missing local fonts or animations that static renders cannot verify).
