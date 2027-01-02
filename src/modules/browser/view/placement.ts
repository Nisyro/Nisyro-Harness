import { client, failure } from './store';
import type { Bounds } from '../contract';

const overlaySelector = [
  '[data-radix-popper-content-wrapper]',
  '[role="tooltip"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-prompt-menu]',
].join(', ');

const floatingSelector = '[data-floating-chat], [data-floating-chat-toggle]';

function isClosingOverlay(element: Element) {
  if (element.getAttribute('data-state') === 'closed') return true;
  if (
    element.matches('[data-radix-popper-content-wrapper]') &&
    element.querySelector('[data-state="closed"]') !== null &&
    element.querySelector('[data-state="open"]') === null
  ) {
    return true;
  }
  return false;
}

function nextTwoFrames(): Promise<void> {
  if (typeof requestAnimationFrame !== 'function') return Promise.resolve();
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

export function viewport(node: HTMLElement, id: string) {
  const lease = crypto.randomUUID();
  const backing = document.createElement('img');
  backing.alt = '';
  backing.draggable = false;
  backing.hidden = true;
  backing.dataset.browserSnapshot = '';
  backing.className =
    'absolute inset-0 pointer-events-none size-full object-fill object-left-top select-none';
  node.append(backing);

  let previous = '';
  let placed = false;
  let freezing = false;
  let disposed = false;
  let generation = 0;
  let dragging = false;
  let lastSnapshot: string | null = null;
  let scheduled = false;
  let measureFrame: number | null = null;
  let measureTimer: ReturnType<typeof setTimeout> | null = null;
  function hideBacking() {
    if (!backing.hidden) backing.hidden = true;
    if (backing.hasAttribute('src')) backing.removeAttribute('src');
  }

  function showBacking(url: string) {
    if (backing.getAttribute('src') !== url) backing.src = url;
    if (backing.hidden) backing.hidden = false;
  }

  function send(bounds: Bounds | null) {
    const token = JSON.stringify(bounds);
    if (token === previous) return Promise.resolve();
    previous = token;
    placed = bounds !== null;
    return client.placement({ id, lease, bounds }).catch(failure);
  }

  function freezeAndDetach() {
    if (freezing) return;
    const current = ++generation;
    if (!placed) {
      if (backing.hidden && lastSnapshot) showBacking(lastSnapshot);
      void send(null);
      return;
    }
    freezing = true;
    void client
      .snapshot(id)
      .catch(() => null)
      .then(async (dataUrl) => {
        if (disposed || generation !== current) return;
        if (dataUrl) lastSnapshot = dataUrl;
        const resolved = dataUrl ?? lastSnapshot;
        if (resolved) {
          showBacking(resolved);
          await backing.decode().catch(() => undefined);
          await nextTwoFrames();
        }
        if (disposed || generation !== current) return;
        freezing = false;
        void send(null);
      });
  }

  function onStart() {
    dragging = true;
    freezeAndDetach();
  }
  function onEnd() {
    dragging = false;
    measure();
  }

  function measure() {
    if (disposed) return;
    const { x, y, width, height } = node.getBoundingClientRect();
    const visible =
      node.isConnected &&
      width > 1 &&
      height > 1 &&
      !document.hidden &&
      (typeof node.checkVisibility !== 'function' || node.checkVisibility());
    if (!visible) {
      generation++;
      freezing = false;
      hideBacking();
      void send(null);
      return;
    }
    const modal = document.querySelector('[aria-modal="true"],[data-slot="dialog-overlay"]');

    const overlapping = () =>
      Array.from(document.querySelectorAll(overlaySelector)).some((element) => {
        if (
          node.contains(element) ||
          element.closest(floatingSelector) ||
          isClosingOverlay(element)
        )
          return false;
        const rect = element.getBoundingClientRect();
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          rect.left < x + width - 1 &&
          rect.right > x + 1 &&
          rect.top < y + height - 1 &&
          rect.bottom > y + 1
        );
      });
    const maxX = Math.max(0, window.innerWidth - 1);
    const maxY = Math.max(0, window.innerHeight - 1);
    const probeX = Math.max(0, Math.min(maxX, x + width / 2));
    const probeY = Math.max(0, Math.min(maxY, y + height / 2));
    const center =
      typeof document.elementFromPoint === 'function'
        ? document.elementFromPoint(probeX, probeY)
        : node;
    const occluded =
      dragging ||
      Boolean(modal) ||
      overlapping() ||
      (center !== null && !node.contains(center) && !center.closest(floatingSelector));
    if (occluded) {
      freezeAndDetach();
      return;
    }
    const style = getComputedStyle(node);
    const radius = parseFloat(style.borderBottomRightRadius) || 0;
    const device =
      node.dataset.deviceWidth && node.dataset.deviceHeight
        ? { width: Number(node.dataset.deviceWidth), height: Number(node.dataset.deviceHeight) }
        : undefined;
    const bounds = { x, y, width, height, radius, ...(device && { device }) };
    if (!freezing && JSON.stringify(bounds) === previous) return;
    const current = ++generation;
    freezing = false;
    void send(bounds).then(() => {
      if (disposed || generation !== current || backing.hidden) return;
      hideBacking();
    });
  }

  function scheduleMeasure() {
    if (disposed || scheduled) return;
    scheduled = true;
    const run = () => {
      scheduled = false;
      measureFrame = null;
      measureTimer = null;
      measure();
    };
    if (typeof requestAnimationFrame === 'function') {
      const frame = requestAnimationFrame(run);
      if (scheduled) measureFrame = frame;
    } else {
      const timer = setTimeout(run, 0);
      if (scheduled) measureTimer = timer;
    }
  }

  const resize = new ResizeObserver(scheduleMeasure);
  resize.observe(node);
  const changes = new MutationObserver((records) => {
    if (
      records.every(
        (record) =>
          record.target instanceof HTMLElement &&
          record.target.hasAttribute('data-browser-snapshot'),
      )
    )
      return;
    scheduleMeasure();
  });
  changes.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [
      'aria-modal',
      'hidden',
      'inert',
      'data-state',
      'data-sidebar',
      'data-floating-mode',
      'data-device-width',
      'data-device-height',
      'style',
    ],
  });
  window.addEventListener('dragstart', onStart, true);
  window.addEventListener('dragend', onEnd, true);
  window.addEventListener('drop', onEnd, true);
  window.addEventListener('resize', scheduleMeasure);
  document.addEventListener('visibilitychange', scheduleMeasure);
  document.addEventListener('transitionend', scheduleMeasure);
  document.addEventListener('scroll', scheduleMeasure, true);
  measure();
  return () => {
    disposed = true;
    scheduled = false;
    lastSnapshot = null;
    if (measureFrame !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(measureFrame);
      measureFrame = null;
    }
    if (measureTimer !== null) {
      clearTimeout(measureTimer);
      measureTimer = null;
    }
    generation++;
    resize.disconnect();
    changes.disconnect();
    window.removeEventListener('dragstart', onStart, true);
    window.removeEventListener('dragend', onEnd, true);
    window.removeEventListener('drop', onEnd, true);
    window.removeEventListener('resize', scheduleMeasure);
    document.removeEventListener('visibilitychange', scheduleMeasure);
    document.removeEventListener('transitionend', scheduleMeasure);
    document.removeEventListener('scroll', scheduleMeasure, true);
    backing.remove();
    void send(null);
  };
}

export function mountTab(node: HTMLElement | null) {
  if (node?.dataset.browserTab) return viewport(node, node.dataset.browserTab);
}
