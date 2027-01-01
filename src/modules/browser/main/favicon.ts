import type { Session } from 'electron';
import { webUrl } from './address';

const maxBytes = 128 * 1024;
const imageType = /^image\/(?:png|gif|webp|jpeg|svg\+xml|x-icon|vnd\.microsoft\.icon|ico)$/i;

async function readIcon(session: Session, url: string, signal: AbortSignal) {
  if (url.startsWith('data:')) {
    if (url.length > maxBytes * 2 || !imageType.test(url.slice(5).split(/[;,]/, 1)[0] ?? ''))
      return;
    return url;
  }
  const response = await session.fetch(url, { credentials: 'omit', signal, redirect: 'error' });
  const type = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
  const reader = response.body?.getReader();
  if (!reader) return;
  try {
    if (!response.ok || Number(response.headers.get('content-length')) > maxBytes) return;
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) return;
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks);
    if (size < 4) return;
    const mime = bytes.readUInt32LE(0) === 65536 ? 'image/x-icon' : type;
    if (imageType.test(mime)) return `data:${mime};base64,${bytes.toString('base64')}`;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export class TabFavicon {
  value?: string;
  private pending?: AbortController;
  private candidates: string[] = [];
  get requested() {
    return this.candidates.length > 0;
  }
  reset() {
    this.pending?.abort();
    this.pending = undefined;
    this.candidates = [];
    this.value = undefined;
  }
  load(session: Session, page: string, urls: string[], update: () => void) {
    const address = webUrl(page);
    if (!address) return;
    const candidates = new Set<string>();
    for (const url of urls.slice(0, 8)) {
      if (url.startsWith('data:image/') && url.length <= maxBytes * 2) candidates.add(url);
      const href = webUrl(url);
      if (href && !(address.startsWith('https:') && href.startsWith('http:'))) candidates.add(href);
      if (candidates.size >= 3) break;
    }
    candidates.add(new URL('/favicon.ico', address).href);
    const next = [...candidates];
    if (
      this.candidates.length === next.length &&
      next.every((url, index) => this.candidates[index] === url)
    )
      return;
    this.pending?.abort();
    this.candidates = next;
    const controller = new AbortController();
    this.pending = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
    const resolve = async () => {
      for (const url of next) {
        const icon = await readIcon(session, url, signal).catch(() => undefined);
        if (controller.signal.aborted) return;
        if (icon) return icon;
      }
    };
    void resolve().then((value) => {
      if (controller.signal.aborted || this.value === value) return;
      this.value = value;
      update();
    });
  }
}
