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
  openDatabase([browserModule]);
  browserModule.register?.();
  const session = randomUUID();
  const runBrowser = (name: string, input: object = {}) =>
    executeDomainCommand(name, input, undefined, session);
  const site = createServer((request, response) => {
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
          document.querySelector('main').innerHTML=Array.from({length:100},(_,i)=>'<article><b>record-'+(first+i)+'</b><span>'+((first+i)%2===0?'0.1':'-0.02')+'</span><em>'+((first+i)%2===0?'Credit':'Debit')+'</em><i>'+('private-row-data-'.repeat(6))+'</i></article>').join('');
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
        const row=i=>'<article><b>'+i+'</b><span>'+i+'</span><em>'+(i%2?'Odd':'Even')+'</em></article>';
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
    for (const grouped of [false, true]) {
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
        fields: {
          sku: { selector: 'b' },
          amount: { selector: 'span' },
          parity: { selector: 'em' },
        },
        settleMs: 100,
        summary: {
          columns: ['amount'],
          expectedRows: 10,
          includeRows: true,
          ...(grouped
            ? {
                groupBy: ['parity'],
                rank: { by: 'amount', order: 'desc', limit: 2, fields: ['sku'] },
              }
            : {}),
        },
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
              ...(grouped
                ? {
                    groups: z.tuple([
                      z.object({
                        key: z.object({ parity: z.literal('Odd') }),
                        ranking: z.object({
                          tiedAtLimit: z.literal(false),
                          rows: z.tuple([
                            z.object({
                              index: z.literal(8),
                              value: z.literal('9'),
                              fields: z.strictObject({ sku: z.literal('9') }),
                            }),
                            z.object({
                              index: z.literal(6),
                              value: z.literal('7'),
                              fields: z.strictObject({ sku: z.literal('7') }),
                            }),
                          ]),
                        }),
                        count: z.literal(5),
                        columns: z.object({
                          amount: z.object({ sum: z.literal('25'), max: z.literal('9') }),
                        }),
                      }),
                      z.object({
                        key: z.object({ parity: z.literal('Even') }),
                        ranking: z.object({
                          tiedAtLimit: z.literal(false),
                          rows: z.tuple([
                            z.object({
                              index: z.literal(9),
                              value: z.literal('10'),
                              fields: z.strictObject({ sku: z.literal('10') }),
                            }),
                            z.object({
                              index: z.literal(7),
                              value: z.literal('8'),
                              fields: z.strictObject({ sku: z.literal('8') }),
                            }),
                          ]),
                        }),
                        count: z.literal(5),
                        columns: z.object({
                          amount: z.object({ sum: z.literal('30'), max: z.literal('10') }),
                        }),
                      }),
                    ]),
                  }
                : {
                    columns: z.object({
                      amount: z.object({ sum: z.literal('55'), max: z.literal('10') }),
                    }),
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
    for (const mode of ['total', 'grouped', 'ranked']) {
      const grouped = mode === 'grouped';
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
        fields: {
          id: { selector: 'b' },
          amount: { selector: 'span' },
          note: { selector: 'i' },
          kind: { selector: 'em' },
        },
        next: { selector: 'button', name: 'Next group' },
        limit: 500,
        settleMs: 100,
        summary: {
          columns: ['amount'],
          expectedRows: 397,
          ...(grouped ? { groupBy: ['kind'] } : {}),
          ...(mode === 'ranked'
            ? { rank: { by: 'amount', order: 'asc', limit: 3, fields: ['id'] } }
            : {}),
        },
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
              ...(grouped
                ? {
                    columns: z.never().optional(),
                    groups: z.tuple([
                      z.object({
                        key: z.object({ kind: z.literal('Credit') }),
                        count: z.literal(199),
                        columns: z.object({
                          amount: z.object({
                            valid: z.literal(199),
                            sum: z.literal('19.9'),
                            max: z.literal('0.1'),
                          }),
                        }),
                      }),
                      z.object({
                        key: z.object({ kind: z.literal('Debit') }),
                        count: z.literal(198),
                        columns: z.object({
                          amount: z.object({
                            valid: z.literal(198),
                            sum: z.literal('-3.96'),
                            min: z.literal('-0.02'),
                          }),
                        }),
                      }),
                    ]),
                  }
                : {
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
      if (mode === 'ranked') {
        z.object({
          untrusted: z.object({
            summary: z.object({
              ranking: z.object({
                tiedAtLimit: z.literal(true),
                omittedRows: z.literal(0),
                missingFields: z.literal(0),
                rows: z.tuple([
                  z.object({
                    index: z.literal(1),
                    value: z.literal('-0.02'),
                    fields: z.strictObject({ id: z.literal('record-1') }),
                  }),
                  z.object({
                    index: z.literal(3),
                    value: z.literal('-0.02'),
                    fields: z.strictObject({ id: z.literal('record-3') }),
                  }),
                  z.object({
                    index: z.literal(5),
                    value: z.literal('-0.02'),
                    fields: z.strictObject({ id: z.literal('record-5') }),
                  }),
                ]),
              }),
            }),
          }),
        }).parse(report);
        assert.doesNotMatch(JSON.stringify(report), /private-row-data|record-7/);
      } else assert.doesNotMatch(JSON.stringify(report), /private-row-data|record-/);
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
      'Browser table smoke passed for nested scrolling, recycled and lazy lists, asynchronous pages, exact summaries, grouped totals and navigation.',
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
