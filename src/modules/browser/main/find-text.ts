import { z } from 'zod';
export const findOptions = {
  query: z.string().trim().min(1).max(256),
  caseSensitive: z.boolean().default(false),
  context: z.int().min(0).max(300).default(80),
  limit: z.int().min(1).max(20).default(10),
  cursor: z
    .string()
    .regex(/^[a-f0-9-]{12}$/)
    .optional(),
};
export const findScope = {
  ref: z.string().min(1).max(80).optional(),
  selector: z.string().trim().min(1).max(500).optional(),
};
export const oneScope = (scope: object) =>
  !('ref' in scope && scope.ref && 'selector' in scope && scope.selector);
const source = z
  .strictObject({
    tabId: z.uuid(),
    revision: z.int().nonnegative(),
    ...findScope,
    cursor: findOptions.cursor,
  })
  .refine(oneScope, 'Choose only one scope per document.');
export const findTabs = z
  .strictObject({
    sources: z
      .array(source)
      .min(2)
      .max(8)
      .refine(
        (items) => new Set(items.map((item) => item.tabId)).size === items.length,
        'Search distinct tabs.',
      ),
    query: findOptions.query,
    caseSensitive: findOptions.caseSensitive,
    context: z.int().min(0).max(96).default(48),
    limit: z.int().min(1).max(4).default(2),
  })
  .refine(
    (input) => input.sources.length * input.limit <= 24,
    'Request at most 24 passages across tabs.',
  );
export const passages = z.object({
  matches: z
    .array(
      z.object({
        index: z.int().nonnegative(),
        ref: z.string().min(1).max(80),
        role: z.string().max(80),
        before: z.string().max(97),
        match: z.string().min(1).max(512),
        after: z.string().max(97),
        moreBefore: z.boolean(),
        moreAfter: z.boolean(),
      }),
    )
    .max(4),
  total: z.int().nonnegative(),
  offset: z.int().nonnegative(),
  nextCursor: z
    .string()
    .regex(/^[a-f0-9-]{12}$/)
    .nullable(),
  truncated: z.boolean(),
});
export type SearchBinding = { tabId: string; revision: number };
export type SearchTab = SearchBinding &
  (
    | {
        ok: false;
        reason: 'missing' | 'changed' | 'loading' | 'blocked' | 'failed' | 'timeout' | 'unreadable';
      }
    | { ok: true; untrusted: z.output<typeof passages> & { title: string } }
  );
export function summarizeSearch(sources: SearchTab[]) {
  const counts = { scanned: 0, matchedTabs: 0, found: 0, returned: 0 };
  const unavailable: string[] = [];
  const truncated: string[] = [];
  const more: string[] = [];
  for (const item of sources) {
    if (!item.ok) {
      unavailable.push(item.tabId);
      continue;
    }
    const { matches, total, nextCursor, truncated: partial } = item.untrusted;
    counts.scanned++;
    counts.found += total;
    counts.returned += matches.length;
    if (total) counts.matchedTabs++;
    if (partial) truncated.push(item.tabId);
    if (nextCursor) more.push(item.tabId);
  }
  return {
    ...counts,
    coverageComplete: !unavailable.length && !truncated.length,
    unavailable,
    truncated,
    more,
    sources,
  };
}
