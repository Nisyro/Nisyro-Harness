import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeftIcon, GlobeAltIcon } from '@heroicons/react/24/outline';
import { StarIcon } from '@heroicons/react/24/solid';
import { t } from '../../../core/protocol/i18n';
import { Button } from '../../../ui/Button';
import { IconButton } from '../../../ui/IconButton';
import type { BrowserState } from '../contract';
import { act, client, failure } from './store';
import { HistoryIcon } from './HistoryIcon';
import { VisitGroups } from './VisitGroups';

export function BrowserLibrary({
  state,
  open,
  onReturn,
}: {
  state: BrowserState;
  open: (url: string) => void;
  onReturn?: () => void;
}) {
  const [selected, setSelected] = useState(new Set<number>());
  const batch = useMutation({
    mutationFn: (ids: number[]) =>
      client.action({ scope: state.scope, action: { type: 'openRecent', ids } }),
    onSuccess: () => setSelected(new Set()),
    onError: failure,
  });
  return (
    <div
      data-browser-library=""
      className="@container flex min-h-0 flex-1 flex-col overflow-y-auto rounded-b-card bg-surface in-data-wallpaper:bg-transparent"
    >
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-4 py-5 @md:px-6 @md:py-6">
        {onReturn && (
          <Button
            data-browser-return=""
            className="self-start"
            size="sm"
            variant="ghost"
            onClick={onReturn}
          >
            <ArrowLeftIcon className="size-4" />
            {t('browser.return')}
          </Button>
        )}
        {!!state.bookmarks.length && (
          <section data-browser-bookmarks="">
            <h2 className="mb-2 px-3 text-ui-headline">{t('browser.bookmarks')}</h2>
            <ul className="grid grid-cols-1 gap-2 @md:grid-cols-2 @2xl:grid-cols-3">
              {state.bookmarks.map(({ url, title }) => {
                const host = URL.parse(url)?.host || url;
                return (
                  <li key={url} className="flex min-w-0 items-center rounded-control bg-inset pr-2">
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-control px-3 py-2 text-left hover:bg-hover focus-visible:shadow-focus"
                      onClick={() => open(url)}
                      title={url}
                    >
                      <HistoryIcon url={url} />
                      <span className="min-w-0 flex-1">
                        <span dir="auto" className="block truncate text-ui-callout font-medium">
                          {title || host}
                        </span>
                        <span dir="ltr" className="block truncate text-ui-caption text-ink-2">
                          {host}
                        </span>
                      </span>
                    </button>
                    <IconButton
                      size="sm"
                      title={t('browser.unsave')}
                      aria-label={t('browser.unsave') + ' ' + (title || host)}
                      onClick={() => act({ type: 'unbookmark', url }, state.scope)}
                    >
                      <StarIcon className="text-accent" />
                    </IconButton>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {!!state.recent.length && (
          <section data-browser-recent="">
            <h2 className="mb-2 px-3 text-ui-headline">{t('browser.recent')}</h2>
            <VisitGroups
              items={state.recent}
              selected={selected}
              setSelected={setSelected}
              busy={batch.isPending}
              onOpen={open}
              actions={{ type: 'open', openMany: (ids) => batch.mutate(ids) }}
            />
          </section>
        )}
        {!state.bookmarks.length && !state.recent.length && (
          <div className="grid flex-1 place-content-center justify-items-center gap-3 text-ink-2">
            <GlobeAltIcon className="size-10" />
            <span className="text-ui-body">
              {t(onReturn ? 'browser.no_history' : 'browser.address')}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
