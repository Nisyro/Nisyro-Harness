import { z } from 'zod';

const fileResult = z.object({
  code: z.literal(200),
  data: z.object({ name: z.string(), is_dir: z.literal(false), sign: z.string().nullish() }),
});

export async function routeUpdateRequest(url: string): Promise<Electron.CallbackResponse> {
  const target = new URL(url);
  if (target.origin !== 'https://openlist.frameneo.com' || target.searchParams.has('sign'))
    return {};
  const filename = /^\/sd\/nisyro\/(latest\.yml|Nisyro-\d+\.\d+\.\d+-win-x64\.exe)$/.exec(
    target.pathname,
  )?.[1];
  if (!filename) return { cancel: true };
  const fallback = {
    redirectURL: `https://github.com/Nisyro/Nisyro-Harness/releases/latest/download/${filename}`,
  };
  try {
    const response = await fetch(`${target.origin}/api/fs/get`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: `/@s/nisyro/${filename}` }),
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    });
    if (!response.ok) return fallback;
    const result = fileResult.safeParse(await response.json());
    if (!result.success || result.data.data.name !== filename) return fallback;
    const sign = result.data.data.sign;
    if (!sign) return {};
    target.searchParams.set('sign', sign);
    return { redirectURL: target.href };
  } catch {
    return fallback;
  }
}
