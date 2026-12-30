import { it, expect } from 'vitest';
import {
  comparison,
  compareSources,
  type ComparisonSource,
} from '../../../../src/modules/browser/main/comparison';
const first = { tabId: crypto.randomUUID(), revision: 1 };
const second = { tabId: crypto.randomUUID(), revision: 2 };
const fields = { price: { selector: '.price' } };
it('requires distinct tabs and valid field overrides', () => {
  expect(comparison.safeParse({ sources: [first, first], fields }).success).toBe(false);
  expect(
    comparison.safeParse({ sources: [first, { ...second, selectors: { absent: 'div' } }], fields })
      .success,
  ).toBe(false);
  expect(
    comparison.safeParse({ sources: [first, { ...second, selectors: { price: 'div' } }], fields })
      .success,
  ).toBe(true);
  expect(
    comparison.safeParse({ sources: [first, second], fields: { constructor: { selector: 'p' } } })
      .success,
  ).toBe(false);
});
it('retains source attribution and distinguishes false values, strings and missing cells', () => {
  const row = (source: typeof first, value: boolean | string): ComparisonSource => ({
    ...source,
    ok: true,
    untrusted: { title: 'item', url: '', cells: { available: { status: 'ok', value } } },
  });
  expect(
    compareSources(['available'], [row(first, false), row(second, false)]).fields[0]?.status,
  ).toBe('equal');
  expect(
    compareSources(['available'], [row(first, false), row(second, 'false')]).fields[0]?.status,
  ).toBe('different');
  const missing = compareSources(
    ['available'],
    [row(first, true), { ...second, ok: false, reason: 'changed' }],
  );
  expect(missing.complete).toBe(false);
  expect(missing.fields[0]).toMatchObject({ status: 'incomplete', unavailable: [second.tabId] });
});
