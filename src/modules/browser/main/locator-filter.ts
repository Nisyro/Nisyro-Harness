import { z } from 'zod';
const term = z.string().trim().min(1).max(512);
const field = {
  visibleText: term.optional(),
  label: term.optional(),
  placeholder: term.optional(),
};
const alternative = z
  .strictObject({
    selector: z.string().trim().min(1).max(500).optional(),
    role: term.optional(),
    name: term.optional(),
    ...field,
    exact: z.boolean().optional(),
  })
  .refine(
    (value) =>
      Boolean(
        value.selector ||
        value.role ||
        value.name ||
        value.label ||
        value.placeholder ||
        value.visibleText,
      ),
    'Supply a selector, role, name, visibleText, label or placeholder.',
  );
export const semanticFields = { ...field, anyOf: z.array(alternative).min(2).max(6).optional() };
export function hasSemanticField(value: object) {
  return Object.keys(semanticFields).some((key) => Object.hasOwn(value, key));
}
const child = z
  .strictObject({
    selector: z.string().trim().min(1).max(500).optional(),
    role: term.optional(),
    name: term.optional(),
    ...field,
    text: term.optional(),
    exact: z.boolean().default(true),
  })
  .refine(
    (value) =>
      Boolean(
        value.selector ||
        value.role ||
        value.name ||
        value.label ||
        value.placeholder ||
        value.visibleText,
      ),
    'Supply a child selector, role, name, visibleText, label or placeholder.',
  );
export const locatorFilter = {
  ...semanticFields,
  hasText: term.optional(),
  hasNotText: term.optional(),
  has: child.optional(),
  hasNot: child.optional(),
};
export function filtered(query: object) {
  return Object.keys(locatorFilter).some((key) => Object.hasOwn(query, key));
}
