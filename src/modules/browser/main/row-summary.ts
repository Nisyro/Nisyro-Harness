import { z } from 'zod';

const field = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/);
export const summaryPlan = z.strictObject({
  columns: z
    .array(field)
    .min(1)
    .max(6)
    .refine((names) => new Set(names).size === names.length, 'Choose distinct numeric columns.'),
  expectedRows: z.int().min(1).max(10000000).optional(),
  includeRows: z.boolean().default(false),
});
type Plan = z.output<typeof summaryPlan>;
type Row = Record<string, string | boolean | null>;
export function validSummary(input: { summary?: Plan; fields: Record<string, { read: string }> }) {
  return (
    !input.summary ||
    input.summary.columns.every(
      (name) => Object.hasOwn(input.fields, name) && input.fields[name]?.read === 'text',
    )
  );
}
const scale = 1000000000000n;
function decimal(value: string) {
  const match = /^([+-]?)([0-9]{1,40})(?:\.([0-9]{1,12}))?$/.exec(value.trim());
  if (!match) return undefined;
  const magnitude = BigInt(match[2]!) * scale + BigInt((match[3] ?? '').padEnd(12, '0'));
  return match[1] === '-' ? -magnitude : magnitude;
}
function format(value: bigint) {
  const abs = value < 0n ? -value : value;
  const fraction = String(abs % scale)
    .padStart(12, '0')
    .replace(/0+$/, '');
  return (value < 0n ? '-' : '') + String(abs / scale) + (fraction ? '.' + fraction : '');
}
function aggregate(rows: Row[], name: string) {
  let valid = 0,
    missing = 0,
    invalid = 0,
    total = 0n;
  let min: bigint | undefined, max: bigint | undefined;
  const issues: { index: number; reason: 'missing' | 'invalid' }[] = [];
  for (const [index, row] of rows.entries()) {
    const raw = row[name];
    const value = typeof raw === 'string' ? decimal(raw) : undefined;
    if (value === undefined) {
      const absent = raw == null || (typeof raw === 'string' && !raw.trim());
      if (absent) missing++;
      else invalid++;
      if (issues.length < 5) issues.push({ index, reason: absent ? 'missing' : 'invalid' });
      continue;
    }
    valid++;
    total += value;
    if (min === undefined || value < min) min = value;
    if (max === undefined || value > max) max = value;
  }
  return {
    valid,
    missing,
    invalid,
    issues,
    sum: valid ? format(total) : null,
    min: min === undefined ? null : format(min),
    max: max === undefined ? null : format(max),
  };
}
export function rowReport(rows: Row[], plan: Plan | undefined, reason: string, startedAt?: number) {
  if (!plan) return { rows };
  const columns = Object.fromEntries(plan.columns.map((name) => [name, aggregate(rows, name)]));
  const endObserved = reason === 'next-disabled' || reason === 'end-observed';
  const fromTop = startedAt === undefined ? undefined : startedAt === 0;
  const expectedRows = plan.expectedRows;
  const countMatches = expectedRows === undefined ? null : expectedRows === rows.length;
  const complete =
    endObserved &&
    fromTop !== false &&
    countMatches === true &&
    Object.values(columns).every((item) => item.valid === rows.length);
  return {
    rows: plan.includeRows ? rows : [],
    summary: { complete, endObserved, fromTop, expectedRows, countMatches, columns },
  };
}
