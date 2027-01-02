import { Square2StackIcon, TrashIcon } from '@heroicons/react/24/outline';
import { getLocale, t } from '../../../core/protocol/i18n';
import { Button } from '../../../ui/Button';
import { Checkbox } from '../../../ui/Checkbox';
import { IconButton } from '../../../ui/IconButton';
import { useNow } from '../../../ui/use-now';
import type { BrowserVisit } from '../contract';
import { HistoryIcon } from './HistoryIcon';

type Actions =
  | { type: 'remove'; remove: (ids: number[]) => void }
  | { type: 'open'; openMany: (ids: number[]) => void };
export function VisitGroups({
  items,
  selected,
  setSelected,
  actions,
  busy,
  onOpen,
}: {
  items: BrowserVisit[];
  selected: Set<number>;
  setSelected: (next: Set<number>) => void;
  actions: Actions;
  busy: boolean;
  onOpen: (url: string) => void;
}) {
  const now = useNow(60_000);
  const days = new Map<string, typeof items>();
  const date = new Intl.DateTimeFormat('sv-SE');
  const today = date.format(new Date(now));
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

  return (
    <>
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
                  onClick={() => {
                    if (actions.type === 'remove') actions.remove(checked);
                    else actions.openMany(checked);
                  }}
                >
                  {actions.type === 'remove' ? <TrashIcon /> : <Square2StackIcon />}
                  {t(actions.type === 'remove' ? 'browser.history_delete' : 'browser.batch_open')}
                </Button>
              </div>
            )}
          </div>
          <ul className="divide-y divide-line rounded-panel bg-inset px-3">
            {entries.map((item) => {
              const title = item.title || item.url;
              const label = t('browser.history_remove', { value0: title });
              const open = () => onOpen(item.url);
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
                  {actions.type === 'remove' && (
                    <IconButton
                      aria-label={label}
                      title={label}
                      disabled={busy}
                      onClick={() => actions.remove([item.id])}
                    >
                      <TrashIcon />
                    </IconButton>
                  )}
                  <Button size="sm" variant="secondary" onClick={open}>
                    {t('browser.history_open')}
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}
