import { z } from 'zod';
export const findOptions = {
  query: z.string().trim().min(1).max(256),
  caseSensitive: z.boolean().default(false),
  context: z.int().min(0).max(300).default(80),
  limit: z.int().min(1).max(20).default(10),
  cursor: z
    .string()
    .regex(/^[a-f0-9-]{12}$/)
    .optional(),
};
export const findScope = {
  ref: z.string().min(1).max(80).optional(),
  selector: z.string().trim().min(1).max(500).optional(),
};
export const oneScope = (scope: object) =>
  !('ref' in scope && scope.ref && 'selector' in scope && scope.selector);
