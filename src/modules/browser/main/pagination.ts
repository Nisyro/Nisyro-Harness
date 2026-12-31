import { validRowLimit, summaryPlan, validSummary } from './row-summary';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { collection, CollectedRows } from './collection';

const { tabId, revision, selector, fields, key, limit, settleMs } = collection.shape;
export const pagination = z
  .strictObject({
    summary: summaryPlan.optional(),
    tabId,
    revision,
    selector,
    fields,
    key,
    limit,
    settleMs,
    next: z.strictObject({ selector, name: z.string().trim().min(1).max(200) }),
    busy: selector.optional(),
    endMarker: selector.optional(),
    maxPages: z.int().min(1).max(20).default(5),
    timeout: z.int().min(500).max(15000).default(5000),
  })
  .refine(validRowLimit, 'Limits above 200 require summary with includeRows false.')
  .refine(validSummary, 'Choose numeric columns, groupBy and rank fields from the text fields.')
  .refine(
    (input) =>
      Object.keys(input.fields).length <= 12 &&
      Object.hasOwn(input.fields, input.key) &&
      input.fields[input.key]?.read !== 'checked',
    'Choose a unique text or link column for key.',
  )
  .refine((input) => input.timeout > input.settleMs, 'timeout must exceed settleMs.');
const batch = z.object({
  rows: z.array(z.record(z.string(), z.union([z.string(), z.boolean(), z.null()]))),
  next: z.enum(['ready', 'disabled', 'missing', 'ambiguous', 'changed', 'unsupported', 'overflow']),
  busy: z.boolean().default(false),
  endConfirmed: z.boolean().optional(),
  ref: z.string().optional(),
});
type Snapshot = z.output<typeof batch>;
type Request = z.output<typeof pagination>;
type Driver = {
  read: (request: object) => Promise<unknown>;
  click: (ref: string, confirm: () => Promise<void>) => Promise<void>;
  navigated: () => boolean;
  signal: AbortSignal;
  check: () => void;
};
export async function paginate(input: Request, driver: Driver) {
  const collected = new CollectedRows(input.key, input.limit, input.summary);
  const samples = new Set<string>();
  const pages: { page: number; offset: number; added: number; matched: number }[] = [];
  const deadline = Date.now() + 75000;
  let clicks = 0;
  let previous = '';
  const finish = (reason: string) => ({
    tabId: input.tabId,
    revision: input.revision,
    reason,
    clicks,
    pages,
    count: collected.count,
    duplicates: collected.duplicates,
    untrusted: collected.report(reason),
  });
  const read = async () => {
    driver.signal.throwIfAborted();
    driver.check();
    const result = batch.parse(
      await driver.read({
        action: 'paginate',
        selector: input.selector,
        fields: input.fields,
        key: input.key,
        next: input.next,
        busy: input.busy,
        endMarker: input.endMarker,
      }),
    );
    driver.signal.throwIfAborted();
    driver.check();
    return result;
  };
  const identity = (sample: Snapshot) => JSON.stringify(sample.rows.map((row) => row[input.key]));
  let preparing = false;
  try {
    for (;;) {
      const until = Math.min(deadline, Date.now() + input.timeout);
      let pending = '';
      let since = 0;
      let stable: Snapshot | undefined;
      let waiting: string | undefined;
      while (Date.now() < until) {
        const current = await read();
        if (Date.now() >= until) break;
        waiting = current.busy
          ? 'busy'
          : input.endMarker && current.next === 'disabled' && current.endConfirmed !== true
            ? 'end-unconfirmed'
            : undefined;
        if (waiting) {
          pending = '';
          await delay(Math.min(80, Math.max(0, until - Date.now())), undefined, {
            signal: driver.signal,
          });
          continue;
        }
        if (current.next === 'overflow') return finish('batch-too-large');
        const signature = JSON.stringify(current);
        if (signature !== pending) {
          since = Date.now();
          pending = signature;
        }
        if (
          current.rows.length &&
          identity(current) !== previous &&
          Date.now() - since >= input.settleMs
        ) {
          stable = current;
          break;
        }
        await delay(Math.min(80, input.settleMs), undefined, { signal: driver.signal });
      }
      if (!stable) return finish(waiting ?? (clicks ? 'unconfirmed-transition' : 'no-stable-rows'));
      const ids = identity(stable);
      if (samples.has(ids)) return finish('repeated-page');
      samples.add(ids);
      previous = ids;
      const offset = collected.count;
      const stop = collected.add(stable.rows, 'page');
      pages.push({
        page: pages.length + 1,
        offset,
        added: collected.count - offset,
        matched: stable.rows.length,
      });
      if (stop) return finish(stop);
      if (offset === collected.count) return finish('no-new-rows');
      if (stable.next !== 'ready') return finish('next-' + stable.next);
      if (pages.length >= input.maxPages) return finish('page-limit');
      if (Date.now() + input.settleMs >= deadline) return finish('time-limit');
      if (!stable.ref || JSON.stringify(await read()) !== pending) return finish('page-changed');
      driver.check();
      preparing = true;
      await driver.click(stable.ref, async () => {
        if (JSON.stringify(await read()) !== pending) throw new Error('Page changed before click.');
        preparing = false;
        clicks++;
      });
    }
  } catch (error) {
    driver.signal.throwIfAborted();
    if (driver.navigated()) return finish('navigation');
    if (preparing) return finish('page-changed');
    throw error;
  }
}
