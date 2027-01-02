import { useRef, useState, type KeyboardEvent } from 'react';
import {
  PlusIcon,
  QueueListIcon,
  XMarkIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  ChevronDownIcon,
  ArrowPathIcon,
  ArrowTopRightOnSquareIcon,
  EllipsisHorizontalIcon,
  GlobeAltIcon,
  StarIcon,
  CameraIcon,
  DocumentArrowDownIcon,
  SpeakerWaveIcon,
  SpeakerXMarkIcon,
  MagnifyingGlassIcon,
  CodeBracketIcon,
  MinusIcon,
  PauseIcon,
  PlayIcon,
  LinkIcon,
  ArrowUturnLeftIcon,
  ExclamationCircleIcon,
  ClockIcon,
  TrashIcon,
  CheckIcon,
  ChatBubbleBottomCenterTextIcon,
  DevicePhoneMobileIcon,
  ComputerDesktopIcon,
  ArrowsRightLeftIcon,
} from '@heroicons/react/24/outline';
import { StarIcon as FilledStarIcon } from '@heroicons/react/24/solid';
import type { ChatComment, ChatMediaView } from '../../../core/protocol/agent';
import { Button } from '../../../ui/Button';
import { cn } from '../../../ui/cn';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import type { BrowserCommentLink, TabId } from '../../../core/protocol/workbench';
import { Spinner } from '../../../ui/Spinner';
import { ConfirmDialog } from '../../../ui/Dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from '../../../ui/DropdownMenu';
import { t } from '../../../core/protocol/i18n';
import {
  browserShortcut,
  type BrowserTab,
  type BrowserState,
  type BrowserAction,
  type CommentSelection,
  type CommentStylePatch,
} from '../contract';
import { BrowserLibrary } from './BrowserLibrary';
import { AgentActivity } from './AgentActivity';
import { BrowserOverlay } from './BrowserOverlay';
import { DeviceResize, previewSize, type PreviewSize } from './DeviceResize';
import { BrowserCommentPopover } from './BrowserCommentPopover';
import { ClearBrowserDataDialog } from './ClearBrowserData';
import { ImportChromeCookiesDialog } from './ImportChromeCookies';
import { mountTab } from './placement';
import {
  act as send,
  client,
  useBrowser,
  shortcut,
  onCommentPicked,
  onCommentDismissed,
  onCommentRemoved,
  failure,
  browserTitle,
} from './store';

interface DevicePreset {
  id: string;
  labelKey: string;
  width: number;
  height: number;
}

const DEVICE_PRESETS: DevicePreset[] = [
  { id: 'mobile', labelKey: 'browser.device_mobile', width: 390, height: 844 },
  { id: 'mobile-sm', labelKey: 'browser.device_mobile_sm', width: 375, height: 667 },
  { id: 'tablet', labelKey: 'browser.device_tablet', width: 768, height: 1024 },
  { id: 'laptop', labelKey: 'browser.device_laptop', width: 1280, height: 800 },
  { id: 'desktop', labelKey: 'browser.device_desktop', width: 1440, height: 900 },
];

function shortcutHint(key: string) {
  const mac = typeof window !== 'undefined' && window.nisyro?.platform === 'darwin';
  if (mac) return key.replace('Ctrl+Shift+', '⌘⇧').replace('Ctrl+', '⌘');
  return key;
}

function formatCommentQuote(selection: CommentSelection) {
  const lines = [
    t('browser.comment_quote_header', { value0: selection.selector }),
    'DOM: ' +
      (selection.path ||
        selection.ancestors
          .filter((item) => item.index >= selection.selectedIndex)
          .reverse()
          .map((item) => item.selector)
          .join(' > ')),
  ];
  if (selection.text) lines.push(selection.text);
  if (selection.diff.length > 0) {
    lines.push(t('browser.comment_style_changes'));
    for (const item of selection.diff) {
      lines.push(`- ${item.property}: ${item.before} -> ${item.after}`);
    }
  }
  lines.push(selection.title ? `${selection.title} (${selection.url})` : selection.url);
  return lines.filter(Boolean).join('\n').slice(0, 20000);
}

export function BrowserIcon({ tabId, className }: { tabId: TabId; className: string }) {
  const id = tabId.slice('browser:'.length);
  const tab = useBrowser((state) => state.pages[id]?.tabs.find((item) => item.id === id));
  const [failed, setFailed] = useState<string>();
  if (tab?.loading)
    return (
      <svg
        aria-hidden="true"
        data-browser-loading=""
        className={className + ' text-accent'}
        viewBox="0 0 16 16"
        fill="none"
      >
        <circle
          cx="8"
          cy="8"
          r="6.5"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray="15 26"
          className="origin-center motion-safe:animate-spin"
        />
      </svg>
    );
  if (tab?.favicon && failed !== tab.favicon)
    return (
      <img
        key={tab.favicon}
        alt=""
        draggable={false}
        src={tab.favicon}
        className={className + ' object-contain'}
        onError={() => setFailed(tab.favicon)}
      />
    );
  return <GlobeAltIcon className={className} aria-hidden="true" />;
}

export function BrowserLabel({ tabId, className }: { tabId: TabId; className: string }) {
  const id = tabId.slice('browser:'.length);
  const item = useBrowser((s) => s.pages[id]?.tabs.find((tab) => tab.id === id));
  const title = item?.title || browserTitle(tabId);
  return (
    <span className={className} title={item?.url || title} dir="auto">
      {title}
    </span>
  );
}

export function BrowserTabView({
  tabId,
  onQuote,
  onRemoveQuote,
}: {
  tabId: TabId;
  onQuote?: (
    comment: ChatComment & { id?: string; preview?: string; source?: BrowserCommentLink },
    image?: ChatMediaView,
  ) => void;
  onRemoveQuote?: (commentId: string) => void;
  bottomInset?: number;
}) {
  const id = tabId.slice('browser:'.length);
  const state = useBrowser((s) => s.pages[id]);
  const tab = state?.tabs.find((item) => item.id === id);
  const [confirm, setConfirm] = useState(false);
  const [importCookiesOpen, setImportCookiesOpen] = useState(false);
  const [clearDataOpen, setClearDataOpen] = useState(false);
  if (!state || !tab) return <div role="status">{t('browser.missing')}</div>;
  return (
    <>
      <Page
        key={tab.id}
        tabId={tabId}
        tab={tab}
        state={state}
        onQuote={onQuote}
        onRemoveQuote={onRemoveQuote}
        closeAll={() => setConfirm(true)}
        openImportCookies={() => setImportCookiesOpen(true)}
        openClearData={() => setClearDataOpen(true)}
      />
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        destructive
        title={t('browser.close_all')}
        description={t('browser.close_hint')}
        confirmLabel={t('browser.close_all')}
        onConfirm={() => send({ type: 'closeAll' }, state.scope)}
      />
      <ImportChromeCookiesDialog open={importCookiesOpen} onOpenChange={setImportCookiesOpen} />
      <ClearBrowserDataDialog open={clearDataOpen} onOpenChange={setClearDataOpen} />
    </>
  );
}

function Page({
  tabId,
  tab,
  state,
  onQuote,
  onRemoveQuote,
  closeAll,
  openImportCookies,
  openClearData,
}: {
  tabId: TabId;
  tab: BrowserTab;
  state: BrowserState;
  onQuote?: (
    comment: ChatComment & { id?: string; preview?: string; source?: BrowserCommentLink },
    image?: ChatMediaView,
  ) => void;
  onRemoveQuote?: (commentId: string) => void;
  closeAll: () => void;
  openImportCookies: () => void;
  openClearData: () => void;
}) {
  const id = tab.id;
  const agent = useBrowser((s) => s.preferences?.agent);
  const act = (action: BrowserAction) => send(action, state.scope);
  const handoff = agent && state.paused && state.handoff?.tabId === id ? state.handoff : undefined;
  const toggle = state.paused ? 'resume' : 'pause';
  const [draft, setDraft] = useState<string | null>(null);
  const [find, setFind] = useState<string | null>(null);
  const [activity, setActivity] = useState(false);
  const history = useBrowser((s) => s.preferences?.history);
  const items = state.actions?.filter((item) => item.tabId === id) ?? [];
  const [library, setLibrary] = useState(false);
  const [devicePreset, setDevicePreset] = useState<DevicePreset | null>(null);
  const [rotated, setRotated] = useState(false);
  const [custom, setCustom] = useState<PreviewSize | null>(null);
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [observeArea] = useState(() => (node: HTMLDivElement | null) => {
    if (!node) return;
    const resize = new ResizeObserver(([entry]) => {
      if (entry) {
        const { width, height } = entry.contentRect;
        setArea({ width, height });
      }
    });
    resize.observe(node);
    return () => resize.disconnect();
  });
  const [commentMode, setCommentMode] = useState(false);
  const [picked, setPicked] = useState<CommentSelection | null>(null);
  const [commentBusy, setCommentBusy] = useState(false);
  const editVersion = useRef(0);
  const [applying, setApplying] = useState(false);
  const address = useRef<HTMLInputElement>(null);
  const saved = state.bookmarks.some((item) => item.url === tab.url);
  const empty = !tab.local && !tab.url;
  const findText = (text: string, next = false, forward = true) =>
    act({ type: 'find', id, text, next, forward });
  const zoom = (value: number) =>
    act({ type: 'zoom', id, zoom: Math.max(0.25, Math.min(3, value)) });
  const startFind = () => {
    setLibrary(false);
    setFind('');
  };
  const clearPicked = (remove = false) => {
    editVersion.current++;
    setApplying(false);
    const existingId = picked?.commentId;
    setPicked(null);
    if (existingId && remove) {
      void client.commentRemove({ id, commentId: existingId, revert: true }).catch(failure);
      onRemoveQuote?.(existingId);
    } else {
      void client.commentClear({ id, revert: true }).catch(failure);
    }
  };
  const setCommentEnabled = (enabled: boolean) => {
    if (enabled && (empty || Boolean(tab.error))) return;
    setCommentMode(enabled);
    if (!enabled) {
      editVersion.current++;
      setApplying(false);
      setPicked(null);
    } else {
      setLibrary(false);
    }
    void client.commentMode({ id, enabled }).catch(failure);
  };
  const toggleCommentMode = () => setCommentEnabled(!commentMode);
  const selectAncestor = (index: number) => {
    if (!picked || commentBusy || index === picked.selectedIndex) return;
    const version = ++editVersion.current;
    setApplying(false);
    setCommentBusy(true);
    void client
      .commentSelectAncestor({ id, index })
      .then((result) => {
        if (version !== editVersion.current || !result) return;
        setPicked((current) => (current?.id === result.id ? result : current));
      })
      .catch(failure)
      .finally(() => setCommentBusy(false));
  };
  const applyCommentStyle = (patch: CommentStylePatch) => {
    if (!picked || commentBusy) return;
    const version = ++editVersion.current;
    setApplying(true);
    void client
      .commentApplyStyle({ id, patch })
      .then((result) => {
        if (version !== editVersion.current || !result) return;
        setPicked((current) => (current?.id === result.id ? result : current));
      })
      .catch(failure)
      .finally(() => {
        if (version === editVersion.current) setApplying(false);
      });
  };
  const submitComment = (text: string) => {
    if (!picked || commentBusy || applying) return;
    setCommentBusy(true);
    const trimmed = text.trim();
    const fallbackText = picked.diff.length > 0 ? t('browser.comment_default_style_prompt') : '';
    const commentText = trimmed || fallbackText;
    void client
      .commentCommit({
        id,
        commentId: picked.commentId,
        commentText: trimmed,
        keepStyles: true,
      })
      .then((result) => {
        if (!result) {
          clearPicked();
          return;
        }
        const { selection: finalSelection, commentId: resolvedId } = result;
        if (commentText || finalSelection.diff.length > 0) {
          onQuote?.(
            {
              id: resolvedId,
              quote: formatCommentQuote(finalSelection),
              comment: commentText,
              preview: finalSelection.text || finalSelection.selector,
              source: {
                kind: 'browser',
                tabId,
                commentId: resolvedId,
                selector: finalSelection.selector,
                styleCount: finalSelection.diff.length,
                changes: finalSelection.diff,
              },
            },
            result.image,
          );
        }
        setPicked(null);
      })
      .catch(failure)
      .finally(() => setCommentBusy(false));
  };
  function handle(key: string) {
    switch (key) {
      case 'arrowleft':
        act({ type: 'back', id });
        break;
      case 'arrowright':
        act({ type: 'forward', id });
        break;
      case 'restore':
        act({ type: 'restore' });
        break;
      case 'd':
        if (tab.url) act({ type: 'bookmark', id });
        break;
      case 'e':
        toggleCommentMode();
        break;
      case 'h':
        setLibrary((current) => !current);
        break;
      case 'l':
        address.current?.focus();
        address.current?.select();
        break;
      case 'f':
        startFind();
        break;
      case 't':
        act({ type: 'open' });
        break;
      case 'w':
        act({ type: 'close', id });
        break;
      case 'r':
        act({ type: 'reload', id });
        break;
      case 'hard-reload':
        act({ type: 'hardReload', id });
        break;
      case '+':
      case '=':
        zoom(tab.zoom + 0.1);
        break;
      case '-':
        zoom(tab.zoom - 0.1);
        break;
      case '0':
        zoom(1);
        break;
      default:
        return false;
    }
    return true;
  }
  const keyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.defaultPrevented) return;
    if (event.key === 'Escape' && (picked || commentMode)) {
      event.preventDefault();
      event.stopPropagation();
      if (commentBusy) return;
      if (picked) clearPicked();
      else setCommentEnabled(false);
      return;
    }
    const shortcutKey = browserShortcut(
      event.key,
      event.ctrlKey || event.metaKey,
      event.altKey,
      event.shiftKey,
    );
    if (shortcutKey && handle(shortcutKey)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const bookmark = saved ? 'browser.unsave' : 'browser.save';
  const sound = tab.muted ? 'browser.unmute' : 'browser.mute';
  const loading = tab.loading ? 'browser.stop' : 'browser.reload';
  const zoomPercent = Math.round(tab.zoom * 100);
  const open = (url: string) => {
    setLibrary(false);
    act({ type: 'navigate', id, address: url });
  };
  const size =
    custom ??
    (devicePreset &&
      (rotated ? { width: devicePreset.height, height: devicePreset.width } : devicePreset));
  const frame = size ? previewSize(area, size) : null;
  const [attachCommentEvents] = useState(() => (node: HTMLDivElement | null) => {
    if (!node) return;
    const stopPicked = onCommentPicked((input) => {
      if (input.id !== id) return;
      editVersion.current++;
      setApplying(false);
      setPicked(input.selection);
    });
    const stopDismissed = onCommentDismissed((input) => {
      if (input.id !== id) return;
      editVersion.current++;
      setApplying(false);
      setPicked(null);
      if (input.exitMode) setCommentMode(false);
    });
    const stopRemoved = onCommentRemoved((input) => {
      if (input.id !== id) return;
      setPicked((current) => (current?.commentId === input.commentId ? null : current));
    });
    return () => {
      stopPicked();
      stopDismissed();
      stopRemoved();
      void client.commentMode({ id, enabled: false }).catch(() => undefined);
    };
  });
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      onKeyDown={keyDown}
      ref={attachCommentEvents}
    >
      <div
        data-browser-toolbar={empty ? 'empty' : 'page'}
        ref={(node) =>
          node
            ? shortcut((input) => {
                if (input.id === id) handle(input.key);
              })
            : undefined
        }
        className="flex min-w-0 shrink-0 items-center gap-0.5 p-1 in-data-wallpaper:[&_button:not([aria-pressed=true])]:text-ink"
      >
        <IconButton
          disabled={!tab.back}
          title={t('browser.back')}
          aria-label={t('browser.back')}
          onClick={() => act({ type: 'back', id })}
        >
          <ChevronLeftIcon />
        </IconButton>
        <IconButton
          disabled={!tab.forward}
          title={t('browser.forward')}
          aria-label={t('browser.forward')}
          onClick={() => act({ type: 'forward', id })}
        >
          <ChevronRightIcon />
        </IconButton>
        <IconButton
          disabled={empty}
          title={t(loading)}
          aria-label={t(loading)}
          onClick={() => act({ type: tab.loading ? 'stop' : 'reload', id })}
        >
          {tab.loading ? <XMarkIcon /> : <ArrowPathIcon />}
        </IconButton>
        <form
          className="flex min-w-0 flex-1 items-center rounded-control bg-field px-1 focus-within:shadow-focus in-data-wallpaper:bg-(--wallpaper-panel) in-data-wallpaper:shadow-hairline in-data-wallpaper:focus-within:shadow-focus"
          onSubmit={(event) => {
            event.preventDefault();
            const text = address.current?.value.trim();
            if (!text) return;
            open(text);
            setDraft(null);
            address.current?.blur();
          }}
        >
          <Input
            ref={address}
            variant="ghost"
            aria-label={t('browser.address')}
            placeholder={t('browser.address')}
            spellCheck={false}
            autoComplete="off"
            dir="ltr"
            value={draft ?? (tab.local ? tab.title : tab.url)}
            onFocus={(event) => event.currentTarget.select()}
            maxLength={8192}
            onBlur={() => setDraft(null)}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setDraft(null);
                event.currentTarget.blur();
              }
            }}
          />
          {tab.url && (
            <>
              <IconButton
                size="xs"
                aria-label={t(bookmark)}
                title={t(bookmark)}
                onClick={() => act({ type: 'bookmark', id })}
              >
                {saved ? <FilledStarIcon /> : <StarIcon />}
              </IconButton>
              <IconButton
                size="xs"
                aria-label={t('browser.external')}
                title={t('browser.external')}
                onClick={() => act({ type: 'external', id })}
              >
                <ArrowTopRightOnSquareIcon />
              </IconButton>
            </>
          )}
        </form>
        {agent && state.activity && !state.paused && (
          <span
            role="status"
            className="flex min-w-0 items-center gap-1 text-ui-caption text-accent"
          >
            {state.program?.tabId === id && (
              <span data-browser-progress="" className="shrink-0 tabular-nums">
                {state.program.nextStep + 1}/{state.program.total}
              </span>
            )}
            <Spinner />
            <span className="truncate">{t('browser.' + state.activity)}</span>
          </span>
        )}
        {agent && !handoff && (
          <IconButton
            aria-label={t('browser.' + toggle)}
            title={t('browser.' + toggle)}
            aria-pressed={state.paused}
            className={state.paused ? 'bg-selected text-accent' : undefined}
            onClick={() => act({ type: toggle })}
          >
            {state.paused ? <PlayIcon /> : <PauseIcon />}
          </IconButton>
        )}
        {items.length > 0 && (
          <IconButton
            data-activity-toggle=""
            title={t('browser.activity_title')}
            aria-label={t('browser.activity_title')}
            aria-pressed={activity}
            className={activity ? 'bg-selected text-accent' : undefined}
            onClick={() => setActivity(!activity)}
          >
            <QueueListIcon />
          </IconButton>
        )}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={empty || Boolean(tab.error)}
          data-browser-comment-toggle=""
          aria-pressed={commentMode}
          aria-label={t('browser.comment')}
          title={`${t('browser.comment')} (${shortcutHint('Ctrl+E')})`}
          className={cn(
            'shrink-0 gap-1 rounded-control px-2 text-ui-subhead',
            commentMode ? 'bg-selected text-accent shadow-hairline' : 'text-ink-2 hover:text-ink',
          )}
          onClick={toggleCommentMode}
        >
          <ChatBubbleBottomCenterTextIcon className="size-4" />
          <span>{t('browser.comment')}</span>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton title={t('browser.more')} aria-label={t('browser.more')}>
              <EllipsisHorizontalIcon />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64 overflow-y-auto">
            <DropdownMenuLabel>{t('browser.menu_page')}</DropdownMenuLabel>
            <DropdownMenuItem disabled={empty} onSelect={startFind}>
              <MagnifyingGlassIcon />
              {t('browser.find')}
              <DropdownMenuShortcut>{shortcutHint('Ctrl+F')}</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={empty || Boolean(tab.error)} onSelect={toggleCommentMode}>
              <ChatBubbleBottomCenterTextIcon />
              {t('browser.comment')}
              {commentMode ? (
                <CheckIcon className="ml-auto size-4 text-accent" />
              ) : (
                <DropdownMenuShortcut>{shortcutHint('Ctrl+E')}</DropdownMenuShortcut>
              )}
            </DropdownMenuItem>
            <DropdownMenuItem data-browser-library-toggle="" onSelect={() => setLibrary(!library)}>
              <ClockIcon />
              {t('browser.history_group')}
              <DropdownMenuShortcut>{shortcutHint('Ctrl+H')}</DropdownMenuShortcut>
            </DropdownMenuItem>
            <div className="flex items-center justify-between gap-2 px-2 py-1.5">
              <span className="text-ui-body text-ink">{t('browser.zoom_label')}</span>
              <div className="flex items-center gap-1">
                <div className="inline-flex items-center rounded-control border border-line bg-surface">
                  <IconButton
                    size="xs"
                    aria-label={t('browser.less')}
                    onClick={() => zoom(tab.zoom - 0.1)}
                  >
                    <MinusIcon />
                  </IconButton>
                  <button
                    type="button"
                    className="min-w-12 border-x border-line px-1.5 text-center text-ui-subhead tabular-nums text-ink hover:bg-hover"
                    onClick={() => zoom(1)}
                  >
                    {zoomPercent}%
                  </button>
                  <IconButton
                    size="xs"
                    aria-label={t('browser.more_zoom')}
                    onClick={() => zoom(tab.zoom + 0.1)}
                  >
                    <PlusIcon />
                  </IconButton>
                </div>
                <IconButton
                  size="xs"
                  disabled={zoomPercent === 100}
                  aria-label={t('browser.zoom_reset')}
                  title={t('browser.zoom_reset')}
                  onClick={() => zoom(1)}
                >
                  <ArrowPathIcon />
                </IconButton>
              </div>
            </div>

            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('browser.device_preview')}</DropdownMenuLabel>
            <DropdownMenuItem
              onSelect={() => {
                setDevicePreset(null);
                setRotated(false);
                setCustom(null);
              }}
            >
              <ComputerDesktopIcon />
              {t('browser.device_adaptive')}
              {devicePreset === null && <CheckIcon className="ml-auto size-4 text-ink" />}
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <DevicePhoneMobileIcon />
                {t('browser.device_more_sizes')}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {DEVICE_PRESETS.map((preset) => (
                  <DropdownMenuItem
                    key={preset.id}
                    onSelect={() => {
                      setDevicePreset(preset);
                      setRotated(false);
                      setCustom(null);
                    }}
                  >
                    <span>{t(preset.labelKey)}</span>
                    <span className="ml-auto pl-3 text-ui-body tabular-nums text-ink-2">
                      {preset.width}×{preset.height}
                    </span>
                    {devicePreset?.id === preset.id && <CheckIcon className="size-4 text-ink" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>

            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('browser.menu_actions')}</DropdownMenuLabel>
            <DropdownMenuItem
              disabled={!tab.url}
              onSelect={() => void navigator.clipboard.writeText(tab.url).catch(failure)}
            >
              <LinkIcon />
              {t('browser.copy')}
            </DropdownMenuItem>
            <DropdownMenuItem
              data-browser-export-pdf=""
              disabled={empty || tab.loading || Boolean(tab.error || tab.dialog)}
              onSelect={() => act({ type: 'exportPdf', id })}
            >
              <DocumentArrowDownIcon />
              {t('browser.export_pdf')}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={empty} onSelect={() => act({ type: 'copyImage', id })}>
              <CameraIcon />
              {t('browser.capture')}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!tab.url} onSelect={() => act({ type: 'external', id })}>
              <ArrowTopRightOnSquareIcon />
              {t('browser.external')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => act({ type: 'mute', id })}>
              {tab.muted ? <SpeakerWaveIcon /> : <SpeakerXMarkIcon />}
              {t(sound)}
            </DropdownMenuItem>

            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('browser.menu_dev')}</DropdownMenuLabel>
            <DropdownMenuItem disabled={empty} onSelect={() => act({ type: 'hardReload', id })}>
              <ArrowPathIcon />
              {t('browser.hard_reload')}
              <DropdownMenuShortcut>{shortcutHint('Ctrl+Shift+R')}</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={empty} onSelect={() => act({ type: 'devtools', id })}>
              <CodeBracketIcon />
              {t('browser.devtools')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setActivity(!activity)}>
              <QueueListIcon />
              {t('browser.activity_title')}
            </DropdownMenuItem>

            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('browser.menu_data')}</DropdownMenuLabel>
            {window.nisyro?.platform === 'win32' && (
              <DropdownMenuItem onSelect={openImportCookies}>
                <GlobeAltIcon />
                {t('browser.chrome_import')}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={openClearData}>
              <TrashIcon />
              {t('browser.data')}
            </DropdownMenuItem>

            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="whitespace-nowrap"
              data-browser-restore=""
              onSelect={() => act({ type: 'restore' })}
            >
              <ArrowUturnLeftIcon />
              {t('browser.restore')}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={closeAll}>
              <TrashIcon />
              {t('browser.close_all')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {activity && !tab.dialog && (
        <AgentActivity
          items={items}
          enabled={history !== false}
          close={() => setActivity(false)}
          clear={() => act({ type: 'clearActivity', id })}
        />
      )}
      {handoff && (
        <section
          role="status"
          data-browser-handoff=""
          className="flex min-w-0 items-center gap-2 border-b border-line px-3 py-2"
        >
          <div className="min-w-0 flex-1">
            <div className="text-ui-body text-ink">{t('browser.handoff_' + handoff.reason)}</div>
            <div className="text-ui-caption text-ink-2">{t('browser.handoff_hint')}</div>
          </div>
          <Button size="sm" data-browser-resume="" onClick={() => act({ type: 'resume' })}>
            {t('browser.resume')}
          </Button>
        </section>
      )}
      {tab.dialog && (
        <section
          role="alertdialog"
          aria-label={t('browser.page_dialog')}
          className="flex min-w-0 flex-col gap-1 border-b border-line px-3 py-2"
          data-page-dialog=""
        >
          <div className="truncate text-ui-caption text-ink-2">{tab.dialog.origin}</div>
          <div
            className="max-h-32 overflow-auto whitespace-pre-wrap break-words text-ui-body"
            dir="auto"
          >
            {tab.dialog.message}
          </div>
          <div className="flex justify-end gap-2">
            {tab.dialog.type === 'confirm' && (
              <Button
                variant="ghost"
                size="sm"
                data-page-dismiss=""
                onClick={() =>
                  tab.dialog &&
                  act({ type: 'answerDialog', id, dialogId: tab.dialog.dialogId, accept: false })
                }
              >
                {t('browser.dialog_cancel')}
              </Button>
            )}
            <Button
              size="sm"
              data-page-accept=""
              onClick={() =>
                tab.dialog &&
                act({ type: 'answerDialog', id, dialogId: tab.dialog.dialogId, accept: true })
              }
            >
              {t('browser.dialog_ok')}
            </Button>
          </div>
        </section>
      )}
      {tab.download && (
        <div className="flex min-w-0 items-center gap-2 px-2 pb-1 text-ui-caption text-ink-2">
          <span role="status">{t('browser.' + tab.download.status)}</span>
          <span className="min-w-0 flex-1 truncate">{tab.download.name}</span>
          {tab.download.status === 'progress' ? (
            <>
              <progress
                className="w-20"
                value={tab.download.total > 0 ? tab.download.received : undefined}
                max={tab.download.total || 1}
              />
              <Button size="sm" variant="ghost" onClick={() => act({ type: 'cancelDownload', id })}>
                {t('browser.cancel_download')}
              </Button>
            </>
          ) : (
            <>
              {tab.download.status === 'completed' && (
                <Button size="sm" variant="ghost" onClick={() => act({ type: 'showDownload', id })}>
                  {t('browser.show_download')}
                </Button>
              )}
              <IconButton
                aria-label={t('browser.dismiss_download')}
                onClick={() => act({ type: 'dismissDownload', id })}
              >
                <XMarkIcon />
              </IconButton>
            </>
          )}
        </div>
      )}
      {find !== null && (
        <div className="flex items-center gap-1 px-2 pb-1">
          <Input
            autoFocus
            aria-label={t('browser.find')}
            placeholder={t('browser.find')}
            value={find}
            maxLength={512}
            onChange={(event) => {
              setFind(event.target.value);
              findText(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') findText(find, true, !event.shiftKey);
              if (event.key === 'Escape') {
                findText('');
                setFind(null);
              }
            }}
          />
          <span className="text-ui-caption text-ink-2">{tab.matches}</span>
          <IconButton
            aria-label={t('browser.previous')}
            onClick={() => findText(find, true, false)}
          >
            <ChevronUpIcon />
          </IconButton>
          <IconButton aria-label={t('browser.next')} onClick={() => findText(find, true)}>
            <ChevronDownIcon />
          </IconButton>
          <IconButton
            aria-label={t('browser.end_find')}
            onClick={() => {
              setFind(null);
              findText('');
            }}
          >
            <XMarkIcon />
          </IconButton>
        </div>
      )}
      {library || empty ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <BrowserLibrary
            state={state}
            open={open}
            onReturn={empty ? undefined : () => setLibrary(false)}
          />
        </div>
      ) : tab.error ? (
        <div className="grid flex-1 place-content-center justify-items-center gap-3 p-4">
          <ExclamationCircleIcon className="size-8 text-ink-2" />
          <h3 className="text-ui-body">{t('browser.failed')}</h3>
          <p className="break-all text-ui-callout text-ink-2">{tab.error}</p>
          <Button onClick={() => act({ type: 'reload', id })}>{t('browser.retry')}</Button>
        </div>
      ) : (
        <div
          data-browser-adaptive={devicePreset ? undefined : ''}
          className={cn(
            'flex min-h-0 flex-1 flex-col',
            devicePreset &&
              'bg-inset in-data-wallpaper:bg-transparent in-data-wallpaper:backdrop-filter-(--wallpaper-chat-filter)',
          )}
        >
          {devicePreset && (
            <div
              data-browser-device-bar=""
              className="flex shrink-0 items-center justify-center gap-2 border-t border-line px-3 py-1 text-ui-body text-ink-2"
            >
              <span className="min-w-0 truncate font-medium text-ink">
                {t(custom ? 'browser.device_custom' : devicePreset.labelKey)}
              </span>
              <span className="shrink-0 whitespace-nowrap tabular-nums">
                {size?.width} × {size?.height}
              </span>
              <IconButton
                size="xs"
                aria-label={t('browser.device_rotate')}
                title={t('browser.device_rotate')}
                onClick={() => {
                  setRotated(!rotated);
                  if (custom) setCustom({ width: custom.height, height: custom.width });
                }}
              >
                <ArrowsRightLeftIcon />
              </IconButton>
              <Button
                size="sm"
                className="-mx-2 px-2 text-ui-body"
                variant="ghost"
                onClick={() => {
                  setDevicePreset(null);
                  setRotated(false);
                  setCustom(null);
                }}
              >
                {t('browser.device_adaptive')}
              </Button>
            </div>
          )}
          <div
            ref={devicePreset ? observeArea : undefined}
            data-device-stage={devicePreset ? '' : undefined}
            className={cn(
              'relative flex min-h-0 min-w-0 flex-1',
              devicePreset && 'mb-(--browser-chat-inset) items-center justify-center p-3',
            )}
          >
            <div
              className={cn(
                'relative flex min-h-0 min-w-0 flex-col',
                devicePreset ? 'max-h-full max-w-full shrink-0' : 'flex-1',
              )}
              style={frame ? { width: frame.width, height: frame.height } : undefined}
            >
              <div
                key={id}
                ref={mountTab}
                data-browser-tab={id}
                data-device-width={size?.width}
                data-device-height={size?.height}
                className={cn(
                  'relative min-h-0 flex-1 overflow-hidden bg-surface',
                  devicePreset ? 'rounded-card shadow-raised ring-1 ring-line' : 'rounded-b-card',
                )}
              />
              {size && frame && (
                <DeviceResize
                  area={area}
                  size={size}
                  scale={frame.scale}
                  onResize={setCustom}
                  onReset={() => setCustom(null)}
                />
              )}
              {picked && (
                <BrowserOverlay kind="comment" tab={id} anchor={picked.rect} key={picked.id}>
                  <BrowserCommentPopover
                    key={picked.id}
                    selection={picked}
                    applying={applying}
                    busy={commentBusy}
                    onSelectAncestor={selectAncestor}
                    onApplyStyle={applyCommentStyle}
                    onCancel={() => clearPicked()}
                    onDiscard={() => clearPicked(true)}
                    onSubmit={submitComment}
                  />
                </BrowserOverlay>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
