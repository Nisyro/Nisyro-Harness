import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { app, type WebContents } from 'electron';
import { hostPorts } from '../../../core/ports';
import { officeFormatOf } from '../../../core/protocol/files';
import { t } from '../../../core/protocol/i18n';
import { workspaceFilePath } from '../../workspace';

const execute = promisify(execFile);

async function copyFile(path: string) {
  if (process.platform === 'win32') {
    await execute(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-STA',
        '-Command',
        "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Windows.Forms; $files=New-Object System.Collections.Specialized.StringCollection; [void]$files.Add($env:NISYRO_SHARE_FILE); [System.Windows.Forms.Clipboard]::SetFileDropList($files)",
      ],
      { windowsHide: true, env: { ...process.env, NISYRO_SHARE_FILE: path } },
    );
  } else if (process.platform === 'darwin') {
    await execute(
      '/usr/bin/osascript',
      ['-e', 'set the clipboard to (POSIX file (system attribute "NISYRO_SHARE_FILE")) as alias'],
      { env: { ...process.env, NISYRO_SHARE_FILE: path } },
    );
  } else throw new Error(t('document.the_current_platform_does'));
}

async function stageSnapshot(name: string, bytes: Uint8Array) {
  const directory = await mkdtemp(join(hostPorts().paths.temp(), 'nisyro-share-'));
  const path = join(directory, name);
  const cleanup = () => void rm(directory, { recursive: true, force: true }).catch(() => {});
  setTimeout(cleanup, 24 * 60 * 60 * 1000).unref();
  await writeFile(path, bytes, { flag: 'wx' });
  return path;
}

export async function shareOffice({
  action,
  source,
}: {
  action: 'copy' | 'drag';
  source: { id: string } | { name: string; bytes: Uint8Array };
}) {
  const path =
    'id' in source
      ? await workspaceFilePath(source.id)
      : await stageSnapshot(source.name, source.bytes);
  if (!officeFormatOf(path)) throw new Error(t('document.office_invalid'));
  if (action === 'copy') return copyFile(path);
  const client = hostPorts().workspaceClient() as WebContents | null;
  if (!client || client.isDestroyed()) throw new Error(t('document.office_share_failed'));
  const icon = await app.getFileIcon(path);
  client.startDrag({ file: path, icon });
}
