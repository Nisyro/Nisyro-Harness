import { z } from 'zod';

export const guidePath = z
  .array(
    z.union([
      z.string().regex(/^(?:[a-zA-Z][a-zA-Z0-9_]{0,79}|\[\]|\*)$/),
      z.int().min(0).max(127),
    ]),
  )
  .min(1)
  .max(24);
const node = z.object({
  properties: z.record(z.string(), z.unknown()).optional(),
  required: z.array(z.string()).optional(),
  items: z.unknown().optional(),
  additionalProperties: z.unknown().optional(),
  anyOf: z.array(z.unknown()).optional(),
  oneOf: z.array(z.unknown()).optional(),
  type: z.unknown().optional(),
  const: z.unknown().optional(),
  enum: z.array(z.unknown()).optional(),
  minimum: z.number().optional(),
  maximum: z.number().optional(),
  minItems: z.number().optional(),
  maxItems: z.number().optional(),
  minLength: z.number().optional(),
  maxLength: z.number().optional(),
  pattern: z.string().optional(),
  format: z.string().optional(),
  default: z.unknown().optional(),
});
function describe(raw: unknown) {
  const { properties, required, items, additionalProperties, oneOf, anyOf, ...limits } =
    node.parse(raw);
  const options = oneOf ?? anyOf;
  return {
    ...limits,
    ...(properties ? { fields: Object.keys(properties), required: required ?? [] } : {}),
    ...(items ? { item: '[]' } : {}),
    ...(additionalProperties && typeof additionalProperties === 'object' ? { entry: '*' } : {}),
    ...(options
      ? {
          choices: options.map((value, index) => {
            const variant = node.parse(value);
            const action = variant.properties?.action;
            return {
              index,
              type: variant.type,
              required: variant.required,
              ...(variant.properties ? { fields: Object.keys(variant.properties) } : {}),
              ...(action ? { action: node.parse(action).const ?? node.parse(action).enum } : {}),
              ...(variant.enum ? { enum: variant.enum } : {}),
              ...(variant.const !== undefined ? { const: variant.const } : {}),
            };
          }),
        }
      : {}),
  };
}
export function guideAtPath(schema: z.ZodType, start: string, path: z.output<typeof guidePath>) {
  let current: unknown = z.toJSONSchema(schema, { io: 'input' });
  let pointer = start;
  if (start)
    for (const key of start.slice(1).split('/'))
      current = z
        .record(z.string(), z.unknown())
        .or(z.array(z.unknown()))
        .transform((value) => (Array.isArray(value) ? value[Number(key)] : value[key]))
        .parse(current);
  let required: boolean | undefined;
  for (const [index, segment] of path.entries()) {
    const parent = node.parse(current);
    const variants = parent.oneOf ?? parent.anyOf;
    const location = 'Guide path segment ' + (index + 1) + ' (' + segment + '). ';
    required = undefined;
    if (variants) {
      if (typeof segment !== 'number' || segment >= variants.length)
        throw new Error(
          location + 'Choose a numeric branch index from 0 to ' + (variants.length - 1) + '.',
        );
      current = variants[segment];
      pointer += (parent.oneOf ? '/oneOf/' : '/anyOf/') + segment;
    } else if (parent.items) {
      if (segment !== '[]') throw new Error(location + 'Use [] for an array item.');
      current = parent.items;
      pointer += '/items';
    } else if (
      segment === '*' &&
      parent.additionalProperties &&
      typeof parent.additionalProperties === 'object'
    ) {
      current = parent.additionalProperties;
      pointer += '/additionalProperties';
    } else if (
      typeof segment === 'string' &&
      parent.properties &&
      Object.hasOwn(parent.properties, segment)
    ) {
      current = parent.properties[segment];
      pointer += '/properties/' + segment;
      required = parent.required?.includes(segment) ?? false;
    } else {
      const keys = Object.keys(parent.properties ?? {});
      if (parent.additionalProperties && typeof parent.additionalProperties === 'object')
        keys.push('*');
      throw new Error(
        location +
          (keys.length
            ? 'Choose one of ' + keys.join(', ') + '.'
            : 'This value has no child fields.'),
      );
    }
  }
  return {
    path,
    pointer,
    ...(required === undefined ? {} : { isRequired: required }),
    ...describe(current),
  };
}
