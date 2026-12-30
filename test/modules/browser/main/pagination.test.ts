import { it, expect } from 'vitest';
import { paginate, pagination } from '../../../../src/modules/browser/main/pagination';
const input = pagination.parse({
  tabId: crypto.randomUUID(),
  revision: 1,
  selector: 'tr',
  fields: { id: { selector: 'td' } },
  key: 'id',
  next: { selector: 'button', name: 'Next' },
  settleMs: 100,
  timeout: 600,
});
async function simulate(keys: string[], maxPages: number) {
  let index = 0;
  const work = paginate(
    { ...input, maxPages },
    {
      signal: new AbortController().signal,
      check: () => {},
      navigated: () => false,
      read: async () => ({ rows: [{ id: keys[index] ?? 'x' }], next: 'ready', ref: 'next' }),
      click: async (_ref, confirm) => {
        await confirm();
        index++;
      },
    },
  );
  return work;
}
it('stops before clicking past the page budget', async () => {
  expect(await simulate(['a', 'b', 'c'], 2)).toMatchObject({
    reason: 'page-limit',
    count: 2,
    clicks: 1,
  });
});
it('recognizes a page cycle without submitting another click', async () => {
  expect(await simulate(['a', 'b', 'a'], 5)).toMatchObject({
    reason: 'repeated-page',
    count: 2,
    clicks: 2,
  });
});
it('returns previous evidence when a click has no confirmed effect', async () => {
  expect(await simulate(['a', 'a'], 4)).toMatchObject({
    reason: 'unconfirmed-transition',
    count: 1,
    clicks: 1,
    untrusted: { rows: [{ id: 'a' }] },
  });
});

it('keeps only confirmed pages when the next page remains busy or lacks an end marker', async () => {
  for (const [busy, reason] of [
    [true, 'busy'],
    [false, 'end-unconfirmed'],
  ] as const) {
    let clicks = 0;
    const result = await paginate(
      {
        ...input,
        timeout: 600,
        endMarker: 'footer',
        summary: { columns: ['id'], expectedRows: 1, includeRows: true },
      },
      {
        signal: new AbortController().signal,
        check: () => {},
        navigated: () => false,
        read: async () =>
          clicks
            ? { busy, rows: [{ id: '999' }], next: 'disabled', endConfirmed: false }
            : { rows: [{ id: '1' }], next: 'ready', ref: 'control' },
        click: async (_ref, confirm) => {
          await confirm();
          clicks++;
        },
      },
    );
    expect(result).toMatchObject({
      reason,
      count: 1,
      clicks: 1,
      untrusted: {
        rows: [{ id: '1' }],
        summary: { complete: false, columns: { id: { sum: '1' } } },
      },
    });
    expect(clicks).toBe(1);
  }
});
it('rechecks readiness before dispatch when a loading indicator returns', async () => {
  let preparing = false;
  let clicked = false;
  const result = await paginate(
    { ...input, busy: '.loading' },
    {
      signal: new AbortController().signal,
      check: () => {},
      navigated: () => false,
      read: async () => ({ busy: preparing, rows: [{ id: '1' }], next: 'ready', ref: 'control' }),
      click: async (_ref, confirm) => {
        preparing = true;
        await confirm();
        clicked = true;
      },
    },
  );
  expect(clicked).toBe(false);
  expect(result).toMatchObject({ reason: 'page-changed', clicks: 0 });
});
