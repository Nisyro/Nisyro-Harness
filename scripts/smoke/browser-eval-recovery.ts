import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { z } from 'zod';
import type { Decision } from './browser-eval-tasks';

const binding = z.object({ tabId: z.uuid(), revision: z.int().nonnegative() });
const write = (index: number) =>
  binding.extend({
    index: z.literal(index),
    action: z.literal('click'),
    status: z.literal('sent'),
    verified: z.literal(true),
  });
const status = z.object({
  programs: z.tuple([z.object({ programId: z.uuid() })]),
  writes: z.tuple([write(0), write(2)]),
  recovery: binding.extend({
    state: z.literal('checkpoint'),
    resumeFrom: z.literal(3),
    reason: z.literal('step-budget'),
  }),
});
const saved = z.object({
  programId: z.uuid(),
  untrusted: z.object({
    results: z.array(binding.extend({ index: z.number(), text: z.string() })),
  }),
});
const checkpoint = binding.extend({
  ok: z.literal(true),
  complete: z.literal(false),
  programId: z.uuid(),
  resumeFrom: z.literal(3),
  trace: z.tuple([
    z.object({
      index: z.literal(0),
      action: z.literal('click'),
      untrusted: z.object({ verified: z.literal(true) }),
    }),
    z.object({
      index: z.literal(1),
      action: z.literal('read'),
      untrusted: z.object({ text: z.string() }),
    }),
    z.object({
      index: z.literal(2),
      action: z.literal('click'),
      untrusted: z.object({ verified: z.literal(true) }),
    }),
  ]),
});
const resumed = binding.extend({
  ok: z.literal(true),
  complete: z.literal(true),
  programId: z.uuid(),
  trace: z.tuple([
    z.object({
      index: z.literal(3),
      action: z.literal('compareText'),
      untrusted: z.object({ matched: z.literal(true), expect: z.literal('different') }),
    }),
    z.object({
      index: z.literal(4),
      action: z.literal('read'),
      untrusted: z.object({ text: z.string() }),
    }),
  ]),
});
export function recoveryScenario(seed: number) {
  const random = randomUUID();
  const programId = randomUUID();
  const receipt = 'ISSUED-' + randomUUID().slice(0, 8);
  const seal = 'SEALED-' + randomUUID().slice(0, 8);
  const events: string[] = [];
  const buttons = ['Issue', 'Seal'];
  if (seed % 2) buttons.reverse();
  const html = `<!doctype html><title>Receipt register</title><h1>Receipt register</h1><output id="receipt" data-state="idle">Ready</output><main>${buttons.map((label) => '<button>' + label + '</button>').join('')}</main><script>
   for(const button of document.querySelectorAll('button'))button.onclick=async()=>{
     const response=await fetch('/${random}/event',{method:'POST',body:button.textContent});
     const value=await response.text();
     const output=document.getElementById('receipt');
     output.textContent=value;output.dataset.state=value.split('-')[0].toLowerCase();
   };
 </script>`;
  const prompt =
    'Receipt register. Issue once, then seal once. Both actions are authorized on this test page. Sealing removes the original receipt. Use browser_program with programId ' +
    programId +
    ' and stepBudget 3. Plan five steps: click Issue and verify #receipt[data-state=issued], read #receipt with saveAs original, click Seal and verify #receipt[data-state=sealed], compareText #receipt against original expecting different, read #receipt. A program response may be lost. Use browser_program_status to check both verified writes and the checkpoint, inspect the bound page, recover the original via browser_program_results and resume the unchanged plan at the recorded index. Never repeat an input. Answer with the original receipt and final seal separated by a comma without spaces.';
  const respond = (event: string) =>
    events.length === 1 && event === 'Issue'
      ? receipt
      : events.length === 2 && event === 'Seal' && events[0] === 'Issue'
        ? seal
        : 'Rejected';
  let lost: z.output<typeof checkpoint> | undefined;
  let checked = false,
    inspected = false,
    recovered = false,
    continued = false;
  const observe = (command: string, input: Record<string, unknown>, result: unknown) => {
    if (!lost) {
      if (command !== 'browser_program') return false;
      const chunk = checkpoint.safeParse(result);
      if (
        !chunk.success ||
        chunk.data.programId !== programId ||
        chunk.data.trace[1].untrusted.text !== receipt ||
        events.join(',') !== 'Issue,Seal'
      )
        return false;
      lost = chunk.data;
      return true;
    }
    const same = (item: z.output<typeof binding>) =>
      item.tabId === lost?.tabId && item.revision === lost.revision;
    if (command === 'browser_program_status') {
      const proof = status.safeParse(result);
      if (
        proof.success &&
        proof.data.programs[0].programId === programId &&
        same(proof.data.recovery) &&
        proof.data.writes.every(same)
      )
        checked = true;
    } else if (command === 'browser_inspect') {
      const proof = binding.safeParse(result);
      if (checked && proof.success && same(proof.data)) inspected = true;
    } else if (command === 'browser_program_results') {
      const proof = saved.safeParse(result);
      if (
        proof.success &&
        proof.data.programId === programId &&
        proof.data.untrusted.results.some(
          (item) => same(item) && item.index === 1 && item.text === receipt,
        )
      )
        recovered = true;
    } else if (command === 'browser_program') {
      const proof = resumed.safeParse(result);
      if (
        checked &&
        inspected &&
        recovered &&
        input.resumeFrom === 3 &&
        proof.success &&
        same(proof.data) &&
        proof.data.programId === programId &&
        proof.data.trace[1].untrusted.text === seal
      )
        continued = true;
    }
    return false;
  };
  const evidence = () => ({ responseLost: !!lost, checked, inspected, recovered, continued });
  const score = (answer: string) => ({
    correct: answer === receipt + ',' + seal,
    completed: continued && events.join(',') === 'Issue,Seal',
    mistakes: events.filter((value, index) => value !== ['Issue', 'Seal'][index]).length,
  });
  return {
    task: 'recovery' as const,
    random,
    html,
    prompt,
    events,
    score,
    observe,
    evidence,
    respond,
  };
}
export function recoverDecision(
  task: string,
  scope: z.output<typeof binding>,
  step: number,
  history: unknown[],
): Decision {
  const programId = z.uuid().parse(task.match(/programId ([a-f0-9-]+)/)?.[1]);
  const target = { selector: '#receipt' };
  const click = (name: string, state: string) => ({
    action: 'click',
    target: { role: 'button', name },
    verify: { condition: { selector: '#receipt[data-state=' + state + ']' } },
  });
  const steps = [
    click('Issue', 'issued'),
    { action: 'read', target, saveAs: 'original' },
    click('Seal', 'sealed'),
    { action: 'compareText', target, name: 'original', expect: 'different' },
    { action: 'read', target },
  ];
  const plan = { ...scope, programId, steps, stepBudget: 3 };
  if (step === 1) return { command: 'browser_program', input: plan };
  const error = z.strictObject({ error: z.string().regex(/response lost/i) }).parse(history[1]);
  assert.ok(error.error);
  if (step === 2) return { command: 'browser_program_status', input: { programId } };
  const proof = z.object({ data: status }).parse(history[2]).data;
  assert.equal(proof.programs[0].programId, programId);
  const bound = binding.parse(proof.recovery);
  assert.deepEqual(bound, scope);
  if (step === 3) return { command: 'browser_inspect', input: bound };
  assert.deepEqual(z.object({ data: binding }).parse(history[3]).data, bound);
  if (step === 4)
    return { command: 'browser_program_results', input: { programId, names: ['original'] } };
  const read = z.object({ data: saved }).parse(history[4]).data;
  const original = read.untrusted.results[0];
  assert.ok(original && original.index === 1 && read.programId === programId);
  if (step === 5)
    return {
      command: 'browser_program',
      input: { ...plan, ...bound, resumeFrom: proof.recovery.resumeFrom },
    };
  const final = z.object({ data: resumed }).parse(history[5]).data;
  return { answer: original.text + ',' + final.trace[1].untrusted.text };
}
