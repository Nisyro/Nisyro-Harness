import { z } from 'zod';
const exactValue = z.string().max(1000);
const visibleLabel = z.string().trim().min(1).max(200);
const choice = z.union([
  exactValue,
  z.strictObject({
    label: visibleLabel,
    group: visibleLabel.optional(),
    value: exactValue.optional(),
  }),
]);
export const selectValue = z.union([
  choice,
  z
    .array(choice)
    .max(50)
    .refine(
      (values) => new Set(values.map((item) => JSON.stringify(item))).size === values.length,
      'Choose distinct options.',
    ),
]);
export type SelectValue = z.output<typeof selectValue>;
export const optionQuery = {
  offset: z.int().nonnegative().max(10000000).default(0),
  limit: z.int().positive().max(50).default(25),
  selectedOnly: z.boolean().default(false),
};
export const preparedSelection = z.object({
  ref: z.string(),
  multiple: z.boolean(),
  options: z.array(z.string()).max(50),
});
