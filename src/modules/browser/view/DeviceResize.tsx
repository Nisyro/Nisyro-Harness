import { useRef } from 'react';
import { cn } from '../../../ui/cn';
import { t } from '../../../core/protocol/i18n';

type Size = { width: number; height: number };
export type PreviewSize = Size & { scale?: number };
export function previewSize(area: Size, device: PreviewSize) {
  const scale = Math.min(
    device.scale ?? Infinity,
    area.width / device.width,
    area.height / device.height,
  );
  return { width: device.width * scale, height: device.height * scale, scale };
}
const grips = [
  ['left', -1, 0, 'inset-y-3 right-full w-3 cursor-ew-resize'],
  ['right', 1, 0, 'inset-y-3 left-full w-3 cursor-ew-resize'],
  ['top', 0, -1, 'inset-x-3 bottom-full h-3 cursor-ns-resize'],
  ['bottom', 0, 1, 'inset-x-3 top-full h-3 cursor-ns-resize'],
  ['tl', -1, -1, 'bottom-full right-full size-3 cursor-nwse-resize'],
  ['tr', 1, -1, 'bottom-full left-full size-3 cursor-nesw-resize'],
  ['bl', -1, 1, 'top-full right-full size-3 cursor-nesw-resize'],
  ['br', 1, 1, 'top-full left-full size-3 cursor-nwse-resize'],
] as const;
export function DeviceResize({
  size,
  area,
  scale,
  onResize,
  onReset,
}: {
  size: Size;
  area: Size;
  scale: number;
  onResize: (next: PreviewSize) => void;
  onReset: () => void;
}) {
  const drag = useRef<(Size & { x: number; y: number; scale: number; id: number }) | null>(null);
  return grips.map(([edge, dx, dy, position]) => {
    const adjust = (origin: Size, factor: number, x: number, y: number) => {
      const dimension = (value: number, delta: number, limit: number) =>
        Math.max(
          1,
          Math.min(
            4096,
            Math.floor(limit / factor + 0.001),
            Math.max(100, Math.round(value + delta)),
          ),
        );
      onResize({
        width: dx ? dimension(origin.width, dx * x, area.width) : origin.width,
        height: dy ? dimension(origin.height, dy * y, area.height) : origin.height,
        scale: factor,
      });
    };
    return (
      <button
        key={edge}
        type="button"
        data-device-resize={edge}
        className={cn(
          'group absolute flex touch-none select-none items-center justify-center rounded-control focus-visible:outline-accent',
          position,
        )}
        aria-label={t(
          dx && dy
            ? 'browser.device_resize'
            : dx
              ? 'browser.device_width'
              : 'browser.device_height',
        )}
        title={t('browser.device_resize')}
        onDoubleClick={onReset}
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary || scale <= 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {
            ...size,
            scale,
            x: event.clientX,
            y: event.clientY,
            id: event.pointerId,
          };
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start || event.pointerId !== start.id) return;
          adjust(
            start,
            start.scale,
            (2 * (event.clientX - start.x)) / start.scale,
            (2 * (event.clientY - start.y)) / start.scale,
          );
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onKeyDown={(event) => {
          const x = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
          const y = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
          if (!(x * dx || y * dy) || !scale) return;
          event.preventDefault();
          const step = event.shiftKey ? 10 : 1;
          adjust(size, scale, x * step, y * step);
        }}
      >
        <span
          className={cn(
            'pointer-events-none rounded-full bg-line-strong transition-colors group-hover:bg-accent group-active:bg-accent',
            dx && dy ? 'size-1' : dx ? 'h-8 w-1' : 'h-1 w-8',
          )}
        />
      </button>
    );
  });
}
