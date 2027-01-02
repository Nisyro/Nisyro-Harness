import { useState, type KeyboardEvent } from 'react';
import { useDebouncedCallback } from 'use-debounce';
import {
  AdjustmentsHorizontalIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  TrashIcon,
} from '@heroicons/react/24/outline';
import { t } from '../../../core/protocol/i18n';
import { cn } from '../../../ui/cn';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/Select';
import type {
  CommentLineHeightUnit,
  CommentSelection,
  CommentStylePatch,
  CommentStyles,
  CommentTextAlign,
} from '../contract';

const FONT_PRESETS = [
  'Inter',
  'SF Pro Text',
  'Segoe UI',
  'Microsoft YaHei',
  'PingFang SC',
  'Georgia',
  'Times New Roman',
  'JetBrains Mono',
  'monospace',
];

const FONT_WEIGHTS: { value: number; label: string }[] = [
  { value: 100, label: '100 · Thin' },
  { value: 200, label: '200 · Extra Light' },
  { value: 300, label: '300 · Light' },
  { value: 400, label: '400 · Regular' },
  { value: 500, label: '500 · Medium' },
  { value: 600, label: '600 · Semi Bold' },
  { value: 700, label: '700 · Bold' },
  { value: 800, label: '800 · Extra Bold' },
  { value: 900, label: '900 · Black' },
];

const TEXT_ALIGNS: { value: CommentTextAlign; labelKey: string }[] = [
  { value: 'left', labelKey: 'browser.style_align_left' },
  { value: 'center', labelKey: 'browser.style_align_center' },
  { value: 'right', labelKey: 'browser.style_align_right' },
  { value: 'justify', labelKey: 'browser.style_align_justify' },
];

function AlignGlyph({ align }: { align: CommentTextAlign }) {
  return (
    <svg aria-hidden="true" className="size-3.5" viewBox="0 0 14 14" fill="none">
      <line
        x1="1.5"
        y1="3"
        x2="12.5"
        y2="3"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <line
        x1={align === 'right' ? '4.5' : align === 'center' ? '3' : '1.5'}
        y1="6"
        x2={align === 'left' ? '9.5' : align === 'center' ? '11' : '12.5'}
        y2="6"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <line
        x1="1.5"
        y1="9"
        x2="12.5"
        y2="9"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <line
        x1={align === 'right' ? '6' : align === 'center' ? '4' : '1.5'}
        y1="12"
        x2={align === 'left' ? '8' : align === 'center' ? '10' : '12.5'}
        y2="12"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function normalizeHex(input: string, fallback: string) {
  const trimmed = input.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    const [, a, b, c] = trimmed;
    return `#${a}${a}${b}${b}${c}${c}`.toUpperCase();
  }
  return fallback;
}

export function BrowserCommentPopover({
  selection,
  viewportWidth,
  viewportHeight,
  busy,
  onSelectAncestor,
  onApplyStyle,
  onDiscard,
  onSubmit,
}: {
  selection: CommentSelection;
  viewportWidth: number;
  viewportHeight: number;
  busy: boolean;
  onSelectAncestor: (index: number) => void;
  onApplyStyle: (patch: CommentStylePatch) => void;
  onDiscard: () => void;
  onSubmit: (comment: string) => void;
}) {
  const [comment, setComment] = useState(selection.initialComment ?? '');
  const [styleOpen, setStyleOpen] = useState(false);
  const [typographyOpen, setTypographyOpen] = useState(true);
  const [appearanceOpen, setAppearanceOpen] = useState(true);
  const [localStyles, setLocalStyles] = useState<CommentStyles>(selection.styles);
  const [selectionKey, setSelectionKey] = useState(
    `${selection.id}:${selection.commentId ?? ''}:${selection.selectedIndex}`,
  );
  const [colorDraft, setColorDraft] = useState(selection.styles.color);
  const [fontSizeDraft, setFontSizeDraft] = useState(String(selection.styles.fontSize));
  const [lineHeightDraft, setLineHeightDraft] = useState(String(selection.styles.lineHeight));
  const [bgDraft, setBgDraft] = useState(
    `${selection.styles.backgroundColor} ${selection.styles.backgroundAlpha}%`,
  );
  const [opacityDraft, setOpacityDraft] = useState(String(selection.styles.opacity));
  const [radiusDraft, setRadiusDraft] = useState(String(selection.styles.borderRadius));

  const currentKey = `${selection.id}:${selection.commentId ?? ''}:${selection.selectedIndex}`;
  if (currentKey !== selectionKey) {
    setSelectionKey(currentKey);
    if (selection.initialComment !== undefined) setComment(selection.initialComment);
    setLocalStyles(selection.styles);
    setColorDraft(selection.styles.color);
    setFontSizeDraft(String(selection.styles.fontSize));
    setLineHeightDraft(String(selection.styles.lineHeight));
    setBgDraft(`${selection.styles.backgroundColor} ${selection.styles.backgroundAlpha}%`);
    setOpacityDraft(String(selection.styles.opacity));
    setRadiusDraft(String(selection.styles.borderRadius));
  }

  const debouncedApply = useDebouncedCallback((patch: CommentStylePatch) => {
    onApplyStyle(patch);
  }, 60);

  const patchStyle = (patch: CommentStylePatch, immediate = false) => {
    setLocalStyles((prev) => ({ ...prev, ...patch }));
    if (immediate) {
      debouncedApply.cancel();
      onApplyStyle(patch);
    } else {
      debouncedApply(patch);
    }
  };

  const canSubmit = !busy && (comment.trim().length > 0 || selection.diff.length > 0);
  const popoverWidth = 320;
  const estimatedHeight = styleOpen ? 460 : 108;
  const pad = 12;
  const safeBottom = Math.max(estimatedHeight + pad * 2, viewportHeight - 68);
  const maxLeft = Math.max(pad, viewportWidth - popoverWidth - pad);
  const rawLeft = selection.rect.x + selection.rect.width / 2 - popoverWidth / 2;
  const left = Math.max(pad, Math.min(maxLeft, rawLeft));
  const belowTop = selection.rect.y + selection.rect.height + 10;
  const aboveTop = selection.rect.y - estimatedHeight - 10;
  const fitsBelow = belowTop + estimatedHeight <= safeBottom;
  const top = fitsBelow
    ? belowTop
    : aboveTop >= pad
      ? aboveTop
      : Math.max(pad, Math.min(safeBottom - estimatedHeight, belowTop));

  const fonts = FONT_PRESETS.includes(localStyles.fontFamily)
    ? FONT_PRESETS
    : [localStyles.fontFamily, ...FONT_PRESETS];

  const onInputKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onDiscard();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSubmit) onSubmit(comment);
    }
  };

  return (
    <div
      data-browser-comment-popover=""
      role="dialog"
      aria-label={t('browser.comment')}
      style={{ left, top }}
      className="absolute z-popover flex w-80 flex-col overflow-hidden rounded-panel border border-line bg-surface shadow-raised in-data-wallpaper:glass-thick"
    >
      <div className="flex items-start gap-2 px-3 pt-2.5 pb-1.5">
        <IconButton
          size="xs"
          aria-pressed={styleOpen}
          aria-label={t('browser.comment_style_toggle')}
          title={t('browser.comment_style_toggle')}
          className={cn(
            'mt-0.5 shrink-0 rounded-control',
            styleOpen ? 'bg-selected text-accent' : 'text-ink-2 hover:text-ink',
          )}
          onClick={() => setStyleOpen(!styleOpen)}
        >
          <AdjustmentsHorizontalIcon />
        </IconButton>
        <textarea
          autoFocus
          rows={1}
          value={comment}
          onChange={(event) => {
            setComment(event.target.value);
            const target = event.currentTarget;
            target.style.height = 'auto';
            target.style.height = `${Math.min(96, target.scrollHeight)}px`;
          }}
          onKeyDown={onInputKeyDown}
          placeholder={t('browser.comment_placeholder')}
          aria-label={t('browser.comment_placeholder')}
          className="min-h-control-xs max-h-24 flex-1 resize-none bg-transparent py-1 text-ui-body leading-5 text-ink placeholder:text-ink-3 outline-none"
        />
      </div>

      {styleOpen && (
        <div className="flex min-h-0 flex-col">
          <div className="border-y border-line bg-inset px-3 py-1.5">
            <Select
              value={String(selection.selectedIndex)}
              onValueChange={(value) => onSelectAncestor(Number(value))}
            >
              <SelectTrigger
                aria-label={t('browser.comment_selector')}
                className="h-control-xs w-full border-none bg-transparent px-1 font-mono text-ui-callout text-ink shadow-none"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {selection.ancestors.map((ancestor) => (
                  <SelectItem key={ancestor.index} value={String(ancestor.index)}>
                    <span className="font-mono text-ui-callout">{ancestor.selector}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="max-h-72 space-y-3 overflow-y-auto px-3 py-3">
            <section className="space-y-2.5">
              <button
                type="button"
                className="flex w-full items-center justify-between text-ui-subhead font-semibold text-ink"
                onClick={() => setTypographyOpen(!typographyOpen)}
              >
                <span>{t('browser.style_typography')}</span>
                {typographyOpen ? (
                  <ChevronDownIcon className="size-3.5 text-ink-3" />
                ) : (
                  <ChevronRightIcon className="size-3.5 text-ink-3" />
                )}
              </button>

              {typographyOpen && (
                <div className="grid grid-cols-[4.5rem_1fr] items-center gap-x-3 gap-y-2">
                  <span className="text-ui-callout text-ink-2">{t('browser.style_color')}</span>
                  <div className="flex h-control-sm min-w-0 items-center gap-2 rounded-control border border-line bg-surface px-2">
                    <label className="relative size-5 shrink-0 cursor-pointer overflow-hidden rounded-inline-control border border-line">
                      <span
                        className="block size-full"
                        style={{ backgroundColor: localStyles.color }}
                      />
                      <input
                        type="color"
                        aria-label={t('browser.style_color')}
                        value={normalizeHex(localStyles.color, '#1F2328')}
                        onChange={(event) => {
                          const next = event.target.value.toUpperCase();
                          setColorDraft(next);
                          patchStyle({ color: next });
                        }}
                        className="absolute inset-0 cursor-pointer opacity-0"
                      />
                    </label>
                    <Input
                      variant="ghost"
                      aria-label={t('browser.style_color')}
                      value={colorDraft}
                      onChange={(event) => {
                        const raw = event.target.value;
                        setColorDraft(raw);
                        if (/^#[0-9a-f]{6}$/i.test(raw.trim())) {
                          patchStyle({ color: raw.trim().toUpperCase() });
                        }
                      }}
                      onBlur={() => {
                        const normalized = normalizeHex(colorDraft, localStyles.color);
                        setColorDraft(normalized);
                        if (normalized !== localStyles.color)
                          patchStyle({ color: normalized }, true);
                      }}
                      className="h-control-xs min-w-0 flex-1 px-0 font-mono text-ui-callout"
                    />
                  </div>

                  <span className="text-ui-callout text-ink-2">{t('browser.style_font')}</span>
                  <Select
                    value={localStyles.fontFamily}
                    onValueChange={(value) => patchStyle({ fontFamily: value }, true)}
                  >
                    <SelectTrigger
                      aria-label={t('browser.style_font')}
                      className="h-control-sm w-full rounded-control border border-line bg-surface text-ui-callout"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {fonts.map((font) => (
                        <SelectItem key={font} value={font}>
                          {font}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <span className="text-ui-callout text-ink-2">{t('browser.style_font_size')}</span>
                  <div className="flex justify-end">
                    <div className="flex h-control-sm w-28 items-center rounded-control border border-line bg-surface px-2.5">
                      <Input
                        variant="ghost"
                        type="text"
                        inputMode="decimal"
                        aria-label={t('browser.style_font_size')}
                        value={fontSizeDraft}
                        onChange={(event) => {
                          const raw = event.target.value;
                          setFontSizeDraft(raw);
                          const next = Number(raw);
                          if (
                            raw.trim() !== '' &&
                            Number.isFinite(next) &&
                            next >= 1 &&
                            next <= 256
                          )
                            patchStyle({ fontSize: next });
                        }}
                        onBlur={() => setFontSizeDraft(String(localStyles.fontSize))}
                        className="h-control-xs min-w-0 flex-1 px-0 text-ui-callout tabular-nums"
                      />
                      <span className="shrink-0 pl-1 text-ui-caption text-ink-3">px</span>
                    </div>
                  </div>

                  <span className="text-ui-callout text-ink-2">
                    {t('browser.style_font_weight')}
                  </span>
                  <Select
                    value={String(localStyles.fontWeight)}
                    onValueChange={(value) => patchStyle({ fontWeight: Number(value) }, true)}
                  >
                    <SelectTrigger
                      aria-label={t('browser.style_font_weight')}
                      className="h-control-sm w-full rounded-control border border-line bg-surface text-ui-callout"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {FONT_WEIGHTS.map((weight) => (
                        <SelectItem key={weight.value} value={String(weight.value)}>
                          {weight.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <span className="text-ui-callout text-ink-2">
                    {t('browser.style_line_height')}
                  </span>
                  <div className="flex items-center justify-end gap-2">
                    <div className="flex h-control-sm w-20 items-center rounded-control border border-line bg-surface px-2.5">
                      <Input
                        variant="ghost"
                        type="text"
                        inputMode="decimal"
                        aria-label={t('browser.style_line_height')}
                        value={lineHeightDraft}
                        onChange={(event) => {
                          const raw = event.target.value;
                          setLineHeightDraft(raw);
                          const next = Number(raw);
                          if (
                            raw.trim() !== '' &&
                            Number.isFinite(next) &&
                            next >= 0 &&
                            next <= 256
                          )
                            patchStyle({ lineHeight: next });
                        }}
                        onBlur={() => setLineHeightDraft(String(localStyles.lineHeight))}
                        className="h-control-xs min-w-0 flex-1 px-0 text-ui-callout tabular-nums"
                      />
                    </div>
                    <div className="inline-flex h-control-sm items-center rounded-control bg-inset p-0.5">
                      {(['px', 'unitless'] as CommentLineHeightUnit[]).map((unit) => (
                        <button
                          key={unit}
                          type="button"
                          aria-pressed={localStyles.lineHeightUnit === unit}
                          onClick={() => {
                            if (localStyles.lineHeightUnit === unit) return;
                            const converted =
                              unit === 'unitless'
                                ? Math.round(
                                    (localStyles.lineHeight / Math.max(1, localStyles.fontSize)) *
                                      100,
                                  ) / 100
                                : Math.round(localStyles.lineHeight * localStyles.fontSize * 10) /
                                  10;
                            setLineHeightDraft(String(converted));
                            patchStyle({ lineHeightUnit: unit, lineHeight: converted }, true);
                          }}
                          className={cn(
                            'h-full rounded-inline-control px-2.5 text-ui-caption transition-colors',
                            localStyles.lineHeightUnit === unit
                              ? 'bg-surface text-ink shadow-hairline'
                              : 'text-ink-2 hover:text-ink',
                          )}
                        >
                          {unit === 'px' ? 'px' : t('browser.style_unit_times')}
                        </button>
                      ))}
                    </div>
                  </div>

                  <span className="text-ui-callout text-ink-2">{t('browser.style_align')}</span>
                  <div className="grid h-control-sm grid-cols-4 rounded-control bg-inset p-0.5">
                    {TEXT_ALIGNS.map(({ value, labelKey }) => (
                      <button
                        key={value}
                        type="button"
                        aria-label={t(labelKey)}
                        title={t(labelKey)}
                        aria-pressed={localStyles.textAlign === value}
                        onClick={() => patchStyle({ textAlign: value }, true)}
                        className={cn(
                          'flex h-full items-center justify-center rounded-inline-control transition-colors',
                          localStyles.textAlign === value
                            ? 'bg-surface text-ink shadow-hairline'
                            : 'text-ink-2 hover:text-ink',
                        )}
                      >
                        <AlignGlyph align={value} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <section className="space-y-2.5 border-t border-line pt-3">
              <button
                type="button"
                className="flex w-full items-center justify-between text-ui-subhead font-semibold text-ink"
                onClick={() => setAppearanceOpen(!appearanceOpen)}
              >
                <span>{t('browser.style_appearance')}</span>
                {appearanceOpen ? (
                  <ChevronDownIcon className="size-3.5 text-ink-3" />
                ) : (
                  <ChevronRightIcon className="size-3.5 text-ink-3" />
                )}
              </button>

              {appearanceOpen && (
                <div className="grid grid-cols-[4.5rem_1fr] items-center gap-x-3 gap-y-2">
                  <span className="text-ui-callout text-ink-2">
                    {t('browser.style_background')}
                  </span>
                  <div className="flex h-control-sm min-w-0 items-center gap-2 rounded-control border border-line bg-surface px-2">
                    <label className="relative size-5 shrink-0 cursor-pointer overflow-hidden rounded-inline-control border border-line bg-inset">
                      <span
                        className="block size-full"
                        style={{
                          backgroundColor:
                            localStyles.backgroundAlpha === 0
                              ? 'transparent'
                              : localStyles.backgroundColor,
                        }}
                      />
                      <input
                        type="color"
                        aria-label={t('browser.style_background')}
                        value={normalizeHex(localStyles.backgroundColor, '#000000')}
                        onChange={(event) => {
                          const nextHex = event.target.value.toUpperCase();
                          const nextAlpha =
                            localStyles.backgroundAlpha === 0 ? 100 : localStyles.backgroundAlpha;
                          setBgDraft(`${nextHex} ${nextAlpha}%`);
                          patchStyle({ backgroundColor: nextHex, backgroundAlpha: nextAlpha });
                        }}
                        className="absolute inset-0 cursor-pointer opacity-0"
                      />
                    </label>
                    <Input
                      variant="ghost"
                      aria-label={t('browser.style_background')}
                      value={bgDraft}
                      onChange={(event) => {
                        const raw = event.target.value;
                        setBgDraft(raw);
                        const match = /^\s*(#[0-9a-f]{6})(?:\s+(\d{1,3})%?)?\s*$/i.exec(raw);
                        if (match) {
                          const nextHex = match[1]!.toUpperCase();
                          const nextAlpha =
                            match[2] !== undefined
                              ? Math.max(0, Math.min(100, Number(match[2])))
                              : localStyles.backgroundAlpha || 100;
                          patchStyle({ backgroundColor: nextHex, backgroundAlpha: nextAlpha });
                        }
                      }}
                      onBlur={() => {
                        setBgDraft(
                          `${localStyles.backgroundColor} ${localStyles.backgroundAlpha}%`,
                        );
                      }}
                      className="h-control-xs min-w-0 flex-1 px-0 font-mono text-ui-callout"
                    />
                  </div>

                  <span className="text-ui-callout text-ink-2">{t('browser.style_opacity')}</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      aria-label={t('browser.style_opacity')}
                      value={localStyles.opacity}
                      style={{ accentColor: 'var(--accent-fill)' }}
                      onChange={(event) => {
                        const next = Number(event.target.value);
                        setOpacityDraft(String(next));
                        patchStyle({ opacity: next });
                      }}
                      className="min-w-0 flex-1 cursor-pointer"
                    />
                    <div className="flex h-control-sm w-20 shrink-0 items-center rounded-control border border-line bg-surface px-2">
                      <Input
                        variant="ghost"
                        type="text"
                        inputMode="numeric"
                        aria-label={t('browser.style_opacity')}
                        value={opacityDraft}
                        onChange={(event) => {
                          const raw = event.target.value;
                          setOpacityDraft(raw);
                          const next = Number(raw);
                          if (
                            raw.trim() !== '' &&
                            Number.isFinite(next) &&
                            next >= 0 &&
                            next <= 100
                          )
                            patchStyle({ opacity: Math.round(next) });
                        }}
                        onBlur={() => setOpacityDraft(String(localStyles.opacity))}
                        className="h-control-xs min-w-0 flex-1 px-0 text-ui-callout tabular-nums"
                      />
                      <span className="shrink-0 pl-0.5 text-ui-caption text-ink-3">%</span>
                    </div>
                  </div>

                  <span className="text-ui-callout text-ink-2">{t('browser.style_radius')}</span>
                  <div className="flex justify-end">
                    <div className="flex h-control-sm w-28 items-center rounded-control border border-line bg-surface px-2.5">
                      <Input
                        variant="ghost"
                        type="text"
                        inputMode="decimal"
                        aria-label={t('browser.style_radius')}
                        value={radiusDraft}
                        onChange={(event) => {
                          const raw = event.target.value;
                          setRadiusDraft(raw);
                          const next = Number(raw);
                          if (
                            raw.trim() !== '' &&
                            Number.isFinite(next) &&
                            next >= 0 &&
                            next <= 256
                          )
                            patchStyle({ borderRadius: next });
                        }}
                        onBlur={() => setRadiusDraft(String(localStyles.borderRadius))}
                        className="h-control-xs min-w-0 flex-1 px-0 text-ui-callout tabular-nums"
                      />
                      <span className="shrink-0 pl-1 text-ui-caption text-ink-3">px</span>
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      <div
        className={cn(
          'flex items-center justify-between px-3',
          styleOpen ? 'border-t border-line py-2' : 'pt-1 pb-2.5',
        )}
      >
        <IconButton
          size="xs"
          aria-label={t('browser.comment_discard')}
          title={t('browser.comment_discard')}
          className="text-ink-3 hover:text-ink"
          onClick={onDiscard}
        >
          <TrashIcon />
        </IconButton>
        <button
          type="button"
          disabled={!canSubmit}
          aria-label={t('browser.comment_submit')}
          title={t('browser.comment_submit')}
          onClick={() => onSubmit(comment)}
          className={cn(
            'flex size-8 items-center justify-center rounded-full transition-colors',
            canSubmit
              ? 'bg-accent-fill text-on-accent hover:opacity-90'
              : 'cursor-not-allowed bg-inset text-ink-3',
          )}
        >
          <CheckIcon className="size-4" />
        </button>
      </div>
    </div>
  );
}
