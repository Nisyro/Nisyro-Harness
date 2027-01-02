import { useState, type PointerEvent } from 'react';
import { Button } from './Button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './Dialog';
import { Input } from './Input';
import { t } from './i18n';

export type RgbColor = { r: number; g: number; b: number };
export type HsvColor = { h: number; s: number; v: number };

const DEFAULT_HEX = '#1e6ef4';

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function normalizeHex(raw: string): string | null {
  const trimmed = raw.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(trimmed)) {
    return `#${trimmed[0]}${trimmed[0]}${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}`;
  }
  if (/^[0-9a-f]{6}$/.test(trimmed)) {
    return `#${trimmed}`;
  }
  return null;
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const part = (channel: number) =>
    clamp(Math.round(channel), 0, 255).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

export function hexToRgb(hex: string): RgbColor {
  const normalized = normalizeHex(hex) ?? DEFAULT_HEX;
  return {
    r: Number.parseInt(normalized.slice(1, 3), 16),
    g: Number.parseInt(normalized.slice(3, 5), 16),
    b: Number.parseInt(normalized.slice(5, 7), 16),
  };
}

export function rgbToHsv({ r, g, b }: RgbColor): HsvColor {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  let h = 0;
  if (delta > 0) {
    if (max === rn) h = ((gn - bn) / delta + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / delta + 2) * 60;
    else h = ((rn - gn) / delta + 4) * 60;
  }
  const s = max === 0 ? 0 : delta / max;
  return { h, s, v: max };
}

export function hsvToRgb({ h, s, v }: HsvColor): RgbColor {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 1);
  const val = clamp(v, 0, 1);
  const chroma = val * sat;
  const second = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const match = val - chroma;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (hue < 60) [rp, gp, bp] = [chroma, second, 0];
  else if (hue < 120) [rp, gp, bp] = [second, chroma, 0];
  else if (hue < 180) [rp, gp, bp] = [0, chroma, second];
  else if (hue < 240) [rp, gp, bp] = [0, second, chroma];
  else if (hue < 300) [rp, gp, bp] = [second, 0, chroma];
  else [rp, gp, bp] = [chroma, 0, second];
  return {
    r: Math.round((rp + match) * 255),
    g: Math.round((gp + match) * 255),
    b: Math.round((bp + match) * 255),
  };
}

function initialState(value: string) {
  const hex = normalizeHex(value) ?? DEFAULT_HEX;
  const hsv = rgbToHsv(hexToRgb(hex));
  return { ...hsv, hexText: hex.toUpperCase() };
}

export function ColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (hex: string) => void;
}) {
  const [state, setState] = useState(() => initialState(value));
  const currentRgb = hsvToRgb(state);
  const currentHex = rgbToHex(currentRgb);
  const pureHueHex = rgbToHex(hsvToRgb({ h: state.h, s: 1, v: 1 }));

  const commitHsv = (next: HsvColor) => {
    const hex = rgbToHex(hsvToRgb(next));
    setState({ ...next, hexText: hex.toUpperCase() });
    onChange(hex);
  };

  const updateArea = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const s = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    const v = 1 - clamp((event.clientY - rect.top) / rect.height, 0, 1);
    commitHsv({ h: state.h, s, v });
  };

  const updateHue = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const h = clamp((event.clientX - rect.left) / rect.width, 0, 1) * 360;
    commitHsv({ h: h >= 360 ? 359.99 : h, s: state.s, v: state.v });
  };

  const updateChannel = (channel: keyof RgbColor, raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return;
    const nextRgb = { ...currentRgb, [channel]: clamp(parsed, 0, 255) };
    const nextHsv = rgbToHsv(nextRgb);
    const hex = rgbToHex(nextRgb);
    setState({
      h: nextRgb.r === nextRgb.g && nextRgb.g === nextRgb.b ? state.h : nextHsv.h,
      s: nextHsv.s,
      v: nextHsv.v,
      hexText: hex.toUpperCase(),
    });
    onChange(hex);
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        aria-label={t('ui.color_area')}
        className="relative h-40 w-full cursor-crosshair touch-none select-none overflow-hidden rounded-control shadow-hairline"
        role="group"
        style={{
          backgroundColor: pureHueHex,
          backgroundImage:
            'linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)',
        }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          updateArea(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) updateArea(event);
        }}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-pill border-2 border-paper shadow-thumb"
          style={{
            left: `${state.s * 100}%`,
            top: `${(1 - state.v) * 100}%`,
            backgroundColor: currentHex,
          }}
        />
      </div>
      <div
        aria-label={t('ui.color_hue')}
        aria-valuemax={360}
        aria-valuemin={0}
        aria-valuenow={Math.round(state.h)}
        className="relative h-3.5 w-full cursor-pointer touch-none select-none rounded-pill shadow-hairline focus-visible:shadow-focus"
        role="slider"
        style={{
          backgroundImage:
            'linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)',
        }}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          const delta = event.key === 'ArrowRight' ? 5 : -5;
          commitHsv({ h: (state.h + delta + 360) % 360, s: state.s, v: state.v });
        }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          updateHue(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) updateHue(event);
        }}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-pill border-2 border-paper shadow-thumb"
          style={{
            left: `${(state.h / 360) * 100}%`,
            backgroundColor: pureHueHex,
          }}
        />
      </div>
      <div className="flex items-end gap-2">
        <span
          aria-hidden="true"
          className="size-control-sm shrink-0 rounded-control shadow-hairline"
          style={{ backgroundColor: currentHex }}
        />
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-ui-caption text-ink-2">HEX</span>
          <Input
            aria-label={t('ui.hex_color')}
            className="font-mono uppercase tabular-nums"
            size="sm"
            spellCheck={false}
            value={state.hexText}
            onBlur={() => setState((prev) => ({ ...prev, hexText: currentHex.toUpperCase() }))}
            onChange={(event) => {
              const raw = event.target.value;
              const normalized = normalizeHex(raw);
              if (normalized) {
                const nextHsv = rgbToHsv(hexToRgb(normalized));
                setState({ ...nextHsv, hexText: raw });
                onChange(normalized);
              } else {
                setState((prev) => ({ ...prev, hexText: raw }));
              }
            }}
          />
        </label>
        {(['r', 'g', 'b'] as const).map((channel) => (
          <label key={channel} className="flex w-14 shrink-0 flex-col gap-1">
            <span className="text-center text-ui-caption uppercase text-ink-2">{channel}</span>
            <Input
              aria-label={channel.toUpperCase()}
              className="px-1.5 text-center tabular-nums"
              max={255}
              min={0}
              size="sm"
              type="number"
              value={currentRgb[channel]}
              onChange={(event) => updateChannel(channel, event.target.value)}
            />
          </label>
        ))}
      </div>
    </div>
  );
}

function ColorPickerDialogBody({
  initial,
  title,
  onClose,
  onApply,
}: {
  initial: string;
  title?: string;
  onClose: () => void;
  onApply: (hex: string) => void;
}) {
  const [draft, setDraft] = useState(() => normalizeHex(initial) ?? DEFAULT_HEX);
  return (
    <DialogContent width="compact">
      <DialogHeader>
        <DialogTitle>{title ?? t('ui.custom_color')}</DialogTitle>
        <DialogClose />
      </DialogHeader>
      <div className="mt-4">
        <ColorPicker value={draft} onChange={setDraft} />
      </div>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose}>
          {t('ui.cancel')}
        </Button>
        <Button variant="accent" onClick={() => onApply(draft)}>
          {t('ui.apply')}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

export function ColorPickerDialog({
  open,
  value,
  title,
  onOpenChange,
  onApply,
}: {
  open: boolean;
  value: string;
  title?: string;
  onOpenChange: (open: boolean) => void;
  onApply: (hex: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <ColorPickerDialogBody
          key={value}
          initial={value}
          title={title}
          onApply={onApply}
          onClose={() => onOpenChange(false)}
        />
      )}
    </Dialog>
  );
}
