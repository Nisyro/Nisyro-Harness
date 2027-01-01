import { randomUUID } from 'node:crypto';
import { createAssistantMessageEventStream, type Context } from '@earendil-works/pi-ai';
import type { ExtensionToolContext, ToolDefinition } from '@earendil-works/pi-coding-agent';
import {
  createToolDisclosure,
  discloseConnectorTools,
  toolDisclosurePrompt,
} from '../../../../src/core/capabilities/tool-search';
import { ToolDisclosureWindow } from '../../../../src/core/agent/turn/assembly/disclosure-window';
import { prepareDisclosure } from '../../../../src/core/agent/turn/assembly/disclosure';
import { SkillCatalogWindow } from '../../../../src/core/agent/turn/assembly/skills/catalog-window';
import { expect, it } from 'vitest';
import { loadPi, openPiSession } from '../../../../src/core/agent/pi';
import { provideTestHostPorts } from '../../host-mock';

it('retains the model-visible prefix through live project edits after recovering a compacted tool search', async () => {
  provideTestHostPorts({});
  const pi = await loadPi();
  let instructions = 'policy-version-a';
  const paths = ['project/saved-a.js'];
  const requests: Context['messages'][] = [];
  let backgroundTasks = [{ id: 'task-a', kind: 'bash' as const }];
  const manager = pi.SessionManager.inMemory(process.cwd());
  const connectors: ToolDefinition[] = Array.from({ length: 65 }, (_, index) => ({
    name: 'mcp_library_' + index,
    label: 'library',
    description: 'catalog lookup record ' + index,
    parameters: { type: 'object', properties: {} } as ToolDefinition['parameters'],
    execute: async () => ({ content: [], details: undefined }),
  }));
  const selected = connectors[33]!;
  const search = discloseConnectorTools(createToolDisclosure(), connectors, true).at(-2)!;
  const found = await search.execute(
    'search',
    { query: selected.name },
    undefined,
    undefined,
    {} as ExtensionToolContext,
  );
  manager.appendMessage({
    role: 'toolResult',
    toolName: search.name,
    toolCallId: 'search',
    isError: false,
    timestamp: 1,
    content: found.content,
    details: JSON.parse(JSON.stringify(found.details)),
  });
  manager.appendCompaction('library search completed', null, 16000);
  const disclosure = createToolDisclosure();
  const session = await openPiSession({
    cwd: process.cwd(),
    inMemory: manager,
    selection: {
      provider: {
        id: 'request-context',
        name: 'test',
        baseUrl: 'https://example.invalid/v1',
        apiKey: 'test',
        models: ['test'],
        piProvider: null,
        enabled: true,
      },
      model: 'test',
      effort: null,
    },
    appendSystemPrompt: [],
    systemReminders: () => ({ backgroundTasks }),
    restricted: true,
    customTools: connectors,
    ptc: { enabled: true, refresh: () => true, scriptCatalog: async () => paths.slice() },
    permissions: {
      owner: randomUUID(),
      projectId: null,
      mode: 'full',
      getMode: () => 'full',
      disclosure,
      prepareTools: (tools, window) => discloseConnectorTools(disclosure, tools, true, window),
      stableTools: [],
      loadTools: async () => [],
      prompt: () => instructions,
    },
    shellPath: '',
    skillPaths: [],
    globalSkillDirs: [],
    disabledSkills: new Set(),
    disabledTools: [],
  });
  session.agent.streamFunction = (model, context) => {
    requests.push(structuredClone(context.messages));
    const stream = createAssistantMessageEventStream();
    stream.end({
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
      stopReason: 'stop',
      content: [{ type: 'text', text: 'done' }],
      usage: {
        input: 10,
        output: 10,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 20,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    });
    return stream;
  };
  try {
    await session.prompt('first');
    instructions = 'policy-version-b';
    paths.push('project/saved-b.js');
    await session.prompt('second');
    backgroundTasks = [];
    await session.prompt('third');
    expect(requests).toHaveLength(3);
    const [first, second, third] = requests;
    expect(second!.slice(0, first!.length)).toEqual(first);
    expect(third!.slice(0, second!.length)).toEqual(second);
    expect([...disclosure.loaded]).toEqual([selected.name]);
    expect(JSON.stringify(first)).toContain(selected.description);
    expect(JSON.stringify(third).split(selected.description)).toHaveLength(2);
    expect(JSON.stringify(first)).toContain(paths[0]);
    expect(JSON.stringify(first)).toContain('task-a (bash)');
    expect(JSON.stringify(third!.slice(second!.length))).toContain(
      'No background tasks are currently running.',
    );
    expect(JSON.stringify(second!.slice(first!.length))).toContain(paths[1]);
    expect(JSON.stringify(third!.slice(second!.length))).not.toContain(paths[1]);
    expect(JSON.stringify(second!.slice(first!.length))).toContain(instructions);
    expect(JSON.stringify(third!).split(instructions)).toHaveLength(2);
  } finally {
    session.dispose();
  }
}, 15_000);

it('preserves byte-identical prefix across mid-window skill and MCP mutations and emits append-only availability notices', async () => {
  provideTestHostPorts({});
  const pi = await loadPi();
  const manager = pi.SessionManager.inMemory(process.cwd());
  const skillWindow = new SkillCatalogWindow();
  const disclosureWindow = new ToolDisclosureWindow();
  const disclosure = createToolDisclosure();
  let revision = 0;
  let liveSkills = [
    { name: 'alpha', description: 'Alpha guide' },
    { name: 'beta', description: 'Beta guide' },
  ];
  let liveConnectors: ToolDefinition[] = Array.from({ length: 65 }, (_, index) => ({
    name: 'mcp_srv_' + index,
    label: 'srv_' + index,
    description: 'Server tool ' + index,
    namespace: { name: 'srv' },
    parameters: { type: 'object', properties: {} } as ToolDefinition['parameters'],
    execute: async () => ({ content: [], details: undefined }),
  }));
  const requests: Context['messages'][] = [];
  const session = await openPiSession({
    cwd: process.cwd(),
    inMemory: manager,
    selection: {
      provider: {
        id: 'window-freeze-test',
        name: 'test',
        baseUrl: 'https://example.invalid/v1',
        apiKey: 'test',
        models: ['test'],
        piProvider: null,
        enabled: true,
      },
      model: 'test',
      effort: null,
    },
    appendSystemPrompt: [],
    restricted: true,
    customTools: liveConnectors,
    scopedResources: {
      selectedSkills: new Map(),
      skillWindow,
      agentsFiles: [],
      async skillPrompt(window) {
        const planned = skillWindow.plan({
          entries: liveSkills,
          budgetTokens: Math.min(5000, Math.floor(window * 0.02)),
          upstreamKey: 'session-freeze',
          render: () =>
            '## Skills\n' + liveSkills.map((s) => `- ${s.name}: ${s.description}`).join('\n'),
        });
        return planned.catalog;
      },
    },
    permissions: {
      owner: randomUUID(),
      projectId: null,
      mode: 'full',
      getMode: () => 'full',
      disclosure,
      disclosureWindow,
      revision: () => revision,
      stableTools: [],
      stageTools(tools, window, model, context) {
        return prepareDisclosure({
          disclosure,
          tools,
          connectors: new Set(tools.map((t) => t.name)),
          disabled: new Set(),
          window,
          model,
          enabled: true,
          ptc: context?.ptc,
          mode: context?.mode,
          modelKey: context?.modelKey,
          windowState: disclosureWindow,
          publish: () => undefined,
        });
      },
      loadTools: async () => liveConnectors,
      prompt: () =>
        disclosureWindow.catalogPrompt() ||
        (disclosure.deferred.length ? toolDisclosurePrompt(disclosure.deferred) : ''),
    },
    shellPath: '',
    skillPaths: [],
    globalSkillDirs: [],
    disabledSkills: new Set(),
    disabledTools: [],
  });
  session.agent.streamFunction = (model, context) => {
    requests.push(structuredClone(context.messages));
    const stream = createAssistantMessageEventStream();
    stream.end({
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
      stopReason: 'stop',
      content: [{ type: 'text', text: 'ok' }],
      usage: {
        input: 10,
        output: 10,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 20,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    });
    return stream;
  };
  try {
    await session.prompt('turn 1');
    liveSkills = [
      { name: 'alpha', description: 'Alpha guide v2' },
      { name: 'gamma', description: 'Gamma guide' },
    ];
    liveConnectors = [
      ...liveConnectors.slice(1),
      {
        name: 'mcp_new_tool',
        label: 'new_tool',
        description: 'Brand new tool',
        namespace: { name: 'new' },
        parameters: { type: 'object', properties: {} } as ToolDefinition['parameters'],
        execute: async () => ({ content: [], details: undefined }),
      },
    ];
    revision += 1;
    await session.prompt('turn 2');
    expect(requests).toHaveLength(2);
    const [first, second] = requests;
    expect(second!.slice(0, first!.length)).toEqual(first);
    const tail = second!
      .slice(first!.length)
      .flatMap((message) =>
        'content' in message && Array.isArray(message.content)
          ? message.content.flatMap((block) => (block.type === 'text' ? [block.text] : []))
          : [],
      )
      .join('\n');
    expect(tail).toContain('<skill-availability-update>');
    expect(tail).toContain('"gamma"');
    expect(tail).toContain('<tool-availability-update>');
    expect(tail).toContain('"mcp_new_tool"');
    expect(tail).toContain('"mcp_srv_0"');
  } finally {
    session.dispose();
  }
}, 15_000);
