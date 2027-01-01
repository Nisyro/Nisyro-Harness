import type { JsonObject } from '@earendil-works/pi-ai';
import { isDeepStrictEqual } from 'node:util';
import { objectNode, issueListingTooCostly, resolveReference } from './schema-cost';
import { validateToolArguments as inspect } from '../execution/value';

const MAX_REPAIR_DEPTH = 48;
const MAX_REPAIR_WORK = 100_000;
const MAX_REPAIR_JSON_TEXT_LENGTH = 256 * 1024;
const MAX_NUMBER_LITERAL_LENGTH = 400;
const MAX_RECEIVED_PREVIEW_LENGTH = 60;
const DEFAULT_MAX_SCHEMA_BYTES = 16 * 1024;
const STRICT_JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ARGUMENT_TYPE_GUIDANCE =
  'Send each value with its schema type: numbers and booleans unquoted, arrays as JSON arrays, objects as JSON objects; or pass the whole object as a JSON string in arguments_json.';

export type RepairValidation =
  { readonly valid: true } | { readonly valid: false; readonly issues?: readonly string[] };

export interface RepairResult {
  readonly value: unknown;
  readonly validation: RepairValidation;
}

type RepairPass = 'structure' | 'full';

interface CanonicalDecimal {
  readonly neg: boolean;
  readonly digits: string;
  readonly exp: number;
}

function canonicalDecimal(literal: string): CanonicalDecimal | undefined {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(literal);
  if (!match) return undefined;
  const neg = match[1] === '-';
  const intPart = match[2]!;
  const fracPart = match[3] ?? '';
  const rawExp = match[4] ? Number.parseInt(match[4], 10) : 0;
  if (!Number.isSafeInteger(rawExp)) return undefined;
  const combined = (intPart + fracPart).replace(/^0+/, '');
  if (!combined) return { neg: false, digits: '0', exp: 0 };
  const trimmed = combined.replace(/0+$/, '');
  const trailingZeros = combined.length - trimmed.length;
  return { neg, digits: trimmed, exp: rawExp - fracPart.length + trailingZeros };
}

function parseLosslessNumber(raw: string, integerOnly: boolean): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_NUMBER_LITERAL_LENGTH || !STRICT_JSON_NUMBER.test(trimmed))
    return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return undefined;
  if (integerOnly && !Number.isSafeInteger(parsed)) return undefined;
  const source = canonicalDecimal(trimmed);
  const printed = canonicalDecimal(String(parsed));
  if (!source || !printed) return undefined;
  if (source.neg !== printed.neg || source.digits !== printed.digits || source.exp !== printed.exp)
    return undefined;
  return Object.is(parsed, -0) ? 0 : parsed;
}

function allowedTypes(spec: Record<string, unknown>): Set<string> | undefined {
  const type = spec.type;
  if (typeof type === 'string') return new Set([type]);
  if (Array.isArray(type)) {
    const set = new Set<string>();
    for (const item of type) if (typeof item === 'string') set.add(item);
    return set.size ? set : undefined;
  }
  return undefined;
}

function parseSafeJsonText(
  raw: string,
  expected: 'object' | 'array',
  texts: Map<string, unknown>,
): unknown {
  if (raw.length > MAX_REPAIR_JSON_TEXT_LENGTH) return raw;
  const trimmed = raw.trimStart();
  if (!trimmed.startsWith(expected === 'array' ? '[' : '{')) return raw;
  const key = expected + ':' + raw;
  if (texts.has(key)) return texts.get(key);
  let unsafeKey = false;
  try {
    const parsed: unknown = JSON.parse(raw, (prop, val: unknown) => {
      if (UNSAFE_KEYS.has(prop)) unsafeKey = true;
      if (
        typeof val === 'number' &&
        (!Number.isFinite(val) || (Number.isInteger(val) && !Number.isSafeInteger(val)))
      )
        throw new RangeError('unsafe integer');
      return val;
    });
    if (unsafeKey) return raw;
    if (expected === 'array' ? !Array.isArray(parsed) : !objectNode(parsed)) return raw;
    texts.set(key, parsed);
    return parsed;
  } catch {
    return raw;
  }
}

function isPlainItemWrapper(value: unknown): value is { item: unknown } {
  if (!objectNode(value)) return false;
  const keys = Object.keys(value);
  return keys.length === 1 && keys[0] === 'item';
}

export async function repairRuntimeToolInput(
  schema: unknown,
  value: Record<string, unknown>,
): Promise<RepairResult> {
  const failed: RepairResult = { value, validation: { valid: false } };
  if (!objectNode(schema) || issueListingTooCostly(schema, value) || !inspect(value).valid)
    return failed;
  const rootRecord = schema;
  const { validateToolArguments } = await import('@earendil-works/pi-ai');

  function checkBranch(branchSchema: unknown, input: unknown): boolean {
    if (!objectNode(branchSchema)) return branchSchema === true;
    const wrapped = objectNode(input)
      ? { schema: branchSchema, arg: input }
      : {
          schema: {
            type: 'object',
            properties: { v: branchSchema },
            required: ['v'],
            ...(rootRecord.$defs ? { $defs: rootRecord.$defs } : {}),
            ...(rootRecord.definitions ? { definitions: rootRecord.definitions } : {}),
          },
          arg: { v: input },
        };
    const rootSchema =
      wrapped.schema === branchSchema && (rootRecord.$defs || rootRecord.definitions)
        ? {
            ...(rootRecord.$defs ? { $defs: rootRecord.$defs } : {}),
            ...(rootRecord.definitions ? { definitions: rootRecord.definitions } : {}),
            ...branchSchema,
          }
        : wrapped.schema;
    try {
      const parsed = validateToolArguments(
        { name: 'candidate', description: '', parameters: rootSchema as JsonObject },
        {
          type: 'toolCall',
          id: 'candidate',
          name: 'candidate',
          arguments: structuredClone(wrapped.arg) as JsonObject,
        },
      );
      return isDeepStrictEqual(wrapped.arg, parsed);
    } catch {
      return false;
    }
  }

  function collectIssues(input: Record<string, unknown>): string[] {
    try {
      validateToolArguments(
        { name: 'candidate', description: '', parameters: schema as JsonObject },
        {
          type: 'toolCall',
          id: 'candidate',
          name: 'candidate',
          arguments: structuredClone(input) as JsonObject,
        },
      );
      return [];
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return message
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('Validation failed for tool'))
        .slice(0, 8);
    }
  }

  if (checkBranch(schema, value)) return { value, validation: { valid: true } };

  let work = 0;
  let conversions = 0;
  const texts = new Map<string, unknown>();
  const memoStructure = new WeakMap<object, Map<unknown, unknown>>();
  const memoFull = new WeakMap<object, Map<unknown, unknown>>();

  function spend(amount = 1) {
    work += amount;
    if (work > MAX_REPAIR_WORK) throw new RangeError('Repair work budget exhausted');
  }

  function repairUnion(
    branches: readonly unknown[],
    exclusive: boolean,
    raw: unknown,
    depth: number,
    pass: RepairPass,
  ): unknown {
    let acceptedCount = 0;
    for (const branch of branches) {
      if (checkBranch(branch, raw)) acceptedCount += 1;
    }
    if (exclusive ? acceptedCount === 1 : acceptedCount > 0) return raw;
    const passes: readonly RepairPass[] = pass === 'full' ? ['structure', 'full'] : ['structure'];
    for (const candidatePass of passes) {
      const candidates: unknown[] = [];
      for (const branch of branches) {
        const next = repairNode(raw, branch, depth + 1, candidatePass);
        if (next === raw) continue;
        let matches = 0;
        for (const other of branches) {
          if (checkBranch(other, next)) matches += 1;
        }
        if (exclusive ? matches === 1 : matches > 0) candidates.push(next);
      }
      if (candidates.length === 1) return candidates[0];
      if (candidates.length > 1) {
        const first = candidates[0];
        if (candidates.every((item) => isDeepStrictEqual(item, first))) return first;
        return raw;
      }
    }
    return raw;
  }

  function repairShape(raw: unknown, spec: Record<string, unknown>, pass: RepairPass): unknown {
    const types = allowedTypes(spec);
    if (!types) return raw;
    if (typeof raw === 'string' && !types.has('string')) {
      if (types.has('array') && !types.has('object')) {
        const parsed = parseSafeJsonText(raw, 'array', texts);
        if (parsed !== raw) {
          conversions += 1;
          return parsed;
        }
      } else if (types.has('object') && !types.has('array')) {
        const parsed = parseSafeJsonText(raw, 'object', texts);
        if (parsed !== raw) {
          conversions += 1;
          return parsed;
        }
      } else if (types.has('object') && types.has('array')) {
        const trimmed = raw.trimStart();
        const kind = trimmed.startsWith('[') ? 'array' : trimmed.startsWith('{') ? 'object' : null;
        if (kind) {
          const parsed = parseSafeJsonText(raw, kind, texts);
          if (parsed !== raw) {
            conversions += 1;
            return parsed;
          }
        }
      }
      if (pass === 'full') {
        if (types.has('boolean')) {
          if (raw === 'true') {
            conversions += 1;
            return true;
          }
          if (raw === 'false') {
            conversions += 1;
            return false;
          }
        }
        if (types.has('integer') || types.has('number')) {
          const integerOnly = !types.has('number');
          const parsed = parseLosslessNumber(raw, integerOnly);
          if (parsed !== undefined) {
            conversions += 1;
            return parsed;
          }
        }
      }
    }
    if (types.has('array') && !types.has('object') && isPlainItemWrapper(raw)) {
      conversions += 1;
      return Array.isArray(raw.item) ? raw.item : [raw.item];
    }
    return raw;
  }

  function repairNode(raw: unknown, spec: unknown, depth: number, pass: RepairPass): unknown {
    if (depth > MAX_REPAIR_DEPTH || !objectNode(spec)) return raw;
    spend();
    const cache = pass === 'full' ? memoFull : memoStructure;
    let byValue = cache.get(spec);
    if (byValue?.has(raw)) return byValue.get(raw);
    if (!byValue) {
      byValue = new Map();
      cache.set(spec, byValue);
    }
    byValue.set(raw, raw);
    let current = raw;
    if (typeof spec.$ref === 'string') {
      const target = resolveReference(schema, spec.$ref);
      if (target !== undefined) current = repairNode(current, target, depth + 1, pass);
    }
    if (Array.isArray(spec.allOf)) {
      for (const branch of spec.allOf) current = repairNode(current, branch, depth + 1, pass);
    }
    if (Array.isArray(spec.anyOf)) {
      current = repairUnion(spec.anyOf, false, current, depth, pass);
    }
    if (Array.isArray(spec.oneOf)) {
      current = repairUnion(spec.oneOf, true, current, depth, pass);
    }
    current = repairShape(current, spec, pass);
    if (Array.isArray(current)) {
      const prefix = Array.isArray(spec.prefixItems)
        ? spec.prefixItems
        : Array.isArray(spec.items)
          ? spec.items
          : [];
      const rest = Array.isArray(spec.items) ? spec.additionalItems : spec.items;
      let copy: unknown[] | undefined;
      for (let i = 0; i < current.length; i += 1) {
        const itemSchema = i < prefix.length ? prefix[i] : rest;
        const item = current[i];
        const next = repairNode(item, itemSchema, depth + 1, pass);
        if (next === item) continue;
        copy ??= current.slice();
        copy[i] = next;
      }
      current = copy ?? current;
    } else if (objectNode(current)) {
      const props = objectNode(spec.properties) ? spec.properties : undefined;
      const patterns = objectNode(spec.patternProperties)
        ? Object.entries(spec.patternProperties)
        : [];
      const additional = spec.additionalProperties;
      let copy: Record<string, unknown> | undefined;
      for (const [key, item] of Object.entries(current)) {
        const childSchemas: unknown[] = [];
        const declared = props !== undefined && Object.hasOwn(props, key);
        if (declared) childSchemas.push(props[key]);
        let matchedPattern = false;
        let badPattern = false;
        for (const [pattern, patternSchema] of patterns) {
          try {
            if (new RegExp(pattern, 'u').test(key)) {
              matchedPattern = true;
              childSchemas.push(patternSchema);
            }
          } catch {
            badPattern = true;
          }
        }
        if (badPattern) continue;
        if (!declared && !matchedPattern && objectNode(additional)) childSchemas.push(additional);
        let next = item;
        for (const childSchema of childSchemas)
          next = repairNode(next, childSchema, depth + 1, pass);
        if (next === item) continue;
        copy ??= { ...current };
        Object.defineProperty(copy, key, {
          value: next,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      current = copy ?? current;
    }
    byValue.set(raw, current);
    return current;
  }

  let result: unknown = value;
  try {
    result = repairNode(value, schema, 0, 'full');
    if (result !== value && texts.size > 0) result = structuredClone(result);
  } catch {
    result = value;
  }
  if (
    conversions > 0 &&
    objectNode(result) &&
    inspect(result).valid &&
    checkBranch(schema, result)
  ) {
    return { value: result, validation: { valid: true } };
  }
  return { value, validation: { valid: false, issues: collectIssues(value) } };
}

function previewReceived(value: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    return '';
  }
  if (text.length > MAX_RECEIVED_PREVIEW_LENGTH) {
    text = text.slice(0, MAX_RECEIVED_PREVIEW_LENGTH - 3) + '...';
  }
  return ` (received ${text})`;
}

export function describeValidationMismatch(
  schema: unknown,
  toolName: string,
  value: Record<string, unknown>,
  issues: readonly string[] = [],
  maxSchemaBytes = DEFAULT_MAX_SCHEMA_BYTES,
): string {
  const formatted = issues.length
    ? issues.map((issue) => {
        const pathMatch = /^-\s*([A-Za-z0-9_.-]+):/.exec(issue);
        const key = pathMatch?.[1];
        const received = key && Object.hasOwn(value, key) ? previewReceived(value[key]) : '';
        return issue + received;
      })
    : [`Arguments failed validation${previewReceived(value)}`];
  let schemaLine: string | undefined;
  try {
    const text = JSON.stringify(schema);
    schemaLine =
      Buffer.byteLength(text, 'utf8') <= maxSchemaBytes
        ? `input_schema: ${text}`
        : 'input_schema omitted: call tool_search with the exact tool name to inspect its schema.';
  } catch {
    schemaLine = undefined;
  }
  return [
    `Arguments do not match the schema for "${toolName}":`,
    ...formatted,
    ARGUMENT_TYPE_GUIDANCE,
    ...(schemaLine ? [schemaLine] : []),
  ].join('\n');
}
