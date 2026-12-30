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

it('restores the nested opener chain across checkpoints and consumes only verified returns', () => {
  const ledger = new ProgramLedger(() => {});
  const signal = new AbortController().signal;
  const initial = { ...plan, steps: Array.from({ length: 5 }, () => ({ action: 'click' })) };
  const run = ledger.start(initial, signal);
  expect(() => run.opener()).toThrow(/No verified opener/);
  const first = crypto.randomUUID(),
    second = crypto.randomUUID();
  run.advance(1, first);
  run.advance(3, first);
  run.advance(1, second);
  run.checkpoint();
  const resume = ledger.start({ ...initial, tabId: second, revision: 1, resumeFrom: 3 }, signal);
  expect(resume.opener()).toEqual({ tabId: first, revision: 3 });
  expect(() => resume.advance(1, first, true)).toThrow(/Opener changed/);
  expect(() => resume.advance(plan.revision, plan.tabId, true)).toThrow(/Opener changed/);
  resume.advance(3, first, true);
  expect(resume.opener()).toEqual({ tabId: plan.tabId, revision: plan.revision });
  resume.advance(plan.revision, plan.tabId, true);
  expect(ledger.list()[0]?.status).toBe('complete');
  expect(() => resume.opener()).toThrow(/No verified opener/);
});

it('keeps redacted input attempts across checkpoints and freezes an interrupted write', () => {
  const ledger = new ProgramLedger(() => {});
  const operation = new AbortController();
  const initial = {
    ...plan,
    steps: [
      { action: 'fill', text: 'private value' },
      { action: 'click', target: '#private' },
    ],
  };
  const run = ledger.start(initial, operation.signal);
  run.beforeInput('fill');
  run.beforeInput('fill');
  expect(ledger.writes(run.programId)).toEqual([
    {
      index: 0,
      action: 'fill',
      status: 'pending',
      revision: initial.revision,
      tabId: initial.tabId,
    },
  ]);
  const other = crypto.randomUUID();
  run.advance(3, other);
  run.checkpoint();
  const next = ledger.start(
    { ...initial, programId: run.programId, tabId: other, revision: 3, resumeFrom: 1 },
    operation.signal,
  );
  next.beforeInput('click');
  operation.abort();
  expect(ledger.writes(run.programId, initial.tabId)).toEqual([]);
  const result = ledger.writes(run.programId, other);
  expect(result).toEqual([
    { index: 0, action: 'fill', status: 'sent', revision: initial.revision, tabId: initial.tabId },
    { index: 1, action: 'click', status: 'verify', revision: 3, tabId: other },
  ]);
  expect(JSON.stringify(result)).not.toContain('private');
  result.splice(0, 2);
  expect(ledger.writes(run.programId)).toHaveLength(2);
  expect(() => next.beforeInput('click')).toThrow();
  ledger.clear(other);
  expect(ledger.writes(run.programId)).toEqual([]);
});
