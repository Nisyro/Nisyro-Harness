import { describe, expect, it, vi } from 'vitest';
import {
  WEB_SEARCH_RECOVERY_HINT,
  WEB_SEARCH_SNIPPET_MAX_BYTES,
  budgetWebSearchOutput,
} from '../../../src/core/capabilities/web-search-output';

describe('budgetWebSearchOutput', () => {
  it('leaves snippets within 4 KiB untouched', async () => {
    const saveFile = vi.fn(async () => '/tmp/unused.log');
    const payload = {
      query: 'nisyro',
      provider: 'brave',
      results: [{ title: 'Small', url: 'https://example.com', snippet: 'Short summary.' }],
    };
    const result = await budgetWebSearchOutput(payload, saveFile);
    expect(saveFile).not.toHaveBeenCalled();
    expect(result).toEqual(payload);
  });

  it('caps oversized ASCII and multi-byte UTF-8 snippets to 4 KiB and externalizes full text', async () => {
    const saved: string[] = [];
    const saveFile = vi.fn(async (content: string) => {
      saved.push(content);
      return `/tmp/search-${saved.length}.log`;
    });
    const largeUtf8 = 'HEAD:' + '中文🚀'.repeat(2000) + ':TAIL';
    const payload = {
      query: 'utf8',
      provider: 'brave',
      results: [{ title: 'Large', url: 'https://example.com/large', snippet: largeUtf8 }],
    };
    const result = await budgetWebSearchOutput(payload, saveFile);
    expect(saveFile).toHaveBeenCalledOnce();
    expect(saved[0]).toBe(largeUtf8);
    const item = result.results[0]!;
    expect(Buffer.byteLength(item.snippet, 'utf8')).toBeLessThanOrEqual(
      WEB_SEARCH_SNIPPET_MAX_BYTES,
    );
    expect(item.snippet.isWellFormed()).toBe(true);
    expect(item.snippet.startsWith('HEAD:')).toBe(true);
    expect(item.snippet.endsWith(':TAIL')).toBe(true);
    expect(item.snippet_truncated).toBe(true);
    expect(item.snippet_bytes).toBe(Buffer.byteLength(largeUtf8, 'utf8'));
    expect(item.content_file).toBe('/tmp/search-1.log');
    expect(item.recovery_hint).toBe(WEB_SEARCH_RECOVERY_HINT);
  });

  it('degrades gracefully when externalizing fails', async () => {
    const large = 'x'.repeat(10_000);
    const result = await budgetWebSearchOutput(
      {
        query: 'fail',
        provider: 'custom',
        results: [{ title: 'Fail', url: 'https://example.com/fail', snippet: large }],
      },
      async () => {
        throw new Error('disk full');
      },
    );
    const item = result.results[0]!;
    expect(Buffer.byteLength(item.snippet, 'utf8')).toBeLessThanOrEqual(
      WEB_SEARCH_SNIPPET_MAX_BYTES,
    );
    expect(item.snippet_truncated).toBe(true);
    expect(item.content_file).toBeUndefined();
    expect(item.recovery_hint).toBeUndefined();
  });
});
