import { createHash, randomUUID } from 'node:crypto';
import type { ProgramProgress } from '../contract';

type Plan = {
  tabId: string;
  revision: number;
  steps: readonly unknown[];
  programId?: string;
  resumeFrom?: number;
};
type Binding = { tabId: string; revision: number };
type Dispatch = Binding & {
  verified?: true;
  index: number;
  action: string;
  status: 'pending' | 'sent' | 'verify';
};
type Entry = {
  fingerprint: string;
  progress: ProgramProgress;
  openers: Binding[];
  writes: Dispatch[];
};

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
  writes(programId: string, tabId?: string) {
    const entry = this.entries.get(programId);
    if (!entry || (tabId && entry.progress.tabId !== tabId)) return [];
    return entry.writes.map((item) => ({ ...item }));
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
      openers: previous?.openers.slice() ?? [],
      writes: previous?.writes.slice() ?? [],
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
    let currentWrite: Dispatch | undefined;
    const end = (status: ProgramProgress['status']) => {
      if (this.live !== entry) return;
      signal.removeEventListener('abort', stop);
      if (currentWrite) currentWrite.status = 'verify';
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
      opener: () => {
        const last = entry.openers.at(-1);
        if (!last) throw new Error('No verified opener in this program. Check browser_tabs.');
        return { ...last };
      },
      beforeInput: (action?: string) => {
        signal.throwIfAborted();
        if (this.live !== entry) throw new Error('Program was discarded.');
        if (dispatched) return;
        dispatched = true;
        if (action) {
          const { tabId, revision, nextStep } = entry.progress;
          currentWrite = { tabId, revision, index: nextStep, action, status: 'pending' };
          entry.writes.push(currentWrite);
        }
      },
      advance: (
        revision = entry.progress.revision,
        tabId = entry.progress.tabId,
        returning = false,
        verified = false,
      ) => {
        signal.throwIfAborted();
        if (this.live !== entry) throw new Error('Program was discarded.');
        if (returning) {
          const opener = entry.openers.at(-1);
          if (!opener || opener.tabId !== tabId || opener.revision !== revision)
            throw new Error('Opener changed. Inspect the page again.');
          entry.openers.pop();
        } else if (tabId !== entry.progress.tabId) {
          entry.openers.push({ tabId: entry.progress.tabId, revision: entry.progress.revision });
        }
        entry.progress.tabId = tabId;
        entry.progress.revision = revision;
        if (currentWrite) {
          currentWrite.status = 'sent';
          if (verified) currentWrite.verified = true;
        }
        currentWrite = undefined;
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
