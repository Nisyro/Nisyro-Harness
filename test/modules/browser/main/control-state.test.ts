import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { confirmControlState } from '../../../../src/modules/browser/main/control-state';
import { checkControl } from '../../../../src/modules/browser/main/check-control';
beforeEach(() => vi.useFakeTimers({ toFake: ['performance'] }));
afterEach(() => vi.useRealTimers());
it('requires a continuous match after a transient rollback', async () => {
  const samples = [true, true, false, true, true, true];
  let count = 0;
  await confirmControlState(async () => {
    vi.advanceTimersByTime(100);
    return samples[count++] ?? false;
  }, 'unstable');
  expect(count).toBe(6);
});
it('does not send a second click while waiting for a delayed update', async () => {
  let polls = 0;
  const press = vi.fn(async () => {});
  const checked = await checkControl(
    { selector: '#updates', checked: true },
    {
      read: async (request) => {
        if ('action' in request && request.action === 'checkedState') {
          vi.advanceTimersByTime(120);
          polls++;
          return { ref: 'original', checked: polls === 1 ? null : polls >= 4 };
        }
        return { ref: 'original', checked: false, x: 10, y: 20 };
      },
      move: async () => {},
      settle: async () => {},
      press,
    },
  );
  expect(checked).toEqual({ dispatched: true, checked: true });
  expect(press).toHaveBeenCalledTimes(1);
  expect(polls).toBe(6);
});
it('stops without another read when the binding expires', async () => {
  const read = vi.fn(async () => {
    throw new Error('Page changed');
  });
  await expect(confirmControlState(read, 'unstable')).rejects.toThrow('Page changed');
  expect(read).toHaveBeenCalledTimes(1);
});
it('rejects a result that never stays current', async () => {
  let calls = 0;
  await expect(
    confirmControlState(async () => {
      vi.advanceTimersByTime(375);
      return ++calls % 2 === 0;
    }, 'unstable'),
  ).rejects.toThrow('unstable');
  expect(calls).toBe(4);
});
