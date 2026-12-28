import { createStore } from 'zustand/vanilla';
import { createViewerController } from '@p10node/office-engine';
import { errorMessage } from '../../../../core/protocol/contract';
import { t } from '../../../../core/protocol/i18n';
import type { OfficeDocumentFormat } from '../../contract';
import { documentClient } from '../client';
import { officeDrafts } from './registry';
import { openPackage } from './package';
import { reconcile } from './reconcile';

const officeMime: Record<OfficeDocumentFormat, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

type Snapshot = { bytes: Uint8Array; revision: string };
type State = {
  source?: Blob;
  incoming?: Snapshot;
  dirty: boolean;
  saving: boolean;
  error?: string;
  merged?: boolean;
};

export class OfficeDraft {
  readonly store = createStore<State>(() => ({ dirty: false, saving: false }));
  readonly controller = createViewerController();
  private disk?: Snapshot;
  private task?: Promise<boolean>;
  private load = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private users = 0;
  private staging?: Blob;
  private reload?: Snapshot;
  private captured = false;

  constructor(
    readonly id: string,
    readonly format: OfficeDocumentFormat,
  ) {}

  pending = () => {
    const { saving, incoming, dirty } = this.store.getState();
    return !!(saving || incoming || dirty);
  };

  attach = (node: HTMLElement | null) => {
    if (!node) return;
    this.users++;
    officeDrafts.set(this.id, this);
    return () => {
      this.users--;
      if (!this.users) void this.save().then(() => this.release());
    };
  };

  private release() {
    if (this.users || this.pending() || officeDrafts.get(this.id) !== this) return;
    clearTimeout(this.timer);
    officeDrafts.delete(this.id);
  }

  private reset(snapshot: Snapshot, merged = false) {
    clearTimeout(this.timer);
    this.disk = snapshot;
    this.staging = undefined;
    this.reload = undefined;
    this.store.setState({
      source: new Blob([new Uint8Array(snapshot.bytes)], { type: officeMime[this.format] }),
      incoming: undefined,
      dirty: false,
      error: undefined,
      merged,
    });
  }

  private async read() {
    const snapshot = await documentClient.readOffice({ id: this.id, format: this.format });
    if (snapshot.revision === this.disk?.revision) return;
    openPackage(snapshot.bytes, this.format);
    return snapshot;
  }

  refresh = async () => {
    const request = ++this.load;
    if (this.task) await this.task;
    const start = this.disk;
    const snapshot = await this.read();
    if (snapshot && request === this.load && !this.task && this.disk === start) {
      if (this.pending()) {
        if (this.store.getState().incoming) this.store.setState({ incoming: snapshot });
        else await this.save();
      } else {
        this.reset(snapshot);
      }
    }
    return true;
  };

  changed = (dirty: boolean) => {
    if (!dirty) return;
    this.store.setState({ dirty: true, merged: false });
    this.schedule();
  };

  schedule = () => {
    clearTimeout(this.timer);
    if (this.store.getState().dirty) this.timer = setTimeout(() => void this.save(), 850);
  };

  currentBytes = () => this.disk?.bytes;

  transform = async (mutate: (bytes: Uint8Array) => Uint8Array): Promise<boolean> => {
    if (this.store.getState().incoming) return false;
    const saved = await this.save();
    if (!saved || !this.disk) return false;
    this.store.setState({ saving: true, error: undefined });
    try {
      const next = new Uint8Array(mutate(this.disk.bytes));
      const revision = await documentClient.saveOffice({
        id: this.id,
        format: this.format,
        revision: this.disk.revision,
        bytes: next,
      });
      if (!revision) {
        this.fail(new Error(t('workspace.the_file_has_been')));
        return false;
      }
      this.reset({ bytes: next, revision });
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    } finally {
      this.store.setState({ saving: false });
      this.release();
    }
  };

  fail = (error: unknown) => this.store.setState({ error: errorMessage(error) });

  capture = async (blob: Blob) => {
    this.captured = true;
    this.staging = blob;
    if (!this.task) await this.save();
  };

  discard = () => {
    const snapshot = this.store.getState().incoming ?? this.disk;
    if (snapshot && !this.task) this.reset(snapshot);
  };

  keep = () => {
    const { incoming } = this.store.getState();
    if (!incoming || this.task) return;
    this.disk = incoming;
    this.store.setState({ incoming: undefined });
    void this.save();
  };

  save = (): Promise<boolean> => {
    clearTimeout(this.timer);
    if (this.task) return this.task;
    if (this.store.getState().incoming) return Promise.resolve(false);
    if (!this.pending() && !this.staging) return Promise.resolve(true);
    this.store.setState({ saving: true, error: undefined });
    this.task = Promise.resolve()
      .then(() => this.write())
      .catch((error: unknown) => {
        this.fail(error);
        return false;
      })
      .finally(() => {
        this.task = undefined;
        this.store.setState({ saving: false });
        this.release();
      });
    return this.task;
  };

  private async write() {
    for (let tries = 0; tries < 4; tries++) {
      if (!this.disk) return false;
      if (!this.staging || this.controller.snapshot().dirty) {
        this.captured = false;
        await this.controller.save();
        if (!this.captured && !this.staging) throw new Error(t('document.office_pending'));
      }
      const blob = this.staging;
      if (!blob) return false;
      if (blob.size > 32 * 1024 * 1024) throw new Error(t('document.office_limit'));
      let bytes = new Uint8Array(await blob.arrayBuffer());
      const local = bytes;
      let expected = this.disk.revision;
      for (let attempt = 0; attempt < 3; attempt++) {
        const revision = await documentClient.saveOffice({
          id: this.id,
          format: this.format,
          revision: expected,
          bytes,
        });
        if (revision) {
          this.disk = { bytes, revision };
          if (bytes !== local) this.reload = this.disk;
          if (this.staging === blob) this.staging = undefined;
          break;
        }
        const incoming = await this.read();
        if (!incoming) continue;
        const merged = reconcile(this.format, this.disk.bytes, local, incoming.bytes);
        if (!merged) {
          this.store.setState({ incoming, dirty: true });
          return false;
        }
        expected = incoming.revision;
        bytes = merged;
      }
      if (this.staging === blob) throw new Error(t('workspace.the_file_has_been'));
      if (this.staging || this.controller.snapshot().dirty) continue;
      if (this.reload) this.reset(this.reload, true);
      else this.store.setState({ dirty: false });
      return true;
    }
    this.schedule();
    return false;
  }
}
