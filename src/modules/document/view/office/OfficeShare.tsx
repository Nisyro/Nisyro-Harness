import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  DocumentDuplicateIcon,
  PhotoIcon,
  DocumentArrowDownIcon,
  EllipsisVerticalIcon,
} from '@heroicons/react/24/outline';
import { errorMessage } from '../../../../core/protocol/contract';
import { t } from '../../../../core/protocol/i18n';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '../../../../ui/Dialog';
import { FileIcon } from '../../../../ui/FileIcon';
import { formatBytes } from '../../../../ui/format-bytes';
import { Button } from '../../../../ui/Button';
import { showToast } from '../../../../ui/Toast';
import { documentClient } from '../client';
import { officeDrafts } from './registry';

interface ShareProps {
  name: string;
  id?: string | null;
  url?: string;
  bytes?: Uint8Array;
}

const actions = [
  ['copy', DocumentDuplicateIcon, 'document.office_copy'],
  ['image', PhotoIcon, 'document.office_image'],
  ['pdf', DocumentArrowDownIcon, 'document.office_pdf'],
] as const;

async function prepare({ id, url, bytes }: ShareProps) {
  const draft = id && officeDrafts.get(id);
  if (draft) {
    if (!(await draft.save())) throw new Error(t('document.office_pending'));
    const saved = draft.currentBytes();
    if (saved) return saved;
  }
  if (bytes) return bytes;
  if (!url) throw new Error(t('document.office_invalid'));
  const response = await fetch(url);
  if (!response.ok) throw new Error(t('document.office_invalid'));
  return new Uint8Array(await response.arrayBuffer());
}

export function OfficeShare(props: ShareProps) {
  const { name, id } = props;
  const [open, setOpen] = useState(false);
  const file = useMutation({ mutationFn: () => prepare(props) });
  const action = useMutation({
    mutationFn: async (kind: 'drag' | 'copy' | 'pdf' | 'image') => {
      if (!file.data) return;
      if (kind === 'drag' || kind === 'copy') {
        await documentClient.shareOffice({
          action: kind,
          source: id ? { id } : { name, bytes: new Uint8Array(file.data) },
        });
        if (kind === 'copy') showToast({ variant: 'success', title: t('document.office_copied') });
        return;
      }
      const { exportOffice } = await import('./export-office');
      await exportOffice(name, file.data, kind);
    },
    onError: (cause) =>
      showToast({
        variant: 'error',
        title: t('document.office_share_failed'),
        description: errorMessage(cause),
      }),
  });
  const ready = !!file.data && !action.isPending;
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="text-ink"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('document.office_share')}
        onClick={() => {
          setOpen(true);
          file.mutate();
        }}
      >
        {t('document.office_share')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          if (!value) file.reset();
        }}
      >
        <DialogContent width="narrow">
          <DialogHeader className="pl-4">
            <DialogTitle>{t('document.office_send')}</DialogTitle>
            <DialogClose />
          </DialogHeader>
          <DialogDescription className="sr-only">{name}</DialogDescription>
          <div
            draggable={ready}
            onDragStart={(event) => {
              event.preventDefault();
              if (ready) action.mutate('drag');
            }}
            className="mt-3 flex select-none items-center gap-3 rounded-panel border border-line bg-inset p-3 aria-disabled:opacity-60 [&[draggable=true]]:cursor-grab"
            aria-disabled={!ready}
          >
            <div className="flex shrink-0 -space-x-3 text-ink-3">
              <EllipsisVerticalIcon className="size-4" />
              <EllipsisVerticalIcon className="size-4" />
            </div>
            <FileIcon path={name} className="size-8 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-ui-body font-medium" title={name}>
                {name}
              </div>
              <div className="mt-1 flex justify-between gap-2 text-ui-caption text-ink-2">
                <span>{file.data ? formatBytes(file.data.byteLength) : null}</span>
                {t('document.office_drag')}
              </div>
            </div>
          </div>
          {file.error && (
            <p role="alert" className="mt-2 text-ui-callout text-danger">
              {errorMessage(file.error)}
            </p>
          )}
          <div
            className="mt-3 grid gap-1 rounded-panel border border-line p-1"
            aria-busy={action.isPending}
          >
            {actions.map(([kind, Icon, label]) => (
              <Button
                key={kind}
                variant="ghost"
                size="lg"
                className="w-full justify-start gap-3 rounded-control text-ink"
                disabled={!ready}
                onClick={() => action.mutate(kind)}
              >
                <Icon className="size-5 text-ink-2" />
                {t(label)}
              </Button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
