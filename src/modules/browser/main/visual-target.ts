import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';

export const visualPoint = z.discriminatedUnion('unit', [
  z.strictObject({
    captureId: z.uuid(),
    unit: z.literal('pixel'),
    x: z.int().nonnegative(),
    y: z.int().nonnegative(),
  }),
  z.strictObject({
    captureId: z.uuid(),
    unit: z.literal('fraction'),
    x: z.number().min(0).lt(1),
    y: z.number().min(0).lt(1),
  }),
]);
export const visualViewport = z.object({
  width: z.number().positive(),
  height: z.number().positive(),
  scrollX: z.number(),
  scrollY: z.number(),
  ratio: z.number().positive(),
  generation: z.string(),
});
type Size = { width: number; height: number };
type Area = Size & { x: number; y: number };
type Screen = z.output<typeof visualViewport>;
type VisualFrame = {
  revision: number;
  viewport: Screen;
  source: Size;
  crop: Area;
  pixels: Size;
  expires: number;
  tiles: string[];
};
const frames = new WeakMap<object, Map<string, VisualFrame>>();
const side = 48;
const stale = 'Stale screenshot. Capture the visible tab again and verify the intended target.';
function tile(bitmap: Buffer, size: Size, x: number, y: number) {
  const hash = createHash('sha256');
  const right = Math.min(x + side, size.width);
  for (let row = y; row < Math.min(y + side, size.height); row++)
    hash.update(bitmap.subarray((row * size.width + x) * 4, (row * size.width + right) * 4));
  return hash.digest('base64');
}
export function rememberCapture(
  tab: { revision: number },
  viewport: Screen,
  source: Size,
  crop: Area,
  pixels: Size,
  bitmap: Buffer,
) {
  if (bitmap.length !== source.width * source.height * 4 || source.width * source.height > 16000000)
    return undefined;
  const tiles: string[] = [];
  for (let y = 0; y < source.height; y += side)
    for (let x = 0; x < source.width; x += side) tiles.push(tile(bitmap, source, x, y));
  const id = randomUUID();
  const stored = frames.get(tab) ?? new Map<string, VisualFrame>();
  for (const [key, item] of stored) if (item.expires <= Date.now()) stored.delete(key);
  const oldest = stored.keys().next().value;
  if (stored.size >= 5 && oldest) stored.delete(oldest);
  stored.set(id, {
    revision: tab.revision,
    viewport,
    source,
    crop,
    pixels,
    expires: Date.now() + 120000,
    tiles,
  });
  frames.set(tab, stored);
  return id;
}
export function mapCapture(
  tab: { revision: number },
  input: z.output<typeof visualPoint>,
  viewport: Screen,
) {
  const frame = frames.get(tab)?.get(input.captureId);
  if (
    !frame ||
    frame.expires <= Date.now() ||
    tab.revision !== frame.revision ||
    JSON.stringify(frame.viewport) !== JSON.stringify(viewport)
  )
    throw new Error(stale);
  const { source, crop, pixels, tiles } = frame;
  if (input.unit === 'pixel' && (input.x >= pixels.width || input.y >= pixels.height))
    throw new Error('Point outside screenshot pixels. Check pixels.width and pixels.height.');
  const px =
    crop.x + crop.width * (input.unit === 'pixel' ? (input.x + 0.5) / pixels.width : input.x);
  const py =
    crop.y + crop.height * (input.unit === 'pixel' ? (input.y + 0.5) / pixels.height : input.y);
  const x = (px * viewport.width) / source.width;
  const y = (py * viewport.height) / source.height;
  const verify = (actual: Size, bitmap: Buffer) => {
    if (
      source.width !== actual.width ||
      source.height !== actual.height ||
      bitmap.length !== source.width * source.height * 4
    )
      throw new Error(stale);
    const col = Math.floor(px / side),
      row = Math.floor(py / side);
    if (
      tiles[row * Math.ceil(source.width / side) + col] !==
      tile(bitmap, actual, col * side, row * side)
    )
      throw new Error(stale);
  };
  return { x, y, verify };
}
