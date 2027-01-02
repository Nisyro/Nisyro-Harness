import { BrowserWindow, View, type WebContents, WebContentsView, type Session } from 'electron';
import { emit, hostPorts } from '../../../core/ports';
import { browserContract, browserShortcut, type Bounds } from '../contract';
import { t } from '../../../core/protocol/i18n';

export function fitBounds(bounds: Bounds, zoom: number, width: number, height: number) {
  const x = Math.max(0, Math.round(bounds.x * zoom));
  const y = Math.max(0, Math.round(bounds.y * zoom));
  return {
    x,
    y,
    width: Math.max(0, Math.min(width, Math.round((bounds.x + bounds.width) * zoom)) - x),
    height: Math.max(0, Math.min(height, Math.round((bounds.y + bounds.height) * zoom)) - y),
  };
}

const surfaces = new Map<string, Surface>();
export function place(id: string, lease: string, bounds: Bounds | null) {
  surfaces.get(id)?.place(lease, bounds);
}
export function snapshotSurface(id: string): Promise<string | null> {
  return surfaces.get(id)?.snapshot() ?? Promise.resolve(null);
}
export function detachSurfaces() {
  for (const surface of surfaces.values()) surface.detach();
}
export class Surface {
  private readonly frame = new View();
  private readonly clip = new View();
  readonly view: WebContentsView;
  readonly contents: WebContents;
  private parent: BrowserWindow | null = null;
  private lease = '';
  private emulation = '';
  previewScale = 1;
  constructor(
    readonly id: string,
    partition: Session,
    shortcuts = true,
  ) {
    if (surfaces.has(id)) throw new Error(t('browser.invalid'));
    this.view = new WebContentsView({
      webPreferences: {
        session: partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        nodeIntegrationInWorker: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        disableDialogs: true,
        navigateOnDragDrop: false,
        spellcheck: false,
      },
    });
    this.view.setBounds({ x: 0, y: 0, width: 1200, height: 800 });
    this.clip.setBackgroundBlur(0);
    this.clip.addChildView(this.view);
    this.frame.addChildView(this.clip);
    this.contents = this.view.webContents;
    this.contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !shortcuts) return;
      const shortcut = browserShortcut(
        input.key,
        input.control || input.meta,
        input.alt,
        input.shift,
      );
      if (!shortcut) return;
      event.preventDefault();
      if (shortcut === 'l' || shortcut === 'f') this.parent?.webContents.focus();
      emit(browserContract, 'shortcut', { id, key: shortcut });
    });
    this.contents.on('will-prevent-unload', (event) => event.preventDefault());
    this.contents.on('focus', () => {
      if (this.parent) emit(browserContract, 'focused', id);
    });
    surfaces.set(id, this);
  }
  get attached() {
    return !!this.parent;
  }
  place(lease: string, bounds: Bounds | null) {
    if (!bounds) {
      if (this.lease === lease) this.detach();
      return;
    }
    const owner = hostPorts().workspaceClient();
    const parent = owner && BrowserWindow.fromWebContents(owner as WebContents);
    if (!parent || parent.isDestroyed() || this.contents.isDestroyed()) return;
    const area = parent.getContentBounds();
    const zoom = parent.webContents.getZoomFactor();
    const rect = fitBounds(bounds, zoom, area.width, area.height);
    if (rect.width < 2 || rect.height < 2) {
      this.detach();
      return;
    }
    this.lease = lease;
    const reattach = parent !== this.parent;
    if (reattach) this.detach();
    const { width, height } = rect;
    const radius = Math.min(
      Math.round((bounds.radius ?? 0) * zoom),
      Math.floor(Math.min(width, height) / 2),
    );
    this.frame.setBounds(rect);
    const offset = bounds.device ? 0 : radius;
    this.clip.setBounds({ x: 0, y: -offset, width, height: height + offset });
    this.clip.setBorderRadius(radius);
    this.view.setBounds({ x: 0, y: offset, width, height });
    const device = bounds.device;
    const scale = device ? Math.min(width / device.width, height / device.height) : 1;
    const key = device ? JSON.stringify([device, scale]) : '';
    if (this.emulation !== key) {
      if (device)
        this.contents.enableDeviceEmulation({
          screenPosition: 'desktop',
          screenSize: device,
          viewPosition: { x: 0, y: 0 },
          deviceScaleFactor: 0,
          viewSize: device,
          scale,
        });
      else this.contents.disableDeviceEmulation();
      this.emulation = key;
      this.previewScale = scale;
    }
    if (reattach) {
      this.parent = parent;
      parent.contentView.addChildView(this.frame, 0);
      this.view.setVisible(true);
    }
  }
  private async captureWithTimeout(timeoutMs = 500): Promise<Electron.NativeImage | null> {
    if (this.contents.isDestroyed()) return null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const capture = this.contents.capturePage().catch(() => null);
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
        timer.unref();
      });
      return await Promise.race([capture, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  async snapshot(): Promise<string | null> {
    if (this.contents.isDestroyed()) return null;
    const image = await this.captureWithTimeout(900);
    if (!image || image.isEmpty()) return null;
    return 'data:image/jpeg;base64,' + image.toJPEG(90).toString('base64');
  }
  detach() {
    if (this.parent && !this.parent.isDestroyed())
      this.parent.contentView.removeChildView(this.frame);
    this.parent = null;
  }
  dispose() {
    this.detach();
    surfaces.delete(this.id);
    if (!this.contents.isDestroyed()) this.contents.close({ waitForBeforeUnload: false });
  }
}
