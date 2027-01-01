import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { expect, it, vi } from 'vitest';
import {
  classifyToolErrorFamily,
  guardRunaway,
} from '../../../../src/core/agent/tools/runaway-guard';

function guard() {
  const handlers = new Map<string, (event: unknown) => unknown>();
  const stop = vi.fn();
  const api: Pick<ExtensionAPI, 'on'> = {
    on: vi.fn().mockImplementation((type: string, handler: (event: unknown) => unknown) => {
      handlers.set(type, handler);
    }),
  };
  guardRunaway(api as ExtensionAPI, stop);
  const emit = (event: string, data = {}) => handlers.get(event)!(data);
  const round = () => emit('turn_start');
  const restart = () => emit('agent_start');
  restart();
  let id = 0;
  const call = (toolName: string, text = 'same', input: Record<string, unknown> = {}) => {
    const event = { toolName, input, toolCallId: String(++id) };
    const blocked = emit('tool_call', event);
    return (
      blocked ??
      emit('tool_result', { ...event, isError: false, content: [{ type: 'text', text }] })
    );
  };
  return { call, round, restart, stop, emit };
}

it('counts independent model decisions, not repeated child calls in one batch', () => {
  const { round, call, stop, restart } = guard();
  round();
  for (let i = 0; i < 12; i++) expect(call('read')).toBeUndefined();
  round();
  expect(call('read')).toBeUndefined();
  round();
  expect(call('read')).toHaveProperty('content');
  round();
  expect(call('read')).toBeUndefined();
  expect(call('read')).toBeUndefined();
  round();
  expect(call('read')).toMatchObject({ block: true, terminate: true });
  expect(stop).toHaveBeenCalledOnce();
  restart();
  round();
  expect(call('read')).toBeUndefined();
});

it('expires previous streaks after unrelated work and resets them when results disagree', () => {
  const { round, call, stop } = guard();
  for (let i = 0; i < 4; i++) {
    round();
    call('ls');
  }
  round();
  call('edit');
  round();
  call('command');
  round();
  expect(call('ls')).toBeUndefined();
  round();
  call('ls');
  call('ls', 'changed');
  round();
  expect(call('ls')).toBeUndefined();
  expect(stop).not.toHaveBeenCalled();
});

it('allows explicit task waits to break a polling streak without repeated warnings', () => {
  const { round, call, stop } = guard();
  for (let i = 0; i < 4; i++) {
    round();
    call('task_list');
  }
  for (let i = 0; i < 8; i++) {
    round();
    expect(call('task_output', 'running', { taskId: 'build', wait: true })).toBeUndefined();
  }
  round();
  expect(call('task_list')).toBeUndefined();
  expect(stop).not.toHaveBeenCalled();
});

it('warns once for an unchanged multi-step cycle but allows a changing sequence to proceed', () => {
  const { round, call, stop } = guard();
  const warnings = [];
  for (let i = 0; i < 30; i++) {
    round();
    const result = call(['read', 'ls', 'grep'][i % 3]!, i < 15 ? String(i) : 'unchanged');
    if (result) warnings.push(i);
  }
  expect(warnings).toEqual([24]);
  expect(stop).not.toHaveBeenCalled();
});

it('delivers one reminder to the right parent for repeated nested work', () => {
  const { round, emit } = guard();
  for (let i = 0; i < 3; i++) {
    round();
    const event = { toolName: 'read', input: { path: 'a' }, content: [], isError: false };
    expect(
      emit('tool_result', { ...event, toolCallId: 'program/1', parentToolCallId: 'program' }),
    ).toBeUndefined();
    const parent = { ...event, toolName: 'run_code', input: { code: String(i) } };
    expect(emit('tool_result', { ...parent, toolCallId: 'other' })).toBeUndefined();
    const response = emit('tool_result', { ...parent, toolCallId: 'program' });
    if (i === 2) expect(response).toHaveProperty('content');
    else expect(response).toBeUndefined();
  }
});

it('recognizes a repeated batch despite changes in parallel completion order', () => {
  const { round, call, stop } = guard();
  const warnings: number[] = [];
  for (let i = 0; i < 13; i++) {
    round();
    const pair = ['read', 'grep'];
    for (const name of i % 2 ? pair.reverse() : pair) {
      const response = call(name, 'same', { path: String(i % 3) });
      if (response) warnings.push(i);
    }
  }
  expect(warnings).toEqual([9]);
  expect(stop).not.toHaveBeenCalled();
});

it('detects 2-step ABAB oscillation cycles across rounds', () => {
  const { round, call, stop } = guard();
  const warnings: { index: number; text: string }[] = [];
  for (let i = 0; i < 4; i++) {
    round();
    const response = call(i % 2 === 0 ? 'edit' : 'command', 'unchanged', { step: i % 2 }) as
      { content?: { text?: string }[] } | undefined;
    const text = response?.content?.at(-1)?.text;
    if (text) warnings.push({ index: i, text });
  }
  expect(warnings).toEqual([
    { index: 3, text: expect.stringContaining('repeated the same sequence') },
  ]);
  expect(stop).not.toHaveBeenCalled();
});

it('detects same-error-family streaks across varying arguments and ignores benign host codes', () => {
  expect(
    classifyToolErrorFamily('command', { errorCode: 'USER_STEERED' }, [
      { type: 'text', text: 'x' },
    ]),
  ).toBeUndefined();
  expect(
    classifyToolErrorFamily('command', { errorCode: 'PERMISSION_DENIED' }, [
      { type: 'text', text: 'x' },
    ]),
  ).toBeUndefined();
  expect(
    classifyToolErrorFamily('read', undefined, [{ type: 'text', text: 'ENOENT: no such file' }]),
  ).toBe('read:category:not_found');

  const { round, emit } = guard();
  const fail = (path: string) => {
    const event = { toolName: 'read', input: { path }, toolCallId: path };
    emit('tool_call', event);
    return emit('tool_result', {
      ...event,
      isError: true,
      content: [{ type: 'text', text: `ENOENT: ${path} not found` }],
    });
  };
  round();
  expect(fail('missing-1.ts')).toBeUndefined();
  round();
  expect(fail('missing-2.ts')).toBeUndefined();
  round();
  const warned = fail('missing-3.ts');
  expect(warned).toMatchObject({
    content: expect.arrayContaining([
      expect.objectContaining({
        text: expect.stringContaining('same error family (read:category:not_found)'),
      }),
    ]),
  });

  round();
  const ok = { toolName: 'read', input: { path: 'exists.ts' }, toolCallId: 'ok' };
  emit('tool_call', ok);
  emit('tool_result', { ...ok, isError: false, content: [{ type: 'text', text: 'ok' }] });
  round();
  expect(fail('missing-4.ts')).toBeUndefined();
});

it('handles cyclic and oversized payloads safely during fingerprinting', () => {
  const { round, emit } = guard();
  const cyclic: Record<string, unknown> = { huge: 'x'.repeat(100_000) };
  cyclic.self = cyclic;
  round();
  expect(() =>
    emit('tool_result', {
      toolName: 'command',
      toolCallId: 'c1',
      input: cyclic,
      isError: false,
      content: [{ type: 'text', text: 'y'.repeat(100_000) }],
    }),
  ).not.toThrow();
});

it('classifies error families even when tool error output exceeds 4 KiB', () => {
  const { round, emit } = guard();
  const largeError = 'ENOENT: missing artifact\n' + 'x'.repeat(8192);
  let reminded = false;
  for (let i = 0; i < 3; i++) {
    round();
    const event = { toolName: 'command', input: { command: `step-${i}` }, toolCallId: `big-${i}` };
    emit('tool_call', event);
    const patched = emit('tool_result', {
      ...event,
      isError: true,
      content: [{ type: 'text', text: largeError }],
    }) as { content?: { text?: string }[] } | undefined;
    if (patched?.content?.some((b) => b.text?.includes('command:category:not_found')))
      reminded = true;
  }
  expect(reminded).toBe(true);
});
