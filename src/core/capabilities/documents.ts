import { join } from 'node:path';
import { hostPorts } from '../ports';

export function documentJobsDirectory(sessionId?: string) {
  const root = join(hostPorts().paths.temp(), 'nisyro-document-reading');
  return sessionId ? join(root, sessionId) : root;
}

export interface PreparedDocument {
  jobId: string;
  content: string;
  characters: number;
  images: string[];
}

export interface DocumentReader {
  skill: string;
  prepare(
    writeInput: (path: string) => Promise<void>,
    sessionId?: string,
    signal?: AbortSignal,
  ): Promise<PreparedDocument>;
}

let reader: DocumentReader | null = null;

export function registerDocumentReader(next: DocumentReader): void {
  reader = next;
}

export function documentReader(): DocumentReader | null {
  return reader;
}

export function readyDocumentReader(): DocumentReader {
  if (!reader) throw new Error('Document reader is not registered.');
  return reader;
}
