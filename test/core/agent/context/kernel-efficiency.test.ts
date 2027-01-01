import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { SkillCatalogWindow } from '../../../../src/core/agent/turn/assembly/skills/catalog-window';
import { ToolDisclosureWindow } from '../../../../src/core/agent/turn/assembly/disclosure-window';
import { prepareDisclosure } from '../../../../src/core/agent/turn/assembly/disclosure';
import { prepareRequestHistory } from '../../../../src/core/agent/context/request-history';
import {
  resolveContextLimits,
  resolveDynamicMaxTokens,
} from '../../../../src/core/agent/context/provider-budget';
import { compactionThinkingLevel } from '../../../../src/core/agent/context/incremental-compaction';
import { precomputeThreshold } from '../../../../src/core/agent/turn/runner/compaction/policy';
import {
  createToolDisclosure,
  estimateTokens,
  MCP_INVOKE_TOOL,
  shouldDeferConnectorTools,
  TOOL_SEARCH_TOOL,
  toolDisclosurePrompt,
} from '../../../../src/core/capabilities/tool-search';
import {
  matchBuiltinCommandDomains,
  unlockedSkillCommands,
} from '../../../../src/core/capabilities/catalog/skill-commands';
import type { CommandDomain } from '../../../../src/core/capabilities/commands';
import { budgetWebSearchOutput } from '../../../../src/core/capabilities/web-search-output';

function makeMcpTool(
  server: string,
  index: number,
  execute?: ToolDefinition['execute'],
): ToolDefinition {
  const name = `mcp__${server}__action_${index}`;
  return {
    name,
    label: name,
    description: `Execute ${server} operation #${index} with structured filters and paging.`,
    namespace: { name: server },
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Unique numeric identifier of the target resource.' },
        workspace: {
          type: 'string',
          description: 'Workspace or organization slug used to scope the request.',
        },
        query: {
          type: 'string',
          description: 'Optional full-text query string for filtering matching records.',
        },
        cursor: {
          type: 'string',
          description: 'Opaque pagination cursor returned by a previous page.',
        },
        filters: {
          type: 'object',
          description: 'Structured filter predicate applied on the server side.',
          properties: {
            tags: { type: 'array', items: { type: 'string' }, description: 'Required tag names.' },
            active: { type: 'boolean', description: 'Restrict results to active items only.' },
          },
        },
      },
      required: ['id'],
    } as ToolDefinition['parameters'],
    execute:
      execute ??
      (async (_id, params) => ({
        content: [{ type: 'text', text: JSON.stringify(params) }],
        details: undefined,
      })),
  };
}

function answeredReply(model = 'deepseek-chat'): AssistantMessage {
  return {
    role: 'assistant',
    api: 'openai-completions',
    provider: 'deepseek',
    model,
    timestamp: Date.now(),
    stopReason: 'stop',
    content: [{ type: 'text', text: 'done' }],
    usage: {
      input: 200,
      output: 40,
      cacheRead: 8_000,
      cacheWrite: 0,
      totalTokens: 8_240,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}

describe('kernel efficiency benchmarks', () => {
  it('maintains 100% prefix stability across 20 turns of mid-window skill and MCP churn', () => {
    const skillWindow = new SkillCatalogWindow();
    const disclosureWindow = new ToolDisclosureWindow();
    const disclosure = createToolDisclosure();
    const baseSkills = [
      { name: 'alpha', description: 'Alpha workflow' },
      { name: 'beta', description: 'Beta workflow' },
    ];
    const renderSkills = (entries: typeof baseSkills) =>
      entries.map((entry) => `- ${entry.name}: ${entry.description}`).join('\n');

    const initialConnectors = [
      ...Array.from({ length: 40 }, (_, i) => makeMcpTool('github', i)),
      ...Array.from({ length: 40 }, (_, i) => makeMcpTool('linear', i)),
    ];
    const stage = (connectors: ToolDefinition[]) =>
      prepareDisclosure({
        disclosure,
        tools: connectors,
        connectors: new Set(connectors.map((tool) => tool.name)),
        disabled: new Set(),
        window: 200_000,
        model: 'deepseek-chat',
        enabled: true,
        ptc: false,
        mode: 'full',
        modelKey: 'deepseek:deepseek-chat',
        windowState: disclosureWindow,
        publish: () => undefined,
      });

    const firstSkillPlan = skillWindow.plan({
      entries: baseSkills,
      budgetTokens: 2000,
      upstreamKey: 'u1',
      render: () => renderSkills(baseSkills),
    });
    const firstTools = stage(initialConnectors);
    firstTools.commit();
    const firstCatalogPrompt = disclosureWindow.catalogPrompt();
    skillWindow.markSent();
    disclosureWindow.markSent();
    const reply = answeredReply();
    skillWindow.receiveResponse(reply);
    disclosureWindow.receiveResponse(reply);

    const history: AgentMessage[] = [
      { role: 'user', content: 'start', timestamp: 1 },
      {
        ...reply,
        stopReason: 'toolUse',
        content: [
          {
            type: 'toolCall',
            id: 'w1',
            name: 'write',
            arguments: { path: 'a.ts', content: 'x'.repeat(12_000) },
          },
        ],
      },
      {
        role: 'toolResult',
        toolCallId: 'w1',
        toolName: 'write',
        timestamp: 2,
        isError: false,
        content: [{ type: 'text', text: 'ok' }],
      },
    ];
    const baselineHistory = prepareRequestHistory(history, 8_192, {
      model: { id: 'deepseek-chat', provider: 'deepseek', api: 'openai-completions' },
      inputLimit: 8_192,
      estimate: () => 200,
    }).messages;

    for (let turn = 1; turn <= 20; turn++) {
      const currentSkills =
        turn >= 5
          ? [baseSkills[0]!, { name: `dynamic-${turn}`, description: `Added on turn ${turn}` }]
          : baseSkills;
      const skillPlan = skillWindow.plan({
        entries: currentSkills,
        budgetTokens: 2000,
        upstreamKey: 'u1',
        render: () => renderSkills(currentSkills),
      });
      const currentConnectors = turn >= 10 ? initialConnectors.slice(0, 40) : initialConnectors;
      const staged = stage(currentConnectors);
      staged.commit();

      const visibleDeclarations = (tools: readonly ToolDefinition[]) =>
        tools.filter((tool) => tool.exposure !== 'deferred').map((tool) => tool.name);
      expect(skillPlan.catalog).toBe(firstSkillPlan.catalog);
      expect(disclosureWindow.catalogPrompt()).toBe(firstCatalogPrompt);
      expect(visibleDeclarations(staged.tools)).toEqual(visibleDeclarations(firstTools.tools));

      if (turn === 5) expect(skillWindow.activeNotice()).toContain('<skill-availability-update>');
      if (turn === 10) {
        expect(disclosureWindow.activeNotice()).toContain('<tool-availability-update>');
        expect(disclosureWindow.activeNotice()).toContain('all 40 tools of server "linear"');
      }

      skillWindow.markSent();
      disclosureWindow.markSent();
      skillWindow.confirmNoticeSent();
      disclosureWindow.confirmNoticeSent();

      history.push({ role: 'user', content: `turn ${turn}`, timestamp: turn * 10 });
      const projected = prepareRequestHistory(history, 8_192, {
        model: { id: 'deepseek-chat', provider: 'deepseek', api: 'openai-completions' },
        inputLimit: 8_192,
        estimate: () => 200,
      }).messages;
      expect(projected.slice(0, baselineHistory.length)).toEqual(baselineHistory);
    }

    skillWindow.endWindow();
    disclosureWindow.endWindow();
    expect(skillWindow.isUnavailableInWindow('beta')).toBe(false);
  });

  it('achieves >90% initial token reduction on a 162-tool MCP pool with 1-call batch load and lossless repair', async () => {
    const servers = ['github', 'linear', 'slack', 'notion', 'sentry', 'stripe'];
    const pool = servers.flatMap((server) =>
      Array.from({ length: 27 }, (_, i) => makeMcpTool(server, i)),
    );
    expect(pool).toHaveLength(162);
    expect(shouldDeferConnectorTools(pool, 200_000, 'deepseek-chat', false)).toBe(true);

    const inlineTokens = pool.reduce(
      (sum, tool) =>
        sum +
        estimateTokens(
          JSON.stringify({
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
          }),
        ),
      0,
    );
    const catalog = toolDisclosurePrompt(pool, true, 200_000, 'deepseek-chat');
    const deferredTokens = estimateTokens(catalog);
    expect(deferredTokens / inlineTokens).toBeLessThan(0.1);

    const disclosure = createToolDisclosure();
    const staged = prepareDisclosure({
      disclosure,
      tools: pool,
      connectors: new Set(pool.map((tool) => tool.name)),
      disabled: new Set(),
      window: 200_000,
      model: 'deepseek-chat',
      enabled: true,
      publish: () => undefined,
    });
    const search = staged.tools.find((tool) => tool.name === TOOL_SEARCH_TOOL)!;
    const invoke = staged.tools.find((tool) => tool.name === MCP_INVOKE_TOOL)!;

    const batchLoad = await search.execute(
      's1',
      { query: 'select:mcp__github__action_0,mcp__linear__action_1,mcp__slack__action_2' },
      undefined,
      undefined,
      { model: { contextWindow: 200_000, id: 'deepseek-chat' } } as never,
    );
    const parsed = JSON.parse((batchLoad.content[0] as { type: 'text'; text: string }).text) as {
      tools: { name: string }[];
    };
    expect(parsed.tools.map((tool) => tool.name)).toEqual([
      'mcp__github__action_0',
      'mcp__linear__action_1',
      'mcp__slack__action_2',
    ]);

    let receivedInput: unknown;
    const invoked = await invoke.execute(
      'i1',
      {
        tool_name: 'mcp__github__action_0',
        arguments: {
          id: '42',
          filters: '{"tags":{"item":"bug"},"active":"true"}',
        },
      },
      undefined,
      undefined,
      {
        executeTool: async (_name: string, input: unknown) => {
          receivedInput = input;
          return {
            result: { content: [{ type: 'text', text: 'ok' }], details: undefined },
            isError: false,
          };
        },
      } as never,
    );
    expect(invoked.isError).toBe(false);
    expect(receivedInput).toEqual({
      id: 42,
      filters: { tags: ['bug'], active: true },
    });

    const unsafe = await invoke.execute(
      'i2',
      {
        tool_name: 'mcp__github__action_0',
        arguments: { id: '12345678901234567890' },
      },
      undefined,
      undefined,
      {
        executeTool: async () => ({ result: { content: [], details: undefined }, isError: false }),
      } as never,
    );
    expect(unsafe.isError).toBe(true);
  });

  it('unlocks built-in Nisyro commands on skill load and routes zero-hit tool_search queries', () => {
    const domains: CommandDomain[] = [
      {
        name: 'schedule',
        description: 'Recurring reminders and cron automation.',
        skill: { name: 'scheduled-tasks', files: [] },
        commands: {
          create_schedule: {
            effect: 'write',
            description: 'Create a recurring cron job.',
            schema: z.object({ cron: z.string(), prompt: z.string() }),
            execute: () => ({ ok: true }),
          },
        },
      },
    ];
    const unlocked = unlockedSkillCommands('scheduled-tasks', undefined, 3072, domains);
    expect(unlocked).toContain('`create_schedule`');
    expect(unlocked).toContain('[required: cron, prompt]');

    const matches = matchBuiltinCommandDomains('recurring cron', undefined, 5, domains);
    expect(matches[0]).toMatchObject({
      domain: 'schedule',
      skill: 'scheduled-tasks',
      commands: ['create_schedule'],
    });
  });

  it('saves >70% tokens on repeated and 1-line-changed command re-runs without breaking cached prefix', () => {
    const baseLines = Array.from({ length: 200 }, (_, i) => `test case #${i}: PASS`).join('\n');
    const modifiedLines = baseLines.replace('test case #100: PASS', 'test case #100: FAIL');
    const model = { id: 'deepseek-chat', provider: 'deepseek', api: 'openai-completions' };
    const makeRound = (id: string, text: string): AgentMessage[] => [
      {
        ...answeredReply(),
        stopReason: 'toolUse',
        content: [{ type: 'toolCall', id, name: 'command', arguments: { command: 'vitest' } }],
      },
      {
        role: 'toolResult',
        toolCallId: id,
        toolName: 'command',
        timestamp: 2,
        isError: false,
        content: [{ type: 'text', text }],
      },
    ];
    const history = [...makeRound('c1', baseLines), ...makeRound('c2', modifiedLines)];
    const projected = prepareRequestHistory(history, 200_000, {
      model,
      inputLimit: 150_000,
      estimate: () => 100,
    }).messages;
    expect(projected.slice(0, 2)).toEqual(history.slice(0, 2));
    const diffText = (projected[3] as { content: { text: string }[] }).content[0]!.text;
    expect(diffText).toContain('test case #100: FAIL');
    expect(Buffer.byteLength(diffText)).toBeLessThan(Buffer.byteLength(modifiedLines) * 0.3);
  });

  it('reduces 5 x 40 KiB web_search payloads by >85% inline with lossless artifact pointers', async () => {
    const raw = {
      query: 'benchmark',
      provider: 'brave',
      results: Array.from({ length: 5 }, (_, i) => ({
        title: `Doc ${i}`,
        url: `https://example.com/${i}`,
        snippet: `Section ${i}: ` + 'payload '.repeat(5000),
      })),
    };
    const rawBytes = Buffer.byteLength(JSON.stringify(raw));
    const budgeted = await budgetWebSearchOutput(raw, async () => '/tmp/web-artifact.log');
    const budgetedBytes = Buffer.byteLength(JSON.stringify(budgeted));
    expect(budgetedBytes / rawBytes).toBeLessThan(0.15);
    expect(budgeted.results.every((item) => item.content_file === '/tmp/web-artifact.log')).toBe(
      true,
    );
  });

  it('unlocks +50k usable input on 200k/128k models with dynamic maxTokens, low-effort compaction, and 65% soft-line precompute', () => {
    const limits = resolveContextLimits({ contextWindow: 200_000, maxTokens: 128_000 });
    expect(limits.providerInputLimit).toBe(150_000);
    expect(
      resolveDynamicMaxTokens({
        contextWindow: 200_000,
        maxTokens: 128_000,
        inputTokens: 140_000,
      }),
    ).toBe(57_952);
    expect(compactionThinkingLevel('high')).toBe('low');
    expect(compactionThinkingLevel('xhigh')).toBe('low');
    expect(precomputeThreshold(200_000, 256_000)).toBe(130_000);
  });
});
