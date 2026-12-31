import { z } from 'zod';
const term = z.string().trim().min(1).max(512);
const child = z
  .strictObject({
    selector: z.string().trim().min(1).max(500).optional(),
    role: term.optional(),
    name: term.optional(),
    text: term.optional(),
    exact: z.boolean().default(true),
  })
  .refine(
    (value) => Boolean(value.selector || value.role || value.name),
    'Supply a child selector, role or accessible name.',
  );
export const locatorFilter = {
  hasText: term.optional(),
  hasNotText: term.optional(),
  has: child.optional(),
  hasNot: child.optional(),
};
export function filtered(query: object) {
  return Object.keys(locatorFilter).some((key) => Object.hasOwn(query, key));
}
