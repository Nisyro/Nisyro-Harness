import { confirmControlState } from './control-state';
import { z } from 'zod';
const state = z.object({ x: z.number(), y: z.number(), ref: z.string(), checked: z.boolean() });
type Point = z.output<typeof state>;
export async function checkControl(
  target: { ref?: string; selector?: string; checked?: boolean },
  host: {
    read: (request: object) => Promise<unknown>;
    settle: () => Promise<void>;
    move: (point: Point) => Promise<void>;
    press: (point: Point) => Promise<void>;
    preflight?: () => Promise<void>;
  },
) {
  const { checked, ref, selector } = target;
  if (typeof checked !== 'boolean') throw new Error('Supply the desired checked state.');
  const read = async (bound?: string) =>
    state.parse(
      await host.read({
        action: 'check',
        checked,
        ...(bound ? { ref: bound } : { ref, selector }),
      }),
    );
  const initial = await read();
  const unchanged = { dispatched: false, checked };
  if (initial.checked === checked) return unchanged;
  await host.move(initial);
  await host.settle();
  await host.preflight?.();
  const current = await read(initial.ref);
  if (current.x !== initial.x || current.y !== initial.y || current.ref !== initial.ref)
    throw new Error('Control moved during hover. Inspect again.');
  if (current.checked === checked) return unchanged;
  await host.press(current);
  await host.settle();
  await confirmControlState(async () => {
    const final = z
      .object({ ref: z.literal(initial.ref), checked: z.boolean().nullable() })
      .parse(await host.read({ action: 'checkedState', ref: initial.ref }));
    return final.checked === checked;
  }, 'Control did not retain the requested checked state. Inspect before further input.');
  return { dispatched: true, checked };
}
