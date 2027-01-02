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

const compactFloatingSelector =
  '[data-floating-chat][data-floating-mode="compact"], [data-floating-chat]:not([data-floating-mode]):not(.hidden)';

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
  let currentBottomCut = 0;

  function hideBacking() {
    backing.hidden = true;
    backing.removeAttribute('src');
  }

  function showBacking(url: string) {
    if (backing.src !== url) backing.src = url;
    backing.hidden = false;
    bottomStrip.hidden = true;
  }

  function hideBottomStrip() {
    bottomStrip.hidden = true;
    bottomStrip.removeAttribute('src');
    bottomStrip.style.height = '';
  }

  const stopStrip = onBottomStrip((input) => {
    if (disposed || input.id !== id || currentBottomCut <= 0 || !backing.hidden) return;
    bottomStrip.src = input.dataUrl;
    bottomStrip.style.height = `${Math.max(1, Math.round(input.height))}px`;
    bottomStrip.hidden = false;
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
    const current = ++generation;
    const preset = externalSnapshot;
    if (preset) {
      freezing = true;
      showBacking(preset);
      void Promise.resolve()
        .then(() => backing.decode().catch(() => undefined))
        .then(
          () =>
            new Promise<void>((resolve) => {
              if (typeof requestAnimationFrame === 'function')
                requestAnimationFrame(() => resolve());
              else resolve();
            }),
        )
        .then(() => {
          if (disposed || generation !== current) return;
          freezing = false;
          void send(null);
        });
      return;
    }
    if (!placed) {
      void send(null);
      return;
    }
    freezing = true;
    void client
      .snapshot(id)
      .catch(() => null)
      .then(async (dataUrl) => {
        if (disposed || generation !== current) return;
        const resolved = externalSnapshot ?? dataUrl;
        if (resolved) {
          showBacking(resolved);
          await backing.decode().catch(() => undefined);
          await new Promise<void>((resolve) => {
            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
            else resolve();
          });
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
    const overlapping = () =>
      Array.from(document.querySelectorAll(overlaySelector)).some((element) => {
        if (node.contains(element)) return false;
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
    const bottomCut = measureBottomCut(x, y, width, height);
    const probeY = bottomCut > 0 ? y + (height - bottomCut) / 2 : y + height / 2;
    const center =
      typeof document.elementFromPoint === 'function'
        ? document.elementFromPoint(x + width / 2, probeY)
        : node;
    const occluded =
      dragging || externalFrozen || Boolean(modal) || overlapping() || !node.contains(center);
    if (occluded) {
      currentBottomCut = 0;
      if (externalSnapshot) showBacking(externalSnapshot);
      freezeAndDetach();
      return;
    }
    const current = ++generation;
    freezing = false;
    currentBottomCut = bottomCut;
    if (bottomCut <= 0) hideBottomStrip();
    const radius = parseFloat(getComputedStyle(node).borderBottomRightRadius) || 0;
    const bounds: Bounds =
      bottomCut > 0 ? { x, y, width, height, radius, bottomCut } : { x, y, width, height, radius };
    void send(bounds).then(() => {
      if (disposed || generation !== current) return;
      if (!externalSnapshot) hideBacking();
    });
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

  const resize = new ResizeObserver(measure);
  resize.observe(node);
  const changes = new MutationObserver((records) => {
    if (records.every((record) => record.target === backing || record.target === bottomStrip))
      return;
    measure();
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
  window.addEventListener('resize', measure);
  document.addEventListener('visibilitychange', measure);
  document.addEventListener('transitionend', measure);
  document.addEventListener('scroll', measure, true);
  measure();
  return () => {
    disposed = true;
    generation++;
    currentBottomCut = 0;
    options?.register?.(null);
    stopStrip();
    resize.disconnect();
    changes.disconnect();
    window.removeEventListener('dragstart', onStart, true);
    window.removeEventListener('dragend', onEnd, true);
    window.removeEventListener('drop', onEnd, true);
    window.removeEventListener('resize', measure);
    document.removeEventListener('visibilitychange', measure);
    document.removeEventListener('transitionend', measure);
    document.removeEventListener('scroll', measure, true);
    bottomStrip.removeEventListener('wheel', onStripWheel);
    backing.remove();
    bottomStrip.remove();
    void send(null);
  };
}

export function mountTab(node: HTMLElement | null) {
  if (node?.dataset.browserTab) return viewport(node, node.dataset.browserTab);
}
