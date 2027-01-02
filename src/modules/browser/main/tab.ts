import { TabFavicon } from './favicon';
import { NetworkLog } from './network';
import { randomUUID } from 'node:crypto';
import { shell, type Session, type DownloadItem, type MenuItemConstructorOptions } from 'electron';
import { attachContextMenu } from '../../workspace';
import { PageDialogs } from './dialogs';
import { TabCommentController } from './comment';
import { Surface } from './surfaces';
import { attachDocument, localPage, profile } from './profile';
import { webUrl, searchUrl } from './address';
import { t } from '../../../core/protocol/i18n';
import type { BrowserTab, PreviewSource } from '../contract';
import { preferences } from './preferences';

interface TabOptions {
  id?: string;
  source?: PreviewSource;
  partition?: Session;
  initialUrl?: string;
  dialogOpened?: () => void;
  update: () => void;
  popup: (url: string) => void;
  visit?: (tab: Tab) => void;
}
export class Tab extends Surface {
  readonly source?: PreviewSource;
  readonly dialogs?: PageDialogs;
  readonly comment: TabCommentController;
  private readonly icon = new TabFavicon();
  private requested = '';
  private error: string | null = null;
  private matches = '';
  private requestId = 0;
  private zoom = preferences().zoom;
  private generation = 0;
  private download?: BrowserTab['download'];
  private item?: DownloadItem;
  private savedPath = '';
  readonly network = new NetworkLog();
  readonly diagnostics: string[] = [];
  constructor(private readonly options: TabOptions) {
    const partition = options.partition ?? profile(true);
    super(options.id ?? randomUUID(), partition, !options.id);
    this.source = options.source;
    if (options.initialUrl && !this.source && webUrl(options.initialUrl))
      this.requested = options.initialUrl;
    if (this.source) attachDocument(partition, this.source, preferences().scripts);
    const wc = this.contents;
    this.comment = new TabCommentController(this);
    const update = () => {
      if (!wc.isDestroyed()) options.update();
    };
    if (!options.id) this.dialogs = new PageDialogs(wc, update, () => options.dialogOpened?.());
    attachContextMenu(wc, (params) => {
      const items: MenuItemConstructorOptions[] = [];
      const href = webUrl(params.linkURL);
      if (href)
        items.push(
          { label: t('browser.open_link'), click: () => options.popup(href) },
          { label: t('browser.external'), click: () => void shell.openExternal(href) },
        );
      const query = params.selectionText.trim();
      if (query && !params.isEditable)
        items.push({
          label: t('browser.search_selection'),
          click: () => options.popup(searchUrl(query.slice(0, 512), preferences().engine)),
        });
      if (params.hasImageContents)
        items.push({
          label: t('browser.copy_image'),
          click: () => wc.copyImageAt(params.x, params.y),
        });
      if (!params.isEditable && !query && !href) {
        if (!this.source)
          items.push(
            {
              label: t('browser.back'),
              enabled: wc.navigationHistory.canGoBack(),
              click: () => wc.navigationHistory.goBack(),
            },
            {
              label: t('browser.forward'),
              enabled: wc.navigationHistory.canGoForward(),
              click: () => wc.navigationHistory.goForward(),
            },
          );
        items.push({ label: t('browser.reload'), click: () => wc.reload() });
      }
      if (!params.isEditable)
        items.push({
          label: t('browser.inspect_element'),
          click: () => wc.inspectElement(params.x, params.y),
        });
      return items;
    });
    let gesture = 0;
    if (this.source) {
      wc.on('before-mouse-event', (_event, mouse) => {
        if (mouse.type === 'mouseUp') gesture = Date.now();
      });
      wc.on('before-input-event', (_event, input) => {
        if (input.type === 'keyDown' && input.key === 'Enter') gesture = Date.now();
      });
    }
    const popup = (url: string) => {
      if (!this.attached || (this.source && Date.now() - gesture > 1000)) return;
      gesture = 0;
      options.popup(url);
    };
    wc.setWindowOpenHandler(({ url }) => {
      const href = webUrl(url);
      if (href) popup(href);
      return { action: 'deny' };
    });
    wc.on('will-navigate', (event, url) => {
      const href = webUrl(url);
      if (this.source || !href) {
        event.preventDefault();
        if (href) popup(href);
      }
    });
    wc.on('will-redirect', (event, url) => {
      if (this.source || !webUrl(url)) event.preventDefault();
    });
    wc.on('did-start-navigation', (_event, url, inPlace, main) => {
      if (!main) return;
      this.generation++;
      if (!inPlace) {
        this.error = null;
        this.matches = '';
        this.diagnostics.length = 0;
        this.network.clear();
      }
      if (webUrl(url)) this.requested = url;
      update();
    });
    wc.on('did-navigate', (_event, url, status) => {
      this.icon.reset();
      this.log('HTTP ' + status + ' ' + this.clean(url));
      wc.setZoomFactor(this.zoom);
      update();
    });
    wc.on('did-navigate-in-page', (_event, _url, main) => {
      if (main) {
        options.visit?.(this);
        update();
      }
    });
    if (!this.source) {
      wc.on('page-favicon-updated', (_event, urls) => {
        if (!this.error) this.icon.load(partition, wc.getURL(), urls, update);
      });
      wc.once('destroyed', () => this.icon.reset());
    }
    wc.on('page-title-updated', update);
    wc.on('did-start-loading', update);
    wc.on('did-stop-loading', update);
    wc.on('did-finish-load', () => {
      if (!this.source && !this.error && !this.icon.requested)
        this.icon.load(partition, wc.getURL(), [], update);
      options.visit?.(this);
      update();
    });
    wc.on('did-fail-load', (_event, code, message, url, main) => {
      if (code !== -3) {
        this.log(message + ' ' + this.clean(url));
        if (main) {
          this.error = message || String(code);
          update();
        }
      }
    });
    wc.on('render-process-gone', (_event, details) => {
      this.error = details.reason;
      update();
    });
    wc.on('console-message', (event) => this.log(event.level + ' ' + event.message.slice(0, 512)));
    wc.on('found-in-page', (_event, result) => {
      if (result.requestId === this.requestId) {
        this.matches = result.activeMatchOrdinal + '/' + result.matches;
        update();
      }
    });
  }
  recordRequest(url: string, method: string, type: string, status: string) {
    this.network.add(url, method, type, status);
  }
  downloadFile(item: DownloadItem) {
    if (this.item) return false;
    this.item = item;
    this.savedPath = '';
    const name = item.getFilename().slice(0, 200);
    item.setSaveDialogOptions({ defaultPath: name.replace(/[\\/:*?"<>|]/g, '_') });
    const progress = (status: NonNullable<BrowserTab['download']>['status']) => {
      if (this.contents.isDestroyed() || this.item !== item) return;
      this.download = {
        name,
        status,
        total: item.getTotalBytes(),
        received: item.getReceivedBytes(),
      };
      this.options.update();
    };
    item.on('updated', () => progress('progress'));
    item.once('done', (_event, status) => {
      if (status === 'completed') this.savedPath = item.getSavePath();
      progress(status);
      this.item = undefined;
    });
    progress('progress');
    return true;
  }
  manageDownload(action: 'cancelDownload' | 'dismissDownload' | 'showDownload') {
    if (action === 'cancelDownload') this.item?.cancel();
    if (action === 'showDownload' && this.savedPath) shell.showItemInFolder(this.savedPath);
    if (action === 'dismissDownload' && !this.item) {
      this.download = undefined;
      this.savedPath = '';
    }
  }
  private clean(url: string) {
    try {
      const target = new URL(url);
      return target.origin + target.pathname.slice(0, 256);
    } catch {
      return '';
    }
  }
  private log(line: string) {
    this.diagnostics.push(line);
    if (this.diagnostics.length > 100) this.diagnostics.shift();
  }
  get state(): BrowserTab {
    const wc = this.contents;
    const current = wc.getURL();
    const url = this.source
      ? ''
      : this.error
        ? this.requested
        : (webUrl(current) ?? this.requested);
    return {
      id: this.id,
      title: (this.source?.title || wc.getTitle() || url).slice(0, 512),
      url,
      local: !!this.source,
      loading: wc.isLoadingMainFrame(),
      favicon: this.error ? undefined : this.icon.value,
      error: this.error,
      back: wc.navigationHistory.canGoBack(),
      forward: wc.navigationHistory.canGoForward(),
      zoom: this.zoom,
      muted: wc.isAudioMuted(),
      matches: this.matches,
      download: this.download,
      dialog: this.dialogs?.current,
    };
  }
  invalidateRevision() {
    this.generation++;
  }
  get revision() {
    return this.generation;
  }
  async load(url: string) {
    if (this.source ? url !== localPage : !webUrl(url))
      throw new Error('Invalid browser destination');
    this.requested = url;
    this.error = null;
    try {
      await this.contents.loadURL(url);
    } catch (error) {
      if (
        !this.contents.isDestroyed() &&
        this.requested === url &&
        !this.error &&
        error instanceof Error &&
        !error.message.includes('ERR_ABORTED')
      ) {
        this.error = error.message.slice(0, 160);
        this.options.update();
      }
    }
  }
  find(text: string, next: boolean, forward: boolean) {
    if (!text) {
      this.requestId = 0;
      this.matches = '';
      this.contents.stopFindInPage('clearSelection');
    } else this.requestId = this.contents.findInPage(text, { forward, findNext: !next });
  }
  setZoom(zoom: number) {
    this.zoom = zoom;
    this.contents.setZoomFactor(zoom);
  }
  override dispose() {
    this.comment.dispose();
    this.dialogs?.dismiss();
    if (this.source && !this.contents.isDestroyed())
      this.contents.session.protocol.unhandle('nisyro-resource');
    this.item?.cancel();
    super.dispose();
  }
}
