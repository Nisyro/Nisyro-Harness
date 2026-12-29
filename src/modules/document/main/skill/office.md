# Nisyro editing notes

Local instructions take precedence. Use `read_skill` with `outline: true`, then `section` set to a heading line.

- Run code via `command`. Edit the designated file or starter. Copy uploads and read-only files first. Check for concurrent edits and required packages.
- Inspect saved pages via `nisyro` with `{"command":"office_render","input":{"path":"file.{{ext}}","pages":[2,1]}}`. Get up to four images in request order, numbered from 1. Skip PDF conversion and screenshots.
- Use `office_read` for text, outline or query and `office_check` for diagnostics. Report verification gaps.
- {{format}}
