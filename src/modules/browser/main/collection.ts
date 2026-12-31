import { createHash } from 'node:crypto';
import {
  rowReport,
  RowSummary,
  type Plan,
  summaryPlan,
  validSummary,
  validRowLimit,
} from './row-summary';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

const selector = z.string().trim().min(1).max(500);
const fieldName = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/)
  .refine((key) => !Object.hasOwn(Object.prototype, key));
export const collection = z
  .strictObject({
    summary: summaryPlan.optional(),
    tabId: z.uuid(),
    revision: z.int().nonnegative(),
    selector,
    container: selector.optional(),
    busy: selector.optional(),
    endMarker: selector.optional(),
    timeout: z.int().min(600).max(15000).default(5000),
    fields: z.record(
      fieldName,
      z.strictObject({
        selector: selector.optional(),
        read: z.enum(['text', 'href', 'checked', 'datetime', 'name']).default('text'),
      }),
    ),
    key: fieldName,
    limit: z.int().min(1).max(10000).default(50),
    maxScrolls: z.int().min(0).max(40).default(12),
    settleMs: z.int().min(100).max(2000).default(400),
  })
  .refine((input) => input.timeout > input.settleMs, 'timeout must exceed settleMs.')
  .refine(validRowLimit, 'Limits above 200 require summary with includeRows false.')
  .refine(validSummary, 'Choose summary columns and groupBy from the text fields.')
  .refine(
    (input) =>
      Object.keys(input.fields).length <= 12 &&
      Object.hasOwn(input.fields, input.key) &&
      input.fields[input.key]?.read !== 'checked',
    'Specify a unique text or link key among one to twelve columns.',
  );
const sample = z.object({
  containerRef: z.string(),
  busy: z.boolean().default(false),
  endConfirmed: z.boolean().optional(),
  deferred: z.boolean().default(false),
  pendingScroll: z.boolean().default(false),
  y: z.number(),
  height: z.number().positive(),
  maxY: z.number(),
  overflow: z.boolean(),
  rows: z.array(z.record(fieldName, z.union([z.string(), z.boolean(), z.null()]))),
});
type Request = z.output<typeof collection>;
type Batch = z.output<typeof sample>;
type Row = Batch['rows'][number];
type Reason =
  | 'row-limit'
  | 'scroll-limit'
  | 'size-limit'
  | 'busy'
  | 'end-unconfirmed'
  | 'unstable'
  | 'end-observed'
  | 'stalled'
  | 'missing-key'
  | 'duplicate-key'
  | 'changed-row'
  | 'gap'
  | 'batch-too-large';
export class CollectedRows {
  readonly rows: Row[] = [];
  private known = new Map<string, string>();
  private previous = new Set<string>();
  private bytes = 0;
  duplicates = 0;
  private stats?: RowSummary;
  get count() {
    return this.known.size;
  }
  report(reason: string, startedAt?: number) {
    if (this.stats) return { rows: this.rows, summary: this.stats.report(reason, startedAt) };
    return rowReport(this.rows, this.plan, reason, startedAt);
  }
  constructor(
    private key: string,
    private limit: number,
    private plan?: Plan,
  ) {
    if (plan && !plan.includeRows) this.stats = new RowSummary(plan);
  }
  add(rows: Row[], mode: 'scroll' | 'page' = 'scroll'): Reason | undefined {
    const current = new Set<string>();
    for (const row of rows) {
      const id = row[this.key];
      if (typeof id !== 'string' || !id.trim()) return 'missing-key';
      if (current.has(id)) return 'duplicate-key';
      current.add(id);
    }
    if (
      mode === 'scroll' &&
      this.previous.size &&
      ![...current].some((id) => this.previous.has(id))
    )
      return 'gap';
    for (const row of rows) {
      const id = row[this.key];
      if (typeof id !== 'string') return 'missing-key';
      const serialized = JSON.stringify(row);
      const signature = this.stats
        ? createHash('sha256').update(serialized).digest('base64')
        : serialized;
      const old = this.known.get(id);
      if (old !== undefined) {
        if (old !== signature) return 'changed-row';
        this.duplicates++;
        continue;
      }
      if (this.count >= this.limit) return 'row-limit';
      if (this.stats) this.stats.add(row);
      else {
        this.bytes += Buffer.byteLength(serialized) + 1;
        if (this.bytes > 32000) return 'size-limit';
        this.rows.push(row);
      }
      this.known.set(id, signature);
    }
    this.previous = current;
    return this.count === this.limit ? 'row-limit' : undefined;
  }
}
export async function collectRows(
  input: Request,
  read: (request: object) => Promise<unknown>,
  signal: AbortSignal,
) {
  const rows = new CollectedRows(input.key, input.limit, input.summary);
  let scrolls = 0;
  let startedAt: number | undefined;
  let previousY: number | undefined;
  let containerRef: string | undefined;
  const until = Date.now() + 45000;
  const snapshot = async (advance: boolean) => {
    signal.throwIfAborted();
    const batch = sample.parse(
      await read({
        action: 'collect',
        selector: input.selector,
        container: input.container,
        busy: input.busy,
        endMarker: input.endMarker,
        fields: input.fields,
        key: input.key,
        summaryFields: input.summary
          ? [...input.summary.columns, ...(input.summary.groupBy ?? [])]
          : undefined,
        containerRef,
        advance,
      }),
    );
    signal.throwIfAborted();
    containerRef ??= batch.containerRef;
    if (containerRef !== batch.containerRef)
      throw new Error('List container changed. Inspect it again.');
    return batch;
  };
  for (;;) {
    const deadline = Math.min(until, Date.now() + input.timeout);
    const advance = previousY !== undefined;
    let batch = await snapshot(advance);
    const deferred = advance && batch.deferred;
    if (advance && !deferred) scrolls++;
    startedAt ??= batch.y;
    const finish = (reason: Reason) => ({
      tabId: input.tabId,
      revision: input.revision,
      reason,
      startedAt,
      y: batch.y,
      maxY: batch.maxY,
      scrolls,
      count: rows.count,
      duplicates: rows.duplicates,
      untrusted: rows.report(reason, startedAt),
    });
    let stableSince = Date.now();
    for (;;) {
      const bottom = batch.y >= batch.maxY - 1;
      const quiet = bottom ? Math.max(500, input.settleMs) : input.settleMs;
      const blocked = batch.busy
        ? 'busy'
        : batch.pendingScroll
          ? 'unstable'
          : bottom && input.endMarker && !batch.endConfirmed
            ? 'end-unconfirmed'
            : undefined;
      const now = Date.now();
      if (now >= deadline) return finish(blocked ?? 'unstable');
      if (!blocked && now - stableSince >= quiet) break;
      if (batch.pendingScroll && !batch.busy && now - stableSince >= 2000)
        return finish('unstable');
      await delay(Math.min(100, deadline - now), undefined, { signal });
      if (Date.now() >= deadline) return finish(blocked ?? 'unstable');
      const next = await snapshot(false);
      if (JSON.stringify(batch) !== JSON.stringify(next)) stableSince = Date.now();
      batch = next;
    }
    if (batch.overflow) return finish('batch-too-large');
    const reason = rows.add(batch.rows);
    if (reason) return finish(reason);
    if (batch.y >= batch.maxY - 1) return finish('end-observed');
    if (!deferred && previousY !== undefined && batch.y <= previousY) return finish('stalled');
    if (scrolls >= input.maxScrolls) return finish('scroll-limit');
    previousY = batch.y;
  }
}
