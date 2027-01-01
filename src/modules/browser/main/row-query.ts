import { z } from 'zod';
const selector = z.string().trim().min(1).max(500);
const offset = z.int().nonnegative().max(10000000).default(0);
export const columns = z
  .record(
    z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/),
    z.strictObject({
      selector: selector.optional(),
      read: z.enum(['text', 'name', 'href', 'checked', 'datetime', 'ref']).default('text'),
    }),
  )
  .refine(
    (fields) => Object.keys(fields).length > 0 && Object.keys(fields).length <= 12,
    'Request one to twelve named columns.',
  );

export const datasetQuery = {
  within: z.string().min(1).max(80).optional(),
  offset,
  limit: z.int().min(1).max(12).default(6),
  sample: z.int().min(0).max(4).default(2),
};
export const rowQuery = {
  selector,
  offset,
  fields: columns.optional(),
  limit: z.int().positive().max(50).default(15),
};
