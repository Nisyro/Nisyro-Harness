import { it, expect } from 'vitest';
import { estimateFormula } from '../../../../../src/modules/document/view/office/formula';

it('estimates local arithmetic and ranges and skips unsupported or cyclic formulas', () => {
  const values: Record<string, string> = {
    A1: '2',
    B1: '4',
    A2: '=A1*B1',
    B2: '=B1/2',
    D1: '=D2',
    D2: '=D1',
  };
  const evaluate = (input: string) => estimateFormula(input, (key) => values[key] ?? '');
  expect(evaluate('=SUM(A1:B2)')).toBe(16);
  expect(evaluate('=average(A1:B2)')).toBe(4);
  expect(evaluate('=($A$1+3)*B1-2/2')).toBe(19);
  for (const input of [
    '=D1',
    '=1/0',
    '=SUM(A1:Z50000)',
    '=SUM(A1:B2)+4',
    '=TODAY()',
    '=2^3',
    '=A1&"x"',
  ])
    expect(evaluate(input)).toBeUndefined();
});
