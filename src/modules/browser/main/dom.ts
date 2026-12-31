import { z } from 'zod';
export const domQuery = {
  ref: z.string().min(1).max(80).optional(),
  selector: z.string().trim().min(1).max(500).optional(),
  depth: z.int().min(0).max(24).default(8),
  offset: z.int().min(0).max(4999).default(0),
  limit: z.int().min(1).max(120).default(50),
};
export const domStep = { action: z.literal('dom'), ...domQuery };
export function singleDomRoot(input: object) {
  return !('ref' in input && input.ref && 'selector' in input && input.selector);
}
export const domScopeMessage = 'Choose a single DOM root by ref or selector.';
