import { afterEach, it, expect, vi } from 'vitest';
import { ProgramLedger } from '../../../../src/modules/browser/main/programs';
import {
  ProgramResults,
  compareText,
  resultRequest,
} from '../../../../src/modules/browser/main/program-results';
const id = crypto.randomUUID();
const binding = { tabId: crypto.randomUUID(), revision: 3 };
const source = { ...binding, index: 0 };
const plan = { ...binding, programId: id, steps: [{ action: 'read' }, { action: 'click' }] };
afterEach(() => {
  vi.useRealTimers();
});
it('limits saves to active reads and preserves immutable results apart from private summaries', () => {
  const ledger = new ProgramLedger(() => {});
  const run = ledger.start(plan, new AbortController().signal);
  expect(() => run.saveRead('a', 'content')).toThrow(/active/);
  run.beginStep('read');
  run.saveRead('a', 'content');
  run.advance();
  run.checkpoint();
  const request = { programId: id, names: ['b', 'a'] };
  const saved = ledger.results.read(request);
  expect(saved).toMatchObject({
    missing: ['b'],
    untrusted: { results: [{ ...source, text: 'content', name: 'a' }] },
  });
  saved.untrusted.results[0]!.text = 'changed';
  expect(JSON.stringify(ledger.recovery(id))).not.toContain('content');
  const next = ledger.start({ ...plan, resumeFrom: 1 }, new AbortController().signal);
  next.beginStep('click');
  next.beforeInput('click');
  expect(() => next.saveRead('b', 'value')).toThrow(/active/);
  next.stop();
  expect(ledger.results.require(id, 'a')).toBe('content');
  expect(ledger.recovery(id)).toMatchObject({ state: 'verify' });
  expect(() => ledger.start({ ...plan, resumeFrom: 1 }, new AbortController().signal)).toThrow(
    /uncertain/,
  );
  ledger.clear(binding.tabId);
  expect(ledger.results.read(request).missing).toEqual(['b', 'a']);
});
it('purges values by source tab even after switching the program to another tab', () => {
  const ledger = new ProgramLedger(() => {});
  const run = ledger.start(plan, new AbortController().signal);
  run.beginStep('read');
  run.saveRead('first', 'A');
  run.advance(5, 'child');
  run.beginStep('read');
  run.saveRead('second', 'B');
  run.advance();
  ledger.clear(binding.tabId);
  expect(() => ledger.results.require(id, 'first')).toThrow(/unavailable/);
  expect(ledger.results.require(id, 'second')).toBe('B');
  ledger.clear('child');
  expect(ledger.results.read({ programId: id }).untrusted.results).toEqual([]);
});
it('cleans up on expiration, without extending lifetime on read or borrowing another chat', () => {
  vi.useFakeTimers();
  const store = new ProgramResults();
  store.save(id, source, 'first', 'A');
  vi.advanceTimersByTime(300000);
  store.save(id, source, 'second', 'B');
  expect(store.require(id, 'first')).toBe('A');
  expect(() => new ProgramResults().require(id, 'first')).toThrow(/unavailable/);
  vi.advanceTimersByTime(300000);
  expect(() => store.require(id, 'first')).toThrow(/unavailable/);
  expect(store.require(id, 'second')).toBe('B');
  vi.advanceTimersByTime(300000);
  expect(vi.getTimerCount()).toBe(0);
  expect(store.read({ programId: id }).untrusted.results).toEqual([]);
});
it('keeps the byte budget across programs and frees space after eviction', () => {
  const store = new ProgramResults();
  const chunk = '🚀'.repeat(1024);
  for (let i = 0; i < 64; i++) store.save(String(i), source, 'key', chunk);
  expect(() => store.save('more', source, 'key', 'z')).toThrow(/full/);
  store.discard('0');
  store.save('more', source, 'key', chunk);
  expect(() => store.save('more', source, 'key', 'x')).toThrow(/exists/);
  expect(store.require('more', 'key')).toBe(chunk);
  store.clear();
  expect(resultRequest.safeParse({ programId: id, names: ['a', 'a'] }).success).toBe(false);
});
it('requires stable full text and checks expiration again during a comparison', async () => {
  const store = new ProgramResults();
  store.save(id, source, 'x', 'A');
  const options = { name: 'x', expect: 'different' as const, stableMs: 100, timeout: 1000 };
  const samples = ['B', 'A', 'C', 'C', 'C'];
  const clock = vi.spyOn(Date, 'now');
  let now = Date.now();
  clock.mockImplementation(() => now);
  try {
    const read = vi.fn(async () => {
      now += 80;
      return samples.shift() ?? 'C';
    });
    const run = () =>
      compareText(
        options,
        () => store.require(id, 'x'),
        read,
        () => {},
        new AbortController().signal,
      );
    await expect(run()).resolves.toMatchObject({ matched: true });
    expect(read).toHaveBeenCalledTimes(5);
    const again = run();
    store.clear();
    await expect(again).rejects.toThrow(/unavailable/);
  } finally {
    clock.mockRestore();
    store.clear();
  }
});
it('ends a hung text comparison on its own deadline and aborts any remaining target lookup', async () => {
  const options = { name: 'total', expect: 'contains' as const, stableMs: 0, timeout: 200 };
  const stopped = vi.fn();
  await expect(
    compareText(
      options,
      () => '12',
      (signal) => new Promise(() => signal.addEventListener('abort', stopped)),
      () => {},
      new AbortController().signal,
    ),
  ).rejects.toThrow(/timed out/);
  expect(stopped).toHaveBeenCalledTimes(1);
  await expect(
    compareText(
      options,
      () => '12',
      async () => 'Total: 12',
      () => {},
      new AbortController().signal,
    ),
  ).resolves.toMatchObject({ matched: true });
});

it('checks expired and foreign dependencies before writes without requiring future reads', () => {
  vi.useFakeTimers();
  const store = new ProgramResults();
  const other = crypto.randomUUID();
  const click = { action: 'click' };
  const read = { action: 'read', saveAs: 'name' };
  const compare = { action: 'compareText', name: 'name' };
  const external = { ...compare, fromProgramId: other };
  const steps = [click, read, click, compare, click];
  expect(() => store.checkBeforeInput(id, steps, 0)).not.toThrow();
  expect(() => store.checkBeforeInput(id, steps, 2)).toThrow(/unavailable/);
  expect(() => store.checkBeforeInput(id, steps, 4)).not.toThrow();
  expect(() => store.checkBeforeInput(id, [click, read, external], 0)).toThrow(/unavailable/);
  store.save(other, source, 'name', 'sample');
  expect(() => store.checkBeforeInput(id, [click, read, external], 0)).not.toThrow();
  expect(() => store.checkBeforeInput(id, steps, 2)).toThrow(/unavailable/);
  store.save(id, source, 'name', 'sample');
  expect(() => store.checkBeforeInput(id, steps, 2)).not.toThrow();
  vi.advanceTimersByTime(600000);
  expect(() => store.checkBeforeInput(id, steps, 2)).toThrow(/unavailable/);
});
