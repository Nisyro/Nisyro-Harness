import { randomUUID } from 'node:crypto';
import { stageChatMedia } from '../../../core/agent/files/media';
import { emit } from '../../../core/ports';
import { t } from '../../../core/protocol/i18n';
import {
  browserContract,
  commentSelectionSchema,
  commentRectSchema,
  type CommentCommitResult,
  type CommentSelection,
  type CommentStylePatch,
} from '../contract';
import commentOverlay from './comment-overlay.js?raw';
import type { Tab } from './tab';

const COMMENT_WORLD_ID = 1002;

export function commentOverlayCode(request: object) {
  return (
    '(() => {try {return {ok:true, value:(' +
    commentOverlay.replace('export default ', '') +
    ')(' +
    JSON.stringify(request) +
    ')}} catch (error) {return {ok:false,message:String(error && error.message || error).slice(0,500)}}})()'
  );
}

export class TabCommentController {
  private enabled = false;
  private hasSelection = false;
  private editingId?: string;
  private picking = false;

  constructor(private readonly tab: Tab) {
    const wc = tab.contents;
    wc.on('before-mouse-event', (event, mouse) => {
      if (!this.enabled && !this.hasSelection) return;
      if (mouse.type === 'mouseDown' || mouse.type === 'mouseUp') {
        event.preventDefault();
      }
      if (
        mouse.type === 'mouseDown' &&
        mouse.button === 'left' &&
        !this.hasSelection &&
        !this.picking
      ) {
        this.picking = true;
        void this.pickAt(mouse.x, mouse.y).finally(() => {
          this.picking = false;
        });
      }
    });
    wc.on('before-input-event', (event, input) => {
      if (
        (!this.enabled && !this.hasSelection) ||
        input.type !== 'keyDown' ||
        input.key !== 'Escape'
      )
        return;
      event.preventDefault();
      if (this.hasSelection) {
        void this.clear(true);
        emit(browserContract, 'commentDismissed', { id: this.tab.id, exitMode: false });
      } else {
        void this.setEnabled(false);
        emit(browserContract, 'commentDismissed', { id: this.tab.id, exitMode: true });
      }
    });
    wc.on('did-start-navigation', (_event, _url, inPlace, main) => {
      if (!main || inPlace || !this.hasSelection) return;
      this.hasSelection = false;
      emit(browserContract, 'commentDismissed', { id: this.tab.id, exitMode: false });
    });
    wc.on('did-finish-load', () => {
      if (this.enabled) void this.run({ action: 'enable' }).catch(() => undefined);
    });
  }

  private async run(request: object): Promise<unknown> {
    if (this.tab.contents.isDestroyed()) return null;
    const raw: unknown = await this.tab.contents.executeJavaScriptInIsolatedWorld(
      COMMENT_WORLD_ID,
      [{ code: commentOverlayCode(request) }],
    );
    if (!raw || typeof raw !== 'object') return null;
    const envelope = raw as { ok?: boolean; value?: unknown; message?: string };
    if (!envelope.ok) throw new Error(envelope.message || 'Comment overlay failed');
    return envelope.value;
  }

  private parseSelection(raw: unknown): CommentSelection | null {
    if (!raw) return null;
    const parsed = commentSelectionSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }

  async setEnabled(enabled: boolean): Promise<void> {
    this.enabled = enabled;
    if (!enabled) this.hasSelection = false;
    await this.run({ action: enabled ? 'enable' : 'disable', revert: !enabled }).catch(
      () => undefined,
    );
  }

  private async pickAt(x: number, y: number): Promise<void> {
    const zoom = this.tab.contents.isDestroyed() ? 1 : this.tab.contents.getZoomFactor();
    const raw = await this.run({
      action: 'pick',
      x,
      y,
      zoom,
      selectionId: randomUUID(),
    }).catch(() => null);
    const selection = this.parseSelection(raw);
    if (!selection || !this.enabled) return;
    this.editingId = selection.commentId;
    this.hasSelection = true;
    emit(browserContract, 'commentPicked', { id: this.tab.id, selection });
  }

  async selectedRect() {
    const wc = this.tab.contents;
    if (!this.hasSelection || wc.isDestroyed()) return null;
    const raw: unknown = await wc
      .executeJavaScriptInIsolatedWorld(COMMENT_WORLD_ID, [
        {
          code: '(() => {const el=window.__nisyroComment?.pickedEl;if(!el?.isConnected)return null;const {x,y,width,height}=el.getBoundingClientRect();return {x,y,width,height}})()',
        },
      ])
      .catch(() => null);
    const parsed = commentRectSchema.safeParse(raw);
    if (!parsed.success || wc.isDestroyed()) return null;
    const scale = wc.getZoomFactor();
    const { x, y, width, height } = parsed.data;
    return { x: x * scale, y: y * scale, width: width * scale, height: height * scale };
  }

  async selectAncestor(index: number): Promise<CommentSelection | null> {
    const zoom = this.tab.contents.isDestroyed() ? 1 : this.tab.contents.getZoomFactor();
    const selection = this.parseSelection(
      await this.run({ action: 'selectAncestor', index, zoom }),
    );
    if (selection) this.editingId = selection.commentId;
    return selection;
  }

  async applyStyle(patch: CommentStylePatch): Promise<CommentSelection | null> {
    const zoom = this.tab.contents.isDestroyed() ? 1 : this.tab.contents.getZoomFactor();
    const raw = await this.run({ action: 'applyStyle', patch, zoom });
    return this.parseSelection(raw);
  }

  async clear(revert: boolean): Promise<void> {
    this.hasSelection = false;
    await this.run({ action: 'clear', revert }).catch(() => undefined);
  }

  async commit(
    commentId: string | undefined,
    commentText: string,
    keepStyles: boolean,
  ): Promise<CommentCommitResult | null> {
    const wc = this.tab.contents;
    if (wc.isDestroyed()) return null;
    const zoom = wc.getZoomFactor();
    const raw = await this.run({ action: 'inspect', zoom });
    const selection = this.parseSelection(raw);
    if (!selection) return null;
    const resolvedId = commentId || selection.commentId || randomUUID();
    let image: CommentCommitResult['image'];
    try {
      await this.run({ action: 'captureSelection', active: true });
      const viewBounds = this.tab.view.getBounds();
      const rect = selection.rect;
      const pad = Math.round(Math.max(40, Math.min(96, Math.max(rect.width, rect.height) * 0.2)));
      const x = Math.max(0, Math.floor(rect.x - pad));
      const y = Math.max(0, Math.floor(rect.y - pad));
      const width = Math.min(viewBounds.width, Math.ceil(rect.x + rect.width + pad)) - x;
      const height = Math.min(viewBounds.height, Math.ceil(rect.y + rect.height + pad)) - y;
      if (width >= 4 && height >= 4) {
        const captured = await wc.capturePage(
          { x, y, width, height },
          { stayAwake: true, stayHidden: true },
        );
        if (!captured.isEmpty()) {
          image = stageChatMedia(t('browser.comment_image_name'), captured.toPNG());
        }
      }
    } catch {
      image = undefined;
    } finally {
      await this.run({ action: 'captureSelection', active: false }).catch(() => undefined);
    }
    this.hasSelection = false;
    if (keepStyles) {
      await this.run({
        action: 'commitCurrent',
        commentId: resolvedId,
        commentText,
        zoom,
      }).catch(() => undefined);
    } else {
      await this.clear(true);
    }
    return {
      commentId: resolvedId,
      selection: { ...selection, commentId: resolvedId, initialComment: commentText },
      image,
    };
  }

  async openSaved(commentId: string): Promise<CommentSelection | null> {
    const zoom = this.tab.contents.isDestroyed() ? 1 : this.tab.contents.getZoomFactor();
    const raw = await this.run({
      action: 'openSaved',
      commentId,
      zoom,
      selectionId: randomUUID(),
    }).catch(() => null);
    const selection = this.parseSelection(raw);
    if (!selection) return null;
    this.editingId = selection.commentId;
    this.hasSelection = true;
    emit(browserContract, 'commentPicked', { id: this.tab.id, selection });
    return selection;
  }

  async removeSaved(commentId: string, revert: boolean): Promise<void> {
    if (this.editingId === commentId) this.hasSelection = false;
    await this.run({ action: 'removeSaved', commentId, revert }).catch(() => undefined);
    emit(browserContract, 'commentRemoved', { id: this.tab.id, commentId });
  }

  async hoverSaved(commentId: string | null): Promise<void> {
    await this.run({ action: 'hoverSaved', commentId }).catch(() => undefined);
  }

  async clearAllSaved(): Promise<void> {
    await this.run({ action: 'clearSavedMarkers' }).catch(() => undefined);
  }

  dispose() {
    this.enabled = false;
    this.hasSelection = false;
  }
}
