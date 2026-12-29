import { useState, type ComponentType } from 'react';
import type { FormatCommand, TextFormat } from '@p10node/office-engine';
import {
  Bars3BottomLeftIcon,
  Bars3BottomRightIcon,
  Bars3Icon,
  Bars4Icon,
  BoldIcon,
  CheckIcon,
  ChevronDownIcon,
  ItalicIcon,
  ListBulletIcon,
  NoSymbolIcon,
  NumberedListIcon,
  StrikethroughIcon,
  UnderlineIcon,
} from '@heroicons/react/24/outline';
import { t } from '../../../../core/protocol/i18n';
import { Button } from '../../../../ui/Button';
import { DocumentToolbarButton, DocumentToolbarDivider } from '../../../../ui/DocumentToolbar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../../ui/DropdownMenu';
import { Popover, PopoverAnchor, PopoverContent } from '../../../../ui/Popover';
import type { OfficeDocumentFormat } from '../../contract';
import type { SelectionAnchor } from '../edit/SelectionToolbar';

type AlignValue = 'left' | 'center' | 'right' | 'justify';

const alignItems: {
  value: AlignValue;
  label: string;
  Icon: ComponentType<{ className?: string }>;
}[] = [
  { value: 'left', label: 'document.office_left', Icon: Bars3BottomLeftIcon },
  { value: 'center', label: 'document.office_center', Icon: Bars3Icon },
  { value: 'right', label: 'document.office_right', Icon: Bars3BottomRightIcon },
  { value: 'justify', label: 'document.office_justify', Icon: Bars4Icon },
];

export function OfficeSelectionToolbar({
  anchor,
  boundary,
  format,
  docFormat,
  visible,
  onFormat,
  onRequestChange,
  onDismiss,
}: {
  anchor: SelectionAnchor;
  boundary?: HTMLElement | null;
  format: TextFormat | null;
  docFormat: OfficeDocumentFormat;
  visible: boolean;
  onFormat: (cmd: FormatCommand) => void;
  onRequestChange?: () => void;
  onDismiss: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const options =
    docFormat === 'xlsx' ? alignItems.filter((item) => item.value !== 'justify') : alignItems;
  const activeAlign = options.find((item) => item.value === format?.align) ?? options[0]!;
  const ActiveAlignIcon = activeAlign.Icon;

  return (
    <Popover
      open={visible || menuOpen}
      onOpenChange={(open) => {
        if (open) return;
        setMenuOpen(false);
        onDismiss();
      }}
    >
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        data-office-selection-toolbar=""
        side="top"
        collisionBoundary={boundary}
        collisionPadding={16}
        updatePositionStrategy="always"
        hideWhenDetached
        aria-label={format ? t('document.text_format') : t('document.select_text')}
        role="toolbar"
        className="flex min-w-0 items-center gap-1 rounded-full px-1 py-0.5"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onMouseDown={(event) => event.preventDefault()}
      >
        {onRequestChange && (
          <>
            <Button variant="ghost" size="sm" onClick={onRequestChange}>
              {t('document.submit_a_modification_request')}
            </Button>
            {format && <DocumentToolbarDivider />}
          </>
        )}
        {format && (
          <>
            <DocumentToolbarButton
              label={t('document.bold')}
              aria-pressed={format.bold}
              onClick={() => onFormat({ op: 'toggle', mark: 'bold' })}
            >
              <BoldIcon />
            </DocumentToolbarButton>
            <DocumentToolbarButton
              label={t('document.italics')}
              aria-pressed={format.italic}
              onClick={() => onFormat({ op: 'toggle', mark: 'italic' })}
            >
              <ItalicIcon />
            </DocumentToolbarButton>
            <DocumentToolbarButton
              label={t('document.underline')}
              aria-pressed={format.underline}
              onClick={() => onFormat({ op: 'toggle', mark: 'underline' })}
            >
              <UnderlineIcon />
            </DocumentToolbarButton>
            <DocumentToolbarButton
              label={t('document.strikethrough')}
              aria-pressed={format.strike}
              onClick={() => onFormat({ op: 'toggle', mark: 'strike' })}
            >
              <StrikethroughIcon />
            </DocumentToolbarButton>
            {format.list !== undefined && (
              <>
                <DocumentToolbarDivider />
                <DocumentToolbarButton
                  label={t('document.bulleted_list')}
                  aria-pressed={format.list === 'bullet'}
                  onClick={() =>
                    onFormat({ op: 'list', list: format.list === 'bullet' ? null : 'bullet' })
                  }
                >
                  <ListBulletIcon />
                </DocumentToolbarButton>
                <DocumentToolbarButton
                  label={t('document.numbered_list')}
                  aria-pressed={format.list === 'number'}
                  onClick={() =>
                    onFormat({ op: 'list', list: format.list === 'number' ? null : 'number' })
                  }
                >
                  <NumberedListIcon />
                </DocumentToolbarButton>
              </>
            )}
            <DocumentToolbarDivider />
            <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t('document.office_align')}
                  title={t('document.office_align')}
                  className="gap-1 px-2"
                >
                  <ActiveAlignIcon className="size-4" />
                  <ChevronDownIcon className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="w-40"
                onCloseAutoFocus={(event) => event.preventDefault()}
              >
                {options.map(({ value, label, Icon }) => (
                  <DropdownMenuItem
                    key={value}
                    onSelect={() => onFormat({ op: 'align', align: value })}
                  >
                    <Icon className="size-4" />
                    {t(label)}
                    {format.align === value && <CheckIcon className="ml-auto text-ink" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <DocumentToolbarButton
              label={t('document.office_clear_format')}
              onClick={() => onFormat({ op: 'clear' })}
            >
              <NoSymbolIcon />
            </DocumentToolbarButton>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
