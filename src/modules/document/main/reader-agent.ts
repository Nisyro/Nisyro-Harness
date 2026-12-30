import { z } from 'zod';
import type { CommandDomain } from '../../../core/capabilities/commands';
import { tool } from '../../../core/capabilities/domain-tools';
import { prepareDocumentResource, releaseDocumentResource } from './resource-job';
import { resourceRefSchema } from '../../workspace/contract';
import { DOCUMENT_SKILL } from './document-skills';
import skill from './skill/SKILL.md?raw';

export const documentDomain = {
  name: 'document',
  description:
    'Extract PDF, Word, PowerPoint, and Excel documents into Markdown and images using the built-in local engine (offline, zero upload, no token required).',
  skill: {
    name: DOCUMENT_SKILL,
    files: [{ path: 'SKILL.md', content: skill }],
  },
  commands: {
    prepare_document: tool(
      'prepareTemporaryFiles',
      'Parse a PDF, Word, PowerPoint, or Excel file into Markdown and extracted/rendered images using Nisyro’s built-in local engine (up to 512 MiB, offline, no token or upload needed). Supports pageRange, password, renderScannedPages, renderAllPages, maxRenderedPages, imageMaxEdge, includeTrackedChanges, and includeImages.',
      z
        .object({
          ref: resourceRefSchema,
          pageRange: z.string().min(1).max(500).optional(),
          password: z.string().max(500).optional(),
          renderScannedPages: z.boolean().default(true),
          renderAllPages: z.boolean().default(false),
          maxRenderedPages: z.int().min(0).max(200).default(20),
          imageMaxEdge: z.int().min(256).max(4096).default(1440),
          includeTrackedChanges: z.boolean().default(false),
          includeImages: z.boolean().default(true),
        })
        .strict(),
      (input, sessionId, signal) =>
        prepareDocumentResource(
          input.ref,
          sessionId,
          {
            pageRange: input.pageRange,
            password: input.password,
            renderScannedPages: input.renderScannedPages,
            renderAllPages: input.renderAllPages,
            maxRenderedPages: input.maxRenderedPages,
            imageMaxEdge: input.imageMaxEdge,
            includeTrackedChanges: input.includeTrackedChanges,
            includeImages: input.includeImages,
          },
          signal,
        ),
    ),
    release_document: tool(
      'releaseTemporaryFiles',
      'Remove the temporary files from prepare_document after you finish reading the text and images.',
      z.object({ jobId: z.string() }).strict(),
      async ({ jobId }, sessionId) => {
        await releaseDocumentResource(jobId, sessionId);
        return { released: true };
      },
    ),
  },
} satisfies CommandDomain;
