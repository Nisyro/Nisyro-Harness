import { createAssistantMessageEventStream, type ToolCall } from '@earendil-works/pi-ai';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { registerCommandDomain } from '../../../src/core/capabilities/commands';
import { tool } from '../../../src/core/capabilities/domain-tools';
import { requestMedia } from '../../../src/core/agent/stream/request-media';
import { expect, it } from 'vitest';
import { closeDatabase, getDatabase, openDatabase } from '../../../src/app/main/database';
import { agentEnvironment } from '../../../src/core/agent/environment';
import { loadPi, openPiSession } from '../../../src/core/agent/pi';
import { chatSessionDirectory, writePermissionMode } from '../../../src/core/agent/session/store';
import { remotesModule } from '../../../src/modules/remotes';
import { workspaceModule } from '../../../src/modules/workspace';
import { provideTestHostPorts } from '../host-mock';

it('sends selected pages to the vision model in order without logging base64 as command text', async () => {
  const profile = realpathSync(mkdtempSync(join(tmpdir(), 'nisyro-model-visible-')));
  const id = '10000000-0000-4000-8000-000000000001';
  try {
    provideTestHostPorts({
      database: getDatabase,
      paths: {
        home: () => profile,
        userData: () => profile,
        storage: () => profile,
      },
    });
    const database = openDatabase([remotesModule, workspaceModule]);
    const cwd = chatSessionDirectory(id);
    database
      .prepare(
        'INSERT INTO sessions (id, cwd, file, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, cwd, 'fixture.jsonl', '2026-01-01', '2026-01-01');
    writePermissionMode(id, 'plan');
    const data =
      'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAAAAACPAi4CAAAAG0lEQVR4nO3BgQAAAADDoPlT3+AEVQEAAAB8AxBAAAFGOA0dAAAAAElFTkSuQmCC';
    registerCommandDomain({
      name: 'office',
      description: 'Render selected pages',
      commands: {
        office_render: tool(
          'read',
          'Render',
          z.object({ pages: z.array(z.number()) }),
          ({ pages }) => ({
            pageImages: pages.map((page) => ({ page })),
            images: pages.map((page) => ({ page, dataUrl: 'data:image/png;base64,' + data })),
          }),
        ),
      },
    });
    const options = await agentEnvironment().sessionOptions(null, cwd, { sessionId: id });
    const pi = await loadPi();
    const session = await openPiSession({
      ...options,
      cwd,
      inMemory: pi.SessionManager.inMemory(cwd),
      selection: {
        provider: {
          id: 'model-visible',
          name: 'test',
          baseUrl: 'https://example.invalid/v1',
          apiKey: 'fixture',
          models: ['test'],
          modelConfigs: { test: { vision: true } },
          piProvider: null,
          enabled: true,
        },
        model: 'test',
        effort: null,
      },
    });
    let requests = 0;
    let sent: unknown;
    session.agent.streamFunction = (model, context) => {
      const call: Pick<ToolCall, 'name' | 'id' | 'arguments'> | undefined =
        requests++ === 0
          ? {
              name: 'nisyro',
              id: 'render',
              arguments: { command: 'office_render', input: { pages: [2, 1] } },
            }
          : undefined;
      const last = context.messages.at(-1);
      if (last?.role === 'toolResult') sent = last.content;
      const stream = createAssistantMessageEventStream();
      stream.end({
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        timestamp: 1,
        stopReason: call ? 'toolUse' : 'stop',
        content: call ? [{ type: 'toolCall', ...call }] : [{ type: 'text', text: 'Ready.' }],
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      });
      return stream;
    };
    try {
      await session.prompt('Inspect pages 2 and 1.');
      expect(sent).toEqual([
        { type: 'text', text: JSON.stringify({ pageImages: [{ page: 2 }, { page: 1 }] }) },
        { type: 'text', text: 'Page 2' },
        { type: 'image', mimeType: 'image/png', data },
        { type: 'text', text: 'Page 1' },
        { type: 'image', mimeType: 'image/png', data },
      ]);
      const message = session.messages.find((message) => message.role === 'toolResult');
      const model = session.agent.state.model;
      if (!message || !model) throw Error('Expected a rendered page result and model.');
      const signal = new AbortController().signal;
      const vision = await requestMedia([message], model, pi.resizeImage, signal);
      expect(vision.count).toBe(2);
      expect(vision.messages[0]?.content).toEqual(sent);
      const text = await requestMedia(
        [message],
        { ...model, input: ['text'] },
        pi.resizeImage,
        signal,
      );
      expect(text.count).toBe(0);
      expect(JSON.stringify(text.messages)).not.toContain(data);
    } finally {
      session.dispose();
    }
  } finally {
    closeDatabase();
    rmSync(profile, { recursive: true, force: true });
  }
});
