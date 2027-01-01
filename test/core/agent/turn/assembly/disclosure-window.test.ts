import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { expect, it, vi } from 'vitest';
import { TurnCatalog, type CatalogApi } from '../../../../../src/core/agent/turn/assembly/catalog';
import { ToolDisclosureWindow } from '../../../../../src/core/agent/turn/assembly/disclosure-window';

const answered = { stopReason: 'stop', content: [{ type: 'text', text: 'ok' }] };

function makeTool(server: string, name: string, description = name): ToolDefinition {
  return {
    name: `mcp_${server}_${name}`,
    label: name,
    description,
    namespace: { name: server },
    parameters: {
      type: 'object',
      properties: { q: { type: 'string' } },
    } as ToolDefinition['parameters'],
    execute: vi.fn(async () => ({
      content: [{ type: 'text' as const, text: 'ok' }],
      details: undefined,
    })),
  };
}

it('freezes deferred catalog across MCP additions, edits, and whole-server removals', async () => {
  const window = new ToolDisclosureWindow();
  const initial = [
    makeTool('alpha', 'one', 'Alpha one'),
    makeTool('alpha', 'two', 'Alpha two'),
    makeTool('beta', 'run', 'Beta run'),
  ];
  const renderCatalog = vi.fn((list: readonly ToolDefinition[]) => `CATALOG:${list.length}`);
  const first = window.plan({
    connectors: initial,
    modelKey: 'm1',
    ptc: false,
    mode: 'full',
    enabled: true,
    contextWindow: 128_000,
    direct: true,
    shouldDefer: () => true,
    renderCatalog,
  });
  expect(first.event).toBe('started');
  expect(first.catalogPrompt).toBe('CATALOG:3');
  window.markSent();
  window.receiveResponse(answered);

  const addedTool = makeTool('gamma', 'create', 'Create <item>&more');
  const next = window.plan({
    connectors: [{ ...initial[2]!, description: 'Beta run v2' }, addedTool],
    modelKey: 'm1',
    ptc: false,
    mode: 'full',
    enabled: true,
    contextWindow: 128_000,
    direct: true,
    shouldDefer: () => true,
    renderCatalog,
  });
  expect(next.event).toBe('continued');
  expect(next.catalogPrompt).toBe('CATALOG:3');
  expect(renderCatalog).toHaveBeenCalledTimes(1);
  expect(next.unavailableDeferred.has('mcp_alpha_one')).toBe(true);
  expect(next.unavailableDeferred.has('mcp_alpha_two')).toBe(true);
  expect(next.notice).toContain('<tool-availability-update>');
  expect(next.notice).toContain('all 2 tools of server "alpha"');
  expect(next.notice).toContain('"mcp_gamma_create": "Create \\u003citem\\u003e\\u0026more"');
  expect(next.notice).toContain('"mcp_beta_run"');
  window.confirmNoticeSent();

  window.endWindow();
  const afterCompact = window.plan({
    connectors: [addedTool],
    modelKey: 'm1',
    ptc: false,
    mode: 'full',
    enabled: true,
    contextWindow: 128_000,
    direct: true,
    shouldDefer: () => true,
    renderCatalog,
  });
  expect(afterCompact.event).toBe('started');
  expect(afterCompact.catalogPrompt).toBe('CATALOG:1');
  expect(renderCatalog).toHaveBeenCalledTimes(2);
});

it('keeps removed inline connectors as frozen stubs and resets only when an inline schema changes', async () => {
  const window = new ToolDisclosureWindow();
  const a = makeTool('s', 'a', 'Tool A');
  const b = makeTool('s', 'b', 'Tool B');
  window.plan({
    connectors: [a, b],
    modelKey: 'm1',
    ptc: false,
    mode: 'full',
    enabled: true,
    contextWindow: 128_000,
    direct: true,
    shouldDefer: () => false,
    renderCatalog: () => '',
  });
  window.markSent();
  window.receiveResponse(answered);

  const removed = window.plan({
    connectors: [b],
    modelKey: 'm1',
    ptc: false,
    mode: 'full',
    enabled: true,
    contextWindow: 128_000,
    direct: true,
    shouldDefer: () => false,
    renderCatalog: () => '',
  });
  expect(removed.event).toBe('continued');
  expect(removed.inlineTools.map((tool) => tool.name)).toEqual(['mcp_s_a', 'mcp_s_b']);
  const stubResult = await removed.inlineTools[0]!.execute(
    'id',
    {},
    undefined,
    undefined,
    {} as never,
  );
  expect(stubResult).toMatchObject({
    isError: true,
    details: { errorCode: 'TOOL_UNAVAILABLE' },
  });
  expect(removed.notice).toContain('"mcp_s_a"');

  const changedInline = window.plan({
    connectors: [
      {
        ...b,
        parameters: {
          type: 'object',
          properties: { x: { type: 'number' } },
        } as ToolDefinition['parameters'],
      },
    ],
    modelKey: 'm1',
    ptc: false,
    mode: 'full',
    enabled: true,
    contextWindow: 128_000,
    direct: true,
    shouldDefer: () => false,
    renderCatalog: () => '',
  });
  expect(changedInline.event).toBe('reset');
  expect(changedInline.inlineTools.map((tool) => tool.name)).toEqual(['mcp_s_b']);
});

it('keeps ToolDisclosureWindow untouched when a staged plan is not committed and replans on TurnCatalog.resetWindow', async () => {
  const window = new ToolDisclosureWindow();
  const a = makeTool('s', 'a', 'Tool A');
  const staged = window.stage({
    connectors: [a],
    modelKey: 'm1',
    ptc: false,
    mode: 'full',
    enabled: true,
    contextWindow: 128_000,
    direct: true,
    shouldDefer: () => true,
    renderCatalog: () => 'CATALOG:1',
  });
  expect(window.catalogPrompt()).toBe('');
  staged.commit();
  expect(window.catalogPrompt()).toBe('CATALOG:1');

  const stageTools = vi.fn((tools: ToolDefinition[]) => ({
    tools,
    commit: () => {},
  }));
  const catalog = new TurnCatalog(
    {
      owner: 's1',
      mode: 'full',
      getMode: () => 'full',
      stableTools: [],
      revision: () => 1,
      stageTools,
      loadTools: async () => [a],
    },
    [],
    false,
    (tool) => tool,
  );
  let activeTools: string[] = [];
  const api: CatalogApi = {
    registerTool: () => {},
    getActiveTools: () => activeTools,
    setActiveTools: (names) => {
      activeTools = [...names];
    },
  };
  const key = {
    provider: 'p',
    api: 'openai-completions',
    id: 'm1',
    baseUrl: '',
    contextWindow: 128_000,
  };
  catalog.register(api, [a], 'full', key);
  expect(stageTools).toHaveBeenCalledTimes(1);

  await catalog.refresh(api, key);
  expect(stageTools).toHaveBeenCalledTimes(1);

  catalog.resetWindow();
  await catalog.refresh(api, key);
  expect(stageTools).toHaveBeenCalledTimes(2);
});
