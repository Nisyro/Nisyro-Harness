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
export function forwardWheel(id: string, x: number, y: number, deltaX: number, deltaY: number) {
  surfaces.get(id)?.forwardWheel(x, y, deltaX, deltaY);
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
  private bottomCut = 0;
  private bottomCutPx = 0;
  private stripInFlight = false;
  private snapshotInFlight = false;
  private stripTimer: ReturnType<typeof setTimeout> | null = null;
  private stripInterval: ReturnType<typeof setInterval> | null = null;
  private lastStripBuffer: Buffer | null = null;
  private lastBoundsKey = '';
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
    const refreshStrip = () => {
      if (this.bottomCut > 0 && this.parent) this.scheduleStripRefresh(60);
    };
    this.contents.on('did-finish-load', refreshStrip);
    this.contents.on('did-stop-loading', refreshStrip);
    this.contents.on('did-navigate-in-page', refreshStrip);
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
    const cutPx = bounds.bottomCut
      ? Math.max(0, Math.min(height - 2, Math.round(bounds.bottomCut * zoom)))
      : 0;
    const previousCut = this.bottomCut;
    this.bottomCut = bounds.bottomCut ?? 0;
    this.bottomCutPx = cutPx;
    const boundsKey = `${rect.x},${rect.y},${width},${height},${cutPx}`;
    const boundsChanged = boundsKey !== this.lastBoundsKey;
    this.lastBoundsKey = boundsKey;
    if (cutPx > 0) {
      const visibleHeight = height - cutPx;
      this.frame.setBounds({ x: rect.x, y: rect.y, width, height: visibleHeight });
      this.clip.setBounds({ x: 0, y: 0, width, height: visibleHeight });
      this.clip.setBorderRadius(0);
      this.view.setBounds({ x: 0, y: 0, width, height });
    } else {
      const radius = Math.min(
        Math.round((bounds.radius ?? 0) * zoom),
        Math.floor(Math.min(width, height) / 2),
      );
      this.frame.setBounds(rect);
      this.clip.setBounds({ x: 0, y: -radius, width, height: height + radius });
      this.clip.setBorderRadius(radius);
      this.view.setBounds({ x: 0, y: radius, width, height });
    }
    if (reattach) {
      this.parent = parent;
      parent.contentView.addChildView(this.frame);
      this.view.setVisible(true);
    }
    if (cutPx > 0) {
      this.startStripPolling();
      if (previousCut !== this.bottomCut || boundsChanged) {
        this.lastStripBuffer = null;
        this.scheduleStripRefresh(60);
      }
    } else {
      this.stopStripPolling();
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
  private async captureBottomStrip() {
    if (
      !this.bottomCut ||
      !this.parent ||
      this.stripInFlight ||
      this.snapshotInFlight ||
      this.contents.isDestroyed() ||
      this.contents.isLoadingMainFrame()
    )
      return;
    this.stripInFlight = true;
    try {
      const viewBounds = this.view.getBounds();
      if (viewBounds.width <= 0 || viewBounds.height <= 0) return;
      const cutDip = Math.max(
        1,
        Math.min(viewBounds.height, this.bottomCutPx || Math.round(this.bottomCut)),
      );
      const image = await this.captureWithTimeout(450);
      if (!image || image.isEmpty() || !this.bottomCut || !this.parent) return;
      const size = image.getSize();
      if (size.width <= 0 || size.height <= 0) return;
      const cropHeight = Math.max(
        1,
        Math.min(size.height, Math.round((cutDip / viewBounds.height) * size.height)),
      );
      const strip = image.crop({
        x: 0,
        y: Math.max(0, size.height - cropHeight),
        width: size.width,
        height: cropHeight,
      });
      if (strip.isEmpty()) return;
      const jpeg = strip.toJPEG(85);
      if (this.lastStripBuffer && jpeg.equals(this.lastStripBuffer)) return;
      this.lastStripBuffer = jpeg;
      emit(browserContract, 'bottomStrip', {
        id: this.id,
        dataUrl: 'data:image/jpeg;base64,' + jpeg.toString('base64'),
        height: this.bottomCut,
      });
    } finally {
      this.stripInFlight = false;
    }
  }
  private scheduleStripRefresh(delayMs = 80) {
    if (this.stripTimer) clearTimeout(this.stripTimer);
    this.stripTimer = setTimeout(() => {
      this.stripTimer = null;
      void this.captureBottomStrip();
    }, delayMs);
    this.stripTimer.unref();
  }
  private startStripPolling() {
    if (this.stripInterval) return;
    this.stripInterval = setInterval(() => {
      void this.captureBottomStrip();
    }, 750);
    this.stripInterval.unref();
  }
  private stopStripPolling() {
    if (this.stripTimer) {
      clearTimeout(this.stripTimer);
      this.stripTimer = null;
    }
    if (this.stripInterval) {
      clearInterval(this.stripInterval);
      this.stripInterval = null;
    }
    this.lastStripBuffer = null;
  }
  forwardWheel(x: number, y: number, deltaX: number, deltaY: number) {
    if (this.contents.isDestroyed()) return;
    this.contents.sendInputEvent({
      type: 'mouseWheel',
      x: Math.round(x),
      y: Math.round(y),
      deltaX: Math.round(-deltaX),
      deltaY: Math.round(-deltaY),
      canScroll: true,
    });
    if (this.bottomCut > 0 && this.parent) this.scheduleStripRefresh(120);
  }
  async snapshot(): Promise<string | null> {
    if (this.contents.isDestroyed()) return null;
    this.snapshotInFlight = true;
    try {
      const image = await this.captureWithTimeout(900);
      if (!image || image.isEmpty()) return null;
      return 'data:image/jpeg;base64,' + image.toJPEG(90).toString('base64');
    } finally {
      this.snapshotInFlight = false;
    }
  }
  detach() {
    this.stopStripPolling();
    this.bottomCut = 0;
    this.bottomCutPx = 0;
    this.lastBoundsKey = '';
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
