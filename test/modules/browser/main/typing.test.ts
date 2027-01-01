import { expect, it } from 'vitest';

import {
  selectionGuard,
  key,
  keyboardEvent,
  sendKey,
} from '../../../../src/modules/browser/main/typing';
it('maps platform editing operations to native key events', () => {
  expect(keyboardEvent({ key: 'SelectAll' }, false)).toMatchObject({
    key: 'a',
    code: 'KeyA',
    windowsVirtualKeyCode: 65,
    modifiers: 2,
  });
  expect(keyboardEvent({ key: 'Undo' }, true)).toMatchObject({
    key: 'z',
    code: 'KeyZ',
    modifiers: 4,
  });
  expect(keyboardEvent({ key: 'Redo' }, true)).toMatchObject({ code: 'KeyZ', modifiers: 12 });
  expect(keyboardEvent({ key: 'Redo' }, false)).toMatchObject({ code: 'KeyY', modifiers: 2 });
  expect(keyboardEvent({ key: 'WordLeft', shift: true }, true)).toMatchObject({
    code: 'ArrowLeft',
    modifiers: 9,
  });
  expect(keyboardEvent({ key: 'DocumentEnd', shift: true }, false)).toMatchObject({
    code: 'End',
    modifiers: 10,
  });
  expect(keyboardEvent({ key: 'DocumentStart' }, true)).toMatchObject({
    code: 'ArrowUp',
    modifiers: 4,
  });
  expect(keyboardEvent({ key: 'Tab', shift: true })).toMatchObject({ code: 'Tab', modifiers: 8 });
});
it.each([
  ['WordLeft', 'MoveWordLeft'],
  ['WordRight', 'MoveWordRight'],
  ['DocumentStart', 'MoveToBeginningOfDocument'],
  ['DocumentEnd', 'MoveToEndOfDocument'],
])('dispatches %s as one macOS editing command on key down only', async (key, command) => {
  for (const shift of [true, false]) {
    const events: object[] = [];
    const send = async (_method: string, event: object) => events.push(event);
    await sendKey({ key, shift }, send, true);
    await sendKey({ key, shift }, send, false);
    const mac = keyboardEvent({ key, shift }, true);
    const other = keyboardEvent({ key, shift }, false);
    expect(events).toEqual([
      { ...mac, type: 'keyDown', commands: [shift ? command + 'AndModifySelection' : command] },
      { ...mac, type: 'keyUp' },
      { ...other, type: 'keyDown' },
      { ...other, type: 'keyUp' },
    ]);
  }
});
it.each([
  ['SelectAll', 'SelectAll'],
  ['Undo', 'Undo'],
  ['Redo', 'Redo'],
  ['Bold', 'ToggleBold'],
  ['Italic', 'ToggleItalic'],
  ['Underline', 'ToggleUnderline'],
  ['Backspace', 'DeleteBackward'],
  ['Delete', 'DeleteForward'],
  ['ArrowLeft', 'MoveLeft'],
])('sends the macOS %s command exactly once', async (key, command) => {
  const events: object[] = [];
  await sendKey({ key }, async (_method, event) => events.push(event), true);
  const native = keyboardEvent({ key }, true);
  expect(events).toEqual([
    { ...native, type: 'keyDown', commands: [command] },
    { ...native, type: 'keyUp' },
  ]);
});
it('does not accept arbitrary key chords or shift-modified formatting', () => {
  for (const name of ['Control+V', 'Paste', 'F12', 'Meta', 'constructor', '__proto__']) {
    expect(key.safeParse(name).success).toBe(false);
    expect(() => keyboardEvent({ key: name })).toThrow();
  }
  expect(() => keyboardEvent({ key: 'Undo', shift: true })).toThrow();
});
it('sends one down and up pair without inserting a literal command letter', async () => {
  const sent: object[] = [];
  await sendKey({ key: 'Bold' }, async (_, event) => sent.push(event));
  expect(sent).toMatchObject([
    { type: 'keyDown', code: 'KeyB' },
    { type: 'keyUp', code: 'KeyB' },
  ]);
  expect(JSON.stringify(sent)).not.toContain('"text"');
});
it('accepts complete UTF-16 ranges and rejects invalid selection preconditions', () => {
  const value = 'A😀B';
  for (const [start, end] of [
    [0, 0],
    [1, 3],
    [0, 4],
    [4, 4],
  ])
    expect(selectionGuard.safeParse({ value, start, end }).success).toBe(true);
  for (const [start, end] of [
    [-1, 0],
    [0, 5],
    [3, 1],
    [1, 2],
    [2, 3],
    [2, 2],
    [1.1, 3],
  ])
    expect(selectionGuard.safeParse({ value, start, end }).success).toBe(false);
  expect(selectionGuard.safeParse({ value: 'a'.repeat(12001), start: 0, end: 1 }).success).toBe(
    false,
  );
});
