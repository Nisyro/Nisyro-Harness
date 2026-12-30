import { it, expect } from 'vitest';
import { ProgramLedger } from '../../../../src/modules/browser/main/programs';
const plan = () => ({
  programId: crypto.randomUUID(),
  tabId: crypto.randomUUID(),
  revision: 3,
  steps: [
    { action: 'fill', text: 'never log this' },
    { action: 'click', selector: '#private' },
    { action: 'read' },
  ],
});
const signal = () => new AbortController().signal;
it('preserves step provenance across tab changes and replaces only the interrupted read on resume', () => {
  const ledger = new ProgramLedger(() => {});
  const original = plan();
  const next = crypto.randomUUID();
  const first = ledger.start(original, signal());
  first.beginStep('fill');
  first.advance(original.revision, original.tabId, false, false, true);
  first.beginStep('click');
  first.beforeInput('click');
  first.advance(8, next);
  first.checkpoint('cross-origin');
  const checkpoint = ledger.recovery(original.programId);
  expect(checkpoint).toMatchObject({
    state: 'checkpoint',
    reason: 'cross-origin',
    tabId: next,
    revision: 8,
    resumeFrom: 2,
    steps: [
      { index: 0, status: 'skipped' },
      { index: 1, status: 'ok', tabId: original.tabId, destination: { tabId: next, revision: 8 } },
    ],
  });
  expect(JSON.stringify(checkpoint)).not.toMatch(/never log this|private/);
  expect(ledger.recovery(original.programId, original.tabId)).toEqual({ state: 'unknown' });
  if (!('steps' in checkpoint) || !checkpoint.steps[1]?.destination)
    throw new Error('Missing navigation evidence.');
  checkpoint.steps[1].destination.tabId = 'mutated';
  const resume = { ...original, tabId: next, revision: 8, resumeFrom: 2 };
  const controller = new AbortController();
  const second = ledger.start(resume, controller.signal);
  second.beginStep('read');
  controller.abort();
  expect(ledger.recovery(original.programId)).toMatchObject({
    state: 'interrupted',
    resumeFrom: 2,
    steps: [{ status: 'skipped' }, { destination: { tabId: next } }, { status: 'interrupted' }],
  });
  const third = ledger.start(resume, signal());
  third.beginStep('read');
  third.advance();
  const completed = ledger.recovery(original.programId);
  expect(completed).toMatchObject({
    state: 'complete',
    steps: [{ status: 'skipped' }, { status: 'ok' }, { status: 'ok' }],
  });
  expect(completed).not.toHaveProperty('resumeFrom');
  expect(completed).not.toHaveProperty('reason');
  expect(ledger.writes(original.programId)).toHaveLength(1);
});
it('never offers an uncertain write as a restart point', () => {
  const ledger = new ProgramLedger(() => {});
  const original = plan();
  const controller = new AbortController();
  const run = ledger.start(original, controller.signal);
  run.beginStep('fill');
  run.beforeInput('fill');
  controller.abort();
  const recovery = ledger.recovery(original.programId);
  expect(recovery).toMatchObject({ state: 'verify', steps: [{ status: 'verify' }] });
  expect(recovery).not.toHaveProperty('resumeFrom');
  expect(() => ledger.start({ ...original, resumeFrom: 0 }, signal())).toThrow(/uncertain/);
});
it('rejects recently discarded program IDs even without a resume index', () => {
  const ledger = new ProgramLedger(() => {});
  const original = plan();
  ledger.start(original, signal()).stop();
  ledger.clear(original.tabId);
  expect(ledger.recovery(original.programId)).toEqual({ state: 'expired' });
  expect(() => ledger.start(original, signal())).toThrow(/expired/);
  const evicted = plan();
  ledger.start(evicted, signal()).stop();
  for (let i = 0; i < 100; i++) ledger.start(plan(), signal()).stop();
  expect(ledger.list()).toHaveLength(100);
  expect(() => ledger.start(evicted, signal())).toThrow(/expired/);
  expect(ledger.writes(evicted.programId)).toEqual([]);
  ledger.clear();
  expect(ledger.recovery(original.programId)).toEqual({ state: 'unknown' });
});
