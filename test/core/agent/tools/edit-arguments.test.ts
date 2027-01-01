import { describe, expect, it } from 'vitest';
import {
  normalizeSingleEditArguments,
  prepareBatchEditArguments,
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
});
