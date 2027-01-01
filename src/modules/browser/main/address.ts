import { toUSVString } from 'node:util';
import type { BrowserPreferences } from '../contract';
import { t } from '../../../core/protocol/i18n';
const search = {
  bing: 'https://www.bing.com/search?q=',
  google: 'https://www.google.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
  baidu: 'https://www.baidu.com/s?wd=',
};
function unsafeCharacters(value: string) {
  return Array.from(value).some((c) => c.charCodeAt(0) < 32 || c === '\\');
}
export function webUrl(value: string) {
  if (value.length > 8192 || !/^https?:\/\//i.test(value) || unsafeCharacters(value)) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || !url.hostname) return null;
    return url.href;
  } catch {
    return null;
  }
}
export function addressUrl(value: string, engine: BrowserPreferences['engine']) {
  const text = value.trim();
  const explicit = webUrl(text);
  if (explicit) return explicit;
  const local = /^(?:localhost|127(?:\.\d+){3}|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:[/?#]|$)/i.test(text);
  const host = /^[^\s/:?#]+\.[^\s/:?#]+(?::\d+)?(?:[/?#]|$)/.test(text);
  if (local || host) {
    const target = webUrl((local ? 'http://' : 'https://') + text);
    if (target) return target;
  }
  if (!text || /^[a-z][\w+.-]*:|^[/.\\]/i.test(text) || unsafeCharacters(text))
    throw new Error(t('browser.invalid'));
  return searchUrl(text, engine);
}
export function searchUrl(text: string, engine: BrowserPreferences['engine']) {
  return search[engine] + encodeURIComponent(toUSVString(text));
}
