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

const expectedField = field
  .extend({
    expected: z.union([z.string().max(4000), z.boolean(), z.array(z.string().max(4000)).max(50)]),
  })
  .refine(({ read, expected }) => {
    switch (read) {
      case 'selected':
        return Array.isArray(expected);
      case 'expanded':
      case 'enabled':
        return typeof expected === 'boolean';
      case 'checked':
        return typeof expected === 'boolean' || expected === 'mixed';
      case 'ref':
        return typeof expected === 'string' && expected.length > 0 && expected.length <= 80;
      default:
        return typeof expected === 'string';
    }
  }, 'Expected must have the same type as the field read.');
export const fieldAssertion = {
  action: z.literal('assertFields'),
  fields: z
    .array(expectedField)
    .min(1)
    .max(20)
    .refine(
      (items) => new Set(items.map((item) => item.name)).size === items.length,
      'Use a different name for each field.',
    )
    .refine(
      (items) =>
        JSON.stringify(items.map(({ name, read, expected }) => ({ name, read, value: expected })))
          .length <= 20040,
      'Expected field snapshot is too large.',
    ),
};
export function clickGuards(input: { requireForm?: unknown; requireFields?: unknown }) {
  if (!input.requireForm && !input.requireFields) return;
  return {
    action: 'checkGuards',
    requireForm: input.requireForm,
    requireFields: input.requireFields,
    documentOnly: true,
  };
}
