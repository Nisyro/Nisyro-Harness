import { defineModule } from '../../app/module';
import { implement } from '../../core/protocol/contract';
import { registerCommandDomain } from '../../core/capabilities/commands';
import { browserContract } from './contract';
import {
  browser,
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
import { place, detachSurfaces } from './main/surfaces';
import { collectChromeCookies, listChromeAccounts, progressReporter } from './main/chrome-cookies';
import { emit } from '../../core/ports';
import { webProfile } from './main/profile';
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
}

export const browserModule = defineModule({
  id: 'browser',
  schema: browserSchema,
  ipc: implement(browserContract, {
    list: listBrowsers,
    state: (scope) => browser(scope).state(),
    action: ({ scope, action }) => browser(scope).act(action),
    placement: ({ id, lease, bounds }) => place(id, lease, bounds),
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
