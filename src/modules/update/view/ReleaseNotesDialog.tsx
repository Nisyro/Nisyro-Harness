import { t as i18nT } from '../../../core/protocol/i18n';
import { useState } from 'react';
import { Button } from '../../../ui/Button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../ui/Dialog';
import { takePostUpdateInfo } from './notes';

export function ReleaseNotesDialog() {
  const [info] = useState(() =>
    window.nisyro ? takePostUpdateInfo(window.nisyro.version, window.nisyro.updatedOnLaunch) : null,
  );
  const [open, setOpen] = useState(Boolean(info?.show));
  if (!info?.show) return null;

  const hasNotes = info.notes.length > 0;

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogContent width={hasNotes ? 'compact' : 'narrow'}>
        <DialogHeader>
          <DialogTitle>{i18nT('update.updated_to_nisyro', { value0: info.version })}</DialogTitle>
          <DialogClose />
        </DialogHeader>
        {hasNotes ? (
          <>
            <DialogDescription>{i18nT('update.main_changes_in_this')}</DialogDescription>
            <div className="mt-4 grid max-h-release-notes gap-4 overflow-y-auto">
              {info.notes.map((note) => (
                <section className="grid gap-1.5" key={note.version}>
                  {info.notes.length > 1 && (
                    <h3 className="text-ui-subhead text-ink-2">
                      {note.version} · {note.date}
                    </h3>
                  )}
                  <ul className="grid list-disc gap-1.5 pl-4 text-ui-body text-ink-2">
                    {note.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </>
        ) : (
          <DialogDescription>
            {i18nT('update.updated_welcome_description', { value0: info.version })}
          </DialogDescription>
        )}
        <DialogFooter>
          <Button autoFocus onClick={() => setOpen(false)} variant="accent">
            {i18nT('update.got_it')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
