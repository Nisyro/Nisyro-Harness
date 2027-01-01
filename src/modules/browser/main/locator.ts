import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { locatorFilter, hasSemanticField } from './locator-filter';
const ref = z.string().min(1).max(80);
const text = z.string().min(1).max(512);
const selector = z.string().trim().min(1).max(500);
const query = z.strictObject({
  selector: selector.optional(),
  role: text.optional(),
  name: text.optional(),
  exact: z.boolean().default(true),
  ...locatorFilter,
});
function validQuery(value: z.output<typeof query>) {
  return Boolean(value.selector || (value.role && value.name) || hasSemanticField(value));
}
const message = 'Supply a selector, role and name, visibleText, label, placeholder or anyOf.';
const scopeQuery = query.refine(validQuery, message);
export const regionPath = z.array(scopeQuery).min(1).max(6);
const scoped = query.extend({ within: z.union([ref, scopeQuery, regionPath]).optional() });
const direct = z.strictObject({ ref });
export const immediateTarget = z.union([scoped.refine(validQuery, message), direct]);
export const programTarget = z.union([
  scoped.extend({ waitMs: z.int().min(0).max(15000).default(0) }).refine(validQuery, message),
  direct,
]);

const targetMatches = z.object({
  total: z.int().nonnegative(),
  missingRegion: z.int().positive().optional(),
  matches: z.array(z.object({ ref: z.string() })),
});

export async function resolveLocator(
  target: z.output<typeof programTarget>,
  read: (request: object) => Promise<unknown>,
  check: () => void,
  signal?: AbortSignal,
  source: 'tab' | 'frame' = 'tab',
) {
  const locate = source === 'frame' ? 'browser_frame_read with action locate' : 'browser_locate';
  let missingRegion: number | undefined;
  const find = async (query: object, kind: 'region' | 'target') => {
    check();
    const result = targetMatches.parse(
      await read({ ...query, action: 'locateAll', offset: 0, limit: 1 }),
    );
    check();
    missingRegion = result.missingRegion;
    if (result.total > 1)
      throw new Error(
        'Matched ' +
          result.total +
          ' ' +
          kind +
          's. Use ' +
          locate +
          ' to narrow the ' +
          kind +
          '.',
      );
    return result.matches[0]?.ref;
  };
  if ('ref' in target) {
    const direct = await find(target, 'target');
    if (!direct) throw new Error('Stale element. Inspect the page again.');
    return direct;
  }
  const { within, waitMs, ...query } = target;
  const until = Date.now() + waitMs;
  for (;;) {
    const parent =
      typeof within === 'object' && !Array.isArray(within) ? await find(within, 'region') : within;
    const candidate =
      within && !parent ? undefined : await find({ ...query, within: parent }, 'target');
    if (candidate) return candidate;
    const remaining = until - Date.now();
    if (remaining <= 0) {
      if (missingRegion)
        throw new Error(
          'Matched 0 regions at level ' +
            missingRegion +
            '. Use ' +
            locate +
            ' to inspect the enclosing region.',
        );
      if (within && !parent)
        throw new Error('Matched 0 regions. Use ' + locate + ' to inspect the enclosing region.');
      throw new Error('Matched 0 targets. Use ' + locate + ' to narrow the target.');
    }
    await delay(Math.min(100, remaining), undefined, { signal });
  }
}
