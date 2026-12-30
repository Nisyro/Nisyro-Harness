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

it('waits for the scroll event before accepting a partial recycled viewport or advancing again', async () => {
  let scrolls = 0;
  let reads = 0;
  const result = collectRows(
    collection.parse({ ...plan, settleMs: 100 }),
    async (request) => {
      if ('advance' in request && request.advance) scrolls++;
      const pendingScroll = scrolls === 1 && ++reads <= 5;
      const ids =
        scrolls === 0
          ? ['a', 'b']
          : scrolls === 2
            ? ['c', 'd']
            : pendingScroll
              ? ['b']
              : ['b', 'c'];
      return {
        pendingScroll,
        containerRef: 'pane',
        y: scrolls * 65,
        maxY: 130,
        height: 100,
        overflow: false,
        rows: ids.map((id) => ({ id })),
      };
    },
    new AbortController().signal,
  );

  expect(await result).toMatchObject({
    reason: 'end-observed',
    scrolls: 2,
    untrusted: { rows: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }] },
  });
});
it('does not report the end if the last scroll never renders', async () => {
  let pendingScroll = false;
  const result = collectRows(
    collection.parse({ ...plan, settleMs: 100 }),
    async (request) => {
      if ('advance' in request && request.advance) pendingScroll = true;
      return {
        pendingScroll,
        containerRef: 'pane',
        y: pendingScroll ? 65 : 0,
        maxY: 65,
        height: 100,
        overflow: false,
        rows: [{ id: 'a' }],
      };
    },
    new AbortController().signal,
  );

  expect(await result).toMatchObject({ reason: 'unstable', scrolls: 1, count: 1 });
});
