// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { t } from '../../src/core/protocol/i18n';
import {
  ColorPickerDialog,
  hexToRgb,
  hsvToRgb,
  normalizeHex,
  rgbToHex,
  rgbToHsv,
} from '../../src/ui/ColorPicker';

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

it('converts between hex, rgb, and hsv accurately', () => {
  expect(normalizeHex('#F0A')).toBe('#ff00aa');
  expect(normalizeHex('1E6EF4')).toBe('#1e6ef4');
  expect(normalizeHex('nope')).toBeNull();
  expect(hexToRgb('#1e6ef4')).toEqual({ r: 30, g: 110, b: 244 });
  expect(rgbToHex({ r: 30, g: 110, b: 244 })).toBe('#1e6ef4');

  const hsv = rgbToHsv({ r: 30, g: 110, b: 244 });
  const roundtrip = hsvToRgb(hsv);
  expect(Math.abs(roundtrip.r - 30)).toBeLessThanOrEqual(1);
  expect(Math.abs(roundtrip.g - 110)).toBeLessThanOrEqual(1);
  expect(Math.abs(roundtrip.b - 244)).toBeLessThanOrEqual(1);
});

it('updates hex and rgb fields and applies the chosen color in ColorPickerDialog', async () => {
  const onApply = vi.fn();
  const onOpenChange = vi.fn();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        <ColorPickerDialog open value="#1e6ef4" onApply={onApply} onOpenChange={onOpenChange} />,
      );
    });

    const dialog = document.querySelector('[data-slot="dialog-content"]')!;
    const hexInput = dialog.querySelector<HTMLInputElement>(
      `input[aria-label="${t('ui.hex_color')}"]`,
    )!;
    const redInput = dialog.querySelector<HTMLInputElement>('input[aria-label="R"]')!;
    const setValue = (input: HTMLInputElement, value: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };

    await act(async () => setValue(hexInput, '#ff8800'));
    expect(redInput.value).toBe('255');

    await act(async () => setValue(redInput, '0'));
    expect(hexInput.value.toLowerCase()).toBe('#008800');

    const applyBtn = Array.from(dialog.querySelectorAll('button')).find(
      (button) => button.textContent === t('ui.apply'),
    )!;
    await act(async () => applyBtn.click());
    expect(onApply).toHaveBeenCalledWith('#008800');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
