import type { OfficeDraft } from './draft';

export const officeDrafts = new Map<string, OfficeDraft>();
export function hasPendingOffice() {
  return [...officeDrafts.values()].some((draft) => draft.pending());
}
export async function saveOfficeDrafts(matches: (id: string) => boolean = () => true) {
  for (const [id, draft] of officeDrafts) {
    if (matches(id) && !(await draft.save())) return false;
  }
  return true;
}
