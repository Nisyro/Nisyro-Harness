import { WebContentsView, type BrowserWindow, type WindowOpenHandlerResponse } from 'electron';
import type { Bounds } from '../contract';
import { fitBounds } from './surfaces';

const layers = new Map<string, { owner: BrowserWindow; view: WebContentsView; kind: string }>();

export function openBrowserOverlay(
  owner: BrowserWindow,
  url: string,
  name: string,
): WindowOpenHandlerResponse | undefined {
  const match = /^nisyro-(chat|comment)-([0-9a-f-]{36})$/.exec(name);
  if (url !== 'about:blank' || !match) return;
  const [, kind, id] = match;
  if (!id || !kind || layers.has(id)) return { action: 'deny' };
  return {
    action: 'allow',
    overrideBrowserWindowOptions: {
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
      },
    },
    createWindow(options) {
      const view = new WebContentsView(options);
      const wc = view.webContents;
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      wc.on('will-navigate', (event) => event.preventDefault());
      view.setBackgroundColor('#00000000');
      view.setVisible(false);
      layers.set(id, { owner, view, kind });
      const close = () => {
        if (!wc.isDestroyed()) wc.close({ waitForBeforeUnload: false });
      };
      owner.webContents.once('did-start-loading', close);
      wc.once('destroyed', () => {
        layers.delete(id);
        if (!owner.isDestroyed()) {
          owner.webContents.off('did-start-loading', close);
          owner.contentView.removeChildView(view);
        }
      });
      const above = [...layers.values()].find(
        (entry) => entry.owner === owner && entry.kind === 'comment',
      );
      if (kind === 'chat' && above)
        owner.contentView.addChildView(view, owner.contentView.children.indexOf(above.view));
      else owner.contentView.addChildView(view);
      return wc;
    },
  };
}

export function placeOverlay(id: string, bounds: Bounds | null) {
  const layer = layers.get(id);
  if (!layer || layer.owner.isDestroyed()) return;
  const { owner, view } = layer;
  if (!bounds) {
    view.setVisible(false);
    return;
  }
  const zoom = owner.webContents.getZoomFactor();
  const area = owner.getContentBounds();
  const rect = fitBounds(bounds, zoom, area.width, area.height);
  if (view.webContents.getZoomFactor() !== zoom) view.webContents.setZoomFactor(zoom);
  view.setBounds(rect);
  view.setBorderRadius(Math.round((bounds.radius ?? 0) * zoom));
  view.setVisible(rect.width > 0 && rect.height > 0);
}
