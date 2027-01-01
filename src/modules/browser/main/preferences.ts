import { hostPorts } from '../../../core/ports';
import { browserPreferences, type BrowserPreferences } from '../contract';
import { z } from 'zod';
import { webUrl } from './address';

function read(key: string): unknown {
  const row = hostPorts()
    .database()
    .prepare('SELECT value FROM workspace_settings WHERE key=?')
    .get(key);
  if (row && typeof row === 'object' && 'value' in row && typeof row.value === 'string') {
    try {
      return JSON.parse(row.value);
    } catch {
      return undefined;
    }
  }
}
function write(key: string, value: unknown) {
  hostPorts()
    .database()
    .prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)')
    .run(key, JSON.stringify(value));
}
export function preferences() {
  return browserPreferences.catch(browserPreferences.parse({})).parse(read('browser.preferences'));
}
export function savePreferences(value: BrowserPreferences) {
  write('browser.preferences', value);
}
export function bookmarks() {
  return z
    .array(
      z.object({ title: z.string().max(512), url: z.string().refine((value) => !!webUrl(value)) }),
    )
    .max(200)
    .catch([])
    .parse(read('browser.bookmarks'));
}
export function toggleBookmark(url: string, title?: string) {
  const saved = bookmarks();
  const next = saved.filter((item) => item.url !== url);
  if (next.length === saved.length && title !== undefined && webUrl(url))
    next.unshift({ title: title.slice(0, 512), url });
  write('browser.bookmarks', next.slice(0, 200));
}

export function takeRecentPages() {
  const pages = z
    .array(
      z.object({
        url: z.string().refine((value) => !!webUrl(value)),
        title: z.string().max(512),
        time: z.number().int().nonnegative(),
      }),
    )
    .max(60)
    .catch([])
    .parse(read('browser.recent'));
  hostPorts()
    .database()
    .prepare('DELETE FROM workspace_settings WHERE key=?')
    .run('browser.recent');
  return pages;
}
