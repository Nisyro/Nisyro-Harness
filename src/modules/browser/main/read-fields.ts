import { z } from 'zod';
import { immediateTarget } from './locator';
const field = z.strictObject({
  name: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/),
  target: immediateTarget,
  read: z
    .enum([
      'text',
      'value',
      'checked',
      'selected',
      'enabled',
      'expanded',
      'datetime',
      'role',
      'ref',
    ])
    .default('text'),
});
export const readFields = {
  fields: z
    .array(field)
    .min(1)
    .max(20)
    .refine(
      (items) => new Set(items.map((item) => item.name)).size === items.length,
      'Use a different name for each field.',
    ),
};
export const fieldsStep = { action: z.literal('readFields'), ...readFields };
