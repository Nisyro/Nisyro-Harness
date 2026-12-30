import { it, expect, vi } from 'vitest';
import {
  rememberCapture,
  mapCapture,
  visualPoint,
} from '../../../../src/modules/browser/main/visual-target';
const viewport = { width: 100, height: 50, scrollX: 0, scrollY: 0, ratio: 2, generation: 'a' };
const size = { width: 200, height: 100 };
const crop = { x: 20, y: 10, width: 120, height: 60 };
const pixels = { width: 60, height: 30 };
function take(tab: { revision: number }) {
  const captureId = rememberCapture(tab, viewport, size, crop, pixels, Buffer.alloc(80000));
  return visualPoint.parse({ captureId, unit: 'fraction', x: 0.5, y: 0.5 });
}
it('maps scaled and cropped screenshots in both units using pixel centers', () => {
  const tab = { revision: 2 };
  const center = take(tab);
  expect(mapCapture(tab, center, viewport)).toMatchObject({ x: 40, y: 20 });
  expect(mapCapture(tab, { ...center, unit: 'pixel', x: 0, y: 0 }, viewport)).toMatchObject({
    x: 10.5,
    y: 5.5,
  });
  expect(() => mapCapture(tab, { ...center, unit: 'pixel', x: 60, y: 29 }, viewport)).toThrow(
    /outside/,
  );
  expect(visualPoint.safeParse({ ...center, y: 1 }).success).toBe(false);
  expect(visualPoint.safeParse({ ...center, unit: 'pixel', x: 0.1 }).success).toBe(false);
});
it('rejects changed target pixels and tolerates unrelated updates', () => {
  const tab = { revision: 1 };
  const target = mapCapture(tab, take(tab), viewport);
  const bitmap = Buffer.alloc(80000);
  bitmap[0] = 1;
  target.verify(size, bitmap);
  bitmap[(40 * 200 + 80) * 4] = 1;
  expect(() => target.verify(size, bitmap)).toThrow(/Stale/);
});
it('isolates captures across tabs and invalidates stale geometry, navigation, eviction and expiry', () => {
  const tab = { revision: 1 };
  const center = take(tab);
  expect(() => mapCapture({ ...tab }, center, viewport)).toThrow(/Stale/);
  for (const change of [{ width: 102 }, { scrollY: 10 }, { generation: 'b' }, { ratio: 1 }])
    expect(() => mapCapture(tab, center, { ...viewport, ...change })).toThrow(/Stale/);
  tab.revision++;
  expect(() => mapCapture(tab, center, viewport)).toThrow(/Stale/);
  const oldest = take(tab);
  for (let i = 0; i < 5; i++) take(tab);
  expect(() => mapCapture(tab, oldest, viewport)).toThrow(/Stale/);
  vi.useFakeTimers();
  try {
    const last = take(tab);
    vi.advanceTimersByTime(120000);
    expect(() => mapCapture(tab, last, viewport)).toThrow(/Stale/);
  } finally {
    vi.useRealTimers();
  }
});
