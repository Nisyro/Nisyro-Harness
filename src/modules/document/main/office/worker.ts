import { parentPort, workerData } from 'node:worker_threads';
import { runOfficeJob } from './engine';

void runOfficeJob(workerData).then(
  (result) => parentPort!.postMessage({ result }),
  (error: unknown) =>
    parentPort!.postMessage({
      error: error instanceof Error ? error.message : 'Invalid Office package.',
    }),
);
