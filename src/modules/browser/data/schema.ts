import type { Schema } from '../../../core/ports';
export const browserSchema: Schema = {
  tables: [
    'CREATE TABLE IF NOT EXISTS browser_visits (id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, time INTEGER NOT NULL)',
    'CREATE INDEX IF NOT EXISTS browser_visits_time ON browser_visits(time DESC,id DESC)',
  ],
};
