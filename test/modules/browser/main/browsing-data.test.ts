import { DatabaseSync } from 'node:sqlite';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { browserPreferences, clearSelection } from '../../../../src/modules/browser/contract';
import { browserSchema } from '../../../../src/modules/browser/data/schema';
import {
  bookmarks,
  toggleBookmark,
  savePreferences,
  preferences,
} from '../../../../src/modules/browser/main/preferences';
import {
  initializeHistory,
  recordVisit,
  forgetVisits,
  recentPages,
  visits,
  deleteVisits,
  pruneHistory,
} from '../../../../src/modules/browser/main/history';
let db: DatabaseSync;
vi.mock('../../../../src/core/ports', () => ({
  hostPorts: () => ({
    database: () => ({
      prepare: (sql: string) => db.prepare(sql),
      transaction: (fn: () => void) => fn,
    }),
  }),
}));
beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY,value TEXT)');
  for (const statement of browserSchema.tables) db.exec(statement);
  initializeHistory();
});
afterEach(() => {
  db.close();
  vi.restoreAllMocks();
});
const query = (search = '') => visits({ search, before: null });
it('imports recent pages once, respects an existing opt-out and defaults to 90 days', () => {
  const time = Date.now();
  const legacy = [{ title: 'old', url: 'https://legacy.example', time }];
  db.prepare('INSERT INTO workspace_settings VALUES (?,?)').run(
    'browser.recent',
    JSON.stringify(legacy),
  );
  initializeHistory();
  initializeHistory();
  expect(query().items).toHaveLength(1);
  expect(preferences().retentionDays).toBe(90);
  savePreferences(browserPreferences.parse({ history: false }));
  initializeHistory();
  recordVisit('https://blocked.example', 'ignored');
  expect(query().items).toEqual([]);
});
it('paginates beyond recent pages, searches literal text, and deletes only the requested version', () => {
  for (let i = 0; i < 76; i++) recordVisit('https://a.example/' + i, '标题 ' + i);
  expect(recentPages()).toHaveLength(60);
  const first = query('a.EXAMPLE');
  expect(first.items).toHaveLength(50);
  const last = visits({ search: '标题', before: first.next });
  expect(last.items).toHaveLength(26);
  expect(last.next).toBeNull();
  expect(query('%').items).toHaveLength(0);
  const old = last.items[0]!;
  recordVisit(old.url, 'updated');
  const other = first.items[0]!;
  const another = last.items[1]!;
  expect(deleteVisits([old.id, other.id, another.id])).toEqual(new Set([other.url, another.url]));
  expect(
    query('a.example').items.concat(visits({ search: 'a.example', before: query().next }).items),
  ).toHaveLength(74);
  expect(recentPages().some((page) => page.url === other.url)).toBe(false);
  const updated = query('updated').items[0]!;
  expect(updated.url).toBe(old.url);
  deleteVisits([updated.id]);
  expect(query('updated').items).toEqual([]);
});
it('prunes at the retention boundary without dropping bookmarks', () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now - 7 * 86400000);
  recordVisit('https://old.example', 'old');
  toggleBookmark('https://old.example', 'old');
  clock.mockReturnValue(now);
  recordVisit('https://current.example', 'current');
  expect(query().items).toHaveLength(2);
  const next = browserPreferences.parse({ retentionDays: 7 });
  savePreferences(next);
  pruneHistory(next);
  expect(recentPages().map((page) => page.title)).toEqual(['current']);
  expect(bookmarks()).toHaveLength(1);
  savePreferences(browserPreferences.parse({}));
  expect(query().items).toHaveLength(1);
});
it('keeps older visits and bookmarks, including when the profile is reopened', async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now');
  try {
    clock.mockReturnValue(now - 1);
    recordVisit('https://a.example/', 'older');
    clock.mockReturnValue(now);
    recordVisit('https://b.example/', 'newer');
    recordVisit('file:///private', 'local');
    toggleBookmark('https://b.example/', 'saved');
    expect(recentPages().map((item) => item.title)).toEqual(['newer', 'older']);
    forgetVisits(now);
    expect(recentPages().map((item) => item.title)).toEqual(['older']);
    vi.resetModules();
    const reopened = await import('../../../../src/modules/browser/main/history');
    expect(reopened.recentPages()).toEqual([
      { id: expect.any(Number), time: now - 1, title: 'older', url: 'https://a.example/' },
    ]);
    reopened.forgetVisits(0);
    expect(reopened.recentPages()).toEqual([]);
    expect(bookmarks()).toEqual([{ title: 'saved', url: 'https://b.example/' }]);
  } finally {
    clock.mockRestore();
  }
});
it('rejects empty or unknown deletion selections', () => {
  const none = { history: null, cache: false, cookies: false };
  expect(clearSelection.safeParse(none).success).toBe(false);
  expect(clearSelection.safeParse({ ...none, history: 'invalid' }).success).toBe(false);
  expect(clearSelection.safeParse({ ...none, cookies: true, bookmarks: true }).success).toBe(false);
  expect(clearSelection.safeParse({ ...none, cache: true }).success).toBe(true);
});
