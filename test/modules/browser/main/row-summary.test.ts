import { it, expect } from 'vitest';
import { rowReport, summaryPlan } from '../../../../src/modules/browser/main/row-summary';
import { collection, CollectedRows } from '../../../../src/modules/browser/main/collection';
import { pagination } from '../../../../src/modules/browser/main/pagination';
const base = {
  tabId: crypto.randomUUID(),
  revision: 2,
  selector: 'article',
  key: 'id',
  fields: { id: { selector: 'b' }, amount: { selector: 'span' }, link: { read: 'href' } },
};
const summary = summaryPlan.parse({ columns: ['amount'], expectedRows: 3 });
it('requires distinct text fields for both collection modes and keeps ordinary output unchanged', () => {
  for (const options of [
    { columns: [] },
    { columns: ['missing'] },
    { columns: ['link'] },
    { columns: ['amount', 'amount'] },
    { columns: ['constructor'] },
    { columns: ['amount'], expectedRows: 0 },
  ]) {
    const query = { ...base, summary: options };
    expect(collection.safeParse(query).success).toBe(false);
    expect(
      pagination.safeParse({ ...query, next: { selector: 'button', name: 'Next' } }).success,
    ).toBe(false);
  }
  const rows = [{ id: 'a', amount: '1' }];
  expect(rowReport(rows, undefined, 'gap')).toEqual({ rows });
});
it('calculates exact decimal statistics on distinct records across page overlaps', () => {
  const source = new CollectedRows('id', 10);
  const a = { id: 'a', amount: '9007199254740993.100000000001' },
    b = { id: 'b', amount: '-0.20' },
    c = { id: 'c', amount: '+0.1' };
  source.add([a, b], 'page');
  source.add([b, c], 'page');
  expect(rowReport(source.rows, summary, 'next-disabled')).toMatchObject({
    rows: [],
    summary: {
      complete: true,
      countMatches: true,
      endObserved: true,
      columns: {
        amount: {
          sum: '9007199254740993.000000000001',
          min: '-0.2',
          max: '9007199254740993.100000000001',
          valid: 3,
          missing: 0,
          invalid: 0,
        },
      },
    },
  });
  expect(rowReport(source.rows, { ...summary, includeRows: true }, 'end-observed', 0).rows).toEqual(
    [a, b, c],
  );
});
it('reports invalid or missing cells without silently dropping issues or treating them as zero', () => {
  const rows = [
    null,
    '',
    ' ',
    '$15',
    '1,000',
    '1.0e3',
    '3%',
    '0.0000000000001',
    '7'.repeat(41),
    false,
  ].map((amount) => ({ amount }));
  expect(rowReport(rows, { ...summary, expectedRows: rows.length }, 'next-disabled')).toMatchObject(
    {
      summary: {
        complete: false,
        countMatches: true,
        columns: {
          amount: {
            valid: 0,
            invalid: 7,
            missing: 3,
            sum: null,
            min: null,
            max: null,
            issues: [
              { index: 0, reason: 'missing' },
              { index: 1, reason: 'missing' },
              { index: 2, reason: 'missing' },
              { index: 3, reason: 'invalid' },
              { index: 4, reason: 'invalid' },
            ],
          },
        },
      },
    },
  );
});
it('separates partial statistics from evidence of complete coverage', () => {
  const rows = [{ amount: '-1.25' }, { amount: '1.250' }, { amount: '-0' }];
  const partial = { summary: { complete: false, columns: { amount: { sum: '0', valid: 3 } } } };
  for (const reason of [
    'changed-row',
    'duplicate-key',
    'gap',
    'next-missing',
    'navigation',
    'row-limit',
    'scroll-limit',
    'unconfirmed-transition',
    'size-limit',
    'page-limit',
  ])
    expect(rowReport(rows, summary, reason)).toMatchObject(partial);
  expect(rowReport(rows, summary, 'end-observed', 10)).toMatchObject(partial);
  expect(rowReport(rows, { ...summary, expectedRows: 4 }, 'next-disabled')).toMatchObject(partial);
  expect(rowReport(rows, { ...summary, expectedRows: undefined }, 'next-disabled')).toMatchObject(
    partial,
  );
  expect(rowReport(rows, summary, 'end-observed', 0)).toMatchObject({
    summary: { complete: true },
  });
});
