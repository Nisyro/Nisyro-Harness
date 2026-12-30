---
name: xlsx
description: Create, read, inspect, edit, clean, or fix spreadsheets (.xlsx, .xlsm, .xltx, .csv, .tsv) including formulas, formatting, charts, financial models, and restructuring messy tabular data. Trigger whenever a spreadsheet is the primary input or output. Do not use for Word documents, HTML reports, standalone scripts, databases, or Google Sheets API integrations.
---

# XLSX in Nisyro

- **Privacy vs share:** Never save previews, rendered images, PDFs, thumbnails, unpacked directories, or temporary scripts in `chat-share` (shared deliverables). Put all previews and scratch files in `chat-sessions` (private working directory). Put only finished deliverables in `chat-share` or the project directory.
- **Built-in local tools:** Prefer `nisyro` `office_read` (outline, `sheet`/`sheets`, `range` incl. `A:D`/`1:100`, `valueMode`, `layout: "rows"`, `part`, `partPath` XML, `regex`/`maxChars`), `office_check` (full-sheet errors, `uncachedFormulaCount`, `merges`, `tables`, range `stats` up to 10,000 cells), and `office_render` (up to 16 print pages, `pageRange`, `includeHidden`, `region` crop, `media` images). `.xlsx`/`.xltx`/`.xlsm` up to 512 MiB.
- **Environment & shell:** Run code via `command` matching the active shell (PowerShell 5.1, cmd, or Bash). Third-party packages and CLIs (`openpyxl`, `pandas`, `markitdown`, LibreOffice) are NOT preinstalled — check availability before use.
- **Starter files, co-editing & uploads:** Before creating a new file in `chat-share`, check whether a starter or referenced `.xlsx` already exists there (e.g. `新电子表格.xlsx` / `New spreadsheet.xlsx`). Update or overwrite it in place (atomically) instead of creating a second file, and if it still has a default placeholder name, you may rename it in place to a fitting `.xlsx` name. Preserve untouched XML and formatting where possible when editing an existing workbook so Nisyro's live Office editor merges cleanly. Copy read-only uploads before editing.
- **Navigation:** Use `read_skill` with `outline: true`, then `section` to jump straight to a section below.

# XLSX creation, editing, and analysis

| Task                                              | Approach                                                                                                                                                                           |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Read & inspect**                                | `nisyro` `office_read` + `office_check` (`openpyxl` two-pass when scripting formulas and cached values; `markitdown file.xlsx` only if installed for a quick coordinate-free look) |
| **Visual print QA**                               | `nisyro` `office_render` (`sheet` + `pages`/`pageRange`, up to 16 per call, `includeHidden`, `region` crop, returns `totalPages`) — skip PDF/`pdftoppm` previews                   |
| **Create or edit** (formulas, formatting, charts) | `openpyxl` (check `python -c "import openpyxl"` first); overwrite an existing blank starter `.xlsx` in `chat-share` in place (and rename if it still has a default name)           |
| **Bulk data** in or out                           | `pandas` (`read_excel`, `to_excel`)                                                                                                                                                |

## Requirements for every output

- **Professional font** (Arial, Times New Roman) throughout, unless the user specifies otherwise.
- **Zero formula errors.** Never ship while `office_check` (or LibreOffice recalculation) reports errors (`#REF!`, `#DIV/0!`, `#VALUE!`, `#NAME?`, `#N/A`, `#NUM!`, `#NULL!`, `#CALC!`, `#SPILL!`). The sole exception is formulas an evaluator cannot compute (see below). If you believe an error predates your edit, prove it by inspecting the _original_ with `load_workbook(..., data_only=True)` — an error you introduced looks identical to one you inherited.
- **Use formulas, never hardcoded results.** Write `sheet['B10'] = '=SUM(B2:B9)'`, not the Python-computed total. The sheet must recalculate automatically when its inputs change.
- **Follow the user's spec literally.** Exact tab names, exact column headers, and the exact formula specified. A redesign computing something else fails, however polished.
- **Document every assumption and hardcoded number** where the reader will see it — a cell comment or an adjacent notes cell at the table's end. Cite real sources when available; when a number came from the user, say so plainly.
- **New fill-in workbooks:** include a short legend naming which cells the user should edit, plus one example row of realistic values showing the expected format. Never add an example row to a file you were asked to edit.
- **Editing an existing workbook:** match its conventions exactly — they override every guideline here. Locate its designated input cells first (distinct font color, fill, or shading), write only there, and leave every existing formula untouched.

## Formula recalculation & cached values

`openpyxl` writes formula strings with **no `<v>` cached values**. Until recalculated, every formula cell reads back as `None` to cache-only readers (`pandas`, `load_workbook(data_only=True)`, and previewers that do not evaluate formulas).

1. **Always check in Nisyro first:** run `nisyro` `office_check` with `{"path":"file.xlsx"}` (workbook-wide formula count, merged cells, and error scan), then check key output ranges with `{"path":"file.xlsx","sheet":"Sheet1","range":"A1:F20"}` to verify evaluated values and `formulaText`. **Note:** `office_check` evaluates in memory and writes NO `<v>` caches to disk.
2. **Prove formulas are mathematically right, not just error-free:** an off-by-one range or wrong row reference evaluates cleanly with wrong numbers. Test 2–3 sample formulas first and verify their arithmetic before building out a full grid.
3. **Persisting `<v>` cached values:** check if LibreOffice (`soffice`) is installed. If available, recalculate **on a copy inside `chat-sessions`** (never `chat-share`), copy the evaluated `<v>` values back into your workbook without disturbing formulas or formatting, and re-check with `office_check`. If LibreOffice/Excel is NOT installed locally, explicitly tell the user that formulas were evaluated in Nisyro's engine (`office_check`) but persisted `<v>` caches remain empty until Excel opens and saves the file.
4. **Unevaluated / external formulas caveat:**
   - Functions an evaluator lacks (e.g. `_xlfn.XLOOKUP`, `_xlfn.LET`) or external workbook links (`='[1]Returns Analysis'!$B$2`) cannot be recalculated locally; they keep whatever cached value they held (after an `openpyxl` save, nothing until Excel opens it). To inspect original values sooner, read the _original_ with `data_only=True`, keeping the formulas.
   - A sound formula depending on an unevaluated cell can also report `#NAME?` — leave it intact and inform the user.
   - A formula wrapping an unevaluated cell in `IFERROR(B1, 0)` can silently return the fallback; a kept value may be stale — say so explicitly.
   - **After direct sheet XML edits:** delete each changed formula cell's `<v>` element so a mistake never hides behind a stale cached value.

## Choosing formulas that survive verification

LibreOffice and lightweight engines implement fewer functions than modern Excel, and an unsupported formula holds no value until Excel opens the file.

- **Prefer Excel-2007-era functions** — `SUMIFS`, `INDEX`, `MATCH`, `IFERROR`, `SUMPRODUCT` — which need no prefix.
- **Six post-2007 functions require the `_xlfn.` prefix**, because `openpyxl` writes formula strings verbatim and Excel stores post-2007 names prefixed (its UI hides the prefix): `_xlfn.TEXTJOIN`, `_xlfn.CONCAT`, `_xlfn.IFS`, `_xlfn.SWITCH`, `_xlfn.MAXIFS`, `_xlfn.MINIFS`. Written bare, each yields `#NAME?`.
- **Never use `XLOOKUP`, `XMATCH`, `SORT`, `FILTER`, `UNIQUE`, or `SEQUENCE`.** Older evaluators cannot compute them, and ones that can fill only the top-left cell because `openpyxl` writes no dynamic-array spill metadata. Use `INDEX`/`MATCH` for lookups, and sort, filter, and de-duplicate in Python before writing the cells.
- A missing `)` produces unbalanced-bracket errors. **Too few arguments** (`=ROUND(A1)`) may NOT be flagged by some evaluators yet causes Excel to offer file repair — double-check argument counts.

## openpyxl gotchas

Check package availability first (`python -c "import openpyxl"`).

- **Reading a model takes two loads:** `data_only=True` yields cached values with formulas stripped; the default yields formula strings with no values. One pass cannot give you both.
- **`data_only=True` is destructive if you save:** that workbook has no formulas left, so saving permanently replaces every formula with a literal.
- **`data_only=True` returns `None`** on uncached formulas AND on formulas whose result is `""`.
- **Merged cells:** write to the top-left anchor cell only. Every other cell in the range is a `MergedCell` whose `.value` is read-only.
- **`.xlsm` macro preservation:** pass `keep_vba=True` to `load_workbook`, or macros are silently stripped on save.
- **Sheet names with spaces** must be single-quoted in cross-sheet references: `='Assumptions Inputs'!$B$5`. Unquoted, Excel evaluates `#VALUE!`.
- **Saving drops text boxes, shapes, and slicers:** before saving an uploaded workbook with `openpyxl`, inspect the ZIP archive for `<xdr:sp ` (note the trailing space) inside `xl/drawings/` and for any `xl/slicers/` part. If found, tell the user or edit the sheet XML directly.
- **Malformed workbook traps** (`openpyxl` saves them silently; Excel then prompts to repair): an unclosed quote in a number format (`'0.00 "USD'`), a defined name starting with `=`, or duplicate/empty Excel table headers.
- **Partial bold/italic cell text** is flattened unless you pass `load_workbook(..., rich_text=True)`; such a `.value` is then a `CellRichText`, not a `str`.
- **Explicit `number_format` on every new formula** (date, percentage, currency): nothing infers it, so a date displays as `45337` and 30% as `0.3`.
- **Charts:** on every new chart set `chart.roundedCorners = False`, `.overlay = False` on its legend and each title (`chart.legend`, `chart.title`, `chart.x_axis.title`, …), and on charts with axes (not pie or doughnut) set `chart.x_axis.delete = False` and `chart.y_axis.delete = False` — otherwise Excel may draw titles/legends over the plot, round the frame, or omit axes.
- **DateAxis:** set `chart.y_axis.crossAx = 500`, or Excel may offer to repair the file.

## Financial models

Apply these defaults unless the user specifies otherwise or an existing workbook already follows another convention:

- **Colors:** blue text (`0,0,255`) for hardcoded inputs and scenario levers · black for same-sheet formulas · green (`0,128,0`) for cross-sheet links · red (`255,0,0`) for links to another file · yellow fill (`255,255,0`) for key assumptions and cells the user should fill in.
- **Numbers:** currency `$#,##0` with the unit named in the header (`Revenue ($mm)`) · zeros displayed as `-`, including percentages (`$#,##0;($#,##0);-`) · negatives in parentheses · percentages `0.0%` **stored as fractions** (`0.15` renders `15.0%`; storing `15` renders `1500.0%`) · valuation multiples `0.0x` · years stored as text (`"2024"`, never `2,024`).
- **Structure:** put every assumption in its own labeled cell referenced by formulas (`=B5*(1+$B$6)`, never `=B5*1.05`) · keep formulas consistent across every projection period (a lone edited cell mid-row is the most common silent error) · guard denominators that can be zero.

## Verification (Required)

1. `nisyro` `office_read` (`outline: true`, targeted `sheet`+`range` with `valueMode` & `layout: "rows"`, `part: "formulas"`/`"tables"`/`"names"`/`"validations"`/`"charts"`, `partPath` to inspect drawings/slicers without unpacking, or `query`/`regex`) to confirm sheet names, headers, formulas, and shared formula masters.
2. `nisyro` `office_check` with `{"path":"file.xlsx"}` for workbook-wide formula/error/integrity scan, plus `{"path":"file.xlsx","sheet":"...","range":"..."}` (up to 10,000 cells, including `A:D`/`1:100`) on key summary/total ranges to confirm actual evaluated values and `stats`.
3. `nisyro` `office_render` with `{"command":"office_render","input":{"path":"file.xlsx","sheet":"Sheet1","pages":[1]}}` (1-based, up to 16 per call, or `pageRange`/`region` zoom; omit `sheet` to span visible sheets or pass `includeHidden: true`) to verify column widths (`###`), wrapping, page breaks, chart overlap, and print margins.
4. Keep any temporary files, LibreOffice recalculation copies, or preview images strictly in `chat-sessions`, never `chat-share`. Report any verification gaps (such as unwritten `<v>` caches or Excel-only functions).
