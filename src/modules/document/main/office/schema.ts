import { z } from 'zod';

const path = z
  .string()
  .min(1)
  .max(32767)
  .describe('Local session path, absolute path or workspace entry ID.');
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const sheet = z.string().min(1).max(31);
export const readSchema = z.strictObject({
  path,
  revision: revision.optional().describe('Pin subsequent pages to the first result.'),
  query: z
    .string()
    .min(1)
    .max(500)
    .optional()
    .describe('Case-insensitive literal text or formula substring.'),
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
  limit: z.int().min(1).max(100).default(30),
  page: z.int().positive().optional().describe('PDF only. Read a single 1-based page.'),
  slide: z.int().positive().optional().describe('PPTX only. Read or check a single 1-based slide.'),
  sheet: sheet.optional().describe('XLSX only. Worksheet name.'),
  range: z
    .string()
    .regex(/^[A-Za-z]{1,3}[1-9]\d{0,6}(:[A-Za-z]{1,3}[1-9]\d{0,6})?$/)
    .optional()
    .describe('XLSX only. Inclusive A1 range in a named sheet.'),
});

export const checkSchema = readSchema.pick({
  path: true,
  revision: true,
  slide: true,
  sheet: true,
  range: true,
});

const pageNumber = z.int().min(1).max(100000);
export const renderSchema = z
  .strictObject({
    path,
    revision: revision.optional(),
    page: pageNumber.optional().describe('One-based page or slide. Defaults to 1.'),
    pages: z
      .array(pageNumber)
      .min(1)
      .max(4)
      .optional()
      .describe('One-based pages or slide numbers in desired order. Default [1].'),
    sheet: sheet
      .optional()
      .describe(
        'XLSX only. Use printed pages of this worksheet. Without sheet, pages span visible sheets in workbook order.',
      ),
    maxEdge: z.int().min(512).max(2048).default(1440).describe('Longest image edge in pixels.'),
  })
  .refine((input) => !(input.page && input.pages), 'Choose page or pages, not both.')
  .refine(
    (input) => !input.pages || new Set(input.pages).size === input.pages.length,
    'Choose distinct pages.',
  );
export function requestedPages(input: RenderInput) {
  return input.pages ?? [input.page ?? 1];
}
export type ReadInput = z.output<typeof readSchema>;
export type CheckInput = z.output<typeof checkSchema>;
export type RenderInput = z.output<typeof renderSchema>;
export type Format = 'docx' | 'pptx' | 'xlsx';
export type Operation =
  | { action: 'read'; input: ReadInput }
  | { action: 'check'; input: CheckInput }
  | { action: 'render'; input: RenderInput };
export interface OfficeJob {
  format: Format;
  operation: Operation;
  bytes: Uint8Array;
}
export interface OfficeResult {
  report: Record<string, unknown>;
  drawings?: string[];
}
export const fileLimit = 32 * 1024 * 1024;
