import { describe, expect, it } from 'vitest';
import { NetworkLog } from '../../../../src/modules/browser/main/network';

describe('browser request completion history', () => {
  it('keeps response metadata separate from URL parameters and network errors', () => {
    const log = new NetworkLog();
    log.add('https://example.org/saved?private=omit#hash', 'POST', 'xhr', '201');
    log.add('https://example.org/saved', 'GET', 'fetch', '503');
    log.add('https://example.org/image', 'GET', 'image', 'net::ERR_CONNECTION_RESET');
    log.add('https://example.org/private', 'POST', 'xhr', 'unexpected private error text');
    expect(JSON.stringify([log.lines, log.query({}, 10)])).not.toMatch(
      /omit|hash|private error text/,
    );
    expect(log.query({ failed: true }, 10).requests).toHaveLength(3);
    expect(log.query({ resource: 'xhr', status: 201 }, 10).requests).toMatchObject([
      { method: 'POST', path: '/saved', failed: false },
    ]);
    expect(log.query({ pathIncludes: 'image' }, 10).requests).toMatchObject([
      { error: 'net::ERR_CONNECTION_RESET' },
    ]);
  });
  it('paginates new responses without missing concurrent completions', async () => {
    const log = new NetworkLog();
    const marker = log.query({}, 1).cursor;
    for (let i = 0; i < 4; i++)
      log.add('https://example.org/' + i, i === 1 ? 'GET' : 'POST', 'xhr', '200');
    const first = log.query({ after: marker, method: 'POST' }, 2);
    expect(first.more).toBe(true);
    expect(first.requests.map((item) => item.path)).toEqual(['/0', '/2']);
    log.add('https://example.org/4', 'POST', 'xhr', '201');
    const next = log.query({ after: first.cursor, method: 'POST' }, 2);
    expect(next.more).toBe(false);
    expect(next.requests.map((item) => item.path)).toEqual(['/3', '/4']);
    log.clear();
    await expect(log.wait({ after: marker }, 200, new AbortController().signal)).rejects.toThrow(
      /expired/,
    );
    expect(log.lines).toEqual([]);
    expect(() => log.query({ after: next.cursor + 1 }, 1)).toThrow(/cursor/);
  });
  it('detects evicted events and stops pending waits on interruption', async () => {
    const log = new NetworkLog();
    for (let i = 0; i < 110; i++) log.add('https://example.org/' + i, 'POST', 'xhr', '200');
    expect(log.query({ after: 0 }, 10).gap).toBe(true);
    expect(log.query({ after: 10 }, 10).gap).toBe(false);
    const controller = new AbortController();
    const pending = log.wait({ after: 110 }, 5000, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
