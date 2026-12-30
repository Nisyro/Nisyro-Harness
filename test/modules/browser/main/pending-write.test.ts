import { expect, it } from 'vitest';
import {
  beginWrite,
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
