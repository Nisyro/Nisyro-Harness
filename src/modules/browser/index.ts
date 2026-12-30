import { defineModule } from '../../app/module';
import { implement } from '../../core/protocol/contract';
import { registerCommandDomain } from '../../core/capabilities/commands';
import { browserContract } from './contract';
import {
  browser,
  listBrowsers,
  clearBrowsers,
  closeDocuments,
  mountDocument,
  openLink,
  unmountDocument,
  updatePreferences,
} from './main/browser';
import { place, detachSurfaces } from './main/surfaces';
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
  }),
  register() {
    registerCommandDomain(browserDomain);
  },
  openLink,
  start() {
    return () => {
      disconnectBrowser();
      void clearBrowsers();
    };
  },
});
