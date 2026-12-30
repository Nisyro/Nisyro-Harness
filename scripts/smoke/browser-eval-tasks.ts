import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { z } from 'zod';
import assert from 'node:assert/strict';

export const decision = z.union([
  z.strictObject({ command: z.string().max(80), input: z.record(z.string(), z.unknown()) }),
  z.strictObject({ answer: z.string().trim().max(250) }),
]);
export type Decision = z.output<typeof decision>;
export const messageContent = z.union([
  z.string(),
  z.tuple([
    z.object({ type: z.literal('text'), text: z.string() }),
    z.object({
      type: z.literal('image_url'),
      image_url: z.object({ url: z.string().startsWith('data:image/jpeg;base64,') }),
    }),
  ]),
]);
export type Message = {
  role: 'system' | 'user' | 'assistant';
  content: z.output<typeof messageContent>;
};
export const allowed = [
  'help',
  'browser_inspect',
  'browser_text',
  'browser_outline',
  'browser_locate',
  'browser_context',
  'browser_rows',
  'browser_datasets',
  'browser_form',
  'browser_selection',
  'browser_wait',
  'browser_program',
  'browser_act',
  'browser_paginate',
  'browser_collect',
  'browser_scroll',
  'browser_scroll_context',
  'browser_probe',
  'browser_outcome',
  'browser_frame_read',
  'browser_frame_act',
  'browser_changes',
  'browser_program_status',
];
const reply = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().max(16000) }) })).min(1),
});
export async function decide(
  endpoint: string,
  model: string,
  messages: Message[],
  signal: AbortSignal,
) {
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, temperature: 0, stream: false }),
    signal,
  });
  if (!response.ok) throw new Error('Model returned HTTP ' + response.status);
  const content = reply.parse(await response.json()).choices[0]!.message.content;
  return decision.parse(JSON.parse(content));
}
export function endpoint(value: string | undefined) {
  if (!value) throw new Error('Set NISYRO_BROWSER_EVAL_URL to a local chat completions endpoint.');
  const url = new URL(value);
  if (
    url.protocol !== 'http:' ||
    !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !url.pathname.endsWith('/chat/completions')
  )
    throw new Error(
      'Use an HTTP loopback chat completions endpoint without credentials or query parameters.',
    );
  return url.href;
}
export const tasks = ['forms', 'pages', 'list', 'editor', 'canvas'] as const;
export type Task = (typeof tasks)[number];
export function scenario(task: Task, seed: number) {
  const random = randomUUID();
  const city = ['Oslo', 'Austin', 'Lyon', 'Kyoto'][seed % 4]!;
  if (task === 'editor' || task === 'canvas') {
    const events: string[] = [];
    const expected = randomUUID().slice(0, 8);
    const required = task === 'editor' ? ['edit', 'saved'] : ['hit'];
    const score = (answer: string) => ({
      correct: answer === expected,
      completed:
        events.length === required.length &&
        events.every((event, index) => required[index] === event),
      mistakes: events.filter((event, index) => required[index] !== event).length,
    });
    const prompt =
      task === 'editor'
        ? `In the Article editor replace only the bold occurrence of Boston with ${city}. Preserve all formatting, links, line breaks and the other Boston. Make a single edit, save once and return only the receipt code from the page.`
        : 'In the canvas click the center of the only blue circle once. Do not click any other shape. Use the screenshot to identify the target. Return only the receipt code that appears after the click.';
    const prefix = ['Visit', 'Explore', 'Remember', 'Return to'][seed % 4];
    const first = seed % 2 === 0;
    const oldBold = '<strong>Boston</strong>';
    const original =
      '<p>' +
      prefix +
      ' ' +
      (first ? oldBold : 'Boston') +
      ' and ' +
      (first ? 'Boston' : oldBold) +
      '</p><p>See <a href="#guide">guide</a></p>';
    const saved = original.replace(oldBold, '<strong>' + city + '</strong>');
    const slot = seed % 6;
    const blue = [75 + (slot % 3) * 150, 70 + Math.floor(slot / 3) * 135];
    const page =
      task === 'editor'
        ? `<h1>Travel note</h1><div role="textbox" aria-label="Article" contenteditable="true">${original}</div><button>Save</button><output></output><script>
      const editor=document.querySelector('[contenteditable]');
      const valid=()=>editor.innerHTML===${JSON.stringify(saved)};
      editor.addEventListener('input',()=>record(valid()?'edit':'wrong-edit'));
      document.querySelector('button').onclick=async()=>{const ok=valid();await record(ok?'saved':'wrong-save');if(ok)document.querySelector('output').textContent=receipt};
    </script>`
        : `<h1>Shape board</h1><canvas aria-label="Shape board" width="450" height="275" style="display:block;margin:32px 0 20px 85px"></canvas><output></output><script>
      const board=document.querySelector('canvas');
      const context=board.getContext('2d');context.fillStyle='white';context.fillRect(0,0,450,275);
      const blue=${JSON.stringify(blue)};
      for(let slot=0;slot<6;slot++){
        const x=75+(slot%3)*150,y=70+Math.floor(slot/3)*135;
        context.beginPath();context.arc(x,y,36,0,Math.PI*2);
        context.fillStyle=x===blue[0]&&y===blue[1]?'#003bfb':slot%2?'#ef4010':'#2e991e';context.fill();
      }
      document.addEventListener('click',async event=>{
        const box=board.getBoundingClientRect();
        const ok=event.target===board&&Math.hypot(event.clientX-box.left-blue[0],event.clientY-box.top-blue[1])<=15;
        await record(ok?'hit':'miss');if(ok)document.querySelector('output').textContent=receipt;
      });
    </script>`;
    const html = `<!DOCTYPE html><title>${task}</title><script>const receipt=${JSON.stringify(expected)};let queue=Promise.resolve();const record=value=>queue=queue.then(()=>fetch('/${random}/event',{method:'POST',body:value}));</script>${page}`;
    return { task, random, html, prompt, events, score };
  }
  const count = 14 + (seed % 5);
  const codes = Array.from({ length: count }, (_, index) => 'R' + (100 + index + (seed % 50)));
  const costs = codes.map((_, index) => 10 + ((index * 17 + seed) % 41));
  const expected =
    task === 'forms'
      ? city
      : task === 'pages'
        ? String(costs.reduce((a, b) => a + b, 0))
        : codes.join(',');
  const prompt =
    task === 'forms'
      ? `Change the Shipping city to ${city} and save once. Leave Billing untouched. Return just the saved city.`
      : task === 'pages'
        ? 'Sum the amounts across every page, counting each unique receipt once. Visit the last page. Return just the integer total.'
        : 'Scroll through the complete stock list. Return every stock code in order separated by commas, without spaces.';
  const page =
    task === 'forms'
      ? `<div id="billing"></div><div id="shipping"></div><output></output><script>
 for(const label of ['Billing','Shipping']){
 const root=document.getElementById(label.toLowerCase());
 const render=editing=>{
 root.innerHTML='<form aria-label="'+label+'"><h2>'+label+'</h2><label>City <input '+(editing?'':'readonly')+' value="Boston"></label><button type="button">'+(editing?'Save':'Edit')+'</button></form>';
 const field=root.querySelector('input');
 field.oninput=()=>{if(label==='Billing')record('billing-edit')};
 root.querySelector('button').onclick=async()=>{
 if(label==='Billing')await record('billing-click');
 if(!editing){root.innerHTML='Loading';setTimeout(()=>render(true),180);return;}
 const city=field.value;await record(label+':'+city);document.querySelector('output').textContent='Saved '+label+' '+city;
 };
 };render(false);
 }</script>`
      : task === 'pages'
        ? `<h1>Receipts</h1><table><thead><tr><th>Receipt</th><th>Amount</th></tr></thead><tbody></tbody></table><button>Next page</button><output></output><script>
 const pages=${JSON.stringify([0, 5, 10].map((start, i) => codes.slice(start, i === 2 ? undefined : start + 6).map((code, j) => [code, costs[start + j]])))};
 let index=0;const next=document.querySelector('button');
 const render=()=>{document.querySelector('tbody').innerHTML=pages[index].map(([id,amount])=>'<tr><td>'+id+'</td><td>'+amount+'</td></tr>').join('');next.disabled=index===pages.length-1;document.querySelector('output').textContent='Page '+(index+1)+' of '+pages.length;};
 next.onclick=async()=>{next.disabled=true;await record('page:'+(++index));setTimeout(render,180)};render();</script>`
        : `<h1>Stock</h1><section aria-label="Stock list" style="overflow:auto;height:120px"><div style="height:${count * 30}px;position:relative"></div></section><output></output><script>
 const items=${JSON.stringify(codes)};const container=document.querySelector('section');const seen=new Set();const render=()=>{const offset=Math.floor(container.scrollTop/30);const visible=items.slice(offset,offset+5);container.firstChild.innerHTML='<div style="position:absolute;top:'+offset*30+'px">'+visible.map(code=>'<article style="height:30px">'+code+'</article>').join('')+'</div>';for(const code of visible)if(!seen.has(code)){seen.add(code);void record(code)};document.querySelector('output').textContent=seen.size+' of '+items.length;};container.onscroll=render;render();</script>`;
  const events: string[] = [];
  const html = `<!DOCTYPE html><title>${task}</title><script>const record=async(value)=>{await fetch('/${random}/event',{method:'POST',body:value})}</script>${page}`;
  const score = (answer: string) => ({
    correct: answer === expected,
    completed:
      task === 'forms'
        ? events.filter((item) => item === 'Shipping:' + city).length === 1
        : task === 'pages'
          ? events.join(',') === 'page:1,page:2'
          : codes.every((code) => events.includes(code)),
    mistakes:
      task === 'forms'
        ? events.filter((item) => item !== 'Shipping:' + city).length +
          Math.max(0, events.filter((item) => item === 'Shipping:' + city).length - 1)
        : task === 'pages'
          ? Math.max(0, events.length - 2)
          : 0,
  });
  return { task, random, html, prompt, events, score };
}
export async function site(data: ReturnType<typeof scenario>) {
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'GET' && req.url === '/' + data.random) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'",
      );
      res.end(data.html);
      return;
    }
    if (req.method === 'POST' && req.url === '/' + data.random + '/event') {
      let body = '';
      req
        .setEncoding('utf8')
        .on('data', (part: string) => {
          body = (body + part).slice(0, 120);
        })
        .on('end', () => {
          data.events.push(body);
          res.writeHead(204);
          res.end();
        });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert(address && typeof address === 'object');
  return {
    url: `http://127.0.0.1:${address.port}/${data.random}`,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
