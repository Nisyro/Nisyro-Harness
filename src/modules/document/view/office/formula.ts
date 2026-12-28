import { address, column } from './cells';

const range = /^(SUM|MIN|MAX|AVERAGE|COUNT)\(\s*([A-Z]+\d+)\s*:\s*([A-Z]+\d+)\s*\)$/;

export function estimateFormula(input: string, read: (cell: string) => string) {
  if (!input.startsWith('=') || input.length > 1024) return;
  let budget = 10000;
  const stack = new Set<string>();
  function cell(ref: string): number {
    if (--budget < 0 || !address(ref) || stack.has(ref) || stack.size > 25) return NaN;
    const raw = read(ref);
    if (!raw.startsWith('=')) return /^-?(0|[1-9]\d*)(\.\d+)?$/.test(raw) ? Number(raw) : NaN;
    stack.add(ref);
    const result = evaluate(raw);
    stack.delete(ref);
    return result;
  }
  function evaluate(raw: string): number {
    if (raw.length > 1024 || budget < 0) return NaN;
    const expression = raw
      .slice(1)
      .toUpperCase()
      .replace(/\$?([A-Z]{1,3})\$?(\d+)/g, '$1$2')
      .trim();
    const match = range.exec(expression);
    if (match) {
      const start = address(match[2]!);
      const end = address(match[3]!);
      if (
        !start ||
        !end ||
        end.row < start.row ||
        end.col < start.col ||
        (end.row - start.row + 1) * (end.col - start.col + 1) > budget
      )
        return NaN;
      const values: number[] = [];
      for (let r = start.row; r <= end.row; r++)
        for (let c = start.col; c <= end.col; c++) {
          const ref = column(c) + r;
          if (read(ref) === '') {
            budget--;
            continue;
          }
          const value = cell(ref);
          if (!Number.isFinite(value)) return NaN;
          values.push(value);
        }
      if (match[1] === 'COUNT') return values.length;
      if (match[1] === 'MIN') return Math.min(...values);
      if (match[1] === 'MAX') return Math.max(...values);
      const total = values.reduce((a, b) => a + b, 0);
      return match[1] === 'SUM' ? total : total / values.length;
    }
    const tokens = expression.match(/[A-Z]+\d+|\d+(?:\.\d+)?|[^\s]/g) ?? [];
    if (tokens.length > 128) return NaN;
    let pos = 0;
    function atom(): number {
      const token = tokens[pos++];
      if (token === '-') return -atom();
      if (token === '(') {
        const x = sum();
        return tokens[pos++] === ')' ? x : NaN;
      }
      if (!token) return NaN;
      return /^[A-Z]/.test(token) ? cell(token) : Number(token);
    }
    function product() {
      let value = atom();
      while (tokens[pos] === '*' || tokens[pos] === '/')
        value = tokens[pos++] === '*' ? value * atom() : value / atom();
      return value;
    }
    function sum() {
      let value = product();
      while (tokens[pos] === '+' || tokens[pos] === '-')
        value += tokens[pos++] === '+' ? product() : -product();
      return value;
    }
    const result = sum();
    return pos === tokens.length ? result : NaN;
  }
  const value = evaluate(input);
  return Number.isFinite(value) ? Number(value.toPrecision(15)) : undefined;
}
