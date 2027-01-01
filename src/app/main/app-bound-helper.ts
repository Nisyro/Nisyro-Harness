import { spawn } from 'node:child_process';
import { helperScript } from '../../modules/browser';

export function runAppBoundHelper(argv: string[]) {
  const index = argv.indexOf('--nisyro-app-bound-helper');
  const pipeName = argv[index + 1];
  const statePath = argv[index + 2];
  if (!pipeName || !statePath) {
    process.exit(2);
    return;
  }
  const encoded = Buffer.from(helperScript(pipeName, statePath), 'utf16le').toString('base64');
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { windowsHide: true, stdio: 'ignore' },
  );
  child.on('error', () => process.exit(2));
  child.on('exit', (code) => process.exit(code ?? 2));
}
