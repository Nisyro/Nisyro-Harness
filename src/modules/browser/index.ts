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
import { browserSchema } from './data/schema';
import { initializeHistory, visits } from './main/history';
import { preferences } from './main/preferences';
import { browserDomain } from './main/commands';

export { releaseBrowser } from './main/browser';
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
