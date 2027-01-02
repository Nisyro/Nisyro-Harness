import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { InformationCircleIcon } from '@heroicons/react/24/outline';
import { CheckIcon } from '@heroicons/react/24/solid';
import { t } from '../../../core/protocol/i18n';
import { errorMessage } from '../../../core/protocol/contract';
import { Button } from '../../../ui/Button';
import { ErrorText } from '../../../ui/Alert';
import { cn } from '../../../ui/cn';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../ui/Dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../ui/Tooltip';
import { client, resetChromeImport, useBrowser } from './store';

const phaseKeys = {
  reading: 'browser.chrome_phase_reading',
  decrypting: 'browser.chrome_phase_decrypting',
  elevating: 'browser.chrome_phase_elevating',
  writing: 'browser.chrome_phase_writing',
} as const;

export function ImportChromeCookies({ disabled }: { disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [profile, setProfile] = useState<string | null>(null);
  const progress = useBrowser((state) => state.chromeImport);
  const accounts = useQuery({
    queryKey: ['browser', 'chromeAccounts'],
    queryFn: () => client.chromeAccounts(),
    enabled: open,
  });
  const importer = useMutation({
    mutationFn: (target: string) => client.importChrome({ profile: target, scope: 'all' }),
    onMutate: () => resetChromeImport(),
  });
  const list = accounts.data ?? [];
  const selected = profile ?? list[0]?.profile ?? null;
  const error = accounts.error ?? importer.error;
  const total = progress?.total ?? 0;
  const percent = total ? Math.min(100, Math.floor(((progress?.done ?? 0) / total) * 100)) : 0;
  const done = importer.isSuccess ? importer.data : null;
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        disabled={disabled || importer.isPending}
        onClick={() => {
          importer.reset();
          setProfile(null);
          setOpen(true);
        }}
      >
        {t('browser.chrome_import_action')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!importer.isPending) setOpen(value);
        }}
      >
        <DialogContent width="compact">
          <DialogHeader>
            <DialogTitle>{t('browser.chrome_import_title')}</DialogTitle>
            <DialogClose disabled={importer.isPending} />
          </DialogHeader>
          <p className="mt-4 text-ui-body text-ink">{t('browser.chrome_account')}</p>
          <div className="mt-2 rounded-panel bg-inset px-card-ui">
            {accounts.isPending ? (
              <p className="py-3.5 text-ui-callout text-ink-2">
                {t('browser.chrome_accounts_loading')}
              </p>
            ) : list.length === 0 ? (
              <p className="py-3.5 text-ui-callout text-ink-2">
                {t('browser.chrome_accounts_empty')}
              </p>
            ) : (
              list.map((account) => (
                <label
                  key={account.profile}
                  className="flex min-h-row-regular items-center gap-3 border-b border-line py-3.5 last:border-0"
                >
                  <input
                    type="radio"
                    name="chrome-account"
                    value={account.profile}
                    checked={selected === account.profile}
                    disabled={importer.isPending}
                    onChange={() => setProfile(account.profile)}
                  />
                  <span className="grid min-w-0 gap-1">
                    <span className="text-ui-body text-ink">{account.name}</span>
                    {account.email && (
                      <span className="text-ui-callout text-ink-2">{account.email}</span>
                    )}
                  </span>
                </label>
              ))
            )}
          </div>
          <div className="mt-4 flex items-center justify-between gap-3">
            <span className="text-ui-body text-ink-2">{t('browser.chrome_scope')}</span>
            <label className="flex items-center gap-3 text-ui-body text-ink">
              <input type="radio" name="chrome-scope" defaultChecked />
              {t('browser.chrome_scope_all')}
            </label>
          </div>
          {done ? (
            <div className="mt-4 rounded-panel bg-inset px-card-ui py-4" role="status">
              <div className="flex items-center gap-3">
                <span className="flex size-4 shrink-0 items-center justify-center rounded-inline-control bg-success-fill text-on-accent">
                  <CheckIcon aria-hidden="true" className="size-3" />
                </span>
                <span className="text-ui-body text-ink">{t('browser.chrome_import_done')}</span>
              </div>
              <div className="mt-1 flex items-center gap-6 pl-7">
                <span className="text-ui-callout text-ink-2">
                  {t('browser.chrome_imported_count', { value0: done.imported })}
                </span>
                <span className="flex items-center gap-1 text-ui-callout text-ink-2">
                  {t('browser.chrome_skipped_count', { value0: done.skipped })}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={t('browser.chrome_skipped_hint')}
                        className="flex items-center text-ink-3"
                      >
                        <InformationCircleIcon aria-hidden="true" className="size-4" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{t('browser.chrome_skipped_hint')}</TooltipContent>
                  </Tooltip>
                </span>
              </div>
            </div>
          ) : (
            <>
              <p className="mt-4 text-ui-body text-ink-2">{t('browser.chrome_quit_hint')}</p>
              <p className="mt-2 text-ui-body text-ink-2">{t('browser.chrome_elevate_hint')}</p>
            </>
          )}
          {importer.isPending && (
            <div className="mt-4 grid gap-2">
              <div className="flex items-center justify-between gap-3 text-ui-callout text-ink-2">
                <span>{t(phaseKeys[progress?.phase ?? 'reading'])}</span>
                {total > 0 && <span className="tabular-nums">{percent}%</span>}
              </div>
              <div
                aria-label={t('browser.chrome_import_progress')}
                aria-valuemax={100}
                aria-valuemin={0}
                aria-valuenow={total > 0 ? percent : undefined}
                className="h-1 overflow-hidden rounded-full bg-line"
                role="progressbar"
              >
                <div
                  className={cn(
                    'h-full rounded-full bg-accent-fill',
                    total > 0 ? '' : 'animate-pulse',
                  )}
                  style={{ width: total > 0 ? `${percent}%` : '100%' }}
                />
              </div>
            </div>
          )}
          {error != null && <ErrorText>{errorMessage(error)}</ErrorText>}
          <DialogFooter>
            {done ? (
              <Button variant="accent" onClick={() => setOpen(false)}>
                {t('browser.chrome_done_action')}
              </Button>
            ) : (
              <>
                <Button
                  variant="secondary"
                  disabled={importer.isPending}
                  onClick={() => setOpen(false)}
                >
                  {t('browser.dialog_cancel')}
                </Button>
                <Button
                  variant="accent"
                  disabled={importer.isPending || !selected}
                  onClick={() => {
                    if (selected) importer.mutate(selected);
                  }}
                >
                  {importer.isPending
                    ? t('browser.chrome_importing')
                    : t('browser.chrome_import_action')}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
