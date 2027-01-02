import { useId, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { CheckIcon, ChevronDownIcon } from '@heroicons/react/24/outline';
import { cn } from '../../../ui/cn';

type Option<T> = { label: string; value: T; excerpt?: string };
function Content({ item, tree }: { item: Option<string | number>; tree: boolean }) {
  return (
    <>
      <span className={cn('min-w-0 truncate', tree && 'font-mono')}>{item.label}</span>
      {item.excerpt && <span className="min-w-0 truncate text-ink-3">“{item.excerpt}”</span>}
    </>
  );
}
export function CommentSelect<T extends string | number>({
  label,
  value,
  options,
  onChange,
  tree = false,
}: {
  label: string;
  value: T;
  options: Option<T>[];
  onChange: (value: T) => void;
  tree?: boolean;
}) {
  const id = useId();
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const selected = Math.max(
    0,
    options.findIndex((item) => item.value === value),
  );
  const [active, setActive] = useState<number | null>(null);
  const open = container !== null;
  const close = () => {
    setContainer(null);
    setActive(null);
  };
  const show = (target: HTMLElement) => {
    target.focus({ preventScroll: true });
    setContainer(
      target.closest<HTMLElement>('[data-prompt-menu-boundary]') ?? target.ownerDocument.body,
    );
  };
  const choose = (index: number) => {
    const item = options[index];
    close();
    if (item && item.value !== value) onChange(item.value);
  };
  const handleKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Escape' && open) close();
    else if (e.key === 'Enter' || e.key === ' ') {
      if (open) choose(active ?? selected);
      else show(e.currentTarget);
    } else if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
      if (!open) show(e.currentTarget);
      const next =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? options.length - 1
            : (active ?? selected) + (e.key === 'ArrowDown' ? 1 : -1);
      const index = Math.max(0, Math.min(options.length - 1, next));
      const row = e.currentTarget.ownerDocument.getElementById(id + '-' + index);
      if (row) row.scrollIntoView({ block: 'nearest' });
      setActive(index);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <>
      <button
        type="button"
        id={id + '-trigger'}
        role="combobox"
        aria-label={label}
        aria-controls={open ? id : undefined}
        aria-expanded={open}
        aria-activedescendant={open ? `${id}-${active ?? selected}` : undefined}
        className={cn(
          'flex w-full min-w-0 items-center gap-1.5 rounded-control px-2 text-left text-ui-callout text-ink transition-colors hover:bg-hover focus-visible:ring-1 focus-visible:ring-accent focus-visible:outline-none',
          tree ? 'h-control-sm bg-inset' : 'h-control-xs border border-line bg-surface',
        )}
        onKeyDown={handleKey}
        onClick={(e) => (open ? close() : show(e.currentTarget))}
        onBlur={close}
      >
        <Content item={options[selected] ?? { value, label: String(value) }} tree={tree} />
        <ChevronDownIcon className="ml-auto size-3.5 shrink-0 text-ink-3" />
      </button>
      {container &&
        createPortal(
          <div
            role="listbox"
            aria-label={label}
            id={id}
            style={{ overflowY: 'auto' }}
            data-comment-menu={tree ? 'tree' : 'value'}
            className="absolute z-drawer max-h-64 overflow-x-hidden overscroll-contain rounded-panel bg-surface p-1 text-ui-callout text-ink shadow-raised"
            onMouseDown={(e) => e.preventDefault()}
            ref={(node) => {
              if (!node) return;
              const doc = node.ownerDocument;
              const dismiss = (e: Event) => {
                const trigger = doc.getElementById(id + '-trigger');
                if (trigger && (e.target as Element)?.contains?.(trigger) && e.target !== doc)
                  close();
              };
              doc.addEventListener('scroll', dismiss, true);
              doc.defaultView?.addEventListener('blur', close);
              return () => {
                doc.removeEventListener('scroll', dismiss, true);
                doc.defaultView?.removeEventListener('blur', close);
              };
            }}
          >
            {options.map((item, index) => (
              <div
                role="option"
                aria-selected={item.value === value}
                key={item.value}
                id={`${id}-${index}`}
                onPointerMove={() => setActive(index)}
                onClick={() => choose(index)}
                className={cn(
                  'flex h-control-xs min-w-0 cursor-pointer items-center gap-2 rounded-control px-1.5',
                  active === index && 'bg-inset',
                )}
                style={tree ? { paddingInlineStart: `${0.375 + index * 0.5}rem` } : undefined}
              >
                <Content item={item} tree={tree} />
                {item.value === value && <CheckIcon className="ml-auto size-4 shrink-0" />}
              </div>
            ))}
          </div>,
          container,
        )}
    </>
  );
}
