import { it, expect } from 'vitest';
import {
  recordOrigin,
  retainTab,
  tabOrigin,
  releaseTabs,
} from '../../../../src/modules/browser/main/tab-origin';
it('defaults to retaining tabs and only allows explicit agent research pages to be temporary', () => {
  const tab = {};
  expect(tabOrigin(tab)).toEqual({ openedBy: 'user', temporary: false });
  for (const origin of ['user', 'page'] as const) {
    recordOrigin(tab, origin, true);
    expect(tabOrigin(tab).temporary).toBe(false);
  }
  recordOrigin(tab, 'agent', true);
  const summary = tabOrigin(tab);
  summary.temporary = false;
  expect(tabOrigin(tab).temporary).toBe(true);
  retainTab(tab);
  expect(tabOrigin(tab)).toEqual({ openedBy: 'agent', temporary: false });
});
it('requires a distinct bounded set of versioned tabs for cleanup', () => {
  const a = { tabId: crypto.randomUUID(), revision: 0 };
  const parse = (sources: unknown) => releaseTabs.safeParse({ sources }).success;
  expect(parse([a])).toBe(true);
  expect(parse([])).toBe(false);
  expect(parse([a, a])).toBe(false);
  expect(parse([{ tabId: a.tabId }])).toBe(false);
  expect(
    parse(Array.from({ length: 21 }, () => ({ tabId: crypto.randomUUID(), revision: 1 }))),
  ).toBe(false);
});
