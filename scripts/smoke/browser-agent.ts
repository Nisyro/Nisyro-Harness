import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { nativeImage, type BrowserWindow } from 'electron';

const imagePart = z.object({
  type: z.literal('image_url'),
  image_url: z.object({ url: z.string() }),
});
function receivedImages(messages: { content?: unknown }[]) {
  const colors: string[] = [];
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const part of message.content) {
      const image = imagePart.safeParse(part);
      if (!image.success) continue;
      const pixels = nativeImage.createFromDataURL(image.data.image_url.url);
      if (pixels.isEmpty()) {
        colors.push('invalid');
        continue;
      }
      const { width, height } = pixels.getSize();
      const data = pixels.resize({ width: 1, height: 1, quality: 'best' }).toBitmap();
      const [blue = 0, green = 0, red = 0] = data;
      const color =
        red > green + 60 && red > blue + 60
          ? 'red'
          : blue > red + 60 && blue > green + 60
            ? 'blue'
            : 'other';
      colors.push(color + ' ' + width + 'x' + height);
    }
  }
  return colors;
}

export async function exerciseAgent(window: BrowserWindow, sessionId: string, url: string) {
  const model = 'browser-smoke';
  const vision = process.env.NISYRO_SMOKE_TEXT_ONLY !== '1';
  let media: string[] = [];
  let omitted = false;
  let programMedia: string[] = [];
  let programOmitted = false;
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
        action: 'screenshot',
        label: 'Draft field',
        target: { selector: '#name' },
        padding: 0,
      },
      {
        action: 'click',
        target: { role: 'button', name: 'Save' },
        when: { role: 'button', name: 'Save', state: 'enabled', count: 1 },
        destination: { url: new URL('#saved', url).href, selector: 'output', text: 'Agent draft' },
      },
      { action: 'wait', condition: { selector: 'output', text: 'Agent draft' } },
      { action: 'read', target: { selector: 'output' } },
      {
        action: 'screenshot',
        label: 'Save control',
        target: { role: 'button', name: 'Save' },
        padding: 0,
      },
      {
        action: 'click',
        target: { role: 'link', name: 'Open details' },
        destination: {
          newTab: true,
          url: new URL('/second', url).href,
          selector: 'h2',
          text: 'Project notes',
        },
      },
      { action: 'read', target: { selector: 'body > p:last-of-type' } },
      { action: 'returnToOpener', selector: 'output', text: 'Agent draft' },
      { action: 'assert', target: { selector: 'output' }, contains: 'Agent draft' },
    ],
  });
  const call = `const call = async(command,input={})=>{const result=await tools.nisyro({command,input});if(result.isError)throw new Error(JSON.stringify(result.error));return result.data};`;
  const setup = `${call} const {active,tabs}=await call('browser_tabs');const {revision}=tabs.find(t=>t.tabId===active);const plan={...${plan},tabId:active,revision};`;
  const turns = [
    `${call} const guide=await call('browser_guide',{command:'browser_program',action:'click'});const def=await call('help',guide.help);if(!guide.fields.includes('destination')||!guide.required.includes('target')||def.view!=='schema'||!(def.definition?.properties?.action?.const==='click'||def.text?.includes('click')))throw new Error('Action guide failed');const help=[];let offset=0;do{const batch=await call('help',{domain:'browser',view:'summary',offset});help.push(batch);offset=batch.nextOffset}while(offset!=null&&help.length<10);const opened=await call('browser_open',{url:${JSON.stringify(url)},observe:{kind:'inspect',wait:{text:'Project notes'}}});const outline=await call('browser_outline',{limit:20});if(!outline.untrusted.tree.some(item=>item.role==='heading'&&item.name==='Project notes'))return outline;const form=await call('browser_form');const target=await call('browser_context',{selector:'label + button'});const shot=await call('browser_screenshot',{ref:target.untrusted.target.ref,padding:0});const second=await call('browser_screenshot',{selector:'#name',padding:0});const bg=await call('browser_open',{url:${JSON.stringify(url)},temporary:true,background:true,observe:{kind:'text',selector:'h2'}});const during=await call('browser_tabs');if(bg.visible||during.active!==opened.tabId||!bg.observation?.ok||!during.tabs.some(tab=>tab.tabId===bg.tabId))return {bg,during};const cleaned=await call('browser_release_tabs',{sources:[{tabId:bg.tabId,revision:bg.revision}]});if(cleaned.active!==opened.tabId||!cleaned.released.includes(bg.tabId))return cleaned;return {background:'background preserved',opened,form,help,verifiedCrop:shot.clip?.ref===target.untrusted.target.ref && shot.pixels.width>0 && second.clip?.width>shot.clip.width && !shot.images && !second.images?'region verified':'missing crop'}`,
    setup +
      `const checked=await call('browser_validate',{command:'browser_program',input:plan});if(!checked.valid||checked.executed!==false||checked.checkpoint.state!=='new')throw new Error('Browser plan validation failed');const probe=await call('browser_probe',{tabId:plan.tabId,revision:plan.revision,tests:[{role:'textbox',name:'Topic',count:1}]});if(!probe.untrusted.tests[0].matched)return probe;return await call('browser_program',{...plan,stepBudget:1})`,
    setup +
      `const comparison=await call('browser_compare',{sources:tabs.map(({tabId,revision})=>({tabId,revision})),fields:{heading:{selector:'h2'},route:{selector:'body > p:last-of-type'}}}); if(!comparison.complete || comparison.fields[0].status!=='equal'||comparison.fields[1].status!=='different')return comparison;const {programs:[checkpoint]}=await call('browser_program_status',{programId:plan.programId}); if(checkpoint.status!=='checkpoint'||checkpoint.nextStep!==1) return checkpoint;const resume={...plan,resumeFrom:checkpoint.nextStep};const preflight=await call('browser_validate',{command:'browser_program',input:resume});if(!preflight.valid||preflight.checkpoint.nextStep!==1)throw new Error('Checkpoint check failed');return await call('browser_program',resume)`,
    setup + `return await call('browser_handoff',{tabId:active,revision,reason:'review'})`,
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
      if (usesTools && calls === 1) {
        media = receivedImages(input.messages);
        omitted = lastResult.includes('Images omitted');
      }
      if (usesTools && calls === turns.length - 1) {
        programMedia = receivedImages(input.messages).slice(-2);
        programOmitted = lastResult.includes('Images omitted');
      }
      const issue = usesTools && calls < turns.length;
      const code = turns[calls];
      if (
        result &&
        calls === turns.length - 1 &&
        lastResult.includes('Agent draft') &&
        lastResult.includes(id) &&
        lastResult.includes('previousRevision') &&
        lastResult.includes('confirmed') &&
        lastResult.includes('previousTabId') &&
        lastResult.includes('/second') &&
        lastResult.includes('returned') &&
        lastResult.includes('Draft field') &&
        lastResult.includes('Save control') &&
        !lastResult.includes('data:image/') &&
        lastResult.includes('complete')
      )
        completed = true;
      if (usesTools) calls++;
      if (
        result &&
        [
          'Project notes',
          'region verified',
          'background preserved',
          'browser_handoff',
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
          'browser_outline',
          'browser_export_pdf',
          'browser_scroll_context',
          'browser_datasets',
          'browser_collect',
          'browser_paginate',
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
      modelConfigs: { [model]: { vision } },
    };
    await window.webContents.executeJavaScript(
      `window.nisyro.bridge.invoke('llm:save',${JSON.stringify(options)})`,
    );
    const ask = {
      sessionId,
      text:
        'Open and inspect ' +
        url +
        ' and save Agent draft as the topic, then open the details link, read its route, return to the original tab and verify the saved topic using the nisyro tool. Hand the tab back to me for review.',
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
    assert.match(lastResult, /awaitingUser/);
    assert.deepEqual(
      programMedia.map((item) => item.split(' ')[0]),
      vision ? ['blue', 'red'] : [],
      JSON.stringify({ programMedia, lastResult: lastResult.slice(-800) }),
    );
    assert.equal(programOmitted, !vision);
    assert.match(reply.content, /Verified page content/);
    assert.equal(omitted, !vision, JSON.stringify({ vision, media, omitted }));
    assert.deepEqual(
      media.map((item) => item.split(' ')[0]),
      vision ? ['red', 'blue'] : [],
      JSON.stringify({ vision, media }),
    );
    assert.doesNotMatch(JSON.stringify(reply.toolResults?.[0]?.output?.text), /data:image\//);
    console.log(
      vision
        ? 'Vision fixture received ' + media.join(', ')
        : 'Text fixture received metadata with image omission notice',
    );
  } finally {
    provider.close();
  }
}
