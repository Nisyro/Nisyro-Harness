import { waitForPaint } from './paint';
import { nativeImage } from 'electron';
import { z } from 'zod';
import type { Tab } from './tab';

const layout = z.object({
  cssContentSize: z.object({
    x: z.number(),
    y: z.number(),
    width: z.number().positive(),
    height: z.number().positive(),
  }),
  cssLayoutViewport: z.object({
    pageX: z.number(),
    pageY: z.number(),
    clientWidth: z.number(),
    clientHeight: z.number(),
  }),
});
const maxSide = 4096;
const maxPixels = 8000000;
export async function captureDocument(tab: Pick<Tab, 'contents'>) {
  const wc = tab.contents;
  const debug = wc.debugger;
  if (debug.isAttached()) throw new Error('Close developer tools before capturing the full page.');
  debug.attach('1.3');
  try {
    const metrics = async () => layout.parse(await debug.sendCommand('Page.getLayoutMetrics'));
    await waitForPaint(wc);
    const before = await metrics();
    const { cssContentSize: bounds, cssLayoutViewport: viewport } = before;
    if (bounds.width > 65536 || bounds.height > 65536 || bounds.width * bounds.height > 100000000)
      throw new Error('Document too large. Capture individual visible sections instead.');
    const ratio = z
      .number()
      .positive()
      .parse(
        await wc.executeJavaScriptInIsolatedWorld(1001, [{ code: 'globalThis.devicePixelRatio' }]),
      );
    const scale = Math.min(
      1,
      maxSide / Math.max(bounds.width, bounds.height) / ratio,
      Math.sqrt(maxPixels / (bounds.width * bounds.height)) / ratio,
    );
    const { data } = z.object({ data: z.string().min(1) }).parse(
      await debug.sendCommand('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 82,
        fromSurface: true,
        captureBeyondViewport: true,
        clip: { ...bounds, scale },
      }),
    );
    if (JSON.stringify(before) !== JSON.stringify(await metrics()))
      throw new Error(
        'Page dimensions or scroll position changed. Wait for the page to stabilize.',
      );
    const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'));
    if (image.isEmpty()) throw new Error('The browser returned no image for this document.');
    const { width, height } = image.getSize();
    if (
      Math.abs(width - bounds.width * ratio * scale) > 3 ||
      Math.abs(height - bounds.height * ratio * scale) > 3
    )
      throw new Error('Unexpected document scaling. Use a viewport screenshot instead.');
    if (data.length > 4000000) throw new Error('Image too large. Capture a smaller region.');
    return {
      pageImages: 1,
      images: [{ page: 1, dataUrl: 'data:image/jpeg;base64,' + data }],
      pixels: { width, height },
      fullPage: true,
      documentBounds: bounds,
      viewport,
    };
  } finally {
    if (!wc.isDestroyed() && debug.isAttached()) debug.detach();
  }
}
