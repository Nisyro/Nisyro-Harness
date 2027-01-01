import { spawn, type ChildProcess } from 'node:child_process';
import { createDecipheriv, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { z } from 'zod';
import { t } from '../../../core/protocol/i18n';

const materialSchema = z.object({
  ok: z.boolean(),
  error: z.string().optional(),
  flag: z.number().int().optional(),
  iv: z.string().optional(),
  ciphertext: z.string().optional(),
  tag: z.string().optional(),
  cngKey: z.string().nullable().optional(),
});

export interface AppBoundMaterial {
  flag: number;
  iv: Buffer;
  ciphertext: Buffer;
  tag: Buffer;
  cngKey: Buffer | null;
}

interface AppBoundSpec {
  algorithm: 'aes-256-gcm' | 'chacha20-poly1305';
  key: Buffer;
  cng: Buffer | null;
}

const specs: Record<number, AppBoundSpec> = {
  1: {
    algorithm: 'aes-256-gcm',
    key: Buffer.from('b31c6e241ac846728da9c1fac4936651cffb944d143ab816276bcc6da0284787', 'hex'),
    cng: null,
  },
  2: {
    algorithm: 'chacha20-poly1305',
    key: Buffer.from('e98f37d7f4e1fa433d19304dc2258042090e2d1d7eea7670d41f738d08729660', 'hex'),
    cng: null,
  },
  3: {
    algorithm: 'aes-256-gcm',
    key: Buffer.alloc(0),
    cng: Buffer.from('ccf8a1cec56605b8517552ba1a2d061c03a29e90274fb2fcf59ba4b75c392390', 'hex'),
  },
  4: {
    algorithm: 'aes-256-gcm',
    key: Buffer.alloc(0),
    cng: Buffer.from('208a6da7114a44e6b463114bd9da397e939adefedbf4588117926b0f2c503158', 'hex'),
  },
};

const native = `using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class NisyroAppBound {
    [StructLayout(LayoutKind.Sequential)]
    public struct LUID { public uint LowPart; public int HighPart; }

    [StructLayout(LayoutKind.Sequential)]
    public struct LUID_AND_ATTRIBUTES { public LUID Luid; public uint Attributes; }

    [StructLayout(LayoutKind.Sequential)]
    public struct TOKEN_PRIVILEGES { public uint PrivilegeCount; public LUID_AND_ATTRIBUTES Privileges; }

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);

    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);

    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern bool DuplicateTokenEx(IntPtr token, uint access, IntPtr attributes, int level, int type, out IntPtr duplicate);

    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern bool ImpersonateLoggedOnUser(IntPtr token);

    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern bool RevertToSelf();

    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern bool LookupPrivilegeValue(string system, string name, out LUID luid);

    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern bool AdjustTokenPrivileges(IntPtr token, bool disableAll, ref TOKEN_PRIVILEGES state, int length, IntPtr previous, IntPtr returnLength);

    [DllImport("ncrypt.dll")]
    public static extern int NCryptOpenStorageProvider(out IntPtr provider, [MarshalAs(UnmanagedType.LPWStr)] string name, uint flags);

    [DllImport("ncrypt.dll")]
    public static extern int NCryptOpenKey(IntPtr provider, out IntPtr key, [MarshalAs(UnmanagedType.LPWStr)] string name, uint legacySpec, uint flags);

    [DllImport("ncrypt.dll")]
    public static extern int NCryptDecrypt(IntPtr key, byte[] input, int inputLength, IntPtr padding, byte[] output, int outputLength, out int resultLength, uint flags);

    [DllImport("ncrypt.dll")]
    public static extern int NCryptFreeObject(IntPtr handle);

    public static bool EnablePrivilege(string name) {
        IntPtr token;
        if (!OpenProcessToken(Process.GetCurrentProcess().Handle, 0x0020 | 0x0008, out token)) return false;
        LUID luid;
        if (!LookupPrivilegeValue(null, name, out luid)) return false;
        TOKEN_PRIVILEGES privileges = new TOKEN_PRIVILEGES();
        privileges.PrivilegeCount = 1;
        privileges.Privileges.Luid = luid;
        privileges.Privileges.Attributes = 2;
        return AdjustTokenPrivileges(token, false, ref privileges, 0, IntPtr.Zero, IntPtr.Zero);
    }
}
`;

function quote(value: string) {
  return value.replaceAll("'", "''");
}

export function helperScript(pipeName: string, statePath: string) {
  return `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
Add-Type -TypeDefinition @'
${native}
'@ -Language CSharp

$pipeName = '${quote(pipeName)}'
$statePath = '${quote(statePath)}'
$result = $null
try {
  [NisyroAppBound]::EnablePrivilege('SeDebugPrivilege') | Out-Null
  [NisyroAppBound]::EnablePrivilege('SeImpersonatePrivilege') | Out-Null
  $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
  $raw = [Convert]::FromBase64String($state.os_crypt.app_bound_encrypted_key)
  $blob = [byte[]]$raw[4..($raw.Length - 1)]
  $lsass = Get-Process -Name lsass | Select-Object -First 1
  $process = [NisyroAppBound]::OpenProcess(0x1000, $false, $lsass.Id)
  $token = [IntPtr]::Zero
  if (-not [NisyroAppBound]::OpenProcessToken($process, 0x000A, [ref]$token)) { throw 'OpenProcessToken failed' }
  $duplicate = [IntPtr]::Zero
  if (-not [NisyroAppBound]::DuplicateTokenEx($token, 0x002E, [IntPtr]::Zero, 2, 2, [ref]$duplicate)) { throw 'DuplicateTokenEx failed' }
  if (-not [NisyroAppBound]::ImpersonateLoggedOnUser($duplicate)) { throw 'ImpersonateLoggedOnUser failed' }
  $systemDecrypted = $null
  try {
    $systemDecrypted = [Security.Cryptography.ProtectedData]::Unprotect($blob, $null, 'CurrentUser')
  } finally {
    [NisyroAppBound]::RevertToSelf() | Out-Null
  }
  $userDecrypted = [Security.Cryptography.ProtectedData]::Unprotect($systemDecrypted, $null, 'CurrentUser')
  $headerLength = [BitConverter]::ToUInt32($userDecrypted, 0)
  $offset = 4 + $headerLength
  $contentLength = [BitConverter]::ToUInt32($userDecrypted, $offset)
  $offset += 4
  $flag = $userDecrypted[$offset]
  $offset += 1
  $cngKey = $null
  if ($flag -eq 1 -or $flag -eq 2) {
    $iv = [byte[]]$userDecrypted[$offset..($offset + 11)]
    $offset += 12
    $ciphertext = [byte[]]$userDecrypted[$offset..($offset + 31)]
    $offset += 32
    $tag = [byte[]]$userDecrypted[$offset..($offset + 15)]
  } elseif ($flag -eq 3 -or $flag -eq 4) {
    $encryptedAesKey = [byte[]]$userDecrypted[$offset..($offset + 31)]
    $offset += 32
    $iv = [byte[]]$userDecrypted[$offset..($offset + 11)]
    $offset += 12
    $ciphertext = [byte[]]$userDecrypted[$offset..($offset + 31)]
    $offset += 32
    $tag = [byte[]]$userDecrypted[$offset..($offset + 15)]
    $keyName = if ($flag -eq 3) { 'Google Chromekey1' } else { 'Google Chromekey2' }
    if (-not [NisyroAppBound]::ImpersonateLoggedOnUser($duplicate)) { throw 'ImpersonateLoggedOnUser failed' }
    try {
      $provider = [IntPtr]::Zero
      $status = [NisyroAppBound]::NCryptOpenStorageProvider([ref]$provider, 'Microsoft Software Key Storage Provider', 0)
      if ($status -ne 0) { throw "NCryptOpenStorageProvider=$status" }
      $keyHandle = [IntPtr]::Zero
      $status = [NisyroAppBound]::NCryptOpenKey($provider, [ref]$keyHandle, $keyName, 0, 0)
      if ($status -ne 0) { throw "NCryptOpenKey=$status" }
      $needed = 0
      $status = [NisyroAppBound]::NCryptDecrypt($keyHandle, $encryptedAesKey, $encryptedAesKey.Length, [IntPtr]::Zero, $null, 0, [ref]$needed, 0x40)
      if ($status -ne 0) { throw "NCryptDecrypt=$status" }
      $output = New-Object byte[] $needed
      $status = [NisyroAppBound]::NCryptDecrypt($keyHandle, $encryptedAesKey, $encryptedAesKey.Length, [IntPtr]::Zero, $output, $needed, [ref]$needed, 0x40)
      if ($status -ne 0) { throw "NCryptDecrypt=$status" }
      [NisyroAppBound]::NCryptFreeObject($keyHandle) | Out-Null
      [NisyroAppBound]::NCryptFreeObject($provider) | Out-Null
      $cngKey = [byte[]]$output[0..($needed - 1)]
    } finally {
      [NisyroAppBound]::RevertToSelf() | Out-Null
    }
  } else {
    throw "unsupported flag $flag"
  }
  $result = @{
    ok = $true
    flag = $flag
    iv = [Convert]::ToBase64String($iv)
    ciphertext = [Convert]::ToBase64String($ciphertext)
    tag = [Convert]::ToBase64String($tag)
    cngKey = $(if ($cngKey) { [Convert]::ToBase64String($cngKey) } else { $null })
  }
} catch {
  $result = @{ ok = $false; error = $_.Exception.Message }
}

try {
  $pipe = New-Object System.IO.Pipes.NamedPipeClientStream('.', $pipeName, [System.IO.Pipes.PipeDirection]::Out)
  $pipe.Connect(20000)
  $writer = New-Object System.IO.StreamWriter($pipe)
  $writer.Write(($result | ConvertTo-Json -Compress))
  $writer.Flush()
  $writer.Dispose()
  $pipe.Dispose()
  exit 0
} catch {
  exit 2
}
`;
}

function quoteArgument(value: string) {
  return '"' + value.replaceAll('"', '\\"') + '"';
}

function quoteLiteral(value: string) {
  return "'" + value.replaceAll("'", "''") + "'";
}

function launcherScript(executable: string, args: string[]) {
  const list = args.map(quoteArgument).join(' ');
  return `try {
  $helper = Start-Process -FilePath ${quoteLiteral(executable)} -Verb RunAs -Wait -PassThru -ArgumentList ${quoteLiteral(list)}
  if (-not $helper) { exit 2 }
  $helper.WaitForExit()
  exit ([int]$helper.ExitCode)
} catch {
  exit 5
}`;
}

function appBoundBlob(root: string) {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(root, 'Local State'), 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    const crypt = (parsed as { os_crypt?: { app_bound_encrypted_key?: unknown } }).os_crypt;
    const encoded = crypt?.app_bound_encrypted_key;
    if (typeof encoded !== 'string') return null;
    const blob = Buffer.from(encoded, 'base64');
    return blob.subarray(0, 4).toString('latin1') === 'APPB' ? blob.subarray(4) : null;
  } catch {
    return null;
  }
}

function parseMaterial(text: string): AppBoundMaterial {
  let parsed: z.output<typeof materialSchema>;
  try {
    parsed = materialSchema.parse(JSON.parse(text));
  } catch {
    throw new Error(t('browser.chrome_protected'));
  }
  if (!parsed.ok) {
    throw new Error(
      parsed.error
        ? t('browser.chrome_protected') + ' ' + parsed.error
        : t('browser.chrome_protected'),
    );
  }
  if (parsed.flag === undefined || !parsed.iv || !parsed.ciphertext || !parsed.tag) {
    throw new Error(t('browser.chrome_protected'));
  }
  return {
    flag: parsed.flag,
    iv: Buffer.from(parsed.iv, 'base64'),
    ciphertext: Buffer.from(parsed.ciphertext, 'base64'),
    tag: Buffer.from(parsed.tag, 'base64'),
    cngKey: parsed.cngKey ? Buffer.from(parsed.cngKey, 'base64') : null,
  };
}

export function deriveAppBoundKey(material: AppBoundMaterial): Buffer {
  const spec = specs[material.flag];
  if (!spec) throw new Error(t('browser.chrome_protected'));
  let key = spec.key;
  if (spec.cng) {
    if (!material.cngKey || material.cngKey.length !== spec.cng.length) {
      throw new Error(t('browser.chrome_protected'));
    }
    key = Buffer.from(material.cngKey.map((byte, index) => byte ^ (spec.cng?.[index] ?? 0)));
  }
  const decipher =
    spec.algorithm === 'chacha20-poly1305'
      ? createDecipheriv('chacha20-poly1305', key, material.iv)
      : createDecipheriv('aes-256-gcm', key, material.iv);
  decipher.setAuthTag(material.tag);
  return Buffer.concat([decipher.update(material.ciphertext), decipher.final()]);
}

export function decryptAppBoundValue(encrypted: Uint8Array, key: Buffer) {
  const value = Buffer.from(encrypted);
  if (value.subarray(0, 3).toString('latin1') !== 'v20') return null;
  const body = value.subarray(3);
  if (body.length <= 28) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, body.subarray(0, 12));
    decipher.setAuthTag(body.subarray(body.length - 16));
    const plain = Buffer.concat([
      decipher.update(body.subarray(12, body.length - 16)),
      decipher.final(),
    ]);
    return plain.length >= 32 ? plain.subarray(32).toString('utf8') : null;
  } catch {
    return null;
  }
}

export async function appBoundKey(root: string): Promise<Buffer> {
  if (!appBoundBlob(root)) throw new Error(t('browser.chrome_protected'));
  const { app } = await import('electron');
  const pipeName = 'nisyro-abe-' + randomUUID().replaceAll('-', '');
  const statePath = join(root, 'Local State');
  const flags = ['--nisyro-app-bound-helper', pipeName, statePath];
  const args = app.isPackaged ? flags : [app.getAppPath(), ...flags];
  const launcher = launcherScript(process.execPath, args);
  return new Promise<Buffer>((resolve, reject) => {
    let settled = false;
    let child: ChildProcess | undefined;
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      for (const timer of timers) clearTimeout(timer);
      server.close();
      child?.kill();
      action();
    };
    const server = createServer((socket) => {
      const chunks: Buffer[] = [];
      socket.on('data', (chunk: Buffer) => chunks.push(chunk));
      socket.on('error', () => undefined);
      socket.on('end', () =>
        finish(() => {
          try {
            resolve(deriveAppBoundKey(parseMaterial(Buffer.concat(chunks).toString('utf8'))));
          } catch (error) {
            reject(error);
          }
        }),
      );
    });
    timers.push(
      setTimeout(
        () => finish(() => reject(new Error(t('browser.chrome_elevate_timeout')))),
        180000,
      ),
    );
    server.on('error', (error) => finish(() => reject(error)));
    server.listen('\\\\.\\pipe\\' + pipeName, () => {
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', launcher], {
        windowsHide: true,
        stdio: 'ignore',
      });
      child.on('error', (error) => finish(() => reject(error)));
      child.on('exit', (code) => {
        if (code === 5) finish(() => reject(new Error(t('browser.chrome_elevate_denied'))));
        else if (code !== 0) finish(() => reject(new Error(t('browser.chrome_protected'))));
        else {
          timers.push(
            setTimeout(() => finish(() => reject(new Error(t('browser.chrome_protected')))), 10000),
          );
        }
      });
    });
  });
}
