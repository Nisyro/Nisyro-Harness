import { defineModule } from '../../app/module';
import { implement } from '../../core/protocol/contract';
import { registerCommandDomain } from '../../core/capabilities/commands';
import { browserContract } from './contract';
import {
  browser,
  findTab,
  listBrowsers,
  clearBrowsers,
  clearBrowserData,
  removeVisits,
  expireHistory,
  closeDocuments,
  mountDocument,
  openLink,
  unmountDocument,
  updatePreferences,
} from './main/browser';
import { placeOverlay } from './main/overlay';
export { openBrowserOverlay } from './main/overlay';
import { place, detachSurfaces, snapshotSurface } from './main/surfaces';
import { collectChromeCookies, listChromeAccounts, progressReporter } from './main/chrome-cookies';
import { emit } from '../../core/ports';
import { flushWebProfile, webProfile } from './main/profile';
import { browserSchema } from './data/schema';
import { initializeHistory, visits } from './main/history';
import { preferences } from './main/preferences';
import { browserDomain } from './main/commands';

export { releaseBrowser } from './main/browser';
export { helperScript } from './main/chrome-app-bound';
export { interact, page, screenshot } from './main/automation';
export function disconnectBrowser() {
  detachSurfaces();
  closeDocuments();
  void flushWebProfile();
}
export function flushBrowserData() {
  return flushWebProfile();
}

export const browserModule = defineModule({
  id: 'browser',
  schema: browserSchema,
  ipc: implement(browserContract, {
    list: listBrowsers,
    state: (scope) => browser(scope).state(),
    action: ({ scope, action }) => browser(scope).act(action),
    placement: ({ id, lease, bounds }) => place(id, lease, bounds),
    overlayPlacement: ({ id, bounds }) => placeOverlay(id, bounds),
    commentRect: (id) => findTab(id)?.comment.selectedRect() ?? Promise.resolve(null),
    snapshot: snapshotSurface,
    commentMode: async ({ id, enabled }) => {
      await findTab(id)?.comment.setEnabled(enabled);
    },
    commentSelectAncestor: ({ id, index }) =>
      findTab(id)?.comment.selectAncestor(index) ?? Promise.resolve(null),
    commentApplyStyle: ({ id, patch }) =>
      findTab(id)?.comment.applyStyle(patch) ?? Promise.resolve(null),
    commentClear: async ({ id, revert }) => {
      await findTab(id)?.comment.clear(revert);
    },
    commentCommit: ({ id, commentId, commentText, keepStyles }) =>
      findTab(id)?.comment.commit(commentId, commentText, keepStyles) ?? Promise.resolve(null),
    commentOpen: ({ id, commentId }) =>
      findTab(id)?.comment.openSaved(commentId) ?? Promise.resolve(null),
    commentRemove: async ({ id, commentId, revert }) => {
      await findTab(id)?.comment.removeSaved(commentId, revert);
    },
    commentHover: async ({ id, commentId }) => {
      await findTab(id)?.comment.hoverSaved(commentId);
    },
    commentClearAll: async ({ id }) => {
      await findTab(id)?.comment.clearAllSaved();
    },
    mount: ({ id, source, top }) => mountDocument(id, source, top),
    unmount: unmountDocument,
    preferences,
    update: updatePreferences,
    clear: clearBrowsers,
    clearData: clearBrowserData,
    chromeAccounts: listChromeAccounts,
    importChrome: async ({ profile }) => {
      const report = progressReporter((phase, done, total) =>
        emit(browserContract, 'importProgress', { profile, phase, done, total }),
      );
      const { cookies, source, total: rows } = await collectChromeCookies(profile, report);
      const store = webProfile().cookies;
      let imported = 0;
      let failure = '';
      for (const [index, cookie] of cookies.entries()) {
        try {
          await store.set(cookie);
          imported++;
        } catch (error) {
          failure ||= error instanceof Error ? error.message : String(error);
        }
        report('writing', index + 1, cookies.length);
      }
      if (!imported && cookies.length) throw new Error(failure || 'browser.chrome_write_failed');
      await store.flushStore();
      return { imported, skipped: Math.max(0, rows - imported), source };
    },
    visits,
    deleteVisits: removeVisits,
  }),
  register() {
    registerCommandDomain(browserDomain);
  },
  openLink,
  start() {
    initializeHistory();
    const timer = setInterval(() => expireHistory(), 60 * 60 * 1000);
    timer.unref();
    return () => {
      clearInterval(timer);
      disconnectBrowser();
      void clearBrowsers();
    };
  },
});
