import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { t } from '../../../core/protocol/i18n';
import { errorMessage } from '../../../core/protocol/contract';
import { Button } from '../../../ui/Button';
import { Checkbox } from '../../../ui/Checkbox';
import { ErrorText } from '../../../ui/Alert';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '../../../ui/Dialog';
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from '../../../ui/Select';
import { SettingRow } from '../../../ui/SettingRow';
import { historyRanges, type ClearSelection } from '../contract';
import { client } from './store';

export function ClearBrowserData({ disabled }: { disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [cleared, setCleared] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={() => {
          setCleared(false);
          setOpen(true);
        }}
      >
        {t('browser.clear')}
      </Button>
      {cleared && (
        <span role="status" className="text-ui-callout text-ink-2">
          {t('browser.cleared')}
        </span>
      )}
      <ClearBrowserDataDialog
        open={open}
        onOpenChange={setOpen}
        onCleared={() => setCleared(true)}
      />
    </>
  );
}

export function ClearBrowserDataDialog({
  open,
  onOpenChange,
  onCleared,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCleared?: () => void;
}) {
  const clear = useMutation({
    mutationFn: (selection: ClearSelection) => client.clearData(selection),
    onSuccess: () => {
      onCleared?.();
      onOpenChange(false);
    },
  });
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) clear.reset();
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!clear.isPending) onOpenChange(value);
      }}
    >
      <DialogContent width="compact">
        <DialogHeader>
          <DialogTitle>{t('browser.data')}</DialogTitle>
          <DialogClose disabled={clear.isPending} />
        </DialogHeader>
        <DialogDescription>{t('browser.confirm_hint')}</DialogDescription>
        <DataOptions
          busy={clear.isPending}
          error={clear.error}
          cancel={() => onOpenChange(false)}
          submit={clear.mutate}
        />
      </DialogContent>
    </Dialog>
  );
}
function DataOptions({
  busy,
  error,
  cancel,
  submit,
}: {
  busy: boolean;
  error: unknown;
  cancel: () => void;
  submit: (value: ClearSelection) => void;
}) {
  const [selected, setSelected] = useState({ history: true, cache: false, cookies: false });
  const [range, setRange] = useState<(typeof historyRanges)[number]>('day');
  return (
    <>
      <div className="mt-4 rounded-panel bg-inset px-card-ui">
        {(['history', 'cache', 'cookies'] as const).map((key) => {
          const title = t(key === 'history' ? 'browser.history_group' : 'browser.' + key);
          return (
            <SettingRow
              key={key}
              settingId={'browser-delete-' + key}
              title={<label htmlFor={'delete-' + key}>{title}</label>}
              description={t('browser.delete_' + key)}
              leading={
                <Checkbox
                  id={'delete-' + key}
                  disabled={busy}
                  checked={selected[key]}
                  onChange={(event) =>
                    setSelected({ ...selected, [key]: event.currentTarget.checked })
                  }
                />
              }
            >
              {key === 'history' ? (
                <Select
                  value={range}
                  disabled={busy || !selected.history}
                  onValueChange={(next) => {
                    const value = historyRanges.find((item) => item === next);
                    if (value) setRange(value);
                  }}
                >
                  <SelectTrigger aria-label={t('browser.range')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {historyRanges.map((item) => (
                      <SelectItem key={item} value={item}>
                        {t('browser.range_' + item)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <span className="text-ui-callout text-ink-2">{t('browser.delete_all')}</span>
              )}
            </SettingRow>
          );
        })}
      </div>
      {error != null && <ErrorText>{errorMessage(error)}</ErrorText>}
      <DialogFooter>
        <Button disabled={busy} variant="secondary" onClick={cancel}>
          {t('browser.dialog_cancel')}
        </Button>
        <Button
          variant="accent"
          disabled={busy || !Object.values(selected).some(Boolean)}
          onClick={() => submit({ ...selected, history: selected.history ? range : null })}
        >
          {t('browser.delete_selected')}
        </Button>
      </DialogFooter>
    </>
  );
}
