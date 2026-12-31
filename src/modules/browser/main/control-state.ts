import { setTimeout as delay } from 'node:timers/promises';
export async function confirmControlState(matches: () => Promise<boolean>, failure: string) {
  const deadline = performance.now() + 1500;
  let since: number | undefined;
  while (performance.now() < deadline) {
    const matched = await matches();
    const now = performance.now();
    if (matched) {
      since ??= now;
      if (now - since >= 180) return;
    } else since = undefined;
    await delay(45);
  }
  throw new Error(failure);
}
