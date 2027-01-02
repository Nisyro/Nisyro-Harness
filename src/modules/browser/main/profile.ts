import { session, type Session } from 'electron';
import { randomUUID } from 'node:crypto';
import { readHtmlAsset } from '../../workspace';
import type { PreviewSource } from '../contract';
import { preferences } from './preferences';
import type { Tab } from './tab';
import { webUrl } from './address';

export function profile(local = false) {
  const partition = local
    ? session.fromPartition('browser-' + randomUUID(), { cache: false })
    : session.fromPartition('persist:nisyro-browser');
  partition.setPermissionRequestHandler((_contents, _permission, decide) => decide(false));
  partition.setPermissionCheckHandler(() => false);
  partition.setDevicePermissionHandler(() => false);
  partition.setDisplayMediaRequestHandler((_request, callback) => callback({}));
  if (local) partition.on('will-download', (event) => event.preventDefault());
  partition.webRequest.onBeforeRequest((details, respond) => {
    const url = details.url;
    const allowed = local
      ? url.startsWith('nisyro-resource://preview/')
      : !!webUrl(url) || /^wss?:\/\//.test(url);
    respond({
      cancel: !(
        allowed ||
        url === 'about:blank' ||
        (details.resourceType !== 'mainFrame' &&
          (url === 'about:srcdoc' || /^(?:blob|data):/.test(url)))
      ),
    });
  });
  return partition;
}

const webTabs = new Map<number, Tab>();
let shared: Session | undefined;
let cookieFlushTimer: ReturnType<typeof setTimeout> | null = null;
export function registerWebTab(tab: Tab) {
  const id = tab.contents.id;
  webTabs.set(id, tab);
  tab.contents.once('destroyed', () => webTabs.delete(id));
}
export async function flushWebProfile() {
  if (cookieFlushTimer) {
    clearTimeout(cookieFlushTimer);
    cookieFlushTimer = null;
  }
  if (!shared) return;
  try {
    shared.flushStorageData();
    await shared.cookies.flushStore();
  } catch {
    return;
  }
}
export function webProfile() {
  if (shared) return shared;
  const locate = (id: number) => webTabs.get(id);
  const partition = profile();
  partition.cookies.on('changed', () => {
    if (cookieFlushTimer) clearTimeout(cookieFlushTimer);
    cookieFlushTimer = setTimeout(() => {
      cookieFlushTimer = null;
      partition.flushStorageData();
      void partition.cookies.flushStore().catch(() => undefined);
    }, 1000);
    cookieFlushTimer.unref();
  });
  partition.webRequest.onCompleted((details) => {
    if (details.webContentsId)
      locate(details.webContentsId)?.recordRequest(
        details.url,
        details.method,
        details.resourceType,
        String(details.statusCode),
      );
  });
  partition.webRequest.onErrorOccurred((details) => {
    if (details.webContentsId)
      locate(details.webContentsId)?.recordRequest(
        details.url,
        details.method,
        details.resourceType,
        details.error,
      );
  });
  partition.on('will-download', (event, item, contents) => {
    const tab = contents && locate(contents.id);
    if (!tab?.attached || !preferences().downloads || !tab.downloadFile(item))
      event.preventDefault();
  });
  shared = partition;
  return partition;
}
export const localPage = 'nisyro-resource://preview/index.html';

export function attachDocument(partition: Session, source: PreviewSource, scripts: boolean) {
  const policy = [
    "default-src 'none'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    "media-src 'self' blob: data:",
    scripts ? "script-src 'self' 'unsafe-inline'" : "script-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
  partition.protocol.handle('nisyro-resource', async (request) => {
    try {
      const url = new URL(request.url);
      if (request.method !== 'GET' || url.hostname !== 'preview')
        return new Response(null, { status: 403 });
      const headers = new Headers({
        'Content-Security-Policy': policy,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      if (url.pathname === '/index.html') {
        headers.set('Content-Type', 'text/html;charset=utf-8');
        return new Response(source.text, { headers });
      }
      const path = decodeURIComponent(url.pathname.slice(1));
      const asset = await readHtmlAsset(source.documentId, path);
      if (asset) {
        headers.set('Content-Type', asset.mime);
        return new Response(
          asset.mime === 'text/css' ? asset.content : Buffer.from(asset.content, 'base64'),
          { headers },
        );
      }
    } catch {
      return new Response(null, { status: 400 });
    }
    return new Response(null, { status: 404 });
  });
}
