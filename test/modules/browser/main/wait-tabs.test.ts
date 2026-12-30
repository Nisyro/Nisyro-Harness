import { it, expect, vi } from 'vitest';
import { waitTabs, waitForTabs } from '../../../../src/modules/browser/main/wait-tabs';
import type { Tab } from '../../../../src/modules/browser/main/tab';

const condition = { text: 'Ready' };
const stopOn = [{ label: 'unavailable', condition: { text: 'Out of stock' } }];
const sources = Array.from({ length: 8 }, () => ({ tabId: crypto.randomUUID(), revision: 4 }));
function setup() {
  const controller = new AbortController();
  const tabs = new Map<string, Tab>();
  const probes = sources.map(({ tabId, revision }) => {
    const probe = vi.fn<() => Promise<unknown>>();
    const contents: Pick<Tab['contents'], 'isDestroyed' | 'executeJavaScriptInIsolatedWorld'> = {
      isDestroyed: () => false,
      executeJavaScriptInIsolatedWorld: () => probe(),
    };
    tabs.set(tabId, {
      revision,
      state: { loading: false, url: 'https://example.org/' },
      contents,
    } as Tab);
    return probe;
  });
  const run = (input: object) =>
    waitForTabs(waitTabs.parse({ sources, condition, stableMs: 0, ...input }), {
      owner: { tabs },
      check: () => controller.signal.throwIfAborted(),
      signal: controller.signal,
    });
  return { controller, tabs, probes, run };
}
const match = (...matches: boolean[]) => ({
  ok: true,
  value: matches.map((matched) => ({
    matched,
    count: Number(matched),
    signature: 'private content',
  })),
});

it('requires a complete set of distinct page bindings and conditions', () => {
  const valid = (input: object) => waitTabs.safeParse(input).success;
  expect(valid({ sources, condition, stopOn })).toBe(true);
  expect(valid({ sources: sources.map((source) => ({ ...source, condition })) })).toBe(true);
  expect(valid({ sources: [{ ...sources[0], condition }, sources[1]] })).toBe(false);
  expect(valid({ sources, condition: {} })).toBe(false);
  expect(valid({ sources, condition, stopOn: [...stopOn, ...stopOn] })).toBe(false);
  expect(valid({ sources, condition, stableMs: 300, timeout: 300 })).toBe(false);
  expect(valid({ sources, condition, stopOn: [{ label: 'success', condition }] })).toBe(false);
  expect(valid({ sources: [sources[0]], condition })).toBe(false);
  expect(valid({ sources: [sources[0], sources[0]], condition })).toBe(false);
  expect(
    valid({ sources: [...sources, { tabId: crypto.randomUUID(), revision: 1 }], condition }),
  ).toBe(false);
});

it('isolates stalled, blocked, missing and conflicting sources while preserving successful results', async () => {
  const { tabs, probes, run } = setup();
  probes[0]!.mockResolvedValue(match(true, false));
  probes[1]!.mockResolvedValue(match(false, true));
  probes[2]!.mockResolvedValue(match(true, true));
  probes[3]!.mockImplementation(() => new Promise(() => {}));
  probes[4]!.mockRejectedValue(new Error('private content'));
  tabs.delete(sources[5]!.tabId);
  Object.assign(tabs.get(sources[6]!.tabId)!, { dialogs: { current: {} } });
  Object.assign(tabs.get(sources[7]!.tabId)!.state, { error: 'failed' });
  const result = await run({ timeout: 240, stopOn });
  expect(result).toMatchObject({
    complete: false,
    ready: 1,
    sources: [
      { ok: true, outcome: { label: 'success' } },
      { reason: 'alternative', outcome: { label: 'unavailable' } },
      { reason: 'ambiguous' },
      { reason: 'timeout' },
      { reason: 'unreadable' },
      { reason: 'missing' },
      { reason: 'blocked' },
      { reason: 'failed' },
    ],
  });
  expect(result.sources.map((item) => item.tabId)).toEqual(sources.map((item) => item.tabId));
  expect(JSON.stringify(result)).not.toContain('private content');
  expect(probes[3]).toHaveBeenCalledTimes(1);
  expect(probes[6]).not.toHaveBeenCalled();
});

it('discards earlier evidence after navigation or closure while other pages load', async () => {
  const { tabs, probes, run } = setup();
  probes[0]!.mockResolvedValue(match(true));
  probes[1]!.mockResolvedValue(match(true));
  probes[2]!.mockResolvedValueOnce(match(false)).mockImplementation(async () => {
    Object.assign(tabs.get(sources[0]!.tabId)!, { revision: 5 });
    tabs.delete(sources[1]!.tabId);
    return match(true);
  });
  const result = await run({ sources: sources.slice(0, 3) });
  expect(result.sources).toEqual([
    { ...sources[0], ok: false, reason: 'changed' },
    { ...sources[1], ok: false, reason: 'missing' },
    expect.objectContaining({ ok: true }),
  ]);
});

it('cancels all pending work even when the page does not answer', async () => {
  const { controller, probes, run } = setup();
  for (const probe of probes) probe.mockImplementation(() => new Promise(() => {}));
  const pending = run({});
  expect(probes.every((probe) => probe.mock.calls.length === 1)).toBe(true);
  controller.abort(new Error('Paused'));
  await expect(pending).rejects.toThrow('Paused');
});
