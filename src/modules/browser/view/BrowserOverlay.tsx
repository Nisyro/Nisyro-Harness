import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Bounds, CommentRect } from '../contract';
import { client, failure } from './store';
import { commentPosition } from './comment-position';

const chats = new Map<Element, Bounds>();

function prepare(child: Window) {
  const doc = child.document;
  const base = doc.createElement('base');
  base.href = document.baseURI;
  doc.head.append(base);
  const sync = () => {
    const root = doc.documentElement;
    for (const name of root.getAttributeNames())
      if (!document.documentElement.hasAttribute(name)) root.removeAttribute(name);
    for (const attr of document.documentElement.attributes)
      root.setAttribute(attr.name, attr.value);
    root.style.background = 'transparent';
    root.removeAttribute('data-wallpaper');
    doc.body.style.cssText = 'margin:0;overflow:hidden;background:transparent';
  };
  sync();
  for (const style of document.head.querySelectorAll('style,link[rel=stylesheet]'))
    doc.head.append(style.cloneNode(true));
  const theme = new MutationObserver(sync);
  theme.observe(document.documentElement, { attributes: true });
  return () => theme.disconnect();
}

type Props = { children: ReactNode } & (
  | { kind: 'chat'; tab?: never; anchor?: never }
  | { kind: 'comment'; tab: string; anchor: CommentRect }
);

export function BrowserOverlay({ kind, tab, anchor, children }: Props) {
  const [container, setContainer] = useState<HTMLDivElement | null | undefined>();
  const [mount] = useState(() => (marker: HTMLSpanElement | null) => {
    if (!marker) return;
    if (!window.nisyro) {
      setContainer(null);
      return;
    }
    const pane = marker.closest('[role=tabpanel]');
    const host = kind === 'comment' ? marker.parentElement : pane;
    if (!host || !pane) {
      setContainer(null);
      return;
    }
    const id = crypto.randomUUID();
    const child = window.open('about:blank', `nisyro-${kind}-${id}`);
    if (!child) {
      setContainer(null);
      return;
    }
    const stop = prepare(child);
    const root = child.document.createElement('div');
    root.className = 'absolute';
    root.style.overflow = 'visible';
    root.setAttribute('data-prompt-menu-boundary', '');
    child.document.body.append(root);
    let last = '';
    let panel: HTMLElement | null = null;
    let target = anchor;
    let disposed = false;
    function send(bounds: Bounds | null) {
      const key = JSON.stringify(bounds);
      if (key === last) return;
      last = key;
      if (kind === 'chat' && pane) {
        if (bounds) chats.set(pane, bounds);
        else chats.delete(pane);
        pane.dispatchEvent(new Event('browser-chat-size'));
      }
      void client.overlayPlacement({ id, bounds }).catch(failure);
    }
    const measure = () => {
      if (disposed || child.closed) return;
      const rect = host.getBoundingClientRect();
      const next = root.querySelector<HTMLElement>(
        kind === 'chat'
          ? '[data-floating-chat-toggle], [data-floating-chat]:not([data-floating-mode=minimized])'
          : '[data-browser-comment-popover]',
      );
      if (panel !== next) {
        if (panel) resize.unobserve(panel);
        panel = next;
        if (panel) resize.observe(panel);
      }
      if (
        !panel ||
        !rect.width ||
        !rect.height ||
        document.hidden ||
        document.querySelector('[aria-modal=true],[data-slot=dialog-overlay]')
      ) {
        send(null);
        return;
      }
      const style = child.getComputedStyle(panel);
      const radius = Math.min(128, parseFloat(style.borderRadius) || 0);
      if (kind === 'chat') {
        root.style.width = rect.width + 'px';
        root.style.height = rect.height + 'px';
        const { offsetLeft: x, offsetTop: y, offsetWidth: width, offsetHeight: height } = panel;
        root.style.left = -x + 'px';
        root.style.top = -y + 'px';
        send({ x: rect.x + x, y: rect.y + y, width, height, radius });
      } else if (target) {
        const chat = chats.get(pane);
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
        const width = Math.min(20 * rem, Math.max(1, rect.width - 20));
        root.style.width = width + 'px';
        const content = panel.children[1];
        const height =
          panel.offsetHeight +
          Math.max(0, panel.scrollHeight - panel.clientHeight) +
          (panel.children.length === 3 && content
            ? content.scrollHeight - content.clientHeight
            : 0);
        const box = commentPosition(
          target,
          rect.width,
          rect.height,
          width,
          Math.min(height, rem * 31),
          chat && { ...chat, x: chat.x - rect.x, y: chat.y - rect.y },
        );
        root.style.height = box.height + 'px';
        send({ ...box, x: rect.x + box.x, y: rect.y + box.y, radius });
      }
    };
    const resize = new ResizeObserver(measure);
    resize.observe(host);
    const changes = new MutationObserver(measure);
    changes.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-floating-mode', 'class', 'aria-expanded'],
    });
    const shell = new MutationObserver(measure);
    shell.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-modal', 'style', 'hidden'],
    });
    pane.addEventListener('browser-chat-size', measure);
    document.addEventListener('visibilitychange', measure);
    let pending = false;
    const timer =
      tab &&
      setInterval(() => {
        if (pending || document.hidden) return;
        pending = true;
        void client
          .commentRect(tab)
          .then((rect) => {
            if (rect && !disposed) {
              target = rect;
              measure();
            }
          })
          .catch(() => undefined)
          .finally(() => {
            pending = false;
          });
      }, 125);
    setContainer(root);
    return () => {
      disposed = true;
      if (timer) clearInterval(timer);
      stop();
      changes.disconnect();
      shell.disconnect();
      resize.disconnect();
      pane.removeEventListener('browser-chat-size', measure);
      document.removeEventListener('visibilitychange', measure);
      if (kind === 'chat') chats.delete(pane);
      if (!child.closed) child.close();
    };
  });
  return (
    <>
      <span hidden ref={mount} />
      {container ? createPortal(children, container) : container === null ? children : null}
    </>
  );
}
