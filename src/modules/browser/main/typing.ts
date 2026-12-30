import { z } from 'zod';
export const rangeEdit = {
  action: z.literal('replaceText'),
  start: z.int().nonnegative().max(12000),
  end: z.int().nonnegative().max(12000),
  expected: z.string().max(12000),
  text: z.string().min(1).max(10000),
};

export const key = z.enum([
  'Enter',
  'Tab',
  'Escape',
  'Backspace',
  'Delete',
  'ArrowLeft',
  'ArrowUp',
  'ArrowRight',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Space',
]);
export async function sendKey(
  input: { key: string; shift?: boolean },
  send: (method: string, args: object) => Promise<unknown>,
) {
  const key = input.key;
  const keys: Record<string, number> = {
    Enter: 13,
    Tab: 9,
    Escape: 27,
    Backspace: 8,
    Delete: 46,
    ArrowLeft: 37,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowDown: 40,
    Home: 36,
    End: 35,
    PageUp: 33,
    PageDown: 34,
    Space: 32,
  };
  const event = {
    key: key === 'Space' ? ' ' : key,
    code: key,
    modifiers: input.shift ? 8 : 0,
    windowsVirtualKeyCode: keys[key],
  };
  await send('dispatchKeyEvent', {
    ...event,
    type: 'keyDown',
    text: key === 'Enter' ? '\r' : key === 'Space' ? ' ' : undefined,
  });
  await send('dispatchKeyEvent', { ...event, type: 'keyUp' });
}
