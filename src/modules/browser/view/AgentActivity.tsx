import { useState } from 'react';
import {
  XMarkIcon,
  TrashIcon,
  CheckCircleIcon,
  ExclamationCircleIcon,
  MinusCircleIcon,
} from '@heroicons/react/24/outline';
import { Button } from '../../../ui/Button';
import { IconButton } from '../../../ui/IconButton';
import { Spinner } from '../../../ui/Spinner';
import { t } from '../../../core/protocol/i18n';
import type { BrowserActivity } from '../contract';

const labels: Record<string, string> = {
  returnToOpener: 'browser.activity_returnToOpener',
  click: 'browser.activity_click',
  screenshot: 'browser.activity_screenshot',
  doubleClick: 'browser.activity_doubleClick',
  hover: 'browser.activity_hover',
  drag: 'browser.activity_drag',
  fill: 'browser.activity_fill',
  check: 'browser.activity_checkField',
  paste: 'browser.activity_paste',
  press: 'browser.activity_press',
  select: 'browser.activity_select',
  upload: 'browser.activity_upload',
  exportPdf: 'browser.export_pdf',
  wait: 'browser.activity_wait',
  read: 'browser.activity_read',
  inspect: 'browser.activity_inspect',
  require: 'browser.activity_require',
  assert: 'browser.activity_assert',
  form: 'browser.activity_form',
  rows: 'browser.activity_rows',
  scroll: 'browser.activity_scroll',
  acceptDialog: 'browser.activity_acceptDialog',
  dismissDialog: 'browser.activity_dismissDialog',
};
function needsReview(item: BrowserActivity) {
  return item.status === 'failed' || item.status === 'verify';
}
export function AgentActivity({
  items,
  enabled,
  clear,
  close,
}: {
  items: BrowserActivity[];
  enabled: boolean;
  clear: () => void;
  close: () => void;
}) {
  const [issues, setIssues] = useState(false);
  const attention = items.filter(needsReview);
  const visible = (issues ? attention : items).slice().reverse();
  return (
    <section
      aria-label={t('browser.activity_title')}
      data-browser-activity=""
      className="flex min-h-0 max-h-60 shrink-0 flex-col border-b border-line"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          close();
        }
      }}
    >
      <div className="flex min-w-0 items-center gap-1 px-2 py-1">
        <span className="min-w-0 flex-1 truncate text-ui-body font-medium">
          {t('browser.activity_title')}
        </span>
        {items.length > 0 && (
          <>
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={issues}
              data-activity-filter=""
              onClick={() => setIssues(!issues)}
            >
              {issues
                ? t('browser.activity_all')
                : t('browser.activity_issues') + ' ' + attention.length}
            </Button>
            <IconButton
              aria-label={t('browser.activity_clear')}
              title={t('browser.activity_clear')}
              data-activity-clear=""
              onClick={() => {
                setIssues(false);
                clear();
              }}
            >
              <TrashIcon />
            </IconButton>
          </>
        )}
        <IconButton aria-label={t('browser.activity_close')} data-activity-close="" onClick={close}>
          <XMarkIcon />
        </IconButton>
      </div>
      {visible.length === 0 ? (
        <p className="px-3 py-3 text-ui-caption text-ink-2">
          {t(
            !enabled
              ? 'browser.activity_disabled'
              : issues
                ? 'browser.activity_none'
                : 'browser.activity_empty',
          )}
        </p>
      ) : (
        <ol className="min-h-0 overflow-y-auto px-2 pb-1">
          {visible.map((item) => (
            <li key={item.id} data-activity-result={item.status} className="py-1">
              <div className="flex min-w-0 items-center gap-2 text-ui-caption text-ink-2">
                <time
                  className="shrink-0 tabular-nums"
                  dateTime={new Date(item.time).toISOString()}
                >
                  {new Date(item.time).toLocaleTimeString(undefined, { hour12: false })}
                </time>
                <span className="min-w-0 flex-1 truncate text-ui-body text-ink">
                  {t(labels[item.action] ?? 'browser.activity_unknown')}
                </span>
                {item.step && (
                  <span className="truncate tabular-nums">
                    {t('browser.activity_step', {
                      value0: item.step.index + 1,
                      value1: item.step.total,
                    })}
                  </span>
                )}
                {item.status !== 'running' && (
                  <span className="truncate tabular-nums">
                    {t('browser.activity_duration', { value0: item.durationMs })}
                  </span>
                )}
                <span className="flex shrink-0 items-center gap-1">
                  {item.status === 'running' ? (
                    <Spinner />
                  ) : needsReview(item) ? (
                    <ExclamationCircleIcon className="size-4 text-accent" />
                  ) : item.status === 'skipped' ? (
                    <MinusCircleIcon className="size-4" />
                  ) : (
                    <CheckCircleIcon className="size-4" />
                  )}
                  {t('browser.activity_' + item.status)}
                </span>
              </div>
              {item.status === 'verify' && (
                <p className="text-ui-caption text-ink-2">{t('browser.activity_check')}</p>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
