import { z } from 'zod';

const path = z
  .string()
  .min(1)
  .max(32767)
  .describe('Local session path, absolute path or workspace entry ID.');
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const sheet = z.string().min(1).max(255);
const pageNumber = z.int().min(1).max(100000);
const pageRange = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .describe('1-based page/slide spec such as "1-4", "1,3,5-8", or "10-end".');
const rangePattern =
  /^(?:[A-Za-z]{1,3}[1-9]\d{0,6}(?::[A-Za-z]{1,3}[1-9]\d{0,6})?|[A-Za-z]{1,3}:[A-Za-z]{1,3}|[1-9]\d{0,6}:[1-9]\d{0,6})$/;

export const officeExtensions = {
  docx: ['docx', 'dotx', 'docm', 'dotm'],
  pptx: ['pptx', 'potx', 'ppsx', 'pptm', 'potm', 'ppsm'],
  xlsx: ['xlsx', 'xltx', 'xlsm', 'xltm'],
  pdf: ['pdf'],
} as const;

export const macroExtensions = new Set(['docm', 'dotm', 'pptm', 'potm', 'ppsm', 'xlsm', 'xltm']);

export type Format = 'docx' | 'pptx' | 'xlsx';
export type DocumentFormat = Format | 'pdf';

export function resolveOfficeFormat(ext: string): {
  format: DocumentFormat;
  extension: string;
  macroAllowed: boolean;
} | null {
  const normalized = ext.replace(/^\./, '').toLowerCase();
  for (const [format, extensions] of Object.entries(officeExtensions) as [
    DocumentFormat,
    readonly string[],
  ][]) {
    if (extensions.includes(normalized)) {
      return {
        format,
        extension: normalized,
        macroAllowed: macroExtensions.has(normalized),
      };
    }
  }
  return null;
}

export function parsePageSpec(spec: string, total?: number, maxCount?: number): number[] {
  const cleaned = spec.trim();
  if (!cleaned) throw new Error('Page range cannot be empty.');
  const pages: number[] = [];
  const seen = new Set<number>();
  const add = (value: number) => {
    if (!Number.isInteger(value) || value < 1 || value > 100000)
      throw new Error('Invalid page number in range: ' + spec);
    if (total !== undefined && value > total)
      throw new Error('Page ' + value + ' exceeds total count (' + total + ').');
    if (seen.has(value)) return;
    seen.add(value);
    pages.push(value);
    if (maxCount !== undefined && pages.length > maxCount)
      throw new Error('Range selects more than ' + maxCount + ' pages.');
  };
  for (const part of cleaned.split(',')) {
    const token = part.trim();
    if (!token) throw new Error('Invalid page range: ' + spec);
    const match = /^([1-9]\d*)(?:\s*-\s*([1-9]\d*|end))?$/i.exec(token);
    if (!match) throw new Error('Invalid page range segment: ' + token);
    const start = Number(match[1]);
    if (!match[2]) {
      add(start);
      continue;
    }
    const end = match[2].toLowerCase() === 'end' ? total : Number(match[2]);
    if (end === undefined)
      throw new Error('Cannot resolve "end" without knowing total page count.');
    if (end < start) throw new Error('Reversed page range: ' + token);
    if (total !== undefined && start > total)
      throw new Error('Page ' + start + ' exceeds total count (' + total + ').');
    for (let current = start; current <= end; current++) add(current);
  }
  if (!pages.length) throw new Error('Page range selected no pages.');
  return pages;
}

export const readParts = [
  'all',
  'body',
  'tables',
  'headers',
  'footers',
  'footnotes',
  'endnotes',
  'comments',
  'charts',
  'images',
  'links',
  'trackedChanges',
  'styles',
  'slides',
  'notes',
  'cells',
  'formulas',
  'names',
  'validations',
  'merges',
  'text',
  'fields',
  'annotations',
  'layout',
  'metadata',
  'package',
] as const;

export type ReadPart = (typeof readParts)[number];

export const readSchema = z
  .strictObject({
    path,
    revision: revision.optional().describe('Pin subsequent pages to the first result.'),
    part: z
      .enum(readParts)
      .optional()
      .describe(
        'Restrict output to a specific part (tables, charts, images, links, notes, comments, trackedChanges, styles, formulas, names, validations, merges, fields, annotations, layout, metadata, package, etc.).',
      ),
    partPath: z
      .string()
      .min(1)
      .max(1024)
      .optional()
      .describe('OOXML only. Read raw UTF-8/XML content of an internal ZIP part path.'),
    query: z
      .string()
      .min(1)
      .max(2000)
      .optional()
      .describe('Literal text/formula substring, or regular expression when regex=true.'),
    regex: z.boolean().default(false).describe('Interpret query as a regular expression.'),
    caseSensitive: z.boolean().default(false).describe('Match query case-sensitively.'),
    offset: z.int().nonnegative().default(0),
    textOffset: z
      .int()
      .nonnegative()
      .default(0)
      .describe('Continue a long item using the returned nextTextOffset and nextOffset together.'),
    outline: z
      .boolean()
      .default(false)
      .describe(
        'List Word headings, the first non-empty line on each slide, worksheet names, or PDF bookmarks instead of full content.',
      ),
    limit: z.int().min(1).max(2000).default(100),
    maxChars: z
      .int()
      .min(500)
      .max(200000)
      .default(30000)
      .describe('Maximum approximate JSON characters returned per page.'),
    table: z
      .int()
      .positive()
      .optional()
      .describe('DOCX only. Read a single 1-based table as structured rows/columns.'),
    includeDeleted: z
      .boolean()
      .default(false)
      .describe('DOCX only. Include deleted tracked-change runs in body output.'),
    page: pageNumber.optional().describe('PDF only. Read a single 1-based page.'),
    pages: z
      .array(pageNumber)
      .min(1)
      .max(500)
      .optional()
      .describe('PDF only. Read specific 1-based pages.'),
    pageRange: pageRange.optional().describe('PDF only. Read a page range spec.'),
    slide: pageNumber.optional().describe('PPTX only. Read a single 1-based slide.'),
    slides: z
      .array(pageNumber)
      .min(1)
      .max(500)
      .optional()
      .describe('PPTX only. Read specific 1-based slides.'),
    slideRange: pageRange.optional().describe('PPTX only. Read a slide range spec.'),
    sheet: sheet.optional().describe('XLSX only. Worksheet name.'),
    sheets: z
      .array(sheet)
      .min(1)
      .max(200)
      .optional()
      .describe('XLSX only. Multiple worksheet names.'),
    range: z
      .string()
      .regex(rangePattern)
      .optional()
      .describe('XLSX only. Inclusive A1 range, column range (A:D), or row range (1:100).'),
    valueMode: z
      .enum(['auto', 'raw', 'formatted', 'evaluated'])
      .default('auto')
      .describe(
        'XLSX only. auto uses formatted values when non-General, raw keeps XML values, formatted applies number formats, evaluated loads sheet formulas in the engine.',
      ),
    layout: z
      .enum(['items', 'rows'])
      .default('items')
      .describe('XLSX only. Return individual cells (items) or grouped row objects (rows).'),
    includeHidden: z
      .boolean()
      .default(true)
      .describe('PPTX/XLSX. Include hidden slides or worksheets.'),
    password: z.string().max(500).optional().describe('PDF only. Password for encrypted PDFs.'),
  })
  .refine(
    (input) => !(input.slide && (input.slides || input.slideRange)),
    'Choose slide, slides, or slideRange, not multiple.',
  )
  .refine((input) => !(input.slides && input.slideRange), 'Choose slides or slideRange, not both.')
  .refine((input) => !(input.sheet && input.sheets), 'Choose sheet or sheets, not both.')
  .refine(
    (input) => !(input.page && (input.pages || input.pageRange)),
    'Choose page, pages, or pageRange, not multiple.',
  )
  .refine((input) => !(input.pages && input.pageRange), 'Choose pages or pageRange, not both.')
  .refine(
    (input) => !(input.partPath && (input.outline || input.part)),
    'Omit outline and part when reading partPath.',
  );

export const checkSchema = z
  .strictObject({
    path,
    revision: revision.optional().describe('Pin check to a previously read revision.'),
    slide: pageNumber.optional().describe('PPTX only. Check a single 1-based slide.'),
    slides: z
      .array(pageNumber)
      .min(1)
      .max(500)
      .optional()
      .describe('PPTX only. Check specific 1-based slides.'),
    slideRange: pageRange.optional().describe('PPTX only. Check a slide range spec.'),
    sheet: sheet.optional().describe('XLSX only. Worksheet name.'),
    sheets: z
      .array(sheet)
      .min(1)
      .max(200)
      .optional()
      .describe('XLSX only. Multiple worksheet names.'),
    range: z
      .string()
      .regex(rangePattern)
      .optional()
      .describe('XLSX only. Inclusive A1 range, column range (A:D), or row range (1:100).'),
    offset: z.int().nonnegative().default(0),
    limit: z.int().min(1).max(2000).default(200),
    maxChars: z.int().min(500).max(200000).default(30000),
    maxErrors: z.int().min(1).max(10000).default(500),
    minFontPt: z
      .number()
      .min(1)
      .max(72)
      .default(10)
      .describe('PPTX only. Flag text runs smaller than this font size in pt.'),
    checkLayout: z
      .boolean()
      .default(false)
      .describe('DOCX only. Run layout pagination check to compute totalPages.'),
    samplePages: z
      .int()
      .min(1)
      .max(10000)
      .default(200)
      .describe('PDF only. Maximum number of pages to sample for text layer diagnostics.'),
    password: z.string().max(500).optional().describe('PDF only. Password for encrypted PDFs.'),
  })
  .refine(
    (input) => !(input.slide && (input.slides || input.slideRange)),
    'Choose slide, slides, or slideRange, not multiple.',
  )
  .refine((input) => !(input.slides && input.slideRange), 'Choose slides or slideRange, not both.')
  .refine((input) => !(input.sheet && input.sheets), 'Choose sheet or sheets, not both.');

export const regionSchema = z
  .strictObject({
    x: z
      .number()
      .min(0)
      .describe('Left coordinate (0..1 normalized by default, or page units when units="points").'),
    y: z
      .number()
      .min(0)
      .describe('Top coordinate (0..1 normalized by default, or page units when units="points").'),
    width: z
      .number()
      .positive()
      .describe('Crop width (0..1 normalized by default, or page units when units="points").'),
    height: z
      .number()
      .positive()
      .describe('Crop height (0..1 normalized by default, or page units when units="points").'),
    units: z
      .enum(['normalized', 'points'])
      .default('normalized')
      .describe(
        'Coordinate units for crop region. normalized uses 0..1 fractions of page width/height.',
      ),
  })
  .refine(
    (region) =>
      region.units !== 'normalized' ||
      (region.x < 1 &&
        region.y < 1 &&
        region.width <= 1 &&
        region.height <= 1 &&
        region.x + region.width <= 1.001 &&
        region.y + region.height <= 1.001),
    'Normalized crop region must fit within [0, 1] bounds.',
  );

export const renderSchema = z
  .strictObject({
    path,
    revision: revision.optional(),
    page: pageNumber.optional().describe('One-based page or slide. Defaults to 1.'),
    pages: z
      .array(pageNumber)
      .min(1)
      .max(16)
      .optional()
      .describe('One-based pages or slide numbers in desired order (up to 16). Default [1].'),
    pageRange: pageRange
      .optional()
      .describe('One-based page/slide range spec such as "1-4", "1,3,5", or "10-end".'),
    sheet: sheet
      .optional()
      .describe(
        'XLSX only. Use printed pages of this worksheet. Without sheet, pages span visible sheets in workbook order.',
      ),
    includeHidden: z
      .boolean()
      .default(false)
      .describe('XLSX only. Include hidden worksheets when sheet is omitted.'),
    includeNotes: z
      .boolean()
      .default(false)
      .describe('PPTX only. Render speaker notes pages alongside slides.'),
    media: z
      .array(z.string().min(1).max(1024))
      .min(1)
      .max(16)
      .optional()
      .describe('OOXML only. Render embedded media parts (e.g. ["word/media/image1.png"]).'),
    region: regionSchema
      .optional()
      .describe('Crop and zoom a rectangular region of each rendered page at maxEdge resolution.'),
    maxEdge: z.int().min(256).max(4096).default(1440).describe('Longest image edge in pixels.'),
    imageFormat: z
      .enum(['auto', 'png', 'jpeg'])
      .default('auto')
      .describe('Output image format. auto uses PNG and falls back to JPEG when large.'),
    password: z.string().max(500).optional().describe('PDF only. Password for encrypted PDFs.'),
  })
  .refine(
    (input) =>
      [input.page, input.pages, input.pageRange].filter((v) => v !== undefined).length <= 1,
    'Choose page, pages, or pageRange, not multiple.',
  )
  .refine(
    (input) => !input.pages || new Set(input.pages).size === input.pages.length,
    'Choose distinct pages.',
  )
  .refine(
    (input) =>
      !input.media ||
      !(
        input.page !== undefined ||
        input.pages !== undefined ||
        input.pageRange !== undefined ||
        input.includeNotes ||
        input.sheet !== undefined ||
        input.region !== undefined
      ),
    'media cannot be combined with page, pages, pageRange, sheet, includeNotes, or region.',
  );

export const exportMarkdownSchema = z.strictObject({
  pageRange: z.string().min(1).max(500).optional(),
  includeHidden: z.boolean().default(true),
  includeTrackedChanges: z.boolean().default(false),
  includeImages: z.boolean().default(true),
});

export function requestedPages(input: RenderInput, total?: number) {
  if (input.pageRange) return parsePageSpec(input.pageRange, total, 16);
  return input.pages ?? [input.page ?? 1];
}

export type ReadInput = z.output<typeof readSchema>;
export type CheckInput = z.output<typeof checkSchema>;
export type RenderInput = z.output<typeof renderSchema>;
export type RegionInput = z.output<typeof regionSchema>;
export type ExportMarkdownInput = z.output<typeof exportMarkdownSchema>;

export type Operation =
  | { action: 'read'; input: ReadInput }
  | { action: 'check'; input: CheckInput }
  | { action: 'render'; input: RenderInput }
  | { action: 'exportMarkdown'; input: ExportMarkdownInput };

export interface OfficeMediaAsset {
  path: string;
  mime: string;
  bytes: Uint8Array;
}

export interface OfficeJob {
  format: Format;
  extension?: string;
  operation: Operation;
  bytes: Uint8Array;
}

export interface OfficeResult {
  report: Record<string, unknown>;
  drawings?: string[];
  markdown?: string;
  media?: OfficeMediaAsset[];
}

export const fileLimit = 512 * 1024 * 1024;
