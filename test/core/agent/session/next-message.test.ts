import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { StoredLlmProvider } from '../../../../src/core/agent/model/llm-config';
import type { MockOpenAiServer, RecordedRequest } from '../mock-openai-server';

const root = mkdtempSync(join(tmpdir(), 'nisyro-next-message-'));
const state = vi.hoisted(() => ({
  db: null as Database.Database | null,
  provider: null as StoredLlmProvider | null,
}));
vi.mock('electron', () => ({ app: { getPath: () => root }, shell: {} }));
vi.mock('../../../../src/core/agent/model/providers', () => ({
  llmProviders: () => (state.provider ? [state.provider] : []),
  usableLlmProviders: () => (state.provider?.enabled ? [state.provider] : []),
}));
vi.mock('../../../../src/core/agent/environment', () => ({
  agentEnvironment: () => ({
    sessionOptions: async () => ({
      appendSystemPrompt: [],
      customTools: [],
      shellPath: process.env.SHELL ?? 'bash',
      skillPaths: [],
      globalSkillDirs: [],
      disabledSkills: new Set(),
      disabledTools: [],
    }),
  }),
}));

import { provideTestHostPorts } from '../../host-mock';
import { askInput, reply, startMockModel, stopMockModel } from '../../mock-model';
import { newSession } from '../../../../src/core/agent/session/commands';
import { suggestSessionMessage } from '../../../../src/core/agent/session/next-message';
import { askSession, shutdownSessions } from '../../../../src/core/agent/session/run';
import { preloadPi } from '../../../../src/core/agent/session/store';

let server: MockOpenAiServer;
const requests: RecordedRequest[] = [];

beforeAll(async () => {
  provideTestHostPorts({
    paths: { userData: () => root, home: () => root },
    database: () => state.db!,
  });
  const mock = await startMockModel();
  server = mock.server;
  state.provider = mock.provider;
  state.db = mock.db;
  server.onRequest((request) => requests.push(request));
  await preloadPi();
});

afterAll(async () => {
  await shutdownSessions(1000);
  await stopMockModel({ server, db: state.db }, root);
});

it('没有回复时不请求模型，回复后用最近的消息正文生成建议', async () => {
  const id = (await newSession(null)).sessionId!;
  expect(await suggestSessionMessage(id)).toBe('');
  expect(requests).toHaveLength(0);

  const long = `开头${'长'.repeat(3000)}结尾`;
  server.enqueue(reply(long));
  await askSession(id, askInput('分析这份日志'));
  requests.length = 0;

  server.enqueue(reply('把错误按模块归类'));
  expect(await suggestSessionMessage(id)).toBe('把错误按模块归类');
  expect(requests).toHaveLength(1);
  const { messages } = requests[0]!.body as { messages: { role: string; content: unknown }[] };
  const content = messages.at(-1)!.content;
  const conversation = JSON.parse(
    typeof content === 'string' ? content : (content as { text: string }[])[0]!.text,
  ) as { role: string; text: string }[];
  expect(conversation.map(({ role }) => role)).toEqual(['user', 'assistant']);
  expect(conversation[0]!.text).toBe('分析这份日志');
  expect(conversation[1]!.text).toMatch(/^开头.*\n…\n.*结尾$/s);
  expect(conversation[1]!.text.length).toBeLessThan(long.length);
});

it('归档会话和模型不可用时不请求模型', async () => {
  const id = (await newSession(null)).sessionId!;
  server.enqueue(reply('完成'));
  await askSession(id, askInput('整理目录'));
  requests.length = 0;
  const provider = state.provider!;
  state.provider = { ...provider, enabled: false };
  expect(await suggestSessionMessage(id)).toBe('');
  state.provider = provider;
  state.db!.prepare('UPDATE sessions SET archived=1 WHERE id=?').run(id);
  expect(await suggestSessionMessage(id)).toBe('');
  expect(requests).toHaveLength(0);
});
