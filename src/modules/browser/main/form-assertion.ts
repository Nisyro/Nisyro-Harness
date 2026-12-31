import { z } from 'zod';
import { immediateTarget } from './locator';
import { selectValue } from './select-options';
const expected = z.union([
  z.strictObject({ value: z.string().max(4000) }),
  z.strictObject({ checked: z.boolean() }),
  z.strictObject({ selected: selectValue }),
]);
export const formAssertion = {
  action: z.literal('assertForm'),
  fields: z
    .array(z.strictObject({ target: immediateTarget, expected }))
    .min(1)
    .max(20),
};
