import { createDecipheriv } from 'node:crypto';
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { t } from '../../../core/protocol/i18n';
import type { ChromeAccount, ChromeImportPhase } from '../contract';
import { appBoundKey, decryptAppBoundValue } from './chrome-app-bound';

const run = promisify(execFile);
const chromeEpochSeconds = 11644473600;
const profilePattern = /^(?:Default|Profile \d+)$/;
const hostPattern = /^\.?[a-z\d-]+(?:\.[a-z\d-]+)+$/i;
const closeTimeoutMs = 10000;
const chromeStateScript =
  '$session = (Get-Process -Id $PID).SessionId; $p = @(Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session }); $visible = @(Get-Process | Where-Object { $_.SessionId -eq $session -and $_.MainWindowHandle -ne 0 }).Count; "$($p.Count) $(@($p | Where-Object { $_.MainWindowHandle -ne 0 }).Count) $visible"';
const closeChromeScript =
  '$session = (Get-Process -Id $PID).SessionId; Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session } | Stop-Process -Force';

export type SameSite = 'unspecified' | 'no_restriction' | 'lax' | 'strict';

export interface ImportedCookie {
  url: string;
  name: string;
  value: string;
  domain?: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: SameSite;
  expirationDate?: number;
}

export interface CookieRow {
  host_key: string;
  name: string;
  value: string;
  encrypted_value: Uint8Array;
  path: string;
  expires_utc: number;
  is_secure: number;
  is_httponly: number;
  samesite: number;
}

export type ImportReport = (phase: ChromeImportPhase, done: number, total: number) => void;

const silent: ImportReport = () => undefined;

export function progressReporter(send: ImportReport): ImportReport {
  let current: ChromeImportPhase | undefined;
  return (phase, done, total) => {
    const step = Math.max(1, Math.floor(total / 100));
    if (phase === current && done !== total && done % step !== 0) return;
    current = phase;
    send(phase, done, total);
  };
}

function delay(ms: number) {
  return new Promise<void>((done) => setTimeout(done, ms));
}

function readText(path: string) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

function readObject(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function chromeRoot() {
  const base = process.env.LOCALAPPDATA;
  return process.platform === 'win32' && base ? join(base, 'Google', 'Chrome', 'User Data') : null;
}

export function profileDirectory(root: string, profile: string) {
  if (!profilePattern.test(profile)) return null;
  const directory = resolve(root, profile);
  return directory.startsWith(resolve(root) + sep) ? directory : null;
}

function cookieDatabase(directory: string) {
  for (const candidate of [join(directory, 'Network', 'Cookies'), join(directory, 'Cookies')])
    if (existsSync(candidate)) return candidate;
  return null;
}

export function parseAccount(profile: string, preferences: string): ChromeAccount {
  const parsed = readObject(preferences);
  const info = parsed.account_info;
  const first = Array.isArray(info) ? info[0] : undefined;
  const account =
    first && typeof first === 'object' ? (first as Record<string, unknown>) : undefined;
  const email = typeof account?.email === 'string' ? account.email : '';
  const fullName = typeof account?.full_name === 'string' ? account.full_name : '';
  const profileInfo = parsed.profile;
  const profileName =
    profileInfo && typeof profileInfo === 'object'
      ? (profileInfo as Record<string, unknown>).name
      : undefined;
  const name = fullName || (typeof profileName === 'string' ? profileName : '') || profile;
  return { profile, name: name.slice(0, 256), email: email.slice(0, 320) };
}

export function listChromeAccounts(): ChromeAccount[] {
  const root = chromeRoot();
  if (!root || !existsSync(root)) return [];
  const accounts: ChromeAccount[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !profilePattern.test(entry.name)) continue;
    const directory = join(root, entry.name);
    if (!cookieDatabase(directory)) continue;
    accounts.push(parseAccount(entry.name, readText(join(directory, 'Preferences'))));
  }
  return accounts
    .sort((left, right) => {
      if (left.profile === right.profile) return 0;
      if (left.profile === 'Default') return -1;
      if (right.profile === 'Default') return 1;
      return left.profile.localeCompare(right.profile);
    })
    .slice(0, 32);
}

export function parseChromeState(text: string) {
  const [total, windowed, visible] = text.trim().split(/\s+/).map(Number);
  return {
    total: Number.isFinite(total) ? total : 0,
    windowed: Number.isFinite(windowed) ? windowed : 0,
    visible: Number.isFinite(visible) ? visible : 0,
  };
}

async function chromeState() {
  try {
    const { stdout } = await run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', chromeStateScript],
      { encoding: 'utf8', windowsHide: true },
    );
    return parseChromeState(stdout);
  } catch {
    return { total: 0, windowed: 0, visible: 0 };
  }
}

async function closeBackgroundChrome() {
  try {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', closeChromeScript], {
      windowsHide: true,
    });
  } catch {
    return;
  }
}

async function ensureChromeClosed() {
  const state = await chromeState();
  if (!state.total) return;
  if (state.windowed || !state.visible) throw new Error(t('browser.chrome_running'));
  await closeBackgroundChrome();
  const deadline = Date.now() + closeTimeoutMs;
  while (Date.now() < deadline) {
    if (!(await chromeState()).total) return;
    await delay(250);
  }
  throw new Error(t('browser.chrome_running'));
}

async function unprotect(blob: Uint8Array) {
  const script =
    "Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($env:NISYRO_DPAPI_BLOB), $null, 'CurrentUser'))";
  const { stdout } = await run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, NISYRO_DPAPI_BLOB: Buffer.from(blob).toString('base64') },
    },
  );
  return Buffer.from(stdout.trim(), 'base64');
}

async function masterKey(root: string) {
  const crypt = readObject(readText(join(root, 'Local State'))).os_crypt;
  const encoded =
    crypt && typeof crypt === 'object'
      ? (crypt as Record<string, unknown>).encrypted_key
      : undefined;
  if (typeof encoded !== 'string') return null;
  const blob = Buffer.from(encoded, 'base64');
  if (blob.subarray(0, 5).toString('latin1') !== 'DPAPI') return null;
  try {
    const key = await unprotect(blob.subarray(5));
    return key.length === 32 ? key : null;
  } catch {
    return null;
  }
}

export function decryptValue(encrypted: Uint8Array, key: Buffer) {
  const version = Buffer.from(encrypted.subarray(0, 3)).toString('latin1');
  if (version !== 'v10' && version !== 'v11') return null;
  const body = encrypted.subarray(3);
  if (body.length <= 28) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, body.subarray(0, 12));
    decipher.setAuthTag(body.subarray(body.length - 16));
    const plain = Buffer.concat([
      decipher.update(body.subarray(12, body.length - 16)),
      decipher.final(),
    ]);
    return plain.toString('utf8');
  } catch {
    return null;
  }
}

function sameSiteOf(value: number): SameSite {
  if (value === 1) return 'lax';
  if (value === 2) return 'strict';
  if (value === 3) return 'no_restriction';
  return 'unspecified';
}

function cookieOf(
  domain: string,
  name: string,
  value: string,
  path: string,
  expires: number,
  secure: boolean,
  httpOnly: boolean,
  sameSite: SameSite,
): ImportedCookie | null {
  if (!hostPattern.test(domain) || !name) return null;
  if (expires > 0 && expires * 1000 <= Date.now()) return null;
  if (sameSite === 'no_restriction' && !secure) return null;
  if (name.startsWith('__Secure-') && !secure) return null;
  const hostOnly = name.startsWith('__Host-');
  const cookiePath = path.startsWith('/') ? path : '/' + path;
  if (hostOnly && (!secure || cookiePath !== '/')) return null;
  const host = domain.startsWith('.') ? domain.slice(1) : domain;
  return {
    url: (secure ? 'https://' : 'http://') + host + cookiePath,
    name,
    value,
    ...(domain.startsWith('.') && !hostOnly ? { domain } : {}),
    path: cookiePath,
    secure,
    httpOnly,
    sameSite,
    ...(expires > 0 ? { expirationDate: expires } : {}),
  };
}

export function toCookie(row: CookieRow, value: string): ImportedCookie | null {
  const expires = row.expires_utc
    ? Math.round(row.expires_utc / 1_000_000 - chromeEpochSeconds)
    : 0;
  return cookieOf(
    row.host_key,
    row.name,
    value,
    row.path,
    expires,
    row.is_secure === 1,
    row.is_httponly === 1,
    sameSiteOf(row.samesite),
  );
}

function rowOf(record: Record<string, unknown>): CookieRow | null {
  const host = record.host_key;
  const name = record.name;
  if (typeof host !== 'string' || typeof name !== 'string') return null;
  const encrypted = record.encrypted_value;
  return {
    host_key: host,
    name,
    value: typeof record.value === 'string' ? record.value : '',
    encrypted_value: encrypted instanceof Uint8Array ? encrypted : new Uint8Array(),
    path: typeof record.path === 'string' && record.path ? record.path : '/',
    expires_utc:
      typeof record.expires_utc === 'number'
        ? record.expires_utc
        : typeof record.expires_utc === 'bigint'
          ? Number(record.expires_utc)
          : 0,
    is_secure: record.is_secure === 1 ? 1 : 0,
    is_httponly: record.is_httponly === 1 ? 1 : 0,
    samesite: typeof record.samesite === 'number' ? record.samesite : 0,
  };
}

export function readCookieRows(database: string): CookieRow[] {
  const directory = mkdtempSync(join(tmpdir(), 'nisyro-chrome-'));
  const copy = join(directory, 'Cookies');
  try {
    copyFileSync(database, copy);
    for (const suffix of ['-wal', '-journal']) {
      const source = database + suffix;
      if (existsSync(source)) copyFileSync(source, copy + suffix);
    }
    const store = new DatabaseSync(copy);
    try {
      const rows = store
        .prepare(
          'SELECT host_key, name, value, encrypted_value, path, CAST(expires_utc AS REAL) AS expires_utc, is_secure, is_httponly, samesite FROM cookies',
        )
        .all();
      return rows.map((row) => rowOf(row)).filter((row): row is CookieRow => row !== null);
    } finally {
      store.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function isAppBound(encrypted: Uint8Array) {
  return Buffer.from(encrypted.subarray(0, 3)).toString('latin1') === 'v20';
}

function append(cookies: ImportedCookie[], row: CookieRow, value: string) {
  const cookie = toCookie(row, value);
  if (cookie) cookies.push(cookie);
}

export async function collectChromeCookies(profile: string, report: ImportReport = silent) {
  const root = chromeRoot();
  if (!root || !existsSync(root)) throw new Error(t('browser.chrome_missing'));
  const directory = profileDirectory(root, profile);
  const database = directory ? cookieDatabase(directory) : null;
  if (!database) throw new Error(t('browser.chrome_missing'));
  await ensureChromeClosed();
  report('reading', 0, 0);
  const key = await masterKey(root);
  const rows = readCookieRows(database);
  report('reading', rows.length, rows.length);
  const cookies: ImportedCookie[] = [];
  const sealed: CookieRow[] = [];
  let blocked = 0;
  for (const [index, row] of rows.entries()) {
    if (row.value) append(cookies, row, row.value);
    else if (isAppBound(row.encrypted_value)) sealed.push(row);
    else {
      const value = key ? decryptValue(row.encrypted_value, key) : null;
      if (value !== null) append(cookies, row, value);
      else if (row.encrypted_value.length) blocked++;
    }
    report('decrypting', index + 1, rows.length);
  }
  let unlocked = 0;
  if (sealed.length) {
    report('elevating', 0, 0);
    const bound = await appBoundKey(root);
    for (const [index, row] of sealed.entries()) {
      const value = decryptAppBoundValue(row.encrypted_value, bound);
      if (value !== null) {
        unlocked++;
        append(cookies, row, value);
      }
      report('decrypting', index + 1, sealed.length);
    }
  }
  if (sealed.length && !unlocked) throw new Error(t('browser.chrome_protected'));
  if (!cookies.length)
    throw new Error(t(blocked ? 'browser.chrome_protected' : 'browser.chrome_empty'));
  return {
    cookies,
    source: sealed.length ? ('appBound' as const) : ('offline' as const),
    total: rows.length,
  };
}
