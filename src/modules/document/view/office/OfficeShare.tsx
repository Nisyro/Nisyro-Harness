import { useMutation } from '@tanstack/react-query';
import {
  DocumentDuplicateIcon,
  PhotoIcon,
  DocumentArrowDownIcon,
  EllipsisVerticalIcon,
  ShareIcon,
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
import { officeFormatOf } from '../../../../core/protocol/files';
import { DropdownMenuItem } from '../../../../ui/DropdownMenu';
import { parseRemoteNodeId } from '../../../workspace/contract';
import { remotesClient } from '../../../remotes/view';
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
  if (id && !bytes && !url) {
    const remote = parseRemoteNodeId(id);
    const content = remote
      ? await remotesClient.readDocument(remote)
      : await documentClient.read(id);
    bytes = content.bytes;
    url = content.previewUrl;
  }
  if (bytes) return bytes;
  if (!url) throw new Error(t('document.office_invalid'));
  const response = await fetch(url);
  if (!response.ok) throw new Error(t('document.office_invalid'));
  return new Uint8Array(await response.arrayBuffer());
}

export function useOfficeShare() {
  const file = useMutation({ mutationFn: prepare, gcTime: 0 });
  const { name = '', id } = file.variables ?? {};
  const open = !!file.variables;
  const action = useMutation({
    mutationFn: async (kind: 'drag' | 'copy' | 'pdf' | 'image') => {
      if (!file.data) return;
      if (kind === 'drag' || kind === 'copy') {
        await documentClient.shareOffice({
          action: kind,
          source:
            id && !parseRemoteNodeId(id) ? { id } : { name, bytes: new Uint8Array(file.data) },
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
  const menuItem = (id: string, name: string) =>
    officeFormatOf(name) ? (
      <DropdownMenuItem onSelect={() => file.mutate({ id, name })}>
        <ShareIcon />
        {t('document.office_share')}
      </DropdownMenuItem>
    ) : null;
  const dialog = (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) file.reset();
      }}
    >
      <DialogContent width="narrow">
        <DialogHeader>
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
          className="mt-3 flex select-none items-center gap-3 rounded-control bg-inset p-3 aria-disabled:opacity-60 [&[draggable=true]]:cursor-grab hover:bg-hover-strong"
          aria-disabled={!ready}
        >
          <FileIcon path={name} className="size-8 shrink-0 text-accent-ink" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-ui-body font-medium" title={name}>
              {name}
            </div>
            <div className="mt-1 flex items-center gap-2 text-ui-caption text-ink-2">
              <span>{file.data ? formatBytes(file.data.byteLength) : null}</span>
              <span aria-hidden className="size-0.5 rounded-pill bg-ink-3" />
              {t('document.office_drag')}
            </div>
          </div>
          <div className="flex shrink-0 -space-x-3 text-ink-3">
            <EllipsisVerticalIcon className="size-4" />
            <EllipsisVerticalIcon className="size-4" />
          </div>
        </div>
        {file.error && (
          <p role="alert" className="mt-2 text-ui-callout text-danger">
            {errorMessage(file.error)}
          </p>
        )}
        <div className="mt-3 grid grid-cols-3 gap-1" aria-busy={action.isPending}>
          {actions.map(([kind, Icon, label]) => (
            <Button
              key={kind}
              variant="ghost"
              size="lg"
              className="h-auto min-h-16 w-full flex-col gap-1.5 rounded-control py-2 text-ui-callout font-normal whitespace-normal text-ink has-[>svg]:px-0"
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
  );
  return { dialog, menuItem, open, share: file.mutate };
}

export function OfficeShare(props: ShareProps) {
  const { dialog, open, share } = useOfficeShare();
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="text-ui-callout font-normal text-ink"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('document.office_share')}
        onClick={() => share(props)}
      >
        {t('document.office_share')}
      </Button>
      {dialog}
    </>
  );
}
