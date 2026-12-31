import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { provideHostPorts } from '../../src/core/ports';
import { electronPorts } from '../../src/app/main/host-electron';
import { closeDatabase, openDatabase } from '../../src/app/main/database';
import { browserModule } from '../../src/modules/browser';
import { executeDomainCommand } from '../../src/core/capabilities/command-dispatch';

app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.setPath('userData', mkdtempSync(join(tmpdir(), 'nisyro-browser-tables-')));
async function run() {
  await app.whenReady();
  const win = new BrowserWindow({ width: 900, height: 680 });
  provideHostPorts({ ...electronPorts, workspaceClient: () => win.webContents });
  openDatabase([]);
  browserModule.register?.();
  const session = randomUUID();
  const runBrowser = (name: string, input: object = {}) =>
    executeDomainCommand(name, input, undefined, session);
  const site = createServer((request, response) => {
    if (request.url === '/wheel') {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end(`<!doctype html><style>canvas{background:#bce} #far{margin-top:1300px}</style><canvas width="200" height="110" id="chart" aria-label="Chart"></canvas><canvas id="moving" width="100" height="110" onmouseenter="this.replaceWith(this.cloneNode())"></canvas><output>Idle</output><div id="far">Far</div><script>
        let hits=0;document.addEventListener('wheel',e=>{e.preventDefault();document.querySelector('output').textContent=[++hits,e.target.id,e.deltaX,e.deltaY,e.isTrusted].join(' ')},{passive:false});
      </script>`);
      return;
    }
    if (request.url === '/orders') {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end(`<!doctype html><main></main><output>Idle</output><div><textarea id="story">North Harbor</textarea><input id="redirectFocus" onfocus="document.getElementById('story').focus()"><div contenteditable="true" id="articleEdit">Plain</div><div contenteditable="true" id="repeatedEdit">City <i>City</i> City</div></div><div><input id="guardField" value="ready"><button id="guardSave" onmouseenter="document.getElementById('guardField').value='changed'" onclick="document.querySelector('output').textContent='Wrong'">Submit</button><button id="restore" onclick="document.getElementById('guardField').value='ready'">Restore</button></div><section id="unstable"><b>Before</b><button onmouseenter="this.previousElementSibling.textContent='After'" onclick="document.querySelector('output').textContent='Wrong'">Confirm</button></section><script>
        const main=document.querySelector('main');
        const rows=[['North 107','Open'],['North 107','Archived'],['North 1070','Open'],['South 107','Open']];
        function render(){main.replaceChildren();for(const [id,status] of rows){const row=document.createElement('article');row.innerHTML='<strong>'+id+'</strong> <span>'+status+'</span><i hidden>Removed</i><button>Review</button><button>Save</button><input aria-label="Note"><select aria-label="Region"><option>North</option><option>South</option></select>';main.append(row);row.querySelector('input').value=id+' '+status;row.querySelector('select').selectedIndex=id.startsWith('North')?0:1;const [review,save]=row.querySelectorAll('button');review.onclick=()=>{document.querySelector('output').textContent='Review '+id+' '+status;rows.reverse();render()};save.onclick=()=>{document.querySelector('output').textContent+=' / Save '+id+' '+status}}}
        render();
      </script><div id="recalc"><input type="checkbox"><select multiple size="1"><option>A</option><option>B</option></select><button id="calculate" onclick="const panel=this.parentElement;panel.querySelector('input').checked=true;setTimeout(()=>{panel.querySelector('select').options[1].selected=true;panel.insertAdjacentHTML('beforeend','<span class=result><b>Final</b></span>')},180)">Calculate</button><button id="rollback" onclick="const field=this.parentElement.querySelector('input');field.checked=false;setTimeout(()=>field.checked=true,80)">Undo temporarily</button></div><div id="quotes"><b id="price">21.80</b><button id="reprice" onmouseenter="this.previousElementSibling.textContent='27.90'" onclick="document.querySelector('output').textContent='Wrong'">Check price</button><button id="previewQuote" onclick="document.querySelector('#statusQuote').textContent='Ready'">Preview quote</button><i id="statusQuote">New</i></div><div id="snapshot"><time datetime="2026-05-14">Thursday</time><input type="checkbox" checked><input type="password" value="test-private"><button aria-expanded="false" disabled>More</button><select multiple size="1"><option selected>A</option><option selected>B</option></select><textarea rows="1" cols="4" id="long-note"></textarea></div><script>document.getElementById('long-note').value='x'.repeat(4001)</script><div id="invoices"><div class="invoice"><small>Invoice 482</small><button aria-label="Inspect" onclick="this.closest('#invoices').querySelector('h4').textContent='Receipt 482'"><span>View   <b>invoice</b></span></button></div><div class="invoice"><small>Invoice 4820</small><button aria-label="Inspect" onclick="document.querySelector('output').textContent='Wrong'"><span>View invoice</span></button></div><h4></h4><div id="lanes" style="display:flex"><div role="region" aria-label="Current"><div class="dispatch"><small>Cart 18</small><span role="group" aria-label="Ship"><input size="5" aria-label="Port" value="Bath"><button type="button" onclick="this.previousElementSibling.setAttribute('data-posted','yes');this.closest('#lanes').querySelector('em').textContent='Current '+this.previousElementSibling.value">Post</button></span></div></div><div role="region" aria-label="Archive"><div class="dispatch"><small>Cart 18</small><span role="group" aria-label="Ship"><input size="5" aria-label="Port" value="York"><button type="button" onclick="document.querySelector('output').textContent='Wrong'">Post</button></span></div></div><em>None</em></div><div class="relocating"><div class="slot"><button onmouseenter="this.closest('.relocating').className='relocated'" onclick="document.querySelector('output').textContent='Wrong'">Move entry</button></div></div><button id="relabel" onmouseenter="this.textContent='Abort transfer'" onclick="document.querySelector('output').textContent='Wrong'">Preview transfer</button><button hidden>View invoice</button></div><section aria-label="Delivery"><label for="city">Delivery   <b>city</b></label><input id="city" placeholder="City or town" value="Hull"><label>Return city<input placeholder="City or town" value="York"></label><span id="phase">Arrival</span> <span id="date">date</span><input aria-labelledby="phase date" placeholder="YYYY-MM-DD"><input hidden placeholder="City or town"><label>Comment<textarea>Private draft</textarea></label><button aria-label="Proceed" onmouseenter="this.nextElementSibling.hidden=false" onclick="document.querySelector('output').textContent='Wrong'">Go</button><button hidden aria-label="Next">Next</button><div id="shadow"></div></section><script>document.querySelector('#shadow').attachShadow({mode:'open'}).innerHTML='<label for="city">Office city</label><input id="city" aria-placeholder="Office location"><span>Office emblem</span>';</script>`);
      return;
    }
    if (request.url === '/choices' || request.url === '/choices?again') {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end(`<!doctype html><div><input type="password" id="secretField"><input id="linked"><select id="linkedSelect" onchange="document.getElementById('linked').value='reset'"><option>old</option><option>new</option></select></div><div><button id="delayedSwitch" type="button" role="switch" aria-checked="false" onclick="this.textContent+='!';setTimeout(()=>this.setAttribute('aria-checked','true'),300)">Delay</button><button id="rollbackSwitch" type="button" role="switch" aria-checked="false" onclick="this.setAttribute('aria-checked','true');setTimeout(()=>this.setAttribute('aria-checked','false'),75)">Rollback</button>
<select id="rollbackSelect" onchange="setTimeout(()=>this.selectedIndex=0,75)"><option>First</option><option>Second</option></select>
<select id="renamedSelect" onchange="setTimeout(()=>this.options[1].label='Updated',75)"><option value="a">First</option><option value="b">Second</option></select></div><div><input type="checkbox" aria-label="Notify" id="notify" onchange="this.nextElementSibling.textContent+='!'"/><span>Changes</span><input id="hoverToggle" type="checkbox" onmouseenter="this.checked=true" onclick="this.previousElementSibling.textContent='Unexpected'"/><input type="radio" checked id="radio"/><input id="partial" type="checkbox"/><button type="button" id="switcher" role="switch" aria-checked="false" onclick="this.setAttribute('aria-checked',this.getAttribute('aria-checked')==='true'?'false':'true')">Display</button><input id="revert" type="checkbox" onclick="event.preventDefault()"/></div><script>document.getElementById('partial').indeterminate=true</script><select id="many" multiple aria-label="Cities" size="5"><option value="a" selected>Alpha</option><option value="b">Beta</option><optgroup label="Unavailable" disabled><option value="c">Closed</option></optgroup><option value="dup">One</option><option value="dup">Two</option></select>
      <select id="one" required><option value="" disabled selected>Choose</option><option value="x">X</option><option value="y">Y</option></select>
      <select id="locked" multiple><option selected disabled value="locked">Locked</option><option value="free">Free</option></select>
      <select id="routes" multiple aria-label="Routes" size="4"><optgroup label="North"><option value="shared">Central</option><option value="north">Harbor</option></optgroup><optgroup label="South"><option value="shared">Central</option><option value="shared">Port</option><option value="disabled" disabled>Closed</option></optgroup></select><select id="reset"><option value="x">X</option><option value="y">Y</option></select>
      <output>Idle</output><script>
      const many=document.querySelector('#many');let inputs=0,changes=0;
      for(let i=0;i<65;i++)many.add(new Option('City '+i,'city '+i));
      many.add(new Option('Space','  padded   value '));
      many.addEventListener('input',()=>inputs++);
      many.addEventListener('change',()=>{changes++;document.querySelector('output').textContent='Events '+inputs+' '+changes+' '+(Array.from(many.selectedOptions,o=>o.value).join(',')||'empty')});
      document.querySelector('#reset').onchange=e=>{e.target.value='x'};
      </script>`);
      return;
    }
    if (request.url === '/board') {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end(`<!doctype html><style>body{margin:24px}section{display:flex;gap:80px;margin-bottom:32px}button{width:100px;height:60px;touch-action:none}#far{margin-top:1200px}</style>
      <section id="work"><button id="card">Task</button><button id="done">Done</button></section>
      <section><button id="other">Task</button><button>Done</button></section>
      <button id="move">Shift</button><button id="replace">Replace</button>
      <output>Idle</output><p>Press 0</p><div id="far">Outside</div>
      <script>
      const card=document.querySelector('#card'),statusLine=document.querySelector('output');let presses=0,held=false;
      document.addEventListener('pointerdown',e=>{document.querySelector('p').textContent='Press '+(++presses);held=e.target===card && e.isTrusted;});
      document.addEventListener('pointerup',e=>{if(held && e.isTrusted && e.target.id==='done')statusLine.textContent='Moved '+presses;held=false;});
      document.querySelector('#move').onpointerenter=e=>{e.target.style.transform='translate(0,80px)'};
      document.querySelector('#replace').onpointerenter=()=>{const done=document.querySelector('#done');done.replaceWith(done.cloneNode(true))};
      </script>`);
      return;
    }
    if (request.url === '/pending-pages') {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end(`<!doctype html><button id="wrong" disabled>Archive</button><button id="more">Next</button><div id="loader" hidden>Loading</div><main><article>1</article></main><output>Clicks 0</output><footer hidden>Done</footer><script>
          const button=document.querySelector('#more'),main=document.querySelector('main'),loader=document.querySelector('#loader');let clicks=0;
          button.onclick=()=>{
            document.querySelector('output').textContent='Clicks '+(++clicks);
            button.disabled=true;main.innerHTML='<article>999</article>';
            if(clicks===1)main.setAttribute('aria-busy','true');else loader.hidden=false;
            setTimeout(()=>{main.removeAttribute('aria-busy');loader.hidden=true;main.innerHTML='<article>'+(clicks+1)+'</article>';button.disabled=clicks===2;if(clicks===2)document.querySelector('footer').hidden=false},520);
          };
        </script>`);
      return;
    }
    if (request.url === '/large-pages') {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end(`<!doctype html><button>Next group</button><output></output><main></main><script>
        const next=document.querySelector('button');let page=0;
        function show(){
          const first=page*99;
          document.querySelector('main').innerHTML=Array.from({length:100},(_,i)=>'<article><b>record-'+(first+i)+'</b><span>'+((first+i)%2===0?'0.1':'-0.02')+'</span><i>'+('private-row-data-'.repeat(6))+'</i></article>').join('');
          next.disabled=page===3;document.querySelector('output').textContent='Advances '+page;
        }
        next.onclick=()=>{page++;show()};show();
        </script>`);
      return;
    }
    if (request.url === '/pages-test') {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end(`<main></main><button id="next">Next page</button><button id="stuck">No change</button><button id="switch">More</button><button id="leave">Leave</button><output></output><script>
          const pages=[[1,2,3],[3,4,5],[6,7]];
          let index=0,clicks=0;
          const render=()=>{document.querySelector('main').innerHTML=pages[index].map(n=>'<article><b>'+n+'</b><span>Item '+n+'</span></article>').join('')};
          const count=()=>document.querySelector('output').textContent='Clicks '+(++clicks);
          const button=document.querySelector('#next');
          button.onclick=()=>{count();button.disabled=true;setTimeout(()=>{index++;render();button.disabled=index===pages.length-1},250)};
          document.querySelector('#stuck').onclick=count;
          const swap=document.querySelector('#switch');
          swap.onmouseenter=()=>swap.textContent='Stop';swap.onclick=count;
          document.querySelector('#leave').onclick=()=>location.assign('/scroll-test');render();
        </script>`);
      return;
    }
    if (request.url === '/slow-scroll') {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end(`<!doctype html><style>section{height:120px;overflow:auto}article{height:30px}</style><section></section><div id="loading" hidden>Loading</div><footer hidden>All rows loaded</footer><output>Idle</output><script>
        const list=document.querySelector('section'),loader=document.querySelector('#loading'),footer=document.querySelector('footer');
        const row=i=>'<article><b>'+i+'</b><span>'+i+'</span></article>';
        list.innerHTML=[1,2,3,4,5,6].map(row).join('');let stage=0;
        list.onscroll=()=>{
          if(list.scrollTop+list.clientHeight<list.scrollHeight||stage>=2||list.hasAttribute('aria-busy')||!loader.hidden)return;
          const round=++stage;
          if(round===1)list.setAttribute('aria-busy','true');else loader.hidden=false;
          list.lastElementChild.innerHTML='<b>999</b><span>999</span>';
          setTimeout(()=>{
            const last=round===1?6:8;
            list.lastElementChild.outerHTML=row(last)+row(last+1)+row(last+2);
            list.removeAttribute('aria-busy');loader.hidden=true;
            if(round===2)footer.hidden=false;
            document.querySelector('output').textContent='Batch '+round;
          },900);
        };
        </script>`);
      return;
    }
    if (request.url === '/scroll-test') {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end(`<style>section{height:120px;overflow:auto;position:relative}article{height:30px}</style><section id="lazy"></section><section id="recycle"><div style="height:600px"></div></section><script>
        const row=i=>'<article><b>'+i+'</b><span>Item '+i+'</span></article>';
        const lazy=document.getElementById('lazy');
        const append=()=>{for(let n=0;n<6;n++)lazy.insertAdjacentHTML('beforeend',row(lazy.children.length))};
        append();lazy.onscroll=()=>{if(lazy.scrollTop+120>=lazy.scrollHeight&&lazy.children.length<18)setTimeout(append,140)};
        const recycle=document.querySelector('#recycle');
        const refresh=()=>{const n=Math.floor(recycle.scrollTop/30);recycle.firstChild.innerHTML='<div style="position:absolute;top:'+n*30+'px">'+Array.from({length:Math.min(5,20-n)},(_,k)=>row(n+k)).join('')+'</div>'};
        refresh();recycle.onscroll=refresh;
        document.body.insertAdjacentHTML('beforeend','<div id="outer" style="height:70px;overflow:auto"><div id="strip" dir="rtl" style="width:180px;overflow:auto"><div style="width:580px"><b id="cell">First</b></div></div><div style="height:200px"></div></div>');
        </script>`);
      return;
    }

    response.writeHead(404);
    response.end();
  });
  try {
    await new Promise<void>((resolve, reject) => {
      site.on('error', reject);
      site.listen(0, '127.0.0.1', resolve);
    });
    const address = site.address();
    assert.ok(address && typeof address !== 'string');
    const url = 'http://127.0.0.1:' + address.port;
    {
      const parent = createServer((_req, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.end(
          `<!doctype html><canvas id="chart" width="120" height="32"></canvas><output>Idle</output><br><iframe title="Chart" width="620" height="300" src="${url}/wheel"></iframe>`,
        );
      });
      await new Promise<void>((resolve, reject) => {
        parent.once('error', reject);
        parent.listen(0, '127.0.0.1', resolve);
      });
      try {
        const host = parent.address();
        assert.ok(host && typeof host === 'object');
        const open = async (address: string) => {
          const opened = z
            .object({ tabId: z.uuid() })
            .parse(await runBrowser('browser_open', { url: address }));
          await browserModule.ipc!.call('placement', {
            id: opened.tabId,
            lease: randomUUID(),
            bounds: { x: 0, y: 0, width: 720, height: 500 },
          });
          await runBrowser('browser_wait', { ...opened, selector: '#chart' });
          return z
            .object({ tabId: z.uuid(), revision: z.number() })
            .parse(await runBrowser('browser_inspect', opened));
        };
        const binding = await open(url + '/wheel');
        const verify = (text: string) => ({
          condition: { selector: 'output', text },
          timeout: 2400,
        });
        const wheel = { action: 'wheel', target: { selector: '#chart' }, deltaY: 120, deltaX: -24 };
        const moved = await runBrowser('browser_program', {
          ...binding,
          steps: [{ ...wheel, target: { selector: '#moving' } }],
        });
        const stopped = z
          .object({
            ok: z.literal(false),
            stoppedAt: z.literal(0),
            programId: z.uuid(),
            error: z.string().regex(/changed|stale/i),
          })
          .parse(moved);
        z.object({ writes: z.array(z.unknown()).length(0) }).parse(
          await runBrowser('browser_program_status', { programId: stopped.programId }),
        );
        await assert.rejects(
          runBrowser('browser_act', { ...binding, action: 'wheel', selector: '#far', deltaY: 40 }),
          /outside the viewport/i,
        );
        const program = await runBrowser('browser_program', {
          ...binding,
          steps: [{ ...wheel, verify: verify('1 chart -24 120 true') }],
        });
        assert.ok(
          z.object({ complete: z.literal(true) }).safeParse(program).success,
          JSON.stringify(program),
        );
        const capture = z
          .object({ captureId: z.uuid() })
          .parse(await runBrowser('browser_screenshot', { tabId: binding.tabId }));
        const direct = await runBrowser('browser_act', {
          ...binding,
          action: 'wheel',
          imagePoint: { captureId: capture.captureId, unit: 'fraction', x: 0.1, y: 0.1 },
          deltaY: -90,
          verify: verify('2 chart 0 -90 true'),
        });
        assert.ok(
          z.object({ verified: z.literal(true) }).safeParse(direct).success,
          JSON.stringify(direct),
        );
        await runBrowser('browser_tab', { tabId: binding.tabId, action: 'close' });
        const outer = await open('http://127.0.0.1:' + host.port);
        await runBrowser('browser_wait', { tabId: outer.tabId, selector: 'iframe' });
        const { frameId } = z
          .object({
            untrusted: z.object({
              frames: z.tuple([z.object({ frameId: z.string(), origin: z.literal(url) })]),
            }),
          })
          .parse(await runBrowser('browser_frame_read', { ...outer, action: 'list' })).untrusted
          .frames[0];
        await assert.rejects(
          runBrowser('browser_frame_act', {
            ...outer,
            frameId,
            ...wheel,
            target: { selector: '#moving' },
          }),
          /changed|stale/i,
        );
        const result = await runBrowser('browser_program', {
          ...outer,
          steps: [
            {
              action: 'frameAct',
              frameId,
              request: { ...wheel, verify: verify('1 chart -24 120 true') },
            },
          ],
        });
        assert.ok(
          z.object({ complete: z.literal(true) }).safeParse(result).success,
          JSON.stringify(result),
        );
        z.object({ untrusted: z.object({ text: z.literal('Idle') }) }).parse(
          await runBrowser('browser_text', { ...outer, selector: 'output' }),
        );
        await runBrowser('browser_tab', { tabId: outer.tabId, action: 'close' });
      } finally {
        parent.close();
        parent.closeAllConnections();
      }
    }
    {
      const opened = z
        .object({ tabId: z.uuid() })
        .parse(await runBrowser('browser_open', { url: new URL('/orders', url).href }));
      await browserModule.ipc!.call('placement', {
        id: opened.tabId,
        lease: randomUUID(),
        bounds: { x: 0, y: 0, width: 720, height: 500 },
      });
      await runBrowser('browser_wait', { ...opened, selector: 'article' });
      const binding = z
        .object({ tabId: z.uuid(), revision: z.number() })
        .parse(await runBrowser('browser_inspect', opened));
      const find = async (filter: object) =>
        z
          .object({ untrusted: z.object({ total: z.number() }) })
          .parse(await runBrowser('browser_locate', { ...binding, selector: 'article', ...filter }))
          .untrusted.total;
      const has = { selector: 'strong', text: 'North 107' };
      const within = { selector: 'article', has, hasNotText: 'ARCHIVED' };
      assert.equal(await find({ hasText: 'north   107' }), 3);
      assert.equal(await find({ has }), 2);
      assert.equal(await find(within), 1);
      assert.equal(await find({ hasText: 'Removed' }), 0);
      assert.equal(await find({ hasNot: { role: 'button', name: 'Review' } }), 0);
      assert.equal(await find({ has: { selector: 'strong', text: 'North 107', exact: false } }), 3);
      const click = (name: string, region: object) => ({
        action: 'click',
        target: { role: 'button', name, within: region },
      });
      const plan = (...steps: object[]) => runBrowser('browser_program', { ...binding, steps });
      const stopped = async (step: object) => {
        const programId = randomUUID();
        const status = await runBrowser('browser_program', {
          ...binding,
          programId,
          steps: [step],
        });
        z.object({
          ok: z.literal(false),
          stoppedAt: z.literal(0),
          trace: z.tuple([z.object({ status: z.literal('failed') })]),
        }).parse(status);
        z.object({ writes: z.array(z.unknown()).length(0) }).parse(
          await runBrowser('browser_program_status', { programId }),
        );
      };
      const locateFields = async (query: object) =>
        z
          .object({
            untrusted: z.object({
              total: z.number(),
              matches: z.array(z.object({ ref: z.string(), value: z.string().optional() })),
              nextOffset: z.number().nullable(),
            }),
          })
          .parse(await runBrowser('browser_locate', { ...binding, ...query })).untrusted;
      const field = {
        anyOf: [{ label: 'delivery city' }, { selector: '#city', placeholder: 'City or town' }],
      };
      const current = { role: 'region', name: 'Current' };
      const dispatch = { selector: '.dispatch', has: { visibleText: 'Cart 18' } };
      const ship = { role: 'group', name: 'Ship' };
      const path = [current, dispatch, ship];
      const port = { label: 'Port', within: path };
      const post = { role: 'button', name: 'Post', within: path };
      assert.equal((await locateFields(port)).matches[0]!.value, 'Bath');
      assert.equal((await locateFields({ ...ship, within: path })).total, 0);
      assert.equal(
        (await locateFields({ ...port, within: [current, dispatch, dispatch] })).total,
        0,
      );
      await assert.rejects(
        locateFields({ ...port, within: [{ selector: '#lanes' }, dispatch] }),
        /Matched 2 regions at level 2/,
      );
      const missing = { ...port, within: [current, { selector: '.missing' }, ship] };
      z.object({ untrusted: z.object({ total: z.literal(0), missingRegion: z.literal(2) }) }).parse(
        await runBrowser('browser_locate', { ...binding, ...missing }),
      );
      await stopped({ action: 'fill', target: { ...missing, waitMs: 140 }, text: 'Wrong' });
      await stopped({
        action: 'click',
        target: {
          selector: 'button',
          within: [{ selector: '.relocating' }, { selector: '.slot' }],
        },
      });
      const fields = [
        { target: port, expected: { value: 'Lyon' } },
        {
          target: { ...port, within: [{ role: 'region', name: 'Archive' }, dispatch, ship] },
          expected: { value: 'York' },
        },
      ];
      const nested = await plan(
        { action: 'fill', target: port, text: 'Lyon' },
        { action: 'assertForm', fields },
        {
          action: 'click',
          target: post,
          requireForm: fields,
          verify: { condition: { selector: '#lanes em', text: 'Current Lyon' } },
        },
      );
      assert.ok(
        z.object({ complete: z.literal(true) }).safeParse(nested).success,
        JSON.stringify(nested),
      );
      const snapshotFields = [
        { name: 'active', target: port, read: 'value' },
        { name: 'archive', target: fields[1]!.target, read: 'value' },
        { name: 'date', target: { selector: '#snapshot time' }, read: 'datetime' },
        { name: 'day', target: { selector: '#snapshot time' } },
        { name: 'check', target: { selector: '#snapshot input[type=checkbox]' }, read: 'checked' },
        { name: 'options', target: { selector: '#snapshot select' }, read: 'selected' },
        { name: 'enabled', target: { selector: '#snapshot button' }, read: 'enabled' },
        { name: 'expanded', target: { selector: '#snapshot button' }, read: 'expanded' },
        { name: 'type', target: port, read: 'role' },
        { name: 'control', target: port, read: 'ref' },
      ];
      const readFields = (fields: object[]) =>
        runBrowser('browser_read_fields', { ...binding, fields });
      const values = z.object({
        fields: z.array(z.object({ name: z.string(), value: z.unknown() })),
      });
      const snapshot = z
        .object({ untrusted: values })
        .parse(await readFields(snapshotFields)).untrusted;
      assert.deepEqual(
        snapshot.fields.map((item) => item.value),
        [
          'Lyon',
          'York',
          '2026-05-14',
          'Thursday',
          true,
          ['A', 'B'],
          false,
          false,
          'textbox',
          (await locateFields(port)).matches[0]!.ref,
        ],
      );
      const stepSnapshot = await plan({ action: 'readFields', fields: snapshotFields });
      assert.deepEqual(
        z
          .object({ complete: z.literal(true), trace: z.tuple([z.object({ untrusted: values })]) })
          .parse(stepSnapshot).trace[0].untrusted,
        snapshot,
      );
      for (const [selector, reason] of [
        ['#snapshot input[type=password]', /sensitive/i],
        ['#long-note', /4000/],
        ['#absent', /Missing/i],
        ['#snapshot input', /Ambiguous/i],
      ] as const) {
        await assert.rejects(
          readFields([
            snapshotFields[0]!,
            { name: 'problem', target: { selector }, read: 'value' },
          ]),
          reason,
        );
      }
      await assert.rejects(
        runBrowser('browser_read_fields', {
          ...binding,
          revision: binding.revision + 1,
          fields: snapshotFields,
        }),
        /revision/i,
      );
      await stopped({
        action: 'readFields',
        fields: [{ name: 'ambiguous', target: { label: 'Port' }, read: 'value' }],
      });
      const expectedSnapshot = snapshotFields.map((field, index) => ({
        ...field,
        expected: snapshot.fields[index]!.value,
      }));
      const checkSnapshot = await plan({ action: 'assertFields', fields: expectedSnapshot });
      z.object({
        complete: z.literal(true),
        trace: z.tuple([
          z.object({ untrusted: z.object({ matched: z.literal(true), count: z.literal(10) }) }),
        ]),
      }).parse(checkSnapshot);
      await stopped({
        action: 'assertFields',
        fields: [{ ...expectedSnapshot[5]!, expected: ['B', 'A'] }],
      });
      const quote = { name: 'price', target: { selector: '#price' }, expected: '21.80' };
      await stopped({ action: 'click', target: { selector: '#reprice' }, requireFields: [quote] });
      await assert.rejects(
        runBrowser('browser_act', {
          ...binding,
          action: 'click',
          selector: '#previewQuote',
          requireFields: [quote],
        }),
        /Field price.*changed/i,
      );
      const preview = await runBrowser('browser_act', {
        ...binding,
        action: 'click',
        selector: '#previewQuote',
        requireFields: [{ ...quote, expected: '27.90' }, ...expectedSnapshot],
        requireForm: fields,
        verify: { condition: { selector: '#statusQuote', text: 'Ready' } },
      });
      assert.ok(
        z.object({ verified: z.literal(true) }).safeParse(preview).success,
        JSON.stringify(preview),
      );
      const readyFields = [
        {
          name: 'notified',
          target: { selector: '#recalc input' },
          read: 'checked',
          expected: true,
        },
        {
          name: 'choice',
          target: { selector: '#recalc select' },
          read: 'selected',
          expected: ['B'],
        },
        {
          name: 'summary',
          target: { selector: 'b', within: [{ selector: '#recalc' }, { selector: '.result' }] },
          expected: 'Final',
        },
      ];
      const ready = { fields: readyFields };
      const pending = await runBrowser('browser_probe', { ...binding, tests: [ready] });
      z.object({
        untrusted: z.object({
          tests: z.tuple([
            z.object({
              matched: z.literal(false),
              count: z.literal(0),
              pendingFields: z.tuple([
                z.literal('notified'),
                z.literal('choice'),
                z.literal('summary'),
              ]),
            }),
          ]),
        }),
      }).parse(pending);
      const confirmed = await plan(
        {
          action: 'click',
          target: { selector: '#calculate' },
          verify: { condition: ready, stableMs: 200, timeout: 2600 },
        },
        { action: 'require', condition: ready },
      );
      assert.ok(
        z.object({ complete: z.literal(true) }).safeParse(confirmed).success,
        JSON.stringify(confirmed),
      );
      await runBrowser('browser_wait', {
        tabId: binding.tabId,
        ...ready,
        stableMs: 130,
        timeout: 2000,
      });
      await stopped({
        action: 'click',
        target: { selector: '#calculate' },
        verify: { condition: ready },
      });
      const reset = { fields: [{ ...readyFields[0]!, expected: false }, ...readyFields.slice(1)] };
      const reverted = await runBrowser('browser_act', {
        ...binding,
        action: 'click',
        selector: '#rollback',
        verify: { condition: reset, stableMs: 280, timeout: 850 },
      });
      assert.ok(
        z
          .object({
            verified: z.literal(false),
            uncertainWrite: z.object({}),
            outcome: z.object({
              status: z.literal('timeout'),
              tests: z.tuple([
                z.object({ count: z.literal(2), pendingFields: z.tuple([z.literal('notified')]) }),
              ]),
            }),
          })
          .safeParse(reverted).success,
        JSON.stringify(reverted),
      );
      await runBrowser('browser_inspect', { tabId: binding.tabId });
      await assert.rejects(
        runBrowser('browser_wait', { tabId: binding.tabId, ...reset, timeout: 300 }),
        /notified/,
      );
      await assert.rejects(
        runBrowser('browser_probe', {
          ...binding,
          tests: [
            {
              fields: [
                {
                  name: 'private',
                  target: { selector: '#snapshot input[type=password]' },
                  read: 'value',
                  expected: 'x',
                },
              ],
            },
          ],
        }),
        /sensitive/i,
      );
      const posted = { within: path, selector: '[data-posted]', count: 1 };
      const archivePath = [{ role: 'region', name: 'Archive' }, dispatch, ship];
      const missingPath = [current, { selector: '.not-rendered' }, ship];
      const absent = { selector: '[data-posted]', within: missingPath, count: 0 };
      const hidden = { selector: '[data-posted]', within: missingPath, state: 'hidden' };
      const tests = [
        posted,
        { ...posted, within: archivePath, count: 0 },
        absent,
        hidden,
        { ...posted, within: archivePath },
      ];
      const tested = await runBrowser('browser_probe', { ...binding, tests });
      const gone = z.object({
        matched: z.literal(false),
        count: z.literal(0),
        missingRegion: z.literal(2),
      });
      const yes = z.object({ matched: z.literal(true) });
      z.object({
        untrusted: z.object({
          tests: z.tuple([yes, yes, gone, gone, z.object({ matched: z.literal(false) })]),
        }),
      }).parse(tested);
      await assert.rejects(
        runBrowser('browser_wait', { tabId: binding.tabId, ...absent, timeout: 350 }),
        /Missing region at level 2/i,
      );
      await assert.rejects(
        runBrowser('browser_wait', { tabId: binding.tabId, ...hidden, timeout: 350 }),
        /Missing region at level 2/i,
      );
      await assert.rejects(
        runBrowser('browser_probe', {
          ...binding,
          tests: [{ ...posted, within: [{ selector: '#lanes' }, dispatch] }],
        }),
        /Matched 2 regions at level 2/i,
      );
      const outcome = await runBrowser('browser_outcome', {
        ...binding,
        outcomes: [
          { label: 'missing', condition: absent },
          { label: 'sent', condition: posted },
        ],
        stableMs: 90,
        timeout: 2000,
      });
      assert.ok(
        z
          .object({
            outcome: z.object({
              status: z.literal('matched'),
              label: z.literal('sent'),
              tests: z.tuple([gone, yes]),
            }),
          })
          .safeParse(outcome).success,
        JSON.stringify(outcome),
      );
      const checkedRegions = await plan(
        { action: 'require', condition: posted },
        { action: 'wait', condition: { ...posted, stableMs: 80 } },
        { action: 'click', target: post, when: absent },
      );
      assert.ok(
        z.object({ complete: z.literal(true) }).safeParse(checkedRegions).success,
        JSON.stringify(checkedRegions),
      );
      const caption = { visibleText: 'view  INVOICE' };
      const invoice = { selector: '.invoice', has: { visibleText: 'Invoice 482' } };
      const view = { role: 'button', ...caption };
      const receipt = { role: 'heading', visibleText: 'Receipt 482', count: 1 };
      assert.equal((await locateFields(caption)).total, 2);
      assert.equal((await locateFields(view)).total, 2);
      assert.equal((await locateFields({ visibleText: 'Office emblem' })).total, 1);
      assert.equal((await locateFields({ visibleText: 'City or town' })).total, 0);
      assert.equal((await locateFields({ visibleText: 'Hull' })).total, 0);
      assert.equal((await locateFields({ visibleText: 'Invoice 482', exact: false })).total, 2);
      assert.equal((await locateFields(invoice)).total, 1);
      assert.equal(
        (
          await locateFields({
            anyOf: [view, { selector: '#invoices button', visibleText: 'view invoice' }],
          })
        ).total,
        2,
      );
      const named = await locateFields({ role: 'button', name: 'Inspect' });
      const labels = await locateFields(view);
      assert.deepEqual(labels.matches, named.matches);
      assert.notEqual(labels.matches[0]!.ref, (await locateFields(caption)).matches[0]!.ref);
      await stopped({ action: 'click', target: view });
      await stopped({
        action: 'click',
        target: { role: 'button', visibleText: 'Preview transfer' },
      });
      const shown = await plan({
        action: 'click',
        target: { ...view, within: invoice },
        verify: { condition: receipt, timeout: 2200 },
      });
      assert.ok(
        z.object({ complete: z.literal(true) }).safeParse(shown).success,
        JSON.stringify(shown),
      );
      await runBrowser('browser_wait', { tabId: binding.tabId, ...receipt, stableMs: 80 });
      const ambiguous = { anyOf: [{ label: 'Return city' }, ...field.anyOf] };
      assert.equal((await locateFields(field)).total, 1);
      assert.equal((await locateFields({ placeholder: 'City or town' })).total, 2);
      assert.equal((await locateFields({ label: 'City or town' })).total, 0);
      assert.equal((await locateFields({ label: 'arrival  DATE' })).total, 1);
      assert.equal(
        (await locateFields({ label: 'Office city', placeholder: 'Office location' })).total,
        1,
      );
      assert.equal((await locateFields({ label: 'Comment' })).total, 1);
      assert.equal((await locateFields({ label: 'Private draft', exact: false })).total, 0);
      assert.equal(
        (await locateFields({ selector: 'section', has: { label: 'Delivery city' } })).total,
        1,
      );
      assert.equal(
        (
          await locateFields({
            anyOf: [{ placeholder: 'town' }, { label: 'Office', exact: true }],
            exact: false,
          })
        ).total,
        2,
      );
      const first = await locateFields({ ...ambiguous, limit: 1 });
      assert.equal(first.total, 2);
      assert.equal(first.matches[0]!.value, 'Hull');
      assert.equal(first.nextOffset, 1);
      assert.equal((await locateFields({ ...ambiguous, offset: 1 })).matches[0]!.value, 'York');
      await runBrowser('browser_wait', { tabId: binding.tabId, ...field, count: 1, stableMs: 80 });
      await stopped({ action: 'fill', target: ambiguous, text: 'Wrong' });
      await stopped({
        action: 'click',
        target: { anyOf: [{ label: 'Next' }, { label: 'Proceed' }] },
      });
      const targetCity = { ...field, within: { label: 'Delivery' } };
      const filled = await plan(
        { action: 'require', condition: { ...ambiguous, count: 2 } },
        { action: 'fill', target: targetCity, text: 'Bath' },
        {
          action: 'assertForm',
          fields: [
            { target: targetCity, expected: { value: 'Bath' } },
            { target: { label: 'Return city' }, expected: { value: 'York' } },
          ],
        },
      );
      assert.ok(
        z.object({ complete: z.literal(true) }).safeParse(filled).success,
        JSON.stringify(filled),
      );
      await stopped(click('Save', { selector: 'article', has }));
      await stopped(click('Confirm', { selector: '#unstable', hasText: 'Before' }));
      const output = async () =>
        z
          .object({ untrusted: z.object({ text: z.string() }) })
          .parse(await runBrowser('browser_text', { ...binding, selector: 'output' })).untrusted
          .text;
      assert.equal(await output(), 'Idle');
      const press = (key: string, shift = false, selector = '#story') =>
        runBrowser('browser_act', { ...binding, action: 'press', key, selector, shift });
      const story = async () =>
        z
          .object({
            untrusted: z.object({ start: z.number(), end: z.number(), value: z.string() }),
          })
          .parse(await runBrowser('browser_selection', { ...binding, selector: '#story' }))
          .untrusted;
      await assert.rejects(
        runBrowser('browser_act', { ...binding, action: 'press', key: 'Undo' }),
        /explicit editable/i,
      );
      await assert.rejects(press('Bold'), /rich editor/i);
      await assert.rejects(press('Undo', false, '#redirectFocus'), /focus/i);
      const fieldRef = z
        .object({ untrusted: z.object({ ref: z.string() }) })
        .parse(await runBrowser('browser_selection', { ...binding, selector: '#story' }))
        .untrusted.ref;
      const setRange = (value: string, start: number, end: number) =>
        runBrowser('browser_act', {
          ...binding,
          action: 'selectText',
          ref: fieldRef,
          range: { value, start, end },
        });
      await assert.rejects(setRange('South Harbor', 6, 12), /field value changed/i);
      await setRange('North Harbor', 2, 2);
      assert.deepEqual(await story(), { value: 'North Harbor', start: 2, end: 2 });
      await setRange('North Harbor', 6, 12);
      assert.deepEqual(await story(), { value: 'North Harbor', start: 6, end: 12 });
      const repeated = { selector: '#repeatedEdit' };
      const middle = { value: 'City City City', start: 5, end: 9 };
      await stopped({
        action: 'selectText',
        target: repeated,
        range: { ...middle, value: 'City City Town' },
      });
      const formatted = await plan(
        { action: 'selectText', target: repeated, range: middle },
        { action: 'press', target: repeated, key: 'Bold', requireSelection: middle },
        { action: 'selection', target: repeated },
      );
      const readBack = z
        .object({ complete: z.literal(true), trace: z.array(z.object({ untrusted: z.unknown() })) })
        .parse(formatted).trace[2]!.untrusted;
      const marked = z
        .object({
          value: z.literal(middle.value),
          spans: z.array(
            z.object({ start: z.number(), end: z.number(), marks: z.array(z.string()) }),
          ),
        })
        .parse(readBack);
      assert.deepEqual(
        marked.spans
          .filter((item) => item.marks.some((mark) => ['b', 'strong'].includes(mark)))
          .map((item) => [item.start, item.end]),
        [[5, 9]],
      );
      assert.ok(
        marked.spans.some((item) => item.start === 5 && item.end === 9 && item.marks.includes('i')),
      );
      await press('DocumentEnd');
      await press('WordLeft', true);
      assert.deepEqual(await story(), { value: 'North Harbor', start: 6, end: 12 });
      const selectedWord = { value: 'North Harbor', start: 6, end: 12 };
      const guardedDelete = { action: 'press', key: 'Backspace', requireSelection: selectedWord };
      await assert.rejects(
        runBrowser('browser_act', {
          ...binding,
          ...guardedDelete,
          selector: '#story',
          requireSelection: { ...selectedWord, value: 'South Harbor' },
        }),
        /selection changed/i,
      );
      assert.deepEqual(await story(), selectedWord);
      await press('SelectAll');
      await assert.rejects(
        runBrowser('browser_act', { ...binding, ...guardedDelete, selector: '#story' }),
        /selection changed/i,
      );
      await stopped({ ...guardedDelete, target: { selector: '#story' } });
      assert.deepEqual(await story(), { value: 'North Harbor', start: 0, end: 12 });
      await runBrowser('browser_act', {
        ...binding,
        ...guardedDelete,
        selector: '#story',
        requireSelection: { ...selectedWord, start: 0 },
      });
      assert.equal((await story()).value, '');
      await press('Undo');
      assert.equal((await story()).value, 'North Harbor');
      await press('Redo');
      assert.equal((await story()).value, '');
      await press('Undo');
      await press('SelectAll', false, '#articleEdit');
      await assert.rejects(
        runBrowser('browser_act', {
          ...binding,
          action: 'press',
          key: 'Bold',
          selector: '#articleEdit',
          requireSelection: { value: 'Plain', start: 0, end: 2 },
        }),
        /selection changed/i,
      );
      await runBrowser('browser_act', {
        ...binding,
        action: 'press',
        key: 'Bold',
        selector: '#articleEdit',
        requireSelection: { value: 'Plain', start: 0, end: 5 },
      });
      const rich = await runBrowser('browser_selection', { ...binding, selector: '#articleEdit' });
      z.object({
        untrusted: z.object({
          value: z.literal('Plain'),
          spans: z.array(z.object({ marks: z.array(z.string()) })),
        }),
      }).parse(rich);
      assert.match(JSON.stringify(rich), /"b"|"strong"/);
      const requireForm = [{ target: { selector: '#guardField' }, expected: { value: 'ready' } }];
      const guarded = { action: 'click', target: { selector: '#guardSave' }, requireForm };
      await assert.rejects(
        runBrowser('browser_act', {
          ...binding,
          action: 'click',
          selector: '#guardSave',
          requireForm,
        }),
        /form check 1 failed/i,
      );
      assert.equal(await output(), 'Idle');
      const restore = async () =>
        runBrowser('browser_act', { ...binding, action: 'click', selector: '#restore' });
      await restore();
      await stopped(guarded);
      assert.equal(await output(), 'Idle');
      await restore();
      const programId = randomUUID();
      const checkpoint = {
        ...binding,
        programId,
        steps: [{ action: 'assertForm', fields: requireForm }, guarded],
      };
      z.object({ resumeFrom: z.literal(1) }).parse(
        await runBrowser('browser_program', { ...checkpoint, stepBudget: 1 }),
      );
      await runBrowser('browser_act', {
        ...binding,
        action: 'fill',
        selector: '#guardField',
        text: 'stale',
      });
      const resumed = await runBrowser('browser_program', { ...checkpoint, resumeFrom: 1 });
      z.object({
        ok: z.literal(false),
        stoppedAt: z.literal(1),
        error: z.string().regex(/form check 1 failed/i),
      }).parse(resumed);
      z.object({ writes: z.array(z.unknown()).length(0) }).parse(
        await runBrowser('browser_program_status', { programId }),
      );
      assert.equal(await output(), 'Idle');
      const executed = await plan(click('Review', within), {
        ...click('Save', within),
        requireForm: [{ target: { selector: '#guardField' }, expected: { value: 'stale' } }],
      });
      z.object({ complete: z.literal(true) }).parse(executed);
      assert.equal(await output(), 'Review North 107 Open / Save North 107 Open');
      await runBrowser('browser_tab', { ...opened, action: 'close' });
    }
    {
      const parent = createServer((_req, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.end(
          `<!doctype html><article><strong>North 107</strong><button>Save</button></article><iframe title="Orders" width="620" height="320" src="${url}/orders"></iframe>`,
        );
      });
      await new Promise<void>((resolve, reject) => {
        parent.once('error', reject);
        parent.listen(0, '127.0.0.1', resolve);
      });
      try {
        const host = parent.address();
        assert.ok(host && typeof host === 'object');
        const opened = z
          .object({ tabId: z.uuid() })
          .parse(await runBrowser('browser_open', { url: 'http://127.0.0.1:' + host.port }));
        await browserModule.ipc!.call('placement', {
          id: opened.tabId,
          lease: randomUUID(),
          bounds: { x: 0, y: 0, width: 720, height: 500 },
        });
        await runBrowser('browser_wait', { ...opened, selector: 'iframe' });
        const binding = z
          .object({ tabId: z.uuid(), revision: z.number() })
          .parse(await runBrowser('browser_inspect', opened));
        const { frameId } = z
          .object({
            untrusted: z.object({
              frames: z.tuple([z.object({ frameId: z.string(), origin: z.literal(url) })]),
            }),
          })
          .parse(await runBrowser('browser_frame_read', { ...binding, action: 'list' })).untrusted
          .frames[0];
        const read = (request: object) =>
          runBrowser('browser_frame_read', { ...binding, frameId, ...request });
        const act = (request: object) =>
          runBrowser('browser_frame_act', { ...binding, frameId, ...request });
        const has = { selector: 'strong', text: 'North 107' };
        const within = { selector: 'article', has, hasNotText: 'Archived' };
        const locate = async (query: object) =>
          z
            .object({
              untrusted: z.object({
                total: z.number(),
                matches: z.array(z.object({ ref: z.string() })),
              }),
            })
            .parse(await read({ action: 'locate', ...query })).untrusted;
        const field = {
          anyOf: [{ label: 'Delivery city' }, { placeholder: 'City or town', selector: '#city' }],
        };
        assert.equal((await locate(field)).total, 1);
        assert.equal((await locate({ placeholder: 'City or town' })).total, 2);
        const path = [
          { role: 'region', name: 'Current' },
          { selector: '.dispatch', has: { visibleText: 'Cart 18' } },
          { role: 'group', name: 'Ship' },
        ];
        const port = { label: 'Port', within: path };
        assert.equal((await locate(port)).total, 1);
        await assert.rejects(
          locate({ ...port, within: [{ selector: '#lanes' }, { selector: '.dispatch' }] }),
          /Matched 2 regions at level 2/,
        );
        await act({ action: 'fill', target: port, text: 'Riga' });
        const fields = [{ target: port, expected: { value: 'Riga' } }];
        await read({ action: 'assertForm', fields });
        const nested = await act({
          action: 'click',
          target: { role: 'button', name: 'Post', within: path },
          requireForm: fields,
          verify: {
            condition: { within: path, selector: '[data-posted]', count: 1 },
            stopOn: [
              {
                label: 'wrong',
                condition: {
                  within: [{ role: 'region', name: 'Archive' }],
                  selector: '[data-posted]',
                },
              },
            ],
          },
        });
        assert.ok(
          z.object({ verified: z.literal(true) }).safeParse(nested).success,
          JSON.stringify(nested),
        );
        const checkedScope = await read({
          action: 'probe',
          tests: [
            { within: path, selector: '[data-posted]', count: 1 },
            { within: [path[0], { selector: '.missing' }], selector: 'input', state: 'hidden' },
          ],
        });
        z.object({
          untrusted: z.object({
            tests: z.tuple([
              z.object({ matched: z.literal(true) }),
              z.object({ matched: z.literal(false), missingRegion: z.literal(2) }),
            ]),
          }),
        }).parse(checkedScope);
        const frameSnapshot = await read({
          action: 'readFields',
          fields: [
            { name: 'port', target: port, read: 'value' },
            { name: 'receipt', target: { selector: '#lanes em' } },
          ],
        });
        z.object({
          untrusted: z.object({
            fields: z.tuple([
              z.object({ value: z.literal('Riga') }),
              z.object({ value: z.literal('Current Riga') }),
            ]),
          }),
        }).parse(frameSnapshot);
        await assert.rejects(
          read({
            action: 'readFields',
            fields: [
              {
                name: 'secret',
                target: { selector: '#snapshot input[type=password]' },
                read: 'value',
              },
            ],
          }),
          /sensitive/i,
        );
        const quote = { name: 'price', target: { selector: '#price' }, expected: '21.80' };
        await read({ action: 'assertFields', fields: [quote] });
        await assert.rejects(
          act({ action: 'click', target: { selector: '#reprice' }, requireFields: [quote] }),
          /Field price.*changed/i,
        );
        await assert.rejects(
          read({ action: 'assertFields', fields: [quote] }),
          /Field price.*changed/i,
        );
        const checkedQuote = await act({
          action: 'click',
          target: { selector: '#previewQuote' },
          requireFields: [{ ...quote, expected: '27.90' }],
          requireForm: fields,
          verify: { condition: { selector: '#statusQuote', text: 'Ready' } },
        });
        assert.ok(
          z.object({ verified: z.literal(true) }).safeParse(checkedQuote).success,
          JSON.stringify(checkedQuote),
        );
        const ready = {
          fields: [
            {
              name: 'checked',
              target: { selector: '#recalc input' },
              read: 'checked',
              expected: true,
            },
            {
              name: 'selected',
              target: { selector: '#recalc select' },
              read: 'selected',
              expected: ['B'],
            },
            { name: 'summary', target: { selector: '#recalc b' }, expected: 'Final' },
          ],
        };
        const calculated = await act({
          action: 'click',
          target: { selector: '#calculate' },
          verify: { condition: ready, stableMs: 180, timeout: 2600 },
        });
        assert.ok(
          z.object({ verified: z.literal(true) }).safeParse(calculated).success,
          JSON.stringify(calculated),
        );
        const viewInvoice = { role: 'button', visibleText: 'View invoice' };
        assert.equal((await locate(viewInvoice)).total, 2);
        await assert.rejects(act({ action: 'click', target: viewInvoice }), /Matched 2 targets/i);
        const receipt = await act({
          action: 'click',
          target: {
            ...viewInvoice,
            within: { selector: '.invoice', has: { visibleText: 'Invoice 482' } },
          },
          verify: {
            condition: { role: 'heading', visibleText: 'Receipt 482', count: 1 },
            timeout: 2100,
          },
        });
        assert.ok(
          z.object({ verified: z.literal(true) }).safeParse(receipt).success,
          JSON.stringify(receipt),
        );
        await assert.rejects(
          act({ action: 'fill', target: { placeholder: 'City or town' }, text: 'Wrong' }),
          /Matched 2 targets/i,
        );
        await act({ action: 'fill', target: field, text: 'Leeds' });
        await read({
          action: 'assertForm',
          fields: [
            { target: field, expected: { value: 'Leeds' } },
            { target: { label: 'Return city' }, expected: { value: 'York' } },
          ],
        });
        assert.equal((await locate({ selector: 'article', has })).total, 2);
        const row = await locate(within);
        assert.equal(row.total, 1);
        const button = await locate({ role: 'button', name: 'Save', within: row.matches[0]!.ref });
        assert.equal(button.total, 1);
        const click = (name: string, region: object) => ({
          action: 'click',
          target: { role: 'button', name, within: region, waitMs: 1500 },
        });
        await assert.rejects(
          act(click('Review', { selector: 'article', has })),
          /Matched 2 regions/i,
        );
        await assert.rejects(
          act(click('Confirm', { selector: '#unstable', hasText: 'Before' })),
          /Matched 0 regions|changed before input/i,
        );
        const output = async () =>
          z
            .object({ untrusted: z.object({ text: z.string() }) })
            .parse(await read({ action: 'text', selector: 'output' })).untrusted.text;
        assert.equal(await output(), 'Idle');
        const note = { role: 'textbox', name: 'Note', within };
        const region = { role: 'combobox', name: 'Region', within };
        const status = { selector: 'span', within };
        const inFrame = (request: object) => ({ action: 'frameRead', frameId, request });
        const write = (request: object) => ({ action: 'frameAct', frameId, request });
        const gate = { action: 'assertText', target: status, expected: 'Open' };
        const guard = [{ target: { selector: '#guardField' }, expected: { value: 'ready' } }];
        const guarded = { action: 'click', target: { selector: '#guardSave' }, requireForm: guard };
        await assert.rejects(act(guarded), /form check 1 failed/i);
        assert.equal(await output(), 'Idle');
        await act({ action: 'click', target: { selector: '#restore' } });
        const hovered = await runBrowser('browser_program', {
          ...binding,
          steps: [write(guarded)],
        });
        const failedGuard = z
          .object({
            ok: z.literal(false),
            stoppedAt: z.literal(0),
            programId: z.uuid(),
            error: z.string().regex(/form check 1 failed/i),
          })
          .parse(hovered);
        z.object({ writes: z.array(z.unknown()).length(0) }).parse(
          await runBrowser('browser_program_status', { programId: failedGuard.programId }),
        );
        assert.equal(await output(), 'Idle');
        const formCheck = (value: string, selected: string) => ({
          action: 'assertForm',
          fields: [
            { target: note, expected: { value } },
            { target: region, expected: { selected } },
          ],
        });
        const storyTarget = { selector: '#story' };
        const word = { value: 'North Harbor', start: 6, end: 12 };
        await assert.rejects(
          act({
            action: 'selectText',
            target: storyTarget,
            range: { ...word, value: 'South Harbor' },
          }),
          /field value changed/i,
        );
        const rangeSteps = [
          write({ action: 'selectText', target: storyTarget, range: word }),
          inFrame({ action: 'selection', target: storyTarget }),
          write({ action: 'press', key: 'Backspace', target: storyTarget, requireSelection: word }),
          inFrame({ action: 'selection', target: storyTarget }),
          write({ action: 'press', key: 'Undo', target: storyTarget }),
        ];
        const ranges = await runBrowser('browser_program', { ...binding, steps: rangeSteps });
        const rangeTrace = z
          .object({ complete: z.literal(true), trace: z.array(z.unknown()) })
          .parse(ranges).trace;
        const rangeAt = (index: number) =>
          z
            .object({
              untrusted: z.object({
                untrusted: z.object({ value: z.string(), start: z.number(), end: z.number() }),
              }),
            })
            .parse(rangeTrace[index]).untrusted.untrusted;
        assert.deepEqual(rangeAt(1), word);
        assert.equal(rangeAt(3).value, 'North ');
        const guardedWordDelete = {
          action: 'press',
          target: storyTarget,
          key: 'Backspace',
          requireSelection: { value: 'North Harbor', start: 6, end: 12 },
        };
        await act({ action: 'press', target: storyTarget, key: 'SelectAll' });
        await assert.rejects(act(guardedWordDelete), /selection changed/i);
        const refused = await runBrowser('browser_program', {
          ...binding,
          steps: [write(guardedWordDelete)],
        });
        const refusedPlan = z
          .object({
            ok: z.literal(false),
            stoppedAt: z.literal(0),
            programId: z.uuid(),
            error: z.string().regex(/selection changed/i),
          })
          .parse(refused);
        z.object({ writes: z.array(z.unknown()).length(0) }).parse(
          await runBrowser('browser_program_status', { programId: refusedPlan.programId }),
        );
        const storyPress = (key: string, shift = false) =>
          write({ action: 'press', target: storyTarget, key, shift });
        const storyRead = inFrame({ action: 'selection', target: storyTarget });
        const keys = await runBrowser('browser_program', {
          ...binding,
          steps: [
            storyPress('DocumentEnd'),
            storyPress('WordLeft', true),
            storyRead,
            write(guardedWordDelete),
            storyRead,
            storyPress('Undo'),
            storyRead,
          ],
        });
        const keyTrace = z
          .object({ complete: z.literal(true), trace: z.array(z.unknown()) })
          .parse(keys).trace;
        const selection = (index: number) =>
          z
            .object({
              untrusted: z.object({
                untrusted: z.object({ value: z.string(), start: z.number(), end: z.number() }),
              }),
            })
            .parse(keyTrace[index]).untrusted.untrusted;
        assert.deepEqual(selection(2), { value: 'North Harbor', start: 6, end: 12 });
        assert.equal(selection(4).value, 'North ');
        assert.equal(selection(6).value, 'North Harbor');
        const save = write({
          ...click('Save', within),
          requireForm: formCheck('Reviewed', 'South').fields,
        });

        z.object({
          untrusted: z.object({ matched: z.literal(true), checked: z.literal(2) }),
        }).parse(await read(formCheck('North 107 Open', 'North')));
        const mismatch = await runBrowser('browser_program', {
          ...binding,
          steps: [inFrame(formCheck('North 107 Open', 'South')), save],
        });
        z.object({
          ok: z.literal(false),
          stoppedAt: z.literal(0),
          error: z.string().regex(/form check 2 failed/i),
        }).parse(mismatch);
        assert.equal(await output(), 'Idle');
        const denied = await runBrowser('browser_program', {
          ...binding,
          steps: [inFrame({ ...gate, expected: 'Closed' }), save],
        });
        const failure = z
          .object({
            ok: z.literal(false),
            stoppedAt: z.literal(0),
            programId: z.uuid(),
            error: z.string().regex(/text did not match/i),
          })
          .parse(denied);
        z.object({ writes: z.array(z.unknown()).length(0) }).parse(
          await runBrowser('browser_program_status', { programId: failure.programId }),
        );
        assert.equal(await output(), 'Idle');
        await assert.rejects(
          read({ action: 'text', target: { selector: 'article', has } }),
          /Matched 2 targets/i,
        );
        const steps = [
          inFrame({ action: 'locate', ...within }),
          write(click('Review', within)),
          inFrame(gate),
          inFrame({ action: 'selection', target: note }),
          write({ action: 'fill', target: note, text: 'Reviewed' }),
          inFrame({ action: 'selection', target: note }),
          write({ action: 'select', target: region, value: 'South' }),
          inFrame({ action: 'options', target: region, selectedOnly: true }),
          inFrame({ action: 'text', target: status }),
          inFrame(formCheck('Reviewed', 'South')),
          save,
        ];
        const executed = await runBrowser('browser_program', { ...binding, steps });
        const trace = z
          .object({ complete: z.literal(true), trace: z.array(z.unknown()).length(steps.length) })
          .parse(executed).trace;
        const evidence = (value: unknown) =>
          z.object({ untrusted: z.object({ untrusted: z.unknown() }) }).parse(value).untrusted
            .untrusted;
        z.object({ matched: z.literal(true) }).parse(evidence(trace[2]));
        z.object({ value: z.literal('North 107 Open') }).parse(evidence(trace[3]));
        z.object({ value: z.literal('Reviewed') }).parse(evidence(trace[5]));
        z.object({
          options: z.tuple([z.object({ label: z.literal('South'), selected: z.literal(true) })]),
        }).parse(evidence(trace[7]));
        z.object({ text: z.literal('Open') }).parse(evidence(trace[8]));
        assert.equal(await output(), 'Review North 107 Open / Save North 107 Open');
        z.object({ untrusted: z.object({ fields: z.array(z.unknown()).length(2) }) }).parse(
          await read({ action: 'form', target: within }),
        );
        z.object({ untrusted: z.object({ elements: z.array(z.unknown()).length(2) }) }).parse(
          await read({ action: 'inspect', target: within, role: 'button' }),
        );
        await assert.rejects(
          read({ action: 'text', target: { ref: button.matches[0]!.ref } }),
          /stale/i,
        );
        await assert.rejects(act({ action: 'click', ref: button.matches[0]!.ref }), /stale/i);
        await runBrowser('browser_tab', { ...opened, action: 'close' });
      } finally {
        parent.close();
        parent.closeAllConnections();
      }
    }
    {
      const opened = z
        .object({ tabId: z.uuid() })
        .parse(await runBrowser('browser_open', { url: new URL('/board', url).href }));
      await browserModule.ipc!.call('placement', {
        id: opened.tabId,
        lease: randomUUID(),
        bounds: { x: 0, y: 0, width: 720, height: 500 },
      });
      await runBrowser('browser_wait', { ...opened, selector: '#card' });
      const binding = z
        .object({ tabId: z.uuid(), revision: z.number() })
        .parse(await runBrowser('browser_inspect', opened));
      const direct = { ...binding, action: 'drag', selector: '#move', to: { selector: '#done' } };
      await assert.rejects(
        runBrowser('browser_act', direct),
        /moved|changed|obscured/i,
        'Pointer pressed after hover moved the source',
      );
      await assert.rejects(
        runBrowser('browser_act', { ...direct, selector: '#replace' }),
        /changed|stale/i,
      );
      await assert.rejects(
        runBrowser('browser_act', { ...direct, selector: '#card', to: { selector: '#far' } }),
        /viewport/i,
      );
      await assert.rejects(
        runBrowser('browser_act', { ...direct, selector: '#card', to: { selector: '#card' } }),
        /distinct|different/i,
      );
      const target = { role: 'button', name: 'Task', within: { selector: '#work' } };
      const to = { role: 'button', name: 'Done', within: { selector: '#work' } };
      const drag = {
        action: 'drag',
        target,
        to,
        verify: { condition: { selector: 'output', text: 'Moved 1' }, timeout: 1800 },
      };
      const failId = randomUUID();
      const failed = await runBrowser('browser_program', {
        ...binding,
        programId: failId,
        steps: [{ ...drag, to: { role: 'button', name: 'Done' } }],
      });
      z.object({ ok: z.literal(false), resumeFrom: z.literal(0), stoppedAt: z.literal(0) }).parse(
        failed,
      );
      z.object({ writes: z.array(z.unknown()).length(0) }).parse(
        await runBrowser('browser_program_status', { programId: failId }),
      );
      await runBrowser('browser_wait', { ...opened, selector: 'p', text: 'Press 0', timeout: 500 });
      const programId = randomUUID();
      const plan = {
        ...binding,
        programId,
        stepBudget: 1,
        steps: [drag, { action: 'assert', target: { selector: 'output' }, contains: 'Moved 1' }],
      };
      const progress = await runBrowser('browser_program', plan);
      z.object({ ok: z.literal(true), resumeFrom: z.literal(1) }).parse(progress);
      z.object({
        writes: z.tuple([
          z.object({
            action: z.literal('drag'),
            status: z.literal('sent'),
            verified: z.literal(true),
          }),
        ]),
      }).parse(await runBrowser('browser_program_status', { programId }));
      z.object({ complete: z.literal(true) }).parse(
        await runBrowser('browser_program', { ...plan, resumeFrom: 1 }),
      );
      await runBrowser('browser_wait', { ...opened, selector: 'p', text: 'Press 1', timeout: 500 });
      const uncertainId = randomUUID();
      const uncertain = await runBrowser('browser_program', {
        ...binding,
        programId: uncertainId,
        steps: [
          {
            ...drag,
            verify: {
              condition: { selector: 'output', text: 'Never' },
              timeout: 400,
              stableMs: 50,
            },
          },
          { action: 'click', target },
        ],
      });
      z.object({
        ok: z.literal(false),
        stoppedAt: z.literal(0),
        writes: z.tuple([z.object({ action: z.literal('drag'), status: z.literal('verify') })]),
      }).parse(uncertain);
      await assert.rejects(
        runBrowser('browser_act', { ...direct, selector: '#card' }),
        /UNVERIFIED_WRITE_RETRY/,
      );
      await runBrowser('browser_wait', { ...opened, selector: 'p', text: 'Press 2', timeout: 500 });
      await runBrowser('browser_inspect', opened);
      await runBrowser('browser_tab', { ...opened, action: 'close' });
    }
    {
      const opened = z
        .object({ tabId: z.uuid() })
        .parse(await runBrowser('browser_open', { url: new URL('/choices', url).href }));
      await browserModule.ipc!.call('placement', {
        id: opened.tabId,
        lease: randomUUID(),
        bounds: { x: 0, y: 0, width: 720, height: 500 },
      });
      await runBrowser('browser_wait', { ...opened, selector: '#many' });
      const binding = z
        .object({ tabId: z.uuid(), revision: z.number() })
        .parse(await runBrowser('browser_inspect', opened));
      const assertFields = (...fields: object[]) => ({ action: 'assertForm', fields });
      const expectField = (selector: string, expected: object) => ({
        target: { selector },
        expected,
      });
      const blocked = async (step: object, reason: RegExp) => {
        const outcome = await runBrowser('browser_program', {
          ...binding,
          steps: [step, { action: 'check', target: { selector: '#notify' }, checked: true }],
        });
        const { programId } = z
          .object({
            programId: z.uuid(),
            ok: z.literal(false),
            stoppedAt: z.literal(0),
            error: z.string().regex(reason),
          })
          .parse(outcome);
        z.object({ writes: z.array(z.unknown()).length(0) }).parse(
          await runBrowser('browser_program_status', { programId }),
        );
        assert.ok(!JSON.stringify(outcome).includes('PRIVATE_EXPECTATION'));
      };
      const notifyField = expectField('#notify', { checked: false });
      await blocked(assertFields(notifyField, notifyField), /duplicate control/i);
      await blocked(
        assertFields(expectField('#partial', { checked: false })),
        /checked state did not match/i,
      );
      await blocked(
        assertFields(expectField('#secretField', { value: 'PRIVATE_EXPECTATION' })),
        /sensitive/i,
      );
      await blocked(assertFields(expectField('#routes', { selected: 'shared' })), /ambiguous/i);
      await blocked(
        assertFields(expectField('#linked', { value: 'before' })),
        /value did not match/i,
      );
      const changed = await runBrowser('browser_program', {
        ...binding,
        steps: [
          { action: 'fill', target: { selector: '#linked' }, text: 'before' },
          { action: 'select', target: { selector: '#linkedSelect' }, value: 'new' },
          assertFields(
            expectField('#linkedSelect', { selected: 'new' }),
            expectField('#linked', { value: 'before' }),
          ),
          { action: 'check', target: { selector: '#notify' }, checked: true },
        ],
      });
      const stopped = z
        .object({
          ok: z.literal(false),
          stoppedAt: z.literal(2),
          error: z.string().regex(/form check 2 failed/i),
          programId: z.uuid(),
        })
        .parse(changed);
      z.object({ writes: z.array(z.unknown()).length(2) }).parse(
        await runBrowser('browser_program_status', { programId: stopped.programId }),
      );
      z.object({ complete: z.literal(true) }).parse(
        await runBrowser('browser_program', {
          ...binding,
          steps: [
            assertFields(
              notifyField,
              expectField('#linked', { value: 'reset' }),
              expectField('#routes', { selected: [] }),
              expectField('#many', { selected: ['a'] }),
            ),
          ],
        }),
      );
      const setChecked = (selector: string, checked: boolean) =>
        runBrowser('browser_act', { ...binding, action: 'check', selector, checked });
      const stateOf = async (selector: string) =>
        z
          .object({
            untrusted: z.object({
              fields: z.tuple([z.object({ checked: z.union([z.boolean(), z.string()]) })]),
            }),
          })
          .parse(await runBrowser('browser_form', { ...binding, selector })).untrusted.fields[0]
          .checked;
      await setChecked('#delayedSwitch', true);
      assert.equal(await stateOf('#delayedSwitch'), 'true');
      z.object({ untrusted: z.object({ text: z.literal('Delay!') }) }).parse(
        await runBrowser('browser_text', { ...binding, selector: '#delayedSwitch' }),
      );
      await assert.rejects(setChecked('#rollbackSwitch', true), /did not retain/i);
      await assert.rejects(setChecked('#notify', true), /UNVERIFIED_WRITE_RETRY/);
      await runBrowser('browser_inspect', binding);
      for (const [selector, value] of [
        ['#rollbackSelect', 'Second'],
        ['#renamedSelect', 'b'],
      ]) {
        await assert.rejects(
          runBrowser('browser_act', { ...binding, action: 'select', selector, value }),
          /selection changed|did not retain/i,
        );
        await assert.rejects(setChecked('#notify', true), /UNVERIFIED_WRITE_RETRY/);
        await runBrowser('browser_inspect', binding);
      }
      await setChecked('#hoverToggle', true);
      assert.equal(
        await stateOf('#hoverToggle'),
        true,
        'hover set the desired state before the click',
      );
      assert.equal(await stateOf('#partial'), 'mixed');
      await assert.rejects(setChecked('#partial', false), /mixed/i);
      await assert.rejects(setChecked('#radio', false), /different radio/i);
      z.object({ dispatched: z.literal(true), checked: z.literal(true) }).parse(
        await setChecked('#notify', true),
      );
      z.object({ dispatched: z.literal(false), checked: z.literal(true) }).parse(
        await setChecked('#notify', true),
      );
      await setChecked('#switcher', true);
      assert.equal(await stateOf('#switcher'), 'true');
      const checks = await runBrowser('browser_program', {
        ...binding,
        steps: [
          { action: 'check', target: { selector: '#notify' }, checked: true },
          { action: 'check', target: { selector: '#notify' }, checked: false },
        ],
      });
      assert.ok(
        z.object({ complete: z.literal(true) }).safeParse(checks).success,
        JSON.stringify(checks),
      );
      z.object({
        complete: z.literal(true),
        trace: z.tuple([
          z.object({ untrusted: z.object({ dispatched: z.literal(false) }) }),
          z.object({ untrusted: z.object({ dispatched: z.literal(true) }) }),
        ]),
      }).parse(checks);
      assert.equal(await stateOf('#notify'), false);
      await assert.rejects(setChecked('#revert', true), /did not retain/i);
      await runBrowser('browser_inspect', binding);

      const pick = (selector: string, value: string | string[]) =>
        runBrowser('browser_act', { ...binding, action: 'select', selector, value });
      await assert.rejects(
        pick('#many', 'dup'),
        /ambiguous/i,
        'Duplicate values were silently resolved',
      );
      await assert.rejects(pick('#many', ['b', 'c']), /disabled/i);
      await assert.rejects(pick('#many', ['b', 'unknown']), /unavailable/i);
      await assert.rejects(pick('#one', ['x', 'y']), /multiple/i);
      await assert.rejects(pick('#locked', []), /disabled/i);
      const options = (extra: object = {}) =>
        runBrowser('browser_options', { ...binding, selector: '#many', ...extra });
      const first = z
        .object({
          untrusted: z.object({
            multiple: z.literal(true),
            total: z.literal(71),
            selectedCount: z.literal(1),
            nextOffset: z.literal(5),
            options: z.array(
              z.object({ value: z.string(), selected: z.boolean(), disabled: z.boolean() }),
            ),
          }),
        })
        .parse(await options({ limit: 5 }));
      assert.equal(first.untrusted.options[0]?.selected, true);
      assert.equal(first.untrusted.options[2]?.disabled, true);
      const results = await options({ offset: 69 });
      z.object({
        untrusted: z.object({
          nextOffset: z.null(),
          options: z.tuple([
            z.object({ value: z.literal('city 64') }),
            z.object({ value: z.literal('  padded   value ') }),
          ]),
        }),
      }).parse(results);
      const routes = (value: unknown) =>
        runBrowser('browser_act', { ...binding, action: 'select', selector: '#routes', value });
      const selectedRoutes = async () =>
        z
          .object({
            untrusted: z.object({
              options: z.array(
                z.object({
                  index: z.number(),
                  value: z.string(),
                  label: z.string(),
                  group: z.string(),
                }),
              ),
            }),
          })
          .parse(
            await runBrowser('browser_options', {
              ...binding,
              selector: '#routes',
              selectedOnly: true,
            }),
          ).untrusted.options;
      const south = { label: 'Central', group: 'South' };
      await routes([south, { label: 'Port' }, 'north']);
      await blocked(
        assertFields(expectField('#routes', { selected: [south, 'north'] })),
        /selection did not match/i,
      );
      z.object({ complete: z.literal(true) }).parse(
        await runBrowser('browser_program', {
          ...binding,
          steps: [
            assertFields(expectField('#routes', { selected: ['north', { label: 'Port' }, south] })),
          ],
        }),
      );
      const expectedRoutes = [
        { index: 1, value: 'north', label: 'Harbor', group: 'North' },
        { index: 2, value: 'shared', label: 'Central', group: 'South' },
        { index: 3, value: 'shared', label: 'Port', group: 'South' },
      ];
      assert.deepEqual(await selectedRoutes(), expectedRoutes);
      await assert.rejects(routes({ label: 'Central' }), /ambiguous/i);
      await assert.rejects(
        routes({ label: 'Central', group: 'South', value: 'north' }),
        /unavailable/i,
      );
      await assert.rejects(routes([south, { label: 'Closed' }]), /disabled/i);
      await assert.rejects(routes(['north', { label: 'Harbor' }]), /distinct/i);
      await assert.rejects(routes('shared'), /ambiguous/i);
      assert.deepEqual(await selectedRoutes(), expectedRoutes);
      const routeTarget = { role: 'listbox', name: 'Routes' };
      const routed = await runBrowser('browser_program', {
        ...binding,
        steps: [
          {
            action: 'select',
            target: routeTarget,
            value: { label: 'Central', value: 'shared', group: 'North' },
          },
          { action: 'options', target: routeTarget, selectedOnly: true },
        ],
      });
      z.object({
        complete: z.literal(true),
        trace: z.tuple([
          z.object({ status: z.literal('ok') }),
          z.object({
            untrusted: z.object({
              options: z.tuple([z.object({ index: z.literal(0), group: z.literal('North') })]),
            }),
          }),
        ]),
      }).parse(routed);
      const selected = ['city 64', 'b'];
      const target = { role: 'listbox', name: 'Cities' };
      const invalid = randomUUID();
      const failed = await runBrowser('browser_program', {
        ...binding,
        programId: invalid,
        steps: [{ action: 'select', target, value: ['b', 'dup'] }],
      });
      z.object({ ok: z.literal(false), resumeFrom: z.literal(0) }).parse(failed);
      z.object({ writes: z.array(z.unknown()).length(0) }).parse(
        await runBrowser('browser_program_status', { programId: invalid }),
      );
      const progress = await runBrowser('browser_program', {
        ...binding,
        steps: [
          {
            action: 'select',
            target,
            value: selected,
            verify: { condition: { selector: 'output', text: 'Events 1 1 b,city 64' } },
          },
          { action: 'options', target, selectedOnly: true },
        ],
      });
      z.object({
        complete: z.literal(true),
        trace: z.tuple([
          z.object({ untrusted: z.object({ verified: z.literal(true) }) }),
          z.object({
            untrusted: z.object({
              selectedCount: z.literal(2),
              options: z.tuple([
                z.object({ value: z.literal('b') }),
                z.object({ value: z.literal('city 64') }),
              ]),
            }),
          }),
        ]),
      }).parse(progress);
      z.object({
        untrusted: z.object({
          fields: z.tuple([
            z.object({
              multiple: z.literal(true),
              selectedCount: z.literal(2),
              optionCount: z.literal(71),
              optionsTruncated: z.literal(true),
            }),
          ]),
        }),
      }).parse(await runBrowser('browser_form', { ...binding, selector: '#many' }));
      await pick('#many', []);
      await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'Events 2 2 empty' });
      await pick('#many', ['  padded   value ']);
      z.object({
        untrusted: z.object({
          options: z.tuple([z.object({ value: z.literal('  padded   value ') })]),
        }),
      }).parse(await options({ selectedOnly: true }));
      await assert.rejects(pick('#one', ''), /disabled/i);
      await pick('#one', 'y');
      z.object({
        untrusted: z.object({ options: z.tuple([z.object({ value: z.literal('y') })]) }),
      }).parse(
        await runBrowser('browser_options', { ...binding, selector: '#one', selectedOnly: true }),
      );
      await assert.rejects(pick('#reset', 'y'), /selection changed/i);
      await assert.rejects(pick('#one', 'x'), /UNVERIFIED_WRITE_RETRY/);
      await runBrowser('browser_inspect', opened);
      await runBrowser('browser_tab', { ...opened, action: 'close' });
    }
    {
      const fixture = createServer((_request, response) => {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(
          `<!doctype html><button id="cover" onclick="document.querySelector('aside').hidden=false">Cover</button><button id="reload" onclick="document.querySelector('iframe').src+='?again'">Reload</button><output>Events 1 1 b,city 64</output><br><iframe title="Choices" width="640" height="350" src="${url}/choices"></iframe><aside hidden style="position:fixed;inset:40px 0 0;background:white"></aside>`,
        );
      });
      await new Promise<void>((resolve, reject) => {
        fixture.on('error', reject);
        fixture.listen(0, '127.0.0.1', resolve);
      });
      try {
        const port = fixture.address();
        assert.ok(port && typeof port !== 'string');
        const opened = z
          .object({ tabId: z.uuid() })
          .parse(
            await runBrowser('browser_open', { url: 'http://127.0.0.1:' + port.port + '/host' }),
          );
        await browserModule.ipc!.call('placement', {
          id: opened.tabId,
          lease: randomUUID(),
          bounds: { x: 0, y: 0, width: 720, height: 500 },
        });
        await runBrowser('browser_wait', { ...opened, selector: 'iframe' });
        const binding = z
          .object({ tabId: z.uuid(), revision: z.number() })
          .parse(await runBrowser('browser_inspect', opened));
        const list = async () =>
          z
            .object({
              untrusted: z.object({
                frames: z.tuple([z.object({ frameId: z.string(), origin: z.literal(url) })]),
              }),
            })
            .parse(await runBrowser('browser_frame_read', { ...binding, action: 'list' })).untrusted
            .frames[0];
        const { frameId } = await list();
        const read = (request: object) =>
          runBrowser('browser_frame_read', { ...binding, frameId, ...request });
        const act = (request: object) =>
          runBrowser('browser_frame_act', { ...binding, frameId, ...request });
        const inspect = async (id: string) =>
          z
            .object({ untrusted: z.object({ fields: z.tuple([z.object({ ref: z.string() })]) }) })
            .parse(await read({ frameId: id, action: 'form', selector: '#many' })).untrusted
            .fields[0].ref;
        const ref = await inspect(frameId);
        const checkRef = async (selector: string) =>
          z
            .object({ untrusted: z.object({ fields: z.tuple([z.object({ ref: z.string() })]) }) })
            .parse(await read({ action: 'form', selector })).untrusted.fields[0].ref;
        const delayed = await checkRef('#delayedSwitch');
        z.object({ dispatched: z.literal(true), checked: z.literal(true) }).parse(
          await act({ action: 'check', ref: delayed, checked: true }),
        );
        const rolledBack = await runBrowser('browser_program', {
          ...binding,
          steps: [
            {
              action: 'frameAct',
              frameId,
              request: {
                action: 'select',
                ref: await checkRef('#rollbackSelect'),
                value: 'Second',
              },
            },
            {
              action: 'frameAct',
              frameId,
              request: { action: 'check', ref: await checkRef('#notify'), checked: true },
            },
          ],
        });
        z.object({
          ok: z.literal(false),
          stoppedAt: z.literal(0),
          writes: z.tuple([z.object({ status: z.literal('verify') })]),
        }).parse(rolledBack);
        await runBrowser('browser_inspect', binding);
        const notify = await checkRef('#notify');
        const toggle = { action: 'check', ref: notify, checked: true };
        await assert.rejects(
          act({ ...toggle, ref: await checkRef('#radio'), checked: false }),
          /different radio/i,
        );
        z.object({
          dispatched: z.literal(true),
          verified: z.literal(true),
          checked: z.literal(true),
        }).parse(
          await act({
            ...toggle,
            verify: { condition: { selector: '#notify', state: 'checked' }, timeout: 2000 },
          }),
        );
        z.object({ dispatched: z.literal(false), checked: z.literal(true) }).parse(
          await act(toggle),
        );
        const checks = await runBrowser('browser_program', {
          ...binding,
          steps: [
            { action: 'frameAct', frameId, request: toggle },
            { action: 'frameAct', frameId, request: { ...toggle, checked: false } },
            {
              action: 'frameAct',
              frameId,
              request: { ...toggle, ref: await checkRef('#switcher') },
            },
          ],
        });
        z.object({
          complete: z.literal(true),
          trace: z.tuple([
            z.object({ untrusted: z.object({ dispatched: z.literal(false) }) }),
            z.object({ untrusted: z.object({ dispatched: z.literal(true) }) }),
            z.object({ untrusted: z.object({ dispatched: z.literal(true) }) }),
          ]),
        }).parse(checks);
        z.object({
          untrusted: z.object({ fields: z.tuple([z.object({ checked: z.literal(false) })]) }),
        }).parse(await read({ action: 'form', selector: '#notify' }));
        z.object({
          untrusted: z.object({ fields: z.tuple([z.object({ checked: z.literal('true') })]) }),
        }).parse(await read({ action: 'form', selector: '#switcher' }));
        const routeRef = z
          .object({ untrusted: z.object({ fields: z.tuple([z.object({ ref: z.string() })]) }) })
          .parse(await read({ action: 'form', selector: '#routes' })).untrusted.fields[0].ref;
        await assert.rejects(
          act({ action: 'select', ref: routeRef, value: { label: 'Central' } }),
          /ambiguous/i,
        );
        const routeProgram = await runBrowser('browser_program', {
          ...binding,
          steps: [
            {
              action: 'frameAct',
              frameId,
              request: {
                action: 'select',
                ref: routeRef,
                value: [
                  { label: 'Central', group: 'North' },
                  { label: 'Central', group: 'South' },
                ],
              },
            },
            {
              action: 'frameRead',
              frameId,
              request: { action: 'options', ref: routeRef, selectedOnly: true },
            },
          ],
        });
        z.object({ complete: z.literal(true) }).parse(routeProgram);
        z.object({
          untrusted: z.object({
            options: z.tuple([
              z.object({ index: z.literal(0) }),
              z.object({ index: z.literal(2) }),
            ]),
          }),
        }).parse(await read({ action: 'options', ref: routeRef, selectedOnly: true }));
        const pick = {
          action: 'select',
          ref,
          value: ['city 64', 'b'],
          verify: {
            condition: { selector: 'output', text: 'Events 1 1 b,city 64' },
            timeout: 2000,
          },
        };
        const choices = { action: 'options', ref, selectedOnly: true };
        z.object({
          untrusted: z.object({
            total: z.literal(71),
            options: z.tuple([
              z.object({ value: z.literal('city 64') }),
              z.object({ value: z.literal('  padded   value ') }),
            ]),
          }),
        }).parse(await read({ action: 'options', ref, offset: 69 }));
        await assert.rejects(act({ ...pick, value: ['b', 'c'] }), /disabled/i);
        await assert.rejects(act({ ...pick, value: 'dup' }), /ambiguous/i);
        z.object({ verified: z.literal(true), dispatched: z.literal(true) }).parse(await act(pick));
        z.object({
          untrusted: z.object({
            selectedCount: z.literal(2),
            options: z.tuple([
              z.object({ value: z.literal('b') }),
              z.object({ value: z.literal('city 64') }),
            ]),
          }),
        }).parse(await read(choices));
        const programId = randomUUID();
        const result = await runBrowser('browser_program', {
          ...binding,
          programId,
          steps: [
            {
              action: 'frameAct',
              frameId,
              request: {
                action: 'select',
                ref,
                value: [],
                verify: { condition: { selector: 'output', text: 'Events 2 2 empty' } },
              },
            },
            { action: 'frameRead', frameId, request: choices },
          ],
        });
        z.object({
          complete: z.literal(true),
          trace: z.tuple([
            z.object({ status: z.literal('ok') }),
            z.object({ status: z.literal('ok') }),
          ]),
        }).parse(result);
        z.object({
          untrusted: z.object({ options: z.tuple([]), selectedCount: z.literal(0) }),
        }).parse(await read(choices));
        z.object({ writes: z.tuple([z.object({ verified: z.literal(true) })]) }).parse(
          await runBrowser('browser_program_status', { programId }),
        );
        await runBrowser('browser_act', { ...binding, selector: '#reload', action: 'click' });
        await assert.rejects(read(choices), /Frame changed/i);
        await assert.rejects(act(pick), /Frame changed/i);
        const replacement = (await list()).frameId;
        assert.notEqual(replacement, frameId);
        await assert.rejects(read({ ...choices, frameId: replacement }), /stale/i);
        const fresh = await inspect(replacement);
        await runBrowser('browser_act', { ...binding, selector: '#cover', action: 'click' });
        await assert.rejects(read({ ...choices, frameId: replacement, ref: fresh }), /obscured/i);
        await assert.rejects(
          act({ action: 'select', frameId: replacement, ref: fresh, value: 'b' }),
          /obscured/i,
        );
        await runBrowser('browser_tab', { ...opened, action: 'close' });
      } finally {
        fixture.close();
      }
    }
    const listPage = z
      .object({ tabId: z.uuid() })
      .parse(await runBrowser('browser_open', { url: new URL('/scroll-test', url).href }));
    await browserModule.ipc!.call('placement', {
      id: listPage.tabId,
      lease: randomUUID(),
      bounds: { x: 0, y: 0, width: 720, height: 500 },
    });
    await runBrowser('browser_wait', { ...listPage, selector: '#recycle article' });
    {
      const context = z.object({
        revision: z.number(),
        containers: z.array(
          z.object({
            containerRef: z.string(),
            horizontal: z.boolean(),
            vertical: z.boolean(),
            minX: z.number(),
            x: z.number(),
            y: z.number(),
          }),
        ),
      });
      const inspect = async () =>
        context.parse(
          await runBrowser('browser_scroll_context', { ...listPage, selector: '#cell' }),
        );
      const initial = await inspect();
      assert.equal(initial.containers[0]?.minX, -400);
      assert.equal(initial.containers[1]?.vertical, true);
      const request = {
        ...listPage,
        revision: initial.revision,
        selector: '#cell',
        dx: -800,
        dy: 0,
      };
      const direct = await runBrowser('browser_scroll', request);
      z.object({ moved: z.literal(false), resultX: z.literal('not-scrollable') }).parse(direct);
      const slide = await runBrowser('browser_scroll', { ...request, nearest: true });
      z.object({
        moved: z.literal(true),
        deltaX: z.literal(-400),
        atLeft: z.literal(true),
        resultX: z.literal('moved'),
        resultY: z.literal('idle'),
      }).parse(slide);
      const edge = await runBrowser('browser_scroll', { ...request, nearest: true });
      z.object({ moved: z.literal(false), resultX: z.literal('boundary') }).parse(edge);
      assert.equal((await inspect()).containers[1]?.y, 0);
      const move = await runBrowser('browser_program', {
        ...listPage,
        revision: initial.revision,
        steps: [{ action: 'scroll', target: { selector: '#cell' }, nearest: true, dy: 42 }],
      });
      z.object({ ok: z.literal(true) }).parse(move);
      assert.equal((await inspect()).containers[1]?.y, 42);
      const back = await runBrowser('browser_scroll', {
        ...listPage,
        ref: initial.containers[0]?.containerRef,
        dx: 400,
        dy: 0,
      });
      z.object({ x: z.literal(0), atRight: z.literal(true) }).parse(back);
    }
    const listScope = z
      .object({ tabId: z.uuid(), revision: z.number() })
      .parse(await runBrowser('browser_inspect', listPage));
    const readList = {
      ...listScope,
      selector: 'article',
      key: 'sku',
      fields: { sku: { selector: 'b' }, item: { selector: 'span' } },
      settleMs: 100,
    };
    for (const [container, count] of [
      ['#lazy', 18],
      ['#recycle', 20],
    ] as const) {
      const data = await runBrowser('browser_collect', {
        ...readList,
        container,
        summary: { columns: ['sku'], expectedRows: count, includeRows: true },
      });
      z.object({
        untrusted: z.object({
          summary: z.object({
            complete: z.literal(true),
            columns: z.object({
              sku: z.object({
                valid: z.literal(count),
                sum: z.literal(String(((count - 1) * count) / 2)),
              }),
            }),
          }),
        }),
      }).parse(data);
      const collected = z
        .object({
          reason: z.string(),
          duplicates: z.number(),
          untrusted: z.object({ rows: z.array(z.object({ sku: z.string(), item: z.string() })) }),
        })
        .parse(data);
      assert.equal(collected.reason, 'end-observed', JSON.stringify(data));
      assert.ok(collected.duplicates > 0);
      assert.deepEqual(
        collected.untrusted.rows,
        Array.from({ length: count }, (_, i) => ({ sku: String(i), item: 'Item ' + i })),
      );
    }
    {
      const inspectCell = async () =>
        z
          .object({ untrusted: z.object({ matches: z.array(z.object({ ref: z.string() })) }) })
          .parse(await runBrowser('browser_locate', { ...listPage, selector: '#cell' })).untrusted
          .matches[0]!.ref;
      const before = await inspectCell();
      const request = { ...listScope, reason: 'manual' };
      const programId = randomUUID();
      const plan = {
        ...listScope,
        programId,
        stepBudget: 1,
        steps: [
          { action: 'read', target: { selector: '#cell' }, saveAs: 'prior' },
          { action: 'hover', target: { selector: '#cell' } },
        ],
      };
      const reduced = z.object({
        resumeFrom: z.literal(1),
        trace: z.tuple([
          z.object({ omittedChars: z.number().positive(), untrusted: z.never().optional() }),
        ]),
      });
      reduced.parse(await runBrowser('browser_program', { ...plan, resultSteps: [1] }));
      const status = () => runBrowser('browser_program_status', { programId });
      const preflight = (overrides: object = {}) =>
        runBrowser('browser_validate', {
          command: 'browser_program',
          input: { ...plan, resumeFrom: 1, resultSteps: [], ...overrides },
        });
      const rejected = z.object({
        valid: z.literal(false),
        executed: z.literal(false),
        errors: z.tuple([z.object({ code: z.literal('checkpoint') })]),
      });
      rejected.parse(await preflight({ resumeFrom: 0 }));
      rejected.parse(
        await preflight({
          steps: [plan.steps[0], { action: 'read', target: { selector: '#cell' } }],
        }),
      );
      z.object({
        valid: z.literal(true),
        executed: z.literal(false),
        checkpoint: z.object({ state: z.literal('checkpoint'), nextStep: z.literal(1) }),
      }).parse(await preflight());
      z.object({ recovery: z.object({ resumeFrom: z.literal(1) }) }).parse(await status());
      const handoff = () => runBrowser('browser_handoff', request);
      const state = async () =>
        z
          .object({
            paused: z.boolean(),
            handoff: z.object({ tabId: z.uuid(), reason: z.string() }).optional(),
          })
          .parse(await browserModule.ipc!.call('state', session));
      await assert.rejects(
        runBrowser('browser_handoff', { ...request, revision: request.revision + 1 }),
        /revision/,
      );
      const other = z
        .object({ tabId: z.uuid() })
        .parse(await runBrowser('browser_open', { url: new URL('/scroll-test', url).href }));
      await assert.rejects(handoff(), /Tab changed/);
      await runBrowser('browser_tab', { ...other, action: 'close' });
      assert.equal((await state()).paused, false);
      z.object({ paused: z.literal(true), awaitingUser: z.literal(true) }).parse(await handoff());
      assert.deepEqual((await state()).handoff, { tabId: listPage.tabId, reason: 'manual' });
      await assert.rejects(runBrowser('browser_tabs'), /paused/);
      await assert.rejects(runBrowser('browser_open', { url }), /paused/);
      await browserModule.ipc!.call('action', { scope: session, action: { type: 'resume' } });
      assert.equal((await state()).handoff, undefined);
      await assert.rejects(handoff(), /revision/);
      const checkpoint = await status();
      rejected.parse(await preflight());
      assert.doesNotMatch(
        JSON.stringify(checkpoint),
        /"resumeFrom"/,
        'Recovery advertised a stale checkpoint after handoff: ' + JSON.stringify(checkpoint),
      );
      await assert.rejects(
        runBrowser('browser_act', { ...listPage, action: 'hover', ref: before }),
        /inspect/i,
        'An unversioned action was allowed after handoff',
      );
      const resumed = z
        .object({
          tabs: z.array(
            z.object({
              tabId: z.uuid(),
              revision: z.number(),
              requiresInspection: z.boolean().optional(),
            }),
          ),
        })
        .parse(await runBrowser('browser_tabs'))
        .tabs.find((t) => t.tabId === listPage.tabId)!;
      assert.equal(resumed.requiresInspection, true);
      const updated = { ...listPage, revision: resumed.revision };
      await assert.rejects(
        runBrowser('browser_act', { ...updated, action: 'hover', selector: '#cell' }),
        /HANDOFF_REVIEW_REQUIRED/,
      );
      await assert.rejects(
        runBrowser('browser_program', {
          ...updated,
          steps: [{ action: 'hover', target: { selector: '#cell' } }],
        }),
        /HANDOFF_REVIEW_REQUIRED/,
      );
      await assert.rejects(
        runBrowser('browser_scroll', { ...listPage, dy: 5 }),
        /HANDOFF_REVIEW_REQUIRED/,
      );
      await assert.rejects(
        runBrowser('browser_tab', { ...updated, action: 'reload' }),
        /HANDOFF_REVIEW_REQUIRED/,
      );
      const fresh = z
        .object({ revision: z.number() })
        .parse(await runBrowser('browser_inspect', listPage));
      assert.ok(fresh.revision > request.revision);
      const invalidated = z.object({
        reason: z.literal('revision-changed'),
        revision: z.literal(request.revision),
        currentRevision: z.literal(fresh.revision),
        tabId: z.literal(request.tabId),
      });
      const staleStatus = z.object({
        programs: z.tuple([z.object({ nextStep: z.literal(1), invalidated })]),
        recovery: z.object({
          state: z.literal('checkpoint'),
          resumeFrom: z.never().optional(),
          invalidated,
          steps: z.tuple([z.object({ index: z.literal(0), status: z.literal('ok') })]),
        }),
      });
      staleStatus.parse(checkpoint);
      staleStatus.parse(await status());
      const saved = await runBrowser('browser_program_results', { programId, names: ['prior'] });
      z.object({
        untrusted: z.object({
          results: z.tuple([
            z.object({ revision: z.literal(request.revision), text: z.literal('First') }),
          ]),
        }),
      }).parse(saved);
      await assert.rejects(
        runBrowser('browser_program', { ...plan, ...fresh, resumeFrom: 1 }),
        /checkpoint page changed/i,
      );
      const continuation = await runBrowser('browser_program', {
        ...updated,
        programId: randomUUID(),
        steps: [
          {
            action: 'compareText',
            target: { selector: '#cell' },
            fromProgramId: programId,
            name: 'prior',
            expect: 'same',
          },
        ],
      });
      z.object({ ok: z.literal(true), complete: z.literal(true) }).parse(continuation);
      const after = await inspectCell();
      assert.notEqual(before, after, 'The previous element reference survived handoff');
      await assert.rejects(
        runBrowser('browser_act', { ...listPage, ...fresh, action: 'hover', ref: before }),
        /ref|inspect|stale/i,
      );
      await runBrowser('browser_act', { ...listPage, ...fresh, action: 'hover', ref: after });
      await runBrowser('browser_handoff', { ...request, ...fresh });
      await browserModule.ipc!.call('action', {
        scope: session,
        action: { type: 'close', id: listPage.tabId },
      });
      assert.equal((await state()).paused, true);
      assert.equal((await state()).handoff, undefined);
      await browserModule.ipc!.call('action', { scope: session, action: { type: 'resume' } });
    }
    {
      const slow = z
        .object({ tabId: z.uuid() })
        .parse(await runBrowser('browser_open', { url: new URL('/slow-scroll', url).href }));
      await browserModule.ipc!.call('placement', {
        id: slow.tabId,
        lease: randomUUID(),
        bounds: { x: 0, y: 0, width: 720, height: 500 },
      });
      await runBrowser('browser_wait', { ...slow, selector: 'article' });
      const stamp = z
        .object({ tabId: z.uuid(), revision: z.number() })
        .parse(await runBrowser('browser_inspect', slow));
      const plan = {
        ...stamp,
        busy: '#loading',
        endMarker: 'footer',
        selector: 'article',
        container: 'section',
        key: 'sku',
        fields: { sku: { selector: 'b' }, amount: { selector: 'span' } },
        settleMs: 100,
        summary: { columns: ['amount'], expectedRows: 10, includeRows: true },
      };
      const report = await runBrowser('browser_collect', plan);
      assert.doesNotMatch(
        JSON.stringify(report),
        /"sku":"999"/,
        'Busy list placeholder was counted',
      );
      const completed = z
        .object({
          reason: z.literal('end-observed'),
          count: z.literal(10),
          duplicates: z.number().positive(),
          untrusted: z.object({
            rows: z.array(z.object({ sku: z.string(), amount: z.string() })),
            summary: z.object({
              complete: z.literal(true),
              columns: z.object({
                amount: z.object({ sum: z.literal('55'), max: z.literal('10') }),
              }),
            }),
          }),
        })
        .parse(report);
      assert.deepEqual(
        completed.untrusted.rows,
        Array.from({ length: 10 }, (_, i) => ({ sku: String(i + 1), amount: String(i + 1) })),
      );
      await runBrowser('browser_wait', { ...slow, selector: 'output', text: 'Batch 2' });
      const missing = await runBrowser('browser_collect', {
        ...plan,
        endMarker: '#never',
        timeout: 700,
      });
      z.object({
        reason: z.literal('end-unconfirmed'),
        count: z.literal(0),
        scrolls: z.literal(0),
        untrusted: z.object({ summary: z.object({ complete: z.literal(false) }) }),
      }).parse(missing);
      await runBrowser('browser_tab', { ...slow, action: 'close' });
    }

    {
      const opened = z
        .object({ tabId: z.uuid() })
        .parse(await runBrowser('browser_open', { url: new URL('/pending-pages', url).href }));
      await browserModule.ipc!.call('placement', {
        id: opened.tabId,
        lease: randomUUID(),
        bounds: { x: 0, y: 0, width: 720, height: 500 },
      });
      await runBrowser('browser_wait', { ...opened, selector: 'article' });
      const stamp = z
        .object({ tabId: z.uuid(), revision: z.number() })
        .parse(await runBrowser('browser_inspect', opened));
      const request = {
        ...stamp,
        selector: 'article',
        key: 'id',
        fields: { id: {} },
        settleMs: 100,
        timeout: 2500,
        summary: { columns: ['id'], expectedRows: 1 },
      };
      const wrong = await runBrowser('browser_paginate', {
        ...request,
        next: { selector: '#wrong', name: 'Next' },
      });
      assert.equal(
        z.object({ reason: z.string() }).parse(wrong).reason,
        'next-changed',
        'Disabled replacement must not certify the last page',
      );
      z.object({
        clicks: z.literal(0),
        untrusted: z.object({ summary: z.object({ complete: z.literal(false) }) }),
      }).parse(wrong);
      const next = { selector: '#more', name: 'Next' };
      const full = await runBrowser('browser_paginate', {
        ...request,
        next,
        busy: '#loader',
        summary: { columns: ['id'], expectedRows: 3, includeRows: true },
      });
      z.object({
        reason: z.literal('next-disabled'),
        clicks: z.literal(2),
        count: z.literal(3),
        untrusted: z.object({
          rows: z.tuple([
            z.object({ id: z.literal('1') }),
            z.object({ id: z.literal('2') }),
            z.object({ id: z.literal('3') }),
          ]),
          summary: z.object({
            complete: z.literal(true),
            columns: z.object({ id: z.object({ sum: z.literal('6') }) }),
          }),
        }),
      }).parse(full);
      const blocked = await runBrowser('browser_paginate', {
        ...request,
        next,
        endMarker: 'footer[hidden]',
        timeout: 600,
      });
      z.object({
        reason: z.literal('end-unconfirmed'),
        clicks: z.literal(0),
        untrusted: z.object({ summary: z.object({ complete: z.literal(false) }) }),
      }).parse(blocked);
      const final = await runBrowser('browser_paginate', {
        ...request,
        next,
        endMarker: 'footer',
      });
      z.object({ reason: z.literal('next-disabled'), clicks: z.literal(0) }).parse(final);
      await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'Clicks 2' });
      await runBrowser('browser_tab', { ...opened, action: 'close' });
    }
    {
      const opened = z
        .object({ tabId: z.uuid() })
        .parse(await runBrowser('browser_open', { url: new URL('/large-pages', url).href }));
      await browserModule.ipc!.call('placement', {
        id: opened.tabId,
        lease: randomUUID(),
        bounds: { x: 0, y: 0, width: 720, height: 500 },
      });
      await runBrowser('browser_wait', { ...opened, selector: 'article' });
      const source = z
        .object({ tabId: z.uuid(), revision: z.number() })
        .parse(await runBrowser('browser_inspect', opened));
      const request = {
        ...source,
        selector: 'article',
        key: 'id',
        fields: { id: { selector: 'b' }, amount: { selector: 'span' }, note: { selector: 'i' } },
        next: { selector: 'button', name: 'Next group' },
        limit: 500,
        settleMs: 100,
        summary: { columns: ['amount'], expectedRows: 397 },
      };
      const report = await runBrowser('browser_paginate', request);
      const result = z
        .object({
          reason: z.literal('next-disabled'),
          count: z.literal(397),
          clicks: z.literal(3),
          duplicates: z.literal(3),
          pages: z.array(z.object({ offset: z.number(), added: z.number() })),
          untrusted: z.object({
            rows: z.tuple([]),
            summary: z.object({
              complete: z.literal(true),
              columns: z.object({
                amount: z.object({
                  valid: z.literal(397),
                  sum: z.literal('15.94'),
                  min: z.literal('-0.02'),
                  max: z.literal('0.1'),
                }),
              }),
            }),
          }),
        })
        .parse(report);
      assert.deepEqual(
        result.pages.map((page) => [page.offset, page.added]),
        [
          [0, 100],
          [100, 99],
          [199, 99],
          [298, 99],
        ],
      );
      assert.doesNotMatch(JSON.stringify(report), /private-row-data|record-/);
      await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'Advances 3' });
      await runBrowser('browser_tab', { ...opened, action: 'close' });
    }
    {
      const paged = z
        .object({ tabId: z.uuid() })
        .parse(await runBrowser('browser_open', { url: new URL('/pages-test', url).href }));
      await browserModule.ipc!.call('placement', {
        id: paged.tabId,
        lease: randomUUID(),
        bounds: { x: 0, y: 0, width: 720, height: 500 },
      });
      await runBrowser('browser_wait', { ...paged, selector: 'article' });
      const source = z
        .object({ tabId: z.uuid(), revision: z.number() })
        .parse(await runBrowser('browser_inspect', paged));
      const plan = {
        ...source,
        selector: 'article',
        fields: { sku: { selector: 'b' }, item: { selector: 'span' } },
        key: 'sku',
        settleMs: 120,
      };
      const many = await runBrowser('browser_paginate', {
        summary: { columns: ['sku'], expectedRows: 3 },
        ...plan,
        next: { selector: 'button', name: 'Next page' },
      });
      z.object({
        reason: z.literal('next-ambiguous'),
        clicks: z.literal(0),
        untrusted: z.object({
          rows: z.tuple([]),
          summary: z.object({
            complete: z.literal(false),
            columns: z.object({ sku: z.object({ sum: z.literal('6') }) }),
          }),
        }),
      }).parse(many);
      const changed = await runBrowser('browser_paginate', {
        ...plan,
        next: { selector: '#next', name: 'Wrong label' },
      });
      z.object({ reason: z.literal('next-changed'), clicks: z.literal(0) }).parse(changed);
      const result = await runBrowser('browser_paginate', {
        summary: { columns: ['sku'], expectedRows: 7, includeRows: true },
        ...plan,
        next: { selector: '#next', name: 'Next page' },
      });
      const table = z
        .object({
          reason: z.string(),
          clicks: z.number(),
          duplicates: z.number(),
          pages: z.array(z.object({ offset: z.number() })),
          untrusted: z.object({ rows: z.array(z.object({ sku: z.string(), item: z.string() })) }),
        })
        .parse(result);
      assert.equal(table.reason, 'next-disabled', JSON.stringify(result));
      assert.equal(table.clicks, 2);
      assert.equal(table.duplicates, 1);
      assert.deepEqual(
        table.pages.map((entry) => entry.offset),
        [0, 3, 5],
      );
      assert.deepEqual(
        table.untrusted.rows,
        Array.from({ length: 7 }, (_, n) => ({ sku: String(n + 1), item: 'Item ' + (n + 1) })),
      );
      z.object({
        untrusted: z.object({
          summary: z.object({
            complete: z.literal(true),
            columns: z.object({ sku: z.object({ sum: z.literal('28'), valid: z.literal(7) }) }),
          }),
        }),
      }).parse(result);
      const stalled = await runBrowser('browser_paginate', {
        ...plan,
        next: { selector: '#stuck', name: 'No change' },
        timeout: 600,
      });
      z.object({
        reason: z.literal('unconfirmed-transition'),
        clicks: z.literal(1),
        count: z.literal(2),
      }).parse(stalled);
      await runBrowser('browser_wait', { ...paged, selector: 'output', text: 'Clicks 3' });
      const switched = await runBrowser('browser_paginate', {
        ...plan,
        next: { selector: '#switch', name: 'More' },
      });
      z.object({
        reason: z.literal('page-changed'),
        clicks: z.literal(0),
        count: z.literal(2),
      }).parse(switched);
      await runBrowser('browser_wait', { ...paged, selector: 'output', text: 'Clicks 3' });
      const navigated = await runBrowser('browser_paginate', {
        ...plan,
        next: { selector: '#leave', name: 'Leave' },
      });
      z.object({
        reason: z.literal('navigation'),
        clicks: z.literal(1),
        count: z.literal(2),
      }).parse(navigated);
      await runBrowser('browser_wait', { ...paged, selector: '#lazy' });
      await runBrowser('browser_tab', { ...paged, action: 'close' });
    }

    console.log(
      'Browser table smoke passed for nested scrolling, recycled and lazy lists, asynchronous pages, exact summaries and navigation.',
    );
  } finally {
    await browserModule.ipc!.call('clear', undefined);
    site.close();
    win.destroy();
    closeDatabase();
  }
}
void run().then(
  () => app.quit(),
  (error: unknown) => {
    console.error(error);
    app.exit(1);
  },
);
