import { useState } from 'react';
import { ArrowPathIcon, WindowIcon } from '@heroicons/react/24/outline';
import { IconButton } from '../../../ui/IconButton';
import { t } from '../../../core/protocol/i18n';
import { errorMessage } from '../../../core/protocol/contract';
import { act, client, failure } from './store';
import { viewport } from './placement';
import type { PreviewSource } from '../contract';

interface Props {
  source: PreviewSource;
  bottomInset: number;
  initialScroll: () => number;
  onScroll: (top: number) => void;
}
export function HtmlDocument(props: Props) {
  const [revision, reload] = useState(0);
  return (
    <div
      className="flex min-h-0 flex-1 flex-col bg-surface"
      style={{ paddingBottom: props.bottomInset }}
    >
      <div className="flex items-center gap-1 px-2 py-1">
        <span className="flex-1 truncate text-ui-caption text-ink-2">{props.source.title}</span>
        <IconButton
          aria-label={t('browser.reload')}
          title={t('browser.reload')}
          onClick={() => reload(revision + 1)}
        >
          <ArrowPathIcon />
        </IconButton>
        <IconButton
          aria-label={t('browser.popout')}
          title={t('browser.popout')}
          onClick={() => act({ type: 'preview', source: props.source })}
        >
          <WindowIcon />
        </IconButton>
      </div>
      <DocumentSurface key={revision} {...props} />
    </div>
  );
}
function DocumentSurface({ source, initialScroll, onScroll }: Props) {
  const [error, setError] = useState('');
  const [mount] = useState(() => (node: HTMLDivElement | null) => {
    if (!node || !window.nisyro) return;
    const id = crypto.randomUUID();
    void client
      .mount({ id, source, top: Math.max(0, initialScroll()) })
      .catch((cause: unknown) => setError(errorMessage(cause)));
    const stop = viewport(node, id);
    return () => {
      stop();
      void client.unmount(id).then(onScroll).catch(failure);
    };
  });
  return (
    <div
      ref={mount}
      className="min-h-0 flex-1 overflow-hidden rounded-b-card text-ui-body text-danger"
      aria-label={source.title}
    >
      {error}
    </div>
  );
}
