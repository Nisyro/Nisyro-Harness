import { create } from 'zustand';
import { createClient, subscribe, errorMessage } from '../../../core/protocol/contract';
import { t } from '../../../core/protocol/i18n';
import type { TabId } from '../../../core/protocol/workbench';
import { showToast } from '../../../ui/Toast';
import {
  browserContract,
  type BrowserState,
  type BrowserAction,
  type BrowserPreferences,
  type ChromeImportPhase,
  type CommentSelection,
} from '../contract';

const bridge = typeof window === 'undefined' ? undefined : window.nisyro?.bridge;
export const client = createClient(browserContract, bridge);
type ImportProgress = {
  profile: string;
  phase: ChromeImportPhase;
  done: number;
  total: number;
};
export interface BrowserHost {
  open: (action: BrowserAction) => void;
  present: (scope: string, id: string, aside: boolean, background?: boolean) => void;
  focus: (id: string) => void;
  close: (id: string) => void;
}
type State = {
  pages: Record<string, BrowserState>;
  preferences?: BrowserPreferences;
  host?: BrowserHost;
  chromeImport: ImportProgress | null;
};
export const useBrowser = create<State>(() => ({ pages: {}, chromeImport: null }));
subscribe(browserContract, bridge, 'importProgress', (next) =>
  useBrowser.setState({ chromeImport: next }),
);
export function resetChromeImport() {
  useBrowser.setState({ chromeImport: null });
}
export function failure(error: unknown) {
  showToast({ variant: 'error', title: t('browser.failure'), description: errorMessage(error) });
}
export function act(action: BrowserAction, scope?: string) {
  if (!scope) {
    useBrowser.getState().host?.open(action);
    return;
  }
  void client.action({ scope, action }).catch(failure);
}
export function shortcut(listener: (input: { id: string; key: string }) => void) {
  return subscribe(browserContract, bridge, 'shortcut', listener);
}
export function onCommentPicked(
  listener: (input: { id: string; selection: CommentSelection; snapshot: string | null }) => void,
) {
  return subscribe(browserContract, bridge, 'commentPicked', listener);
}
export function onCommentDismissed(listener: (input: { id: string; exitMode?: boolean }) => void) {
  return subscribe(browserContract, bridge, 'commentDismissed', listener);
}
export function onCommentRemoved(listener: (input: { id: string; commentId: string }) => void) {
  return subscribe(browserContract, bridge, 'commentRemoved', listener);
}
export function onBottomStrip(
  listener: (input: { id: string; dataUrl: string; height: number }) => void,
) {
  return subscribe(browserContract, bridge, 'bottomStrip', listener);
}
export function browserOpenComment(tab: TabId, commentId: string) {
  const id = tab.slice('browser:'.length);
  void client.commentOpen({ id, commentId }).catch(failure);
}
export function browserRemoveComment(tab: TabId, commentId: string, revert = true) {
  const id = tab.slice('browser:'.length);
  void client.commentRemove({ id, commentId, revert }).catch(failure);
}
export function browserHoverComment(tab: TabId, commentId: string | null) {
  const id = tab.slice('browser:'.length);
  void client.commentHover({ id, commentId }).catch(() => undefined);
}
export function browserClearAllComments(tab: TabId) {
  const id = tab.slice('browser:'.length);
  void client.commentClearAll({ id }).catch(() => undefined);
}
function changed(state: BrowserState) {
  const { pages, host } = useBrowser.getState();
  const next = { ...pages };
  const removed = Object.keys(pages).filter(
    (id) => pages[id]?.scope === state.scope && !state.tabs.some((tab) => tab.id === id),
  );
  for (const id of removed) delete next[id];
  for (const tab of state.tabs) next[tab.id] = state;
  useBrowser.setState({ pages: next });
  for (const id of removed) host?.close(id);
}
export async function connectBrowser(host: BrowserHost) {
  if (!bridge) return;
  useBrowser.setState({ host });
  subscribe(browserContract, bridge, 'link', (address) => host.open({ type: 'open', address }));
  subscribe(browserContract, bridge, 'present', ({ scope, id, aside, background }) =>
    host.present(scope, id, aside, background),
  );
  subscribe(browserContract, bridge, 'focused', (id) => host.focus(id));
  subscribe(browserContract, bridge, 'changed', changed);
  subscribe(browserContract, bridge, 'preferences', (preferences) =>
    useBrowser.setState({ preferences }),
  );
  try {
    const [preferences, list] = await Promise.all([client.preferences(), client.list()]);
    useBrowser.setState({ preferences });
    list.forEach(changed);
  } catch (error) {
    failure(error);
  }
}
export function opensInBrowser(url: string) {
  return /^https?:\/\//i.test(url) && useBrowser.getState().preferences?.internal === true;
}
export function browserPage(tab: TabId) {
  return useBrowser.getState().pages[tab.slice('browser:'.length)];
}
export function browserTitle(tab: TabId) {
  const id = tab.slice('browser:'.length);
  return browserPage(tab)?.tabs.find((item) => item.id === id)?.title || t('browser.new');
}
export function closeBrowserTab(tab: TabId) {
  const state = browserPage(tab);
  if (state) act({ type: 'close', id: tab.slice('browser:'.length) }, state.scope);
}
export function duplicateBrowser(tab: TabId) {
  const state = browserPage(tab);
  const item = state?.tabs.find((item) => item.id === tab.slice('browser:'.length));
  if (state && item) act({ type: 'duplicate', id: item.id }, state.scope);
}
