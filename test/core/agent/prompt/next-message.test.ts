import { expect, it } from 'vitest';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { suggestedMessage } from '../../../../src/core/agent/prompt/next-message';

const answer = (text: string, stopReason: AssistantMessage['stopReason'] = 'stop') =>
  suggestedMessage({
    role: 'assistant',
    content: [{ type: 'text', text }],
    stopReason,
  } as AssistantMessage);

it.each([
  ['  运行测试\n并提交  ', '运行测试 并提交'],
  ['“把它改成深色”', '把它改成深色'],
  ['"Run the tests"', 'Run the tests'],
  ['把“确定”改成“保存”', '把“确定”改成“保存”'],
])('整理为一行并去掉包裹整句的引号：%j', (text, expected) => {
  expect(answer(text)).toBe(expected);
});

it.each(['', 'NONE', 'none.', '/compact', 'x'.repeat(201), '看看 \uFFFC'])(
  '没有可直接发送的内容时不给建议：%j',
  (text) => {
    expect(answer(text)).toBe('');
  },
);

it('回复未正常结束时不使用残缺内容', () => {
  expect(answer('运行测试', 'length')).toBe('');
  expect(answer('运行测试', 'error')).toBe('');
});
