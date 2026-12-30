import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { z } from 'zod';
import type { BrowserWindow } from 'electron';

export async function exerciseAgent(window: BrowserWindow, sessionId: string, url: string) {
  const model = 'browser-smoke';
  let calls = 0;
  let receivedPage = false;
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
      const issue = usesTools && !result && calls === 0;
      if (usesTools) calls++;
      if (
        result &&
        [
          'Project notes',
          'browser_locate',
          'browser_form',
          'Topic',
          'browser_program',
          'browser_frames',
          'browser_history',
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
                id: 'call_browser',
                type: 'function',
                function: {
                  name: 'run_code',
                  arguments: JSON.stringify({
                    code: `const call = (command,input={})=>tools.nisyro({command,input}); const help=await call('help',{domain:'browser',view:'summary'});const opened=await call('browser_open',{url:${JSON.stringify(url)},observe:{kind:'inspect',wait:{text:'Project notes'}}});const form=await call('browser_form');return {opened,form,help}`,
                  }),
                },
              },
            ],
          },
          null,
        );
      } else event({ content: receivedPage ? 'Verified page content' : 'Fixture' }, null);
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
      text: 'Open and inspect ' + url + ' using the nisyro tool.',
      attachments: [],
      comments: [],
      context: [],
    };
    const chat = await window.webContents.executeJavaScript(
      `window.nisyro.bridge.invoke('agent:ask',${JSON.stringify(ask)})`,
    );
    const reply = chat.messages.at(-1);
    assert.ok(
      receivedPage,
      JSON.stringify({ calls, content: reply.content, tools: reply.toolResults }).slice(0, 700),
    );
    assert.match(reply.content, /Verified page content/);
  } finally {
    provider.close();
  }
}
