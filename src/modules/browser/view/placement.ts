import { client, failure, onBottomStrip } from './store';
import type { Bounds } from '../contract';

export interface ViewportController {
  setExternalSnapshot: (url: string | null) => void;
  setExternalFrozen: (frozen: boolean) => void;
}

const overlaySelector = [
  '[data-radix-popper-content-wrapper]',
  '[role="tooltip"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-floating-chat][data-floating-mode="expanded"]',
  '[data-browser-comment-popover]',
  '[data-prompt-menu]',
].join(', ');

const compactFloatingSelector = [
  '[data-floating-chat][data-floating-mode="compact"]',
  '[data-floating-chat]:not([data-floating-mode]):not(.hidden)',
  '[data-floating-chat-toggle]',
].join(', ');

function isBrowserOverlayNode(target: Node) {
  return (
    target instanceof HTMLElement &&
    (target.hasAttribute('data-browser-snapshot') ||
      target.hasAttribute('data-browser-bottom-strip'))
  );
}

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

export function viewport(
  node: HTMLElement,
  id: string,
  options?: { register?: (controller: ViewportController | null) => void },
) {
  const lease = crypto.randomUUID();
  const backing = document.createElement('img');
  backing.alt = '';
  backing.draggable = false;
  backing.hidden = true;
  backing.dataset.browserSnapshot = '';
  backing.className =
    'pointer-events-none block size-full object-cover object-left-top select-none';
  node.append(backing);

  const bottomStrip = document.createElement('img');
  bottomStrip.alt = '';
  bottomStrip.draggable = false;
  bottomStrip.hidden = true;
  bottomStrip.dataset.browserBottomStrip = '';
  bottomStrip.className = 'absolute inset-x-0 bottom-0 block w-full object-fill select-none';
  const onStripWheel = (event: WheelEvent) => {
    const rect = node.getBoundingClientRect();
    void client
      .wheel({
        id,
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        deltaX: event.deltaX,
        deltaY: event.deltaY,
      })
      .catch(() => undefined);
  };
  bottomStrip.addEventListener('wheel', onStripWheel, { passive: true });
  node.append(bottomStrip);

  let previous = '';
  let placed = false;
  let freezing = false;
  let disposed = false;
  let generation = 0;
  let dragging = false;
  let externalFrozen = false;
  let externalSnapshot: string | null = null;
  let lastSnapshot: string | null = null;
  let currentBottomCut = 0;
  let scheduled = false;
  let measureFrame: number | null = null;
  let measureTimer: ReturnType<typeof setTimeout> | null = null;
  let hideBackingTimer: ReturnType<typeof setTimeout> | null = null;

  function cancelPendingHideBacking() {
    if (hideBackingTimer !== null) {
      clearTimeout(hideBackingTimer);
      hideBackingTimer = null;
    }
  }

  function hideBacking() {
    cancelPendingHideBacking();
    if (!backing.hidden) backing.hidden = true;
    if (backing.hasAttribute('src')) backing.removeAttribute('src');
  }

  function showBacking(url: string) {
    cancelPendingHideBacking();
    if (backing.getAttribute('src') !== url) backing.src = url;
    if (backing.hidden) backing.hidden = false;
    if (!bottomStrip.hidden) bottomStrip.hidden = true;
  }

  function hideBottomStrip() {
    if (!bottomStrip.hidden) bottomStrip.hidden = true;
    if (bottomStrip.hasAttribute('src')) bottomStrip.removeAttribute('src');
    if (bottomStrip.style.height !== '') bottomStrip.style.height = '';
  }

  const stopStrip = onBottomStrip((input) => {
    if (disposed || input.id !== id || currentBottomCut <= 0 || !backing.hidden) return;
    if (bottomStrip.getAttribute('src') !== input.dataUrl) bottomStrip.src = input.dataUrl;
    const nextHeight = `${Math.max(1, Math.round(input.height))}px`;
    if (bottomStrip.style.height !== nextHeight) bottomStrip.style.height = nextHeight;
    if (bottomStrip.hidden) bottomStrip.hidden = false;
  });

  function send(bounds: Bounds | null) {
    const token = JSON.stringify(bounds);
    if (token === previous) return Promise.resolve();
    previous = token;
    placed = bounds !== null;
    return client.placement({ id, lease, bounds }).catch(failure);
  }

  function freezeAndDetach() {
    if (freezing) return;
    cancelPendingHideBacking();
    const current = ++generation;
    const preset = externalSnapshot;
    if (preset) {
      freezing = true;
      showBacking(preset);
      void Promise.resolve()
        .then(() => backing.decode().catch(() => undefined))
        .then(() => nextTwoFrames())
        .then(() => {
          if (disposed || generation !== current) return;
          freezing = false;
          void send(null);
        });
      return;
    }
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
        const resolved = externalSnapshot ?? dataUrl ?? lastSnapshot;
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

  function measureBottomCut(x: number, y: number, width: number, height: number) {
    let cut = 0;
    for (const element of document.querySelectorAll(compactFloatingSelector)) {
      if (node.contains(element)) continue;
      const rect = element.getBoundingClientRect();
      if (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.left < x + width - 1 &&
        rect.right > x + 1 &&
        rect.top < y + height - 1 &&
        rect.bottom > y + 1
      ) {
        const candidate = Math.ceil(y + height - rect.top);
        if (candidate > cut && candidate < height - 2) cut = candidate;
      }
    }
    return cut;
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
      currentBottomCut = 0;
      hideBacking();
      hideBottomStrip();
      void send(null);
      return;
    }
    const modal = document.querySelector('[aria-modal="true"],[data-slot="dialog-overlay"]');
    const bottomCut = measureBottomCut(x, y, width, height);
    const visibleBottom = y + height - bottomCut;
    const overlapping = () =>
      Array.from(document.querySelectorAll(overlaySelector)).some((element) => {
        if (node.contains(element) || isClosingOverlay(element)) return false;
        const rect = element.getBoundingClientRect();
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          rect.left < x + width - 1 &&
          rect.right > x + 1 &&
          rect.top < visibleBottom - 1 &&
          rect.bottom > y + 1
        );
      });
    const maxX = Math.max(0, window.innerWidth - 1);
    const maxY = Math.max(0, window.innerHeight - 1);
    const probeX = Math.max(0, Math.min(maxX, x + width / 2));
    const probeY = Math.max(
      0,
      Math.min(maxY, bottomCut > 0 ? y + (height - bottomCut) / 2 : y + height / 2),
    );
    const center =
      typeof document.elementFromPoint === 'function'
        ? document.elementFromPoint(probeX, probeY)
        : node;
    const occluded =
      dragging ||
      externalFrozen ||
      Boolean(modal) ||
      overlapping() ||
      (center !== null && !node.contains(center));
    if (occluded) {
      currentBottomCut = 0;
      if (externalSnapshot) showBacking(externalSnapshot);
      freezeAndDetach();
      return;
    }
    const current = ++generation;
    cancelPendingHideBacking();
    freezing = false;
    currentBottomCut = bottomCut;
    if (bottomCut <= 0) hideBottomStrip();
    const radius = parseFloat(getComputedStyle(node).borderBottomRightRadius) || 0;
    const bounds: Bounds =
      bottomCut > 0 ? { x, y, width, height, radius, bottomCut } : { x, y, width, height, radius };
    void send(bounds).then(() => {
      if (disposed || generation !== current || externalSnapshot) return;
      if (backing.hidden) {
        if (bottomCut > 0 && bottomStrip.hasAttribute('src') && bottomStrip.hidden)
          bottomStrip.hidden = false;
        return;
      }
      void nextTwoFrames().then(() => {
        if (disposed || generation !== current || externalSnapshot) return;
        hideBackingTimer = setTimeout(() => {
          hideBackingTimer = null;
          if (disposed || generation !== current || externalSnapshot) return;
          hideBacking();
          if (currentBottomCut > 0 && bottomStrip.hasAttribute('src') && bottomStrip.hidden)
            bottomStrip.hidden = false;
        }, 120);
      });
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

  const controller: ViewportController = {
    setExternalSnapshot: (url) => {
      externalSnapshot = url;
      if (url) showBacking(url);
      else if (placed) hideBacking();
    },
    setExternalFrozen: (frozen) => {
      externalFrozen = frozen;
      if (!frozen) externalSnapshot = null;
      measure();
    },
  };
  options?.register?.(controller);

  const resize = new ResizeObserver(scheduleMeasure);
  resize.observe(node);
  const changes = new MutationObserver((records) => {
    if (records.every((record) => isBrowserOverlayNode(record.target))) return;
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
    cancelPendingHideBacking();
    if (measureFrame !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(measureFrame);
      measureFrame = null;
    }
    if (measureTimer !== null) {
      clearTimeout(measureTimer);
      measureTimer = null;
    }
    generation++;
    currentBottomCut = 0;
    options?.register?.(null);
    stopStrip();
    resize.disconnect();
    changes.disconnect();
    window.removeEventListener('dragstart', onStart, true);
    window.removeEventListener('dragend', onEnd, true);
    window.removeEventListener('drop', onEnd, true);
    window.removeEventListener('resize', scheduleMeasure);
    document.removeEventListener('visibilitychange', scheduleMeasure);
    document.removeEventListener('transitionend', scheduleMeasure);
    document.removeEventListener('scroll', scheduleMeasure, true);
    bottomStrip.removeEventListener('wheel', onStripWheel);
    backing.remove();
    bottomStrip.remove();
    void send(null);
  };
}

export function mountTab(node: HTMLElement | null) {
  if (node?.dataset.browserTab) return viewport(node, node.dataset.browserTab);
}
