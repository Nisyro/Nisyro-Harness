import { t as i18nT } from '../../../core/protocol/i18n';
import { z } from 'zod';
import { resourceRefSchema, type ResourceRef } from '../contract';
import { workspaceFilePath } from './documents';
import { readWorkspaceResource, withResourceFile, type ResourceContent } from './resources';
import type { CommandDomain } from '../../../core/capabilities/commands';
import { resourceResolver, type ResourceResolver } from '../../../core/capabilities/resources';
import { freshness, offset, tool, toolError } from '../../../core/capabilities/domain-tools';

function refineReadError(error: unknown): unknown {
  const message = error instanceof Error ? error.message : '';
  if (
    message.includes(i18nT('workspace.does_not_exist')) ||
    message.includes(i18nT('workspace.not_synced_yet'))
  )
    return toolError('NOT_FOUND', 'The file does not exist or has not synced yet.');
  return error;
}

export function documentHint(ref: ResourceRef, title: string, format: string) {
  return {
    ref,
    title,
    format,
    readable: false,
    totalCharacters: null,
    nextOffset: null,
    hint: 'Set path to ref.id for local files. Use nisyro office_render for selected DOCX, PPTX, XLSX or PDF page images, crops, or embedded media, office_read for DOCX/PPTX/XLSX/PDF content or raw XML parts, and office_check for diagnostics. Use the matching format skill for edits. Keep previews and scratch files in chat-sessions, never in chat-share. Use the document-reading skill (nisyro prepare_document) for local Markdown and image extraction; optional engine="mineru" uploads to MinerU only when authorized.',
  };
}

export function readDocument(
  ref: ResourceRef,
  content: ResourceContent,
  offset: number,
  limit: number,
) {
  const cached = freshness('cached');
  if (content.format === 'image' && content.bytes && content.mime) {
    return {
      ref,
      title: content.title,
      format: 'image',
      revision: content.revision ?? null,
      freshness: cached,
      pageImages: [{ page: 1 }],
      images: [
        {
          page: 1,
          dataUrl: `data:${content.mime};base64,${Buffer.from(content.bytes).toString('base64')}`,
        },
      ],

      note: 'The image is attached as an image message.',
    };
  }
  if (content.text === undefined) return documentHint(ref, content.title, content.format);
  const text = content.text;
  return {
    ref,
    title: content.title,
    format: content.format,
    revision: content.revision ?? null,
    url: content.url,
    freshness: cached,
    text: text.slice(offset, offset + limit),
    readable: true,
    totalCharacters: text.length,
    nextOffset: offset + limit < text.length ? offset + limit : null,
  };
}

const readResourceTool = tool(
  'read',
  'Read project text and notes with character-based pagination. Images are returned as images. Binary documents and attachments return instructions for local Office/PDF tools or the document-reading skill.',
  z
    .object({
      ref: resourceRefSchema,
      offset,
      limit: z.number().int().min(1).max(30000).default(12000),
    })
    .strict(),
  async ({ ref, offset, limit }, sessionId) => {
    try {
      if (sessionId)
        return await withResourceFile(
          ref,
          () => resourceResolver(ref.type).read(ref, offset, limit),
          sessionId,
        );
      return await resourceResolver(ref.type).read(ref, offset, limit);
    } catch (error) {
      throw refineReadError(error);
    }
  },
);

export const workspaceResourceResolver: ResourceResolver<
  Extract<ResourceRef, { type: 'workspace' }>
> = {
  read: async (ref, offset, limit) =>
    readDocument(ref, await readWorkspaceResource(ref.id), offset, limit),
  path: (ref) => workspaceFilePath(ref.id),
};

export const resourceDomain = {
  name: 'resource',
  description: 'Read project files and notes.',
  commands: { read_resource: readResourceTool },
} satisfies CommandDomain;
