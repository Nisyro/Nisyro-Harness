import { ProgramResults } from './program-results';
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
type StepSummary = Binding & {
  index: number;
  action: string;
  status: 'running' | 'ok' | 'skipped' | 'interrupted' | 'verify';
  destination?: Binding;
};
type CheckpointReason = 'step-budget' | 'cross-origin';
type Entry = {
  steps: StepSummary[];
  checkpointReason?: CheckpointReason;
  fingerprint: string;
  progress: ProgramProgress;
  openers: Binding[];
  writes: Dispatch[];
};

export class ProgramLedger {
  readonly results = new ProgramResults();
  private entries = new Map<string, Entry>();
  private live?: Entry;
  private retired = new Set<string>();
  private retire(id: string) {
    this.results.discard(id);
    this.entries.delete(id);
    this.retired.add(id);
    if (this.retired.size > 1000) {
      const first = this.retired.values().next().value;
      if (first) this.retired.delete(first);
    }
  }
  private invalidation(entry: Entry) {
    if (!this.currentRevision || !['interrupted', 'checkpoint'].includes(entry.progress.status))
      return undefined;
    const { tabId, revision } = entry.progress;
    const currentRevision = this.currentRevision(tabId);
    if (currentRevision === revision) return undefined;
    return {
      reason: currentRevision === undefined ? 'tab-unavailable' : 'revision-changed',
      tabId,
      revision,
      currentRevision: currentRevision ?? null,
    };
  }
  recovery(programId: string, tabId?: string) {
    const entry = this.entries.get(programId);
    if (!entry || (tabId && entry.progress.tabId !== tabId))
      return { state: this.retired.has(programId) ? 'expired' : 'unknown' };
    const { status, nextStep, revision, tabId: current } = entry.progress;
    const invalidated = this.invalidation(entry);
    const resumable = !invalidated && (status === 'checkpoint' || status === 'interrupted');
    return {
      state: status,
      tabId: current,
      revision,
      ...(resumable ? { resumeFrom: nextStep } : {}),
      ...(invalidated
        ? {
            invalidated,
            next: 'Inspect the current tab and compare completed steps, writes and saved results. Plan only unfinished work with a fresh programId. Do not resume or replay prior inputs.',
          }
        : {}),
      ...(entry.checkpointReason ? { reason: entry.checkpointReason } : {}),
      steps: entry.steps.map((step) => ({
        ...step,
        ...(step.destination ? { destination: { ...step.destination } } : {}),
      })),
    };
  }
  constructor(
    private publish: () => void,
    private currentRevision?: (tabId: string) => number | undefined,
  ) {}
  get current() {
    return this.live ? { ...this.live.progress } : undefined;
  }
  list(tabId?: string, id?: string) {
    return [...this.entries.values()]
      .filter(
        ({ progress }) =>
          (!tabId || tabId === progress.tabId) && (!id || progress.programId === id),
      )
      .reverse()
      .map((entry) => {
        const invalidated = this.invalidation(entry);
        return { ...entry.progress, ...(invalidated ? { invalidated } : {}) };
      });
  }
  writes(programId: string, tabId?: string) {
    const entry = this.entries.get(programId);
    if (!entry || (tabId && entry.progress.tabId !== tabId)) return [];
    return entry.writes.map((item) => ({ ...item }));
  }
  clear(tabId?: string) {
    this.results.clear(tabId);
    if (!tabId) {
      this.entries.clear();
      this.retired.clear();
    } else
      for (const [id, item] of this.entries) if (item.progress.tabId === tabId) this.retire(id);
    if (this.live && (!tabId || this.live.progress.tabId === tabId)) this.live = undefined;
  }
  private prepare(plan: Plan) {
    if (this.live) throw new Error('Another browser program is running.');
    const programId = plan.programId ?? randomUUID();
    if (this.retired.has(programId))
      throw new Error(
        'No matching checkpoint. Program history expired. Do not replay it. Inspect the affected tabs before creating another plan.',
      );
    const fingerprint = createHash('sha256').update(JSON.stringify(plan.steps)).digest('hex');
    const previous = this.entries.get(programId);
    if (previous) {
      if (this.invalidation(previous))
        throw new Error(
          'The checkpoint page changed. Inspect browser_program_status and the current tab. Do not resume or replay prior inputs.',
        );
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
    return { programId, fingerprint, previous };
  }
  checkPlan(plan: Plan) {
    const { previous } = this.prepare(plan);
    return {
      state: previous?.progress.status ?? 'new',
      nextStep: previous?.progress.nextStep ?? 0,
    };
  }
  start(plan: Plan, signal: AbortSignal) {
    signal.throwIfAborted();
    const { programId, fingerprint, previous } = this.prepare(plan);
    const entry: Entry = {
      fingerprint,
      steps: previous?.steps.slice(0, previous.progress.nextStep) ?? [],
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
      if (oldest) this.retire(oldest);
    }
    this.live = entry;
    let dispatched = false;
    let currentWrite: Dispatch | undefined;
    let currentStep: StepSummary | undefined;
    const end = (status: ProgramProgress['status']) => {
      if (this.live !== entry) return;
      signal.removeEventListener('abort', stop);
      if (currentWrite) currentWrite.status = 'verify';
      if (currentStep) currentStep.status = dispatched ? 'verify' : 'interrupted';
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
      beginStep: (action: string) => {
        signal.throwIfAborted();
        if (this.live !== entry || currentStep) throw new Error('Program step is not available.');
        const { tabId, revision, nextStep } = entry.progress;
        currentStep = { index: nextStep, tabId, revision, action, status: 'running' };
        entry.steps.push(currentStep);
      },
      saveRead: (name: string, text: string) => {
        signal.throwIfAborted();
        if (this.live !== entry || currentStep?.action !== 'read' || dispatched)
          throw new Error('Only an active text read can save a result.');
        const { tabId, revision, index } = currentStep;
        this.results.save(programId, { tabId, revision, index }, name, text);
      },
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
        skipped = false,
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
        if (currentStep) {
          currentStep.status = skipped ? 'skipped' : 'ok';
          if (tabId !== currentStep.tabId || revision !== currentStep.revision)
            currentStep.destination = { tabId, revision };
          currentStep = undefined;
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
      checkpoint: (reason: CheckpointReason = 'step-budget') => {
        if (this.live !== entry) return;
        entry.checkpointReason = reason;
        end('checkpoint');
      },
      stop,
    };
  }
}
