import { useState } from 'react';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { TrashIcon } from '@heroicons/react/24/outline';
import { getLocale, t } from '../../../core/protocol/i18n';
import { errorMessage } from '../../../core/protocol/contract';
import { Button } from '../../../ui/Button';
import { Checkbox } from '../../../ui/Checkbox';
import { HistoryIcon } from './HistoryIcon';
import { IconButton } from '../../../ui/IconButton';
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
        <DialogContent compact>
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
  const days = new Map<string, typeof items>();
  const date = new Intl.DateTimeFormat('sv-SE');
  const today = date.format(new Date());
  const time = new Intl.DateTimeFormat(getLocale(), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const checked: number[] = [];
  for (const item of items) {
    const day = date.format(item.time);
    const group = days.get(day);
    if (group) group.push(item);
    else days.set(day, [item]);
    if (selected.has(item.id)) checked.push(item.id);
  }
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
        {Array.from(days, ([day, entries], index) => (
          <section key={day} className="mb-5 last:mb-0">
            <div className="mb-1.5 flex min-h-control-xs flex-wrap items-center justify-between gap-1 px-3">
              <h3 className="text-ui-callout font-medium">
                <time dateTime={day}>
                  {day === today ? t('browser.history_today', { value0: day }) : day}
                </time>
              </h3>
              {index === 0 && checked.length > 0 && (
                <div className="ml-auto flex items-center gap-1" data-history-selection="">
                  <span role="status" className="mr-1 text-ui-callout text-ink-2">
                    {t('browser.history_selected', { value0: checked.length })}
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => setSelected(new Set())}
                  >
                    {t('browser.dialog_cancel')}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => remove.mutate(checked)}
                  >
                    <TrashIcon />
                    {t('browser.history_delete')}
                  </Button>
                </div>
              )}
            </div>
            <ul className="divide-y divide-line rounded-panel bg-inset px-3">
              {entries.map((item) => {
                const title = item.title || item.url;
                const label = t('browser.history_remove', { value0: title });
                const open = () => {
                  close();
                  act({ type: 'open', address: item.url });
                };
                return (
                  <li key={item.id} className="flex min-w-0 items-center gap-2 py-3">
                    <Checkbox
                      aria-label={t('browser.history_select', { value0: title })}
                      disabled={busy}
                      checked={selected.has(item.id)}
                      onChange={(e) => {
                        const next = new Set(selected);
                        if (e.currentTarget.checked) next.add(item.id);
                        else next.delete(item.id);
                        setSelected(next);
                      }}
                    />
                    <HistoryIcon url={item.url} />
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      data-visit={item.id}
                      title={item.url}
                      onClick={open}
                    >
                      <span className="block truncate text-ui-body" dir="auto">
                        {title}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1 text-ui-caption text-ink-2">
                        <span className="truncate" dir="ltr">
                          {item.url.replace(/^https?:\/\//i, '')}
                        </span>
                        <span aria-hidden="true">·</span>
                        <time
                          className="shrink-0 tabular-nums"
                          dateTime={new Date(item.time).toISOString()}
                        >
                          {time.format(item.time)}
                        </time>
                      </span>
                    </button>
                    <IconButton
                      aria-label={label}
                      title={label}
                      disabled={busy}
                      onClick={() => remove.mutate([item.id])}
                    >
                      <TrashIcon />
                    </IconButton>
                    <Button size="sm" variant="secondary" onClick={open}>
                      {t('browser.history_open')}
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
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
