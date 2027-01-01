import { z } from 'zod';
const field = z.strictObject({
  selector: z.string().trim().min(1).max(500),
  read: z.enum(['text', 'name', 'href', 'checked', 'datetime']).default('text'),
});
const key = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/)
  .refine((name) => !Object.hasOwn(Object.prototype, name), 'Use a descriptive field name.');
export const comparison = z
  .strictObject({
    sources: z
      .array(
        z.strictObject({
          tabId: z.uuid(),
          revision: z.int().nonnegative(),
          selectors: z.record(key, z.string().trim().min(1).max(500)).optional(),
        }),
      )
      .min(2)
      .max(8),
    fields: z
      .record(key, field)
      .refine(
        (fields) => Object.keys(fields).length > 0 && Object.keys(fields).length <= 10,
        'Supply one to ten fields.',
      ),
  })
  .refine(
    ({ sources }) => new Set(sources.map((item) => item.tabId)).size === sources.length,
    'Compare distinct tabs.',
  )
  .refine(
    ({ sources, fields }) =>
      sources.every((source) =>
        Object.keys(source.selectors ?? {}).every((name) => Object.hasOwn(fields, name)),
      ),
    'Only override selectors for named fields.',
  );
export const comparisonCells = z.record(
  key,
  z.discriminatedUnion('status', [
    z.object({ status: z.literal('ok'), value: z.union([z.string().max(512), z.boolean()]) }),
    z.object({
      status: z.enum(['missing', 'ambiguous', 'unavailable', 'invalid-selector', 'too-long']),
      count: z.int().nonnegative(),
    }),
  ]),
);
type Cells = z.output<typeof comparisonCells>;
export type ComparisonSource = { tabId: string; revision: number } & (
  | { ok: true; untrusted: { title: string; url: string; cells: Cells } }
  | {
      ok: false;
      reason: 'missing' | 'loading' | 'blocked' | 'failed' | 'changed' | 'unreadable' | 'timeout';
    }
);
export function compareSources(fields: string[], sources: ComparisonSource[]) {
  const entries = fields.map((name) => {
    const values = new Set<string | boolean>();
    const unavailable: string[] = [];
    for (const source of sources) {
      const cell = source.ok ? source.untrusted.cells[name] : undefined;
      if (cell?.status === 'ok') values.add(cell.value);
      else unavailable.push(source.tabId);
    }
    return {
      name,
      status: unavailable.length ? 'incomplete' : values.size === 1 ? 'equal' : 'different',
      distinct: values.size,
      unavailable,
    };
  });
  return {
    complete: entries.every((item) => item.status !== 'incomplete'),
    fields: entries,
    sources,
  };
}
