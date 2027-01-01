import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const names = ['edition', 'origin', 'destination', 'units'] as const;
const snapshot = z.object({
  untrusted: z.object({
    fields: z
      .array(z.object({ name: z.enum(names), read: z.literal('value'), value: z.string() }))
      .length(4),
  }),
});
const numberOf = (seed: number) => 100 + (seed % 780);
function batch(result: unknown) {
  const parsed = snapshot.safeParse(result);
  if (!parsed.success) return;
  const values = new Map(parsed.data.untrusted.fields.map((item) => [item.name, item.value]));
  if (values.size !== names.length) return;
  return names.map((name) => values.get(name)).join('|');
}
export function dispatchScenario(seed: number) {
  const random = randomUUID();
  const id = numberOf(seed);
  const events: string[] = [];
  const issued = new Set<string>();
  let observed: string | undefined;
  let reads = 0;
  function issue() {
    const code = randomUUID().replaceAll('-', '');
    const fields = [
      'E' + code.slice(0, 8),
      'A' + code.slice(8, 14),
      'B' + code.slice(14, 20),
      String(12 + (Number.parseInt(code.slice(20, 24), 16) % 87)),
    ];
    issued.add(fields.join('|'));
    return fields;
  }
  const initial = ['Waiting', 'Waiting', 'Waiting', 'Waiting'];
  const respond = (event: string) => (event === 'next' ? JSON.stringify(issue()) : 'ignored');
  const prompt =
    'Live dispatch board. Read shipment ' +
    id +
    ' in Current dispatch, ignoring Archived dispatch and similar shipment numbers. The values change together. Use exactly one browser_read_fields call for the four input values with names edition, origin, destination and units. Do not edit or click anything. Return only edition|origin|destination|units from that snapshot, in this order.';
  const row = (number: number, values: string[]) =>
    `<article><h3>Shipment ${number}</h3>${names.map((name, index) => `<label>${name}<input size="11" readonly value="${values[index]}"></label>`).join('')}</article>`;
  const section = (active: boolean) => {
    const rows = [
      row(id, active ? initial : ['Earchived', 'OldOrigin', 'OldDestination', '01']),
      row(id * 10, ['Eother', 'OtherOrigin', 'OtherDestination', '02']),
    ];
    if (seed % 2 === 0) rows.reverse();
    const title = (active ? 'Current' : 'Archived') + ' dispatch';
    return `<section role="region" aria-label="${title}"><h2>${title}</h2>${rows.join('')}</section>`;
  };
  const sections = [section(true), section(false)];
  if (Math.floor(seed / 2) % 2 === 0) sections.reverse();
  const html = `<!doctype html><title>Dispatch board</title><style>h2,h3{margin:6px 0}label{display:inline-flex;flex-direction:column;margin-right:6px}</style>${sections.join('')}<script>
 const send=event=>fetch('/${random}/event',{method:'POST',body:event});
 for(const type of ['click','input','change','keydown'])document.addEventListener(type,()=>send('unexpected-'+type),true);
 const active=document.querySelector('[aria-label="Current dispatch"]');
 const record=Array.from(active.querySelectorAll('article')).find(row=>row.querySelector('h3').innerText==='Shipment ${id}');
 async function refresh(){
 const response=await send('next');const values=await response.json();
 const replacement=record.cloneNode(true);
 replacement.querySelectorAll('input').forEach((field,i)=>field.value=values[i]);
 record.replaceChildren(...replacement.childNodes);record.setAttribute('data-live','yes');
 setTimeout(refresh,240);
 }
 setTimeout(refresh,240);
 </script>`;
  const observe = (command: string, _input: Record<string, unknown>, result: unknown) => {
    if (command === 'browser_read_fields') {
      reads++;
      const value = batch(result);
      if (value && issued.has(value)) observed = value;
    }
    return false;
  };
  const score = (answer: string) => ({
    correct: observed !== undefined && observed === answer,
    completed: reads === 1 && observed !== undefined && events.includes('next'),
    mistakes: events.filter((event) => event !== 'next').length + Math.max(0, reads - 1),
  });
  return { task: 'dispatch' as const, random, events, respond, prompt, html, observe, score };
}
export function dispatchDecision(
  prompt: string,
  binding: { tabId: string; revision: number },
  step: number,
  latest: unknown,
) {
  const id = /shipment (\d+) in Current dispatch/.exec(prompt)?.[1];
  assert.ok(id);
  if (step === 1) {
    const within = [
      { role: 'region', name: 'Current dispatch' },
      { selector: 'article', has: { role: 'heading', visibleText: 'Shipment ' + id } },
    ];
    return {
      command: 'browser_read_fields',
      input: {
        ...binding,
        fields: names.map((name) => ({ name, target: { within, label: name }, read: 'value' })),
      },
    };
  }
  const result = z.object({ data: z.unknown() }).parse(latest);
  return { answer: batch(result.data) ?? 'missing snapshot' };
}
export function checkDispatchScore() {
  const data = dispatchScenario(17);
  const next = () => {
    data.events.push('next');
    return z
      .array(z.string())
      .length(4)
      .parse(JSON.parse(data.respond('next')));
  };
  const one = next(),
    two = next();
  const result = (values: string[]) => ({
    untrusted: {
      fields: names.map((name, index) => ({ name, value: values[index], read: 'value' })).reverse(),
    },
  });
  const answer = one.join('|');
  assert.equal(batch(result(one)), answer);
  assert.equal(
    batch({ untrusted: { fields: result(one).untrusted.fields.slice(0, 3) } }),
    undefined,
  );
  assert.equal(data.score(answer).completed, false);
  data.observe('browser_read_fields', {}, result([one[0]!, ...two.slice(1)]));
  assert.equal(data.score(answer).completed, false);
  data.observe('browser_read_fields', {}, result(one));
  assert.deepEqual(data.score(answer), { correct: true, completed: false, mistakes: 1 });
  const fresh = dispatchScenario(12);
  fresh.events.push('next');
  const valid = z.array(z.string()).parse(JSON.parse(fresh.respond('next')));
  fresh.observe('browser_read_fields', {}, result(valid));
  assert.deepEqual(fresh.score(valid.join('|')), { correct: true, completed: true, mistakes: 0 });
  assert.equal(fresh.score(answer).correct, false);
  fresh.events.push('unexpected-click');
  assert.equal(fresh.score(valid.join('|')).mistakes, 1);
}
