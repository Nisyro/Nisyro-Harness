import { rowReport, summaryPlan, validSummary } from './row-summary';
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
    fields: z.record(
      fieldName,
      z.strictObject({
        selector: selector.optional(),
        read: z.enum(['text', 'href', 'checked', 'datetime', 'name']).default('text'),
      }),
    ),
    key: fieldName,
    limit: z.int().min(1).max(200).default(50),
    maxScrolls: z.int().min(0).max(40).default(12),
    settleMs: z.int().min(100).max(2000).default(400),
  })
  .refine(validSummary, 'Choose summary columns from the text fields.')
  .refine(
    (input) =>
      Object.keys(input.fields).length <= 12 &&
      Object.hasOwn(input.fields, input.key) &&
      input.fields[input.key]?.read !== 'checked',
    'Specify a unique text or link key among one to twelve columns.',
  );
const sample = z.object({
  containerRef: z.string(),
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
  constructor(
    private key: string,
    private limit: number,
  ) {}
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
      const old = this.known.get(id);
      if (old !== undefined) {
        if (old !== serialized) return 'changed-row';
        this.duplicates++;
        continue;
      }
      if (this.rows.length >= this.limit) return 'row-limit';
      this.bytes += Buffer.byteLength(serialized) + 1;
      if (this.bytes > 32000) return 'size-limit';
      this.known.set(id, serialized);
      this.rows.push(row);
    }
    this.previous = current;
    return this.rows.length === this.limit ? 'row-limit' : undefined;
  }
}
export async function collectRows(
  input: Request,
  read: (request: object) => Promise<unknown>,
  signal: AbortSignal,
) {
  const rows = new CollectedRows(input.key, input.limit);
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
        fields: input.fields,
        key: input.key,
        numericColumns: input.summary?.columns,
        containerRef,
        advance,
      }),
    );
    containerRef ??= batch.containerRef;
    if (containerRef !== batch.containerRef)
      throw new Error('List container changed. Inspect it again.');
    return batch;
  };
  for (;;) {
    let batch = await snapshot(scrolls > 0);
    startedAt ??= batch.y;
    const finish = (reason: Reason) => ({
      tabId: input.tabId,
      revision: input.revision,
      reason,
      startedAt,
      y: batch.y,
      maxY: batch.maxY,
      scrolls,
      count: rows.rows.length,
      duplicates: rows.duplicates,
      untrusted: rowReport(rows.rows, input.summary, reason, startedAt),
    });
    let stableSince = Date.now();
    for (;;) {
      const quiet = batch.y >= batch.maxY - 1 ? Math.max(500, input.settleMs) : input.settleMs;
      if (Date.now() >= until) return finish('unstable');
      await delay(Math.min(100, quiet), undefined, { signal });
      const next = await snapshot(false);
      if (JSON.stringify(batch) !== JSON.stringify(next)) stableSince = Date.now();
      batch = next;
      if (batch.pendingScroll) {
        if (Date.now() - stableSince >= Math.max(2000, quiet)) return finish('unstable');
        continue;
      }
      if (Date.now() - stableSince >= quiet) break;
    }
    if (batch.overflow) return finish('batch-too-large');
    const reason = rows.add(batch.rows);
    if (reason) return finish(reason);
    if (batch.y >= batch.maxY - 1) return finish('end-observed');
    if (previousY !== undefined && batch.y <= previousY) return finish('stalled');
    if (scrolls >= input.maxScrolls) return finish('scroll-limit');
    previousY = batch.y;
    scrolls++;
  }
}
