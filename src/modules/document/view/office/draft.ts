import { createStore } from 'zustand/vanilla';
import { errorMessage } from '../../../../core/protocol/contract';
import { t } from '../../../../core/protocol/i18n';
import type { OfficeDocumentFormat } from '../../contract';
import { documentClient } from '../client';
import { mergeChanges, same, type Conflict } from './merge';
import { buildPackage, lookup, openPackage, orderKey, type OfficePackage } from './package';
import { officeDrafts } from './registry';
import { appendSection } from './append';
import type { Changes, Field } from './xml';

interface Snapshot {
  file: OfficePackage;
  revision: string;
  bytes: Uint8Array;
}
interface Frame {
  base: OfficePackage;
  changes: Changes;
}
interface State {
  base?: OfficePackage;
  savedBase?: OfficePackage;
  changes: Changes;
  saved: Changes;
  undo: Frame[];
  redo: Frame[];
  preview?: { bytes: Uint8Array; version: number };
  incoming?: Snapshot & { conflicts: Conflict[]; changes: Changes };
  saving: boolean;
  error?: string;
  merged?: boolean;
}
const empty = (): Changes => new Map();
export class OfficeDraft {
  readonly store = createStore<State>(() => ({
    changes: empty(),
    saved: empty(),
    undo: [],
    redo: [],
    saving: false,
  }));
  private revision = '';
  private task?: Promise<boolean>;
  private load = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private previewTimer?: ReturnType<typeof setTimeout>;
  private prepared?: { changes: Changes; bytes: Uint8Array<ArrayBuffer> };
  private users = 0;
  private last?: { key: string; at: number };

  constructor(
    readonly id: string,
    readonly format: OfficeDocumentFormat,
  ) {}
  pending = () => {
    const state = this.store.getState();
    return !!(state.saving || state.incoming || (state.base && state.changes !== state.saved));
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
    clearTimeout(this.previewTimer);
    clearTimeout(this.timer);
    officeDrafts.delete(this.id);
  }
  private publish(bytes: Uint8Array) {
    this.store.setState((s) => ({ preview: { bytes, version: (s.preview?.version ?? 0) + 1 } }));
  }
  private reset(snapshot: Snapshot, changes = empty()) {
    this.revision = snapshot.revision;
    this.last = undefined;
    this.prepared = undefined;
    clearTimeout(this.previewTimer);
    clearTimeout(this.timer);
    this.store.setState({
      base: snapshot.file,
      savedBase: snapshot.file,
      saved: changes.size ? empty() : changes,
      merged: changes.size > 0,
      changes,
      incoming: undefined,
      error: undefined,
      undo: [],
      redo: [],
    });
    if (changes.size) this.schedule();
    else this.publish(snapshot.bytes);
  }
  private async read() {
    const { bytes, revision } = await documentClient.readOffice({
      id: this.id,
      format: this.format,
    });
    if (revision === this.revision) return;
    return { file: openPackage(bytes, this.format), revision, bytes };
  }
  private receive(snapshot: Snapshot) {
    const { base, changes, saved, savedBase } = this.store.getState();
    if (!base || saved === changes) {
      this.reset(snapshot);
      return;
    }
    if (base !== savedBase) {
      clearTimeout(this.timer);
      const mine = { text: [...changes.values()].map((field) => field.text).join('\n') };
      this.store.setState({
        incoming: {
          ...snapshot,
          changes: empty(),
          conflicts: [{ key: t('document.office_structure'), mine, canKeep: false }],
        },
        error: undefined,
      });
      return;
    }
    const merged = mergeChanges(base, saved, changes, snapshot.file);
    if (!merged.conflicts.length) {
      this.reset(snapshot, merged.changes);
      return;
    }
    clearTimeout(this.timer);
    this.store.setState({ incoming: { ...snapshot, ...merged }, error: undefined });
  }
  refresh = async () => {
    const request = ++this.load;
    if (this.task) await this.task;
    const start = this.revision;
    const snapshot = await this.read();
    if (request === this.load && !this.task && this.revision === start && snapshot)
      this.receive(snapshot);
    return true;
  };
  resolve = (keep: boolean) => {
    const { incoming } = this.store.getState();
    if (!incoming) return;
    const [first, ...conflicts] = incoming.conflicts;
    if (!first || (keep && !first.canKeep)) return;
    const changes = new Map(incoming.changes);
    if (keep) changes.set(first.key, first.mine);
    if (conflicts.length) this.store.setState({ incoming: { ...incoming, changes, conflicts } });
    else this.reset(incoming, changes);
  };
  discard = () => {
    const { incoming, savedBase, saved, saving } = this.store.getState();
    if (incoming) {
      this.reset(incoming);
      return;
    }
    if (saving || !savedBase) return;
    clearTimeout(this.timer);
    clearTimeout(this.previewTimer);
    this.last = undefined;
    this.store.setState({
      base: savedBase,
      changes: saved,
      undo: [],
      redo: [],
      error: undefined,
      merged: false,
    });
    this.schedule();
    void this.refresh().catch((error: unknown) =>
      this.store.setState({ error: errorMessage(error) }),
    );
  };
  edit = (patch: Changes) => {
    const { base, changes, undo, incoming } = this.store.getState();
    if (!base || incoming) return;
    const next = new Map(changes);
    let updated = false;
    for (const [key, value] of patch) {
      const old = lookup(base, key);
      if (!old || old.locked || same(changes.get(key) ?? old, value)) continue;
      if (same(value, old)) next.delete(key);
      else next.set(key, value);
      updated = true;
    }
    if (!updated) return;
    const key = patch.size === 1 ? Array.from(patch.keys())[0] : undefined;
    const at = Date.now();
    const group = key && this.last?.key === key && at - this.last.at < 650;
    this.last = key ? { key, at } : undefined;
    this.store.setState({
      changes: next,
      merged: false,
      undo: group ? undo : [...undo.slice(-49), { base, changes }],
      redo: [],
      error: undefined,
    });
    this.schedule();
  };
  change = (key: string, value: Partial<Field>) => {
    const { base, changes } = this.store.getState();
    const field = changes.get(key) ?? (base && lookup(base, key));
    if (field) this.edit(new Map([[key, { ...field, ...value }]]));
  };
  append = (source: string) => {
    const { base, changes, undo, incoming } = this.store.getState();
    if (!base || incoming) return;
    try {
      const next = appendSection(base, source);
      const path = next.sections.at(-1)!.path;
      const fields = new Map(changes);
      const order = fields.get(orderKey);
      if (order) fields.set(orderKey, { text: order.text + '\n' + path });
      this.last = undefined;
      this.store.setState({
        base: next,
        changes: fields,
        undo: [...undo.slice(-49), { base, changes }],
        redo: [],
        merged: false,
        error: undefined,
      });
      this.schedule();
      return path;
    } catch (error) {
      this.store.setState({ error: errorMessage(error) });
    }
  };
  history = (direction: 'undo' | 'redo') => {
    const state = this.store.getState();
    const next = state[direction].at(-1);
    if (!next || state.incoming || !state.base) return;
    const current = { base: state.base, changes: state.changes };
    this.last = undefined;
    this.store.setState({
      ...next,
      error: undefined,
      undo: direction === 'undo' ? state.undo.slice(0, -1) : [...state.undo, current],
      redo: direction === 'redo' ? state.redo.slice(0, -1) : [...state.redo, current],
    });
    this.schedule();
  };
  private prepare(base: OfficePackage, changes: Changes) {
    if (this.prepared?.changes !== changes) {
      const bytes = new Uint8Array(buildPackage(base, changes));
      if (bytes.length > 32 * 1024 * 1024) throw new Error(t('document.office_limit'));
      this.prepared = { changes, bytes };
      this.publish(bytes);
    }
    return this.prepared.bytes;
  }
  private schedule() {
    clearTimeout(this.previewTimer);
    clearTimeout(this.timer);
    this.previewTimer = setTimeout(() => {
      const { base, changes } = this.store.getState();
      if (!base) return;
      try {
        this.prepare(base, changes);
      } catch (error) {
        this.store.setState({ error: errorMessage(error) });
      }
    }, 180);
    this.timer = setTimeout(() => void this.save(), 850);
  }
  save = (): Promise<boolean> => {
    clearTimeout(this.timer);
    if (this.task) return this.task;
    if (!this.pending()) return Promise.resolve(true);
    if (this.store.getState().incoming) return Promise.resolve(false);
    this.store.setState({ saving: true, error: undefined });
    this.task = Promise.resolve()
      .then(() => this.write())
      .catch((error: unknown) => {
        this.store.setState({ error: errorMessage(error) });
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
    let attempts = 0;
    while (true) {
      const { base, changes, incoming, saved } = this.store.getState();
      if (incoming) return false;
      if (!base || changes === saved) return true;
      const bytes = this.prepare(base, changes);
      const revision = await documentClient.saveOffice({
        id: this.id,
        format: this.format,
        revision: this.revision,
        bytes,
      });
      if (revision) {
        this.revision = revision;
        this.store.setState({ saved: changes, savedBase: base });
        attempts = 0;
      } else {
        if (++attempts > 2) throw new Error(t('workspace.the_file_has_been'));
        const disk = await this.read();
        if (disk) this.receive(disk);
      }
    }
  }
}
