import { t as i18nT } from '../../../core/protocol/i18n';
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DocumentTextIcon } from '@heroicons/react/24/outline';
import { errorMessage } from '../../../core/protocol/contract';
import type { SkillDependency } from '../../../core/protocol/capabilities';
import type { OutlineIcon } from '../../../ui/outline-icon';
import { Button } from '../../../ui/Button';
import { Card } from '../../../ui/Card';
import { ErrorText } from '../../../ui/Alert';
import { documentClient } from './client';
import { DocumentTokenDialog } from './DocumentTokenDialog';

const tokenStatusQueryKey = ['document', 'reader-token-status'];

export function DocumentCapabilitiesSetup() {
  return (
    <div className="grid gap-3 empty:hidden">
      <DocumentReadingSetup />
    </div>
  );
}

function DocumentReadingSetup() {
  const [configuring, setConfiguring] = useState(false);
  const status = useQuery({
    queryKey: tokenStatusQueryKey,
    queryFn: () => documentClient.readerTokenStatus(),
    enabled: Boolean(window.nisyro),
  });
  const dependency = status.data;
  const ready = dependency?.status === 'ready';

  return (
    <>
      <CapabilityCard
        icon={DocumentTextIcon}
        title={i18nT('document.document_reading')}
        description={
          <p className="text-ui-subhead text-ink-2">
            {i18nT('document.read_word_excel_powerpoint')}
          </p>
        }
        dependency={dependency}
        error={status.error ? errorMessage(status.error) : dependency?.error}
        action={
          <Button size="sm" variant="outline" onClick={() => setConfiguring(true)}>
            {ready ? i18nT('document.change_token') : i18nT('document.configure_token')}
          </Button>
        }
      />
      <DocumentTokenDialog configured={ready} open={configuring} onOpenChange={setConfiguring} />
    </>
  );
}

function CapabilityCard({
  icon: Icon,
  title,
  description,
  error,
  action,
}: {
  icon: OutlineIcon;
  title: string;
  description: ReactNode;
  dependency: SkillDependency | undefined;
  error: string | undefined;
  action: ReactNode;
}) {
  return (
    <Card
      className="in-data-wallpaper:wallpaper-panel in-data-wallpaper:shadow-hairline"
      variant="surface"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <Icon aria-hidden="true" className="size-5 shrink-0 text-ink-2" />
          <div className="grid min-w-0 gap-1">
            <h3 className="text-ui-headline text-ink">{title}</h3>
            {description}
          </div>
        </div>
        <div className="shrink-0">{action}</div>
      </div>
      {error ? (
        <ErrorText className="mt-2 truncate" title={error}>
          {error}
        </ErrorText>
      ) : null}
    </Card>
  );
}
