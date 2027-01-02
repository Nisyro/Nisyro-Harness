import { markHandoff } from './pending-write';
import { recordOrigin, retainTab, type TabOrigin } from './tab-origin';
import { exportPagePdf } from './pdf-export';
import { ClipboardItem, clipboard, shell } from 'electron';
import { emit } from '../../../core/ports';
import { t } from '../../../core/protocol/i18n';
import {
  browserContract,
  browserTabLimit,
  type BrowserState,
  type BrowserActivity,
  type BrowserAction,
  type ClearSelection,
  type PreviewSource,
  type BrowserPreferences,
} from '../contract';
import { addressUrl, webUrl } from './address';
import { registerWebTab, localPage, webProfile } from './profile';
import {
  recentPages,
  recordVisit,
  forgetVisits,
  deleteVisits,
  pruneHistory,
  historyCutoff,
} from './history';
import { bookmarks, preferences, savePreferences, toggleBookmark } from './preferences';
import { ProgramLedger } from './programs';
import { Tab } from './tab';
import { capture, page } from './automation';

const sessions = new Map<string, Browser>();
const documents = new Map<string, Tab>();
let closedPages: { url: string; time: number }[] = [];

export function openLink(url: string) {
  const target = webUrl(url);
  if (!target) return true;
  if (!preferences().internal) return false;
  emit(browserContract, 'link', target);
  return true;
}
function followLink(url: string) {
  if (!openLink(url)) void shell.openExternal(url);
}
export class Browser {
  readonly programs = new ProgramLedger(
    () => this.publish(),
    (id) => this.tabs.get(id)?.revision,
  );
  readonly tabs = new Map<string, Tab>();

  active: string | null = null;
  paused = false;
  private handoff?: BrowserState['handoff'];
  handOver(
    tabId: string,
    revision: number,
    reason: NonNullable<BrowserState['handoff']>['reason'],
  ) {
    const tab = this.get(tabId);
    if (this.active !== tabId || !tab.attached || tab.revision !== revision)
      throw new Error('The visible tab changed. Inspect it again before handing over.');
    retainTab(tab);
    for (const item of this.tabs.values()) {
      item.invalidateRevision();
      markHandoff(item);
    }
    this.handoff = { tabId, reason };
    this.paused = true;
    this.publish();
  }
  private sequence = 0;
  private activityLog: BrowserActivity[] = [];
  record(tab: Tab, action: string, step?: BrowserActivity['step']) {
    const entry: BrowserActivity = {
      id: ++this.sequence,
      step,
      tabId: tab.id,
      revision: tab.revision,
      action,
      time: Date.now(),
      durationMs: 0,
      status: 'running',
    };
    this.activityLog.push(entry);
    if (this.activityLog.length > 100) this.activityLog.shift();
    this.publish();
    return (status: 'ok' | 'failed' | 'verify' | 'skipped') => {
      if (entry.status !== 'running') return;
      entry.status = status;
      entry.durationMs = Date.now() - entry.time;
      if (this.activityLog.includes(entry)) this.publish();
    };
  }
  history(tabId: string | undefined, limit: number) {
    return this.activityLog
      .filter((item) => !tabId || item.tabId === tabId)
      .slice(-limit)
      .map((item) => ({ ...item }));
  }
  private operation?: {
    isolateDialogs: boolean;
    controller: AbortController;
    activity: NonNullable<BrowserState['activity']>;
  };
  begin(activity: NonNullable<BrowserState['activity']>, isolateDialogs = false) {
    if (this.operation)
      throw new Error('Another browser operation is in progress. Wait for it to finish.');
    const controller = new AbortController();
    this.operation = { controller, activity, isolateDialogs };
    if (this.tabs.size) this.publish();
    return {
      signal: controller.signal,
      finish: () => {
        if (this.operation?.controller !== controller) return;
        this.operation = undefined;
        if (this.tabs.size) this.publish();
      },
    };
  }
  interrupt() {
    this.operation?.controller.abort();
  }

  constructor(readonly scope: string) {}
  state(): BrowserState {
    return {
      scope: this.scope,
      tabs: Array.from(this.tabs.values(), (tab) => tab.state),
      active: this.active,
      paused: this.paused,
      handoff: this.handoff,
      activity: this.operation?.activity,
      program: this.programs.current,
      actions: this.history(undefined, 100),
      recent: recentPages(),
      bookmarks: bookmarks(),
    };
  }
  publish() {
    if (sessions.get(this.scope) === this) emit(browserContract, 'changed', this.state());
  }
  private visit(tab: Tab) {
    const { url, title, error } = tab.state;
    if (!url || error || !preferences().history) return;
    recordVisit(url, title);
    for (const owner of sessions.values()) if (owner !== this && owner.tabs.size) owner.publish();
  }
  get(id: string | null = this.active) {
    const tab = id && this.tabs.get(id);
    if (!tab) throw new Error(t('browser.missing'));
    return tab;
  }
  private selection = 0;
  get selectionVersion() {
    return this.selection;
  }
  private popupListener?: (opener: Tab, child: Tab, url: string) => void;
  watchPopup(opener: Tab, expected: string) {
    if (this.popupListener) throw new Error('Another popup is pending.');
    if (this.tabs.size >= browserTabLimit) throw new Error(t('browser.limit'));
    const known = new Set(this.tabs.keys());
    const initial = this.selection;
    let child: Tab | undefined;
    let mismatch = false;
    const listen = (parent: Tab, created: Tab, url: string) => {
      if (parent !== opener || url !== expected || child) mismatch = true;
      else child = created;
    };
    this.popupListener = listen;
    return {
      current: () => {
        if (
          mismatch ||
          this.selection !== initial + (child ? 1 : 0) ||
          this.tabs.get(opener.id) !== opener ||
          this.active !== (child ?? opener).id ||
          (child && this.tabs.get(child.id) !== child) ||
          [...this.tabs.keys()].some((id) => !known.has(id) && id !== child?.id)
        )
          throw new Error('Unexpected tab change. Inspect browser_tabs before proceeding.');
        return child;
      },
      dispose: () => {
        if (this.popupListener === listen) this.popupListener = undefined;
      },
    };
  }
  create(
    source?: PreviewSource,
    aside = false,
    openedBy: TabOrigin = 'user',
    temporary = false,
    background = false,
    initialUrl?: string,
  ) {
    if (this.tabs.size >= browserTabLimit) throw new Error(t('browser.limit'));
    const tab = new Tab({
      source,
      partition: source ? undefined : webProfile(),
      initialUrl,
      dialogOpened: () => {
        if (this.active === tab.id && !this.operation?.isolateDialogs)
          this.operation?.controller.abort('dialog');
      },
      update: () => this.publish(),
      visit: (tab) => this.visit(tab),
      popup: (url) => {
        if (this.tabs.size >= browserTabLimit || !this.tabs.has(tab.id) || !tab.attached) return;
        if (source) {
          followLink(url);
          return;
        }
        const child = this.create(undefined, false, 'page');
        this.popupListener?.(tab, child, url);
        void child.load(url);
      },
    });
    if (this.paused && this.handoff) markHandoff(tab);
    recordOrigin(tab, openedBy, temporary);
    if (temporary) {
      tab.contents.on('dom-ready', () => {
        void page(tab, { action: 'watchDraft' }).catch(() => retainTab(tab));
      });
      tab.contents.on('before-input-event', (_event, input) => {
        if (
          input.type === 'keyDown' &&
          ((!input.control && !input.meta && input.key.length === 1) ||
            ['Backspace', 'Delete', 'Enter'].includes(input.key))
        )
          retainTab(tab);
      });
    }
    if (!source) registerWebTab(tab);
    this.tabs.set(tab.id, tab);
    if (background) {
      this.publish();
      emit(browserContract, 'present', {
        scope: this.scope,
        id: tab.id,
        aside: false,
        background: true,
      });
    } else this.select(tab.id, true, aside);
    return tab;
  }
  select(id: string, reveal = true, aside = false) {
    this.get(id);
    if (this.active !== id) this.selection++;
    this.active = id;
    this.publish();
    if (reveal) emit(browserContract, 'present', { scope: this.scope, id, aside });
  }
  close(id: string) {
    const tab = this.get(id);
    const index = [...this.tabs.keys()].indexOf(id);
    const { url } = tab.state;
    if (url && preferences().history)
      closedPages = [{ url, time: Date.now() }, ...closedPages].slice(0, 10);
    if (this.programs.current?.tabId === id) this.interrupt();
    this.programs.clear(id);
    this.activityLog = this.activityLog.filter((item) => item.tabId !== id);
    this.tabs.delete(id);
    if (this.handoff?.tabId === id) this.handoff = undefined;
    if (this.active === id) {
      this.selection++;
      this.active = [...this.tabs.keys()][Math.max(0, index - 1)] ?? null;
    }
    tab.dispose();
    this.publish();
  }
  forget() {
    this.programs.results.clear();
    this.activityLog.length = 0;
  }
  async dispose() {
    this.interrupt();
    this.programs.clear();

    this.active = null;
    const tabs = [...this.tabs.values()];
    this.tabs.clear();
    this.handoff = undefined;
    for (const tab of tabs) tab.dispose();
    this.forget();
    this.publish();
  }
  async act(action: BrowserAction, byAgent = false) {
    if (
      !byAgent &&
      (action.type === 'navigate' ||
        action.type === 'back' ||
        action.type === 'forward' ||
        action.type === 'reload' ||
        action.type === 'bookmark')
    ) {
      retainTab(this.get(action.id));
    }
    switch (action.type) {
      case 'focus':
        if (action.id !== this.active) this.select(action.id, false);
        return;
      case 'clearActivity':
        this.programs.results.clear(action.id);
        this.activityLog = this.activityLog.filter((item) => item.tabId !== action.id);
        break;
      case 'pause':
        this.paused = true;
        this.interrupt();
        break;
      case 'resume':
        if (byAgent) throw new Error('Only the user can resume browser access.');
        this.handoff = undefined;
        this.paused = false;
        break;
      case 'closeAll':
        await this.dispose();
        break;
      case 'restore': {
        const cutoff = historyCutoff(preferences());
        closedPages = closedPages.filter((page) => page.time > cutoff);
        const url = closedPages[0]?.url;
        if (!url || !preferences().history) break;
        const tab = this.create();
        closedPages.shift();
        void tab.load(url);
        break;
      }
      case 'unbookmark':
        toggleBookmark(action.url);
        publishAll();
        break;
      case 'preview':
        void this.create(action.source).load(localPage);
        break;
      case 'openRecent': {
        const ids = new Set(action.ids);
        const pages = recentPages().filter((item) => ids.has(item.id));
        if (pages.length !== ids.size) throw new Error(t('browser.missing'));
        if (this.tabs.size + pages.length > browserTabLimit)
          throw new Error(t('browser.batch_limit', { value0: browserTabLimit - this.tabs.size }));
        for (const [index, page] of pages.entries()) {
          const tab = this.create(undefined, false, 'user', false, index > 0);
          void tab.load(page.url);
        }
        break;
      }
      case 'open': {
        const url = action.address && addressUrl(action.address, preferences().engine);
        const tab = this.create();
        if (url) void tab.load(url);
        break;
      }
      case 'select':
        this.select(action.id);
        return;
      case 'close':
        this.close(action.id);
        return;
      default: {
        const tab = this.get(action.id);
        const wc = tab.contents;
        switch (action.type) {
          case 'answerDialog':
            tab.dialogs?.respond(action.dialogId, action.accept);
            break;
          case 'duplicate': {
            const url = tab.source ? localPage : (webUrl(wc.getURL()) ?? tab.state.url);
            const copy = this.create(
              tab.source,
              false,
              'user',
              false,
              false,
              tab.source ? undefined : url,
            );
            if (tab.state.zoom !== copy.state.zoom) copy.setZoom(tab.state.zoom);
            if (url) void copy.load(url);
            break;
          }
          case 'navigate': {
            const url = addressUrl(action.address, preferences().engine);
            void (tab.source ? this.create() : tab).load(url);
            break;
          }
          case 'back':
            if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
            break;
          case 'forward':
            if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
            break;
          case 'reload':
            if (tab.state.error) void tab.load(tab.source ? localPage : tab.state.url);
            else wc.reload();
            break;
          case 'hardReload':
            if (tab.state.error) void tab.load(tab.source ? localPage : tab.state.url);
            else wc.reloadIgnoringCache();
            break;
          case 'stop':
            wc.stop();
            break;
          case 'find':
            tab.find(action.text, action.next, action.forward);
            break;
          case 'zoom':
            tab.setZoom(action.zoom);
            break;
          case 'mute':
            wc.setAudioMuted(!wc.isAudioMuted());
            break;
          case 'devtools':
            wc.openDevTools({ mode: 'detach' });
            break;
          case 'external': {
            const url = webUrl(tab.state.url);
            if (url) await shell.openExternal(url);
            break;
          }
          case 'showDownload':
          case 'cancelDownload':
          case 'dismissDownload':
            tab.manageDownload(action.type);
            break;
          case 'exportPdf':
            await exportPagePdf(tab, () => {
              if (this.tabs.get(tab.id) !== tab) throw new Error(t('browser.missing'));
            });
            break;
          case 'copyImage':
            await clipboard.write([
              new ClipboardItem({
                'image/png': new Blob([new Uint8Array((await capture(tab)).toPNG())], {
                  type: 'image/png',
                }),
              }),
            ]);
            break;
          case 'bookmark':
            toggleBookmark(tab.state.url, tab.state.title);
            publishAll();
            break;
        }
      }
    }
    this.publish();
  }
}
export function listBrowsers() {
  return Array.from(sessions.values(), (owner) => owner.state());
}
export function findTab(id: string): Tab | undefined {
  for (const session of sessions.values()) {
    const tab = session.tabs.get(id);
    if (tab) return tab;
  }
  return undefined;
}
export function browser(scope: string) {
  let current = sessions.get(scope);
  if (!current) {
    current = new Browser(scope);
    sessions.set(scope, current);
  }
  return current;
}
function publishAll() {
  sessions.forEach((session) => session.publish());
}
export function removeVisits(ids: number[]) {
  const urls = deleteVisits(ids);
  if (!urls.size) return;
  closedPages = closedPages.filter((item) => !urls.has(item.url));
  publishAll();
}
export function expireHistory(value = preferences()) {
  const cutoff = historyCutoff(value);
  closedPages = closedPages.filter((page) => page.time > cutoff);
  if (pruneHistory(value)) publishAll();
}
export function updatePreferences(next: BrowserPreferences) {
  savePreferences(next);
  if (!next.agent) sessions.forEach((session) => session.interrupt());
  expireHistory(next);
  publishAll();
  emit(browserContract, 'preferences', next);
  return next;
}
export async function clearBrowserData(selection: ClearSelection) {
  const { history, cache, cookies } = selection;
  if (history) {
    const hours = { hour: 1, day: 24, week: 168, month: 720 };
    const since = history === 'all' ? 0 : Date.now() - hours[history] * 3600000;
    forgetVisits(since);
    closedPages = closedPages.filter((page) => page.time < since);
    publishAll();
  }
  if (cache || cookies) {
    const dataTypes: ('cache' | 'cookies')[] = [];
    if (cache) dataTypes.push('cache');
    if (cookies) dataTypes.push('cookies');
    await webProfile().clearData({ dataTypes });
  }
}
export async function releaseBrowser(scope: string) {
  const session = sessions.get(scope);
  if (!session) return;
  session.paused = true;
  const pending = session.dispose();
  sessions.delete(scope);
  await pending;
}
export async function clearBrowsers() {
  await Promise.all([...sessions.keys()].map(releaseBrowser));
}

export function mountDocument(id: string, source: PreviewSource, top: number) {
  const tab = new Tab({ id, source, popup: followLink, update: () => {} });
  documents.set(id, tab);
  void tab
    .load(localPage)
    .then(async () => {
      if (top && documents.get(id) === tab)
        await tab.contents.executeJavaScriptInIsolatedWorld(999, [
          { code: 'window.scrollTo(0,' + top + ')' },
        ]);
    })
    .catch(() => undefined);
}
export async function unmountDocument(id: string) {
  const tab = documents.get(id);
  if (!tab) return 0;
  documents.delete(id);
  tab.detach();
  try {
    const value: unknown = await Promise.race([
      tab.contents.executeJavaScriptInIsolatedWorld(999, [{ code: 'scrollY' }]),
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
    return typeof value === 'number' ? value : 0;
  } catch {
    return 0;
  } finally {
    tab.dispose();
  }
}
export function closeDocuments() {
  for (const tab of documents.values()) tab.dispose();
  documents.clear();
}
