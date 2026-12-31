import { z } from 'zod';

const field = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/);
const rankingPlan = z.strictObject({
  by: field,
  order: z.enum(['asc', 'desc']),
  limit: z.int().min(1).max(20).default(5),
  fields: z
    .array(field)
    .min(1)
    .max(4)
    .refine((names) => new Set(names).size === names.length, 'Choose distinct ranking fields.'),
});
type RankingPlan = z.output<typeof rankingPlan>;
export const summaryPlan = z
  .strictObject({
    columns: z
      .array(field)
      .max(6)
      .refine((names) => new Set(names).size === names.length, 'Choose distinct numeric columns.'),
    groupBy: z
      .array(field)
      .min(1)
      .max(3)
      .refine((names) => new Set(names).size === names.length, 'Choose distinct grouping fields.')
      .optional(),
    rank: rankingPlan.optional(),
    expectedRows: z.int().min(1).max(10000000).optional(),
    includeRows: z.boolean().default(false),
  })
  .refine((plan) => !plan.rank || plan.columns.includes(plan.rank.by), {
    path: ['rank', 'by'],
    message: 'Rank by one of the numeric summary columns.',
  })
  .refine((plan) => plan.columns.length > 0 || !!plan.groupBy, {
    path: ['columns'],
    message: 'Choose numeric columns or use groupBy for counts.',
  });
export type Plan = z.output<typeof summaryPlan>;
type Row = Record<string, string | boolean | null>;
export function summaryFields(plan: Plan) {
  return [...new Set([...plan.columns, ...(plan.groupBy ?? []), ...(plan.rank?.fields ?? [])])];
}
export function validSummary(input: { summary?: Plan; fields: Record<string, { read: string }> }) {
  return (
    !input.summary ||
    summaryFields(input.summary).every(
      (name) => Object.hasOwn(input.fields, name) && input.fields[name]?.read === 'text',
    )
  );
}
export function validRowLimit(input: { limit: number; summary?: Plan }) {
  return input.limit <= 200 || input.summary?.includeRows === false;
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
function accumulator() {
  let valid = 0,
    missing = 0,
    invalid = 0,
    total = 0n;
  let min: bigint | undefined, max: bigint | undefined;
  const issues: { index: number; reason: 'missing' | 'invalid' }[] = [];
  const add = (raw: Row[string] | undefined, index: number) => {
    const value = typeof raw === 'string' ? decimal(raw) : undefined;
    if (value === undefined) {
      const absent = raw == null || (typeof raw === 'string' && !raw.trim());
      if (absent) missing++;
      else invalid++;
      if (issues.length < 5) issues.push({ index, reason: absent ? 'missing' : 'invalid' });
      return;
    }
    valid++;
    total += value;
    if (min === undefined || value < min) min = value;
    if (max === undefined || value > max) max = value;
  };
  const result = () => ({
    valid,
    missing,
    invalid,
    issues: issues.map((issue) => ({ ...issue })),
    sum: valid ? format(total) : null,
    min: min === undefined ? null : format(min),
    max: max === undefined ? null : format(max),
  });
  return { add, result };
}

type RankedRow = { index: number; value: bigint; fields: Record<string, string | null> };
class Ranking {
  private candidates: RankedRow[] = [];
  constructor(private plan: RankingPlan) {}
  add(row: Row, index: number) {
    const raw = row[this.plan.by];
    const value = typeof raw === 'string' ? decimal(raw) : undefined;
    if (value === undefined) return;
    const position = this.candidates.findIndex((item) =>
      this.plan.order === 'desc' ? item.value < value : item.value > value,
    );
    if (position < 0 && this.candidates.length > this.plan.limit) return;
    const fields = Object.fromEntries(
      this.plan.fields.map((name) => {
        const text = row[name];
        return [
          name,
          typeof text === 'string' && text.trim() && text.length < 200 ? text : null,
        ] as const;
      }),
    );
    this.candidates.splice(position < 0 ? this.candidates.length : position, 0, {
      index,
      value,
      fields,
    });
    if (this.candidates.length > this.plan.limit + 1) this.candidates.pop();
  }
  report() {
    const { by, order, limit } = this.plan;
    const boundary = this.candidates[limit];
    const tiedAtLimit = !!boundary && boundary.value === this.candidates[limit - 1]?.value;
    const selected = this.candidates.slice(0, limit);
    const rows = [];
    let bytes = 2;
    let missingFields = 0;
    for (const item of selected) {
      const entry = { index: item.index, value: format(item.value), fields: { ...item.fields } };
      bytes += Buffer.byteLength(JSON.stringify(entry)) + 1;
      if (bytes > 16000) break;
      missingFields += Object.values(entry.fields).filter((value) => value === null).length;
      rows.push(entry);
    }
    return {
      by,
      order,
      limit,
      tiedAtLimit,
      missingFields,
      omittedRows: selected.length - rows.length,
      rows,
    };
  }
}
class Statistics {
  private ranking?: Ranking;
  private fields: Map<string, ReturnType<typeof accumulator>>;
  count = 0;
  constructor(columns: string[], rank?: RankingPlan) {
    if (rank) this.ranking = new Ranking(rank);
    this.fields = new Map(columns.map((name) => [name, accumulator()]));
  }
  add(row: Row, index: number) {
    for (const [name, stats] of this.fields) stats.add(row[name], index);
    this.ranking?.add(row, index);
    this.count++;
  }
  report() {
    const columns = Object.fromEntries(
      Array.from(this.fields, ([name, stats]) => [name, stats.result()] as const),
    );
    const ranking = this.ranking?.report();
    return {
      count: this.count,
      columns,
      ...(ranking ? { ranking } : {}),
      valid:
        !ranking?.omittedRows &&
        !ranking?.missingFields &&
        Object.values(columns).every((item) => item.valid === this.count),
    };
  }
}
const maxGroups = 32;
const maxGroupBytes = 16000;
class Groups {
  private entries = new Map<string, { key: Record<string, string>; stats: Statistics }>();
  private missing = 0;
  private overflow = 0;
  private issues: { index: number; fields: string[] }[] = [];
  constructor(
    private fields: string[],
    private columns: string[],
    private rank?: RankingPlan,
  ) {}
  add(row: Row, index: number) {
    const key: Record<string, string> = {};
    const missing: string[] = [];
    for (const name of this.fields) {
      const value = row[name];
      if (typeof value !== 'string' || !value.trim() || value.length >= 200) missing.push(name);
      else key[name] = value;
    }
    if (missing.length) {
      this.missing++;
      if (this.issues.length < 5) this.issues.push({ index, fields: missing });
      return;
    }
    const id = JSON.stringify(key);
    let entry = this.entries.get(id);
    if (!entry) {
      if (this.entries.size >= maxGroups) {
        this.overflow++;
        return;
      }
      entry = { key, stats: new Statistics(this.columns, this.rank) };
      this.entries.set(id, entry);
    }
    entry.stats.add(row, index);
  }
  report() {
    const groups = [];
    let bytes = 0;
    let omittedRows = this.overflow;
    for (const { key, stats } of this.entries.values()) {
      const group = { key: { ...key }, ...stats.report() };
      bytes += Buffer.byteLength(JSON.stringify(group)) + 1;
      if (bytes > maxGroupBytes) omittedRows += stats.count;
      else groups.push(group);
    }
    return {
      groupBy: [...this.fields],
      groups,
      missingKeys: this.missing,
      issues: this.issues.map((issue) => ({ ...issue, fields: [...issue.fields] })),
      omittedRows,
      truncated: omittedRows > 0,
    };
  }
}
export class RowSummary {
  private count = 0;
  private stats: Statistics | Groups;
  constructor(private plan: Plan) {
    this.stats = plan.groupBy
      ? new Groups(plan.groupBy, plan.columns, plan.rank)
      : new Statistics(plan.columns, plan.rank);
  }
  add(row: Row) {
    this.stats.add(row, this.count++);
  }
  report(reason: string, startedAt?: number) {
    const endObserved = reason === 'next-disabled' || reason === 'end-observed';
    const fromTop = startedAt === undefined ? undefined : startedAt === 0;
    const expectedRows = this.plan.expectedRows;
    const countMatches = expectedRows === undefined ? null : expectedRows === this.count;
    const covered = endObserved && fromTop !== false && countMatches === true;
    const coverage = { endObserved, fromTop, expectedRows, countMatches };
    if (this.stats instanceof Groups) {
      const grouping = this.stats.report();
      const complete =
        covered &&
        !grouping.truncated &&
        !grouping.missingKeys &&
        grouping.groups.every((group) => group.valid);
      return { complete, ...coverage, ...grouping };
    }
    const { columns, valid, ranking } = this.stats.report();
    return { complete: covered && valid, ...coverage, columns, ...(ranking ? { ranking } : {}) };
  }
}
export function rowReport(rows: Row[], plan: Plan | undefined, reason: string, startedAt?: number) {
  if (!plan) return { rows };
  const stats = new RowSummary(plan);
  for (const row of rows) stats.add(row);
  return { rows: plan.includeRows ? rows : [], summary: stats.report(reason, startedAt) };
}
