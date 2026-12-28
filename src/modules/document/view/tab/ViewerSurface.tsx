import { t as i18nT } from '../../../../core/protocol/i18n';
import { lazy, Suspense, useState, type CSSProperties, type ReactNode } from 'react';
import { PencilSquareIcon, EyeIcon } from '@heroicons/react/24/outline';
import { DocumentToolbarButton } from '../../../../ui/DocumentToolbar';
import { officeDrafts } from '../office/registry';
import type { QuoteDocumentSelection } from './DocumentHost';
import type { DocumentFind } from '../../../../ui/DocumentToolbar';
import type { TabId } from '../../../../core/protocol/workbench';
import { FileActions } from './FileActions';
import { useDocumentHost, useDocumentLocked, type LoadedDocument } from './DocumentHost';
import { OfficeExportBanner, OfficePromptCard } from '../viewers/OfficePrompt';
import { documentScrollOf, rememberDocumentScroll } from './view-state';
import { DocumentToolbarBar } from './DocumentToolbarBar';
import { parseDocumentTabId } from './tab-id';
import { ImagePreview } from '../viewers/ImagePreview';
import { OfficePreview } from '../viewers/OfficePreview';
import { DocumentSelection } from '../viewers/DocumentSelection';
import { onWorkspaceEvent, useWorkspaceStore } from '../../../workspace/view';
import { parseRemoteNodeId } from '../../../workspace/contract';

const OfficeEditor = lazy(() => import('../office/OfficeEditor'));
const PdfReader = lazy(() =>
  import('../viewers/PdfReader').then((module) => ({ default: module.PdfReader })),
);
const DocxPreview = lazy(() =>
  import('../viewers/DocxPreview').then((module) => ({ default: module.DocxPreview })),
);
const SheetPreview = lazy(() =>
  import('../viewers/SheetPreview').then((module) => ({ default: module.SheetPreview })),
);
export function ViewerSurface({
  tabId,
  groupId,
  doc,
  onRefresh,
}: {
  tabId: TabId;
  groupId: string;
  doc: LoadedDocument;
  onRefresh: () => void;
}) {
  const host = useDocumentHost();
  const entryId = parseDocumentTabId(tabId)?.entryId ?? null;
  const entryPath = useWorkspaceStore(
    (state) => state.workspace.entries.find((entry) => entry.id === entryId)?.path ?? entryId,
  );
  const locked = useDocumentLocked(entryId);
  const [editing, setEditing] = useState(
    () => !!host.editOfficeOnOpen || (!!entryId && !!officeDrafts.get(entryId)?.pending()),
  );
  const scrollKey = `${tabId}:${groupId}`;
  const initialScroll = () => documentScrollOf(scrollKey);
  const onScroll = (top: number) => rememberDocumentScroll(scrollKey, top);
  const watchDisk = (element: HTMLElement | null) => {
    if (!element || (!doc.watchesDisk && !localOffice)) return;
    window.addEventListener('focus', onRefresh);
    const comparable = (path: string) =>
      /^(?:[a-z]:[\\/]|\\\\)/i.test(path) ? path.replaceAll('\\', '/').toLowerCase() : path;
    const stop =
      localOffice && entryPath && window.nisyro
        ? onWorkspaceEvent('fileContentsChanged', (paths) => {
            if (paths.some((path) => comparable(path) === comparable(entryPath))) onRefresh();
          })
        : undefined;
    return () => {
      window.removeEventListener('focus', onRefresh);
      stop?.();
    };
  };

  const { content } = doc;
  const branch = content.format;
  const office = branch === 'docx' || branch === 'pptx' || branch === 'xlsx';
  const localOffice = office && !!entryId && !parseRemoteNodeId(entryId) && !!content.previewUrl;
  const editable = localOffice && !locked && !content.readOnly;
  const editMode = editable && editing;
  const toggle = async () => {
    if (!entryId) return;
    const draft = officeDrafts.get(entryId);
    if (editMode && draft && !(await draft.save())) return;
    if (!editMode) host.keepDocument?.(entryId);
    else onRefresh();
    setEditing(!editing);
  };
  const exported = content.office?.export;
  const bytes = content.bytes;
  const onOfficeRefresh = () => {
    onRefresh();
    host.onExported?.(tabId);
  };
  const toolbar = (controls?: ReactNode, find?: DocumentFind) => (
    <DocumentToolbarBar
      content={content}
      entryId={entryId}
      find={find}
      controls={controls}
      actions={
        entryId ? (
          <>
            {editable && (
              <DocumentToolbarButton
                label={editMode ? i18nT('document.office_view') : i18nT('document.office_edit')}
                onClick={() => void toggle()}
              >
                {editMode ? <EyeIcon /> : <PencilSquareIcon />}
              </DocumentToolbarButton>
            )}
            {!editMode && <FileActions entryId={entryId} />}
          </>
        ) : undefined
      }
    />
  );

  const viewerOwnsToolbar =
    ((branch === 'pdf' || branch === 'docx' || branch === 'xlsx' || branch === 'pptx') &&
      !!content.previewUrl) ||
    (branch === 'pptx' && !!exported?.previewUrl);

  const surface = (bottomInset = 0, quote?: QuoteDocumentSelection) => {
    return (
      <section
        ref={watchDisk}
        data-code-scroll-surface=""
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        style={{ '--document-chat-inset': `${bottomInset}px` } as CSSProperties}
        aria-label={i18nT('document.document', { value0: content.title })}
      >
        {!viewerOwnsToolbar && toolbar()}
        {branch === 'pdf' &&
          (content.previewUrl ? (
            <Suspense
              fallback={
                <p className="p-4 text-ui-body text-ink-2">{i18nT('document.loading_reader')}</p>
              }
            >
              <PdfReader
                key={content.previewUrl}
                url={content.previewUrl}
                initialScroll={initialScroll}
                onScroll={onScroll}
                toolbar={toolbar}
              />
            </Suspense>
          ) : (
            <p className="p-4 text-ui-body text-ink-2">{i18nT('document.preparing_for_preview')}</p>
          ))}
        {branch === 'image' && bytes && (
          <ImagePreview
            key={tabId + ':' + (content.revision ?? '')}
            bytes={bytes}
            mime={content.mime}
            title={content.title}
          />
        )}
        {editMode && entryId && office && (
          <Suspense fallback={toolbar()}>
            <OfficeEditor
              key={entryId}
              id={entryId}
              format={branch}
              onQuote={
                quote
                  ? (location, text) =>
                      quote({
                        quote: i18nT('document.document_file', {
                          value0: content.title,
                          value1: entryPath ?? entryId,
                          value2: location,
                          value3: '',
                          value4: text,
                        }).slice(0, 20000),
                        comment: '',
                      })
                  : undefined
              }
              url={content.previewUrl!}
              toolbar={toolbar}
            />
          </Suspense>
        )}
        {office && !editMode && (
          <OfficePreview url={content.previewUrl ?? ''} toolbar={toolbar}>
            {(branch === 'docx' || branch === 'xlsx') &&
              (content.previewUrl ? (
                <Suspense
                  fallback={
                    <p className="p-4 text-ui-body text-ink-2">
                      {i18nT('document.loading_preview')}
                    </p>
                  }
                >
                  {branch === 'docx' ? (
                    <DocxPreview
                      key={content.previewUrl}
                      url={content.previewUrl}
                      toolbar={toolbar}
                    />
                  ) : (
                    <SheetPreview
                      key={content.previewUrl}
                      url={content.previewUrl}
                      toolbar={toolbar}
                    />
                  )}
                </Suspense>
              ) : (
                <p className="p-4 text-ui-body text-ink-2">
                  {i18nT('document.preparing_for_preview')}
                </p>
              ))}
            {branch === 'pptx' && (
              <div className="flex min-h-0 flex-1 flex-col">
                {exported?.previewUrl ? (
                  <Suspense
                    fallback={
                      <p className="p-4 text-ui-body text-ink-2">
                        {i18nT('document.loading_reader')}
                      </p>
                    }
                  >
                    <PdfReader
                      key={exported.previewUrl}
                      url={exported.previewUrl}
                      initialScroll={initialScroll}
                      onScroll={onScroll}
                      toolbar={(controls) => (
                        <>
                          {toolbar(controls)}
                          <OfficeExportBanner
                            exported={exported}
                            officeRef={doc.officeRef}
                            onExported={onOfficeRefresh}
                          />
                        </>
                      )}
                    />
                  </Suspense>
                ) : (
                  <>
                    {content.previewUrl && toolbar()}
                    <OfficePromptCard
                      title={content.title}
                      officeRef={doc.officeRef}
                      onExported={onOfficeRefresh}
                    />
                  </>
                )}
              </div>
            )}
          </OfficePreview>
        )}
        {branch === 'binary' && (
          <p className="p-6 text-ui-body text-ink-2">{i18nT('document.this_file_is_not')}</p>
        )}
      </section>
    );
  };

  const Chat = host.Chat;
  const selectable = ['docx', 'pptx', 'xlsx', 'pdf'].includes(branch);
  return Chat && entryId && (!locked || selectable) ? (
    <Chat entryId={entryId} groupId={groupId}>
      {(quote, bottomInset) =>
        selectable ? (
          <DocumentSelection
            key={office ? tabId : (content.previewUrl ?? tabId)}
            title={content.title}
            path={parseRemoteNodeId(entryPath ?? '')?.path ?? entryPath ?? entryId}
            onQuote={(comment, image) => {
              const draft = entryId && officeDrafts.get(entryId);
              if (!draft) quote(comment, image);
              else
                void draft.save().then((saved) => {
                  if (saved) quote(comment, image);
                });
            }}
            bottomInset={bottomInset}
            readOnlySource={locked}
          >
            {surface(bottomInset, quote)}
          </DocumentSelection>
        ) : (
          surface(bottomInset)
        )
      }
    </Chat>
  ) : (
    surface()
  );
}
