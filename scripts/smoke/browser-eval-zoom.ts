import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { z } from 'zod';
const capture = z.object({ captureId: z.uuid() });
const verified = z.object({ verified: z.literal(true) });
const sequence = ['zoom', 'hit'];
export function zoomScenario(seed: number) {
  const random = randomUUID();
  const receipt = 'MAP-' + randomUUID().slice(0, 8);
  const events: string[] = [];
  const initial = seed % 6;
  const final = (initial + 1 + (Math.floor(seed / 6) % 5)) % 6;
  const prompt =
    'Map board. Take a screenshot and send one wheel event with deltaY -120 over the center of the blue marker on the canvas. Wait for Zoomed, take a fresh screenshot and click the center of the relocated blue marker once. For each action use imagePoint from the corresponding screenshot and verify the new output. Return only the MAP- receipt.';
  const html = `<!doctype html><title>Map board</title><h1>Map board</h1><canvas aria-label="Markers" width="450" height="275" style="display:block;margin:24px 0 15px 70px"></canvas><output>Overview</output><script>
 const board=document.querySelector('canvas'),output=document.querySelector('output'),ctx=board.getContext('2d');
 let index=${initial},phase='overview',pending=Promise.resolve();
 const record=event=>pending=pending.then(()=>fetch('/${random}/event',{method:'POST',body:event})).then(r=>r.text());
 const x=i=>75+(i%3)*150,y=i=>70+Math.floor(i/3)*135;
 function draw(){ctx.fillStyle='white';ctx.fillRect(0,0,board.width,board.height);for(let i=0;i<6;i++){ctx.beginPath();ctx.arc(x(i),y(i),31,0,Math.PI*2);ctx.fillStyle=i===index?'#003bfb':i%2?'#ef4010':'#2e991e';ctx.fill()}}
 draw();
 const hit=e=>e.isTrusted&&e.target===board&&Math.hypot(e.offsetX-x(index),e.offsetY-y(index))<=15;
 document.addEventListener('wheel',async e=>{
 e.preventDefault();
 if(phase!=='overview'||!hit(e)||e.deltaY!==-120||e.deltaX!==0){await record('wrong-wheel');return}
 phase='pending';await record('zoom');index=${final};draw();phase='zoomed';output.textContent='Zoomed';
 },{passive:false});
 document.addEventListener('click',async e=>{
 if(phase!=='zoomed'||!hit(e)){await record('wrong-click');return}
 phase='done';output.textContent=await record('hit');
 });</script>`;
  const initialShots = new Set<string>(),
    freshShots = new Set<string>();
  let zoomed = false,
    clicked = false;
  const respond = (event: string) =>
    event === 'hit' && events.join(',') === 'zoom,hit' ? receipt : 'Pending';
  const observe = (command: string, input: Record<string, unknown>, result: unknown) => {
    if (command === 'browser_screenshot') {
      const shot = capture.safeParse(result);
      if (shot.success) {
        if (!events.length) initialShots.add(shot.data.captureId);
        if (zoomed && events.join(',') === 'zoom' && !initialShots.has(shot.data.captureId))
          freshShots.add(shot.data.captureId);
      }
    }
    if (command === 'browser_act' && verified.safeParse(result).success) {
      const point = capture.safeParse(input.imagePoint);
      if (point.success) {
        if (
          input.action === 'wheel' &&
          initialShots.has(point.data.captureId) &&
          events.join(',') === 'zoom'
        )
          zoomed = true;
        if (
          input.action === 'click' &&
          freshShots.has(point.data.captureId) &&
          events.join(',') === 'zoom,hit'
        )
          clicked = true;
      }
    }
    return false;
  };
  const score = (answer: string) => ({
    correct: answer === receipt,
    completed: zoomed && clicked && events.join(',') === sequence.join(','),
    mistakes: events.filter((event, i) => event !== sequence[i]).length,
  });
  return { task: 'zoom' as const, random, html, prompt, events, score, respond, observe };
}
export function checkZoomScore() {
  const page = zoomScenario(0),
    a = randomUUID(),
    b = randomUUID(),
    c = randomUUID();
  const shot = (captureId: string) => page.observe('browser_screenshot', {}, { captureId });
  const act = (action: string, captureId: string, verified = true) =>
    page.observe('browser_act', { action, imagePoint: { captureId } }, { verified });
  shot(a);
  shot(b);
  page.events.push('zoom');
  act('wheel', b);
  page.events.push('hit');
  act('click', a);
  const receipt = page.respond('hit');
  assert.deepEqual(page.score(receipt), { correct: true, completed: false, mistakes: 0 });
  page.events.pop();
  shot(b);
  page.events.push('hit');
  act('click', b);
  assert.equal(page.score(receipt).completed, false);
  page.events.pop();
  shot(c);
  page.events.push('hit');
  act('click', c, false);
  assert.equal(page.score(receipt).completed, false);
  act('click', c);
  assert.equal(page.score(receipt).completed, true);
  page.events.push('hit');
  assert.deepEqual(page.score(receipt), { correct: true, completed: false, mistakes: 1 });
}
