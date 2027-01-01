import { z } from 'zod';
export const selectionGuard = z
  .strictObject({
    value: z.string().max(12000),
    start: z.int().min(0).max(12000),
    end: z.int().min(0).max(12000),
  })
  .refine(
    ({ value, start, end }) =>
      start <= end &&
      end <= value.length &&
      [start, end].every(
        (offset) =>
          !(
            /[\uD800-\uDBFF]/.test(value.charAt(offset - 1)) &&
            /[\uDC00-\uDFFF]/.test(value.charAt(offset))
          ),
      ),
    'Supply a complete value and valid UTF-16 selection boundaries.',
  );
export type SelectionGuard = z.output<typeof selectionGuard>;
export const selectText = { action: z.literal('selectText'), range: selectionGuard };
export const rangeEdit = {
  action: z.literal('replaceText'),
  start: z.int().nonnegative().max(12000),
  end: z.int().nonnegative().max(12000),
  expected: z.string().max(12000),
  text: z.string().min(1).max(10000),
};

const editingKeys = [
  'SelectAll',
  'Undo',
  'Redo',
  'Bold',
  'Italic',
  'Underline',
  'WordLeft',
  'WordRight',
  'DocumentStart',
  'DocumentEnd',
] as const;
export function editingKey(value: string) {
  return editingKeys.some((key) => key === value);
}
export function validateEditingKey(value: string, shift?: boolean) {
  if (!editingKey(value)) return;
  if (shift && !['WordLeft', 'WordRight', 'DocumentStart', 'DocumentEnd'].includes(value))
    throw new Error('Use shift only for movement and ordinary keys.');
}
export const key = z.enum([
  ...editingKeys,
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
export function keyboardEvent(
  input: { key: string; shift?: boolean },
  mac = process.platform === 'darwin',
) {
  validateEditingKey(input.key, input.shift);
  const primary = mac ? 4 : 2;
  const shift = input.shift ? 8 : 0;
  const letter = (key: string, modifiers = primary) => ({
    key: modifiers & 8 ? key.toUpperCase() : key,
    code: 'Key' + key.toUpperCase(),
    modifiers,
    windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0),
  });
  switch (input.key) {
    case 'SelectAll':
      return letter('a');
    case 'Undo':
      return letter('z');
    case 'Redo':
      return mac ? letter('z', primary | 8) : letter('y');
    case 'Bold':
      return letter('b');
    case 'Italic':
      return letter('i');
    case 'Underline':
      return letter('u');
  }
  const movement: Record<string, string> = {
    WordLeft: 'ArrowLeft',
    WordRight: 'ArrowRight',
    DocumentStart: mac ? 'ArrowUp' : 'Home',
    DocumentEnd: mac ? 'ArrowDown' : 'End',
  };
  const key = Object.hasOwn(movement, input.key) ? movement[input.key]! : input.key;
  const modifier = key === input.key ? 0 : mac && input.key.startsWith('Word') ? 1 : primary;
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
  if (!Object.hasOwn(keys, key)) throw new Error('Unsupported browser key.');
  return {
    key: key === 'Space' ? ' ' : key,
    code: key,
    modifiers: shift | modifier,
    windowsVirtualKeyCode: keys[key],
  };
}
function macMovementCommand(key: string) {
  switch (key) {
    case 'WordLeft':
      return 'MoveWordLeft';
    case 'WordRight':
      return 'MoveWordRight';
    case 'DocumentStart':
      return 'MoveToBeginningOfDocument';
    case 'DocumentEnd':
      return 'MoveToEndOfDocument';
  }
}
export async function sendKey(
  input: { key: string; shift?: boolean },
  send: (method: string, args: object) => Promise<unknown>,
  mac = process.platform === 'darwin',
) {
  const event = keyboardEvent(input, mac);
  const movement = mac && macMovementCommand(input.key);
  const key = input.key;
  await send('dispatchKeyEvent', {
    ...event,
    type: 'keyDown',
    ...(movement ? { commands: [movement + (input.shift ? 'AndModifySelection' : '')] } : {}),
    text: key === 'Enter' ? '\r' : key === 'Space' ? ' ' : undefined,
  });
  await send('dispatchKeyEvent', { ...event, type: 'keyUp' });
}
