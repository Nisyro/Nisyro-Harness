---
name: docx
description: Create, read, inspect, edit, or redline Word documents (.docx) and Word templates (.dotx) including reports, memos, letters, tables of contents, headings, page numbers, images, tracked changes, and comments. Do not use for PDFs, spreadsheets, Google Docs, or unrelated coding tasks.
---

# DOCX in Nisyro

- **Privacy vs share:** Never save previews, rendered images, PDFs, thumbnails, unpacked directories, or temporary scripts in `chat-share` (shared deliverables). Put all previews and scratch files in `chat-sessions` (private working directory). Put only finished deliverables in `chat-share` or the project directory.
- **Built-in local tools:** Prefer `nisyro` `office_read` (outline, `part`, `table`, `includeDeleted`, `partPath` raw XML, `regex`/`maxChars`), `office_check` (XML/package, `brokenRefs`, `checkLayout: true`, comments/revisions), and `office_render` (up to 16 pages, `pageRange`, `region` crop, `media` images). `.docx`/`.dotx`/`.docm` up to 512 MiB.
- **Environment & shell:** Run code via `command` matching the active shell (PowerShell 5.1, cmd, or Bash). Third-party packages and CLIs (`docx`, `pandoc`, LibreOffice) are NOT preinstalled — check availability before use. On Windows, use Python `zipfile` instead of POSIX `zip`/`unzip`.
- **Starter files, co-editing & uploads:** Before creating a new file in `chat-share`, check whether a starter or referenced `.docx` already exists there (e.g. `新文档.docx` / `New document.docx`). Update or overwrite it in place (atomically) instead of creating a second file, and if it still has a default placeholder name, you may rename it in place to a fitting `.docx` name. Preserve untouched XML parts when editing an existing document so Nisyro's live Office editor merges cleanly. Copy read-only uploads before editing.
- **Navigation:** Use `read_skill` with `outline: true`, then `section` to jump straight to a workflow below.

# DOCX creation, editing, and analysis

A `.docx` is a ZIP archive of XML parts. Choose your approach by task:

| Task                                | Approach                                                                                                                                                                                             |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Read & diagnose**                 | `nisyro` `office_read` + `office_check` (use `document-reading` / `prepare_document` only when the user authorizes uploading to MinerU; `pandoc -t markdown file.docx` only if installed and needed) |
| **Visual QA**                       | `nisyro` `office_render` (up to 16 one-based pages per call, `pageRange`, `region` crop, `media` images, returns `totalPages`)                                                                       |
| **Create new / fill blank starter** | Write a `docx` (docx-js) Node script (check `node -e "require('docx')"` first); overwrite an existing blank starter `.docx` in `chat-share` in place (and rename if it still has a default name)     |
| **Edit existing / template**        | Unpack to `chat-sessions/unpacked/` with Python `zipfile` → edit `word/document.xml` in place → repack without directory entries (docx-js cannot open existing files)                                |

## Creating with docx-js — gotchas

Check whether `docx` is installed first (`node -e "require('docx')"`). If missing, install it inside a scratch directory under `chat-sessions` (or the workspace when appropriate) with npm before running your script.

- **Page size defaults to A4.** For US Letter set `page: { size: { width: 12240, height: 15840 } }` (DXA; 1440 = 1 inch).
- **Landscape:** pass portrait dimensions and `orientation: PageOrientation.LANDSCAPE` — docx-js swaps width and height internally.
- **Tables need dual widths:** set `columnWidths` on the table AND `width` on every cell, both in `WidthType.DXA` (`PERCENTAGE` breaks in Google Docs and several viewers). Column widths must sum to the table width.
- **Table shading:** use `ShadingType.CLEAR`, never `SOLID` (renders black).
- **Lists:** never insert a literal `•`; use a `numbering` config with `LevelFormat.BULLET`.
- **`ImageRun` requires `type:`** (`"png"`, `"jpg"`, etc.).
- **`PageBreak` must be inside a `Paragraph`.**
- **Never use `\n`** inside text runs to make new paragraphs — create separate `Paragraph` elements.
- **Headings:** style every level you use (`title`, `heading1`, `heading2`, …) in `styles.default`:
  `heading1: { run: { font: "Arial", size: 32, bold: true }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true } }`
  Every level needs its own font (even when a document default is set), `before` and `after` (even if `0`), and `keepNext` — the built-in styles set none of them.
- **TOC:** headings must use built-in `HeadingLevel.*`; custom heading styles need `outlineLevel` set or they will not appear in the table of contents or `office_read` outline.
- **Horizontal rules:** do not use a table as a horizontal rule — use a paragraph bottom border instead.
- **Dot-leader / right-aligned on same line:** use `PositionalTab` (`alignment: PositionalTabAlignment.RIGHT`, `leader: PositionalTabLeader.DOT`) inside a `TextRun`, never literal `.` or space padding.

## Editing existing documents (OOXML)

For legacy `.doc` files, convert first only if LibreOffice (`soffice`) is installed, writing the converted `.docx` into `chat-sessions`:

```text
soffice --headless --convert-to docx --outdir <chat-sessions>/converted file.doc
```

If LibreOffice is not installed, tell the user and ask for a `.docx` copy.

### Safe unpack and repack (cross-platform Python)

Never use POSIX `unzip` on untrusted `.docx` files (it can restore symlinks). Unpack into `chat-sessions/unpacked/` and repack without directory entries (`*/`) because Word and cloud co-editing services can refuse packages containing folder entries:

```python
import os, pathlib, shutil, sys, zipfile

def unpack_docx(src, dst):
    dst = pathlib.Path(dst)
    if dst.exists():
        shutil.rmtree(dst)
    dst.mkdir(parents=True)
    with zipfile.ZipFile(src, 'r') as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            target = (dst / info.filename).resolve()
            if not str(target).startswith(str(dst.resolve()) + os.sep):
                raise ValueError(f'Unsafe ZIP entry: {info.filename}')
            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(info, 'r') as src_f, open(target, 'wb') as out_f:
                shutil.copyfileobj(src_f, out_f)

def repack_docx(src_dir, dst_docx):
    src_dir = pathlib.Path(src_dir)
    tmp = pathlib.Path(dst_docx).with_suffix('.docx.tmp')
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(src_dir.rglob('*')):
            if path.is_file():
                zf.write(path, path.relative_to(src_dir).as_posix())
    os.replace(tmp, dst_docx)
```

Do NOT reformat or pretty-print untouched XML parts — minimal diffs keep Nisyro's live Office editor co-editing merge working cleanly.

### Fragmented runs (`<w:r>`)

Word frequently splits a visible phrase across many `<w:r>` runs (revision IDs, spell-check markers, language hints), so text you see in `office_read` often does not exist as a single contiguous `<w:t>` string in `word/document.xml`.

Before search-and-replace in `word/document.xml`, coalesce adjacent runs inside each paragraph that have identical `<w:rPr>` formatting (ignoring `w:rsidR` / `w:rsidRPr` attributes on `<w:r>`), preserving `xml:space="preserve"` whenever text starts or ends with whitespace:

```python
import copy
from xml.etree import ElementTree as ET

def merge_adjacent_runs(p_el, w_ns='http://schemas.openxmlformats.org/wordprocessingml/2006/main'):
    tag = lambda name: f'{{{w_ns}}}{name}'
    def rpr_key(r_el):
        rpr = r_el.find(tag('rPr'))
        return ET.tostring(rpr, encoding='unicode') if rpr is not None else ''
    prev = None
    for child in list(p_el):
        if child.tag != tag('r'):
            prev = None
            continue
        t_els = child.findall(tag('t'))
        if len(list(child)) != (1 if child.find(tag('rPr')) is None else 2) or len(t_els) != 1:
            prev = None
            continue
        if prev is not None and rpr_key(prev) == rpr_key(child):
            pt = prev.find(tag('t'))
            ct = t_els[0]
            pt.text = (pt.text or '') + (ct.text or '')
            if pt.text and (pt.text[0].isspace() or pt.text[-1].isspace()):
                pt.set('{http://www.w3.org/XML/1998/namespace}space', 'preserve')
            p_el.remove(child)
        else:
            prev = copy.copy(child)
            for attr in ('rsidR', 'rsidRPr', 'rsidDel'):
                prev.attrib.pop(tag(attr), None)
```

For production OOXML editing, prefer `lxml.etree` (preserving prefixes and namespaces cleanly) over stdlib `ElementTree` — round-tripping through stdlib `ElementTree` can rewrite namespace prefixes. Alternatively, apply targeted string/regex edits after inspecting the exact raw XML of the target paragraph.

### Tracked changes (redlining)

When making redlined edits, every changed text span must be wrapped in `<w:ins>` or `<w:del>` with `w:id` (unique integer), `w:author`, and `w:date` (ISO-8601 UTC):

- Inside `<w:del>`, use `<w:delText>` instead of `<w:t>`.
- Preserve `xml:space="preserve"` on `<w:t>` and `<w:delText>` whenever the text starts or ends with spaces.
- A deleted paragraph mark (`<w:pPr><w:rPr><w:del w:id=".." w:author=".." w:date=".."/></w:rPr></w:pPr>`) means "merge this paragraph into the next". To delete a paragraph outright, mark its paragraph mark deleted AND wrap every run in `<w:del>`.
- **Schema order:** `<w:del/>` MUST come before the other children of `<w:rPr>`.
- Verify tracked-change counts after saving with `nisyro` `office_check` (`trackedChanges.insertions` and `trackedChanges.deletions`) and confirm the accepted text via `nisyro` `office_read` (which excludes deleted runs).
- **Accepting changes caveat:** Word joins paragraphs when a paragraph mark is deleted, whereas LibreOffice and `pandoc --track-changes=accept` can leave an emptied paragraph behind (which looks like a stray empty bullet on auto-numbered lists, or remains when followed by an empty spacer paragraph). Check paragraph deletions directly in `word/document.xml` rather than assuming an empty bullet is a bug.

### Comments (6-part OOXML structure)

Word threaded comments require coordinated parts and XML markers:

1. `word/comments.xml` — `<w:comment w:id="0" w:author="..." w:date="..." w:initials="...">` containing `<w:p>` with `<w14:paraId="...">` and `<w14:textId="...">`.
2. `word/commentsExtended.xml` — `<w15:commentEx w15:paraId="..." w15:done="0"/>` (add `w15:paraIdParent="..."` for replies).
3. `word/commentsIds.xml` — durable ID mapping (`w16cid:durableId`).
4. `word/commentsExtensible.xml` — UTC timestamps (`w16cex:dateUtc`).
5. `word/_rels/document.xml.rels` — `<Relationship>` entries for each comment part present.
6. `[Content_Types].xml` — `<Override>` entries for each comment part present.

**Anchoring in `word/document.xml`:** comments do NOT appear in Word unless anchored around the target span:

```xml
<w:commentRangeStart w:id="0"/>
<w:r><w:t>annotated text</w:t></w:r>
<w:commentRangeEnd w:id="0"/>
<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="0"/></w:r>
```

Pick `w:id` strictly greater than any existing comment ID. Verify new comments appear via `nisyro` `office_read` (`commentCount` and `part: "comment"`).

## Verification (Required)

1. **Structural & content check:** run `nisyro` `office_check` with `{"path":"file.docx","checkLayout":true}` to verify the ZIP/OPC package, XML validity, relationships (`brokenRefs`), page setup, `totalPages`, header/footer presence, comment counts, images missing alt text, and tracked-change counts. Run `nisyro` `office_read` (`outline: true`, `part: "tables"` / `"comments"` / `"trackedChanges"` / `"links"`, `partPath`, or `query`/`regex`) to verify edited wording, tables, headers/footers, footnotes, endnotes, and comments.
2. **Visual check:** call `nisyro` `office_render` with `{"command":"office_render","input":{"path":"file.docx","pages":[1,2]}}` (1-based, up to 16 pages per call, or `pageRange`/`region` for zoom crops; use the returned `totalPages`). Inspect every changed page and adjacent page breaks for overflow, clipping, orphan headings, broken tables, and spacing.
3. **Skip external preview pipelines:** do NOT convert to PDF or run `pdftoppm` just for QA. Pagination depends on installed fonts (check any CJK font warnings from `office_render`). If you ever generate intermediate PDFs or images, keep them strictly in `chat-sessions`, never `chat-share`.
4. Report any remaining verification gaps honestly (for example, fonts not installed locally or Word-only field updates).
