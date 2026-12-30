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
