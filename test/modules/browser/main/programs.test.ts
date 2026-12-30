import { it, expect } from 'vitest';
import { ProgramLedger } from '../../../../src/modules/browser/main/programs';
const plan = {
  programId: crypto.randomUUID(),
  tabId: crypto.randomUUID(),
  revision: 2,
  steps: [{ action: 'fill', text: 'private' }, { action: 'click' }],
};
it('restores the exact cursor after an interruption without retaining typed values', () => {
  const ledger = new ProgramLedger(() => {});
  const controller = new AbortController();
  const run = ledger.start(plan, controller.signal);
  run.beforeInput();
  run.advance();
  controller.abort();
  expect(ledger.current).toBeUndefined();
  expect(ledger.list()[0]).toMatchObject({ status: 'interrupted', nextStep: 1 });
  expect(JSON.stringify(ledger.list())).not.toContain('private');
  const resume = ledger.start({ ...plan, resumeFrom: 1 }, new AbortController().signal);
  expect(resume.from).toBe(1);
  resume.advance();
  expect(ledger.list()[0]?.status).toBe('complete');
});
it('rejects automatic replay after an interrupted write and forgets closed tabs', () => {
  const ledger = new ProgramLedger(() => {});
  const controller = new AbortController();
  const run = ledger.start(plan, controller.signal);
  run.beforeInput();
  controller.abort();
  expect(ledger.list()[0]?.status).toBe('verify');
  expect(() => ledger.start({ ...plan, resumeFrom: 0 }, new AbortController().signal)).toThrow(
    'uncertain',
  );
  ledger.clear(plan.tabId);
  expect(ledger.list()).toEqual([]);
  expect(() => ledger.start({ ...plan, resumeFrom: 0 }, new AbortController().signal)).toThrow(
    'No matching',
  );
});

it('binds a checkpoint to the verified destination without changing the plan identity', () => {
  const ledger = new ProgramLedger(() => {});
  const signal = new AbortController().signal;
  const run = ledger.start(plan, signal);
  run.beforeInput();
  run.advance(3);
  run.checkpoint();
  expect(ledger.list()[0]).toMatchObject({ nextStep: 1, revision: 3, status: 'checkpoint' });
  const resume = { ...plan, resumeFrom: 1 };
  expect(() => ledger.start(resume, signal)).toThrow(/revision/);
  expect(() => ledger.start({ ...resume, revision: 4 }, signal)).toThrow(/revision/);
  expect(() =>
    ledger.start({ ...resume, revision: 3, steps: [{ action: 'click' }] }, signal),
  ).toThrow(/another plan/);
  const continued = ledger.start({ ...resume, revision: 3 }, signal);
  expect(continued.from).toBe(1);
  continued.advance();
  expect(ledger.list()[0]).toMatchObject({ nextStep: 2, revision: 3, status: 'complete' });
});

it('moves the checkpoint to the verified child and rejects any other tab even at the same revision', () => {
  const ledger = new ProgramLedger(() => {});
  const signal = new AbortController().signal;
  const child = crypto.randomUUID();
  const run = ledger.start(plan, signal);
  run.beforeInput();
  run.advance(plan.revision, child);
  run.checkpoint();
  const resume = { ...plan, resumeFrom: 1 };
  expect(() => ledger.start(resume, signal)).toThrow(/tab/);
  expect(() => ledger.start({ ...resume, tabId: crypto.randomUUID() }, signal)).toThrow(/tab/);
  ledger.clear(plan.tabId);
  expect(ledger.list(child)[0]).toMatchObject({ tabId: child, nextStep: 1, status: 'checkpoint' });
  ledger.start({ ...resume, tabId: child }, signal).advance();
  expect(ledger.list(child)[0]?.status).toBe('complete');
  ledger.clear(child);
  expect(ledger.list()).toEqual([]);
});
