import { validateToolArguments, type JsonObject } from '@earendil-works/pi-ai';
import { describe, expect, it } from 'vitest';
import {
  normalizeSingleEditArguments,
  prepareBatchEditArguments,
  prepareSingleEditArguments,
} from '../../../../src/core/agent/tools/edit-arguments';

describe('edit-arguments', () => {
  it('accepts direct oldText/newText and old_string/new_string aliases', () => {
    expect(normalizeSingleEditArguments({ path: 'a.ts', oldText: 'old', newText: 'new' })).toEqual({
      ok: true,
      path: 'a.ts',
      oldText: 'old',
      newText: 'new',
    });
    expect(
      normalizeSingleEditArguments({ path: 'a.ts', old_string: 'old', new_string: 'new' }),
    ).toEqual({ ok: true, path: 'a.ts', oldText: 'old', newText: 'new' });
  });

  it('unfolds single-item edits arrays and stringified JSON edits arrays', () => {
    expect(
      normalizeSingleEditArguments({
        path: 'a.ts',
        edits: [{ oldText: 'a', newText: 'b' }],
      }),
    ).toEqual({ ok: true, path: 'a.ts', oldText: 'a', newText: 'b' });

    expect(
      normalizeSingleEditArguments({
        path: 'a.ts',
        edits: JSON.stringify([{ old_string: 'a', new_string: 'b' }]),
      }),
    ).toEqual({ ok: true, path: 'a.ts', oldText: 'a', newText: 'b' });
  });

  it('returns an actionable error for multi-item edits arrays', () => {
    const result = normalizeSingleEditArguments({
      path: 'a.ts',
      edits: [
        { oldText: 'a', newText: 'b' },
        { oldText: 'c', newText: 'd' },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('one replacement per call');
  });

  it('normalizes batch edit arguments with stringified edits and folded top-level replacements', () => {
    expect(
      prepareBatchEditArguments({
        path: 'a.ts',
        edits: JSON.stringify([{ old_string: 'x', new_string: 'y' }]),
        oldText: 'a',
        newText: 'b',
      }),
    ).toEqual({
      path: 'a.ts',
      edits: [
        { oldText: 'x', newText: 'y' },
        { oldText: 'a', newText: 'b' },
      ],
    });
  });

  it('prepares single-edit alias and edits payloads before schema validation', () => {
    const schema = {
      name: 'edit',
      description: 'edit',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          oldText: { type: 'string' },
          newText: { type: 'string' },
        },
        required: ['path', 'oldText', 'newText'],
      },
    };
    const canonical = { path: 'a.ts', oldText: 'old', newText: 'new' };
    expect(prepareSingleEditArguments(canonical)).toBe(canonical);

    const fromAliases = prepareSingleEditArguments({
      path: 'a.ts',
      old_string: 'old',
      new_string: 'new',
    });
    expect(fromAliases).toEqual({ path: 'a.ts', oldText: 'old', newText: 'new' });
    expect(
      validateToolArguments(schema, {
        type: 'toolCall',
        id: '1',
        name: 'edit',
        arguments: fromAliases as JsonObject,
      }),
    ).toEqual({ path: 'a.ts', oldText: 'old', newText: 'new' });

    const fromSingleEdits = prepareSingleEditArguments({
      path: 'a.ts',
      edits: JSON.stringify([{ old_string: 'a', new_string: 'b' }]),
    });
    expect(fromSingleEdits).toEqual({ path: 'a.ts', oldText: 'a', newText: 'b' });
    expect(
      validateToolArguments(schema, {
        type: 'toolCall',
        id: '2',
        name: 'edit',
        arguments: fromSingleEdits as JsonObject,
      }),
    ).toEqual({ path: 'a.ts', oldText: 'a', newText: 'b' });

    expect(() =>
      prepareSingleEditArguments({
        path: 'a.ts',
        edits: [
          { oldText: 'a', newText: 'b' },
          { oldText: 'c', newText: 'd' },
        ],
      }),
    ).toThrow(/one replacement per call/);
  });
});
