import { createContext, useContext, useState } from 'react';
import {
  Icon,
  type DialogProps,
  type DropOption,
  type SelectProps,
  type ToastProps,
  type UIComponents,
  type ViewerController,
  type ViewerState,
} from '@p10node/office-engine';
import { t } from '../../../../core/protocol/i18n';
import { SlideSizeIcon } from '../../../../ui/SlideSizeIcon';
import { Button } from '../../../../ui/Button';
import { cn } from '../../../../ui/cn';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../../ui/Dialog';
import { Popover, PopoverAnchor, PopoverContent } from '../../../../ui/Popover';
import { showToast } from '../../../../ui/Toast';

export const OfficeSlideContext = createContext<{
  present: (fromStart: boolean) => void;
  resize?: () => void;
} | null>(null);

function scrollListOption(list: HTMLDivElement, option: HTMLElement) {
  const listRect = list.getBoundingClientRect();
  const optionRect = option.getBoundingClientRect();
  if (optionRect.top < listRect.top) list.scrollTop -= listRect.top - optionRect.top;
  else if (optionRect.bottom > listRect.bottom)
    list.scrollTop += optionRect.bottom - listRect.bottom;
}

function OfficeSelect({
  title,
  options: items,
  onChange,
  value,
  placeholder,
  label,
  icon,
  width,
  menuWidth,
  disabled,
  alignRight,
  className,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const slides = useContext(OfficeSlideContext);
  const sizeOption: DropOption<string> | null =
    slides && icon === 'slideAdd'
      ? {
          value: 'slideSize',
          label: t('document.office_slide_size'),
          sep: true,
          disabled: !slides.resize,
        }
      : null;
  const options = sizeOption ? [...items, sizeOption] : items;
  const [collision, setCollision] = useState<{ boundary: HTMLElement | null; pad: number }>({
    boundary: null,
    pad: 24,
  });
  const hasValue = value !== undefined;
  const selectedIndex = hasValue ? options.findIndex((option) => option.value === value) : -1;
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;
  const triggerLabel = label === undefined ? (selected?.label ?? placeholder ?? '') : label;

  const openMenu = (trigger: HTMLElement) => {
    const editor = trigger.closest<HTMLElement>('[data-office-editor]');
    const ebar = editor?.querySelector<HTMLElement>('.de-ebar-host');
    const editorRect = editor?.getBoundingClientRect();
    const ebarRect = ebar?.getBoundingClientRect();
    const pad =
      editorRect && ebarRect && ebarRect.width > 0
        ? Math.max(12, Math.round(ebarRect.left - editorRect.left))
        : 16;
    const initial =
      selectedIndex >= 0 ? selectedIndex : options.findIndex((option) => !option.disabled);
    setCollision({ boundary: editor, pad });
    setHighlighted(initial);
    setOpen(true);
  };

  const pick = (option: DropOption<string | number>) => {
    if (option.disabled) return;
    setOpen(false);
    if (option === sizeOption) {
      slides?.resize?.();
      return;
    }
    if (
      slides &&
      options.length === 2 &&
      options[0]?.value === 'cur' &&
      options[1]?.value === 'start'
    ) {
      slides.present(option.value === 'start');
      return;
    }
    onChange(option.value);
  };

  const [attachList] = useState(() => (list: HTMLDivElement | null) => {
    if (!list) return;
    const initial = list.querySelector<HTMLElement>('[data-active="true"]');
    if (initial) scrollListOption(list, initial);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        return;
      }
      if (event.key === 'Tab') {
        setOpen(false);
        return;
      }
      const enabled = Array.from(
        list.querySelectorAll<HTMLElement>('[role="option"]:not([data-disabled="true"])'),
      );
      if (event.key === 'Enter') {
        const current = list.querySelector<HTMLElement>('[data-active="true"]');
        if (!current) return;
        event.preventDefault();
        event.stopPropagation();
        current.click();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      if (!enabled.length) return;
      event.preventDefault();
      event.stopPropagation();
      const currentPos = enabled.findIndex((item) => item.dataset.active === 'true');
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const nextPos =
        currentPos < 0
          ? delta > 0
            ? 0
            : enabled.length - 1
          : (currentPos + delta + enabled.length) % enabled.length;
      const target = enabled[nextPos]!;
      const index = Number(target.dataset.i);
      setHighlighted(index);
      scrollListOption(list, target);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) setOpen(false);
      }}
    >
      <PopoverAnchor asChild>
        <span className="de-dd-wrap">
          <button
            type="button"
            className={cn('de-dd', open && 'de-dd-open', className)}
            style={width ? { width } : undefined}
            title={title}
            aria-label={title}
            aria-haspopup="listbox"
            aria-expanded={open}
            disabled={disabled}
            onMouseDown={(event) => {
              event.preventDefault();
              if (disabled) return;
              if (open) setOpen(false);
              else openMenu(event.currentTarget);
            }}
            onClick={(event) => event.preventDefault()}
            onKeyDown={(event) => {
              if (open || disabled) return;
              if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                openMenu(event.currentTarget);
              }
            }}
          >
            {icon && <Icon name={icon} />}
            {triggerLabel !== null && (
              <span className={cn('de-dd-label', !(selected || label !== undefined) && 'de-dd-ph')}>
                {triggerLabel}
              </span>
            )}
            <Icon name="chevron" size={14} />
          </button>
        </span>
      </PopoverAnchor>
      <PopoverContent
        ref={attachList}
        side="bottom"
        sideOffset={10}
        align={alignRight ? 'end' : 'start'}
        avoidCollisions
        collisionBoundary={collision.boundary}
        collisionPadding={{ top: 12, bottom: 12, left: collision.pad, right: collision.pad }}
        data-office-select-pop=""
        role="listbox"
        aria-label={title}
        className="max-h-80 w-auto p-1"
        style={menuWidth ? { minWidth: menuWidth } : undefined}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onMouseDown={(event) => event.preventDefault()}
      >
        {options.map((option, index) => (
          <div key={`${index}:${String(option.value)}`}>
            {option.sep && index > 0 && <div className="my-1 h-px bg-line" role="separator" />}
            {option.head && (
              <div className="px-2.5 pt-1.5 pb-0.5 text-ui-caption text-ink-3" role="presentation">
                {option.head}
              </div>
            )}
            <div
              data-i={index}
              data-active={index === highlighted ? 'true' : undefined}
              data-disabled={option.disabled ? 'true' : undefined}
              role="option"
              aria-selected={index === selectedIndex}
              aria-disabled={option.disabled || undefined}
              className={cn(
                'flex min-h-control-xs cursor-default select-none items-center gap-2 rounded-control px-2 py-1 text-ui-callout text-ink',
                index === highlighted && !option.disabled && 'bg-accent-tint',
                option.disabled && 'pointer-events-none opacity-40',
              )}
              onMouseMove={() => {
                if (!option.disabled && index !== highlighted) setHighlighted(index);
              }}
              onClick={() => pick(option)}
            >
              {hasValue && (
                <span className="inline-flex w-4 shrink-0 items-center justify-center text-accent-ink">
                  {index === selectedIndex && <Icon name="check" size={14} />}
                </span>
              )}
              {option === sizeOption && <SlideSizeIcon className="size-4 shrink-0" />}
              {option.icon && <Icon name={option.icon} size={16} />}
              <span className="min-w-0 flex-1 truncate" style={option.style}>
                {option.label}
              </span>
              {option.hint && (
                <span className="ml-auto pl-6 text-ui-caption tabular-nums text-ink-2">
                  {option.hint}
                </span>
              )}
            </div>
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}

export function OfficeZoomMenu({
  zoom,
  controller,
}: {
  zoom: NonNullable<ViewerState['zoom']>;
  controller: ViewerController;
}) {
  return (
    <OfficeSelect
      title={t('document.office_zoom')}
      label={
        <span className="inline-block min-w-9 text-right tabular-nums">
          {Math.round(zoom.effective * 100)}%
        </span>
      }
      value={zoom.value}
      alignRight
      options={[
        { value: 'in', label: t('ui.zoom_in') },
        { value: 'out', label: t('ui.zoom_out') },
        { value: 'fit', label: t('ui.fit_width'), sep: true },
        ...[50, 75, 100, 125, 150, 200].map((percent) => ({
          value: percent / 100,
          label: `${percent}%`,
        })),
      ]}
      onChange={(value) => {
        if (value === 'in') controller.zoomIn();
        else if (value === 'out') controller.zoomOut();
        else if (value === 'fit' || typeof value === 'number') controller.setZoom(value);
      }}
    />
  );
}

function OfficeDialog({
  title,
  kind = 'dialog',
  onClose,
  onSubmit,
  children,
  actions,
}: DialogProps) {
  const buttons = (
    <DialogFooter>
      {actions.map((action, index) => (
        <Button
          key={`${index}:${action.label}`}
          type={action.submit && onSubmit ? 'submit' : 'button'}
          variant={action.extra ? 'ghost' : action.primary ? 'accent' : 'secondary'}
          className={action.extra ? 'mr-auto' : undefined}
          autoFocus={action.autoFocus}
          onClick={action.submit && onSubmit ? undefined : action.onClick}
        >
          {action.label}
        </Button>
      ))}
    </DialogFooter>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        size={kind === 'alert' ? 'sm' : 'md'}
        role={kind === 'alert' ? 'alertdialog' : 'dialog'}
        className="de-office-dialog"
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogClose />
        </DialogHeader>
        {onSubmit ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit();
            }}
          >
            <div className="mt-4 flex flex-col gap-3 text-ui-body text-ink">{children}</div>
            {buttons}
          </form>
        ) : (
          <>
            <div className="mt-4 flex flex-col gap-3 text-ui-body text-ink">{children}</div>
            {buttons}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function OfficeToastMessage({ text }: ToastProps) {
  const [notify] = useState(() => (node: HTMLSpanElement | null) => {
    if (node) showToast({ variant: 'neutral', title: text });
  });
  return <span hidden ref={notify} />;
}

function OfficeToast({ text }: ToastProps) {
  return <OfficeToastMessage key={text} text={text} />;
}

export const officeComponents: Partial<UIComponents> = {
  Select: OfficeSelect,
  Dialog: OfficeDialog,
  Toast: OfficeToast,
};
