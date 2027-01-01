import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { chromeAccount, chromeImport } from '../../../../src/modules/browser/contract';
import {
  decryptValue,
  parseAccount,
  parseChromeState,
  profileDirectory,
  progressReporter,
  readCookieRows,
  toCookie,
  type CookieRow,
} from '../../../../src/modules/browser/main/chrome-cookies';
import {
  decryptAppBoundValue,
  deriveAppBoundKey,
} from '../../../../src/modules/browser/main/chrome-app-bound';

const chromeEpochSeconds = 11644473600;
const key = randomBytes(32);

function seal(value: string, version = 'v10') {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from(version, 'latin1'), nonce, body, cipher.getAuthTag()]);
}

function row(overrides: Partial<CookieRow> = {}): CookieRow {
  return {
    host_key: '.example.com',
    name: 'session',
    value: '',
    encrypted_value: new Uint8Array(),
    path: '/',
    expires_utc: 0,
    is_secure: 1,
    is_httponly: 0,
    samesite: 0,
    ...overrides,
  };
}

describe('Chrome 账号', () => {
  it('读取已登录账号，缺失时回退到配置文件名', () => {
    expect(
      parseAccount(
        'Default',
        JSON.stringify({ account_info: [{ email: 'james@example.com', full_name: 'want james' }] }),
      ),
    ).toEqual({ profile: 'Default', name: 'want james', email: 'james@example.com' });
    expect(parseAccount('Profile 1', JSON.stringify({ profile: { name: 'Person 2' } }))).toEqual({
      profile: 'Profile 1',
      name: 'Person 2',
      email: '',
    });
    expect(parseAccount('Profile 2', 'not json')).toEqual({
      profile: 'Profile 2',
      name: 'Profile 2',
      email: '',
    });
  });

  it('只接受已知的配置目录', () => {
    const root = join('C:', 'Chrome', 'User Data');
    expect(profileDirectory(root, 'Default')).toBe(resolve(root, 'Default'));
    expect(profileDirectory(root, 'Profile 3')).toBe(resolve(root, 'Profile 3'));
    expect(profileDirectory(root, '../..')).toBeNull();
    expect(profileDirectory(root, 'Guest Profile')).toBeNull();
  });

  it('契约只接受已知的配置名与全部网站范围', () => {
    expect(chromeImport.safeParse({ profile: 'Default', scope: 'all' }).success).toBe(true);
    expect(chromeImport.safeParse({ profile: '../evil', scope: 'all' }).success).toBe(false);
    expect(chromeImport.safeParse({ profile: 'Default', scope: 'all', extra: 1 }).success).toBe(
      false,
    );
    expect(chromeAccount.safeParse({ profile: 'Default', name: 'x', email: 'y' }).success).toBe(
      true,
    );
  });
});

describe('Chrome 进程状态', () => {
  it('解析当前会话的 Chrome 进程数、带窗口数与可见窗口总数', () => {
    expect(parseChromeState('12 0 10')).toEqual({ total: 12, windowed: 0, visible: 10 });
    expect(parseChromeState(' 3 1 8 \r\n')).toEqual({ total: 3, windowed: 1, visible: 8 });
    expect(parseChromeState('9 0 0')).toEqual({ total: 9, windowed: 0, visible: 0 });
    expect(parseChromeState('')).toEqual({ total: 0, windowed: 0, visible: 0 });
    expect(parseChromeState('INFO: no tasks')).toEqual({ total: 0, windowed: 0, visible: 0 });
  });
});

describe('离线解密', () => {
  it('解出 v10 与 v11 的值，拒绝 v20、截断与被篡改的数据', () => {
    expect(decryptValue(seal('token'), key)).toBe('token');
    expect(decryptValue(seal('token', 'v11'), key)).toBe('token');
    expect(decryptValue(seal('token', 'v20'), key)).toBeNull();
    expect(decryptValue(new Uint8Array(), key)).toBeNull();
    expect(decryptValue(new Uint8Array([118, 49, 48]), key)).toBeNull();
    const tampered = seal('token');
    const last = tampered.length - 1;
    tampered[last] = (tampered[last] ?? 0) ^ 0xff;
    expect(decryptValue(tampered, key)).toBeNull();
  });
});

describe('Cookie 映射', () => {
  it('保留域、路径、有效期与 SameSite', () => {
    const now = Date.UTC(2026, 0, 1);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      const expires = (now / 1000 + 3600 + chromeEpochSeconds) * 1_000_000;
      expect(toCookie(row({ expires_utc: expires, samesite: 2, is_httponly: 1 }), 'value')).toEqual(
        {
          url: 'https://example.com/',
          name: 'session',
          value: 'value',
          domain: '.example.com',
          path: '/',
          secure: true,
          httpOnly: true,
          sameSite: 'strict',
          expirationDate: Math.round(expires / 1_000_000 - chromeEpochSeconds),
        },
      );
      expect(toCookie(row({ host_key: 'app.example.com', is_secure: 0, path: 'x' }), 'v')).toEqual({
        url: 'http://app.example.com/x',
        name: 'session',
        value: 'v',
        path: '/x',
        secure: false,
        httpOnly: false,
        sameSite: 'unspecified',
      });
      expect(toCookie(row({ samesite: 3 }), 'v')?.sameSite).toBe('no_restriction');
      expect(toCookie(row({ samesite: 1 }), 'v')?.sameSite).toBe('lax');
      expect(
        toCookie(row({ expires_utc: (now / 1000 - 60 + chromeEpochSeconds) * 1e6 }), 'v'),
      ).toBeNull();
      expect(toCookie(row({ host_key: 'localhost' }), 'v')).toBeNull();
      expect(toCookie(row({ name: '' }), 'v')).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });
});

describe('进度上报', () => {
  it('阶段切换、完成与每 1% 上报一次', () => {
    const sent: Array<[string, number, number]> = [];
    const report = progressReporter((phase, done, total) => sent.push([phase, done, total]));
    report('reading', 0, 0);
    for (let done = 1; done <= 300; done++) report('decrypting', done, 300);
    expect(sent[0]).toEqual(['reading', 0, 0]);
    expect(sent[1]).toEqual(['decrypting', 1, 300]);
    expect(sent.at(-1)).toEqual(['decrypting', 300, 300]);
    expect(sent).toHaveLength(102);
    expect(sent.slice(2).every(([, done]) => done % 3 === 0)).toBe(true);
  });

  it('总量未知时每次都上报', () => {
    const sent: Array<[string, number, number]> = [];
    const report = progressReporter((phase, done, total) => sent.push([phase, done, total]));
    report('reading', 0, 0);
    report('reading', 0, 0);
    report('elevating', 0, 0);
    expect(sent).toEqual([
      ['reading', 0, 0],
      ['reading', 0, 0],
      ['elevating', 0, 0],
    ]);
  });
});

describe('写入规则', () => {
  it('丢弃 Chromium 会拒绝的 Cookie', () => {
    expect(toCookie(row({ name: '__Host-a', is_secure: 0 }), 'v')).toBeNull();
    expect(toCookie(row({ name: '__Host-a', path: '/x' }), 'v')).toBeNull();
    expect(toCookie(row({ name: '__Secure-a', is_secure: 0 }), 'v')).toBeNull();
    expect(toCookie(row({ samesite: 3, is_secure: 0 }), 'v')).toBeNull();
    expect(toCookie(row({ name: '__Host-a' }), 'v')).toEqual({
      url: 'https://example.com/',
      name: '__Host-a',
      value: 'v',
      path: '/',
      secure: true,
      httpOnly: false,
      sameSite: 'unspecified',
    });
    expect(toCookie(row({ name: '__Secure-a', samesite: 3 }), 'v')?.sameSite).toBe(
      'no_restriction',
    );
  });
});

describe('读取 Cookie 数据库', () => {
  it('从副本读取行并清理临时目录', () => {
    const directory = mkdtempSync(join(tmpdir(), 'nisyro-test-'));
    try {
      const file = join(directory, 'Cookies');
      const store = new DatabaseSync(file);
      store.exec(
        'CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER)',
      );
      const insert = store.prepare('INSERT INTO cookies VALUES (?,?,?,?,?,?,?,?,?)');
      insert.run('.example.com', 'a', '', seal('one'), '/', 0, 1, 0, 1);
      insert.run(
        'app.example.com',
        'b',
        'plain',
        new Uint8Array(),
        '/x',
        13300000000000000,
        0,
        1,
        3,
      );
      insert.run(null, 'c', '', new Uint8Array(), '/', 0, 0, 0, 0);
      store.close();
      const rows = readCookieRows(file);
      expect(rows).toHaveLength(2);
      expect(decryptValue(rows[0]!.encrypted_value, key)).toBe('one');
      expect(rows[1]).toEqual({
        host_key: 'app.example.com',
        name: 'b',
        value: 'plain',
        encrypted_value: new Uint8Array(),
        path: '/x',
        expires_utc: 13300000000000000,
        is_secure: 0,
        is_httponly: 1,
        samesite: 3,
      });
      expect(readdirSync(tmpdir()).filter((entry) => entry.startsWith('nisyro-chrome-'))).toEqual(
        [],
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('应用绑定密钥', () => {
  const master = randomBytes(32);
  const flagOneKey = Buffer.from(
    'b31c6e241ac846728da9c1fac4936651cffb944d143ab816276bcc6da0284787',
    'hex',
  );
  const flagTwoKey = Buffer.from(
    'e98f37d7f4e1fa433d19304dc2258042090e2d1d7eea7670d41f738d08729660',
    'hex',
  );
  const flagFourXor = Buffer.from(
    '208a6da7114a44e6b463114bd9da397e939adefedbf4588117926b0f2c503158',
    'hex',
  );

  function sealMaterial(flag: number, key: Buffer, cngKey: Buffer | null) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(master), cipher.final()]);
    return { flag, iv, ciphertext, tag: cipher.getAuthTag(), cngKey };
  }

  function appBoundValue(payload: Buffer) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', master, nonce);
    const body = Buffer.concat([cipher.update(payload), cipher.final()]);
    return Buffer.concat([Buffer.from('v20', 'latin1'), nonce, body, cipher.getAuthTag()]);
  }

  it('用内置密钥与 CNG 密钥还原主密钥', () => {
    expect(deriveAppBoundKey(sealMaterial(1, flagOneKey, null))).toEqual(master);
    const cngKey = randomBytes(32);
    const derived = Buffer.from(cngKey.map((byte, index) => byte ^ (flagFourXor[index] ?? 0)));
    expect(deriveAppBoundKey(sealMaterial(4, derived, cngKey))).toEqual(master);
    expect(() => deriveAppBoundKey(sealMaterial(9, flagOneKey, null))).toThrow();
    expect(() => deriveAppBoundKey(sealMaterial(4, derived, null))).toThrow();
    expect(() => deriveAppBoundKey(sealMaterial(4, derived, randomBytes(16)))).toThrow();
  });

  it('支持 ChaCha20 分支', () => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('chacha20-poly1305', flagTwoKey, iv);
    const ciphertext = Buffer.concat([cipher.update(master), cipher.final()]);
    expect(
      deriveAppBoundKey({ flag: 2, iv, ciphertext, tag: cipher.getAuthTag(), cngKey: null }),
    ).toEqual(master);
  });

  it('解出 v20 的值并剥掉站点哈希前缀', () => {
    const host = createHash('sha256').update('.example.com').digest();
    const value = appBoundValue(Buffer.concat([host, Buffer.from('token', 'utf8')]));
    expect(decryptAppBoundValue(value, master)).toBe('token');
    expect(decryptAppBoundValue(value, randomBytes(32))).toBeNull();
    expect(decryptAppBoundValue(appBoundValue(Buffer.from('short', 'utf8')), master)).toBeNull();
    expect(decryptAppBoundValue(seal('token'), master)).toBeNull();
    expect(decryptAppBoundValue(new Uint8Array([118, 50, 48]), master)).toBeNull();
  });
});
