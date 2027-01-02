import { useState, type KeyboardEvent } from 'react';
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
import { CommentSelect } from './CommentSelect';
import { Switch } from '../../../ui/Switch';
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

function NumberField({
  label,
  value,
  onChange,
  min = 0,
  max = 65536,
  prefix,
}: {
  label: string;
  value: number | undefined;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  prefix?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div
      className={cn(
        'flex h-control-xs min-w-0 max-w-full items-center gap-1 rounded-control border border-line bg-surface px-2 text-ui-caption text-ink-3',
        !prefix && 'w-20 justify-self-end',
      )}
    >
      {prefix && <span>{prefix}</span>}
      <Input
        variant="ghost"
        inputMode="decimal"
        aria-label={label}
        placeholder={t('browser.style_mixed')}
        value={draft ?? value ?? ''}
        onBlur={() => setDraft(null)}
        onChange={(event) => {
          const raw = event.target.value;
          setDraft(raw);
          const next = Number(raw);
          if (raw.trim() && Number.isFinite(next) && next >= min && next <= max) onChange(next);
        }}
        className="h-control-xs min-w-0 flex-1 px-0 text-ui-callout text-ink tabular-nums"
      />
      <span>px</span>
    </div>
  );
}
const sides = ['Top', 'Right', 'Bottom', 'Left'] as const;
function Spacing({
  kind,
  styles,
  patch,
}: {
  kind: 'padding' | 'margin';
  styles: CommentStyles;
  patch: (value: CommentStylePatch) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const label = t('browser.style_' + kind);
  const fields = sides.map((side) => ({
    key: `${kind}${side}` as const,
    label: t('browser.style_' + side.toLowerCase()),
  }));
  const first = styles[fields[0]!.key];
  const min = kind === 'margin' ? -65536 : 0;
  return (
    <>
      <button
        type="button"
        className="flex items-center gap-1 text-ui-callout text-ink-2"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {label}
        {expanded ? (
          <ChevronDownIcon className="size-3" />
        ) : (
          <ChevronRightIcon className="size-3" />
        )}
      </button>
      <NumberField
        label={label}
        value={fields.every(({ key }) => styles[key] === first) ? first : undefined}
        min={min}
        onChange={(value) => patch(Object.fromEntries(fields.map(({ key }) => [key, value])))}
      />
      {expanded && (
        <div className="col-start-2 grid grid-cols-2 gap-1.5">
          {fields.map(({ key, label: side }) => (
            <NumberField
              key={key}
              prefix={side}
              label={label + ' ' + side}
              min={min}
              value={styles[key]}
              onChange={(value) => patch({ [key]: value })}
            />
          ))}
        </div>
      )}
    </>
  );
}
function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div className="flex h-control-xs min-w-0 items-center gap-2 rounded-control border border-line bg-surface px-2">
      <label
        className="relative size-5 shrink-0 cursor-pointer overflow-hidden rounded-inline-control border border-line"
        style={{ backgroundColor: value }}
      >
        <input
          type="color"
          aria-label={label}
          value={value}
          onChange={(event) => onChange(event.target.value.toUpperCase())}
          className="absolute inset-0 cursor-pointer opacity-0"
        />
      </label>
      <Input
        variant="ghost"
        aria-label={label}
        value={draft ?? value}
        onChange={(event) => {
          const raw = event.target.value;
          setDraft(raw);
          if (/^#[a-f0-9]{6}$/i.test(raw)) onChange(raw.toUpperCase());
        }}
        onBlur={() => {
          const hex = normalizeHex(draft ?? value, value);
          if (hex !== value) onChange(hex);
          setDraft(null);
        }}
        className="h-control-xs min-w-0 flex-1 px-0 font-mono text-ui-callout"
      />
    </div>
  );
}
export function BrowserCommentPopover({
  selection,
  applying,
  onCancel,
  busy,
  onSelectAncestor,
  onApplyStyle,
  onDiscard,
  onSubmit,
}: {
  selection: CommentSelection;
  applying: boolean;
  onCancel: () => void;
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
  const [dimensionsOpen, setDimensionsOpen] = useState(true);
  const [lineHeightDraft, setLineHeightDraft] = useState(String(selection.styles.lineHeight));
  const [bgDraft, setBgDraft] = useState(
    `${selection.styles.backgroundColor} ${selection.styles.backgroundAlpha}%`,
  );
  const [opacityDraft, setOpacityDraft] = useState(String(selection.styles.opacity));

  const currentKey = `${selection.id}:${selection.commentId ?? ''}:${selection.selectedIndex}`;
  if (currentKey !== selectionKey) {
    setSelectionKey(currentKey);
    setLocalStyles(selection.styles);

    setLineHeightDraft(String(selection.styles.lineHeight));
    setBgDraft(`${selection.styles.backgroundColor} ${selection.styles.backgroundAlpha}%`);
    setOpacityDraft(String(selection.styles.opacity));
  } else if (!applying && localStyles !== selection.styles) {
    if (localStyles.lineHeight !== selection.styles.lineHeight)
      setLineHeightDraft(String(selection.styles.lineHeight));
    setLocalStyles(selection.styles);
  }

  const patchStyle = (patch: CommentStylePatch) => {
    setLocalStyles((prev) => ({ ...prev, ...patch }));
    onApplyStyle(patch);
  };

  const canSubmit = !busy && !applying && (comment.trim().length > 0 || selection.diff.length > 0);
  const fonts = FONT_PRESETS.includes(localStyles.fontFamily)
    ? FONT_PRESETS
    : [localStyles.fontFamily, ...FONT_PRESETS];

  const onInputKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (canSubmit) onSubmit(comment);
    }
  };

  return (
    <div
      data-browser-comment-popover=""
      role="dialog"
      inert={busy}
      aria-label={t('browser.comment')}
      className="flex max-h-full w-full min-w-0 flex-col overflow-clip rounded-panel border border-line bg-surface shadow-raised"
    >
      <div className="flex shrink-0 items-start gap-1 px-1.5 pt-1.5 pb-1">
        <IconButton
          size="xs"
          aria-pressed={styleOpen}
          aria-label={t('browser.comment_style_toggle')}
          title={t('browser.comment_style_toggle')}
          className={cn(
            'shrink-0 rounded-control',
            styleOpen ? 'bg-selected text-accent' : 'text-ink-2 hover:text-ink',
          )}
          onClick={() => setStyleOpen(!styleOpen)}
        >
          <AdjustmentsHorizontalIcon />
        </IconButton>
        <textarea
          autoFocus
          style={{ overflowY: 'auto' }}
          rows={1}
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          onKeyDown={onInputKeyDown}
          placeholder={t('browser.comment_placeholder')}
          aria-label={t('browser.comment_placeholder')}
          maxLength={20000}
          className="field-sizing-content min-h-7 max-h-24 min-w-0 flex-1 resize-none appearance-none overflow-x-hidden bg-transparent py-1 text-ui-body leading-5 text-ink placeholder:truncate placeholder:text-ink-3 outline-none placeholder-shown:whitespace-nowrap"
        />
      </div>

      {styleOpen && (
        <div
          style={{ overflowY: 'auto' }}
          className="min-h-0 min-w-0 overflow-x-hidden overscroll-contain"
          key={selection.selectedIndex}
        >
          <div className="min-w-0 px-1.5 pb-1">
            <CommentSelect
              tree
              label={t('browser.comment_selector')}
              value={selection.selectedIndex}
              options={selection.ancestors
                .slice()
                .reverse()
                .map((item) => ({
                  value: item.index,
                  label: item.selector,
                  excerpt:
                    item.text || (item.index === selection.selectedIndex ? selection.text : ''),
                }))}
              onChange={onSelectAncestor}
            />
          </div>

          <div className="min-w-0 space-y-2 px-3 py-2">
            <section className="space-y-1.5">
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
                <div className="grid grid-cols-[minmax(0,30%)_minmax(0,1fr)] [&>span]:truncate *:min-w-0 items-center gap-x-2 gap-y-1.5">
                  <span className="text-ui-callout text-ink-2">{t('browser.style_color')}</span>
                  <ColorField
                    label={t('browser.style_color')}
                    value={localStyles.color}
                    onChange={(color) => patchStyle({ color })}
                  />
                  <span className="text-ui-callout text-ink-2">{t('browser.style_font')}</span>
                  <CommentSelect
                    label={t('browser.style_font')}
                    value={localStyles.fontFamily}
                    options={fonts.map((font) => ({ label: font, value: font }))}
                    onChange={(fontFamily) => patchStyle({ fontFamily })}
                  />

                  <span className="text-ui-callout text-ink-2">{t('browser.style_font_size')}</span>
                  <NumberField
                    label={t('browser.style_font_size')}
                    min={1}
                    max={512}
                    value={localStyles.fontSize}
                    onChange={(fontSize) => patchStyle({ fontSize })}
                  />
                  <span className="text-ui-callout text-ink-2">
                    {t('browser.style_font_weight')}
                  </span>
                  <CommentSelect
                    label={t('browser.style_font_weight')}
                    value={localStyles.fontWeight}
                    options={
                      FONT_WEIGHTS.some((item) => item.value === localStyles.fontWeight)
                        ? FONT_WEIGHTS
                        : [
                            {
                              value: localStyles.fontWeight,
                              label: String(localStyles.fontWeight),
                            },
                            ...FONT_WEIGHTS,
                          ]
                    }
                    onChange={(fontWeight) => patchStyle({ fontWeight })}
                  />

                  <span className="text-ui-callout text-ink-2">
                    {t('browser.style_line_height')}
                  </span>
                  <div className="flex min-w-0 items-center justify-end gap-1.5">
                    <div className="flex h-control-xs w-16 min-w-0 items-center rounded-control border border-line bg-surface px-2">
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
                    <div className="inline-flex h-control-xs items-center rounded-control bg-inset p-0.5">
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
                            patchStyle({ lineHeightUnit: unit, lineHeight: converted });
                          }}
                          className={cn(
                            'h-full rounded-inline-control px-2 text-ui-caption transition-colors',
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
                  <div className="grid h-control-xs grid-cols-4 rounded-control bg-inset p-0.5">
                    {TEXT_ALIGNS.map(({ value, labelKey }) => (
                      <button
                        key={value}
                        type="button"
                        aria-label={t(labelKey)}
                        title={t(labelKey)}
                        aria-pressed={localStyles.textAlign === value}
                        onClick={() => patchStyle({ textAlign: value })}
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

            <section className="space-y-1.5 border-t border-line pt-2">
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
                <div className="grid grid-cols-[minmax(0,30%)_minmax(0,1fr)] [&>span]:truncate *:min-w-0 items-center gap-x-2 gap-y-1.5">
                  <span className="text-ui-callout text-ink-2">
                    {t('browser.style_background')}
                  </span>
                  <div className="flex h-control-xs min-w-0 items-center gap-2 rounded-control border border-line bg-surface px-2">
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
                  <div className="flex min-w-0 items-center gap-2">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      aria-label={t('browser.style_opacity')}
                      value={localStyles.opacity}

                      onChange={(event) => {
                        const next = Number(event.target.value);
                        setOpacityDraft(String(next));
                        patchStyle({ opacity: next });
                      }}
                      style={{
                        backgroundImage: `linear-gradient(to right,var(--accent) ${localStyles.opacity}%, var(--line) ${localStyles.opacity}%)`,
                      }}
                      className="h-1 min-w-0 flex-1 cursor-pointer appearance-none rounded-full focus-visible:outline-accent [&::-webkit-slider-thumb]:size-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-surface [&::-webkit-slider-thumb]:shadow-raised"
                    />
                    <div className="flex h-control-xs w-20 shrink-0 items-center rounded-control border border-line bg-surface px-2">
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
                  <NumberField
                    label={t('browser.style_radius')}
                    value={localStyles.borderRadius}
                    max={512}
                    onChange={(borderRadius) => patchStyle({ borderRadius })}
                  />
                  <span className="text-ui-callout text-ink-2">
                    {t('browser.style_border_color')}
                  </span>
                  <ColorField
                    label={t('browser.style_border_color')}
                    value={localStyles.borderColor}
                    onChange={(borderColor) => patchStyle({ borderColor })}
                  />
                  <span className="text-ui-callout text-ink-2">
                    {t('browser.style_border_width')}
                  </span>
                  <NumberField
                    label={t('browser.style_border_width')}
                    value={localStyles.borderWidth}
                    onChange={(borderWidth) => patchStyle({ borderWidth })}
                  />
                  <span className="text-ui-callout text-ink-2">{t('browser.style_visible')}</span>
                  <div className="flex justify-end">
                    <Switch
                      label={t('browser.style_visible')}
                      checked={localStyles.visible}
                      onChange={(visible) => patchStyle({ visible })}
                    />
                  </div>
                </div>
              )}
            </section>
            <section className="space-y-1.5 border-t border-line pt-2">
              <button
                type="button"
                aria-expanded={dimensionsOpen}
                className="flex w-full items-center justify-between text-ui-subhead font-semibold text-ink"
                onClick={() => setDimensionsOpen(!dimensionsOpen)}
              >
                {t('browser.style_dimensions')}
                {dimensionsOpen ? (
                  <ChevronDownIcon className="size-3.5 text-ink-3" />
                ) : (
                  <ChevronRightIcon className="size-3.5 text-ink-3" />
                )}
              </button>
              {dimensionsOpen && (
                <div className="grid grid-cols-[minmax(0,30%)_minmax(0,1fr)] [&>span]:truncate *:min-w-0 items-center gap-x-2 gap-y-1.5">
                  <span className="text-ui-callout text-ink-2">{t('browser.style_width')}</span>
                  <NumberField
                    label={t('browser.style_width')}
                    value={localStyles.width}
                    onChange={(width) => patchStyle({ width })}
                  />
                  <span className="text-ui-callout text-ink-2">{t('browser.style_height')}</span>
                  <NumberField
                    label={t('browser.style_height')}
                    value={localStyles.height}
                    onChange={(height) => patchStyle({ height })}
                  />
                  <Spacing kind="padding" styles={localStyles} patch={patchStyle} />
                  <Spacing kind="margin" styles={localStyles} patch={patchStyle} />
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      <div
        className={cn(
          'flex w-full shrink-0 items-center justify-between px-2',
          styleOpen ? 'border-t border-line py-1.5' : 'pb-1.5',
        )}
      >
        <IconButton
          size="xs"
          aria-label={t('browser.comment_discard')}
          title={t('browser.comment_discard')}
          className="text-ink-3 hover:text-ink"
          disabled={busy}
          onClick={onDiscard}
        >
          <TrashIcon />
        </IconButton>
        <button
          type="button"
          data-comment-drag=""
          aria-label={t('browser.comment_drag')}
          title={t('browser.comment_drag')}
          className="group flex h-7 min-w-0 flex-1 cursor-grab touch-none select-none items-center justify-center rounded-control focus-visible:outline-accent active:cursor-grabbing"
        >
          <span className="h-1 w-10 rounded-full bg-line-strong transition-colors group-hover:bg-ink-3 group-active:bg-ink-2" />
        </button>
        <button
          type="button"
          disabled={!canSubmit}
          aria-label={t('browser.comment_submit')}
          title={t('browser.comment_submit')}
          onClick={() => onSubmit(comment)}
          className={cn(
            'flex size-7 items-center justify-center rounded-full transition-colors',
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
