import { expect, it } from 'vitest';
import {
  describeValidationMismatch,
  repairRuntimeToolInput,
} from '../../../../../src/core/agent/turn/assembly/repair';

it('repairs lossless stringified numbers, booleans, arrays, objects, and XML item wrappers', async () => {
  const schema = {
    type: 'object',
    properties: {
      count: { type: 'integer' },
      lat: { type: 'number' },
      active: { type: 'boolean' },
      tags: { type: 'array', items: { type: 'string' } },
      ids: { type: 'array', items: { type: 'integer' } },
      meta: { type: 'object', properties: { flag: { type: 'boolean' } }, required: ['flag'] },
    },
    required: ['count', 'lat', 'active', 'tags', 'ids', 'meta'],
  };
  const input = {
    count: ' 42.0 ',
    lat: '25.7840',
    active: 'true',
    tags: { item: 'urgent' },
    ids: { item: ['1', '2'] },
    meta: '{"flag": true}',
  };
  const repaired = await repairRuntimeToolInput(schema, input);
  expect(repaired.validation.valid).toBe(true);
  expect(repaired.value).toEqual({
    count: 42,
    lat: 25.784,
    active: true,
    tags: ['urgent'],
    ids: [1, 2],
    meta: { flag: true },
  });
});

it('rejects lossy integers, non-canonical booleans, and invalid literals', async () => {
  const intSchema = {
    type: 'object',
    properties: { id: { type: 'integer' } },
    required: ['id'],
  };
  expect(
    (await repairRuntimeToolInput(intSchema, { id: '12345678901234567890' })).validation.valid,
  ).toBe(false);
  expect((await repairRuntimeToolInput(intSchema, { id: '2.5' })).validation.valid).toBe(false);
  expect((await repairRuntimeToolInput(intSchema, { id: '+5' })).validation.valid).toBe(false);

  const boolSchema = {
    type: 'object',
    properties: { ok: { type: 'boolean' } },
    required: ['ok'],
  };
  expect((await repairRuntimeToolInput(boolSchema, { ok: 'yes' })).validation.valid).toBe(false);
  expect((await repairRuntimeToolInput(boolSchema, { ok: 'True' })).validation.valid).toBe(false);
  expect((await repairRuntimeToolInput(boolSchema, { ok: '1' })).validation.valid).toBe(false);
});

it('traverses $ref, allOf, anyOf, oneOf, patternProperties, and prefixItems', async () => {
  const schema = {
    type: 'object',
    $defs: {
      Count: { type: 'integer', minimum: 1 },
    },
    properties: {
      refCount: { $ref: '#/$defs/Count' },
      union: { anyOf: [{ type: 'integer' }, { type: 'boolean' }] },
      tuple: { type: 'array', prefixItems: [{ type: 'integer' }, { type: 'boolean' }] },
    },
    patternProperties: {
      '^x_': { type: 'number' },
    },
  };
  const repaired = await repairRuntimeToolInput(schema, {
    refCount: '7',
    union: 'false',
    tuple: ['3', 'true'],
    x_ratio: '1e3',
  });
  expect(repaired.validation.valid).toBe(true);
  expect(repaired.value).toEqual({
    refCount: 7,
    union: false,
    tuple: [3, true],
    x_ratio: 1000,
  });
});

it('formats actionable validation mismatches with received preview, guidance, and bounded schema', () => {
  const schema = {
    type: 'object',
    properties: { limit: { type: 'integer' } },
    required: ['limit'],
  };
  const text = describeValidationMismatch(schema, 'mcp_demo_list', { limit: 'abc' }, [
    '- limit: must be integer',
  ]);
  expect(text).toContain('Arguments do not match the schema for "mcp_demo_list"');
  expect(text).toContain('(received "abc")');
  expect(text).toContain('arguments_json');
  expect(text).toContain('input_schema:');
});
