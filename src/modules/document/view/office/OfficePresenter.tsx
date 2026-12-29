import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  SlideView,
  useThemeRoot,
  type DocumentClient,
  type PresentationMeta,
  type Theme,
} from '@p10node/office-engine';
import { errorMessage } from '../../../../core/protocol/contract';
import { t } from '../../../../core/protocol/i18n';

const nextKeys = new Set(['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n']);
const previousKeys = new Set(['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p']);

function visibleOrder(meta: PresentationMeta) {
  const visible = meta.slides.filter((slide) => !slide.hidden).map((slide) => slide.index);
  return visible.length ? visible : meta.slides.map((slide) => slide.index);
}

export function OfficePresenter({
  deckId,
  client,
  meta,
  start,
  theme,
  onClose,
}: {
  deckId: string;
  client: DocumentClient;
  meta: PresentationMeta;
  start: number;
  theme: Theme;
  onClose: () => void;
}) {
  const [order] = useState(() => visibleOrder(meta));
  const [pos, setPos] = useState(() => {
    const found = order.findIndex((index) => index >= start);
    return found >= 0 ? found : 0;
  });
  const [ended, setEnded] = useState(false);
  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));
  const slideIndex = order[pos] ?? 0;
  const query = useQuery({
    queryKey: ['office-present', deckId, slideIndex],
    queryFn: () => client.call('pptx.slide', slideIndex),
    enabled: order.length > 0 && !ended,
    gcTime: 0,
    retry: false,
  });
  const [attachOverlay] = useState(() => (node: HTMLDivElement | null) => {
    if (!node) return;
    node.focus({ preventScroll: true });
    let entered = false;
    let cancelled = false;
    const syncViewport = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    const onFullscreenChange = () => {
      if (document.fullscreenElement === node) {
        entered = true;
        syncViewport();
        return;
      }
      if (entered) onClose();
    };
    syncViewport();
    window.addEventListener('resize', syncViewport);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    void node.requestFullscreen?.().then(
      () => {
        if (cancelled) return;
        entered = true;
        syncViewport();
      },
      () => {},
    );
    return () => {
      cancelled = true;
      window.removeEventListener('resize', syncViewport);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (document.fullscreenElement === node) void document.exitFullscreen().catch(() => {});
    };
  });
  const themeRoot = useThemeRoot(theme);
  const scale = Math.min(viewport.w / meta.w, viewport.h / meta.h);
  const next = () => {
    if (ended) {
      onClose();
      return;
    }
    if (pos < order.length - 1) setPos(pos + 1);
    else setEnded(true);
  };
  const previous = () => {
    if (ended) {
      setEnded(false);
      return;
    }
    if (pos > 0) setPos(pos - 1);
  };
  return createPortal(
    <div
      ref={attachOverlay}
      className={`${themeRoot.className} office-present`}
      style={themeRoot.style}
      tabIndex={-1}
      data-ended={ended ? 'true' : undefined}
      onClick={next}
      onContextMenu={(event) => {
        event.preventDefault();
        previous();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
          return;
        }
        if (nextKeys.has(event.key)) {
          event.preventDefault();
          next();
          return;
        }
        if (previousKeys.has(event.key)) {
          event.preventDefault();
          previous();
          return;
        }
        if (event.key === 'Home') {
          event.preventDefault();
          setEnded(false);
          setPos(0);
          return;
        }
        if (event.key === 'End') {
          event.preventDefault();
          setEnded(false);
          setPos(Math.max(0, order.length - 1));
        }
      }}
    >
      {ended ? (
        <div className="office-present-end">
          <span className="office-present-end-title">{t('document.office_present_end')}</span>
          <span className="office-present-end-hint">{t('document.office_present_exit')}</span>
        </div>
      ) : query.data ? (
        <SlideView model={query.data} client={client} scale={scale} live />
      ) : query.error ? (
        <div className="office-present-end">{errorMessage(query.error)}</div>
      ) : null}
      {!ended && order.length > 0 && (
        <div className="office-present-n">
          {pos + 1} / {order.length}
        </div>
      )}
    </div>,
    document.body,
  );
}
