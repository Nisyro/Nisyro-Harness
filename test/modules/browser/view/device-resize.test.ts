import { expect, it } from 'vitest';
import { previewSize } from '../../../../src/modules/browser/view/DeviceResize';
it('fills the safe area while keeping the device aspect ratio', () => {
  const portrait = previewSize({ width: 680, height: 760 }, { width: 375, height: 667 });
  expect(portrait.height).toBeCloseTo(760);
  expect(portrait.width).toBeCloseTo((375 * 760) / 667);
  const desktop = previewSize({ width: 680, height: 760 }, { width: 1440, height: 900 });
  expect(desktop.width).toBeCloseTo(680);
  expect(desktop.height).toBeCloseTo(425);
});
it('keeps manual sizes until the available area becomes smaller', () => {
  const device = { width: 500, height: 700, scale: 1 };
  expect(previewSize({ width: 800, height: 800 }, device)).toEqual(device);
  expect(previewSize({ width: 250, height: 500 }, device)).toEqual({
    width: 250,
    height: 350,
    scale: 0.5,
  });
});
