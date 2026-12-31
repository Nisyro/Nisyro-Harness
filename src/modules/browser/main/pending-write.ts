const handoffs = new WeakMap<object, number>();
const review = new WeakSet<object>();
export function markHandoff(tab: { contents: object }) {
  handoffs.set(tab.contents, inspectionGeneration(tab) + 1);
  review.add(tab);
}
export function inspectionGeneration(tab: { contents: object }) {
  return handoffs.get(tab.contents) ?? 0;
}
export function needsInspection(tab: object) {
  return review.has(tab);
}
export function requireInspection(tab: object) {
  if (needsInspection(tab))
    throw new Error(
      'HANDOFF_REVIEW_REQUIRED: Call browser_inspect on this tab after the user has resumed access. Check what changed before continuing.',
    );
}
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
  requireInspection(tab);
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
  review.delete(tab);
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
