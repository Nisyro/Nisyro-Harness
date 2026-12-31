import { z } from 'zod';
export const selectValue = z.union([
  z.string().max(1000),
  z
    .array(z.string().max(1000))
    .max(50)
    .refine((values) => new Set(values).size === values.length, 'Choose distinct option values.'),
]);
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
