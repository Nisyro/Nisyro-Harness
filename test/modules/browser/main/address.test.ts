import { describe, it, expect } from 'vitest';
import { webUrl, addressUrl } from '../../../../src/modules/browser/main/address';
import {
  browserShortcut,
  browserAction,
  browserPreferences,
  browserContract,
} from '../../../../src/modules/browser/contract';

describe('Browser shortcuts', () => {
  it('only reserves browser controls and leaves ordinary page input alone', () => {
    expect(browserShortcut('t', false, false, false)).toBeNull();
    expect(browserShortcut('T', true, false, true)).toBe('restore');
    expect(browserShortcut('ArrowLeft', false, true, false)).toBe('arrowleft');
    expect(browserShortcut('f', true, true, false)).toBeNull();
    expect(browserShortcut('F5', false, false, false)).toBe('r');
    expect(browserShortcut('D', true, false, false)).toBe('d');
  });
});

describe('Browser destinations', () => {
  it.each([
    'file:///C:/Users/example/secret',
    'javascript:alert(1)',
    'data:text/plain,test',
    'about:blank',
    'nisyro-resource://preview/index.html',
    'https://u:p@example.com',
    'https://example.com/\n',
    'https://example.com\\attack',
    'https://',
    'http://[bad]',
  ])('rejects a non-web or malformed destination %s', (url) => {
    expect(webUrl(url)).toBeNull();
  });
  it.each([
    'javascript:alert(1)',
    'file:///etc/passwd',
    'C:\\data\\x.html',
    '/etc/passwd',
    'https://u:p@example.com',
    'mailto:hello@example.com',
    '../file.txt',
  ])('does not turn unsafe input into a search %s', (input) => {
    expect(() => addressUrl(input, 'bing')).toThrow();
  });
  it.each([
    ['example.org/path?q=a', 'https://example.org/path?q=a'],
    ['localhost:8080/app', 'http://localhost:8080/app'],
    ['[::1]:3000', 'http://[::1]:3000/'],
    ['127.0.0.1:4040', 'http://127.0.0.1:4040/'],
    ['https://example.org/#part', 'https://example.org/#part'],
    ['hello & how', 'https://www.google.com/search?q=hello%20%26%20how'],
  ])('normalizes %s', (input, output) => expect(addressUrl(input, 'google')).toBe(output));
  it('defaults to internal links and validates preferences', () => {
    expect(browserPreferences.parse({})).toMatchObject({ internal: true, engine: 'bing', zoom: 1 });
    for (const invalid of [{ zoom: 0 }, { zoom: 50 }, { engine: 'code' }, { agent: 'true' }])
      expect(browserPreferences.safeParse(invalid).success).toBe(false);
  });
  it('accepts only bounded commands and placements', () => {
    const id = crypto.randomUUID();
    for (const input of [
      { type: 'execute', code: 'test' },
      { type: 'zoom', id, zoom: NaN },
      { type: 'close', id: 'missing' },
      { type: 'open', address: ' '.repeat(4) },
      { type: 'find', id, text: 'x'.repeat(513), forward: true, next: true },
    ])
      expect(browserAction.safeParse(input).success).toBe(false);
    expect(
      browserContract.procedures.placement.input.safeParse({
        id,
        lease: crypto.randomUUID(),
        bounds: { x: 0, y: -2, width: 123456, height: 20 },
      }).success,
    ).toBe(false);
  });
});
