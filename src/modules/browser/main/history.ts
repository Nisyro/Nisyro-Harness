import type { z } from 'zod';
import { hostPorts } from '../../../core/ports';
import type { Bookmark, BrowserPreferences, visitQuery } from '../contract';
import { webUrl } from './address';
import { preferences, takeRecentPages } from './preferences';

type Visit = Bookmark & { id: number; time: number };
const day = 86400000;
let recent: Visit[] | undefined;
export function historyCutoff(value: BrowserPreferences) {
  return value.history ? Date.now() - value.retentionDays * day : Number.MAX_SAFE_INTEGER;
}
export function initializeHistory() {
  const db = hostPorts().database();
  db.transaction(() => {
    const insert = db.prepare('INSERT OR IGNORE INTO browser_visits(url,title,time) VALUES(?,?,?)');
    for (const item of takeRecentPages().reverse()) insert.run(item.url, item.title, item.time);
    pruneHistory(preferences());
  })();
}
export function pruneHistory(value: BrowserPreferences) {
  const result = hostPorts()
    .database()
    .prepare('DELETE FROM browser_visits WHERE time<=?')
    .run(historyCutoff(value)) as { changes: number };
  recent = undefined;
  return result.changes > 0;
}
export function recordVisit(url: string, title: string) {
  if (!webUrl(url) || !preferences().history) return;
  hostPorts()
    .database()
    .prepare('INSERT OR REPLACE INTO browser_visits(url,title,time) VALUES(?,?,?)')
    .run(url, title.slice(0, 512), Date.now());
  recent = undefined;
}
export function recentPages() {
  const cutoff = historyCutoff(preferences());
  recent ??= hostPorts()
    .database()
    .prepare(
      'SELECT id,url,title,time FROM browser_visits WHERE time>? ORDER BY time DESC,id DESC LIMIT 60',
    )
    .all(cutoff) as Visit[];
  return recent.filter((item) => item.time > cutoff).map(({ url, title }) => ({ url, title }));
}
export function visits({ search, before }: z.output<typeof visitQuery>) {
  const args: unknown[] = [historyCutoff(preferences())];
  let sql = 'SELECT id,url,title,time FROM browser_visits WHERE time>?';
  if (before) {
    sql += ' AND (time,id)<(?,?)';
    args.push(before.time, before.id);
  }
  if (search) {
    sql += ' AND (instr(lower(title),lower(?))>0 OR instr(lower(url),lower(?))>0)';
    args.push(search, search);
  }
  const items = hostPorts()
    .database()
    .prepare(sql + ' ORDER BY time DESC,id DESC LIMIT 51')
    .all(...args) as Visit[];
  const more = items.length > 50;
  if (more) items.pop();
  const last = items.at(-1);
  return { items, next: more && last ? { time: last.time, id: last.id } : null };
}
export function deleteVisits(ids: number[]) {
  const rows = hostPorts()
    .database()
    .prepare(
      'DELETE FROM browser_visits WHERE id IN (SELECT value FROM json_each(?)) RETURNING url',
    )
    .all(JSON.stringify(ids)) as { url: string }[];
  recent = undefined;
  return new Set(rows.map(({ url }) => url));
}
export function forgetVisits(since: number) {
  hostPorts().database().prepare('DELETE FROM browser_visits WHERE time>=?').run(since);
  recent = undefined;
}
