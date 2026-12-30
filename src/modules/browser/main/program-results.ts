import { z } from 'zod';
import { setTimeout as delay } from 'node:timers/promises';
import { timing } from './outcomes';

export const resultName = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/);
export const resultRequest = z.strictObject({
  programId: z.uuid(),
  names: z
    .array(resultName)
    .min(1)
    .max(25)
    .refine((names) => new Set(names).size === names.length, 'Request distinct names.')
    .optional(),
});
export const comparisonOptions = {
  name: resultName,
  fromProgramId: z.uuid().optional(),
  expect: z.enum(['same', 'different', 'contains']),
  ...timing,
};
type Step = { action: string; saveAs?: string; name?: string; fromProgramId?: string };
export function validResults(plan: { programId?: string; steps: Step[] }) {
  const names = new Set<string>();
  for (const step of plan.steps) {
    if (
      step.action === 'compareText' &&
      (!step.fromProgramId || step.fromProgramId === plan.programId) &&
      (!step.name || !names.has(step.name))
    )
      return false;
    if (step.saveAs) {
      if (names.has(step.saveAs)) return false;
      names.add(step.saveAs);
    }
  }
  return true;
}
export const savedRead = z.object({ text: z.string().min(1).max(4000), nextOffset: z.null() });
type Source = { tabId: string; revision: number; index: number };
type Saved = Source & { name: string; text: string; expiresAt: number };
const lifetime = 600_000;
const capacity = 256 * 1024;
export class ProgramResults {
  private records = new Map<string, Map<string, Saved>>();
  private timer?: ReturnType<typeof setTimeout>;
  private remove(test: (entry: Saved) => boolean) {
    for (const [id, group] of this.records) {
      for (const [name, entry] of group) if (test(entry)) group.delete(name);
      if (!group.size) this.records.delete(id);
    }
  }
  private schedule() {
    clearTimeout(this.timer);
    let next = Infinity;
    for (const group of this.records.values())
      for (const entry of group.values()) next = Math.min(next, entry.expiresAt);
    if (Number.isFinite(next))
      this.timer = setTimeout(
        () => {
          this.expire();
          this.schedule();
        },
        Math.max(0, next - Date.now()),
      ).unref();
  }
  private expire() {
    const now = Date.now();
    this.remove((item) => item.expiresAt <= now);
  }
  discard(programId: string) {
    this.records.delete(programId);
    this.schedule();
  }
  clear(tabId?: string) {
    if (tabId) this.remove((item) => item.tabId === tabId);
    else this.records.clear();
    this.schedule();
  }
  save(programId: string, source: Source, name: string, text: string) {
    this.expire();
    const group = this.records.get(programId) ?? new Map<string, Saved>();
    if (group.has(name)) throw new Error('A saved result already exists under this name.');
    let bytes = Buffer.byteLength(text);
    for (const items of this.records.values())
      for (const item of items.values()) bytes += Buffer.byteLength(item.text);
    if (bytes > capacity)
      throw new Error(
        'Saved browser results are full. Clear activity or wait for older results to expire.',
      );
    group.set(name, { ...source, name, text, expiresAt: Date.now() + lifetime });
    this.records.set(programId, group);
    this.schedule();
  }
  read({ programId, names }: z.output<typeof resultRequest>) {
    this.expire();
    const group = this.records.get(programId);
    const results: Saved[] = [];
    const missing: string[] = [];
    for (const name of names ?? group?.keys() ?? []) {
      const entry = group?.get(name);
      if (entry) results.push({ ...entry });
      else missing.push(name);
    }
    return { programId, missing, untrusted: { results } };
  }
  checkBeforeInput(programId: string, steps: readonly Step[], index: number) {
    const future = new Set<string>();
    for (const step of steps.slice(index + 1)) {
      if (step.saveAs) future.add(step.saveAs);
      if (step.action !== 'compareText' || !step.name) continue;
      const owner = step.fromProgramId ?? programId;
      if (owner === programId && future.has(step.name)) continue;
      this.require(owner, step.name);
    }
  }
  require(programId: string, name: string) {
    this.expire();
    const result = this.records.get(programId)?.get(name);
    if (!result)
      throw new Error(
        'Saved text unavailable. Check browser_program_results. Do not replay earlier inputs.',
      );
    return result.text;
  }
}
type Comparison = z.output<z.ZodObject<typeof comparisonOptions>>;
export async function compareText(
  input: Comparison,
  baseline: () => string,
  read: (signal: AbortSignal) => Promise<string>,
  check: () => void,
  signal: AbortSignal,
) {
  const until = Date.now() + input.timeout;
  const cancel = new AbortController();
  const combined = AbortSignal.any([signal, cancel.signal]);
  const timeout = () =>
    new Error('Saved text comparison timed out. Inspect the current value before continuing.');
  const deadline = delay(input.timeout, undefined, { signal: combined });
  let previous: string | undefined;
  let since = 0;
  try {
    baseline();
    do {
      check();
      combined.throwIfAborted();
      const current = await Promise.race([read(combined), deadline]);
      check();
      const saved = baseline();
      const now = Date.now();
      if (current === undefined || now >= until) break;
      if (current !== previous) {
        since = now;
        previous = current;
      }
      const matched =
        input.expect === 'same'
          ? current === saved
          : input.expect === 'different'
            ? current !== saved
            : current.includes(saved);
      if (matched && now - since >= input.stableMs)
        return { name: input.name, matched: true, expect: input.expect };
      await delay(Math.min(80, until - now), undefined, { signal: combined });
    } while (Date.now() < until);
    throw timeout();
  } finally {
    cancel.abort();
    await deadline.catch(() => undefined);
  }
}
