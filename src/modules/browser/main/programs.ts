import { createHash, randomUUID } from 'node:crypto';
import type { ProgramProgress } from '../contract';

type Plan = {
  tabId: string;
  revision: number;
  steps: readonly unknown[];
  programId?: string;
  resumeFrom?: number;
};
type Entry = { fingerprint: string; progress: ProgramProgress };

export class ProgramLedger {
  private entries = new Map<string, Entry>();
  private live?: Entry;
  constructor(private publish: () => void) {}
  get current() {
    return this.live ? { ...this.live.progress } : undefined;
  }
  list(tabId?: string, id?: string) {
    return [...this.entries.values()]
      .map((item) => item.progress)
      .filter((item) => (!tabId || tabId === item.tabId) && (!id || item.programId === id))
      .reverse()
      .map((item) => ({ ...item }));
  }
  clear(tabId?: string) {
    for (const [id, item] of this.entries)
      if (!tabId || item.progress.tabId === tabId) this.entries.delete(id);
    if (this.live && (!tabId || this.live.progress.tabId === tabId)) this.live = undefined;
  }
  start(plan: Plan, signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.live) throw new Error('Another browser program is running.');
    const programId = plan.programId ?? randomUUID();
    const fingerprint = createHash('sha256').update(JSON.stringify(plan.steps)).digest('hex');
    const previous = this.entries.get(programId);
    if (previous) {
      if (
        previous.fingerprint !== fingerprint ||
        previous.progress.revision !== plan.revision ||
        previous.progress.tabId !== plan.tabId
      )
        throw new Error(
          'This program ID belongs to another plan, revision or tab. Inspect before proceeding.',
        );
      if (previous.progress.status === 'complete')
        throw new Error('Program already completed. Do not replay its actions.');
      if (previous.progress.status === 'verify')
        throw new Error(
          'Action outcome is uncertain. Inspect the page before creating a new plan.',
        );
      if (plan.resumeFrom !== previous.progress.nextStep)
        throw new Error('Read browser_program_status and supply the exact resumeFrom index.');
    } else if (plan.resumeFrom !== undefined)
      throw new Error('No matching checkpoint in this chat. Inspect the tab before continuing.');
    const entry: Entry = {
      fingerprint,
      progress: {
        programId,
        tabId: plan.tabId,
        revision: plan.revision,
        total: plan.steps.length,
        nextStep: previous?.progress.nextStep ?? 0,
        status: 'running',
      },
    };
    this.entries.delete(programId);
    this.entries.set(programId, entry);
    if (this.entries.size > 100) {
      const oldest = this.entries.keys().next().value;
      if (oldest) this.entries.delete(oldest);
    }
    this.live = entry;
    let dispatched = false;
    const end = (status: ProgramProgress['status']) => {
      if (this.live !== entry) return;
      signal.removeEventListener('abort', stop);
      entry.progress.status = status;
      this.live = undefined;
      this.publish();
    };
    const stop = () => end(dispatched ? 'verify' : 'interrupted');
    signal.addEventListener('abort', stop, { once: true });
    this.publish();
    return {
      programId,
      from: entry.progress.nextStep,
      beforeInput: () => {
        dispatched = true;
      },
      advance: (revision = entry.progress.revision, tabId = entry.progress.tabId) => {
        signal.throwIfAborted();
        if (this.live !== entry) throw new Error('Program was discarded.');
        entry.progress.tabId = tabId;
        entry.progress.revision = revision;
        dispatched = false;
        entry.progress.nextStep++;
        if (entry.progress.nextStep === entry.progress.total) end('complete');
        else this.publish();
      },
      checkpoint: () => end('checkpoint'),
      stop,
    };
  }
}
