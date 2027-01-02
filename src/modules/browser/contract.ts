import { z } from 'zod';
import { chatMediaViewSchema } from '../../core/protocol/agent';
import { defineContract } from '../../core/protocol/contract';

export const retentionOptions = [7, 30, 90, 180, 365] as const;
const visitId = z.number().int().positive();
const visitCursor = z.object({ id: visitId, time: z.number().int().nonnegative() });
export const visitQuery = z.strictObject({
  search: z.string().trim().max(512),
  before: visitCursor.nullable(),
});
const visitItem = visitCursor.extend({ url: z.string().max(8192), title: z.string().max(512) });
export type BrowserVisit = z.output<typeof visitItem>;
export const browserTabLimit = 20;
export const browserPreferences = z.object({
  internal: z.boolean().default(true),
  agent: z.boolean().default(true),
  scripts: z.boolean().default(true),
  engine: z.enum(['bing', 'google', 'duckduckgo', 'baidu']).default('bing'),
  zoom: z.number().min(0.5).max(2).default(1),
  downloads: z.boolean().default(true),
  history: z.boolean().default(true),
  retentionDays: z.literal(retentionOptions).default(90),
});
export type BrowserPreferences = z.output<typeof browserPreferences>;
export const historyRanges = ['hour', 'day', 'week', 'month', 'all'] as const;
export const clearSelection = z
  .strictObject({
    history: z.enum(historyRanges).nullable(),
    cache: z.boolean(),
    cookies: z.boolean(),
  })
  .refine((value) => value.history !== null || value.cache || value.cookies);
export type ClearSelection = z.output<typeof clearSelection>;
export const chromeProfile = z.string().regex(/^(?:Default|Profile \d+)$/);
export const chromeAccount = z.object({
  profile: chromeProfile,
  name: z.string().max(256),
  email: z.string().max(320),
});
export type ChromeAccount = z.output<typeof chromeAccount>;
export const chromeImport = z.strictObject({ profile: chromeProfile, scope: z.literal('all') });
export const chromeImportResult = z.object({
  imported: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  source: z.enum(['offline', 'appBound']),
});
export const chromeImportPhase = z.enum(['reading', 'decrypting', 'elevating', 'writing']);
export type ChromeImportPhase = z.output<typeof chromeImportPhase>;
export const chromeImportProgress = z.object({
  profile: chromeProfile,
  phase: chromeImportPhase,
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type Bookmark = { title: string; url: string };
export interface PageDialog {
  dialogId: string;
  type: 'alert' | 'confirm';
  origin: string;
  message: string;
}
export interface BrowserTab extends Bookmark {
  dialog?: PageDialog;
  id: string;
  local: boolean;
  loading: boolean;
  favicon?: string;
  error: string | null;
  back: boolean;
  forward: boolean;
  zoom: number;
  muted: boolean;
  matches: string;
  download?: {
    name: string;
    received: number;
    total: number;
    status: 'progress' | 'completed' | 'interrupted' | 'cancelled';
  };
}
export interface ProgramProgress {
  programId: string;
  tabId: string;
  revision: number;
  total: number;
  nextStep: number;
  status: 'running' | 'checkpoint' | 'complete' | 'interrupted' | 'verify';
}
export interface BrowserActivity {
  id: number;
  tabId: string;
  revision: number;
  action: string;
  time: number;
  durationMs: number;
  status: 'running' | 'ok' | 'failed' | 'verify' | 'skipped';
  step?: { programId: string; index: number; total: number };
}
export const handoffReason = z.enum(['signIn', 'verification', 'review', 'manual']);
export interface BrowserState {
  handoff?: { tabId: string; reason: z.output<typeof handoffReason> };
  actions?: BrowserActivity[];
  program?: ProgramProgress;
  scope: string;
  tabs: BrowserTab[];
  active: string | null;
  paused: boolean;
  activity?: 'reading' | 'navigating' | 'acting';
  recent: BrowserVisit[];
  bookmarks: Bookmark[];
}
export const scopeSchema = z.string().min(1).max(256);
const id = z.uuid();
const address = z.string().trim().min(1).max(8192);
const preview = z.object({
  documentId: z.string().min(1).max(8192),
  title: z.string().max(1024),
  text: z.string().max(20_000_000),
});
export const browserAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('answerDialog'), id, dialogId: id, accept: z.boolean() }),
  z.object({ type: z.literal('openRecent'), ids: z.array(visitId).min(1).max(60) }),
  z.object({ type: z.literal('open'), address: address.optional() }),
  z.object({ type: z.literal('preview'), source: preview }),
  z.object({ type: z.literal('navigate'), id, address }),
  z.object({
    type: z.literal('find'),
    id,
    text: z.string().max(512),
    next: z.boolean(),
    forward: z.boolean(),
  }),
  z.object({ type: z.literal('zoom'), id, zoom: z.number().min(0.25).max(3) }),
  z.object({
    type: z.enum([
      'clearActivity',
      'duplicate',
      'select',
      'focus',
      'close',
      'back',
      'forward',
      'reload',
      'hardReload',
      'stop',
      'external',
      'mute',
      'bookmark',
      'devtools',
      'exportPdf',
      'copyImage',
      'cancelDownload',
      'dismissDownload',
      'showDownload',
    ]),
    id,
  }),
  z.object({ type: z.enum(['pause', 'resume', 'closeAll', 'restore']) }),
  z.object({ type: z.literal('unbookmark'), url: address }),
]);
export type BrowserAction = z.output<typeof browserAction>;
export function browserShortcut(key: string, command: boolean, alt: boolean, shift: boolean) {
  const value = key.toLowerCase();
  if (value === 'f5') return shift && command ? 'hard-reload' : 'r';
  if (alt && !command && ['arrowleft', 'arrowright'].includes(value)) return value;
  if (
    !command ||
    alt ||
    !['l', 'd', 'e', 'f', 'h', 'r', 'w', 't', '+', '=', '-', '0'].includes(value)
  )
    return null;
  if (value === 't' && shift) return 'restore';
  if (value === 'r' && shift) return 'hard-reload';
  if (shift && (value === 'e' || value === 'h')) return null;
  return value;
}
export const commentRectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});
export const commentAncestorSchema = z.object({
  text: z.string().max(80).optional(),
  index: z.number().int().nonnegative(),
  selector: z.string().max(256),
  tag: z.string().max(64),
});
export const commentTextAlignSchema = z.enum(['left', 'center', 'right', 'justify']);
export const commentLineHeightUnitSchema = z.enum(['px', 'unitless']);
const sizeValue = z.number().min(0).max(65536);
const marginValue = z.number().min(-65536).max(65536);
export const commentStylesSchema = z.object({
  color: z.string().max(64),
  fontFamily: z.string().max(256),
  fontSize: z.number().min(1).max(512),
  fontWeight: z.number().int().min(100).max(900),
  lineHeight: z.number().min(0).max(512),
  lineHeightUnit: commentLineHeightUnitSchema,
  textAlign: commentTextAlignSchema,
  backgroundColor: z.string().max(64),
  backgroundAlpha: z.number().int().min(0).max(100),
  opacity: z.number().int().min(0).max(100),
  borderRadius: z.number().min(0).max(512),
  borderColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  borderWidth: sizeValue,
  visible: z.boolean(),
  width: sizeValue,
  height: sizeValue,
  paddingTop: sizeValue,
  paddingRight: sizeValue,
  paddingBottom: sizeValue,
  paddingLeft: sizeValue,
  marginTop: marginValue,
  marginRight: marginValue,
  marginBottom: marginValue,
  marginLeft: marginValue,
});
export const commentStylePatchSchema = commentStylesSchema.partial();
export const commentStyleDiffItemSchema = z.object({
  property: z.string().max(64),
  before: z.string().max(256),
  after: z.string().max(256),
});
export const commentSelectionSchema = z.object({
  path: z.string().max(2048).optional(),
  id: z.string().max(64),
  commentId: z.string().max(64).optional(),
  initialComment: z.string().max(20000).optional(),
  selector: z.string().max(256),
  tag: z.string().max(64),
  text: z.string().max(1000),
  url: z.string().max(8192),
  title: z.string().max(512),
  rect: commentRectSchema,
  ancestors: z.array(commentAncestorSchema).max(12),
  selectedIndex: z.number().int().nonnegative(),
  styles: commentStylesSchema,
  diff: z.array(commentStyleDiffItemSchema),
});
export const commentCommitResultSchema = z.object({
  commentId: z.string().max(64),
  selection: commentSelectionSchema,
  image: chatMediaViewSchema.optional(),
});
export type CommentRect = z.output<typeof commentRectSchema>;
export type CommentAncestor = z.output<typeof commentAncestorSchema>;
export type CommentTextAlign = z.output<typeof commentTextAlignSchema>;
export type CommentLineHeightUnit = z.output<typeof commentLineHeightUnitSchema>;
export type CommentStyles = z.output<typeof commentStylesSchema>;
export type CommentStylePatch = z.output<typeof commentStylePatchSchema>;
export type CommentStyleDiffItem = z.output<typeof commentStyleDiffItemSchema>;
export type CommentSelection = z.output<typeof commentSelectionSchema>;
export type CommentCommitResult = z.output<typeof commentCommitResultSchema>;
const coordinate = z.number().finite().min(-65536).max(65536);
const rectSchema = z.object({
  x: coordinate,
  y: coordinate,
  width: coordinate,
  height: coordinate,
  radius: z.number().min(0).max(128).optional(),
});
export const boundsSchema = rectSchema.extend({
  device: z
    .object({ width: z.number().int().min(1).max(4096), height: z.number().int().min(1).max(4096) })
    .optional(),
});
export type Bounds = z.output<typeof boundsSchema>;
const overlayBoundsSchema = rectSchema.extend({
  backdrop: rectSchema.extend({ blur: z.number().positive().max(128) }).optional(),
});
export type OverlayBounds = z.output<typeof overlayBoundsSchema>;
export type PreviewSource = z.output<typeof preview>;
export const browserContract = defineContract(
  'browser',
  {
    list: { input: z.void(), output: z.custom<BrowserState[]>() },
    state: { input: scopeSchema, output: z.custom<BrowserState>() },
    action: { input: z.object({ scope: scopeSchema, action: browserAction }), output: z.void() },
    placement: {
      input: z.object({ id, lease: id, bounds: boundsSchema.nullable() }),
      output: z.void(),
    },
    overlayPlacement: {
      input: z.object({ id: z.uuid(), bounds: overlayBoundsSchema.nullable() }),
      output: z.void(),
    },
    commentRect: { input: id, output: commentRectSchema.nullable() },
    snapshot: { input: id, output: z.string().nullable() },
    commentMode: { input: z.object({ id, enabled: z.boolean() }), output: z.void() },
    commentSelectAncestor: {
      input: z.object({ id, index: z.number().int().nonnegative() }),
      output: commentSelectionSchema.nullable(),
    },
    commentApplyStyle: {
      input: z.object({ id, patch: commentStylePatchSchema }),
      output: commentSelectionSchema.nullable(),
    },
    commentClear: { input: z.object({ id, revert: z.boolean() }), output: z.void() },
    commentCommit: {
      input: z.object({
        id,
        commentId: z.string().max(64).optional(),
        commentText: z.string().max(20000),
        keepStyles: z.boolean(),
      }),
      output: commentCommitResultSchema.nullable(),
    },
    commentOpen: {
      input: z.object({ id, commentId: z.string().max(64) }),
      output: commentSelectionSchema.nullable(),
    },
    commentRemove: {
      input: z.object({ id, commentId: z.string().max(64), revert: z.boolean() }),
      output: z.void(),
    },
    commentHover: {
      input: z.object({ id, commentId: z.string().max(64).nullable() }),
      output: z.void(),
    },
    commentClearAll: { input: z.object({ id }), output: z.void() },
    mount: {
      input: z.object({ id, source: preview, top: z.number().nonnegative() }),
      output: z.void(),
    },
    unmount: { input: id, output: z.number() },
    preferences: { input: z.void(), output: browserPreferences },
    update: { input: browserPreferences, output: browserPreferences },
    visits: {
      input: visitQuery,
      output: z.object({ items: z.array(visitItem).max(50), next: visitCursor.nullable() }),
    },
    deleteVisits: { input: z.array(visitId).min(1), output: z.void() },
    clearData: { input: clearSelection, output: z.void() },
    chromeAccounts: { input: z.void(), output: z.array(chromeAccount).max(32) },
    importChrome: { input: chromeImport, output: chromeImportResult },
    clear: { input: z.void(), output: z.void() },
  },
  {
    present: z.object({
      scope: scopeSchema,
      id,
      aside: z.boolean(),
      background: z.boolean().optional(),
    }),
    focused: id,
    changed: z.custom<BrowserState>(),
    link: z.string(),
    shortcut: z.object({ id, key: z.string() }),
    preferences: browserPreferences,
    importProgress: chromeImportProgress,
    commentPicked: z.object({
      id,
      selection: commentSelectionSchema,
    }),
    commentDismissed: z.object({
      id,
      exitMode: z.boolean().optional(),
    }),
    commentRemoved: z.object({
      id,
      commentId: z.string().max(64),
    }),
  },
);
