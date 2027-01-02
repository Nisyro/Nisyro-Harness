'use client';

import type { ComponentProps, ReactNode, Ref } from 'react';
import { ChatBubbleBottomCenterTextIcon as TextQuote } from '@heroicons/react/24/outline';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '../HoverCard';
import {
  ComposerCard,
  ComposerCardBody,
  composerCardLayout,
  composerCardText,
} from './ComposerCard';
import { t } from '../i18n';

export type CommentItem = { quote: string; comment: string; preview?: string };

export function CommentFloat({
  ref,
  children,
}: {
  ref?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div
      className="absolute z-20 w-max rounded-card popup-surface bg-surface p-0.5 shadow-raised animate-pop-in"
      ref={ref}
    >
      {children}
    </div>
  );
}

export function CommentFloatAction(props: ComponentProps<'button'>) {
  return (
    <button
      className="flex h-7 select-none items-center gap-1.5 whitespace-nowrap rounded-control px-2 text-ui-subhead text-ink-2 transition-colors duration-fast hover:bg-hover hover:text-ink [&_svg]:size-3.5"
      onPointerDown={(event) => event.preventDefault()}
      type="button"
      {...props}
    />
  );
}

export function CommentCard({
  item,
  label,
  badge,
  image,
  onClick,
  onHoverChange,
  onOpenImage,
  onRemove,
}: {
  item: CommentItem;
  label?: string;
  badge?: string;
  image?: { src: string; alt: string };
  onClick?: () => void;
  onHoverChange?: (hovered: boolean) => void;
  onOpenImage?: () => void;
  onRemove: () => void;
}) {
  const headerLabel = label ?? (image ? t('ui.image_selection') : t('ui.selection'));
  return (
    <HoverCard closeDelay={100} openDelay={300}>
      <ComposerCard onRemove={onRemove} removeLabel={t('ui.remove_comment')}>
        <HoverCardTrigger asChild>
          <div
            className={composerCardLayout}
            onMouseEnter={() => onHoverChange?.(true)}
            onMouseLeave={() => onHoverChange?.(false)}
          >
            <ComposerCardBody icon={<TextQuote aria-hidden />} label={headerLabel}>
              {onClick ? (
                <button
                  type="button"
                  className="flex size-full flex-col items-start justify-between gap-1 text-left"
                  onClick={onClick}
                >
                  {image ? (
                    <img
                      src={image.src}
                      alt={image.alt}
                      draggable={false}
                      className="min-h-0 w-full flex-1 rounded-control object-contain"
                    />
                  ) : (
                    <p className={composerCardText}>
                      {item.comment && <span className="text-ink">{`${item.comment}\n`}</span>}
                      {item.preview ?? item.quote}
                    </p>
                  )}
                  {badge && (
                    <span className="shrink-0 rounded-pill bg-selected px-1.5 text-ui-caption text-accent">
                      {badge}
                    </span>
                  )}
                </button>
              ) : image ? (
                <button
                  type="button"
                  className="size-full cursor-zoom-in"
                  aria-label={t('ui.enlarge', { alt: image.alt })}
                  onClick={onOpenImage}
                >
                  <img
                    src={image.src}
                    alt={image.alt}
                    draggable={false}
                    className="size-full rounded-control object-contain"
                  />
                </button>
              ) : (
                <p className={composerCardText}>
                  {item.comment && <span className="text-ink">{`${item.comment}\n`}</span>}
                  {item.preview ?? item.quote}
                </p>
              )}
            </ComposerCardBody>
          </div>
        </HoverCardTrigger>
      </ComposerCard>
      <HoverCardContent align="start" className="max-h-80 w-72 gap-2 leading-5" side="top">
        {image && (
          <img
            src={image.src}
            alt={image.alt}
            className="max-h-48 w-full rounded-control object-contain"
          />
        )}
        {(!image || onClick) && (
          <>
            <blockquote className="line-clamp-6 whitespace-pre-wrap break-words border-l-2 border-line-strong pl-2 text-ink-2">
              {item.preview ?? item.quote}
            </blockquote>
            {item.comment && (
              <p className="whitespace-pre-wrap break-words text-ink">{item.comment}</p>
            )}
          </>
        )}
      </HoverCardContent>
    </HoverCard>
  );
}
