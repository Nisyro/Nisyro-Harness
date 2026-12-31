import { z } from 'zod';
const distance = z.int().min(-4000).max(4000).default(0);
export const wheelAction = { action: z.literal('wheel'), deltaX: distance, deltaY: distance };
export function hasDistance(input: object) {
  return ('deltaX' in input && !!input.deltaX) || ('deltaY' in input && !!input.deltaY);
}
export const wheelPoint = z.object({
  x: z.number(),
  y: z.number(),
  ref: z.string(),
  hitRef: z.string(),
});
export function verifyWheelPoint(
  first: z.output<typeof wheelPoint>,
  current: z.output<typeof wheelPoint>,
) {
  if (
    first.ref !== current.ref ||
    first.hitRef !== current.hitRef ||
    first.x !== current.x ||
    first.y !== current.y
  )
    throw new Error('Wheel target changed during hover. Inspect the intended control again.');
}
export function wheelEvent(
  point: { x: number; y: number },
  delta: { deltaX?: number; deltaY?: number },
) {
  return {
    type: 'mouseWheel',
    x: point.x,
    y: point.y,
    deltaX: delta.deltaX ?? 0,
    deltaY: delta.deltaY ?? 0,
    button: 'none',
    buttons: 0,
  };
}
