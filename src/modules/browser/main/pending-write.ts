type ProgramStep = { programId: string; index: number };
type Write = { action: string; revision: number; step?: ProgramStep };
const pending = new WeakMap<object, Write>();
export function unverifiedWrite(tab: object) {
  const entry = pending.get(tab);
  return (
    entry && {
      ...entry,
      next: 'Call browser_inspect on this tab and verify the outcome before considering further input.',
    }
  );
}
export function requireVerified(tab: object) {
  const entry = pending.get(tab);
  if (entry)
    throw new Error(
      'UNVERIFIED_WRITE_RETRY: The previous ' +
        entry.action +
        ' may already have taken effect. Use browser_inspect on this tab and check the outcome before further input.',
    );
}
export function beginWrite(tab: { revision: number }, action: string, step?: ProgramStep) {
  requireVerified(tab);
  const entry = { action, revision: tab.revision, ...(step ? { step: { ...step } } : {}) };
  return {
    dispatched: () => {
      pending.set(tab, entry);
    },
    complete: () => {
      if (pending.get(tab) === entry) pending.delete(tab);
    },
  };
}
export function inspectedWrite(tab: object) {
  const entry = pending.get(tab);
  if (!entry) return {};
  pending.delete(tab);
  return {
    previousWrite: {
      ...entry,
      next: 'Review this page for the previous action. Do not repeat it if already applied or still uncertain.',
    },
  };
}
