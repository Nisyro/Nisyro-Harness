// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { setLocale } from '../../../../../src/core/protocol/i18n';
import {
  formatElapsed,
  formatThinkingDuration,
} from '../../../../../src/modules/chat/view/thread/ToolTimeline';

afterEach(() => {
  setLocale('zh-CN');
});

it('处理时长只显示已进位到的单位', () => {
  expect(formatElapsed(999)).toBe('0 秒');
  expect(formatElapsed(61_000)).toBe('1 分 1 秒');
  expect(formatElapsed(3_605_000)).toBe('1 时 0 分 5 秒');
});

it('思考时长使用本地化单位并省略零值部分', () => {
  expect(formatThinkingDuration(0)).toBe('1 秒');
  expect(formatThinkingDuration(999)).toBe('1 秒');
  expect(formatThinkingDuration(1_000)).toBe('1 秒');
  expect(formatThinkingDuration(59_000)).toBe('59 秒');
  expect(formatThinkingDuration(60_000)).toBe('1 分');
  expect(formatThinkingDuration(72_000)).toBe('1 分 12 秒');
  expect(formatThinkingDuration(124_000)).toBe('2 分 4 秒');
  expect(formatThinkingDuration(3_600_000)).toBe('1 时');
  expect(formatThinkingDuration(3_660_000)).toBe('1 小时 1 分');

  setLocale('en-US');
  expect(formatThinkingDuration(1_000)).toBe('1 sec');
  expect(formatThinkingDuration(60_000)).toBe('1 min');
  expect(formatThinkingDuration(124_000)).toBe('2 min 4 sec');
  expect(formatThinkingDuration(3_660_000)).toBe('1 hr 1 min');
});
