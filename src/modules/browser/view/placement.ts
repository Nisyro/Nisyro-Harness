import { client, failure } from './store';
import type { Bounds } from '../contract';

export function viewport(node: HTMLElement, id: string) {
  const lease = crypto.randomUUID();
  let previous = '';
  function send(bounds: Bounds | null) {
    const token = JSON.stringify(bounds);
    if (token === previous) return;
    previous = token;
    void client.placement({ id, lease, bounds }).catch(failure);
  }
  let dragging = false;
  function onStart() {
    dragging = true;
    send(null);
  }
  function onEnd() {
    dragging = false;
    measure();
  }
  function measure() {
    const { x, y, width, height } = node.getBoundingClientRect();
    const modal = document.querySelector('[aria-modal="true"],[data-slot="dialog-overlay"]');
    const overlapping = () =>
      Array.from(
        document.querySelectorAll(
          '[data-radix-popper-content-wrapper], [role="tooltip"], [role="menu"]',
        ),
      ).some((element) => {
        const rect = element.getBoundingClientRect();
        return (
          rect.width &&
          rect.height &&
          rect.left < x + width &&
          rect.right > x &&
          rect.top < y + height &&
          rect.bottom > y
        );
      });
    const visible =
      !dragging &&
      node.isConnected &&
      width > 1 &&
      height > 1 &&
      !modal &&
      !document.hidden &&
      node.checkVisibility();
    if (
      !visible ||
      overlapping() ||
      !node.contains(document.elementFromPoint(x + width / 2, y + height / 2))
    ) {
      send(null);
      return;
    }
    const radius = parseFloat(getComputedStyle(node).borderBottomRightRadius) || 0;
    send({ x, y, width, height, radius });
  }
  const resize = new ResizeObserver(measure);
  resize.observe(node);
  const changes = new MutationObserver(measure);
  changes.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['aria-modal', 'hidden', 'inert', 'data-state', 'data-sidebar', 'style'],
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
    resize.disconnect();
    changes.disconnect();
    window.removeEventListener('dragstart', onStart, true);
    window.removeEventListener('dragend', onEnd, true);
    window.removeEventListener('drop', onEnd, true);
    window.removeEventListener('resize', measure);
    document.removeEventListener('visibilitychange', measure);
    document.removeEventListener('transitionend', measure);
    document.removeEventListener('scroll', measure, true);
    send(null);
  };
}

export function mountTab(node: HTMLElement | null) {
  if (node?.dataset.browserTab) return viewport(node, node.dataset.browserTab);
}
