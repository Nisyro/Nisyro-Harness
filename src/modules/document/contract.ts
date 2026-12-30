import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';
import { chatMediaViewSchema } from '../../core/protocol/agent';
import { type SkillDependency } from '../../core/protocol/capabilities';
import { CHAT_IMAGE_MAX_BYTES } from '../../core/protocol/chat-input';
import {
  resourceRefSchema,
  workspaceEntryIdSchema,
  type DocumentContent,
  type ResourceRef,
} from '../workspace/contract';

const title = z.string().trim().min(1).max(200);
const entryId = workspaceEntryIdSchema;
const document = z.custom<DocumentContent>();

export const officeDocumentFormats = ['docx', 'pptx', 'xlsx'] as const;
export type OfficeDocumentFormat = (typeof officeDocumentFormats)[number];
const officeTarget = z.object({ id: entryId, format: z.enum(officeDocumentFormats) });
const officeFile = z.object({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z
    .instanceof(Uint8Array)
    .refine((bytes) => bytes.length > 0 && bytes.length <= 32 * 1024 * 1024),
});

export interface OfficeExportProgress {
  phase: 'preparing' | 'converting' | 'writing';
  bytes?: number;
}

export interface OfficeExportEvent extends OfficeExportProgress {
  ref: ResourceRef;
}

export const documentContract = defineContract(
  'document',
  {
    stageRegionImage: {
      input: z
        .instanceof(Uint8Array)
        .refine((bytes) => bytes.length > 0 && bytes.length <= CHAT_IMAGE_MAX_BYTES),
      output: chatMediaViewSchema,
    },
    createOffice: {
      input: z.object({ format: z.enum(officeDocumentFormats), manual: z.boolean().optional() }),
      output: z.object({ sessionId: z.uuid(), path: z.string(), skillEnabled: z.boolean() }),
    },
    readerTokenStatus: { input: z.undefined(), output: z.custom<SkillDependency>() },
    saveReaderToken: { input: z.string().trim().min(1).max(4096), output: z.void() },
    removeReaderToken: { input: z.undefined(), output: z.void() },
    read: { input: entryId, output: document },
    readOffice: { input: officeTarget, output: officeFile },
    saveOffice: {
      input: officeTarget.extend(officeFile.shape),
      output: officeFile.shape.revision.nullable(),
    },
    readHtmlAsset: {
      input: z.object({
        documentId: z.string().min(1).max(32_767),
        path: z.string().min(1).max(4096),
      }),
      output: z.object({ mime: z.string(), content: z.string() }).nullable(),
    },
    saveNote: {
      input: z.object({
        id: entryId,
        text: z.string().max(2_000_000),
        revision: z.string().length(64),
        undoRedo: z.literal(true).optional(),
      }),
      output: z.string(),
    },
    saveNoteImage: {
      input: z.object({
        id: entryId,
        name: z
          .string()
          .min(1)
          .max(200)
          .refine((value) => !value.includes('/') && !value.includes('\\')),
        bytes: z.instanceof(Uint8Array).refine((value) => value.byteLength > 0),
      }),
      output: z.string(),
    },
    openResourceFile: { input: resourceRefSchema, output: z.void() },
    exportDocument: {
      input: z.discriminatedUnion('format', [
        z.object({ format: z.literal('pdf'), title, html: z.string().max(200_000_000) }),
        z.object({ format: z.literal('md'), title, text: z.string().max(200_000_000) }),
        z.object({
          format: z.literal('docx'),
          title,
          bytes: z.instanceof(Uint8Array).refine((value) => value.byteLength > 0),
        }),
      ]),
      output: z.string().nullable(),
    },
    exportOfficePdf: { input: resourceRefSchema, output: z.void() },
  },
  {
    officeExportProgress: z.custom<OfficeExportEvent>(),
  },
);
