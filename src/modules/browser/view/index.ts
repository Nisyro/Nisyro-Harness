import { defineView } from '../../../app/module';
import { opensInBrowser } from './store';
export {
  connectBrowser,
  browserPage,
  browserTitle,
  closeBrowserTab,
  duplicateBrowser,
  browserOpenComment,
  browserRemoveComment,
  browserHoverComment,
  browserClearAllComments,
  act as browserAction,
  useBrowser,
} from './store';
export { BrowserTabView, BrowserLabel, BrowserIcon } from './BrowserTab';
export { BrowserSettings } from './BrowserSettings';
export { HtmlDocument } from './HtmlDocument';
export const browserView = defineView({ pages: {}, opensLink: opensInBrowser });
export { BrowserOverlay } from './BrowserOverlay';
