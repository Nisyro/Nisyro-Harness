import { expect, it } from 'vitest';
import { key, keyboardEvent, sendKey } from '../../../../src/modules/browser/main/typing';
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
