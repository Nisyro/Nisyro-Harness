import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { toolError } from '../../../../core/capabilities/domain-tools';
import type { OfficeJob, OfficeResult } from './schema';

let running = 0;
export async function processOffice(job: OfficeJob, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (running >= 4)
    throw toolError(
      'RATE_LIMITED',
      'Office workers are busy. Retry after the current operation finishes.',
    );
  const worker = new Worker(join(__dirname, 'office-worker.cjs'), {
    workerData: job,
    resourceLimits: { maxOldGenerationSizeMb: 1536, stackSizeMb: 8 },
  });
  running++;
  let timer: NodeJS.Timeout | undefined;
  const stop = () => {
    void worker.terminate();
  };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    return await new Promise<OfficeResult>((resolve, reject) => {
      timer = setTimeout(
        () =>
          reject(
            toolError(
              'OPERATION_FAILED',
              'Office processing timed out. Try a smaller scope or page range.',
            ),
          ),
        120_000,
      );
      worker.once('error', reject);
      worker.once('exit', () =>
        reject(
          signal?.reason ??
            toolError('OPERATION_FAILED', 'Office worker stopped before completing the operation.'),
        ),
      );
      worker.once('message', (message: { result: OfficeResult } | { error: string }) => {
        if ('error' in message) reject(toolError('INVALID_INPUT', message.error));
        else resolve(message.result);
      });
    });
  } finally {
    signal?.removeEventListener('abort', stop);
    clearTimeout(timer);
    running--;
    await worker.terminate();
  }
}
