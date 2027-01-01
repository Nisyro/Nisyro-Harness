import { expect, it } from 'vitest';
import {
  beginWrite,
  markHandoff,
  needsInspection,
  inspectionGeneration,
  inspectedWrite,
  requireVerified,
  unverifiedWrite,
} from '../../../../src/modules/browser/main/pending-write';
it('retains uncertain dispatches across navigation but isolates tabs', () => {
  const tab = { revision: 4 };
  const other = { revision: 4 };
  const attempt = beginWrite(tab, 'click');
  expect(unverifiedWrite(tab)).toBeUndefined();
  attempt.dispatched();
  tab.revision++;
  expect(unverifiedWrite(tab)).toMatchObject({ revision: 4, action: 'click' });
  expect(() => requireVerified(tab)).toThrow(/UNVERIFIED_WRITE_RETRY/);
  expect(inspectedWrite(other)).toEqual({});
  expect(() => beginWrite(tab, 'press')).toThrow(/browser_inspect/);
  expect(inspectedWrite(tab)).toMatchObject({ previousWrite: { revision: 4, action: 'click' } });
  expect(inspectedWrite(tab)).toEqual({});
  requireVerified(tab);
});
it('ignores a late completion after a fresh dispatch', () => {
  const tab = { revision: 1 };
  const old = beginWrite(tab, 'fill');
  old.dispatched();
  inspectedWrite(tab);
  const next = beginWrite(tab, 'click');
  next.dispatched();
  old.complete();
  expect(unverifiedWrite(tab)).toMatchObject({ action: 'click' });
  next.complete();
  requireVerified(tab);
});

it('binds review to each handed-off tab and retains unconfirmed actions until inspected', () => {
  const first = { contents: {}, revision: 2 };
  const second = { contents: {}, revision: 4 };
  const write = beginWrite(first, 'click');
  write.dispatched();
  expect(inspectionGeneration(first)).toBe(0);
  markHandoff(first);
  markHandoff(second);
  expect(() => beginWrite(first, 'press')).toThrow('HANDOFF_REVIEW_REQUIRED');
  expect(unverifiedWrite(first)).toMatchObject({ action: 'click' });
  expect(inspectedWrite(second)).toEqual({});
  expect(needsInspection(second)).toBe(false);
  expect(needsInspection(first)).toBe(true);
  expect(inspectedWrite(first)).toMatchObject({ previousWrite: { action: 'click', revision: 2 } });
  requireVerified(first);
  markHandoff(first);
  expect(inspectionGeneration(first)).toBe(2);
  expect(inspectionGeneration(second)).toBe(1);
  expect(needsInspection(first)).toBe(true);
  expect(() => requireVerified(second)).not.toThrow();
});
