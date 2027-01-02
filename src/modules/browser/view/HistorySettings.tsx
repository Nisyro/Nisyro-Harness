import { useState } from 'react';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { VisitGroups } from './VisitGroups';
import { t } from '../../../core/protocol/i18n';
import { errorMessage } from '../../../core/protocol/contract';
import { Button } from '../../../ui/Button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogClose,
  DialogTitle,
  DialogDescription,
  ConfirmDialog,
} from '../../../ui/Dialog';
import { ErrorText } from '../../../ui/Alert';
import { SettingRow } from '../../../ui/SettingRow';
import { SearchInput } from '../../../ui/SearchInput';
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from '../../../ui/Select';
import { retentionOptions, type BrowserPreferences } from '../contract';
import { act, client } from './store';

type Retention = BrowserPreferences['retentionDays'] | 0;
function duration(days: Retention) {
  return days ? t('browser.history_days', { value0: days }) : t('browser.history_off');
}
export function HistorySettings({
  value,
  disabled,
  update,
}: {
  value: BrowserPreferences;
  disabled: boolean;
  update: (patch: Partial<BrowserPreferences>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<Retention | null>(null);
  const current = value.history ? value.retentionDays : 0;
  function change(days: Retention) {
    setPending(null);
    update(days ? { history: true, retentionDays: days } : { history: false });
  }
  return (
    <>
      <SettingRow
        settingId="browser-history"
        title={t('browser.history')}
        description={t('browser.history_hint')}
      >
        <Button variant="secondary" size="sm" disabled={disabled} onClick={() => setOpen(true)}>
          {t('browser.history_view')}
        </Button>
      </SettingRow>
      <SettingRow
        settingId="browser-retention"
        title={t('browser.retention')}
        description={t('browser.retention_hint')}
      >
        <Select
          value={String(current)}
          disabled={disabled}
          onValueChange={(input) => {
            const days = ([0, ...retentionOptions] as const).find((day) => String(day) === input);
            if (days === undefined || days === current) return;
            if (days < current) setPending(days);
            else change(days);
          }}
        >
          <SelectTrigger aria-label={t('browser.retention')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[...retentionOptions, 0 as const].map((days) => (
              <SelectItem key={days} value={String(days)}>
                {duration(days)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingRow>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(next) => {
          if (!next) setPending(null);
        }}
        title={t('browser.retention_confirm')}
        description={
          pending
            ? t('browser.retention_shorter', { value0: pending })
            : t('browser.retention_disable')
        }
        destructive
        confirmLabel={t('browser.retention_apply')}
        onConfirm={() => {
          if (pending !== null) change(pending);
        }}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent width="compact">
          <DialogHeader>
            <DialogTitle>{t('browser.history')}</DialogTitle>
            <DialogClose />
          </DialogHeader>
          <DialogDescription className="sr-only">{t('browser.history_hint')}</DialogDescription>
          <HistoryList close={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}
function HistoryList({ close }: { close: () => void }) {
  const [selected, setSelected] = useState(new Set<number>());
  const [search, setSearch] = useState('');
  const history = useInfiniteQuery({
    queryKey: ['browser', 'visits', search.trim()],
    initialPageParam: null as { time: number; id: number } | null,
    queryFn: ({ pageParam }) => client.visits({ search: search.trim(), before: pageParam }),
    getNextPageParam: (page) => page.next,
    gcTime: 0,
  });
  const remove = useMutation({
    mutationFn: (ids: number[]) => client.deleteVisits(ids),
    onSuccess: async (_, ids) => {
      setSelected((current) => {
        const next = new Set(current);
        for (const id of ids) next.delete(id);
        return next;
      });
      await history.refetch();
    },
  });
  const items = history.data?.pages.flatMap((page) => page.items) ?? [];
  const error = history.error ?? remove.error;
  const busy = remove.isPending;
  return (
    <div className="mt-4 grid min-w-0 gap-3" data-browser-history="">
      <SearchInput
        type="search"
        aria-label={t('browser.history_search')}
        placeholder={t('browser.history_search')}
        maxLength={512}
        value={search}
        onChange={(e) => {
          setSelected(new Set());
          setSearch(e.currentTarget.value);
        }}
      />
      {error && <ErrorText>{errorMessage(error)}</ErrorText>}
      {!error && !items.length && (
        <p role="status" className="py-6 text-center text-ui-callout text-ink-2">
          {t(
            history.isPending
              ? 'browser.history_loading'
              : search.trim()
                ? 'browser.history_no_match'
                : 'browser.history_empty',
          )}
        </p>
      )}
      <div className="-mr-(--scrollbar-size) max-h-80 min-w-0 overflow-y-auto [scrollbar-gutter:stable]">
        <VisitGroups
          items={items}
          selected={selected}
          setSelected={setSelected}
          busy={busy}
          actions={{ type: 'remove', remove: (ids) => remove.mutate(ids) }}
          onOpen={(address) => {
            close();
            act({ type: 'open', address });
          }}
        />
        {history.hasNextPage && (
          <Button
            variant="secondary"
            disabled={history.isFetching || busy}
            onClick={() => void history.fetchNextPage()}
          >
            {t('browser.history_more')}
          </Button>
        )}
      </div>
    </div>
  );
}
