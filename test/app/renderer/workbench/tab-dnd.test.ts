import { describe, expect, it } from 'vitest';
import {
  encodeTabDrag,
  parseTabDrag,
  tabDropZone,
} from '../../../../src/app/renderer/workbench/tab-dnd';

describe('parseTabDrag', () => {
  it('接受所有标签类型，拒绝未知类型', () => {
    for (const tabId of ['chat:s1', 'document:D:/a.md', 'review:r1', 'terminal:t1'] as const)
      expect(parseTabDrag(encodeTabDrag({ tabId, fromGroup: 'primary' }))).toEqual({
        tabId,
        fromGroup: 'primary',
      });
    expect(parseTabDrag(JSON.stringify({ tabId: 'note:x', fromGroup: 'primary' }))).toBeNull();
  });
});

it.each([
  [0.1, 0.5, 'left'],
  [0.9, 0.5, 'right'],
  [0.2, 0.1, 'top'],
  [0.8, 0.9, 'bottom'],
  [0.101, 0.899, null],
  [0.899, 0.101, null],
  [0.08, 0.02, 'top'],
  [0.98, 0.94, 'right'],
  [0.03, 0.92, 'left'],
  [0.94, 0.99, 'bottom'],
] as const)('按边缘范围和最近边判断 (%s, %s) → %s', (x, y, expected) => {
  expect(tabDropZone(x, y)).toBe(expected);
});
