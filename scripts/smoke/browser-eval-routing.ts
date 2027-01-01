import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Decision } from './browser-eval-tasks';

const option = z.object({
  index: z.int().nonnegative(),
  label: z.string(),
  group: z.string(),
  selected: z.boolean(),
  disabled: z.boolean(),
});
const batch = z.object({
  options: z.array(option),
  total: z.int().nonnegative(),
  nextOffset: z.number().nullable(),
});
const result = z.object({ untrusted: batch });
const targetNames = ['Central', 'Harbor'];
function scoreEvents(events: string[], correct: boolean) {
  const required = ['listed', 'routes', 'notify', 'confirmed', 'save'];
  return {
    correct,
    completed: events.join(',') === required.join(','),
    mistakes: events.filter((event, index) => event !== required[index]).length,
  };
}
export function checkRoutingScore() {
  const valid = ['listed', 'routes', 'notify', 'confirmed', 'save'];
  assert.deepEqual(scoreEvents(valid, true), { correct: true, completed: true, mistakes: 0 });
  assert.equal(scoreEvents(valid, false).correct, false);
  for (const invalid of [
    valid.slice(1),
    valid.slice(0, -1),
    [...valid, 'save'],
    ['listed', 'routes', 'routes', 'notify', 'confirmed', 'save'],
    ['listed', 'routes', 'notify', 'save'],
    ['listed', 'wrong', 'notify', 'confirmed', 'save'],
  ])
    assert.equal(scoreEvents(invalid, true).completed, false);
}
export function routingScenario(seed: number) {
  const random = randomUUID();
  const receipt = randomUUID().slice(0, 8);
  const events: string[] = [];
  const group = seed % 2 ? 'North' : 'South';
  const other = group === 'North' ? 'South' : 'North';
  const count = 52 + (seed % 16);
  const stops = (name: string) =>
    `<optgroup label="${name}"><option value="hub">Central</option><option value="hub">Harbor</option><option value="closed" disabled>Closed</option></optgroup>`;
  const routes =
    stops(other) +
    '<optgroup label="Local">' +
    Array.from(
      { length: count },
      (_, index) =>
        `<option value="${index}" ${index === 0 ? 'selected' : ''}>Station ${index}</option>`,
    ).join('') +
    '</optgroup>' +
    stops(group);
  const expected = [count + 3, count + 4];
  const prompt = `Route planner. Choose only Central and Harbor in the ${group} group. Use browser_options to read every page of #routes before making changes. Replace the entire selection once. Then enable the #notify switch once. Read back the selection with browser_options and selectedOnly:true before clicking #save once. Return the receipt from output without any other text.`;
  const html = `<!doctype html><title>Route planner</title><main><h1>Route planner</h1>
  <select multiple size="6" id="routes" aria-label="Stations">${routes}</select>
  <button id="notify" role="switch" aria-checked="false">Notifications</button>
  <button id="save">Save</button><output hidden></output></main>
  <script>
    const routes=document.querySelector('#routes'),notify=document.querySelector('#notify');
    const valid=()=>Array.from(routes.selectedOptions,o=>o.index).join(',')==='${expected.join(',')}';
    let pending=Promise.resolve();
    const send=body=>pending=pending.then(()=>fetch('/${random}/event',{method:'POST',body})).then(response=>response.text());
    routes.onchange=()=>send(valid()?'routes':'wrong');
    notify.onclick=()=>{const enabled=notify.getAttribute('aria-checked')!=='true';notify.setAttribute('aria-checked',String(enabled));send(enabled?'notify':'disabled')};
    document.querySelector('#save').onclick=async()=>{document.querySelector('output').textContent=await send(valid()&&notify.getAttribute('aria-checked')==='true'?'save':'invalid');document.querySelector('output').hidden=false};
  </script>`;
  const respond = (event: string) =>
    event === 'save' && scoreEvents(events, true).completed ? receipt : 'Rejected';
  const listed = new Set<number>();
  const observe = (command: string, input: Record<string, unknown>, data: unknown) => {
    if (command !== 'browser_options') return false;
    const read = result.safeParse(data);
    if (!read.success) return false;
    const { options, total, nextOffset } = read.data.untrusted;
    if (input.selectedOnly === true) {
      if (
        total === 2 &&
        nextOffset === null &&
        options.length === 2 &&
        options.every(
          (entry, index) =>
            entry.selected &&
            entry.group === group &&
            entry.label === targetNames[index] &&
            entry.index === expected[index],
        ) &&
        events.join(',') === 'listed,routes,notify'
      )
        events.push('confirmed');
    } else if (!events.length && total === count + 6) {
      for (const entry of options) listed.add(entry.index);
      if (listed.size === total) events.push('listed');
    }
    return false;
  };
  return {
    task: 'routing' as const,
    random,
    prompt,
    html,
    events,
    respond,
    observe,
    score: (answer: string) => scoreEvents(events, answer === receipt),
  };
}
export function routingDecision(
  prompt: string,
  binding: { tabId: string; revision: number },
  step: number,
  last: unknown,
): Decision {
  if (last && typeof last === 'object' && 'error' in last)
    throw new Error('routing step ' + step + ' ' + String(last.error));
  const group = /in the (North|South) group/.exec(prompt)?.[1];
  assert.ok(group);
  const options = (offset: number, selectedOnly = false) => ({
    command: 'browser_options',
    input: { ...binding, selector: '#routes', offset, limit: 50, selectedOnly },
  });
  if (step === 1) return options(0);
  if (step === 2 || step === 3 || step === 6) {
    const page = z.object({ data: result }).parse(last).data.untrusted;
    if (page.nextOffset !== null) return options(page.nextOffset);
    const matches = page.options.filter((item) => item.group === group && !item.disabled);
    assert.deepEqual(
      matches.map((item) => item.label),
      targetNames,
    );
    if (step === 6) {
      assert.equal(page.total, 2);
      assert.ok(matches.every((item) => item.selected));
      return {
        command: 'browser_act',
        input: {
          ...binding,
          action: 'click',
          selector: '#save',
          verify: { condition: { selector: 'output', state: 'visible' }, timeout: 2500 },
        },
      };
    }
    return {
      command: 'browser_act',
      input: {
        ...binding,
        action: 'select',
        selector: '#routes',
        value: matches.map(({ label, group }) => ({ label, group })),
      },
    };
  }
  if (step === 4)
    return {
      command: 'browser_act',
      input: { ...binding, action: 'check', selector: '#notify', checked: true },
    };
  if (step === 5) return options(0, true);
  if (step === 7) return { command: 'browser_text', input: { ...binding, selector: 'output' } };
  return {
    answer: z.object({ data: z.object({ untrusted: z.object({ text: z.string() }) }) }).parse(last)
      .data.untrusted.text,
  };
}
