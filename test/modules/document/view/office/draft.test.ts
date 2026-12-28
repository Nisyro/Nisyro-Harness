// @vitest-environment jsdom
import { strToU8, unzipSync, strFromU8, zipSync } from 'fflate';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OfficeDraft } from '../../../../../src/modules/document/view/office/draft';
import {
  hasPendingOffice,
  officeDrafts,
  saveOfficeDrafts,
} from '../../../../../src/modules/document/view/office/registry';
import { word } from '../../../../../src/modules/document/view/office/xml';

const { readOffice, saveOffice } = vi.hoisted(() => ({
  readOffice: vi.fn(),
  saveOffice: vi.fn(),
}));

vi.mock('../../../../../src/modules/document/view/client', () => ({
  documentClient: { readOffice, saveOffice },
}));

function docxBytes(...texts: string[]) {
  const body = texts.map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join('');
  return zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'word/document.xml': strToU8(
      `<w:document xmlns:w="${word}"><w:body>${body}</w:body></w:document>`,
    ),
  });
}

function attachMockSave(draft: OfficeDraft, getBytes: () => Uint8Array) {
  let dirty = false;
  draft.changed = (next) => {
    dirty = next;
    if (next) {
      draft.store.setState({ dirty: true, merged: false });
      draft.schedule();
    }
  };
  vi.spyOn(draft.controller, 'snapshot').mockImplementation(() => ({
    rev: 0,
    kind: 'docx',
    loading: false,
    editing: true,
    canEdit: true,
    dirty,
    saving: false,
    canUndo: false,
    canRedo: false,
    zoom: null,
    page: null,
    outline: null,
    status: '',
    format: null,
    pointing: false,
  }));
  vi.spyOn(draft.controller, 'save').mockImplementation(async () => {
    dirty = false;
    await draft.capture(new Blob([new Uint8Array(getBytes())]));
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  readOffice.mockResolvedValue({ revision: 'r1', bytes: docxBytes('A', 'B') });
  saveOffice.mockResolvedValue('r2');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  officeDrafts.clear();
});

it('debounces autosave, sets OOXML mime type and releases on unmount', async () => {
  const draft = new OfficeDraft('doc-1', 'docx');
  attachMockSave(draft, () => docxBytes('edited', 'B'));
  const detach = draft.attach(document.createElement('div'))!;
  await draft.refresh();
  expect(draft.store.getState().source?.type).toBe(
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );
  draft.changed(true);
  expect(hasPendingOffice()).toBe(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(saveOffice).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(400);
  expect(saveOffice).toHaveBeenCalledOnce();
  expect(hasPendingOffice()).toBe(false);
  detach();
  await Promise.resolve();
  await Promise.resolve();
  expect(officeDrafts.size).toBe(0);
});

it('merges independent concurrent disk edits and reloads with merged flag', async () => {
  const draft = new OfficeDraft('doc-2', 'docx');
  attachMockSave(draft, () => docxBytes('mine', 'B'));
  await draft.refresh();
  draft.changed(true);
  saveOffice.mockResolvedValueOnce(null);
  readOffice.mockResolvedValueOnce({ revision: 'r-disk', bytes: docxBytes('A', 'disk') });
  expect(await draft.save()).toBe(true);
  expect(saveOffice).toHaveBeenCalledTimes(2);
  const saved = saveOffice.mock.lastCall![0];
  expect(saved.revision).toBe('r-disk');
  const xml = strFromU8(unzipSync(saved.bytes)['word/document.xml']!);
  expect(xml).toContain('<w:t>mine</w:t>');
  expect(xml).toContain('<w:t>disk</w:t>');
  expect(draft.store.getState().merged).toBe(true);
});

it('holds conflicting edits until user keeps local or discards to disk', async () => {
  const draft = new OfficeDraft('doc-3', 'docx');
  attachMockSave(draft, () => docxBytes('mine', 'B'));
  await draft.refresh();
  draft.changed(true);
  saveOffice.mockResolvedValueOnce(null);
  readOffice.mockResolvedValueOnce({ revision: 'r-conflict', bytes: docxBytes('theirs', 'B') });
  expect(await draft.save()).toBe(false);
  expect(draft.store.getState().incoming?.revision).toBe('r-conflict');
  expect(await draft.save()).toBe(false);
  draft.keep();
  await vi.runAllTimersAsync();
  expect(saveOffice.mock.lastCall![0].revision).toBe('r-conflict');
  expect(draft.store.getState().incoming).toBeUndefined();
});

it('discards local changes back to incoming disk snapshot', async () => {
  const draft = new OfficeDraft('doc-4', 'docx');
  attachMockSave(draft, () => docxBytes('mine', 'B'));
  await draft.refresh();
  draft.changed(true);
  saveOffice.mockResolvedValueOnce(null);
  readOffice.mockResolvedValueOnce({ revision: 'r-disk', bytes: docxBytes('theirs', 'B') });
  expect(await draft.save()).toBe(false);
  draft.discard();
  expect(draft.pending()).toBe(false);
  expect(draft.store.getState().incoming).toBeUndefined();
  const reloaded = new Uint8Array(await draft.store.getState().source!.arrayBuffer());
  expect(strFromU8(unzipSync(reloaded)['word/document.xml']!)).toContain('<w:t>theirs</w:t>');
});

it('retains failed drafts after unmount and retries via registry', async () => {
  const draft = new OfficeDraft('doc-5', 'docx');
  attachMockSave(draft, () => docxBytes('retry', 'B'));
  const detach = draft.attach(document.createElement('div'))!;
  await draft.refresh();
  saveOffice.mockRejectedValueOnce(new Error('disk full')).mockResolvedValueOnce('r2');
  draft.changed(true);
  expect(await draft.save()).toBe(false);
  expect(draft.store.getState().error).toBe('disk full');
  detach();
  await Promise.resolve();
  expect(officeDrafts.get('doc-5')).toBe(draft);
  expect(await saveOfficeDrafts()).toBe(true);
  expect(draft.pending()).toBe(false);
});
