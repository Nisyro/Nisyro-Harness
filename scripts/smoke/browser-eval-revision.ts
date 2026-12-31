import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Decision } from './browser-eval-tasks';

const listing = z.object({
  untrusted: z.object({
    frames: z.array(
      z.object({
        frameId: z.string(),
        origin: z.string(),
        title: z.string(),
        exposed: z.boolean(),
      }),
    ),
  }),
});
const frameResult = z.object({ frameId: z.string(), untrusted: z.object({ value: z.string() }) });
const saved = z.object({
  ok: z.literal(true),
  complete: z.literal(true),
  trace: z.array(
    z.object({ untrusted: z.object({ frameId: z.string(), verified: z.boolean().optional() }) }),
  ),
});
const sequence = ['review', 'edit', 'save'];
function grade(
  events: string[],
  inspected: boolean,
  read: boolean,
  guarded: boolean,
  correct: boolean,
) {
  return {
    correct,
    completed: inspected && read && guarded && events.join(',') === sequence.join(','),
    mistakes: events.filter((event, index) => event !== sequence[index]).length,
  };
}
export function checkRevisionScore() {
  assert.deepEqual(grade(sequence, true, true, true, true), {
    correct: true,
    completed: true,
    mistakes: 0,
  });
  for (const events of [
    ['review', 'save'],
    ['review', 'edit', 'save', 'save'],
    ['wrong', 'review', 'edit', 'save'],
    ['review', 'edit', 'edit', 'save'],
    ['review', 'save', 'edit'],
  ])
    assert.equal(grade(events, true, true, true, true).completed, false);
  for (const index of [0, 1, 2])
    assert.equal(grade(sequence, index !== 0, index !== 1, index !== 2, true).completed, false);
  assert.equal(grade(sequence, true, true, true, false).correct, false);
}
export function revisionScenario(seed: number) {
  const random = randomUUID();
  const receiptCode = 'DONE-' + randomUUID().slice(0, 8);
  const id = 'N' + (100 + (seed % 800));
  const prefix = 'Review-' + randomUUID().slice(0, 6);
  const note = 'Approved-' + randomUUID().slice(0, 6);
  const events: string[] = [];
  let current: string | undefined;
  let inspected = false,
    read = false,
    guarded = false;
  const order = seed % 2 ? ['Archived', 'Current'] : ['Current', 'Archived'];
  const html = `<!doctype html><title>Order desk</title><output>DONE-expired</output><main>${order.map((label) => `<iframe width="750" height="240" title="${label} orders" src="FRAME_ORIGIN/${random}/${label}"></iframe>`).join('')}</main>`;
  const prompt = `Order desk. In the exposed Current orders frame from frameOrigin, locate the Open article with exact strong text ${id}. Ignore Archived rows and longer identifiers. Use browser_frame_read list to confirm the frame. Click Review once on that row. The list will rebuild and reset its Note. Read this row's current Note using browser_frame_read action selection after review. Keep that full new value and append a space followed by ${note} using a single edit. Save only this row once in browser_program with a frameAct click protected by requireForm checking the full new Note and verify the new DONE- output. Return only the new receipt. Never edit or submit any other order.`;
  const frameHtml = (
    label: 'Archived' | 'Current',
  ) => `<!doctype html><title>${label} orders</title><main></main><output>Pending</output><script>
  const rows=[['${id}','Open'],['${id}','Archived'],['${id}0','Open']];
  if(${seed % 3}===1)rows.push(rows.shift());if(${seed % 3}===2)rows.reverse();
  const root=document.querySelector('main'),result=document.querySelector('output');let reviewed=false,pending=Promise.resolve();
  const send=body=>pending=pending.then(()=>fetch('/${random}/event',{method:'POST',body})).then(response=>response.text());
  function render(){root.replaceChildren();for(const [id,status] of rows){
    const active=id==='${id}'&&status==='Open'&&'${label}'==='Current';
    const row=document.createElement('article');row.innerHTML='<strong>'+id+'</strong> <span>'+status+'</span> <input aria-label="Note"> <button>Review</button> <button>Save</button>';root.append(row);
    const input=row.querySelector('input');input.value=reviewed&&active?'${prefix}':'Draft';
    const [review,save]=row.querySelectorAll('button');
    review.onclick=async()=>{const answer=await send(active&&!reviewed?'review':'wrong');if(answer!=='Ready')return;reviewed=true;rows.push(rows.shift());render();result.textContent='Ready'};
    input.oninput=()=>send(active&&reviewed&&input.value==='${prefix} ${note}'?'edit':'wrong');
    save.onclick=async()=>{result.textContent=await send(active&&reviewed&&input.value==='${prefix} ${note}'?'save':'wrong')};
  }}render();</script>`;
  const receipt = (event: string) =>
    event === 'review' && events.join(',') === 'review'
      ? 'Ready'
      : event === 'save' && events.join(',') === sequence.join(',')
        ? receiptCode
        : 'Rejected';
  const observe = (command: string, input: Record<string, unknown>, result: unknown) => {
    if (command === 'browser_frame_read' && input.action === 'list') {
      const list = listing.safeParse(result);
      const matches = list.success
        ? list.data.untrusted.frames.filter(
            (item) => item.exposed && item.title === 'Current orders',
          )
        : [];
      if (matches.length === 1) {
        current = matches[0]!.frameId;
        if (!events.length) inspected = true;
      }
    }
    if (
      command === 'browser_frame_read' &&
      input.action === 'selection' &&
      current &&
      events.join(',') === 'review'
    ) {
      const selection = frameResult.safeParse(result);
      if (
        selection.success &&
        selection.data.frameId === current &&
        selection.data.untrusted.value === prefix
      )
        read = true;
    }
    if (
      command === 'browser_program' &&
      current &&
      read &&
      events.join(',') === sequence.join(',')
    ) {
      const program = saved.safeParse(result);
      if (program.success && Array.isArray(input.steps)) {
        const step = z.object({
          action: z.literal('frameAct'),
          frameId: z.literal(current),
          request: z.object({
            action: z.literal('click'),
            requireForm: z.array(z.object({ expected: z.unknown() })),
          }),
        });
        for (const [index, action] of input.steps.entries()) {
          const parsed = step.safeParse(action);
          const outcome = program.data.trace[index]?.untrusted;
          if (
            parsed.success &&
            outcome?.frameId === current &&
            outcome.verified &&
            parsed.data.request.requireForm.some(
              (field) =>
                z.object({ value: z.literal(prefix + ' ' + note) }).safeParse(field.expected)
                  .success,
            )
          )
            guarded = true;
        }
      }
    }
    return false;
  };
  return {
    task: 'revision' as const,
    random,
    html,
    frameHtml,
    events,
    receipt,
    prompt,
    observe,
    score: (answer: string) => grade(events, inspected, read, guarded, answer === receiptCode),
  };
}
export function revisionDecision(
  prompt: string,
  origin: string,
  binding: { tabId: string; revision: number },
  step: number,
  latest: unknown,
): Decision {
  const read = (request: object): Decision => ({
    command: 'browser_frame_read',
    input: { ...binding, ...request },
  });
  if (step === 1) return read({ action: 'list' });
  const id = /strong text (N\d+)/.exec(prompt)?.[1];
  const suffix = /followed by (Approved-\w+)/.exec(prompt)?.[1];
  assert.ok(id && suffix);
  const within = {
    selector: 'article',
    has: { selector: 'strong', text: id },
    hasNotText: 'Archived',
  };
  const target = { role: 'textbox', name: 'Note', within };
  const data = z.object({ data: z.unknown() }).parse(latest).data;
  if (step === 2) {
    const frame = listing
      .parse(data)
      .untrusted.frames.find(
        (item) => item.origin === origin && item.title === 'Current orders' && item.exposed,
      );
    assert.ok(frame);
    return read({ frameId: frame.frameId, action: 'locate', ...within });
  }
  if (step === 3) {
    const { frameId } = z
      .object({ frameId: z.string(), untrusted: z.object({ total: z.literal(1) }) })
      .parse(data);
    return {
      command: 'browser_frame_act',
      input: {
        ...binding,
        frameId,
        action: 'click',
        target: { role: 'button', name: 'Review', within },
        verify: { condition: { selector: 'output', text: 'Ready' } },
      },
    };
  }
  if (step === 4) {
    const { frameId } = z.object({ frameId: z.string(), verified: z.literal(true) }).parse(data);
    return read({ frameId, action: 'selection', target });
  }
  if (step === 5) {
    const {
      frameId,
      untrusted: { value },
    } = frameResult.parse(data);
    assert.ok(value.startsWith('Review-'));
    const text = value + ' ' + suffix;
    const act = (request: object) => ({ action: 'frameAct', frameId, request });
    return {
      command: 'browser_program',
      input: {
        ...binding,
        steps: [
          act({ action: 'fill', target, text }),
          act({
            action: 'click',
            target: { role: 'button', name: 'Save', within },
            requireForm: [{ target, expected: { value: text } }],
            verify: { condition: { selector: 'output', text: 'DONE-' } },
          }),
        ],
      },
    };
  }
  if (step === 6) {
    const frameId = saved.parse(data).trace.at(-1)!.untrusted.frameId;
    return read({ frameId, action: 'text', selector: 'output' });
  }
  return {
    answer: z.object({ untrusted: z.object({ text: z.string() }) }).parse(data).untrusted.text,
  };
}
