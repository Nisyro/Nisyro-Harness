import { it, expect } from 'vitest';
import { ProgramOutput } from '../../../../src/modules/browser/main/program-output';
it('selects evidence without spending the retained result budget on omitted text', () => {
  const output = new ProgramOutput([21]);
  const data = { text: 'a'.repeat(4000) };
  for (let index = 0; index < 20; index++)
    expect(output.include(index, 'read', data)).toEqual({
      omittedChars: JSON.stringify(data).length,
    });
  expect(output.include(20, 'click', { secret: 'hidden' }, true)).toEqual({
    omittedChars: 19,
    verified: true,
  });
  expect(output.include(21, 'read', data)).toEqual({ untrusted: data });
  expect(output.include(22, 'screenshot', { page: 1 })).toEqual({ untrusted: { page: 1 } });
  expect(output.include(23, 'assert', undefined)).toEqual({});
});
it('bounds selected results just like the full trace', () => {
  for (const indexes of [undefined, [0, 1]]) {
    const output = new ProgramOutput(indexes);
    output.include(0, 'read', 'x'.repeat(31998));
    expect(() => output.include(1, 'read', 'x')).toThrow(/resultSteps/);
  }
});

it('preserves the result field for empty steps in a full trace', () => {
  expect(new ProgramOutput().include(0, 'assert', undefined)).toStrictEqual({
    untrusted: undefined,
  });
});
