import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { page } from './automation';
import type { Browser } from './browser';
import { pageTest, stopOn, timing, validTiming, waitForOutcome } from './outcomes';

const criteria = { condition: pageTest.optional(), stopOn: stopOn.optional() };
const source = z.strictObject({ tabId: z.uuid(), revision: z.int().nonnegative(), ...criteria });
export const waitTabs = z
  .strictObject({
    sources: z
      .array(source)
      .min(2)
      .max(8)
      .refine(
        (items) => new Set(items.map((item) => item.tabId)).size === items.length,
        'Wait on distinct tabs.',
      ),
    ...criteria,
    ...timing,
  })
  .refine(validTiming, 'stableMs must be shorter than timeout.')
  .refine(
    (input) => input.condition || input.sources.every((item) => item.condition),
    'Provide a shared condition or one condition per source.',
  );

type Context = { owner: Pick<Browser, 'tabs'>; check: () => void; signal: AbortSignal };
type Binding = Pick<z.output<typeof source>, 'tabId' | 'revision'>;
export function resolveDocument({ tabId, revision }: Binding, ctx: Context) {
  ctx.check();
  const tab = ctx.owner.tabs.get(tabId);
  if (!tab || tab.contents.isDestroyed()) return 'missing';
  if (tab.revision !== revision) return 'changed';
  if (tab.dialogs?.current) return 'blocked';
  const state = tab.state;
  if (state.error || (!tab.source && !state.url && !state.loading)) return 'failed';
  return tab;
}

export async function waitForTabs(input: z.output<typeof waitTabs>, ctx: Context) {
  const { stableMs, timeout } = input;
  const end = Date.now() + timeout;
  const controller = new AbortController();
  const signal = AbortSignal.any([ctx.signal, controller.signal]);
  const deadline = delay(timeout, undefined, { signal });
  const read = async (item: z.output<typeof source>) => {
    const { tabId, revision } = item;
    const binding = { tabId, revision };
    const tab = resolveDocument(binding, ctx);
    if (typeof tab === 'string') return { ...binding, ok: false, reason: tab };
    const condition = item.condition ?? input.condition!;
    const outcomes = [{ label: 'success', condition }, ...(item.stopOn ?? input.stopOn ?? [])];
    const check = () => {
      if (resolveDocument(binding, ctx) !== tab) throw new Error('Source unavailable.');
    };
    try {
      const pending = waitForOutcome(
        tab,
        { outcomes, stableMs, timeout: end - Date.now() },
        signal,
        check,
        undefined,
        (request) => page(tab, { ...request, documentOnly: true }),
      );
      const result = await Promise.race([pending, deadline]);
      if (!result) return { ...binding, ok: false, reason: 'timeout' };
      const { outcome } = result;
      if (outcome.status !== 'matched')
        return { ...binding, ok: false, reason: outcome.status, outcome };
      if (outcome.label !== 'success')
        return { ...binding, ok: false, reason: 'alternative', outcome };
      return { ...binding, ok: true, outcome };
    } catch {
      ctx.check();
      return { ...binding, ok: false, reason: 'unreadable' };
    }
  };
  try {
    const results = await Promise.all(input.sources.map(read));
    const sources = results.map((result) => {
      const { tabId, revision } = result;
      const current = resolveDocument(result, ctx);
      if (typeof current === 'string') return { tabId, revision, ok: false, reason: current };
      if (current.state.loading && 'outcome' in result && result.outcome?.status === 'matched')
        return { tabId, revision, ok: false, reason: 'changed' };
      return result;
    });
    const ready = sources.filter((entry) => entry.ok).length;
    return { complete: ready === sources.length, ready, sources };
  } finally {
    controller.abort();
    await deadline.catch(() => undefined);
  }
}
