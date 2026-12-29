// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  OfficeSlideContext,
  officeComponents,
} from '../../../../../src/modules/document/view/office/OfficeEngineUi';
import { toasts, dismissToast } from '../../../../../src/ui/Toast';

vi.mock('@p10node/office-engine', () => ({
  Icon: ({ name }: { name: string }) => <span data-icon={name} />,
}));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  for (const item of toasts()) dismissToast(item.id);
  vi.unstubAllGlobals();
});

it('OfficeSelect opens in a portal without stealing focus and supports keyboard selection', async () => {
  const Select = officeComponents.Select!;
  const onChange = vi.fn();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        <Select
          title="Line spacing"
          value={1}
          options={[
            { value: 1, label: 'Single' },
            { value: 1.5, label: '1.5' },
            { value: 2, label: 'Double' },
          ]}
          onChange={onChange}
        />,
      );
    });

    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Line spacing"]',
    )!;
    const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    await act(async () => {
      trigger.dispatchEvent(mouseDown);
    });
    expect(mouseDown.defaultPrevented).toBe(true);

    const list = document.querySelector<HTMLElement>('[data-office-select-pop]');
    expect(list).not.toBeNull();
    expect(list!.querySelectorAll('[role="option"]').length).toBe(3);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    expect(onChange).toHaveBeenCalledWith(1.5);
    expect(document.querySelector('[data-office-select-pop]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('OfficeSelect routes the slideshow options to the host present handler', async () => {
  const Select = officeComponents.Select!;
  const onChange = vi.fn();
  const onPresent = vi.fn();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        <OfficeSlideContext.Provider value={{ present: onPresent }}>
          <Select
            title="Present"
            options={[
              { value: 'cur', label: 'From current slide' },
              { value: 'start', label: 'From beginning' },
            ]}
            onChange={onChange}
          />
        </OfficeSlideContext.Provider>,
      );
    });

    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Present"]')!;
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    });
    const options = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
    expect(options.map((option) => option.textContent)).toEqual([
      'From current slide',
      'From beginning',
    ]);
    await act(async () => options[1]!.click());

    expect(onPresent).toHaveBeenCalledWith(true);
    expect(onChange).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('OfficeDialog renders Nisyro dialog with form submit, accent primary, secondary and extra buttons', async () => {
  const Dialog = officeComponents.Dialog!;
  const onClose = vi.fn();
  const onSubmit = vi.fn();
  const onExtra = vi.fn();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        <Dialog
          title="Page setup"
          onClose={onClose}
          onSubmit={onSubmit}
          actions={[
            { label: 'Reset', extra: true, onClick: onExtra },
            { label: 'Cancel', onClick: onClose },
            { label: 'Apply', primary: true, submit: true },
          ]}
        >
          <input aria-label="Margin" defaultValue="1" />
        </Dialog>,
      );
    });

    const dialog = document.querySelector('[data-slot="dialog-content"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('Page setup');

    const buttons = Array.from(dialog!.querySelectorAll('button'));
    const resetBtn = buttons.find((button) => button.textContent === 'Reset')!;
    const cancelBtn = buttons.find((button) => button.textContent === 'Cancel')!;
    const applyBtn = buttons.find((button) => button.textContent === 'Apply')!;

    expect(applyBtn.type).toBe('submit');
    await act(async () => resetBtn.click());
    expect(onExtra).toHaveBeenCalledOnce();
    await act(async () => cancelBtn.click());
    expect(onClose).toHaveBeenCalledOnce();
    await act(async () => applyBtn.click());
    expect(onSubmit).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('OfficeToast forwards notifications to Nisyro Toaster', async () => {
  const Toast = officeComponents.Toast!;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(<Toast text="Saved copy" />);
    });
    expect(toasts().some((item) => item.title === 'Saved copy')).toBe(true);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
