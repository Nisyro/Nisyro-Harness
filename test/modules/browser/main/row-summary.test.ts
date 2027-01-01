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

it('allows larger limits exclusively for compact summary requests in both drivers', () => {
  for (const [limit, plan, expected] of [
    [200, undefined, true],
    [201, undefined, false],
    [201, { ...summary, includeRows: true }, false],
    [10000, summary, true],
    [10001, summary, false],
  ] as const) {
    const request = { ...base, limit, summary: plan };
    expect(collection.safeParse(request).success).toBe(expected);
    expect(
      pagination.safeParse({ ...request, next: { selector: 'button', name: 'Next group' } })
        .success,
    ).toBe(expected);
  }
});
it('streams thousands of rows without caching payloads and detects changes in unreported fields', () => {
  const source = new CollectedRows('id', 5000, { ...summary, expectedRows: 3961 });
  const make = (n: number) => ({
    id: String(n),
    amount: n === 9 ? '0.000000000001' : '0.10',
    note: 'x'.repeat(180),
  });
  for (let batch = 0; batch < 40; batch++)
    expect(source.add(Array.from({ length: 100 }, (_, i) => make(batch * 99 + i)))).toBeUndefined();
  expect(source.count).toBe(3961);
  expect(source.duplicates).toBe(39);
  expect(source.rows).toEqual([]);
  expect(source.report('end-observed', 0)).toMatchObject({
    rows: [],
    summary: { complete: true, columns: { amount: { sum: '396.000000000001', valid: 3961 } } },
  });
  expect(source.add([{ ...make(3960), note: 'changed' }])).toBe('changed-row');
  expect(source.add([make(4300)])).toBe('gap');
  expect(source.report('changed-row', 0)).toMatchObject({
    summary: { complete: false, columns: { amount: { valid: 3961 } } },
  });
});
it('bounds raw rows, tracks issue offsets after an overlap and leaves streaming reports immutable', () => {
  const raw = new CollectedRows('id', 200, { ...summary, includeRows: true });
  expect(
    raw.add(
      Array.from({ length: 190 }, (_, i) => ({
        id: String(i),
        amount: '1',
        note: 'x'.repeat(190),
      })),
    ),
  ).toBe('size-limit');
  const source = new CollectedRows('id', 4, summary);
  const first = { id: 'a', amount: '1' };
  source.add([first]);
  const snapshot = source.report('page-limit');
  source.add([first, { id: 'b', amount: null }, { id: 'c', amount: 'N/A' }]);
  expect(source.report('end-observed', 0)).toMatchObject({
    summary: {
      complete: false,
      columns: {
        amount: {
          valid: 1,
          issues: [
            { index: 1, reason: 'missing' },
            { index: 2, reason: 'invalid' },
          ],
        },
      },
    },
  });
  expect(snapshot).toMatchObject({ summary: { columns: { amount: { issues: [] } } } });
  expect(
    source.add([
      { id: 'c', amount: 'N/A' },
      { id: 'd', amount: '2' },
      { id: 'e', amount: '5' },
    ]),
  ).toBe('row-limit');
  expect(source.report('row-limit')).toMatchObject({
    summary: { complete: false, columns: { amount: { sum: '3' } } },
  });
});

it('validates grouping fields for collection and pagination, including count-only queries', () => {
  for (const [groupBy, ok] of [
    [[], false],
    [['id', 'amount', 'id'], false],
    [['link'], false],
    [['no'], false],
    [['id', 'amount'], true],
    [['id'], true],
    [['constructor'], false],
    [['id', 'amount', 'a', 'b'], false],
  ] as const) {
    const query = { ...base, summary: { columns: [], groupBy } };
    expect(collection.safeParse(query).success).toBe(ok);
    expect(
      pagination.safeParse({ ...query, next: { selector: 'button', name: 'Next' } }).success,
    ).toBe(ok);
  }
});
it('keeps exact totals separate across units and composite keys with overlapping pages', () => {
  for (const includeRows of [true, false]) {
    const source = new CollectedRows('id', 10, {
      ...summary,
      groupBy: ['region', 'unit'],
      includeRows,
      expectedRows: 4,
    });
    const a = { id: '1', region: 'a|b', unit: 'c', amount: '9007199254740993.100000000001' };
    const b = { id: '2', region: 'a', unit: 'b|c', amount: '-1.000000000001' };
    const c = { ...a, id: '3', amount: '-0.1' };
    const d = { ...a, id: '4', region: 'A|b', amount: '0' };
    source.add([a, b], 'page');
    source.add([b, c, d], 'page');
    const report = source.report('next-disabled');
    expect(report.rows).toEqual(includeRows ? [a, b, c, d] : []);
    expect(report.summary).not.toHaveProperty('columns');
    expect(report.summary).toMatchObject({
      complete: true,
      groupBy: ['region', 'unit'],
      missingKeys: 0,
      truncated: false,
      omittedRows: 0,
      groups: [
        {
          key: { region: 'a|b', unit: 'c' },
          count: 2,
          valid: true,
          columns: { amount: { sum: '9007199254740993.000000000001', min: '-0.1' } },
        },
        {
          key: { region: 'a', unit: 'b|c' },
          count: 1,
          columns: { amount: { sum: '-1.000000000001' } },
        },
        { key: { region: 'A|b', unit: 'c' }, count: 1, columns: { amount: { sum: '0' } } },
      ],
    });
    expect(source.add([{ ...d, unit: 'other' }], 'page')).toBe('changed-row');
    expect(source.report('changed-row')).toMatchObject({ summary: { complete: false } });
  }
});
it('identifies missing group keys and uses global offsets for invalid amounts', () => {
  const rows = ['East', null, ' ', 'a'.repeat(200), 'West', 'East'].map((zone, i) => ({
    zone,
    amount: i === 5 ? 'N/A' : '0.01',
  }));
  const report = rowReport(
    rows,
    { ...summary, groupBy: ['zone'], expectedRows: 6 },
    'end-observed',
    0,
  );
  expect(report.summary).toMatchObject({
    complete: false,
    missingKeys: 3,
    issues: [
      { index: 1, fields: ['zone'] },
      { index: 2, fields: ['zone'] },
      { index: 3, fields: ['zone'] },
    ],
    groups: [
      {
        key: { zone: 'East' },
        valid: false,
        count: 2,
        columns: { amount: { valid: 1, issues: [{ index: 5, reason: 'invalid' }] } },
      },
      { key: { zone: 'West' }, valid: true, count: 1 },
    ],
  });
  expect(JSON.stringify(report)).not.toContain('a'.repeat(200));
});
it('counts categories without numeric inputs and limits output by group count and serialized bytes', () => {
  const options = { ...summary, groupBy: ['category'], columns: [] };
  const rows = [{ category: '__proto__' }, { category: 'constructor' }, { category: '__proto__' }];
  const stats = rowReport(rows, options, 'end-observed', 0);
  expect(stats.summary).toMatchObject({
    complete: true,
    groups: [
      { key: { category: '__proto__' }, count: 2, columns: {} },
      { key: { category: 'constructor' }, count: 1 },
    ],
  });
  expect(rowReport(rows, options, 'end-observed', 1)).toMatchObject({
    summary: { complete: false },
  });
  for (const long of [false, true]) {
    const entries = Array.from({ length: 35 }, (_, i) => ({
      category: (long ? '海'.repeat(190) : '') + i,
    }));
    entries.push(entries[0]!, entries[34]!);
    const result = rowReport(
      entries,
      { ...options, expectedRows: entries.length },
      'next-disabled',
    ).summary;
    if (!result || !('groups' in result)) throw new Error('Missing group output');
    expect(result.complete).toBe(false);
    expect(result.truncated).toBe(true);
    expect(result.groups[0]?.count).toBe(2);
    expect(result.groups.length + (result.omittedRows - 1)).toBe(35);
    if (long) expect(result.groups.length).toBeLessThan(32);
    else expect(result.groups).toHaveLength(32);
    expect(Buffer.byteLength(JSON.stringify(result.groups))).toBeLessThanOrEqual(16000);
  }
});

const rank = { by: 'amount', order: 'desc' as const, fields: ['id'], limit: 2 };
it('accepts only numeric sort columns and distinct projections from text fields', () => {
  for (const [patch, ok] of [
    [{}, true],
    [{ limit: 0 }, false],
    [{ limit: 21 }, false],
    [{ by: 'id' }, false],
    [{ order: 'up' }, false],
    [{ fields: [] }, false],
    [{ fields: ['id', 'id'] }, false],
    [{ fields: ['link'] }, false],
    [{ fields: ['other'] }, false],
    [{ fields: ['constructor'] }, false],
  ] as const) {
    const request = { ...base, summary: { ...summary, rank: { ...rank, ...patch } } };
    expect(collection.safeParse(request).success).toBe(ok);
    expect(
      pagination.safeParse({ ...request, next: { selector: 'button', name: 'Next' } }).success,
    ).toBe(ok);
  }
});
it('ranks exact decimals across overlapping pages and detects ties at the boundary', () => {
  for (const includeRows of [false, true]) {
    const rows = [
      '-0.00',
      '9007199254740993.000000000001',
      '9007199254740993.000000000002',
      '+9007199254740993.000000000001',
      '-0.000000000001',
    ].map((amount, i) => ({ id: String(i), amount, note: 'unrequested' }));
    const source = new CollectedRows('id', 10, {
      ...summary,
      rank,
      includeRows,
      expectedRows: rows.length,
    });
    source.add(rows.slice(0, 3), 'page');
    const first = source.report('page-limit');
    source.add(rows.slice(2), 'page');
    const result = source.report('next-disabled');
    expect(first.summary).toMatchObject({ complete: false, ranking: { tiedAtLimit: false } });
    expect(result.summary).toMatchObject({
      complete: true,
      ranking: {
        tiedAtLimit: true,
        missingFields: 0,
        omittedRows: 0,
        rows: [
          { index: 2, value: rows[2]!.amount, fields: { id: '2' } },
          { index: 1, value: rows[1]!.amount, fields: { id: '1' } },
        ],
      },
    });
    expect(JSON.stringify(result.summary)).not.toContain('unrequested');
    expect(source.duplicates).toBe(1);
    expect(
      rowReport(
        rows,
        { ...summary, rank: { ...rank, order: 'asc' }, expectedRows: 5 },
        'next-disabled',
      ).summary,
    ).toMatchObject({
      complete: true,
      ranking: {
        tiedAtLimit: false,
        rows: [
          { index: 4, value: '-0.000000000001' },
          { index: 0, value: '0' },
        ],
      },
    });
  }
});
it('keeps invalid amounts out of rankings and flags unavailable evidence only on selected rows', () => {
  const rows = [
    { id: null, amount: '5' },
    { id: '2', amount: '10' },
    { id: '3', amount: 'N/A' },
  ];
  expect(rowReport(rows, { ...summary, rank }, 'next-disabled').summary).toMatchObject({
    complete: false,
    ranking: { missingFields: 1, rows: [{ index: 1 }, { index: 0, fields: { id: null } }] },
  });
  expect(
    rowReport(
      rows.slice(0, 2),
      { ...summary, rank: { ...rank, limit: 1 }, expectedRows: 2 },
      'next-disabled',
    ).summary,
  ).toMatchObject({ complete: true, ranking: { missingFields: 0, rows: [{ index: 1 }] } });
});
it('keeps bounded per-group rankings with global offsets on thousands of records', () => {
  const source = new CollectedRows('id', 5000, {
    ...summary,
    rank,
    groupBy: ['unit'],
    expectedRows: 4000,
  });
  for (let page = 0; page < 40; page++)
    source.add(
      Array.from({ length: 100 }, (_, i) => {
        const n = page * 100 + i;
        return { id: String(n), unit: n % 2 ? 'a' : 'b', amount: String(n) };
      }),
      'page',
    );
  expect(source.report('next-disabled')).toMatchObject({
    rows: [],
    summary: {
      complete: true,
      groups: [
        { key: { unit: 'b' }, ranking: { rows: [{ index: 3998 }, { index: 3996 }] } },
        { key: { unit: 'a' }, ranking: { rows: [{ index: 3999 }, { index: 3997 }] } },
      ],
    },
  });
});
it('never claims a full ranking after truncating multibyte evidence', () => {
  const text = '海'.repeat(198);
  const rows = Array.from({ length: 20 }, (_, i) => ({
    amount: String(i),
    a: text,
    b: text,
    c: text,
    d: text,
  }));
  const result = rowReport(
    rows,
    { ...summary, expectedRows: 20, rank: { ...rank, limit: 20, fields: ['a', 'b', 'c', 'd'] } },
    'next-disabled',
  ).summary;
  if (!result || !('ranking' in result) || !result.ranking) throw new Error('Missing ranking');
  expect(result.complete).toBe(false);
  expect(result.ranking.omittedRows).toBeGreaterThan(0);
  expect(result.ranking.rows.length + result.ranking.omittedRows).toBe(20);
  expect(Buffer.byteLength(JSON.stringify(result.ranking.rows))).toBeLessThanOrEqual(16000);
});
