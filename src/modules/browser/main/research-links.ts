import { z } from 'zod';
import { webUrl } from './address';
import { page } from './automation';
import type { Browser } from './browser';
import type { Tab } from './tab';
import { setTimeout as delay } from 'node:timers/promises';
const binding = { tabId: z.uuid(), revision: z.int().nonnegative() };
const ref = z.string().min(1).max(80);
export const linkQuery = z.strictObject({
  ...binding,
  within: ref.optional(),
  name: z.string().trim().min(1).max(200).optional(),
  sameOrigin: z.boolean().default(false),
  offset: z.int().min(0).max(50000).default(0),
  limit: z.int().min(1).max(20).default(10),
});
const link = z.strictObject({
  ref,
  name: z.string().max(200),
  href: z
    .string()
    .min(1)
    .max(4096)
    .refine(
      (value) => webUrl(value) === value,
      'Copy the exact HTTP(S) destination from browser_links.',
    ),
});
export const openLinks = z.strictObject({
  ...binding,
  links: z
    .array(link)
    .min(1)
    .max(4)
    .refine(
      (items) =>
        new Set(items.map((item) => item.ref)).size === items.length &&
        new Set(items.map((item) => item.href)).size === items.length,
      'Choose distinct links and destinations.',
    ),
});
const results = z.object({
  links: z.array(link).max(20),
  nextOffset: z.int().nonnegative().nullable(),
  truncated: z.boolean(),
});
function checkSource(owner: Browser, tab: Tab, revision: number, check: () => void) {
  check();
  if (
    owner.tabs.get(tab.id) !== tab ||
    tab.contents.isDestroyed() ||
    tab.revision !== revision ||
    tab.state.loading ||
    tab.state.error ||
    tab.dialogs?.current
  )
    throw new Error(
      'Source page changed or is unavailable. Read browser_tabs and browser_links again.',
    );
  if (tab.source || !webUrl(tab.contents.getURL()))
    throw new Error('Choose an HTTP(S) source page.');
}
export async function listLinks(
  owner: Browser,
  tab: Tab,
  input: z.output<typeof linkQuery>,
  check: () => void,
) {
  checkSource(owner, tab, input.revision, check);
  const untrusted = results.parse(
    await page(tab, { action: 'links', documentOnly: true, ...input }),
  );
  checkSource(owner, tab, input.revision, check);
  return { tabId: tab.id, revision: input.revision, untrusted };
}
export async function openResearchLinks(
  owner: Browser,
  tab: Tab,
  input: z.output<typeof openLinks>,
  check: () => void,
  signal: AbortSignal,
) {
  checkSource(owner, tab, input.revision, check);
  const confirmed = await page(tab, {
    action: 'verifyLinks',
    links: input.links,
    documentOnly: true,
  });
  checkSource(owner, tab, input.revision, check);
  if (confirmed !== true) throw new Error('Link verification failed. Inspect the source again.');
  if (owner.tabs.size + input.links.length > 20)
    throw new Error('Insufficient browser tab capacity. Open fewer links.');
  const created: Tab[] = [];
  try {
    for (let i = 0; i < input.links.length; i++) {
      check();
      created.push(owner.create(undefined, false, 'agent', true, true));
    }
  } catch (error) {
    for (const child of created) if (owner.tabs.get(child.id) === child) owner.close(child.id);
    throw error;
  }
  const reads = created.map(async (child, index) => {
    const timer = new AbortController();
    const pending = AbortSignal.any([signal, timer.signal]);
    const load = async () => {
      await child.load(input.links[index]!.href);
      while (
        !pending.aborted &&
        owner.tabs.get(child.id) === child &&
        !child.contents.isDestroyed() &&
        !child.dialogs?.current &&
        child.state.loading
      ) {
        await delay(40, undefined, { signal: pending });
      }
      return true;
    };
    try {
      const result = await Promise.race([load(), delay(12000, false, { signal: pending })]);
      return result ? 'loaded' : 'timeout';
    } catch {
      check();
      return 'failed';
    } finally {
      timer.abort();
    }
  });
  const statuses = await Promise.all(reads);
  check();
  const sources = created.map((child, index) => {
    const original = input.links[index]!;
    const identity = { index, ref: original.ref, tabId: child.id };
    if (owner.tabs.get(child.id) !== child || child.contents.isDestroyed())
      return { ...identity, status: 'closed' };
    const { title, loading, error } = child.state;
    const url = webUrl(child.contents.getURL());
    const status = child.dialogs?.current
      ? 'blocked'
      : error || statuses[index] === 'failed'
        ? 'failed'
        : loading || statuses[index] === 'timeout'
          ? 'pending'
          : !url
            ? 'failed'
            : url === original.href
              ? 'ready'
              : 'redirected';
    return {
      ...identity,
      revision: child.revision,
      status,
      untrusted: { title: title.slice(0, 200), url: url && url.length <= 4096 ? url : null },
    };
  });
  return {
    tabId: tab.id,
    revision: input.revision,
    active: owner.active,
    complete: sources.every((item) => item.status === 'ready'),
    sources,
  };
}
