---
name: pdf
description: Create, read, inspect, merge, split, rotate, crop, watermark, encrypt, decrypt, extract text/tables/images from, OCR, or fill forms in PDF files (.pdf). Trigger whenever a .pdf file is referenced or requested as a deliverable.
---

# PDF in Nisyro

- **Privacy vs share:** Never save previews, rendered PNG/JPGs, cropped zoom images, validation images, intermediate split/chunk PDFs, or temporary scripts in `chat-share` (shared deliverables). Put all previews and scratch files in `chat-sessions` (private working directory). Put only finished deliverables in `chat-share` or the project directory.
- **Built-in local tools:** Prefer `nisyro` `office_read` (`outline: true` for bookmarks, `page`/`pages`/`pageRange`, `part`: `text`/`fields`/`annotations`/`links`/`layout`/`metadata`, `query`/`regex`/`caseSensitive`/`maxChars`, `password`), `office_check` (`pages`, `hasTextLayer`, `pagesWithTextCount`, `pagesWithoutText`, `pageSizes`, `outlineCount`, `fillableFieldCount`, `fillableFields`, `annotationCount`, `metadata`, `samplePages`, `password`), and `office_render` (up to 16 pages per call, `pageRange`, `region` crop zoom at up to `maxEdge: 4096`, `imageFormat`, `password`, no upload, no preview files written). Max 512 MiB.
- **Full extraction (offline):** Use `document-reading` (`prepare_document`) to extract PDF text, bookmarks, form fields, links, and annotations locally while auto-rendering scanned pages to images (or set `renderAllPages: true` for visual extraction).
- **Environment & shell:** Run code via `command` matching the active shell (PowerShell 5.1, cmd, or Bash). Third-party packages and CLIs (`pypdf`, `pdfplumber`, `reportlab`, `pypdfium2`, `pdf-lib`, `qpdf`, `pdftotext`, `pdftoppm`, `pdfimages`, `pdftk`, `pytesseract`, `pdf2image`, `magick`) are NOT preinstalled — check availability before use.
- **Navigation:** Use `read_skill` with `outline: true`, then `section` to jump straight to a workflow below (including [Filling PDF forms](#filling-pdf-forms)).

# PDF Processing Guide

| Task                                                   | Preferred tool                                                                                                                           |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Read text / bookmarks / search (local)                 | `nisyro` `office_read`                                                                                                                   |
| Diagnostics (pages, text layer, form fields, metadata) | `nisyro` `office_check`                                                                                                                  |
| Visual inspection / QA / zoom crop                     | `nisyro` `office_render` (up to 16 pages/call, `pageRange`, `region` crop zoom, zero preview files)                                      |
| Merge, split, rotate, watermark, crop, encrypt/decrypt | `pypdf` or `qpdf`                                                                                                                        |
| Structured text & table extraction                     | `pdfplumber`                                                                                                                             |
| Create new PDFs (canvas, flow, styled tables)          | `reportlab` or `pdf-lib`                                                                                                                 |
| High-speed page rendering / text extraction            | `pypdfium2`                                                                                                                              |
| Fill AcroForm or non-fillable PDF forms                | `pypdf` / `pdf-lib` / `reportlab` overlay (see [Filling PDF forms](#filling-pdf-forms))                                                  |
| OCR scanned PDFs                                       | `nisyro office_render` (vision) · `document-reading` (`prepare_document` local page images) · `pytesseract` + `pypdfium2` (if installed) |

## Python libraries

Check availability first (e.g. `python -c "import pypdf, pdfplumber, reportlab"`).

### `pypdf` — Basic operations

#### Read, merge, split, metadata, rotate

```python
from pypdf import PdfReader, PdfWriter

reader = PdfReader("document.pdf")
print("Pages:", len(reader.pages), "Title:", reader.metadata.title)

writer = PdfWriter()
for pdf_file in ["doc1.pdf", "doc2.pdf"]:
    for page in PdfReader(pdf_file).pages:
        writer.add_page(page)
with open("merged.pdf", "wb") as f:
    writer.write(f)

for i, page in enumerate(reader.pages):
    single = PdfWriter()
    single.add_page(page)
    with open(f"page_{i+1}.pdf", "wb") as f:
        single.write(f)

rot = PdfWriter()
p = reader.pages[0]
p.rotate(90)
rot.add_page(p)
with open("rotated.pdf", "wb") as f:
    rot.write(f)
```

#### Watermark, crop, encrypt, and decrypt

```python
from pypdf import PdfReader, PdfWriter

watermark = PdfReader("watermark.pdf").pages[0]
reader = PdfReader("document.pdf")
writer = PdfWriter()
for page in reader.pages:
    page.merge_page(watermark)
    writer.add_page(page)
with open("watermarked.pdf", "wb") as f:
    writer.write(f)

cropped = PdfWriter()
p = reader.pages[0]
p.mediabox.left, p.mediabox.bottom, p.mediabox.right, p.mediabox.top = 50, 50, 550, 750
cropped.add_page(p)
with open("cropped.pdf", "wb") as f:
    cropped.write(f)

enc = PdfWriter()
for page in reader.pages:
    enc.add_page(page)
enc.encrypt("userpassword", "ownerpassword")
with open("encrypted.pdf", "wb") as f:
    enc.write(f)
```

For encrypted inputs, check `if reader.is_encrypted: reader.decrypt("password")` before reading pages.

### `pdfplumber` — Text, coordinates, and tables

```python
import pdfplumber, pandas as pd

with pdfplumber.open("document.pdf") as pdf:
    all_tables = []
    for i, page in enumerate(pdf.pages):
        text = page.extract_text()
        bbox_text = page.within_bbox((100, 100, 400, 200)).extract_text()
        tables = page.extract_tables({
            "vertical_strategy": "lines",
            "horizontal_strategy": "lines",
            "snap_tolerance": 3,
            "intersection_tolerance": 15,
        })
        for table in tables:
            if table:
                all_tables.append(pd.DataFrame(table[1:], columns=table[0]))
    if all_tables:
        pd.concat(all_tables, ignore_index=True).to_excel("extracted_tables.xlsx", index=False)
```

For precise coordinates inspect `page.chars` (`char["text"]`, `x0`, `top`, `x1`, `bottom`). For visual table debugging, save debug images strictly into `chat-sessions`:

```python
page.to_image(resolution=150).save("<chat-sessions>/debug_layout.png")
```

### `reportlab` — Creating PDFs

```python
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.pdfgen import canvas
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

c = canvas.Canvas("hello.pdf", pagesize=letter)
width, height = letter
c.drawString(100, height - 100, "Hello World!")
c.line(100, height - 120, 400, height - 120)
c.save()

doc = SimpleDocTemplate("report.pdf", pagesize=letter)
styles = getSampleStyleSheet()
story = [
    Paragraph("Quarterly Sales Report", styles["Title"]),
    Spacer(1, 12),
    Paragraph("Executive summary body text.", styles["Normal"]),
    Spacer(1, 12),
    Table(
        [["Product", "Q1", "Q2", "Q3", "Q4"], ["Widgets", "120", "135", "142", "158"]],
        style=TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.grey),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.whitesmoke),
            ("ALIGN", (0, 0), (-1, -1), "CENTER"),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("FONTSIZE", (0, 0), (-1, 0), 12),
            ("BOTTOMPADDING", (0, 0), (-1, 0), 10),
            ("BACKGROUND", (0, 1), (-1, -1), colors.beige),
            ("GRID", (0, 0), (-1, -1), 1, colors.black),
        ]),
    ),
    PageBreak(),
    Paragraph("Page 2", styles["Heading1"]),
]
doc.build(story)
```

**CRITICAL — Subscripts and superscripts:** NEVER use Unicode subscript/superscript characters (`₀₁₂₃₄₅₆₇₈₉`, `⁰¹²³⁴⁵⁶⁷⁸⁹`) in ReportLab PDFs. Built-in fonts lack those glyphs and render solid black boxes. Use ReportLab XML tags inside `Paragraph`:

```python
Paragraph("H<sub>2</sub>O", styles["Normal"])
Paragraph("x<super>2</super> + y<super>2</super>", styles["Normal"])
```

For canvas-drawn text, adjust font size and y-position manually. For CJK text in ReportLab, register a local TTF/TTC font with `pdfmetrics.registerFont(TTFont(...))`.

### `pypdfium2` — Fast rendering and text extraction

```python
import pypdfium2 as pdfium

pdf = pdfium.PdfDocument("document.pdf")
for i, page in enumerate(pdf):
    bitmap = page.render(scale=2.0, rotation=0)
    bitmap.to_pil().save(f"<chat-sessions>/page_{i+1}.png", "PNG")
    text = page.get_textpage().get_text_range()
    print(f"Page {i+1}: {len(text)} chars")
```

Always save rendered scratch images in `chat-sessions`, never `chat-share`.

## JavaScript libraries

Check availability first (e.g. `node -e "require('pdf-lib')"`).

### `pdf-lib` — Modify, create, merge, split, and preserve forms

```javascript
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import fs from 'node:fs';

const existing = await PDFDocument.load(fs.readFileSync('input.pdf'));
const page = existing.addPage([600, 400]);
page.drawText('Added by pdf-lib', { x: 100, y: 300, size: 16 });
fs.writeFileSync('modified.pdf', await existing.save());

const merged = await PDFDocument.create();
const docA = await PDFDocument.load(fs.readFileSync('doc1.pdf'));
const docB = await PDFDocument.load(fs.readFileSync('doc2.pdf'));
for (const p of await merged.copyPages(docA, docA.getPageIndices())) merged.addPage(p);
for (const p of await merged.copyPages(docB, [0, 2, 4])) merged.addPage(p);
fs.writeFileSync('merged.pdf', await merged.save());
```

For new PDFs from scratch, embed fonts with `embedFont(StandardFonts.Helvetica)` / `HelveticaBold`, use `drawRectangle` for bands/headers, and draw text rows at explicit coordinates. `pdf-lib` generally preserves existing AcroForm structures better than many alternatives.

### `pdfjs-dist` — Text coordinates and annotations

When reading PDFs in Node/JS with `pdfjs-dist`, `page.getTextContent()` returns items carrying `str` and `transform` (`[4]` is x, `[5]` is y, plus `width` and `height`), and `page.getAnnotations()` exposes `subtype`, `contents`, and `rect`. For simple local reading, prefer `nisyro` `office_read` first.

## Command-line tools (check availability first)

### `poppler-utils`

```text
pdftotext -layout -f 1 -l 5 input.pdf <chat-sessions>/out.txt
pdftotext -bbox-layout input.pdf <chat-sessions>/out.xml
pdftoppm -png -r 300 input.pdf <chat-sessions>/page
pdfimages -all input.pdf <chat-sessions>/images/img
pdfimages -list input.pdf
```

### `qpdf`

```text
qpdf --empty --pages file1.pdf file2.pdf -- merged.pdf
qpdf --split-pages=3 input.pdf <chat-sessions>/group_%02d.pdf
qpdf input.pdf --pages input.pdf 1,3-5,8,10-end -- extracted.pdf
qpdf input.pdf output.pdf --rotate=+90:1
qpdf --linearize input.pdf optimized.pdf
qpdf --optimize-level=all input.pdf compressed.pdf
qpdf --check corrupted.pdf
qpdf --fix-qdf damaged.pdf repaired.pdf
qpdf --encrypt user_pass owner_pass 256 --print=none --modify=none -- input.pdf encrypted.pdf
qpdf --show-encryption encrypted.pdf
qpdf --password=secret123 --decrypt encrypted.pdf decrypted.pdf
```

### `pdftk`

```text
pdftk file1.pdf file2.pdf cat output merged.pdf
pdftk input.pdf burst output <chat-sessions>/pg_%02d.pdf
pdftk input.pdf rotate 1east output rotated.pdf
```

## OCR on scanned PDFs

1. For short documents (a few pages), inspect pages directly with `nisyro` `office_render` (up to 4 pages per call).
2. For large scanned PDFs, use the `document-reading` skill (`prepare_document`) to auto-render low-text pages locally to PNG/JPEG images (or set `renderAllPages: true`, up to `maxRenderedPages: 200`), then inspect the returned images directly.
3. Local fallback (only when `pytesseract` + Tesseract + `pypdfium2`/`pdf2image` are installed): render pages into `chat-sessions`, run `pytesseract.image_to_string(img)`, and clean up scratch images.

## Filling PDF forms

**Complete these steps in order.** Do not skip ahead to writing coordinates.

### Step 0 — Detect fillable fields

Run `nisyro` `office_check` with `{"path":"form.pdf"}` and check `fillableFieldCount`, or inspect with `pypdf`:

```python
from pypdf import PdfReader
reader = PdfReader("form.pdf")
fields = reader.get_fields() or {}
print("Fillable field count:", len(fields))
```

Follow **Track 1** if the PDF has fillable AcroForm fields, or **Track 2** otherwise.

### Track 1 — Fillable AcroForm fields

1. **Extract field definitions:** inspect each field's unique name/ID, page number (1-based), rect (`[left, bottom, right, top]`, bottom-up coordinates), type (`text`, `checkbox` with `/On`/`/Off` or custom `checked_value`/`unchecked_value`, `radio_group` options, or `choice` options) via `pypdf` (`reader.get_fields()` + page `/Annots`) or `pdf-lib` (`pdfDoc.getForm().getFields()`).
2. **Inspect form pages visually:** call `nisyro` `office_render` (batches of up to 16 pages or `pageRange`, using `region` for zoomed inspection) to verify the purpose and label of every field. Do NOT save preview images to `chat-share`.
3. **Fill programmatically:**
   - **With `pdf-lib` (preferred for clean appearances):** use `form.getTextField(id).setText(...)`, `form.getCheckBox(id).check()` / `.uncheck()`, `form.getRadioGroup(id).select(...)`, `form.getDropdown(id).select(...)`, then `form.updateFieldAppearances()`.
   - **With `pypdf`:** clone pages into `PdfWriter`, call `writer.update_page_form_field_values(writer.pages[page_idx], values_dict)`, and ensure `/NeedAppearances` is set if appearances are not regenerated.
4. **Verify:** run `nisyro` `office_check` and visually inspect every filled page with `nisyro` `office_render`.

### Track 2 — Non-fillable PDF forms (overlays / annotations)

#### Approach A — Structure-based coordinates (preferred for digital PDFs)

Extract text labels, horizontal lines (row boundaries), and small square checkbox rectangles with `pdfplumber`:

```python
import pdfplumber

with pdfplumber.open("form.pdf") as pdf:
    for i, page in enumerate(pdf.pages, start=1):
        words = page.extract_words()
        h_lines = [l for l in page.lines if abs(l["top"] - l["bottom"]) < 1.5]
        checkboxes = [
            r for r in page.rects
            if 6 <= r["width"] <= 20 and 6 <= r["height"] <= 20 and abs(r["width"] - r["height"]) <= 3
        ]
```

- **Coordinate system note:** `pdfplumber` uses top-down coordinates (`y = 0` at top, increasing downward). `reportlab` and `pypdf` use bottom-up PDF coordinates (`pdf_y = page_height - top`).
- Group adjacent words into labels (e.g. `"Last"` + `"Name"`), align rows by `top`, place text entry boxes from `label.x1 + 5` to the next label's `x0` or row boundary, and use checkbox rectangles directly.
- Watch for elements structure extraction misses: circular radio/checkboxes, faded graphics, or custom vector controls.

#### Approach B — Visual estimation with zoom refinement (scanned / image PDFs)

1. Render each page to `chat-sessions/form_pages/` (e.g. `pypdfium2` at `scale=2.0` or `pdftoppm -png -r 200`). Never save to `chat-share`.
2. Estimate rough pixel bounding boxes for each field label, entry line/box, and checkbox.
3. **Zoom refinement (critical for accuracy):** crop a padded region around each field (`+50px` each side) into `chat-sessions/crops/` using Pillow (`img.crop((x, y, x + w, y + h)).save(...)`) or ImageMagick (`magick page_1.png -crop 300x80+50+120 +repage crop.png`).
4. Inspect each zoomed crop to find the exact pixel bounds, then map back to full-image coordinates:
   - `full_x = crop_x + crop_offset_x`
   - `full_y = crop_y + crop_offset_y`
5. Convert image pixel coordinates to PDF points:
   - `pdf_x = full_x * (pdf_width / image_width)`
   - `pdf_y_top = full_y * (pdf_height / image_height)`
   - `pdf_y_bottom_up = pdf_height - pdf_y_top`

#### Hybrid approach

Use Approach A for detected text/lines/checkboxes and Approach B zoom refinement for missed elements (circular checkboxes, decorative boxes). Convert everything into **one single PDF coordinate system** (`pdf_width`, `pdf_height`) before validating.

#### Pre-fill bounding box validation (required)

Before drawing text onto the PDF, validate programmatically that:

1. No two `entry_bounding_box` rectangles overlap (`a.x0 < b.x1 and a.x1 > b.x0 and a.top < b.bottom and a.bottom > b.top`).
2. Every text entry box height is at least `font_size * 1.1` (and width holds the rendered text string without clipping).

Fix any collision or undersized box before generating the overlay.

#### Draw overlay & verify

Build a transparent overlay PDF in `chat-sessions` with `reportlab.pdfgen.canvas` (remembering bottom-up `y = page_height - bottom` + baseline offset), merge it onto the template via `pypdf` (`page.merge_page(overlay_page)`), write the final PDF to the deliverable path, and visually inspect **every filled page** with `nisyro` `office_render`. Fix any misaligned text or `"X"` checkbox mark and re-render.

## Performance & troubleshooting

- **Large PDFs:** stream/chunk in batches (e.g. 10 pages per chunk) and prefer `pdftotext` / `pdfplumber` / `qpdf` over `pypdf.extract_text()` for very large documents.
- **Image extraction:** prefer `pdfimages -all` (original quality, fast) over full-page rasterization. For figure detection from scanned pages, render in `chat-sessions` with `pypdfium2` (`scale=3.0`) and crop non-white regions.
- **Encrypted / damaged PDFs:** decrypt with user-supplied password (`reader.decrypt` or `qpdf --decrypt`); repair structure with `qpdf --check` and `qpdf --fix-qdf`.
- **Batch processing:** wrap per-file reads in `try/except` so one corrupt file logs clearly without aborting the rest.

## Verification (Required)

1. Run `nisyro` `office_check` on the output PDF to confirm page count, text layer presence, metadata, and fillable field count.
2. Visually inspect key/modified pages via `nisyro` `office_render` (up to 16 one-based pages per call, `pageRange`, or `region` zoom crop, using `totalPages`).
3. Report any verification gaps honestly (for example, digital signatures invalidated by editing, font substitution, or unverified viewer-specific JavaScript actions).
