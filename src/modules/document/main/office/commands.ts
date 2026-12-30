import { hash } from 'node:crypto';
import { constants, existsSync, lstatSync, realpathSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { extname, isAbsolute, join, relative } from 'node:path';
import { z } from 'zod';
import {
  assertSessionPathAccess,
  insideDirectories,
  scopedPromptPath,
} from '../../../../core/agent/sandbox/scoped-files';
import { resolvePolicy } from '../../../../core/agent/sandbox/mode';
import { row } from '../../../../core/agent/session/store';
import type { CommandDomain } from '../../../../core/capabilities/commands';
import { tool, toolError } from '../../../../core/capabilities/domain-tools';
import { workspaceFilePath } from '../../../workspace';
import { processOffice } from './client';
import {
  checkSchema,
  fileLimit,
  readSchema,
  renderSchema,
  requestedPages,
  resolveOfficeFormat,
  type Operation,
} from './schema';

async function snapshot(path: string, signal?: AbortSignal) {
  const flags = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0);
  await using file = await open(path, flags).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ELOOP')
      throw toolError('INVALID_INPUT', 'Use a regular file without links.');
    throw error;
  });
  const actual = await file.stat();
  const stat = lstatSync(path);
  if (
    !actual.isFile() ||
    !stat.isFile() ||
    stat.nlink !== 1 ||
    relative(path, realpathSync.native(path)) !== ''
  )
    throw toolError('INVALID_INPUT', 'Use a regular file without links.');
  if (actual.ino !== stat.ino || actual.dev !== stat.dev || actual.nlink !== 1)
    throw toolError('VERSION_CONFLICT', 'File changed while opening. Retry with the current path.');
  if (actual.size > fileLimit) throw toolError('INVALID_INPUT', 'Files must be at most 512 MiB.');
  const bytes = await file.readFile({ signal });
  const after = await file.stat();
  if (
    bytes.length !== actual.size ||
    after.size !== actual.size ||
    after.mtimeMs !== actual.mtimeMs
  )
    throw toolError('VERSION_CONFLICT', 'File changed while reading. Retry after saving.');
  return bytes;
}

async function executeOffice(operation: Operation, session?: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!session) throw toolError('NOT_CONFIGURED', 'A local Nisyro session is required.');
  const meta = row(session);
  const { directories } = resolvePolicy(meta);
  if (!directories.length || directories.some((dir) => dir.remote))
    throw toolError('INVALID_INPUT', 'Use a local session with an active workspace.');
  if (operation.action === 'exportMarkdown')
    throw toolError('INVALID_INPUT', 'Unsupported office command.');
  const { input } = operation;
  const raw = z.uuid().safeParse(input.path).success
    ? await workspaceFilePath(input.path)
    : input.path;
  let path = scopedPromptPath(meta, raw);
  if (path && !isAbsolute(raw) && directories[1] && !existsSync(path))
    path = scopedPromptPath(meta, join(directories[1].host, raw));
  if (!path || !insideDirectories(path, directories))
    throw toolError(
      'INVALID_INPUT',
      'Choose a path in this session’s local project or chat files.',
    );
  const resolved = resolveOfficeFormat(extname(path).slice(1));
  if (!resolved)
    throw toolError(
      'INVALID_INPUT',
      'Use a DOCX/DOTX/DOCM/DOTM, PPTX/POTX/PPSX/PPTM/POTM/PPSM, XLSX/XLTX/XLSM/XLTM, or PDF file.',
    );
  const { format, extension } = resolved;
  if (
    operation.action === 'read' &&
    (operation.input.page || operation.input.pages || operation.input.pageRange) &&
    format !== 'pdf'
  )
    throw toolError('INVALID_INPUT', 'page, pages, and pageRange require a PDF file.');
  if (operation.action === 'read' && operation.input.outline && operation.input.page)
    throw toolError('INVALID_INPUT', 'Omit page to read an outline.');
  if (
    (operation.action === 'read' || operation.action === 'check') &&
    (operation.input.slide || operation.input.slides || operation.input.slideRange) &&
    format !== 'pptx'
  )
    throw toolError('INVALID_INPUT', 'slide, slides, and slideRange require a PPTX file.');
  if (
    (('sheet' in operation.input && operation.input.sheet) ||
      ('sheets' in operation.input && operation.input.sheets) ||
      ('range' in operation.input && operation.input.range)) &&
    format !== 'xlsx'
  )
    throw toolError('INVALID_INPUT', 'sheet, sheets, and range require an XLSX file.');
  if (operation.action === 'render' && operation.input.media && format === 'pdf')
    throw toolError('INVALID_INPUT', 'media requires an OOXML file (DOCX, PPTX, or XLSX).');
  await assertSessionPathAccess(session, path);
  const bytes = await snapshot(path, signal);
  const revision = hash('sha256', bytes);
  if (input.revision && revision !== input.revision)
    throw toolError('VERSION_CONFLICT', 'File changed. Read the current version without revision.');
  signal?.throwIfAborted();
  if (format === 'pdf') {
    const { checkPdfDocument, rasterize, readPdfDocument } = await import('./raster');
    if (operation.action === 'read') {
      const report = await readPdfDocument({ pdf: bytes, input: operation.input }, signal);
      return { path, format, extension, revision, ...report };
    }
    if (operation.action === 'check') {
      const report = await checkPdfDocument(
        {
          pdf: bytes,
          samplePages: operation.input.samplePages,
          password: operation.input.password,
        },
        signal,
      );
      return { path, format, extension, revision, ...report };
    }
    const pages = operation.input.pageRange ? [1] : requestedPages(operation.input);
    const { images, totalPages } = await rasterize(
      {
        pages,
        pageRange: operation.input.pageRange,
        maxEdge: operation.input.maxEdge,
        imageFormat: operation.input.imageFormat,
        region: operation.input.region,
        password: operation.input.password,
        pdf: bytes,
      },
      signal,
    );
    return {
      path,
      format,
      extension,
      revision,
      totalPages,
      pageImages: images.map(({ page, width, height, label }) => ({
        page,
        width,
        height,
        ...(label && { label }),
      })),
      images,
    };
  }
  const result = await processOffice({ format, extension, operation, bytes }, signal);
  signal?.throwIfAborted();
  const metadata = { path, format, extension, revision, ...result.report };
  if (operation.action !== 'render') return metadata;
  const { rasterize, rasterizeMedia } = await import('./raster');
  if (operation.input.media?.length) {
    if (!result.media?.length)
      throw toolError('OPERATION_FAILED', 'No embedded media assets were returned.');
    const { images, totalPages } = await rasterizeMedia(
      {
        media: result.media,
        maxEdge: operation.input.maxEdge,
        imageFormat: operation.input.imageFormat,
      },
      signal,
    );
    return {
      ...metadata,
      totalPages,
      pageImages: images.map(({ page, width, height, label }) => ({
        page,
        width,
        height,
        ...(label && { label }),
      })),
      images,
    };
  }
  const renderedPages = Array.isArray(result.report.renderedPages)
    ? (result.report.renderedPages as number[])
    : requestedPages(operation.input);
  const labels = Array.isArray(result.report.labels)
    ? (result.report.labels as string[])
    : undefined;
  if (!result.drawings) throw toolError('OPERATION_FAILED', 'The editor returned no pages.');
  const { images, totalPages } = await rasterize(
    {
      pages: renderedPages,
      labels,
      maxEdge: operation.input.maxEdge,
      imageFormat: operation.input.imageFormat,
      region: operation.input.region,
      drawings: result.drawings,
    },
    signal,
  );
  return {
    ...metadata,
    totalPages: totalPages ?? result.report.totalPages,
    pageImages: images.map(({ page, width, height, label }) => ({
      page,
      width,
      height,
      ...(label && { label }),
    })),
    images,
  };
}

export const officeDomain = {
  name: 'office',
  description:
    'Local read-only inspection for DOCX/DOTX/DOCM, PPTX/POTX/PPSX/PPTM, XLSX/XLTX/XLSM and PDF (up to 512 MiB) without writing preview files. Use office_render for page images/crops/embedded media, office_read for structured content/raw XML parts and office_check for diagnostics.',
  commands: {
    office_render: tool(
      'read',
      'Render DOCX pages, PPTX slides (including hidden and optional speaker notes), XLSX print pages, PDF pages (supports password), or OOXML embedded media images directly to the model. Supports pages (up to 16), pageRange (e.g. "1-4,8-end"), region crop zoom (defaults to normalized 0..1 coordinates, or units="points"), maxEdge (up to 4096), and imageFormat. No upload and no preview files written.',
      renderSchema,
      (input, session, signal) => executeOffice({ action: 'render', input }, session, signal),
    ),
    office_read: tool(
      'read',
      'Read local DOCX/DOTX/DOCM (body, tables, headers/footers, notes, comments, charts, images, links, trackedChanges, styles), PPTX/POTX/PPSX/PPTM (slides, tables, charts, notes, comments, images, links), XLSX/XLTX/XLSM (cells, formulas, tables, names, charts, images, links, validations, merges; supports A:D/1:100 ranges, valueMode raw/formatted/evaluated, layout rows), OOXML raw parts (partPath) & package listing (part=package), or PDF (text, bookmarks, fields, annotations, links, layout, metadata; supports password). Supports regex, caseSensitive, limit up to 2000, maxChars up to 200000.',
      readSchema,
      (input, session, signal) => executeOffice({ action: 'read', input }, session, signal),
    ),
    office_check: tool(
      'read',
      'Inspect local DOCX (page setup, table summaries, layout check with checkLayout=true, comments, tracked changes, images missing alt, broken refs), PPTX (bounds, overlaps, smallFonts, placeholder leftovers, chart XML errors, animations, notes coverage), XLSX (full-sheet error scan, range stats up to 10,000 cells, uncached formulas, merges, tables, validations, broken refs), or PDF (page count, text layer coverage, missing-text pages, page sizes, fillable fields, annotations, metadata, password). Read-only; writes no files or caches.',
      checkSchema,
      (input, session, signal) => executeOffice({ action: 'check', input }, session, signal),
    ),
  },
} satisfies CommandDomain;
