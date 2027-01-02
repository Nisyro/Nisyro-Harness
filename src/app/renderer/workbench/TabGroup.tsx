import { Suspense, useRef, useState, type CSSProperties, type DragEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ChatComment, ChatMediaView } from '../../../core/protocol/agent';
import type { BrowserCommentLink, GroupNode, TabId } from '../../../core/protocol/workbench';
import { ErrorBoundary } from '../shell/ErrorBoundary';
import { cn } from '../../../ui/cn';
import { WorkbenchTabChat } from './DocumentChat';
import { findGroup, walkGroups } from './layout-schema';
import { useWorkbenchLayout } from './layout-store';
import { kindOf, registry, titleOf } from './registry';
import { TabBar } from './TabBar';
import { acceptsSessionDrop, openDroppedSession } from '../navigation/session-dnd';
import {
  getCurrentTabDrag,
  hasTabDrag,
  parseTabDrag,
  setCurrentTabDrag,
  tabDragType,
  tabDropZone,
  type EdgeZone,
} from './tab-dnd';
import { t } from '../../../core/protocol/i18n';

function TabSuspenseFallback() {
  return <div className="min-h-0 min-w-0 flex-1" />;
}

function GroupTabContent({
  groupId,
  tabId,
  onQuote,
  onRemoveQuote,
  bottomInset,
}: {
  groupId: string;
  tabId: TabId;
  onQuote?: (
    comment: ChatComment & { id?: string; preview?: string; source?: BrowserCommentLink },
    image?: ChatMediaView,
  ) => void;
  onRemoveQuote?: (commentId: string) => void;
  bottomInset?: number;
}) {
  const Component = registry[kindOf(tabId)].component;
  return (
    <Suspense fallback={<TabSuspenseFallback />}>
      <Component
        key={`${groupId}:${tabId}`}
        groupId={groupId}
        tabId={tabId}
        onQuote={onQuote}
        onRemoveQuote={onRemoveQuote}
        bottomInset={bottomInset}
      />
    </Suspense>
  );
}

const dropPreviewClass: Record<EdgeZone | 'center', string> = {
  left: 'top-0 left-0 h-full w-1/2',
  right: 'top-0 left-1/2 h-full w-1/2',
  top: 'top-0 left-0 h-1/2 w-full',
  bottom: 'top-1/2 left-0 h-1/2 w-full',
  center: 'top-0 left-0 h-full w-full',
};

export function TabGroup({ group }: { group: GroupNode }) {
  const active = group.active;
  const unfocused = useWorkbenchLayout((s) => s.maximized === null && s.focus !== group.id);
  const revealAnchor = useWorkbenchLayout(
    (s) => (s.maximized ?? walkGroups(s.root)[0]?.id ?? null) === group.id,
  );
  const focusGroup = useWorkbenchLayout((s) => s.focusGroup);
  const moveTab = useWorkbenchLayout((s) => s.moveTab);
  const moveTabToEdge = useWorkbenchLayout((s) => s.moveTabToEdge);
  const [dropPreview, setDropPreview] = useState<{ zone: EdgeZone | 'center'; visible: boolean }>({
    zone: 'center',
    visible: false,
  });
  const contentRef = useRef<HTMLDivElement>(null);
  const clearDropPreview = () =>
    setDropPreview((previous) => (previous.visible ? { ...previous, visible: false } : previous));

  const listenForDragEnd = (element: HTMLElement | null) => {
    if (!element || !dropPreview.visible) return;
    const clear = clearDropPreview;
    window.addEventListener('dragend', clear);
    window.addEventListener('drop', clear);
    return () => {
      window.removeEventListener('dragend', clear);
      window.removeEventListener('drop', clear);
    };
  };

  const zoneAt = (event: DragEvent<HTMLElement>) => {
    const rect = contentRef.current!.getBoundingClientRect();
    return tabDropZone(
      (event.clientX - rect.left) / rect.width,
      (event.clientY - rect.top) / rect.height,
    );
  };

  const onDragOver = (event: DragEvent<HTMLElement>) => {
    const fromSidebar = acceptsSessionDrop(event.dataTransfer.types);
    if (!hasTabDrag(event.dataTransfer) && !(fromSidebar && !group.tabs.length)) return;
    if (!contentRef.current?.contains(event.target as Node)) {
      clearDropPreview();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    if (fromSidebar) return;
    const zone = zoneAt(event);
    const sameGroup = getCurrentTabDrag()?.fromGroup === group.id;
    if (sameGroup && (!zone || group.tabs.length === 1)) {
      clearDropPreview();
      return;
    }
    const previewZone = zone ?? 'center';
    setDropPreview((previous) =>
      previous.visible && previous.zone === previewZone
        ? previous
        : { zone: previewZone, visible: true },
    );
  };
  const onDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      clearDropPreview();
    }
  };
  const onDrop = (event: DragEvent<HTMLElement>) => {
    const fromSidebar = acceptsSessionDrop(event.dataTransfer.types);
    if (!hasTabDrag(event.dataTransfer) && !(fromSidebar && !group.tabs.length)) return;
    if (!contentRef.current?.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
    clearDropPreview();
    if (fromSidebar) {
      openDroppedSession(event.dataTransfer, group.id);
      return;
    }
    const zone = zoneAt(event);
    const payload = parseTabDrag(event.dataTransfer.getData(tabDragType));
    setCurrentTabDrag(null);
    if (!payload) return;
    if (!zone && payload.fromGroup === group.id) return;
    if (zone) moveTabToEdge(payload.tabId, payload.fromGroup, group.id, zone);
    else moveTab(payload.tabId, payload.fromGroup, group.id);
  };

  const queryClient = useQueryClient();
  const activeKind = active && kindOf(active);
  const root = useWorkbenchLayout((s) => s.root);
  const maximized = useWorkbenchLayout((s) => s.maximized);
  const focus = useWorkbenchLayout((s) => s.focus);
  const maximizedGroup = maximized ? findGroup(root, maximized) : null;
  const visibleGroups = maximizedGroup ? [maximizedGroup] : walkGroups(root);
  const hasVisibleChat = visibleGroups.some((node) => node.active?.startsWith('chat:'));
  const focusedVisible = visibleGroups.find((node) => node.id === focus && node.active !== null);
  const floatingHostId =
    focusedVisible?.id ?? visibleGroups.find((node) => node.active !== null)?.id ?? null;
  const showFloating =
    !hasVisibleChat && active !== null && activeKind !== 'chat' && floatingHostId === group.id;
  const [floatingMinimized, setFloatingMinimized] = useState(false);
  const browserFloating = activeKind === 'browser';

  return (
    <section
      ref={listenForDragEnd}
      data-chat-pane={activeKind === 'chat' ? '' : undefined}
      data-file-pane={activeKind && registry[activeKind].file ? '' : undefined}
      aria-label={
        active
          ? t('shell.tab_group_2', { title: titleOf(active, queryClient) })
          : t('shell.tab_group')
      }
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden @container"
      onPointerDown={() => focusGroup(group.id)}
      onDragOverCapture={onDragOver}
      onDragLeave={onDragLeave}
      onDropCapture={onDrop}
    >
      <TabBar
        group={group}
        unfocused={unfocused}
        showReveal={revealAnchor}
        floatingRestore={
          browserFloating && showFloating && floatingMinimized
            ? () => setFloatingMinimized(false)
            : undefined
        }
      />

      <div
        ref={contentRef}
        data-prompt-menu-boundary=""
        className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      >
        {active && (
          <div
            key={active}
            aria-labelledby={`tab-${group.id}-${active}`}
            className="flex min-h-0 min-w-0 flex-1 flex-col motion-safe:animate-fade-in"
            id={`tabpanel-${group.id}`}
            role="tabpanel"
          >
            <ErrorBoundary title={t('shell.tab_error')}>
              {activeKind === 'chat' ? (
                <GroupTabContent groupId={group.id} tabId={active} />
              ) : (
                <WorkbenchTabChat
                  tabId={active}
                  groupId={group.id}
                  showFloating={showFloating}
                  minimized={browserFloating ? floatingMinimized : undefined}
                  onMinimizedChange={browserFloating ? setFloatingMinimized : undefined}
                >
                  {(onQuote, bottomInset, onRemoveQuote) => (
                    <div
                      className="flex min-h-0 min-w-0 flex-1 flex-col"
                      style={{ '--tab-chat-inset': `${bottomInset}px` } as CSSProperties}
                    >
                      <GroupTabContent
                        groupId={group.id}
                        tabId={active}
                        onQuote={onQuote}
                        onRemoveQuote={onRemoveQuote}
                        bottomInset={bottomInset}
                      />
                    </div>
                  )}
                </WorkbenchTabChat>
              )}
            </ErrorBoundary>
          </div>
        )}

        <div
          aria-hidden
          className={cn(
            'pointer-events-none absolute z-10 rounded-card ring-1 ring-inset ring-line-strong transition-opacity duration-base ease-out motion-reduce:transition-none',
            dropPreviewClass[dropPreview.zone],
            dropPreview.visible ? 'opacity-100' : 'opacity-0',
          )}
        />
      </div>
    </section>
  );
}
