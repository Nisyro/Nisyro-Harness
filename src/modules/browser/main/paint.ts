import type { WebContents } from 'electron';
export async function waitForPaint(wc: WebContents) {
  const painted: unknown = await wc.executeJavaScriptInIsolatedWorld(1001, [
    {
      code: 'new Promise(resolve => { const deadline = setTimeout(() => resolve(false), 2500); requestAnimationFrame(() => requestAnimationFrame(() => {clearTimeout(deadline); resolve(true)})) })',
    },
  ]);
  if (painted !== true)
    throw new Error('Document did not finish painting. Check that the tab is visible.');
}
