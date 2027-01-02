import { useState } from 'react';
import { t } from '../../../../core/protocol/i18n';
import { ErrorText } from '../../../../ui/Alert';
import { Button } from '../../../../ui/Button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../../ui/Dialog';
import { Field } from '../../../../ui/Field';
import { Input } from '../../../../ui/Input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../../ui/Select';
import {
  MAX_SLIDE_CM,
  MIN_SLIDE_CM,
  slideSizePresets,
  type SlideSizeInfo,
  type SlideSizePresetKey,
} from './slide-size';

function SlideSizeDialogBody({
  initial,
  busy,
  onClose,
  onApply,
}: {
  initial: SlideSizeInfo;
  busy: boolean;
  onClose: () => void;
  onApply: (widthCm: number, heightCm: number, preset: SlideSizePresetKey | 'custom') => void;
}) {
  const [preset, setPreset] = useState<SlideSizePresetKey | 'custom'>(initial.preset);
  const [widthText, setWidthText] = useState(String(initial.widthCm));
  const [heightText, setHeightText] = useState(String(initial.heightCm));
  const widthCm = Number(widthText);
  const heightCm = Number(heightText);
  const invalid =
    !Number.isFinite(widthCm) ||
    !Number.isFinite(heightCm) ||
    widthCm < MIN_SLIDE_CM ||
    widthCm > MAX_SLIDE_CM ||
    heightCm < MIN_SLIDE_CM ||
    heightCm > MAX_SLIDE_CM;

  return (
    <DialogContent width="compact">
      <DialogHeader>
        <DialogTitle>{t('document.office_slide_size')}</DialogTitle>
        <DialogClose disabled={busy} />
      </DialogHeader>
      <DialogDescription>{t('document.office_slide_size_desc')}</DialogDescription>
      <form
        className="mt-4 grid gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (invalid || busy) return;
          onApply(widthCm, heightCm, preset);
        }}
      >
        <Field label={t('document.office_slide_preset')}>
          <Select
            disabled={busy}
            value={preset}
            onValueChange={(value) => {
              const matched = slideSizePresets.find((item) => item.key === value);
              if (matched) {
                setPreset(matched.key);
                setWidthText(String(matched.widthCm));
                setHeightText(String(matched.heightCm));
              } else {
                setPreset('custom');
              }
            }}
          >
            <SelectTrigger aria-label={t('document.office_slide_preset')} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {slideSizePresets.map((item) => (
                <SelectItem key={item.key} value={item.key}>
                  {t(item.labelKey)}
                </SelectItem>
              ))}
              <SelectItem value="custom">{t('document.office_slide_custom')}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('document.office_slide_width')}>
            <div className="flex items-center gap-2">
              <Input
                aria-label={t('document.office_slide_width')}
                className="text-center tabular-nums"
                disabled={busy}
                inputMode="decimal"
                max={MAX_SLIDE_CM}
                min={MIN_SLIDE_CM}
                step="0.01"
                type="number"
                value={widthText}
                onChange={(event) => {
                  setWidthText(event.target.value);
                  setPreset('custom');
                }}
              />
              <span className="shrink-0 text-ui-callout text-ink-2">cm</span>
            </div>
          </Field>
          <Field label={t('document.office_slide_height')}>
            <div className="flex items-center gap-2">
              <Input
                aria-label={t('document.office_slide_height')}
                className="text-center tabular-nums"
                disabled={busy}
                inputMode="decimal"
                max={MAX_SLIDE_CM}
                min={MIN_SLIDE_CM}
                step="0.01"
                type="number"
                value={heightText}
                onChange={(event) => {
                  setHeightText(event.target.value);
                  setPreset('custom');
                }}
              />
              <span className="shrink-0 text-ui-callout text-ink-2">cm</span>
            </div>
          </Field>
        </div>
        {invalid && <ErrorText>{t('document.office_slide_size_invalid')}</ErrorText>}
        <DialogFooter>
          <Button disabled={busy} variant="secondary" onClick={onClose}>
            {t('ui.cancel')}
          </Button>
          <Button disabled={invalid || busy} type="submit" variant="accent">
            {t('ui.apply')}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

export function SlideSizeDialog({
  open,
  initial,
  busy,
  onOpenChange,
  onApply,
}: {
  open: boolean;
  initial: SlideSizeInfo;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onApply: (widthCm: number, heightCm: number, preset: SlideSizePresetKey | 'custom') => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      {open && (
        <SlideSizeDialogBody
          key={`${initial.widthCm}:${initial.heightCm}`}
          busy={busy}
          initial={initial}
          onApply={onApply}
          onClose={() => onOpenChange(false)}
        />
      )}
    </Dialog>
  );
}
