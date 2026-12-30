import { it, expect } from 'vitest';
import {
  CollectedRows,
  collection,
  collectRows,
} from '../../../../src/modules/browser/main/collection';
const plan = {
  tabId: crypto.randomUUID(),
  revision: 1,
  selector: 'li',
  fields: { id: { selector: 'a', read: 'href' } },
  key: 'id',
};
it('rejects a missing identity column and boolean keys', () => {
  expect(collection.safeParse({ ...plan, key: 'absent' }).success).toBe(false);
  expect(collection.safeParse({ ...plan, fields: { id: { read: 'checked' } } }).success).toBe(
    false,
  );
});
it('merges overlap without ignoring conflicting versions of the same row', () => {
  const rows = new CollectedRows('id', 10);
  expect(rows.add([{ id: 'a' }, { id: 'b' }])).toBeUndefined();
  expect(rows.add([{ id: 'b' }, { id: 'c' }])).toBeUndefined();
  expect(rows.duplicates).toBe(1);
  expect(rows.add([{ id: 'c', name: 'changed' }])).toBe('changed-row');
  expect(rows.add([{ id: 'x' }])).toBe('gap');
  expect(rows.rows).toEqual([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
});
it('rejects missing or repeated identities and bounds returned data', () => {
  const rows = new CollectedRows('id', 2);
  expect(rows.add([{ id: null }])).toBe('missing-key');
  expect(rows.add([{ id: 'a' }, { id: 'a' }])).toBe('duplicate-key');
  expect(rows.add([{ id: 'a' }, { id: 'b' }, { id: 'c' }])).toBe('row-limit');
  expect(rows.rows).toHaveLength(2);
});
it('halts before a second read if interrupted', async () => {
  const controller = new AbortController();
  let calls = 0;
  const pending = collectRows(
    collection.parse(plan),
    async () => {
      calls++;
      controller.abort();
      return { rows: [], height: 100, maxY: 500, y: 0, overflow: false, containerRef: 'a' };
    },
    controller.signal,
  );
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(calls).toBe(1);
});
