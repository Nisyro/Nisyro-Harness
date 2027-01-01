import { z } from 'zod';
export type TabOrigin = 'user' | 'agent' | 'page';
const origins = new WeakMap<object, { openedBy: TabOrigin; temporary: boolean }>();
export function recordOrigin(tab: object, openedBy: TabOrigin, temporary: boolean) {
  origins.set(tab, { openedBy, temporary: openedBy === 'agent' && temporary });
}
export function tabOrigin(tab: object) {
  return { ...(origins.get(tab) ?? { openedBy: 'user' as const, temporary: false }) };
}
export function retainTab(tab: object) {
  const source = origins.get(tab);
  if (source) source.temporary = false;
}
export const releaseTabs = z.strictObject({
  sources: z
    .array(z.strictObject({ tabId: z.uuid(), revision: z.int().nonnegative() }))
    .min(1)
    .max(20)
    .refine(
      (sources) => new Set(sources.map((item) => item.tabId)).size === sources.length,
      'List each temporary tab only once.',
    ),
});
