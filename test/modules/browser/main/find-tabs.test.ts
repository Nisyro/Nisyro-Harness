import { it, expect } from 'vitest';
import {
  findTabs,
  summarizeSearch,
  type SearchTab,
} from '../../../../src/modules/browser/main/find-text';
const sources = Array.from({ length: 8 }, () => ({ tabId: crypto.randomUUID(), revision: 2 }));
it('requires distinct inspected sources and limits aggregate excerpts', () => {
  const parse = (items: unknown, limit = 2) =>
    findTabs.safeParse({ query: 'release date', sources: items, limit }).success;
  expect(parse(sources, 3)).toBe(true);
  expect(parse(sources, 4)).toBe(false);
  expect(parse([sources[0]])).toBe(false);
  expect(parse([sources[1], sources[1]])).toBe(false);
  expect(parse([sources[1], { ...sources[2], selector: 'article', ref: 'target' }])).toBe(false);
  expect(parse([sources[1], { tabId: sources[2]!.tabId }])).toBe(false);
});
it('distinguishes missing coverage, zero hits and undisplayed results', () => {
  const empty = { title: '', offset: 0, matches: [], total: 0, nextCursor: null, truncated: false };
  const read: SearchTab = { ...sources[0]!, ok: true, untrusted: empty };
  const more: SearchTab = {
    ...sources[1]!,
    ok: true,
    untrusted: { ...empty, total: 6, offset: 2, nextCursor: '00000000-000' },
  };
  expect(summarizeSearch([read, more])).toMatchObject({
    coverageComplete: true,
    found: 6,
    scanned: 2,
    matchedTabs: 1,
    more: [more.tabId],
    unavailable: [],
  });
  const partial = summarizeSearch([
    read,
    { ...sources[2]!, ok: false, reason: 'timeout' },
    { ...sources[3]!, ok: true, untrusted: { ...empty, truncated: true } },
  ]);
  expect(partial).toMatchObject({
    coverageComplete: false,
    found: 0,
    scanned: 2,
    unavailable: [sources[2]!.tabId],
    truncated: [sources[3]!.tabId],
  });
});
