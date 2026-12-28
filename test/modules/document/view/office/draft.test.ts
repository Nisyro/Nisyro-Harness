// @vitest-environment jsdom
import { it, expect, vi, afterEach, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { OfficeDraft } from '../../../../../src/modules/document/view/office/draft';
import { word } from '../../../../../src/modules/document/view/office/xml';
import { lookup, openPackage } from '../../../../../src/modules/document/view/office/package';
import {
  officeDrafts,
  saveOfficeDrafts,
  hasPendingOffice,
} from '../../../../../src/modules/document/view/office/registry';

const { readOffice, saveOffice } = vi.hoisted(() => ({ readOffice: vi.fn(), saveOffice: vi.fn() }));
vi.mock('../../../../../src/modules/document/view/client', () => ({
  documentClient: { readOffice, saveOffice },
}));
const key = 'word/document.xml#0';
function disk(revision: string, ...texts: string[]) {
  const body = texts.map((text) => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>').join('');
  return {
    revision,
    bytes: zipSync({
      '[Content_Types].xml': strToU8('<Types/>'),
      'word/document.xml': strToU8(
        '<w:document xmlns:w="' + word + '"><w:body>' + body + '</w:body></w:document>',
      ),
    }),
  };
}
beforeEach(() => {
  vi.useFakeTimers();
  readOffice.mockResolvedValue(disk('one', 'A', 'B'));
  saveOffice.mockResolvedValue('two');
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  officeDrafts.clear();
});
it('previews before autosaving, shares drafts, and can undo after saving', async () => {
  const draft = new OfficeDraft('file', 'docx');
  const close = draft.attach(document.createElement('div'))!;
  await draft.refresh();
  draft.change(key, { text: 'draft' });
  expect(hasPendingOffice()).toBe(true);
  await vi.advanceTimersByTimeAsync(200);
  expect(lookup(openPackage(draft.store.getState().preview!.bytes, 'docx'), key)?.text).toBe(
    'draft',
  );
  expect(saveOffice).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(700);
  expect(saveOffice).toHaveBeenCalledOnce();
  expect(hasPendingOffice()).toBe(false);
  draft.history('undo');
  expect(await saveOfficeDrafts()).toBe(true);
  expect(lookup(openPackage(saveOffice.mock.lastCall![0].bytes, 'docx'), key)?.text).toBe('A');
  draft.history('redo');
  expect(draft.store.getState().changes.get(key)?.text).toBe('draft');
  close();
  await draft.save();
  expect(officeDrafts.size).toBe(0);
});
it('merges independent edits and retries against the latest revision', async () => {
  const draft = new OfficeDraft('id', 'docx');
  await draft.refresh();
  draft.change(key, { text: 'mine' });
  readOffice.mockResolvedValue(disk('model', 'A', 'model'));
  saveOffice.mockResolvedValueOnce(null);
  expect(await draft.save()).toBe(true);
  const { bytes, revision } = saveOffice.mock.lastCall![0];
  expect(revision).toBe('model');
  const result = openPackage(bytes, 'docx');
  expect(lookup(result, key)?.text).toBe('mine');
  expect(lookup(result, 'word/document.xml#1')?.text).toBe('model');
});
it.each([true, false])(
  'holds both sides of a conflicting edit until resolved, keep=%s',
  async (keep) => {
    const draft = new OfficeDraft('id', 'docx');
    await draft.refresh();
    draft.change(key, { text: 'mine' });
    readOffice.mockResolvedValue(disk('model', 'theirs', 'B'));
    await draft.refresh();
    expect(draft.store.getState().incoming?.conflicts[0]).toMatchObject({
      key,
      mine: { text: 'mine' },
      disk: { text: 'theirs' },
      canKeep: true,
    });
    await vi.advanceTimersByTimeAsync(2000);
    expect(await draft.save()).toBe(false);
    expect(saveOffice).not.toHaveBeenCalled();
    draft.resolve(keep);
    expect(await draft.save()).toBe(true);
    expect(saveOffice).toHaveBeenCalledTimes(keep ? 1 : 0);
  },
);
it('undoes and redoes a saved slide addition without replacing other slides', async () => {
  const raw = readFileSync('src/modules/document/main/templates/welcome-pptx.base64', 'utf8');
  readOffice.mockResolvedValue({
    revision: 'deck',
    bytes: new Uint8Array(Buffer.from(raw, 'base64')),
  });
  const draft = new OfficeDraft('id', 'pptx');
  await draft.refresh();
  const original = draft.store.getState().base!;
  draft.append(original.sections[0]!.path);
  const count = async () => {
    expect(await draft.save()).toBe(true);
    return openPackage(saveOffice.mock.lastCall![0].bytes, 'pptx').sections.length;
  };
  expect(await count()).toBe(original.sections.length + 1);
  draft.history('undo');
  expect(await count()).toBe(original.sections.length);
  draft.history('redo');
  expect(await count()).toBe(original.sections.length + 1);
});
it('does not replay edits after paragraph indices shift', async () => {
  const draft = new OfficeDraft('id', 'docx');
  await draft.refresh();
  draft.change(key, { text: 'mine' });
  readOffice.mockResolvedValue(disk('model', 'inserted', 'A', 'B'));
  await draft.refresh();
  draft.resolve(true);
  expect(await draft.save()).toBe(false);
  expect(saveOffice).not.toHaveBeenCalled();
  draft.discard();
  expect(draft.pending()).toBe(false);
});
it('keeps edits typed during a pending save, retains failed drafts after close and retries', async () => {
  const draft = new OfficeDraft('id', 'docx');
  const close = draft.attach(document.createElement('div'))!;
  await draft.refresh();
  let complete!: (id: string) => void;
  saveOffice
    .mockReturnValueOnce(
      new Promise<string>((resolve) => {
        complete = resolve;
      }),
    )
    .mockRejectedValueOnce(new Error('locked'));
  draft.change(key, { text: 'old' });
  const saving = draft.save();
  await Promise.resolve();
  draft.change(key, { text: 'new' });
  close();
  complete('second');
  expect(await saving).toBe(false);
  expect(saveOffice.mock.lastCall![0].revision).toBe('second');
  expect(officeDrafts.get('id')).toBe(draft);
  expect(draft.store.getState().error).toBe('locked');
  expect(await saveOfficeDrafts()).toBe(true);
  expect(lookup(openPackage(saveOffice.mock.lastCall![0].bytes, 'docx'), key)?.text).toBe('new');
  expect(hasPendingOffice()).toBe(false);
});
