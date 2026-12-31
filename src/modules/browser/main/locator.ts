import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { locatorFilter } from './locator-filter';
const ref = z.string().min(1).max(80);
const text = z.string().min(1).max(512);
const selector = z.string().trim().min(1).max(500);
const scopeQuery = z.union([
  z.strictObject({ role: text, name: text, exact: z.boolean().default(true), ...locatorFilter }),
  z.strictObject({ selector, ...locatorFilter }),
]);
const scopedTarget = {
  ...locatorFilter,
  within: z.union([ref, scopeQuery]).optional(),
  waitMs: z.int().min(0).max(15000).default(0),
};
const stepTarget = z.strictObject({
  role: text,
  name: text,
  exact: z.boolean().default(true),
  ...scopedTarget,
});
export const immediateTarget = z.union([
  stepTarget.omit({ waitMs: true }),
  z.strictObject({ ref }),
  z.strictObject({ selector, ...locatorFilter, within: scopedTarget.within }),
]);
export const programTarget = z.union([
  stepTarget,
  z.strictObject({ ref }),
  z.strictObject({ selector, ...scopedTarget }),
]);

const targetMatches = z.object({
  total: z.int().nonnegative(),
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
  const find = async (query: object, kind: 'region' | 'target') => {
    check();
    const result = targetMatches.parse(
      await read({ ...query, action: 'locateAll', offset: 0, limit: 1 }),
    );
    check();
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
    const parent = typeof within === 'object' ? await find(within, 'region') : within;
    const candidate =
      within && !parent ? undefined : await find({ ...query, within: parent }, 'target');
    if (candidate) return candidate;
    const remaining = until - Date.now();
    if (remaining <= 0) {
      if (within && !parent)
        throw new Error('Matched 0 regions. Use ' + locate + ' to inspect the enclosing region.');
      throw new Error('Matched 0 targets. Use ' + locate + ' to narrow the target.');
    }
    await delay(Math.min(100, remaining), undefined, { signal });
  }
}
