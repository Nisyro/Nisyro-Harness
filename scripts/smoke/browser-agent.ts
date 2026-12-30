import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { z } from 'zod';
import type { BrowserWindow } from 'electron';

export async function exerciseAgent(window: BrowserWindow, sessionId: string, url: string) {
  const model = 'browser-smoke';
  let calls = 0;
  let receivedPage = false;
  let completed = false;
  let lastResult = '';
  const id = crypto.randomUUID();
  const plan = JSON.stringify({
    programId: id,
    steps: [
      {
        action: 'fill',
        target: { role: 'textbox', name: 'Topic' },
        text: 'Agent draft',
        append: true,
      },
      {
        action: 'click',
        target: { role: 'button', name: 'Save' },
        when: { role: 'button', name: 'Save', state: 'enabled', count: 1 },
      },
      { action: 'wait', condition: { selector: 'output', text: 'Agent draft' } },
      { action: 'read', target: { selector: 'output' } },
    ],
  });
  const call = `const call = async(command,input={})=>{const result=await tools.nisyro({command,input});if(result.isError)throw new Error(JSON.stringify(result.error));return result.data};`;
  const setup = `${call} const {active,tabs}=await call('browser_tabs');const {revision}=tabs.find(t=>t.tabId===active);const plan={...${plan},tabId:active,revision};`;
  const turns = [
    `${call} const help=[];let offset=0;do{const batch=await call('help',{domain:'browser',view:'summary',offset});help.push(batch);offset=batch.nextOffset}while(offset!=null&&help.length<10);const opened=await call('browser_open',{url:${JSON.stringify(url)},observe:{kind:'inspect',wait:{text:'Project notes'}}});const form=await call('browser_form');const target=await call('browser_context',{selector:'label + button'});const shot=await call('browser_screenshot',{ref:target.untrusted.target.ref});return {opened,form,help,verifiedCrop:shot.clip?.ref===target.untrusted.target.ref && shot.pixels.width>0 && !shot.images?'region verified':'missing crop'}`,
    setup +
      `const probe=await call('browser_probe',{tabId:plan.tabId,revision:plan.revision,tests:[{role:'textbox',name:'Topic',count:1}]});if(!probe.untrusted.tests[0].matched)return probe;return await call('browser_program',{...plan,stepBudget:1})`,
    setup +
      `const comparison=await call('browser_compare',{sources:tabs.map(({tabId,revision})=>({tabId,revision})),fields:{heading:{selector:'h2'},route:{selector:'body > p:last-of-type'}}}); if(!comparison.complete || comparison.fields[0].status!=='equal'||comparison.fields[1].status!=='different')return comparison;const {programs:[checkpoint]}=await call('browser_program_status',{programId:plan.programId}); if(checkpoint.status!=='checkpoint'||checkpoint.nextStep!==1) return checkpoint;return await call('browser_program',{...plan,resumeFrom:checkpoint.nextStep})`,
  ];
  const provider = createServer((request, response) => {
    if (request.url !== '/v1/chat/completions') {
      response.writeHead(404);
      response.end();
      return;
    }
    let body = '';
    request.setEncoding('utf8').on('data', (chunk: string) => {
      body += chunk;
    });
    request.on('end', () => {
      const input = z
        .object({
          messages: z.array(z.object({ role: z.string(), content: z.unknown() })),
          tools: z.array(z.object({ function: z.object({ name: z.string() }) })).optional(),
        })
        .parse(JSON.parse(body));
      const usesTools = input.tools?.some((tool) => tool.function.name === 'run_code');
      const result = input.messages.findLast((message) => message.role === 'tool');
      if (result) lastResult = JSON.stringify(result.content);
      const issue = usesTools && calls < turns.length;
      const code = turns[calls];
      if (
        result &&
        calls === turns.length &&
        lastResult.includes('Agent draft') &&
        lastResult.includes(id) &&
        lastResult.includes('complete')
      )
        completed = true;
      if (usesTools) calls++;
      if (
        result &&
        [
          'Project notes',
          'region verified',
          'browser_locate',
          'browser_form',
          'Topic',
          'browser_program',
          'browser_frames',
          'browser_frame_read',
          'browser_frame_act',
          'browser_program_status',
          'browser_probe',
          'browser_compare',
          'browser_answer_dialog',
          'browser_history',
          'browser_network',
          'browser_changes',
          'browser_dialogs',
          'browser_upload',
        ].every((text) => JSON.stringify(result.content).includes(text))
      )
        receivedPage = true;
      const event = (delta: object, finish: string | null) => {
        const data = {
          id: 'chatcmpl-fixture',
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model,
          choices: [{ index: 0, delta, finish_reason: finish }],
        };
        response.write('data: ' + JSON.stringify(data) + '\n\n');
      };
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      event({ role: 'assistant' }, null);
      if (issue) {
        event(
          {
            tool_calls: [
              {
                index: 0,
                id: 'call_browser_' + calls,
                type: 'function',
                function: {
                  name: 'run_code',
                  arguments: JSON.stringify({
                    code,
                  }),
                },
              },
            ],
          },
          null,
        );
      } else
        event({ content: receivedPage && completed ? 'Verified page content' : 'Fixture' }, null);
      event({}, issue ? 'tool_calls' : 'stop');
      response.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));
  try {
    const address = provider.address();
    assert(address && typeof address === 'object');
    const options = {
      name: model,
      api: 'openai-completions',
      baseUrl: 'http://127.0.0.1:' + address.port + '/v1',
      apiKey: 'local-test',
      models: [model],
    };
    await window.webContents.executeJavaScript(
      `window.nisyro.bridge.invoke('llm:save',${JSON.stringify(options)})`,
    );
    const ask = {
      sessionId,
      text: 'Open and inspect ' + url + ' and save Agent draft as the topic using the nisyro tool.',
      attachments: [],
      comments: [],
      context: [],
    };
    const request = window.webContents.executeJavaScript(
      `window.nisyro.bridge.invoke('agent:ask',${JSON.stringify(ask)})`,
    );
    const approve = async (marker: string) => {
      const end = Date.now() + 9000;
      let last = '';
      while (Date.now() < end) {
        const approval = await window.webContents.executeJavaScript(`(() => {
          const section=document.querySelector('section[aria-label="权限审批"]');
          if(!section) return null;
          const button=[...section.querySelectorAll('button')].find(b=>b.textContent.includes('允许本次'));
          if(!button || button.disabled || !section.innerText.includes('browser_program') || !section.innerText.includes(${JSON.stringify(id)}) || !section.innerText.includes(${JSON.stringify(marker)}))return section.innerText;
          button.click();return true;
        })()`);
        if (approval === true) return;
        if (approval) last = approval;
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
      throw new Error(
        JSON.stringify({
          last,
          calls,
          lastResult: lastResult.slice(0, 450),
          page: await window.webContents.executeJavaScript('document.body.innerText.slice(-550)'),
        }),
      );
    };
    await approve('stepBudget');
    await approve('resumeFrom');
    const chat = await request;
    const reply = chat.messages.at(-1);
    assert.ok(
      receivedPage,
      JSON.stringify({
        calls,
        content: reply.content,
        output: reply.toolResults?.[0]?.output?.text?.slice(-650),
      }),
    );
    assert.ok(completed, lastResult.slice(0, 1000));
    assert.match(reply.content, /Verified page content/);
  } finally {
    provider.close();
  }
}
