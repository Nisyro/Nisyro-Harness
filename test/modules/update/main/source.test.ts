import { afterEach, expect, it, vi } from 'vitest';
import { routeUpdateRequest } from '../../../../src/modules/update/main/source';
const base = 'https://openlist.frameneo.com/sd/nisyro/';
afterEach(() => vi.unstubAllGlobals());
it('requests separate OpenList signatures for the feed and installer without redirect loops', async () => {
  const request = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
    const { path } = JSON.parse(String(init.body));
    return Response.json({
      code: 200,
      data: { name: path.split('/').pop(), is_dir: false, sign: `signature:${path}` },
    });
  });
  vi.stubGlobal('fetch', request);
  for (const file of ['latest.yml', 'Nisyro-1.2.3-win-x64.exe']) {
    const result = await routeUpdateRequest(base + file + '?noCache=1');
    const url = new URL(result.redirectURL!);
    expect(url.searchParams.get('sign')).toBe(`signature:/@s/nisyro/${file}`);
    expect(await routeUpdateRequest(url.href)).toEqual({});
  }
  expect(request).toHaveBeenCalledTimes(2);
});
it('uses the public share download directly when OpenList returns no signature', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        Response.json({ code: 200, data: { name: 'latest.yml', is_dir: false, sign: '' } }),
      ),
  );
  expect(await routeUpdateRequest(base + 'latest.yml')).toEqual({});
});
it('falls back only to the corresponding stable asset when the directory is unavailable', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(Response.json({ code: 500, message: 'object not found' })),
  );
  expect(await routeUpdateRequest(base + 'latest.yml?noCache=1')).toEqual({
    redirectURL: 'https://github.com/Nisyro/Nisyro-Harness/releases/latest/download/latest.yml',
  });
  expect(await routeUpdateRequest(base + 'other.exe')).toEqual({ cancel: true });
});
