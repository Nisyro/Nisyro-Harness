// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  applySlideSize,
  readSlideSize,
} from '../../../../../src/modules/document/view/office/slide-size';

function welcomePptx() {
  const raw = readFileSync('src/modules/document/main/templates/welcome-pptx.base64', 'utf8');
  return new Uint8Array(Buffer.from(raw, 'base64'));
}

it('reads and updates PPTX slide size presets and custom dimensions', () => {
  const base = welcomePptx();
  const initial = readSlideSize(base);
  expect(initial.widthCm).toBeGreaterThan(0);
  expect(initial.heightCm).toBeGreaterThan(0);

  const standard = applySlideSize(base, 25.4, 19.05, 'standard');
  expect(readSlideSize(standard)).toEqual({
    widthCm: 25.4,
    heightCm: 19.05,
    preset: 'standard',
  });

  const custom = applySlideSize(standard, 28, 16, 'custom');
  expect(readSlideSize(custom)).toEqual({
    widthCm: 28,
    heightCm: 16,
    preset: 'custom',
  });
});

it('rejects out-of-range slide dimensions', () => {
  const base = welcomePptx();
  expect(() => applySlideSize(base, 2, 19.05, 'custom')).toThrow(RangeError);
  expect(() => applySlideSize(base, 33.87, 200, 'custom')).toThrow(RangeError);
});
