import type { WebContents, WebFrameMain } from 'electron';
import { randomUUID } from 'node:crypto';
import type { PageDialog } from '../contract';

type Request = { frame: WebFrameMain; dialogType: string; messageText: string };
type Answer = (accept: boolean, text: string) => void;
type DialogSource = {
  listenerCount(event: string): number;
  removeAllListeners(event: string): void;
  on(event: '-run-dialog', listener: (request: Request, answer: Answer) => void): void;
  on(event: '-cancel-dialogs', listener: () => void): void;
};
export class PageDialogs {
  private pending?: { info: PageDialog; answer: Answer; inspected: boolean };
  private recent: number[] = [];
  constructor(
    wc: WebContents,
    private update: () => void,
    private opened: () => void,
  ) {
    const source = wc as WebContents & DialogSource;
    if (source.listenerCount('-run-dialog') !== 1) return;
    source.removeAllListeners('-run-dialog');
    source.on('-run-dialog', ({ frame, dialogType, messageText }, answer) => {
      const now = Date.now();
      this.recent = this.recent.filter((t) => now - t < 10000);
      if (
        this.pending ||
        this.recent.length >= 4 ||
        !frame ||
        frame !== wc.mainFrame ||
        (dialogType !== 'alert' && dialogType !== 'confirm')
      ) {
        answer(false, '');
        return;
      }
      this.recent.push(now);
      const info: PageDialog = {
        dialogId: randomUUID(),
        type: dialogType,
        origin: frame.origin,
        message: messageText.slice(0, 2000),
      };
      this.pending = { info, answer, inspected: false };
      this.update();
      this.opened();
    });
    source.on('-cancel-dialogs', () => this.dismiss());
    wc.on('render-process-gone', () => this.dismiss());
  }
  get current() {
    return this.pending?.info;
  }
  inspect() {
    if (this.pending) this.pending.inspected = true;
    return this.current;
  }
  respond(id: string, accept: boolean, model = false) {
    const current = this.pending;
    if (!current || current.info.dialogId !== id)
      throw new Error('Dialog changed. Inspect with browser_dialogs.');
    if (model && accept && !current.inspected)
      throw new Error('Read browser_dialogs before accepting a page dialog.');
    this.pending = undefined;
    current.answer(accept, '');
    this.update();
  }
  dismiss() {
    if (this.pending) this.respond(this.pending.info.dialogId, false);
  }
}
