import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { OverlayBounds, CommentRect } from '../contract';
import { client, failure } from './store';
import { commentPosition } from './comment-position';

const chats = new Map<Element, OverlayBounds>();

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
    root.style.overflow = 'clip';
    doc.body.style.cssText = 'margin:0;overflow:clip;background:transparent';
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
    const pane = marker.closest<HTMLElement>('[role=tabpanel]');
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
    let previewNode: HTMLElement | null = null;
    let composer: HTMLElement | null = null;
    const setInset = (value: number) => {
      const inset = value > 0 ? Math.ceil(value) + 'px' : '';
      if (pane.style.getPropertyValue('--browser-chat-inset') !== inset)
        pane.style.setProperty('--browser-chat-inset', inset);
    };
    let target = anchor;
    let manual: Pick<CommentRect, 'x' | 'y'> | undefined;
    let position = { x: 0, y: 0 };
    let disposed = false;
    function send(bounds: OverlayBounds | null) {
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
      if (kind === 'chat') {
        const nextComposer = panel?.querySelector<HTMLElement>('[data-floating-composer]') ?? null;
        if (composer !== nextComposer) {
          if (composer) resize.unobserve(composer);
          composer = nextComposer;
          if (composer) resize.observe(composer);
        }
        if (!panel || panel.hasAttribute('data-floating-chat-toggle')) setInset(0);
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
        if (!panel.hasAttribute('data-floating-chat-toggle')) {
          const header = panel.querySelector('header');
          const history =
            panel.dataset.floatingMode === 'expanded' && header && composer
              ? Math.max(
                  0,
                  composer.getBoundingClientRect().top - header.getBoundingClientRect().bottom,
                )
              : 0;
          setInset(rect.height - y - history);
        }
        const blur =
          style.backdropFilter === 'none'
            ? 0
            : parseFloat(getComputedStyle(pane).getPropertyValue('--glass-blur'));
        const pad = 16;
        let left = Math.max(0, x - pad),
          top = Math.max(0, y - pad);
        let right = Math.min(rect.width, x + width + pad);
        const bottom = Math.min(rect.height, y + height + pad);
        const openMenu = panel.querySelector<HTMLElement>(
          'header [aria-haspopup=menu][aria-expanded=true]',
        );
        if (openMenu) {
          const menu = child.document.querySelector<HTMLElement>('[role=menu]');
          const space = menu ? Math.max(menu.scrollHeight, menu.offsetHeight) : 0;
          top = Math.max(0, y - space - 2 * pad);
        }
        const preview = root.querySelector<HTMLElement>('[data-comment-preview]');
        if (preview !== previewNode) {
          if (previewNode) resize.unobserve(previewNode);
          previewNode = preview;
          if (preview) resize.observe(preview);
        }
        const trigger = root.querySelector<HTMLElement>('[data-comment-trigger]');
        if (preview && trigger) {
          const origin = root.getBoundingClientRect();
          const card = trigger.getBoundingClientRect();
          preview.style.maxWidth = rect.width + 'px';
          preview.style.maxHeight = Math.min(320, Math.max(1, card.top - origin.top - 12)) + 'px';
          const px = Math.max(
            0,
            Math.min(rect.width - preview.offsetWidth, card.left - origin.left),
          );
          const py = card.top - origin.top - preview.offsetHeight - 6;
          preview.style.left = px + 'px';
          preview.style.top = py + 'px';
          left = Math.max(0, Math.min(left, px - pad));
          right = Math.min(rect.width, Math.max(right, px + preview.offsetWidth + pad));
          top = Math.max(0, Math.min(top, py - pad));
        }
        root.style.left = -left + 'px';
        root.style.top = -top + 'px';
        send({
          x: rect.x + left,
          y: rect.y + top,
          width: Math.max(1, right - left),
          height: Math.max(1, bottom - top),
          backdrop:
            blur > 0 ? { x: rect.x + x, y: rect.y + y, width, height, radius, blur } : undefined,
          radius:
            preview || openMenu
              ? 0
              : Math.min(128, radius + Math.max(0, Math.min(pad, bottom - y - height))),
        });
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
          manual,
        );
        position = { x: box.x, y: box.y };
        root.style.height = box.height + 'px';
        const menu = root.querySelector<HTMLElement>('[data-comment-menu]');
        const trigger = root.querySelector<HTMLElement>('[role=combobox][aria-expanded=true]');
        let left = box.x,
          right = box.x + box.width;
        if (menu && trigger) {
          const anchorRect = trigger.getBoundingClientRect();
          const origin = root.getBoundingClientRect();
          const gap = rem / 4;
          const top = anchorRect.top - origin.top;
          const below = top + anchorRect.height + gap;
          const w = Math.min(
            rect.width - 2 * gap,
            menu.dataset.commentMenu === 'tree' ? rem * 28.5 : anchorRect.width,
          );
          const x = Math.max(
            gap,
            Math.min(rect.width - gap - w, box.x + anchorRect.left - origin.left),
          );
          const available = box.height - below - gap;
          const up = available < menu.scrollHeight && top > available;
          menu.style.maxHeight = Math.max(1, up ? top - 2 * gap : available) + 'px';
          menu.style.width = w + 'px';
          menu.style.top = (up ? top - gap - menu.offsetHeight : below) + 'px';
          menu.style.left = x - box.x + 'px';
          if (!menu.dataset.positioned) {
            const current = menu.querySelector<HTMLElement>('[aria-selected=true]');
            if (current)
              menu.scrollTop = Math.max(
                0,
                current.offsetTop + current.offsetHeight - menu.clientHeight + gap,
              );
            menu.dataset.positioned = 'true';
          }
          left = Math.max(0, Math.min(left, x - rem));
          right = Math.min(rect.width, Math.max(right, x + w + rem));
        }
        root.style.left = box.x - left + 'px';
        send({
          ...box,
          x: rect.x + left,
          y: rect.y + box.y,
          width: right - left,
          radius: menu ? 0 : radius,
        });
      }
    };
    if (kind === 'comment') {
      let drag: { id: number; x: number; y: number } | undefined;
      const handle = (event: Event) => (event.target as Element).closest('[data-comment-drag]');
      root.onpointerdown = (event) => {
        const grip = handle(event);
        if (!grip || event.button !== 0 || !event.isPrimary) return;
        grip.setPointerCapture(event.pointerId);
        drag = {
          id: event.pointerId,
          x: event.screenX - position.x,
          y: event.screenY - position.y,
        };
        event.preventDefault();
      };
      root.onpointermove = (event) => {
        if (!drag || drag.id !== event.pointerId) return;
        manual = { x: event.screenX - drag.x, y: event.screenY - drag.y };
        measure();
      };
      root.onlostpointercapture = () => {
        drag = undefined;
      };
      root.ondblclick = (event) => {
        if (handle(event)) {
          manual = undefined;
          measure();
        }
      };
      root.onkeydown = (event) => {
        if (!handle(event)) return;
        const step = event.shiftKey ? 32 : 8;
        const { x, y } = position;
        switch (event.key) {
          case 'ArrowLeft':
            manual = { x: x - step, y };
            break;
          case 'ArrowRight':
            manual = { x: x + step, y };
            break;
          case 'ArrowUp':
            manual = { x, y: y - step };
            break;
          case 'ArrowDown':
            manual = { x, y: y + step };
            break;
          case 'Enter':
          case ' ':
            manual = undefined;
            break;
          default:
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        measure();
      };
    }
    const resize = new ResizeObserver(measure);
    resize.observe(host);
    const changes = new MutationObserver(measure);
    changes.observe(child.document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-floating-mode', 'class', 'aria-expanded'],
    });
    const shell = new MutationObserver(measure);
    shell.observe(document.documentElement, { attributes: true });
    const transparency = window.matchMedia(
      '(prefers-reduced-transparency: reduce), (prefers-contrast: more)',
    );
    transparency.addEventListener('change', measure);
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
      transparency.removeEventListener('change', measure);
      resize.disconnect();
      pane.removeEventListener('browser-chat-size', measure);
      document.removeEventListener('visibilitychange', measure);
      if (kind === 'chat') {
        chats.delete(pane);
        setInset(0);
      }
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
